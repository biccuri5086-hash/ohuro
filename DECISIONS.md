# DECISIONS.md — 決定記録

仕様変更・仮値の確定・例外承認・ハーネス変更・Gate 通過を記録する。**追記のみ**（過去の記録は書き換えず、
覆す場合は新しい記録で「D-xxx を置き換える」と書く）。

## 記録の書式

```markdown
## D-xxx: <タイトル>
- 日付: YYYY-MM-DD
- 状態: 提案 / 承認 / 却下 / 置換（→ D-yyy）
- 種別: 仕様変更 / 仮値確定 / 例外承認 / ハーネス / 技術選定 / Gate通過 / 費用
- 提案者: <Claude Code / Codex / 人間>
- 承認者: <GitHubアカウント名 または 「未承認」>
- 承認の証跡: <PR・Issue・コメントのURL>
- 変更内容:
- 変更理由:
- 影響する文書・コード:
```

AI（Claude Code / Codex）は「提案」までしか記録できない。状態を「承認」にする変更は人間が行うか、
人間の承認コメントの URL を証跡として記載する。

---

## D-001: 初期製品要件の登録
- 日付: 2026-11-17
- 状態: 承認
- 種別: 仕様変更（初版）
- 提案者: 人間（所有者）
- 承認者: 所有者（ハーネス構築マスタープロンプトにより指示）
- 承認の証跡: ハーネス構築セッションでの所有者の指示（本リポジトリ初回PRに記録）
- 変更内容: PRODUCT_REQUIREMENTS.md / GAME_DESIGN.md の初版。確定・仮・未確定の区分は各文書のとおり
- 変更理由: プロジェクト開始
- 影響する文書・コード: PRODUCT_REQUIREMENTS.md, GAME_DESIGN.md

## D-002: 開発ハーネスの構成
- 日付: 2026-11-17
- 状態: 提案
- 種別: ハーネス
- 提案者: Claude Code
- 承認者: 未承認
- 承認の証跡: （ハーネス初回PRのマージをもって承認とするか、所有者が判断）
- 変更内容: CLAUDE.md / AGENTS.md / `.claude/` / `.github/workflows/`（CI, PR Guard, Audit Gate, Cost Report）/
  `scripts/harness/` による開発ハーネス。構成は ARCHITECTURE.md「3. 開発ハーネス構成」
- 変更理由: Claude Code 主開発・Codex 独立監査・人間承認の体制を機械的に担保するため
- 影響する文書・コード: 上記すべて

## D-003: アプリ骨格の技術バージョン
- 日付: 2026-11-17
- 状態: 提案
- 種別: 技術選定
- 提案者: Claude Code
- 承認者: 未承認
- 承認の証跡: —
- 変更内容: Node 22 / Next.js 16.4.6 / React 19.3.1 / TypeScript 6.0.3 / ESLint 10.15.0 / Vitest 5.1.0（npm レジストリで 2026-11-17 に確認した最新安定版。
  TypeScript 7.0.2 は typescript-eslint の対応範囲 `<6.1.0` 外のため 6.0.3 に固定）
- 変更理由: CI で検査対象となる最小骨格が必要。機能実装は含まない
- 影響する文書・コード: package.json, ARCHITECTURE.md

## D-004: 独立監査のマージ条件化の方式
- 日付: 2026-11-17
- 状態: 提案（**動作未検証**）
- 種別: ハーネス
- 提案者: Claude Code
- 承認者: 未承認
- 承認の証跡: —
- 変更内容: Codex の監査コメント中の `ohuro-audit` ブロックを Audit Gate ワークフローが読み、commit status
  `audit-gate / independent-audit` を設定。ブランチ保護でこれを必須にする。信頼する監査者は
  `.github/audit-gate.json` の `auditors`（初期値 `chatgpt-codex-connector[bot]` は**未検証の想定値**）
- 変更理由: Codex のコメントだけではマージをブロックできないため
- 未検証事項: Codex の GitHub 連携の有効化状態、ボット名、書式どおりの出力
- 代替案: Codex 連携が使えない場合、(a) 人間が Codex の結果を確認して `audit:human-override` を付け本書に記録する、
  (b) `openai/codex-action` 等で API キーを使い Actions から監査する（従量課金のため費用承認が必要）

