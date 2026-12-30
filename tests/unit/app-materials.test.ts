import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePlayerLevel, playerLevelText } from "@/lib/app/level";
import {
  buyMaterial,
  cannotBuyMaterialReason,
  materialConfirmText,
  materialErrorMessage,
  materialShopItems,
  newMaterialAttempt,
  remainingText,
  unresolvedMaterialText,
  weekdaysText,
  type MaterialShopItem,
  type MaterialShopState,
} from "@/lib/app/materials";
import { isValidFurniturePurchaseKey } from "@/lib/game/furniture";

const row = {
  material_id: "yunohana",
  name: "湯の花",
  quantity: 10,
  price: 500,
  daily_limit: 2,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  required_player_level: 1,
  on_sale_today: true,
  remaining_today: 2,
  owned: 3,
};
const hana: MaterialShopItem = materialShopItems([row])![0]!;
const stateOf = (owned: number, balance: number | null = 1500): MaterialShopState => ({
  items: [{ ...hana, owned }],
  balance,
  player: { level: 1, expToNext: 100 },
});
const attempt = newMaterialAttempt(hana);
const NETWORK = "TypeError: Network request failed";
const ok = async () => ({ error: null });
const fail = (message: string) => async () => ({ error: { message } });
const notFound = async () => false;

describe("素材の売り場の表示（#309）", () => {
  it("DB の行の値をそのまま使い、読めない値があれば数を作らず失敗にする", () => {
    expect(materialShopItems([{ ...row, price: 720, remaining_today: 1 }])![0]).toMatchObject({ price: 720, remainingToday: 1, owned: 3 });
    for (const broken of [{ price: null }, { owned: "x" }, { weekdays: [] }, { weekdays: [8] }, { on_sale_today: null }]) {
      expect(materialShopItems([{ ...row, ...broken }])).toBeNull();
    }
    expect(materialShopItems(null)).toBeNull();
  });

  it("売る曜日と、今日あと何個買えるかを出す", () => {
    expect(weekdaysText(hana.weekdays)).toBe("毎日");
    expect(weekdaysText([6, 3])).toBe("水曜・土曜");
    expect(remainingText(hana)).toBe("今日あと買える数: 20 個（2 回分）");
    expect(remainingText({ ...hana, remainingToday: 0 })).toBe("今日あと買える数: 0 個");
    expect(remainingText({ ...hana, onSaleToday: false })).toBe("今日は売っていません。");
  });

  it("レベル・曜日・上限・残高で買えない理由を出し、残高ちょうどなら買える", () => {
    expect(cannotBuyMaterialReason(hana, 500, null)).toBeNull();
    expect(cannotBuyMaterialReason(hana, 499, 1)).toBe("コインが 1 足りないので、いまは買えません。");
    expect(cannotBuyMaterialReason(hana, null, 1)).toContain("読み込めていない");
    expect(cannotBuyMaterialReason({ ...hana, remainingToday: 0 }, 9999, 1)).toBe("今日の分は、もう買いました。");
    expect(cannotBuyMaterialReason({ ...hana, onSaleToday: false, weekdays: [3, 6] }, 9999, 1)).toBe(
      "今日は売る日ではありません。売る日は水曜・土曜です。",
    );
    const dama = { ...hana, requiredPlayerLevel: 10 };
    expect(cannotBuyMaterialReason(dama, 9999, 9)).toBe("プレイヤーレベル 10 から買えます。いまは 9 です。");
    expect(cannotBuyMaterialReason(dama, 9999, 10)).toBeNull();
    expect(cannotBuyMaterialReason(dama, 9999, null)).toContain("レベルを読み込めていない");
  });

  it("確認では、買う数・使うコイン・残りを出す。冪等キーは家具と同じ形で毎回違う", () => {
    expect(materialConfirmText(attempt, 2000)).toBe(
      "湯の花 10 個で 500 コインを使います。持っているコインは 2,000 で、買うと残りは 1,500 です。",
    );
    expect(isValidFurniturePurchaseKey(attempt.key)).toBe(true);
    expect(newMaterialAttempt(hana).key).not.toBe(attempt.key);
  });

  it("プレイヤーレベルは DB の値を出し、読めなければレベル 1 と言わない", () => {
    expect(playerLevelText(parsePlayerLevel({ level: 3, exp: 200, exp_to_next: 100 }))).toBe(
      "プレイヤーレベル: 3（次のレベルまで経験値 100）",
    );
    expect(parsePlayerLevel([{ level: 2, exp_to_next: 100 }])).toEqual({ level: 2, expToNext: 100 });
    for (const broken of [null, [], { level: null, exp_to_next: 100 }]) {
      expect(playerLevelText(parsePlayerLevel(broken))).toBe("プレイヤーレベル: 読み込めませんでした");
    }
  });
});

