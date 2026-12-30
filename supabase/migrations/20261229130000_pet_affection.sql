-- お湯わらしの好感度（なかよし度）（Issue #334。DECISIONS.md D-329-1。GAME_DESIGN.md 3.4）
--  - 好感度はお湯わらしごとの累計の値で、レベルの経験値（user_pets.exp）とは別のデータ。経験値には入れず、経験値も好感度に入れない
--  - 上がるのは 2 つだけ: 入浴の完了（「いっしょにお風呂に入る子」1 体に、1 日 1 回まで）と、なでる（お湯わらし 1 体ごとに 1 日の回数に上限）
--  - 絶対に下がらない。減らす関数を作らず、表のトリガーでも減る更新を拒否する
--  - 累計は最大の段階の値（設定の配列の最後。いまは 450【仮】）で止める。超える分は加えず、最大なら記録も書かない（D-329-1 の 6）
--  - 段階は累計の値から計算する（列に持たない）。段階ごとの効果（ボイス・エモート・セリフ・称号・レベル上限）の中身は別の Issue
--  - 「いっしょにお風呂に入る子」を選んでいない人は、持っている子のうち最初に受け取った子（全員が持つゆのすけ）に入る
--  - バトルとは連動させない（凍結。D-323-2）
--  - 遅延時間・予定・入浴の長さ・写真チェックの結果は読まない（先延ばしや長風呂で得をしない）
--  - 書き込みはすべて下の関数だけ。利用者は自分の行を読めるだけ

-- 数値の設定【仮】。DB ではこの 1 か所だけで決める（変えるときは、新しいマイグレーションで置き換える）。
-- 表示用の写しは src/lib/game/affection.ts。一致は tests/db/pet-affection.test.ts で確かめる
-- 毎日その子と入浴し、その子をなでるを上限まで行うと 1 日 15、30 日で 450（最大の段階）に届く（D-329-1 への相談役の回答 2026-12-29）
-- なでるの上限は 1 体ごと（相談役の指示 2026-12-29「なでるのは一体につき５回までとしてほしいです」）
create function public.pet_affection_settings(
  out bath_points integer,          -- 入浴の完了 1 回（1 日 1 回まで）で、いっしょにお風呂に入る子に付く好感度
  out touch_points integer,         -- なでる 1 回で付く好感度
  out touch_daily_limit integer,    -- 1 日（bath_day）になでて好感度が上がる回数の上限（お湯わらし 1 体ごと）
  out stage_thresholds integer[]    -- 段階が始まる累計の値（昇順。1 つ目は 0。数が段階の数で、最後が最大の段階。累計はここで止まる）
)
language sql
immutable
set search_path = ''
as $$
  select 10, 1, 5, array[0, 15, 60, 180, 450]
$$;

