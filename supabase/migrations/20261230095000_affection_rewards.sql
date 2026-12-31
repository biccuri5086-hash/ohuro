-- 好感度（なかよし度）の段階ごとのごほうびとレベル上限（Issue #346。DECISIONS.md D-339-1。GAME_DESIGN.md 3.5・3.6）。数値はすべて【仮】
--  - 段階ごとに、そのお湯わらしのレベル上限を決める（段階 1〜5 → Lv10・20・30・40・50【仮】）。判定は DB（経験値の付与と節目を超えるとき）
--  - 上限で止まっている間も経験値はたまる（user_pets.exp は今までどおり増える）。段階が上がると、たまった分まで上がる。
--    5 の倍数の節目で止まっている間も経験値がたまる既存の作り（GAME_DESIGN.md 3 章）と同じで、入浴の分が消えない（GAME-10）
--  - 段階は下がらない（好感度が下がらない）ので、上限も下がらない。上限より上にいる子（この変更の前に育てた子）のレベルは下げない
--  - 称号・名前で呼んでくれるセリフ・ボイス・専用エモートの開放は、段階から計算する（表に持たない）。ボイスとエモートの中身（音声・絵）は別の Issue で、ここは「開いた／まだ」だけ
--  - 呼び名（お湯わらしが呼んでくれる、利用者の名前）は任意。本人だけが読み書きでき、書き込みは関数だけ。外部のサービスへは送らない
--  - touch_pet は変えない（Issue #347 が並行して変える）。好感度が増えたときのレベルの見直しは、pet_affection の表のトリガーで行う
--  - バトルとは連動させない（凍結。D-323-2）

-- 数値の設定【仮】。DB ではこの 1 か所だけで決める（変えるときは、新しいマイグレーションで置き換える）。
-- 表示用の写しは src/lib/game/affection.ts。一致は tests/db/affection-rewards.test.ts で確かめる
create function public.pet_affection_reward_settings(
  out level_caps integer[],          -- 段階ごとの、そのお湯わらしのレベル上限（段階 1 から順。数は段階の数と同じ）
  out call_name_stage integer,       -- 名前で呼んでくれるセリフが開く段階
  out voice_stages integer[],        -- ボイス 1・2 … が開く段階（昇順）
  out emote_stages integer[],        -- 専用エモート 1・2 … が開く段階（昇順）
  out title_stages integer[],        -- 称号が開く段階（昇順。高い段階の称号が優先）
  out title_ids text[],              -- title_stages と同じ順の称号の ID（表示の文言はアプリ）
  out call_name_max_length integer   -- 呼び名の最大の文字数
)
language sql
immutable
set search_path = ''
as $$
  select array[10, 20, 30, 40, 50], 2, array[3, 4], array[3, 5], array[4, 5], array['nakayoshi', 'ichiban_nakayoshi'], 12
$$;

