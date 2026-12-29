# Gate 3 のデータの保存設計（案）— H1 ミッション・購入記録など／H2 アカウント削除

| 項目 | 内容 |
|---|---|
| 作成 | 2026-12-23（Claude Code。相談役の依頼「ミッションとか購入記録の保存は分かってないのでお願いします」） |
| 状態 | **案**。何も確定していない。数値はすべて仮。「確認中」の項目は相談役の回答待ちで、勝手に決めていない |
| 前提 | 相談役の 2026-12-23 の回答（音声入力の聞き取りを補正したもの）。D-191-1〜4、Issue #162〜#164 の承認、既存のマイグレーション 9 本 |
| 範囲外 | マイグレーションのファイルの作成・適用、Supabase への書き込み、法令の結論（別の調査で扱う） |

読んだもの: `supabase/migrations/`（app_profiles・bath_records・game_items_levels・coin_ledger・home_layout・free_gacha・waitlist）、
`src/server/game/{coins,gacha}.ts`、`src/lib/game/*`、`DATA_HANDLING.md`、`SECURITY.md`、`src/app/privacy`。

---

## 0. まず結論（相談役向けの要約）

1. **コインは今の「台帳（入出金の履歴）」の形を続ける**のがよい。残高は履歴の合計から計算するので、
   付与・消費の記録がそのまま「購入記録・受け取り記録」になる。有償・無償は台帳の行に「どちらのコインか」の列を足して分ける。
2. **ミッションは「進み具合」を保存せず、元の記録（入浴・ログイン日・バトル）から数える**。保存するのは
   「受け取った」という記録だけ（1 ミッション 1 回）。これで二重受け取りと数字の改ざんを防げる。
3. **お湯わらしは「1 体ごとの状態の表」（レベル・凸）を新しく作る**。今の「全員共通のレベル」の表はやめる。
4. **家具・壁紙の購入は、ガチャと同じく「コインを減らす・物を渡す・記録する」を 1 回の処理でまとめて行う**関数にする。
5. **バトルの報酬はサーバーで決める**。アプリだけで勝敗を決めると、報酬を偽れるため。
6. **アカウント削除は、今は全部が一緒に消える作り**。ただし (a) 有償コインの購入記録、(b) 事前登録特典の二重受け取りの防止、
   の 2 つは「消すと困る可能性」があり、確認が要る（下の 5 章）。
7. 事前登録特典をメールで紐づける件は、**今のプライバシーポリシー（「事前登録はアカウント作成とは別の手続き」）と、
   アプリ側の設計（「事前登録とは結び付けない」）を変える必要がある**。文面の変更と同意の確認が先。

---

## 1. 全体の方針（既存の作りを引き継ぐ）

既存のマイグレーションが守っている規則を、新しい表にもそのまま当てる。

| 規則 | 中身 | 既存の例 |
|---|---|---|
| サーバーで確定 | コイン・ガチャ・報酬・購入は、サーバー専用の関数（`SECURITY DEFINER`・`search_path` 固定・実行は `service_role` だけ）で確定する。利用者は読むだけ | `award_coins`・`draw_gacha`・`grant_item` |
| 台帳で記録 | コインの増減は台帳の行で残す。残高の列は持たない | `coin_ledger` |
| 冪等 | 同じ操作を 2 回送っても 1 回分だけ。`(user_id, idempotency_key)` の一意制約と、操作ごとの一意制約 | `coin_ledger`・`gacha_draws` |
| 直列化 | 同じ利用者のコイン操作は、同じ advisory lock（`coin_ledger:<user_id>`）で 1 つずつ処理する | `award_coins`・`draw_gacha` |
| RLS | 全テーブルで RLS を有効化・強制。「本人は可 / 他人は不可 / 未ログインは不可」の RLS テストを書く | 全テーブル |
| 削除 | 利用者のデータは `auth.users` からの `on delete cascade` でアカウント削除と一緒に消える | 全テーブル |
| 仮値は設定 | 量・価格・上限は DB に埋め込まず、サーバーの設定値（【仮】）から渡す。DB は形（正の整数など）だけ検査 | `COIN_REWARD_BATH_FINISH` |

---

## 2. 変更・追加の案（テーブルと関数）

SQL は形を示すための案。列名・型・制約は実装の Issue で詰める。

### 2.1 コイン台帳: 有償・無償の区別

**案**: `coin_ledger` に `currency` 列（`'free'` / `'paid'`）を足す。残高は種類ごとに合計する。

```sql
alter table public.coin_ledger
  add column currency text not null default 'free' check (currency in ('free', 'paid')),
  -- 1 つの操作（例: ガチャ 1 回）で無償・有償の両方を減らすときに、行をまとめる番号
  add column operation_id uuid;
-- 種類ごとの残高。どちらも負にならないことを、消費の関数の中で確かめる
```

- 消費は 1 つの操作で最大 2 行（無償の分・有償の分）。同じ `operation_id` を付ける
- **確認中**:
  - どちらのコインから先に使うか（一般的には無償から先。ただし決めるのは相談役）
  - **有償コインをガチャに使えるか**。使えると「有料ガチャ」に当たり、PAY-4（MVP では有料ガチャを作らない・確定）と食い違う。
    使えない場合は、消費の関数に「ガチャは無償コインだけ」の検査を入れる
  - 月額パスで増えるコインを、有償・無償のどちらとして扱うか（法令・ストアの扱いに関わる。法令の調査の結果を待つ）
  - 有償コインの有効期限の有無（法令の調査の結果を待つ）
