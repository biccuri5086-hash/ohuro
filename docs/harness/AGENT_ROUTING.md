# AI の担当の自動選定と引き継ぎ（D-040・提案）

Claude Code を優先して実装担当を決め、利用枠が少ないときは Codex → Gemini（Antigravity CLI）へ切り替える仕組み。
監査担当も残量から選び、実装に関わった AI には監査させない。判定は通常のプログラム（`scripts/harness/agent-router.mjs`）で行い、
担当を選ぶために AI を起動しない。設定の正本は `.github/agent-routing.json`（しきい値・上限はすべて仮）。

この文書は必要なときだけ読む（常時読み込む CLAUDE.md には要点だけを置く）。

## 1. 選び方

| 項目 | 規則 | 設定 |
|---|---|---|
| 実装担当 | Claude Code → Codex → Gemini の順で、残量が **30% 以上**と確認できた最初の AI | `implementer.order`・`minRemaining: 0.3` |
| 全員が不足 | 新規実装を待機。最も早いリセット時刻を表示する | — |
| 監査担当 | Claude 実装 → Codex（予備 Gemini）／Codex 実装 → **Antigravity（Gemini）だけ**（予備なし。不足なら監査待ち。D-039）／Gemini 実装 → Codex（予備 Claude）。残量 **10% 以上** | `auditor.chains`・`minRemaining: 0.1` |
| 自己監査 | そのタスクの実装・修正に関わった AI はすべて監査候補から外す。監査は 1 回につき 1 つの AI | — |
| 複数の利用枠 | 短期枠・週間枠などのうち、**対象モデルに適用される最も少ない残量**で判断する。別モデル専用の枠（例: `seven_day_sonnet`）は対象外 | `agents.claude.model` |
| 残量が不明 | 推測しない。確認できた候補を先に選ぶ。不明の候補を選ぶかは設定（実装: 選ばない／監査: 確認できた候補がいなければ選ぶ） | `allowUnknown` |
| 古い情報 | 取得から 60 分を超えた情報・リセット時刻を過ぎた枠は不明扱い | `quota.maxAgeMinutes` |
| 上限に達した AI | 上限に達した後に取得した残量で回復を確かめるまで、選び直さない | — |
| 従量課金の防止 | 従量課金の鍵（`ANTHROPIC_API_KEY`・`OPENAI_API_KEY`・`CODEX_API_KEY`・`GEMINI_API_KEY`・`GOOGLE_API_KEY`）が環境にある AI は選ばない（値は読まない） | `agents.*.billingEnvVars` |

しきい値を変えるときは `.github/agent-routing.json` の数値だけを直し、`docs/decisions/` に記録する（ハーネスの変更のため `approved:harness-change`）。

## 2. 残量の取得元

| AI | 取得元（公式に提供される手段） | 取得のしかた | 確認状況（2026-12-12） |
|---|---|---|---|
| Claude Code（クラウド） | セッション管理ツール `list_events`（kinds: `rate_limit_event`）が返す残量のイベント | Claude が結果をファイルに保存し `quota claude --event-file <ファイル>` | **実機で確認**（5 時間枠・週間枠の使用率とリセット時刻を取得）。項目名の公開文書はなく、変わりうる |
| Claude Code（手元の PC） | ステータスラインに渡される JSON の `rate_limits`（公式文書あり） | 任意設定: 自分の `.claude/settings.local.json` の `statusLine` に `node scripts/harness/agent-router.mjs statusline` | 未検証（版によって欠けるという報告あり。欠けたら不明扱い） |
| Codex | Codex App Server の `account/rateLimits/read`（`codex app-server`、標準入出力の JSONL） | `quota codex`（所有者の PC で。Codex のログインは Codex 自身が使う） | 模擬サーバーでのみ確認。実機は未検証（この環境に Codex がない）。項目名は `codex app-server generate-json-schema` で確かめる。Windows では `cmd.exe /d /s /c` で起動し、時間切れは `taskkill /t /f` で子ごと終える（引用と終了は模擬で確認。実機は所有者の PC で確かめる） |
| Gemini（Antigravity CLI） | `agy usage`（非対話の残量表示。v1.5.22 以降とされる） | `quota gemini`（所有者の PC で） | 模擬の出力でのみ確認。実際の書式は未検証。読めない行は使わず不明扱い。見出しは数字のない表の見出し行だけから読み、別の行で上書きしない。リセット時刻はタイムゾーン（`Z`・`±hh:mm`）つきだけ読む。Windows の起動と終了は Codex と同じ |

