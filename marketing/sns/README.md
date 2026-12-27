# SNS 投稿のテンプレートと作り方

X は開発の裏側、Instagram は世界観のかわいさと「お風呂めんどくさい」あるある。
**このツールは画像・動画・文章を作るだけで、投稿も予約もしない。** 投稿は相談役が内容を見てから行う。

## 毎日の流れ（相談役の作業）
1. 届いた画像・動画・文章を見る（直したいところは、そのまま言葉で返せばよい）
2. Instagram: 動画（`reel.mp4`）はリール、画像（`1.png`〜）は順番に並べて投稿。`post.txt` を貼る
   - Instagram の中で流行りの曲を付けるときは、動画に入っている BGM の音量を下げる
3. X: `x.png` を付けて `post.txt` を貼る

## テンプレート
| 投稿先 | 型 | 埋めるもの | 使いどころ |
|---|---|---|---|
| Instagram | `reel`（1080×1920 の動画） | 4〜5 場面。各場面に「大きな文字」「キャラ」「動き」「背景」「吹き出し」 | あるある・キャラを動かす |
| Instagram | `cards`（1080×1350 の画像、複数枚） | 同上（動きは付かない） | めくって読むあるある・キャラ紹介 |
| X | `trouble` | 見出し・起きたこと・原因・直し方 | バグや失敗の話 |
| X | `shot` | 見出し・一言・スクショ 1 枚（`shot`） | 新しい画面を見せる |
| X | `before-after` | 見出し・一言・スクショ 2 枚（`before`・`after`） | 見た目を直した話 |

### あるあるの型（空欄を埋めるだけ）
| 場面 | 役目 | 例 |
|---|---|---|
| 1 | 図星を 1 つ。ここだけで「わかる」となる | お湯はり完了から／30分たった |
| 2 | 言い訳 | あと1本だけ |
| 3 | もう一押しの本音 | 入れば最高なのは／知ってる |
| 4 | かわいいオチ | で、出たくなくなる |

### トラブル投稿の型
起きたこと（見たまま）→ 原因（一言）→ 直し方（一言）→ 本文の最後に、正直な感想か質問。

選べる背景・キャラ・動きは `scripts/sns/assets.mjs`。動き: `breathe` 呼吸 / `hop` ぴょん / `sway` ゆらゆら / `sink` だらける / `pop` 登場 / `shake` ぷるぷる / `float` ふわふわ。
紫の丸い子（`kage`）は「めんどくさい気持ち」の役に使ってよい。名前は出さず、人を責める役にはしない（D-280-2）。
いまの絵は 1 枚絵なので、動かせるのは体全体だけ。まばたき・口・しっぽを別々に動かすには、パーツを分けた絵が要る。

## コマンド（Claude Code が使う）
```bash
npm run sns:render -- --day 1            # ネタ帳の 1 日目（Instagram と X を 1 件ずつ）
npm run sns:render -- ig-003 x-002       # 番号で指定
npm run sns:render -- --file 自作.json   # 新しく書いた 1 件（書式はネタ帳と同じ）
npm run dev                              # 別の画面で動かしておく（次の行のため）
npm run sns:shot -- /yado .sns-out/battle.png "#battle" "バトル開始"
```
出力は `.sns-out/<番号>/`（コミットしない）。撮影中はアプリの API と書き込みの通信を止める（訪問・登録の集計に混ぜないため）。Playwright（Chromium）と ffmpeg が要る。文字がはみ出すとエラーで止まる。
ネタ帳は `ideas-instagram.json`・`ideas-x.json`、毎日の自動作成の手順は [DAILY.md](DAILY.md)。

## 出してはいけないもの
- 秘密の値・メールアドレス・管理画面・利用者の情報・広告の数字が写ったスクショ、セキュリティの弱点
- 効果の断定（「入れるようになる」など）、健康の話、入らない人を責める・焦らせる・不潔と言う表現
- 公開済み・完成品に見せる表現、存在しない登録者数・レビュー、未決定の仕様
- 人物や入浴中の写真

一部は `tests/unit/sns-ideas.test.mjs` で機械的に確かめるが、網羅的ではない。最後は投稿する人が見る。

## プロフィールに貼る URL（広告の計測と混ざらないように分ける）
- X: `https://ohuro-quest.com/yado?utm_source=x&utm_medium=social&utm_campaign=organic&utm_content=x_profile`
- Instagram: `https://ohuro-quest.com/yado?utm_source=instagram&utm_medium=social&utm_campaign=organic&utm_content=ig_profile`

## 素材と権利
キャラ・背景は `art/characters.json`・`art/lp2.json`・`art/props.json` の台帳のもの。文字は OFL の Mochiy Pop One・Zen Maru Gothic（`@fontsource`）。
BGM は `scripts/sns/bgm.mjs` で合成した自作の音。
生成画像を SNS の投稿に使うことは D-280-1（DECISIONS.md）に記録している。`art/lp2.json` の絵は、ChatGPT の規約の確認が未実施のまま。