- 理由の種類（`reason`）の案: `bath_finish`・`photo_bonus`・`mission`・`battle`・`prereg`・`gacha`・`shop_furniture`・`shop_wallpaper`・`pet_level_up`・`purchase`（有償の購入）・`refund`（返金の取り消し）

### 2.2 入浴のコイン・撮影ボーナス・1 日の上限

| 報酬 | 量（仮） | 1 日に何回 | 二重防止の鍵 |
|---|---|---|---|
| 入浴完了 | 1,000 | 1 回（入浴日ごと） | 既存: `bath_record_id` の一意制約。`bath_records` が `(user_id, bath_date)` で一意なので、入浴日ごとに 1 回 |
| 撮影ボーナス | 250（入浴の 25%。合計 1,250 = 1.25 倍） | 1 回（入浴日ごと） | `idempotency_key = 'photo_bonus:' || bath_record_id`、さらに `(bath_record_id) where reason = 'photo_bonus'` の部分一意索引 |

- 「1 日の基本上限 1,000」は、入浴日ごとに入浴の付与が 1 回なので、今の作りで守られる。ミッション・バトルの報酬はこの上限の外で数える（相談役の回答どおり）
- 撮影ボーナスは、写真の判定結果を記録するサーバーの関数（新設 `record_photo_check(p_record_id, p_result, p_model_version)`）で、
  `bath_records.photo_check_*` を 1 回だけ書き、`passed` のときだけ付与する
- **正直な注意**: 写真の判定は端末の中で行う（写真をサーバーに送らない方針）。そのため**サーバーは「判定が通った」というアプリの申告を
  確かめられない**。改造したアプリなら、毎日ボーナスを取れる。被害は 1 日 250 コインまで（1 日 1 回の制限による）。
  これを受け入れるかは相談役の判断（受け入れない場合の手段は、写真を送らない方針と両立しにくい）
- 入浴日が予定時刻の前後で日付をまたぐ扱い（既存の `record_bath_start`）は変えない。同じ暦日に 2 つの入浴日が付くことはありうる（例: 0:10 の入浴が前日扱い、23:00 の入浴が当日扱い）。**確認中**: これを許すか

### 2.3 ミッション

**方針**: 進み具合は保存せず、元の記録から数える。保存するのは「受け取った」記録だけ。

```sql
-- マスタ（全員が読める。書き込みはマイグレーションだけ）
create table public.missions (
  id text primary key check (id ~ '^[a-z0-9_]{1,64}$'),
  kind text not null check (kind in (
    'total_login_days', 'total_bath_days', 'boss_defeats', 'town_level', 'first_week'  -- 種類は仮
  )),
  target integer not null check (target > 0),       -- 例: 累計入浴 7 日【仮】
  reward_coins integer not null check (reward_coins > 0),  -- 【仮】
  active boolean not null default true
);

-- 受け取りの記録（本人だけ読める。書き込みはサーバー専用の関数だけ）
create table public.mission_claims (
  user_id uuid not null references auth.users (id) on delete cascade,
  mission_id text not null references public.missions (id),
  ledger_id bigint not null references public.coin_ledger (id),
  claimed_at timestamptz not null default now(),
  primary key (user_id, mission_id)   -- 1 ミッション 1 回
);
```

- 受け取りの関数 `claim_mission(p_user_id, p_mission_id)`: lock → 受け取り済みなら最初の結果を返す → 元の記録から進み具合を数え、
  `target` 以上のときだけ `coin_ledger` に付与（`reason = 'mission'`、`idempotency_key = 'mission:' || mission_id`）→ 受け取りの記録
- 数え方の元:

| 種類 | 数える元 |
|---|---|
| 累計ログイン日数 | 新設の `login_days`（2.10） |
| 累計入浴日数 | `bath_records` の `finished_at is not null` の入浴日の数 |
| ボス討伐数 | `battle_sessions` の勝利した記録のうち、ボスのステージの数（2.9） |
| 町の発展 | 町の進み具合（2.8。#204 の仕様待ち） |
| 初週のミッション（D-191-2） | 登録からの日数と上の数の組み合わせ。**1 回きり・期限で失うものはない**（GAME-10） |

- 「累計 n 日でコイン」は、段階ごとに別のミッションの行にする（例: 累計 3 日・7 日・14 日…。段階と量は仮）
- **確認中**: 連続日数のミッションを入れるか。入れる場合も、途切れたときに何かを失う作りにはしない（GAME-10）。
  D-191-2 は「連続日数などの条件は作らない」と決めているので、入れるなら決定の変更として記録が要る
- 繰り返すミッション（毎日・毎週）は今は作らない。作る場合は `mission_claims` の主キーに期間を足す

### 2.4 ガチャ（10 連・★3 段階・天井・品目）

> 注記（2026-12-29・D-323-4）: ガチャの品目は、部屋の装飾（主力）・お湯わらしの着せ替えとアクセサリー（サブ）・レア枠のお湯わらし（少量）に変わった。無料 10 連はレア装飾を 1 つ確定にする。被ったときはコインか交換ポイントで返し、確定で交換できる道を作る。下の案の「品目はお湯わらしと衣装だけ」の検査は古い。率・天井・交換ポイントの形は保留で、実装の Issue で設計し直す。

**変更点**:
1. 品目はお湯わらしと衣装だけ: `gacha_pool` に入れる前に `items.kind in ('pet', 'costume')` を検査する（トリガーか、表を作り直して検査付きの外部キーにする）
2. レア度を ★1〜★3 にする: `items.rarity_tier` の検査を `between 1 and 3` に変える（今は 1〜5）
3. 10 連（1 回の操作で 11 回の排出）: 操作の単位の表を足す

