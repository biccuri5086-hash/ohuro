# Wikimedia Commons からのタオル画像の収集（Issue #77）

`collect_commons_towels.py` は、Commons の `Category:Towels` 以下（2 段まで。幅優先で探索し、複数の経路があるカテゴリも浅い深さで訪れる）から、
ライセンスが CC0・パブリックドメイン・CC BY の画像だけを選び、幅 384px の縮小版と台帳（meta.json）を作る。

- 連絡先は環境変数 `WM_CONTACT` から読む（Wikimedia の規約で、自動取得は連絡先を名乗る）。スクリプトとリポジトリには書かない
- 実行例: `WM_CONTACT="<連絡先>" python3 -I scripts/lab/collect_commons_towels.py <出力フォルダ>`
- 出力（画像・台帳）は**リポジトリに入れない**。出力フォルダはリポジトリの外に置く
- CC BY-SA と NC（商用不可）は除く。人が写る画像の除外は、取得後に目で確認する
- 取得は 1 件ずつ間を空ける（429 を避けるため）。429 のときはサーバーの Retry-After に従って待つ
- API の取得が 6 回続けて失敗したとき、または API がエラーを返したときは中止する（欠けた台帳を作らないため）。縮小画像を取れなかったものは meta.json の `downloaded: false` で分かる
- 画像のファイル名は Commons のファイル名から決める（meta.json の `file`）。取り直しても別の画像と取り違えない
