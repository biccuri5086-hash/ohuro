-- お湯わらしの強化 1 回目（Issue #288。DECISIONS.md D-286-1・D-286-3・D-263-3）。DB の側だけで、画面は別の PR
--  - 始めた人全員に「ゆのすけ」を 1 体だけ渡す（登録済みの人も含む）
--  - レベル・経験値はお湯わらしごと（user_pets）。全員共通の pet_levels は今後使わない
--  - 編成（最大 3 体）の子に、入浴の完了と同じトランザクションで経験値を付ける。1 日（bath_day）に 1 回分まで
--  - Lv5 はコインで超える。Lv10 より先は素材のショップ（2 回目の Issue）ができるまで作らない
--  - ゆのすけの凸は、累計の入浴の日数で進む。減らない
--  - 遅延時間・予定・入浴の長さ・写真チェックの結果は読まない（先延ばしや長風呂で得をしない）
--  - 書き込みはすべて下の関数だけ。利用者は自分の行を読めるだけ

-- 数値の設定【仮】。DB ではこの 1 か所だけで決める（変えるときは、新しいマイグレーションで置き換える）。
-- 表示用の写しは src/lib/game/growth.ts。一致は tests/db/pet-growth.test.ts で確かめる
create function public.pet_growth_settings(
  out bath_exp integer,            -- 入浴 1 回で、編成の子それぞれに付く経験値
  out exp_per_level integer,       -- 1 レベル上げるのに要る経験値（Lv1〜10 から上げるとき）
  out milestone_step integer,      -- 節目の間隔（5 の倍数のレベルで止まる）
  out milestone_coin_step integer, -- 節目のコイン = これ × 何番目の節目か（Lv5 は 1 番目で 500）
  out level_cap integer,           -- いま作ってある最高のレベル。ここから先の節目は超えられない
  out party_size integer,          -- 編成の最大の数
  out awakening_baths integer[]    -- ゆのすけの凸が 1 つ進む、累計の入浴の日数
)
language sql
immutable
set search_path = ''
as $$
  select 100, 50, 5, 500, 10, 3, array[10, 30, 60, 100]
$$;

