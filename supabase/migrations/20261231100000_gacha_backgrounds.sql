-- ガチャの ★2 の装飾に背景 6 点を足す（Issue #394。DECISIONS.md D-392-1）。数値と名前はすべて【仮】
--  - 背景はテーマごとに 1 点。他の装飾と同じ kind = 'furniture'・★2 なので、かぶり・天井・かけらの交換・
--    10 連の 11 回目は、抽選などの関数を変えずに他の ★2 の装飾と同じ扱いになる
--  - ★2 の装飾の重みの合計 240（合計 1200 の 20%）を、30 点（家具 24・背景 6）で 8 ずつに分ける。他の重みは変えない
--  - 部屋の枠と背景の絵は別の Issue。furniture_items には足さない
-- 表示用の写しは src/lib/game/gacha.ts。一致は tests/db/free-gacha.test.ts で確かめる

insert into public.items (id, kind, name, rarity_tier)
select 'decor_' || t.theme || '_haikei', 'furniture', t.label || 'の背景', 2
from (values
    ('kingyo', '金魚'), ('sakura', 'さくら'), ('tsukiusagi', '月うさぎ'),
    ('yukimi', '雪見'), ('awashizuku', 'あわしずく'), ('yuzu', 'ゆず')
  ) as t (theme, label);

insert into public.gacha_pool (item_id, weight)
select id, 8 from public.items where id like 'decor\_%\_haikei';

-- 以前からある ★2 の装飾 24 点の重みを、10 から 8 にする
update public.gacha_pool p set weight = 8
from public.items i
where i.id = p.item_id and i.kind = 'furniture' and i.rarity_tier = 2 and i.id like 'decor\_%';
