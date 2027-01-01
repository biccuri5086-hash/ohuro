-- アプリのガチャ画面の呼び口（Issue #398）。抽選・交換・天井の規則は、今までの関数のまま（置き換えない）。数値はすべて【仮】
--  - アプリはお店と同じく、ログインした利用者の JWT で呼ぶ。利用者は auth.uid() で決め、利用者の id・値段・結果は受け取らない
--  - 受け取るのは、回数（1 か 10）・選んだ品目・冪等キーだけ。中身は今までのサーバー専用の関数をそのまま呼ぶ
--  - 実行権限は authenticated だけ。anon には与えない。今までの関数（利用者の id を受け取る）は service_role だけのまま
--  - 表の権限と RLS は変えない（記録は本人の行だけ、排出の表はログインした全員が読める）

-- 本人のかけら・天井の状態と、画面に出す費用・回数・かけらの量【仮】
create function public.my_gacha_status(
  out shards bigint,
  out total_pulls bigint,
  out pity_claims_available bigint,
  out pulls_until_next_claim bigint,
  out single_cost integer,
  out ten_cost integer,
  out ten_results integer,
  out pity_pulls integer,
  out exchange_decor_star1 integer,
  out exchange_decor_star2 integer,
  out exchange_costume integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select s.shards, s.total_pulls, s.pity_claims_available, s.pulls_until_next_claim
    into shards, total_pulls, pity_claims_available, pulls_until_next_claim
    from public.gacha_status(v_user) s;
  select s.single_cost, s.ten_cost, s.ten_results, s.pity_pulls,
         s.exchange_decor_star1, s.exchange_decor_star2, s.exchange_costume
    into single_cost, ten_cost, ten_results, pity_pulls, exchange_decor_star1, exchange_decor_star2, exchange_costume
    from public.gacha_settings() s;
end;
$$;

create function public.pull_my_gacha(p_count integer, p_idempotency_key text)
returns setof public.gacha_pull_items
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
  return query select * from public.pull_gacha(v_user, p_count, p_idempotency_key);
end;
$$;

create function public.exchange_my_gacha_item(p_item_id text, p_idempotency_key text)
returns public.gacha_exchanges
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
  return public.exchange_gacha_item(v_user, p_item_id, p_idempotency_key);
end;
$$;

create function public.claim_my_gacha_pity(p_item_id text, p_idempotency_key text)
returns public.gacha_pity_claims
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
  return public.claim_gacha_pity(v_user, p_item_id, p_idempotency_key);
end;
$$;

revoke all on function public.my_gacha_status() from public, anon, authenticated;
revoke all on function public.pull_my_gacha(integer, text) from public, anon, authenticated;
revoke all on function public.exchange_my_gacha_item(text, text) from public, anon, authenticated;
revoke all on function public.claim_my_gacha_pity(text, text) from public, anon, authenticated;
grant execute on function public.my_gacha_status() to authenticated;
grant execute on function public.pull_my_gacha(integer, text) to authenticated;
grant execute on function public.exchange_my_gacha_item(text, text) to authenticated;
grant execute on function public.claim_my_gacha_pity(text, text) to authenticated;
