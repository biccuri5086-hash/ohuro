-- 月のスタンプカード（その月に入浴した日の数と、節目のコイン。Issue #342。DECISIONS.md D-337-2。GAME-7・GAME-8）
--  - 月の回数は、入浴の完了の記録（finished_at がある bath_records）から、1 日（public.bath_day）1 回までで数える。
--    どの月に入るかは、その記録の開始時刻（started_at）の入浴日の月（public.bath_month）。入浴のコインと同じ決め方なので、
--    月の区切りは日本時間の毎月 1 日の朝 4 時【仮】になる（4 時は public.bath_day の 1 か所だけで決める）
--  - 休んだ日があっても月の回数は減らない（入浴した日を数えるだけ。途切れの判定をしない）。月が変わると 0 から数え直す
--  - 3・5・7・10 回【仮】に届いたら、その場でサーバーが 500・1,000・1,000・2,000 コイン【仮】を付ける（受け取りのボタンは無い）。
--    回数と量は public.monthly_stamp_settings の 1 か所だけで決める。アプリからは回数・量・結果を受け取らない
--  - 付けるのは入浴の完了の記録（record_bath_finish）と同じトランザクション。入浴のコインがこの記録に付いたとき（その日の 1 件目）だけ数え直す。
--    冪等キーは月と節目ごと（monthly_stamp:YYYY-MM:N）なので、再送・同時の完了・同じ日の 2 件目でも 2 回は付かない
--  - 数え直したとき、届いているのにまだ付いていない節目があれば、それも付ける（このマイグレーションより前の完了を含めて数えるため。
--    同じ月の節目だけで、過去の月にはさかのぼらない）
--  - 読むのは本人だけ（public.my_monthly_stamp_card。auth.uid() の分だけを返す）。書き込みはこの関数群だけで、新しい表は作らない
--    （付けたコインは coin_ledger に残る。coin_ledger・bath_records の RLS はそのまま）
--  - 連続ログイン・連続入浴のミッションは作らない（D-337-2 の 7）

-- その時刻が属する「月」（その月の 1 日の日付）。月ごとに数える処理はこの関数を使う。
-- 入浴日（public.bath_day。日本時間の朝 4 時区切り【仮】）の月なので、1 日の 3:59 は前の月、4:00 からその月になる
create function public.bath_month(p_at timestamptz)
returns date
language sql
stable
set search_path = ''
as $$
  select date_trunc('month', public.bath_day(p_at))::date
$$;

-- 月のスタンプの節目と量【仮】（D-337-2。数はすべて仮）。変えるときは、新しいマイグレーションで置き換える
create function public.monthly_stamp_settings()
returns table (threshold integer, amount integer)
language sql
immutable
set search_path = ''
as $$
  values (3, 500), (5, 1000), (7, 1000), (10, 2000)
$$;

-- その利用者の、その月に入浴した日の数（完了の記録だけ。1 日 1 回まで）
create function public.monthly_bath_count(p_user_id uuid, p_month date)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(distinct public.bath_day(r.started_at))::integer
  from public.bath_records r
  where r.user_id = p_user_id
    and r.finished_at is not null
    and public.bath_month(r.started_at) = p_month
$$;

