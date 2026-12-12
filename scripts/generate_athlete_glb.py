"""
Headless Blender 4.x generator for a rigged 3D Humanoid Soccer Athlete (.glb)
with multi-slot PBR materials, clean bone weights, UV-mapped jersey back/front,
and 10 baked skeletal mocap-style soccer animation clips.

Usage:
  "C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe" --background --python scripts/generate_athlete_glb.py
"""

import os
import math
import bpy
import bmesh
from mathutils import Vector, Matrix

OUTPUT_REL_PATH = os.path.join("public", "assets", "models", "soccer_athlete.glb")


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30


def make_pbr_material(name, base_color, roughness=0.65, metallic=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
    return mat


def add_tapered_limb(bm, p0, p1, r0_x, r0_y, r1_x, r1_y, segs=14, rings=5, mat_index=0, cap_ends=True):
    """Creates a smooth, anatomically tapered capsule/limb between p0 and p1 with clean UVs."""
    uv_layer = bm.loops.layers.uv.verify()
    axis = (p1 - p0)
    length = axis.length
    if length < 1e-5:
        return []
    dir_v = axis.normalized()
    up_ref = Vector((0, 1, 0)) if abs(dir_v.y) < 0.9 else Vector((1, 0, 0))
    side_x = dir_v.cross(up_ref).normalized()
    side_y = side_x.cross(dir_v).normalized()

    ring_verts = []
    created_verts = []
    for r_i in range(rings + 1):
        t = r_i / rings
        # Smooth anatomical muscle belly swell in middle of limb
        swell = 1.0 + 0.07 * math.sin(t * math.pi)
        rx = (r0_x * (1 - t) + r1_x * t) * swell
        ry = (r0_y * (1 - t) + r1_y * t) * swell
        center = p0.lerp(p1, t)
        ring = []
        for s_i in range(segs):
            ang = (s_i / segs) * math.pi * 2.0
            offset = side_x * (math.cos(ang) * rx) + side_y * (math.sin(ang) * ry)
            v = bm.verts.new(center + offset)
            ring.append(v)
            created_verts.append((v, t))
        ring_verts.append(ring)

    for r_i in range(rings):
        t0 = r_i / rings
        t1 = (r_i + 1) / rings
        for s_i in range(segs):
            s_next = (s_i + 1) % segs
            v00 = ring_verts[r_i][s_i]
            v01 = ring_verts[r_i][s_next]
            v11 = ring_verts[r_i + 1][s_next]
            v10 = ring_verts[r_i + 1][s_i]
            f = bm.faces.new((v00, v01, v11, v10))
            f.material_index = mat_index
            f.smooth = True
            u0 = s_i / segs
            u1 = (s_i + 1) / segs
            uvs = [(u0, t0), (u1, t0), (u1, t1), (u0, t1)]
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv

    if cap_ends:
        for end_idx, center_pt, flip in [(0, p0, True), (-1, p1, False)]:
            c_vert = bm.verts.new(center_pt)
            created_verts.append((c_vert, 0.0 if end_idx == 0 else 1.0))
            ring = ring_verts[end_idx]
            for s_i in range(segs):
                s_next = (s_i + 1) % segs
                tri = (c_vert, ring[s_next], ring[s_i]) if flip else (c_vert, ring[s_i], ring[s_next])
                f = bm.faces.new(tri)
                f.material_index = mat_index
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = (0.05, 0.05)

    return created_verts


def add_ellipsoid(bm, center, rx, ry, rz, u_segs=16, v_segs=12, mat_index=0, z_clip_min=-1.0, z_clip_max=1.0):
    uv_layer = bm.loops.layers.uv.verify()
    grid = []
    created = []
    for vi in range(v_segs + 1):
        vt = vi / v_segs
        phi = math.pi * (vt - 0.5)
        sin_p = math.sin(phi)
        if sin_p < z_clip_min or sin_p > z_clip_max:
            continue
        cos_p = math.cos(phi)
        row = []
        for ui in range(u_segs):
            ang = (ui / u_segs) * math.pi * 2.0
            pt = Vector((
                center.x + math.cos(ang) * cos_p * rx,
                center.y + math.sin(ang) * cos_p * ry,
                center.z + sin_p * rz,
            ))
            v = bm.verts.new(pt)
            row.append(v)
            created.append(v)
        grid.append(row)

    for r_i in range(len(grid) - 1):
        for u_i in range(u_segs):
            u_next = (u_i + 1) % u_segs
            f = bm.faces.new((grid[r_i][u_i], grid[r_i][u_next], grid[r_i + 1][u_next], grid[r_i + 1][u_i]))
            f.material_index = mat_index
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = (0.1, 0.1)
    return created


def create_armature():
    arm_data = bpy.data.armatures.new("SoccerArmatureData")
    arm_obj = bpy.data.objects.new("SoccerArmature", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')

    eb = arm_data.edit_bones

    def make_bone(name, head, tail, parent_name=None, connected=False):
        b = eb.new(name)
        b.head = Vector(head)
        b.tail = Vector(tail)
        if parent_name and parent_name in eb:
            b.parent = eb[parent_name]
            b.use_connect = connected
        # Align bone Z toward Front (-Y in Blender = +Z in glTF/Three.js)
        # so positive local X rotation always swings forward!
        b.align_roll(Vector((0, -1, 0)))
        return b

    # Core spine chain (Total athlete height ~1.80m)
    make_bone("Hips", (0, 0, 0.94), (0, 0, 1.07))
    make_bone("Spine", (0, 0, 1.07), (0, 0, 1.25), "Hips", True)
    make_bone("Chest", (0, 0, 1.25), (0, 0, 1.48), "Spine", True)
    make_bone("Neck", (0, 0, 1.48), (0, 0, 1.57), "Chest", True)
    make_bone("Head", (0, 0, 1.57), (0, 0, 1.79), "Neck", True)

    # Arms (+X is Left, -X is Right when facing -Y)
    for side, sgn in [("L", 1.0), ("R", -1.0)]:
        make_bone(f"Shoulder.{side}", (sgn * 0.06, 0.0, 1.45), (sgn * 0.20, 0.0, 1.44), "Chest", False)
        make_bone(f"UpperArm.{side}", (sgn * 0.20, 0.0, 1.44), (sgn * 0.23, 0.01, 1.17), f"Shoulder.{side}", True)
        make_bone(f"LowerArm.{side}", (sgn * 0.23, 0.01, 1.17), (sgn * 0.25, -0.02, 0.92), f"UpperArm.{side}", True)
        make_bone(f"Hand.{side}", (sgn * 0.25, -0.02, 0.92), (sgn * 0.26, -0.03, 0.81), f"LowerArm.{side}", True)

    # Legs
    for side, sgn in [("L", 1.0), ("R", -1.0)]:
        make_bone(f"UpperLeg.{side}", (sgn * 0.105, 0.0, 0.93), (sgn * 0.105, -0.01, 0.50), "Hips", False)
        make_bone(f"LowerLeg.{side}", (sgn * 0.105, -0.01, 0.50), (sgn * 0.105, 0.01, 0.09), f"UpperLeg.{side}", True)
        b_foot = eb.new(f"Foot.{side}")
        b_foot.head = Vector((sgn * 0.105, 0.01, 0.09))
        b_foot.tail = Vector((sgn * 0.105, -0.17, 0.03))
        b_foot.parent = eb[f"LowerLeg.{side}"]
        b_foot.use_connect = True
        b_foot.align_roll(Vector((0, 0, 1)))

    bpy.ops.object.mode_set(mode='OBJECT')
    return arm_obj


def create_athlete_mesh(arm_obj):
    # Materials:
    # 0: Skin, 1: Jersey, 2: Shorts, 3: Socks, 4: Boots, 5: Hair, 6: Eyes
    mats = [
        make_pbr_material("Mat_Skin", (0.76, 0.55, 0.42), roughness=0.58),
        make_pbr_material("Mat_Jersey", (0.12, 0.36, 0.82), roughness=0.68),
        make_pbr_material("Mat_Shorts", (0.95, 0.96, 0.98), roughness=0.72),
        make_pbr_material("Mat_Socks", (0.12, 0.36, 0.82), roughness=0.72),
        make_pbr_material("Mat_Boots", (0.96, 0.32, 0.08), roughness=0.32, metallic=0.15),
        make_pbr_material("Mat_Hair", (0.10, 0.08, 0.07), roughness=0.82),
        make_pbr_material("Mat_Eyes", (0.06, 0.06, 0.08), roughness=0.2),
    ]

    mesh = bpy.data.meshes.new("SoccerAthleteMeshData")
    obj = bpy.data.objects.new("SoccerAthleteMesh", mesh)
    bpy.context.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)

    bm = bmesh.new()
    weight_map = {}  # vert -> dict(bone_name -> weight)

    def assign_blend(verts_with_t, bone_a, bone_b=None):
        for item in verts_with_t:
            v, t = item if isinstance(item, tuple) else (item, 0.0)
            d = weight_map.setdefault(v, {})
            if bone_b is None:
                d[bone_a] = 1.0
            else:
                # Smooth joint transition near ends
                w_b = max(0.0, min(1.0, (t - 0.72) / 0.28)) if t > 0.72 else 0.0
                d[bone_a] = d.get(bone_a, 0.0) + (1.0 - w_b)
                if w_b > 0:
                    d[bone_b] = d.get(bone_b, 0.0) + w_b

    # 1. Pelvis / Shorts waist (Mat_Shorts = 2)
    pelvis = add_tapered_limb(
        bm, Vector((0, 0, 0.89)), Vector((0, 0, 1.08)),
        0.165, 0.115, 0.155, 0.108, segs=18, rings=4, mat_index=2
    )
    assign_blend(pelvis, "Hips", "Spine")

    # 2. Lower & Upper Jersey Torso (Mat_Jersey = 1) with clean cylindrical UVs for back number!
    waist = add_tapered_limb(
        bm, Vector((0, 0, 1.06)), Vector((0, 0, 1.26)),
        0.155, 0.108, 0.182, 0.122, segs=20, rings=4, mat_index=1
    )
    assign_blend(waist, "Spine", "Chest")

    chest = add_tapered_limb(
        bm, Vector((0, 0, 1.25)), Vector((0, 0, 1.48)),
        0.182, 0.122, 0.205, 0.126, segs=20, rings=5, mat_index=1
    )
    # Remap chest UVs cleanly so back center (+Y in Blender) sits at UV (0.5, 0.5) for back number!
    uv_layer = bm.loops.layers.uv.verify()
    chest_vert_set = {v for v, _ in chest}
    for f in bm.faces:
        if f.material_index == 1 and all(v in chest_vert_set for v in f.verts):
            for loop in f.loops:
                co = loop.vert.co
                if co.y > 0.0:  # Back of jersey!
                    u = 0.5 - (co.x / 0.22) * 0.36
                    v_uv = 0.22 + ((co.z - 1.25) / 0.23) * 0.62
                    loop[uv_layer].uv = (max(0.12, min(0.88, u)), max(0.15, min(0.88, v_uv)))
                else:
                    # Front jersey area placed in bottom strip of texture
                    loop[uv_layer].uv = (0.05, 0.05)
    assign_blend(chest, "Chest")

    # 3. Neck, Head, Nose, Ears, Eyes & Hair
    neck = add_tapered_limb(
        bm, Vector((0, 0, 1.47)), Vector((0, 0.005, 1.58)),
        0.064, 0.062, 0.058, 0.058, segs=14, rings=3, mat_index=0
    )
    assign_blend(neck, "Neck", "Head")

    head_v = add_ellipsoid(bm, Vector((0, -0.01, 1.685)), 0.092, 0.106, 0.116, u_segs=18, v_segs=14, mat_index=0)
    assign_blend(head_v, "Head")

    # Nose bridge
    nose_v = add_ellipsoid(bm, Vector((0, -0.114, 1.678)), 0.016, 0.022, 0.024, u_segs=8, v_segs=6, mat_index=0)
    assign_blend(nose_v, "Head")

    # Eyes
    for sgn in (-1.0, 1.0):
        eye_v = add_ellipsoid(bm, Vector((sgn * 0.034, -0.098, 1.698)), 0.013, 0.010, 0.010, u_segs=8, v_segs=6, mat_index=6)
        assign_blend(eye_v, "Head")
        ear_v = add_ellipsoid(bm, Vector((sgn * 0.093, 0.0, 1.682)), 0.014, 0.022, 0.028, u_segs=8, v_segs=6, mat_index=0)
        assign_blend(ear_v, "Head")

    # Athletic short-fade hair cap (Mat_Hair = 5)
    hair_v = add_ellipsoid(
        bm, Vector((0, 0.002, 1.696)), 0.097, 0.111, 0.118,
        u_segs=18, v_segs=12, mat_index=5, z_clip_min=0.08, z_clip_max=1.0
    )
    assign_blend(hair_v, "Head")

    # 4. Left & Right Arms (Short sleeve jersey + bare skin forearms + hands)
    for side, sgn in [("L", 1.0), ("R", -1.0)]:
        sleeve = add_tapered_limb(
            bm, Vector((sgn * 0.18, 0.0, 1.45)), Vector((sgn * 0.218, 0.005, 1.31)),
            0.062, 0.060, 0.054, 0.054, segs=12, rings=3, mat_index=1
        )
        assign_blend(sleeve, f"UpperArm.{side}")

        bicep = add_tapered_limb(
            bm, Vector((sgn * 0.216, 0.005, 1.32)), Vector((sgn * 0.23, 0.01, 1.17)),
            0.049, 0.049, 0.044, 0.044, segs=12, rings=3, mat_index=0
        )
        assign_blend(bicep, f"UpperArm.{side}", f"LowerArm.{side}")

        forearm = add_tapered_limb(
            bm, Vector((sgn * 0.23, 0.01, 1.17)), Vector((sgn * 0.25, -0.02, 0.92)),
            0.044, 0.043, 0.033, 0.031, segs=12, rings=4, mat_index=0
        )
        assign_blend(forearm, f"LowerArm.{side}", f"Hand.{side}")

        hand = add_ellipsoid(
            bm, Vector((sgn * 0.256, -0.026, 0.865)), 0.024, 0.036, 0.056, u_segs=10, v_segs=8, mat_index=0
        )
        assign_blend(hand, f"Hand.{side}")

    # 5. Left & Right Legs (Shorts legs + bare thigh/knee + high soccer socks + molded boots)
    for side, sgn in [("L", 1.0), ("R", -1.0)]:
        short_leg = add_tapered_limb(
            bm, Vector((sgn * 0.105, 0.0, 0.92)), Vector((sgn * 0.105, -0.006, 0.66)),
            0.092, 0.094, 0.082, 0.082, segs=14, rings=4, mat_index=2
        )
        assign_blend(short_leg, f"UpperLeg.{side}")

        knee_skin = add_tapered_limb(
            bm, Vector((sgn * 0.105, -0.006, 0.67)), Vector((sgn * 0.105, -0.01, 0.47)),
            0.072, 0.074, 0.059, 0.061, segs=14, rings=4, mat_index=0
        )
        assign_blend(knee_skin, f"UpperLeg.{side}", f"LowerLeg.{side}")

        sock_calf = add_tapered_limb(
            bm, Vector((sgn * 0.105, -0.008, 0.48)), Vector((sgn * 0.105, 0.01, 0.09)),
            0.060, 0.063, 0.043, 0.045, segs=14, rings=5, mat_index=3
        )
        assign_blend(sock_calf, f"LowerLeg.{side}", f"Foot.{side}")

        boot = add_tapered_limb(
            bm, Vector((sgn * 0.105, 0.035, 0.065)), Vector((sgn * 0.105, -0.185, 0.032)),
            0.048, 0.046, 0.042, 0.028, segs=12, rings=4, mat_index=4
        )
        assign_blend(boot, f"Foot.{side}")

    bm.normal_update()
    bm.to_mesh(mesh)

    # Transfer vertex weights into named Vertex Groups matching Armature bones
    vgroups = {}
    for b in arm_obj.data.bones:
        vgroups[b.name] = obj.vertex_groups.new(name=b.name)

    bm.verts.ensure_lookup_table()
    for v in bm.verts:
        wdict = weight_map.get(v, {"Hips": 1.0})
        total = sum(wdict.values()) or 1.0
        for bname, w in wdict.items():
            if bname in vgroups and w > 0.001:
                vgroups[bname].add([v.index], w / total, 'REPLACE')

    bm.free()

    # Parent mesh to armature with Armature modifier
    obj.parent = arm_obj
    mod = obj.modifiers.new(name="Armature", type='ARMATURE')
    mod.object = arm_obj
    return obj


def set_pose(arm_obj, frame, pose_dict, hip_offset=(0.0, 0.0, 0.0)):
    bpy.context.scene.frame_set(frame)
    pb = arm_obj.pose.bones
    # Reset all bones first
    for b in pb:
        b.rotation_mode = 'XYZ'
        b.rotation_euler = (0.0, 0.0, 0.0)
        b.location = (0.0, 0.0, 0.0)

    pb["Hips"].location = Vector(hip_offset)

    for bname, rot in pose_dict.items():
        if bname in pb:
            pb[bname].rotation_euler = rot

    for b in pb:
        b.keyframe_insert(data_path="rotation_euler", frame=frame)
    pb["Hips"].keyframe_insert(data_path="location", frame=frame)


def build_animations(arm_obj):
    arm_obj.animation_data_create()
    actions = []

    def new_action(name):
        act = bpy.data.actions.new(name=name)
        arm_obj.animation_data.action = act
        actions.append(act)
        return act

    # 1. IDLE (Frames 0..40, athletic breathing & ready stance)
    new_action("Idle")
    for f, ph in [(0, 0.0), (20, math.pi), (40, math.pi * 2)]:
        breathe = math.sin(ph) * 0.03
        set_pose(arm_obj, f, {
            "Spine": (0.05 + breathe, 0.0, 0.0),
            "Chest": (0.04 + breathe, 0.0, 0.0),
            "UpperArm.L": (0.08, 0.0, -0.14),
            "UpperArm.R": (0.08, 0.0, 0.14),
            "LowerArm.L": (0.38, 0.0, 0.0),
            "LowerArm.R": (0.38, 0.0, 0.0),
            "UpperLeg.L": (0.10, 0.0, -0.04),
            "UpperLeg.R": (0.10, 0.0, 0.04),
            "LowerLeg.L": (-0.18, 0.0, 0.0),
            "LowerLeg.R": (-0.18, 0.0, 0.0),
        }, hip_offset=(0.0, 0.0, -0.02 + math.cos(ph) * 0.008))

    # 2. JOG (Frames 0..24 rhythmic running cycle)
    new_action("Jog")
    jog_frames = 24
    for step in range(0, jog_frames + 1, 3):
        ph = (step / jog_frames) * math.pi * 2.0
        s = math.sin(ph)
        c = math.cos(ph)
        knee_l = -0.25 - max(0.0, -c) * 0.85
        knee_r = -0.25 - max(0.0, c) * 0.85
        set_pose(arm_obj, step, {
            "Hips": (0.07, 0.0, s * 0.06),
            "Spine": (0.09, 0.0, -s * 0.12),
            "Chest": (0.08, 0.0, -s * 0.14),
            "Head": (-0.10, 0.0, s * 0.08),
            "UpperLeg.L": (s * 0.62 + 0.08, 0.0, 0.0),
            "LowerLeg.L": (knee_l, 0.0, 0.0),
            "Foot.L": (-s * 0.22, 0.0, 0.0),
            "UpperLeg.R": (-s * 0.62 + 0.08, 0.0, 0.0),
            "LowerLeg.R": (knee_r, 0.0, 0.0),
            "Foot.R": (s * 0.22, 0.0, 0.0),
            "UpperArm.L": (-s * 0.52, 0.0, -0.15),
            "LowerArm.L": (1.05, 0.0, 0.0),
            "UpperArm.R": (s * 0.52, 0.0, 0.15),
            "LowerArm.R": (1.05, 0.0, 0.0),
        }, hip_offset=(0.0, 0.0, abs(s) * 0.045 - 0.02))

    # 3. SPRINT (Frames 0..18 explosive high-knee drive & forward torso lean)
    new_action("Sprint")
    sp_frames = 18
    for step in range(0, sp_frames + 1, 3):
        ph = (step / sp_frames) * math.pi * 2.0
        s = math.sin(ph)
        c = math.cos(ph)
        knee_l = -0.30 - max(0.0, -c) * 1.25
        knee_r = -0.30 - max(0.0, c) * 1.25
        set_pose(arm_obj, step, {
            "Hips": (0.14, 0.0, s * 0.09),
            "Spine": (0.16, 0.0, -s * 0.18),
            "Chest": (0.14, 0.0, -s * 0.20),
            "Head": (-0.22, 0.0, s * 0.12),
            "UpperLeg.L": (s * 0.98 + 0.14, 0.0, 0.0),
            "LowerLeg.L": (knee_l, 0.0, 0.0),
            "Foot.L": (-s * 0.35, 0.0, 0.0),
            "UpperLeg.R": (-s * 0.98 + 0.14, 0.0, 0.0),
            "LowerLeg.R": (knee_r, 0.0, 0.0),
            "Foot.R": (s * 0.35, 0.0, 0.0),
            "UpperArm.L": (-s * 0.88, 0.0, -0.18),
            "LowerArm.L": (1.35, 0.0, 0.0),
            "UpperArm.R": (s * 0.88, 0.0, 0.18),
            "LowerArm.R": (1.35, 0.0, 0.0),
        }, hip_offset=(0.0, 0.0, abs(s) * 0.075 - 0.04))

    # 4. JOCKEY (Frames 0..20 defensive low crouch shuffle)
    new_action("Jockey")
    for f, ph in [(0, 0.0), (10, math.pi), (20, math.pi * 2)]:
        sw = math.sin(ph)
        set_pose(arm_obj, f, {
            "Spine": (0.24, 0.0, 0.0),
            "Chest": (0.18, 0.0, 0.0),
            "Head": (-0.25, 0.0, 0.0),
            "UpperArm.L": (0.25, 0.0, -0.45),
            "UpperArm.R": (0.25, 0.0, 0.45),
            "LowerArm.L": (0.65, 0.0, 0.0),
            "LowerArm.R": (0.65, 0.0, 0.0),
            "UpperLeg.L": (0.48 + sw * 0.12, 0.0, -0.16),
            "UpperLeg.R": (0.48 - sw * 0.12, 0.0, 0.16),
            "LowerLeg.L": (-0.82, 0.0, 0.0),
            "LowerLeg.R": (-0.82, 0.0, 0.0),
        }, hip_offset=(sw * 0.03, 0.0, -0.13))

    # 5. PASS (Frames 0..16 crisp inside-foot pass strike)
    new_action("Pass")
    set_pose(arm_obj, 0, {
        "Spine": (0.08, 0.0, 0.10),
        "UpperLeg.L": (0.22, 0.0, -0.05),
        "LowerLeg.L": (-0.30, 0.0, 0.0),
        "UpperLeg.R": (-0.42, 0.0, 0.08),
        "LowerLeg.R": (-0.75, 0.0, 0.0),
        "UpperArm.L": (0.40, 0.0, -0.35),
        "UpperArm.R": (-0.25, 0.0, 0.25),
    }, hip_offset=(0.0, 0.0, -0.03))
    set_pose(arm_obj, 7, {
        "Spine": (0.05, 0.0, -0.16),
        "UpperLeg.L": (-0.12, 0.0, -0.06),
        "LowerLeg.L": (-0.22, 0.0, 0.0),
        "UpperLeg.R": (0.68, 0.0, -0.12),
        "LowerLeg.R": (-0.12, 0.0, 0.0),
        "Foot.R": (0.15, 0.0, -0.35),
        "UpperArm.L": (0.55, 0.0, -0.45),
        "UpperArm.R": (-0.35, 0.0, 0.25),
    }, hip_offset=(0.0, 0.0, -0.02))
    set_pose(arm_obj, 16, {
        "Spine": (0.06, 0.0, 0.0),
        "UpperLeg.L": (0.10, 0.0, -0.04),
        "LowerLeg.L": (-0.18, 0.0, 0.0),
        "UpperLeg.R": (0.18, 0.0, 0.04),
        "LowerLeg.R": (-0.25, 0.0, 0.0),
        "UpperArm.L": (0.15, 0.0, -0.18),
        "UpperArm.R": (0.15, 0.0, 0.18),
    }, hip_offset=(0.0, 0.0, -0.02))

    # 6. SHOOT (Frames 0..22 full-power instep volley/drive + follow-through)
    new_action("Shoot")
    set_pose(arm_obj, 0, {
        "Spine": (0.14, 0.0, 0.25),
        "Chest": (0.10, 0.0, 0.20),
        "UpperLeg.L": (0.38, 0.0, -0.10),
        "LowerLeg.L": (-0.42, 0.0, 0.0),
        "UpperLeg.R": (-0.82, 0.0, 0.12),
        "LowerLeg.R": (-1.35, 0.0, 0.0),
        "UpperArm.L": (0.75, 0.0, -0.60),
        "LowerArm.L": (0.55, 0.0, 0.0),
        "UpperArm.R": (-0.55, 0.0, 0.35),
    }, hip_offset=(0.0, 0.0, -0.06))
    set_pose(arm_obj, 9, {
        "Spine": (-0.06, 0.0, -0.28),
        "Chest": (-0.04, 0.0, -0.22),
        "UpperLeg.L": (-0.24, 0.0, -0.08),
        "LowerLeg.L": (-0.20, 0.0, 0.0),
        "UpperLeg.R": (1.15, 0.0, -0.08),
        "LowerLeg.R": (-0.08, 0.0, 0.0),
        "Foot.R": (-0.38, 0.0, 0.0),
        "UpperArm.L": (-0.30, 0.0, -0.45),
        "UpperArm.R": (0.50, 0.0, 0.35),
    }, hip_offset=(0.0, 0.0, 0.03))
    set_pose(arm_obj, 22, {
        "Spine": (0.10, 0.0, 0.0),
        "UpperLeg.L": (0.12, 0.0, -0.04),
        "LowerLeg.L": (-0.20, 0.0, 0.0),
        "UpperLeg.R": (0.20, 0.0, 0.04),
        "LowerLeg.R": (-0.30, 0.0, 0.0),
        "UpperArm.L": (0.12, 0.0, -0.16),
        "UpperArm.R": (0.12, 0.0, 0.16),
    }, hip_offset=(0.0, 0.0, -0.02))

    # 7. TACKLE (Frames 0..18 lunging standing block tackle)
    new_action("Tackle")
    set_pose(arm_obj, 0, {
        "Spine": (0.20, 0.0, 0.0),
        "UpperLeg.R": (0.30, 0.0, 0.05),
        "LowerLeg.R": (-0.60, 0.0, 0.0),
    }, hip_offset=(0.0, 0.0, -0.05))
    set_pose(arm_obj, 7, {
        "Spine": (0.35, 0.0, -0.15),
        "UpperLeg.L": (-0.45, 0.0, -0.10),
        "LowerLeg.L": (-0.95, 0.0, 0.0),
        "UpperLeg.R": (1.05, 0.0, 0.10),
        "LowerLeg.R": (-0.25, 0.0, 0.0),
        "UpperArm.L": (0.55, 0.0, -0.50),
        "UpperArm.R": (-0.35, 0.0, 0.45),
    }, hip_offset=(0.0, -0.18, -0.22))
    set_pose(arm_obj, 18, {
        "Spine": (0.10, 0.0, 0.0),
        "UpperLeg.L": (0.12, 0.0, -0.04),
        "LowerLeg.L": (-0.20, 0.0, 0.0),
        "UpperLeg.R": (0.12, 0.0, 0.04),
        "LowerLeg.R": (-0.20, 0.0, 0.0),
    }, hip_offset=(0.0, 0.0, -0.02))

    # 8 & 9. GK DIVE LEFT & DIVE RIGHT (Frames 0..22 full horizontal goalkeeper stretch)
    for act_name, sgn in [("DiveLeft", 1.0), ("DiveRight", -1.0)]:
        new_action(act_name)
        set_pose(arm_obj, 0, {
            "Spine": (0.22, 0.0, 0.0),
            "UpperLeg.L": (0.45, 0.0, -0.12),
            "UpperLeg.R": (0.45, 0.0, 0.12),
            "LowerLeg.L": (-0.75, 0.0, 0.0),
            "LowerLeg.R": (-0.75, 0.0, 0.0),
        }, hip_offset=(0.0, 0.0, -0.12))
        set_pose(arm_obj, 9, {
            "Hips": (0.0, sgn * 1.15, 0.0),
            "Spine": (0.05, sgn * 0.18, 0.0),
            "UpperArm.L": (2.65, 0.0, -0.15),
            "UpperArm.R": (2.65, 0.0, 0.15),
            "LowerArm.L": (0.15, 0.0, 0.0),
            "LowerArm.R": (0.15, 0.0, 0.0),
            "UpperLeg.L": (0.15, 0.0, -0.08),
            "UpperLeg.R": (0.15, 0.0, 0.08),
        }, hip_offset=(sgn * 0.65, 0.0, -0.25))
        set_pose(arm_obj, 22, {
            "Spine": (0.12, 0.0, 0.0),
            "UpperLeg.L": (0.20, 0.0, -0.05),
            "UpperLeg.R": (0.20, 0.0, 0.05),
            "LowerLeg.L": (-0.32, 0.0, 0.0),
            "LowerLeg.R": (-0.32, 0.0, 0.0),
        }, hip_offset=(0.0, 0.0, -0.04))

    # 10. CALL FOR BALL (Frames 0..24 raising hand waving to coach/teammate)
    new_action("CallForBall")
    for f, ph in [(0, 0.0), (12, math.pi), (24, math.pi * 2)]:
        w = math.sin(ph)
        set_pose(arm_obj, f, {
            "Spine": (0.06, 0.0, 0.0),
            "UpperArm.R": (2.55, 0.0, 0.25 + w * 0.22),
            "LowerArm.R": (0.28 + w * 0.18, 0.0, 0.0),
            "UpperArm.L": (0.15, 0.0, -0.16),
            "LowerArm.L": (0.45, 0.0, 0.0),
            "UpperLeg.L": (0.12, 0.0, -0.04),
            "UpperLeg.R": (0.12, 0.0, 0.04),
            "LowerLeg.L": (-0.20, 0.0, 0.0),
            "LowerLeg.R": (-0.20, 0.0, 0.0),
        }, hip_offset=(0.0, 0.0, -0.02))

    # Push every action onto its own named NLA track so glTF exports all 10 clips cleanly!
    arm_obj.animation_data.action = None
    for act in actions:
        track = arm_obj.animation_data.nla_tracks.new()
        track.name = act.name
        start_f = int(act.frame_range[0])
        strip = track.strips.new(act.name, start_f, act)
        strip.name = act.name


def export_glb(output_path):
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    valid_props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    kwargs = {
        "filepath": output_path,
        "export_format": "GLB",
        "export_yup": True,
        "export_apply": False,
        "export_skins": True,
        "export_animations": True,
    }
    if "export_animation_mode" in valid_props:
        kwargs["export_animation_mode"] = "NLA_TRACKS"
    elif "export_nla_strips" in valid_props:
        kwargs["export_nla_strips"] = True

    filtered = {k: v for k, v in kwargs.items() if k in valid_props}
    bpy.ops.export_scene.gltf(**filtered)
    size_kb = os.path.getsize(output_path) / 1024.0
    print(f"[SUCCESS] Exported rigged athlete GLB to {output_path} ({size_kb:.1f} KB)")


def main():
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_path = os.path.join(repo_root, OUTPUT_REL_PATH)
    reset_scene()
    arm_obj = create_armature()
    create_athlete_mesh(arm_obj)
    build_animations(arm_obj)
    export_glb(out_path)


if __name__ == "__main__":
    main()
