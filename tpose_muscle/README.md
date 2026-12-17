# tpose_muscle — SYNKAI_humanoid_muscles

VRM のポーズを「マッスル」（1 ボーン × 1 軸の回転角、度数）で表します。全マッスル 0° が VRM 1.0 の T-Pose です。
仕様書は [`SYNKAI_humanoid_muscles.md`](SYNKAI_humanoid_muscles.md) を参照してください。

**デモ: https://ousttrue.github.io/vrm_muscles/**

## できること

- VRM 1.0 / 0.x モデルの読み込み（ドラッグ＆ドロップ。0.x は +Z 向きに回転して扱う）
- モデルを読み込む前は、体形の目安となる box マンを表示
- ボーンを選ぶと、マッスルごとの回転リング（gimbal 順、可動域の扇形付き）を表示し、ドラッグで角度を変更
- マッスル値をスライダー（-1〜1 の正規化値）と度数で表示・編集
- ポーズを軽量テキスト表記と JSON 表記で表示・編集し、画面と双方向に同期
- ポーズのコピー／貼り付け、プリセット（T-Pose、A-Pose、腕下ろし など。モデルの拡張に含まれるポーズも）
- 現在のポーズを `.vrma`（VRMC_vrm_animation 1.0）で保存
- `.vrma` をドロップすると、その第 1 フレームのポーズを読み込み

VRM モデルは同梱していません。手元の `.vrm` をドロップしてください。ファイルはブラウザ内だけで処理され、どこにも送信されません。

## 操作

| 操作                   | 内容                                         |
| ---------------------- | -------------------------------------------- |
| 左クリック（体・関節） | ボーンを選択（もう一度クリックで解除）       |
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

JSON:

```json
{ "format": "synkai.humanoidPose", "version": "0.1", "profile": "synkai.default/0.1",
  "root": { "position": [0, 0.92, 0], "rotation": [0, 0, 0, 1] },
  "muscles": { "leftUpperArm.abduction": -70 } }
```

## 実装

- `src/muscles`（合成・左右導出・正規化・逆変換）と `src/pose`（パーサー）は three.js に依存しない純粋な TypeScript です。
- マッスル定義（軸・gimbal 順・既定可動域）は [`src/profile/synkai.default-0.1.json`](../src/profile/synkai.default-0.1.json) にあります。

## 既知の制約

- upperArm の flexion ±90° 付近で gimbal lock が起きます（仕様どおり）。
- 目は lookAt、口は expression の領分のため扱いません。