-- 冪等キー（日付の書式は接続の設定に左右されないように固定する）
create function public.monthly_stamp_key(p_month date, p_threshold integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'monthly_stamp:' || to_char(p_month, 'YYYY-MM') || ':' || p_threshold::text
$$;

-- 入浴の完了に対する月のスタンプの付与（record_bath_finish の中だけで使う）。その記録の月の回数を数え、届いた節目のうち
-- まだ付いていないものを付ける。付けた（またはすでに付いていた）節目の台帳の行を返す。
-- 直列化は award_coins と同じ鍵で行う（同時に完了した別の日の記録も、鍵を取った後に数える）
create function public.award_monthly_stamp_coins(p_user_id uuid, p_bath_record_id bigint)
returns setof public.coin_ledger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_record public.bath_records;
  v_month date;
  v_count integer;
  v_setting record;
begin
  select * into v_record from public.bath_records where id = p_bath_record_id and user_id = p_user_id;
  if not found then
    raise exception 'bath record not found' using errcode = 'P0002';
  end if;
  if v_record.finished_at is null then
    raise exception 'bath record is not finished' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  v_month := public.bath_month(v_record.started_at);
  v_count := public.monthly_bath_count(p_user_id, v_month);
  for v_setting in select s.threshold, s.amount from public.monthly_stamp_settings() s where s.threshold <= v_count order by s.threshold loop
    -- コインの付与は award_coins の 1 か所を通す（記録の id は渡さない。1 つの完了で節目が 2 つ付くことがあるため。月と節目はキーに残る）
    return query select * from public.award_coins(
      p_user_id,
      v_setting.amount,
      'monthly_stamp',
      public.monthly_stamp_key(v_month, v_setting.threshold)
    );
  end loop;
end;
$$;

-- 本人の今月のスタンプカード（読み取りだけ）。節目ごとに 1 行。bath_count は今月に入浴した日の数（全行同じ）。
-- awarded はその節目のコインが台帳に付いているか。急がせる表示（月末まであと何日など）に使う値は返さない
create function public.my_monthly_stamp_card()
returns table (month date, bath_count integer, threshold integer, amount integer, awarded boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_month date := public.bath_month(now());
  v_count integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  v_count := public.monthly_bath_count(v_user, v_month);
  return query
    select v_month, v_count, s.threshold, s.amount,
           exists (
             select 1 from public.coin_ledger l
             where l.user_id = v_user and l.idempotency_key = public.monthly_stamp_key(v_month, s.threshold)
           )
    from public.monthly_stamp_settings() s
    order by s.threshold;
end;
$$;

-- 利用者には呼ばせない（月の決め方・設定値・数え方・付与とも。SECURITY DEFINER の関数の中から使う）。
-- 読み取りの my_monthly_stamp_card だけを、ログインした利用者に許す
revoke all on function public.bath_month(timestamptz) from public;
revoke all on function public.monthly_stamp_settings() from public;
revoke all on function public.monthly_bath_count(uuid, date) from public;
revoke all on function public.monthly_stamp_key(date, integer) from public;
revoke all on function public.award_monthly_stamp_coins(uuid, bigint) from public;
revoke all on function public.my_monthly_stamp_card() from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.bath_month(timestamptz) from anon';
    execute 'revoke all on function public.monthly_stamp_settings() from anon';
    execute 'revoke all on function public.monthly_bath_count(uuid, date) from anon';
    execute 'revoke all on function public.monthly_stamp_key(date, integer) from anon';
    execute 'revoke all on function public.award_monthly_stamp_coins(uuid, bigint) from anon';
    execute 'revoke all on function public.my_monthly_stamp_card() from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.bath_month(timestamptz) from authenticated';
    execute 'revoke all on function public.monthly_stamp_settings() from authenticated';
    execute 'revoke all on function public.monthly_bath_count(uuid, date) from authenticated';
    execute 'revoke all on function public.monthly_stamp_key(date, integer) from authenticated';
    execute 'revoke all on function public.award_monthly_stamp_coins(uuid, bigint) from authenticated';
    execute 'grant execute on function public.my_monthly_stamp_card() to authenticated';
  end if;
end
$$;

-- 入浴完了の記録と、入浴のコイン・撮影ボーナス・時間通りボーナス・月のスタンプの付与。引数・返り値・実行権限は変えない。
-- 20261230090000 から変えたのは、入浴のコインをこの記録に付けたとき、月のスタンプの付与をすることだけ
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
  -- 時間通りボーナス（D-337-1）。同じ日の 2 件目には付けない。対象外の日は何も付かない
  if v_ledger.bath_record_id = v_row.id then
    perform public.award_bath_on_time_bonus(v_user, v_row.id);
  end if;
  -- 月のスタンプ（D-337-2）。同じ日の 2 件目では月の回数が増えないので、数え直さない
  if v_ledger.bath_record_id = v_row.id then
    perform public.award_monthly_stamp_coins(v_user, v_row.id);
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