```sql
create table public.gacha_pulls (            -- 1 回の操作（単発 or 10 連）
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null,
  kind text not null check (kind in ('single', 'ten')),
  cost integer not null check (cost >= 0),    -- 事前登録特典の無料 10 連は 0
  source text not null,                       -- 'coins' / 'prereg_ticket' など
  pity_before integer not null,               -- 天井のカウント（操作の前）
  pity_after integer not null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
-- 既存の gacha_draws（1 回の排出）に pull_id を足し、10 連なら 11 行をぶら下げる。
-- 台帳の消費は操作ごとに 1 行（有償・無償に分かれるときは 2 行）
```

4. 天井（100 連）: 利用者ごとのカウントを持つ

```sql
create table public.gacha_pity (
  user_id uuid not null references auth.users (id) on delete cascade,
  banner_id text not null default 'standard',
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, banner_id)
);
```

- 抽選の関数の中（同じ lock・同じトランザクション）でカウントを進める。**確認中**:
  - 天井の意味（100 回目で ★3 が確定 / ★3 を選んで交換できる / 100 回でカウントが戻るか、★3 が出たら戻るか）
  - 10 連はカウントを 10 進めるか 11 進めるか
  - ガチャの種類（常設 1 つだけか、期間限定の入れ替えがあるか。`banner_id` を持つかどうか）
- 排出率の表示: `gacha_pool` は全員が読める（既存）。表示用の率は重みから計算する。
  **案**: 排出の表を変えたときの履歴（`gacha_pool_versions`: 版・有効になった日時・品目ごとの重み）を残す。
  既存の `gacha_draws` は当たったときの重みと合計を持つので、1 回ごとの確認はすでにできる
- 単体の ★3 は 1 体 0.5%（D-191-2）。★1・★2 の率は**確認中**
- 有償コインでガチャを引けるかは 2.1 の確認中の項目

### 2.5 お湯わらしの状態（凸・レベル）と重複

> 注記（2026-12-27・D-286-1〜3）: 下の案には、経験値の列、入浴の回数で進む「ゆのすけ」の凸、衣装が 1 体専用になったこと（だれの衣装か）が入っていない。衣装は ★2 で、重なったらかけら 5 個（D-244-3）。実装の Issue で設計し直す。

**案**: 「1 体ごとの状態の表」を新設し、全員共通のレベル（`pet_levels`）をやめる。

```sql
create table public.user_pets (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id text not null references public.items (id),   -- kind = 'pet' のものだけ（検査を付ける）
  limit_break smallint not null default 0 check (limit_break between 0 and 4),  -- 4 凸で完凸（同じもの 5 体）
  level integer not null default 1 check (level between 1 and 100),            -- 最大 Lv100【仮】
  first_acquired_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
```

- 所持品の表（`user_items`）は「入手の記録」として残す（ガチャ履歴・家具配置・衣装の装備が行を参照しているため、行を消さない）
- お湯わらしを入手したとき（`grant_item` の中）: `user_pets` になければ作る（凸 0）、あれば凸を 1 上げる（上限 4）
- **確認中**:
  - 完凸の後に同じお湯わらしが出たときの扱い（OPEN-4。例: コインやかけらに換える。換える量は仮）
  - 衣装が重なったときの扱い（衣装は ★3 だけの予定。凸があるか、何かに換えるか）
  - 凸の効果（能力が上がる / 最大レベルが上がる など）
  - 「お湯わらしによってレベルの上下が少しあってもいい」の意味（最大レベルがお湯わらしごとに違う / 能力の伸び方が違う）
- 固有能力: マスタに `pet_abilities`（item_id・能力の識別子・パラメータ【仮】）を足す。中身は**確認中**（属性の決定と合わせて）
- 休んだ日にレベル・凸が下がる仕組みは作らない（GAME-10）

### 2.6 お湯わらしの強化（レベル上げ）

> 注記（2026-12-29・D-323-3）: Lv50 までの強化はコインだけになり（素材は要らない）、凸・素材・素材のお店は MVP では凍結した。好感度（触れ合いと入浴で上がり、下げない。レベル上限を上げる）が加わった。好感度のテーブル・増減の記録（台帳）・RLS は、この案に入っていない。実装の Issue で設計する。

> 注記（2026-12-27・D-286-3）: 下の費用の式（1 段ごとにコイン）は古い。今は経験値で上がり、5 の倍数のレベルを超えるときだけコイン（合計 95,000）と、Lv10 からは素材が要る（GAME_DESIGN.md 3 章・7 章）。関数の形も、実装の Issue で設計し直す。
>
> 注記（2026-12-28・D-308-1・D-308-2）: 素材の名前は、A が湯の花、B が湯玉、C が湯の結晶に決まった。素材の所持と日替わりショップ（湯の結晶は水曜・土曜だけ）、プレイヤーレベル（お湯わらしのレベルとは別。入浴とバトルの経験値で上がる）は、この案に入っていない。実装の Issue で設計する。

- 関数 `level_up_pet(p_user_id, p_item_id, p_idempotency_key)`: lock → 現在のレベルを読む → 費用を計算 → 残高を確認 →
  台帳に消費（`reason = 'pet_level_up'`）→ レベルを 1 上げる。1 回の操作で複数レベル上げる場合も、1 トランザクションで行う
- 費用（仮・サーバーの設定値）: Lv t に上げる費用 = 500 + 100 × floor((t − 1) / 10)
  - Lv2〜10 は 500、Lv11〜20 は 600、…、Lv91〜100 は 1,400
  - 計算: Lv1 → Lv100 の合計は 9 × 500 + 10 × (600 + 700 + … + 1,400) = 4,500 + 90,000 = **94,500 コイン**（1 体あたり）。
    入浴だけ（1 日 1,000〜1,250）なら、1 体を最大にするのに約 76〜95 日分（ガチャに使わない場合）。バランスの判断は収支の試算の結果を待つ
