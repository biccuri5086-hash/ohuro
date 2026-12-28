-- 家具をコインで買う（Issue #300。決めた内容は Issue #298）。DB の側だけで、画面は別の PR。数値はすべて【仮】
--  - 値段はグレード、買える数と置ける数は大小だけで決まる。利用者からは品目と冪等キーだけを受け取る
--  - コインの消費・所持品の追加・購入の履歴は同じトランザクション。拒否・失敗のときは何も変わらない
--  - 竹・松・限定は、items と furniture_items に行を足すだけで売れる（新しい種類の家具なら furniture_kinds にも足す）
--  - 部屋の枠は、小さい家具が 1〜20、大きい家具が 21〜26。枠の番号は 1 人 1 回だけ（主キー）なので、
--    枠と大小の対応を守れば、同時に書き込んでも大 6 個・小 20 個を超えない
--  - 返品・限定の売る期間・お金での販売は作らない
-- 表示用の写しは src/lib/game/furniture.ts。一致は tests/db/furniture-shop.test.ts で確かめる

-- グレードと値段。限定は 1 つずつ値段が違うので、furniture_items.limited_price で持つ
create table public.furniture_grades (
  grade text primary key check (grade in ('ume', 'take', 'matsu', 'limited')),
  price integer check (price > 0),
  check ((grade = 'limited') = (price is null))
);

-- 大小と、同じ品目を買える数・部屋で使える枠（置ける数 = 枠の数）。
-- 枠の全体は home_slot_range() と同じにする（変えるときは、置いてある家具の枠も合わせる）
create table public.furniture_sizes (
  size text primary key check (size in ('large', 'small')),
  purchase_limit integer not null check (purchase_limit > 0),
  first_slot integer not null,
  last_slot integer not null,
  check (first_slot <= last_slot),
  -- 大小で枠が重ならない
  exclude using gist (int4range(first_slot, last_slot, '[]') with &&)
);

-- 家具の種類と大小。グレードが違っても大小は同じ
create table public.furniture_kinds (
  kind text primary key check (kind ~ '^[a-z0-9_]{1,32}$'),
  size text not null references public.furniture_sizes (size)
);

-- 品目（種類 × グレード）と、売っているか
create table public.furniture_items (
  item_id text primary key references public.items (id),
  kind text not null references public.furniture_kinds (kind),
  -- 仮の家具だけ null（売らない）
  grade text references public.furniture_grades (grade),
  -- 限定の値段。限定のほかでは入れられない
  limited_price integer check (limited_price > 0),
  on_sale boolean not null default false,
  check (limited_price is null or grade is not distinct from 'limited'),
  -- 値段の決まらないものは売れない
  check (not on_sale or (grade is not null and (grade <> 'limited' or limited_price is not null)))
);

-- 梅・竹・松は、種類ごとに 1 品目ずつ。限定は何回でも出せるように縛らない
create unique index furniture_items_kind_grade_uidx on public.furniture_items (kind, grade) where grade <> 'limited';

-- 購入の履歴（1 個買うごとに 1 行）。同じ冪等キーの再送に、最初の結果を返すために使う
create table public.furniture_purchases (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{1,100}$'),
  item_id text not null references public.items (id),
  -- 買ったときの値段
  price integer not null check (price > 0),
  -- 同じトランザクションで作った行（台帳の消費・所持品）
  ledger_id bigint not null references public.coin_ledger (id),
  user_item_id bigint not null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  foreign key (user_id, user_item_id) references public.user_items (user_id, id)
);

alter table public.furniture_grades enable row level security;
alter table public.furniture_grades force row level security;
alter table public.furniture_sizes enable row level security;
alter table public.furniture_sizes force row level security;
alter table public.furniture_kinds enable row level security;
alter table public.furniture_kinds force row level security;
alter table public.furniture_items enable row level security;
alter table public.furniture_items force row level security;
alter table public.furniture_purchases enable row level security;
alter table public.furniture_purchases force row level security;

-- 権限: 既定の権限をすべて外してから、読み取りだけを与える
revoke all on public.furniture_grades, public.furniture_sizes, public.furniture_kinds, public.furniture_items,
  public.furniture_purchases from public, anon, authenticated;
grant select on public.furniture_grades, public.furniture_sizes, public.furniture_kinds, public.furniture_items,
  public.furniture_purchases to authenticated;

