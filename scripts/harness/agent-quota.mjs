// AI の利用枠の残量を取得・正規化する（D-040）。担当の自動選定（agent-router.mjs）が使う。
//
// 方針
// - 各サービスが公式に提供する手段だけを使う。認証情報ファイルの読み取り・非公開 API の直接呼び出しはしない
// - 取得できない・形式が想定と違う・古い情報は「不明」として扱い、推測で埋めない
// - 秘密情報を出力しない（このモジュールは残量の数値・時刻・取得元だけを扱う）
//
// 正規化した形（スナップショット）:
//   { agent, observedAt: ISO, source, windows: [{ window, remaining: 0〜1, resetsAt: ISO|null }] }
// remaining は「残り」の割合。使用率は 1 - 使用率 に変換する。

import { spawn, execFile } from "node:child_process";

const toIso = (v) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number" && Number.isFinite(v)) {
    // 秒・ミリ秒の両方を受け付ける（1e12 以上はミリ秒とみなす）
    return new Date(v > 1e12 ? v : v * 1000).toISOString();
  }
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

// 数値か空でない数値の文字列だけを数として読む（null・空文字・真偽値を 0 と読まない）
const num = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^\s*-?\d+(?:\.\d+)?\s*$/.test(v)) return Number(v);
  return null;
};

// Windows では npm で入れた CLI が codex.cmd・agy.cmd になり、直接は起動できない。
// シェルに任せず（shell: true は実行ファイルのパスの空白で失敗し、時間切れでシェルだけが終わって子が残る）、
// 固定のコマンドを自前で引用して `cmd.exe /d /s /c` で起動し、終了は `taskkill /t` で子ごと行う。
// コマンドと引数は設定ファイルの固定値だけで、利用者の入力は渡さない。テストでは viaCmd: false にして使わない。
const IS_WIN = process.platform === "win32";

// cmd.exe の引用では安全に表せない文字（含む値は起動しない）
const CMD_UNSAFE = /["%^&|<>()!\r\n\0]/;

/**
 * 起動の仕様（spawn の引数）を作る。viaCmd が偽なら、コマンドをそのまま直接起動する。
 * @returns {{file: string, args: string[], options: object}}
 */
export function launchSpec(command, args = [], { viaCmd = IS_WIN } = {}) {
  if (!viaCmd) return { file: command, args, options: {} };
  const quote = (v) => {
    const t = String(v);
    if (CMD_UNSAFE.test(t)) throw new Error("cmd.exe 経由で安全に起動できない文字を含むため起動しません");
    return t === "" || /\s/.test(t) ? `"${t}"` : t;
  };
  const line = [command, ...args].map(quote).join(" ");
  // /s は先頭と末尾の引用符を 1 組だけ外すため、全体をもう一度引用符で包む。windowsVerbatimArguments で再引用を防ぐ
  return { file: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], options: { windowsVerbatimArguments: true, windowsHide: true } };
}