- 強化の記録は台帳の行（理由・時刻・量）で足りる。どのお湯わらしを何レベルにしたかを残すなら、台帳に `ref_item_id`（参照先）列を足すか、
  `pet_level_ups`（user_id・item_id・from・to・ledger_id）を足す。**案**: 後者（あとで問い合わせに答えやすい）

### 2.7 家具・壁紙の購入とマイホーム

> 注記（2026-12-27・D-298-1）: 家具の値段は梅 500・竹 1,000・松 1,500【仮】（限定品は別）。同じ家具を買えるのは、グレードごとに、大きいもの 1 個・小さいもの 5 個まで。1 部屋に置けるのは、大きいもの 6 個・小さいもの 20 個まで（分け方は GAME_DESIGN.md 4 章）。下の案の値段と、「確認中」のうち「上限 5、6 個」の意味・2 個以上買えるかは、これで決まった。グレード・大小・買える数の上限は下の案に入っていないので、実装の Issue で設計し直す。有償コインを家具に使えるかは、確認中のまま。
>
> 注記（2026-12-28・D-308-2）: 竹の家具はプレイヤーレベル 5、松の家具は 15 から買える【仮】（梅ははじめから。限定の家具は制限しない）。下の案の `buy_item` には、レベルの確認が入っていない。
>
> 注記（2026-12-29・D-323-5）: MVP の部屋は、自由配置ではなく「決まった枠の差し替え」になった（背景 1・床または湯船 1・小物 数枠・相棒のアクセサリー 1 など。数は仮）。`home_furniture` の座標は消さずに残し、使わない（凍結）。枠の作りは実装の Issue で設計する。

```sql
-- 価格（マスタ。全員が読める）
alter table public.items add column price_coins integer check (price_coins is null or price_coins > 0);
-- 家具は 500 / 1,000 / 2,000【仮】。ガチャの品目には入れない

-- 購入の記録（本人だけ読める。書き込みはサーバー専用の関数だけ）
create table public.shop_purchases (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null,
  item_id text not null references public.items (id),
  price_coins integer not null check (price_coins > 0),   -- 買ったときの値段（あとで値段が変わっても残る）
  ledger_id bigint not null references public.coin_ledger (id),
  user_item_id bigint not null references public.user_items (id),
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
```

- 関数 `buy_item(p_user_id, p_item_id, p_idempotency_key)`: lock → 価格を読む（`kind in ('furniture','wallpaper')` だけ）→ 残高確認 →
  台帳に消費 → `grant_item(..., 'shop')` → 購入の記録。ガチャと同じ 1 トランザクション
- 壁紙: `items.kind` に `'wallpaper'` を足す。マイホームの設定の表を足す

```sql
create table public.home_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  wallpaper_user_item_id bigint,   -- null は初期の壁紙
  foreign key (user_id, wallpaper_user_item_id) references public.user_items (user_id, id) on delete set null
);
-- RLS は home_furniture と同じ形（本人だけ。所持していて kind = 'wallpaper' のときだけ書ける）
```

- 配置の上限: 今は 1 部屋 20 個（`home_slot_range()`）。**確認中**: 相談役の「上限 5、6 個」が 1 部屋に置ける数のことか。
  そうなら関数の値を 6 に変え、既存の配置が上限を超えていないかを移行の中で確かめる
- **確認中**: 同じ家具を 2 個以上買えるか（今の `user_items` は重複を許すので、作りとしてはどちらでもできる）
- **確認中**: 家具の購入に有償コインを使えるか（2.1）

### 2.8 町（箱庭）

#204（仕様化。PR #210 に案）の決定を待つ。形だけ先に示す。

- 配置: `town_placements`（user_id・区画またはマスの座標・所持品の識別子）。マイホームと同じく「本人が自由に置ける・所持品だけ置ける」作り（RLS で検査）
- 発展（ミッションの「町を発展させた」に使う）: **配置の数そのものを報酬の条件にすると、置いては外すだけで条件を満たせる**。
  **案**: 発展の度合いは、サーバーが確定する記録（入浴日数・町の区画の復興の記録）から決める。区画の復興は `town_restorations`
  （user_id・区画の識別子・復興した日時。1 区画 1 回）に、サーバーの関数で書く
- 温泉などの設置物は、家具と同じく「コインで買って置く」か、「復興の報酬で手に入る」か。**確認中**

### 2.9 バトル（Gate 3 に入れる）

> 注記（2026-12-29・D-323-2）: バトルとダンジョンは凍結した（消さない・進めない・見せない）。下の案は、解凍したときのために残す。

**原則**: 勝敗と報酬はサーバーで決める（禁止事項 9: クライアントだけでコインを確定しない）。

**案**（実装の Issue で比べて決める）:

| 方式 | 中身 | 利点 | 欠点 |
|---|---|---|---|
| A. サーバーで再計算（推奨） | 戦闘の計算を、Web とアプリで共有する決まった手順のコード（乱数の種を固定）にする。開始時にサーバーが種と編成を記録し、終了時にアプリが「どのスキルをいつ押したか」を送る。サーバーが同じ計算をして勝敗を決める | 偽れない | 計算をサーバーとアプリで完全に一致させる必要がある |
| B. 申告＋上限 | アプリが勝敗を送り、サーバーは 1 日の回数・報酬の上限だけ守る | 作りが簡単 | 改造したアプリなら毎日上限まで取れる |

