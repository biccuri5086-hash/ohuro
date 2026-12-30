-- 無料ガチャの品目・率・かぶり・天井（Issue #382。DECISIONS.md D-380-1・D-384-1）。DB の側だけで、画面は別の Issue。数値はすべて【仮】
--  - 品目は 65 点: お湯わらし 12 体（★3）・衣装 5 着（★2）・装飾 48 点（6 テーマ × 8 品。★2 と ★1）
--  - 率は gacha_pool の整数の重みで持つ（合計 1200）。★は items.rarity_tier。★3 の 0.5% = 6、衣装 4% = 48、
--    ★2 の装飾 20%/24 = 10、★1 の装飾 2.25% = 27
--  - 抽選・コインの消費・付与・かけら・記録は、同じトランザクション。同じ冪等キーの再送では何も変えず、最初の結果を返す
--  - かけらと天井の回数は、残高の列を持たず、記録の合計・件数から求める（コインと同じ）
--  - 関数は service_role だけが呼べる（Issue #164 と同じ信頼の境界）。利用者は自分の記録を読めるだけ
--  - 以前の抽選の関数 draw_gacha は消す。以前の履歴の表 gacha_draws は、記録として残す（新しい抽選では書かない）
--  - 装飾は kind = 'furniture'。部屋の枠（大小）は決めていないので furniture_items には足さず、まだ部屋に置けない
--  - 衣装の「だれの衣装か」を確かめる作り、有料の仕組み、事前登録の特典は、この Issue では作らない
-- 表示用の写しは src/lib/game/gacha.ts。一致は tests/db/free-gacha.test.ts で確かめる

-- 費用・回数・かけらの量【仮】。DB ではこの 1 か所だけで決める（変えるときは、新しいマイグレーションで置き換える）
create function public.gacha_settings(
  out single_cost integer,          -- 1 回のコイン
  out ten_cost integer,             -- 10 連のコイン
  out ten_results integer,          -- 10 連で出る数（最後の 1 つは ★2 以上の装飾）
  out pity_pulls integer,           -- 天井: この回数ごとに 1 つ選べる
  out shards_star1 integer,         -- かぶりのかけら
  out shards_star2 integer,
  out shards_star3 integer,
  out exchange_decor_star1 integer, -- 交換に要るかけら
  out exchange_decor_star2 integer,
  out exchange_costume integer
)
language sql
immutable
set search_path = ''
as $$
  select 1000, 10000, 11, 100, 1, 5, 10, 10, 50, 150
$$;

-- お湯わらし 12 体は、すべて ★3（D-380-1。D-286-1 の★の割り振りを置き換える）。所持品・育成の行は変えない
update public.items set rarity_tier = 3 where id in (
  'pet_ryuusei', 'pet_furopen', 'pet_yugekitsune', 'pet_awamoko', 'pet_hotarubi', 'pet_kuragera',
  'pet_hinomaru', 'pet_yuzunyan', 'pet_rakkoru', 'pet_mizuhane', 'pet_yuzukapi', 'pet_ishikorori');

-- 衣装 5 着（D-286-2・D-370-1。★2）
insert into public.items (id, kind, name, rarity_tier) values
  ('costume_yunosuke_cape', 'costume', '湯上がりケープ', 2),
  ('costume_yunosuke_haori', 'costume', '湯宿の若だんな羽織', 2),
  ('costume_ryuusei_hagoromo', 'costume', '天の川の羽衣', 2),
  ('costume_furopen_happi', 'costume', '番台さんのはっぴ', 2),
  ('costume_yugekitsune_yukata', 'costume', '湯の花ゆかた', 2);

