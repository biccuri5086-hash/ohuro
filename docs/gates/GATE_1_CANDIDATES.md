# Gate 1 G1-1: 端末内の写真チェックの方式候補（調査）

| 項目 | 内容 |
|---|---|
| Issue | #37（G1-1）。全体管理は #36 |
| 調査日 | 2026-12-03（出典はすべてこの日に確認） |
| 状態 | 調査のみ。**どの方式が良いかは断定しない。** 試作（G1-2・#38）で確かめる項目を挙げる |
| 前提 | PHOTO-4（端末内で判定）・PHOTO-5（外部 AI API に送らない）・PHOTO-6/7（保存しない・すぐ消す）・PHOTO-8（入浴の証明として扱わない） |

この文書は「候補の比較」と「試作で確かめること」だけを書く。依存（npm パッケージ・モデルの重み）の追加は、
G1-2 で所有者の承認を得てから行う（Issue #37 の範囲外）。

## 1. 判定したいこと（整理）

PRODUCT_REQUIREMENTS.md 3.2 の「入浴前後にタオル等を 1 回ずつ、合計 2 回撮る」チェックで、端末内で判定できそうなことは次の 3 つ。

| 判定 | 内容 | 必要な技術 |
|---|---|---|
| J1 | 写っているのがタオル等の対象物か | 画像分類（決まった種類から選ぶ）または ゼロショット分類（言葉で指定した候補から選ぶ） |
| J2 | 入浴前と入浴後で、違う写真か（同じ写真の使い回し・連写でないか） | 2 枚の画像の比較（機械学習なしでも可） |
| J3 | 入浴後のタオルが使われた様子か（濡れ・しわ・置き場所の変化） | 難しい。ゼロショット分類や 2 枚の比較で手がかりになるかを試作で確かめる |

- どの判定も「入浴した証明」にはならない（PHOTO-8）。判定は「チェックの手助け」として扱う
- 人物が写った画像を集めない・使わない（PHOTO-3）。試作の画像は、所有者が自分で撮ったタオル等の写真だけを使う

## 2. 方式の候補（4 つ）

### 方式 A: 汎用の画像分類モデル（ImageNet の 1000 種類）で J1 を判定

- 例: MediaPipe Image Classifier（EfficientNet-Lite0）、TensorFlow.js の MobileNet
- 利点
  - モデルが小さく、速い見込み。MediaPipe の資料では EfficientNet-Lite0（入力 224×224）の CPU の推論時間が int8 で約 10 ms・float32 で約 24 ms（**資料の測定環境での値。ブラウザ・スマートフォンでの値ではない**）
  - 使い方が単純（画像を渡すと、種類ごとの確からしさが返る）
- 欠点・不明点
  - ImageNet の種類に「バスタオル（bath towel）」があるはずだが、**この調査では一覧で確かめていない（未確認）**。試作で、ラベルの一覧と実際の判定を確かめる
  - 決まった 1000 種類からしか選べない。「洗面器」「湯おけ」など、タオル以外の対象を足すには学習し直しが必要
  - 重みの利用条件: サンプルコードは Apache 2.0 だが、**学習済みの重みの利用条件は未確認**（TensorFlow Hub / Kaggle のモデルのページで確認が必要）。学習データ（ImageNet）の利用条件との関係も未確認

### 方式 B: ゼロショット分類（CLIP 系のモデル）で J1・J3 を判定

- 例: Transformers.js（ONNX Runtime Web で実行）で CLIP・SigLIP・MobileCLIP
- 利点
  - 「タオル」「濡れたタオル」「たたんだタオル」など、判定したい候補を言葉で指定できる。学習し直さずに対象を変えられる
  - J3（使われた様子）の手がかりを試せる可能性がある（**効くかどうかは不明。試作で確かめる**）
