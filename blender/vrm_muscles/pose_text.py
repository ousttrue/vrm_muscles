# SPDX-License-Identifier: GPL-3.0-or-later
"""The text notation of a pose. A port of src/pose/text.ts and document.ts; no bpy.

Spec: tpose_muscle/SYNKAI_tpose_muscles.md. The sections a Blender armature has no use for (expression, lookAt, body)
are recognized, and listed in Pose.unused.
"""

import math
import re
from dataclasses import dataclass, field

from .muscles import DEFAULT_PROFILE_ID, PARTS, in_parts

_NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
_UNUSED = ("expression", "lookAt", "body")


@dataclass
class Pose:
    """A section that is None is left as it is."""

    parts: list | None = None
    #: {} : the rest position, no rotation. "position": (x, y, z) m, "rotation": (x, y, z, w)
    root: dict | None = None
    #: name -> degrees. The others (of the parts) are 0.
    muscles: dict | None = None
    unused: list = field(default_factory=list)


@dataclass(frozen=True)
class Diagnostic:
    severity: str  # "error" / "warning"
    line: int | None
    message: str

    def __str__(self):
        return self.message if self.line is None else f"L{self.line}: {self.message}"


def _number(s):
    if not _NUMBER.fullmatch(s):
        return None
    v = float(s)
    return v if math.isfinite(v) else None


def _numbers(s, count):
    out = [_number(p.strip()) for p in s.split(",")]
    return out if len(out) == count and None not in out else None


def fmt(v):
    """As short as possible: 30, not 30.0; never an exponent."""
    s = f"{v:.6f}".rstrip("0").rstrip(".")
    return "0" if s == "-0" else s


def _counterpart(name, to):
    """The muscle of `to` that does the same: the forearm twist is on LowerArm or on LowerArmTwist."""
    if name.endswith("LowerArmTwist.twist"):
        other = name.replace("LowerArmTwist.", "LowerArm.")
    else:
        other = re.sub(r"LowerArm\.twist$", "LowerArmTwist.twist", name)
    return next((n for n in (name, other) if n in to.muscles), None)


def parse(text, profiles, limits=None):
    """Text -> (Pose of the default profile, diagnostics, number of lines understood). Never raises.

    profiles: id -> Profile. limits: range of the enabled muscles of the default profile. A text of another of the
    profiles is read by that one and converted.
    """
    text = text.removeprefix("\ufeff")
    target = profiles[DEFAULT_PROFILE_ID]
    limits = target.limits() if limits is None else limits
    m = re.search(r"^[ \t]*@profile[ \t]+(\S+)", text, re.M)
    source = profiles.get(m.group(1), target) if m else target
    if source is target:
        return _parse(text, source, limits)

    converted = {}
    for muscle in source.muscles.values():
        to = _counterpart(muscle.name, target)
        if to is None:
            converted[muscle.name] = (muscle.min, muscle.max)
        elif to in limits:
            converted[muscle.name] = limits[to]
    pose, diagnostics, understood = _parse(text, source, converted)
    if pose.muscles is not None:
        out = {}
        for name, v in pose.muscles.items():
            to = _counterpart(name, target)
            if to is not None:
                out[to] = v
            elif v != 0:
                diagnostics.append(Diagnostic("warning", None, f'"{name}" ({source.id}) has no counterpart in {target.id}; ignored'))
        pose.muscles = out
    return pose, diagnostics, understood


