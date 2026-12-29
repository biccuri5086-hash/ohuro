# 引き継ぎ: claude/issue-122-handoff
- Issue: #122（status:approved を確認済み） / PR: #129
- 更新: 2026-12-11 12:25（UTC）
- 状態: 監査待ち
## 今わかっていること（事実）
- 引き継ぎファイルの規則とひな形: docs/state/handoff/README.md
- 検査: scripts/harness/handoff-check.mjs を policy-check.mjs から呼ぶ（CI の quality と PR Guard で動く）
- スキル ops-handoff-writer（ツナギ）を追加し、運営・自動化部の担当表・ORG_CHART・社長の部長表に反映
- ハーネスの変更のため、PR にラベル approved:harness-change が必要
- npm run verify 成功（428 件）。CI 全成功。PR Guard は approved:harness-change の付与後に成功
- CI 上で、自分のブランチ以外の引き継ぎファイルの変更を調べる検査（GITHUB_HEAD_REF）が動くことを確認
- Codex 1 回目（e7cb934）の指摘 3 件（git diff の引用符、ブランチ名なし、空ユーザー名の URL）を 749bedd で修正（各 1 回目）
## 次にやること
1. Codex の監査結果を読み、指摘があれば修正する（同じ指摘への修正は 2 回まで）
2. 指摘がなく監査ゲートが通ったら、所有者にマージを頼む
## 待っていること
- Codex の再監査（2 回目）と、所有者による指摘スレッドの解決
## 未解決・推測
- CLAUDE.md に引き継ぎの手順を書くのは #124 の範囲。それまではスキルと README だけが手順の置き場
- 開始時に自動で読む仕組みは #125 の範囲
## 参照する決定
- なし（決定番号の方式は #123 で記録）