- 欠点・不明点
  - モデルが大きい。確認できたファイルの大きさ（Hugging Face のファイル一覧）
    - SigLIP base（Xenova/siglip-base-patch16-224）: 量子化した画像側 約 99.5 MB・文字側 約 111 MB
    - CLIP ViT-B/32（Xenova/clip-vit-base-patch32）: fp16 で約 304 MB（量子化版の大きさは未確認）
    - MobileCLIP2-S0: 画像側 約 11.4M・文字側 約 42.4M パラメータ（ブラウザ用のファイルの大きさは未確認）
    - 候補の文字（「タオル」など）は事前に計算しておけば、端末で動かすのは画像側だけにできる見込み（**未確認。試作で確かめる**）
  - 利用条件がモデルごとに違う
    - MobileCLIP: Apple 独自の利用条件（`apple-amlr` / `apple-ascl`）。**商用利用の可否は未確認**
    - SigLIP・CLIP の Xenova 版: モデルのページの利用条件の欄を**未確認**（元の Google / OpenAI のモデルのページで確認が必要）
  - 初回の読み込みが重い（数十〜数百 MB）。通信量・端末の保存容量への影響を試作で測る

### 方式 C: 2 枚の写真の比較（機械学習なし）で J2 を判定

- 例: 縮小した画像の「見た目のハッシュ」（perceptual hash）、色の分布（ヒストグラム）、構造の似ている度合い（SSIM）。自前の数十行のコードで書ける
- 利点
  - 依存が要らない（またはごく小さい）。利用条件の問題がない。速い見込み
  - 同じ写真の使い回し・ほぼ同じ連写を見つける手がかりになる
- 欠点・不明点
  - 何が写っているか（J1）は分からない
  - 明るさ・角度の違いで「違う写真」と判定されやすい／同じ場所で撮ると「似ている」と判定されやすい。しきい値は試作で決める（仮の値として設定に分ける）

### 方式 D: 組み合わせ（A または B ＋ C）

- J1 は A か B、J2 は C で判定する
- 利点: 判定の役割を分けられる。C は軽いので、A・B の重さはそのまま
- 欠点: 判定の結果の組み合わせ方（どれか 1 つが失敗したときの扱い）を決める必要がある。失敗時の救済は OPEN-1・PHOTO-10（未確定）

## 3. 実行の土台（ランタイム）の候補

| 土台 | 実行方法 | iPhone Safari・Android Chrome | 利用条件 | 備考 |
|---|---|---|---|---|
| MediaPipe Tasks（`@mediapipe/tasks-vision`） | WASM（GPU を使う設定もある） | 未確認（試作で確かめる） | パッケージの利用条件は**未確認**（資料のサンプルコードは Apache 2.0） | 資料の例は WASM を外部 CDN（jsDelivr）から読み込む。**本番では自前で配信する必要がある** |
| ONNX Runtime Web（`onnxruntime-web`） | WebGPU か WASM を選ぶ。WebGPU がなければ WASM に切り替えるのが一般的な使い方 | WebGPU は Safari 26（iOS 26）から対応との記事あり。古い iOS は WASM のみの見込み | 未確認（ONNX Runtime 本体は MIT の見込み。**未確認**） | 方式 B の土台 |
| Transformers.js | ONNX Runtime Web の上で動く。`device: "webgpu"` / `"wasm"` | 同上 | 未確認 | ゼロショット分類の部品がある。既定ではモデルを Hugging Face から読み込むため、**自前の配信に切り替える設定が必要** |
| TensorFlow.js（`@tensorflow-models/mobilenet`） | WebGL / WASM / WebGPU | 未確認 | Apache 2.0（jsDelivr のパッケージ表示） | 方式 A の別の土台 |

- **外部 CDN から実行時に読み込まない**（Issue #37 の条件）。WASM・モデルの重みは、Vercel から自前で配信する
- オフラインで動くか: どの土台も、一度読み込んだ後は端末内で動く見込み。Service Worker でのキャッシュの扱いは試作で確かめる（**未確認**）
- WebGPU の対応状況は資料によって食い違う（Safari 26 で対応という Google の記事と、Safari は不安定という記事がある）。**WebGPU を前提にせず、WASM で動くことを基本にする**のが安全

