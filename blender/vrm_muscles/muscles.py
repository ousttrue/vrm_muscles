# SPDX-License-Identifier: GPL-3.0-or-later
"""Muscles <-> rotations. A port of src/muscles (TypeScript); no bpy.

Quaternions are (x, y, z, w) tuples in the VRM 1.0 model space (Y up, facing +Z, +X the model's left).
blender/tests/golden.json holds what the TypeScript gives for the same input.
"""

import json
import math
import re
from dataclasses import dataclass

DEFAULT_PROFILE_ID = "synkai.default/0.1"
IDENTITY = (0.0, 0.0, 0.0, 1.0)
SINGULAR_EPS = 1e-9


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def quat_axis_angle(axis, rad):
    s = math.sin(rad / 2)
    return (axis[0] * s, axis[1] * s, axis[2] * s, math.cos(rad / 2))


def quat_mul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    )


def quat_conj(q):
    return (-q[0], -q[1], -q[2], q[3])


def quat_angle(q):
    return 2 * math.atan2(math.hypot(q[0], q[1], q[2]), abs(q[3]))


def quat_rotate(q, v):
    r = quat_mul(quat_mul(q, (v[0], v[1], v[2], 0.0)), quat_conj(q))
    return r[:3]


def wrap(rad):
    """To (-pi, pi]."""
    r = math.fmod(rad, 2 * math.pi)
    if r > math.pi:
        r -= 2 * math.pi
    elif r <= -math.pi:
        r += 2 * math.pi
    return r


# --- profile ---


@dataclass(frozen=True)
class Muscle:
    name: str  # "leftUpperArm.abduction"
    bone: str
    movement: str
    axis: tuple
    min: float
    max: float


@dataclass(frozen=True)
class Profile:
    id: str
    bones: dict  # bone -> muscles in gimbal order, in profile order
    muscles: dict  # name -> Muscle, in profile order

    def limits(self, present=None):
        """Range of each enabled muscle; the muscles of bones the model lacks are disabled."""
        return {m.name: (m.min, m.max) for m in self.muscles.values() if present is None or m.bone in present}


def load_profile(path):
    """src/profile/*.json: midline and left side only. The right side is derived: (x, y, z) -> (x, -y, -z)."""
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    bones = {}

    def add(bone, src, mirror):
        bones[bone] = tuple(
            Muscle(
                f"{bone}.{m['name']}", bone, m["name"],
                (m["axis"][0], -m["axis"][1], -m["axis"][2]) if mirror else tuple(m["axis"]),
                m["min"], m["max"],
            )
            for m in src["muscles"]
        )

    for src in data["bones"]:
        add(src["bone"], src, False)
        if src["side"] == "left":
            add("right" + src["bone"][len("left"):], src, True)
    return Profile(data["id"], bones, {m.name: m for ms in bones.values() for m in ms})


# --- hierarchy ---

_TRUNK_PARENT = {"spine": "hips", "chest": "spine", "upperChest": "chest", "neck": "upperChest", "head": "neck"}
_SIDE_PARENT = {
    "Shoulder": "upperChest", "UpperArm": "Shoulder", "LowerArm": "UpperArm", "Hand": "LowerArm",
    "UpperLeg": "hips", "LowerLeg": "UpperLeg", "Foot": "LowerLeg", "Toes": "Foot",
}
FINGERS = ("Thumb", "Index", "Middle", "Ring", "Little")


def finger_segments(finger):
    return ("Metacarpal", "Proximal", "Distal") if finger == "Thumb" else ("Proximal", "Intermediate", "Distal")


def parent_of(bone):
    m = re.fullmatch(r"(left|right)(.+)", bone)
    if not m:
        return _TRUNK_PARENT.get(bone)
    side, base = m.groups()
    for f in FINGERS:
        if base.startswith(f):
            i = finger_segments(f).index(base[len(f):])
            return f"{side}Hand" if i == 0 else f"{side}{f}{finger_segments(f)[i - 1]}"
    p = _SIDE_PARENT.get(base)
    return side + p if p and p[0].isupper() else p


PARTS = ("legs", "leftHand", "rightHand")