-- 累計の値から決まる段階（1 から始まる。1 は「はじめ」）。最大の段階より先は増えない
create function public.pet_affection_stage(p_points integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select count(*)::integer
  from public.pet_affection_settings() s, unnest(s.stage_thresholds) as t (threshold)
  where t.threshold <= greatest(coalesce(p_points, 0), 0)
$$;

-- 累計の上限（最大の段階の値）。これより上には増やさない
create function public.pet_affection_max_points()
returns integer
language sql
immutable
set search_path = ''
as $$
  select s.stage_thresholds[cardinality(s.stage_thresholds)] from public.pet_affection_settings() s
$$;

-- お湯わらしごとの好感度。持っている子 1 体につき、最初に上がったときに 1 行できる（行が無い子は 0）
create table public.pet_affection (
  user_id uuid not null,
  item_id text not null,
  -- 累計の値。減らない・最大の段階の値を超えない（下のトリガー）
  points integer not null default 0 check (points >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, item_id),
  -- アカウントの削除（auth.users → user_pets の cascade）でだけ一緒に消える
  foreign key (user_id, item_id) references public.user_pets (user_id, item_id) on delete cascade
);

-- 好感度が増えた記録。1 回の増加が 1 行。
--  - 入浴: 冪等キーは 'bath_finish:日付'。同じ日の 2 件目の記録の前に「いっしょにお風呂に入る子」を替えても、もう 1 回分は付かない
--  - なでる: 冪等キーは 'pet_touch:お湯わらし:日付:何回目'。1 体ごとの 1 日の上限の回数を一意制約でも守る
create table public.pet_affection_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id text not null,
  amount integer not null check (amount > 0),
  reason text not null check (reason in ('bath_finish', 'pet_touch')),
  -- どの日の分か（public.bath_day。日本時間の朝 4 時で区切る【仮】）
  bath_day date not null,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  bath_record_id bigint references public.bath_records (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  -- 入浴の記録を指すのは入浴の行だけ（入浴の記録が消えると null になる）
  check (reason = 'bath_finish' or bath_record_id is null)
);

create index pet_affection_ledger_day_idx on public.pet_affection_ledger (user_id, bath_day, reason, item_id);
create index pet_affection_ledger_bath_record_idx on public.pet_affection_ledger (bath_record_id) where bath_record_id is not null;

-- 選んだ「いっしょにお風呂に入る子」。行が無い人は「選んでいない」とみなす（public.bath_buddy）
create table public.user_bath_buddy (
  user_id uuid primary key,
  item_id text not null,
  updated_at timestamptz not null default now(),
  foreign key (user_id, item_id) references public.user_pets (user_id, item_id) on delete cascade
);

-- 好感度は減らない。関数のまちがいや管理者の操作でも、減る更新は拒否する
create function public.pet_affection_never_decreases()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.points < old.points then
    raise exception 'pet affection never decreases' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger pet_affection_never_decreases
  before update of points on public.pet_affection
  for each row execute function public.pet_affection_never_decreases();

-- 累計は最大の段階の値を超えない。付与の関数は超える分を加えないので、ここに当たるのは関数のまちがいや管理者の操作だけ
create function public.pet_affection_within_max()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.points > public.pet_affection_max_points() then
    raise exception 'pet affection exceeds the max' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger pet_affection_within_max
  before insert or update of points on public.pet_affection
  for each row execute function public.pet_affection_within_max();

alter table public.pet_affection enable row level security;
alter table public.pet_affection force row level security;
alter table public.pet_affection_ledger enable row level security;
alter table public.pet_affection_ledger force row level security;
alter table public.user_bath_buddy enable row level security;
alter table public.user_bath_buddy force row level security;

-- 権限: 既定の権限をすべて外してから、読み取りだけを与える
revoke all on public.pet_affection, public.pet_affection_ledger, public.user_bath_buddy from public, anon, authenticated;
grant select on public.pet_affection, public.pet_affection_ledger, public.user_bath_buddy to authenticated;

create policy pet_affection_select_own on public.pet_affection
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy pet_affection_ledger_select_own on public.pet_affection_ledger
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy user_bath_buddy_select_own on public.user_bath_buddy
  for select to authenticated
  using (user_id = (select auth.uid()));

-- いまの累計（行が無い子は 0）
create function public.pet_affection_points(p_user_id uuid, p_item_id text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select points from public.pet_affection where user_id = p_user_id and item_id = p_item_id), 0)
$$;

-- 好感度を足す（この下の関数の中だけで使う。呼ぶ側が、最大までの残りで量を切ってから渡す）。行が無ければ作る。
-- 量は 1 以上だけ（減らさない）。最大を超える量はトリガーが拒否する
create function public.add_pet_affection(p_user_id uuid, p_item_id text, p_amount integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_points integer;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'affection amount must be positive' using errcode = '22023';
  end if;
  insert into public.pet_affection (user_id, item_id, points)
  values (p_user_id, p_item_id, p_amount)
  on conflict (user_id, item_id) do update
    set points = public.pet_affection.points + excluded.points, updated_at = now()
  returning points into v_points;
  return v_points;
end;
$$;

-- いまの「いっしょにお風呂に入る子」。選んでいない人は、持っている子のうち最初に受け取った子。1 体もいなければ null
create function public.bath_buddy(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select item_id from public.user_bath_buddy where user_id = p_user_id),
    (select item_id from public.user_pets where user_id = p_user_id order by first_user_item_id limit 1)
  )
