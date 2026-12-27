-- 入浴の完了でコインを付ける（Issue #271。DECISIONS.md D-213-1・D-213-2・D-231-1・D-263-3）
--  - 完了の記録（record_bath_finish）と同じトランザクションで、サーバー側（DB）がコインを付ける。付与に失敗したら完了の記録も一緒に巻き戻り、
--    もう一度押してやり直せる（「完了したのにコインがない」記録を作らない）
--  - 付与量は下の public.bath_finish_coin_reward の 1 か所だけで決める【仮】。アプリからは受け取らない。遅延時間では変えない
--  - 1 日（public.bath_day。日本時間の朝 4 時区切り【仮】）に付くのは 1 回分まで。上限に当たるときは、完了だけを記録する
--  - 1 つの入浴の記録に、理由の違う付与を 1 行ずつ持てるようにする（撮影ボーナスを後から足すため。ボーナスはこの Issue では作らない）
--  - このマイグレーションより前に完了した記録には、さかのぼって付けない。既存の行は書き換えない・消さない

-- 入浴の完了 1 回あたりのコイン【仮】（GAME_DESIGN.md 2 章）。変えるときは、ここを新しいマイグレーションで置き換える
-- （src/lib/game/coins.ts の COIN_REWARD_BATH_FINISH と同じ値にする。tests/db/bath-finish-coins.test.ts で確かめている）
create function public.bath_finish_coin_reward()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 1000
$$;

-- 利用者には呼ばせない（SECURITY DEFINER の関数の中から使う）
revoke all on function public.bath_finish_coin_reward() from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.bath_finish_coin_reward() from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.bath_finish_coin_reward() from authenticated';
  end if;
end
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

-- 入浴完了の記録（自己申告。BATH-3）と、入浴のコインの付与。引数・返り値・実行権限は変えない。
-- 本人の、まだ完了していない記録だけを完了にする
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

  -- 1 日 1 回分まで。今の記録は (user_id, bath_date) の一意で 1 日 1 件になるが、bath_date の決め方が違う 20261226000000 より前の記録では、
  -- 同じ「1 日」に始めた記録が 2 件ありうる。そのため bath_date ではなく開始時刻から数え、付与済みなら完了だけを記録する
  if not exists (
    select 1
    from public.bath_records r
    join public.coin_ledger l on l.bath_record_id = r.id and l.reason = 'bath_finish'
    where r.user_id = v_user
      and r.started_at between v_row.started_at - interval '1 day' and v_row.started_at + interval '1 day'
      and public.bath_day(r.started_at) = public.bath_day(v_row.started_at)
  ) then
    perform public.award_coins(v_user, public.bath_finish_coin_reward(), 'bath_finish', 'bath_record:' || v_row.id::text, v_row.id);
  end if;

  return v_row;
end;
$$;