## D-005: ハーネス初期設定の実施記録
- 日付: 2026-11-17
- 状態: 提案（記録のみ。D-002〜D-004 の承認状態は変更しない）
- 種別: ハーネス
- 提案者: Claude Code
- 承認者: 未承認
- 承認の証跡: 所有者が RELEASE_CHECKLIST.md「A. ハーネス初期設定」を Cowork で実施したと報告（2026-11-17）
- 変更内容: 所有者の報告と、Claude Code が GitHub API で確認できた範囲を記録する
  - 確認済み: 既定ブランチ `main`、`main` が保護対象（protected）、一時ブランチ `claude/bootstrap-main` の削除、
    ラベル `approved:harness-change` / `audit:medium-accepted` の存在
  - 所有者の報告のみ（Claude Code からは設定画面を読めず未確認）: ルールセットの詳細（必須チェック・強制Push禁止等）、
    Actions 権限、Secret scanning / Push protection、Codex 連携（GitHub App「ChatGPT Codex Connector」）
- 変更理由: Gate 0 着手条件（docs/gates/GATE_0.md）の確認記録
- 影響する文書・コード: なし（記録のみ）
- 次の確認: 本記録を含む PR で Codex 監査と Audit Gate の通し動作を検証し、Codex のボット名を確定する

## D-006: 依存脆弱性検査のマージ条件を本番依存に限定
- 日付: 2026-11-17
- 状態: 提案（所有者が方針を選択済み。PR のマージと承認ラベルで確定）
- 種別: ハーネス
- 提案者: Claude Code
- 承認者: 未承認（所有者がセッション内で「本番依存のみ必須化」を選択。承認の記録は本 PR のラベル `approved:harness-change` とマージで行う）
- 承認の証跡: 本記録を含む PR
- 変更内容: CI の `dependency-audit` ジョブで、マージ条件を `npm audit --omit=dev --audit-level=high`（本番依存）に限定。
  開発依存を含む全体の `npm audit` は継続実行し、結果をジョブサマリーに表示するが失敗扱いにしない
- 変更理由: picomatch の ReDoS（GHSA-fc5q-39xc-vjpf、対象 `<=4.0.7`）が 2026-11-17 に公開され、npm 上に修正版が存在しない。
  経路は vitest / vite / eslint-config-next の開発依存のみで本番バンドルに含まれないが、全 PR がマージ不可になったため
- 影響する文書・コード: `.github/workflows/ci.yml`, TEST_PLAN.md, SECURITY.md（R-7）
- 見直し条件: 修正版の公開時、または本番依存に同種の脆弱性が入った時

## D-007: Dependabot の更新対象とマージ先の固定
- 日付: 2026-11-17
- 状態: 提案
- 種別: ハーネス
- 提案者: Claude Code
- 承認者: 未承認（本記録を含む PR のラベル `approved:harness-change` とマージで確定）
- 承認の証跡: 本記録を含む PR
- 変更内容: `.github/dependabot.yml` に `target-branch: main` を追加。`typescript` と `@types/node` のメジャー更新を対象外にする
- 変更理由: (1) `main` 作成前に作られた Dependabot PR #1〜#4 の base が作業ブランチになり、ブランチ保護と必須チェックを通らずに作業ブランチへマージされた（#1, #2）。
  (2) TypeScript 7 は typescript-eslint の対応範囲外（D-003）、`@types/node` 26 は実行環境 Node 22 と不一致
- 影響する文書・コード: `.github/dependabot.yml`, RELEASE_CHECKLIST.md（A-6）
- 見直し条件: typescript-eslint が TypeScript 7 に対応した時、または Node の実行バージョンを上げる時

## D-008: Codex 監査の実地確認と Audit Gate の標準形式対応
- 日付: 2026-11-17
- 状態: 提案
- 種別: ハーネス
- 提案者: Claude Code
- 承認者: 未承認（本記録を含む PR のラベル `approved:harness-change` とマージで確定）
- 承認の証跡: PR #6 のコメント（Codex の要約コメントと「Didn't find any major issues」）
- 確認できた事実（D-004 の未検証事項）:
  - Codex は GitHub App「ChatGPT Codex Connector」経由で動作し、投稿者は `chatgpt-codex-connector[bot]`（`.github/audit-gate.json` の設定と一致）
  - `@codex review` で起動。Draft 中・連携設定前の依頼（2回）には反応せず、所有者が Cowork で連携を確認した後の依頼で動作した
  - 結果は AGENTS.md の報告書式（`ohuro-audit` ブロック・未検証項目）ではなく、Codex 標準形式で返る。
    要約コメントに `codex-review-state:v1` の状態（commit_sha・status・has_any_findings・has_unresolved_findings）が含まれる
  - head `2731e76` の監査結果: 指摘なし
