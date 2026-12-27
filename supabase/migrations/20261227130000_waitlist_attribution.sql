-- 計測の流入元を、広告別・媒体別・配信面別・LP 別に追えるようにする。Issue #282、DECISIONS.md D-282-1

-- 追加する列（どちらも NULL 可。過去の行は書き換えない。RLS と権限はテーブルの既存の設定のまま）
--  - utm_term: 広告の配信面（URL の utm_term={{placement}} が Meta で置き換わった値）
--  - lp: 開いた LP の種類（home = /、yado = /yado、yado2 = /yado2）。URL そのものや個人を特定する情報は入れない
alter table waitlist.events
  add column utm_term text check (char_length(utm_term) <= 100),
  add column lp text check (lp in ('home', 'yado', 'yado2'));
alter table waitlist.signups
  add column utm_term text check (char_length(utm_term) <= 100),
  add column lp text check (lp in ('home', 'yado', 'yado2'));

-- LP・媒体・キャンペーン・広告・配信面の組ごとのファネル。重複除外ルール（EXPERIMENT_PLAN.md 4.2）は funnel_by_creative と同じ:
--  - ブラウザ側のイベントは「組・イベント名ごとの異なる session_id の数」で数える。session_id がないイベントは数えない
--    （同じタブが別の組でも記録された場合は、それぞれの組で 1 回ずつ数える。行の合計は funnel_by_creative より多くなることがある）
--  - 登録・確認はサーバー側で 1 登録につき 1 回だけ記録される。テスト（is_test）は除外する
--  - 値がない（この列を足す前の記録、UTM なし、置き換わらなかった動的パラメータなど）ものは '(none)'
create view waitlist.funnel_by_source
with (security_invoker = true) as
with client_events as (
  select
    coalesce(lp, '(none)') as lp,
    coalesce(utm_source, '(none)') as utm_source,
    coalesce(utm_campaign, '(none)') as utm_campaign,
    coalesce(utm_content, '(none)') as utm_content,
    coalesce(utm_term, '(none)') as utm_term,
    count(distinct session_id) filter (where name = 'lp_view') as lp_sessions,
    count(distinct session_id) filter (where name = 'form_view') as form_view_sessions,
    count(distinct session_id) filter (where name = 'form_submit') as form_submit_sessions
  from waitlist.events
  where not is_test and session_id is not null and name in ('lp_view', 'form_view', 'form_submit')
  group by 1, 2, 3, 4, 5
),
server_events as (
  select
    coalesce(lp, '(none)') as lp,
    coalesce(utm_source, '(none)') as utm_source,
    coalesce(utm_campaign, '(none)') as utm_campaign,
    coalesce(utm_content, '(none)') as utm_content,
    coalesce(utm_term, '(none)') as utm_term,
    count(*) filter (where name = 'signup_created') as signups_created,
    count(*) filter (where name = 'signup_confirmed') as signups_confirmed
  from waitlist.events
  where not is_test and name in ('signup_created', 'signup_confirmed')
  group by 1, 2, 3, 4, 5
)
select
  lp,
  utm_source,
  utm_campaign,
  utm_content,
  utm_term,
  coalesce(c.lp_sessions, 0) as lp_sessions,
  coalesce(c.form_view_sessions, 0) as form_view_sessions,
  coalesce(c.form_submit_sessions, 0) as form_submit_sessions,
  coalesce(s.signups_created, 0) as signups_created,
  coalesce(s.signups_confirmed, 0) as signups_confirmed
from client_events c
full outer join server_events s using (lp, utm_source, utm_campaign, utm_content, utm_term);

-- 権限: サーバー（service_role）のみ。anon / authenticated には付与しない（既存のビューと同じ）
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select on waitlist.funnel_by_source to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on waitlist.funnel_by_source from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on waitlist.funnel_by_source from authenticated';
  end if;
end
$$;
