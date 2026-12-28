import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FURNITURE_ITEMS } from "@/lib/game/furniture";

// アプリの家具のお店の画面（Issue #300）の検査。
// mobile/ の TypeScript は読み込まず、文字列として確かめる（tests/mobile/shared.test.ts と同じ理由）。
// 文言・エラーの後の読み直し・冪等キーの動きは tests/unit/app-furniture.test.ts、DB の規則は tests/db/furniture-shop.test.ts で確かめる。

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const shop = read("mobile/src/screens/ShopScreen.tsx");
const bath = read("mobile/src/screens/BathScreen.tsx");
const app = read("mobile/App.tsx");
const lib = read("src/lib/app/furniture.ts");
const code = (shop + lib).replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");

describe("行き方（受け入れ条件 1）", () => {
  it("ログイン後の「お店」を画面一覧から開く。最初に出すのはホーム", () => {
    expect(app).toContain('tab === "お店" ? (');
    expect(app.indexOf("<ShopScreen")).toBeGreaterThan(app.indexOf("} else if (!session) {"));
    expect(app).toMatch(/useState<Tab>\("ホーム"\)/);
  });

  it("入浴の画面から買い物へ誘わない", () => {
    expect(bath).not.toMatch(/お店|買[うえい]|家具|purchase_furniture|ShopScreen/);
  });

  it("急がせる・責める・断定する言い方をしない", () => {
    for (const word of ["残りわずか", "期間限定", "お得", "今だけ", "今すぐ", "急い", "売り切れ", "人気", "必ず", "残念", "科学的"]) {
      expect(code).not.toContain(word);
    }
  });
});

describe("DB の使い方（受け入れ条件 2・5）", () => {
  it("売っている品だけを読み、所持品は本人の行に絞る。表には直接書き込まない", () => {
    expect(shop).toMatch(/\.from\("furniture_catalog"\)\s*\.select\([^)]*\)\s*\.eq\("on_sale", true\)/);
    expect(shop).toMatch(/\.from\("user_items"\)\s*\.select\([^)]*\)\s*\.eq\("user_id", userId\)/);
    expect(shop).not.toMatch(/\.(insert|update|upsert|delete)\(\{/);
  });

  it("呼ぶ関数は残高と購入だけで、送るのは品目と冪等キーだけ（値段を送らない）", () => {
    expect([...shop.matchAll(/\.rpc\("([a-z_]+)"(?:, \{([^}]*)\})?\)/g)].map((m) => [m[1], m[2]?.trim()])).toEqual([
      ["my_coin_balance", undefined],
      ["purchase_furniture", "p_item_id: attempt.itemId, p_idempotency_key: attempt.key"],
    ]);
  });

  it("値段と買える数を、アプリの写しから出さない", () => {
    expect(code).not.toMatch(/FURNITURE_(ITEMS|SIZES|KINDS)|\b(500|1000|1500)\b/);
  });
});

describe("一覧（受け入れ条件 2・4・6・7）", () => {
  it("絵・名前・グレード・値段・持っている数と買える数・残高・仮の注記を出す", () => {
    for (const part of [
      "<FurnitureArt id={item.id} name={item.name} />",
      "{item.name}</Text>",
      "グレード: {item.gradeLabel}",
      "{formatCoins(item.price)} コイン",
      "持っている数: {item.owned} 個",
      "買える数: {item.limit} 個まで",
      "持っているコイン: ",
      "値段と買える数は仮のもの",
    ]) {
      expect(shop).toContain(part);
    }
  });

  it("押せないときは理由を文字で出し、送信中・表示が古いときも押せない", () => {
    expect(shop).toContain("cannotBuyReason(item, state.balance)");
    expect(shop).toContain("{reason && <Text");
    expect(shop).toContain("disabled={busy || loadFailed || (!left && reason !== null)}");
  });

  it("読み込めないときは、数を出さずに「読み込めませんでした」と再読み込みを出す", () => {
    expect(shop).toContain("useState<ShopState | null>(null)");
    expect(shop).toContain("お店を読み込めませんでした。");
    expect(shop).toContain('state.balance === null ? "読み込めませんでした"');
    expect(shop).toMatch(/\(loadFailed \|\| state\?\.balance === null\) && <Button label="再読み込み"/);
  });

  it("部屋に置く画面がまだ無いことを、一覧と確認の両方で伝える", () => {
    expect(shop.match(/部屋に置く画面は、まだ準備中です。/g)).toHaveLength(2);
    expect(code).not.toMatch(/置けます|飾れます|飾ろう|置こう/);
  });
});