-- 装飾 48 点（D-384-1）。識別子と名前は【仮】
insert into public.items (id, kind, name, rarity_tier)
select 'decor_' || t.theme || '_' || p.part, 'furniture', t.label || 'の' || p.label, p.stars
from (values
    ('kingyo', '金魚'), ('sakura', 'さくら'), ('tsukiusagi', '月うさぎ'),
    ('yukimi', '雪見'), ('awashizuku', 'あわしずく'), ('yuzu', 'ゆず')
  ) as t (theme, label)
  cross join (values
    ('yubune', '湯船', 2), ('futon', '敷き布団', 2), ('senmendai', '洗面台', 2), ('zaisu', '座椅子', 2),
    ('chabudai', 'ちゃぶ台', 1), ('tansu', 'たんす', 1), ('noren', 'のれん', 1), ('andon', '行灯', 1)
  ) as p (part, label, stars);

-- 排出の表を置き換える。表の中身はこのマイグレーションの 65 点だけにする（本番の値は入っていなかった。試しの行があれば消す）
delete from public.gacha_pool;
insert into public.gacha_pool (item_id, weight)
select id,
  case
    when kind = 'pet' then 6
    when kind = 'costume' then 48
    when rarity_tier = 2 then 10
    else 27
  end
from public.items
where id like 'decor\_%'
  or id in (
    'costume_yunosuke_cape', 'costume_yunosuke_haori', 'costume_ryuusei_hagoromo', 'costume_furopen_happi',
    'costume_yugekitsune_yukata',
    'pet_ryuusei', 'pet_furopen', 'pet_yugekitsune', 'pet_awamoko', 'pet_hotarubi', 'pet_kuragera',
    'pet_hinomaru', 'pet_yuzunyan', 'pet_rakkoru', 'pet_mizuhane', 'pet_yuzukapi', 'pet_ishikorori');

-- 以前の抽選の関数を消す（置き換え）
drop function public.draw_gacha(uuid, integer, text);
comment on table public.gacha_draws is '今後使わない（Issue #382）。新しい抽選の記録は public.gacha_pulls・public.gacha_pull_items';

-- 抽選の操作（1 回または 10 連）。1 回の操作が 1 行
create table public.gacha_pulls (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 100),
  -- 引いた回数の指定（1 回か 10 連）
  pull_count integer not null check (pull_count in (1, 10)),
  cost integer not null check (cost > 0),
  -- 同じトランザクションで作った台帳の消費の行
  ledger_id bigint not null references public.coin_ledger (id),
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  unique (user_id, id)
);

-- 出た品目（1 つが 1 行。10 連は 11 行）。行の数が天井の回数になる
create table public.gacha_pull_items (
  id bigint generated always as identity primary key,
  -- auth.users にも直接つなぐ。アカウント削除で、所持品より先か同時に消えるようにするため
  user_id uuid not null references auth.users (id) on delete cascade,
  pull_id bigint not null,
  position integer not null check (position >= 1),
  item_id text not null references public.items (id),
  stars smallint not null check (stars between 1 and 3),
  -- 抽選したときの、その品目の重みと、抽選の対象全体の重みの合計（10 連の最後は、★2 以上の装飾だけが対象）
  weight integer not null check (weight > 0),
  total_weight integer not null check (total_weight >= weight),
  -- かぶりのときは所持品を増やさず、かけらにする
  duplicate boolean not null,
  shards integer not null check (shards >= 0),
  user_item_id bigint,
  created_at timestamptz not null default now(),
  unique (pull_id, position),
  check (duplicate = (user_item_id is null)),
  check (duplicate = (shards > 0)),
  foreign key (user_id, pull_id) references public.gacha_pulls (user_id, id) on delete cascade,
  foreign key (user_id, user_item_id) references public.user_items (user_id, id)
);

create index gacha_pull_items_user_idx on public.gacha_pull_items (user_id, id);

-- かけらでの交換
create table public.gacha_exchanges (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 100),
  item_id text not null references public.items (id),
  shards_spent integer not null check (shards_spent > 0),
  user_item_id bigint not null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  foreign key (user_id, user_item_id) references public.user_items (user_id, id)
);

-- 天井で選んで受け取った記録
create table public.gacha_pity_claims (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 100),
  item_id text not null references public.items (id),
  user_item_id bigint not null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  foreign key (user_id, user_item_id) references public.user_items (user_id, id)
);