/** 子プロセスを終わらせる。Windows の cmd.exe 経由では孫（codex・agy 本体）も含めて taskkill /t /f で終える */
export function killTree(child, { viaCmd = IS_WIN, exec = execFile } = {}) {
  if (!child || child.exitCode !== null || child.signalCode) return; // 終了済みの pid は再利用されうるため触らない
  try {
    if (viaCmd && child.pid) exec("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true }, () => {});
    child.kill();
  } catch {
    /* 終了済み */
  }
}

const fromUsedPercent = (p) => {
  const n = num(p);
  return n !== null && n >= 0 && n <= 100 ? 1 - n / 100 : null;
};

const fromUtilization = (u) => {
  const n = num(u);
  return n !== null && n >= 0 && n <= 1 ? 1 - n : null;
};

function snapshot(agent, source, observedAt, windows) {
  return { agent, source, observedAt: toIso(observedAt) ?? new Date().toISOString(), windows: windows.filter((w) => w.remaining !== null) };
}

// ---------- Claude Code ----------

/**
 * Claude Code のステータスライン入力（公式: statusLine コマンドに標準入力で渡される JSON）の rate_limits から。
 * five_hour・seven_day などの枠ごとに used_percentage（0〜100）と resets_at（Unix 秒）。
 * 枠は個別に欠けることがある（リセット後・Pro/Max 以外・最初の応答前）。欠けた枠は使わない。
 */
export function fromClaudeStatusline(input, observedAt = new Date().toISOString()) {
  const rl = input?.rate_limits ?? {};
  const windows = Object.entries(rl)
    .filter(([, w]) => w && typeof w === "object")
    .map(([window, w]) => ({ window, remaining: fromUsedPercent(w.used_percentage), resetsAt: toIso(w.resets_at) }));
  return snapshot("claude", "claude-statusline", observedAt, windows);
}

/**
 * claude.ai/code のクラウドセッションで、セッション管理ツール（list_events、kinds: rate_limit_event）が返す
 * 残量のイベントから。utilization は使用率（0〜1）、resetsAt は Unix 秒。
 * 製品のツールが返す値を使い、認証情報や非公開 API には触れない。項目名は公開文書がなく、変わりうる。
 */
export function fromClaudeRateLimitEvent(event) {
  const info = event?.rate_limit_event?.internal_anthropic_catchall?.rate_limit_info ?? event?.rate_limit_info;
  const windows = Object.entries(info?.unifiedWindows ?? {}).map(([window, w]) => ({
    window,
    remaining: fromUtilization(w?.utilization),
    resetsAt: toIso(w?.resetsAt),
  }));
  return snapshot("claude", "claude-session-rate-limit-event", event?.created_at, windows);
}

/** list_events の結果（{ccr:{data:[...]}} または配列）から最新の残量イベントを選ぶ */
export function latestClaudeRateLimitEvent(listEventsResult) {
  const data = Array.isArray(listEventsResult) ? listEventsResult : (listEventsResult?.ccr?.data ?? listEventsResult?.data ?? []);
  const events = data.filter((e) => e?.rate_limit_event || e?.rate_limit_info);
  events.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return events[0] ?? null;
}

// ---------- Codex ----------

/**
 * Codex App Server の account/rateLimits/read の結果（rateLimits.primary＝短期枠・secondary＝週間枠）から。
 * usedPercent（0〜100）・resetsAt（Unix 秒）・windowDurationMins。Codex のセッション記録の
 * snake_case（used_percent・resets_at）も受け付ける。項目名は Codex の版で変わりうるため、
 * 所有者の PC で `codex app-server generate-json-schema` により確かめる（未検証）。
 */
export function fromCodexRateLimits(result, observedAt = new Date().toISOString()) {
  const rl = result?.rateLimits ?? result?.rate_limits ?? result;
  const windows = [];
  for (const [key, fallbackName] of [["primary", "short"], ["secondary", "weekly"]]) {
    const w = rl?.[key];
    if (!w) continue;
    const mins = w.windowDurationMins ?? w.window_minutes;
    windows.push({
      window: Number.isFinite(mins) ? `${fallbackName}-${mins}m` : fallbackName,
      remaining: fromUsedPercent(w.usedPercent ?? w.used_percent),
      resetsAt: toIso(w.resetsAt ?? w.resets_at),
    });
  }
  return snapshot("codex", "codex-app-server", observedAt, windows);
}

/**
 * `codex app-server`（標準入出力の JSONL）を起動し、initialize → initialized → account/rateLimits/read を送る。
 * 認証は所有者がすでに行った Codex のログイン（ChatGPT のサブスクリプション）を Codex 自身が使う。
 * 失敗・時間切れは null（不明）を返し、推測しない。
 */
export function fetchCodexAppServer({ command = "codex", args = ["app-server"], timeoutMs = 20_000, now = () => new Date(), viaCmd = IS_WIN } = {}) {
  return new Promise((resolve) => {
    let done = false;
    let buf = "";
    let child;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killTree(child, { viaCmd });
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      const spec = launchSpec(command, args, { viaCmd });
      child = spawn(spec.file, spec.args, { stdio: ["pipe", "pipe", "ignore"], ...spec.options });
    } catch {
      finish(null);
      return;
    }
    child.on("error", () => finish(null));
    child.on("exit", () => finish(null));
    const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      if (buf.length > 1_000_000) return finish(null); // 想定外に大きい出力は読まない
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) return finish(null);
          send({ method: "initialized" });
          send({ id: 2, method: "account/rateLimits/read" });
        } else if (msg.id === 2) {
          if (msg.error || !msg.result) return finish(null);
          const snap = fromCodexRateLimits(msg.result, now().toISOString());
          return finish(snap.windows.length ? snap : null);
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "ohuro-agent-router", title: "ohuro agent router", version: "0.1.0" } } });
  });
}