-- 設定は、ログインした全員が読める
create policy furniture_grades_select_authenticated on public.furniture_grades
  for select to authenticated using (true);
create policy furniture_sizes_select_authenticated on public.furniture_sizes
  for select to authenticated using (true);
create policy furniture_kinds_select_authenticated on public.furniture_kinds
  for select to authenticated using (true);
create policy furniture_items_select_authenticated on public.furniture_items
  for select to authenticated using (true);

create policy furniture_purchases_select_own on public.furniture_purchases
  for select to authenticated
  using (user_id = (select auth.uid()));

insert into public.furniture_grades (grade, price) values
  ('ume', 500), ('take', 1000), ('matsu', 1500), ('limited', null);

insert into public.furniture_sizes (size, purchase_limit, first_slot, last_slot) values
  ('small', 5, 1, 20), ('large', 1, 21, 26);

-- 種類の名前は art/furniture.json の id の「-」を「_」にしたもの（のれんは 3 枚の絵で 1 つ）。
-- placeholder は仮の家具 furniture_01〜04。これまで枠 1〜20 のどこにでも、同じものをいくつでも置けたので、
-- すでにある配置がそのまま上限に収まるように「小さい」にする
insert into public.furniture_kinds (kind, size) values
  ('rotenburo', 'large'),
  ('senmendai', 'large'),
  ('rattan_chair', 'large'),
  ('tansu', 'large'),
  ('bookshelf', 'large'),
  ('chabudai', 'large'),
  ('furoisu', 'small'),
  ('kago', 'small'),
  ('andon', 'small'),
  ('hanakazari', 'small'),
  ('noren', 'small'),
  ('marumado', 'small'),
  ('placeholder', 'small');

-- 梅の 12 品目。rarity_tier は not null のため仮の 1 を入れているだけで、グレードとは関係がない（表示や計算に使わない）
insert into public.items (id, kind, name, rarity_tier) values
  ('furniture_rotenburo_ume', 'furniture', '梅の露天風呂', 1),
  ('furniture_senmendai_ume', 'furniture', '梅の洗面台', 1),
  ('furniture_rattan_chair_ume', 'furniture', '梅の籐のいす', 1),
  ('furniture_tansu_ume', 'furniture', '梅のたんす', 1),
  ('furniture_bookshelf_ume', 'furniture', '梅の本棚', 1),
  ('furniture_chabudai_ume', 'furniture', '梅のちゃぶ台', 1),
  ('furniture_furoisu_ume', 'furniture', '梅の風呂いす', 1),
  ('furniture_kago_ume', 'furniture', '梅の脱衣かご', 1),
  ('furniture_andon_ume', 'furniture', '梅の行灯', 1),
  ('furniture_hanakazari_ume', 'furniture', '梅の花かざり', 1),
  ('furniture_noren_ume', 'furniture', '梅ののれん', 1),
  ('furniture_marumado_ume', 'furniture', '梅の丸窓', 1);

insert into public.furniture_items (item_id, kind, grade, on_sale)
select 'furniture_' || kind || '_ume', kind, 'ume', true from public.furniture_kinds where kind <> 'placeholder';

insert into public.furniture_items (item_id, kind)
select id, 'placeholder' from public.items where id in ('furniture_01', 'furniture_02', 'furniture_03', 'furniture_04');

-- 家具の一覧（設定をつないだもの）。値段の決め方はここだけに置き、アプリの表示も購入の関数もこれを読む
create view public.furniture_catalog with (security_invoker = true) as
select f.item_id, i.name, f.kind, f.grade, k.size,
       coalesce(g.price, f.limited_price) as price,
       s.purchase_limit, s.first_slot, s.last_slot, f.on_sale
from public.furniture_items f
  join public.items i on i.id = f.item_id and i.kind = 'furniture'
  join public.furniture_kinds k on k.kind = f.kind
  join public.furniture_sizes s on s.size = k.size
  left join public.furniture_grades g on g.grade = f.grade;

revoke all on public.furniture_catalog from public, anon, authenticated;
grant select on public.furniture_catalog to authenticated;

