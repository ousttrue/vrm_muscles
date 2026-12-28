# tpose_muscle — SYNKAI_tpose_muscles

VRM のポーズを「マッスル」（1 ボーン × 1 軸の回転角、度数）で表します。全マッスル 0° が VRM 1.0 の T-Pose です。
仕様書は [`SYNKAI_tpose_muscles.md`](SYNKAI_tpose_muscles.md) を参照してください。
Unity Mecanim のマッスルとの対比（どちらにどのマッスルがあるか）は [`mecanim.md`](mecanim.md) にあります。

**デモ: https://ousttrue.github.io/vrm_muscles/**

## できること

- VRM 1.0 / 0.x モデルの読み込み（ドラッグ＆ドロップ。0.x は +Z 向きに回転して扱う）
- モデルを読み込む前は、体形の目安となる box マンを表示
- ボーンを選ぶと、マッスルごとの回転リング（gimbal 順、可動域の扇形付き）を表示し、ドラッグで角度を変更
- マッスル値をスライダー（-1〜1 の正規化値）と度数で表示・編集
- ポーズを軽量テキスト表記と JSON 表記で表示・編集し、画面と双方向に同期
- ポーズのコピー／貼り付け、プリセット（T-Pose、A-Pose、腕下ろし など。モデルの拡張に含まれるポーズも）。T-Pose は root（hips の位置・回転）も初期姿勢に戻し、ほかのプリセットは今の root を保つ。「座り（脚だけ）」「グー（両手だけ）」などの部分ポーズは、今のポーズに重なる
- 現在のポーズを `.vrma`（VRMC_vrm_animation 1.0）で保存
- `.vrma` をドロップすると、その第 1 フレームのポーズを読み込み
- ポーズのテキスト（`.txt`）・JSON（`.json`）をドロップして読み込み（[ポーズ付けのデモ](../posing/README.md) で保存したものなど）

VRM モデルは同梱していません。手元の `.vrm` をドロップしてください。ファイルはブラウザ内だけで処理され、どこにも送信されません。

## 操作

| 操作                   | 内容                                         |
| ---------------------- | -------------------------------------------- |
| 左クリック（体の部位） | ボーンを選択（もう一度クリックで解除）       |
| 左クリック（背景）     | 選択解除                                     |
| 左ドラッグ（リング）   | そのマッスルの角度を変更（可動域でクランプ） |
| 中ドラッグ             | カメラの平行移動                             |
| 右ドラッグ             | カメラの回転                                 |
| ホイール               | ズーム                                       |
| hips を選択            | root の移動・回転 gizmo                      |
| スライダー操作         | そのボーンを選択                             |

## ポーズ表記

軽量テキスト:

```
@profile synkai.default/0.1
root pos=0,0.92,0
leftUpperArm abduction=-70
both.LowerArm flexion=10
# コメント
```

- 書かれていないマッスルは 0°。`both.` は左右両方に同じ値を入れます。
- 範囲外の値は読み込み時にクランプし、警告を出します。
- 部分ポーズ（`@parts legs`、`@parts leftHand` など。その部位だけを上書きする）、`expression`、`lookAt`、`body` の行も書けます。

JSON:

```json
{ "$schema": "https://ousttrue.github.io/vrm_muscles/schema/pose-0.2.schema.json",
  "format": "synkai.humanoidPose", "version": "0.2", "profile": "synkai.default/0.1",
  "root": { "position": [0, 0.92, 0], "rotation": [0, 0, 0, 1] },
  "muscles": { "leftUpperArm.abduction": -70 } }
```

