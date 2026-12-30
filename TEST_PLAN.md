# TEST_PLAN.md — テスト計画

## 1. テスト層

| 層 | ツール | 実行場所 | 状態 |
|---|---|---|---|
| 型検査 | TypeScript (`tsc --noEmit`) | CI / ローカル | 稼働 |
| Lint | ESLint（eslint-config-next） | CI / ローカル | 稼働 |
| 単体テスト | Vitest | CI / ローカル | 稼働（ハーネス検査スクリプト） |
| ポリシー検査 | `scripts/harness/policy-check.mjs` | CI | 稼働 |
| 秘密情報検査 | `scripts/harness/secret-scan.mjs` | CI | 稼働 |
| マイグレーション静的検査 | `scripts/harness/migration-check.mjs` | CI | 稼働（マイグレーション未作成） |
| 依存脆弱性（本番依存） | `npm audit --omit=dev --audit-level=high`（マージ条件） | CI | 稼働 |
| 依存脆弱性（開発依存を含む全体） | `npm audit --audit-level=high`（報告のみ。D-006） | CI | 稼働 |
| ビルド | `next build` | CI | 稼働 |
| DB 結合テスト（権限・RLS・制約） | `tests/db/` + 実 PostgreSQL（`npm run test:db`。CI は postgres:17 サービス） | CI（`db-test`）/ ローカル | 稼働（Gate 0 の `waitlist` スキーマ） |
| E2E | Playwright 1.63（`npm run test:e2e`。Android Chrome 相当・iPhone 画面サイズ・CI では WebKit も） | CI（`e2e`）/ ローカル | 稼働（Gate 0 の LP〜事前登録） |
| 素材の検査（SVG の許可リスト・パレット・素材台帳・生成ファイルの最新性） | `tests/unit/art-pipeline.test.mjs`（`scripts/art/build-art.mjs`） | CI / ローカル | 稼働（Issue #24） |
| 見た目の比較（スクリーンショット） | `npm run art:compare`（Playwright。変更前後を同じ環境で撮影・画素差分。`docs/art/SCREENSHOTS.md`） | ローカル（CI では差分計算の単体テストのみ） | 稼働（Issue #25） |
| アプリ（`mobile/`）の型検査 | TypeScript（`npm --prefix mobile run typecheck`。Expo の設定） | CI（`mobile`）/ ローカル | 稼働（Issue #135・#139） |
| アプリの JavaScript の書き出し | `npm --prefix mobile run export:check`（iPhone・Android 向けにまとめられるか。Expo のサーバーには接続しない） | CI（`mobile`）/ ローカル | 稼働（Issue #135・#139） |
| アプリの依存脆弱性 | `npm --prefix mobile audit --omit=dev --audit-level=high`（マージ条件）・全依存は報告のみ（D-006 と同じ扱い） | CI（`dependency-audit`） | 稼働（Issue #139） |
| アプリの単体テスト | Vitest（ルートの `tests/mobile/`。共有する処理・設定・コピーがないことを検査。`mobile/` の TypeScript は読み込まない） | CI / ローカル | 稼働（Issue #135） |
| アプリの実機テスト | EAS Build のビルドを実機に入れて確認（Mac は使わない。D-037。手順と記録: docs/gates/MVP_DEVICE_RUN.md） | 相談役 | **未実施**（Expo・Apple・Google のアカウントが必要。費用は所有者の承認） |
| 実機テスト | iPhone / Android 実機（手順: docs/gates/GATE_0_DEVICE_CHECK.md） | 相談役 | **未実施**（Gate 0 の公開前・Gate 1） |

`npm run verify` が CI と同じ検査をローカルで一括実行する。アプリ（`mobile/`）は別の依存を持つため、`npm --prefix mobile ci` の後に `npm --prefix mobile run verify` を実行する（CI では `mobile` ジョブが同じ検査をする。#139）。
policy-check（外部AI API・service_role・ガチャやコインの端末での抽選・Storage・3D ライブラリ）と secret-scan は `mobile/` も検査する。アプリのコードは全体が端末で動くため、`"use client"` の有無に関わらずクライアントとして扱う。

### 1.1 開発の確認環境（D-323-1 の 6）

| 確かめること | 環境 | 状態 |
|---|---|---|
| 表示 | Windows の Android Studio の仮想端末 | 方針（D-323-1） |
| 操作感・カメラ・通知 | iPhone の実機（Expo Go など） | 方針（D-323-1）。Expo Go で通知をどこまで確かめられるかは**未確認**（development build が要る可能性がある。D-323-1 の保留） |

- 写真チェックの端末内の判定（`react-native-fast-tflite`）は Expo Go では動かない（ARCHITECTURE.md）。実機での撮影・判定は上の表の「アプリの実機テスト」の行（EAS Build）のまま
- 確かめた環境と結果を PR に書く。確かめていないものは「未実施」と書く

