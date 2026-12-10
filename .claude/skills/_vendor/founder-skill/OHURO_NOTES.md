# founder-skill（外部スキル）の取り込みメモ

起業アイデアの検証用のスキル集を、**参照用の資料と計算の道具として**取り込んだもの（Issue #95。所有者が 2026-12-09 に「確認してくれれば取り込んでよい」と回答）。

| 項目 | 内容 |
|---|---|
| 出所 | https://github.com/Jakeschincariol/founder-skill |
| 取り込んだ版 | コミット `fd9385b0cfe1b96bebce3898fbd506d73eff5a9d`（2026-10-06） |
| ライセンス | MIT（同じフォルダの `LICENSE`。著作権表示を消さない） |
| 取り込んだもの | `skills/`（11 スキル・Python の道具 4 本・例）、`LICENSE`、`README.md`。テストとプラグインの設定は取り込んでいない |
| 変更 | このメモの追加と、`skills/founder-consumer/panel.py` の `init()` への 1 か所の修正だけ（回答が残っているフォルダへの再初期化を拒否する。古い回答が新しい集計に混ざるのを防ぐため。PR #103 の Codex の指摘による）。更新するときは、版を書き換え、差分を読んでから入れ、この修正を入れ直す |

## 確認したこと（2026-12-09、Claude Code が全ファイルを読んだ）
- Python の道具（`panel.py`・`unit_economics.py`・`van_westendorp.py`・`compile.py`）は標準ライブラリだけを使う。通信・外部コマンドの実行・秘密情報の読み取りはない。ファイルの読み書きは、指定した入出力のフォルダ（既定は `founder/`）の中だけ
- 指示文（SKILL.md）に、権限の変更・秘密情報の表示・外部への送信を求める記述はない
- 注意点:
  - `founder-consumer`（AI の想定顧客パネル）は、既定で**サブエージェントを 100 回**呼ぶ（Claude の利用量を使う）。`--quick` でも 20 回
  - 出力の既定の置き場所は `founder/`、通貨はドル、文章は英語
  - 実在の著者の本の考え方を「レンズ」として要約している（`founder-board/lenses.md`）。本人の発言として扱わない、と本文にも書かれている

## このリポジトリでの使い方（自動では読み込まれない）
`.claude/skills/_vendor/` の下は、Claude Code のスキルとして自動では読み込まれない（2 階層下のため）。
使うときは、自分たちの担当スキルが、手順・計算の道具として参照する。

| 担当（自分たちのスキル） | 参照するもの |
|---|---|
| `mkt-competitor-researcher`（ミサキ） | `skills/founder-competitors/SKILL.md` の手順（直接・間接・代わりの手段、不満の数え方） |
| `mkt-persona-panel`（カガミ） | `skills/founder-consumer/panel.py`（人物カードの配布・回答の検査・集計） |
| `ops-unit-economics`（ソロバン） | `skills/founder-cfo/unit_economics.py`（損益分岐・月ごとの試算・もしもの表） |
| `ops-business-review`（ミトオシ） | `skills/founder-board/lenses.md`（3 つの見方）と `skills/founder-launch/SKILL.md`（先に安い実験をする考え方） |

## 守ること（このリポジトリの決まりが優先）
1. 出力は `founder/` ではなく `docs/research/` の下に置く（道具の `--dir`・`--out` で指定する）
2. 想定顧客パネルを動かす前に、回数（サブエージェントの呼び出し数）を所有者に伝えて了承を得る。最初は少ない人数で試す
3. パネルの「買う率」・価格の答えは**需要の証拠にしない**。Gate 0 の判定・広告・LP に使わない。「利用者の声」として使わない
4. 価格・課金の形（PAY-1〜5）、予算、Gate の判断は決めない（所有者が決める）。道具の結果は判断材料として出す
5. `founder-marketing`・`founder-brand`・`founder-ops`・`founder-launch`・`founder-plan` は、そのままでは使わない（広告の配信・名前・公開の計画は、このリポジトリの Gate と承認の流れで扱う）。考え方を参考にするのは自由
6. 効果の断定・偽のレビュー・偽の緊急性を使わない（元のスキルにも同じ決まりがある）