```sql
create table public.battle_sessions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  stage_id text not null references public.battle_stages (id),
  seed bigint not null,                 -- サーバーが決める
  party jsonb not null,                 -- 開始時の編成（お湯わらし・レベル・凸の写し）
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  result text check (result in ('win', 'lose', 'abandoned')),
  ledger_id bigint references public.coin_ledger (id),   -- 報酬（あれば）
  check ((finished_at is null) = (result is null))
);
create table public.stage_clears (       -- 初回クリアの記録（初回報酬は 1 回だけ）
  user_id uuid not null references auth.users (id) on delete cascade,
  stage_id text not null references public.battle_stages (id),
  first_cleared_at timestamptz not null default now(),
  primary key (user_id, stage_id)
);
-- battle_stages（マスタ）: ステージ・ボスかどうか・初回報酬・通常報酬【仮】
```

- 報酬は「少し」（相談役）。**確認中**: 1 日のバトル報酬の上限、初回クリアの報酬と繰り返しの報酬の量
- 入浴の基本報酬は勝敗に左右されない（BATTLE-3）。バトルの記録は入浴のコインに触れない
- 計測（BATTLE-5）: `battle_sessions.started_at` と入浴予定時刻・入浴開始の時刻を比べれば、「予定の直前にバトルしていたか」を後から数えられる。指標そのものは後日（相談役の回答）

### 2.10 ログイン日（累計ログイン日数のため）

```sql
create table public.login_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  local_date date not null,             -- 利用者の時間帯での日付
  primary key (user_id, local_date)
);
```

- アプリの起動時にサーバーの関数 `touch_login_day(p_time_zone)` を呼び、その日の行を 1 つだけ作る（2 回目以降は何もしない）
- 保存するのは日付だけ（時刻・端末・場所は残さない）。**新しく集めるデータ**なので、DATA_HANDLING.md への追記とプライバシーポリシーの更新が要る
- 時間帯は入浴予定の時間帯（`bath_plans.time_zone`）があればそれを使う（入浴日の数え方とそろえる）

### 2.11 事前登録特典（メールとアカウントの紐づけ）

**先に解決が要る食い違い**:
- プライバシーポリシー（`/privacy`）に「事前登録は、アプリのアカウント作成とは別の手続きです」とある
- `app_profiles` のマイグレーションの方針に「事前登録（waitlist スキーマ）とは結び付けない（同意の範囲が違うため）」とある
- 事前登録のデータの保持期間（D-013）は「公開のお知らせ送信後 6 か月 または 登録から 2 年の早い方」。受け取りの期限をこの中に収める必要がある

**案**（ポリシーの更新と同意の確認の後）:

```sql
create table public.prereg_claims (
  waitlist_signup_id bigint primary key,   -- 事前登録の行の識別子（メールアドレスは写さない）
  user_id uuid unique references auth.users (id) on delete set null,   -- 削除の扱いは 5 章の確認中
  claimed_at timestamptz not null default now(),
  pull_id bigint references public.gacha_pulls (id) on delete set null, -- 無料 10 連
  user_item_id bigint references public.user_items (id) on delete set null -- あさひぎつね
);
```

- 流れ: アプリでログイン（メールの 6 桁コードで本人のメールと確認済み）→ サーバー専用の関数が `auth.users.email` を正規化し、
  `waitlist.signups` の確認済みの行を探す → 見つかれば 1 回だけ、無料 10 連（`cost = 0`・`source = 'prereg_ticket'`）とあさひぎつねを付与し、受け取りの記録を書く
- 照合はサーバーの中だけで行い、メールアドレスを `public` スキーマに写さない。`waitlist` スキーマは Data API に出さないまま
- 相談役の回答で「人数のおまけはなし」→ 人数に応じた付与の仕組みは作らない（LP の記載の変更は Gate 0 側の作業）
- **確認中**:
  - 配信を停止した人・メール未確認の人も受け取れるか
  - 受け取りの期限
  - 無料 10 連を「その場で 10 連を引く」か「10 連の券として持たせる」か（券なら `user_tickets` の表が要る）

### 2.12 有償の購入・月額パス（Gate 5。台帳の形だけ今決める）

実装は Gate 5（課金は未承認）。今決めるのは「後から入れられる形」だけ。

```sql
create table public.store_purchases (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null,   -- 削除の扱いは 5 章の確認中
  platform text not null check (platform in ('ios', 'android')),
  product_id text not null,
  store_transaction_id text not null unique,   -- ストアの取引の識別子（二重付与の防止）
  purchased_at timestamptz not null,
  price_jpy integer,                           -- 支払った額（ストアの報告から）
  coins_granted integer,                       -- 付与した有償コイン
  status text not null check (status in ('granted', 'refunded', 'revoked')),
  refunded_at timestamptz,
  verified_at timestamptz not null             -- サーバーでストアに確かめた時刻
);
create table public.subscriptions (            -- 月額パス
  user_id uuid primary key references auth.users (id) on delete cascade,
  platform text not null,
  product_id text not null,
  status text not null,
  current_period_end timestamptz not null,
  updated_at timestamptz not null default now()
);
```

- 購入の確認はサーバーでストアに問い合わせて行う（アプリの申告だけで付与しない）
- 返金されたら、台帳に取り消しの行（`reason = 'refund'`・`currency = 'paid'`）を書く。残高が足りない場合の扱いは**確認中**
- 月額パスの「コインが増える」の形（毎日もらえる / 入浴の報酬が増える）は**確認中**。入浴の報酬が増える形なら、`bath_finish` の付与量の計算でパスの状態を読む

---

## 3. データ一覧（DATA_HANDLING.md 2 章の形式）

