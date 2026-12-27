# SYNKAI\_tpose\_muscles 拡張仕様 (Draft 0.1)

Dec 15, 2026 · @ousttrue

## 概要と設計方針

SYNKAI\_tpose\_muscles は、VRM 1.0 ヒューマノイドのポーズを「ボーンごとの1軸回転（マッスル）の角度」の集合で表す glTF 拡張です。各マッスルは FK 回転 gizmo のリング1本と1対1に対応します。

- **ゼロ点は VRM 1.0 T-Pose**：全マッスル 0° のとき、ポーズは VRM 1.0 の T-Pose（正規化ボーンがすべて単位回転）と一致します。Unity Mecanim と異なり、ゼロ点がアバターの可動域設定に依存しません。
- **正準値は度数**：ポーズデータの値は度（deg）で持ちます。可動域 \[min, max\] はクランプと UI 用で、値の意味を変えません。そのため同じポーズデータがアバター間でそのまま通用します。
- **軸と合成順序はプロファイルで固定**：軸の向き・符号・gimbal 順序はプロファイル（既定は `synkai.default/0.1`）で決まり、モデルごとに変えられるのは可動域だけです。
- **名前は解剖学の語彙**：`leftUpperArm.abduction` のように「VRM ボーン名.運動名」とし、LLM や人間が読み書きしやすくします。
- **左右は鏡像**：左右の同名マッスルに同じ値を入れると、YZ 平面について鏡像の姿勢になります。
- **マッスルの対象外**：目（VRMC\_vrm の lookAt が扱う）、顎（jaw。口の開閉は expression が扱う）、表情（expression）、hips の自由回転・位置（root として別に持つ）。ポーズ表記では、視線と表情もマッスルと並べて書けます。

本拡張は Unity Mecanim の Humanoid Muscle に着想を得ていますが、マッスル名・軸・可動域は独自に定義しています。依存拡張は VRMC\_vrm（1.0）です。

## 座標系と符号規約

すべての軸は、T-Pose における正規化ボーンの座標系で定義します。T-Pose では正規化ボーンの軸がモデル空間の軸と揃っているため、軸はモデル空間のベクトルとして書けます。

| 軸 | 向き（モデル視点） |
| --- | --- |
| +X | モデルの左 |
| +Y | 上 |
| +Z | モデルの前（VRM 1.0 は +Z 向き） |

- 右手系、単位はメートルと度。
- 回転の正の向きは右手の法則（軸の正方向に親指を向け、指の巻く向き）。
- 各マッスルの軸ベクトルは「値が正のとき、名前が示す運動になる向き」に取ります。たとえば `leftUpperLeg.flexion` は軸 −X で、正の値で腿が前に上がります。
- 右側のマッスルは左側の軸から機械的に導きます。左の軸を (x, y, z) とすると、右の軸は (x, −y, −z) です。回転軸は擬ベクトルなので、X の鏡映で y, z 成分が反転します。これで同じ値が鏡像の姿勢になります。
- 体幹・首・頭など正中のボーンは左右の区別がなく、側屈とひねりの正は「モデルの左へ」と定めます。

## マッスルの定義と回転の合成

マッスルは「1本のボーンの、1本の軸まわりの回転角」です。1本のボーンには1〜3個のマッスルがあり、プロファイルが決める gimbal 順（外側 → 内側）で合成して、正規化ボーンのローカル回転にします。

ボーン b のマッスルを gimbal 順に (a₁, θ₁), (a₂, θ₂), (a₃, θ₃) とします。aᵢ は前節の T-Pose 座標系での単位軸、θᵢ は度数の値です。正規化ボーンのローカル回転 q\_b は次のとおりです。

```latex
q_b = Q(a_1, \theta_1) \, Q(a_2, \theta_2) \, Q(a_3, \theta_3), \qquad Q(a, \theta) = \left( a \sin\tfrac{\theta}{2},\ \cos\tfrac{\theta}{2} \right)
```

- 右から掛かる回転ほど内側です。内側のマッスルは、外側のマッスルで回された後の軸まわりに回ります（intrinsic 回転）。
- 外側のリングは親ボーンに固定され、内側のリングほどボーンと一緒に動きます。これは gimbal モードの回転 gizmo と同じ構造です。
- マッスルが2個以下のボーンは、定義のない自由度が常に 0° です。
- プロファイルにマッスルが1つもないボーンは単位回転のままです。
- hips はマッスルを持たず、root としてワールド位置とクォータニオンの自由回転を持ちます。

### 値の範囲と正規化

