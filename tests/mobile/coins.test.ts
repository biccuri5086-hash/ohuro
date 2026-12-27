import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// アプリのコインの表示（Issue #271）の検査。ファイルの中身を文字列として確かめる（tests/mobile/shared.test.ts と同じ理由）。
// 付与の規則は tests/db/bath-finish-coins.test.ts、表示の整形は tests/unit/app-coins.test.ts で確かめる。

const mobileDir = fileURLToPath(new URL("../../mobile/", import.meta.url));
const read = (rel: string) => readFileSync(join(mobileDir, rel), "utf8");
const bath = read("src/screens/BathScreen.tsx");
const coins = read("src/screens/useCoins.ts");

describe("コインの表示（#271）", () => {
  it("読み取りだけを行う（残高の関数と、本人の台帳のその記録の行）", () => {
    expect([...coins.matchAll(/\.rpc\(([^)]*)\)/g)].map((m) => m[1])).toEqual(['"my_coin_balance"']);
    expect([...coins.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1])).toEqual(["coin_ledger"]);
    expect(coins).toContain('.eq("bath_record_id", String(recordId))');
    expect(coins).toContain('.in("reason", [COIN_REASON_BATH_FINISH, COIN_REASON_PHOTO_BONUS])');
    expect(coins).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });

  it("量を端末で決めない（設定値も数字も持たない）", () => {
    for (const src of [bath, coins, read("src/shared/app.ts")]) {
      expect(src).not.toContain("COIN_REWARD");
      expect(src).not.toMatch(/1,?000 ?コイン/);
    }
    expect(coins).toContain("parseCoinAmount(data.find((row) => row.reason === reason)?.amount)");
  });

  it("コインの読み取りは入浴の操作を待たせず、失敗しても入浴の記録の「再読み込み」と混ぜない", () => {
    expect(bath).not.toMatch(/await coins\./);
    expect(bath).toContain("void coins.showEarned(row.id);");
    expect(coins).not.toContain("setLoadFailed");
    expect(coins).not.toMatch(/throw /);
    expect(coins.match(/catch \{/g)).toHaveLength(2);
  });

  it("コインの表示は、開始・完了のボタンより下に置く（先延ばしを誘わない）", () => {
    const startButton = bath.indexOf('<Button label="いまからおふろに入る"');
    expect(startButton).toBeGreaterThan(0);
    for (const shown of ["{coins.earnedText", "{coins.balanceText"]) expect(bath.indexOf(shown)).toBeGreaterThan(startButton);
  });
});
