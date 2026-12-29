-- コイン台帳と、サーバー側の報酬の確定（Issue #162・D-034。GAME-7・GAME-8、禁止事項 9「クライアントだけでのコイン確定」）
--  - コインの付与・消費はすべてこの台帳の行（履歴）で表し、残高は台帳の合計から求める（残高の列は持たない）
--  - 利用者は自分の台帳を読めるだけ。書き込みはサーバー専用の関数（service_role だけが実行できる）だけ。クライアントはコインを作れない
--  - 同じ入浴の記録に二重に付与しない（冪等）: bath_record_id に一意制約、さらに (user_id, idempotency_key) も一意
--  - 付与量・上限は決めない: 付与量は呼び出す側（サーバーの設定値【仮】）が渡す。DB は正の整数かだけを検査する。
--    1 日の報酬上限は未確定（GAME_DESIGN.md 2 章）なので作らない。後から足せるよう、付与は award_coins 1 か所に集めてある
--  - 写真チェックの結果（photo_check_*）は読まない。写真失敗時の報酬は OPEN-1 が未確定で、ここでは決めない
--  - 消費（ガチャ。#164）の関数・残高不足の拒否はこの Issue に含めない。台帳は負の量（消費）も持てる形にしてある

create table public.coin_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- 付与は正、消費は負の整数。0 は不可
  amount integer not null check (amount <> 0),
  -- 理由の種類（例: bath_finish・gacha）。一覧は未確定なので値は縛らず、形だけ検査する
  reason text not null check (reason ~ '^[a-z0-9_]{1,32}$'),
  -- 同じ操作の二重実行を防ぐキー（呼び出す側が決める。例: bath_record:123）
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  -- 入浴の記録に由来する付与のとき、その記録
  bath_record_id bigint references public.bath_records (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

-- 1 つの入浴の記録からの付与は 1 回だけ
create unique index coin_ledger_bath_record_uidx on public.coin_ledger (bath_record_id) where bath_record_id is not null;
create index coin_ledger_user_idx on public.coin_ledger (user_id, created_at desc);

alter table public.coin_ledger enable row level security;
alter table public.coin_ledger force row level security;

-- 権限: 既定の権限をすべて外してから、読み取りだけを与える
revoke all on public.coin_ledger from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.coin_ledger from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.coin_ledger from authenticated';
    execute 'grant select on public.coin_ledger to authenticated';
  end if;
end
$$;

create policy coin_ledger_select_own on public.coin_ledger
  for select to authenticated
  using (user_id = (select auth.uid()));

-- コインの付与（サーバー専用。service_role だけが実行できる）。
-- 同じ idempotency_key・同じ入浴の記録での 2 回目以降は、新しい行を作らず最初の行を返す。
-- 入浴の記録を指定する場合は、本人の記録で、完了の自己申告（finished_at）があるものだけを対象にする
create function public.award_coins(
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
      and (idempotency_key = p_idempotency_key or (p_bath_record_id is not null and bath_record_id = p_bath_record_id));
  if found then
    return v_row;
  end if;

  insert into public.coin_ledger (user_id, amount, reason, idempotency_key, bath_record_id)
  values (p_user_id, p_amount, p_reason, p_idempotency_key, p_bath_record_id)
  returning * into v_row;
  return v_row;
end;
$$;

-- 残高（台帳の合計）。サーバー専用
create function public.coin_balance(p_user_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(amount), 0)::bigint from public.coin_ledger where user_id = p_user_id
$$;

-- 利用者が自分の残高を読むための関数（本人だけ。auth.uid() の台帳の合計）
create function public.my_coin_balance()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(amount), 0)::bigint from public.coin_ledger where user_id = (select auth.uid())
$$;

-- 関数の実行権限: 既定（public への実行権限）を外す
revoke all on function public.award_coins(uuid, integer, text, text, bigint) from public;
revoke all on function public.coin_balance(uuid) from public;
revoke all on function public.my_coin_balance() from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.award_coins(uuid, integer, text, text, bigint) from anon';
    execute 'revoke all on function public.coin_balance(uuid) from anon';
    execute 'revoke all on function public.my_coin_balance() from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.award_coins(uuid, integer, text, text, bigint) from authenticated';
    execute 'revoke all on function public.coin_balance(uuid) from authenticated';
    -- 自分の残高だけは利用者が読める
    execute 'grant execute on function public.my_coin_balance() to authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.award_coins(uuid, integer, text, text, bigint) to service_role';
    execute 'grant execute on function public.coin_balance(uuid) to service_role';
  end if;
end
$$;
