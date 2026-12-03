-- G0-14: クリック後の「本気度」の計測イベントと、広告別・日別（JST）のファネル。Issue #59、DECISIONS.md D-017

-- 追加するクライアントイベント: scroll_50（50% スクロール）、cta_click（ヒーローの登録ボタン）、form_start（メール欄の最初の入力）
-- 保存するのは名前・セッションID・UTM・テストフラグ・日時だけ（既存の列のまま。個人を特定する情報は増えない）
alter table waitlist.events drop constraint if exists events_name_check;
alter table waitlist.events add constraint events_name_check check (
  name in ('lp_view', 'scroll_50', 'cta_click', 'form_view', 'form_start', 'form_submit', 'signup_created', 'signup_confirmed')
);

-- 広告（utm_content）別・日別（日本時間）のファネル。重複除外ルール（EXPERIMENT_PLAN.md 4.2）は funnel_by_creative と同じ:
--  - ブラウザ側のイベントは「その日・広告・イベント名ごとの異なる session_id の数」で数える。session_id がないイベントは数えない
--    （日をまたぐ同じタブは、それぞれの日に 1 回ずつ数える。期間の合計は funnel_by_creative を使う）
--  - engaged_sessions は cta_click または form_start をしたセッションの数（同じセッションは 1 回）
--  - 登録・確認はサーバー側のイベント（signup_created / signup_confirmed）の日。確認は登録の翌日以降になることがあるため、
--    日別の確認数は「その日に確認された数」で、その日に登録した人の確認率ではない
--  - アンケート回答は回答した日（survey_answered_at）。確認済み・テスト以外の登録だけを数える
--  - テスト（is_test）は除外する
create view waitlist.funnel_by_creative_daily
with (security_invoker = true) as
with client_events as (
  select
    (occurred_at at time zone 'Asia/Tokyo')::date as day,
    coalesce(utm_content, '(none)') as utm_content,
    count(distinct session_id) filter (where name = 'lp_view') as lp_sessions,
    count(distinct session_id) filter (where name = 'scroll_50') as scroll_50_sessions,
    count(distinct session_id) filter (where name = 'cta_click') as cta_click_sessions,
    count(distinct session_id) filter (where name = 'form_start') as form_start_sessions,
    count(distinct session_id) filter (where name in ('cta_click', 'form_start')) as engaged_sessions,
    count(distinct session_id) filter (where name = 'form_view') as form_view_sessions,
    count(distinct session_id) filter (where name = 'form_submit') as form_submit_sessions
  from waitlist.events
  where not is_test and session_id is not null
    and name in ('lp_view', 'scroll_50', 'cta_click', 'form_view', 'form_start', 'form_submit')
  group by 1, 2
),
server_events as (
  select
    (occurred_at at time zone 'Asia/Tokyo')::date as day,
    coalesce(utm_content, '(none)') as utm_content,
    count(*) filter (where name = 'signup_created') as signups_created,
    count(*) filter (where name = 'signup_confirmed') as signups_confirmed
  from waitlist.events
  where not is_test and name in ('signup_created', 'signup_confirmed')
  group by 1, 2
),
surveys as (
  select
    (survey_answered_at at time zone 'Asia/Tokyo')::date as day,
    coalesce(utm_content, '(none)') as utm_content,
    count(*) as surveys_answered
  from waitlist.signups
  where not is_test and confirmed_at is not null and survey_answered_at is not null
  group by 1, 2
),
keys as (
  select day, utm_content from client_events
  union select day, utm_content from server_events
  union select day, utm_content from surveys
)
select
  k.day,
  k.utm_content,
  coalesce(c.lp_sessions, 0) as lp_sessions,
  coalesce(c.scroll_50_sessions, 0) as scroll_50_sessions,
  coalesce(c.cta_click_sessions, 0) as cta_click_sessions,
  coalesce(c.form_start_sessions, 0) as form_start_sessions,
  coalesce(c.engaged_sessions, 0) as engaged_sessions,
  coalesce(c.form_view_sessions, 0) as form_view_sessions,
  coalesce(c.form_submit_sessions, 0) as form_submit_sessions,
  coalesce(s.signups_created, 0) as signups_created,
  coalesce(s.signups_confirmed, 0) as signups_confirmed,
  coalesce(v.surveys_answered, 0) as surveys_answered
from keys k
left join client_events c on c.day = k.day and c.utm_content = k.utm_content
left join server_events s on s.day = k.day and s.utm_content = k.utm_content
left join surveys v on v.day = k.day and v.utm_content = k.utm_content;

-- 権限: サーバー（service_role）のみ。anon / authenticated には付与しない（既存のビューと同じ）
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select on waitlist.funnel_by_creative_daily to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on waitlist.funnel_by_creative_daily from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on waitlist.funnel_by_creative_daily from authenticated';
  end if;
end
$$;
