# faceanchor

ARKit の face anchor（52 個の blendshape の重み）で box マンの顔を動かす仕様と、VRM 1.0 の expression・lookAt への変換例です（実験、Draft 0.1）。

- **そのまま**：box マンの顔を blendshape の名前のまま動かします（§2）。左右の目・眉・口の端が別々に動きます。
- **変換**：expression のプリセットと lookAt に直します（§3）。ふつうの VRM を動かすためのものです。
- 52 個に当たる expression（`BrowDownLeft` など）を持つ VRM には、変換せずに入れます（§4）。

**デモ: https://ousttrue.github.io/vrm_muscles/faceanchor.html**（スライダー・見本の顔・webcam の重みを、「そのまま」と「変換」の 2 体の box マンで見比べる。VRM をドロップすると並べて動かす）

| 実装 | 内容 |
| --- | --- |
| `src/faceAnchor/arkit.ts` | 52 個の名前、左右の入れ替え |
| `src/faceAnchor/convert.ts` | VRM への変換（three.js に依存しない） |
| `src/vrm/boxmanFace.ts` | box マンの顔（`setFaceAnchor`） |

## 1. 入力

- ARKit の `ARFaceAnchor.BlendShapeLocation` の 52 個の名前と、0〜1 の重みです。範囲外は 0〜1 に収め、ない名前は 0、知らない名前は無視します。
- Left / Right は**本人の**左右です。鏡のように動かすときは、名前の末尾の Left と Right を入れ替えます（`jawLeft`、`mouthLeft` も）。
- MediaPipe の Face Landmarker も同じ名前で出します（`tongueOut` はなく、余分な `_neutral` は無視）。デモの webcam はこれを使います。
- 頭の位置と向きは扱いません（ポーズの neck / head の領分）。

## 2. box マンの顔

[boxman](../boxman/README.md) §5 の顔に、blendshape と同じ名前の morph target を 22 個足します。重み 1 の形は次のとおりです（長さは基準形の頭での値）。

| blendshape | 重み 1 の形 |
| --- | --- |
| `eyeBlink*` | その目のまぶたを閉じる |
| `eyeWide*` | その目の白目を 1.3 倍（まぶたも上の縁に付いて上がる） |
| `browDown*` | その眉の内側の端を 0.010 下げ、外側の端を 0.002 上げる |
| `browInnerUp` | 両方の眉の内側の端を 0.012 上げる |
| `browOuterUp*` | その眉の外側の端を 0.012 上げる |
| `jawOpen` | 口を縦 4 倍に開く（上の辺は動かさない。`aa` と同じ） |
| `jawLeft` / `jawRight` | 口を横へ 0.008 |
| `mouthLeft` / `mouthRight` | 口を横へ 0.012 |
| `mouthFunnel` | 口を横 0.7 倍、縦 2.5 倍 |
| `mouthPucker` | 口を横 0.4 倍、縦 1.5 倍 |
| `mouthStretch*` | 口を横 1.2 倍（左右それぞれ） |
| `mouthSmile*` / `mouthFrown*` | その側の口の端を 20° 上げる / 下げる |

morph target にしないもの：

- `mouthClose`：顎を開いたまま唇を閉じる量なので、`jawOpen` から引きます（0 より下にはしない）。
- `eyeLook*`：目のボーンを回します。片目ずつ、yaw = Out − In（外向き）、pitch = Up − Down。重み 1 で瞳が白目の端に来ます（boxman §6 の最大の角度）。
- 残りの 21 個（頬、鼻、舌、`eyeSquint*`、`jawForward`、唇の細かい動き）：box マンに部品がないので出しません。

規則：

- `eyeWide*` には（1 − 同じ目の `eyeBlink*`）を掛けます。閉じたまぶたが、大きくした白目を覆いきれないためです。
- face anchor を使う間は、expression と lookAt は見ません（混ぜると同じ動きが 2 回かかります）。やめると、最後に設定した expression と lookAt に戻ります。

