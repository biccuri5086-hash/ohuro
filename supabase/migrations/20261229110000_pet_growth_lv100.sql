-- お湯わらしの強化 2 回目: Lv100 まで（Issue #309。決めた内容は Issue #308・D-286-3）。DB の側だけで、画面は別の PR。数値はすべて【仮】
--  - 1 レベルに要る経験値は、Lv1〜10 から上げるとき 50、以後 10 レベルごとに 30 ずつ増える（Lv91〜99 は 320。合計 18,180）
--  - 節目（5 の倍数、Lv95 まで）を超えるコインと素材は、下の表で決める
--  - Lv10 までの計算は変わらず、育成の状態の行も書き換えないので、育てた子のレベル・経験値・超えた節目はそのまま残る
-- 表示用の写しは src/lib/game/growth.ts。一致は tests/db/pet-growth.test.ts・tests/db/pet-milestones.test.ts で確かめる

-- 数値の設定【仮】。返す列が変わるので作り直す（節目のコインは pet_milestones に移した）
drop function public.pet_growth_settings();
create function public.pet_growth_settings(
  out bath_exp integer,        -- 入浴 1 回で、編成の子それぞれに付く経験値
  out exp_per_level integer,   -- 1 レベル上げるのに要る経験値（最初の区切り。Lv1〜10 から上げるとき）
  out exp_band_levels integer, -- 要る経験値が増える区切り（10 レベルごと）
  out exp_band_step integer,   -- 区切りごとに増える量
  out milestone_step integer,  -- 節目の間隔（5 の倍数のレベルで止まる）
  out level_cap integer,       -- 最高のレベル
  out party_size integer,      -- 編成の最大の数
  out awakening_baths integer[] -- ゆのすけの凸が 1 つ進む、累計の入浴の日数
)
language sql
immutable
set search_path = ''
as $$
  select 100, 50, 10, 30, 5, 100, 3, array[10, 30, 60, 100]
$$;

