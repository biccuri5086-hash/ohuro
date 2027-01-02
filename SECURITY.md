# SECURITY.md — セキュリティ方針

## 1. 脆弱性の報告

公開リポジトリです。脆弱性を見つけた場合は Issue に詳細を書かず、GitHub の
「Security → Report a vulnerability」（Private vulnerability reporting。有効化は所有者が行う）から報告してください。

## 2. 守るべき資産と脅威

| 資産 | 主な脅威 | 対策 |
|---|---|---|
| 入浴前後の撮影画像 | 外部送信・サーバー保存・端末内の残存 | 端末内処理のみ。外部AI APIの参照を CI で禁止。保存・消去は DATA_HANDLING.md |
| 入浴履歴・遅延データ | 他ユーザーからの閲覧 | RLS（本人のみ）。RLS テスト必須 |
| コイン・アイテム | クライアント改ざん、二重付与、競合、リプレイ | サーバー側確定・冪等キー・トランザクション・残高の非負制約 |
| ガチャ抽選 | クライアント抽選・結果の改ざん・排出率の不正 | サーバー側抽選（暗号論的乱数）、結果と排出率の記録 |
| 秘密情報 | コミット・ログ出力・クライアント露出 | secret-scan、`.env` 読取禁止、`NEXT_PUBLIC_` への service_role 禁止 |
| CI / ハーネス | 権限拡大、監査ゲートの偽装、外部入力の指示化 | 最小権限、PR コードを書き込みトークンで実行しない、ハーネス変更の承認ラベル |

## 3. 認証・認可・RLS の規則

- public スキーマの全テーブルで RLS を有効化する（`migration-check` が静的に検査）。
- RLS の無効化・`service_role` による回避で問題を解決しない（絶対禁止事項6）。
- 新しいテーブル・ポリシーには「本人は可能 / 他人は不可 / 未ログインは不可」の RLS テストを書く（TEST_PLAN.md）。
- `SECURITY DEFINER` 関数は `search_path` を固定し、内部で `auth.uid()` を検証する。
- コイン・ガチャ関連テーブルにはクライアントからの直接 INSERT/UPDATE 権限を与えない。

### 3.1 アプリのログイン（Issue #137・#118・D-037・D-038）

- ログインは Supabase Auth の**メールに届く 6 桁のコード**（パスワードなし）。パスワードは保管しない。コードは 1 回限り・期限つき（期限と送信回数の上限は Supabase の設定。下記）。
- アプリ（`mobile/`）に入れてよいのは、公開してよい Supabase の URL と anon（publishable）キーだけ（`EXPO_PUBLIC_*`。アプリに埋め込まれ、誰でも取り出せる前提）。
  service_role・secret キーらしい値は使わない（`readAppAuthEnv`）。`mobile/` に秘密の鍵や DB の接続文字列がないことをテストで確かめる（`tests/mobile/auth.test.ts`）。
- データの読み書きは anon キー＋利用者の JWT で行い、RLS で本人の行だけに絞る。プロフィールは表示名だけを更新できる（列の権限）。
- ログイン状態は端末の安全な保存場所（Keychain・Keystore。この端末のロック解除中だけ読める・バックアップで移らない）に置く。ログアウトでこの端末の分を消す。
- メールアドレスは Supabase Auth（`auth.users`）にだけ置く。ゲームのデータは `user_id` だけで結び付ける。事前登録（`waitlist` スキーマ）とは結び付けない。
- 「そのメールアドレスにアカウントがあるか」を画面に出さない。Supabase のエラーの中身を画面に出さない（`loginErrorMessage`）。
- 所有者が Supabase で行う設定（公開前。いずれも所有者の承認が必要）:
  - ログインのメールの文面に、リンクではなくコード（`{{ .Token }}`）を入れる。**Magic Link と Confirm sign up の両方のテンプレート**を変える（初めてのメールアドレスには Confirm sign up が使われるため。片方だけだと初回ログインができない）
  - コードの有効期限・送信回数の上限（Auth の Rate Limits）を確認する
  - ログインのメールを、事前登録と同じ送信サービス（独自 SMTP）から送る（Supabase 既定の送信は数が少ない）
  - 管理者のアカウント（Supabase・Expo・Apple・Google・GitHub）で 2 段階認証を有効にする
- 未実装（別の Issue）: 退会（アカウントとデータの削除。App Store の審査で求められる）、プライバシーポリシーへのアプリ利用者のデータの追記

