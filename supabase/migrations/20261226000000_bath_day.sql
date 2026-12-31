-- 入浴日の区切りを、日本時間の朝 4 時にそろえる（Issue #264。DECISIONS.md D-263-3）
--  - 1 日は日本時間（Asia/Tokyo）の朝 4 時から翌日の 3 時 59 分まで。4 時は仮の値【仮】で、下の public.bath_day の 1 か所だけで決める
--  - 入浴日（bath_records.bath_date）は、DB が決める開始時刻（started_at）から決める。端末の時間帯や、本人が変えられる入浴予定では変わらない。
--    これまでは時間帯を変えて呼ぶと、同じ時刻に入浴日の違う記録を 2 件作れた
--  - 記録する予定時刻（planned_at。遅延時間の元）の選び方と、記録の time_zone（画面の表示に使う）は変えない
--  - 既存の行は書き換えない・消さない。このマイグレーションより前の行の bath_date は、以前の決め方のまま残る

-- その時刻が属する「1 日」の日付。日ごとに数える処理はこの関数を使う（4 時【仮】を変えるときは、ここを新しいマイグレーションで置き換える）
create function public.bath_day(p_at timestamptz)
returns date
language sql
stable
set search_path = ''
as $$
  select ((p_at at time zone 'Asia/Tokyo') - interval '4 hours')::date
$$;

-- 利用者には呼ばせない（SECURITY DEFINER の関数の中から使う）
revoke all on function public.bath_day(timestamptz) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.bath_day(timestamptz) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.bath_day(timestamptz) from authenticated';
  end if;
end
$$;

-- 入浴開始の記録（自己申告。BATH-3・4）。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 同じ入浴日にすでに記録があれば、新しく作らず既存の記録を返す（二度押しで開始時刻が動かない）
create or replace function public.record_bath_start(p_time_zone text)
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

  -- 入浴日は開始時刻だけで決める（時間帯・予定は使わない。D-263-3）
  v_bath_date := public.bath_day(v_now);

  if v_plan.user_id is not null then
    -- 日付をまたぐ入浴（例: 予定 23:30・開始 0:10）に対応するため、前日・当日・翌日の予定のうち開始に最も近いものを使う
    v_local_date := (v_now at time zone v_tz)::date;
    foreach v_offset in array array[-1, 0, 1] loop
      v_candidate := ((v_local_date + v_offset) + v_plan.planned_time) at time zone v_tz;
      if v_planned_at is null or abs(extract(epoch from (v_now - v_candidate))) < abs(extract(epoch from (v_now - v_planned_at))) then
        v_planned_at := v_candidate;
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
