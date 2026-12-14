# 依存パッケージ監査記録

組織ポリシーにより、外部パッケージは信頼性・実績の調査とソース監査（プロンプトインジェクションの痕跡確認を含む）を経て、
ユーザーの承認後に `package.json` へ追加する。

## ホワイトリストの確認

- 2026-12-15: Notion の Claude 用ホワイトリストページを取得しようとしたが object_not_found（アクセス権がないか、ワークスペースが違う）。
  → すべて未掲載として扱い、全件を監査した。

## 監査 1（2026-12-15）

### 方針

- **公開から 14 日以上たった版だけを使う**（公開直後の乗っ取り版を避ける）。推移的依存も含めて
  `npm install --before=2026-12-01` で解決する。
- ソースは npm レジストリの tarball を `npm pack --ignore-scripts` で取得し、展開して調べた（実行はしていない）。
  59 件すべて、lockfile の sha512 integrity と一致することを確認した。

### 直接依存（候補）

| パッケージ | 版 | 公開日 | 種別 | 備考 |
| --- | --- | --- | --- | --- |
| three | 0.187.0 | 2026-10-30 | dependencies | mrdoob / mugen87。provenance なし（従来どおり手動公開） |
| @pixiv/three-vrm | 3.6.0 | 2026-11-24 | dependencies | pixiv 公式。全サブパッケージ provenance あり。3.6.1（12-01 公開）はまだ 14 日たっていないので見送り |
| typescript | 6.0.3 | 2026-04-16 | devDependencies | Microsoft。7.x は Go 製のネイティブバイナリ配布でコードを読めないため、純 JS で読める 6.0.3 を選んだ |
| vite | 8.4.0 | 2026-11-26 | devDependencies | provenance あり。8.4.1 以降は 14 日たっていない |
| vitest | 5.1.2 | 2026-11-25 | devDependencies | provenance あり |
| @types/three | 0.187.0 | 2026-10-30 | devDependencies | DefinitelyTyped（Microsoft の types アカウント） |

推移的依存も含めて計 57 パッケージ ＋ Windows x64 用ネイティブバイナリ 2 件（他 OS 用の optional 27 件は Windows では入らない）。
すべてのライセンスは MIT / Apache-2.0 / ISC / BSD-3-Clause / MPL-2.0（lightningcss）。

### 確認項目と結果

| 項目 | 結果 |
| --- | --- |
| インストールスクリプト（preinstall / install / postinstall） | `fsevents`（macOS 専用の optional。Windows / Linux CI では入らない）だけ。`prepare` を持つもの（tinyexec, lightningcss, @tweenjs/tween.js）があるが、レジストリから入れるときは実行されない |
| プロンプトインジェクション文言（"ignore previous instructions"、"you are an AI"、system prompt、CLAUDE.md / AGENTS.md への言及など） | なし |
| 不可視 Unicode（ゼロ幅・bidi 制御・タグ文字） | なし |
| 難読化（`_0x` 識別子、`\x` エスケープの密集） | なし |
| child_process | detect-libc / rolldown（musl 判定の `ldd --version`）、tinyexec（プロセス実行ライブラリそのもの）、typescript（tsserver）、vitest（ワーカー）、why-is-node-running。どれも用途は明らか |
| eval / new Function | vite（設定値の評価、strict モード判定）、vitest（スナップショット読み込み）、rolldown（ユーティリティ）、three（examples 内の TSL グラフ読み込みと chevrotain。本デモは import しない） |
| ネットワーク | vite（開発サーバー、プロキシ、WASM の fetch、open-in-editor）、vitest（ブラウザモード・API）、typescript（tsserver のソケット）、three（FileLoader の fetch）。外部への送信を行うコードは見つからなかった |
| 埋め込み base64 | es-module-lexer / rapier3d（WASM の内蔵）、three examples、vite。想定どおり |

### AI エージェント検出（意図を確認済み）

`std-env@4.3.0` に、環境変数（`CLAUDECODE`、`CURSOR_AGENT` など）から AI コーディングエージェントを検出する関数がある。
環境変数を読むだけで外部送信はない。vitest はこれを使って、エージェントの下では
「watch を無効にし、reporter を minimal に、色を無効に」しているだけ（`vitest/dist/chunks/defaults.*.js`）。
出力を簡潔にする目的が明らかなので問題なしと判断した。

### 残るリスク（ソースを読めないもの）

| ファイル | 由来 | 評価 |
| --- | --- | --- |
| `@rolldown/binding-win32-x64-msvc` の `.node`（24 MB） | rolldown（VoidZero / Vite チーム） | npm provenance（SLSA v1）あり。GitHub Actions で rolldown/rolldown リポジトリからビルドされたことを検証できる |
| `lightningcss-win32-x64-msvc` の `.node`（9 MB） | Parcel の devongovett | provenance なし。vite 8 の必須依存。広く使われている実績で受け入れる判断 |
| three examples の `.wasm`（draco, basis） | three.js | 本デモは import しないのでバンドルに入らない |

どちらのネイティブバイナリも開発時（ビルド・テスト）にだけ動き、GitHub Pages に配布するバンドルには入らない。
配布バンドルに入るのは three と @pixiv/three-vrm（とその内部パッケージ）だけで、どちらも純 JS で、上記の検査を通っている。

### 監査の限界

108 MB を 1 行ずつ人が読んだわけではない。調べたのは、パターン検索（インジェクション文言、不可視文字、
危険な API、難読化、インストールスクリプト）、ヒットした箇所の目視、公開日、provenance、integrity。

### 判定

**採用可（ユーザー承認待ち）**。上の版で固定し、`npm install --before=2026-12-01 --ignore-scripts` で lock を作ってコミットする。

## GitHub Actions（未監査）

| Action | 状態 |
| --- | --- |
| actions/checkout | 未監査（デプロイ設定のときに監査する） |
| actions/setup-node | 未監査 |
| actions/upload-pages-artifact | 未監査 |
| actions/deploy-pages | 未監査 |
