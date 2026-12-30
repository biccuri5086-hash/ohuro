-- なでるで、少しのコインも付ける（Issue #347。DECISIONS.md D-337-3。GAME_DESIGN.md 2 章・3.5）
--  - なでるが受け付けられたとき（好感度が上がったとき）と、好感度が最大の子をなでたとき（max_reached。D-347-1【提案】）に、
--    コインを付ける。全部のお湯わらしを合わせて 1 日（public.bath_day）3 回まで【仮】
--  - 1 回 10 コイン【仮】。1 日の最大は 30 で、入浴のコイン（1 日 1,000）よりずっと少ない（D-337-3 の 3）
--  - 4 回目からは好感度だけ上がる。好感度の量・回数（1 体ごとに 1 日 5 回。D-329-1）は変えない
--  - 好感度が最大の子（max_reached）では、好感度は増やさず回数も使わず記録も書かないが、コインだけは同じ 3 回の内で付ける（D-347-1）。
--    ただし、その子が 1 日の上限（なでる回数 5 回）に届いているときは、最大でもコインは付けない
--  - その子の 1 日の上限（daily_limit）・持っていない子では、コインも付けない
--  - コインの回数は、好感度の記録ではなく coin_ledger の今日の行（冪等キー）で数える（最大の子では好感度の記録が書かれないため）
--  - 付与は coin_ledger に public.award_coins で記録する。冪等キーは 'pet_touch:日付:何回目'。同時に押しても、
--    利用者ごとの鍵（coin_ledger:<user>）で直列にしてから数えるので上限を超えない。一意制約でも二重付与を防ぐ
--  - 予定時刻のころの誘い（D-337-3 の 4）は、この Issue では作らない

-- なでるのコインの設定【仮】。DB ではこの 1 か所だけで決める（変えるときは、新しいマイグレーションで置き換える）。
-- 表示用の写しは src/lib/game/affection.ts。一致は tests/db/touch-coins.test.ts で確かめる
create function public.pet_touch_coin_settings(
  out coins integer,        -- なでる 1 回で付くコイン
  out daily_limit integer   -- 1 日（bath_day）にコインが付く回数の上限（全部のお湯わらしの合計）
)
language sql
immutable
set search_path = ''
as $$
  select 10, 3
$$;

-- 今日（bath_day）、あと何回なでるとコインが付くか（全部のお湯わらしの合計）。
-- 数えるのは今日の冪等キー（'pet_touch:日付:1'〜'pet_touch:日付:上限'）の行で、台帳の一意の索引で引ける
create function public.pet_touch_coins_left(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, s.daily_limit - (
    select count(*)::integer from public.coin_ledger c
      where c.user_id = p_user_id
        and c.idempotency_key in (
          select 'pet_touch:' || to_char(public.bath_day(now()), 'YYYY-MM-DD') || ':' || n
          from generate_series(1, s.daily_limit) as n)))
  from public.pet_touch_coin_settings() s
$$;

-- 自分の、今日あと何回なでるとコインが付くか（画面の案内用）
create function public.my_touch_coins_left()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select auth.uid()) is null then 0 else public.pet_touch_coins_left((select auth.uid())) end
$$;

-- なでる（20261229130000_pet_affection.sql の touch_pet を作り直す）。好感度の扱い・戻り値の 4 つの列は変えない。
-- 足したのは、戻り値の coins（今回付いたコイン。付かなければ 0）と coin_touches_left（今日あと何回なでるとコインが付くか）と、
-- 受け付けたとき・好感度が最大の子をなでたとき（D-347-1）のコインの付与だけ。戻り値の形が変わるため、いったん消してから作り、実行権限を付け直す
drop function public.touch_pet(text);

create function public.touch_pet(
  p_item_id text,
  out accepted boolean,
  out reason text,
  out stage integer,
  out touches_left integer,
  out coins integer,
  out coin_touches_left integer
)
returns record
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_settings record;
  v_coin record;
  v_day date := public.bath_day(now());
  v_left integer;
  v_points integer;
  v_amount integer;
  v_coin_left integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_settings from public.pet_affection_settings();
  select * into v_coin from public.pet_touch_coin_settings();

  -- 入浴の付与・ほかのなでると、利用者ごとに直列にする（award_coins と同じ鍵）。この後に数えるので、同時に押しても上限を超えない
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));

  if p_item_id is null or not exists (select 1 from public.user_pets where user_id = v_user and item_id = p_item_id) then
    raise exception 'pet not owned' using errcode = 'P0002';
  end if;

  v_left := public.pet_touches_left(v_user, p_item_id);
  v_points := public.pet_affection_points(v_user, p_item_id);
  v_amount := least(v_settings.touch_points, public.pet_affection_max_points() - v_points);
  v_coin_left := public.pet_touch_coins_left(v_user);
  if v_amount <= 0 or v_left <= 0 then
    -- なでるを受け付けないときは、好感度を付けない（回数も使わず、好感度の記録も書かない）
    accepted := false;
    reason := case when v_amount <= 0 then 'max_reached' else 'daily_limit' end;
    stage := public.pet_affection_stage(v_points);
    touches_left := v_left;
    coins := 0;
    -- 好感度が最大の子（その子の 1 日の上限には届いていない）は、コインだけ同じ 3 回の内で付ける（D-347-1【提案】）
    if v_amount <= 0 and v_left > 0 and v_coin_left > 0 then
      perform public.award_coins(
        v_user,
        v_coin.coins,
        'pet_touch',
        'pet_touch:' || to_char(v_day, 'YYYY-MM-DD') || ':' || (v_coin.daily_limit - v_coin_left + 1)
      );
      coins := v_coin.coins;
      v_coin_left := v_coin_left - 1;
    end if;
    coin_touches_left := v_coin_left;
    return;
  end if;

  insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
  values (v_user, p_item_id, v_amount, 'pet_touch', v_day,
          'pet_touch:' || p_item_id || ':' || to_char(v_day, 'YYYY-MM-DD') || ':' || (v_settings.touch_daily_limit - v_left + 1));
  v_points := public.add_pet_affection(v_user, p_item_id, v_amount);

  coins := 0;
  if v_coin_left > 0 then
    perform public.award_coins(
      v_user,
      v_coin.coins,
      'pet_touch',
      'pet_touch:' || to_char(v_day, 'YYYY-MM-DD') || ':' || (v_coin.daily_limit - v_coin_left + 1)
    );
    coins := v_coin.coins;
    v_coin_left := v_coin_left - 1;
  end if;

  accepted := true;
  reason := null;
  stage := public.pet_affection_stage(v_points);
  touches_left := v_left - 1;
  coin_touches_left := v_coin_left;
end;
$$;

-- 関数の実行権限: 既定（public への実行権限）を外し、利用者にはなでると、今日の残りの回数を読む 2 つだけを与える
revoke all on function public.pet_touch_coin_settings() from public, anon, authenticated;
revoke all on function public.pet_touch_coins_left(uuid) from public, anon, authenticated;
revoke all on function public.my_touch_coins_left() from public, anon, authenticated;
revoke all on function public.touch_pet(text) from public, anon, authenticated;
grant execute on function public.my_touch_coins_left() to authenticated;
grant execute on function public.touch_pet(text) to authenticated;
