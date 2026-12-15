# SYNKAI_humanoid_muscles WebGL デモ

glTF 拡張 `SYNKAI_humanoid_muscles`（Draft 0.1）を実際に触って検証するための、ブラウザで動くデモです。

**デモ: https://ousttrue.github.io/vrm_muscles/**

VRM のポーズを「マッスル」（1 ボーン × 1 軸の回転角、度数）で表します。全マッスル 0° が VRM 1.0 の T-Pose です。
仕様書は [`docs/SYNKAI_humanoid_muscles.md`](docs/SYNKAI_humanoid_muscles.md) を参照してください。

## lowerarm_twist

前腕のねじりを受け持つ新しいボーン `lowerarm_twist` が必要ではないか、という問題意識から、検証用に Claude で作成しました。

### 問題

現在の VRM Humanoid では、前腕をねじる（twist）動きは lowerArm か hand のどちらかの roll で表すしかありません。
実際の前腕には橈骨と尺骨の 2 本の骨があり、前腕をねじると橈骨が尺骨のまわりを回るため、ねじれは肘から手首にかけて分散します。
そのため、ボーン 1 本でねじると次のような破綻が起きます。

- lowerArm で twist すると、ねじれが肘に集中し、肘がねじ切れたように見える
- hand で twist すると、ねじれが手首に集中し、手首がねじ切れたように見える

肌が連続しているだけならあまり気になりませんが、衣装（袖の模様や縫い目など）によっては破綻が目立ちます。

### 方針

これを避けるために、constraint で別のボーンへ twist を分散させたいという需要があるようです。
そこで根本的な解決として `lowerarm_twist` ボーンを定義し、後方互換のために constraint による代替方法を明示します。

当初は VRM 1.1 で humanoid bone を追加できないかと考えていました。
しかし今は、`VRMC_humanoid_lowerarm_twist` のような追加拡張として定義し、その中で `VRMC_node_constraint-1.0` による代替方法を案内する形にしたいと考えています。
代替となる constraint の具体的な組み方は、複数ありうるかもしれません。

あわせて、この代替方法が UniVRM の実装で正しく動くことを確かめ、サンプルの VRM モデルを示せれば、実用的な提案になると考えています。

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

## 開発

Node.js が必要です。

```
npm ci            # 依存のインストール（package-lock.json に従う）
npm run dev       # 開発サーバー
npm run build     # 本番ビルド（dist/）
npm run preview   # ビルド結果の確認
npm test          # Vitest
npm run typecheck # tsc --noEmit
```

- 技術: TypeScript + Vite、three.js、@pixiv/three-vrm、Vitest。UI は素の DOM です。
- `src/muscles`（合成・左右導出・正規化・逆変換）と `src/pose`（パーサー）は three.js に依存しない純粋な TypeScript です。
- マッスル定義（軸・gimbal 順・既定可動域）は [`src/profile/synkai.default-0.1.json`](src/profile/synkai.default-0.1.json) にあります。
- 依存パッケージの監査記録: [`docs/dependency-audit.md`](docs/dependency-audit.md)
- `master` への push で GitHub Actions がビルドし、GitHub Pages にデプロイします。

## 既知の制約

- upperArm の flexion ±90° 付近で gimbal lock が起きます（仕様どおり）。
- 目は lookAt、口は expression の領分のため扱いません。