- 変更内容: Audit Gate が `codex-review-state:v1` も読むようにした（判定は AGENTS.md）。Claude の権限で GitHub のレビュースレッド解決操作を deny
- 変更理由: 標準形式のままでは Audit Gate が pending から進まず、Codex の監査結果をマージ条件にできないため
- 既知の制約: 判定コードはデフォルトブランチのものが使われるため、本変更を含む PR 自身には適用されない（この PR は人間の確認が必要）。
  標準形式では修正ループの回数を Audit Gate で数えられない（CLAUDE.md の規則で運用）
- 影響する文書・コード: scripts/harness/audit-gate.mjs, tests/harness/audit-gate.test.mjs, .claude/settings.json, AGENTS.md, ARCHITECTURE.md, SECURITY.md

## D-009: 待ち時間の作業ルール
- 日付: 2026-11-17
- 状態: 提案（所有者の指示による。本記録を含む PR のラベル `approved:harness-change` とマージで確定）
- 種別: ハーネス
- 提案者: 人間（所有者）
- 承認者: 未承認（所有者がセッション内で「待っている間はできるものをやるように設定」と指示）
- 承認の証跡: 本記録を含む PR
- 変更内容: CLAUDE.md に「4.5 待ち時間の扱い」を追加。CI・監査・人間の操作を待つ間は、承認不要の作業（自己レビュー、検証、調査、文書更新、下準備等）を自分で進める。監査依頼後の Push など、してはいけないことも明記
- 変更理由: 待ち時間が多く、その間の作業停止を避けるため
- 影響する文書・コード: CLAUDE.md

## D-010: PR #6 の監査上書き（audit:human-override）の記録
- 日付: 2026-11-17
- 状態: 記録（上書き自体は所有者が実施済み。本記録の確認は所有者が行う）
- 種別: 例外承認
- 提案者: Claude Code（記録のみ）
- 承認者: 所有者（PR #6 にラベル `audit:human-override` を付与し、2026-11-17 18:32 UTC にマージ）
- 承認の証跡: https://github.com/biccuri5086-hash/ohuro/pull/6
- 内容: PR #6 は Audit Gate の上書きでマージされた
- 理由: Audit Gate はデフォルトブランチの判定コードで動くため、Codex 標準形式に対応する変更（D-008）を含む PR #6 自身には新しい判定を適用できなかった
- 監査の範囲:
  - Codex が監査した head は `2731e76` まで（指摘なし）
  - `812291d`〜`e57d7a0`（Audit Gate の標準形式対応・回帰テスト・`.claude/settings.json` の deny 追加・待ち時間ルール等の文書）は Codex の監査を受けていない。
    CI（テスト 100 件・Lint・型検査・ビルド・秘密情報/ポリシー検査）と PR Guard は通過
- 残る対応: 未監査の差分は、今後 Codex の監査対象になる PR でハーネスに触れる際に合わせて確認する。所有者が必要と判断した場合は、未監査差分の監査依頼を別途行う

## D-011: 事前登録（Gate 0）のデータ構成
- 日付: 2026-11-17
- 状態: 提案
- 種別: 技術選定
- 提案者: Claude Code
- 承認者: 未承認（Issue #9 の PR のマージで確定）
- 承認の証跡: Issue #9 の PR
- 変更内容: 事前登録データを Supabase の `waitlist` スキーマ（Data API 非公開・RLS 既定拒否・anon/authenticated 権限なし）に保存し、
  Next.js サーバーから `postgres` ドライバ 3.4.9 で直接接続する。CI に実 PostgreSQL 17 の DB 結合テスト（`db-test`）を追加