各マッスルは可動域 \[min, max\]（度、min ≤ 0 ≤ max）を持ちます。正準値は度数です。スライダー UI や Mecanim 風の入力のために、−1〜1 の正規化値 n との変換を次のように定めます。

- n ≥ 0 のとき θ = n × max、n < 0 のとき θ = n × (−min)。
- n = 0 は常に θ = 0°、つまり T-Pose です。
- min = 0 または max = 0 の側は動きません（例：膝の過伸展）。

編集ツールは範囲外の値を生成してはいけません（ユーザーが明示的に解除した場合を除く）。範囲外の値を読み込んだ再生側は、既定でクランプします。

## 既定プロファイル synkai.default/0.1

既定プロファイルは体幹・四肢・指で計89個（正中15、左右各37）のマッスルを定義します。下の表は正中と左側だけを載せ、右側は前述の鏡映規則で導きます。順は gimbal 順（1 = 外側）です。可動域は臨床的な関節可動域を T-Pose 基準に置き直した目安で、モデルごとに上書きできます。

| ボーン | 順 | マッスル | 軸（左） | 正の向き | min (°) | max (°) |
| --- | --- | --- | --- | --- | --- | --- |
| spine | 1 | flexion | +X | 前屈 | −30 | 40 |
| spine | 2 | lateral | −Z | 左へ側屈 | −30 | 30 |
| spine | 3 | rotation | +Y | 左を向く | −30 | 30 |
| chest | 1–3 | flexion / lateral / rotation | spine と同じ | spine と同じ | −20 | 20 |
| upperChest | 1–3 | flexion / lateral / rotation | spine と同じ | spine と同じ | −15 | 15 |
| neck | 1 | flexion | +X | うつむく | −40 | 40 |
| neck | 2 | lateral | −Z | 左へ傾ける | −30 | 30 |
| neck | 3 | rotation | +Y | 左を向く | −40 | 40 |
| head | 1–3 | flexion / lateral / rotation | neck と同じ | neck と同じ | neck と同じ | neck と同じ |
| leftShoulder | 1 | elevation | +Z | 肩をすくめる | −15 | 30 |
| leftShoulder | 2 | protraction | −Y | 肩を前へ出す | −15 | 15 |
| leftUpperArm | 1 | abduction | +Z | 腕を上げる（T-Pose から） | −85 | 90 |
| leftUpperArm | 2 | flexion | −Y | 腕を前へ振る | −60 | 135 |
| leftUpperArm | 3 | twist | +X | 内旋 | −90 | 90 |
| leftLowerArm | 1 | flexion | −Y | 肘を曲げる | 0 | 150 |
| leftLowerArm | 2 | twist | +X | 回内（親指が下へ） | −90 | 90 |
| leftHand | 1 | flexion | −Z | 掌側へ曲げる | −70 | 80 |
| leftHand | 2 | deviation | −Y | 親指側へ倒す | −30 | 20 |
| left{Index, Middle}Proximal | 1 | spread | −Y | 中指から離れる（Middle は親指側へ） | −20 | 20 |
| leftRingProximal | 1 | spread | +Y | 中指から離れる | −20 | 20 |
| leftLittleProximal | 1 | spread | +Y | 中指から離れる | −20 | 35 |
| left{Index, Middle, Ring, Little}Proximal | 2 | curl | −Z | 掌側へ曲げる | −30 | 90 |
| left{Index, Middle, Ring, Little}Intermediate | 1 | curl | −Z | 掌側へ曲げる | −10 | 110 |
| left{Index, Middle, Ring, Little}Distal | 1 | curl | −Z | 掌側へ曲げる | −20 | 90 |
| leftThumbMetacarpal | 1 | spread | −Y | 人差し指から離れる | −20 | 40 |
| leftThumbMetacarpal | 2 | curl | (√½, 0, −√½) | 掌側へ曲げる | −20 | 50 |
| leftThumbProximal | 1 | curl | (√½, 0, −√½) | 掌側へ曲げる | −10 | 60 |
| leftThumbDistal | 1 | curl | (√½, 0, −√½) | 掌側へ曲げる | −10 | 80 |
| leftUpperLeg | 1 | flexion | −X | 脚を前へ上げる | −30 | 120 |
| leftUpperLeg | 2 | abduction | +Z | 脚を外へ開く | −20 | 60 |
| leftUpperLeg | 3 | twist | −Y | 内旋（つま先が内へ） | −45 | 45 |
| leftLowerLeg | 1 | flexion | +X | 膝を曲げる | 0 | 150 |
| leftLowerLeg | 2 | twist | −Y | 内旋 | −20 | 20 |
| leftFoot | 1 | dorsiflexion | −X | つま先を上げる | −50 | 30 |
| leftFoot | 2 | inversion | −Z | 足裏を内側へ向ける | −20 | 35 |
| leftToes | 1 | flexion | +X | 指を曲げる | −40 | 30 |