describe("確認と購入（受け入れ条件 3・5）", () => {
  it("「買う」は確認を開くだけで、送るのは確認の中のボタンだけ。やめられる", () => {
    const open = shop.slice(shop.indexOf("const open ="), shop.indexOf("const send ="));
    expect(open).not.toContain("rpc(");
    expect(shop).toContain("onPress={() => open(item)}");
    expect(shop).toContain('label="コインを使って買う" primary onPress={() => onSend(attempt)}');
    expect(shop).toContain('"やめる"');
    expect(shop).toContain("purchaseConfirmText(attempt, balance)");
  });

  it("二度押しを防ぎ、送る前に同じキーを残し、結果が分かったときだけ捨てる", () => {
    expect(shop).toContain("useState(singleFlight)");
    expect(shop).toMatch(/const run = [^;]*?exclusive\(async \(\) => \{\s*setBusy\(true\);/);
    expect(shop.indexOf("unresolved.set(slot, sent)")).toBeLessThan(shop.indexOf("await buyFurniture("));
    expect(shop).toContain("if (result.settled) unresolved.delete(slot);");
    expect(shop.match(/newPurchaseAttempt\(/g)).toHaveLength(1);
  });

  it("送信中でも閉じられる（通信を待つ間も、入浴の画面へ行ける）", () => {
    expect(shop).toContain("onRequestClose={onClose}");
    expect(shop).toMatch(/onPress=\{onClose\} disabled=\{false\}/);
  });
});

describe("アクセシビリティ（受け入れ条件 8）", () => {
  it("役割・名前つきのラベル・押せない状態を伝え、高さは 48 以上。文字の拡大を止めない", () => {
    expect(shop).toContain('accessibilityRole="button"');
    expect(shop).toContain("accessibilityState={{ disabled }}");
    expect(shop).toContain("`${spokenPrefix}、${label}`");
    expect(shop).toContain("accessibilityViewIsModal");
    expect(shop).toMatch(/\bbutton: \{[^}]*minHeight: 48/);
    expect(shop).toMatch(/\bheader: \{[^}]*flexWrap: "wrap"/);
    expect(shop).not.toMatch(/allowFontScaling|maxFontSizeMultiplier|numberOfLines/);
  });

  it("文字と背景のコントラスト比は 4.5:1 以上", () => {
    const color = (style: string, key: string) => {
      const hex = new RegExp(`\\b${style}: \\{[^}]*\\b${key}: "#([0-9a-f]+)"`).exec(shop)![1]!;
      return hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    };
    const luminance = (hex: string) => {
      const [r, g, b] = [0, 2, 4].map((i) => {
        const v = parseInt(hex.slice(i, i + 2), 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [luminance(a), luminance(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const white = "ffffff";
    for (const [fg, bg] of [
      [color("text", "color"), white],
      [color("note", "color"), white],
      [color("primaryText", "color"), color("primary", "backgroundColor")],
      [color("disabledText", "color"), color("disabled", "backgroundColor")],
    ] as const) {
      expect(ratio(fg, bg), `${fg} / ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("家具の絵", () => {
  it("売っている 12 品すべてに絵があり、元の絵（素材台帳）と縮小した絵のハッシュが一致する", () => {
    const sha = (rel: string) => createHash("sha256").update(readFileSync(join(root, rel))).digest("hex");
    const manifest = JSON.parse(read("mobile/assets/furniture/manifest.json")) as {
      itemId: string; sources: { file: string; sha256: string }[]; asset: string; sha256: string;
    }[];
    const ledger = read("art/furniture.json");
    const art = read("mobile/src/shared/furnitureArt.ts");
    expect(manifest.map((m) => m.itemId).sort()).toEqual(FURNITURE_ITEMS.map((f) => f.id).sort());
    expect([...art.matchAll(/require\(/g)]).toHaveLength(12);
    for (const entry of manifest) {
      for (const source of entry.sources) {
        expect(sha(source.file)).toBe(source.sha256);
        expect(ledger).toContain(source.sha256);
      }
      expect(sha(entry.asset)).toBe(entry.sha256);
      expect(art).toContain(`${entry.itemId}: require("../../${entry.asset.replace("mobile/", "")}")`);
    }
  });

  it("のれんは、棒・左・右の 3 枚を 1 つにしている", () => {
    const noren = JSON.parse(read("mobile/assets/furniture/manifest.json")).find((m: { itemId: string }) => m.itemId === "furniture_noren_ume");
    expect(noren.sources.map((s: { file: string }) => s.file.split("/").pop())).toEqual(["noren-rod.webp", "noren-left.webp", "noren-right.webp"]);
  });
});
