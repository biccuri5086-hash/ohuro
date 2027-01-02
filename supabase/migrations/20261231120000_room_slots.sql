-- 部屋の枠の差し替え（Issue #395。DECISIONS.md D-323-5・D-373-1・D-392-1）。枠の数と割り当ては【仮】
--  - 枠は、大きい枠 8（種類ごと）・小物 3・背景 1 の 12 個。各枠には、同じ種類の物だけを置ける
--  - どの品目がどの種類の枠に置けるかは、この表（room_item_types）で DB が決める。表に無い品目は置けない
--  - 置くのは public.place_room_item、外すのは public.remove_room_item だけ。利用者は auth.uid() で決め、
--    受け取るのは枠と品目だけ。表への直接の書き込み権限は与えない
--  - 1 つの枠には所持品の行を 1 つ結ぶ。所持品の行は 1 か所にしか置けない（一意制約）ので、
--    同じ品は持っている数より多くの枠に置けない
--  - 以前の自由配置の表 home_furniture は、消さずにそのまま残す（座標は使わない。D-323-5）
-- 表示用の写しは src/lib/game/room.ts。一致は tests/db/room-slots.test.ts で確かめる

create table public.room_slots (
  slot text primary key check (slot ~ '^[a-z0-9_]{1,32}$'),
  slot_type text not null check (slot_type ~ '^[a-z0-9_]{1,32}$')
);

create table public.room_item_types (
  item_id text primary key references public.items (id),
  slot_type text not null check (slot_type ~ '^[a-z0-9_]{1,32}$')
);

create table public.room_placements (
  user_id uuid not null references auth.users (id) on delete cascade,
  slot text not null references public.room_slots (slot),
  user_item_id bigint not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, slot),
  unique (user_id, user_item_id),
  foreign key (user_id, user_item_id) references public.user_items (user_id, id) on delete cascade
);

alter table public.room_slots enable row level security;
alter table public.room_slots force row level security;
alter table public.room_item_types enable row level security;
alter table public.room_item_types force row level security;
alter table public.room_placements enable row level security;
alter table public.room_placements force row level security;

-- 権限: 既定の権限をすべて外してから、読み取りだけを与える
revoke all on public.room_slots, public.room_item_types, public.room_placements from public, anon, authenticated;
grant select on public.room_slots, public.room_item_types, public.room_placements to authenticated;

create policy room_slots_select_authenticated on public.room_slots
  for select to authenticated using (true);
create policy room_item_types_select_authenticated on public.room_item_types
  for select to authenticated using (true);
create policy room_placements_select_own on public.room_placements
  for select to authenticated using (user_id = (select auth.uid()));

insert into public.room_slots (slot, slot_type) values
  ('yubune', 'yubune'), ('futon', 'futon'), ('senmendai', 'senmendai'), ('zaisu', 'zaisu'),
  ('chabudai', 'chabudai'), ('tansu', 'tansu'), ('noren', 'noren'), ('andon', 'andon'),
  ('komono_1', 'komono'), ('komono_2', 'komono'), ('komono_3', 'komono'),
  ('haikei', 'haikei');

-- コインのお店の 12 品目（D-392-1 の 6）
insert into public.room_item_types (item_id, slot_type) values
  ('furniture_rotenburo_ume', 'yubune'),
  ('furniture_senmendai_ume', 'senmendai'),
  ('furniture_furoisu_ume', 'zaisu'),
  ('furniture_rattan_chair_ume', 'zaisu'),
  ('furniture_chabudai_ume', 'chabudai'),
  ('furniture_tansu_ume', 'tansu'),
  ('furniture_bookshelf_ume', 'tansu'),
  ('furniture_noren_ume', 'noren'),
  ('furniture_marumado_ume', 'noren'),
  ('furniture_andon_ume', 'andon'),
  ('furniture_kago_ume', 'komono'),
  ('furniture_hanakazari_ume', 'komono');

-- ガチャの装飾 54 点（識別子の最後が枠の種類。D-384-1・D-392-1）
insert into public.room_item_types (item_id, slot_type)
select 'decor_' || t.theme || '_' || p.part, p.part
from (values ('kingyo'), ('sakura'), ('tsukiusagi'), ('yukimi'), ('awashizuku'), ('yuzu')) as t (theme)
  cross join (values
    ('yubune'), ('futon'), ('senmendai'), ('zaisu'), ('chabudai'), ('tansu'), ('noren'), ('andon'), ('haikei')
  ) as p (part);

-- 枠に置く（すでに何かあれば差し替える）。同じ品を同じ枠にもう一度置いても何も変わらない。
-- 拒否するときは何も変えない。文言:
--   unknown slot / item does not fit slot / item not owned / all owned items are placed
create function public.place_room_item(p_slot text, p_item_id text)
returns public.room_placements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_slot_type text;
  v_row public.room_placements;
  v_user_item_id bigint;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select slot_type into v_slot_type from public.room_slots where slot = p_slot;
  if not found then
    raise exception 'unknown slot' using errcode = '22023';
  end if;
  if not exists (select 1 from public.room_item_types where item_id = p_item_id and slot_type = v_slot_type) then
    raise exception 'item does not fit slot' using errcode = 'P0001';
  end if;

  -- 同じ利用者の部屋の操作を直列にする（空いている所持品の行を、2 つの操作が同時に選ばないようにする）
  perform pg_advisory_xact_lock(hashtextextended('room:' || v_user::text, 0));

  select r.* into v_row from public.room_placements r
    join public.user_items u on u.user_id = r.user_id and u.id = r.user_item_id
    where r.user_id = v_user and r.slot = p_slot and u.item_id = p_item_id;
  if found then
    return v_row;
  end if;

  if not exists (select 1 from public.user_items where user_id = v_user and item_id = p_item_id) then
    raise exception 'item not owned' using errcode = 'P0001';
  end if;
  select u.id into v_user_item_id from public.user_items u
    where u.user_id = v_user and u.item_id = p_item_id
      and not exists (select 1 from public.room_placements r where r.user_id = v_user and r.user_item_id = u.id)
    order by u.id
    limit 1;
  if v_user_item_id is null then
    raise exception 'all owned items are placed' using errcode = 'P0001';
  end if;

  insert into public.room_placements (user_id, slot, user_item_id)
  values (v_user, p_slot, v_user_item_id)
  on conflict (user_id, slot) do update set user_item_id = excluded.user_item_id, updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

-- 枠から外す。外した物があれば true、もともと空なら false
create function public.remove_room_item(p_slot text)
returns boolean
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
  if not exists (select 1 from public.room_slots where slot = p_slot) then
    raise exception 'unknown slot' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('room:' || v_user::text, 0));
  delete from public.room_placements where user_id = v_user and slot = p_slot;
  return found;
end;
$$;

revoke all on function public.place_room_item(text, text) from public, anon, authenticated;
revoke all on function public.remove_room_item(text) from public, anon, authenticated;
grant execute on function public.place_room_item(text, text) to authenticated;
grant execute on function public.remove_room_item(text) to authenticated;