- 変更理由: 公開 API からの漏えい・未認証での一覧取得を構造的に防ぐため。アプリ本体のアカウントと分離するため。
  `postgres` 4 系は 2026-10 公開と新しいため、実績のある 3 系を採用
- 影響する文書・コード: supabase/migrations, tests/db, .github/workflows/ci.yml, DATA_HANDLING.md, ARCHITECTURE.md, TEST_PLAN.md, RELEASE_CHECKLIST.md
- 保留: 保存期間（所有者が公開前に決定）、本番 Supabase への適用（所有者の承認後）

## D-012: 2D アート規格（案）と制作方針
- 日付: 2026-11-19
- 状態: 提案（方針は所有者が会話で承認済み。規格の数値は未承認）
- 種別: 仕様（見た目の規格）・ツール選定
- 提案者: Claude Code
- 承認者: 方針は所有者（2026-11-19 のセッション内で「推奨のものでお願いします」と回答）。規格文書（`docs/art/`）は未承認（Issue #23 の PR のマージで確定）
- 承認の証跡: 方針 = セッション内の所有者の回答。規格 = Issue #23 の PR
- 変更内容:
  1. 素材の正本は自作の SVG とし、画像生成 AI の素材・ラスター画像は使わない。全画面 2D・3D 化しない
  2. 現在のペット・世界観を出発点とし、変更は「案」として画像で提示し、承認後に実装する（Issue #27）
  3. Figma MCP・Frontend Design Plugin は導入しない。Playwright は既存の `@playwright/test` を使い、プラグインは追加しない
  4. `docs/art/` に規格文書（案）を追加。実装は Issue #24〜#27 に分割
- 変更理由: 見た目の統一と権利・商用利用の確認を保つため。この環境には画像生成機能がなく、AI 生成素材は統一感・権利の確認が難しいため
- 影響する文書・コード: docs/art/（新規）。CLAUDE.md の文書体系の表への追加は Issue #26（`approved:harness-change`）
- 保留: 素材のライセンス・商用利用条件の確認（所有者）、パレット・線の太さの確定（Issue #27 のデザイン案）

## D-013: Gate 0 の公開に使うサービス・予算・運営者（所有者の決定）
- 日付: 2026-11-21
- 状態: 決定（所有者がセッション内で回答）。判定ルールの文書・集計への反映は別 Issue
- 種別: 予算・サービス選定・運営情報
- 提案者: Claude Code（Issue #41 で選択肢を提示）
- 承認者: 所有者（2026-11-21 のセッション内の回答）
- 承認の証跡: セッション内の所有者の回答、Issue #41
- 変更内容:
  1. ホスティング: Vercel Pro（Hobby は規約上、非商用の個人利用に限られるため）
  2. データベース: Supabase Pro（所有者が契約済み）
  3. メール送信: Resend 無料プラン（1 日 100 通・月 3,000 通の上限内で運用。超える見込みになったら所有者が判断）
  4. 運営者名: 決定。値は個人情報のためリポジトリに書かず、Vercel の環境変数 `OPERATOR_NAME` に設定する
  5. Gate 0 の予算: 総額の上限 15,000 円。うち広告費は最大 10,000 円（広告 A・B 各 5,000 円まで）、残りはインタビュー・LP・予備費。追加の支出は所有者の承認が必要
  6. Gate 0 の暫定判定ルール: 所有者が提示（メール確認済み登録 20 人以上、確認済み登録単価 500 円以下、LP 登録率 5% 以上を参考指標、課題該当率・写真 2 回撮影許容率それぞれ有効回答者の 70% 以上、アンケート有効回答 最低 10 人、登録機能と計測に重大な不具合がない。合格・要改善・判断保留の 3 区分。数値は今回の実験のための仮の基準）。EXPERIMENT_PLAN.md 4.7 と `report:gate0` への反映は別 Issue（#43）で行う
  7. 判定ルールの数え方（2026-11-21、所有者が選択）:
     - 課題該当: 先延ばしの頻度が「ほぼ毎日」「週に数回」
     - 写真 2 回撮影の許容: 「受け入れられる」「条件によっては受け入れられる」（条件付きの割合も別に表示する）
     - 有効回答者（割合の分母）: その質問に回答し、「答えたくない」を選んでいない人。「わからない」は分母に残す
  8. サービスの月額（Vercel Pro・Supabase Pro）は総額 15,000 円に含めず、別に管理する。登録単価は広告費だけで計算する
  9. 解除済み登録: 一度確認した登録は確認済み登録人数に含め、そのうちの解除済みの人数を別に表示する
  10. 問い合わせ先: 決定（メールアドレス）。値はリポジトリに書かず、Vercel の環境変数 `OPERATOR_CONTACT` に設定する（確認メールとプライバシーポリシーで公開される）
  11. 登録データの保存期間（2026-11-21、所有者が Claude の推奨案を選択。手順書の付録 A）:
     - ① 確認済みの登録（メールアドレス・同意の記録・UTM）: 公開のお知らせを送った後 6 か月、または登録から 2 年の早い方で削除
     - ② 確認されなかった登録: 登録から 30 日で削除
     - ③ 配信停止した登録: 停止から 1 年で削除（同意・停止の記録を残す必要があるかは法務チェックリストで所有者が確認）
     - ④ 任意アンケートの回答: ① と同時に削除
     - ⑤ 計測イベント（個人を特定する情報なし）: Gate 0 の判断から 1 年で削除
       - 判断後に記録されたイベントは、記録から 1 年で削除（2026-11-24 に所有者が承認。判断後も LP の計測は続くため、
         永久に残る区分をなくす。Codex 指摘 PR #46）
     - 「1 年」「2 年」は暦の応当日で数える（365 日・730 日ではない。2 月 29 日の応当日がない年は 2 月 28 日）
     - ⑥ レート制限用の値: 現行のまま（1 日以内に削除）
     - 削除の実行: `npm run waitlist:purge` を週 1 回、所有者が実行する（2026-11-24 に所有者が承認。定期実行の仕組みは入れない。本番データの削除は毎回所有者が実行する）
