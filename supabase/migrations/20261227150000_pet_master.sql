-- お湯わらし 12 体のマスタ（Issue #299・D-286-1）。図鑑・ガチャ・育成が同じ識別子を使うための登録だけを行う
--  - rarity_tier は★の数（1〜3）【仮】。ガチャの抽選は gacha_pool だけを見て、この列は使わない
--  - まだ手に入らない: gacha_pool には足さず、だれにも付与しない
--  - 仮のペット（pet_01〜pet_04）は、ガチャの入れ替えまで残す。ゆのすけ（pet_yunosuke）の★は未定のまま変えない
--  - 識別子・名前・★は src/lib/game/pets.ts と同じ（tests/db/pet-master.test.ts で確かめる）
insert into public.items (id, kind, name, rarity_tier) values
  ('pet_ryuusei', 'pet', 'りゅうせい', 3),
  ('pet_furopen', 'pet', 'ふろペン', 3),
  ('pet_yugekitsune', 'pet', 'ゆげきつね', 3),
  ('pet_awamoko', 'pet', 'あわもこ', 2),
  ('pet_hotarubi', 'pet', 'ほたるび', 2),
  ('pet_kuragera', 'pet', 'くらげら', 2),
  ('pet_hinomaru', 'pet', 'ひのまる', 2),
  ('pet_yuzunyan', 'pet', 'ゆずにゃん', 2),
  ('pet_rakkoru', 'pet', 'らっこる', 1),
  ('pet_mizuhane', 'pet', 'みずはね', 1),
  ('pet_yuzukapi', 'pet', 'ゆずかぴ', 1),
  ('pet_ishikorori', 'pet', 'いしころり', 1);
