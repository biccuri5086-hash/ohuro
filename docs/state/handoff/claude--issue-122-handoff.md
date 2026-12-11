# 引き継ぎ: claude/issue-122-handoff
- Issue: #122（status:approved を確認済み） / PR: 未作成
- 更新: 2026-12-11 02:50（UTC）
- 状態: 実装中
## 今わかっていること（事実）
- 引き継ぎファイルの規則とひな形: docs/state/handoff/README.md
- 検査: scripts/harness/handoff-check.mjs を policy-check.mjs から呼ぶ（CI の quality と PR Guard で動く）
- スキル ops-handoff-writer（ツナギ）を追加し、運営・自動化部の担当表・ORG_CHART・社長の部長表に反映
- ハーネスの変更のため、PR にラベル approved:harness-change が必要
## 次にやること
1. npm run verify を通す
2. Draft PR を作り、所有者に approved:harness-change の付与を頼む
3. CI 成功後、このファイルを archive へ移してから @codex review を依頼する
## 待っていること
- PR への approved:harness-change の付与（所有者）
## 未解決・推測
- CLAUDE.md に引き継ぎの手順を書くのは #124 の範囲。それまではスキルと README だけが手順の置き場
- 開始時に自動で読む仕組みは #125 の範囲
## 参照する決定
- なし（決定番号の方式は #123 で記録）
