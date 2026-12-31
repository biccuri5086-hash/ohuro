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

-- 一意の範囲を「記録ごとに 1 行」から「記録と理由ごとに 1 行」にする（同じ理由の二重付与は今までどおり防ぐ）
drop index public.coin_ledger_bath_record_uidx;
create unique index coin_ledger_bath_record_uidx on public.coin_ledger (bath_record_id, reason) where bath_record_id is not null;

-- コインの付与（サーバー専用。引数・返り値・実行権限は変えない。create or replace は権限を保つ）。
-- 変えたのは重複の判定だけ: 同じ冪等キー、または「同じ入浴の記録で同じ理由」の 2 回目以降は、新しい行を作らず最初の行を返す
create or replace function public.award_coins(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_idempotency_key text,
  p_bath_record_id bigint default null
)
returns public.coin_ledger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.coin_ledger;
  v_record public.bath_records;
begin
  if p_user_id is null or p_amount is null or p_reason is null or p_idempotency_key is null then
    raise exception 'user, amount, reason and idempotency key are required' using errcode = '22023';
  end if;
  if p_amount <= 0 then
    raise exception 'award amount must be positive' using errcode = '22023';
  end if;
  if p_bath_record_id is not null then
    select * into v_record from public.bath_records where id = p_bath_record_id and user_id = p_user_id;
    if not found then
      raise exception 'bath record not found' using errcode = 'P0002';
    end if;
    if v_record.finished_at is null then
      raise exception 'bath record is not finished' using errcode = '22023';
    end if;
  end if;

  -- 同じ利用者の同時実行を直列にする（二重付与の競合を、一意制約の例外ではなく既存の行の返却で終わらせるため）
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  select * into v_row from public.coin_ledger
    where user_id = p_user_id
      and (
        idempotency_key = p_idempotency_key
        or (p_bath_record_id is not null and bath_record_id = p_bath_record_id and reason = p_reason)
      );
  if found then
    return v_row;
  end if;

  insert into public.coin_ledger (user_id, amount, reason, idempotency_key, bath_record_id)
  values (p_user_id, p_amount, p_reason, p_idempotency_key, p_bath_record_id)
  returning * into v_row;
  return v_row;
end;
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
-- 20261227120000 から変えたのは、入浴のコインをこの記録に付けた直後に、写真チェックに通っていれば撮影ボーナスも付けることだけ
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
  -- 編成の子の経験値と、ゆのすけの凸（20261227120000 から変えていない）
  perform public.award_bath_pet_exp(v_user, v_row.id);
  -- 直列化の鍵を取った後に数える（同時に完了した別の記録も数に入る）
  perform public.refresh_yunosuke_awakening(v_user);
  return v_row;
end;
$$;