$$;

-- 今日（bath_day）、その子をあと何回なでて好感度が上がるか（上限はお湯わらし 1 体ごと）
create function public.pet_touches_left(p_user_id uuid, p_item_id text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, s.touch_daily_limit - (
    select count(*)::integer from public.pet_affection_ledger
      where user_id = p_user_id and reason = 'pet_touch' and bath_day = public.bath_day(now()) and item_id = p_item_id))
  from public.pet_affection_settings() s
$$;

-- 自分の「いっしょにお風呂に入る子」と、選んだかどうか
create function public.my_affection_status(out bath_buddy text, out buddy_chosen boolean)
returns record
language sql
stable
security definer
set search_path = ''
as $$
  select public.bath_buddy((select auth.uid())),
         exists (select 1 from public.user_bath_buddy where user_id = (select auth.uid()))
$$;

-- 自分の持っている子それぞれの段階（好感度の行が無い子は 1）と、今日その子をあと何回なでて上がるか。
-- 好感度の値そのものは返さない（画面は段階だけを出す）
create function public.my_pet_affection()
returns table (item_id text, stage integer, touches_left integer)
language sql
stable
security definer
set search_path = ''
as $$
  select p.item_id, public.pet_affection_stage(coalesce(a.points, 0)), public.pet_touches_left(p.user_id, p.item_id)
  from public.user_pets p
  left join public.pet_affection a on a.user_id = p.user_id and a.item_id = p.item_id
  where p.user_id = (select auth.uid())
  order by p.first_user_item_id
$$;

-- 「いっしょにお風呂に入る子」を選ぶ。持っている子だけ。決まった子を返す。
-- その日の入浴の分がすでに付いていれば、替えても今日はもう付かない（冪等キーが日付ごと）
create function public.set_bath_buddy(p_item_id text)
returns text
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
  -- 入浴の付与・なでると、利用者ごとに直列にする（award_coins と同じ鍵）
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));
  if p_item_id is null or not exists (select 1 from public.user_pets where user_id = v_user and item_id = p_item_id) then
    raise exception 'pet not owned' using errcode = 'P0002';
  end if;
  insert into public.user_bath_buddy (user_id, item_id) values (v_user, p_item_id)
  on conflict (user_id) do update set item_id = excluded.item_id, updated_at = now();
  return public.bath_buddy(v_user);
end;
$$;

-- なでる。持っている子のどれでもよい。その子の 1 日の上限（お湯わらし 1 体ごと）までは +touch_points（最大の手前では残りの分だけ）。
-- ある子が上限に届いても、ほかの子はなでられる。
-- その子がもう最大なら何も変えず（回数も使わない）、accepted = false・reason = 'max_reached' を返す。
-- その子が 1 日の上限に届いていれば何も変えず、accepted = false・reason = 'daily_limit' を返す（どちらも例外にしない。責めずに知らせるため）。
-- 返す stage はなでた後の段階、touches_left は今日その子をあと何回なでて上がるか
create function public.touch_pet(p_item_id text, out accepted boolean, out reason text, out stage integer, out touches_left integer)
returns record
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_settings record;
  v_day date := public.bath_day(now());
  v_left integer;
  v_points integer;
  v_amount integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_settings from public.pet_affection_settings();

  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));

  if p_item_id is null or not exists (select 1 from public.user_pets where user_id = v_user and item_id = p_item_id) then
    raise exception 'pet not owned' using errcode = 'P0002';
  end if;

  v_left := public.pet_touches_left(v_user, p_item_id);
  v_points := public.pet_affection_points(v_user, p_item_id);
  v_amount := least(v_settings.touch_points, public.pet_affection_max_points() - v_points);
  if v_amount <= 0 or v_left <= 0 then
    accepted := false;
    reason := case when v_amount <= 0 then 'max_reached' else 'daily_limit' end;
    stage := public.pet_affection_stage(v_points);
    touches_left := v_left;
    return;
  end if;

  insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
  values (v_user, p_item_id, v_amount, 'pet_touch', v_day,
          'pet_touch:' || p_item_id || ':' || to_char(v_day, 'YYYY-MM-DD') || ':' || (v_settings.touch_daily_limit - v_left + 1));
  v_points := public.add_pet_affection(v_user, p_item_id, v_amount);

  accepted := true;
  reason := null;
  stage := public.pet_affection_stage(v_points);
  touches_left := v_left - 1;