### 3.2 入浴の予定と記録（Issue #138・#119・D-037）

- テーブル `public.bath_plans`（予定時刻）・`public.bath_records`（入浴の記録）は RLS で本人だけが読める。
  利用者に与える権限は読み取りと予定の削除だけで、記録への直接の INSERT・UPDATE・DELETE は与えない。
- 書き込みは `SECURITY DEFINER` の関数（`set_bath_plan`・`record_bath_start`・`record_bath_photo_check`・`record_bath_finish`）だけを通す。
  関数は `search_path` を固定し、`auth.uid()` の本人の行だけを扱う。anon には実行権限を与えない。
- アプリ（`mobile/`）は anon キー＋利用者の JWT でこれらの関数を呼ぶ（Next.js のサーバーを通さない）。
- 開始・完了の時刻は DB の `now()` で決める。アプリから送るのは時間帯の名前だけで、DB で IANA 名か確かめる（端末の時計を信用しない）。
  「入浴中」かどうかの表示（完了ボタンを出すか）だけは端末の時計を使うが、完了を記録できるかは DB が決める。
- 同じ入浴日の開始は 1 件だけ【仮】。二度押しても開始時刻は変わらない。完了は 1 回だけ記録できる。
- 入浴日は、DB が決めた開始時刻を日本時間の朝 4 時で区切った日付【仮】（D-263-3）。区切りは DB の関数 `bath_day` の 1 か所で決め、利用者には実行権限を与えない。
  端末の時間帯や入浴予定を変えても、同じ時刻に入浴日の違う記録は作れない（Issue #264）。この修正より前の記録の入浴日は、以前の決め方のまま残る。
- 写真チェックの結果の列（`photo_check_*`）は自己申告と分け、利用者は直接書き込めない。書けるのは関数 `record_bath_photo_check` だけで、
  本人の、まだ完了していない記録に「通った」ことと判定に使ったモデルの版を残す（Issue #284）。写真・画素・点数・コインの量は受け取らない。
  判定は端末の中なので、改造したアプリが「通った」と偽ることは防げない。得られるのは 1 日 1 回の撮影ボーナスまでで、受け入れると決めている（D-231-1）。
- 完了を記録すると、同じトランザクションで入浴のコイン（Issue #271。3.4）と、編成の子の経験値・ゆのすけの凸（Issue #288。3.6）が付く。どれかに失敗したら完了の記録も残らず、やり直せる。
  入浴のコインと経験値の量は遅延時間・予定・写真チェックの結果で変わらない（先延ばしで得をしない）。写真チェックに通っていれば、撮影ボーナスが別の行で付く（Issue #284）。
- 完了は自己申告なので、開始してすぐ完了を押してもコインと経験値は付く（最短の時間を置くかは未定。Issue #271 の保留）。付くのは 1 日 1 回分まで。

### 3.3 アイテム・所持品・ペットの共通育成レベル（Issue #163 の承認）

- テーブル `public.items`（マスタ）・`public.user_items`（所持品）・`public.pet_levels`（共通育成レベル）は RLS を有効にして強制する。
  利用者に与える権限は読み取りだけ。マスタはログインした全員、所持品とレベルは本人だけが読める。anon には何も与えない。
- 所持品とレベルの書き込みは、サーバー専用の関数（`grant_item`・`ensure_pet_level`。`SECURITY DEFINER`・`search_path` 固定）だけで、
  実行権限は `service_role` だけに与える。利用者（authenticated）・anon は呼べない。クライアントだけで所持品・レベルを作れない（禁止事項 9・10 の土台）。
- 例外として、登録のときの「ゆのすけ」だけは、DB のトリガー（`grant_starter_pet`）が付ける（3.6）。
- 利用者が呼べる家具の購入の関数（`purchase_furniture`。3.7）は、コインを減らしたときだけ、中で `grant_item` を呼ぶ。
- `pet_levels`・`ensure_pet_level` は今後使わない（Issue #288。レベルはお湯わらしごと。3.6）。表と関数は残している。
- `service_role` のキーは Next.js のサーバー側だけに置き、アプリ（`mobile/`）には入れない。呼び出す処理（コイン #162・ガチャ #164）は別 Issue。

### 3.4 コイン台帳（Issue #162 の承認）

