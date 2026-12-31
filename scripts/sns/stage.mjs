// Instagram 用の場面（HTML）と動き。時刻 t を渡すと必ず同じ絵になるので、1 コマずつ撮って動画にできる。
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BACKGROUNDS, CHARACTERS, CONCEPT_NOTE, LOGO } from "./assets.mjs";

export const ROOT = resolve(import.meta.dirname, "../..");
export const FADE = 0.2;
export const SIZES = { reel: { width: 1080, height: 1920 }, cards: { width: 1080, height: 1350 }, x: { width: 1600, height: 900 } };

const dataUri = (file) => {
  const path = resolve(ROOT, file);
  const type = file.split(".").pop().replace("jpg", "jpeg");
  return `data:image/${type};base64,${readFileSync(path).toString("base64")}`;
};
export const image = dataUri;
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const lines = (s) => esc(s).replace(/\n/g, "<br>");

const css = (p) => `<link rel="stylesheet" href="${pathToFileURL(join(ROOT, "node_modules/@fontsource", p))}">`;
export const FONTS = [
  "mochiy-pop-one/japanese-400.css", "mochiy-pop-one/latin-400.css",
  "zen-maru-gothic/japanese-700.css", "zen-maru-gothic/latin-700.css",
].map(css).join("");
export const DISPLAY = `"Mochiy Pop One","Zen Maru Gothic",sans-serif`;
export const BODY = `"Zen Maru Gothic",sans-serif`;

/** 場面の開始時刻と全体の長さ（秒） */
export function timeline(scenes) {
  const starts = [];
  let t = 0;
  for (const s of scenes) { starts.push(t); t += s.sec; }
  return { starts, total: t };
}