## 2. 必須ルール

- 受け入れ条件1件につき、少なくとも1つの自動テストを対応させる（自動化できないものは手動手順を PR に記載）。
- バグ修正には再現テストを先に書く。
- テストの削除・skip・弱体化で CI を通さない（PR Guard と policy-check が検出、承認ラベルが必要）。
- 外部サービス（本番 Supabase、課金、外部AI）にテストから接続しない。

## 3. 領域別の必須テスト（該当 Gate の実装時）

**バトル・ダンジョンは凍結（D-323-2）**: セミオートバトル（BATTLE-1・BATTLE-2）・属性と役割（GAME-9）・ダンジョン・スタミナは、Gate 2・3 の必須テストに入れない。
解凍するときに必須テストを決める。BATTLE-3〜6 の原則は PRODUCT_REQUIREMENTS.md に残す。
LP（`/yado`・`/yado2`）とアプリでバトルが見えないことの確かめ方は、隠す実装の Issue で決める（D-323-2 の 7・D-323-7 の 2）。
凍結した機能（素材・素材のお店・凸など。D-323-3 の 7）を画面で見せなくしても、今あるテスト（下の `tests/db/material-shop.test.ts` など）は消さない・skip しない（テストの削除・skip には承認が要る。2 章）。

### 報酬・コイン・ガチャ（Gate 2〜3）
- サーバー側でのみ残高が変わること（クライアントから値を送っても反映されない）
- 同じ冪等キーでの二重付与・二重抽選が起きないこと
- 同時実行で残高が負にならないこと
- 排出率どおりの抽選が統計的に妥当であること（乱数を固定したテスト + 統計テスト）
- 入浴の完了のコイン（Issue #271。`tests/db/bath-finish-coins.test.ts`）: 完了と付与が両方残るか両方残らないか、1 日 1 回分まで（朝 4 時区切り）、遅延時間で量が変わらないこと
- お湯わらし 12 体のマスタ（Issue #299。`tests/db/pet-master.test.ts`・`tests/unit/game-pets.test.ts`）: DB と `src/lib/game/pets.ts` の識別子・名前・★の一致、適用の前後で利用者の所持品・育成・コインと排出の表が変わらないこと、12 体が今のガチャから出ないこと
- 家具の購入と置ける数（Issue #300。`tests/db/furniture-shop.test.ts`・`tests/unit/game-furniture.test.ts`）: DB と `src/lib/game/furniture.ts` の一致、値段を DB が決めること、残高ちょうどと 1 枚不足、買える数（大 1・小 5）、売っていないもの・家具以外の拒否、再送・同時の購入で 1 回分だけ、途中の失敗で全部戻ること、直接の書き込みの拒否、部屋に大 6・小 20 まで（同時の書き込みと更新を含む）、適用前の配置が残ること。購入の画面は次の行
- 家具のお店の画面（Issue #300。`tests/unit/app-furniture.test.ts`・`tests/mobile/shop.test.ts`）: 売っている品・値段・持っている数・残高を DB の値で出すこと、確認してから買うこと、コイン不足・買える数の上限で押せない理由、DB のエラーの区別、二度押し、通信エラーで結果が分からないときに断定せず同じ冪等キーでやり直すこと、読み込めないときに数を出さないこと、いま部屋に置けると言わないこと、絵のハッシュ。画面の部品は文字列の検査だけで、実機での動きと見た目は未確認
- お湯わらしの強化の 1 回目（Issue #288。`tests/db/pet-growth.test.ts`・`tests/unit/game-growth.test.ts`）: ゆのすけが 1 人 1 体（登録済みの人への埋め戻しを含む）、編成の検査、経験値が 1 日 1 回分までで遅延時間・入浴の長さで変わらないこと、完了・コイン・経験値が全部残るか残らないか、Lv5 の消費が同時・再送でも 1 回だけ、Lv10 の節目は素材が無ければ拒否すること、凸の回数
- お湯わらしの強化の 2 回目（Issue #309）
  - アプリの素材の売り場・節目の素材・レベルの表示（`tests/unit/app-materials.test.ts`・`app-pets.test.ts`・`app-furniture.test.ts`・`tests/mobile/shop.test.ts`・`pets.test.ts`）: DB の値で出すこと、読めない数を出さないこと、買えない理由、素材の足りない数、送るのは素材と冪等キーだけ、二度押し、応答が届かないときに購入の履歴で確かめること、DB のエラーの区別、残り時間を数えないこと。画面の部品は文字列の検査だけで、実機での動きと見た目は未確認
  - `tests/db/player-level.test.ts`: プレイヤーの経験値が 1 日 1 回分まで（朝 4 時区切り）で入浴の長さ・予定との差・写真で変わらないこと、過去の入浴の分、下がらないこと、竹 Lv5・松 Lv15 の判定、権限（#309・#318 の表・関数すべて）。Issue #318: 上がる速さとごほうびの量の DB と `src/lib/game/player.ts` の一致、はじめの 1 回で Lv2、ごほうびが 1 レベル 1 回だけ（再送・同時）、途中の失敗で全部戻ること、速さを変える前から居る人の過去の分、本人だけが読めること
  - アプリの完了の画面のごほうび（Issue #318。`tests/unit/app-level.test.ts`・`tests/mobile/bath.test.ts`）: 台帳の値で出すこと、この画面で完了した記録の分だけを出すこと。画面の部品は文字列の検査だけで、実機では未確認
  - `tests/db/material-shop.test.ts`: DB と `src/lib/game/materials.ts` の一致、値段・上限・曜日・レベル・残高の拒否で何も変わらないこと、3:59 と 4:00 の境目、再送・同時の購入で 1 回分だけ、素材が負にならないこと、直接の書き込みの拒否
  - `tests/db/pet-milestones.test.ts`: DB と `src/lib/game/growth.ts` の一致（経験値の合計 18,180、節目の合計 95,000 コイン・2,610・675・120）、Lv100 まで超えられること、コイン・素材の 1 つ不足、二度押しで次の節目まで払わないこと、適用前に育てた子がそのまま残ること
