"""Import PocketMocap's FBX, GLB and BVH exports into Blender (bpy) and check the animation.

For each file: a fresh scene, Blender's own importer, then at several frames compare every
joint's world position with the positions the exporter was given. This checks the hierarchy,
bone offsets, Euler orders, units, axes and root motion in a real 3D tool.

Run: npm run test:blender   (needs `pip install bpy`; Node writes the sample files first)
"""

import json
import os
import subprocess
import sys
import tempfile

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TOLERANCE_M = 0.01  # 1 cm


def to_blender(p):
    """Our Y-up, facing +Z coordinates → Blender's Z-up (x, -z, y)."""
    return Vector((p[0], -p[2], p[1]))


def fresh_scene(fps):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = fps


def import_file(kind, path):
    if kind == "fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif kind == "glb":
        bpy.ops.import_scene.gltf(filepath=path)
    elif kind == "bvh":
        bpy.ops.import_anim.bvh(filepath=path, global_scale=0.01, use_fps_scale=False)


def key_frames(arm):
    """Scene frame of each key of the animation (from the first animated F-curve)."""
    action = arm.animation_data.action
    fcurves = None
    if hasattr(action, "fcurves") and len(action.fcurves):
        fcurves = action.fcurves
    else:  # Blender 4.4+ layered actions
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    if len(bag.fcurves):
                        fcurves = bag.fcurves
                        break
    best = max(fcurves, key=lambda fc: len(fc.keyframe_points))
    return [kp.co.x for kp in best.keyframe_points]


def check(kind, path, expected):
    fresh_scene(expected["fps"])
    import_file(kind, path)
    arms = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    assert len(arms) == 1, f"{kind}: expected one armature, got {len(arms)}"
    arm = arms[0]
    keys = key_frames(arm)
    assert len(keys) == expected["frameCount"], f"{kind}: {len(keys)} keys, expected {expected['frameCount']}"
    worst = 0.0
    worst_at = ""
    for f_str, joints in expected["frames"].items():
        f = int(f_str)
        frame = keys[f]
        bpy.context.scene.frame_set(int(frame), subframe=frame - int(frame))
        for name, pos in joints.items():
            pb = arm.pose.bones.get(name)
            assert pb is not None, f"{kind}: bone {name} missing"
            got = arm.matrix_world @ pb.head
            err = (got - to_blender(pos)).length
            if err > worst:
                worst, worst_at = err, f"{name} @ frame {f}"
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    skinned = any(m.find_armature() is not None or any(md.type == "ARMATURE" for md in m.modifiers) for m in meshes)
    print(f"  {kind.upper()}: {len(arm.data.bones)} bones, {len(keys)} keys, worst joint error {worst * 100:.3f} cm ({worst_at})"
          + (f", skinned mesh: {'yes' if skinned else 'no'}" if kind != "bvh" else ""))
    assert worst < TOLERANCE_M, f"{kind}: joint off by {worst * 100:.2f} cm at {worst_at}"
    if kind != "bvh":
        assert skinned, f"{kind}: mannequin mesh is not skinned to the armature"
        # Shell, joints and accent material slots, each used by some faces.
        slots = {m.name: len(m.material_slots) for m in meshes}
        used = {len({p.material_index for p in m.data.polygons}) for m in meshes}
        print(f"  {kind.upper()}: material slots {slots}, used {sorted(used)}")
        assert any(n == 3 for n in slots.values()) and 3 in used, f"{kind}: expected 3 material slots in use"


def check_gif(path):
    try:
        from PIL import Image
    except ImportError:
        print("  GIF: Pillow not installed, skipped")
        return
    im = Image.open(path)
    assert im.format == "GIF" and getattr(im, "n_frames", 1) == 6, "GIF frames"
    im.seek(5)
    im.convert("RGB").getpixel((0, 0))
    print(f"  GIF: {im.size[0]}x{im.size[1]}, {im.n_frames} frames, decodes fine")


def check_avatars():
    """The baked preview characters open in Blender as a 22-bone armature with a textured skinned mesh."""
    folder = os.path.join(HERE, "..", "..", "web", "assets", "avatars")
    for name in ["human", "cat", "dog", "skeleton"]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=os.path.join(folder, f"{name}.glb"))
        arms = [o for o in bpy.data.objects if o.type == "ARMATURE"]
        meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.vertex_groups]  # (the importer adds a bone-shape icosphere)
        assert len(arms) == 1 and len(arms[0].data.bones) == 22, f"{name}: 22-bone armature"
        assert meshes and all(m.find_armature() for m in meshes), f"{name}: skinned mesh"
        images = [i for i in bpy.data.images if i.size[0] > 0]
        assert images or name == "skeleton", f"{name}: textures load"  # the skeleton is coloured per vertex
        print(f"  {name}.glb: {len(meshes[0].data.polygons)} faces, {len(images)} textures, {len(bpy.data.materials)} materials")


def main():
    out = tempfile.mkdtemp(prefix="pocketmocap_")
    subprocess.run(["node", os.path.join(HERE, "make_samples.mjs"), out], check=True)
    with open(os.path.join(out, "expected.json")) as fh:
        expected = json.load(fh)
    failures = 0
    print(f"Blender {bpy.app.version_string}")
    for kind in ["fbx", "glb", "bvh"]:
        try:
            check(kind, os.path.join(out, f"sample.{kind}"), expected)
        except AssertionError as e:
            failures += 1
            print(f"  FAIL: {e}")
    for fn in (lambda: check_gif(os.path.join(out, "sample.gif")), check_avatars):
        try:
            fn()
        except AssertionError as e:
            failures += 1
            print(f"  FAIL: {e}")
    print(f"{failures} failure(s)")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