def _parse(text, profile, limits):
    pose = Pose()
    diagnostics = []
    muscles = {}
    muscle_lines = {}
    has_muscles = is02 = False
    understood = 0

    def add(severity, line, message):
        diagnostics.append(Diagnostic(severity, line, message))

    for line, raw in enumerate(re.split(r"\r?\n", text), 1):
        body = raw.split("#", 1)[0].strip()
        if not body:
            continue
        head, *tokens = body.split()

        if head == "@profile":
            understood += 1
            if len(tokens) != 1:
                add("error", line, "@profile takes exactly one profile id")
            elif tokens[0] != profile.id:
                add("error", line, f'unsupported profile "{tokens[0]}"; reading as {profile.id}')
        elif head == "@parts":
            understood += 1
            is02 = True
            # an unknown part never widens the pose to the whole body
            pose.parts = pose.parts or []
            if not pose.parts and not tokens:
                add("error", line, f"parts needs at least one of {', '.join(PARTS)}")
            for t in tokens:
                if t not in PARTS:
                    add("error", line, f'unknown part "{t}" ({", ".join(PARTS)})')
                elif t in pose.parts:
                    add("warning", line, f'part "{t}" is listed more than once')
                else:
                    pose.parts.append(t)
        elif head.startswith("@"):
            add("error", line, f'unknown directive "{head}"')
        elif head == "root":
            understood += 1
            is02 = is02 or not tokens  # "root" alone: the default root
            pose.root = dict(pose.root or {})
            for tok in tokens:
                key, _, val = tok.partition("=")
                if key == "pos":
                    p = _numbers(val, 3)
                    if p:
                        pose.root["position"] = tuple(p)
                    else:
                        add("error", line, f'root pos must be x,y,z (got "{tok}")')
                elif key == "rot":
                    r = _numbers(val, 4)
                    if not r:
                        add("error", line, f'root rot must be x,y,z,w (got "{tok}")')
                        continue
                    n = math.hypot(*r)
                    if not n > 1e-12:
                        add("error", line, "root rotation must be a non-zero quaternion")
                        continue
                    if abs(n - 1) > 1e-6:
                        add("warning", line, "root rotation is not unit length; normalized")
                        r = [c / n for c in r]
                    pose.root["rotation"] = tuple(r)
                else:
                    add("error", line, f'unknown root parameter "{tok}"')
        elif head == "muscles":
            understood += 1
            is02 = has_muscles = True
            if tokens:
                add("error", line, "muscles takes no parameters (it says that the muscles without a line are 0°)")
        elif head in _UNUSED:
            understood += 1
            is02 = True
            if head not in pose.unused:
                pose.unused.append(head)
        else:
            bones = [f"left{head[5:]}", f"right{head[5:]}"] if head.startswith("both.") else [head]
            if not all(b in profile.bones for b in bones):
                add("error", line, f'unknown bone "{head}"')
                continue
            understood += 1
            has_muscles = True
            if not tokens:
                add("error", line, f'"{head}" has no muscle=value')
            for tok in tokens:
                movement, eq, val = tok.partition("=")
                if not eq or not movement:
                    add("error", line, f'expected muscle=value, got "{tok}"')
                    continue
                value = _number(val)
                if value is None:
                    add("error", line, f'"{tok}": value must be a decimal number in degrees')
                    continue
                if f"{bones[0]}.{movement}" not in profile.muscles:
                    add("error", line, f'unknown muscle "{movement}" for bone "{head}"')
                    continue
                for b in bones:
                    name = f"{b}.{movement}"
                    muscle_lines[name] = line
                    if name not in limits:
                        add("warning", line, f'"{name}" is disabled for this model; treated as 0°')
                        continue
                    if name in muscles:
                        add("warning", line, f'"{name}" is set more than once; the last value wins')
                    lo, hi = limits[name]
                    c = min(hi, max(lo, value))
                    if c != value:
                        add("warning", line, f'"{name}" = {fmt(value)} is out of range [{fmt(lo)}, {fmt(hi)}]; clamped to {fmt(c)}')
                    muscles[name] = c

    # a text without any 0.2 line: what is missing is the default (0.1), not "as it is"
    if has_muscles or not is02:
        pose.muscles = muscles
    if not is02 and pose.root is None:
        pose.root = {}
    if pose.parts is not None:
        for name in list(muscles):
            if not in_parts(profile.muscles[name].bone, pose.parts):
                del muscles[name]
                add("error", muscle_lines[name], f'"{name}" is not in the parts of this pose ({", ".join(pose.parts)}); ignored')
    return pose, diagnostics, understood


def serialize(pose, profile):
    """One line per bone in profile order, zero values omitted. A root of None is not written, and stays unchanged."""
    lines = [f"@profile {profile.id}"]
    if pose.parts:
        lines.append(f"@parts {' '.join(pose.parts)}")
    root = pose.root
    if root:
        items = ["root"]
        if "position" in root:
            items.append("pos=" + ",".join(map(fmt, root["position"])))
        if "rotation" in root:
            items.append("rot=" + ",".join(map(fmt, root["rotation"])))
        lines.append(" ".join(items))
    elif root is not None and pose.parts:
        lines.append("root")
    bone_lines = []
    for bone, muscles in profile.bones.items():
        items = [f"{m.movement}={fmt(pose.muscles[m.name])}" for m in muscles if fmt(pose.muscles.get(m.name, 0)) != "0"]
        if items:
            bone_lines.append(" ".join([bone, *items]))
    # "muscles" makes it a 0.2 text, where the missing root means "as it is"
    if (root is None and not pose.parts) or (pose.parts and not bone_lines):
        lines.append("muscles")
    return "\n".join(lines + bone_lines) + "\n"
