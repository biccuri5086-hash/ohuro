// 好感度の段階ごとのごほうびとレベル上限（Issue #346。D-339-1）の DB 側の検証。
// 設定の一致・段階ごとのレベル上限（経験値の付与・節目・好感度が増えたとき）・上限で止まる間の経験値・称号とボイス・エモートの開放・
// 呼び名（本人だけ・関数だけ・長さ）・権限・RLS
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import {
  AFFECTION_CALL_NAME_STAGE,
  AFFECTION_EMOTE_STAGES,
  AFFECTION_LEVEL_CAPS,
  AFFECTION_MAX_STAGE,
  AFFECTION_STAGE_THRESHOLDS,
  AFFECTION_TITLES,
  AFFECTION_VOICE_STAGES,
  CALL_NAME_MAX_LENGTH,
  affectionLevelCap,
  affectionTitle,
  affectionUnlocks,
} from "@/lib/game/affection";
import { STARTER_PET_ID, petTotalExpFor } from "@/lib/game/growth";
import { asRole, asUser, createTestDatabase, setAffectionStage, type Sql } from "./helpers";

const YUNO = STARTER_PET_ID;

let sql: Sql;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop?.();
});

async function newUser(): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  return id;
}

/** 本人として実行し、確定する */
async function commitAsUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return fn(tx);
  })) as T;
}

const fund = (userId: string, amount: number) => sql`select public.award_coins(${userId}, ${amount}, ${"test"}, ${randomUUID()})`;
const give = (userId: string, material: string, amount: number) =>
  sql`insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key) values (${userId}, ${material}, ${amount}, 'test', ${randomUUID()})`;
/** 経験値と超えた節目を決める（レベルは節目までの計算。上限はかけない＝この変更の前に育てた子の再現にも使う） */
const setPet = (userId: string, exp: number, cleared: number, itemId = YUNO) =>
  sql`update public.user_pets set exp = ${exp}, milestone_cleared = ${cleared}, level = public.pet_level_for(${exp}, ${cleared})
      where user_id = ${userId} and item_id = ${itemId}`;
const pet = async (userId: string, itemId = YUNO) =>
  (await sql`select exp, level, milestone_cleared from public.user_pets where user_id = ${userId} and item_id = ${itemId}`)[0]!;
const cross = (userId: string, milestone: number, itemId = YUNO) =>
  commitAsUser(userId, async (tx) => (await tx`select exp, level, milestone_cleared from public.break_pet_milestone(${itemId}, ${milestone})`)[0]!);
const touch = (userId: string, itemId = YUNO) => commitAsUser(userId, async (tx) => (await tx`select * from public.touch_pet(${itemId})`)[0]!);
const balance = async (userId: string) => (await sql`select public.coin_balance(${userId})::int as n`)[0]!.n as number;
const rewards = (userId: string) => asUser(sql, userId, async (tx) => [...(await tx`select * from public.my_pet_affection_rewards()`)]);
const setCallName = (userId: string, name: string | null) =>
  commitAsUser(userId, async (tx) => (await tx`select public.set_call_name(${name}) as name`)[0]!.name as string | null);
const myCallName = (userId: string) => asUser(sql, userId, async (tx) => (await tx`select public.my_call_name() as name`)[0]!.name as string | null);