補足：

- 親指の curl 軸は、VRM 1.0 T-Pose の親指の向き（X と +Z の中間、地面と平行）に直交する水平軸です。
- leftUpperArm は abduction を外側に置きました。腕を下ろした姿勢（abduction ≈ −80°）で gimbal lock が起きないようにするためで、代わりに flexion ±90°（腕を真前に伸ばした姿勢）で lock します。
- Middle の spread は中指自体の左右の振れで、正を親指側に固定します。
- 目（leftEye / rightEye）は VRMC\_vrm の lookAt に任せ、マッスルを定義しません。

## glTF 拡張スキーマ

拡張はモデル（VRM 1.0 の glTF）のルートに置き、使うプロファイルとモデル固有の可動域の上書きだけを持ちます。軸と gimbal 順はプロファイルが決めるので、ファイルには書きません。

```json
{
  "extensionsUsed": ["VRMC_vrm", "SYNKAI_tpose_muscles"],
  "extensions": {
    "SYNKAI_tpose_muscles": {
      "specVersion": "0.1",
      "profile": "synkai.default/0.1",
      "limits": {
        "leftUpperArm.abduction": { "min": -75, "max": 90 },
        "rightUpperArm.abduction": { "min": -75, "max": 90 }
      },
      "disabled": ["leftToes.flexion", "rightToes.flexion"],
      "poses": [
        { "name": "rest", "muscles": { "leftUpperArm.abduction": -70, "rightUpperArm.abduction": -70 } }
      ]
    }
  }
}
```

| プロパティ | 型 | 必須 | 内容 |
| --- | --- | --- | --- |
| specVersion | string | 必須 | 本拡張の版。現在 "0.1" |
| profile | string | 必須 | 軸・符号・gimbal 順・既定可動域を決めるプロファイル ID |
| limits | object | 任意 | マッスル名 → {min, max}（度）。書いたマッスルだけ既定値を上書きする。min ≤ 0 ≤ max |
| disabled | string\[\] | 任意 | このモデルで動かさないマッスル。値は常に 0° として扱い、gizmo のリングも出さない |
| poses | object\[\] | 任意 | モデル付属の名前付きポーズ。形式は次節の muscles と同じ |

- `extensionsRequired` には入れません。本拡張を知らないビューアは、VRMC\_vrm のモデルとして普通に読めます。
- VRMC\_vrm のヒューマノイドに存在しないボーンのマッスル（chest、toes、指など）は、自動的に disabled と同じ扱いです。
- プロファイル ID は「名前/版」の形式で、版が変わると軸や順序が変わりうることを意味します。プロファイル本体（全マッスルの軸・順序・既定可動域）は、本仕様の付属 JSON として配布します。

## ポーズ表記

ポーズの文書は、次のセクションからなります。JSON と軽量テキストの2つの書き方を持ちます。版は 0.2 です（glTF 拡張の specVersion とは別の番号）。

| セクション | 内容 |
| --- | --- |
| root | hips のワールド位置・回転 |
| muscles | マッスル値（度）。`parts` があれば、その部位だけ |
| expressions | VRM の expression の重み（0〜1） |
| lookAt | 視線の向き（度） |
| body | T-Pose の体形 |

- すべて任意です。**書かないセクションは「変更しない」** を意味します。
- 書いたセクションの中で書かれていない値は既定値です（マッスルは 0°、expression は 0、lookAt の yaw / pitch は 0°）。`"muscles": {}` は T-Pose です。
- マッスルの定義は体の回転だけのままです。expressions・lookAt・body は、同じ文書に並べて書けるようにしたものです。

### JSON

```json
{
  "$schema": "https://ousttrue.github.io/vrm_muscles/schema/pose-0.2.schema.json",
  "format": "synkai.humanoidPose",
  "version": "0.2",
  "profile": "synkai.default/0.1",
  "body": { "height": 1.58, "heads": 6.0 },
  "root": { "position": [0, 0.92, 0], "rotation": [0, 0, 0, 1] },
  "muscles": {
    "leftUpperArm.abduction": -70,
    "rightUpperArm.abduction": -70,
    "leftLowerArm.flexion": 30,
    "head.rotation": 15
  },
  "expressions": { "preset": { "happy": 0.6 }, "custom": { "BrowDownLeft": 0.3 } },
  "lookAt": { "yaw": 15, "pitch": -5 }
}
```