「本人のみ」は RLS で本人の行だけ読めること。「書き込みは関数」は、直接の INSERT・UPDATE を許さず、サーバー専用の関数（`service_role` だけ実行できる）だけが書けること。

| データ | 保存場所 | 誰が読み書きできるか | 保持期間 | アカウント削除時 | 区分 |
|---|---|---|---|---|---|
| コイン台帳（量・理由・**有償/無償の別**・操作番号・冪等キー・時刻） | `public.coin_ledger`（列を追加） | 読む: 本人のみ。書く: 関数 | アカウント存続中 | 一緒に消える。**有償の行は確認中**（5 章） | 仮 |
| 入浴の撮影ボーナス（台帳の行。写真の判定結果は `bath_records.photo_check_*`） | `coin_ledger`・`bath_records` | 読む: 本人のみ。書く: 関数（`record_photo_check`） | 入浴の記録と同じ | 一緒に消える | 仮 |
| ミッションのマスタ（種類・目標・報酬） | `public.missions` | 読む: ログインした全員。書く: マイグレーションだけ | 運用中 | 個人データなし | 仮 |
| ミッションの受け取り記録（ミッション・台帳の行・時刻） | `public.mission_claims` | 読む: 本人のみ。書く: 関数 | アカウント存続中 | 一緒に消える | 仮 |
| ログイン日（日付だけ） | `public.login_days` | 読む: 本人のみ。書く: 関数（1 日 1 行） | アカウント存続中 | 一緒に消える | 仮・**新しく集めるデータ** |
| ガチャの操作（単発/10 連・消費・天井のカウントの前後・時刻） | `public.gacha_pulls` | 読む: 本人のみ。書く: 関数 | アカウント存続中 | 一緒に消える | 仮 |
| ガチャの排出（既存。操作への参照を追加） | `public.gacha_draws` | 同上 | 同上 | 同上 | 仮 |
| 天井のカウント | `public.gacha_pity` | 読む: 本人のみ。書く: 関数（抽選の中だけ） | アカウント存続中 | 一緒に消える | 仮 |
| 排出の表の履歴（版・有効になった日時・重み） | `public.gacha_pool_versions` | 読む: ログインした全員。書く: マイグレーションだけ | 運用中（排出率の説明のため残す） | 個人データなし | 案 |
| お湯わらしの状態（レベル・凸・初入手） | `public.user_pets` | 読む: 本人のみ。書く: 関数 | アカウント存続中 | 一緒に消える | 仮 |
| お湯わらしの強化の記録（どの子を何レベルから何レベルに・台帳の行） | `public.pet_level_ups` | 読む: 本人のみ。書く: 関数 | アカウント存続中 | 一緒に消える | 案 |
| 家具・壁紙の価格 | `public.items.price_coins` | 読む: ログインした全員。書く: マイグレーションだけ | 運用中 | 個人データなし | 仮 |
| 家具・壁紙の購入記録（品目・買ったときの値段・台帳と所持品の行・時刻） | `public.shop_purchases` | 読む: 本人のみ。書く: 関数 | アカウント存続中 | 一緒に消える | 仮 |
| マイホームの壁紙 | `public.home_settings` | 本人のみ読み書き（所持している壁紙だけ） | アカウント存続中 | 一緒に消える | 仮 |
| 町の配置・区画の復興 | `public.town_placements`・`public.town_restorations` | 配置: 本人のみ読み書き。復興: 読む本人のみ・書く関数 | アカウント存続中 | 一緒に消える | **#204 の仕様待ち** |
| バトルの記録（ステージ・乱数の種・編成の写し・勝敗・報酬の台帳の行・時刻） | `public.battle_sessions` | 読む: 本人のみ。書く: 関数 | **確認中**（例: 90 日【仮】。不正の調査とボス討伐数に使う。討伐数は別に数えて残す案も） | 一緒に消える | 仮 |
| ステージの初回クリア | `public.stage_clears` | 読む: 本人のみ。書く: 関数 | アカウント存続中 | 一緒に消える | 仮 |
| 事前登録特典の受け取り（事前登録の行の識別子・利用者・時刻・付与したもの） | `public.prereg_claims` | 読む: 本人のみ。書く: 関数 | **確認中**（二重受け取りの防止のため、削除後も識別子だけ残す案） | **確認中**（5 章） | 案・ポリシーの更新が先 |
| 有償の購入（ストアの取引の識別子・商品・額・付与した量・状態・返金） | `public.store_purchases` | 読む: 本人のみ。書く: 関数 | **確認中**（法令・会計で保存の義務があるかを調査中） | **確認中**（5 章） | Gate 5・案 |
| 月額パスの状態 | `public.subscriptions` | 読む: 本人のみ。書く: 関数 | 契約中と終了後の一定期間（**確認中**） | 一緒に消える（ストア側の契約は別。解約の案内が要る） | Gate 5・案 |

廃止の案: `public.pet_levels`（全員共通のレベル）→ `user_pets.level` に置き換える。

---

## 4. 改ざん防止と冪等性の要点

1. **利用者が書けるのは「見た目の配置」だけ**（マイホームの家具・壁紙・衣装の装備・町の配置）。どれも「所持しているものだけ」を RLS で検査する。
   コイン・所持品・レベル・凸・天井・ミッション・バトルの結果は、利用者が直接書けない
2. **量・価格・確率はアプリから受け取らない**。サーバーの設定値【仮】と DB のマスタから決める（既存の `awardBathFinishCoins`・`drawGacha` と同じ）
3. **1 つの操作は 1 トランザクション**: 「残高の確認 → 消費 → 付与 → 記録」を途中で止まらないようにまとめる（既存の `draw_gacha` と同じ）
4. **同じ利用者のコイン操作は直列**: すべての関数で `pg_advisory_xact_lock(hashtextextended('coin_ledger:' || user_id, 0))` を取る
5. **冪等キー**: アプリは操作ごとにランダムなキーを作って送る。同じキーの 2 回目は、何も変えずに最初の結果を返す。
   報酬は「1 回だけ」の条件を一意制約でも守る（入浴の記録・ミッション・初回クリア・事前登録の行）
