"""Runs inside Blender, with the extension installed and enabled: see run_blender.py."""

import json
import math
import random
import sys
import traceback
import unittest
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector

NAME = next(m for m in sys.modules if m.endswith(".vrm_muscles"))
addon = sys.modules[NAME]
M, pose_text, armature = (sys.modules[f"{NAME}.{n}"] for n in ("muscles", "pose_text", "armature"))
GOLDEN = json.loads((Path(__file__).parent / "golden.json").read_text(encoding="utf-8"))
PROFILE = addon.profiles()[M.DEFAULT_PROFILE_ID]

# there is no clipboard in the background mode
clipboard = [""]
addon.read_clipboard = lambda context: clipboard[0]
addon.write_clipboard = lambda context, text: clipboard.__setitem__(0, text)


def t_pose():
    """Joint positions in the model space (m)."""
    p = {"hips": (0, 0.9, 0), "spine": (0, 1.0, 0), "chest": (0, 1.1, 0), "upperChest": (0, 1.2, 0), "neck": (0, 1.35, 0), "head": (0, 1.42, 0)}
    left = {"Shoulder": (0.03, 1.3, 0), "UpperArm": (0.1, 1.3, 0), "LowerArm": (0.35, 1.3, 0), "Hand": (0.6, 1.3, 0),
            "UpperLeg": (0.08, 0.85, 0), "LowerLeg": (0.08, 0.45, 0), "Foot": (0.08, 0.08, 0), "Toes": (0.08, 0.0, 0.1)}
    for i, f in enumerate(M.FINGERS):
        for k, seg in enumerate(M.finger_segments(f)):
            d = 0.03 * k
            left[f + seg] = (0.62 + d * 0.7, 1.3, 0.03 + d * 0.7) if f == "Thumb" else (0.68 + d, 1.3, 0.04 - 0.02 * i)
    for n, (x, y, z) in left.items():
        p["left" + n], p["right" + n] = (x, y, z), (-x, y, z)
    return {n: Vector(v) for n, v in p.items()}


# model space -> armature space: as the VRM importers have it (Z up, facing -Y), and Y up (FBX with a rotated object)
Z_UP = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))
Y_UP = Matrix.Identity(3)


def make(frame=Z_UP, scale=1.0, skip=(), rename=lambda n: n, twist_bones=True, mode="QUATERNION"):
    random.seed(3)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    obj = bpy.data.objects.new("rig", bpy.data.armatures.new("rig"))
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    obj.scale = (scale,) * 3
    joints = {n: p for n, p in t_pose().items() if n not in skip}
    bpy.ops.object.mode_set(mode="EDIT")
    edit = obj.data.edit_bones
    root = edit.new("Root")
    root.head, root.tail = (0, 0, 0), (0, 0.1 / scale, 0)
    for n, p in joints.items():
        b = edit.new(rename(n))
        b.head = frame @ p / scale
        # any axes will do
        b.tail = b.head + Vector([random.uniform(-1, 1) for _ in range(3)]).normalized() * 0.05 / scale
        b.roll = random.uniform(-3, 3)
        parent = M.parent_of(n)
        while parent and parent not in joints:
            parent = M.parent_of(parent)
        b.parent = edit[rename(parent)] if parent else root
        if twist_bones and n.endswith("Hand"):  # a bone in between that is not a humanoid one
            helper = edit.new(n + "_helper")
            helper.head, helper.tail = b.head * 0.9 + b.parent.head * 0.1, b.head
            helper.parent, b.parent = b.parent, helper
    bpy.ops.object.mode_set(mode="POSE")
    for pb in obj.pose.bones:
        pb.rotation_mode = mode
    bpy.context.view_layer.update()
    return obj


def paste(text, **kw):
    clipboard[0] = text
    result = bpy.ops.vrm_muscles.paste(**kw)
    bpy.context.view_layer.update()
    return result


def copy(**kw):
    clipboard[0] = ""
    assert bpy.ops.vrm_muscles.copy(**kw) == {"FINISHED"}
    return clipboard[0]