-- 累計の経験値と、超えた節目（まだなら 0）から決まるレベル。次の節目と level_cap で止まる
create function public.pet_level_for(p_exp integer, p_milestone_cleared integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select least(1 + p_exp / s.exp_per_level, p_milestone_cleared + s.milestone_step, s.level_cap)
  from public.pet_growth_settings() s
$$;

-- ゆのすけ。★の表示は未定（D-286-1 の保留）。rarity_tier は not null のため仮の 1 を入れているだけで、表示や計算に使わない。
-- ガチャには入れない（gacha_pool に足さない。D-286-1）
insert into public.items (id, kind, name, rarity_tier) values ('pet_yunosuke', 'pet', 'ゆのすけ', 1);

-- ゆのすけは 1 人 1 体だけ。どの経路でも 2 体目は作れない（ほかのアイテムの重複の扱いは OPEN-4 のまま変えない）
create unique index user_items_one_yunosuke_uidx on public.user_items (user_id) where item_id = 'pet_yunosuke';

-- お湯わらしごとの育成の状態。持っている子 1 種類につき 1 行
create table public.user_pets (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id text not null references public.items (id),
  -- 最初に受け取った所持品の行（受け取り順に使う）。育成の状態が黙って消えないよう、cascade にしない
  first_user_item_id bigint not null,
  -- 累計の経験値。節目で止まっている間もたまる
  exp integer not null default 0 check (exp >= 0),
  level integer not null default 1 check (level >= 1),
  -- コインを払って超えた最後の節目のレベル（まだなら 0）
  milestone_cleared integer not null default 0 check (milestone_cleared >= 0),
  -- 凸（0〜4）。ゆのすけは入浴の日数で進む。ほかの子の重なり（2 体目以降）の扱いは、ガチャの Issue で決める
  awakening smallint not null default 0 check (awakening between 0 and 4),
  updated_at timestamptz not null default now(),
  primary key (user_id, item_id),
  foreign key (user_id, first_user_item_id) references public.user_items (user_id, id)
);

-- 利用者が選んだ編成。行が無い人は「選んでいない」とみなし、受け取り順に自動で入れる（public.pet_party）
create table public.user_pet_party (
  user_id uuid not null,
  slot smallint not null check (slot >= 1),
  item_id text not null,
  primary key (user_id, slot),
  unique (user_id, item_id),
  foreign key (user_id, item_id) references public.user_pets (user_id, item_id) on delete cascade
);

-- 経験値の履歴。1 回の付与が 1 行で、受け取った子の一覧を持つ。
-- 子ごとの行に分けないのは、同じ日の 2 件目の記録の前に編成を替えても、もう 1 回分が付かないようにするため（1 日 1 行を一意制約で守る）
create table public.pet_exp_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- 1 体あたりの量
  amount integer not null check (amount > 0),
  item_ids text[] not null check (cardinality(item_ids) >= 1),
  reason text not null check (reason ~ '^[a-z0-9_]{1,32}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  bath_record_id bigint references public.bath_records (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create index pet_exp_ledger_bath_record_idx on public.pet_exp_ledger (bath_record_id) where bath_record_id is not null;

alter table public.user_pets enable row level security;
alter table public.user_pets force row level security;
alter table public.user_pet_party enable row level security;
alter table public.user_pet_party force row level security;
alter table public.pet_exp_ledger enable row level security;
alter table public.pet_exp_ledger force row level security;

-- 権限: 既定の権限をすべて外してから、読み取りだけを与える
revoke all on public.user_pets, public.user_pet_party, public.pet_exp_ledger from public, anon, authenticated;
grant select on public.user_pets, public.user_pet_party, public.pet_exp_ledger to authenticated;

create policy user_pets_select_own on public.user_pets
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy user_pet_party_select_own on public.user_pet_party
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy pet_exp_ledger_select_own on public.pet_exp_ledger
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 全員共通のレベルは今後使わない（D-213-2・D-286-3）。既存の行と関数は消さずに残す
comment on table public.pet_levels is '今後使わない（Issue #288）。レベルはお湯わらしごとの public.user_pets で持つ';
comment on function public.ensure_pet_level(uuid) is '今後使わない（Issue #288）。レベルはお湯わらしごとの public.user_pets で持つ';

-- アイテムの付与（サーバー専用）。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- お湯わらしのときは育成の状態の行も作る。2 体目以降では状態を変えない（重なり＝凸の扱いは、ガチャの Issue で決める）
create or replace function public.grant_item(p_user_id uuid, p_item_id text, p_source text)
returns public.user_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_row public.user_items;
begin
  if p_user_id is null or p_item_id is null or p_source is null then
    raise exception 'user, item and source are required' using errcode = '22023';
  end if;
  select kind into v_kind from public.items where id = p_item_id;
  if not found then
    raise exception 'unknown item' using errcode = '22023';
  end if;
  insert into public.user_items (user_id, item_id, source)
  values (p_user_id, p_item_id, p_source)
  returning * into v_row;
  if v_kind = 'pet' then
    insert into public.user_pets (user_id, item_id, first_user_item_id)
    values (p_user_id, p_item_id, v_row.id)
    on conflict (user_id, item_id) do nothing;
  end if;
  return v_row;
end;
$$;

-- ゆのすけを渡す。すでに持っていれば何もしない（同時に呼んでも 1 体）
create function public.grant_starter_pet(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_item_id bigint;
begin
  insert into public.user_items (user_id, item_id, source)
  values (p_user_id, 'pet_yunosuke', 'starter')
  on conflict (user_id) where item_id = 'pet_yunosuke' do nothing
  returning id into v_user_item_id;
  if v_user_item_id is not null then
    insert into public.user_pets (user_id, item_id, first_user_item_id)
    values (p_user_id, 'pet_yunosuke', v_user_item_id);
  end if;
end;
$$;

-- ゆのすけの凸を、完了した入浴の日数（同じ日は 1 回）に合わせる。減らさない
create function public.refresh_yunosuke_awakening(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer;
  v_awakening integer;
begin
  select count(distinct public.bath_day(started_at)) into v_days
    from public.bath_records where user_id = p_user_id and finished_at is not null;
  select count(*) into v_awakening
    from public.pet_growth_settings() s, unnest(s.awakening_baths) as t (baths) where t.baths <= v_days;
  update public.user_pets
    set awakening = v_awakening, updated_at = now()
    where user_id = p_user_id and item_id = 'pet_yunosuke' and awakening < v_awakening;
end;
$$;

-- いまの編成（枠の順）。選んでいない人は、持っている子を受け取り順に最大 party_size 体
create function public.pet_party(p_user_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select array_agg(item_id order by slot) from public.user_pet_party where user_id = p_user_id),
    (select array_agg(item_id order by first_user_item_id)
       from (select item_id, first_user_item_id from public.user_pets
               where user_id = p_user_id order by first_user_item_id
               limit (select party_size from public.pet_growth_settings())) p),
    '{}'::text[]
  )
$$;

-- 自分のいまの編成（自動で入った子も含む）
create function public.my_pet_party()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select public.pet_party((select auth.uid()))
$$;

-- 編成を選ぶ（1〜3 体。渡した順に並ぶ）。持っている子だけで、同じ子は 1 回だけ。決まった編成を返す
create function public.set_pet_party(p_item_ids text[])
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_size integer := cardinality(p_item_ids);
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if v_size is null or v_size not between 1 and (select party_size from public.pet_growth_settings()) then
    raise exception 'invalid party size' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_item_ids) as t (item_id) where t.item_id is null or t.item_id = '') then
    raise exception 'party has an empty member' using errcode = '22023';
  end if;
  if (select count(distinct t.item_id) from unnest(p_item_ids) as t (item_id)) <> v_size then
    raise exception 'party has a duplicate pet' using errcode = '22023';
  end if;

  -- 編成の変更・入浴の付与・節目を、利用者ごとに直列にする（award_coins と同じ鍵）
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));

  if (select count(*) from public.user_pets where user_id = v_user and item_id = any (p_item_ids)) <> v_size then
    raise exception 'pet not owned' using errcode = 'P0002';
  end if;
  delete from public.user_pet_party where user_id = v_user;
  insert into public.user_pet_party (user_id, slot, item_id)
  select v_user, t.slot, t.item_id from unnest(p_item_ids) with ordinality as t (item_id, slot);
  return public.pet_party(v_user);