/** 入浴を 1 回終える（本人。開始は管理者の接続で日付を決めて作る） */
async function bathOnce(userId: string, startedAt: string) {
  const [row] = await sql<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, started_at)
    values (${userId}, public.bath_day(${startedAt}::timestamptz), ${"Asia/Tokyo"}, ${startedAt})
    returning id`;
  await commitAsUser(userId, (tx) => tx`select public.record_bath_finish(${row!.id})`);
}

describe("設定値の一致", () => {
  it("DB の設定（pet_affection_reward_settings）と、表示用の写し（affection.ts）が一致する", async () => {
    expect(await sql`select * from public.pet_affection_reward_settings()`).toEqual([
      {
        level_caps: [...AFFECTION_LEVEL_CAPS],
        call_name_stage: AFFECTION_CALL_NAME_STAGE,
        voice_stages: [...AFFECTION_VOICE_STAGES],
        emote_stages: [...AFFECTION_EMOTE_STAGES],
        title_stages: AFFECTION_TITLES.map((t) => t.stage),
        title_ids: AFFECTION_TITLES.map((t) => t.id),
        call_name_max_length: CALL_NAME_MAX_LENGTH,
      },
    ]);
    expect(AFFECTION_LEVEL_CAPS).toHaveLength(AFFECTION_MAX_STAGE);
  });

  it("段階ごとの上限・称号が DB と写しで同じ。段階 1〜5 で Lv10・20・30・40・50、称号は段階 4・5", async () => {
    const rows = await sql`select s, public.pet_level_cap_for_stage(s) as cap, public.pet_affection_title(s) as title from generate_series(0, 7) s`;
    for (const r of rows) expect([r.s, r.cap, r.title]).toEqual([r.s, affectionLevelCap(r.s), affectionTitle(r.s)]);
    expect(rows.filter((r) => r.s >= 1 && r.s <= 5).map((r) => [r.cap, r.title])).toEqual([
      [10, null],
      [20, null],
      [30, null],
      [40, "nakayoshi"],
      [50, "ichiban_nakayoshi"],
    ]);
  });
});

describe("レベル上限", () => {
  it("段階 1 は Lv10 で止まり、止まっている間も経験値はたまる。段階が上がると、たまった分まで上がる", async () => {
    const user = await newUser();
    await fund(user, 100_000);
    await give(user, "yunohana", 1000);
    // Lv25 に届く経験値で、Lv5 の節目まで超えた状態
    await setPet(user, petTotalExpFor(25), 5);
    expect(await pet(user)).toMatchObject({ level: 10 });
    // 段階 1（上限 Lv10）: Lv10 の節目は、コインも素材も使わずに拒否する
    const coins = await balance(user);
    await expect(cross(user, 10)).rejects.toThrow(/^level cap reached$/);
    expect(await balance(user)).toBe(coins);
    // 入浴の経験値は上限で止まらずにたまる（レベルは Lv10 のまま）
    await bathOnce(user, "2026-12-10T12:00:00Z");
    expect(await pet(user)).toMatchObject({ exp: petTotalExpFor(25) + 100, level: 10, milestone_cleared: 5 });

    // 段階 2（上限 Lv20）: Lv10・Lv15 の節目を超えられ、Lv20 で止まる。Lv20 の節目は拒否する
    await setAffectionStage(sql, user, YUNO, 2);
    expect(await cross(user, 10)).toMatchObject({ level: 15, milestone_cleared: 10 });
    expect(await cross(user, 15)).toMatchObject({ level: 20, milestone_cleared: 15 });
    await expect(cross(user, 20)).rejects.toThrow(/^level cap reached$/);

    // 段階 3（上限 Lv30）: 節目を超えると、たまった経験値の分（Lv25）まで上がる
    await setAffectionStage(sql, user, YUNO, 3);
    expect(await cross(user, 20)).toMatchObject({ level: 25, milestone_cleared: 20 });
  });

  it("好感度が増えて段階が上がると、その子のレベルがその場で上限まで上がる（なでる・入浴のどちらでも）。節目は超えない", async () => {
    const user = await newUser();
    // Lv10 の節目を超えた子（この変更の前のように、上限をかけずに置く）を、上限 Lv10 に合わせた状態から始める
    await setPet(user, petTotalExpFor(18), 10);
    await sql`update public.user_pets set level = 10 where user_id = ${user}`;
    // 段階 2 の 1 つ手前まで（入浴 1 回 +10）
    await bathOnce(user, "2026-12-10T12:00:00Z");
    expect(await pet(user)).toMatchObject({ level: 10 });
    for (let i = 0; i < 4; i++) await touch(user);
    expect(await pet(user)).toMatchObject({ level: 10 });
    // 5 回目のなでるで段階 2（15）に届くと、上限 Lv20 まで（経験値の分＝Lv15 の節目で止まる）上がる
    expect(await touch(user)).toMatchObject({ accepted: true, stage: 2 });
    expect(await pet(user)).toMatchObject({ level: 15, milestone_cleared: 10 });
  });

  it("上限より上にいる子（この変更の前に育てた子）のレベルは下げない。経験値が入っても下がらず、上限の先の節目は拒否する", async () => {
    const user = await newUser();
    await fund(user, 100_000);
    await give(user, "yunohana", 1000);
    await setPet(user, petTotalExpFor(30), 25); // Lv30
    await bathOnce(user, "2026-12-10T12:00:00Z");
    expect(await pet(user)).toMatchObject({ level: 30, milestone_cleared: 25 });
    await expect(cross(user, 30)).rejects.toThrow(/^level cap reached$/);
    expect(await pet(user)).toMatchObject({ level: 30, milestone_cleared: 25 });
  });

  it("最大の段階では Lv50 で止まり、Lv50 の節目は拒否する", async () => {
    const user = await newUser();
    await fund(user, 100_000);
    await give(user, "yunohana", 1000);
    await give(user, "yudama", 100);
    await setPet(user, petTotalExpFor(60), 45);
    await setAffectionStage(sql, user, YUNO, AFFECTION_MAX_STAGE);
    expect(await pet(user)).toMatchObject({ level: 50 });
    await expect(cross(user, 50)).rejects.toThrow(/^level cap reached$/);
    expect(await pet(user)).toMatchObject({ level: 50, milestone_cleared: 45 });
  });

  it("上限は子ごと。ほかの子の段階では上がらない", async () => {
    const user = await newUser();
    await sql`select public.grant_item(${user}, 'pet_01', 'grant')`;
    await setPet(user, petTotalExpFor(18), 10, YUNO);
    await setPet(user, petTotalExpFor(18), 10, "pet_01");
    await sql`update public.user_pets set level = 10 where user_id = ${user}`;
    await setAffectionStage(sql, user, "pet_01", 3);
    expect(await pet(user, YUNO)).toMatchObject({ level: 10 });
    expect(await pet(user, "pet_01")).toMatchObject({ level: 15 });
  });
});

describe("開いたもの（my_pet_affection_rewards）", () => {
  it("段階ごとに、上限・称号・名前のセリフ・ボイスとエモートの数を返す。好感度の値は返さない", async () => {
    const user = await newUser();
    const seen = [];
    for (let stage = 1; stage <= AFFECTION_MAX_STAGE; stage++) {
      if (stage > 1) await setAffectionStage(sql, user, YUNO, stage);
      const [row] = await rewards(user);
      expect(Object.keys(row!).sort()).toEqual(
        ["at_level_cap", "call_name_line", "emotes", "item_id", "level_cap", "stage", "title", "voices"].sort(),
      );
      const unlocks = affectionUnlocks(stage);
      expect(row).toMatchObject({ item_id: YUNO, stage, level_cap: affectionLevelCap(stage), title: affectionTitle(stage), ...{
        call_name_line: unlocks.callNameLine,
        voices: unlocks.voices,
        emotes: unlocks.emotes,
      } });
      seen.push([row!.call_name_line, row!.voices, row!.emotes, row!.title]);
    }
    expect(seen).toEqual([
      [false, 0, 0, null],
      [true, 0, 0, null],
      [true, 1, 1, null],
      [true, 2, 1, "nakayoshi"],
      [true, 2, 2, "ichiban_nakayoshi"],
    ]);
  });

  it("上限に届いているか（at_level_cap）を返す。本人の子だけ", async () => {
    const user = await newUser();
    const other = await newUser();
    expect((await rewards(user))[0]).toMatchObject({ at_level_cap: false });
    await setPet(user, petTotalExpFor(12), 5); // Lv10（節目と上限）
    expect((await rewards(user))[0]).toMatchObject({ level_cap: 10, at_level_cap: true });
    expect((await rewards(other)).map((r) => r.item_id)).toEqual([YUNO]);
    expect(await asUser(sql, null, async (tx) => [...(await tx`select * from public.my_pet_affection_rewards()`)])).toEqual([]);
  });
});

describe("呼び名", () => {
  it("入れる・変える・空で消す。前後の空白（全角も）は除く。本人だけが読める", async () => {
    const user = await newUser();
    const other = await newUser();
    expect(await myCallName(user)).toBeNull();
    expect(await setCallName(user, "  はなこ　")).toBe("はなこ");
    expect(await myCallName(user)).toBe("はなこ");
    expect(await myCallName(other)).toBeNull();
    expect(await setCallName(user, "たろう")).toBe("たろう");
    expect(await asUser(sql, other, async (tx) => [...(await tx`select * from public.user_call_names`)])).toEqual([]);
    expect(await asUser(sql, user, async (tx) => (await tx`select call_name from public.user_call_names`).map((r) => r.call_name))).toEqual(["たろう"]);
    expect(await setCallName(user, "　 ")).toBeNull();
    expect(await myCallName(user)).toBeNull();
    expect(await setCallName(user, null)).toBeNull();
    expect(await sql`select 1 from public.user_call_names where user_id = ${user}`).toHaveLength(0);
  });

  it(`${CALL_NAME_MAX_LENGTH} 文字まで。長すぎる・制御文字は拒否し、何も変えない。入れた値は例外の文に出さない`, async () => {
    const user = await newUser();
    const max = "あ".repeat(CALL_NAME_MAX_LENGTH);
    expect(await setCallName(user, max)).toBe(max);
    for (const [name, message] of [
      ["い".repeat(CALL_NAME_MAX_LENGTH + 1), "call name too long"],
      ["は\nな", "call name invalid"],
      ["は\tな", "call name invalid"],
    ] as const) {
      const error = await setCallName(user, name).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(message);
      expect(JSON.stringify(error)).not.toContain(name);
    }
    expect(await myCallName(user)).toBe(max);
  });

  it("ログインしていないと拒否する。利用者・anon は表へ直接書けない", async () => {
    const user = await newUser();
    await expect(asUser(sql, null, (tx) => tx`select public.set_call_name(${"x"})`)).rejects.toThrow(/^not authenticated$/);
    for (const attempt of [
      (tx: postgres.TransactionSql) => tx`insert into public.user_call_names (user_id, call_name) values (${user}, ${"x"})`,
      (tx: postgres.TransactionSql) => tx`update public.user_call_names set call_name = ${"x"}`,
      (tx: postgres.TransactionSql) => tx`delete from public.user_call_names`,
    ]) {
      await expect(asUser(sql, user, attempt)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", attempt)).rejects.toThrow(/permission denied/);
    }
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.user_call_names`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.my_call_name()`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.set_call_name(${"x"})`)).rejects.toThrow(/permission denied/);
  });

  it("アカウントを消すと、呼び名も消える", async () => {
    const user = await newUser();
    await setCallName(user, "はなこ");
    await sql`delete from auth.users where id = ${user}`;
    expect(await sql`select 1 from public.user_call_names where user_id = ${user}`).toHaveLength(0);
  });
});

