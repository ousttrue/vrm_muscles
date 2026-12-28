# SPDX-License-Identifier: GPL-3.0-or-later
"""Copy and paste the pose of a humanoid armature as muscle text. https://github.com/ousttrue/vrm_muscles"""

from functools import cache
from pathlib import Path

import bpy
from bpy.app.translations import pgettext_iface as _

from . import pose_text
from .armature import ArmatureError, Rig, constrained, find_mapping, rotation_path
from .muscles import DEFAULT_PROFILE_ID, load_profile
from .translations import TRANSLATIONS

SCOPES = {"ALL": None, "LEGS": ["legs"], "LEFT_HAND": ["leftHand"], "RIGHT_HAND": ["rightHand"], "HANDS": ["leftHand", "rightHand"]}


@cache
def profiles():
    """The same files as the web demos use (src/profile), put here by build.py."""
    folder = Path(__file__).parent / "profiles"
    if not folder.is_dir():  # not from the zip: this folder of the repository is linked into Blender, for development
        folder = Path(__file__).resolve().parents[2] / "src/profile"
    return {p.id: p for p in map(load_profile, sorted(folder.glob("*.json")))}


def names(items, limit=4):
    items = list(items)
    return ", ".join(items[:limit]) + (" …" if len(items) > limit else "")


def read_clipboard(context):
    return context.window_manager.clipboard


def write_clipboard(context, text):
    context.window_manager.clipboard = text


class _PoseOperator:
    @classmethod
    def poll(cls, context):
        return context.object is not None and context.object.type == "ARMATURE" and context.mode in {"POSE", "OBJECT"}

    def rig(self, context):
        """None: reported why not."""
        obj = context.object
        if obj.data.pose_position == "REST":
            self.report({"ERROR"}, _("The armature shows its rest position; switch it to the pose position"))
            return None
        try:
            rig = Rig(obj, profiles()[DEFAULT_PROFILE_ID])
        except ArmatureError as e:
            self.report({"ERROR"}, _(e.args[0]).format(*e.args[1:]))
            return None
        if off := rig.not_t_pose():
            self.warn(_("The rest position is not a T-Pose, the values will be off: {}").format(names(f"{n} {d:.0f}°" for n, d in off)))
        return rig

    def warn(self, message):
        self.warnings = getattr(self, "warnings", 0) + 1
        self.report({"WARNING"}, message)

    def done(self, message):
        """The last report is the one shown; the warnings are in the Info editor."""
        n = getattr(self, "warnings", 0)
        self.report({"WARNING" if n else "INFO"}, message + (" " + _("({} warnings, see the Info editor)").format(n) if n else ""))
        return {"FINISHED"}


class VRM_MUSCLES_OT_copy(_PoseOperator, bpy.types.Operator):
    """Copy the pose to the clipboard as muscle text"""

    bl_idname = "vrm_muscles.copy"
    bl_label = "Copy Muscle Text"
    bl_options = {"REGISTER"}

    scope: bpy.props.EnumProperty(
        name="Scope",
        items=[
            ("ALL", "Whole Body", "All the muscles"),
            ("LEGS", "Legs", "Partial pose: only the legs"),
            ("HANDS", "Both Hands", "Partial pose: only the fingers"),
            ("LEFT_HAND", "Left Hand", "Partial pose: only the fingers"),
            ("RIGHT_HAND", "Right Hand", "Partial pose: only the fingers"),
        ],
    )
    with_root: bpy.props.BoolProperty(name="Hips", description="Include the position and rotation of the hips (root)", default=True)

    def execute(self, context):
        rig = self.rig(context)
        if not rig:
            return {"CANCELLED"}
        pose, dropped, clamped = rig.read(SCOPES[self.scope], self.with_root)
        if dropped:
            self.warn(_("Rotation the muscles cannot express was dropped: {}").format(names(f"{n} {d:.1f}°" for n, d in dropped)))
        if clamped:
            self.warn(_("Clamped to the range: {}").format(names(clamped)))
        write_clipboard(context, pose_text.serialize(pose, rig.profile))
        return self.done(_("Copied the muscle text"))


