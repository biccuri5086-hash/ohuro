# Wikimedia Commons からのタオル画像の収集（Issue #77）

`collect_commons_towels.py` は、Commons の `Category:Towels` 以下（2 段まで。幅優先で探索し、複数の経路があるカテゴリも浅い深さで訪れる）から、
ライセンスが CC0・パブリックドメイン・CC BY の画像だけを選び、幅 330px（Wikimedia の標準サムネイルサイズ）の縮小版と台帳（meta.json）を作る。

- 連絡先は環境変数 `WM_CONTACT` から読む（Wikimedia の規約で、自動取得は連絡先を名乗る）。スクリプトとリポジトリには書かない
- 実行例: `WM_CONTACT="<連絡先>" python3 -I scripts/lab/collect_commons_towels.py <出力フォルダ>`
- 出力（画像・台帳）は**リポジトリに入れない**。出力フォルダはリポジトリの外に置く
- CC BY-SA と NC（商用不可）は除く。人が写る画像の除外は、取得後に目で確認する
- 縮小画像の幅は Wikimedia の標準サムネイルサイズ（20・40・60・120・250・330・500・960・1280・1920・3840px。https://www.mediawiki.org/wiki/Common_thumbnail_sizes、2026-12-04 確認）から選ぶ（`WIDTH`）。標準外の幅（以前の 384px）は、1 件ごとに 10 分待つよう求める 429 を受けた
- 取得は 1 件ずつ 2 秒空ける（429 を避けるため）。429 のときはサーバーの Retry-After に従って待つ。ただし 300 秒（`MAX_WAIT`）より長く待つよう求められたら中止する
- 中止しても、その時点の台帳（meta.json）を書く。ライセンスで絞り込んだ一覧は `list_w<幅>.json` に保存し、再実行のときはそれを使って続きの画像だけを取る（一覧を取り直すときはこのファイルを消す）
- API の取得が 6 回続けて失敗したとき、または API がエラーを返したときは中止する（欠けた台帳を作らないため）。縮小画像を取れなかったものは meta.json の `downloaded: false` で分かる
- 画像のファイル名は Commons のファイル名と幅から決める（meta.json の `file`、例: `img/<SHA-1 の先頭 16 文字>_w<幅>.jpg`）。取り直しても別の画像や別の幅と取り違えない
