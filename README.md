# vrm_muscles

VRM Humanoid のポーズ表現を検証するためのリポジトリです。2 つの話題を扱っています。

| フォルダ | 内容 | デモ |
| --- | --- | --- |
| [`tpose_muscle/`](tpose_muscle/README.md) | glTF 拡張 `SYNKAI_tpose_muscles`（Draft 0.1）。T-Pose を 0° とするマッスルでポーズを表す。仕様書と WebGL デモの説明 | https://ousttrue.github.io/vrm_muscles/ |
| [`lowerarm_twist/`](lowerarm_twist/README.md) | 前腕のねじりを受け持つボーン `lowerarm_twist` の提案。VRM では VRMC_node_constraint による代替を自動で設定 | https://ousttrue.github.io/vrm_muscles/lowerarm_twist.html |
| [`tpose_muscle/thumb.md`](tpose_muscle/thumb.md) | 親指の問題（保留中）。ThumbMetacarpal に対立のねじれを足した 3 自由度版の実験 | https://ousttrue.github.io/vrm_muscles/thumb3dof.html |
| [`boxman/`](boxman/README.md) | 箱でできた人形（box マン）の仕様。パラメーターや VRM から作り、pose・expression・lookAt を表す | https://ousttrue.github.io/vrm_muscles/boxman.html |
| [`posing/`](posing/README.md) | box マンにポーズを付けるリグの実験（全身の IK、座り、手）。ポーズをテキストで保存し、ほかのデモにドロップできる | https://ousttrue.github.io/vrm_muscles/posing.html |
| [`blender/`](blender/README.md) | Blender の拡張機能。アーマチュアのポーズを、マッスルのテキストでコピー・貼り付けする | https://ousttrue.github.io/vrm_muscles/blender/ |
| [`faceanchor/`](faceanchor/README.md) | ARKit の face anchor（52 個の blendshape）で box マンの顔を動かす仕様と、VRM の expression・lookAt への変換例（実験） | https://ousttrue.github.io/vrm_muscles/faceanchor.html |

## 開発

Node.js が必要です。

```
npm ci            # 依存のインストール（package-lock.json に従う）
npm run models    # MediaPipe のモデルを public/mediapipe/ に取得（box man の画像推定用。sha256 照合）
npm run blender   # Blender の拡張機能と配布ページを public/blender/ に作成（Python 3.11 以上。Blender は不要）
npm run dev       # 開発サーバー
npm run build     # 本番ビルド（dist/）
npm run preview   # ビルド結果の確認
npm test          # Vitest
npm run typecheck # tsc --noEmit
```

- 技術: TypeScript + Vite、three.js、@pixiv/three-vrm、Vitest。UI は素の DOM です。
- 依存パッケージの監査記録: [`docs/dependency-audit.md`](docs/dependency-audit.md)
- `master` への push で GitHub Actions がビルドし、GitHub Pages にデプロイします。
