# SPDX-License-Identifier: GPL-3.0-or-later
"""Read the muscles from a posed armature, and pose an armature by muscles.

The rest position of the armature is taken as the VRM 1.0 T-Pose (all muscles 0). The normalized rotation of a bone is
how far it has turned from there, so neither the bone axes (roll) nor the bones between the humanoid ones matter.
"""

import math
import re

from mathutils import Matrix, Quaternion, Vector

from . import muscles as M
from .bone_names import guess_mapping
from .pose_text import Pose

#: Degrees between a limb of the rest position and the T-Pose from which the user is warned.
T_POSE_TOLERANCE = 15
#: A dropped rotation below this (degrees) is not reported.
RESIDUAL_TOLERANCE = 0.5


class ArmatureError(Exception):
    """(message, format arguments)"""


def _snake(human):
    return re.sub(r"[A-Z]", lambda m: "_" + m[0].lower(), human)


def _from_vrm_addon(armature, humans):
    """VRM Add-on for Blender."""
    ext = getattr(armature, "vrm_addon_extension", None)
    if ext is None:
        return {}
    out = {}
    if str(getattr(ext, "spec_version", "")) == "0.0":
        # VRM 0.x names the thumb Proximal / Intermediate / Distal
        thumb = {"ThumbProximal": "ThumbMetacarpal", "ThumbIntermediate": "ThumbProximal"}
        for b in ext.vrm0.humanoid.human_bones:
            human = re.sub(r"Thumb(Proximal|Intermediate)$", lambda m: thumb[m[0]], b.bone)
            out[human] = b.node.bone_name
    else:
        human_bones = ext.vrm1.humanoid.human_bones
        for human in humans:
            b = getattr(human_bones, _snake(human), None)
            if b is not None:
                out[human] = b.node.bone_name
    return out


def _from_humanoidio(armature, humans):
    """humanoidio: the bone names as plain strings."""
    props = getattr(armature, "humanoid", None)
    names = {human: getattr(props, _snake(human), None) for human in humans}
    return {human: n for human, n in names.items() if isinstance(n, str)}


def find_mapping(armature, profile):
    """(VRM bone -> bone name, where it comes from)."""
    humans = ["hips", *profile.bones]
    for source, read in (("VRM Add-on", _from_vrm_addon), ("humanoidio", _from_humanoidio)):
        found = {h: n for h, n in read(armature, humans).items() if h in humans and n in armature.bones}
        if "hips" in found:
            return found, source
    return guess_mapping(b.name for b in armature.bones), "Bone Names"


def _rotation(matrix):
    return matrix.to_quaternion().normalized()


