import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { TRIAL_LINKS } from "@/components/lp2/config";
import { LP_LATER_NOTE, LP_SHOW_BATTLE } from "@/lib/lp-flags";

// 描画した HTML で確かめるため、画像の部品は置き換える
vi.mock("next/image", () => ({ default: (p: { alt?: string }) => createElement("img", { alt: p.alt ?? "" }) }));

// 新LP（/yado）の文言の安全確認。CLAUDE.md の禁止事項（効果の断定・未確定事項の確定・写真の扱い）を、
// ソースの文字列で機械的に守る。見た目の確認は PR のスクリーンショットで行う。
const page = readFileSync("src/app/yado/page.tsx", "utf8");
const parts = [page, readFileSync("src/components/lp2/Scenes.tsx", "utf8")].join("\n");

let html = "";
// タグを除いた文字（Ph が文を細かい span に分けるため、文言はこちらで確かめる）
const plain = (h: string) => h.replace(/<[^>]+>/g, "");
let text = "";
// html の a から b までを、タグを除いた文字で返す（a・b が無ければ失敗にする）
const between = (a: string, b: string) => {
  const i = html.indexOf(a);
  const j = html.indexOf(b, i);
  expect(i, a).toBeGreaterThan(-1);
  expect(j, b).toBeGreaterThan(i);
  return plain(html.slice(i, j));
};
beforeAll(async () => {
  const { default: YadoLp } = await import("@/app/yado/page");
  html = renderToStaticMarkup(YadoLp());
  text = plain(html);
});

