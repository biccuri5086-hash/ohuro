import "server-only";
import type postgres from "postgres";
import { isClientEventName, isLogOnlyEventName, isValidSessionId } from "@/lib/analytics/events";
import { parseSurveyAnswers, SURVEY_VERSION } from "@/lib/waitlist/survey";
import { isTestEmail, isValidEmail, normalizeEmail, sanitizeLp, sanitizeUtm, type Utm } from "@/lib/waitlist/validation";
import { CONSENT_VERSION, WAITLIST_LIMITS } from "./config";
import type { EmailSender } from "./email";
import { logWaitlistMetric, type ConfirmReason, type RegisterReason, type WaitlistMetric } from "./metrics";
import { generateToken, hashToken, isWellFormedToken, keyedHash } from "./tokens";

export type RegisterInput = {
  email: unknown;
  consent: unknown;
  marketingOptIn?: unknown;
  utm?: unknown;
  /** 開いた LP の種類（一覧にない値は保存しない） */
  lp?: unknown;
  /** 人間には見えない入力欄。値が入っていれば Bot とみなす */
  honeypot?: unknown;
  /** フォーム表示から送信までのミリ秒 */
  elapsedMs?: unknown;
  /** 送信元の識別子（IP アドレス等）。保存前に鍵付きハッシュにする */
  clientKey: string;
  /** 登録直後の画面の「再送」ボタンからの送信なら true（理由別の件数のためだけに使う。挙動は変えない） */
  resend?: unknown;
};

export type RegisterResult =
  | { status: "accepted" }
  | { status: "invalid_email" }
  | { status: "consent_required" }
  | { status: "rate_limited" };

/** 使えない確認リンクの状態 */
export type UnusableConfirmStatus =
  | "already_confirmed" // 使用済みで、登録の確認は完了している
  | "superseded" // 使用済みにされた古いリンク（再送・再登録で新しいリンクに置き換わった）で、確認は完了していない
  | "unsubscribed" // 使用済みで、いまは配信停止中（確認の前に停止した場合と、後に停止した場合の両方）
  | "expired"
  | "not_found";

/** 確認ページの表示用の状態（読み取りだけ） */
export type ConfirmLookup = { status: "usable"; marketingOptIn: boolean } | { status: UnusableConfirmStatus };

export type ConfirmResult = {
  status: "confirmed" | Exclude<UnusableConfirmStatus, "not_found"> | "invalid";
  /** 確認完了時のみ: 任意アンケートの回答用トークン（1回限り） */
  surveyToken?: string;
};
export type SurveyResult = { status: "saved" | "empty" | "expired" | "invalid" };
export type EventInput = { name: unknown; sessionId: unknown; utm?: unknown; lp?: unknown; test?: unknown; clientKey: string };

export type UnsubscribeMode = "unsubscribe" | "delete";
export type UnsubscribeResult = { status: "unsubscribed" | "deleted" | "expired" | "invalid" };

export type WaitlistDeps = {
  sql: postgres.Sql;
  sender: EmailSender;
  /** 確認リンクの組み立てに使う公開 URL（例: https://example.app） */
  baseUrl: string;
  /** IP 等のハッシュ化に使う秘密値 */
  rateLimitSecret: string;
  now?: () => Date;
  /** 秘密情報・メールアドレスを含まないメッセージだけを渡す */
  logError?: (message: string) => void;
  /** DB に保存しない計測イベント（line_click・x_click）の構造化ログ 1 行。個人情報を含まない行だけを渡す */
  logEvent?: (line: string) => void;
  /** 理由別の件数の記録（メールアドレス・トークン・IP を含まない固定の語だけ。Issue #272） */
  logMetric?: (entry: WaitlistMetric) => void;
};

type SignupRow = {
  id: string;
  confirmed_at: Date | null;
  unsubscribed_at: Date | null;
  confirmation_sent_count: number;
  last_confirmation_sent_at: Date | null;
};

