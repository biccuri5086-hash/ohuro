-- 無料ガチャ（Issue #164・D-034。GAME-4・GAME-7、禁止事項 10「クライアントだけでのガチャ抽選」）
--  - 1 回の抽選で、コイン台帳への消費の記録・乱数による抽選・所持品への付与・ガチャ履歴の記録を、同じトランザクションで行う。途中で失敗したら何も変わらない
--  - 抽選はサーバー専用の関数 draw_gacha（service_role だけが実行できる）だけ。クライアントは結果を指定・予測できない
--  - 乱数は gen_random_uuid()（PostgreSQL の暗号論的な乱数源）から取る。追加の拡張は使わない
--  - 同じ利用者の台帳への書き込み（付与 award_coins・消費）は、同じ advisory lock で直列にする。残高が負にならない・二重消費しない
--  - 消費量（仮: 30 枚）は呼び出す側（サーバーの設定値【仮】）が渡す。DB には埋め込まない
--  - 排出率は未設定（Gate 3 で設計）。この表（gacha_pool）は**空のまま**にしてあり、本番値を入れない。
--    表が空のあいだ draw_gacha は拒否する。重みは公開できる形（ログインした全員が読める）で管理する
--  - 重複アイテムの扱いは未確定（OPEN-4）。同じアイテムが出ても拒否も救済もしない（所持品に 1 行増えるだけ）
--  - 有料のコイン・有料ガチャは作らない（PAY-4）。画面・演出は別 Issue

-- 排出の表: 重み（整数）で管理する。排出率 = 重み / 全体の重みの合計。値はマイグレーションでは入れない【仮・未設定】
create table public.gacha_pool (
  item_id text primary key references public.items (id),
  weight integer not null check (weight > 0),
  updated_at timestamptz not null default now()
);

-- ガチャの履歴（抽選のたびに 1 行）。そのときの重みと合計も残し、あとから排出率を確かめられるようにする
create table public.gacha_draws (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- 同じ操作の二重実行を防ぐキー（呼び出す側が決める）
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 100),
  cost integer not null check (cost > 0),
  item_id text not null references public.items (id),
  -- 抽選したときの、そのアイテムの重みと、表全体の重みの合計
  weight integer not null check (weight > 0),
  total_weight integer not null check (total_weight >= weight),
  -- 同じトランザクションで作った行（台帳の消費・所持品）
  ledger_id bigint not null references public.coin_ledger (id),
  user_item_id bigint not null references public.user_items (id),
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create index gacha_draws_user_idx on public.gacha_draws (user_id, created_at desc);

alter table public.gacha_pool enable row level security;
alter table public.gacha_pool force row level security;
alter table public.gacha_draws enable row level security;
alter table public.gacha_draws force row level security;

-- 権限: 既定の権限をすべて外してから、読み取りだけを与える
revoke all on public.gacha_pool from public;
revoke all on public.gacha_draws from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.gacha_pool from anon';
    execute 'revoke all on public.gacha_draws from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.gacha_pool from authenticated';
    execute 'revoke all on public.gacha_draws from authenticated';
    execute 'grant select on public.gacha_pool to authenticated';
    execute 'grant select on public.gacha_draws to authenticated';
  end if;
end
$$;

-- 排出の表は、ログインした全員が読める（排出率を公開できる形で管理する。GAME_DESIGN.md 6 章）
create policy gacha_pool_select_authenticated on public.gacha_pool
  for select to authenticated
  using (true);

create policy gacha_draws_select_own on public.gacha_draws
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ガチャを 1 回引く（サーバー専用。service_role だけが実行できる）。
-- 同じ idempotency_key での 2 回目以降は、何も消費せず最初の結果を返す
create function public.draw_gacha(p_user_id uuid, p_cost integer, p_idempotency_key text)
returns public.gacha_draws
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draw public.gacha_draws;
  v_balance bigint;
  v_total bigint;
  v_roll bigint;
  v_item text;
  v_weight integer;
  v_ledger public.coin_ledger;
  v_user_item public.user_items;
begin
  if p_user_id is null or p_cost is null or p_idempotency_key is null then
    raise exception 'user, cost and idempotency key are required' using errcode = '22023';
  end if;
  if p_cost <= 0 then
    raise exception 'cost must be positive' using errcode = '22023';
  end if;
  if char_length(p_idempotency_key) not between 1 and 100 then
    raise exception 'invalid idempotency key' using errcode = '22023';
  end if;

  -- コイン台帳への書き込みと同じ lock で、同じ利用者の操作を直列にする（award_coins と同じ鍵）
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  -- 二重送信: すでに同じキーの抽選があれば、それを返す（残高が足りなくなっていても拒否しない）
  select * into v_draw from public.gacha_draws where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    return v_draw;
  end if;

  select coalesce(sum(amount), 0) into v_balance from public.coin_ledger where user_id = p_user_id;
  if v_balance < p_cost then
    raise exception 'insufficient coins' using errcode = 'P0001';
  end if;

  select coalesce(sum(weight), 0) into v_total from public.gacha_pool;
  if v_total <= 0 then
    raise exception 'gacha pool is empty' using errcode = 'P0001';
  end if;

  -- 抽選: 0 以上 v_total 未満の整数を暗号論的な乱数（48 ビット）から作り、重みの累積で当たりを決める。
  -- 48 ビットの剰余の偏りは v_total / 2^48 より小さく、実用上は無視できる
  v_roll := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::bit(48)::bigint % v_total;
  select item_id, weight into v_item, v_weight
  from (
    select item_id, weight, sum(weight) over (order by item_id rows between unbounded preceding and current row) as upper_bound
    from public.gacha_pool
  ) t
  where v_roll < upper_bound
  order by upper_bound
  limit 1;

  -- 消費（台帳に負の行）→ 付与（所持品）→ 履歴。同じトランザクション
  insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
  values (p_user_id, -p_cost, 'gacha', 'gacha:' || p_idempotency_key)
  returning * into v_ledger;

  v_user_item := public.grant_item(p_user_id, v_item, 'gacha');

  insert into public.gacha_draws (user_id, idempotency_key, cost, item_id, weight, total_weight, ledger_id, user_item_id)
  values (p_user_id, p_idempotency_key, p_cost, v_item, v_weight, v_total, v_ledger.id, v_user_item.id)
  returning * into v_draw;
  return v_draw;
end;
$$;

-- 関数の実行権限: 既定（public への実行権限）を外し、service_role だけに与える
revoke all on function public.draw_gacha(uuid, integer, text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.draw_gacha(uuid, integer, text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.draw_gacha(uuid, integer, text) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.draw_gacha(uuid, integer, text) to service_role';
  end if;
end
$$;