def expected(pose, joints):
    """Joint positions of the pose, computed in the model space from the spec alone."""
    root = pose.root or {}
    turn = {"hips": Quaternion((lambda q: (q[3], *q[:3]))(root.get("rotation", M.IDENTITY)))}
    at = {"hips": Vector(root.get("position", joints["hips"]))}
    for n in PROFILE.bones:
        if n not in joints:
            continue
        p = M.parent_of(n)
        while p not in joints:
            p = M.parent_of(p)
        x, y, z, w = M.bone_rotation(PROFILE.bones[n], pose.muscles)
        turn[n] = turn[p] @ Quaternion((w, x, y, z))
        at[n] = at[p] + turn[p] @ (joints[n] - joints[p])
    return at


class Test(unittest.TestCase):
    def assertPosed(self, obj, text, frame=Z_UP, scale=1.0, rename=lambda n: n):
        pose, _, _ = pose_text.parse(text, addon.profiles())
        joints = {n: p for n, p in t_pose().items() if rename(n) in obj.data.bones}
        for n, p in expected(pose, joints).items():
            got = frame.transposed() @ obj.pose.bones[rename(n)].head * scale
            self.assertLess((got - p).length, 1e-4, n)

    def assertSameText(self, a, b, tolerance=0.02):
        a, b = (pose_text.parse(t, addon.profiles())[0] for t in (a, b))
        self.assertEqual((a.parts, a.root is None, set(a.root or ())), (b.parts, b.root is None, set(b.root or ())))
        for k in a.root or ():
            for x, y in zip(a.root[k], b.root[k]):
                self.assertAlmostEqual(x, y, 3)
        for n in PROFILE.muscles:
            self.assertAlmostEqual(a.muscles.get(n, 0), b.muscles.get(n, 0), delta=tolerance, msg=n)

    def test_paste_then_copy(self):
        full = GOLDEN["serialized"]["text"]
        for frame, scale in ((Z_UP, 1.0), (Y_UP, 0.01)):
            for mode in ("QUATERNION", "XYZ", "ZXY", "AXIS_ANGLE"):
                with self.subTest(scale=scale, mode=mode):
                    obj = make(frame, scale, mode=mode)
                    self.assertEqual(copy(), f"@profile {PROFILE.id}\n")
                    self.assertEqual(paste(full), {"FINISHED"})
                    self.assertPosed(obj, full, frame, scale)
                    self.assertSameText(copy(), full)

    def test_directions(self):
        obj = make()
        head = lambda n: obj.pose.bones[n].head.copy()
        rest = {n: head(n) for n in ("leftFoot", "leftHand", "rightHand")}
        paste("both.UpperLeg flexion=90\nboth.UpperArm abduction=-75")
        self.assertLess(head("leftFoot").y, rest["leftFoot"].y - 0.5)  # to the front
        self.assertLess(head("leftHand").z, rest["leftHand"].z - 0.4)  # down
        self.assertAlmostEqual(head("leftHand").x, -head("rightHand").x, 5)

    def test_missing_bones_and_other_names(self):
        rename = lambda n: {"hips": "J_Bip_C_Hips", "spine": "J_Bip_C_Spine", "neck": "J_Bip_C_Neck", "head": "J_Bip_C_Head"}.get(n) or (
            f"J_Bip_{n[0].upper()}_{n[4 if n[0] == 'l' else 5:]}")
        obj = make(skip=("chest", "upperChest", "leftToes", "rightToes"), rename=rename)
        text = "spine flexion=20\nleftShoulder elevation=10\nboth.UpperArm abduction=-60\nhead rotation=30\n"
        self.assertEqual(paste(text + "leftToes flexion=10\n"), {"FINISHED"})
        self.assertPosed(obj, text, rename=rename)
        self.assertSameText(copy(), text)

    def test_sections(self):
        make()
        base = "root pos=0.1,0.7,0.2 rot=0,0.6,0,0.8\nboth.UpperArm abduction=-70\nboth.UpperLeg flexion=10\nleftIndexProximal curl=40\n"
        paste(base)
        paste("@parts legs\nboth.LowerLeg flexion=90\n")  # the legs are replaced, the rest and the root stay
        self.assertSameText(copy(), "root pos=0.1,0.7,0.2 rot=0,0.6,0,0.8\nboth.UpperArm abduction=-70\nboth.LowerLeg flexion=90\nleftIndexProximal curl=40\n")
        self.assertEqual(copy(scope="LEFT_HAND"), f"@profile {PROFILE.id}\n@parts leftHand\nleftIndexProximal curl=40\n")
        self.assertEqual(copy(scope="RIGHT_HAND"), f"@profile {PROFILE.id}\n@parts rightHand\nmuscles\n")
        paste("lookAt yaw=10\n")
        self.assertIn("leftIndexProximal curl=40", copy())
        no_root = copy(with_root=False)
        self.assertNotIn("root", no_root)
        paste("head flexion=10", with_root=False)
        self.assertIn("root pos=0.1,0.7,0.2", copy())
        paste("root\n")
        self.assertEqual(copy(), f"@profile {PROFILE.id}\nhead flexion=10\n")

    def test_other_profile(self):
        make()
        paste("@profile synkai.lowerarm_twist/0.1\nleftLowerArm flexion=30\nleftLowerArmTwist twist=60\n")
        self.assertEqual(copy(), f"@profile {PROFILE.id}\nleftLowerArm flexion=30 twist=60\n")

    def test_errors(self):
        make()
        paste("head flexion=10")
        before = copy()
        for text in ("", "some words", '{"format": "synkai.humanoidPose"}'):
            with self.assertRaises(RuntimeError):  # an ERROR report raises in Python
                paste(text)
            self.assertEqual(copy(), before)
        make(skip=("leftUpperLeg",))
        with self.assertRaises(RuntimeError):
            paste("head flexion=10")

    def test_dropped_and_clamped(self):
        obj = make()
        rig = armature.Rig(obj, PROFILE)
        self.assertEqual(rig.not_t_pose(), [])
        pb = obj.pose.bones["leftLowerLeg"]
        rest = rig.rest["leftLowerLeg"]
        pb.rotation_quaternion = rest.conjugated() @ Quaternion(Z_UP @ Vector((0, 0, 1)), math.radians(20)) @ rest
        bpy.context.view_layer.update()
        pose, dropped, clamped = rig.read()
        self.assertEqual([n for n, _ in dropped], ["leftLowerLeg"])
        self.assertAlmostEqual(dropped[0][1], 20, 3)
        pb.rotation_quaternion = rest.conjugated() @ Quaternion(Z_UP @ Vector((1, 0, 0)), math.radians(-20)) @ rest
        bpy.context.view_layer.update()
        self.assertEqual(rig.read()[2], ["leftLowerLeg.flexion"])

    def test_auto_key(self):
        obj = make(mode="XYZ")
        settings = bpy.context.scene.tool_settings
        settings.use_keyframe_insert_auto = True
        try:
            bpy.context.scene.frame_set(1)
            paste("head flexion=10")
            bpy.context.scene.frame_set(11)
            paste("head flexion=30")
        finally:
            settings.use_keyframe_insert_auto = False
        bpy.context.scene.frame_set(1)
        self.assertIn("head flexion=10\n", copy())
        bpy.context.scene.frame_set(11)
        self.assertIn("head flexion=30\n", copy())
        self.assertIsNotNone(obj.animation_data.action)

    def test_vrm_addon(self):
        if not hasattr(bpy.ops, "icyp") or not hasattr(bpy.types.Armature, "vrm_addon_extension"):
            self.skipTest("VRM Add-on is not installed")
        obj = make(rename=lambda n: "b_" + n[::-1])  # names that say nothing
        ext = obj.data.vrm_addon_extension
        ext.spec_version = "1.0"
        for n in t_pose():
            getattr(ext.vrm1.humanoid.human_bones, armature._snake(n)).node.bone_name = "b_" + n[::-1]
        self.assertEqual(armature.find_mapping(obj.data, PROFILE)[1], "VRM Add-on")
        paste(GOLDEN["serialized"]["text"])
        self.assertSameText(copy(), GOLDEN["serialized"]["text"])
        ext.spec_version = "0.0"
        bones = ext.vrm0.humanoid.human_bones
        bones.clear()
        for n in t_pose():
            b = bones.add()
            b.bone = n.replace("ThumbProximal", "ThumbIntermediate").replace("ThumbMetacarpal", "ThumbProximal")
            b.node.bone_name = "b_" + n[::-1]
        self.assertEqual(armature.find_mapping(obj.data, PROFILE), ({n: "b_" + n[::-1] for n in t_pose()}, "VRM Add-on"))


try:
    result = unittest.TextTestRunner(stream=sys.stdout, verbosity=1).run(unittest.defaultTestLoader.loadTestsFromTestCase(Test))
    ok = result.wasSuccessful()
except Exception:
    traceback.print_exc()
    ok = False
sys.stdout.flush()
print("BLENDER TEST", "OK" if ok else "FAILED")
sys.exit(0 if ok else 1)