end;
$$;

-- 入浴の完了に対する経験値（record_bath_finish の中だけで使う）。編成の子それぞれに同じ量を付ける。
-- その日の分がすでに付いていれば何もしない（冪等キーは入浴のコインと同じく日付ごと）
create function public.award_bath_pet_exp(p_user_id uuid, p_bath_record_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_started_at timestamptz;
  v_amount integer;
  v_party text[];
  v_ledger_id bigint;
begin
  select started_at into v_started_at from public.bath_records
    where id = p_bath_record_id and user_id = p_user_id and finished_at is not null;
  if not found then
    raise exception 'finished bath record not found' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  select bath_exp into v_amount from public.pet_growth_settings();
  v_party := public.pet_party(p_user_id);
  if cardinality(v_party) = 0 then
    return; -- 全員がゆのすけを持つので起きない想定。起きても、入浴の完了とコインは止めない
  end if;
  insert into public.pet_exp_ledger (user_id, amount, item_ids, reason, idempotency_key, bath_record_id)
  values (p_user_id, v_amount, v_party, 'bath_finish',
          'bath_finish:' || to_char(public.bath_day(v_started_at), 'YYYY-MM-DD'), p_bath_record_id)
  on conflict (user_id, idempotency_key) do nothing
  returning id into v_ledger_id;
  if v_ledger_id is null then
    return;
  end if;

  update public.user_pets
    set exp = exp + v_amount,
        level = greatest(level, public.pet_level_for(exp + v_amount, milestone_cleared)),
        updated_at = now()
    where user_id = p_user_id and item_id = any (v_party);
end;
$$;

-- 節目（5 の倍数のレベル）をコインで超える。受け取るのは対象の子だけで、費用・節目は DB が決める。
-- 拒否するときは何も変えない。アプリは次の文言で区別する:
--   pet not owned / milestone not reached / next milestone is not available yet（この先は準備中） / insufficient coins
create function public.break_pet_milestone(p_item_id text)
returns public.user_pets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_settings record;
  v_pet public.user_pets;
  v_milestone integer;
  v_cost integer;
  v_balance bigint;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_settings from public.pet_growth_settings();

  -- コイン台帳への書き込みと同じ鍵で直列にする（award_coins・draw_gacha と同じ）。状態と残高は、この後で読む
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));

  select * into v_pet from public.user_pets where user_id = v_user and item_id = p_item_id;
  if not found then
    raise exception 'pet not owned' using errcode = 'P0002';
  end if;
  v_milestone := v_pet.milestone_cleared + v_settings.milestone_step;
  if v_pet.level < v_milestone then
    raise exception 'milestone not reached' using errcode = 'P0001';
  end if;
  if v_milestone >= v_settings.level_cap then
    raise exception 'next milestone is not available yet' using errcode = 'P0001';
  end if;

  v_cost := v_settings.milestone_coin_step * (v_milestone / v_settings.milestone_step);
  select coalesce(sum(amount), 0) into v_balance from public.coin_ledger where user_id = v_user;
  if v_balance < v_cost then
    raise exception 'insufficient coins' using errcode = 'P0001';
  end if;

  -- 冪等キーは子と節目から決める。同じ節目の消費は、台帳の一意制約でも 1 回だけになる
  insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
  values (v_user, -v_cost, 'pet_milestone', 'pet_milestone:' || p_item_id || ':' || v_milestone);
  update public.user_pets
    set milestone_cleared = v_milestone,
        level = greatest(level, public.pet_level_for(exp, v_milestone)),
        updated_at = now()
    where user_id = v_user and item_id = p_item_id
    returning * into v_pet;
  return v_pet;
