# 実装役・監査役の交代（Claude Code・Codex・Gemini）

- 決定: D-035（提案。所有者の承認で確定）
- 目的: 普段の Claude 中心の開発を続けながら、利用制限による中断と、同じ調査の繰り返しを減らす
- この文書は運用の正本。CLAUDE.md（4.6）と AGENTS.md はここを参照する

## 1. 担当の決め方

| 場面 | 実装 | 監査 |
|---|---|---|
| 指定なし（通常） | Claude Code | Codex |
| 所有者が「今回は Codex で実装」 | Codex | Claude Code |
| 所有者が「今回は Gemini で実装」 | Gemini | Codex（所有者が別に指定すればその AI） |
| 所有者が監査担当だけを指定（例:「監査は Gemini」） | 通常どおり | 指定された AI |
| Claude が上限に達した（候補） | Codex | Gemini |
| Codex が上限に達した（候補） | Claude Code | Gemini |

- 原則として **1 タスクにつき実装 1 者・監査 1 者**。実装した AI は同じタスクの監査役にならない。
- 上限時の組み合わせは**候補**であり、所有者の指定か、実際に表示された上限の表示があるときに使う。
  残量を取得できない場合は推測しない（「たぶん残っている」「そろそろ上限」で担当を変えない）。
- 実装の許可は、**指定された担当と、そのタスク（`status:approved` の Issue）の範囲**に限る。
  監査担当は監査中にコードを変更しない。指定されていない AI は、そのタスクのコードを変更しない。
- 実装の規約（禁止事項・承認が必要な操作・`npm run verify`）は、どの AI が実装しても CLAUDE.md に従う。
  Claude Code の権限設定・Bash ガード（`.claude/`）は Codex・Gemini には効かないため、CI と監査で確かめる。
- ブランチ名: `claude/issue-<番号>-<説明>`、`codex/issue-<番号>-<説明>`、`gemini/issue-<番号>-<説明>`。
  PR を作れば CI・PR Guard・Audit Gate はブランチ名に関係なく動く（`claude/**` 以外は Push だけでは CI が動かない）。

## 2. 記録（PR 本文の「担当」欄）

PR テンプレートの「担当」欄に、実装・監査の担当と監査の状態を書く。PR がまだない場合は引き継ぎ文に書く。

| 状態 | 意味 |
|---|---|
| 監査待ち | 実装とテストが終わり、監査担当がまだ確認していない（**別の AI が実際に確認するまでは必ずこれ**） |
| 指摘あり | 監査担当が指摘を返した。修正は実装担当が行う |
| 再監査待ち | 指摘に対応し、監査担当の再確認を待っている |
| 監査済み（指摘なし） | 監査担当が、記録した commit に対して指摘なしと返した |

状態は「どの commit に対してか」を必ず添える（例: `監査待ち（head 1a2b3c4）`）。新しい commit を足したら監査済みは無効。

## 3. 作業場所の受け渡し

監査担当が**同じ変更**を見られるようにする。どちらか一方を引き継ぎ文に書く。

1. **Push 済み**（推奨）: ブランチ名と commit SHA（`git rev-parse HEAD`）。監査担当はその SHA を取得して確認する。
2. **未コミットの変更を同じ作業フォルダで見る**: 所有者の PC 上の同じフォルダを監査担当のアプリで開く。
   引き継ぎ文に `git rev-parse HEAD` と `git status --short` の結果を書き、監査担当は開いたら同じ結果か確かめる。

注意: Claude Code のクラウドセッション（claude.ai/code）や Codex のクラウド作業は、所有者の PC とは別の場所にある。
そこでの未コミットの変更は、デスクトップアプリからは見えない。**Push してから**引き継ぐ。

## 4. 監査の進め方

- 起点は差分とテスト: `git diff origin/main...<SHA>`、実装担当が書いたテスト結果。必要な関連箇所だけ追加で読む。
- 観点・重大度は AGENTS.md（Review guidelines・重大度の定義）に従う。
- 指摘は 1 件ずつ「**該当箇所**（ファイル:行）・**起きる条件**・**影響**」を簡潔に書き、重大度を付ける。修正はしない。
- 結果は PR コメントに AGENTS.md の報告書式（`ohuro-audit` ブロック。`head` は確認した SHA）で残す。
  PR がない段階では、所有者が引き継ぎ文で実装担当に渡す。
- 再監査は**指摘への対応を中心**にする: `git diff <前回の SHA>..<新しい SHA>` と、指摘箇所の再確認。
  新しい差分が指摘と無関係な場所に広がっていれば、その部分も見る。
