-- プレイヤーレベルの上がる速さの変更と、レベルが上がったときのごほうび（Issue #318。決めた内容は D-316-1）。数値はすべて【仮】
--  - レベル 1 から 5 までは経験値 100 ごと、5 から先は 300 ごとに 1 上がる（20261229090000 の「300 ごと」を置き換える）。
--    同じ経験値でのレベルは下がらない
--  - ごほうびは 1 つのレベルにつき 1 回だけ。player_level_rewards の主キー（利用者・レベル）が二重の付与を拒否する
--  - 5 の倍数のレベルはコイン 1,000 と湯の花 10 個、それ以外は湯の花 3 個
--  - コインは coin_ledger の理由 level_reward で、入浴のコインの 1 日の上限とは別。素材は material_ledger に足す
--  - 入浴の完了（record_bath_finish）と同じトランザクションで渡す。失敗したら完了の記録ごと巻き戻る
--  - これまでの経験値で上がっていた分は、このマイグレーションで渡す
--  - バトルなど、経験値を足す道をほかに作るときは、同じトランザクションで grant_player_level_rewards も呼ぶ
-- 表示用の写しは src/lib/game/player.ts。一致は tests/db/player-level.test.ts で確かめる

-- 経験値の設定【仮】。返り値の列が変わるので作り直す
drop function public.player_level_settings();
create function public.player_level_settings(
  out bath_exp integer,            -- 入浴の完了 1 回（1 日 1 回まで）で付く経験値
  out early_exp_per_level integer, -- early_max_level までの、1 レベル上がるのに要る経験値
  out early_max_level integer,     -- この値のレベルに届くまでが「はじめのうち」
  out exp_per_level integer        -- early_max_level から先の、1 レベル上がるのに要る経験値
)
language sql
immutable
set search_path = ''
as $$
  select 100, 100, 5, 300
$$;

-- そのレベルに上がったときのごほうび【仮】。ここだけで決める
create function public.player_level_reward(p_level integer, out coins integer, out yunohana integer)
language sql
immutable
set search_path = ''
as $$
  select case when p_level % 5 = 0 then 1000 else 0 end, case when p_level % 5 = 0 then 10 else 3 end
$$;

-- レベル・経験値の合計・次のレベルまでの経験値。レベルの計算はここだけに置く（my_player_level はこれを読む）
create or replace function public.player_level_state(p_user_id uuid, out level integer, out exp integer, out exp_to_next integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    case when l.total < e.early_total
      then 1 + l.total / s.early_exp_per_level
      else s.early_max_level + (l.total - e.early_total) / s.exp_per_level end,
    l.total,
    case when l.total < e.early_total
      then s.early_exp_per_level - l.total % s.early_exp_per_level
      else s.exp_per_level - (l.total - e.early_total) % s.exp_per_level end
  from public.player_level_settings() s
    cross join lateral (select (s.early_max_level - 1) * s.early_exp_per_level as early_total) e
    cross join (select coalesce(sum(amount), 0)::integer as total from public.player_exp_ledger where user_id = p_user_id) l
$$;

-- レベルのごほうびの台帳（1 つのレベルにつき 1 行）
create table public.player_level_rewards (
  user_id uuid not null references auth.users (id) on delete cascade,
  level integer not null check (level >= 2),
  -- 渡したときの量
  coins integer not null check (coins >= 0),
  yunohana integer not null check (yunohana > 0),
  coin_ledger_id bigint references public.coin_ledger (id),
  material_ledger_id bigint not null references public.material_ledger (id),
  -- どの入浴の完了で渡したか（完了の画面の表示に使う）。過去の分は null
  bath_record_id bigint references public.bath_records (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, level),
  check ((coins = 0) = (coin_ledger_id is null))
);

alter table public.player_level_rewards enable row level security;
alter table public.player_level_rewards force row level security;
revoke all on public.player_level_rewards from public, anon, authenticated;
grant select on public.player_level_rewards to authenticated;

create policy player_level_rewards_select_own on public.player_level_rewards
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 今のレベルまでの、まだ渡していないごほうびを渡す（利用者には呼ばせない）
create function public.grant_player_level_rewards(p_user_id uuid, p_bath_record_id bigint default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_level integer;
  v_coins integer;
  v_yunohana integer;
  v_coin_ledger_id bigint;
  v_material_ledger_id bigint;
begin
  -- コイン台帳への書き込みと同じ鍵で直列にする。渡したかどうかは、この後で読む
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));
  for v_level in
    select n from public.player_level_state(p_user_id) s, generate_series(2, s.level) n
    where not exists (select 1 from public.player_level_rewards r where r.user_id = p_user_id and r.level = n)
    order by n
  loop
    select r.coins, r.yunohana into v_coins, v_yunohana from public.player_level_reward(v_level) r;
    v_coin_ledger_id := null;
    if v_coins > 0 then
      insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
      values (p_user_id, v_coins, 'level_reward', 'level_reward:' || v_level)
      returning id into v_coin_ledger_id;
    end if;
    insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key)
    values (p_user_id, 'yunohana', v_yunohana, 'level_reward', 'level_reward:' || v_level)
    returning id into v_material_ledger_id;
    insert into public.player_level_rewards
      (user_id, level, coins, yunohana, coin_ledger_id, material_ledger_id, bath_record_id)
    values (p_user_id, v_level, v_coins, v_yunohana, v_coin_ledger_id, v_material_ledger_id, p_bath_record_id);
  end loop;
end;
$$;

revoke all on function public.player_level_settings() from public, anon, authenticated;
revoke all on function public.player_level_reward(integer) from public, anon, authenticated;
revoke all on function public.grant_player_level_rewards(uuid, bigint) from public, anon, authenticated;

-- 入浴完了の記録。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 20261229090000 から変えたのは、最後にレベルのごほうびを渡すことだけ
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
  perform public.grant_player_level_rewards(v_user, v_row.id);
  return v_row;
end;
$$;

-- これまでの経験値で上がっていた分
do $$
declare
  v_id uuid;
begin
  for v_id in select distinct user_id from public.player_exp_ledger loop
    perform public.grant_player_level_rewards(v_id);
  end loop;
end
$$;