describe("権限と RLS", () => {
  it("新しい表は RLS が有効で強制。利用者が呼べるのは、読む 2 つと呼び名を決める 1 つだけ", async () => {
    expect(await sql`select relname from pg_class where relname = 'user_call_names' and relrowsecurity and relforcerowsecurity`).toHaveLength(1);
    const user = await newUser();
    for (const call of [
      (tx: postgres.TransactionSql) => tx`select * from public.pet_affection_reward_settings()`,
      (tx: postgres.TransactionSql) => tx`select public.pet_level_cap_for_stage(1)`,
      (tx: postgres.TransactionSql) => tx`select public.pet_level_cap(${user}, ${YUNO})`,
      (tx: postgres.TransactionSql) => tx`select public.pet_affection_title(5)`,
      (tx: postgres.TransactionSql) => tx`select public.call_name_max_length()`,
    ]) {
      await expect(asUser(sql, user, call)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", call)).rejects.toThrow(/permission denied/);
    }
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.my_pet_affection_rewards()`)).rejects.toThrow(/permission denied/);
    const granted = await sql`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
        and p.proname in ('pet_affection_reward_settings', 'pet_level_cap_for_stage', 'pet_level_cap', 'pet_affection_title',
                          'call_name_max_length', 'pet_affection_refresh_level', 'my_pet_affection_rewards', 'my_call_name', 'set_call_name')
      order by p.proname`;
    expect(granted.map((r) => r.proname)).toEqual(["my_call_name", "my_pet_affection_rewards", "set_call_name"]);
  });

  it("SECURITY DEFINER の新しい関数は search_path が空", async () => {
    const rows = await sql`
      select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
        and p.proname in ('pet_level_cap', 'pet_affection_refresh_level', 'my_pet_affection_rewards', 'my_call_name', 'set_call_name',
                          'award_bath_pet_exp', 'break_pet_milestone')`;
    expect(rows).toHaveLength(7);
    for (const r of rows) expect(r.proconfig).toContain('search_path=""');
  });

  it("利用者は自分の子のレベルや好感度を書き換えて上限を越えられない", async () => {
    const user = await newUser();
    for (const attempt of [
      (tx: postgres.TransactionSql) => tx`update public.user_pets set level = 50`,
      (tx: postgres.TransactionSql) => tx`insert into public.pet_affection (user_id, item_id, points) values (${user}, ${YUNO}, ${AFFECTION_STAGE_THRESHOLDS.at(-1)!})`,
    ]) {
      await expect(asUser(sql, user, attempt)).rejects.toThrow(/permission denied/);
    }
  });
});
