import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buyFurniture,
  cannotBuyReason,
  furnitureErrorMessage,
  isUnresolved,
  newPurchaseAttempt,
  newPurchaseKey,
  purchaseConfirmText,
  shopItems,
  unresolvedText,
  type ShopItem,
  type ShopState,
} from "@/lib/app/furniture";
import { singleFlight } from "@/lib/app/pets";
import { isValidFurniturePurchaseKey } from "@/lib/game/furniture";

const andon: ShopItem = { id: "furniture_andon_ume", name: "梅の行灯", gradeLabel: "梅", price: 500, limit: 5, owned: 1, requiredPlayerLevel: 1 };
const stateOf = (owned: number, balance: number | null = 1500): ShopState => ({ items: [{ ...andon, owned }], balance, playerLevel: 1 });
const attempt = newPurchaseAttempt(andon);
const resend = { ...attempt, sent: true };
const NETWORK = "TypeError: Network request failed";
const ok = async () => ({ data: { price: 500 }, error: null });
const fail = (message: string) => async () => ({ error: { message } });

describe("一覧（受け入れ条件 2・6）", () => {
  const row = { item_id: andon.id, name: andon.name, grade: "ume", price: 720, purchase_limit: 4, required_player_level: 1 };

  it("値段と買える数は DB の値をそのまま使い、持っている数は品目ごとに数える", () => {
    expect(shopItems([row], [{ item_id: andon.id }, { item_id: andon.id }, { item_id: "furniture_kago_ume" }])).toEqual([
      { ...andon, price: 720, limit: 4, owned: 2 },
    ]);
    expect(shopItems([row], [])![0]!.owned).toBe(0);
  });

  it("値段か買える数が読めなければ、数を作らず失敗にする。知らないグレードは「不明」にする", () => {
    expect(shopItems([{ ...row, required_player_level: null }], [])).toBeNull();
    expect(shopItems([{ ...row, price: null }], [])).toBeNull();
    expect(shopItems([{ ...row, purchase_limit: "x" }], [])).toBeNull();
    expect(shopItems([{ ...row, grade: "new" }], [])![0]!.gradeLabel).toBe("不明");
  });
});

describe("買えるか・確認（受け入れ条件 3・4）", () => {
  it("残高ちょうどなら買え、1 足りない・上限・残高が読めないときは理由を出す", () => {
    expect(cannotBuyReason(andon, 500, 1)).toBeNull();
    expect(cannotBuyReason(andon, 499, 1)).toBe("コインが 1 足りないので、いまは買えません。");
    expect(cannotBuyReason({ ...andon, owned: 5 }, 9999, 1)).toBe("買えるのは 5 個までです。もう 5 個持っています。");
    expect(cannotBuyReason(andon, null, 1)).toContain("読み込めていない");
  });

  it("必要なプレイヤーレベルに足りなければ理由を出す。レベル 1 の物は、レベルが読めなくても買える（#309）", () => {
    const take = { ...andon, requiredPlayerLevel: 5 };
    expect(cannotBuyReason(take, 2000, 4)).toBe("プレイヤーレベル 5 から買えます。いまは 4 です。");
    expect(cannotBuyReason(take, 2000, 5)).toBeNull();
    expect(cannotBuyReason(take, 2000, null)).toContain("レベルを読み込めていない");
    expect(cannotBuyReason(andon, 2000, null)).toBeNull();
  });

  it("使うコインと、買った後の残りを出す", () => {
    expect(purchaseConfirmText(attempt, 2000)).toBe("500 コインを使います。持っているコインは 2,000 で、買うと残りは 1,500 です。");
  });
});

describe("冪等キー（受け入れ条件 5）", () => {
  it("DB が受け取れる形で、確認を開くたびに違う", () => {
    const keys = Array.from({ length: 200 }, newPurchaseKey);
    expect(keys.every(isValidFurniturePurchaseKey)).toBe(true);
    expect(new Set(keys).size).toBe(200);
    expect(newPurchaseAttempt(andon).key).not.toBe(attempt.key);
  });

  it("乱数が 0 でも、DB が受け取れる形のまま", () => {
    const original = Math.random;
    Math.random = () => 0;
    try {
      expect(isValidFurniturePurchaseKey(newPurchaseKey())).toBe(true);
    } finally {
      Math.random = original;
    }
  });

  it("二度押しでも 1 回だけ送る", async () => {
    const exclusive = singleFlight();
    let calls = 0;
    const press = () =>
      exclusive(async () => {
        await buyFurniture(attempt, async () => (calls++, ok()), async () => stateOf(2));
      });
    expect(await Promise.all([press(), press()])).toEqual([true, false]);
    expect(calls).toBe(1);
  });
});

