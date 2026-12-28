-- 入浴の完了で、入浴のコインを付ける（Issue #271。DECISIONS.md D-213-2・D-263-3）
--  - 完了の記録（record_bath_finish）と付与は同じトランザクション。付与に失敗したら完了の記録も残らず、もう一度やり直せる
--  - 量は 1,000 枚【仮】。下の public.bath_finish_coin_amount の 1 か所だけで決める。アプリからは量を受け取らない
--  - 1 日（public.bath_day(started_at)。日本時間の朝 4 時区切り【仮】）に付く入浴のコインは 1 回分まで。
--    冪等キーを日付ごとにするので、bath_day を入れる前の決め方で同じ日に 2 件の記録がある場合も 2 回は付かない。
--    2 件目の完了の記録そのものは成功する
--  - 遅延時間・予定・写真チェックの結果は読まない（先延ばしで得をしない。撮影ボーナスは別の Issue）
--  - 完了済みの過去の記録には、さかのぼって付けない

-- 入浴 1 回のコインの量【仮】。変えるときは、新しいマイグレーションで置き換える
create function public.bath_finish_coin_amount()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 1000
$$;

-- 入浴の完了に対する付与（サーバー専用）。record_bath_finish と src/server/game/coins.ts の両方がこれを使い、付ける道を 1 つにする。
-- その日の分がすでに付いていれば、台帳を増やさず最初の行を返す（別の記録の行のこともある）。
-- 本人の記録か・完了しているかの検査と、同じ利用者の直列化（advisory lock）は award_coins が行う
create function public.award_bath_finish_coins(p_user_id uuid, p_bath_record_id bigint)
returns public.coin_ledger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_started_at timestamptz;
  v_row public.coin_ledger;
begin
  select started_at into v_started_at from public.bath_records where id = p_bath_record_id and user_id = p_user_id;
  if not found then
    raise exception 'bath record not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.award_coins(
    p_user_id,
    public.bath_finish_coin_amount(),
    'bath_finish',
    -- 日付の書式は接続の設定（DateStyle）に左右されないように固定する
    'bath_finish:' || to_char(public.bath_day(v_started_at), 'YYYY-MM-DD'),
    p_bath_record_id
  );
  return v_row;
end;
$$;

-- 利用者には呼ばせない（量の設定・付与とも。SECURITY DEFINER の関数の中から使う）
revoke all on function public.bath_finish_coin_amount() from public;
revoke all on function public.award_bath_finish_coins(uuid, bigint) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.bath_finish_coin_amount() from anon';
    execute 'revoke all on function public.award_bath_finish_coins(uuid, bigint) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.bath_finish_coin_amount() from authenticated';
    execute 'revoke all on function public.award_bath_finish_coins(uuid, bigint) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.award_bath_finish_coins(uuid, bigint) to service_role';
  end if;
end
$$;

-- 入浴完了の記録（自己申告。BATH-3）。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 本人の、まだ完了していない記録だけを完了にし、同じトランザクションで入浴のコインを付ける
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
  update public.bath_records
    set finished_at = now()
    where id = p_record_id and user_id = v_user and finished_at is null
    returning * into v_row;
  if v_row.id is null then
    raise exception 'record not found or already finished' using errcode = 'P0002';
  end if;
  -- 失敗したら例外のまま終わらせ、完了の記録ごと巻き戻す（コインの無い完了を残さない）
  perform public.award_bath_finish_coins(v_user, v_row.id);
  return v_row;
end;
$$;