- `format` と `version` は必須、`profile` は省略すると既定プロファイルです。
- `$schema` は任意です。JSON Schema に対応したエディタ（VS Code など）で、名前の補完と、名前・型・範囲の検証が効きます。schema は `synkai.default/0.1` 用で、範囲は既定の可動域です。モデルごとの limits / disabled と、モデルが持つ custom expression の名前は検証できません。
- glTF 拡張内の `poses[].muscles` は、この muscles と同じ形です。
- Synkai のシーン同期では、この JSON をそのまま差分として送れます。

### root

- hips のワールド位置 `position`（m）と回転 `rotation`（クォータニオン xyzw）です。`position` の省略時はモデルのレストポーズの hips 位置、`rotation` の省略時は単位回転です。
- `"root": {}` は、レストの位置・回転なしに戻します。

### 部分ポーズ（parts）

`parts` を書いたポーズを**部分ポーズ**と呼びます。体の一部だけのポーズを、別のポーズに重ねるためのものです。省略時は全身のポーズです。

```json
{
  "format": "synkai.humanoidPose",
  "version": "0.2",
  "parts": ["legs"],
  "muscles": {
    "leftUpperLeg.flexion": 90, "rightUpperLeg.flexion": 90,
    "leftLowerLeg.flexion": 90, "rightLowerLeg.flexion": 90
  }
}
```

| 部位 | 部分木の根元（根元のボーンを含む） | 用途の例 |
| --- | --- | --- |
| legs | leftUpperLeg, rightUpperLeg | 座り姿勢 |
| leftHand / rightHand | その手の ThumbMetacarpal と、Index / Middle / Ring / Little の Proximal | 指のポーズ |

- 合成の規則は**部分木の上書き**です。部位の部分木のマッスルをすべて置き換え、書かれていないマッスルは 0° にします。部位の外のマッスルは変更しません。
- 複数のポーズは順に重ねます。同じ部位は後のポーズが勝ちます。
- `leftHand` / `rightHand` は指だけです。手首（Hand ボーン）のマッスルは含みません。
- 部位の外のマッスルは書けません（読み込み時にエラーとして報告し、無視する）。
- `parts` は 1 個以上の部位の配列です。両手なら `["leftHand", "rightHand"]` と書きます。
- `parts` が決めるのは muscles の範囲だけです。ほかのセクションは `parts` に関係なく書けます。
- 脚を曲げても hips の高さは変わりません。座るときの高さは体格と椅子で変わるので、`legs` のポーズでは root を省き、使う側で決めることを推奨します。

### expressions

- `preset` は VRM 1.0 のプリセット（happy, angry, sad, relaxed, surprised, neutral, aa, ih, ou, ee, oh, blink, blinkLeft, blinkRight）、`custom` はモデルが持つ custom expression です。
- lookUp / lookDown / lookLeft / lookRight は書けません。視線は lookAt で表します。プリセットと同じ名前を `custom` に書くこともできません。
- 重みは 0〜1 で、範囲外は読み込み時にクランプします。

### lookAt

- 視線の向きを head 基準の度数で表します。yaw は + がモデルの左（−180〜180）、pitch は + が上（−90〜90）です。
- 目のボーンを回すか expression を使うかは、モデルの VRMC\_vrm の lookAt に任せます。

### body

- box マンの体形のパラメーターです。`height`、`heads`、`shoulderWidth`、`hipWidth`、`armLength`、`legLength` を持ち、意味と省略時の値は [boxman](../boxman/README.md) §2 のとおりです。
- 長さは正の値、`heads` は 1 以上です。
- box マンのように体形を作れるもののための記述で、読み込んだ VRM の体形は変えません。

### 軽量テキスト

人間や LLM が読み書きするための行指向の表記です。

```
@profile synkai.default/0.1
body height=1.58 heads=6
root pos=0,0.92,0
leftUpperArm abduction=-70
rightUpperArm abduction=-70
leftLowerArm flexion=30
head rotation=15
expression happy=0.6 custom.BrowDownLeft=0.3
lookAt yaw=15 pitch=-5
# コメント
```