- 修正ループの上限（同じ指摘につき修正 2 回）は CLAUDE.md 5 章のとおり。

## 5. 自動で動く部分と、所有者が行う操作

| 組み合わせ | 監査の起動 | Audit Gate（マージ条件） |
|---|---|---|
| 監査が Codex | 実装担当が PR に `@codex review` とコメント → Codex が自動で監査 | **自動**。Codex の結果を読んで判定 |
| 監査が Claude Code | 所有者が引き継ぎ文を Claude Code に貼る（自動起動なし） | 自動では通過しない。所有者が監査コメントを確認し `audit:human-override` を付ける |
| 監査が Gemini | 所有者が引き継ぎ文を Gemini に貼る（自動起動なし） | 同上 |
| 実装が Codex | 所有者が PR にラベル `impl:codex` を付ける | Codex の監査結果は**採用されない**（自己監査の防止。D-035） |

- Claude Code と Gemini の監査コメントは所有者のアカウントで投稿される。PR 作成者と同じアカウントのため、
  Audit Gate はこれを信頼しない（`.github/audit-gate.json`）。そのため通過は所有者のラベル操作になる。
  この用途の `audit:human-override` は D-035 を記録とし、PR ごとの DECISIONS.md への追記は不要
  （PR の監査コメントを証跡とする）。それ以外の上書きは従来どおり記録が必要。
- **二重実行の防止**: 監査担当が Claude Code・Gemini のときは `@codex review` を依頼しない。
  監査担当が Codex のときは、Claude Code・Gemini に同じ監査を重ねて依頼しない。
- Codex は PR 本文・コメント中の `@codex` という文字に反応する（引用やコード表記の中でも。2026-12-11 に PR #128 のコメントと
  PR #132 の本文で、依頼していないのに Codex が応答したのを確認）。依頼するとき以外は PR 本文・コメントに `@codex` と書かない
  （書く必要があれば「codex review の依頼」のように `@` を付けない）。
- 確認済みの事実（2026-12-11、PR #132 の Codex の要約コメント）: Codex の設定では、`@codex review` のほか
  **PR を（Draft でなく）作成したとき**と **Draft を Ready にしたとき**にも自動で監査が始まる。
  選定スクリプトで依頼した PR を Ready にすると二重実行になり、Codex が実装した PR でも Codex の監査が走る
  （`impl:codex` で Audit Gate は採用しないが、Codex の利用枠は使う）。自動起動を止めるかは所有者が Codex の設定画面で決める。
  止めない間は、PR は Draft で作り、Ready にした後は選定スクリプトで Codex を依頼しない。
- 既知の問題（2026-12-11、PR #128・#132）: Codex が「指摘なし」で完了しても、要約の状態欄が `null` のままのことがあり、
  Audit Gate が「未解決の指摘あり」と誤判定する。修正は別の Issue で扱う。それまでは所有者が結果を確認して上書きする。
- Gemini の GitHub 連携（自動レビュー）はこのリポジトリでは使っていない（投稿の記録なし）。引き継ぎ文で運用する。
- 有料 API・外部サービスの追加契約は使わない（COST_POLICY.md）。

## 6. 引き継ぎ文（デスクトップアプリに貼る）

`< >` を埋めて貼る。長い説明は書かず、詳細は PR とこの文書に任せる。

### A. 実装の依頼（所有者 → 実装担当。Codex・Gemini で実装するとき）

```text
お風呂クエストのリポジトリで、Issue #<番号> を実装してください。あなたは今回の実装担当で、監査担当は <AI名> です。
規約は CLAUDE.md と docs/harness/ROLE_SWITCHING.md に従い、Issue の範囲外は変更しないでください。
ブランチ <codex|gemini>/issue-<番号>-<説明> で作業し、npm run verify を実行して、最後に下の「B. 監査の依頼」の形で報告してください。
```

### B. 監査の依頼（実装担当 → 監査担当）

```text
お風呂クエストの監査をお願いします。あなたは監査担当で、コードは変更しません（AGENTS.md・docs/harness/ROLE_SWITCHING.md 4章）。
- 期待する動作: <Issue #番号 の受け入れ条件を 1〜3 行で>
- 確認する差分: ブランチ <名前> の commit <SHA>（git diff origin/main...<SHA>）<未コミットなら: 作業フォルダ <場所>、HEAD <SHA>、git status の結果>
- テスト結果と未確認事項: <npm run verify の結果> / 未確認: <なければ「なし」>
指摘は「該当箇所・起きる条件・影響・重大度」で返し、最後に AGENTS.md の ohuro-audit ブロック（head は確認した SHA）を付けてください。
```