- 育成・編成の画面（Issue #288。`tests/unit/app-pets.test.ts`・`tests/mobile/pets.test.ts`）: 費用と残高の表示、DB のエラーの区別、二度押し、通信エラーの後の読み直し、編成の 0 体・4 体目、同じ日の 2 回目の入浴で経験値を「入りました」と出さないこと。画面の部品は文字列の検査だけで、実機での動きと見た目は未確認
- お湯わらしの好感度（なかよし度）（Issue #334・D-329-1）
  - `tests/db/pet-affection.test.ts`: DB と `src/lib/game/affection.ts` の設定・段階（0・15・60・180・450【仮】）の一致、入浴の完了で選んだ 1 体（未選択なら最初に受け取った子）だけに 1 日 1 回 +10（同じ日の 2 件目・同時・選び直しでも増えない）、入浴の経験値とコインが今までどおりであること、なでるがお湯わらし 1 体ごとに 1 日 5 回まで（その子の 6 回目・同時 8 回では増えない。1 体が上限でも別の子はその日も 5 回なでられる。2 体を同時になでてもそれぞれ 5 回まで。冪等キーが子ごと）、前の日の回数を数えないこと（日付が変わると戻る）、どの操作でも下がらないこと（減る更新をトリガーが拒否）、最大（450【仮】）で止まること（手前からの付与は残りの分だけ、最大での入浴でも完了・経験値・コインは成功、最大の子をなでると `max_reached` で回数を使わない（その子が上限でも最大なら `max_reached`）、超える書き込みをトリガーが拒否）、途中の失敗で完了ごと戻ること、RLS と直接の書き込みの拒否、関数の権限
  - `tests/unit/game-affection.test.ts`: 段階の計算、1 体をなでる 1 日の合計が入浴 1 回より少ないこと、毎日その子と入浴し上限までなでると 30 日で最大
  - アプリの「なかよし」（`tests/unit/app-affection.test.ts`・`tests/mobile/affection.test.ts`）: 段階だけをハートで出し数値を出さないこと、なでる残りの回数と上限の案内がお湯わらしごとであること、上限で責めない文、通信エラーで断定しないこと、呼ぶ関数と送る値、二度押し。画面の部品は文字列の検査だけで、実機での動きと見た目は未確認
- 好感度の段階ごとのごほうびとレベル上限・呼び名（Issue #346・D-339-1）
  - `tests/db/affection-rewards.test.ts`: DB と `src/lib/game/affection.ts` の設定（上限 Lv10〜50・称号・ボイスとエモートの段階・呼び名の 12 文字【仮】）の一致、段階 1 で Lv10 に止まり経験値はたまること、段階が上がると節目を超えられ・たまった分まで上がること（なでる・入浴で増えたときもその場で）、上限の先の節目をコインを使わずに拒否すること、上限より上にいた子を下げないこと、上限は子ごと、開いたものの返り値（好感度の値を返さない）、呼び名の入れる・変える・消す・長さ・制御文字・本人だけ・直接の書き込みの拒否・アカウント削除で消えること、RLS と関数の権限・`search_path`
  - 既存の `tests/db/pet-growth.test.ts`・`pet-milestones.test.ts` は、Lv10 より先の節目の準備に好感度の段階を足した（`tests/db/helpers.ts` の `setAffectionStage`）。Lv50 より先の節目（費用・素材の不足・Lv100）は、使い捨てのテスト DB の中でだけ上限を Lv100 に差し替えて確かめる（`withLevelCaps`）。期待値は弱めていない
  - `tests/unit/game-affection.test.ts`・`tests/unit/app-affection-rewards.test.ts`・`tests/mobile/affection.test.ts`・`tests/mobile/pets.test.ts`: 上限・称号・開放の写し、上限に届いたときの文「なかよしになると、もっと育てられるよ」（責めない）、育成の画面で上限に届いた子に節目のボタンを出さないこと、ボイスとエモートは「開いた／まだ」だけ、名前のセリフ（呼び名なしにも対応）、呼び名の確かめと保存の後の読み直し、呼び名をログ・外部へ出さないこと。画面の部品は文字列の検査だけで、実機での動きと見た目は未確認