end;
$$;

-- 入浴完了の記録（自己申告。BATH-3）。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 完了・コイン・経験値・ゆのすけの凸は同じトランザクション。どれかが失敗したら全部巻き戻り、もう一度やり直せる
create or replace function public.record_bath_finish(p_record_id bigint)
returns public.bath_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.bath_records;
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
  perform public.award_bath_finish_coins(v_user, v_row.id);
  perform public.award_bath_pet_exp(v_user, v_row.id);
  -- 直列化の鍵を取った後に数える（同時に完了した別の記録も数に入る）
  perform public.refresh_yunosuke_awakening(v_user);
  return v_row;
end;
$$;

-- 新規登録: handle_new_auth_user がプロフィールを作ったときに、ゆのすけも渡す（handle_new_auth_user は変えない）
create function public.profiles_grant_starter_pet()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.grant_starter_pet(new.user_id);
  return new;
end;
$$;

-- 関数の実行権限: 既定（public への実行権限）を外し、利用者には編成と節目の 3 つだけを与える
revoke all on function public.pet_growth_settings() from public, anon, authenticated;
revoke all on function public.pet_level_for(integer, integer) from public, anon, authenticated;
revoke all on function public.grant_starter_pet(uuid) from public, anon, authenticated;
revoke all on function public.refresh_yunosuke_awakening(uuid) from public, anon, authenticated;
revoke all on function public.pet_party(uuid) from public, anon, authenticated;
revoke all on function public.my_pet_party() from public, anon, authenticated;
revoke all on function public.set_pet_party(text[]) from public, anon, authenticated;
revoke all on function public.award_bath_pet_exp(uuid, bigint) from public, anon, authenticated;
revoke all on function public.break_pet_milestone(text) from public, anon, authenticated;
revoke all on function public.profiles_grant_starter_pet() from public, anon, authenticated;
grant execute on function public.my_pet_party() to authenticated;
grant execute on function public.set_pet_party(text[]) to authenticated;
grant execute on function public.break_pet_milestone(text) to authenticated;

-- 埋め戻しより先にトリガーを作る。create trigger は進行中の登録（profiles への insert）の確定を待ち、
-- 後から来る登録には新しいトリガーが働くので、適用中に登録した人も漏れない
create trigger profiles_grant_starter_pet
  after insert on public.profiles
  for each row execute function public.profiles_grant_starter_pet();

-- 登録済みの人への埋め戻し: すでに持っている子の状態 → ゆのすけ → 完了済みの入浴の日数による凸。
-- 過去の入浴のコイン・経験値はさかのぼって付けない（#271 のコインと同じ）
insert into public.user_pets (user_id, item_id, first_user_item_id)
select u.user_id, u.item_id, min(u.id)
from public.user_items u join public.items i on i.id = u.item_id
where i.kind = 'pet'
group by u.user_id, u.item_id
on conflict (user_id, item_id) do nothing;

do $$
declare
  v_id uuid;
begin
  for v_id in select id from auth.users loop
    perform public.grant_starter_pet(v_id);
    perform public.refresh_yunosuke_awakening(v_id);
  end loop;
end
$$;