### C. 指摘の返却（監査担当 → 実装担当）

```text
お風呂クエストの監査結果です（commit <SHA>）。あなたは実装担当です。指摘ごとに修正し、npm run verify の後、「D. 再監査の依頼」の形で報告してください。
<指摘を貼る。指摘なしなら「指摘なし」>
```

### D. 再監査の依頼（実装担当 → 監査担当）

```text
お風呂クエストの再監査をお願いします（<n> 回目）。前回 <前回SHA> の指摘への対応を中心に確認してください。
- 対応: <指摘ID ごとに 1 行>
- 差分: git diff <前回SHA>..<新SHA>（ブランチ <名前>）
- テスト結果と未確認事項: <結果> / 未確認: <なければ「なし」>
```

## 7. 監査役の自動選定（D-036）

監査を始めるとき（CLAUDE.md 4章 9）に、実装担当が `scripts/harness/select-auditor.mjs` を実行して監査役を 1 者選び、起動する。
設定は `.github/auditor-selection.json`（閾値・情報の有効時間・候補順・起動方法）。

| 実装担当 | 第一候補 | 第二候補 |
|---|---|---|
| Claude Code | Codex | Gemini |
| Codex | Claude Code | Gemini |
| Gemini | Codex | Claude Code |

- 選び方: 監査開始時の残量で、取得できた枠（短期枠・週間枠など）が**すべて閾値より多い**候補を候補順で選ぶ。
  閾値の初期値は**残り 20% 以下なら次の候補**（所有者の運用上の仮設定。`lowRemainingThreshold`）。
- 残量が取れない・`maxQuotaAgeMinutes`（初期 60 分）より古い枠は「不明」。新しい残量で余裕を確認できた候補を優先し、
  そういう候補がいなければ、不明の候補を候補順で選ぶ。閾値以下と確認できた候補は選ばない。全員が閾値以下なら「監査待ち」。
- コンテキストウィンドウの空きは契約の利用残量ではないため、入力にあっても使わない。
- 利用上限で監査を完了できなかったときだけ、`--tried <監査役>` で 1 回だけ次の候補へ引き継ぐ。2 回目は「監査待ち」。
  有料 API・追加クレジットには自動で移らない。
- 記録: PR に「監査役の選定記録」（監査役・選定理由・対象の差分・監査結果欄と `ohuro-auditor-selection` ブロック）を投稿する。
  監査結果は、監査役の結果コメントと Audit Gate で更新されたものを正とする。

### 残量の取得元（2026-12-11 時点）

| AI | 取得元 | 状態 |
|---|---|---|
| Claude Code | クラウドセッションの `rate_limit_event`（`list_events`。`five_hour`・`seven_day` の使用率） | **実データで確認済み**。Claude Code のクラウドセッションからだけ取れる |
| Codex | 所有者の PC の Codex CLI のセッション記録（`~/.codex/sessions`、`--codex-sessions <dir>`） | 読み取り処理のみ。**実機では未確認**。クラウドからは取れない（不明扱い） |
| Gemini | なし | 常に不明。所有者が表示を見て `--quota` に書けば使う |

### 起動方法

| 監査役 | 起動 | 状態 |
|---|---|---|
| Codex | `--post` で PR に選定記録と `@codex review`（引き継ぎ文つき）を投稿 | **自動で動く**（Codex の GitHub 連携） |
| Claude Code | Claude Code のクラウドセッションが `create_session` で監査用セッションを作り、引き継ぎ文を渡す | Claude Code が実装担当のときは対象外。Codex・Gemini から自動起動する経路はない（所有者が引き継ぎ文を Claude Code に貼る） |
| Gemini | 引き継ぎ文を出力し、PR を「監査待ち」にする | 自動起動の経路なし。所有者が Gemini に貼る。Gemini Code Assist の GitHub アプリ等は未導入 |

### 実行例

```bash
node scripts/harness/select-auditor.mjs --implementer claude --quota quota.json --repo biccuri5086-hash/ohuro --pr 132 --branch claude/x --head <SHA> --expected "<受け入れ条件>" --tests "npm run verify 成功" --post
```

`quota.json` の形: `{"claude":[{"window":"five_hour","remaining":0.05,"observedAt":"<ISO>","source":"claude-rate-limit-event"}],"codex":[],"gemini":[]}`
