// 日本語の文を、読みやすいまとまり（文節に近い単位）に分ける。
// ブラウザの折り返し（word-break: auto-phrase）に頼らず、どの端末でも単語の途中で切れないようにするための部品。
// 区切る場所（その直後で切れてよい）:
//   - 「、」「。」「！」「？」「…」の直後
//   - 助詞（は・が・を・に・で・と・も・の・へ・や）の直後で、次の字が漢字・カタカナ・英数字のとき
//   - 「（」の直前、「）」の直後（次がひらがななら切らない。「）で」を離さない）
// 区切らない場所: ひらがなが続くところ、英数字や数字の途中。
// 結果を全部つなげると、元の文と同じになる（文字は増えも減りもしない）。

const KANJI = /[\u4E00-\u9FFF\u3005]/;
const KATAKANA = /[\u30A0-\u30FF]/;
const ASCII = /[A-Za-z0-9]/;
const PARTICLES = new Set(["は", "が", "を", "に", "で", "と", "も", "の", "へ", "や"]);
const HARD_END = new Set(["、", "。", "！", "？", "…", "・"]);

const isHiragana = (c: string) => /[\u3041-\u309F]/.test(c);

export function splitPhrases(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] as string;
    const next = chars[i + 1];
    if (c === "（" && cur !== "") {
      out.push(cur);
      cur = "";
    }
    cur += c;
    if (next === undefined) break;
    if (HARD_END.has(c)) {
      // 「…」の連続や「。」のあとの閉じかっこは、同じまとまりに入れる
      if (next === "）" || next === "」" || next === "…") continue;
      out.push(cur);
      cur = "";
    } else if (c === "）" || c === "」") {
      // 次がひらがな・句読点・閉じかっこのときは切らない（行頭に「で」「。」が来ないように）
      if (!isHiragana(next) && !HARD_END.has(next) && next !== "）" && next !== "」") {
        out.push(cur);
        cur = "";
      }
    } else if (PARTICLES.has(c) && (KANJI.test(next) || KATAKANA.test(next) || ASCII.test(next))) {
      out.push(cur);
      cur = "";
    }
  }
  if (cur !== "") out.push(cur);
  return out;
}
