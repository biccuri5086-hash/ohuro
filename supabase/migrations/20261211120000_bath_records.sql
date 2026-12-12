-- 入浴予定時刻・入浴開始・自己申告の記録（Issue #119・D-034。BATH-1・3・4・5）
--  - 予定時刻（bath_plans）は利用者ごとに 1 行。時刻と時間帯（IANA 名）を持つ
--  - 入浴の記録（bath_records）は「入浴日」ごとに 1 行【仮】。開始・完了は自己申告で、時刻はサーバー（DB の now()）で決める
--  - 写真チェックの結果は自己申告と別の列に持つ（BATH-5）。写真チェック自体はまだ作らないため、利用者は書けない
--  - 遅延時間（開始 − 予定）は、記録したときの予定時刻（planned_at）から計算する。あとで予定を変えても過去の遅延は変わらない
--  - 書き込みはすべて下の関数（利用者本人の auth.uid() だけを扱う）を通す。テーブルへの直接の INSERT・UPDATE は許さない
--  - 報酬（コイン）は付けない（[ゲーム土台 3] で扱う）。先延ばしで得をする仕組みは作らない（GAME_DESIGN.md 1 章）

create table public.bath_plans (
  user_id uuid primary key references auth.users (id) on delete cascade,
  planned_time time(0) not null,
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.bath_records (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- 入浴日: 予定があれば、開始に最も近い予定の日付。なければ開始した日（time_zone での日付）
  bath_date date not null,
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  -- 記録したときの予定時刻（予定がなければ null）
  planned_at timestamptz,
  -- 自己申告: 入浴開始・入浴完了（時刻はサーバーで決める）
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  -- 遅延時間（秒）= 開始 − 予定。予定より前の開始は負の値（EXPERIMENT_PLAN.md「入浴開始遅延時間」。分への換算は表示側）
  delay_seconds integer generated always as (
    case when planned_at is null then null else extract(epoch from (started_at - planned_at))::integer end
  ) stored,
  -- 写真チェック（自己申告とは別。まだ作らないため、利用者は書き込めない。将来はサーバーで書く）
  photo_check_result text check (photo_check_result in ('passed', 'failed', 'undetermined')),
  photo_check_model_version text check (photo_check_model_version is null or char_length(photo_check_model_version) between 1 and 64),
  photo_checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, bath_date),
  check (finished_at is null or finished_at >= started_at),
  check ((photo_check_result is null) = (photo_checked_at is null))
);

create index bath_records_user_started_idx on public.bath_records (user_id, started_at desc);

alter table public.bath_plans enable row level security;
alter table public.bath_plans force row level security;
alter table public.bath_records enable row level security;
alter table public.bath_records force row level security;

-- 権限: 既定の権限をすべて外してから、必要な分だけ与える（読み取りと、予定の削除だけ）
revoke all on public.bath_plans from public;
revoke all on public.bath_records from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.bath_plans from anon';
    execute 'revoke all on public.bath_records from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.bath_plans from authenticated';
    execute 'revoke all on public.bath_records from authenticated';
    execute 'grant select, delete on public.bath_plans to authenticated';
    execute 'grant select on public.bath_records to authenticated';
  end if;
end
$$;

create policy bath_plans_select_own on public.bath_plans
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy bath_plans_delete_own on public.bath_plans
  for delete to authenticated
  using (user_id = (select auth.uid()));

create policy bath_records_select_own on public.bath_records
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 時間帯の名前が PostgreSQL の知っている IANA 名か（例: Asia/Tokyo）
create function public.bath_is_valid_time_zone(p_time_zone text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_time_zone is not null
    and char_length(p_time_zone) between 1 and 64
    and exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone)
$$;

-- 予定時刻の設定・変更（BATH-1）
create function public.set_bath_plan(p_planned_time time, p_time_zone text)
returns public.bath_plans
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.bath_plans;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_planned_time is null then
    raise exception 'planned time is required' using errcode = '22023';
  end if;
  if not public.bath_is_valid_time_zone(p_time_zone) then
    raise exception 'invalid time zone' using errcode = '22023';
  end if;
  insert into public.bath_plans as p (user_id, planned_time, time_zone)
  values (v_user, date_trunc('minute', p_planned_time)::time(0), p_time_zone)
  on conflict (user_id) do update
    set planned_time = excluded.planned_time,
        time_zone = excluded.time_zone,
        updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

-- 入浴開始の記録（自己申告。BATH-3・4）。
-- 同じ入浴日にすでに記録があれば、新しく作らず既存の記録を返す（二度押しで開始時刻が動かない）
create function public.record_bath_start(p_time_zone text)
returns public.bath_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_plan public.bath_plans;
  v_tz text;
  v_local_date date;
  v_bath_date date;
  v_planned_at timestamptz;
  v_candidate timestamptz;
  v_offset integer;
  v_row public.bath_records;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_plan from public.bath_plans where user_id = v_user;
  if found then
    v_tz := v_plan.time_zone;
  elsif public.bath_is_valid_time_zone(p_time_zone) then
    v_tz := p_time_zone;
  else
    raise exception 'invalid time zone' using errcode = '22023';
  end if;

  v_local_date := (v_now at time zone v_tz)::date;
  v_bath_date := v_local_date;
  if v_plan.user_id is not null then
    -- 日付をまたぐ入浴（例: 予定 23:30・開始 0:10）に対応するため、前日・当日・翌日の予定のうち開始に最も近いものを使う
    foreach v_offset in array array[-1, 0, 1] loop
      v_candidate := ((v_local_date + v_offset) + v_plan.planned_time) at time zone v_tz;
      if v_planned_at is null or abs(extract(epoch from (v_now - v_candidate))) < abs(extract(epoch from (v_now - v_planned_at))) then
        v_planned_at := v_candidate;
        v_bath_date := v_local_date + v_offset;
      end if;
    end loop;
  end if;

  insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at)
  values (v_user, v_bath_date, v_tz, v_planned_at, v_now)
  on conflict (user_id, bath_date) do nothing
  returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.bath_records where user_id = v_user and bath_date = v_bath_date;
  end if;
  return v_row;
end;
$$;

-- 入浴完了の記録（自己申告。BATH-3）。本人の、まだ完了していない記録だけを完了にする
create function public.record_bath_finish(p_record_id bigint)
returns public.bath_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.bath_records;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  update public.bath_records
    set finished_at = now()
    where id = p_record_id and user_id = v_user and finished_at is null
    returning * into v_row;
  if v_row.id is null then
    raise exception 'record not found or already finished' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

revoke all on function public.bath_is_valid_time_zone(text) from public;
revoke all on function public.set_bath_plan(time, text) from public;
revoke all on function public.record_bath_start(text) from public;
revoke all on function public.record_bath_finish(bigint) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.bath_is_valid_time_zone(text) from anon';
    execute 'revoke all on function public.set_bath_plan(time, text) from anon';
    execute 'revoke all on function public.record_bath_start(text) from anon';
    execute 'revoke all on function public.record_bath_finish(bigint) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant execute on function public.set_bath_plan(time, text) to authenticated';
    execute 'grant execute on function public.record_bath_start(text) to authenticated';
    execute 'grant execute on function public.record_bath_finish(bigint) to authenticated';
  end if;
end
$$;
