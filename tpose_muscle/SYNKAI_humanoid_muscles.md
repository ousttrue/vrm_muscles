# SYNKAI\_humanoid\_muscles 拡張仕様 (Draft 0.1)

Dec 15, 2026 · @ousttrue

## 概要と設計方針

SYNKAI\_humanoid\_muscles は、VRM 1.0 ヒューマノイドのポーズを「ボーンごとの1軸回転（マッスル）の角度」の集合で表す glTF 拡張です。各マッスルは FK 回転 gizmo のリング1本と1対1に対応します。

- **ゼロ点は VRM 1.0 T-Pose**：全マッスル 0° のとき、ポーズは VRM 1.0 の T-Pose（正規化ボーンがすべて単位回転）と一致します。Unity Mecanim と異なり、ゼロ点がアバターの可動域設定に依存しません。
- **正準値は度数**：ポーズデータの値は度（deg）で持ちます。可動域 \[min, max\] はクランプと UI 用で、値の意味を変えません。そのため同じポーズデータがアバター間でそのまま通用します。
- **軸と合成順序はプロファイルで固定**：軸の向き・符号・gimbal 順序はプロファイル（既定は `synkai.default/0.1`）で決まり、モデルごとに変えられるのは可動域だけです。
- **名前は解剖学の語彙**：`leftUpperArm.abduction` のように「VRM ボーン名.運動名」とし、LLM や人間が読み書きしやすくします。
- **左右は鏡像**：左右の同名マッスルに同じ値を入れると、YZ 平面について鏡像の姿勢になります。
- **対象外**：目（VRMC\_vrm の lookAt が扱う）、顎（jaw。口の開閉は expression が扱う）、表情（expression）、hips の自由回転・位置（root として別に持つ）。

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
  "extensionsUsed": ["VRMC_vrm", "SYNKAI_humanoid_muscles"],
  "extensions": {
    "SYNKAI_humanoid_muscles": {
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

ポーズは「root + マッスル値（度）」で表し、JSON と軽量テキストの2つの書き方を持ちます。どちらも書かれていないマッスルは 0°（T-Pose）です。

### JSON

```json
{
  "format": "synkai.humanoidPose",
  "version": "0.1",
  "profile": "synkai.default/0.1",
  "root": { "position": [0, 0.92, 0], "rotation": [0, 0, 0, 1] },
  "muscles": {
    "leftUpperArm.abduction": -70,
    "rightUpperArm.abduction": -70,
    "leftLowerArm.flexion": 30,
    "head.rotation": 15
  }
}
```

- `root` は hips のワールド位置（m）と回転（クォータニオン xyzw）です。省略時は位置がモデルのレストポーズの hips 位置、回転が単位回転です。
- glTF 拡張内の `poses[].muscles` も同じ形です。
- Synkai のシーン同期では、この JSON をそのまま差分として送れます。

### 軽量テキスト

人間や LLM が読み書きするための行指向の表記です。

```
@profile synkai.default/0.1
root pos=0,0.92,0
leftUpperArm abduction=-70
rightUpperArm abduction=-70
leftLowerArm flexion=30
head rotation=15
# コメント
```

- 1行 = 1ボーン。ボーン名のあとに `マッスル=値` を空白区切りで並べます。
- `@profile` 行は省略可能で、省略時は既定プロファイルです。
- `root` 行は `pos=x,y,z` と `rot=x,y,z,w` を取ります。
- 値は度数の10進数です。範囲外は読み込み時にクランプします。
- 左右対称のポーズを短く書くため、`both.UpperArm abduction=-70` のように `both.` 接頭辞で left/right の両方に同じ値を入れる書き方を許します。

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
- 軸はプロファイルで固定のため、T-Pose の定義（特に親指の向き）を守っていないモデルでは、値どおりの見た目になりません。

### 未決事項

- [ ] マッスル値のアニメーションを glTF にどう格納するか（KHR\_animation\_pointer で値を直接動かすか、クォータニオンに焼くか）
- [ ] Unity Mecanim のマッスルとの対応表を付録にするか（載せるなら出典を明記）
- [ ] モデルごとに軸の微調整（親指など）を許すか
- [ ] 親指の curl 軸の傾き：T-Pose のボーン位置では、親指の長軸まわりの向き（爪の向き）が決まりません。実際の曲がる軸は、水平の t から手のひらの法線側へ傾くことがあります。傾きを固定値で決めるか、モデルごとに指定させるかを決めます。
- [ ] leftThumbMetacarpal に 3 つ目の自由度（対立に伴うねじれ）を加えるか：spread / curl だけでは、OK や指差しのように親指を他の指へ向ける姿勢で、ねじれの成分を表せません。
- 親指の 3 項目は、指のポーズが現行の VRM で普及し、問題が顕在化してから検討します。判断材料の候補：
  - 実際のモデルで親指が曲がる軸の測定
  - OpenXR の手のトラッキング（XR\_EXT\_hand\_tracking）の関節の向きの規約
  - Unity Mecanim の親指マッスルの軸
  - MMD のハンドポーズ集（17 ポーズ）を換算すると、親指で 36〜98° の回転が表せずに残ったこと（4 指は可動域の調整でほぼ収まった）