- 1行 = 1ボーン。ボーン名のあとに `マッスル=値` を空白区切りで並べます。
- `@profile` 行は省略可能で、省略時は既定プロファイルです。
- `@parts legs leftHand` の行で部分ポーズの部位を並べます。
- `root` 行は `pos=x,y,z` と `rot=x,y,z,w` を取ります。`root` だけの行は `"root": {}` と同じです。
- 値は度数の10進数です。範囲外は読み込み時にクランプします。
- 左右対称のポーズを短く書くため、`both.UpperArm abduction=-70` のように `both.` 接頭辞で left/right の両方に同じ値を入れる書き方を許します。
- `expression` 行の custom expression には `custom.` を付けます。名前の中の空白、`=`、`#`、`%` はパーセントエンコードします。`expression` だけの行は、すべての expression を 0 にします。
- `muscles` だけの行は、マッスルの行がなくても muscles セクションがあること（書かれていないマッスルは 0°）を表します。
- テキストには版を書きません。0.2 で足した行（`@parts`、`expression`、`lookAt`、`body`、`muscles`、`root` だけの行）が1つでもあれば 0.2、なければ 0.1 として読みます。

### 0.1 からの変更

- 0.1 は root と muscles だけを持ち、省略した root と muscles は「変更しない」ではなく既定値（レストの位置・T-Pose）でした。0.1 の文書はこの規則のまま読みます。
- `version` のない JSON は、0.2 で足したもの（parts、expressions、lookAt、body）があれば 0.2、なければ 0.1 として読みます。

## FK gizmoとの対応、変換、制約

### gizmo との1対1対応

有効なマッスル1つにつき、回転リングを1本出します。リング i をドラッグして変わるのは θᵢ だけです。

1. リングの中心はボーンの根元です。
2. リング i のワールド軸は、親ボーンのワールド回転 × Q(a₁, θ₁) … Q(aᵢ₋₁, θᵢ₋₁) で aᵢ を回したものです。外側のリングは親に固定、内側ほどボーンに追従します。
3. リング上に可動域 \[min, max\] の円弧と 0°（T-Pose）の目盛りを描き、ドラッグはその範囲でクランプします。
4. マッスルを持つボーンには自由回転（トラックボール）を出しません。自由回転を許すと、マッスルで表せない姿勢が生まれるためです。root（hips）だけは通常の移動・回転 gizmo を使います。
5. リングのラベルにはマッスル名と現在値（度）を出します。テキスト表記と同じ語彙なので、画面での操作がそのままテキストになります。

### 他の表現との変換

- **マッスル → クォータニオン**：前述の式で一意に決まります。結果は正規化ボーンの回転なので、three-vrm の VRMPose、VRMC\_vrm\_animation、glTF のアニメーションにそのまま渡せます。
- **クォータニオン → マッスル**：自由度が3のボーンは、gimbal 順のオイラー角分解で厳密に戻せます。自由度が3未満のボーンでは、マッスルで作った回転が元の回転に最も近くなる値（捨てる回転の角度が最小になる値）を選びます。表せない成分を捨てるため非可逆です。変換器は捨てた角度の大きさを報告すべきです。（3 軸に分解して余った軸を捨てる方法は、中間の角度が ±90° に近いと捨てる量が不必要に大きくなるため使いません。）
- **特異点付近の逆変換**：解が複数ある場合は、直前のフレームの値に最も近い解を選び、値の飛びを防ぎます。

### 既知の制約

- 可動域内で gimbal lock が起きるのは upperArm の flexion ±90° だけです。他のボーンは中間軸の可動域が ±90° に届きません。
- VRM には前腕のひねりボーンがないため、回内・回外は lowerArm の twist にすべて載ります。スキニングで手首がつぶれる場合は、ランタイム側で twist を分配します。
- 軸はプロファイルで固定のため、T-Pose の定義（特に親指の向き）を守っていないモデルでは、値どおりの見た目になりません（親指の問題は [thumb.md](thumb.md)）。

### 未決事項

- [ ] 手などを固定して全身を動かす書き方（手すりをつかむなど。部分ポーズとは別の機能）
- [ ] legs / leftHand / rightHand 以外の部位（腕、上半身など）
- [ ] body と体格が違うモデルに当てるときの、root の位置の補正
- [ ] 体形を全ボーンの T-Pose 位置で正確に書く方法
- [ ] 注視点を座標で書く lookAt
- [ ] マッスル値のアニメーションを glTF にどう格納するか（KHR\_animation\_pointer で値を直接動かすか、クォータニオンに焼くか）
- [ ] Unity Mecanim のマッスルとの対応表を付録にするか（載せるなら出典を明記）
- [ ] モデルごとに軸の微調整（親指など）を許すか
- [ ] 親指の curl 軸の傾き
- [ ] leftThumbMetacarpal に 3 つ目の自由度（対立に伴うねじれ）を加えるか
- 親指の 3 項目（軸の微調整・curl 軸の傾き・3 つ目の自由度）は、指のポーズが現行の VRM で普及し、問題が顕在化してから検討します。詳細と判断材料は [thumb.md](thumb.md) にまとめています。
