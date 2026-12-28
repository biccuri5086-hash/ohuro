// X 用の画像（1600×900）のテンプレート 3 種: trouble（トラブル報告）・shot（画面のスクショ）・before-after（直す前と後）
import { BODY, DISPLAY, FONTS, esc, image, lines } from "./stage.mjs";
import { CHARACTERS, LOGO } from "./assets.mjs";

const char = (id) => image(CHARACTERS[id].file);
const BASE = `*{box-sizing:border-box;margin:0;word-break:auto-phrase}body{width:1600px;height:900px;overflow:hidden;position:relative;background:#fbf6f0;color:#22283a;font:700 34px/1.5 ${BODY}}
h1{font:400 76px/1.3 ${DISPLAY};color:#262c78}.tag{display:inline-block;background:#262c78;color:#fff;border-radius:99px;padding:8px 30px;font-size:30px}
.logo{position:absolute;right:44px;top:36px;width:150px}
.phone{background:#22283a;border-radius:52px;padding:14px;box-shadow:0 18px 40px #141a4544;overflow:hidden}.phone>*{width:100%;height:100%;border-radius:40px;display:block;object-fit:cover;object-position:top}
.empty{background:#e8e0f4;color:#3f4862;display:flex!important;align-items:center;justify-content:center;text-align:center;padding:30px;font-size:28px}`;
const page = (style, body) => `<!doctype html><html lang="ja"><meta charset="utf-8">${FONTS}<style>${BASE}${style}</style><body>${body}<img class="logo" src="${image(LOGO)}">`;
const phone = (file, hint) => `<div class="phone">${file ? `<img src="${image(file)}">` : `<div class="empty">ここにスクショ<br>${esc(hint)}</div>`}</div>`;

export function xHtml(p) {
  if (p.template === "trouble") {
    const box = (cls, label, text) => `<div class="box ${cls}" data-box><b>${label}</b><p data-fit>${lines(text)}</p></div>`;
    return page(
      `header{position:absolute;left:70px;top:52px;width:1220px}h1{margin-top:18px}
      .row{position:absolute;left:70px;right:70px;top:372px;display:grid;grid-template-columns:repeat(3,1fr);gap:28px}
      .box{height:320px;border-radius:32px;padding:30px 32px;background:#fff;border:5px solid}.box b{display:block;font:400 38px/1.2 ${DISPLAY};margin-bottom:16px}.box p{font-size:36px;line-height:1.5}
      .a{border-color:#8a5bd0}.a b{color:#6a3db3}.b{border-color:#f4a73b}.b b{color:#b9741a}.c{border-color:#5cc2b5}.c b{color:#23786d}
      .k{position:absolute;height:210px;bottom:6px;left:90px}.y{position:absolute;height:215px;bottom:2px;right:110px}
      .foot{position:absolute;left:0;right:0;bottom:62px;text-align:center;color:#3f4862;font-size:32px}`,
      `<header><span class="tag">開発トラブル日記</span><h1 data-fit>${lines(p.headline)}</h1></header>
      <div class="row">${box("a", "起きたこと", p.happened)}${box("b", "原因", p.cause)}${box("c", "直し方", p.fix)}</div>
      <img class="k" src="${char("kage")}"><img class="y" src="${char("yuno-cape")}"><p class="foot">おふろクエスト 開発中</p>`);
  }
  if (p.template === "before-after") {
    return page(
      `header{position:absolute;left:70px;top:150px;width:510px}h1{font-size:54px;margin:24px 0}.note{font-size:36px}
      .y{position:absolute;height:230px;left:70px;bottom:24px}
      .pair{position:absolute;right:210px;top:44px;display:flex;gap:56px;align-items:center}.pair figure{text-align:center}.pair .phone{width:345px;height:714px}
      figcaption{font:400 36px/1.2 ${DISPLAY};margin-bottom:18px}.arrow{font:400 70px/1 ${DISPLAY};color:#f4a73b;margin:0 -36px}.logo{right:28px;top:28px;width:140px}`,
      `<header><span class="tag">直す前 → 直した後</span><h1 data-fit>${lines(p.headline)}</h1><p class="note" data-fit>${lines(p.note)}</p></header>
      <img class="y" src="${char("yuno")}"><div class="pair"><figure><figcaption>まえ</figcaption>${phone(p.before, p.shotIdea)}</figure><span class="arrow">▶</span><figure><figcaption>あと</figcaption>${phone(p.after, p.shotIdea)}</figure></div>`);
  }
  if (p.template === "shot") {
    return page(
      `body{background:linear-gradient(120deg,#fbf6f0 55%,#f9dfae)}header{position:absolute;left:80px;top:150px;width:850px}h1{margin:28px 0}.note{font-size:40px}
      .phone{position:absolute;right:250px;top:46px;width:388px;height:808px}.y{position:absolute;height:270px;left:80px;bottom:20px}`,
      `<header><span class="tag">きょうの開発画面</span><h1 data-fit>${lines(p.headline)}</h1><p class="note" data-fit>${lines(p.note)}</p></header>
      <img class="y" src="${char("yuno")}">${phone(p.shot, p.shotIdea)}`);
  }
  throw new Error(`${p.id}: テンプレート「${p.template}」はありません（trouble / shot / before-after）`);
}
