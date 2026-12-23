-- 家具配置とペットの衣装（Issue #165、GAME-2・GAME-3）
-- DB の設定値【仮】。設定変更時は既存の配置を検証し、対応する CHECK 制約も再検証する。
create function public.home_coordinate_range()
returns int4range
language sql immutable security invoker set search_path = ''
as $$ select int4range(0, 1000, '[]') $$;

create function public.home_slot_range()
returns int4range
language sql immutable security invoker set search_path = ''
as $$ select int4range(1, 20, '[]') $$;

revoke all on function public.home_coordinate_range() from public, anon, authenticated;
revoke all on function public.home_slot_range() from public, anon, authenticated;
grant execute on function public.home_coordinate_range() to authenticated;
grant execute on function public.home_slot_range() to authenticated;

-- 所持品の個々の行を参照し、別人の所持品への付け替えも外部キーで防ぐ。
alter table public.user_items add constraint user_items_owner_id_unique unique (user_id, id);

-- 1 人 1 部屋。配置枠の範囲と主キーで同時書き込みでも個数の上限を守る。
create table public.home_furniture (
  user_id uuid not null references auth.users (id) on delete cascade,
  slot integer not null check (slot <@ public.home_slot_range()),
  user_item_id bigint not null,
  x integer not null check (x <@ public.home_coordinate_range()),
  y integer not null check (y <@ public.home_coordinate_range()),
  primary key (user_id, slot),
  unique (user_id, user_item_id),
  foreign key (user_id, user_item_id) references public.user_items (user_id, id) on delete cascade
);

-- 所持しているペットごとに衣装を 1 着保存する【仮】。装備解除は行の削除。
create table public.pet_costumes (
  user_id uuid not null references auth.users (id) on delete cascade,
  pet_user_item_id bigint not null,
  costume_user_item_id bigint not null,
  primary key (user_id, pet_user_item_id),
  unique (user_id, costume_user_item_id),
  foreign key (user_id, pet_user_item_id) references public.user_items (user_id, id) on delete cascade,
  foreign key (user_id, costume_user_item_id) references public.user_items (user_id, id) on delete cascade
);

alter table public.home_furniture enable row level security;
alter table public.home_furniture force row level security;
alter table public.pet_costumes enable row level security;
alter table public.pet_costumes force row level security;

revoke all on public.home_furniture, public.pet_costumes from public, anon, authenticated;
grant select, insert, update, delete on public.home_furniture, public.pet_costumes to authenticated;

-- 所持品とアイテムマスタは利用者が書き換えられない（Issue #163）。
-- INSERT/UPDATE の種類と所持判定を DB 側で行う。
create policy home_furniture_own on public.home_furniture
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.user_items u join public.items i on i.id = u.item_id
      where u.user_id = home_furniture.user_id and u.id = home_furniture.user_item_id
        and i.kind = 'furniture'
    )
  );

create policy pet_costumes_own on public.pet_costumes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.user_items u join public.items i on i.id = u.item_id
      where u.user_id = pet_costumes.user_id and u.id = pet_costumes.pet_user_item_id
        and i.kind = 'pet'
    )
    and exists (
      select 1 from public.user_items u join public.items i on i.id = u.item_id
      where u.user_id = pet_costumes.user_id and u.id = pet_costumes.costume_user_item_id
        and i.kind = 'costume'
    )
  );