- `$schema` があると、VS Code などで名前の補完・説明と、名前・型・範囲の検証が効きます。
- schema はプロファイルから `npm run schema` で生成します（`src/schema/poseSchema.ts` → `public/schema/`）。古いままだとテストが失敗します。
- デモは部分ポーズを今のポーズに重ねます。expressions・lookAt・body は [box man のデモ](https://ousttrue.github.io/vrm_muscles/boxman.html) で反映します（マッスルのデモでは検証だけ）。

## 名前と日本語の対応

データ・テキスト表記・gizmo のラベルは英語の名前が正です。UI では横に日本語を添えます（対応表は [`src/ui/ja.ts`](../src/ui/ja.ts)）。
運動名は **正の値の向き** を表します（例: `abduction` を負にすると内転）。右側は左の鏡像なので同じ語です。

### ボーン

日本語は「骨名（通称）」です。手足の通称は、そのボーンのマッスルが回す関節です（LowerArm → 肘）。
英語名から部位がわかりにくいボーンには、英語別名（knee など）も添えます。

| VRM ボーン                      | 英語別名      | 日本語               |
| ------------------------------- | ------------- | -------------------- |
| hips                            | pelvis        | 骨盤（root）         |
| spine                           | waist         | 腰椎（腰）           |
| chest                           |               | 胸椎（胸）           |
| upperChest                      |               | 上部胸椎（胸の上部） |
| neck                            |               | 頸椎（首）           |
| head                            |               | 頭蓋骨（頭）         |
| {left,right}Shoulder            | collarbone    | 鎖骨（肩の付け根）   |
| UpperArm                        | shoulder      | 上腕骨（肩）         |
| LowerArm                        | elbow         | 前腕骨（肘）         |
| Hand                            | wrist         | 手根骨（手首）       |
| UpperLeg                        | hip joint     | 大腿骨（脚の付け根） |
| LowerLeg                        | knee          | 下腿骨（膝）         |
| Foot                            | ankle         | 足根骨（足首）       |
| Toes                            |               | 趾骨（つま先）       |
| LowerArm（実験ページ）          | elbow         | 尺骨（肘）           |
| LowerArmTwist（実験ページのみ） | forearm twist | 橈骨（前腕のひねり） |

実験ページ（`lowerarm_twist.html`）では前腕のひねりが LowerArmTwist に移るので、LowerArm を尺骨、LowerArmTwist を橈骨と呼びます。

指は「指名 骨名（通称）」です（例: `leftIndexIntermediate` = 左人差し指 中節骨（第二関節））。

| 指                                                     | 節           | 英語別名 | 日本語             |
| ------------------------------------------------------ | ------------ | -------- | ------------------ |
| Thumb 親指                                             | Metacarpal   |          | 中手骨（付け根）   |
| Thumb 親指                                             | Proximal     |          | 基節骨（第二関節） |
| Thumb 親指                                             | Distal       |          | 末節骨（第一関節） |
| Index 人差し指 / Middle 中指 / Ring 薬指 / Little 小指 | Proximal     | knuckle  | 基節骨（付け根）   |
| 同上                                                   | Intermediate |          | 中節骨（第二関節） |
| 同上                                                   | Distal       |          | 末節骨（第一関節） |

### マッスル（運動名）

| ボーン                                 | 運動名                       | 日本語                 | 正の向き                                                                    |
| -------------------------------------- | ---------------------------- | ---------------------- | --------------------------------------------------------------------------- |
| spine / chest / upperChest             | flexion / lateral / rotation | 前屈 / 左側屈 / 左回旋 | 前屈 / 左へ側屈 / 左を向く                                                  |
| neck / head                            | flexion / lateral / rotation | 前屈 / 左側屈 / 左回旋 | うつむく / 左へ傾ける / 左を向く                                            |
| Shoulder                               | elevation / protraction      | 挙上 / 前方突出        | 肩をすくめる / 肩を前へ出す                                                 |
| UpperArm                               | abduction / flexion / twist  | 外転 / 屈曲 / 内旋     | 腕を上げる / 腕を前へ振る / 内旋                                            |
| LowerArm                               | flexion / twist              | 屈曲 / 回内            | 肘を曲げる / 親指が下へ                                                     |
| Hand                                   | flexion / deviation          | 掌屈 / 橈屈            | 掌側へ曲げる / 親指側へ倒す                                                 |
| 指 Proximal・ThumbMetacarpal           | spread / curl                | 外転 / 屈曲            | 中指から離れる（Middle は親指側、Thumb は人差し指から離れる）/ 掌側へ曲げる |
| 指 Intermediate・Distal・ThumbProximal | curl                         | 屈曲                   | 掌側へ曲げる                                                                |
| UpperLeg                               | flexion / abduction / twist  | 屈曲 / 外転 / 内旋     | 脚を前へ上げる / 外へ開く / つま先が内へ                                    |
| LowerLeg                               | flexion / twist              | 屈曲 / 内旋            | 膝を曲げる / 内旋                                                           |
| Foot                                   | dorsiflexion / inversion     | 背屈 / 内反            | つま先を上げる / 足裏を内側へ向ける                                         |
| Toes                                   | flexion                      | 屈曲                   | 指を曲げる                                                                  |

正中の lateral / rotation だけは左右がなく、正は「モデルの左へ」です。

## 実装

- `src/muscles`（合成・左右導出・正規化・逆変換）と `src/pose`（パーサー）は three.js に依存しない純粋な TypeScript です。
- マッスル定義（軸・gimbal 順・既定可動域）は [`src/profile/synkai.default-0.1.json`](../src/profile/synkai.default-0.1.json) にあります。

## 既知の制約

- upperArm の flexion ±90° 付近で gimbal lock が起きます（仕様どおり）。
- 親指は軸の定義に未解決の問題があり、検討を保留しています（[thumb.md](thumb.md)）。ThumbMetacarpal に twist を足した 3 自由度版の実験ページ（`thumb3dof.html`）があります。
- 目は lookAt、口は expression の領分のため扱いません。
