# SPDX-License-Identifier: GPL-3.0-or-later
"""Guess the VRM humanoid bone from a bone name. No bpy.

Knows the VRM names (also with .L / _R and the like), VRoid Studio (J_Bip_L_UpperArm) and Mixamo (mixamorig:LeftArm).
"""

import re

from .muscles import FINGERS, finger_segments

_CENTER = {
    "hips": "hips", "spine": "spine", "chest": "chest", "upperchest": "upperChest", "neck": "neck", "head": "head",
    "spine1": "chest", "spine2": "upperChest",  # Mixamo
}
_SIDE = {
    "shoulder": "Shoulder", "clavicle": "Shoulder",
    "upperarm": "UpperArm", "arm": "UpperArm",
    "lowerarm": "LowerArm", "forearm": "LowerArm",
    "hand": "Hand",
    "upperleg": "UpperLeg", "upleg": "UpperLeg", "thigh": "UpperLeg",
    "lowerleg": "LowerLeg", "leg": "LowerLeg", "shin": "LowerLeg",
    "foot": "Foot",
    "toes": "Toes", "toe": "Toes", "toebase": "Toes",
}
for _f in FINGERS:
    for _i, _seg in enumerate(finger_segments(_f), 1):
        for _alias in (_f.lower(), "pinky") if _f == "Little" else (_f.lower(),):
            for _key in (f"{_alias}{_seg.lower()}", f"{_alias}{_i}", f"{_alias}0{_i}", f"hand{_alias}{_i}"):
                _SIDE[_key] = _f + _seg
_SIDES = {"l": "left", "left": "left", "r": "right", "right": "right"}


def guess_human_bone(name):
    name = re.sub(r"^J_Bip_(C_)?", "", name.rsplit(":", 1)[-1])
    # words: "LeftUpperArm", "upper_arm.L", "leftThumb1"
    words = [w.lower() for w in re.findall(r"[A-Z]+(?![a-z])[0-9]*|[A-Z]?[a-z]+[0-9]*|[0-9]+", name)]
    side = None
    if len(words) > 1:
        for at in (0, -1):
            if words[at] in _SIDES:
                side = _SIDES[words.pop(at)]
                break
    key = "".join(words)
    if side is None:
        return _CENTER.get(key)
    base = _SIDE.get(key)
    return base and side + base


def guess_mapping(names):
    """VRM bone -> bone name; the first match wins."""
    out = {}
    for n in names:
        human = guess_human_bone(n)
        if human:
            out.setdefault(human, n)
    return out
