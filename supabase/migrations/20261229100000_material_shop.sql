-- 強化素材と、素材の日替わりショップ（Issue #309。決めた内容は Issue #308・D-247-3）。DB の側だけで、画面は別の PR。数値はすべて【仮】
--  - 値段・個数・1 日の上限・売る曜日・必要なレベルは material_shop_items の 1 か所で決める。利用者からは素材と冪等キーだけを受け取る
--  - 1 日の区切りは bath_day（日本時間の朝 4 時【仮】）。曜日もその日付で決める。抽選はしない
--  - コインの消費・素材の増加・購入の履歴は同じトランザクション。拒否・失敗のときは何も変わらない
--  - 素材の増減はすべて台帳（material_ledger）の行で表す。残高（user_materials）は台帳のトリガーだけが動かし、負になる行は CHECK 制約が拒否する
--  - バトルの報酬は、作るときに同じ台帳へ足す。有償コインは無いので、無償コインだけで買う
-- 表示用の写しは src/lib/game/materials.ts。一致は tests/db/material-shop.test.ts で確かめる

create table public.materials (
  id text primary key check (id ~ '^[a-z0-9_]{1,32}$'),
  name text not null,
  sort_order smallint not null unique
);

-- 売り方（素材 1 種類につき 1 行）
create table public.material_shop_items (
  material_id text primary key references public.materials (id),
  -- 1 回に買える個数と、その値段
  quantity integer not null check (quantity > 0),
  price integer not null check (price > 0),
  daily_limit integer not null check (daily_limit > 0),
  -- 売る曜日（1 = 月 … 7 = 日。bath_day の日付で決める）
  weekdays smallint[] not null
    check (cardinality(weekdays) >= 1 and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  required_player_level integer not null check (required_player_level >= 1)
);

-- 素材の増減の履歴。1 回の操作で複数の素材が動くことがあるので、素材ごとに 1 行
create table public.material_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  material_id text not null references public.materials (id),
  -- 入手は正、消費は負
  amount integer not null check (amount <> 0),
  reason text not null check (reason ~ '^[a-z0-9_]{1,32}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key, material_id)
);

-- 持っている素材の数（台帳の合計）。行が無ければ 0
create table public.user_materials (
  user_id uuid not null references auth.users (id) on delete cascade,
  material_id text not null references public.materials (id),
  quantity integer not null default 0 check (quantity >= 0),
  primary key (user_id, material_id)
);

-- 購入の履歴（1 回買うごとに 1 行）。再送に最初の結果を返すことと、1 日の回数を数えることに使う
create table public.material_purchases (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{1,100}$'),
  material_id text not null references public.materials (id),
  -- 買ったときの個数・値段と、どの日の分か（bath_day）
  quantity integer not null check (quantity > 0),
  price integer not null check (price > 0),
  shop_date date not null,
  coin_ledger_id bigint not null references public.coin_ledger (id),
  material_ledger_id bigint not null references public.material_ledger (id),
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create index material_purchases_day_idx on public.material_purchases (user_id, shop_date, material_id);

alter table public.materials enable row level security;
alter table public.materials force row level security;
alter table public.material_shop_items enable row level security;
alter table public.material_shop_items force row level security;
alter table public.material_ledger enable row level security;
alter table public.material_ledger force row level security;
alter table public.user_materials enable row level security;
alter table public.user_materials force row level security;
alter table public.material_purchases enable row level security;
alter table public.material_purchases force row level security;

-- 権限: 既定の権限をすべて外してから、読み取りだけを与える
revoke all on public.materials, public.material_shop_items, public.material_ledger, public.user_materials,
  public.material_purchases from public, anon, authenticated;
grant select on public.materials, public.material_shop_items, public.material_ledger, public.user_materials,
  public.material_purchases to authenticated;

create policy materials_select_authenticated on public.materials
  for select to authenticated using (true);
create policy material_shop_items_select_authenticated on public.material_shop_items
  for select to authenticated using (true);
create policy material_ledger_select_own on public.material_ledger
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_materials_select_own on public.user_materials
  for select to authenticated using (user_id = (select auth.uid()));
create policy material_purchases_select_own on public.material_purchases
  for select to authenticated using (user_id = (select auth.uid()));

insert into public.materials (id, name, sort_order) values
  ('yunohana', '湯の花', 1), ('yudama', '湯玉', 2), ('yunokessho', '湯の結晶', 3);

-- 湯の結晶は水曜（3）と土曜（6）だけ
insert into public.material_shop_items (material_id, quantity, price, daily_limit, weekdays, required_player_level) values
  ('yunohana', 10, 500, 2, '{1,2,3,4,5,6,7}', 1),
  ('yudama', 2, 1000, 1, '{1,2,3,4,5,6,7}', 10),
  ('yunokessho', 1, 2000, 1, '{3,6}', 20);

-- 台帳に行が入ったら、残高を同じだけ動かす。行のロックと CHECK 制約で、同時の消費でも負にならない
create function public.apply_material_ledger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 先に 0 の行を用意する（いきなり負の数で追加すると、残高があっても CHECK 制約が拒否するため）
  insert into public.user_materials (user_id, material_id) values (new.user_id, new.material_id)
  on conflict (user_id, material_id) do nothing;
  update public.user_materials set quantity = quantity + new.amount
    where user_id = new.user_id and material_id = new.material_id;
  return null;
end;
$$;

create trigger material_ledger_apply
  after insert on public.material_ledger
  for each row execute function public.apply_material_ledger();

-- ある時刻の売り場の状態。売っているか・残りの回数の決め方はここだけに置き、アプリの表示も購入の関数もこれを読む
create function public.material_shop_at(p_user_id uuid, p_at timestamptz)
returns table (
  material_id text, name text, quantity integer, price integer, daily_limit integer, weekdays smallint[],
  required_player_level integer, shop_date date, on_sale_today boolean, remaining_today integer, owned integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.material_id, m.name, i.quantity, i.price, i.daily_limit, i.weekdays, i.required_player_level,
    d.day, t.on_sale,
    -- 売らない日は 0 回
    case when t.on_sale then greatest(i.daily_limit - b.bought, 0) else 0 end,
    coalesce(u.quantity, 0)
  from public.material_shop_items i
    join public.materials m on m.id = i.material_id
    cross join (select public.bath_day(p_at) as day) d
    cross join lateral (select extract(isodow from d.day)::smallint = any (i.weekdays) as on_sale) t
    cross join lateral (
      select count(*)::integer as bought from public.material_purchases p
        where p.user_id = p_user_id and p.shop_date = d.day and p.material_id = i.material_id) b
    left join public.user_materials u on u.user_id = p_user_id and u.material_id = i.material_id
  order by m.sort_order
$$;

-- いまの売り場の状態と、持っている数（アプリの表示用）。買えるレベルかは my_player_level と required_player_level で表示する
create function public.my_material_shop()
returns table (
  material_id text, name text, quantity integer, price integer, daily_limit integer, weekdays smallint[],
  required_player_level integer, shop_date date, on_sale_today boolean, remaining_today integer, owned integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.material_shop_at((select auth.uid()), now())
$$;

-- 購入の本体。利用者と時刻を受け取るので、利用者には呼ばせない（時刻を分けているのは、朝 4 時と曜日をテストで確かめるため）
create function public.purchase_material_at(p_user_id uuid, p_material_id text, p_idempotency_key text, p_at timestamptz)
returns public.material_purchases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.material_purchases;
  v_item record;
  v_balance bigint;
  v_coin_ledger_id bigint;
  v_material_ledger_id bigint;
begin
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'invalid idempotency key' using errcode = '22023';
  end if;

  -- コイン台帳への書き込みと同じ鍵で直列にする。再送の確認・レベル・残りの回数・残高は、この後で読む
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  -- 再送: 日が変わっていても、上限・残高不足になっていても、最初の結果を返す
  select * into v_purchase from public.material_purchases
    where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if v_purchase.material_id is distinct from p_material_id then
      raise exception 'idempotency key already used for another item' using errcode = '22023';
    end if;
    return v_purchase;
  end if;

  select * into v_item from public.material_shop_at(p_user_id, p_at) s where s.material_id = p_material_id;
  if not found then
    raise exception 'material not found' using errcode = 'P0002';
  end if;
  if (select s.level from public.player_level_state(p_user_id) s) < v_item.required_player_level then
    raise exception 'player level too low' using errcode = 'P0001';
  end if;
  if not v_item.on_sale_today then
    raise exception 'material is not on sale today' using errcode = 'P0001';
  end if;
  if v_item.remaining_today < 1 then
    raise exception 'daily limit reached' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount), 0) into v_balance from public.coin_ledger where user_id = p_user_id;
  if v_balance < v_item.price then
    raise exception 'insufficient coins' using errcode = 'P0001';
  end if;

  insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
  values (p_user_id, -v_item.price, 'material', 'material:' || p_idempotency_key)
  returning id into v_coin_ledger_id;
  insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key)
  values (p_user_id, p_material_id, v_item.quantity, 'shop', 'shop:' || p_idempotency_key)
  returning id into v_material_ledger_id;
  insert into public.material_purchases
    (user_id, idempotency_key, material_id, quantity, price, shop_date, coin_ledger_id, material_ledger_id)
  values (p_user_id, p_idempotency_key, p_material_id, v_item.quantity, v_item.price, v_item.shop_date,
    v_coin_ledger_id, v_material_ledger_id)
  returning * into v_purchase;
  return v_purchase;
end;
$$;

-- 素材を 1 回分買う。値段・個数・日付・利用者は受け取らず、DB と auth.uid() で決める。
-- 冪等キーは「買う」操作 1 回につき 1 つをアプリが作る。同じキーの再送は、何も減らさず最初の結果を返す。
-- 拒否するときは何も変えない。アプリは次の文言で区別する:
--   invalid idempotency key / idempotency key already used for another item / material not found / player level too low /
--   material is not on sale today / daily limit reached / insufficient coins
create function public.purchase_material(p_material_id text, p_idempotency_key text)
returns public.material_purchases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  return public.purchase_material_at(v_user, p_material_id, p_idempotency_key, now());
end;
$$;

revoke all on function public.apply_material_ledger() from public, anon, authenticated;
revoke all on function public.material_shop_at(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.my_material_shop() from public, anon, authenticated;
revoke all on function public.purchase_material_at(uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.purchase_material(text, text) from public, anon, authenticated;
grant execute on function public.my_material_shop() to authenticated;
grant execute on function public.purchase_material(text, text) to authenticated;