## 4. 試作（G1-2）で確かめること

| # | 確かめること | 測り方（案） |
|---|---|---|
| T1 | J1: タオルの写真を「タオル」と判定できる割合と、タオル以外（洗面器・床・壁など）を誤ってタオルと判定する割合 | 所有者が撮ったタオル等の写真（人物なし）で測る。枚数と撮影条件を記録する |
| T2 | J2: 同じ写真・連写・別の写真を区別できるか | 方式 C のしきい値を変えて測る |
| T3 | J3: 入浴前後のタオルの違い（濡れ・しわ）の手がかりになるか | 方式 B の候補の言葉を変えて測る。**効かない可能性がある** |
| T4 | 推論時間 | iPhone（Safari）・Android（Chrome）の実機で測る。機種と OS を記録する |
| T5 | 初回の読み込みの大きさと時間、メモリの使用量 | 実機とブラウザの開発者ツールで測る |
| T6 | 画像が端末の外に出ないこと | 開発者ツールの通信の記録で、画像の送信がないことを確かめる（G1-3・#39） |
| T7 | 撮影した画像がすぐ消えること | 画像を持つ変数・Canvas・Blob URL を判定後に解放しているかをコードで確かめる |

## 5. 所有者に決めていただくこと（G1-2 の着手前）

1. 試作で比べる方式（例: A と C、または B と C）
2. 追加する依存（パッケージ・モデルの重み）。追加の前に、利用条件・保守状況・大きさを記録して承認を得る
3. 試作に使う写真の用意（所有者が撮ったタオル等の写真。人物なし。リポジトリにはコミットしない）

## 6. 出典（2026-12-03 確認）

- MediaPipe Image Classifier の資料（モデル・推論時間・npm パッケージ・WASM の読み込み）: https://ai.google.dev/mediapipe/solutions/vision/image_classifier
- EfficientNet-Lite（TensorFlow ブログ）: https://blog.tensorflow.org/2020/03/higher-accuracy-on-vision-models-with-efficientnet-lite.html
- TensorFlow.js MobileNet（パッケージの利用条件の表示）: https://www.jsdelivr.com/package/npm/@tensorflow-models/mobilenet
- ONNX Runtime Web の WebGPU: https://onnxruntime.ai/docs/execution-providers/WebGPU-ExecutionProvider.html
- ONNX Runtime Web（WebGPU と WASM）: https://opensource.microsoft.com/blog/2024/02/29/onnx-runtime-web-unleashes-generative-ai-in-the-browser-using-webgpu/
- Transformers.js の WebGPU の案内: https://huggingface.co/docs/transformers.js/guides/webgpu
- WebGPU の主要ブラウザ対応（Safari 26）: https://web.dev/blog/webgpu-supported-major-browsers
- WebGPU と WASM の比較（日付不明の記事）: https://www.sitepoint.com/webgpu-vs-webasm-transformers-js/
- MobileCLIP（Apple）: https://github.com/apple/ml-mobileclip 、https://huggingface.co/apple/mobileclip_s0_timm
- SigLIP（Transformers.js 用）: https://huggingface.co/Xenova/siglip-base-patch16-224
- CLIP ViT-B/32（Transformers.js 用）: https://huggingface.co/Xenova/clip-vit-base-patch32

## 7. 未確認の点（まとめ）

- ImageNet の種類にバスタオルがあるか（一覧での確認）
- 各モデルの重みの利用条件（MediaPipe の EfficientNet-Lite、SigLIP、CLIP）と、MobileCLIP の商用利用の可否
- `@mediapipe/tasks-vision`・`onnxruntime-web`・Transformers.js の利用条件（パッケージの LICENSE で確認）
- iPhone Safari・Android Chrome での実際の動作・速度・メモリ（実機で測る）
- ゼロショット分類で、文字側を事前計算して画像側だけを端末で動かせるか