-- 家具を 1 個買う。値段・個数・利用者は受け取らず、DB と auth.uid() で決める。
-- 冪等キーは「買う」操作 1 回につき 1 つをアプリが作る（UUID など）。同じキーの再送は、何も減らさず最初の結果を返す。
-- 拒否するときは何も変えない。アプリは次の文言で区別する:
--   invalid idempotency key / idempotency key already used for another item / furniture not found /
--   furniture is not on sale / purchase limit reached / insufficient coins
create function public.purchase_furniture(p_item_id text, p_idempotency_key text)
returns public.furniture_purchases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_purchase public.furniture_purchases;
  v_furniture public.furniture_catalog;
  v_owned bigint;
  v_balance bigint;
  v_ledger_id bigint;
  v_user_item public.user_items;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'invalid idempotency key' using errcode = '22023';
  end if;

  -- コイン台帳への書き込みと同じ鍵で直列にする（award_coins・draw_gacha・break_pet_milestone と同じ）。
  -- 再送の確認・買った数・残高は、この後で読む
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));

  -- 再送: 売り切りや残高不足になっていても、最初の結果を返す
  select * into v_purchase from public.furniture_purchases
    where user_id = v_user and idempotency_key = p_idempotency_key;
  if found then
    if v_purchase.item_id is distinct from p_item_id then
      raise exception 'idempotency key already used for another item' using errcode = '22023';
    end if;
    return v_purchase;
  end if;

  select * into v_furniture from public.furniture_catalog where item_id = p_item_id;
  if not found then
    raise exception 'furniture not found' using errcode = 'P0002';
  end if;
  if not v_furniture.on_sale then
    raise exception 'furniture is not on sale' using errcode = 'P0001';
  end if;
  -- 買える数は、いま持っている数で数える【仮】（今は購入のほかに手に入る道がないので、買った数と同じ）
  select count(*) into v_owned from public.user_items where user_id = v_user and item_id = p_item_id;
  if v_owned >= v_furniture.purchase_limit then
    raise exception 'purchase limit reached' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount), 0) into v_balance from public.coin_ledger where user_id = v_user;
  if v_balance < v_furniture.price then
    raise exception 'insufficient coins' using errcode = 'P0001';
  end if;

  -- 台帳の冪等キーは用途の名前を頭に付け、入浴（bath_finish:）・ガチャ（gacha:）・節目（pet_milestone:）と重ならないようにする
  insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
  values (v_user, -v_furniture.price, 'furniture', 'furniture:' || p_idempotency_key)
  returning id into v_ledger_id;
  v_user_item := public.grant_item(v_user, p_item_id, 'purchase');
  insert into public.furniture_purchases (user_id, idempotency_key, item_id, price, ledger_id, user_item_id)
  values (v_user, p_idempotency_key, p_item_id, v_furniture.price, v_ledger_id, v_user_item.id)
  returning * into v_purchase;
  return v_purchase;
end;
$$;

-- 枠と家具の大小の対応を守る。書き込みの後（after）に動かすのは、所持・種類の判定（RLS）と
-- 枠・座標の制約を先に働かせ、他人の所持品の大小をエラーの違いで知られないようにするため
create function public.check_home_furniture_slot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_furniture public.furniture_catalog;
begin
  select c.* into v_furniture
    from public.user_items u join public.furniture_catalog c on c.item_id = u.item_id
    where u.user_id = new.user_id and u.id = new.user_item_id;
  if not found then
    raise exception 'furniture size is not set' using errcode = '23514';
  end if;
  if new.slot not between v_furniture.first_slot and v_furniture.last_slot then
    raise exception 'slot does not match furniture size' using errcode = '23514',
      detail = format('%s furniture uses slots %s to %s', v_furniture.size, v_furniture.first_slot, v_furniture.last_slot);
  end if;
  return null;
end;
$$;

-- 関数の実行権限: 既定（public への実行権限）を外し、利用者には購入だけを与える
revoke all on function public.purchase_furniture(text, text) from public, anon, authenticated;
revoke all on function public.check_home_furniture_slot() from public, anon, authenticated;
grant execute on function public.purchase_furniture(text, text) to authenticated;

-- 動かすだけ（x・y）の更新では調べない
create trigger home_furniture_check_slot
  after insert or update of user_id, slot, user_item_id on public.home_furniture
  for each row execute function public.check_home_furniture_slot();

-- 枠の全体を 20 から 26 に広げる（広げるだけなので、すでにある配置は CHECK 制約を満たしたまま）。
-- 大小の対応を守るトリガーを付けた後に行う
create or replace function public.home_slot_range()
returns int4range
language sql immutable security invoker set search_path = ''
as $$ select int4range(1, 26, '[]') $$;
