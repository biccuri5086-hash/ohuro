"use client";

import Image, { type StaticImageData } from "next/image";
import { useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { FURNITURE, type FurnitureId } from "@/components/lp/Furniture";
import { BG, CHAR } from "@/components/lp2/assets";
import { CHARACTERS, type CharacterId } from "@/components/lp/Characters";
import { BATTLE_ART } from "@/components/lp2/battle/art";
import { useCapeUnlocked } from "@/components/lp2/battle/demoState";
import { isFull } from "./room-limits";
import s from "./playground.module.css";

// 「湯宿を試す」体験版（開発中のデモ）。家具を置いて動かすだけで、通信も記録もしない（端末の画面の中だけで動く）。
// お湯わらしも家具と同じように置いて動かせる（家具と同じ仕組み）。
// 製品版の家具の種類・置ける場所・数は未確定なので、ここでは自由に動かせるイメージだけを見せる。
// 横視点の2Dルームと家具の配置は PRODUCT_REQUIREMENTS.md の GAME-2（確定）に沿う。

type FurnKind = Extract<FurnitureId, "marumado" | "hanakazari" | "bookshelf" | "andon" | "chabudai" | "rattan-chair" | "tansu" | "kago">;
type WaraKind = "yuno" | "awamoko" | "mizuhane" | "asahigitsune" | "yuzunyan" | "yuzukapi";
type Kind = FurnKind | WaraKind;

type Piece = { id: Kind; w: number; ratio: number; name: string; src: StaticImageData; wara: boolean };

// 幅は部屋の横幅に対する % 。縦横比は画像の比（部屋は 390:330）から出す。
const furn = (id: FurnKind, w: number, ratio: number): Piece => ({ id, w, ratio, name: FURNITURE[id].name, src: FURNITURE[id].src, wara: false });
const wara = (id: WaraKind, w: number, src: StaticImageData, name: string): Piece => ({ id, w, ratio: src.height / src.width, name, src, wara: true });
const ch = (id: CharacterId) => CHARACTERS[id].src;

const KINDS: Piece[] = [
  furn("marumado", 24, 512 / 493),
  furn("hanakazari", 9, 512 / 327),
  furn("bookshelf", 32, 485 / 512),
  furn("andon", 11, 508 / 343),
  furn("chabudai", 31, 297 / 512),
  furn("rattan-chair", 26, 499 / 503),
  furn("tansu", 26, 434 / 512),
  furn("kago", 20, 335 / 512),
];
const WARA: Piece[] = [
  wara("yuno", 17, CHAR.yuno, "ゆのすけ"),
  wara("awamoko", 17, CHAR.awamoko, "あわもこ"),
  wara("mizuhane", 17, ch("mizuhane"), "みずはね"),
  wara("asahigitsune", 17, ch("asahigitsune"), "あさひぎつね"),
  wara("yuzunyan", 17, ch("yuzunyan"), "ゆずにゃん"),
  wara("yuzukapi", 20, ch("yuzukapi"), "ゆずかぴ"),
];
const ALL = [...KINDS, ...WARA];
const STAGE = 390 / 330; // 部屋の 横 ÷ 縦
const heightPct = (k: Piece) => k.w * k.ratio * STAGE;

type Item = { uid: number; kind: Kind; x: number; b: number }; // x: 左端 %, b: 下端 %

const START: Item[] = [
  { uid: 1, kind: "marumado", x: 38, b: 67.5 },
  { uid: 2, kind: "hanakazari", x: 74, b: 75.3 },
  { uid: 3, kind: "bookshelf", x: 3, b: 30 },
  { uid: 4, kind: "andon", x: 35, b: 30 },
  { uid: 5, kind: "chabudai", x: 44, b: 7 },
  { uid: 6, kind: "rattan-chair", x: 72, b: 16 },
  { uid: 7, kind: "yuzunyan", x: 52, b: 27 },
  { uid: 8, kind: "yuzukapi", x: 8, b: 5 },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const spec = (k: Kind) => ALL.find((q) => q.id === k)!;

export function RoomPlayground() {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ uid: number; px: number; py: number; x: number; b: number } | null>(null);
  const nextUid = useRef(100);
  const [items, setItems] = useState<Item[]>(START);
  const [sel, setSel] = useState<number | null>(null);
  const cape = useCapeUnlocked(); // おためしバトルの初勝利（このページを開いている間だけ）

  const move = (uid: number, x: number, b: number) =>
    setItems((cur) =>
      cur.map((it) => {
        if (it.uid !== uid) return it;
        const k = spec(it.kind);
        return { ...it, x: clamp(x, 0, 100 - k.w), b: clamp(b, 0, 100 - heightPct(k)) };
      }),
    );

  const add = (kind: Kind) => {
    // 上限まで置いてあるときは増やさず、置いてある物を選ぶ（どこにあるか分かるように）
    if (isFull(items, kind)) {
      setSel(items.findLast((it) => it.kind === kind)?.uid ?? null);
      return;
    }
    const n = items.length;
    const uid = nextUid.current++;
    const k = spec(kind);
    const item: Item = { uid, kind, x: clamp(34 + (n % 4) * 5, 0, 100 - k.w), b: clamp(12 + (n % 3) * 4, 0, 100 - heightPct(k)) };
    setItems((cur) => (isFull(cur, kind) ? cur : [...cur, item])); // 続けて速くタップしても上限を超えない
    setSel(uid);
  };

  const onDown = (e: PointerEvent<HTMLButtonElement>, it: Item) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { uid: it.uid, px: e.clientX, py: e.clientY, x: it.x, b: it.b };
    setSel(it.uid);
  };
  const onMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    const r = stage.current?.getBoundingClientRect();
    if (!d || !r) return;
    move(d.uid, d.x + ((e.clientX - d.px) / r.width) * 100, d.b - ((e.clientY - d.py) / r.height) * 100);
  };
  const onUp = () => {
    drag.current = null;
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, it: Item) => {
    const step = 2;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const v = d[e.key];
    if (v) {
      e.preventDefault();
      move(it.uid, it.x + v[0], it.b + v[1]);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      setItems((cur) => cur.filter((q) => q.uid !== it.uid));
      setSel(null);
    }
  };

  const remove = () => {
    if (sel === null) return;
    setItems((cur) => cur.filter((q) => q.uid !== sel));
    setSel(null);
  };

  const picker = (k: Piece) => {
    const full = isFull(items, k.id);
    return (
      <li key={k.id}>
        <button
          type="button"
          data-play="pick"
          data-full={full || undefined}
          className={s.pick}
          aria-label={full ? `${k.name}。置いてあります。押すと選べます` : `${k.name}を置く`}
          onClick={() => add(k.id)}
        >
          <Image src={k.src} alt="" sizes="56px" className={s.pickImg} />
          <span>{k.name}</span>
        </button>
      </li>
    );
  };

  return (
    <div className={s.wrap} id="room-playground">
      {cape && (
        <div className={s.cape} role="status">
          {BATTLE_ART.wearing && <Image src={BATTLE_ART.wearing} alt="湯上がりケープを着た姿のイメージ（開発中のデモ）" sizes="72px" className={s.capeImg} />}
          <p>
            <b>初勝利の報酬『湯上がりケープ』</b>
            <span>{BATTLE_ART.wearing ? "デモの着用イメージです" : "着用イメージは準備中です（開発中のデモ）"}</span>
          </p>
        </div>
      )}
      <div className={s.stage} data-play="stage" ref={stage} onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}>
        <Image src={BG.yadoRoom} alt="" fill sizes="(min-width: 600px) 560px, 100vw" className={s.bg} style={{ objectPosition: "50% 62%" }} />
        {items.map((it) => {
          const k = spec(it.kind);
          return (
            <button
              key={it.uid}
              type="button"
              data-play="item"
              className={`${s.item} ${sel === it.uid ? s.on : ""}`}
              style={{ left: `${it.x}%`, bottom: `${it.b}%`, width: `${k.w}%`, zIndex: 100 - Math.round(it.b) }}
              aria-label={`${k.name}。ドラッグか矢印キーで動かせます`}
              onPointerDown={(e) => onDown(e, it)}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              onKeyDown={(e) => onKey(e, it)}
            >
              <Image src={k.src} alt="" sizes="140px" draggable={false} className={s.itemImg} />
            </button>
          );
        })}
      </div>

      <p className={s.hint}>
        <span className={s.nb}>家具もお湯わらしも、タップして置いて、</span>
        <span className={s.nb}>ドラッグで動かそう。</span>
      </p>

      <p className={s.trayHead}>家具</p>
      <ul className={s.tray} aria-label="置ける家具（イメージ）">
        {KINDS.map(picker)}
      </ul>

      <p className={s.trayHead}>お湯わらし</p>
      <ul className={s.tray} aria-label="置けるお湯わらし（イメージ）">
        {WARA.map(picker)}
      </ul>

      <div className={s.actions}>
        <button type="button" data-play="remove" className={s.sub} onClick={remove} disabled={sel === null}>
          しまう
        </button>
        <button
          type="button"
          data-play="reset"
          className={s.sub}
          onClick={() => {
            setItems(START);
            setSel(null);
          }}
        >
          はじめにもどす
        </button>
      </div>

    </div>
  );
}
