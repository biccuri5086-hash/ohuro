-- 予定時刻のころに入浴を始めた日の「時間通りボーナス」（Issue #341。DECISIONS.md D-337-1。GAME-7・BATH-1）
--  - 判定に使うのは、DB が記録した入浴の開始時刻（started_at）と、開始のときに記録した予定時刻（planned_at）と、
--    開始のときに写した「予定を最後に変えた時刻」（plan_changed_at）だけ。アプリからは時刻・量・結果を受け取らない
--  - 対象: 開始が予定の 30 分後【仮】まで（予定より早い分はいくら早くてもよい。ただし予定と同じ入浴日（public.bath_day）の中）で、
--    予定を最後に変えた時刻が開始の 3 時間【仮】より前のとき。量は 200 コイン【仮】。3 つの数は public.bath_on_time_bonus_settings の 1 か所だけで決める
--  - 付けるのは入浴の完了の記録（record_bath_finish）と同じトランザクション。入浴のコインがこの記録に付いたときだけ付けるので、
--    1 日（public.bath_day）1 回までになる。冪等キーも日付ごと（2 回目の完了・再送でも 2 回付かない）
--  - 写真の 1.25 倍はかけない（別の定額）。入浴のコイン（public.bath_finish_coin_amount）と撮影ボーナスは変えない。対象外の日もそのまま付く
--  - 予定を変えた時刻を残すため、bath_plans と bath_records に列を 1 つずつ足す。どちらの表も RLS は有効のまま（本人だけ読める。
--    利用者は直接書けない。書き込みは下の関数だけ）
--  - 完了済みの過去の記録には、さかのぼって付けない

-- 予定を最後に変えた時刻（時刻か時間帯が変わったときだけ動く。同じ値で保存し直しても動かない）。
-- 既存の行は、最後に保存した時刻（updated_at）で埋める（実際に変えた時刻より前にはならないので、対象を広げない）
alter table public.bath_plans add column plan_changed_at timestamptz not null default now();
update public.bath_plans set plan_changed_at = updated_at;

-- 入浴の開始のときに写した、予定を最後に変えた時刻（予定が無い開始では null）。
-- このマイグレーションより前に開始した記録は null のままで、時間通りボーナスの対象にしない
alter table public.bath_records add column plan_changed_at timestamptz;

-- 時間通りボーナスの設定値【仮】（D-337-1。数はすべて仮）。変えるときは、新しいマイグレーションで置き換える
--  - late_window: 予定から何分後の開始まで対象にするか（30 分【仮】。この時刻ちょうどは対象）
--  - amount: 付けるコインの量（200【仮】）
--  - plan_lead: 予定を最後に変えた時刻が、開始のどれだけ前より前なら対象にするか（3 時間【仮】）
create function public.bath_on_time_bonus_settings(out late_window interval, out amount integer, out plan_lead interval)
language sql
immutable
set search_path = ''
as $$
  select interval '30 minutes', 200, interval '3 hours'
$$;

-- 時間通りボーナスの対象か（開始時刻・記録した予定時刻・開始のときの予定の変更時刻だけで決める）。どれかが無ければ対象外
create function public.bath_on_time_bonus_eligible(
  p_started_at timestamptz,
  p_planned_at timestamptz,
  p_plan_changed_at timestamptz
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    p_started_at <= p_planned_at + s.late_window
      and public.bath_day(p_started_at) = public.bath_day(p_planned_at)
      and p_plan_changed_at < p_started_at - s.plan_lead,
    false
  )
  from public.bath_on_time_bonus_settings() s
$$;

-- 入浴の完了に対する時間通りボーナスの付与（record_bath_finish の中だけで使う）。対象外なら何も付けず null を返す。
-- その日の分がすでに付いていれば、台帳を増やさず最初の行を返す。本人の記録か・完了しているかの検査と直列化は award_coins が行う
create function public.award_bath_on_time_bonus(p_user_id uuid, p_bath_record_id bigint)
returns public.coin_ledger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_record public.bath_records;
  v_row public.coin_ledger;