- 変更理由: Gate 0 の本番公開（OPEN-7）と予算（OPEN-6 のうち Gate 0 分）を決めるため
- 影響する文書・コード: docs/gates/GATE_0_LAUNCH_RUNBOOK.md（新規）、COST_POLICY.md、PRODUCT_REQUIREMENTS.md（OPEN-6・OPEN-7）
- 承認（2026-11-24、所有者）: 集計の細部を承認
  - 登録単価の分母は広告 A・B 経由の確認済み登録（人数の基準 20 人は全体で数える）
  - 判断保留の候補にする条件は、広告費が未取得、必須の指標が判定不可、アンケートの有効回答が 10 人未満、LP 訪問が計測できない、確認記録の食い違い
- 保留:
  - 送信用ドメイン・LP のドメイン
  - 委託先（Supabase・Vercel・Resend）の所在国・保存地域、法務チェックリストの確認（確認後に `/privacy` の草案表示と `CONSENT_VERSION` の `-draft` を外す）

## D-014: Gate 0 のドメイン（ohuro-quest.com）
- 日付: 2026-11-24
- 状態: 決定（所有者が購入済み）
- 種別: サービス選定・費用
- 提案者: Claude Code（候補の空き状況と価格を Vercel で確認して提示）
- 承認者: 所有者（2026-11-24 のセッション内で「vercel で買います」と回答し、購入）
- 承認の証跡: セッション内の所有者の回答、Vercel のドメイン一覧（ohuro-quest.com、自動更新オン、期限 2027-11-24）、Issue #47
- 変更内容:
  1. LP のドメインは `ohuro-quest.com`（Vercel で購入。DNS は Vercel が管理。自動更新オン）
  2. メールの送信用ドメインはサブドメイン `mail.ohuro-quest.com`（Resend で認証する）
  3. 本番の `APP_BASE_URL` は `https://ohuro-quest.com`、送信元は `おふろクエスト <noreply@mail.ohuro-quest.com>`
  4. 広告の遷移先（`scripts/ads/ads.config.mjs` の `LP_URL`）は `https://ohuro-quest.com/`
  5. 費用: 購入時の Vercel の表示で 1 年あたり約 12 ドル（確定額は Vercel の請求で所有者が確認）。サービスの月額と同じく、Gate 0 の予算 15,000 円とは別に管理する（D-013 の 8）
