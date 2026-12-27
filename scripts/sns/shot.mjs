// 開発画面のスクショをスマホの大きさで撮る。先に別の画面で npm run dev を動かしておく。
//   node scripts/sns/shot.mjs /yado battle.png            ページの先頭
//   node scripts/sns/shot.mjs /yado battle.png "#battle"  指定した場所までスクロールして撮る
//   node scripts/sns/shot.mjs /yado battle.png "#battle" "バトル開始"  ボタンを押した後の画面を撮る
import { createRequire } from "node:module";
import { blockWrites } from "./shot-guard.mjs";
const { chromium, devices } = createRequire(import.meta.url)("playwright");
const [path, out, selector, press] = process.argv.slice(2);
if (!path?.startsWith("/") || !out) throw new Error('使い方: node scripts/sns/shot.mjs /yado 出力.png "#battle"');
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, locale: "ja-JP", timezoneId: "Asia/Tokyo", serviceWorkers: "block" });
  // 手元のアプリが DB につながっていても、撮影が訪問・登録として記録されないようにする
  const blocked = await blockWrites(context);
  const page = await context.newPage();
  // 開発中のパソコンの中だけを開く（本番サイトを開くと、訪問の計測に混ざるため）
  const res = await page.goto(`http://localhost:${process.env.PORT ?? 3000}${path}`, { waitUntil: "load" });
  if (!res?.ok()) throw new Error(`画面を開けませんでした（${res?.status()}）`);
  if (selector) await page.locator(selector).first().evaluate((e) => e.scrollIntoView({ block: "start", behavior: "instant" }));
  await page.waitForTimeout(1500);
  if (press) { await page.getByRole("button", { name: press }).first().click(); await page.waitForTimeout(2500); }
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.screenshot({ path: out });
  if (blocked.length) console.log(`止めた通信: ${blocked.join(", ")}`);
} finally { await browser.close(); }
