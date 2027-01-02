# アプリのデータ一覧（下書き・Issue #378）

**これは下書きです。法的な確認を受けていません。** 作成: 2026-12-30。
`supabase/migrations/` の全 24 ファイルと `mobile/` のコードを読んで作った。データの取り扱いの正本は `DATA_HANDLING.md`。
事前登録（`waitlist` スキーマ）はアプリのアカウントとは別のため、この一覧に含めない。
「マイグレーション」の欄は `supabase/migrations/` のファイル名の日付部分。本番の環境にどこまで適用されているかは、この一覧では確かめていない。

## 1. サーバー（Supabase）に保存するもの

| データ | 表・列 | 根拠（マイグレーション） | アプリのコード（`mobile/`） |
|---|---|---|---|
| メールアドレス、ログインの記録（パスワードは使わない） | `auth.users` など（Supabase の認証の仕組み） | アプリの表にはコピーしない（20261211000000） | `src/screens/LoginScreen.tsx` |
| 表示名（任意、1〜20 文字）、作成・更新日時 | `profiles` | 20261211000000 | `src/screens/ProfileScreen.tsx` |
| 入浴の予定時刻、端末の時間帯の名前、予定を変えた時刻 | `bath_plans` | 20261211120000・20261230090000 | `src/screens/BathScreen.tsx` |
| 入浴の記録（入浴日、開始・完了の時刻、予定時刻、遅延時間、予定を変えた時刻の写し） | `bath_records` | 20261211120000・20261226000000・20261230090000 | 同上 |
| 写真チェックに通ったこと・モデルの版・時刻（写真は含まない） | `bath_records.photo_check_*` | 20261211120000・20261227140000 | `src/screens/usePhotoBonus.ts` |
| コインの増減の履歴 | `coin_ledger` | 20261217100000 ほか | `BathScreen.tsx`（表示）・`ShopScreen.tsx` |
| 持っているアイテム | `user_items` | 20261217090000 | `ShopScreen.tsx` |
| お湯わらしの育成（経験値・レベル・節目・凸）、編成、経験値の履歴 | `user_pets`・`user_pet_party`・`pet_exp_ledger` | 20261227120000 | `src/screens/PetsScreen.tsx` |
| なかよし度とその履歴、一緒にお風呂に入る子 | `pet_affection`・`pet_affection_ledger`・`user_bath_buddy` | 20261229130000 | `src/screens/PetAffection.tsx` |
| 呼び名（任意。本名が入る可能性がある） | `user_call_names` | 20261230095000 | 同上 |
| 家具の購入の履歴（ゲーム内コイン） | `furniture_purchases` | 20261228090000 | `ShopScreen.tsx` |
| プレイヤーの経験値の履歴、レベルのごほうびの記録 | `player_exp_ledger`・`player_level_rewards` | 20261229090000・20261229120000 | `BathScreen.tsx` |
| 素材の増減・持っている数・購入の履歴（素材のお店は表示していない。ごほうびで素材は増える） | `material_ledger`・`user_materials`・`material_purchases` | 20261229100000 | `src/shared/features.ts`・`MaterialShop.tsx` |
| ガチャの履歴（**アプリに画面がないため、いまは作られない**） | `gacha_draws` | 20261218100000 | 呼び出しなし |
| 家具の配置・衣装の装備（**同上**） | `home_furniture`・`pet_costumes` | 20261218093000 | 呼び出しなし |
| ペットの共通レベル（今後使わない） | `pet_levels` | 20261217090000 | 呼び出しなし |

個人のデータを持たない設定の表（`items`・`furniture_*`・`materials`・`material_shop_items`・`pet_milestones`・`pet_milestone_materials`・`gacha_pool`）は省いた（`furniture_purchases` は上の表）。

## 2. 端末の中だけに置くもの

| データ | 場所 | 消えるとき | 根拠 |
|---|---|---|---|
| ログイン状態（アクセストークンなど） | 端末の安全な保存場所 | ログアウト、アプリの削除（端末により残ることがある） | `src/auth/storage.ts`・`client.ts` |
| タオルの写真と縮小した画像 | アプリの一時ファイルとメモリ | 判定の後。途中で終了した場合は次に開いたとき（実機では未検証） | `src/photo/device.ts`・`leftovers.ts` |
| 写真チェックの回数 | `ohuro_photo_attempts` | 次の日の判定で上書き | `src/photo/attempts-store.ts` |
| 写真チェックに通った控え（利用者の ID・日付・モデルの版） | `ohuro_photo_pass` | 記録に付けた後、または上書き | `src/photo/passed-store.ts` |

写真の判定のモデルはアプリに同梱している。`mobile/package.json` に広告・アクセス解析・クラッシュ収集の部品は見当たらない（通信を実機で調べてはいない）。
端末に求める権限はカメラだけ（`app.json`。マイク・写真ライブラリは求めない）。

## 3. 外の事業者

| 事業者 | 何に使うか | 国・地域 |
|---|---|---|
| Supabase | 認証とデータベース | `ohuro-quest-prod` は東京（プロジェクトの設定で確認）。事業者は国外の会社で、国外から扱う可能性がある【要確認】 |
| ログインのメールの送信元 | 6 桁のコードのメール | Supabase 既定の送信か、独自の SMTP（Resend を使う案は `SECURITY.md`）か、設定を確かめる【要確認】。Resend を使う場合は米国に保存 |
| Expo | アプリのビルドと、テスト版の配布 | 配布のときに Expo が取得する情報は未確認【要確認】 |

事前登録のサイトで使う Vercel は、アプリからの通信先ではない（アプリは Supabase と直接通信する。`src/auth/client.ts`）。

## 4. `DATA_HANDLING.md` との照合

表と列の種類は一致していた（不足している行は見つからなかった）。次の点が違うか、書かれていない。

1. 認証情報の行: 認証の仕組みやサーバーのログに、IP アドレス・端末の種類などが残る可能性が書かれていなかった。本 PR で注記を足した（実際に何が残るかは未確認）。
2. 家具の配置・衣装の装備・ガチャの行は「送信する」とあるが、今のアプリには書き込む画面がない（表と関数はある）。
3. アプリのデータについて、委託先・国・バックアップ・ログの保存期間の記載がない。決定後に追記する。
4. 削除依頼の対応期限は、事前登録は「即時」（D-013）で、アプリは「7 日以内」の案【仮】。そろえるかは相談役が決める。