describe("新LP（/yado）の文言", () => {
  it("効果・精度・入浴の証明を断定する言い回しがない", () => {
    for (const bad of ["科学的", "医学的", "効果が実証", "必ず入浴", "確実に", "革新", "次世代", "入浴を証明します", "入浴の証明です"]) {
      expect(parts, bad).not.toContain(bad);
    }
  });

  it("「今だけ」「追加条件なし」「追加チケット」など、既存特典の外の約束や期間の示唆がない", () => {
    for (const bad of ["今だけ", "期間限定", "二度と", "追加条件なし", "追加チケット", "全員にプレゼント"]) {
      expect(page, bad).not.toContain(bad);
    }
  });

  it("特典は「プレゼント予定」で、配信停止・削除の扱いと、変更の可能性を書いている", () => {
    expect(page).toContain("プレゼント予定");
    expect(page).toContain("配信停止・登録データの削除をした方は受け取れません");
    expect(page).toContain("登録したメールアドレスで受け取る予定です");
    // 内容・価格・時期が変わる可能性は、ページの末尾に1か所でまとめて書く（各所に（変わる場合があります）を並べない）
    expect(page).toContain("内容・価格・時期は、変わる場合があります");
  });

  it("タオル撮影は任意で、撮らなくても冒険は同じ・お金で飛ばせない・写真は集めず端末の外に出さない・証明ではない旨がある", () => {
    expect(page).toContain("撮らなくても？");
    expect(page).toContain("冒険は同じように進みます");
    expect(page).toContain("お金で撮影を飛ばせません");
    expect(page).toContain("写真は集めません");
    expect(page).toContain("端末の外に出しません");
    // 「開発中」の括弧書きで保証を弱めない。方針（端末の外に出さない）は言い切る。開発中であることはページ末尾にある
    expect(page).not.toContain("送信も保存もしない作りで開発中");
    expect(page).toContain("基本無料の予定。月額パス（590円の予定）と、限定衣装（500円〜の予定）は検討中。");
    expect(page).toContain("基本無料の予定です。");
    expect(page).toContain("入浴の証明ではありません");
    // 送り先を、はっきり書く（所有者の指示）。送る・保存すると読める書き方はしない
    expect(page).toContain("どこかに送られる？");
    expect(page).toContain("サーバーにも、外部のAIにも送りません");
    // ボーナスの量は仮の値（所有者の指示）。ボーナスの理由も書く
    expect(page).toContain("コインは25％アップ（1.25倍）で考えています（仮）");
    // 「写真は撮らなくてOK」の前に、なぜタオルの写真を撮るのか（入浴の一歩を応援したい）を先に伝える
    expect(page).toContain("お風呂に入る前に、タオルの写真を1枚。撮れたなら、もう一歩目は踏み出せている。その一歩を応援したくて、「パシャリボーナス」を出します。");
    expect(page.indexOf("その一歩を応援したくて")).toBeLessThan(page.indexOf("<dl className={s.reassure}"));
    expect(page).not.toContain("コインが少し多め");
    // 撮影を条件にする旧文言は戻さない
    expect(page).not.toContain("新しいダンジョンが開きます");
  });

  it("タオル撮影のボーナスは「パシャリボーナス」という名前で紹介する（見出し・説明・小見出しで同じ名前）", () => {
    expect(page).toContain("パシャリボーナス");
    expect(page).toContain("タオルをパシャリ。");
    expect(page).toContain("「パシャリボーナス」を出します。");
    expect(page).toContain('head: "パシャリボーナスは？"');
    // 旧名（パシャッ）を、ボーナスの名前として残さない
    expect(page).not.toContain("パシャッとボーナス");
    expect(page).not.toContain("タオルをパシャッ。");
  });

  it("フッターのアプリ名も、渡されたロゴ画像を使う（文字のままにしない）", () => {
    expect(page).toContain('<Image src={LOGO_WORDMARK} alt="おふろクエスト" width={120} height={97} className={s.footLogo} />');
    expect(page).not.toContain("<p className={s.footLogo}>");
  });

  it("データ収集を「一切」と言い切らない（メール・計測・入浴の自己申告は取り扱うため）", () => {
    for (const bad of ["一切収集", "一切集めません", "データ収集は一切", "何も収集しません"]) {
      expect(page, bad).not.toContain(bad);
    }
  });

  it("公開時期は「予定」で、変わる場合がある旨と一緒に書く", () => {
    expect(page).toContain("2027年春ごろ公開予定");
    expect(page).toContain("2027年春ごろの公開を予定しています");
  });

  it("課金は検討中として書き、パスでコインの増え方が変わる可能性と、コインの使い道（予定）を書く", () => {
    expect(page).toContain("月間パス（月額590円の予定）では、コイン・育成アイテム・限定アイテム・パス専用キャラクターの配布を検討中です");
    expect(page).toContain("ガチャに出ない限定衣装（1着500円、3点セット1,000円の予定）も検討中です");
    // 家具はお金で売らず、すべてコイン（所有者の決定）
    expect(page).toContain("家具は、すべてコインで買える予定です");
    expect(page).not.toContain("家具の販売");
    // パスでコインが増える方針（検討中）と食い違う「有料のガチャは入れない」系の断定は載せない
    expect(page).not.toContain("お金を払って引くガチャは");
    expect(page).toContain("ガチャ、家具の購入、お湯わらしの成長に使う予定です");
  });

  it("ガチャの品目は仲間と衣装だけ。家具はお店（ガチャから家具が出ると読める文言を戻さない）", () => {
    expect(page).toContain("ガチャで仲間と衣装を");
    expect(page).toContain("お店で家具を買って、飾る");
    expect(page).not.toContain("家具や衣装をそろえる");
  });

  it("流れが1本につながる：おふろ→カギ→冒険→コイン→使い道（お湯わらしの育成も使い道に入る）", () => {
    // 場面と「1・2・3…」をつなぐ1行
    expect(page).toContain("おふろ → 冒険 → コイン → つかう");
    // カギの出どころ（自己申告に基づく言い方。入浴の証明とは書かない）
    expect(page).toContain("入ったら、冒険のカギがもらえる。");
    expect(page).toContain("カギで、ダンジョンの扉が開く。");
    // コインの使い道：ガチャ・家具・お湯わらしの成長（決定済みの内容）
    expect(page).toContain("おふろの後、冒険でコインを集める");
    expect(page).toContain("お湯わらしを育てる");
    expect(page).toContain("冒険でためたコインで、汚れた湯宿を賑やかな町へ。");
  });

  it("人数のおまけは、所有者が決めた3段階（50人・100人・150人）だけ。「予定」で、数え方も書く", () => {
    expect(page).toContain("登録が増えると、おまけが増える予定です");
    expect(page).toContain("10連ガチャをもう1回");
    expect(page).toContain("15,000コイン");
    expect(page).toContain("限定の家具");
    expect(page).toContain("人数は、メールの確認まで終えた人の数です");
    expect(page).toContain("おまけは、事前登録したみんなに届く予定です");
    // 3段階の外の約束を作らない
    for (const bad of ["追加チケット", "達成特典", "200人", "300人", "500人"]) {
      expect(page, bad).not.toContain(bad);
    }
    expect((page.match(/\d+人/g) ?? []).filter((v) => ["50人", "100人", "150人"].includes(v))).toHaveLength(3);
  });

  it("ガチャの排出確率はアプリ内で見られる予定、と書く（数字はLPに出さない）", () => {
    expect(page).toContain("ガチャの排出確率は、アプリの中で見られる予定です");
    expect(page).not.toMatch(/0\.5%|SSR/);
  });


  it("写真の外部送信・サーバー保存を示唆する表現がない", () => {
    for (const bad of ["アップロード", "サーバーに保存", "クラウドに保存", "写真を送信してください", "顔写真", "全身"]) {
      expect(page, bad).not.toContain(bad);
    }
  });

  it("開発中の企画・イメージの注記を、湯宿の広がり（未実装の要素）に置き、フッターにも開発中と書いている", () => {
    // 同じ注記を何か所にも並べると作りかけに見えるため、要件（未実装要素への明記）を満たす2か所に絞る
    // 想定顧客の下見で「3か所まで」なら気にならないとの答えだったため、ページ全体の※注記は3つ以内に保つ
    expect(page.match(/※/g)?.length ?? 0).toBeLessThanOrEqual(3);
    // バトル等の注記（Issue #327）を足しても、描画したページ全体の※注記は3つ以内
    expect(text.match(/※/g)?.length ?? 0).toBeLessThanOrEqual(3);
    const yado = page.slice(page.indexOf('id="yado"'), page.indexOf('id="bonus"'));
    expect(yado).toContain("※開発中の企画・イメージです");
    const footer = page.slice(page.indexOf("<footer"));
    expect(footer).toContain("開発中のアプリです");
  });

  it("登録欄に、確認リンクで登録完了になる旨と確認メールの件名を書いている", () => {
    expect(page).toContain("届いた確認リンクを開くと、登録完了です");
    expect(page).toContain("【おふろクエスト】事前登録の確認をお願いします");
  });

  it("計測は既存の部品を使い、登録欄は #signup のままで、新しいイベント名を作っていない", () => {
    expect(page).toContain("HeroCta");
    expect(page).toContain("StickyCta");
    expect(page).toContain("TrackedSignupForm");
    expect(page).toContain('id="signup"');
    const cta = readFileSync("src/components/lp2/Cta.tsx", "utf8");
    expect(cta).toContain('track("cta_click")');
    expect(page).not.toMatch(/track\(\s*"/);
  });

  it("試遊のURLが未決のあいだは、入口のボタンを出さない（リンク切れ・仮のURLを置かない）", () => {
    expect(TRIAL_LINKS.yado === null || /^https:\/\//.test(TRIAL_LINKS.yado)).toBe(true);
    expect(TRIAL_LINKS.battle === null || /^https:\/\//.test(TRIAL_LINKS.battle)).toBe(true);
  });

  it("体験版（家具の配置）は端末の画面の中だけで動き、通信・記録をせず、開発中のデモと分かる注記がある", () => {
    const play = readFileSync("src/components/lp2/RoomPlayground.tsx", "utf8");
    for (const bad of ["fetch(", "XMLHttpRequest", "sendBeacon", "localStorage", "sessionStorage", "indexedDB", "track(", "/api/"]) {
      expect(play, bad).not.toContain(bad);
    }
    // 注記は湯宿の広がりの区切りに1つだけ置く（体験版と、作れる家具・衣装の両方に当てる）
    expect(page).toContain("※開発中の企画・イメージです。内容は変わる場合があります。");
    expect(page).toContain("<RoomPlayground />");
    expect(page).toContain("湯宿を試す");
    // おためしバトルのコードは残すが、凍結 D-323-2 のあいだは描画しない（Issue #327）
    expect(page).toContain("おためしバトル");
    expect(page).toContain("<BattleDemo />");
    expect(text).toContain("湯宿を試す");
    expect(html).toContain('id="room-playground"');
    expect(text).not.toContain("おためしバトル");
    expect(html).not.toContain('id="battle-demo"');
  });

  it("通知・課金は未定のまま書き、頻度や価格を作らない", () => {
    expect(page).toContain("先行公開（検討中）の約1週間前と、リリース日が決まったときの予定です。");
    expect(page).toContain("メールの配信停止リンクから、いつでも止められます");
    expect(page).toContain("基本無料の予定です。");
    expect(page).not.toMatch(/毎日.{0,6}通知|週\d回/);
    // 価格は所有者が決めた仮の値だけ（月額パス590円・衣装1着500円・3点1,000円）。ほかの金額を作らない
    expect((page.match(/\d[\d,]*円/g) ?? []).every((v) => ["590円", "500円", "1,000円"].includes(v))).toBe(true);
  });

  it("あさひぎつねは、ゆのすけの親友・お湯属性として紹介している（所有者が決めた設定）", () => {
    expect(page).toContain("あさひぎつねは、ゆのすけの親友。");
    expect(page).toContain("朝いちばんの湯けむりから生まれた、");
    expect(page).toContain("ぽかぽかのんびり屋。");
    expect(page).toContain("お湯属性");
  });

  it("運営者と連絡先は環境変数から表示し、名前やメールアドレスを書き込まない（未設定のあいだは出さない）", () => {
    expect(page).toContain("process.env.OPERATOR_NAME");
    expect(page).toContain("process.env.OPERATOR_CONTACT");
    expect(page).toContain("運営：");
    expect(page).toContain("お問い合わせ：");
    expect(page).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
  });

  it("見出しは「冒険にするアプリ」で、効果を約束する「楽しみになる」を使わない", () => {
    expect(page).toContain("冒険にするアプリ。");
    expect(page).not.toContain("楽しみになる");
    expect(page).not.toMatch(/入りたくなる|必ず入/);
  });

  it("お湯わらしの世界観：町をよごす「かげの精」を倒す筋と、属性の三すくみの図がある（責める言い方にしない）", () => {
    // 文は、意味のまとまりごとに折り返す（途中で切れない）よう、句ごとに分けて書いている
    for (const part of ["湯けむりから生まれた、", "湯宿の小さな住人たち。", "近ごろ、水を汚す", "「かげの精」が暴れ、", "町はお風呂どころではない…！", "ゆのすけたちと町を直し、", "元凶を倒そう。"]) {
      expect(page, part).toContain(part);
    }
    // 三すくみ（水→泡→お湯→水）の図。D-016 とおためしバトルの相性と同じ向き
    expect(page).toContain("属性は三すくみ。水は泡に強く、泡はお湯に強く、お湯は水に強い。");
    // 凍結 D-323-2 のあいだは、「倒そう」（バトルの約束）と相性の図を描画せず、町を直す話だけにする（Issue #327）
    expect(text).not.toContain("元凶を倒そう");
    expect(text).not.toContain("三すくみ");
    expect(html).not.toContain(">強い<");
    expect(text).toContain("ゆのすけたちと町を直し、");
    expect(text).toContain("にぎやかな町を取り戻そう。");
    // 入らないと町が汚れる、のような責める・焦らせる言い方はしない
    for (const bad of ["入らないと", "入らなかったら", "さぼると"]) {
      expect(page, bad).not.toContain(bad);
    }
  });

  it("文字を減らすための畳みと、最初に見える安心の一言がある（内容は畳んでも消さない）", () => {
    // 人数の数え方・受け取り方は畳むが、文言はページに残す
    expect(page).toContain("<summary>人数の数え方・受け取り方</summary>");
    expect(page).toContain("配信停止・登録データの削除をした方は受け取れません");
    // 写真の見出しの下で、撮らなくていいこと・端末の外に出さないことを先に見せる
    expect(page).toContain("撮らなくてもOK");
    expect(page).toContain("写真は端末の外に出しません");
    const ui = readFileSync("src/components/lp2/battle/Battle.tsx", "utf8");
    // 属性の相性（D-016：水→泡→お湯→水）をあそびかたで一言だけ見せる
    expect(ui).toContain("番人は水属性。");
    expect(ui).toContain("お湯は水に強い！");
  });

  it("登録欄の近くに、お知らせの頻度・解除・メールの使い道（プライバシーポリシーに沿う）を短く書く", () => {
    expect(page).toContain("お知らせは、先行公開の約1週間前と、リリース日が決まったときの予定。解除は、メールのリンクからいつでも。");
    // プライバシーポリシー 2（利用目的）・3（第三者への提供）の範囲だけを書く。「広告に使わない」などは書かない
    expect(page).toContain("メールアドレスは、お知らせなどのために使い、同意なく第三者に提供しません。");
    expect(page).not.toContain("広告に使いません");
  });

  it("ヘッダーのアプリ名は、ロゴ画像（代替テキストは「おふろクエスト」）で出し、文字では二重に出さない", () => {
    expect(page).toContain("LOGO_WORDMARK");
    expect(page).toContain('alt="おふろクエスト"');
    // ヘッダーの中で、アプリ名の文字を、もう一度出さない（読み上げが2回にならない）
    const header = page.slice(page.indexOf("<header"), page.indexOf("</header>"));
    expect(header).not.toContain(">おふろクエスト<");
  });

  it("見出しのふち文字の共通の装飾（.heroTitle・.beatWord・.titleLight）が残っている", () => {
    const css = readFileSync("src/app/yado/yado.module.css", "utf8");
    const m = css.match(/\.heroTitle,\s*\.beatWord,\s*\.titleLight\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();
    expect(m![1]).toContain("-webkit-text-stroke: 3px #3b1f4a");
    expect(m![1]).toContain("text-shadow");
  });

  it("おためしバトルは、タオルの説明（#key）のあと・湯宿の広がり（#yado）の前に置き、案内は「登録はいりません」（コードの位置。描画は凍結 D-323-2 のあいだしない）", () => {
    const key = page.indexOf('id="key"');
    const battle = page.indexOf('id="battle"');
    const yado = page.indexOf('id="yado"');
    expect(key).toBeGreaterThan(-1);
    expect(key).toBeLessThan(battle);
    expect(battle).toBeLessThan(yado);
    const ui = readFileSync("src/components/lp2/battle/Battle.tsx", "utf8");
    expect(ui).toContain("登録はいりません");
    expect(ui).not.toContain("登録も写真もいりません");
  });
  it("湯宿を試すでは、家具だけでなくお湯わらしも置いて動かせる（#217）", () => {
    const play = readFileSync("src/components/lp2/RoomPlayground.tsx", "utf8");
    for (const id of ["yuno", "awamoko", "mizuhane", "asahigitsune", "yuzunyan", "yuzukapi"]) {
      expect(play, id).toContain(`wara("${id}"`);
    }
    // 固定の飾りだった2体も、動かせる（置いた物と同じ仕組み）
    expect(play).not.toContain("petA");
    expect(play).toContain('kind: "yuzunyan"');
    expect(play).toContain("家具もお湯わらしも、タップして置いて、");
  });

  it("お湯わらしの説明は、夜の会話（紙芝居の最初）より前にある（#216）", () => {
    expect(page.indexOf('aria-labelledby="world-title"')).toBeGreaterThan(-1);
    expect(page.indexOf('aria-labelledby="world-title"')).toBeLessThan(page.indexOf('aria-labelledby="talk-title"'));
    expect(page.indexOf('aria-labelledby="talk-title"')).toBeLessThan(page.indexOf('aria-labelledby="beats-title"'));
  });

  it("紙芝居の5つの場面に、それぞれ一文があり、かげの精が湯宿をよごしたことが分かる（#216）。バトルの場面は、凍結 D-323-2 のあいだ描画しない（#327）", () => {
    const beats = page.slice(page.indexOf('aria-labelledby="beats-title"'), page.indexOf('id="key"'));
    expect(beats.match(/className=\{s\.beatNote\}/g)?.length).toBe(5);
    for (const part of ["湯宿を汚した", "「かげの精」が、", "立ちはだかる！"]) expect(beats, part).toContain(part);
    const shown = between('id="beats-title"', 'id="key"');
    expect(shown).not.toContain("バトル！");
    expect(shown).not.toContain("立ちはだかる！");
    // カギ・ダンジョンの場面（冒険スタート！）も、凍結 D-323-2 のあいだは描画しない（相談役の発言 2026-12-29「洞窟も隠す」）
    expect(beats).toContain("冒険スタート！");
    expect(shown).not.toContain("冒険スタート！");
    for (const part of ["めんどくさい夜。", "おふろへ！", "湯宿がにぎやか！"]) expect(shown, part).toContain(part);
  });
});

describe("/yado のおためしバトルを隠し、「順次追加予定」の注記も凍結中は出さない（Issue #327・D-323-7・D-327-1 の 6）", () => {
  it("隠し方は設定値 1 つ（LP_SHOW_BATTLE = false。凍結 D-323-2）で、バトルのコードは残し、ページも import したまま", () => {
    expect(LP_SHOW_BATTLE).toBe(false);
    expect(readFileSync("src/lib/lp-flags.ts", "utf8")).toContain("凍結 D-323-2");
    for (const f of ["Battle.tsx", "art.tsx", "battle.module.css", "demoState.ts", "engine.ts"]) {
      expect(existsSync(`src/components/lp2/battle/${f}`), f).toBe(true);
    }
    expect(page).toContain('import { BattleDemo } from "@/components/lp2/battle/Battle";');
  });

  it("おためしバトルの節・ボタンと、バトルの文言（FAQ の「おふろやバトルで」など）を描画しない", () => {
    for (const bad of ["おためしバトル", 'id="battle"', 'href="#battle"', 'id="battle-demo"', "おふろやバトルで", "バトル！", "元凶を倒そう", "番人は水属性", "登録はいりません"]) {
      expect(html, bad).not.toContain(bad);
      expect(text, bad).not.toContain(bad);
    }
    expect(text).not.toMatch(/バトル/);
    // FAQ のコインのため方は、おふろだけにする
    expect(text).toContain("おふろで、無料でためられる予定です。");
  });

  it("「順次追加予定」の注記は、凍結 D-323-2 のあいだは描画しない（相談役の発言 2026-12-29。D-327-1 の 6）。注記の定数とコードは残す", () => {
    expect(LP_LATER_NOTE).toBe("※バトル等の要素は、リリース後のアップデートで順次追加予定です（試作中）");
    // 描画したページのどこにも、注記と「順次追加」「アップデート」の約束を出さない
    expect(html).not.toContain(LP_LATER_NOTE);
    expect(html).not.toContain("data-later-note");
    for (const bad of ["順次追加", "アップデート", "追加予定"]) expect(text, bad).not.toContain(bad);
    // コードには残す（冒険スタートの場面と、冒険でコインを集める説明の 2 か所。どちらも設定値の分岐の中）
    expect(page.split("{LP_LATER_NOTE}").length - 1).toBe(2);
    const beatsSrc = page.slice(page.indexOf("冒険スタート！"), page.indexOf("湯宿がにぎやか！"));
    expect(beatsSrc).toContain("{LP_LATER_NOTE}");
    const coinsSrc = page.slice(page.indexOf("おふろの後、冒険でコインを集める"), page.indexOf("ガチャで仲間と衣装を"));
    expect(coinsSrc).toContain("{LP_LATER_NOTE}");
    expect(coinsSrc).toContain("{LP_SHOW_BATTLE ? (");
    const coins = between("おふろでコインを集める", "ガチャで仲間と衣装を");
    expect(coins).not.toContain(LP_LATER_NOTE);
    // 見出しは、凍結のあいだは「おふろでコインを集める」（冒険でコインを集めるとは描画しない。冒険の文はコードに残す）
    expect(coins).toContain("おふろでコインを集める");
    expect(text).not.toContain("冒険でコインを集める");
    expect(page).toContain('"おふろの後、冒険でコインを集める"');
  });

  it("町づくりの説明は隠さず、「リリース後に追加」の注記の対象に入れない（町はストア公開から遊べる予定。D-327-1 の提案）", () => {
    const world = between('id="world-title"', 'id="talk-title"');
    expect(world).toContain("ゆのすけたちと町を直し、");
    expect(world).not.toContain(LP_LATER_NOTE);
    const town = between("湯宿がにぎやか！", 'id="key"');
    // コインの出どころは、凍結 D-323-2 のあいだはおふろ（冒険の文はコードに残す）
    expect(page).toContain("冒険でためたコインで、汚れた湯宿を賑やかな町へ。");
    expect(town).toContain("おふろでためたコインで、汚れた湯宿を賑やかな町へ。");
    expect(town).not.toContain(LP_LATER_NOTE);
    const yado = between("ガチャで仲間と衣装を", 'id="bonus"');
    expect(yado).toContain("お店で家具を買って、飾る");
    expect(yado).not.toContain(LP_LATER_NOTE);
    // 開発中の表示は残す
    expect(yado).toContain("※開発中の企画・イメージです。内容は変わる場合があります。");
    expect(text).toContain("開発中のアプリです");
    expect(text).not.toContain("リリース後に追加");
  });

  it("特典（あさひぎつね・無料10連・人数のおまけ）の表示は、描画にも残る", () => {
    for (const part of ["無料10連ガチャ ＋ あさひぎつね", "限定お湯わらし", "あさひぎつね", "10連ガチャをもう1回", "15,000コイン", "限定の家具", "プレゼント予定"]) {
      expect(text, part).toContain(part);
    }
  });
});

describe("/yado の洞窟・ダンジョンの遊びの約束を、バトルと同じ設定値で隠し、かげの精の存在は見せる（Issue #327・D-327-1 の提案）", () => {
  it("洞窟・ダンジョン・カギ（扉を開けるもの）の文言と絵を描画しない。コードには残す", () => {
    expect(LP_SHOW_BATTLE).toBe(false);
    for (const word of ["洞窟", "ダンジョン", "カギ"]) {
      // 代替テキストも含め、描画した HTML 全体に出さない
      expect(html, word).not.toContain(word);
    }
    for (const part of ["入ったら、冒険のカギがもらえる。", "カギで、ダンジョンの扉が開く。", "冒険スタート！"]) expect(page, part).toContain(part);
    // ダンジョンの扉の背景（BG.dungeonB）を使う場面は、設定値の分岐の中にある
    const beat3 = page.indexOf("BG.dungeonB");
    expect(beat3).toBeGreaterThan(-1);
    expect(page.lastIndexOf("{LP_SHOW_BATTLE ? (", beat3)).toBeGreaterThan(page.indexOf('aria-labelledby="beats-title"'));
  });

  it("かげの精の存在と設定（町の水を汚す）は描画に残し、元凶はいずれ倒しに行く相手として見せる", () => {
    const world = between('id="world-title"', 'id="talk-title"');
    for (const part of ["近ごろ、水を汚す", "「かげの精」が暴れ、", "町はお風呂どころではない…！", "元凶のもとへは、いつか。"]) expect(world, part).toContain(part);
    // 戦う約束（倒そう）は出さない
    expect(world).not.toContain("倒そう");
  });

  it("コインの出どころは、おふろ（入ったら、コインがもらえる → おふろでためたコインで町を直す）", () => {
    const beats = between('id="beats-title"', 'id="key"');
    expect(beats).toContain("入ったら、コインがもらえる。");
    expect(beats).toContain("おふろでためたコインで、汚れた湯宿を賑やかな町へ。");
    expect(beats).not.toMatch(/科学的|必ず|確実に/);
  });
});
