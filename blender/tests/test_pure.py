"""Tests without Blender: python -m unittest discover -s blender/tests -t blender/tests"""

import importlib
import json
import sys
import types
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
# the package's __init__ needs bpy: import its pure modules through an empty package of the same name
package = types.ModuleType("vrm_muscles_pure")
package.__path__ = [str(HERE.parent / "vrm_muscles")]
sys.modules[package.__name__] = package
muscles, pose_text, bone_names = (importlib.import_module(f"vrm_muscles_pure.{n}") for n in ("muscles", "pose_text", "bone_names"))

PROFILES = {p.id: p for p in map(muscles.load_profile, sorted((REPO / "src/profile").glob("*.json")))}
DEFAULT = PROFILES[muscles.DEFAULT_PROFILE_ID]
GOLDEN = json.loads((HERE / "golden.json").read_text(encoding="utf-8"))


class Golden(unittest.TestCase):
    """The same results as the TypeScript."""

    def test_profile(self):
        self.assertEqual(len(DEFAULT.muscles), 89)
        for pid, bones in GOLDEN["profiles"].items():
            self.assertEqual([b["bone"] for b in bones], list(PROFILES[pid].bones))

    def test_rotations(self):
        values = GOLDEN["serialized"]["muscles"]
        for pid, bones in GOLDEN["profiles"].items():
            for b in bones:
                ms = PROFILES[pid].bones[b["bone"]]
                for x, y in zip(muscles.bone_rotation(ms, values), b["rotation"]):
                    self.assertAlmostEqual(x, y, 9)
                for q, (angles, residual) in zip(GOLDEN["quats"], b["decomposed"]):
                    got, rest = muscles.decompose(ms, q)
                    self.assertAlmostEqual(rest, residual, 5)
                    for m, a in zip(ms, angles):
                        self.assertAlmostEqual(got[m.name], a, 6, f"{pid} {m.name}")

    def test_parse(self):
        for case in GOLDEN["texts"]:
            with self.subTest(case["text"]):
                pose, diagnostics, _ = pose_text.parse(case["text"], PROFILES)
                self.assertEqual(pose.parts, case["parts"])
                self.assertEqual(pose.muscles, case["muscles"])
                root = pose.root if pose.root is None else {k: list(v) for k, v in pose.root.items()}
                self.assertEqual(root, case["root"])
                self.assertEqual([[d.severity, d.line, d.message] for d in diagnostics], case["diagnostics"])

    def test_serialize(self):
        s = GOLDEN["serialized"]
        self.assertEqual(pose_text.serialize(pose_text.Pose(root=s["root"], muscles=s["muscles"]), DEFAULT), s["text"])


class Text(unittest.TestCase):
    def test_round_trip(self):
        Pose = pose_text.Pose
        for pose in (
            Pose(root={}, muscles={"head.flexion": 10.25}),
            Pose(root={}, muscles={}),
            Pose(root=None, muscles={"head.flexion": 10}),
            Pose(root=None, muscles={}),
            Pose(parts=["leftHand"], muscles={"leftIndexProximal.curl": 50}),
            Pose(parts=["leftHand", "rightHand"], muscles={}),
        ):
            with self.subTest(pose):
                self.assertEqual(pose_text.parse(pose_text.serialize(pose, DEFAULT), PROFILES)[:2], (pose, []))

    def test_unused_sections_and_other_text(self):
        pose, diagnostics, understood = pose_text.parse("expression happy=1\nlookAt yaw=3\nbody heads=6", PROFILES)
        self.assertEqual((pose.unused, pose.root, pose.muscles, understood), (["expression", "lookAt", "body"], None, None, 3))
        self.assertEqual(pose_text.parse("just some words\nnot a pose", PROFILES)[2], 0)

    def test_missing_bones_are_disabled(self):
        pose, diagnostics, _ = pose_text.parse("leftToes flexion=5\nhead flexion=5", PROFILES, DEFAULT.limits({"head"}))
        self.assertEqual(pose.muscles, {"head.flexion": 5})
        self.assertEqual([(d.severity, d.line) for d in diagnostics], [("warning", 1)])


class BoneNames(unittest.TestCase):
    def test_all_vrm_names(self):
        for b in ["hips", *DEFAULT.bones]:
            self.assertEqual(bone_names.guess_human_bone(b), b)
            self.assertEqual(bone_names.guess_human_bone(b[0].upper() + b[1:]), b)

    def test_conventions(self):
        for name, human in {
            "J_Bip_C_Hips": "hips", "J_Bip_C_UpperChest": "upperChest", "J_Bip_L_UpperArm": "leftUpperArm", "J_Bip_R_ToeBase": "rightToes",
            "J_Bip_L_Thumb1": "leftThumbMetacarpal", "J_Bip_R_Little3": "rightLittleDistal",
            "mixamorig:Hips": "hips", "mixamorig:Spine2": "upperChest", "mixamorig:LeftArm": "leftUpperArm", "mixamorig:LeftForeArm": "leftLowerArm",
            "mixamorig:RightUpLeg": "rightUpperLeg", "mixamorig:RightLeg": "rightLowerLeg", "mixamorig:LeftHandPinky2": "leftLittleIntermediate",
            "upper_arm.L": "leftUpperArm", "UpperArm_R": "rightUpperArm", "thigh.R": "rightUpperLeg",
            "J_Sec_Hair1_01": None, "mixamorig:LeftHandIndex4": None, "mixamorig:HeadTop_End": None, "Root": None, "L": None,
        }.items():
            self.assertEqual(bone_names.guess_human_bone(name), human, name)


if __name__ == "__main__":
    unittest.main()