- テーブル `public.coin_ledger` は RLS を有効にして強制する。利用者に与える権限は読み取りだけで、本人の行だけが読める。anon には何も与えない。
- 台帳への消費の行は、ガチャ（`pull_gacha`。3.5）・節目（`break_pet_milestone`。3.6）・家具の購入（`purchase_furniture`。3.7）・素材の購入（`purchase_material`。3.8）の関数だけが作る。
- 台帳への付与の行は、サーバー専用の関数 `award_coins`（`SECURITY DEFINER`・`search_path` 固定）だけが作る。実行権限は `service_role` だけで、利用者・anon は呼べない（禁止事項 9）。
- 入浴のコインは、サーバー専用の関数 `award_bath_finish_coins` が `award_coins` を呼んで付ける（Issue #271）。実行権限は `service_role` だけ。
  利用者が呼べる `record_bath_finish` は、本人の記録を完了にしたときだけ、この関数を中で呼ぶ。サーバーからの付与（`src/server/game/coins.ts`。`import "server-only"`）も同じ関数を通る。
  量は DB の関数 `bath_finish_coin_amount`【仮】の 1 か所で決め、アプリからもサーバーのコードからも受け取らない。この関数も利用者・anon は呼べない。
- 二重付与の防止: (user_id, idempotency_key) と (bath_record_id, reason) に一意制約をつけ（同じ入浴の記録に、理由の違う付与は 1 行ずつ持てる）、同じ利用者の付与は advisory lock で直列にする。
  入浴のコインの冪等キーは日付ごと（`bath_finish:<bath_day(started_at) の日付>`）で、同じ日に記録が 2 件あっても 1 回分だけ付く。
- 入浴の記録に由来する付与は、本人の記録で、完了の自己申告（`finished_at`）があるものだけ。入浴のコインは写真チェックの結果に関係なく付く（D-231-1）。
- 撮影ボーナス（250【仮】）は、`record_bath_finish` が入浴のコインを付けた記録に、写真チェックに通った印があるときだけ付ける（Issue #284）。
  量は DB の関数 `bath_photo_bonus_coin_reward` で決め、冪等キーは日付ごと（`photo_bonus:<日付>`）で、入浴のコインと同じく 1 日 1 回まで。
- `service_role` のキーは Next.js のサーバー側だけに置き、アプリ（`mobile/`）には入れない。入浴の完了での付与は DB の中で行うので、このキーを使わない。

### 3.5 無料ガチャ（Issue #164・#382 の承認）

- テーブル `public.gacha_pool`（排出の表）・`gacha_pulls`（操作）・`gacha_pull_items`（出た品目）・`gacha_exchanges`（交換）・`gacha_pity_claims`（天井の受け取り）と、以前の `gacha_draws`（今後は書かない）は RLS を有効にして強制する。利用者に与える権限は読み取りだけ。記録は本人の行だけが読める。排出の表はログインした全員が読める（排出率を隠さない）。anon には何も与えない。
- 抽選（`pull_gacha`）・交換（`exchange_gacha_item`）・天井（`claim_gacha_pity`）・状態（`gacha_status`）はサーバー専用の関数（`SECURITY DEFINER`・`search_path` 固定）で、実行権限は `service_role` だけ。利用者・anon は直接呼べない（禁止事項 10。アプリは下の呼び口を使う）。乱数も DB の中（`gen_random_uuid`）で作る。クライアントから受け取るのは、回数（1 か 10）・選んだ品目・冪等キーだけで、費用・率・結果は DB が決める（費用は `gacha_settings`）。利用者の ID は、サーバー（`src/server/game/gacha.ts`。`import "server-only"`）が認証から決めて渡す。
- コインの消費・所持品の付与・かけら・記録は 1 つのトランザクションで行い、途中で失敗したらすべて巻き戻る。台帳と同じ advisory lock の中で残高・かけら・天井の回数を確かめるので、同時に呼んでも負にならず、二重に受け取れない。同じ冪等キーの再送は何も変えず、最初の結果を返す。
- かけらの残高と天井の回数は列に持たず、記録の合計・件数から求める。
- 排出の表の書き換えは、利用者・サーバーのアプリのどちらからもできない（マイグレーションだけ）。率は D-380-1・D-384-1・D-392-1（仮）。
- 有料ガチャは実装しない（PAY-4 未承認）。
- アプリ（Issue #398）は、ログインした利用者の JWT で、呼び口の関数 `pull_my_gacha`・`exchange_my_gacha_item`・`claim_my_gacha_pity`・`my_gacha_status`（`SECURITY DEFINER`・`search_path` 固定。実行権限は `authenticated` だけで、anon には与えない）を呼ぶ。利用者は `auth.uid()` で決め、利用者の ID・費用・結果は受け取らない。中では上の `service_role` だけの関数をそのまま呼ぶので、抽選はサーバー（DB）で行う。
- `service_role` のキーは Next.js のサーバー側だけに置き、アプリ（`mobile/`）には入れない。

