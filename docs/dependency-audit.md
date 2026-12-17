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

## 監査 3: MediaPipe Tasks Vision（2026-12-17）

画像から人のポーズ・顔を推定し、box マンの体形・ポーズ・expression・lookAt にあてはめる実験ページ用。

### ホワイトリスト

2026-12-17 にも Notion のホワイトリストページは object_not_found。未掲載として扱い、監査した。

### 候補

| 対象 | 版・URL | 公開日 | ライセンス |
| --- | --- | --- | --- |
| @mediapipe/tasks-vision | 1.2.3 | 2026-11-11 | Apache-2.0 |
| pose_landmarker_heavy.task（30.7 MB） | `storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/` | 2023-04-28 | Apache-2.0（モデルカード BlazePose GHUM 3D） |
| pose_landmarker_full.task（9.4 MB） | 同 `pose_landmarker_full/float16/latest/`（`/1/` とは md5 が違う。`/2/` 以降はない） | 2023-04-28 | 同上 |
| hand_landmarker.task（7.8 MB） | 同 `hand_landmarker/hand_landmarker/float16/1/` | 2023-04-26 | Apache-2.0（モデルカード Hands Lite/Full） |
| face_landmarker.task（3.8 MB） | 同 `face_landmarker/face_landmarker/float16/1/` | 2023-05-03 | Apache-2.0（モデルカード Face Mesh V2 / Blendshape V2 / BlazeFace） |

- 1.3.0（12-03）と 1.4.0（12-11）は公開から 14 日たっていないので見送り。1.x は毎日 nightly（`-rc.YYYYMMDD`）が出ている。
- npm の公開者は Google の社員アカウントと `google-wombot`（Google の公開用ボット）。provenance（attestations）はない。
  `repository` 欄もないが、ソースは google-ai-edge/mediapipe（`mediapipe/tasks/web`）。
- tarball の integrity: `sha512-sxJyfhbN+EamexhaaCmUlw7v8vWWMum7VDsORe6d4c8Dk/xlI4qiIgoSw9cE9hpvYhVRRVLIA8y605FbqWkNeQ==`
- モデルの sha256:
  - pose_landmarker_heavy `64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b`
  - pose_landmarker_full `4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad`
  - hand_landmarker `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1`
  - face_landmarker `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`
- モデルのライセンスは、Hands のカードは本文で、ほかのカードは PDF 内の Apache-2.0 へのリンクで確認した。

### パッケージの中身

15 ファイル、依存なし、`scripts` なし（インストールスクリプトなし）。

| ファイル | 内容 |
| --- | --- |
| `vision_bundle.{mjs,cjs,js}`（各 156 KB）＋ source map | Closure Compiler で縮小した JS。ESM / CJS / IIFE の 3 形式で同じ中身 |
| `vision.d.ts` | 型定義 |
| `wasm/vision_wasm_internal.{js,wasm}`（JS 337 KB ＋ WASM 14.7 MB） | Emscripten の出力。`_module_` 付きは ES モジュール版で同じもの |

### 確認項目と結果

| 項目 | 結果 |
| --- | --- |
| プロンプトインジェクション文言・不可視 Unicode・難読化（`_0x`、`\x` の密集） | すべてのテキストファイルでなし。WASM 内の文字列にもなし |
| eval / new Function | バンドルにはなし。WASM のグルーに embind の `createNamedFunction` と EM_ASM の定数表（`ASM_CONSTS`）がある。EM_ASM の中身は 9 個で、すべて canvas / WebGPU の描画とコピー |
| スクリプトの動的読み込み | `createFromOptions` が `wasmLoaderPath` を `<script>`（ワーカーでは `importScripts`）で読む。読む先はアプリが渡すパスなので、自サイトに置いたファイルを指せばよい |
| fetch / XHR | モデル（`modelAssetPath`）、グラフ、WASM 本体の読み込み（same-origin）。それと下のメトリクス送信 |
| WASM 内の URL | tensorflow.org・github.com のエラーメッセージ内リンクと、Google 社内の短縮リンク（`go/…`）だけ |
| モデル（.task） | zip。中身は TFLite（`TFL3`）と `.binarypb`（顔のジオメトリ）だけで、実行可能なコードはない |

### 要注意: 利用メトリクスの送信（意図は明示されている）

- タスク（PoseLandmarker など）を作ると、必ずメトリクス logger（バンドル内の `Nh` / `xh`）も作られる。
  60 秒ごとと close 時に、`https://odml.pa.googleapis.com/v1/log` へ protobuf を POST する。
  API キーは WASM に埋め込まれている（`_mediapipeLoggerGetEncodedApiKey`）。`withCredentials: false`。
- 送る内容: タスクの種類、実行モード（IMAGE など）、OS（User-Agent から Android / iOS / Windows / Mac / Linux）、
  ライブラリの版、処理回数・レイテンシなどの統計。**画像やランドマークは送らない**（コードとも一致）。
- 無効にするオプションは API にない。
- README の Privacy Notice に明記されている。「入力データは端末内で処理し Google に送らない」
  「API の性能と利用状況のメトリクスを Google に送る」
  「**適用法に基づき、アプリ利用者からインフォームドコンセントを得るのはアプリ側の責任**」。
- 送信に失敗すると logger は `error` を立ててタイマーを止め、以後は送らない（`flush` の失敗時処理）。
  そのため、ページの CSP で `connect-src 'self'` にすれば送信は止まり、推定はそのまま動く見込み（未検証）。

### 監査の限界

WASM 本体（14.7 MB）は逆アセンブルしていない。調べたのは、JS からの呼び出し口（import されている JS 関数）と、
埋め込み文字列だけ。WASM が外部と通信するには JS の import を経由するしかないので、上の JS 側の確認で足りると判断した。

### 判定

**採用可（2026-12-17 ユーザー承認）**。条件:

- メトリクス送信は CSP（`connect-src 'self'`）で遮断する。遮断しても推定が動くことを実装時に確かめる。
- モデルはリポジトリに入れない。URL と sha256 を固定したスクリプトで、ビルド時（CI とローカル）に取得して照合する。
  ポーズは heavy（静止画）と full（あとで webcam の動画に使う）の両方を取得する。
- WASM は node_modules から Vite で取り込み、自サイトから配信する（CDN は使わない）。
- `npm install @mediapipe/tasks-vision@1.2.3` の lock の integrity は、上で監査した tarball と一致した。
