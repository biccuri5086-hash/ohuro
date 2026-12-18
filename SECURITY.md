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
- 書き込みは `SECURITY DEFINER` の関数（`set_bath_plan`・`record_bath_start`・`record_bath_finish`）だけを通す。
  関数は `search_path` を固定し、`auth.uid()` の本人の行だけを扱う。anon には実行権限を与えない。
- アプリ（`mobile/`）は anon キー＋利用者の JWT でこれらの関数を呼ぶ（Next.js のサーバーを通さない）。
- 開始・完了の時刻は DB の `now()` で決める。アプリから送るのは時間帯の名前だけで、DB で IANA 名か確かめる（端末の時計を信用しない）。
  「入浴中」かどうかの表示（完了ボタンを出すか）だけは端末の時計を使うが、完了を記録できるかは DB が決める。
- 同じ入浴日の開始は 1 件だけ【仮】。二度押しても開始時刻は変わらない。完了は 1 回だけ記録できる。
- 写真チェックの結果の列（`photo_check_*`）は自己申告と分け、利用者は書き込めない（写真チェックは未実装。将来はサーバーで書く）。
- この記録には報酬（コイン）を付けていない。報酬を付けるときは、記録の改ざん・先延ばしで得をしないことを別の Issue で確かめる。

### 3.3 アイテム・所持品・ペットの共通育成レベル（Issue #163・D-034）

- テーブル `public.items`（マスタ）・`public.user_items`（所持品）・`public.pet_levels`（共通育成レベル）は RLS を有効にして強制する。
  利用者に与える権限は読み取りだけ。マスタはログインした全員、所持品とレベルは本人だけが読める。anon には何も与えない。
- 所持品とレベルの書き込みは、サーバー専用の関数（`grant_item`・`ensure_pet_level`。`SECURITY DEFINER`・`search_path` 固定）だけで、
  実行権限は `service_role` だけに与える。利用者（authenticated）・anon は呼べない。クライアントだけで所持品・レベルを作れない（禁止事項 9・10 の土台）。
- `service_role` のキーは Next.js のサーバー側だけに置き、アプリ（`mobile/`）には入れない。呼び出す処理（コイン #162・ガチャ #164）は別 Issue。

### 3.4 コイン台帳（Issue #162・D-034）

- テーブル `public.coin_ledger` は RLS を有効にして強制する。利用者に与える権限は読み取りだけで、本人の行だけが読める。anon には何も与えない。
- 付与はサーバー専用の関数 `award_coins`（`SECURITY DEFINER`・`search_path` 固定）だけで、実行権限は `service_role` だけ。利用者・anon は呼べない（禁止事項 9）。
  付与量は呼び出す側（`src/server/game/coins.ts`。`import "server-only"`）が設定値【仮】から決め、クライアントからは受け取らない。
- 二重付与の防止: (user_id, idempotency_key) と bath_record_id に一意制約をつけ、同じ利用者の付与は advisory lock で直列にする。
- 入浴の記録に由来する付与は、本人の記録で、完了の自己申告（`finished_at`）があるものだけ。写真チェックの列は読まない（OPEN-1 は未確定）。
- `service_role` のキーは Next.js のサーバー側だけに置き、アプリ（`mobile/`）には入れない。呼び出し元（入浴完了のサーバー側の処理）は別 Issue。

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
    鍵を GitHub の Environment の秘密情報に置き、使えるジョブを限定する。どちらを選んだかは DECISIONS.md に記録する。
  - ワークフローの変更はハーネスの変更（`approved:harness-change`）、外部側の信頼設定は所有者が行う。

## 6. 残存リスク（ハーネス構築時点）

| ID | リスク | 現状の緩和策 | 推奨対応 |
|---|---|---|---|
| R-1 | Claude Code が所有者と同じ GitHub アカウントで操作するため、技術的にはラベル付与・コメント・承認相当の操作が可能。PR 作成者と所有者が同一なので「別人の承認レビュー必須」も設定できない | CLAUDE.md で禁止、`.claude/settings.json` でマージ/レビュー系 MCP を deny、監査者リストに所有者を含めない | Claude 用の別 GitHub アカウント（マシンユーザー）を作り、所有者が承認者になる構成への移行（相談役の判断事項） |
| R-2 | 同一リポジトリの PR はワークフローを書き換え commit status を偽装できる | PR Guard でハーネス変更に承認ラベル必須、CODEOWNERS | R-1 の解消後に「CODEOWNERS レビュー必須」を有効化 |
| R-3 | Codex 標準形式は重大度と未検証項目を含まない（D-008） | 未解決の指摘は重大度に関係なくブロック。同一コミットでの解決済み化は相談役の確認ラベル必須。Claude のスレッド解決操作を deny | 重要な PR は相談役が Codex の監査内容を確認 |
| R-4 | Actions をタグで参照（SHA 未固定） | 公式 Action のみ使用、Dependabot | SHA 固定 |
| R-5 | 機械検査（policy/secret/migration）はヒューリスティック | 独立監査で補完 | 実装の進展に合わせて規則追加 |
| R-6 | ブランチ保護の詳細設定を Claude Code から読み取れない | 所有者が設定（D-005 に記録） | 設定変更時は所有者が DECISIONS.md に記録 |
| R-7 | 開発依存の脆弱性はマージを止めない（D-006）。2026-11-17 時点で picomatch の ReDoS（GHSA-fc5q-39xc-vjpf、修正版未公開）が開発ツール経由で存在 | 本番依存は引き続きマージ条件。CI のジョブサマリーに全体結果を表示、Dependabot alerts | 修正版の公開後に Dependabot で更新。開発依存の高リスク脆弱性は相談役が個別に判断 |
| R-8 | 写真チェックの試作で使う MediaPipe（D-020）には、利用状況を外部（odml.pa.googleapis.com）へ送る処理が含まれる。2026-12-03 にブラウザで約 60 秒ごとの送信の試みを確認 | 試作は `/lab` だけで動き、本番では 404（`src/proxy.ts`）。`/lab` は CSP の `connect-src 'self'`・`img-src 'self' data: blob:` で外部への通信を止める（E2E で確認） | アプリ本体で使う前に、送信を止める方法（CSP の全体適用など）を決める |
