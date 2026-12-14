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

## 監査 2: GitHub Actions（2026-12-15）

### 方針

- GitHub 公式（`actions/` org）に限る。タグではなくコミット SHA で固定する。
- npm と同じく、公開から 14 日以上たったタグだけを使う。
- `gh` の認証が切れていたため、公開リポジトリを `git clone` して調べた。

### 採用する版

| Action | タグ | コミット SHA | タグ日付 | 実行方式 |
| --- | --- | --- | --- | --- |
| actions/checkout | v7.0.1 | 3d3c42e5aac5ba805825da76410c181273ba90b1 | 2026-07-17 | node24（dist/index.js、post あり） |
| actions/setup-node | v7.1.0 | 949feb2413d6458794dcd2491c4babbbce0c15c1 | 2026-10-07 | node24（dist/setup, dist/cache-save） |
| actions/upload-pages-artifact | v5.0.0 | fc324d3547104276b827a68afc52ff2a11cc49c9 | 2026-04-08 | composite（tar ＋ upload-artifact） |
| actions/deploy-pages | v5.0.1 | 368f82528645a54fb793d4d04e342629a3f51346 | 2026-09-01 | node24（dist/index.js） |
| actions/upload-artifact（upload-pages-artifact が内部で使う） | v7.0.0 | bbbca2ddaa5d8feaa63e36b76fdaad77386f024f | 2026-02-25 | node24。upload-pages-artifact 側で SHA 固定済み |

setup-node v7.2.0（2026-12-01）は 14 日たっていないので見送り。

### 確認項目と結果

| 項目 | 結果 |
| --- | --- |
| タグのコミットが既定ブランチ（main）上にあるか | 5 件とも yes（フォークや孤立コミットではない） |
| dist が source から作られているか | upload-pages-artifact 以外の 4 件には `check-dist.yml`（dist とビルド結果の一致を CI で確認）がある。upload-pages-artifact は composite でバンドルを持たない |
| プロンプトインジェクション文言 | なし（source・dist・README・action.yml すべて） |
| 不可視 Unicode | なし |
| 難読化（`_0x` 識別子） | なし |
| dist 内の URL | 大半は仕様書・ドキュメントへのコメント内リンク。実際の通信先として想定される GitHub API（api.github.com, uploads.github.com）、Azure Blob（artifact の保存先）、nodejs.org（setup-node の Node 取得）以外に不審なホストはない |
| upload-pages-artifact の composite 手順 | `tar` で dist を固めて upload-artifact に渡すだけ。入力は env 経由で渡されている（スクリプトに直接埋め込まれない） |

### ワークフロー側の対策

- `permissions` は既定 `contents: read`。deploy ジョブだけ `pages: write` と `id-token: write`。
- checkout は `persist-credentials: false`。
- `npm ci` は `.npmrc` の `ignore-scripts=true` に従う。ビルド前に typecheck と test を通す。

### 監査の限界

コミット署名は手元に鍵がないため検証していない（GitHub 上では Verified 表示のはず）。
dist の一致は各リポジトリの CI（check-dist）を信頼しており、手元で再ビルドしてはいない。

### 判定

**採用可**。上の SHA で `.github/workflows/deploy.yml` に固定した。
