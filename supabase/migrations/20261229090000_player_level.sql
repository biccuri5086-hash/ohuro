-- プレイヤーレベルと、家具に必要なレベル（Issue #309。決めた内容は Issue #308）。DB の側だけで、画面は別の PR。数値はすべて【仮】
--  - 遊ぶ人自身のレベル。お湯わらしのレベル（user_pets）とは別
--  - 経験値は履歴（player_exp_ledger）の合計。正の行しか足せないので、レベルは下がらない
--  - 入浴の完了で、1 日（bath_day）に 1 回分だけ付く。遅延時間・予定・入浴の長さ・写真チェックの結果は読まない
--  - これまでに完了した入浴の日の分も数える（コイン・お湯わらしの経験値は、今までどおりさかのぼって付けない）
--  - バトルの分は作らない。作るときは、同じ履歴に別の理由・別の冪等キーで行を足す
--  - レベルの上限は未決定なので、決め打ちしない
-- 表示用の写しは src/lib/game/player.ts。一致は tests/db/player-level.test.ts で確かめる

-- 数値の設定【仮】。DB ではこの 1 か所だけで決める（変えるときは、新しいマイグレーションで置き換える）
create function public.player_level_settings(
  out bath_exp integer,     -- 入浴の完了 1 回（1 日 1 回まで）で付く経験値
  out exp_per_level integer -- 1 レベル上がるのに要る経験値
)
language sql
immutable
set search_path = ''
as $$
  select 100, 300
$$;

-- プレイヤーの経験値の履歴
create table public.player_exp_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  amount integer not null check (amount > 0),
  reason text not null check (reason ~ '^[a-z0-9_]{1,32}$'),
  -- 入浴の分は日付ごと（bath_finish:YYYY-MM-DD）
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

alter table public.player_exp_ledger enable row level security;
alter table public.player_exp_ledger force row level security;
revoke all on public.player_exp_ledger from public, anon, authenticated;
grant select on public.player_exp_ledger to authenticated;

create policy player_exp_ledger_select_own on public.player_exp_ledger
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 入浴の分の経験値を、完了した入浴の日に合わせる（足りない日の行だけを足す）。
-- 1 件ずつ付けずに毎回そろえるのは、過去の分の埋め戻しと同じ処理にして、適用中に完了した記録も次の入浴で漏れなく数えるため
create function public.sync_player_bath_exp(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));
  insert into public.player_exp_ledger (user_id, amount, reason, idempotency_key)
  select p_user_id, s.bath_exp, 'bath_finish', 'bath_finish:' || to_char(d.day, 'YYYY-MM-DD')
  from public.player_level_settings() s,
    (select distinct public.bath_day(started_at) as day from public.bath_records
       where user_id = p_user_id and finished_at is not null) d
  order by d.day
  on conflict (user_id, idempotency_key) do nothing;
end;
$$;

-- レベル・経験値の合計・次のレベルまでの経験値。レベルの計算はここだけに置く
create function public.player_level_state(p_user_id uuid, out level integer, out exp integer, out exp_to_next integer)
language sql
stable
security definer
set search_path = ''
as $$
  select 1 + l.total / s.exp_per_level, l.total, s.exp_per_level - l.total % s.exp_per_level
  from public.player_level_settings() s,
    (select coalesce(sum(amount), 0)::integer as total from public.player_exp_ledger where user_id = p_user_id) l
$$;

-- 自分のプレイヤーレベル（アプリの表示用）
create function public.my_player_level(out level integer, out exp integer, out exp_to_next integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.level, s.exp, s.exp_to_next from public.player_level_state((select auth.uid())) s
$$;

revoke all on function public.player_level_settings() from public, anon, authenticated;
revoke all on function public.sync_player_bath_exp(uuid) from public, anon, authenticated;
revoke all on function public.player_level_state(uuid) from public, anon, authenticated;
revoke all on function public.my_player_level() from public, anon, authenticated;
grant execute on function public.my_player_level() to authenticated;

-- 入浴完了の記録。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 20261227140000 から変えたのは、最後にプレイヤーの経験値を付けることだけ
create or replace function public.record_bath_finish(p_record_id bigint)
returns public.bath_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.bath_records;
  v_ledger public.coin_ledger;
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
  v_ledger := public.award_bath_finish_coins(v_user, v_row.id);
  -- その日の入浴のコインが別の記録に付いていたとき（同じ日の 2 件目）は、ボーナスも付けない
  if v_row.photo_check_result = 'passed' and v_ledger.bath_record_id = v_row.id then
    perform public.award_coins(
      v_user,
      public.bath_photo_bonus_coin_reward(),
      'photo_bonus',
      'photo_bonus:' || to_char(public.bath_day(v_row.started_at), 'YYYY-MM-DD'),
      v_row.id
    );
  end if;
  perform public.award_bath_pet_exp(v_user, v_row.id);
  -- 直列化の鍵を取った後に数える（同時に完了した別の記録も数に入る）
  perform public.refresh_yunosuke_awakening(v_user);
  perform public.sync_player_bath_exp(v_user);
  return v_row;
end;
$$;

-- これまでに完了した入浴の日の分
do $$
declare
  v_id uuid;
begin
  for v_id in select distinct user_id from public.bath_records where finished_at is not null loop
    perform public.sync_player_bath_exp(v_id);
  end loop;
end
$$;

-- 家具を買うのに必要なプレイヤーレベル【仮】。グレードで決める。限定は制限しない
alter table public.furniture_grades
  add column required_player_level integer not null default 1 check (required_player_level >= 1),
  add constraint furniture_grades_limited_level_check check (grade <> 'limited' or required_player_level = 1);
update public.furniture_grades set required_player_level = 5 where grade = 'take';
update public.furniture_grades set required_player_level = 15 where grade = 'matsu';

-- 一覧に、必要なレベルの列を最後に足す（ほかの列と権限は変えない）
create or replace view public.furniture_catalog with (security_invoker = true) as
select f.item_id, i.name, f.kind, f.grade, k.size,
       coalesce(g.price, f.limited_price) as price,
       s.purchase_limit, s.first_slot, s.last_slot, f.on_sale,
       coalesce(g.required_player_level, 1) as required_player_level
from public.furniture_items f
  join public.items i on i.id = f.item_id and i.kind = 'furniture'
  join public.furniture_kinds k on k.kind = f.kind
  join public.furniture_sizes s on s.size = k.size
  left join public.furniture_grades g on g.grade = f.grade;

-- 家具を 1 個買う。引数・返り値・実行権限は変えない。20261228090000 から変えたのは、必要なレベルの確認を足したことだけ。
-- 拒否の文言: invalid idempotency key / idempotency key already used for another item / furniture not found /
--   furniture is not on sale / player level too low / purchase limit reached / insufficient coins
create or replace function public.purchase_furniture(p_item_id text, p_idempotency_key text)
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
  -- 再送の確認・レベル・買った数・残高は、この後で読む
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
  if (select s.level from public.player_level_state(v_user) s) < v_furniture.required_player_level then
    raise exception 'player level too low' using errcode = 'P0001';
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

  -- 台帳の冪等キーは用途の名前を頭に付け、ほかの用途と重ならないようにする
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