認証情報ファイルの読み取り・非公開 API の直接呼び出しはしない。取得は **タスク開始時と担当交代時** だけ行う（常時の監視はしない）。
取得結果は `.agent-router/quota/<AI>.json`（コミットしない）に、取得時刻・リセット時刻・取得元と一緒に保存する。

## 3. 流れとコマンド

```bash
node scripts/harness/agent-router.mjs quota all          # Codex・Gemini の残量を取得（PC）。Claude は --event-file か statusline
node scripts/harness/agent-router.mjs status             # 残量・取得時刻・リセット時刻の一覧
node scripts/harness/agent-router.mjs start --task "<目的>" --slug issue-<番号>-<説明> --issue <番号> --repo biccuri5086-hash/ohuro
node scripts/harness/agent-router.mjs event impl-limit --done "<完了>" --remaining "<未完了>" --tests "<結果の要約>" --next "<次>"
node scripts/harness/agent-router.mjs event impl-done --tests "<結果の要約>"
node scripts/harness/agent-router.mjs event audit-result --critical 0 --high 1 --medium 0   # 3 つの件数は必須（0 件は 0 と書く。数値以外は拒否）
node scripts/harness/agent-router.mjs select auditor --implementer claude [--branch <ブランチ>]  # --branch がなければ現在のブランチ。決められなければ止まる
node scripts/harness/agent-router.mjs event fix-done
node scripts/harness/agent-router.mjs event audit-limit
node scripts/harness/agent-router.mjs event retry        # 待機中のタスクを、取り直した残量で再選定
node scripts/harness/agent-router.mjs show               # 今のブランチの状態
node scripts/harness/agent-router.mjs overlap --repo biccuri5086-hash/ohuro   # ほかの PR と同じファイルを変更していないか
```

| 状態 | 意味 | 次 |
|---|---|---|
| 実装中 / 修正中 | 担当 1 つが作業中 | 完了 → `impl-done` / `fix-done`、上限 → `impl-limit` |
| 監査待ち（auditing） | 監査担当を起動した | 結果 → `audit-result`、上限 → `audit-limit` |
| 監査待ち（audit-waiting） | 監査担当がいない | 残量を取り直して `retry` |
| 人の判断待ち | 実装担当がいない・修正 2 回で解決しない・交代の上限・監査の結果がよい（マージの判断） | 所有者に報告 |

- 重大な指摘（Critical・High）があれば実装担当へ戻す（その担当が使えなければ、今回の監査担当を除いた次の実装候補）。自動修正は **最大 2 回**。
  Medium だけのときは自動修正せず、所有者の判断に回す（AGENTS.md の重大度の定義）
- 実装担当の交代は 2 回まで、監査担当の交代は 1 回まで（上限を超えたら所有者に報告／監査待ち）
- Audit Gate（監査 3 回で停止）・`@codex review` の回数制限（cost-policy.json）は今までどおり働く
- **ブランチ名と担当を合わせる**: Audit Gate は信頼する監査担当をブランチ名で決める（D-039）。`start --slug` は選ばれた実装担当の接頭辞
  （`claude/`・`codex/`・`antigravity/`）でブランチ名を作る。`--branch` の接頭辞が選ばれた担当と合わなければ、状態を残さずに止める。
  途中の引き継ぎでは既存のブランチと PR をそのまま使う