// ---------- Gemini（Antigravity CLI） ----------

/**
 * `agy usage`（Antigravity CLI の非対話の残量表示。v1.5.22 以降とされる）の出力から、対象モデル群の行を読む。
 * 1 行 = 1 つの利用枠（モデル群・枠・残り・リセット時刻）。出力の正確な書式は公式ページを本環境から取得できず未検証のため、
 * 「対象モデル群の名前」を含み、「残り（left/remaining）」か「使用（used）」のどちらか一方だけが書かれた行
 * （行になければ表の見出し行）だけを採る。
 * 件数の枠（例: 12/50）もその言葉に従って割合にする。日付は数値として読まない。読めない場合は空（不明）。
 */
export function parseAgyUsage(text, { modelPattern = "gemini", observedAt = new Date().toISOString() } = {}) {
  const re = new RegExp(modelPattern, "i");
  const windows = [];
  const USED = /\bused\b|使用/i;
  const LEFT = /\b(left|remaining)\b|残り/i;
  // 表の見出し行（数字がなく、列が 2 つ以上ある行）が「残り」か「使用」の一方だけを書いていれば、その意味を下の行に使う。
  // 数字のある行（別のモデル群の行・注記）で見出しの意味を上書きしない。意味のない見出し（新しい表）では意味を持ち越さない
  let header = null;
  const isTableHeader = (l) => !/\d/.test(l) && l.split(/\s{2,}|\t|\|/).map((x) => x.trim()).filter(Boolean).length >= 2;
  for (const raw of String(text ?? "").split(/\r?\n/).slice(0, 200)) {
    const line = raw.trim();
    if (!line) continue;
    if (isTableHeader(line)) {
      const hu = USED.test(line);
      const hl = LEFT.test(line);
      header = hu === hl ? null : hu ? "used" : "left";
      continue;
    }
    if (!re.test(line)) continue;
    let usedWord = USED.test(line);
    let leftWord = LEFT.test(line);
    if (!usedWord && !leftWord && header) [usedWord, leftWord] = [header === "used", header === "left"];
    // 残りか使用量かを行の言葉（または見出し）で決められない行は使わない（推測しない）
    if (usedWord === leftWord) continue;
    // 日付（2026-12-15・2026/12/15）と時刻は数値として読まない
    const body = line
      .replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?/g, " ")
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, " ");
    let remaining = null;
    const pct = body.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
    const count = body.match(/(\d+)\s*\/\s*(\d+)/);
    if (pct) {
      const p = Number(pct[1]);
      if (p >= 0 && p <= 100) remaining = usedWord ? 1 - p / 100 : p / 100;
    } else if (count) {
      const [a, b] = [Number(count[1]), Number(count[2])];
      if (b > 0 && a <= b) remaining = usedWord ? 1 - a / b : a / b; // 分子が分母を超える表記は読まない
    }
    if (remaining === null) continue;
    // リセット時刻は、タイムゾーン（Z か ±hh:mm）が書かれているものだけ読む。なければ端末の地域の時刻と取り違えるため不明にする
    const reset = line.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(Z|[+-]\d{2}:?\d{2})/);
    const resetsAt = reset ? toIso(reset[0].replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : null;
    const name = line.split(/\s{2,}|\t|\|/).map((s) => s.trim()).filter(Boolean).slice(0, 2).join(" ") || "gemini";
    windows.push({ window: name.slice(0, 60), remaining, resetsAt });
  }
  return snapshot("gemini", "antigravity-cli-usage", observedAt, windows);
}