## 3. VRM の expression と lookAt への変換例

52 個を VRM 1.0 のプリセットに減らします。左右の平均を avg、`jaw = max(0, jawOpen − mouthClose)`、`smile = avg(mouthSmile)`、`frown = avg(mouthFrown)`、`funnel = mouthFunnel`、`pucker = mouthPucker` とします。

| expression | 式 | 考え方 |
| --- | --- | --- |
| `blinkLeft` / `blinkRight` | `eyeBlinkLeft` / `eyeBlinkRight` | |
| `aa` | jaw × (1 − max(funnel, pucker)) | 唇を丸めていない分の開き |
| `oh` | funnel × max(jaw, 0.3) | 丸めた唇と開き。唇だけでも少し出す |
| `ou` | pucker × (1 − funnel) | すぼめた唇 |
| `ee` | avg(`mouthStretch`) × (1 − pucker) | 横に引いた唇 |
| `ih` | smile × (1 − jaw) × 0.5 | 口を閉じ気味の笑い |
| `happy` | smile × (1 − frown) | |
| `sad` | frown × (1 − smile) | |
| `angry` | avg(`browDown`) × (1 − smile) | 笑って眉が下がるのを怒りにしない |
| `surprised` | min(`browInnerUp`, avg(`eyeWide`)) | 眉と目の両方が動いたときだけ |

- 0.02 未満は 0 にします。
- `relaxed` は使いません。`blink` は左右別のものがあるので使いません。
- 目の向きは lookAt に入れます。両目の平均で、yaw = (OutLeft − InLeft + InRight − OutRight) / 2 × 30°（+ = モデルの左）、pitch = (avg(Up) − avg(Down)) × 25°（+ = 上）。`lookUp` などのプリセットには入れません（VRM の lookAt が、モデルの type に合わせて使う）。
- three-vrm の `lookAt.pitch` は + が下なので、符号を反転して入れます。
- 失われるもの：眉の左右差、口の左右差、顎と口の横の動き、寄り目、頬・鼻・舌。
- 感情の expression は、VRM の override の設定によって blink と口を弱めます（box マンは `blend`）。笑いながら話すと、口の動きが小さくなります。

[boxman](../boxman/README.md) §7.3（画像・webcam）の変換とは式が違います。あちらは口の形をそれぞれ独立に取り、`surprised` は平均です。§7.3 は変えていません。

## 4. ARKit の 52 個の expression を持つ VRM

「パーフェクトシンク」と呼ばれる、52 個に当たる custom expression を持つ VRM には、変換せずに重みをそのまま入れます。

- 52 個のうち 26 個以上の名前があれば、そのための VRM とみなします。
- expression の名前は、ARKit の名前の**先頭を大文字にしたもの**（`BrowDownLeft`）を正とします。広く使われている書き分けに合わせています（参考：[パーフェクトシンク表情調整TIPS](https://hinzka.hatenablog.com/entry/2021/05/05/233915)）。

  | もの | 名前 |
  | --- | --- |
  | 入力の重み（§1）、メッシュの blendshape（morph target。box マンも） | `browDownLeft`（ARKit のまま） |
  | VRM の expression（0.x の BlendShapeClip） | `BrowDownLeft` |

- 小文字始まりの expression を持つモデルも動くように、照合では大文字と小文字を区別しません。両方あれば大文字始まりのほうだけを使います。
- そのときはプリセットには入れません。同じ動きが 2 回かかるためです。
- `eyeLook*` は入れず、目は §3 の lookAt で動かします。

## 未決事項

- 重みの補正：推定した重みは、真顔でも 0 にならず（まばたき・眉の下がり）、目を閉じても 1 に届かないことがあります。人ごとに下限と上限を測って 0〜1 に伸ばすと合いやすくなりますが、ここでは行いません。
- boxman §7.3 の変換を §3 にそろえるか。
- §2・§3 の係数（見た目に合わせて調整してかまいません）と、§4 の 26 個という境目。