export function stageHtml(post, format) {
  const { width: W, height: H } = SIZES[format];
  const reel = format === "reel";
  // リールは上下と右端に Instagram のボタン・文字が重なるので、文字は内側に置く
  const L = reel
    ? { top: 300, font: 92, bubble: 640, char: 720, floor: 470, note: 400, logo: 200 }
    : { top: 110, font: 88, bubble: 400, char: 600, floor: 130, note: 44, logo: 160 };
  const { starts, total } = timeline(post.scenes);
  const scenes = post.scenes.map((s, i) => {
    const bg = BACKGROUNDS[s.bg], c = CHARACTERS[s.char];
    if (!bg || !c) throw new Error(`${post.id} 場面${i + 1}: 背景「${s.bg}」か キャラ「${s.char}」が一覧にありません（scripts/sns/assets.mjs）`);
    const puffs = c.steam ? Array.from({ length: 6 }, (_, k) => `<i class="puff" data-k="${k}"></i>`).join("") : "";
    return `<section class="scene" data-start="${starts[i]}" data-sec="${s.sec}" data-motion="${s.motion}">
      <div class="bg" style="background-image:url(${dataUri(bg.file)});background-position:${bg.pos}"></div><div class="veil"></div>
      <div class="floor"><div class="shadow"></div><img class="char" src="${dataUri(c.file)}" data-h="${Math.round(L.char * c.h)}">${puffs}</div>
      <h1>${lines(s.text)}</h1>${s.say ? `<p class="say">${lines(s.say)}</p>` : ""}
    </section>`;
  }).join("");
  return `<!doctype html><html lang="ja"><meta charset="utf-8">${FONTS}<style>
  *{box-sizing:border-box;margin:0}body{width:${W}px;height:${H}px;overflow:hidden;background:#141a45;position:relative}
  .scene{position:absolute;inset:0;opacity:0;overflow:hidden}.bg{position:absolute;inset:-3%;background-size:cover}
  .veil{position:absolute;inset:0;background:linear-gradient(#141a45cc 0,#141a4599 ${L.top + 220}px,#141a4500 ${L.top + 520}px)}
  h1{position:absolute;top:${L.top}px;left:40px;right:40px;text-align:center;font:400 ${L.font}px/1.35 ${DISPLAY};color:#fff;-webkit-text-stroke:18px #262c78;paint-order:stroke fill;white-space:nowrap}
  .say{position:absolute;top:${L.bubble}px;left:50%;background:#fbf6f0;color:#22283a;border:6px solid #b9741a;border-radius:44px;padding:22px 40px;font:700 50px/1.4 ${BODY};text-align:center;white-space:nowrap;z-index:2}
  .say:after{content:"";position:absolute;left:50%;bottom:-27px;width:36px;height:36px;background:#fbf6f0;border:solid #b9741a;border-width:0 6px 6px 0;transform:translateX(-50%) rotate(45deg)}
  .floor{position:absolute;left:50%;bottom:${L.floor}px;width:0;height:0}
  .char{position:absolute;bottom:0;left:0;max-width:none;transform-origin:50% 100%}
  .shadow{position:absolute;left:-210px;bottom:-26px;width:420px;height:56px;border-radius:50%;background:#141a4566;filter:blur(12px)}
  .puff{position:absolute;width:90px;height:90px;border-radius:50%;background:#fff;filter:blur(18px)}
  .note{position:absolute;left:0;right:0;bottom:${L.note}px;text-align:center;font:700 28px/1 ${BODY};color:#fff;-webkit-text-stroke:7px #141a45;paint-order:stroke fill}
  .logo{position:absolute;left:${reel ? 50 : 36}px;bottom:${reel ? L.note + 50 : 30}px;width:${L.logo}px}
  </style><body>${scenes}<img class="logo" src="${dataUri(LOGO)}"><p class="note">${CONCEPT_NOTE}</p>
  <script>
  const FADE=${FADE},TOTAL=${total},ease=x=>1-Math.pow(1-x,3),clamp=x=>Math.max(0,Math.min(1,x));
  const back=x=>{x=clamp(x);const c=1.7;return 1+(c+1)*Math.pow(x-1,3)+c*Math.pow(x-1,2)};
  const TAU=Math.PI*2;
  function pose(m,t){ // x,y: px / sx,sy: 伸び縮み / r: 傾き / k: 足元を固定したまま上半分を揺らす
    const b=Math.sin(TAU*t/2.4),p={x:0,y:0,sx:1-.012*b,sy:1+.02*b,r:0,k:1.2*Math.sin(TAU*t/3.1)};
    if(m==="hop"){const c=(t%1.15)/1.15,j=c<.6?Math.sin(Math.PI*c/.6):0,sq=c>=.6?Math.sin(Math.PI*(c-.6)/.4):0;p.y=-90*j;p.sy=1+.05*j-.08*sq;p.sx=1-.03*j+.06*sq;p.k=0}
    if(m==="sway"){p.r=4*Math.sin(TAU*t/2.4);p.k=2.5*Math.sin(TAU*t/2.4-.5)}
    if(m==="sink"){const d=ease(clamp((t-.3)/1.4));p.sy=1-.1*d+.012*b;p.sx=1+.07*d;p.r=5*d;p.y=14*d}
    if(m==="shake"){const e=Math.max(0,1-(t%1.5)/.7);p.x=16*e*Math.sin(TAU*t*5);p.r=2*e*Math.sin(TAU*t*5)}
    if(m==="float"){p.y=-26-24*Math.sin(TAU*t/2.8);p.r=2.5*Math.sin(TAU*t/3.6)}
    return p}
  // 絵の透明な余白を測って切り取り、足元を地面にそろえる
  window.ready=(async()=>{for(const im of document.querySelectorAll(".char")){await im.decode();
    const w=im.naturalWidth,h=im.naturalHeight,cv=Object.assign(document.createElement("canvas"),{width:w,height:h}),x=cv.getContext("2d");x.drawImage(im,0,0);
    const d=x.getImageData(0,0,w,h).data;let a=w,b=h,c=0,e=0;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++)if(d[(j*w+i)*4+3]>40){a=Math.min(a,i);c=Math.max(c,i+1);b=Math.min(b,j);e=Math.max(e,j+1)}
    const o=Object.assign(document.createElement("canvas"),{width:c-a,height:e-b});o.getContext("2d").drawImage(cv,-a,-b);
    const H=Math.min(+im.dataset.h,.74*innerWidth*(e-b)/(c-a));im.src=o.toDataURL();im.style.height=H+"px";im.closest(".scene").dataset.top=H;await im.decode()}
    // 吹き出しは、キャラの頭のすぐ上に置く
    document.querySelectorAll(".say").forEach(y=>{const s=y.closest(".scene"),fl=innerHeight-parseFloat(getComputedStyle(s.querySelector(".floor")).bottom);const h1=s.querySelector("h1");
      y.style.top=Math.max(h1.offsetTop+h1.offsetHeight+24,fl-s.dataset.top-y.offsetHeight-50)+"px"})})();
  window.seek=(T,still)=>{document.querySelectorAll(".scene").forEach((s,i,all)=>{
    const st=+s.dataset.start,sec=+s.dataset.sec,t=T-st,m=s.dataset.motion,on=t>=-1e-6&&t<sec+FADE;
    s.style.opacity=on?(i===0||still?1:clamp(t/FADE)):0; if(!on)return;
    // 次の場面が重なり始めたら、前の文字とキャラは消す（二重に見えるのを防ぐ）
    s.querySelectorAll("h1,.say,.floor").forEach(e=>e.style.visibility=t<sec?"visible":"hidden");
    s.querySelector(".bg").style.transform="scale("+(1+.02*t/sec)+")";
    const p=pose(m,t),inn=still||i===0&&m!=="pop"?1:back(t/.5),c=s.querySelector(".char");
    const pop=m==="pop"?inn:.85+.15*inn;
    c.style.transform="translateX(-50%) translate("+p.x+"px,"+p.y+"px) rotate("+p.r+"deg) skewX("+p.k+"deg) scale("+p.sx*pop+","+p.sy*pop+")";
    const sh=s.querySelector(".shadow");sh.style.transform="scale("+(1+p.y/400)*pop+")";
    s.querySelectorAll(".puff").forEach(q=>{const k=+q.dataset.k,u=((t+3)/3+k/6)%1;q.style.left=(-190+k*62+20*Math.sin(TAU*(u+k/3)))+"px";q.style.bottom=(330+300*u)+"px";q.style.opacity=.55*Math.sin(Math.PI*u);q.style.transform="scale("+(.6+u)+")"});
    const h=s.querySelector("h1");h.style.transform=still||i===0?"none":"translateY("+(-30*(1-ease(clamp(t/.4))))+"px)";
    const y=s.querySelector(".say");if(y){const u=still?1:clamp((t-.45)/.35);y.style.opacity=u>0?1:0;y.style.transform="translateX(-50%) scale("+(u>0?back(u):0)+")"}
  })};
  </script>`;
}

/** 文字が画面からはみ出していないかを調べる（はみ出した文を返す） */
export const overflowCheck = () => [...document.querySelectorAll("[data-fit],h1,.say")].filter((e) => {
  const range = document.createRange();
  range.selectNodeContents(e);
  const r = range.getBoundingClientRect(), box = e.closest("[data-box]")?.getBoundingClientRect() ?? { left: 30, right: innerWidth - 30, top: 0, bottom: innerHeight };
  return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1 || r.bottom > box.bottom + 1);
}).map((e) => e.textContent);