6. **残高が負にならない**: 消費の関数で種類ごとの残高を確かめる
7. **アプリの申告に頼る部分を明記する**: 写真の判定（端末内）と、バトルの方式 B を選んだ場合の勝敗。どちらも 1 日の上限で被害を抑える
8. **テスト**: 新しい表ごとに RLS テスト（本人可・他人不可・未ログイン不可）、関数ごとに二重実行・同時実行・残高不足・上限のテスト（`tests/db/`）

---

## 5. アカウント削除（H2）

### 5.1 今の作り

- すべての利用者のデータは `auth.users` からの `on delete cascade` で、アカウントを消すと一緒に消える（`tests/db/home-layout.test.ts` などで確認済み）
- 事前登録（`waitlist` スキーマ）はアプリのアカウントと別。消し方も別（配信停止・削除のリンク）
- **アプリの中からアカウントを消す画面・処理はまだない**。ストアの要件（OPEN-8。アプリ内からの削除）への対応が要る（要件の中身は法令・ストアの調査を待つ）

### 5.2 案: 削除の流れ

1. アプリの設定画面に「アカウントを削除」を置く。消えるもの（コイン・お湯わらし・家具・記録）と、取り消せないことを表示する
2. もう一度確かめる（6 桁コードの再入力など。**確認中**）
3. サーバーが `service_role` で Supabase Auth の利用者を削除する → cascade で全部消える
4. 月額パスを契約中なら、「ストアの契約は別に解約が要る」と案内する（アカウント削除では止まらない）

### 5.3 消すと困る可能性があるもの（確認中）

| データ | 困ること | 案 |
|---|---|---|
| 有償の購入記録・有償コインの台帳の行 | 返金の問い合わせ、会計・法令で一定期間の保存が要る可能性（**法令の調査の結果を待つ**） | 利用者の識別子を外して（`user_id = null`）取引の識別子と額だけ残す。保存期間を決めて消す |
| 事前登録特典の受け取り | 削除して作り直すと、同じメールでもう一度受け取れてしまう | `prereg_claims` の行を `user_id = null` で残す（事前登録の行の識別子だけ。メールは持たない）。事前登録の保持期間が過ぎたら消す |
| 入浴の遅延の分析（製品の目的の測定） | 消すと全体の数字が変わる | 個人に戻せない集計値（日ごとの件数・平均など）だけを別に残すか。**確認中**（DATA_HANDLING の目的の範囲・プライバシーポリシーへの記載が要る） |
| Supabase のバックアップ | 削除後もバックアップの保存期間は残る | 保存期間をプラン（Pro）の設定で確かめ、プライバシーポリシーに書く。**確認中** |

---

## 6. 既存の実装・文書との食い違い

| # | 食い違い | 場所 | 直し方の案 |
|---|---|---|---|
| 1 | 入浴の報酬が 10（決定は 1,000） | `src/lib/game/coins.ts` の `COIN_REWARD_BATH_FINISH`、GAME_DESIGN.md 2 章 | 設定値を 1,000 に。テストの期待値を直す |
| 2 | ガチャ 1 回が 30（決定は 1,000、10 連 10,000 で 11 回） | `src/lib/game/gacha.ts` の `GACHA_COST_COINS`、GAME_DESIGN.md | 設定値を変え、10 連の関数を足す |
| 3 | 全員共通のレベル（決定は お湯わらしごと） | `pet_levels`・`ensure_pet_level`、GAME-1（確定）、GAME_DESIGN.md 3 章、`src/lib/game/items.ts` の `PET_LEVEL_*` | `user_pets` に置き換え。GAME-1 の変更を DECISIONS.md に記録。`pet_levels` のテストを直す（消す場合は `approved:test-removal`） |
| 4 | 家具がガチャの品目に入りうる（決定は お湯わらしと衣装だけ） | `gacha_pool`（種別の検査がない）、`items` の初期データに家具 4 つ、GAME_DESIGN.md 3.2 | 排出の表に種別の検査を足す。家具は購入へ |
| 5 | レア度の枠が 1〜5（決定は ★1〜★3） | `items.rarity_tier`・`RARITY_TIER_MAX = 5`、初期データの tier 4 | 1〜3 に。初期データを直す |
| 6 | 排出率 N60/R30/SR9/SSR1（決定は ★3 段階・★3 は 1 体 0.5%） | GAME_DESIGN.md 2 章・GAME-8 | 文書の更新（★1・★2 の率は確認中） |
| 7 | 1 日の上限 10 枚 | GAME_DESIGN.md 2 章・GAME-8 | 1,000 に（入浴分。ミッション・バトルは外） |
| 8 | 撮影の扱い（前後 2 回・必須） | PHOTO-1・PHOTO-2・OPEN-1、`coin_ledger` の注記「写真の結果は読まない」 | D-191-1 の反映。撮影ボーナスの付与を足す |
| 9 | 有償コインを作らない前提 | `free_gacha` の注記「有料のコインは作らない（PAY-4）」 | 台帳に種類の列を足す。ガチャで使えるかは確認中（PAY-4） |
| 10 | 事前登録とアプリを結び付けない | `app_profiles` の注記、`/privacy` の「別の手続き」 | ポリシーの更新・同意の確認の後に、受け取りの仕組みを作る |
| 11 | 1 部屋の配置上限 20 | `home_slot_range()`、GAME_DESIGN.md 4 章 | 確認中（5〜6 個の意味） |
| 12 | バトルは Gate 4・MVP 後 | PRODUCT_REQUIREMENTS.md 3.4.1・3.6、GAME_DESIGN.md 7 章 | Gate 3 へ移す決定の記録 |
| 13 | ガチャの履歴の行が所持品の行を参照（`on delete` なし） | `gacha_draws.user_item_id` | 所持品の行を個別に消すと履歴が邪魔をする。**凸で所持品の行を消す作りにしない**（`user_pets` で数える）ことで避ける |
| 14 | 開発中のアプリ画面（Codex の Draft PR #195・#197・#198・#202）が旧い数値・共通レベルを前提にしている可能性 | `mobile/` | 未確認。PR を読んで確かめる（他の担当の PR は変更しない） |