### 3.6 お湯わらしの育成・編成（Issue #288・D-286-1・D-286-3）

- テーブル `public.user_pets`（お湯わらしごとの経験値・レベル・節目・凸）・`public.user_pet_party`（選んだ編成）・`public.pet_exp_ledger`（経験値の履歴）は RLS を有効にして強制する。
  利用者に与える権限は読み取りだけで、本人の行だけが読める。anon には何も与えない。
- 利用者（authenticated）が呼べる関数は `my_pet_party`（編成を読む）・`set_pet_party`（編成を選ぶ）・`break_pet_milestone`（節目をコインと素材で超える）の 3 つだけ。
  `SECURITY DEFINER`・`search_path` 固定で、`auth.uid()` の本人の行だけを扱う。経験値・レベル・費用は受け取らず、DB の設定（`pet_growth_settings`・`pet_milestones`・`pet_milestone_materials`【仮】）から決める。付与・凸・設定の関数は、利用者・anon は呼べない。
- 入浴の経験値は `record_bath_finish` の中でだけ付く。冪等キーは入浴のコインと同じく日付ごとで、(user_id, idempotency_key) の一意制約により 1 日 1 回分まで。同じ日の 2 件目の前に編成を替えても増えない。
- 節目の消費は、台帳と同じ advisory lock の中で残高を確かめて行う。冪等キーは子と節目から決めるので、同時・再送でも 1 回だけ減る。
  画面が見ていた節目のレベルも受け取り、実際の節目と違えば拒否する（経験値がたまった子で、再送が次の節目まで払わないようにするため。Issue #309）。コイン・素材の不足、届いていない節目、Lv100 は拒否し、何も変わらない。
- ゆのすけは 1 人 1 体までを一意インデックスで守る。登録のとき（`profiles` の作成のトリガー）に渡し、登録済みの人にはマイグレーションで渡す。

### 3.7 家具の購入と、部屋に置ける数（Issue #300）

- 家具の設定のテーブル `public.furniture_grades`（グレードと値段）・`public.furniture_sizes`（大小ごとの買える数と枠）・`public.furniture_kinds`（種類と大小）・`public.furniture_items`（品目と、売っているか）と、
  それらをつないだビュー `public.furniture_catalog`（`security_invoker`）は、ログインした全員が読めるだけ。書き込みはマイグレーションだけ。
- 購入の履歴 `public.furniture_purchases` は、本人の行だけが読める。直接は書き込めない。どのテーブルも RLS を有効にして強制し、anon には何も与えない。
- 利用者が呼べる関数は `purchase_furniture`（`SECURITY DEFINER`・`search_path` 固定）だけ。受け取るのは品目と冪等キーだけで、値段・個数・利用者は受け取らず、DB の設定【仮】と `auth.uid()` から決める。
- 消費・所持品・履歴は 1 つのトランザクション。残高と買える数の確認は、台帳と同じ advisory lock の中で行うので、同時に買っても残高は負にならず、買える数も超えない。
  同じ冪等キーの再送は最初の結果を返す。同じキーを別の品目に使うと拒否する。台帳には `furniture:` を頭に付けて記録し、ほかの用途のキーと重ならない。
- 配置（`public.home_furniture`）は、これまでどおり本人が RLS の下で直接書く。枠の番号を大小で分け（小さい 1〜20、大きい 21〜26）、トリガー `check_home_furniture_slot` が、追加と、枠・家具を変える更新で対応を確かめる。
  枠は主キーで 1 回しか使えないので、同時に書き込んでも大 6 個・小 20 個を超えない。
- グレードごとに必要なプレイヤーレベル（`furniture_grades.required_player_level`【仮】）があり、`purchase_furniture` が DB のレベル（3.8）で確かめる（Issue #309）。