/** `agy usage` を実行して読む。失敗・時間切れ・読めない出力は null（不明）。時間切れでは子ごと終わらせる */
export function fetchAgyUsage({ command = "agy", args = ["usage"], timeoutMs = 20_000, modelPattern, viaCmd = IS_WIN } = {}) {
  return new Promise((resolve) => {
    let done = false;
    let out = "";
    let child;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killTree(child, { viaCmd });
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      const spec = launchSpec(command, args, { viaCmd });
      child = spawn(spec.file, spec.args, { stdio: ["ignore", "pipe", "ignore"], ...spec.options });
    } catch {
      finish(null);
      return;
    }
    child.on("error", () => finish(null));
    child.stdout.on("data", (chunk) => {
      out += chunk.toString("utf8");
      if (out.length > 256 * 1024) finish(null); // 想定外に大きい出力は読まない
    });
    child.on("close", (code) => {
      if (code !== 0) return finish(null);
      const snap = parseAgyUsage(out, { modelPattern });
      finish(snap.windows.length ? snap : null);
    });
  });
}

// ---------- 評価 ----------

// 枠の名前に含まれていれば「そのモデル専用の枠」とみなすモデル名（例: seven_day_opus）
const FAMILY_RE = /opus|sonnet|haiku|fable/i;

/**
 * スナップショットを評価し、対象モデルに適用される枠のうち最も少ない残量を返す。
 * - 情報が古い（maxAgeMinutes 超）・リセット時刻を過ぎた枠・値が不正な枠は使わない
 * - 枠の名前に別のモデル名が含まれる枠（例: 対象が opus のときの seven_day_sonnet）は対象外
 * - 使える枠が 1 つもなければ unknown
 * @returns {{status: "known"|"unknown", remaining: number|null, window?: string, resetsAt: string|null, observedAt: string|null, source: string|null, notes: string[]}}
 */
export function assessSnapshot(snap, { maxAgeMinutes = 60, now = Date.now(), model } = {}) {
  const notes = [];
  const base = { status: "unknown", remaining: null, resetsAt: null, observedAt: snap?.observedAt ?? null, source: snap?.source ?? null, notes };
  if (!snap || !Array.isArray(snap.windows)) {
    notes.push("残量の情報なし");
    return base;
  }
  if (snap.error) notes.push(`取得失敗: ${String(snap.error).slice(0, 120)}`);
  const at = Date.parse(snap.observedAt);
  if (!Number.isFinite(at)) {
    notes.push("取得時刻が不明");
    return base;
  }
  const ageMin = (now - at) / 60000;
  if (ageMin > maxAgeMinutes || ageMin < -5) {
    notes.push(`取得から ${Math.round(ageMin)} 分経過（上限 ${maxAgeMinutes} 分）のため不明扱い`);
    return base;
  }
  const usable = [];
  for (const w of snap.windows) {
    if (/context/i.test(String(w.window))) {
      notes.push(`${w.window}: コンテキストの空きは利用枠ではないため不使用`);
      continue;
    }
    const fam = String(w.window).match(FAMILY_RE)?.[0];
    if (fam && model && !new RegExp(model, "i").test(fam)) {
      notes.push(`${w.window}: 別のモデルの枠のため対象外`);
      continue;
    }
    const r = num(w.remaining);
    if (r === null || r < 0 || r > 1) continue;
    const reset = w.resetsAt ? Date.parse(w.resetsAt) : NaN;
    if (Number.isFinite(reset) && reset <= now) {
      notes.push(`${w.window}: リセット時刻を過ぎたため不明扱い（再取得が必要）`);
      continue;
    }
    usable.push({ ...w, remaining: r });
  }
  if (usable.length === 0) {
    notes.push("使える枠がない");
    return base;
  }
  const min = usable.reduce((a, b) => (b.remaining < a.remaining ? b : a));
  const resets = usable.map((w) => w.resetsAt).filter(Boolean).sort();
  return { ...base, status: "known", remaining: min.remaining, window: min.window, resetsAt: min.resetsAt ?? resets[0] ?? null };
}