- `codex/` ブランチでは、Audit Gate が信頼する Antigravity 以外を監査に選ばない（`auditor.branchRules` の `only`）。
  Audit Gate が信頼しない監査担当を選んだときは、選定の理由に「所有者が確かめて `audit:human-override` を判断」と出る
- 利用上限に達した AI は、上限より後に取得した**有効な（不明でない）**残量で回復を確かめるまで選び直さない

## 4. 引き継ぎ

`start`・`event` のたびに `docs/state/handoff/<ブランチ>.md`（Issue #122 の書式・60 行以内）を書き直す。
中身は **目的・完了した作業・未完了の作業・変更ファイル（最大 30 件）・テスト結果（最大 400 文字の要約）・次に必要な作業** と、
機械可読の状態（`<!-- ohuro-route ... -->`）だけ。会話の履歴・ログ全文は入れない。秘密情報らしき文字列があれば書き出しを止める
（引き継ぎ文に加えて、全文を保存する状態の JSON `.agent-router/tasks/*.json` も検査する。`secret-scan:allow` の印は無効にして検査する）。
変更ファイルは `git diff --name-only -z` と `git status --porcelain -z --untracked-files=all` から読む（git が失敗したら空にせず止める）。
新しい担当は、このファイルと `git diff` だけを読んで続ける（リポジトリ全体は読まない）。

## 5. 同時編集・二重起動の防止

- **1 タスク = 1 ブランチ = 同時に 1 担当**。担当は状態に記録し、ほかの AI はそのブランチに push しない
- 同じブランチで `start` を二重に実行すると拒否する。状態に合わないイベントも拒否する
- `start --repo` は、ほかの作業中の PR と同じファイルを変更していないかを GitHub で確かめ、重なれば開始しない
- ルーターの実行は `.agent-router/lock` で 1 つに限る（30 分で期限切れ）

## 6. 自動でできること・できないこと

| 自動 | 手動（理由） |
|---|---|
| 残量の評価・担当の選定・待機の判断・状態の記録・引き継ぎファイル・依頼文の作成 | Codex・Gemini の CLI の起動（この環境に CLI がなく、非対話で安全に起動する方法が未検証のため。依頼文を所有者が貼る） |
| Codex の監査の起動（`--post --repo --pr` で PR に `@codex review`。D-008 で動作確認済みの方法） | 予備の監査担当（Claude 実装の予備 Gemini・Gemini 実装の予備 Claude）の結果の Audit Gate への反映（Audit Gate が信頼するのは `codex/` 以外では Codex のボット、`codex/` では所有者のアカウントの `ohuro-audit` だけ。D-039。予備の監査が通ったときは所有者が結果を確かめて `audit:human-override`） |
| Claude の残量の取得（クラウド）。`codex/` の PR の監査結果は Antigravity が `ohuro-audit` の書式で投稿し、Audit Gate（D-039 の `branchAuditors`）が読む | Codex・Gemini の残量の取得（所有者の PC で `quota` を実行） |
| 実行中の AI が上限に達したことの判定（文言の照合 `isLimitMessage`） | 上限で止まった AI からの `impl-limit` の実行（止まった AI は自分で実行できないことがあるため、所有者か次の担当が実行） |

## 7. 元の運用に戻す

この仕組みを使わなければ、今までどおり（Claude Code が実装・Codex が監査）。ファイルを消す必要はない。
完全に外すときは、`scripts/harness/agent-router.mjs`・`agent-quota.mjs`・`.github/agent-routing.json`・
`tests/harness/agent-router.test.mjs`・`tests/harness/fixtures/fake-codex-app-server.mjs`・本書・`GEMINI.md` を削除し、
CLAUDE.md 4.6・AGENTS.md の追記を戻す PR を作る（ハーネスの変更・テストの削除のため `approved:harness-change`・`approved:test-removal`）。