### 3.7.1 部屋の枠の差し替え（Issue #395・D-392-1）

- 枠の一覧 `public.room_slots` と、品目と枠の種類の対応 `public.room_item_types` は、ログインした全員が読めるだけ。書き込みはマイグレーションだけ。
- 配置 `public.room_placements` は本人の行だけが読める。直接は書き込めない。3 つの表は RLS を有効にして強制し、anon には何も与えない。
- 利用者が呼べる関数は `place_room_item`・`remove_room_item`（`SECURITY DEFINER`・`search_path` 固定・`authenticated` だけ）。受け取るのは枠と品目だけで、利用者は `auth.uid()` で決める。枠に合わない品目、持っていない品目は拒否する。
- 配置は所持品の行を指し、(利用者, 所持品の行) の一意制約で、持っている数より多くは置けない。同じ利用者の操作は advisory lock で直列にする。

### 3.8 プレイヤーレベル・強化素材（Issue #309・#318）

- 本人の行だけが読めるテーブル: `public.player_exp_ledger`（プレイヤーの経験値の履歴）・`public.material_ledger`（素材の増減の履歴）・`public.user_materials`（持っている数）・`public.material_purchases`（購入の履歴）・`public.player_level_rewards`（レベルのごほうびの台帳）。
  ログインした全員が読める設定: `public.materials`・`public.material_shop_items`・`public.pet_milestones`・`public.pet_milestone_materials`。
  どれも RLS を有効にして強制し、利用者に与える権限は読み取りだけ。anon には何も与えない。
- 利用者が呼べる関数は `my_player_level`・`my_material_shop`（読むだけ）と `purchase_material` の 3 つ。`SECURITY DEFINER`・`search_path` 固定で、`auth.uid()` の本人だけを扱う。
  `purchase_material` が受け取るのは素材と冪等キーだけで、値段・個数・日付・曜日・レベルは DB が決める。時刻や利用者を受け取る内部の関数（`purchase_material_at` など）は、利用者・anon は呼べない。
- 1 日の上限・レベル・残高の確認は、台帳と同じ advisory lock の中で行う。同じ冪等キーの再送は最初の結果を返す。台帳には `material:`（コイン）・`shop:`（素材）を頭に付けて記録する。
- 持っている素材の数は `material_ledger` のトリガーだけが動かし、負になる行は CHECK 制約が拒否する（どの経路から書いても同じ）。
- プレイヤーの経験値は正の行だけで、`record_bath_finish` の中で、完了した入浴の日ごとに 1 行だけ付く。
- レベルのごほうび（コイン・湯の花。量は `player_level_reward`【仮】）は、`record_bath_finish` の中で `grant_player_level_rewards` が渡す（Issue #318・D-316-1）。
  利用者・anon はこの関数を呼べず、アプリはレベルも量も送らない。1 レベル 1 回は `player_level_rewards` の主キー（利用者・レベル）と台帳の冪等キー
  （`level_reward:<レベル>`）で守り、台帳と同じ advisory lock で直列にする。コインは `award_coins` を通し、理由 `level_reward` で、入浴のコインの 1 日の上限とは別。
  途中で失敗したら、完了の記録ごと巻き戻る。

### 3.9 入浴予定の通知（Issue #186）

- 端末内のローカル通知だけ。サーバーからの送信の権限も、通知トークンも無い。
- 利用者に求めるのは OS の通知の許可だけで、断ってもほかの機能は使える。ログアウトと利用者の切り替えで予約を取り消し、前の利用者の予定を引き継がない。通知オフ・ログアウトの取り消しは予定の読み取り（通信）の応答を待たず、先に待っていた同期の遅れた応答で予約し直さない（`src/lib/app/reminder-queue.ts`）。
- ログアウトとして扱うのは、利用者のログアウト操作と auth の `SIGNED_OUT`（更新トークンの失効を含む）だけ。session が null なだけでは取り消さないので、圏外でアクセストークンが切れたままの起動では、ログイン画面が出ていても前の予約（固定の文言）が残る。
  `SIGNED_OUT` の後の取り消しに失敗した場合やアプリが途中で終了した場合は、次のログインまで予約が残ることがある。

### 3.10 お湯わらしの好感度（なかよし度）（Issue #334・D-329-1）