-- そのレベルになるのに要る、累計の経験値（Lv1 は 0）
create function public.pet_total_exp_for(p_level integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select coalesce(sum(s.exp_per_level + s.exp_band_step * ((l - 1) / s.exp_band_levels)), 0)::integer
  from public.pet_growth_settings() s, generate_series(1, p_level - 1) l
$$;

-- 累計の経験値と、超えた節目（まだなら 0）から決まるレベル。次の節目と level_cap で止まる。引数・返り値・権限は変えない
create or replace function public.pet_level_for(p_exp integer, p_milestone_cleared integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select max(l)
  from public.pet_growth_settings() s, generate_series(1, least(p_milestone_cleared + s.milestone_step, s.level_cap)) l
  where l = 1 or public.pet_total_exp_for(l) <= p_exp
$$;

-- 節目のレベルと、超えるのに要るコイン
create table public.pet_milestones (
  level integer primary key check (level > 0),
  coins integer not null check (coins > 0)
);

-- 節目を超えるのに要る素材。要らない素材の行は作らない
create table public.pet_milestone_materials (
  level integer not null references public.pet_milestones (level),
  material_id text not null references public.materials (id),
  quantity integer not null check (quantity > 0),
  primary key (level, material_id)
);

alter table public.pet_milestones enable row level security;
alter table public.pet_milestones force row level security;
alter table public.pet_milestone_materials enable row level security;
alter table public.pet_milestone_materials force row level security;
revoke all on public.pet_milestones, public.pet_milestone_materials from public, anon, authenticated;
grant select on public.pet_milestones, public.pet_milestone_materials to authenticated;
create policy pet_milestones_select_authenticated on public.pet_milestones
  for select to authenticated using (true);
create policy pet_milestone_materials_select_authenticated on public.pet_milestone_materials
  for select to authenticated using (true);

-- D-286-3 の表のとおり（レベル、コイン、湯の花、湯玉、湯の結晶）
with t (level, coins, yunohana, yudama, yunokessho) as (values
  (5, 500, 0, 0, 0),
  (10, 1000, 5, 0, 0),
  (15, 1500, 5, 0, 0),
  (20, 2000, 10, 0, 0),
  (25, 2500, 10, 0, 0),
  (30, 3000, 15, 0, 0),
  (35, 3500, 15, 0, 0),
  (40, 4000, 75, 10, 0),
  (45, 4500, 75, 10, 0),
  (50, 5000, 125, 13, 0),
  (55, 5500, 125, 12, 0),
  (60, 6000, 175, 15, 0),
  (65, 6500, 175, 15, 0),
  (70, 7000, 250, 75, 18),
  (75, 7500, 250, 75, 17),
  (80, 8000, 300, 100, 20),
  (85, 8500, 300, 100, 20),
  (90, 9000, 350, 125, 23),
  (95, 9500, 350, 125, 22)
), m as (
  insert into public.pet_milestones (level, coins) select level, coins from t
)
insert into public.pet_milestone_materials (level, material_id, quantity)
select t.level, x.material_id, x.quantity
from t cross join lateral (values ('yunohana', t.yunohana), ('yudama', t.yudama), ('yunokessho', t.yunokessho)) x (material_id, quantity)
where x.quantity > 0;

-- 節目を、コインと素材で超える。受け取るのは対象の子と、画面が見ていた節目のレベルだけで、費用は DB が決める。
-- 節目を受け取るのは、経験値がたまっている子で二度押し・再送をしたときに、次の節目まで払わないようにするため。
-- 節目を受け取らない前の形は、この事故が起きるので残さない（どの環境にもまだ適用していない）。
-- 拒否するときは何も変えない。アプリは次の文言で区別する:
--   pet not owned / milestone not found / milestone already cleared / milestone not reached / insufficient coins / insufficient materials
drop function public.break_pet_milestone(text);
create function public.break_pet_milestone(p_item_id text, p_milestone integer)
returns public.user_pets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_step integer;
  v_pet public.user_pets;
  v_cost integer;
  v_balance bigint;
  v_key text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select milestone_step into v_step from public.pet_growth_settings();

  -- コイン台帳への書き込みと同じ鍵で直列にする（award_coins・draw_gacha・purchase_material と同じ）。状態と残高は、この後で読む
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));

  select * into v_pet from public.user_pets where user_id = v_user and item_id = p_item_id;
  if not found then
    raise exception 'pet not owned' using errcode = 'P0002';
  end if;
  select coins into v_cost from public.pet_milestones where level = p_milestone;
  if not found then
    raise exception 'milestone not found' using errcode = 'P0002';
  end if;
  if p_milestone <= v_pet.milestone_cleared then
    raise exception 'milestone already cleared' using errcode = 'P0001';
  end if;
  if p_milestone <> v_pet.milestone_cleared + v_step or v_pet.level < p_milestone then
    raise exception 'milestone not reached' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into v_balance from public.coin_ledger where user_id = v_user;
  if v_balance < v_cost then
    raise exception 'insufficient coins' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.pet_milestone_materials m
      left join public.user_materials u on u.user_id = v_user and u.material_id = m.material_id
      where m.level = p_milestone and coalesce(u.quantity, 0) < m.quantity
  ) then
    raise exception 'insufficient materials' using errcode = 'P0001';
  end if;

  -- 冪等キーは子と節目から決める。同じ節目の消費は、台帳の一意制約でも 1 回だけになる
  v_key := 'pet_milestone:' || p_item_id || ':' || p_milestone;
  insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
  values (v_user, -v_cost, 'pet_milestone', v_key);
  insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key)
  select v_user, m.material_id, -m.quantity, 'pet_milestone', v_key
    from public.pet_milestone_materials m where m.level = p_milestone order by m.material_id;
  update public.user_pets
    set milestone_cleared = p_milestone,
        level = greatest(level, public.pet_level_for(exp, p_milestone)),
        updated_at = now()
    where user_id = v_user and item_id = p_item_id
    returning * into v_pet;
  return v_pet;
end;
$$;

revoke all on function public.pet_growth_settings() from public, anon, authenticated;
revoke all on function public.pet_total_exp_for(integer) from public, anon, authenticated;
revoke all on function public.break_pet_milestone(text, integer) from public, anon, authenticated;
grant execute on function public.break_pet_milestone(text, integer) to authenticated;
