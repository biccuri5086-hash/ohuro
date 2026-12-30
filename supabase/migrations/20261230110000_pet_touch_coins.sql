-- なでるのコイン（Issue #343。DECISIONS.md D-337-3。D-329-1 の好感度は変えない。GAME-7・GAME-12）
--  - なでて好感度が上がったとき（touch_pet が accepted = true を返すとき）と、好感度がもう最大の子をなでたとき
--    （reason = 'max_reached'）に、少しのコインも付ける。最大の子でもコインを付けるのは、相談役の回答（2026-12-30）
--    「コインは引き続きつけてほしいです」による
--  - コインが付くのは、全部のお湯わらしを合わせて 1 日（public.bath_day。日本時間の朝 4 時で区切る【仮】）3 回まで【仮】。
--    1 回 10 コイン【仮】。2 つの数は public.pet_touch_coin_settings の 1 か所だけで決める
--  - 4 回目からはコインを付けない（好感度は今までどおり）。好感度の量（+1）と 1 体 1 日 5 回の上限（D-329-1）は変えない。
--    最大の子のなでるも、コインが付けばこの 3 回に数える
--  - その子の 1 日の上限（daily_limit）を超えたなでる、持っていない子・空には、コインを付けず、回数にも数えない
--  - 何回目かは、その入浴日に付けたなでるのコインの台帳の行（coin_ledger の reason = 'pet_touch' で、
--    冪等キーが 'pet_touch_coin:日付:' で始まる行）を数えて決める（最大の子では好感度の記録が書かれないため、好感度の記録では数えない）。
--    アプリからは量・回数を受け取らない（touch_pet の引数は今までどおりお湯わらしの ID だけ）
--  - 付与は既存の award_coins を通し、なでるの記録と同じトランザクションで行う。冪等キーは 'pet_touch_coin:日付:何回目'。
--    利用者ごとの直列化の鍵（award_coins と同じ）を取ってから数えるので、同時に何回なでても同じ回目に 2 回付かない
--  - 新しい表・列は作らない（コインは既存の coin_ledger に reason = 'pet_touch' で書く）

-- なでるのコインの設定値【仮】（D-337-3。数はすべて仮）。変えるときは、新しいマイグレーションで置き換える
--  - amount: なでる 1 回で付くコイン（10【仮】）
--  - daily_limit: コインが付くなでるの回数の上限（全部のお湯わらしの合計。1 日 3 回【仮】）
create function public.pet_touch_coin_settings(out amount integer, out daily_limit integer)
language sql
immutable
set search_path = ''
as $$
  select 10, 3
$$;

-- なでるのコインの付与（touch_pet の中だけで使う。コインを付けるなでるのたびに 1 回呼ぶ）。
-- p_touched_at の入浴日（public.bath_day）に付けたなでるのコインの台帳の行を数え、N = その数 + 1 とする。
-- N が上限の回数以内ならコインを付けて台帳の行を返す。上限を超えていれば何もせず null を返す。
-- 冪等キーは 'pet_touch_coin:日付:N'。同じキーで書こうとしたときは、award_coins が台帳を増やさず最初の行を返す
create function public.award_pet_touch_coin(p_user_id uuid, p_touched_at timestamptz)
returns public.coin_ledger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings record;
  v_day date := public.bath_day(p_touched_at);
  v_prefix text := 'pet_touch_coin:' || to_char(v_day, 'YYYY-MM-DD') || ':';
  v_nth integer;
  v_row public.coin_ledger;
begin
  if p_user_id is null or p_touched_at is null then
    raise exception 'user and time are required' using errcode = '22023';
  end if;
  select * into v_settings from public.pet_touch_coin_settings();

  -- award_coins と同じ鍵。数える前に取り、同じ利用者のなでる・付与を直列にする
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || p_user_id::text, 0));

  -- その入浴日に付けたなでるのコインの数 + 1 が、今回の回目（like は _ が任意の 1 文字になるので starts_with で比べる）
  select count(*)::integer + 1 into v_nth from public.coin_ledger
    where user_id = p_user_id and reason = 'pet_touch' and starts_with(idempotency_key, v_prefix);
  if v_nth > v_settings.daily_limit then
    return null;
  end if;

  select * into v_row from public.award_coins(
    p_user_id,
    v_settings.amount,
    'pet_touch',
    -- 日付の書式は接続の設定（DateStyle）に左右されないように固定する（v_prefix）
    v_prefix || v_nth
  );
  return v_row;
end;
$$;

-- なでる。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 20261229130000_pet_affection.sql から変えたのは、なでるのコイン（award_pet_touch_coin）を付ける 2 か所だけ:
-- 好感度が上がったとき（accepted = true）と、その子がもう最大のとき（accepted = false, reason = 'max_reached'。
-- 相談役の回答 2026-12-30「コインは引き続きつけてほしいです」）。daily_limit では付けない。返り値は変えない。
-- 好感度・コインは同じトランザクション。どちらかが失敗したら両方巻き戻る
create or replace function public.touch_pet(p_item_id text, out accepted boolean, out reason text, out stage integer, out touches_left integer)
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
    if reason = 'max_reached' then
      -- 最大の子でも、なでるのコインは付ける（全部のお湯わらしを合わせて 1 日 3 回【仮】まで）。好感度は増やさない
      perform public.award_pet_touch_coin(v_user, now());
    end if;
    stage := public.pet_affection_stage(v_points);
    touches_left := v_left;
    return;
  end if;

  insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
  values (v_user, p_item_id, v_amount, 'pet_touch', v_day,
          'pet_touch:' || p_item_id || ':' || to_char(v_day, 'YYYY-MM-DD') || ':' || (v_settings.touch_daily_limit - v_left + 1));
  v_points := public.add_pet_affection(v_user, p_item_id, v_amount);
  -- なでるのコイン（D-337-3）。全部のお湯わらしを合わせて 1 日 3 回【仮】まで。4 回目からは何も付けない
  perform public.award_pet_touch_coin(v_user, now());

  accepted := true;
  reason := null;
  stage := public.pet_affection_stage(v_points);
  touches_left := v_left - 1;
end;
$$;

-- 利用者には呼ばせない（設定値・付与とも。touch_pet の中から使う）
revoke all on function public.pet_touch_coin_settings() from public;
revoke all on function public.award_pet_touch_coin(uuid, timestamptz) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.pet_touch_coin_settings() from anon';
    execute 'revoke all on function public.award_pet_touch_coin(uuid, timestamptz) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.pet_touch_coin_settings() from authenticated';
    execute 'revoke all on function public.award_pet_touch_coin(uuid, timestamptz) from authenticated';
  end if;
end
$$;
