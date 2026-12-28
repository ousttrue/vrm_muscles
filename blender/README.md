# VRM Muscles for Blender

ヒューマノイドのアーマチュアのポーズを、[マッスルのテキスト表記](../tpose_muscle/SYNKAI_tpose_muscles.md#ポーズ表記)でコピー・貼り付けする Blender の拡張機能です。
[ポーズ付けのデモ](../posing/README.md)など、このリポジトリの Web デモと同じテキストをやり取りできます。

**配布ページ: https://ousttrue.github.io/vrm_muscles/blender/** （Blender 4.2 以降）

## インストール

配布ページのボタンを Blender のウィンドウにドラッグ＆ドロップします。
または、プリファレンスの「エクステンションを入手」で、次のリモートリポジトリを追加します。追加しておくと、更新も Blender から受け取れます。

```
https://ousttrue.github.io/vrm_muscles/blender/index.json
```

## 使い方

アーマチュアを選択し、3D ビューのサイドバー（N キー）の「VRM Muscles」タブから使います。ポーズモードの「ポーズ」メニューにもあります。

| 操作 | 内容 |
| --- | --- |
| コピー | 今のポーズを `synkai.default/0.1` のテキストでクリップボードに入れる。コンストレイントの結果も含む |
| 貼り付け | クリップボードのテキストでポーズを付ける。自動キー挿入がオンなら、キーフレームも打つ |
| 腰（root）も含める | オフにすると、コピーでは root を書かず、貼り付けでは腰を動かさない |
| 部分だけコピー | 脚・両手・左手・右手の部分ポーズ（`@parts`）をコピーする。貼り付けると、その部位だけが変わる |

- 書かれていないセクションは変更しません。範囲外の値や読めない行は、行番号付きの警告にして、ほかの行を反映します。警告は情報エディターで確認できます。
- `synkai.lowerarm_twist/0.1` と `synkai.thumb3dof/0.1` のテキストも読めます（既定のプロファイルに読み替える）。
- `expression`、`lookAt`、`body` の行は使いません。JSON 表記には対応していません。

## 対応するアーマチュア

ヒューマノイドのボーンの対応は、次の順に探します。

1. [VRM Add-on for Blender](https://github.com/saturday06/VRM-Addon-for-Blender) の設定（VRM 1.0 / 0.x）
2. humanoidio の設定
3. ボーン名からの推定：VRM の名前（`leftUpperArm`、`UpperArm.L` など）、VRoid Studio（`J_Bip_L_UpperArm`）、Mixamo（`mixamorig:LeftArm`）

条件と制限:

- **レスト位置が T-Pose** であること。レスト位置をマッスル 0° とみなすためです。腕や脚が 15° を超えてずれていると警告します（A-Pose のモデルでは値がずれます）。
- hips・head・左右の UpperLeg が必要です。ほかのボーンはなくてもかまいません。
- 親子の順序が VRM と同じであること。間に別のボーンが入っていてもかまいません。
- ボーンのロールや軸の向き、回転モードは問いません。モデルの向き（Z-up / Y-up、正面の方向）はボーンの位置から判断します。
- root はアーマチュアの原点を基準にします（オブジェクトのスケールは反映し、位置と回転は無視する）。
- マッスルの自由度にない回転（ひじの横曲がりなど）はコピーで失われ、0.5° を超えると警告します。
- 貼り付けはボーンのトランスフォームに書きます。IK などのコンストレイントが付いたボーンは、そのとおりにならないことがあります。

## 開発

| ファイル | 内容 |
| --- | --- |
| `vrm_muscles/muscles.py`、`pose_text.py` | 計算とテキスト。`src/muscles`・`src/pose` の移植（bpy に依存しない） |
| `vrm_muscles/bone_names.py` | ボーン名からの推定（bpy に依存しない） |
| `vrm_muscles/armature.py` | アーマチュアとの変換 |
| `vrm_muscles/__init__.py`、`translations.py` | オペレーター、パネル、日本語訳 |
| `build.py`、`index.template.html` | zip・`index.json`・配布ページの作成 |

```
npm run blender                                     # public/blender/ に作成（Python 3.11 以上。Blender は不要）
python blender/tests/test_pure.py                   # Blender なしのテスト。TypeScript 版と同じ結果になることも確認する
python blender/tests/run_blender.py <blender.exe>   # 実物の Blender で、リポジトリからのインストールとポーズを確認する
```

- 開発中は、`blender/vrm_muscles` を Blender の `extensions/user_default/vrm_muscles` にリンクして使えます。プロファイルは `src/profile` から直接読みます。
- `golden.json` は TypeScript 版の結果です。`npx vitest run tests/blenderGolden.test.ts -u` で更新します。
- `master` に push すると、GitHub Actions が Web デモと一緒に配布します。中身を変えたら `blender_manifest.toml` の `version` を上げてください。上げないと、利用者に更新が届きません。
- 外部パッケージは使っていません（Python の標準ライブラリと bpy だけ）。
- ライセンスは GPL-3.0-or-later です（この拡張機能だけ）。

## 未決事項

- レスト位置が T-Pose でないモデル（A-Pose など）で、T-Pose を別に指定する方法。
- expression と lookAt への対応（VRM Add-on の設定に書く）。
- JSON 表記と、アニメーション全体のコピー。