begin
  select * into v_record from public.bath_records where id = p_bath_record_id and user_id = p_user_id;
  if not found then
    raise exception 'bath record not found' using errcode = 'P0002';
  end if;
  if not public.bath_on_time_bonus_eligible(v_record.started_at, v_record.planned_at, v_record.plan_changed_at) then
    return null;
  end if;
  select * into v_row from public.award_coins(
    p_user_id,
    (public.bath_on_time_bonus_settings()).amount,
    'on_time_bonus',
    -- 日付の書式は接続の設定（DateStyle）に左右されないように固定する
    'on_time_bonus:' || to_char(public.bath_day(v_record.started_at), 'YYYY-MM-DD'),
    p_bath_record_id
  );
  return v_row;
end;
$$;

-- 利用者には呼ばせない（設定値・判定・付与とも。SECURITY DEFINER の関数の中から使う）
revoke all on function public.bath_on_time_bonus_settings() from public;
revoke all on function public.bath_on_time_bonus_eligible(timestamptz, timestamptz, timestamptz) from public;
revoke all on function public.award_bath_on_time_bonus(uuid, bigint) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.bath_on_time_bonus_settings() from anon';
    execute 'revoke all on function public.bath_on_time_bonus_eligible(timestamptz, timestamptz, timestamptz) from anon';
    execute 'revoke all on function public.award_bath_on_time_bonus(uuid, bigint) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.bath_on_time_bonus_settings() from authenticated';
    execute 'revoke all on function public.bath_on_time_bonus_eligible(timestamptz, timestamptz, timestamptz) from authenticated';
    execute 'revoke all on function public.award_bath_on_time_bonus(uuid, bigint) from authenticated';
  end if;
end
$$;

-- 予定時刻の設定・変更（BATH-1）。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 20261211120000 から変えたのは、時刻か時間帯が変わったときだけ plan_changed_at を今の時刻にすることだけ
create or replace function public.set_bath_plan(p_planned_time time, p_time_zone text)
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
        updated_at = now(),
        plan_changed_at = case
          when p.planned_time is distinct from excluded.planned_time or p.time_zone is distinct from excluded.time_zone then now()
          else p.plan_changed_at
        end
  returning * into v_row;
  return v_row;
end;
$$;

-- 入浴開始の記録（自己申告。BATH-3・4）。引数・返り値・実行権限は変えない。
-- 20261226000000 から変えたのは、予定があるとき、予定を最後に変えた時刻を記録に写すことだけ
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

  insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at, plan_changed_at)
  values (v_user, v_bath_date, v_tz, v_planned_at, v_now, v_plan.plan_changed_at)
  on conflict (user_id, bath_date) do nothing
  returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.bath_records where user_id = v_user and bath_date = v_bath_date;
  end if;
  return v_row;
end;
$$;

-- 入浴完了の記録と、入浴のコイン・撮影ボーナス・時間通りボーナスの付与。引数・返り値・実行権限は変えない。
-- 20261229130000 から変えたのは、入浴のコインをこの記録に付けたとき、時間通りボーナスの判定と付与をすることだけ
create or replace function public.record_bath_finish(p_record_id bigint)
returns public.bath_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.bath_records;
  v_ledger public.coin_ledger;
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
  -- 失敗したら例外のまま終わらせ、完了の記録ごと巻き戻す（コインの無い完了を残さない）
  v_ledger := public.award_bath_finish_coins(v_user, v_row.id);
  -- その日の入浴のコインが別の記録に付いていたとき（同じ日の 2 件目）は、ボーナスも付けない
  if v_row.photo_check_result = 'passed' and v_ledger.bath_record_id = v_row.id then
    perform public.award_coins(
      v_user,
      public.bath_photo_bonus_coin_reward(),
      'photo_bonus',
      'photo_bonus:' || to_char(public.bath_day(v_row.started_at), 'YYYY-MM-DD'),
      v_row.id
    );
  end if;
  -- 時間通りボーナス（D-337-1）。同じ日の 2 件目には付けない。対象外の日は何も付かない
  if v_ledger.bath_record_id = v_row.id then
    perform public.award_bath_on_time_bonus(v_user, v_row.id);
  end if;
  perform public.award_bath_pet_exp(v_user, v_row.id);
  -- 直列化の鍵を取った後に数える（同時に完了した別の記録も数に入る）
  perform public.refresh_yunosuke_awakening(v_user);
  perform public.sync_player_bath_exp(v_user);
  perform public.grant_player_level_rewards(v_user, v_row.id);
  perform public.award_bath_affection(v_user, v_row.id);
  return v_row;
end;
$$;
