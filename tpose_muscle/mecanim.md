# Unity Mecanim のマッスルとの対比

synkai.default/0.1 のマッスルと Unity Mecanim（Humanoid）のマッスルを、ボーンごとに並べたものです。
どちらにあって、どちらにないかを見るための表で、値の変換表ではありません。

- 対応は運動の意味による目安です。軸・符号・ゼロ点は一致しません。
  Mecanim はアバターごとの可動域で -1〜1 に正規化した値で、ゼロ点が T-Pose ではありません。SYNKAI は T-Pose を 0° とする度数です。
- Mecanim のマッスル名は `HumanTrait.MuscleName` の値です（出典は末尾）。

## 数

| 部位         | SYNKAI | Mecanim | 差                                    |
| ------------ | ------ | ------- | ------------------------------------- |
| 体幹・首・頭 | 15     | 15      |                                       |
| 目           | 0      | 4       | SYNKAI は VRMC_vrm の lookAt に任せる |
| 顎           | 0      | 2       | SYNKAI は expression に任せる         |
| 腕（片側）   | 9      | 9       |                                       |
| 指（片側）   | 20     | 20      | thumb3dof 版は 21                     |
| 脚（片側）   | 8      | 8       | 足の 1 自由度が入れ替わる（後述）     |
| 合計         | 89     | 95      | thumb3dof 版は 91                     |

## ボーンごとの対比

○ = 両方にある、— = その側にない。

### 体幹・首・頭（正中）

| VRM ボーン | SYNKAI   | Mecanim                     | 有無                                 |
| ---------- | -------- | --------------------------- | ------------------------------------ |
| spine      | flexion  | Spine Front-Back            | ○                                    |
| spine      | lateral  | Spine Left-Right            | ○                                    |
| spine      | rotation | Spine Twist Left-Right      | ○                                    |
| chest      | flexion  | Chest Front-Back            | ○                                    |
| chest      | lateral  | Chest Left-Right            | ○                                    |
| chest      | rotation | Chest Twist Left-Right      | ○                                    |
| upperChest | flexion  | UpperChest Front-Back       | ○                                    |
| upperChest | lateral  | UpperChest Left-Right       | ○                                    |
| upperChest | rotation | UpperChest Twist Left-Right | ○                                    |
| neck       | flexion  | Neck Nod Down-Up            | ○                                    |
| neck       | lateral  | Neck Tilt Left-Right        | ○                                    |
| neck       | rotation | Neck Turn Left-Right        | ○                                    |
| head       | flexion  | Head Nod Down-Up            | ○                                    |
| head       | lateral  | Head Tilt Left-Right        | ○                                    |
| head       | rotation | Head Turn Left-Right        | ○                                    |
| leftEye    | —        | Left Eye Down-Up            | Mecanim のみ（SYNKAI は lookAt）     |
| leftEye    | —        | Left Eye In-Out             | Mecanim のみ（SYNKAI は lookAt）     |
| jaw        | —        | Jaw Close                   | Mecanim のみ（SYNKAI は expression） |
| jaw        | —        | Jaw Left-Right              | Mecanim のみ（SYNKAI は expression） |

右目（Right Eye Down-Up / In-Out）も同じく Mecanim のみです。

### 腕（左。右も同じ）

| VRM ボーン   | SYNKAI      | Mecanim                   | 有無 |
| ------------ | ----------- | ------------------------- | ---- |
| leftShoulder | elevation   | Left Shoulder Down-Up     | ○    |
| leftShoulder | protraction | Left Shoulder Front-Back  | ○    |
| leftUpperArm | abduction   | Left Arm Down-Up          | ○    |
| leftUpperArm | flexion     | Left Arm Front-Back       | ○    |
| leftUpperArm | twist       | Left Arm Twist In-Out     | ○    |
| leftLowerArm | flexion     | Left Forearm Stretch      | ○    |
| leftLowerArm | twist       | Left Forearm Twist In-Out | ○    |
| leftHand     | flexion     | Left Hand Down-Up         | ○    |
| leftHand     | deviation   | Left Hand In-Out          | ○    |

lowerarm_twist 版では twist が leftLowerArmTwist に移ります。Mecanim には前腕のひねりボーンがなく、Forearm Twist は LowerArm のマッスルです。

### 指（左。右も同じ）

Mecanim の親指の 1〜3 は、VRM の ThumbMetacarpal / ThumbProximal / ThumbDistal に当たります。

| VRM ボーン                                 | SYNKAI | Mecanim                    | 有無                                     |
| ------------------------------------------ | ------ | -------------------------- | ---------------------------------------- |
| leftThumbMetacarpal                        | spread | Left Thumb Spread          | ○                                        |
| leftThumbMetacarpal                        | curl   | Left Thumb 1 Stretched     | ○                                        |
| leftThumbMetacarpal                        | twist  | —                          | thumb3dof 版のみ（[thumb.md](thumb.md)） |
| leftThumbProximal                          | curl   | Left Thumb 2 Stretched     | ○                                        |
| leftThumbDistal                            | curl   | Left Thumb 3 Stretched     | ○                                        |
| left{Index,Middle,Ring,Little}Proximal     | spread | Left {Index,…} Spread      | ○                                        |
| left{Index,Middle,Ring,Little}Proximal     | curl   | Left {Index,…} 1 Stretched | ○                                        |
| left{Index,Middle,Ring,Little}Intermediate | curl   | Left {Index,…} 2 Stretched | ○                                        |
| left{Index,Middle,Ring,Little}Distal       | curl   | Left {Index,…} 3 Stretched | ○                                        |

### 脚（左。右も同じ）

| VRM ボーン   | SYNKAI       | Mecanim                     | 有無         |
| ------------ | ------------ | --------------------------- | ------------ |
| leftUpperLeg | flexion      | Left Upper Leg Front-Back   | ○            |
| leftUpperLeg | abduction    | Left Upper Leg In-Out       | ○            |
| leftUpperLeg | twist        | Left Upper Leg Twist In-Out | ○            |
| leftLowerLeg | flexion      | Left Lower Leg Stretch      | ○            |
| leftLowerLeg | twist        | Left Lower Leg Twist In-Out | ○            |
| leftFoot     | dorsiflexion | Left Foot Up-Down           | ○            |
| leftFoot     | inversion    | —                           | SYNKAI のみ  |
| leftFoot     | —            | Left Foot Twist In-Out      | Mecanim のみ |
| leftToes     | flexion      | Left Toes Up-Down           | ○            |

足の 2 つ目の自由度だけが食い違います。SYNKAI は内反（足裏を内側へ向ける）、Mecanim は足のねじり（Twist In-Out）を持ちます。

## 出典

- マッスル名: Unity Scripting API [`HumanTrait.MuscleName`](https://docs.unity3d.com/ScriptReference/HumanTrait.MuscleName.html)（実行時に得られる名前の配列。ドキュメントには一覧がない）
- 一覧の書き起こし（95 個、2 つの資料で一致）:
  [gist: HumanTrait.MuscleNames.csv](https://gist.github.com/osmanzeki/366e31fa8b285890088a859c86b7919b)、
  [UnityのHumanoidのHumanPose.muscles（Scrapbox）](https://scrapbox.io/ngbox/Unity%E3%81%AEHumanoid%E3%81%AEHumanPose.muscles)
