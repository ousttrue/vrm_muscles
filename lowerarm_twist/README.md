# lowerarm_twist

前腕のねじりを受け持つ新しいボーン `lowerarm_twist` が必要ではないか、という問題意識から作成しました。

## 問題

現在の VRM Humanoid では、前腕をねじる（twist）動きは lowerArm か hand のどちらかの roll で表すしかありません。
実際の前腕には橈骨と尺骨の 2 本の骨があり、前腕をねじると橈骨が尺骨のまわりを回るため、ねじれは肘から手首にかけて分散します。
そのため、ボーン 1 本でねじると次のような破綻が起きます。

- lowerArm で twist すると、ねじれが肘に集中し、肘がねじ切れたように見える
- hand で twist すると、ねじれが手首に集中し、手首がねじ切れたように見える

肌が連続しているだけならあまり気になりませんが、衣装（袖の模様や縫い目など）によっては破綻が目立ちます。

## 方針

これを避けるために、constraint で別のボーンへ twist を分散させたいという需要があるようです。
constraint による twist の分散を詳しく見ると、次の 2 つの部品からできています。

- lowerArm のウェイトを、lowerArm と lowerarm_twist に分ける
- hand の roll を lowerarm_twist に伝える

そこで根本的な解決として `lowerarm_twist` ボーンを定義し、あわせて `VRMC_node_constraint` で lowerarm_twist を動かす方法を明示します。

> constraint の具体的な組み方は、ほかにもありうるかもしれません。

## デモ

**https://ousttrue.github.io/vrm_muscles/lowerarm_twist.html**（操作は標準版のデモと同じです）

標準版との違いは、前腕のひねりを持つボーン `{left,right}LowerArmTwist` を LowerArm と Hand の間に足したことだけです。
プロファイルは `synkai.default/0.1` を変えた実験用の [`synkai.lowerarm_twist/0.1`](../src/profile/synkai.lowerarm_twist-0.1.json) で、仕様（`SYNKAI_tpose_muscles`）の一部ではありません。

- `leftLowerArm` は flexion だけを持ち、twist は `leftLowerArmTwist.twist`（軸 +X、-90〜90°）に移ります。マッスルの数は 89 のままです。
- ポーズ表記では `leftLowerArmTwist twist=60` や `both.LowerArmTwist twist=60` のように書きます。

### box マン

前腕を 2 本に分けます（肘〜中点が LowerArm、中点〜手首が LowerArmTwist）。ひねると前腕の先半分と手が回ります。

### VRM：VRMC_node_constraint-1.0 による代替

VRM Humanoid にはこのボーンがありません。そこで VRM を読み込むと、モデルが持つべき代替の設定を自動で作ります。
モデルが自前の twist ボーンを持っていればそれを使い、なければ補助ボーンを足します。

#### 自前の twist ボーンがある場合

ノードの追加とウェイトの振り直しはせず、そのボーンに roll constraint（source = Hand、weight = 1）を付けるだけにします。ウェイトは作者が付けたものをそのまま使います。
使うのは、次の条件をすべて満たすノードです。

- humanoid ボーンではなく、Hand と同じ親を持つ（Hand の経路の途中にない）。経路の途中にあると、そのノードの回転を子の Hand も受け継ぎ、ひねりが二重にかかります。
- 肘と手首を結ぶ線の上にある（線からのずれが前腕の長さの 15% 以内）。
- ローカルの X / Y / Z 軸のどれかが、前腕の方向から 10° 以内にある。その軸を rollAxis にします。
- 頂点のウェイトを持っている。
- ほかの constraint が付いていない。Hand を source とする roll constraint がすでに付いていれば、それをそのまま使います（glTF は変えません）。

候補が複数あれば、名前に twist / roll を含むものを優先し、次にウェイトを持つ頂点が多いものを選びます。

#### 自前の twist ボーンがない場合

次の 3 つの手順で補助ボーンを足します。

1. **ノードの追加**：raw の Hand の親（ふつうは LowerArm）の子として、LowerArm と Hand の中点に補助ボーン `<side>LowerArmTwist` を足します。
   - 親を Hand とそろえるのは、roll constraint が source のローカル回転から計算するためです。
   - レスト時のワールド回転はモデル座標系に合わせるので、ローカルの X 軸がひねりの軸になります。
2. **ウェイトの配分**：LowerArm に乗っている前腕の頂点ウェイトの一部を、補助ボーンへ移します。
   - 移す割合は肘で 0、手首で全部とし、その間は直線的に増やします（バインドポーズでの肘→手首方向の位置 t で決めます）。
   - LowerArm と Hand の間に humanoid 外のノード（モデル独自の `forearm.twist` など、何にも動かされないもの）があれば、LowerArm と一緒に動くだけなので、そのウェイトも LowerArm のものとして扱います。
   - 籠手や金具のような固い部品は補間しません。固い部品とは、つながったメッシュの塊で、全頂点が前腕のボーン 1 本だけにウェイト 1 で乗り、前腕の長さの半分以下に収まるものです。中心が手首側（t ≥ 0.5）なら補助ボーンへ、肘側なら前腕にまるごと付けるので、形が歪みません。
   - 袖のように前腕の半分より長いものは、皮膚として補間します。
3. **constraint**：補助ボーンに roll constraint（source = Hand、rollAxis = X、weight = 1）を付けます。補助ボーンが手のひねり（roll）を写すので、前腕の皮膚が肘から手首へ徐々にねじれます。

Seed-san の `forearm.twist` は Hand の経路の途中にあるので、こちらの扱いになります。

#### ひねりの値と `.vrma`

ひねりの値そのものは、VRM 向けの形では Hand の回転に畳み込みます（`q_hand' = q_twist * q_hand`）。手のワールド回転は、ボーンを足した場合と一致します。
`.vrma` の保存もこの形で、`LowerArmTwist` は出力しません。読み込むときは、手の回転を twist / flexion / deviation の 3 自由度に分解し直します。

### VRMC_node_constraint スイッチ

画面右のチェックボックスで、ひねりの動かし方を切り替えます。box マンと VRM の両方で効きます。マッスルの名前と値はどちらでも同じなので、切り替えてもポーズは変わりません。

| | OFF（既定） | ON |
| --- | --- | --- |
| 想定 | `lowerarm_twist` ボーンがある世界 | 今の VRM（ボーンなし、constraint で代替） |
| ひねりのリング | LowerArmTwist ボーン | Hand（外側から twist / flexion / deviation の 3 本。LowerArmTwist は選べない） |
| 前腕（LowerArmTwist／twist ボーン） | twist の値で直接回す | 手の回転から roll を取り出して伝える（roll constraint） |

ON のとき、手のワールド回転は OFF と変わりません。前腕は、手の回転を swing-twist 分解した roll だけ回ります。VRM では three-vrm の roll constraint が twist ボーンを動かします。

画面右の「lowerarm_twist の代替セットアップ」に、行った設定と、glTF の JSON に加わる内容（`VRMC_node_constraint` を含む抜粋）を表示します。

注意：

- 設定はブラウザ内で読み込んだモデルにだけ行います。VRM ファイルとしての書き出しはまだできません。
- 手首を flexion と deviation の両方で曲げた状態でひねると、ON で前腕に伝わる roll（swing-twist 分解）は twist の値と少しずれます。これは constraint 方式の性質です。曲げが 1 軸だけなら一致します。
- 2 本のボーンのウェイトを線形に混ぜる方式なので、大きくひねると前腕の皮膚が軸のほうへ少し縮みます。