- D-323 の後に実装の Issue で足す必須テスト（未作成）:
  - 強化（D-323-3 の 3）: Lv50 までの節目がコインだけで超えられること（今の `tests/db/pet-growth.test.ts`・`pet-milestones.test.ts` は Lv10 から素材を求める前提。変えるときはテストを弱めず、新しい仕様に合わせて直す）
  - 好感度（D-323-3 の 4・8。Issue #334 で上の `tests/db/pet-affection.test.ts` などを作成。レベル上限への反映は Issue #346 の `tests/db/affection-rewards.test.ts`）: サーバーだけで増えること、下がらないこと（入浴しない日にも減らない）、レベル上限への反映、本人だけが読めること（RLS）。1 日の上限などの量は保留（仮）
  - ガチャの新しい品目（D-323-4）: 品目の枠どおりの抽選、無料 10 連でレア装飾が 1 つ確定すること（「レア」の定義は保留）、被ったときの返し方。抽選・残高・付与はサーバーで 1 つのトランザクション（上の行のまま）
  - 決まった枠の差し替え（D-323-5）: 持っている物だけを、置ける枠に入れられること（枠の分け方は保留）。本人だけが読み書きできること（RLS）
  - プッシュ通知（D-323-2 の 1）: 何を確かめるかは、Draft PR #199 の扱いが決まってから書く
- 写真認証失敗時の挙動（D-231-1: 入浴の記録とコインは残り、撮影ボーナスだけ付かない。撮り直しは 1 日 3 回まで）のうち、撮り直しの回数と「判定できなかったときは減らさない」は `tests/unit/photo-app-port.test.ts`・`tests/mobile/photo.test.ts` で確かめる（Issue #136）。撮影ボーナスの付与は `tests/db/photo-bonus-coins.test.ts`・`tests/unit/photo-pass.test.ts` で確かめる（Issue #284）

### RLS（Gate 2 以降の全テーブル）
- 本人: 許可された操作が成功する
- 他人: 読み書きできない
- 未ログイン: 読み書きできない
- コイン・ガチャ系テーブルへのクライアント直接書き込みが拒否される

### 写真チェック（Gate 1 技術実証）
Gate 1 では次を測定・記録する（数値目標は実証前に断定しない）:
- 候補モデルごとの判定精度（混同行列、テスト画像の条件を明記）
- 対応機種・ブラウザごとの推論時間・メモリ使用量・初回ロード時間・モデルサイズ
- 画像が端末外に送信されないこと（ネットワーク通信の記録で確認）
- 判定後に画像データが保持されないこと（検証方法自体を Gate 1 で設計）

アプリへの移植（Issue #136。結果は docs/gates/G1-6_APP_PORT.md）:
- 前処理が Web 版（MediaPipe）と同じ値になること: `tests/e2e/photo-app-parity.spec.ts`（実際の MediaPipe に入った画素と比べる）、`tests/unit/photo-app-port.test.ts`（記録した値）
- どこで失敗しても一時ファイルの後始末を呼ぶこと・送信やログの処理がないこと: `tests/unit/photo-app-port.test.ts`・`tests/mobile/photo.test.ts`
- モデルが iOS・Android の書き出しに入り、台帳のハッシュと一致すること: `npm --prefix mobile run verify`
- 実機での撮影・判定・時間・一時ファイルの削除: **未検証**（EAS Build の開発用ビルドが要る）

### 入浴管理・遅延分析（Gate 2・4）
- 遅延時間の算出（EXPERIMENT_PLAN.md の定義どおり、タイムゾーン・日付跨ぎを含む）
- 自己申告と写真チェック結果が別々に記録されること

## 4. ハーネス自体のテスト

`tests/harness/` にハーネス検査スクリプトの単体テストがある（監査ゲート判定、秘密情報検出、
ポリシー検査、マイグレーション検査、Bash ガード、コスト集計）。ハーネスを変更する PR はこれらを更新する。