class VRM_MUSCLES_OT_paste(_PoseOperator, bpy.types.Operator):
    """Pose the armature by the muscle text in the clipboard"""

    bl_idname = "vrm_muscles.paste"
    bl_label = "Paste Muscle Text"
    bl_options = {"REGISTER", "UNDO"}

    with_root: bpy.props.BoolProperty(name="Hips", description="Apply the position and rotation of the hips (root)", default=True)

    def execute(self, context):
        text = read_clipboard(context)
        if text.removeprefix("\ufeff").lstrip().startswith("{"):
            self.report({"ERROR"}, _("The JSON notation is not supported; copy the text notation"))
            return {"CANCELLED"}
        rig = self.rig(context)
        if not rig:
            return {"CANCELLED"}
        pose, diagnostics, understood = pose_text.parse(text, profiles(), rig.limits())
        if not understood:
            self.report({"ERROR"}, _("There is no muscle text in the clipboard"))
            return {"CANCELLED"}
        for d in diagnostics:
            self.warn(str(d))
        if pose.unused:
            self.warn(_("Not used in Blender: {}").format(", ".join(pose.unused)))
        changed = rig.write(pose, self.with_root)
        if held := [pb.name for pb in changed if constrained(pb)]:
            self.warn(_("Constraints may override the pose of: {}").format(names(held)))
        if context.scene.tool_settings.use_keyframe_insert_auto:
            hips = rig.mapping["hips"]
            for pb in changed:
                pb.keyframe_insert(rotation_path(pb), group=pb.name)
                if pb.name == hips:
                    pb.keyframe_insert("location", group=pb.name)
        return self.done(_("Pasted the muscle text"))


class VRM_MUSCLES_PT_panel(bpy.types.Panel):
    bl_label = "VRM Muscles"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "VRM Muscles"

    def draw(self, context):
        layout = self.layout
        obj = context.object
        if obj is None or obj.type != "ARMATURE":
            layout.label(text="Select an armature", icon="INFO")
            return
        wm = context.window_manager
        profile = profiles()[DEFAULT_PROFILE_ID]
        mapping, source = find_mapping(obj.data, profile)
        box = layout.box()
        box.label(text=_("Humanoid bones: {} / {}").format(len(mapping), len(profile.bones) + 1), icon="ARMATURE_DATA", translate=False)
        box.label(text=_("Found by: {}").format(_(source)), translate=False)

        layout.prop(wm, "vrm_muscles_with_root")
        row = layout.row(align=True)
        row.scale_y = 1.4
        op = row.operator(VRM_MUSCLES_OT_copy.bl_idname, text="Copy", icon="COPYDOWN")
        op.scope, op.with_root = "ALL", wm.vrm_muscles_with_root
        row.operator(VRM_MUSCLES_OT_paste.bl_idname, text="Paste", icon="PASTEDOWN").with_root = wm.vrm_muscles_with_root

        layout.label(text="Copy a Part")
        grid = layout.grid_flow(columns=2, align=True, even_columns=True)
        for scope, label in (("LEGS", "Legs"), ("HANDS", "Both Hands"), ("LEFT_HAND", "Left Hand"), ("RIGHT_HAND", "Right Hand")):
            grid.operator(VRM_MUSCLES_OT_copy.bl_idname, text=label).scope = scope


def menu(self, _context):
    self.layout.separator()
    self.layout.operator(VRM_MUSCLES_OT_copy.bl_idname, icon="COPYDOWN")
    self.layout.operator(VRM_MUSCLES_OT_paste.bl_idname, icon="PASTEDOWN")


CLASSES = (VRM_MUSCLES_OT_copy, VRM_MUSCLES_OT_paste, VRM_MUSCLES_PT_panel)


def register():
    for c in CLASSES:
        bpy.utils.register_class(c)
    bpy.types.WindowManager.vrm_muscles_with_root = bpy.props.BoolProperty(
        name="Include the Hips", description="Copy and paste the position and rotation of the hips (root) too", default=True
    )
    bpy.types.VIEW3D_MT_pose.append(menu)
    bpy.app.translations.register(__package__, TRANSLATIONS)


def unregister():
    bpy.app.translations.unregister(__package__)
    bpy.types.VIEW3D_MT_pose.remove(menu)
    del bpy.types.WindowManager.vrm_muscles_with_root
    for c in reversed(CLASSES):
        bpy.utils.unregister_class(c)