- テーブル `public.pet_affection`（お湯わらしごとの累計の好感度）・`public.pet_affection_ledger`（増えた記録）・`public.user_bath_buddy`（選んだ「いっしょにお風呂に入る子」）は RLS を有効にして強制する。
  利用者に与える権限は読み取りだけで、本人の行だけが読める。anon には何も与えない。
- 利用者（authenticated）が呼べる関数は `my_pet_affection`（お湯わらしごとの段階と、今日その子をあと何回なでられるかを返す。好感度の値は返さない）・`my_affection_status`（いっしょにお風呂に入る子と、選んだかどうか）・`set_bath_buddy`（持っている子から選ぶ）・`touch_pet`（なでる）の 4 つだけ。
  `SECURITY DEFINER`・`search_path` 固定で、`auth.uid()` の本人の行だけを扱う。好感度の量・回数・段階は受け取らず、DB の設定（`pet_affection_settings`【仮】）から決める。付与（`award_bath_affection`・`add_pet_affection`）と内部の関数は、利用者・anon は呼べない。
- 入浴の好感度は `record_bath_finish` の中でだけ付く。冪等キーは入浴のコインと同じく日付ごと（`bath_finish:<日付>`）で、同じ日の 2 件目の前に選び直しても増えない。途中で失敗したら、完了の記録ごと巻き戻る。
- なでるの 1 日の上限はお湯わらし 1 体ごと（相談役の指示 2026-12-29。ある子が上限に届いても、ほかの子はなでられる）。（利用者・お湯わらし・日付）ごとに台帳と同じ advisory lock の中で数え、冪等キー（`pet_touch:<お湯わらし>:<日付>:<何回目>`）の一意制約でも守る。その子が上限なら何も書かずに `daily_limit` を返す。
- 好感度は減らない。量が 1 以上の行だけを CHECK 制約で許し、累計を減らす更新はトリガー（`pet_affection_never_decreases`）が拒否する（どの経路から書いても同じ）。
- 累計は最大の段階の値（`pet_affection_max_points`。設定の配列の最後、いまは 450【仮】）で止める。付与の関数は超える分を加えず、最大なら記録も書かない（入浴の完了は失敗させない。なでるは `max_reached` を返し、回数を使わない）。最大を超える書き込みはトリガー（`pet_affection_within_max`）が拒否する。

### 3.11 好感度の段階ごとのごほうびとレベル上限・呼び名（Issue #346・D-339-1）

- レベル上限（段階 1〜5 → Lv10〜50【仮】。`pet_affection_reward_settings`）の判定は DB だけで行う。入浴の経験値（`award_bath_pet_exp`）・節目を超えるとき（`break_pet_milestone`）・好感度が増えたとき（`pet_affection` の表のトリガー `pet_affection_refresh_level`）の 3 か所。
  アプリはレベル・上限・段階を送らない。上限の先の節目は、コイン・素材を減らす前に `level cap reached` で拒否する。上限は段階から決まり、段階は下がらないので、上限も下がらない。レベルを下げる処理は作らない。
- 称号・名前で呼んでくれるセリフ・ボイスと専用エモートの開放は、段階から DB が計算する（`my_pet_affection_rewards`。好感度の値は返さない）。開放の表は持たず、利用者が開放を書き換える経路は無い。
- 呼び名（`public.user_call_names`）は RLS を有効にして強制し、本人の行だけが読める（読み取りだけを与える。anon には何も与えない）。書き込みは `set_call_name` だけ（`SECURITY DEFINER`・`search_path` 固定・`auth.uid()` の本人の行だけ）。
  長さ（最大 12 文字【仮】）・制御文字・前後の空白は関数と CHECK 制約の両方で確かめる。拒否の例外の文に入れた値を入れない。アプリは呼び名をログ・外部のサービスへ出さない（`tests/mobile/affection.test.ts`）。
- 利用者が呼べる新しい関数は `my_pet_affection_rewards`・`my_call_name`・`set_call_name` の 3 つだけ。設定・計算の関数（`pet_affection_reward_settings`・`pet_level_cap_for_stage`・`pet_level_cap`・`pet_affection_title`・`call_name_max_length`・`pet_affection_refresh_level`）は、利用者・anon は呼べない。

## 4. 秘密情報の扱い

- 秘密情報は GitHub Secrets / ホスティング側の環境変数で管理し、リポジトリ・ログ・PR本文・チャットに書かない。
- `.env*`（`.env.example` を除く）はコミット禁止（`.gitignore` + secret-scan）。
- 漏えいが疑われたら: 直ちに相談役へ報告 → 鍵の失効・再発行 → 履歴除去の要否を相談役が判断。

