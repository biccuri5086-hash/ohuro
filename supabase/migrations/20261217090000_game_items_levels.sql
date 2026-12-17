-- アイテムのマスタ・所持品・ペットの共通育成レベル（Issue #163・D-034。GAME-1・GAME-5・GAME-7）
--  - アイテムのマスタ（items）は全員が読める読み取り専用の表。初期アイテム 12 個は【仮】の識別子と名前で、絵・本番の名前は別 Issue
--  - 所持品（user_items）は本人だけが読める。書き込みはサーバー側の関数 grant_item だけ（service_role のみ実行可）。
--    クライアントは所持品を作れない・書き換えられない（禁止事項 9・10 の土台）
--  - 同じアイテムの重複所持の扱いは未確定（OPEN-4）。そのため (user_id, item_id) に一意制約をつけない。確定したら別 Issue で決める
--  - ペットの共通育成レベル（pet_levels）は利用者ごとに 1 行（全ペット共通。GAME-1）。
--    レベルの上昇条件・上限は未確定（GAME_DESIGN.md 3 章）なので、上限の制約も経験値の仕組みも作らない（下限 1 だけ）
--  - 報酬（コイン）・ガチャ・家具の配置・衣装の装備は別 Issue（#162・#164・#165）

create table public.items (
  id text primary key check (id ~ '^[a-z0-9_]{1,64}$'),
  -- 種別: ペット・衣装・家具（GAME-1〜3・5）
  kind text not null check (kind in ('pet', 'costume', 'furniture')),
  -- 表示名【仮】。本番の名前は別 Issue
  name text not null check (char_length(name) between 1 and 40),
  -- レア度の枠【仮】。段階の数・名前は未確定（OPEN-3）。1〜5 の整数の枠だけを用意する
  rarity_tier smallint not null check (rarity_tier between 1 and 5),
  created_at timestamptz not null default now()
);

create table public.user_items (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id text not null references public.items (id),
  -- 入手の経路（例: initial・gacha・grant）。名前は呼び出す側が決める。一覧は未確定なので値の種類は縛らず、形だけ検査する
  source text not null check (source ~ '^[a-z0-9_]{1,32}$'),
  acquired_at timestamptz not null default now()
);

create index user_items_user_idx on public.user_items (user_id, acquired_at desc);

create table public.pet_levels (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- 全ペット共通の育成レベル。初期値 1【仮】。上限は未確定なので制約しない
  level integer not null default 1 check (level >= 1),
  updated_at timestamptz not null default now()
);

alter table public.items enable row level security;
alter table public.items force row level security;
alter table public.user_items enable row level security;
alter table public.user_items force row level security;
alter table public.pet_levels enable row level security;
alter table public.pet_levels force row level security;

-- 権限: 既定の権限をすべて外してから、必要な分だけ与える（読み取りだけ）
revoke all on public.items from public;
revoke all on public.user_items from public;
revoke all on public.pet_levels from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.items from anon';
    execute 'revoke all on public.user_items from anon';
    execute 'revoke all on public.pet_levels from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.items from authenticated';
    execute 'revoke all on public.user_items from authenticated';
    execute 'revoke all on public.pet_levels from authenticated';
    execute 'grant select on public.items to authenticated';
    execute 'grant select on public.user_items to authenticated';
    execute 'grant select on public.pet_levels to authenticated';
  end if;
end
$$;

-- マスタは、ログインした全員が読める（所持の判定・表示のため）
create policy items_select_authenticated on public.items
  for select to authenticated
  using (true);

create policy user_items_select_own on public.user_items
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy pet_levels_select_own on public.pet_levels
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 初期アイテム 12 個【仮】: ペット 4・衣装 4・家具 4。識別子・名前・レア度の枠はすべて仮で、本番値として扱わない
insert into public.items (id, kind, name, rarity_tier) values
  ('pet_01', 'pet', '仮のペット 1', 1),
  ('pet_02', 'pet', '仮のペット 2', 2),
  ('pet_03', 'pet', '仮のペット 3', 3),
  ('pet_04', 'pet', '仮のペット 4', 4),
  ('costume_01', 'costume', '仮の衣装 1', 1),
  ('costume_02', 'costume', '仮の衣装 2', 2),
  ('costume_03', 'costume', '仮の衣装 3', 3),
  ('costume_04', 'costume', '仮の衣装 4', 4),
  ('furniture_01', 'furniture', '仮の家具 1', 1),
  ('furniture_02', 'furniture', '仮の家具 2', 2),
  ('furniture_03', 'furniture', '仮の家具 3', 3),
  ('furniture_04', 'furniture', '仮の家具 4', 4);

-- アイテムの付与（サーバー専用。service_role だけが実行できる）。
-- コイン・ガチャ・報酬を確定する側（#162・#164 のサーバー側の処理）が、同じトランザクションの中で呼ぶ想定
create function public.grant_item(p_user_id uuid, p_item_id text, p_source text)
returns public.user_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.user_items;
begin
  if p_user_id is null or p_item_id is null or p_source is null then
    raise exception 'user, item and source are required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.items where id = p_item_id) then
    raise exception 'unknown item' using errcode = '22023';
  end if;
  insert into public.user_items (user_id, item_id, source)
  values (p_user_id, p_item_id, p_source)
  returning * into v_row;
  return v_row;
end;
$$;

-- ペットの共通育成レベルの行を（なければ初期値 1【仮】で）作って返す。レベルを上げる処理は未確定（別 Issue）
create function public.ensure_pet_level(p_user_id uuid)
returns public.pet_levels
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.pet_levels;
begin
  if p_user_id is null then
    raise exception 'user is required' using errcode = '22023';
  end if;
  insert into public.pet_levels (user_id) values (p_user_id) on conflict (user_id) do nothing;
  select * into v_row from public.pet_levels where user_id = p_user_id;
  return v_row;
end;
$$;

-- 関数の実行権限: 既定（public への実行権限）を外し、service_role だけに与える。利用者（authenticated）・anon は呼べない
revoke all on function public.grant_item(uuid, text, text) from public;
revoke all on function public.ensure_pet_level(uuid) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.grant_item(uuid, text, text) from anon';
    execute 'revoke all on function public.ensure_pet_level(uuid) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.grant_item(uuid, text, text) from authenticated';
    execute 'revoke all on function public.ensure_pet_level(uuid) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.grant_item(uuid, text, text) to service_role';
    execute 'grant execute on function public.ensure_pet_level(uuid) to service_role';
  end if;
end
$$;