end;
$$;

-- 入浴の完了に対する好感度（record_bath_finish の中だけで使う）。いっしょにお風呂に入る子 1 体に付ける。
-- その日の分がすでに付いていれば何もしない（冪等キーは入浴のコイン・経験値と同じく日付ごと）。
-- 最大の手前なら残りの分だけ付け、その子がもう最大なら何も書かない（例外にしない。入浴の完了・コイン・経験値は止めない）
create function public.award_bath_affection(p_user_id uuid, p_bath_record_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_started_at timestamptz;
  v_day date;
  v_amount integer;
  v_buddy text;
  v_ledger_id bigint;
begin
  select started_at into v_started_at from public.bath_records
    where id = p_bath_record_id and user_id = p_user_id and finished_at is not null;
  if not found then
    raise exception 'finished bath record not found' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  v_buddy := public.bath_buddy(p_user_id);
  if v_buddy is null then
    return; -- 全員がゆのすけを持つので起きない想定。起きても、入浴の完了とコイン・経験値は止めない
  end if;
  select least(s.bath_points, public.pet_affection_max_points() - public.pet_affection_points(p_user_id, v_buddy))
    into v_amount from public.pet_affection_settings() s;
  if v_amount <= 0 then
    return;
  end if;
  v_day := public.bath_day(v_started_at);
  insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key, bath_record_id)
  values (p_user_id, v_buddy, v_amount, 'bath_finish', v_day,
          'bath_finish:' || to_char(v_day, 'YYYY-MM-DD'), p_bath_record_id)
  on conflict (user_id, idempotency_key) do nothing
  returning id into v_ledger_id;
  if v_ledger_id is null then
    return;
  end if;
  perform public.add_pet_affection(p_user_id, v_buddy, v_amount);
end;
$$;

-- 入浴完了の記録（自己申告。BATH-3）。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 20261229120000_player_level_reward.sql の内容に、好感度の付与（award_bath_affection）を 1 行足しただけ。
-- 完了・コイン・経験値・凸・プレイヤーの経験値とごほうび・好感度は同じトランザクション。どれかが失敗したら全部巻き戻り、もう一度やり直せる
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
  perform public.award_bath_affection(v_user, v_row.id);
  return v_row;
end;
$$;

-- 関数の実行権限: 既定（public への実行権限）を外し、利用者には読む 2 つと、選ぶ・なでるの 2 つだけを与える
revoke all on function public.pet_affection_settings() from public, anon, authenticated;
revoke all on function public.pet_affection_stage(integer) from public, anon, authenticated;
revoke all on function public.pet_affection_max_points() from public, anon, authenticated;
revoke all on function public.pet_affection_points(uuid, text) from public, anon, authenticated;
revoke all on function public.pet_affection_never_decreases() from public, anon, authenticated;
revoke all on function public.pet_affection_within_max() from public, anon, authenticated;
revoke all on function public.add_pet_affection(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.bath_buddy(uuid) from public, anon, authenticated;
revoke all on function public.pet_touches_left(uuid, text) from public, anon, authenticated;
revoke all on function public.my_affection_status() from public, anon, authenticated;
revoke all on function public.my_pet_affection() from public, anon, authenticated;
revoke all on function public.set_bath_buddy(text) from public, anon, authenticated;
revoke all on function public.touch_pet(text) from public, anon, authenticated;
revoke all on function public.award_bath_affection(uuid, bigint) from public, anon, authenticated;
grant execute on function public.my_affection_status() to authenticated;
grant execute on function public.my_pet_affection() to authenticated;
grant execute on function public.set_bath_buddy(text) to authenticated;
grant execute on function public.touch_pet(text) to authenticated;