class Rig:
    """An armature object as a VRM humanoid. Raises ArmatureError if it is not one."""

    def __init__(self, obj, profile):
        self.obj = obj
        self.profile = profile
        bones = obj.data.bones
        self.mapping, self.source = find_mapping(obj.data, profile)
        required = ("hips", "leftUpperLeg", "rightUpperLeg", "head")
        missing = [h for h in required if h not in self.mapping]
        if missing:
            raise ArmatureError("Humanoid bones not found: {}", ", ".join(missing))
        self.human_of = {name: human for human, name in self.mapping.items()}
        if len(self.human_of) != len(self.mapping):
            raise ArmatureError("One bone is assigned to several humanoid bones")
        self.bone = {human: bones[name] for human, name in self.mapping.items()}
        self.rest = {human: _rotation(b.matrix_local) for human, b in self.bone.items()}
        for human in self.mapping:
            if human != "hips" and self._mapped_ancestor(self.bone[human]) != self.parent(human):
                raise ArmatureError("The parent of {} is not {}, as it is in VRM", self.mapping[human], self.mapping[self.parent(human)])
        self.frame = self._model_frame()  # model space -> armature space
        scale = obj.matrix_world.to_scale()
        self.scale = (abs(scale.x) + abs(scale.y) + abs(scale.z)) / 3 or 1.0

    def parent(self, human):
        """The nearest VRM ancestor that the armature has."""
        p = M.parent_of(human)
        while p and p not in self.mapping:
            p = M.parent_of(p)
        return p

    def _mapped_ancestor(self, bone):
        b = bone.parent
        while b and b.name not in self.human_of:
            b = b.parent
        return self.human_of[b.name] if b else None

    def _model_frame(self):
        """Axes of the model in the armature (+X left, +Y up, +Z front), from where the bones are: whole quarter turns."""
        head = {human: b.head_local for human, b in self.bone.items()}
        left = head["leftUpperLeg"] - head["rightUpperLeg"]
        if "leftUpperArm" in head and "rightUpperArm" in head:
            left = left + head["leftUpperArm"] - head["rightUpperArm"]

        def nearest(v, skip=None):
            i = max((i for i in range(3) if i != skip), key=lambda i: abs(v[i]))
            out = Vector((0, 0, 0))
            out[i] = math.copysign(1, v[i])
            return out, i

        up, i = nearest(head["head"] - head["hips"])
        x, _ = nearest(left, i)
        return Matrix((x, up, x.cross(up))).transposed().to_quaternion()

    # model space <-> armature space
    def _to_armature(self, q):
        return self.frame @ Quaternion((q[3], q[0], q[1], q[2])) @ self.frame.conjugated()

    def _to_model(self, q):
        r = self.frame.conjugated() @ q @ self.frame
        return (r.x, r.y, r.z, r.w)

    def _position_to_model(self, p):
        return tuple(self.frame.conjugated() @ p * self.scale)

    def _position_to_armature(self, p):
        return self.frame @ Vector(p) / self.scale

    def limits(self):
        return self.profile.limits(self.mapping)

    def not_t_pose(self):
        """[(bone name, degrees)] of the limbs that are not in the T-Pose in the rest position."""
        out = []
        for side, x in (("left", 1), ("right", -1)):
            for a, b, want in (
                ("UpperArm", "LowerArm", (x, 0, 0)), ("LowerArm", "Hand", (x, 0, 0)),
                ("UpperLeg", "LowerLeg", (0, -1, 0)), ("LowerLeg", "Foot", (0, -1, 0)),
            ):
                a, b = side + a, side + b
                if a not in self.bone or b not in self.bone:
                    continue
                v = self.bone[b].head_local - self.bone[a].head_local
                if v.length < 1e-6:
                    continue
                deg = math.degrees(v.angle(self.frame @ Vector(want)))
                if deg > T_POSE_TOLERANCE:
                    out.append((self.mapping[a], deg))
        return out

    # --- armature -> text ---

    def read(self, parts=None, with_root=True):
        """The pose as shown, constraints included -> (Pose, [(bone name, dropped degrees)], [clamped muscle])."""
        pose_bones = self.obj.pose.bones
        turned = {h: _rotation(pose_bones[n].matrix) @ self.rest[h].conjugated() for h, n in self.mapping.items()}
        limits = self.limits()
        values, dropped, clamped = {}, [], []
        for human, muscles in self.profile.bones.items():
            if human not in self.mapping or (parts and not M.in_parts(human, parts)):
                continue
            local = self._to_model(turned[self.parent(human)].conjugated() @ turned[human])
            found, residual = M.decompose(muscles, local)
            if residual > RESIDUAL_TOLERANCE:
                dropped.append((self.mapping[human], residual))
            for name, deg in found.items():
                lo, hi = limits[name]
                values[name] = round(min(hi, max(lo, deg)), 2)
                if abs(values[name] - deg) > 0.1:
                    clamped.append(name)
        root = None
        if with_root and not parts:
            root = {}
            p, rest = pose_bones[self.mapping["hips"]].head, self.bone["hips"].head_local
            if (p - rest).length * self.scale > 1e-4:
                root["position"] = tuple(round(v, 4) for v in self._position_to_model(p))
            q = self._to_model(turned["hips"])
            q = q if q[3] >= 0 else tuple(-v for v in q)
            if M.quat_angle(q) > 1e-4:
                root["rotation"] = tuple(round(v, 6) for v in q)
        return Pose(parts=parts, root=root, muscles=values), dropped, clamped

    # --- text -> armature ---

    def write(self, pose, with_root=True):
        """Pose the bones. Sections that are None, and the bones outside of the parts, stay. -> the changed pose bones.

        The bones are visited from the roots with their matrices computed here, so the scene need not be updated.
        """
        pose_bones = self.obj.pose.bones
        root = pose.root if with_root else None
        targets = set()
        if pose.muscles is not None:
            targets = {h for h in self.profile.bones if h in self.mapping and (pose.parts is None or M.in_parts(h, pose.parts))}
        if root is not None:
            targets.add("hips")
        posed = {}
        changed = []
        stack = [b for b in self.obj.data.bones if b.parent is None]
        while stack:
            bone = stack.pop()
            stack.extend(bone.children)
            pb = pose_bones[bone.name]
            # where the bone is without a pose of its own
            if bone.parent:
                base = bone.convert_local_to_pose(
                    Matrix(), bone.matrix_local, parent_matrix=posed[bone.parent.name], parent_matrix_local=bone.parent.matrix_local
                )
            else:
                base = bone.matrix_local.copy()
            human = self.human_of.get(bone.name)
            if human in targets:
                if human == "hips":
                    turn = self._to_armature(root.get("rotation", M.IDENTITY))
                    p = root.get("position")
                    p = self._position_to_armature(p) if p else bone.head_local
                    pb.location = base.inverted() @ p
                else:
                    parent = self.parent(human)
                    q = M.bone_rotation(self.profile.bones[human], pose.muscles)
                    turn = _rotation(posed[self.mapping[parent]]) @ self.rest[parent].conjugated() @ self._to_armature(q)
                _set_rotation(pb, _rotation(base).conjugated() @ turn @ self.rest[human])
                changed.append(pb)
            posed[bone.name] = base @ Matrix.LocRotScale(pb.location, _get_rotation(pb), pb.scale)
        return changed


def _get_rotation(pb):
    if pb.rotation_mode == "QUATERNION":
        return pb.rotation_quaternion.normalized()
    if pb.rotation_mode == "AXIS_ANGLE":
        angle, *axis = pb.rotation_axis_angle
        return Quaternion(axis, angle)
    return pb.rotation_euler.to_quaternion()


def _set_rotation(pb, q):
    """In the bone's own rotation mode, near the current value (no jumps between keyframes)."""
    if pb.rotation_mode == "QUATERNION":
        pb.rotation_quaternion = -q if q.dot(pb.rotation_quaternion) < 0 else q
    elif pb.rotation_mode == "AXIS_ANGLE":
        axis, angle = q.to_axis_angle()
        pb.rotation_axis_angle = (angle, *axis)
    else:
        pb.rotation_euler = q.to_euler(pb.rotation_mode, pb.rotation_euler)


def rotation_path(pb):
    return {"QUATERNION": "rotation_quaternion", "AXIS_ANGLE": "rotation_axis_angle"}.get(pb.rotation_mode, "rotation_euler")


def constrained(pb):
    return any(c.enabled and c.influence > 0 for c in pb.constraints)