## 5. CI のセキュリティ

- ワークフローの既定権限は `contents: read`。必要なジョブだけ最小限の権限を追加する。
- `pull_request_target` / `issue_comment` で動くジョブは PR のコードをチェックアウト・実行しない。
- `persist-credentials: false` で checkout する。
- サードパーティ Action は GitHub 公式（`actions/*`）のみ使用。現状はタグ指定であり、
  コミット SHA への固定は未実施（残存リスク R-4）。
- GitHub Actions から外部サービス（クラウド・ホスティング・DB など）に書き込む・デプロイする処理を追加するときは、
  長期の鍵を GitHub Secrets に置かず、相手が対応していれば OIDC フェデレーション（`id-token: write`）で短期の資格情報を得る（D-033）。
  - 2026-12-10 時点では、Actions が使う秘密情報は `GITHUB_TOKEN` だけで、外部への書き込み・デプロイはないため、導入は見送る。
  - `id-token: write` は必要なジョブだけに付ける。外部の信頼設定（受け入れるリポジトリ・ブランチ・環境の条件）は、
    `main` または保護された環境に限るなど最小限にする。
  - 相手が OIDC に対応していない場合（例: Supabase の DB 接続は接続文字列で認証する見込み。未検証）は、
    鍵を GitHub の Environment の秘密情報に置き、使えるジョブを限定する。どちらを選んだかは `docs/decisions/` に記録する。
  - ワークフローの変更はハーネスの変更（`approved:harness-change`）、外部側の信頼設定は所有者が行う。

## 6. 残存リスク（ハーネス構築時点）

| ID | リスク | 現状の緩和策 | 推奨対応 |
|---|---|---|---|
| R-1 | Claude Code が所有者と同じ GitHub アカウントで操作するため、技術的にはラベル付与・コメント・承認相当の操作が可能。PR 作成者と所有者が同一なので「別人の承認レビュー必須」も設定できない | CLAUDE.md で禁止、`.claude/settings.json` でマージ/レビュー系 MCP を deny、監査者リストに所有者を含めない | Claude 用の別 GitHub アカウント（マシンユーザー）を作り、所有者が承認者になる構成への移行（相談役の判断事項） |
| R-2 | 同一リポジトリの PR はワークフローを書き換え commit status を偽装できる | PR Guard でハーネス変更に承認ラベル必須、CODEOWNERS | R-1 の解消後に「CODEOWNERS レビュー必須」を有効化 |
| R-3 | Codex 標準形式は重大度と未検証項目を含まない（D-008） | 未解決の指摘は重大度に関係なくブロック。同一コミットでの解決済み化は相談役の確認ラベル必須。Claude のスレッド解決操作を deny | 重要な PR は相談役が Codex の監査内容を確認 |
| R-4 | Actions をタグで参照（SHA 未固定） | 公式 Action のみ使用、Dependabot | SHA 固定 |
| R-5 | 機械検査（policy/secret/migration）はヒューリスティック | 独立監査で補完 | 実装の進展に合わせて規則追加 |
| R-6 | ブランチ保護の詳細設定を Claude Code から読み取れない | 所有者が設定（D-005 に記録） | 設定変更時は所有者が `docs/decisions/` に記録 |
| R-7 | 開発依存の脆弱性はマージを止めない（D-006）。2026-11-17 時点で picomatch の ReDoS（GHSA-fc5q-39xc-vjpf、修正版未公開）が開発ツール経由で存在 | 本番依存は引き続きマージ条件。CI のジョブサマリーに全体結果を表示、Dependabot alerts | 修正版の公開後に Dependabot で更新。開発依存の高リスク脆弱性は相談役が個別に判断 |
| R-8 | 写真チェックの試作で使う MediaPipe（D-020）には、利用状況を外部（odml.pa.googleapis.com）へ送る処理が含まれる。2026-12-03 にブラウザで約 60 秒ごとの送信の試みを確認 | 試作は `/lab` だけで動き、本番では 404（`src/proxy.ts`）。`/lab` は CSP の `connect-src 'self'`・`img-src 'self' data: blob:` で外部への通信を止める（E2E で確認） | アプリ本体で使う前に、送信を止める方法（CSP の全体適用など）を決める |