---

## 7. Issue の分け方の案（1 PR = 1 Issue）

前提: 先に DECISIONS.md に今回の決定を記録し、相談役の承認を受ける。各 Issue に `status:approved` が付いてから着手する。
数字は着手の順。→ は「前の Issue に依存する」。

| 順 | Issue（案） | 中身 | 依存 |
|---|---|---|---|
| 0 | 文書の反映 | GAME_DESIGN.md・PRODUCT_REQUIREMENTS.md・DATA_HANDLING.md に決定を反映（コードなし） | 決定の承認 |
| 1 | コインの設定値の更新 | 入浴 1,000・ガチャ 1,000 の設定値とテスト（DB は変えない） | 0 |
| 2 | 有償・無償の区別（台帳） | `coin_ledger.currency`・`operation_id`、種類ごとの残高、消費の関数の共通化 | 0（有償コインの使い道の回答） |
| 3 | 撮影ボーナス | `record_photo_check`・`photo_bonus` の付与（1 日 1 回） | 1 |
| 4 | お湯わらしの状態と凸 | `user_pets`、`grant_item` の変更、`pet_levels` の廃止 | 0（レベルの意味の回答） |
| 5 | お湯わらしの強化 | `level_up_pet`・`pet_level_ups`・費用の設定値 | 2・4 |
| 6 | ガチャの品目・★3 段階・10 連 | 種別の検査、レア度 1〜3、`gacha_pulls`、10 連の関数 | 2・4 |
| 7 | 天井 | `gacha_pity`、抽選の関数の中のカウント | 6（天井の意味の回答） |
| 8 | 排出率の表示 | 排出の表の履歴、アプリ内の表示用の読み取り | 6 |
| 9 | 家具・壁紙の購入 | `price_coins`・`shop_purchases`・`buy_item`・`home_settings`（壁紙） | 2 |
| 10 | 配置の上限の変更 | `home_slot_range()` の値と既存データの確認 | 0（5〜6 個の意味の回答） |
| 11 | ログイン日 | `login_days`・`touch_login_day` | 0（DATA_HANDLING の追記・ポリシー） |
| 12 | ミッション | `missions`・`mission_claims`・`claim_mission` | 2・11（ボス・町の分はそれぞれの後に足す） |
| 13 | バトルの記録と報酬 | `battle_stages`・`battle_sessions`・`stage_clears`、方式 A/B の選択 | 2・4（方式の決定） |
| 14 | 町の配置と復興 | `town_placements`・`town_restorations` | #204 の仕様の承認 |
| 15 | 事前登録特典の受け取り | `prereg_claims`・照合の関数 | プライバシーポリシーの更新・同意の確認 |
| 16 | アカウント削除（アプリ内） | 削除の画面・サーバーの処理・削除後に残すものの扱い | 法令・ストアの調査、5.3 の回答 |
| 17 | 有償の購入・月額パス | `store_purchases`・`subscriptions`・ストアへの確認 | Gate 5（課金の承認） |

DB の変更（マイグレーション）はローカルとテストまで。**Supabase の本番・リモートへの適用は、相談役の承認を得てから**（CLAUDE.md 2 章）。

---

## 8. 相談役に確かめたいこと（確認中の一覧）

1. 有償コインをガチャに使えるか（使えると PAY-4「有料ガチャは MVP で作らない」の変更になる）。家具・強化には使えるか
2. 無償と有償のどちらから先に使うか
3. 月額パスの「コインが増える」の形（毎日もらう / 入浴の報酬が増える）と、そのコインを有償・無償のどちらとして扱うか
4. 天井の意味（100 回目で ★3 確定 / ★3 を選んで交換）、10 連のカウント（10 か 11）、ガチャの種類（常設だけか）
5. ★1・★2 の排出率
6. 完凸の後に重なったお湯わらし・衣装の扱い（OPEN-4）、凸の効果
7. 「お湯わらしによってレベルの上下がある」の意味（最大レベルが違う / 伸び方が違う）
8. 「上限 5、6 個」は 1 部屋に置ける家具の数か
9. 同じ家具を 2 個以上買えるか
10. 連続日数のミッションを入れるか（D-191-2「連続日数の条件は作らない」の変更になる）
11. バトルの勝敗の決め方（A: サーバーで再計算 / B: 申告＋上限）と、1 日のバトル報酬の上限
12. 写真のボーナスは改造したアプリなら毎日取れる（1 日 250 まで）。これを受け入れるか
13. 事前登録特典: プライバシーポリシーを変えて照合してよいか、配信停止した人も対象か、受け取りの期限、10 連は即時か券か
14. アカウント削除後に残すもの（有償の購入記録・特典の受け取り・匿名の集計）と、削除前の確認の方法
15. バトルの記録の保持期間