def in_parts(bone, parts):
    """legs: both legs. leftHand / rightHand: the fingers only, the wrist belongs to the arm."""
    m = re.fullmatch(r"(left|right)(.+)", bone)
    if not m:
        return False
    side, base = m.groups()
    if base.startswith(FINGERS):
        return f"{side}Hand" in parts
    return "legs" in parts and base in ("UpperLeg", "LowerLeg", "Foot", "Toes")


# --- muscles -> rotation ---


def bone_rotation(muscles, values):
    """q = Q(a1, v1) Q(a2, v2) Q(a3, v3), outer to inner."""
    q = IDENTITY
    for m in muscles:
        deg = values.get(m.name, 0)
        if deg:
            q = quat_mul(q, quat_axis_angle(m.axis, math.radians(deg)))
    return q


# --- rotation -> muscles ---


def _closest2(e1, e2, q):
    """The two angles whose rotation is closest to q (src/muscles/decompose.ts)."""
    m00, m01, m10, m11 = q[3], dot(e2, q), dot(e1, q), dot(cross(e1, e2), q)
    p, s, c = m00 * m00 + m10 * m10, m01 * m01 + m11 * m11, m00 * m01 + m10 * m11
    if math.hypot(p - s, 2 * c) > SINGULAR_EPS:
        phi = 0.5 * math.atan2(2 * c, p - s)
        v = (math.cos(phi), math.sin(phi))
        u = (m00 * v[0] + m01 * v[1], m10 * v[0] + m11 * v[1])
        return wrap(2 * math.atan2(u[1], u[0])), wrap(2 * math.atan2(v[1], v[0]))
    if math.hypot(m00, m01) < SINGULAR_EPS:
        return 0.0, 0.0
    return 0.0, wrap(2 * math.atan2(m01, m00))


def decompose(muscles, q):
    """Quaternion -> (muscle name -> degrees, dropped angle in degrees). Not clamped.

    3 muscles: exact. 1 or 2: the closest rotation the muscles can make.
    """
    if not muscles:
        return {}, math.degrees(quat_angle(q))
    axes = [m.axis for m in muscles]
    if len(muscles) == 1:
        angles = [wrap(2 * math.atan2(dot(q, axes[0]), q[3]))]
    elif len(muscles) == 2:
        angles = list(_closest2(axes[0], axes[1], q))
    else:
        angles = _euler3(muscles, axes, q)
    values = {m.name: math.degrees(a) for m, a in zip(muscles, angles)}
    rest = quat_mul(quat_conj(bone_rotation(muscles, values)), q)
    return values, math.degrees(quat_angle(rest))


def _euler3(muscles, axes, q):
    e1, e2 = axes[0], axes[1]
    e3 = cross(e1, e2)
    s3 = 1 if dot(axes[2], e3) > 0 else -1
    basis = (e1, e2, e3)
    # R in the basis (e1, e2, e3) = Rx(a) Ry(b) Rz(c)
    turned = [quat_rotate(q, e) for e in basis]
    r = [[dot(basis[i], turned[j]) for j in range(3)] for i in range(3)]
    sb = min(1.0, max(-1.0, r[0][2]))
    if math.hypot(r[0][0], r[0][1]) < SINGULAR_EPS:
        # gimbal lock: only a +- c is determined
        combo = math.atan2(r[1][0], r[1][1])
        return [0.0, math.copysign(math.pi / 2, sb), s3 * wrap(combo)]
    a, b, c = math.atan2(-r[1][2], r[2][2]), math.asin(sb), math.atan2(-r[0][1], r[0][0])
    first = [a, b, s3 * c]
    second = [wrap(a + math.pi), wrap(math.pi - b), s3 * wrap(c + math.pi)]

    def violation(sol):
        return sum(max(0.0, m.min - math.degrees(v), math.degrees(v) - m.max) for m, v in zip(muscles, sol))

    def size(sol):
        return sum(abs(wrap(v)) for v in sol)

    v1, v2 = violation(first), violation(second)
    if v2 + 1e-9 < v1 or (abs(v1 - v2) <= 1e-9 and size(second) + 1e-9 < size(first)):
        return second
    return first