-- 段階から決まるレベル上限。段階の数より上は最後の値、1 より下は最初の値
create function public.pet_level_cap_for_stage(p_stage integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select s.level_caps[least(greatest(coalesce(p_stage, 1), 1), cardinality(s.level_caps))]
  from public.pet_affection_reward_settings() s
$$;

-- その子のいまのレベル上限（好感度の行が無い子は段階 1）
create function public.pet_level_cap(p_user_id uuid, p_item_id text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select public.pet_level_cap_for_stage(public.pet_affection_stage(public.pet_affection_points(p_user_id, p_item_id)))
$$;

-- 段階から決まる称号の ID（まだ無ければ null）
create function public.pet_affection_title(p_stage integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select (
    select s.title_ids[i]
    from generate_subscripts(s.title_stages, 1) i
    where s.title_stages[i] <= coalesce(p_stage, 1)
    order by s.title_stages[i] desc
    limit 1
  )
  from public.pet_affection_reward_settings() s
$$;

-- 呼び名の最大の文字数（表の制約でも使う）
create function public.call_name_max_length()
returns integer
language sql
immutable
set search_path = ''
as $$
  select call_name_max_length from public.pet_affection_reward_settings()
$$;

-- 呼び名（お湯わらしが呼んでくれる、利用者の名前）。任意で、入れた人だけ 1 行。消すと行も消える。
-- 個人のデータ（DATA_HANDLING.md）。アカウントを消すと一緒に消える
create table public.user_call_names (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- 前後の空白を除いた 1 文字以上・最大の文字数以下。改行などの制御文字は入れない
  call_name text not null check (
    char_length(call_name) between 1 and public.call_name_max_length()
    and call_name !~ '[[:cntrl:]]'
    and call_name = btrim(call_name, E' \u3000')
  ),
  updated_at timestamptz not null default now()
);

alter table public.user_call_names enable row level security;
alter table public.user_call_names force row level security;

-- 権限: 既定の権限をすべて外してから、本人の行を読むだけを与える。書き込みは set_call_name だけ
revoke all on public.user_call_names from public, anon, authenticated;
grant select on public.user_call_names to authenticated;

create policy user_call_names_select_own on public.user_call_names
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 好感度が増えたら、その子のレベルを新しい上限まで見直す（たまった経験値の分まで。節目は超えない）。
-- touch_pet・award_bath_affection のどちらで増えても同じに動くよう、表のトリガーにする。レベルは下げない
create function public.pet_affection_refresh_level()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.user_pets p
    set level = least(public.pet_level_for(p.exp, p.milestone_cleared), public.pet_level_cap_for_stage(public.pet_affection_stage(new.points))),
        updated_at = now()
    where p.user_id = new.user_id and p.item_id = new.item_id
      and p.level < least(public.pet_level_for(p.exp, p.milestone_cleared), public.pet_level_cap_for_stage(public.pet_affection_stage(new.points)));
  return null;
end;
$$;

create trigger pet_affection_refresh_level
  after insert or update of points on public.pet_affection
  for each row execute function public.pet_affection_refresh_level();

-- 入浴の完了に対する経験値（record_bath_finish の中だけで使う）。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 20261227120000_pet_growth.sql の内容に、好感度のレベル上限（pet_level_cap）を足しただけ。経験値そのものは上限で止めずにたまる
create or replace function public.award_bath_pet_exp(p_user_id uuid, p_bath_record_id bigint)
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
        level = greatest(level, least(public.pet_level_for(exp + v_amount, milestone_cleared), public.pet_level_cap(user_id, item_id))),
        updated_at = now()
    where user_id = p_user_id and item_id = any (v_party);
end;
$$;

-- 節目を、コインと素材で超える。引数・返り値・実行権限は変えない（create or replace は権限を保つ）。
-- 20261229110000_pet_growth_lv100.sql の内容に、好感度のレベル上限を足しただけ:
--  - 超えても上限より上に進めない節目（節目のレベルがその子の上限以上）は、コインを使わせずに拒否する: level cap reached
--  - 超えた後のレベルも上限で止める
-- 拒否するときは何も変えない。アプリは次の文言で区別する:
--   pet not owned / milestone not found / milestone already cleared / milestone not reached / level cap reached / insufficient coins / insufficient materials
create or replace function public.break_pet_milestone(p_item_id text, p_milestone integer)
returns public.user_pets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_step integer;
  v_pet public.user_pets;
  v_cost integer;
  v_cap integer;
  v_balance bigint;
  v_key text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select milestone_step into v_step from public.pet_growth_settings();

  -- コイン台帳への書き込みと同じ鍵で直列にする（award_coins・draw_gacha・purchase_material と同じ）。状態と残高は、この後で読む
  perform pg_advisory_xact_lock(hashtextextended('coin_ledger:' || v_user::text, 0));

  select * into v_pet from public.user_pets where user_id = v_user and item_id = p_item_id;
  if not found then
    raise exception 'pet not owned' using errcode = 'P0002';
  end if;
  select coins into v_cost from public.pet_milestones where level = p_milestone;
  if not found then
    raise exception 'milestone not found' using errcode = 'P0002';
  end if;
  if p_milestone <= v_pet.milestone_cleared then
    raise exception 'milestone already cleared' using errcode = 'P0001';
  end if;
  if p_milestone <> v_pet.milestone_cleared + v_step or v_pet.level < p_milestone then
    raise exception 'milestone not reached' using errcode = 'P0001';
  end if;
  v_cap := public.pet_level_cap(v_user, p_item_id);
  if p_milestone >= v_cap then
    raise exception 'level cap reached' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into v_balance from public.coin_ledger where user_id = v_user;
  if v_balance < v_cost then
    raise exception 'insufficient coins' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.pet_milestone_materials m
      left join public.user_materials u on u.user_id = v_user and u.material_id = m.material_id
      where m.level = p_milestone and coalesce(u.quantity, 0) < m.quantity
  ) then
    raise exception 'insufficient materials' using errcode = 'P0001';
  end if;

  -- 冪等キーは子と節目から決める。同じ節目の消費は、台帳の一意制約でも 1 回だけになる
  v_key := 'pet_milestone:' || p_item_id || ':' || p_milestone;
  insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
  values (v_user, -v_cost, 'pet_milestone', v_key);
  insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key)
  select v_user, m.material_id, -m.quantity, 'pet_milestone', v_key
    from public.pet_milestone_materials m where m.level = p_milestone order by m.material_id;
  update public.user_pets
    set milestone_cleared = p_milestone,
        level = greatest(level, least(public.pet_level_for(exp, p_milestone), v_cap)),
        updated_at = now()
    where user_id = v_user and item_id = p_item_id
    returning * into v_pet;
  return v_pet;
end;
$$;

-- 自分の持っている子それぞれの、段階から開いたもの。好感度の値そのものは返さない（画面は段階だけを出す）
--  - level_cap: いまのレベル上限。at_level_cap: いまのレベルが上限に届いているか
--  - title: 称号の ID（まだ無ければ null）。call_name_line: 名前で呼んでくれるセリフが開いたか
--  - voices / emotes: 開いたボイス・専用エモートの数（中身は別の Issue）
create function public.my_pet_affection_rewards()
returns table (
  item_id text,
  stage integer,
  level_cap integer,
  at_level_cap boolean,
  title text,
  call_name_line boolean,
  voices integer,
  emotes integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select x.item_id,
         x.stage,
         public.pet_level_cap_for_stage(x.stage),
         x.level >= public.pet_level_cap_for_stage(x.stage),
         public.pet_affection_title(x.stage),
         x.stage >= s.call_name_stage,
         (select count(*)::integer from unnest(s.voice_stages) v where v <= x.stage),
         (select count(*)::integer from unnest(s.emote_stages) e where e <= x.stage)
  from (
    select p.item_id, p.level, p.first_user_item_id, public.pet_affection_stage(coalesce(a.points, 0)) as stage
    from public.user_pets p
    left join public.pet_affection a on a.user_id = p.user_id and a.item_id = p.item_id
    where p.user_id = (select auth.uid())
  ) x, public.pet_affection_reward_settings() s
  order by x.first_user_item_id
$$;

-- 自分の呼び名（入れていなければ null）
create function public.my_call_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select call_name from public.user_call_names where user_id = (select auth.uid())
$$;

-- 呼び名を決める。前後の空白（全角の空白も）を除き、空なら消す（呼び名なしに戻す）。決まった呼び名（消したら null）を返す。
-- 拒否するときは何も変えない。文言は次の 2 つ（入れた値は例外の文やログに入れない）: call name too long / call name invalid
create function public.set_call_name(p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''), E' \u3000');
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if v_name = '' then
    delete from public.user_call_names where user_id = v_user;
    return null;
  end if;
  if char_length(v_name) > public.call_name_max_length() then
    raise exception 'call name too long' using errcode = '22023';
  end if;
  if v_name ~ '[[:cntrl:]]' then
    raise exception 'call name invalid' using errcode = '22023';
  end if;
  insert into public.user_call_names (user_id, call_name) values (v_user, v_name)
  on conflict (user_id) do update set call_name = excluded.call_name, updated_at = now();
  return v_name;
end;
$$;

-- 関数の実行権限: 既定（public への実行権限）を外し、利用者には読む 2 つと、呼び名を決める 1 つだけを与える
revoke all on function public.pet_affection_reward_settings() from public, anon, authenticated;
revoke all on function public.pet_level_cap_for_stage(integer) from public, anon, authenticated;
revoke all on function public.pet_level_cap(uuid, text) from public, anon, authenticated;
revoke all on function public.pet_affection_title(integer) from public, anon, authenticated;
revoke all on function public.call_name_max_length() from public, anon, authenticated;
revoke all on function public.pet_affection_refresh_level() from public, anon, authenticated;
revoke all on function public.my_pet_affection_rewards() from public, anon, authenticated;
revoke all on function public.my_call_name() from public, anon, authenticated;
revoke all on function public.set_call_name(text) from public, anon, authenticated;
grant execute on function public.my_pet_affection_rewards() to authenticated;
grant execute on function public.my_call_name() to authenticated;
grant execute on function public.set_call_name(text) to authenticated;