describe("DB のエラーの文言", () => {
  it("購入の関数が返すエラーを、すべて日本語にする（DB の文言と食い違わない）", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261229100000_material_shop.sql"), "utf8");
    const raised = new Set(
      ["purchase_material_at", "purchase_material"].flatMap((name) => {
        const from = sql.indexOf(`create function public.${name}(`);
        return [...sql.slice(from, sql.indexOf("$$;", from)).matchAll(/raise exception '([^']+)'/g)].map((m) => m[1]!);
      }),
    );
    expect(raised.size).toBe(8);
    for (const message of raised) expect(materialErrorMessage(message), message).toMatch(/[ぁ-ん]/);
    expect(materialErrorMessage(NETWORK)).toBeNull();
  });
});

describe("素材を買う操作の後", () => {
  it("成功したら、持っている数と残りを伝える", async () => {
    expect(await buyMaterial(attempt, ok, async () => stateOf(13, 1000), notFound)).toEqual({
      settled: true,
      message: "「湯の花 10 個」を買いました。持っている数は 13 個、残りのコインは 1,000 です。",
    });
    expect((await buyMaterial(attempt, ok, async () => null, notFound)).message).toMatch(/買いました.*「再読み込み」を押して/);
  });

  it("DB が拒否したら理由を伝えて終わりにする", async () => {
    expect(await buyMaterial(attempt, fail("daily limit reached"), async () => stateOf(3), notFound)).toEqual({
      settled: true,
      message: "今日買える分は、もう買っています。コインは減っていません。",
    });
  });

  it("応答が届かず履歴にも無いときは、持っている数が増えていても買えたと言わない", async () => {
    const lost = async () => {
      throw new Error("offline");
    };
    for (const call of [fail(NETWORK), lost]) {
      const { settled, message } = await buyMaterial(attempt, call, async () => stateOf(13), notFound);
      expect(settled).toBe(false);
      expect(message).toContain("まだ分かっていません");
      expect(message).not.toMatch(/買いました|買えていました|買えませんでした|減っていません/);
    }
    const unreadable = await buyMaterial(attempt, fail(NETWORK), async () => null, async () => Promise.reject(new Error("x")));
    expect(unreadable.settled).toBe(false);
    expect(unreadable.message).toContain("「再読み込み」を押して");
  });

  it("応答が届かなくても、このキーの履歴があれば買えていたと伝える", async () => {
    const result = await buyMaterial(attempt, fail(NETWORK), async () => stateOf(13), async () => true);
    expect(result.settled).toBe(true);
    expect(result.message).toContain("応答は届きませんでしたが、「湯の花 10 個」は買えていました。");
  });

  it("やり直しでログイン切れになっても、前に送った分は分からないままにする", async () => {
    const again = await buyMaterial({ ...attempt, sent: true }, fail("not authenticated"), async () => stateOf(3), notFound);
    expect(again.settled).toBe(false);
    expect((await buyMaterial(attempt, fail("not authenticated"), async () => stateOf(3), notFound)).settled).toBe(true);
    expect(unresolvedMaterialText(attempt)).toContain("買えていれば何も減りません");
  });
});
