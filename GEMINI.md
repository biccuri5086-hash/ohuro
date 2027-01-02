# GEMINI.md — Gemini（Antigravity CLI）向けの入口

このリポジトリの規約はほかの文書にある。ここには入口だけを書く（内容を写さない）。

- 実装を担当するとき: `CLAUDE.md` の 2〜5 章（承認範囲・絶対禁止事項・開発フロー・修正ループ）をすべて守る。違いは AGENTS.md の「実装・監査の担当の自動選定」
- 監査を担当するとき: `AGENTS.md`（監査者の立場・重大度・報告書式）。コードを変更・commit・push しない
- 引き継ぎを受けたとき: `docs/state/handoff/<ブランチ名の / を -- にしたもの>.md` と `git diff` だけを先に読む。リポジトリ全体は読まない
- 担当の決め方: `docs/harness/AGENT_ROUTING.md`（D-040・提案・未承認）
- モデルは残りの利用量が多いものを選び、使ったモデル名を PR 本文または監査結果に書く（D-039）
- 作業ブランチは `antigravity/` で始める。main への push・本番反映・課金・Gemini API キーでの実行はしない
- `.claude/` の権限設定と Bash ガードは Gemini では働かない。止められない操作も、`CLAUDE.md` 2・3 章に従って自分で止まる
- `CLAUDE.md` のツール名（Write/Edit・サブエージェント・send_later など）は Claude Code のもの。Gemini では同じ働きの機能に読み替え、無ければ本体で行う