alter table public.gacha_pulls enable row level security;
alter table public.gacha_pulls force row level security;
alter table public.gacha_pull_items enable row level security;
alter table public.gacha_pull_items force row level security;
alter table public.gacha_exchanges enable row level security;
alter table public.gacha_exchanges force row level security;
alter table public.gacha_pity_claims enable row level security;
alter table public.gacha_pity_claims force row level security;

-- 権限: 既定の権限をすべて外してから、読み取りだけを与える
revoke all on public.gacha_pulls, public.gacha_pull_items, public.gacha_exchanges, public.gacha_pity_claims
  from public, anon, authenticated;
grant select on public.gacha_pulls, public.gacha_pull_items, public.gacha_exchanges, public.gacha_pity_claims to authenticated;

create policy gacha_pulls_select_own on public.gacha_pulls
  for select to authenticated using (user_id = (select auth.uid()));
create policy gacha_pull_items_select_own on public.gacha_pull_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy gacha_exchanges_select_own on public.gacha_exchanges
  for select to authenticated using (user_id = (select auth.uid()));
create policy gacha_pity_claims_select_own on public.gacha_pity_claims
  for select to authenticated using (user_id = (select auth.uid()));

-- かけら・天井のいまの状態（サーバー専用）
create function public.gacha_status(
  p_user_id uuid,
  out shards bigint,
  out total_pulls bigint,
  out pity_claims_available bigint,
  out pulls_until_next_claim bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select coalesce(sum(i.shards), 0) from public.gacha_pull_items i where i.user_id = p_user_id)
      - (select coalesce(sum(e.shards_spent), 0) from public.gacha_exchanges e where e.user_id = p_user_id),
    n.total,
    n.total / s.pity_pulls - (select count(*) from public.gacha_pity_claims c where c.user_id = p_user_id),
    s.pity_pulls - n.total % s.pity_pulls
  from public.gacha_settings() s,
    (select count(*) as total from public.gacha_pull_items where user_id = p_user_id) n
$$;

-- ガチャを引く（サーバー専用）。p_count は 1（1 回）か 10（10 連）。費用・率・出る数は DB が決める。
-- 拒否するときは何も変えない。文言:
--   invalid idempotency key / invalid pull count / idempotency key already used for another request /
--   insufficient coins / gacha pool is empty
create function public.pull_gacha(p_user_id uuid, p_count integer, p_idempotency_key text)
returns setof public.gacha_pull_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings record;
  v_pull public.gacha_pulls;
  v_cost integer;
  v_results integer;
  v_balance bigint;
  v_ledger_id bigint;
  v_rare_only boolean;
  v_total bigint;
  v_roll bigint;
  v_item record;
  v_owned boolean;
  v_shards integer;
  v_user_item_id bigint;
