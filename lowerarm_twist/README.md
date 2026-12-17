# lowerarm_twist

前腕のねじりを受け持つ新しいボーン `lowerarm_twist` が必要ではないか、という問題意識から、検証用に Claude で作成しました。

## 問題

現在の VRM Humanoid では、前腕をねじる（twist）動きは lowerArm か hand のどちらかの roll で表すしかありません。
実際の前腕には橈骨と尺骨の 2 本の骨があり、前腕をねじると橈骨が尺骨のまわりを回るため、ねじれは肘から手首にかけて分散します。
そのため、ボーン 1 本でねじると次のような破綻が起きます。

- lowerArm で twist すると、ねじれが肘に集中し、肘がねじ切れたように見える
- hand で twist すると、ねじれが手首に集中し、手首がねじ切れたように見える

肌が連続しているだけならあまり気になりませんが、衣装（袖の模様や縫い目など）によっては破綻が目立ちます。

## 方針

これを避けるために、constraint で別のボーンへ twist を分散させたいという需要があるようです。
そこで根本的な解決として `lowerarm_twist` ボーンを定義し、後方互換のために constraint による代替方法を明示します。

当初は VRM 1.1 で humanoid bone を追加できないかと考えていました。
しかし今は、`VRMC_humanoid_lowerarm_twist` のような追加拡張として定義し、その中で `VRMC_node_constraint-1.0` による代替方法を案内する形にしたいと考えています。
代替となる constraint の具体的な組み方は、複数ありうるかもしれません。

あわせて、この代替方法が UniVRM の実装で正しく動くことを確かめ、サンプルの VRM モデルを示せれば、実用的な提案になると考えています。

## デモ

**https://ousttrue.github.io/vrm_muscles/lowerarm_twist.html**（標準版のデモと同じ操作です）

標準版との違いは、前腕のひねりを持つボーン `{left,right}LowerArmTwist` を LowerArm と Hand の間に足したことだけです。
プロファイルは `synkai.default/0.1` を変えた実験用の [`synkai.lowerarm_twist/0.1`](../src/profile/synkai.lowerarm_twist-0.1.json) です。仕様（`SYNKAI_tpose_muscles`）の一部ではありません。

- `leftLowerArm` は flexion だけを持ち、twist は `leftLowerArmTwist.twist`（軸 +X、-90〜90°）に移ります。マッスルの数は 89 のままです。
- ポーズ表記では `leftLowerArmTwist twist=60` や `both.LowerArmTwist twist=60` のように書きます。

### box マン

前腕を 2 本に分けます（肘〜中点が LowerArm、中点〜手首が LowerArmTwist）。ひねると前腕の先半分と手が回ります。

### VRM：VRMC_node_constraint-1.0 による代替

VRM Humanoid にはこのボーンがありません。そこで VRM を読み込むと、モデルが持つべき代替設定を次のように自動で作ります。

1. **ノードの追加**：raw の Hand の親（ふつうは LowerArm）の子として、LowerArm と Hand の中点に補助ボーン `<side>LowerArmTwist` を足します。親を Hand とそろえるのは、roll constraint が source のローカル回転を使って計算するためです。レスト時のワールド回転はモデル座標系に合わせるので、ローカルの X 軸がひねりの軸になります。
2. **ウェイトの配分**：LowerArm に乗っている前腕の頂点ウェイトの一部を補助ボーンへ移します。移す割合は肘で 0、手首で全部とし、その間は直線的に増やします（バインドポーズでの肘→手首方向の位置で決めます）。LowerArm と Hand の間に humanoid 外のノード（モデル独自の `forearm.twist` など、何にも動かされないもの）があれば、LowerArm と一緒に動くだけなので、そのウェイトも LowerArm のものとして扱います。籠手や金具のような固い部品（つながったメッシュの塊で、全頂点が前腕のボーン 1 本だけにウェイト 1 で乗り、前腕の長さの半分以下に収まるもの）は補間しません。中心が手首側（t ≥ 0.5）なら補助ボーンへ、肘側なら前腕にまるごと付けるので、形が歪みません。袖のように前腕の半分より長いものは皮膚として補間します。
3. **constraint**：補助ボーンに roll constraint（source = Hand、rollAxis = X、weight = 1）を付けます。手のひねり（roll）を補助ボーンが写すので、前腕の皮膚が肘から手首へ徐々にねじれます。

モデルが自前の twist ボーンを持っていれば、ノードの追加とウェイトの振り直しはせず、そのボーンに roll constraint を付けるだけにします（ウェイトは作者の分布をそのまま使います）。使うのは次の条件をすべて満たすノードです。

- humanoid ボーンではなく、Hand と同じ親を持つ（Hand の経路の途中にない）。経路の途中にあると、そのノードの回転を子の Hand も受け継いで、ひねりが二重にかかります。
- 肘と手首を結ぶ線の上（線からのずれが前腕の長さの 15% 以内）にある。
- ローカルの X / Y / Z のどれかが前腕の方向から 10° 以内。その軸を rollAxis にします。
- 頂点のウェイトを持っている。
- 別の constraint が付いていない。Hand を source とする roll constraint がすでに付いていれば、それをそのまま使います（glTF の変更なし）。

候補が複数あれば、名前に twist / roll を含むもの、次にウェイトを持つ頂点が多いものを選びます。条件を満たすノードがなければ、上の 3 つの手順で補助ボーンを足します。Seed-san の `forearm.twist` は Hand の経路の途中にあるので、こちらになります。

ひねりの値そのものは、VRM 向けの形では Hand の回転に畳み込みます（`q_hand' = q_twist * q_hand`）。手のワールド回転は、ボーンを足した場合と一致します。
`.vrma` の保存もこの形で、`LowerArmTwist` は出力しません。読み込むときは、手の回転を twist / flexion / deviation の 3 自由度として分解し直します。

### VRMC_node_constraint スイッチ

画面右のチェックボックスで、ひねりの動かし方を切り替えます。box マンと VRM の両方で効きます。マッスルの名前と値はどちらでも同じなので、切り替えてもポーズは変わりません。

| | OFF（既定） | ON |
| --- | --- | --- |
| 想定 | `lowerarm_twist` ボーンがある世界 | 今の VRM（ボーンなし、constraint で代替） |
| ひねりのリング | LowerArmTwist ボーン | Hand（外側から twist / flexion / deviation の 3 本。LowerArmTwist は選べない） |
| 前腕（LowerArmTwist／補助ボーン） | twist の値で直接回す | 手の回転から roll を取り出して伝える（roll constraint、weight 1） |

ON のとき、手のワールド回転は OFF と変わりません。前腕は、手の回転を swing-twist 分解した roll だけ回ります。VRM では three-vrm の roll constraint が補助ボーンを動かします。

画面右の「lowerarm_twist の代替セットアップ」に、作ったノードと、各ノードが glTF で持つことになる `VRMC_node_constraint` の JSON を表示します。

注意：

- 設定はブラウザ内で読み込んだモデルにだけ行います。VRM ファイルとしての書き出しはまだできません。
- 手首を flexion と deviation の両方で曲げた状態でひねると、ON で前腕に伝わる roll（swing-twist 分解）は twist の値と少しずれます。これは constraint 方式の性質です。曲げが 1 軸だけなら一致します。
- モデルがすでに持っているひねり補助ボーンや constraint は考慮しません。