/**
 * 確認リンクの状態の判定。確認ページの表示（lookupConfirmation）と確定（confirm）が同じ判定を使う。
 * 使用済みかどうかを先に、期限を後に見る。
 * 配信停止は、使用済みの中で最初に見る。停止中の人に「登録は完了しています」「新しいメールを開いてください」と
 * 案内しないため（停止すると未使用の確認リンクは使用済みになり、確認日時は消えない）。
 */
function confirmTokenStatus(
  row: { used_at: Date | null; expires_at: Date; confirmed_at: Date | null; unsubscribed_at: Date | null },
  at: Date,
): "usable" | Exclude<UnusableConfirmStatus, "not_found"> {
  if (row.used_at) {
    if (row.unsubscribed_at) return "unsubscribed";
    return row.confirmed_at ? "already_confirmed" : "superseded";
  }
  return row.expires_at.getTime() <= at.getTime() ? "expired" : "usable";
}

export function createWaitlistService(deps: WaitlistDeps) {
  const now = deps.now ?? (() => new Date());
  const logError = deps.logError ?? ((m: string) => console.error(m));
  const logEvent = deps.logEvent ?? ((line: string) => console.info(line));
  const logMetric = deps.logMetric ?? ((entry: WaitlistMetric) => logWaitlistMetric(entry));
  /** 記録の失敗は本体の処理に影響させない */
  const metric = (entry: WaitlistMetric) => {
    try {
      logMetric(entry);
    } catch {
      // 無視する
    }
  };
  const L = WAITLIST_LIMITS;

  // 配信面（utm_term）と LP の列（20261227130000_waitlist_attribution.sql）があるか。本番へのマイグレーションの適用は公開より
  // 後になることがあるため、列がない間は新しい列なしで保存する。「ある」と分かったときだけ覚え、ない間は毎回調べる（Issue #282）。
  // トランザクションの中で失敗すると登録ごと取り消されるため、必ずトランザクションの外で呼ぶ
  let attributionColumnsReady = false;
  async function hasAttributionColumns(): Promise<boolean> {
    if (attributionColumnsReady) return true;
    try {
      const [row] = await deps.sql<{ n: number }[]>`
        select count(*)::int as n from information_schema.columns
        where table_schema = 'waitlist' and table_name in ('events', 'signups') and column_name in ('utm_term', 'lp')`;
      attributionColumnsReady = row?.n === 4;
    } catch {
      logError("[waitlist] attribution column check failed"); // 調べられないときは「ない」として保存を続ける
    }
    return attributionColumnsReady;
  }

  async function hitRateLimit(clientKey: string, at: Date, scope: "register" | "event" = "register"): Promise<boolean> {
    const key = `${scope}:${keyedHash(deps.rateLimitSecret, clientKey)}`;
    const max = scope === "event" ? L.eventRateLimitMax : L.rateLimitMaxRequests;
    const windowStart = new Date(Math.floor(at.getTime() / L.rateLimitWindowMs) * L.rateLimitWindowMs);
    const [row] = await deps.sql<{ count: number }[]>`
      insert into waitlist.rate_limits (key, window_start, count) values (${key}, ${windowStart}, 1)
      on conflict (key, window_start) do update set count = waitlist.rate_limits.count + 1
      returning count`;
    // 古いウィンドウを掃除（1日より前）
    await deps.sql`delete from waitlist.rate_limits where window_start < ${new Date(at.getTime() - 24 * 60 * 60 * 1000)}`;
    return (row?.count ?? 0) > max;
  }

  function canSendConfirmation(row: SignupRow, at: Date): { ok: boolean; resetCount: boolean } {
    const last = row.last_confirmation_sent_at?.getTime();
    if (last === undefined) return { ok: true, resetCount: true };
    const since = at.getTime() - last;
    if (since < L.resendMinIntervalMs) return { ok: false, resetCount: false };
    if (since >= 24 * 60 * 60 * 1000) return { ok: true, resetCount: true };
    return { ok: row.confirmation_sent_count < L.maxConfirmationEmailsPerDay, resetCount: false };
  }

  async function register(input: RegisterInput): Promise<RegisterResult> {
    const at = now();
    const source = input.resend === true ? ("resend_button" as const) : ("form" as const);
    const record = (reason: RegisterReason) => metric({ metric: "register_result", reason, source });
    // Bot と判定したものは保存も送信もしないが、応答は通常と同じにする（判定方法を推測させない）
    const elapsed = typeof input.elapsedMs === "number" ? input.elapsedMs : 0;
    const honeypotHit = typeof input.honeypot === "string" && input.honeypot.length > 0;
    if (honeypotHit || elapsed < L.minFormElapsedMs) {
      record(honeypotHit ? "bot_honeypot" : "bot_too_fast"); // 理由は応答に出さず、件数の記録だけに残す
      return { status: "accepted" };
    }
    if (!isValidEmail(input.email)) {
      record("invalid_email");
      return { status: "invalid_email" };
    }
    if (input.consent !== true) {
      record("consent_required");
      return { status: "consent_required" };
    }
    if (await hitRateLimit(input.clientKey, at)) {
      record("rate_limited");
      return { status: "rate_limited" };
    }

    const email = input.email.trim();
    const normalized = normalizeEmail(email);
    const utm: Utm = sanitizeUtm(input.utm);
    const marketing = input.marketingOptIn === true;
    const isTest = isTestEmail(normalized);
    const placement = (await hasAttributionColumns()) ? { utm_term: utm.utm_term ?? null, lp: sanitizeLp(input.lp) } : {};

    const token = generateToken();
    const unsubscribeToken = generateToken();
    let shouldSend = false;
    let outcome: RegisterReason = "created";

    await deps.sql.begin(async (tx) => {
      const inserted = await tx<{ id: string }[]>`
        insert into waitlist.signups ${tx({
          email,
          email_normalized: normalized,
          consented_at: at,
          consent_version: CONSENT_VERSION,
          marketing_opt_in: marketing,
          marketing_opt_in_at: marketing ? at : null,
          utm_source: utm.utm_source ?? null,
          utm_medium: utm.utm_medium ?? null,
          utm_campaign: utm.utm_campaign ?? null,
          utm_content: utm.utm_content ?? null,
          ...placement,
          is_test: isTest,
        })}
        on conflict (email_normalized) do nothing
        returning id`;

      const [row] = await tx<SignupRow[]>`
        select id, confirmed_at, unsubscribed_at, confirmation_sent_count, last_confirmation_sent_at
        from waitlist.signups where email_normalized = ${normalized} for update`;
      if (!row) throw new Error("signup row missing after upsert");
      const isNew = inserted.length === 1;

      if (isNew) {
        shouldSend = true;
        outcome = "created";
        await tx`insert into waitlist.events ${tx({ name: "signup_created", ...nullUtm(utm), ...placement, is_test: isTest, occurred_at: at })}`;
      } else if (row.unsubscribed_at) {
        // 解除後の再登録: 改めて同意を取り、確認からやり直す
        await tx`
          update waitlist.signups set
            unsubscribed_at = null, confirmed_at = null, consented_at = ${at}, consent_version = ${CONSENT_VERSION},
            marketing_opt_in = ${marketing}, marketing_opt_in_at = ${marketing ? at : null}
          where id = ${row.id}`;
        shouldSend = canSendConfirmation(row, at).ok;
        outcome = shouldSend ? "resent_after_unsubscribe" : "resend_throttled";
      } else if (row.confirmed_at) {
        shouldSend = false; // 確認済み: 何もしない（応答は同じ）
        outcome = "already_confirmed";
      } else {
        shouldSend = canSendConfirmation(row, at).ok;
        outcome = shouldSend ? "resent" : "resend_throttled";
        if (shouldSend) {
          // 未確認のまま再送する場合、確認ページの初期表示には最新の送信内容を使う。
          // 宣伝メールの同意は確認ページでメールの受信者が確定する（confirm）。
          await tx`
            update waitlist.signups set
              marketing_opt_in = ${marketing}, marketing_opt_in_at = ${marketing ? at : null}
            where id = ${row.id}`;
        }
      }

      if (shouldSend) {
        const reset = isNew || canSendConfirmation(row, at).resetCount;
        // 以前の未使用の確認トークンは無効化（最新のリンクだけが有効）
        await tx`update waitlist.tokens set used_at = ${at} where signup_id = ${row.id} and purpose = 'confirm' and used_at is null`;
        await tx`insert into waitlist.tokens ${tx({
          token_hash: hashToken(token),
          signup_id: row.id,
          purpose: "confirm",
          created_at: at,
          expires_at: new Date(at.getTime() + L.confirmTokenTtlMs),
        })}`;
        // 配信停止・削除リンク（メールごとに発行。確認前でも使える）
        await tx`insert into waitlist.tokens ${tx({
          token_hash: hashToken(unsubscribeToken),
          signup_id: row.id,
          purpose: "unsubscribe",
          created_at: at,
          expires_at: new Date(at.getTime() + L.unsubscribeTokenTtlMs),
        })}`;
        await tx`
          update waitlist.signups set
            confirmation_sent_count = ${reset ? 1 : row.confirmation_sent_count + 1},
            last_confirmation_sent_at = ${at}
          where id = ${row.id}`;
      }
    });

    if (shouldSend) {
      const link = (path: string, t: string) => {
        const u = new URL(path, deps.baseUrl);
        u.searchParams.set("token", t);
        return u.toString();
      };
      try {
        await deps.sender.sendConfirmation({
          to: email,
          confirmUrl: link("/confirm", token),
          unsubscribeUrl: link("/unsubscribe", unsubscribeToken),
          oneClickUrl: link("/api/waitlist/one-click", unsubscribeToken),
        });
      } catch (e) {
        logError(`[waitlist] confirmation email failed: ${e instanceof Error ? e.message : "unknown error"}`);
        outcome = "email_send_failed";
      }
    }
    record(outcome);
    return { status: "accepted" };
  }

  /**
   * 確認ページの表示用に、確認リンクの状態を返す（読み取りだけで、状態は変えない）。
   * 使えるリンクなら、登録時に選ばれた宣伝メールの希望も返す。
   */
  async function lookupConfirmation(token: unknown): Promise<ConfirmLookup> {
    if (!isWellFormedToken(token)) return { status: "not_found" };
    const [row] = await deps.sql<
      { used_at: Date | null; expires_at: Date; confirmed_at: Date | null; unsubscribed_at: Date | null; marketing_opt_in: boolean }[]
    >`
      select t.used_at, t.expires_at, s.confirmed_at, s.unsubscribed_at, s.marketing_opt_in
      from waitlist.tokens t join waitlist.signups s on s.id = t.signup_id
      where t.token_hash = ${hashToken(token)} and t.purpose = 'confirm'`;
    if (!row) return { status: "not_found" };
    const status = confirmTokenStatus(row, now());
    return status === "usable" ? { status, marketingOptIn: row.marketing_opt_in } : { status };
  }

  /**
   * 確認を確定する。宣伝メールの同意は、確認ページでメールの受信者が選んだ値（choice）だけを記録する。
   * 登録フォームの値は第三者が他人のアドレスで送れるため、同意の根拠にしない（Codex 指摘 PR #20）。
   * choice を省略した場合は「同意なし」として扱う。
   */
  async function confirm(token: unknown, choice: { marketingOptIn: boolean } = { marketingOptIn: false }): Promise<ConfirmResult> {
    if (!isWellFormedToken(token)) {
      metric({ metric: "confirm_result", reason: "invalid_malformed" });
      return { status: "invalid" };
    }
    const at = now();
    const marketing = choice.marketingOptIn === true;
    const withPlacement = await hasAttributionColumns();
    // 結果に加えて、理由別の件数に使う細かい理由を返す（呼び出し元へ返すのは結果だけ）
    const outcome = await deps.sql.begin(async (tx): Promise<{ result: ConfirmResult; reason: ConfirmReason }> => {
      const [row] = await tx<
        {
          signup_id: string;
          expires_at: Date;
          used_at: Date | null;
          confirmed_at: Date | null;
          unsubscribed_at: Date | null;
          first_confirmed_at: Date | null;
          is_test: boolean;
          utm_source: string | null;
          utm_medium: string | null;
          utm_campaign: string | null;
          utm_content: string | null;
          utm_term?: string | null;
          lp?: string | null;
        }[]
      >`
        select t.signup_id, t.expires_at, t.used_at, s.confirmed_at, s.unsubscribed_at, s.first_confirmed_at, s.is_test,
               s.utm_source, s.utm_medium, s.utm_campaign, s.utm_content${withPlacement ? tx`, s.utm_term, s.lp` : tx``}
        from waitlist.tokens t join waitlist.signups s on s.id = t.signup_id
        where t.token_hash = ${hashToken(token)} and t.purpose = 'confirm'
        for update of t, s`;
      if (!row) return { result: { status: "invalid" }, reason: "invalid_not_found" };
      const status = confirmTokenStatus(row, at);
      if (status !== "usable") {
        return { result: { status }, reason: status === "superseded" ? "invalid_superseded" : status };
      }
      await tx`update waitlist.tokens set used_at = ${at} where token_hash = ${hashToken(token)}`;
      await tx`
        update waitlist.signups set
          confirmed_at = ${at}, first_confirmed_at = coalesce(first_confirmed_at, ${at}), unsubscribed_at = null,
          marketing_opt_in = ${marketing}, marketing_opt_in_at = ${marketing ? at : null}
        where id = ${row.signup_id}`;
      const surveyToken = generateToken();
      await tx`insert into waitlist.tokens ${tx({
        token_hash: hashToken(surveyToken),
        signup_id: row.signup_id,
        purpose: "survey",
        created_at: at,
        expires_at: new Date(at.getTime() + L.surveyTokenTtlMs),
      })}`;
      // 確認イベントは 1 登録につき初回の確認だけ記録する。配信停止後の再登録・再確認を
      // 別の登録として数えない（EXPERIMENT_PLAN.md 4.2。Codex 指摘 PR #31）
      if (!row.first_confirmed_at) {
        await tx`insert into waitlist.events ${tx({
          name: "signup_confirmed",
          utm_source: row.utm_source,
          utm_medium: row.utm_medium,
          utm_campaign: row.utm_campaign,
          utm_content: row.utm_content,
          ...(withPlacement ? { utm_term: row.utm_term ?? null, lp: row.lp ?? null } : {}),
          is_test: row.is_test,
          occurred_at: at,
        })}`;
      }
      return { result: { status: "confirmed", surveyToken }, reason: "confirmed" };
    });
    metric({ metric: "confirm_result", reason: outcome.reason });
    return outcome.result;
  }

  /**
   * 配信停止または登録データの削除。
   * - unsubscribe: 以後メールを送らない（集計では解除済み）。未使用の確認リンクは無効化
   * - delete: メールアドレスを含む登録データを削除（トークンも連動して削除）。計測イベントは個人情報を含まないため残る
   * 配信停止リンクは期限内なら何度でも使える（2回目以降も同じ結果）
   */
  async function unsubscribe(token: unknown, mode: UnsubscribeMode): Promise<UnsubscribeResult> {
    if (!isWellFormedToken(token)) return { status: "invalid" };
    if (mode !== "unsubscribe" && mode !== "delete") return { status: "invalid" };
    const at = now();
    return deps.sql.begin(async (tx) => {
      const [row] = await tx<{ signup_id: string; expires_at: Date }[]>`
        select t.signup_id, t.expires_at from waitlist.tokens t
        where t.token_hash = ${hashToken(token)} and t.purpose = 'unsubscribe'
        for update`;
      if (!row) return { status: "invalid" } as const;
      if (row.expires_at.getTime() <= at.getTime()) return { status: "expired" } as const;
      if (mode === "delete") {
        await tx`delete from waitlist.signups where id = ${row.signup_id}`;
        return { status: "deleted" } as const;
      }
      await tx`
        update waitlist.signups set
          unsubscribed_at = coalesce(unsubscribed_at, ${at}), marketing_opt_in = false, marketing_opt_in_at = null
        where id = ${row.signup_id}`;
      await tx`update waitlist.tokens set used_at = ${at} where signup_id = ${row.signup_id} and purpose = 'confirm' and used_at is null`;
      return { status: "unsubscribed" } as const;
    });
  }

  /** LP の計測イベントを記録する（DB に保存するもの＋ログだけのもの）。個人情報は受け取らない */
  async function recordEvent(input: EventInput): Promise<{ status: "recorded" | "invalid" | "rate_limited" }> {
    const { name } = input;
    if (!(isClientEventName(name) || isLogOnlyEventName(name)) || !isValidSessionId(input.sessionId)) return { status: "invalid" };
    const at = now();
    if (await hitRateLimit(input.clientKey, at, "event")) return { status: "rate_limited" };
    const utm = sanitizeUtm(input.utm);
    if (isLogOnlyEventName(name)) {
      // DB の制約に載せていないイベント（Issue #273・#278）。保存せず、個人情報なしのログ 1 行だけを残す。
      // セッション ID・送信元（IP）・メールアドレスは行に含めない。入力は名前の許可リストと UTM の許可文字で検査済み
      logEvent(`[waitlist-event] ${JSON.stringify({ event: name, ...utm, test: input.test === true })}`);
      return { status: "recorded" };
    }
    const placement = (await hasAttributionColumns()) ? { utm_term: utm.utm_term ?? null, lp: sanitizeLp(input.lp) } : {};
    await deps.sql`insert into waitlist.events ${deps.sql({
      name,
      session_id: input.sessionId,
      ...nullUtm(utm),
      ...placement,
      is_test: input.test === true,
      occurred_at: at,
    })}`;
    return { status: "recorded" };
  }

  /** 任意アンケートの回答を保存する（トークンは1回限り） */
  async function submitSurvey(token: unknown, raw: Record<string, unknown>): Promise<SurveyResult> {
    if (!isWellFormedToken(token)) return { status: "invalid" };
    const answers = parseSurveyAnswers(raw);
    const at = now();
    return deps.sql.begin(async (tx) => {
      const [row] = await tx<{ signup_id: string; expires_at: Date; used_at: Date | null }[]>`
        select signup_id, expires_at, used_at from waitlist.tokens
        where token_hash = ${hashToken(token)} and purpose = 'survey' for update`;
      if (!row || row.used_at) return { status: "invalid" } as const;
      if (row.expires_at.getTime() <= at.getTime()) return { status: "expired" } as const;
      if (!answers) return { status: "empty" } as const;
      await tx`update waitlist.tokens set used_at = ${at} where token_hash = ${hashToken(token)}`;
      await tx`
        update waitlist.signups set survey = ${tx.json(answers)}, survey_version = ${SURVEY_VERSION}, survey_answered_at = ${at}
        where id = ${row.signup_id}`;
      return { status: "saved" } as const;
    });
  }

  /** 確認まで終え、解除していない登録の合計（テスト登録を除く）。個人の情報は返さない */
  async function countConfirmedActive(): Promise<number> {
    const [row] = await deps.sql<{ n: number }[]>`
      select count(*)::int as n from waitlist.signups
      where confirmed_at is not null and unsubscribed_at is null and not is_test`;
    return row?.n ?? 0;
  }

  return { register, lookupConfirmation, confirm, unsubscribe, recordEvent, submitSurvey, countConfirmedActive };
}

function nullUtm(utm: Utm) {
  return {
    utm_source: utm.utm_source ?? null,
    utm_medium: utm.utm_medium ?? null,
    utm_campaign: utm.utm_campaign ?? null,
    utm_content: utm.utm_content ?? null,
  };
}

export type WaitlistService = ReturnType<typeof createWaitlistService>;