begin
  if p_user_id is null or p_count is null or p_idempotency_key is null then
    raise exception 'user, count and idempotency key are required' using errcode = '22023';
  end if;
  if p_count not in (1, 10) then
    raise exception 'invalid pull count' using errcode = '22023';
  end if;
  if char_length(p_idempotency_key) not between 1 and 100 then
    raise exception 'invalid idempotency key' using errcode = '22023';
  end if;
  select * into v_settings from public.gacha_settings();

  -- コイン台帳への書き込みと同じ lock で、同じ利用者の操作を直列にする（award_coins・交換・天井と同じ鍵）
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  -- 二重送信: 同じキーの抽選があれば、その結果を返す（残高が足りなくなっていても拒否しない）
  select * into v_pull from public.gacha_pulls where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if v_pull.pull_count <> p_count then
      raise exception 'idempotency key already used for another request' using errcode = '22023';
    end if;
    return query select * from public.gacha_pull_items where pull_id = v_pull.id order by position;
    return;
  end if;

  v_cost := case when p_count = 10 then v_settings.ten_cost else v_settings.single_cost end;
  v_results := case when p_count = 10 then v_settings.ten_results else 1 end;

  select coalesce(sum(amount), 0) into v_balance from public.coin_ledger where user_id = p_user_id;
  if v_balance < v_cost then
    raise exception 'insufficient coins' using errcode = 'P0001';
  end if;

  insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
  values (p_user_id, -v_cost, 'gacha', 'gacha_pull:' || p_idempotency_key)
  returning id into v_ledger_id;
  insert into public.gacha_pulls (user_id, idempotency_key, pull_count, cost, ledger_id)
  values (p_user_id, p_idempotency_key, p_count, v_cost, v_ledger_id)
  returning * into v_pull;

  for v_position in 1..v_results loop
    -- 10 連の最後の 1 つは、★2 以上の装飾だけから選ぶ（D-373-1・D-380-1）
    v_rare_only := p_count = 10 and v_position = v_results;
    select coalesce(sum(p.weight), 0) into v_total
      from public.gacha_pool p join public.items i on i.id = p.item_id
      where not v_rare_only or (i.kind = 'furniture' and i.rarity_tier >= 2);
    if v_total <= 0 then
      raise exception 'gacha pool is empty' using errcode = 'P0001';
    end if;

    -- 0 以上 v_total 未満の整数を暗号論的な乱数（48 ビット）から作り、重みの累積で当たりを決める。
    -- 48 ビットの剰余の偏りは v_total / 2^48 より小さく、実用上は無視できる
    v_roll := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::bit(48)::bigint % v_total;
    select t.item_id, t.weight, t.kind, t.stars into v_item
    from (
      select p.item_id, p.weight, i.kind, i.rarity_tier as stars,
             sum(p.weight) over (order by p.item_id rows between unbounded preceding and current row) as upper_bound
      from public.gacha_pool p join public.items i on i.id = p.item_id
      where not v_rare_only or (i.kind = 'furniture' and i.rarity_tier >= 2)
    ) t
    where v_roll < t.upper_bound
    order by t.upper_bound
    limit 1;

    -- 持っている品目（同じ 10 連で先に出たものも含む）は、所持品を増やさずかけらにする
    select exists (select 1 from public.user_items where user_id = p_user_id and item_id = v_item.item_id) into v_owned;
    if v_owned then
      v_shards := case v_item.stars
        when 1 then v_settings.shards_star1
        when 2 then v_settings.shards_star2
        else v_settings.shards_star3
      end;
      v_user_item_id := null;
    else
      v_shards := 0;
      v_user_item_id := (public.grant_item(p_user_id, v_item.item_id, 'gacha')).id;
    end if;

    insert into public.gacha_pull_items
      (user_id, pull_id, position, item_id, stars, weight, total_weight, duplicate, shards, user_item_id)
    values
      (p_user_id, v_pull.id, v_position, v_item.item_id, v_item.stars, v_item.weight, v_total, v_owned, v_shards, v_user_item_id);
  end loop;

  return query select * from public.gacha_pull_items where pull_id = v_pull.id order by position;
end;
$$;

-- かけらで装飾か衣装と交換する（サーバー専用）。お湯わらしは交換できない。装飾と衣装は 1 点ずつ。
-- 拒否するときは何も変えない。文言:
--   invalid idempotency key / idempotency key already used for another request / item not exchangeable /
--   already owned / insufficient shards
create function public.exchange_gacha_item(p_user_id uuid, p_item_id text, p_idempotency_key text)
returns public.gacha_exchanges
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.gacha_exchanges;
  v_item record;
  v_cost integer;
  v_user_item_id bigint;
