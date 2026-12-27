-- 写真チェックに通った入浴に、撮影ボーナスのコインを付ける（Issue #284。DECISIONS.md D-213-1・D-213-2・D-231-1）
--  - 判定は端末の中で行う。アプリが送るのは「通った」ことと、判定に使ったモデルの版だけ（写真・画素・点数・コインの量は送らない）
--  - 付与量は下の public.bath_photo_bonus_coin_reward の 1 か所だけで決める【仮】
--  - 付けるのは record_bath_finish の中だけ。入浴のコインが付いた記録にだけ付けるため、1 日（public.bath_day）に 1 回までになる
--  - 通らない・撮らない・結果が届かないときも、入浴の記録と入浴のコインは変わらない
--  - 改造したアプリが「通った」と偽ることは防げない。1 日 1 回・撮影ボーナスの量までに限られ、受け入れると決めている（D-231-1）

-- 撮影ボーナスのコイン【仮】（入浴のコイン 1,000 と合わせて 1.25 倍）
create function public.bath_photo_bonus_coin_reward()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 250
$$;

-- 本人の、まだ完了していない入浴の記録に、写真チェックに通ったことを記録する。
-- 2 回目以降は最初の記録を変えずに返す（再送しても同じ結果になる）
create function public.record_bath_photo_check(p_record_id bigint, p_model_version text)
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
  if p_model_version is null or p_model_version !~ '^[a-z0-9][a-z0-9._-]{0,63}$' then
    raise exception 'invalid model version' using errcode = '22023';
  end if;

  select * into v_row from public.bath_records where id = p_record_id and user_id = v_user for update;
  if not found or v_row.finished_at is not null then
    raise exception 'record not found or already finished' using errcode = 'P0002';
  end if;
  if v_row.photo_check_result is not distinct from 'passed' then
    return v_row;
  end if;

  update public.bath_records
    set photo_check_result = 'passed', photo_check_model_version = p_model_version, photo_checked_at = now()
    where id = v_row.id
    returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.bath_photo_bonus_coin_reward() from public;
revoke all on function public.record_bath_photo_check(bigint, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.bath_photo_bonus_coin_reward() from anon';
    execute 'revoke all on function public.record_bath_photo_check(bigint, text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.bath_photo_bonus_coin_reward() from authenticated';
    execute 'grant execute on function public.record_bath_photo_check(bigint, text) to authenticated';
  end if;
end
$$;

-- 入浴完了の記録と、入浴のコイン・撮影ボーナスの付与。引数・返り値・実行権限は変えない。
-- 20261227100000 から変えたのは、入浴のコインを付けた直後に、写真チェックに通っていれば撮影ボーナスも付けることだけ
create or replace function public.record_bath_finish(p_record_id bigint)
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

  -- 台帳への書き込みと同じ lock を先に取り、同じ利用者の完了・付与を 1 つずつ処理する（1 日の上限の確認と付与の間に、別の完了を割り込ませない）
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));

  update public.bath_records
    set finished_at = now()
    where id = p_record_id and user_id = v_user and finished_at is null
    returning * into v_row;
  if v_row.id is null then
    raise exception 'record not found or already finished' using errcode = 'P0002';
  end if;

  -- 1 日 1 回分まで（数え方の理由は 20261227100000_bath_finish_coins.sql）。撮影ボーナスも、この中でだけ付ける
  if not exists (
    select 1
    from public.bath_records r
    join public.coin_ledger l on l.bath_record_id = r.id and l.reason = 'bath_finish'
    where r.user_id = v_user
      and r.started_at between v_row.started_at - interval '1 day' and v_row.started_at + interval '1 day'
      and public.bath_day(r.started_at) = public.bath_day(v_row.started_at)
  ) then
    perform public.award_coins(v_user, public.bath_finish_coin_reward(), 'bath_finish', 'bath_record:' || v_row.id::text, v_row.id);
    if v_row.photo_check_result = 'passed' then
      perform public.award_coins(v_user, public.bath_photo_bonus_coin_reward(), 'photo_bonus', 'photo_bonus:' || v_row.id::text, v_row.id);
    end if;
  end if;

  return v_row;
end;
$$;