- 変更理由: Resend の送信元の認証にドメインが必要なため。広告から来た人に、見慣れたドメインの LP を見せるため
- 影響する文書・コード: scripts/ads/ads.config.mjs、marketing/ads/*/copy.md、docs/gates/GATE_0_LAUNCH_RUNBOOK.md
- 保留: なし（D-013 の保留欄の「送信用ドメイン・LP のドメイン」はこの記録で決定）

## D-015: Gate 0 のコンセプト画像に画像生成 AI の素材を使う（D-012 の一部変更）
- 日付: 2026-11-24
- 状態: 決定（所有者がセッション内で選択）。2026-11-25、所有者が ChatGPT の規約で商用利用が可能なことを確認
- 種別: 素材の制作方針・ツール
- 提案者: Claude Code（A: 画像生成 AI／B: イラストレーター依頼／C: 組み合わせ を提示）
- 承認者: 所有者（2026-11-24 のセッション内で「A」と回答。Issue #54 に status:approved）
- 承認の証跡: セッション内の所有者の回答、Issue #54
- 変更内容:
  1. Gate 0 の LP・広告の「開発中のコンセプトイメージ」に限り、画像生成 AI（ChatGPT の画像生成。所有者が Plus プランの画面で生成）の素材を使う
  2. 生成は所有者が行い、Claude Code は取り込み・加工（背景の透過・512px の WebP）・台帳への記録（`art/characters.json`）を行う。API（従量課金）は使わない
  3. 有名な作品のモンスターに似ているおそれのある画像（yupurin）は取り込まない
  4. 種族の呼び名は「お湯わらし」（用語の仕様書への反映は #51）
  5. D-012 のうち、全画面 2D・3D 禁止・既存作品に似せない・案を見せてから実装する、は変えない。アプリ本体（Gate 3 以降）の素材の作り方は、改めて決める
- 変更理由: 参考イラストのような仕上がりを、手書きの SVG では出せないため。費用を増やさず、短い期間で Gate 0 の広告を出すため
- 影響する文書・コード: art/characters.json、art/prompts/、src/assets/characters/、src/app/page.tsx、art/src/room.svg、scripts/ads/render-ads.mjs、marketing/ads/
- 保留:
  - 生成物の権利の扱い（規約上の位置づけ）の記録（所有者）。商用利用は 2026-11-25 に確認済み
  - 線の色のばらつき（紺色・茶色）をそろえるか
  - awamoko の受け取りと、yupurin の作り直し

## D-016: 用語「お湯わらし」・属性・線の色・ガチャの品目数（仕様の統合。Issue #51）
- 日付: 2026-11-25
- 状態: 決定（所有者がセッション内で回答）。数値はすべて仮
- 種別: 仕様（用語・ゲームシステム・見た目の規格）
- 提案者: Claude Code（全仕様統合マスタープロンプトとの差分調査をもとに提案）
- 承認者: 所有者（2026-11-24〜25 のセッション内の回答。Issue #51 に status:approved）
- 承認の証跡: セッション内の所有者の回答、Issue #51
- 変更内容:
  1. ペットに当たるキャラクターの呼び名を「お湯わらし」（お風呂に住む精霊）とする。見た目はファンタジーな精霊・動物の姿
  2. 属性は「水・お湯・泡」（水→泡→お湯→水の順に有利）。表示の色は、水＝水色、お湯＝柔らかい赤、泡＝ごく薄い紫に緑のふち（仮）
  3. 役割は「こうげき・いやし・まもり」（仮）
  4. 画像の輪郭線は「こげ茶」に統一する（線が紺色の生成画像は、ChatGPT で作り直す）
  5. ガチャの初期品目は家具 12・衣装 8・お湯わらし 10 前後（仮）。1日の基本コイン上限 10、排出率 N60・R30・SR9・SSR1%（仮）
  6. バトルを要件に加える（Gate 4・MVP 後の拡張候補。BATTLE-1〜6）。キャラクター単品の価格案 480円（仮）
  7. Gate 0〜5 の定義を PRODUCT_REQUIREMENTS.md 3.6 にまとめる
- 変更理由: 所有者の全仕様統合マスタープロンプト（2026-11-24）と、その後の決定を、既存の文書に重複なく反映するため
- 影響する文書・コード: PRODUCT_REQUIREMENTS.md、GAME_DESIGN.md、docs/art/DESIGN_GUIDELINES.md。LP・広告の文言（「ペット」→「お湯わらし」）は別の Issue で変える
- 保留: 有利の度合いなどの数値、固有能力、泡の属性の残り2体、#27 の扱い

## D-018: LP の見た目を家具画像で作り直す（案B「銭湯ののれん」と初回だけの開始演出）
- 日付: 2026-12-03
- 状態: 承認（所有者が PR #68 に承認コメントを記載）。番号は、未マージの PR #56（D-016）・#58 と #62（D-017）と重ならないよう D-018 とした
- 種別: LP の見た目・素材
- 提案者: Claude Code（案A「湯上がりの和室」／案B「銭湯ののれん」／案C「最小の変更」と、開始演出の試作 v1〜v4 を提示）
- 承認者: 所有者（2026-12-03 のセッション内で案Bを選び、開始演出は「初回だけ」「画面全体（イ）」「くぐった後はのれんを残さない」「棒に固定したまま布だけ動かす」「柱を置かない・棒の端を見せない」「くぐる前は寒色の家の背景」と指示し、試作 v3 に「それでお願いします」。その後「できれば」として「布が折れてしわができるように」と依頼があり、v4 で実装（v4 の見た目は PR で確認を依頼）。Issue #66 に status:approved）
- 承認の証跡: 所有者の承認コメント https://github.com/biccuri5086-hash/ohuro/pull/68#issuecomment-7383336271 、セッション内の所有者の回答、Issue #66
- 変更内容:
  1. D-015 の方針（Gate 0 の LP・広告のコンセプト画像に限り、所有者が ChatGPT で生成した素材を使う）で、家具の画像も取り込む。所有者が 2026-12-03 にリポジトリのブランチへ置いた 5 枚のシート（4 種ずつ、計 20 種）から、LP で使う 12 種（のれんは棒・左右の布に分けて 3 枚）を切り出した。台帳は `art/furniture.json`
  2. LP は案B: ファーストビューに洗い場の場面（洗面台・露天風呂・風呂いす・かご・みずはね）、セクションの枠を湯の色（`#2f6f8f`）と波の帯に、「できること」の 3 つのアイコンと部屋の絵を家具の画像に。本文の色（クリーム色の背景）は変えない（色の調整は後日）
  3. 初回訪問だけ、全画面の開始演出「のれんをくぐる」を出す（約 3 秒・タップで飛ばせる・動きを減らす設定では出さない。初めは約 1.05 秒だったが、所有者が Preview を見て「早すぎてわからなかったので 3 秒ぐらいに」と依頼。ANIMATION_SPEC の「演出」（3 秒以内・スキップ可）として扱う）。2 回目以降に出さないため、閲覧者の端末の localStorage に印だけを残す（DATA_HANDLING.md）。所有者の指示（2026-12-03）で、プライバシーポリシー 5 章にも記載し、版を 2026-12-03-draft に上げた
  4. D-012 のうち、全画面 2D・3D 禁止・既存作品に似せない・案を見せてから実装する、は変えない
- 変更理由: 参考の家具画像に合わせて、LP を「お風呂」の雰囲気にそろえるため（所有者の依頼）
- 影響する文書・コード: art/furniture.json、src/assets/furniture/、src/components/lp/Furniture.tsx、src/components/lp/NorenIntro.tsx、src/app/page.tsx、src/app/globals.css、docs/art/README.md、docs/art/ANIMATION_SPEC.md、DATA_HANDLING.md
- 保留:
  - 実機での確認は、所有者がスマートフォンで 1 台（機種・OS の記録なし）。他の機種は未確認
  - 家具の生成に使ったプロンプトと、20 種のうち 19 種の生成日の記録がない

## D-019: Gate 1（写真チェックの技術実証）を Gate 0 の広告と並行して始める
- 日付: 2026-12-03
- 状態: 承認（所有者が PR #70 に承認コメントを記載。承認の範囲は #37〜#40）。番号は、未マージの PR #56（D-016）・#58 と #62（D-017）・#68（D-018）と重ならないよう D-019 とした
- 種別: 開発の進め方（Gate の順序）
- 提案者: Claude Code（Gate 2〜7 は前の Gate の結果・仕様の統合 #56・一括実装の禁止のため、並行は Gate 1 までと提示）
- 承認者: 所有者（2026-12-03 のセッション内で「並行してやってください」「ではブランチを分けてください」と回答。Issue #37 に status:approved）
- 承認の証跡: 所有者の承認コメント https://github.com/biccuri5086-hash/ohuro/pull/70#issuecomment-7383343762 （「#37〜#40 を進めてよい」を含む）、セッション内の所有者の回答、Issue #37
- 変更内容:
  1. Gate 0 の判定（広告の配信と集計）を待たずに、Gate 1 の作業（#37〜#40）を並行して進める
  2. Gate 1 は技術の確かめに限る。本番の LP・事前登録・データには触れない。試作ページは開発専用で本番に出さない（#38）
  3. Gate 1 の作業は、Gate 0 の作業と別のブランチ（`claude/issue-<番号>-…`）・別の PR で進める
  4. Gate 2 以降は、これまでどおり前の Gate の結果と所有者の承認を待つ（AI だけで次の Gate に進まない）
- 変更理由: 広告の配信・集計の期間（約 7 日）に、アプリ本体の前提になる写真チェックの技術の確かめを進めるため（所有者の依頼）
- 影響する文書・コード: docs/gates/GATE_1_CANDIDATES.md（#37）。Gate 1 の各 Issue
- 保留:
  - Gate 0 の判定が「要改善」「判断保留」になった場合に、Gate 1 の作業を続けるか（所有者）
  - G1-2 で比べる方式と、追加する依存の承認（所有者）

## D-020: 写真チェックの試作（G1-2）に MediaPipe と EfficientNet-Lite0 を使う
- 日付: 2026-12-03
- 状態: 承認（所有者が PR #71 に承認コメントを記載）
- 種別: 依存の追加（Gate 1 の試作）
- 提案者: Claude Code（① MediaPipe＋EfficientNet-Lite0 int8／② TensorFlow.js の MobileNet を、利用条件・大きさ・保守状況とともに提示）
- 承認者: 所有者（2026-12-03 のセッション内で、方式 A＋C を選び、部品は「①で進める」と回答。Issue #38 に status:approved）
- 承認の証跡: 所有者の承認コメント https://github.com/biccuri5086-hash/ohuro/pull/71#issuecomment-7383350111 、セッション内の所有者の回答、Issue #38
- 変更内容:
  1. 方式 A（画像分類）に `@mediapipe/tasks-vision` 1.2.3（Apache-2.0。版を固定し、毎日の試験版は使わない）と、EfficientNet-Lite0 int8（Apache-2.0。約 5.4MB）を使う。出所・ハッシュ・利用条件は `lab/assets.json` に記録する
  2. 方式 C（2 枚の比較）は部品を使わず、自前のコードで書く
  3. WASM とモデルは自分のオリジンから配る（外部の CDN から読み込まない）。WASM は build・dev の前に node_modules から写し、リポジトリに入れない
  4. 試作のページ（`/lab/photo-check`）は Vercel の本番では 404 にする。Preview（Vercel のログインが必要）では開ける
  5. MediaPipe には利用状況を odml.pa.googleapis.com へ送る処理があることを、ブラウザで確認した（約 60 秒ごと）。`/lab` では CSP の `connect-src 'self'` で止める
  6. しきい値（タオルらしさ 0.2、ハッシュの違い 6/64 以下かつ色の重なり 85% 以上で「ほぼ同じ」）はすべて仮
- 変更理由: G1-1（#37）の調査で、利用条件まで確認できたのが ① だけだったため。① は ② より軽く、更新も続いているため
- 影響する文書・コード: package.json、lab/assets.json、public/lab/models/、scripts/lab/、src/proxy.ts、src/lib/lab/、src/lib/photo-check/、src/components/lab/、src/app/lab/、next.config.ts、playwright.config.ts、DATA_HANDLING.md、SECURITY.md
- 保留:
  - 学習データ（ImageNet）の利用条件とモデルの利用条件の関係（未確認）
  - アプリ本体（Gate 2 以降）で使うかどうか。使う場合は、利用状況の送信を止める方法を改めて決める
  - 実機（iPhone Safari・Android Chrome）での速さ・メモリ（G1-3）