describe("DB のエラーの文言（受け入れ条件 4）", () => {
  it("購入の関数が返すエラーを、すべて日本語にする（DB の文言と食い違わない）", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261229090000_player_level.sql"), "utf8");
    const from = sql.indexOf("create or replace function public.purchase_furniture(");
    const raised = [...sql.slice(from, sql.indexOf("$$;", from)).matchAll(/raise exception '([^']+)'/g)].map((m) => m[1]!);
    expect(raised).toHaveLength(8);
    for (const message of raised) expect(furnitureErrorMessage(message), message).toMatch(/[ぁ-ん]/);
    expect(new Set(raised.map((m) => furnitureErrorMessage(m))).size).toBe(7);
  });

  it("知らないエラーは分類しない", () => {
    for (const message of [NETWORK, undefined]) expect(furnitureErrorMessage(message)).toBeNull();
  });
});

describe("買う操作の後（受け入れ条件 4・5・7）", () => {
  it("成功したら、DB が記録した値段・持っている数・残りを伝え、置けるとは言わない", async () => {
    const result = await buyFurniture(attempt, async () => ({ data: { price: 700 }, error: null }), async () => stateOf(2));
    expect(result).toEqual({
      settled: true,
      message: "「梅の行灯」を 700 コインで買いました。部屋の画面で枠に置く操作ができます。持っている数は 2 個、残りのコインは 1,500 です。",
    });
    expect((await buyFurniture(attempt, ok, async () => stateOf(2, null))).message).toMatch(/持っている数は 2 個です。$/);
  });

  it("買えた後の読み直しに失敗したら、買えたことと、表示を確かめられないことの両方を伝える", async () => {
    const result = await buyFurniture(attempt, ok, async () => null);
    expect(result.settled).toBe(true);
    expect(result.message).toMatch(/買いました.*「再読み込み」を押して/);
  });

  it("DB が拒否したら理由を伝えて終わりにし（次は新しいキー）、必ず読み直す", async () => {
    let reloads = 0;
    const result = await buyFurniture(attempt, fail("insufficient coins"), async () => (reloads++, stateOf(1, 100)));
    expect(result).toEqual({ settled: true, message: "コインが足りないため、買えませんでした。コインは減っていません。" });
    expect(reloads).toBe(1);
  });

  it("通信エラー・例外では、買えたとも買えていないとも言わず、同じ購入のやり直しに残す", async () => {
    const lost = async () => {
      throw new Error("offline");
    };
    for (const call of [fail(NETWORK), lost]) {
      for (const state of [stateOf(1), null]) {
        const { settled, message } = await buyFurniture(attempt, call, async () => state);
        expect(settled).toBe(false);
        expect(message).toContain("買えたかどうか、まだ分かっていません");
        expect(message).not.toMatch(/買いました|買えませんでした|減っていません/);
        expect(message).toContain(state ? "送る前が 1 個、いまが 1 個" : "「再読み込み」を押して");
      }
    }
  });

  it("応答が届かなくても、読み直して数が増えていれば「買えたようです」と伝える", async () => {
    const { settled, message } = await buyFurniture(attempt, fail(NETWORK), async () => stateOf(2));
    expect(settled).toBe(true);
    expect(message).toContain("1 個から 2 個に増えています");
  });

  it("やり直しでログイン切れになっても、前に送った分は分からないままにする（1 回目なら終わりにする）", async () => {
    const again = await buyFurniture(resend, fail("not authenticated"), async () => stateOf(1));
    expect(again.settled).toBe(false);
    expect(again.message).toMatch(/ログインし直して.*まだ分かっていません/);
    expect((await buyFurniture(attempt, fail("not authenticated"), async () => stateOf(1))).settled).toBe(true);
  });

  it("結果が分からない間に売り終わったら、数を作らずに一覧に無いと伝える", async () => {
    const { message } = await buyFurniture(attempt, fail(NETWORK), async () => ({ items: [], balance: 0, playerLevel: 1 }));
    expect(message).toContain("いまの一覧にありません");
    expect(message).not.toContain("いまが");
  });

  it("後から数が増えていれば、結果が分からない扱いをやめる", () => {
    expect(isUnresolved(resend, 1)).toBe(true);
    expect(isUnresolved(resend, 2)).toBe(false);
    expect(unresolvedText(resend, 1)).toContain("買えていれば何も減りません");
  });
});