begin
  if p_user_id is null or p_item_id is null or p_idempotency_key is null then
    raise exception 'user, item and idempotency key are required' using errcode = '22023';
  end if;
  if char_length(p_idempotency_key) not between 1 and 100 then
    raise exception 'invalid idempotency key' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  select * into v_row from public.gacha_exchanges where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if v_row.item_id <> p_item_id then
      raise exception 'idempotency key already used for another request' using errcode = '22023';
    end if;
    return v_row;
  end if;

  select i.kind, i.rarity_tier as stars into v_item
    from public.gacha_pool p join public.items i on i.id = p.item_id
    where p.item_id = p_item_id and i.kind in ('costume', 'furniture');
  if not found then
    raise exception 'item not exchangeable' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.user_items where user_id = p_user_id and item_id = p_item_id) then
    raise exception 'already owned' using errcode = 'P0001';
  end if;
  select case
      when v_item.kind = 'costume' then s.exchange_costume
      when v_item.stars = 1 then s.exchange_decor_star1
      else s.exchange_decor_star2
    end into v_cost
  from public.gacha_settings() s;
  if (select shards from public.gacha_status(p_user_id)) < v_cost then
    raise exception 'insufficient shards' using errcode = 'P0001';
  end if;

  v_user_item_id := (public.grant_item(p_user_id, p_item_id, 'gacha_exchange')).id;
  insert into public.gacha_exchanges (user_id, idempotency_key, item_id, shards_spent, user_item_id)
  values (p_user_id, p_idempotency_key, p_item_id, v_cost, v_user_item_id)
  returning * into v_row;
  return v_row;
end;
$$;

-- 天井で 1 つ選んで受け取る（サーバー専用）。選べるのは、★3 のお湯わらしか装飾で、まだ持っていないもの。
-- 拒否するときは何も変えない（受け取れる回数も減らない）。文言:
--   invalid idempotency key / idempotency key already used for another request / item not selectable /
--   already owned / no pity claim available
create function public.claim_gacha_pity(p_user_id uuid, p_item_id text, p_idempotency_key text)
returns public.gacha_pity_claims
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.gacha_pity_claims;
  v_user_item_id bigint;
begin
  if p_user_id is null or p_item_id is null or p_idempotency_key is null then
    raise exception 'user, item and idempotency key are required' using errcode = '22023';
  end if;
  if char_length(p_idempotency_key) not between 1 and 100 then
    raise exception 'invalid idempotency key' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  select * into v_row from public.gacha_pity_claims where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if v_row.item_id <> p_item_id then
      raise exception 'idempotency key already used for another request' using errcode = '22023';
    end if;
    return v_row;
  end if;

  if not exists (
    select 1 from public.gacha_pool p join public.items i on i.id = p.item_id
    where p.item_id = p_item_id and (i.kind = 'furniture' or (i.kind = 'pet' and i.rarity_tier = 3))
  ) then
    raise exception 'item not selectable' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.user_items where user_id = p_user_id and item_id = p_item_id) then
    raise exception 'already owned' using errcode = 'P0001';
  end if;
  if (select pity_claims_available from public.gacha_status(p_user_id)) < 1 then
    raise exception 'no pity claim available' using errcode = 'P0001';
  end if;

  v_user_item_id := (public.grant_item(p_user_id, p_item_id, 'gacha_pity')).id;
  insert into public.gacha_pity_claims (user_id, idempotency_key, item_id, user_item_id)
  values (p_user_id, p_idempotency_key, p_item_id, v_user_item_id)
  returning * into v_row;
  return v_row;
end;
$$;

-- 関数の実行権限: 既定（public への実行権限）を外し、service_role だけに与える
revoke all on function public.gacha_settings() from public, anon, authenticated;
revoke all on function public.gacha_status(uuid) from public, anon, authenticated;
revoke all on function public.pull_gacha(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.exchange_gacha_item(uuid, text, text) from public, anon, authenticated;
revoke all on function public.claim_gacha_pity(uuid, text, text) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.gacha_settings() to service_role';
    execute 'grant execute on function public.gacha_status(uuid) to service_role';
    execute 'grant execute on function public.pull_gacha(uuid, integer, text) to service_role';
    execute 'grant execute on function public.exchange_gacha_item(uuid, text, text) to service_role';
    execute 'grant execute on function public.claim_gacha_pity(uuid, text, text) to service_role';
  end if;
end
$$;
