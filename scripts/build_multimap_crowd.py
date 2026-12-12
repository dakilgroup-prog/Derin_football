"""
Headless Blender 4.4 Multi-Map 3D Human Audience Pipeline.
Builds 12 distinct, fully clothed male & female 3D human spectator archetypes (Spectator_00 .. Spectator_11),
each composed of 5 separate multi-map PBR sub-meshes (Skin, Outfit, Shoes, Hair, Eyes) backed by
57 dedicated photographic & PBR texture maps (Diffuse + Normal + Ambient Occlusion) in public/assets/textures/crowd/.
"""

import os
import json
import gzip
import math
import shutil
import zipfile
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MH_DIR = os.path.join(REPO_ROOT, "assets_staging", "makehuman")
ZIP_PATH = os.path.join(MH_DIR, "makehuman_system_assets.zip")
CROWD_TEX_DIR = os.path.join(REPO_ROOT, "public", "assets", "textures", "crowd")
PUBLIC_MODELS = os.path.join(REPO_ROOT, "public", "assets", "models")

# 12 diverse male & female stadium spectator archetypes (each with distinct skin map, outfit 3-map set, hair map, eye map & pose)
ARCHETYPES = [
    {
        "id": "Spectator_00", "gender": "male", "pose": "seated",
        "morphs": [("caucasian-male-young.target.gz", 0.85)],
        "skin": ("skin_m_cauc_young1.jpg", "skins/young_caucasian_male/young_lightskinned_male_diffuse.png"),
        "outfit": ("male_worksuit01", "clothes/male_worksuit01/male_worksuit01"),
        "shoes": ("shoes01", "clothes/shoes01/shoes01", True),
        "hair": ("hair_short02", "hair/short02/short02", True, "#2b1d14"),
        "eye": ("eye_blue.png", "eyes/materials/blue_eye.png"),
        "tintable": True,
    },
    {
        "id": "Spectator_01", "gender": "male", "pose": "seated",
        "morphs": [("african-male-young.target.gz", 0.90)],
        "skin": ("skin_m_afr_young.jpg", "skins/young_african_male/young_darkskinned_male_diffuse.png"),
        "outfit": ("male_casualsuit02", "clothes/male_casualsuit02/male_casualsuit02"),
        "shoes": ("shoes02", "clothes/shoes02/shoes02", False),
        "hair": ("hair_afro01", "hair/afro01/afro01", False, "#110f0f", "hair/afro01/afro_diffuse.png"),
        "eye": ("eye_brown.png", "eyes/materials/brown_eye.png"),
        "tintable": True,
    },
    {
        "id": "Spectator_02", "gender": "male", "pose": "seated",
        "morphs": [("asian-male-young.target.gz", 0.90)],
        "skin": ("skin_m_asn_young.jpg", "skins/young_asian_male/young_lightskinned_male_diffuse3.png"),
        "outfit": ("male_casualsuit03", "clothes/male_casualsuit03/male_casualsuit03"),
        "shoes": ("shoes03", "clothes/shoes03/shoes03", True),
        "hair": ("hair_short04", "hair/short04/short04", False, "#141212"),
        "eye": ("eye_brown.png", "eyes/materials/brown_eye.png"),
        "tintable": False,
    },
    {
        "id": "Spectator_03", "gender": "male", "pose": "seated",
        "morphs": [("caucasian-male-young.target.gz", 0.65), ("african-male-young.target.gz", 0.25)],
        "skin": ("skin_m_cauc_young2.jpg", "skins/young_caucasian_male2/young_lightskinned_male_diffuse2.png"),
        "outfit": ("male_casualsuit04", "clothes/male_casualsuit04/male_casualsuit04"),
        "shoes": ("shoes01", "clothes/shoes01/shoes01", True),
        "hair": ("hair_short01", "hair/short01/short01", False, "#211712"),
        "eye": ("eye_hazel.png", "eyes/materials/brownlight_eye.png"),
        "tintable": True,
    },
    {
        "id": "Spectator_04", "gender": "male", "pose": "seated",
        "morphs": [("caucasian-male-old.target.gz", 0.45), ("caucasian-male-young.target.gz", 0.50)],
        "skin": ("skin_m_cauc_mid.jpg", "skins/middleage_caucasian_male/middleage_lightskinned_male_diffuse.png"),
        "outfit": ("male_casualsuit05", "clothes/male_casualsuit05/male_casualsuit05"),
        "shoes": ("shoes05", "clothes/shoes05/shoes05", True),
        "hair": ("hair_short03", "hair/short03/short03", False, "#4f3b2b"),
        "eye": ("eye_green.png", "eyes/materials/green_eye.png"),
        "tintable": False,
    },
    {
        "id": "Spectator_05", "gender": "male", "pose": "seated",
        "morphs": [("african-male-old.target.gz", 0.35), ("african-male-young.target.gz", 0.65)],
        "skin": ("skin_m_afr_mid.jpg", "skins/middleage_african_male/middleage_darkskinned_male_diffuse.png"),
        "outfit": ("male_casualsuit06", "clothes/male_casualsuit06/male_casualsuit06"),
        "shoes": ("shoes04", "clothes/shoes04/shoes04", True),
        "hair": ("hair_short04", "hair/short04/short04", False, "#141313"),
        "eye": ("eye_brown.png", "eyes/materials/brown_eye.png"),
        "tintable": True,
    },
    {
        "id": "Spectator_06", "gender": "male", "pose": "seated",
        "morphs": [("caucasian-male-old.target.gz", 0.85)],
        "skin": ("skin_m_cauc_old.jpg", "skins/old_caucasian_male/old_lightskinned_male_diffuse.png"),
        "outfit": ("male_elegantsuit01", "clothes/male_elegantsuit01/male_elegantsuit01"),
        "shoes": ("shoes03", "clothes/shoes03/shoes03", True),
        "hair": ("hair_short02", "hair/short02/short02", True, "#9ca3af"),
        "eye": ("eye_blue.png", "eyes/materials/blue_eye.png"),
        "tintable": False,
    },
    {
        "id": "Spectator_07", "gender": "male", "pose": "seated",
        "morphs": [("asian-male-old.target.gz", 0.35), ("asian-male-young.target.gz", 0.65)],
        "skin": ("skin_m_asn_mid.jpg", "skins/middleage_asian_male/middleage_lightskinned_male_diffuse2.png"),
        "outfit": ("male_casualsuit01", "clothes/male_casualsuit01/male_casualsuit01"),
        "shoes": ("shoes04", "clothes/shoes04/shoes04", True),
        "hair": ("hair_short02", "hair/short02/short02", True, "#171413"),
        "eye": ("eye_brown.png", "eyes/materials/brown_eye.png"),
        "tintable": True,
    },
    {
        "id": "Spectator_08", "gender": "female", "pose": "seated",
        "morphs": [("caucasian-female-young.target.gz", 0.90)],
        "skin": ("skin_f_cauc_young1.jpg", "skins/young_caucasian_female/young_lightskinned_female_diffuse.png"),
        "outfit": ("female_elegantsuit01", "clothes/female_elegantsuit01/female_elegantsuit01"),
        "shoes": ("shoes02", "clothes/shoes02/shoes02", False),
        "hair": ("hair_ponytail01", "hair/ponytail01/ponytail01", False, "#7c5836"),
        "eye": ("eye_green.png", "eyes/materials/green_eye.png"),
        "tintable": True,
    },
    {
        "id": "Spectator_09", "gender": "female", "pose": "seated",
        "morphs": [("african-female-young.target.gz", 0.90)],
        "skin": ("skin_f_afr_young.jpg", "skins/young_african_female/young_darkskinned_female_diffuse.png"),
        "outfit": ("female_casualsuit01", "clothes/female_casualsuit01/female_casualsuit01"),
        "shoes": ("shoes01", "clothes/shoes01/shoes01", True),
        "hair": ("hair_afro01", "hair/afro01/afro01", False, "#121010", "hair/afro01/afro_diffuse.png"),
        "eye": ("eye_brown.png", "eyes/materials/brown_eye.png"),
        "tintable": True,
    },
    {
        "id": "Spectator_10", "gender": "female", "pose": "seated",
        "morphs": [("asian-female-young.target.gz", 0.90)],
        "skin": ("skin_f_asn_young.jpg", "skins/young_asian_female/young_lightskinned_female_diffuse3.png"),
        "outfit": ("female_casualsuit02", "clothes/female_casualsuit02/female_casualsuit02"),
        "shoes": ("shoes02", "clothes/shoes02/shoes02", False),
        "hair": ("hair_bob01", "hair/bob01/bob01", False, "#181412"),
        "eye": ("eye_brown.png", "eyes/materials/brown_eye.png"),
        "tintable": False,
    },
    {
        "id": "Spectator_11", "gender": "female", "pose": "seated",
        "morphs": [("caucasian-female-young.target.gz", 0.85)],
        "skin": ("skin_f_cauc_young2.jpg", "skins/young_caucasian_female2/young_lightskinned_female_diffuse2.png"),
        "outfit": ("female_sportsuit01", "clothes/female_sportsuit01/female_sportsuit01"),
        "shoes": ("shoes04", "clothes/shoes04/shoes04", True),
        "hair": ("hair_long01", "hair/long01/long01", False, "#b58b52"),
        "eye": ("eye_blue.png", "eyes/materials/blue_eye.png"),
        "tintable": True,
    },
]


def save_resized_tex(zf, zip_entry, out_filename, max_res=512, as_jpeg=True):
    out_path = os.path.join(CROWD_TEX_DIR, out_filename)
    if os.path.exists(out_path) and os.path.getsize(out_path) > 2048:
        return f"/assets/textures/crowd/{out_filename}"

    ext = os.path.splitext(zip_entry)[1]
    tmp_p = os.path.join(MH_DIR, f"_tmp_crowd{ext}")
    with open(tmp_p, "wb") as f:
        f.write(zf.read(zip_entry))

    if not as_jpeg and max_res >= 1024:
        shutil.move(tmp_p, out_path)
        return f"/assets/textures/crowd/{out_filename}"

    img = bpy.data.images.load(tmp_p)
    if img.size[0] > max_res or img.size[1] > max_res:
        img.scale(max_res, max_res)

    if as_jpeg:
        bpy.context.scene.render.image_settings.file_format = 'JPEG'
        bpy.context.scene.render.image_settings.quality = 88
        img.save_render(out_path)
    else:
        img.filepath_raw = out_path
        img.file_format = 'PNG'
        img.save()

    bpy.data.images.remove(img)
    if os.path.exists(tmp_p):
        os.remove(tmp_p)
    return f"/assets/textures/crowd/{out_filename}"


def extract_all_crowd_maps(zf):
    os.makedirs(CROWD_TEX_DIR, exist_ok=True)
    tex_registry = {}
    zip_names = set(zf.namelist())

    def opt_tex(entry, out_file, max_res=512, as_jpeg=True):
        if entry in zip_names:
            return save_resized_tex(zf, entry, out_file, max_res=max_res, as_jpeg=as_jpeg)
        return None

    # Shared skin micro-pore normal map
    pore_src = os.path.join(REPO_ROOT, "public", "assets", "textures", "human", "skin_pore_norm.jpg")
    pore_dst = os.path.join(CROWD_TEX_DIR, "skin_pore_norm.jpg")
    if os.path.exists(pore_src) and not os.path.exists(pore_dst):
        shutil.copyfile(pore_src, pore_dst)

    for arch in ARCHETYPES:
        # 1. Skin diffuse (768x768 crisp close-up facial map)
        s_out, s_zip = arch["skin"]
        tex_registry[s_out] = save_resized_tex(zf, s_zip, s_out, max_res=768, as_jpeg=True)

        # 2. Outfit 3-map set (Diffuse + Normal + AO!)
        o_key, o_base = arch["outfit"]
        if o_key not in tex_registry:
            tex_registry[o_key] = {
                "map": save_resized_tex(zf, f"{o_base}_diffuse.png", f"{o_key}_diff.jpg", max_res=512, as_jpeg=True),
                "normalMap": opt_tex(f"{o_base}_normal.png", f"{o_key}_norm.jpg", max_res=512, as_jpeg=True),
                "aoMap": opt_tex(f"{o_base}_ao.png", f"{o_key}_ao.jpg", max_res=512, as_jpeg=True),
            }

        # 3. Shoes 2-map set (Diffuse + optional Normal)
        sh_key, sh_base, has_sh_norm = arch["shoes"]
        if sh_key not in tex_registry:
            tex_registry[sh_key] = {
                "map": save_resized_tex(zf, f"{sh_base}_diffuse.png", f"{sh_key}_diff.jpg", max_res=256, as_jpeg=True),
                "normalMap": opt_tex(f"{sh_base}_normal.png", f"{sh_key}_norm.jpg", max_res=256, as_jpeg=True) if has_sh_norm else None,
            }

        # 4. Hair strand alpha PNG + optional normal map
        h_tuple = arch["hair"]
        h_key, h_base, has_h_norm = h_tuple[0], h_tuple[1], h_tuple[2]
        h_diff_zip = h_tuple[4] if len(h_tuple) > 4 else f"{h_base}_diffuse.png"
        if h_key not in tex_registry:
            tex_registry[h_key] = {
                "map": save_resized_tex(zf, h_diff_zip, f"{h_key}_diff.png", max_res=512, as_jpeg=False),
                "normalMap": opt_tex(f"{h_base}_normal.png", f"{h_key}_norm.jpg", max_res=512, as_jpeg=True) if has_h_norm else None,
            }

        # 5. Eye iris PNG
        e_out, e_zip = arch["eye"]
        if e_out not in tex_registry:
            tex_registry[e_out] = save_resized_tex(zf, e_zip, e_out, max_res=256, as_jpeg=False)

    print(f"[MULTI-MAP CROWD] Extracted all multi-map skin, outfit (diff+norm+ao), shoe, hair & eye textures -> {CROWD_TEX_DIR}")
    return tex_registry


def parse_obj_raw(text, only_group=None):
    verts, uvs, faces = [], [], []
    group_verts = {}
    cur_g = None
    for line in text.splitlines():
        if line.startswith("v "):
            p = line.split()
            verts.append([float(p[1]), float(p[2]), float(p[3])])
        elif line.startswith("vt "):
            p = line.split()
            uvs.append((float(p[1]), float(p[2])))
        elif line.startswith("g "):
            cur_g = line.split()[1] if len(line.split()) > 1 else None
        elif line.startswith("f "):
            p = line.split()[1:]
            fv, fuv = [], []
            for tok in p:
                sp = tok.split("/")
                vi = int(sp[0]) - 1
                fv.append(vi)
                fuv.append(int(sp[1]) - 1 if len(sp) > 1 and sp[1] else 0)
                if cur_g:
                    group_verts.setdefault(cur_g, set()).add(vi)
            if not only_group or cur_g == only_group:
                faces.append((fv, fuv))
    return verts, uvs, faces, group_verts


def parse_mhclo_and_deleted(zf, mhclo_entry, obj_entry, base_verts_mh, min_y_mh, h_scale, base_weights):
    lines = zf.read(mhclo_entry).decode("utf-8").splitlines()
    _, uvs, faces, _ = parse_obj_raw(zf.read(obj_entry).decode("utf-8"))
    scales = [1.0, 1.0, 1.0]
    mode = "header"
    out_mh = []
    out_w = []
    anchor_triplets = []
    deleted_base_verts = set()
    del_tokens = []

    for raw in lines:
        l = raw.strip()
        if not l or l.startswith("#"):
            continue
        if l.startswith("x_scale "):
            p = l.split()
            scales[0] = abs(base_verts_mh[int(p[1])][0] - base_verts_mh[int(p[2])][0]) / float(p[3])
        elif l.startswith("y_scale "):
            p = l.split()
            scales[1] = abs(base_verts_mh[int(p[1])][1] - base_verts_mh[int(p[2])][1]) / float(p[3])
        elif l.startswith("z_scale "):
            p = l.split()
            scales[2] = abs(base_verts_mh[int(p[1])][2] - base_verts_mh[int(p[2])][2]) / float(p[3])
        elif l.startswith("verts"):
            mode = "verts"
        elif l.startswith("delete_verts"):
            mode = "delete"
        elif mode == "verts":
            p = l.split()
            if not p[0].isdigit():
                continue
            if len(p) == 1:
                vi = int(p[0])
                out_mh.append(list(base_verts_mh[vi]))
                out_w.append(dict(base_weights.get(vi, {})))
                anchor_triplets.append((vi, vi, vi))
            elif len(p) >= 9:
                v1, v2, v3 = int(p[0]), int(p[1]), int(p[2])
                w1, w2, w3 = float(p[3]), float(p[4]), float(p[5])
                ox, oy, oz = float(p[6]), float(p[7]), float(p[8])
                out_mh.append([
                    w1 * base_verts_mh[v1][0] + w2 * base_verts_mh[v2][0] + w3 * base_verts_mh[v3][0] + ox * scales[0],
                    w1 * base_verts_mh[v1][1] + w2 * base_verts_mh[v2][1] + w3 * base_verts_mh[v3][1] + oy * scales[1],
                    w1 * base_verts_mh[v1][2] + w2 * base_verts_mh[v2][2] + w3 * base_verts_mh[v3][2] + oz * scales[2],
                ])
                wd = {}
                for vi, wi in ((v1, w1), (v2, w2), (v3, w3)):
                    for bn, bw in base_weights.get(vi, {}).items():
                        wd[bn] = wd.get(bn, 0.0) + bw * wi
                out_w.append(wd)
                anchor_triplets.append((v1, v2, v3))
        elif mode == "delete":
            del_tokens.extend(l.split())

    # Parse MakeHuman delete_verts ranges ("1355 - 1388 1402 ...")
    idx = 0
    while idx < len(del_tokens):
        tok = del_tokens[idx]
        if tok.isdigit():
            start_v = int(tok)
            if idx + 2 < len(del_tokens) and del_tokens[idx + 1] == "-" and del_tokens[idx + 2].isdigit():
                end_v = int(del_tokens[idx + 2])
                for v in range(start_v, end_v + 1):
                    deleted_base_verts.add(v)
                idx += 3
            else:
                deleted_base_verts.add(start_v)
                idx += 1
        else:
            idx += 1

    bl_v = [Vector((x * 0.1 * h_scale, -z * 0.1 * h_scale, (y - min_y_mh) * 0.1 * h_scale)) for x, y, z in out_mh]
    return bl_v, uvs, faces, out_w, anchor_triplets, deleted_base_verts


def create_submesh(name, bl_verts, uvs, faces, arm_obj, weights, rigid_bone=None, max_faces=None):
    mesh = bpy.data.meshes.new(name + "Data")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)

    bm = bmesh.new()
    uv_lay = bm.loops.layers.uv.verify()
    bm_v = [bm.verts.new(co) for co in bl_verts]
    bm.verts.ensure_lookup_table()
    for fv, fuv in faces:
        try:
            f = bm.faces.new([bm_v[i] for i in fv])
            f.smooth = True
            for loop, uvi in zip(f.loops, fuv):
                if 0 <= uvi < len(uvs):
                    loop[uv_lay].uv = uvs[uvi]
        except ValueError:
            pass
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    if rigid_bone:
        vg = obj.vertex_groups.new(name=rigid_bone)
        vg.add(list(range(len(bl_verts))), 1.0, 'REPLACE')
    else:
        vgs = {b.name: obj.vertex_groups.new(name=b.name) for b in arm_obj.data.bones}
        for vi, wd in enumerate(weights):
            tot = sum(wd.values())
            if tot > 1e-4:
                for bn, w in wd.items():
                    if bn in vgs and w > 0.001:
                        vgs[bn].add([vi], w / tot, 'REPLACE')

    if max_faces and len(mesh.polygons) > max_faces:
        dec = obj.modifiers.new(name="Decimate", type='DECIMATE')
        dec.ratio = max(0.16, max_faces / len(mesh.polygons))
        # Apply Decimate in rest pose BEFORE Armature posing so vertex topology is 100% locked across all Shape Keys!
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=dec.name)

    obj.parent = arm_obj
    arm_mod = obj.modifiers.new(name="Armature", type='ARMATURE')
    arm_mod.object = arm_obj

    return obj


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    zf = zipfile.ZipFile(ZIP_PATH)
    tex_reg = extract_all_crowd_maps(zf)

    with open(os.path.join(MH_DIR, "base.obj"), "r", encoding="utf-8") as f:
        orig_base_mh, _, body_faces, group_verts = parse_obj_raw(f.read(), only_group="body")

    rig_json = json.load(open(os.path.join(MH_DIR, "rigs", "rig.mixamo.json")))["bones"]
    w_raw = json.load(open(os.path.join(MH_DIR, "rigs", "weights.mixamo.json")))["weights"]
    base_weights = {}
    for bn, pairs in w_raw.items():
        for vi, w in pairs:
            if w > 0.001:
                base_weights.setdefault(vi, {})[bn] = w

    # Cache morph targets
    target_cache = {}
    def get_target(tname):
        if tname not in target_cache:
            tp = os.path.join(MH_DIR, "targets", tname)
            d = {}
            if os.path.exists(tp):
                opener = gzip.open if tname.endswith(".gz") else open
                with opener(tp, "rt", encoding="utf-8") as tf:
                    for line in tf:
                        p = line.split()
                        if len(p) >= 4 and p[0].isdigit():
                            d[int(p[0])] = (float(p[1]), float(p[2]), float(p[3]))
            target_cache[tname] = d
        return target_cache[tname]

    b_vis = {vi for fv, _ in body_faces for vi in fv}
    # Precompute 1-ring base.obj adjacency so garment delete_verts boundaries never leave a triangle gap on proxy741!
    base_adj = {}
    for fv, _ in body_faces:
        for a_v in fv:
            s = base_adj.setdefault(a_v, set())
            for b_v in fv:
                if b_v != a_v:
                    s.add(b_v)

    # 4 Authentic Skeletal Poses baked into every spectator (Basis + 3 GPU Shape Keys: StandWave, CheerClap, IdleLook!)
    # Aligned with StadiumSeat3D: seat cushion at y_bl in [-0.10, +0.33], z_bl ~ 0.42; backrest at y_bl ~ +0.36; floor at z_bl = 0.0
    ANIM_POSES = {
        "Basis": (
            {
                "mixamorig:Spine": (0.06, 0, 0),
                "mixamorig:Spine1": (0.04, 0, 0),
                "mixamorig:LeftUpLeg": (-1.45, -0.07, 0),
                "mixamorig:RightUpLeg": (-1.45, 0.07, 0),
                "mixamorig:LeftLeg": (1.43, 0, 0),
                "mixamorig:RightLeg": (1.43, 0, 0),
                "mixamorig:LeftArm": (-0.34, 0.65, 0),
                "mixamorig:RightArm": (-0.34, -0.65, 0),
                "mixamorig:LeftForeArm": (-0.78, 0, -0.24),
                "mixamorig:RightForeArm": (-0.78, 0, 0.24),
            },
            (0.0, 0.16, -0.45),
        ),
        "StandWave": (
            {
                "mixamorig:Spine": (-0.09, 0, 0),
                "mixamorig:Head": (-0.16, 0, 0),
                "mixamorig:LeftUpLeg": (-0.05, -0.06, 0),
                "mixamorig:RightUpLeg": (-0.05, 0.06, 0),
                "mixamorig:LeftLeg": (0.10, 0, 0),
                "mixamorig:RightLeg": (0.10, 0, 0),
                "mixamorig:LeftArm": (-0.18, -1.72, 0),
                "mixamorig:RightArm": (-0.18, 1.72, 0),
                "mixamorig:LeftForeArm": (-0.22, -0.18, 0),
                "mixamorig:RightForeArm": (-0.22, 0.18, 0),
            },
            (0.0, -0.20, 0.0),
        ),
        "CheerClap": (
            {
                "mixamorig:Spine": (0.24, 0, 0),
                "mixamorig:Spine1": (0.12, 0, 0),
                "mixamorig:Head": (-0.16, 0, 0),
                "mixamorig:LeftUpLeg": (-1.34, -0.08, 0),
                "mixamorig:RightUpLeg": (-1.34, 0.08, 0),
                "mixamorig:LeftLeg": (1.36, 0, 0),
                "mixamorig:RightLeg": (1.36, 0, 0),
                "mixamorig:LeftArm": (-0.82, 0.44, 0),
                "mixamorig:RightArm": (-0.82, -0.44, 0),
                "mixamorig:LeftForeArm": (-1.18, 0, -0.46),
                "mixamorig:RightForeArm": (-1.18, 0, 0.46),
            },
            (0.0, 0.10, -0.40),
        ),
        "IdleLook": (
            {
                "mixamorig:Spine": (0.09, 0.05, 0.12),
                "mixamorig:Neck": (0.02, 0.0, 0.16),
                "mixamorig:Head": (0.04, 0.04, 0.34),
                "mixamorig:LeftUpLeg": (-1.45, -0.05, 0),
                "mixamorig:RightUpLeg": (-1.44, 0.10, 0),
                "mixamorig:LeftLeg": (1.43, 0, 0),
                "mixamorig:RightLeg": (1.42, 0, 0),
                "mixamorig:LeftArm": (-0.48, 0.56, 0),
                "mixamorig:RightArm": (-0.28, -0.68, 0),
                "mixamorig:LeftForeArm": (-0.98, 0, -0.18),
                "mixamorig:RightForeArm": (-0.70, 0, 0.24),
            },
            (0.03, 0.16, -0.45),
        ),
    }

    manifest = {"archetypes": []}
    exported_roots = []

    for arch in ARCHETYPES:
        aid = arch["id"]
        # 1. Morph base.obj for this specific man/woman & ethnicity!
        cur_mh = [list(v) for v in orig_base_mh]
        for tname, tw in arch["morphs"]:
            for vi, (dx, dy, dz) in get_target(tname).items():
                cur_mh[vi][0] += dx * tw
                cur_mh[vi][1] += dy * tw
                cur_mh[vi][2] += dz * tw

        ys = [cur_mh[i][1] for i in b_vis]
        min_y = min(ys)
        target_h = 1.67 if arch["gender"] == "female" else 1.78
        h_scale = target_h / ((max(ys) - min_y) * 0.1)
        bl_base = [Vector((x * 0.1 * h_scale, -z * 0.1 * h_scale, (y - min_y) * 0.1 * h_scale)) for x, y, z in cur_mh]

        # 2. Build temporary armature at exact morphed CUBE joint pivots
        arm_d = bpy.data.armatures.new(aid + "_ArmData")
        arm_o = bpy.data.objects.new(aid + "_Arm", arm_d)
        bpy.context.collection.objects.link(arm_o)
        bpy.context.view_layer.objects.active = arm_o
        bpy.ops.object.mode_set(mode='EDIT')
        eb = arm_d.edit_bones

        def ep(d):
            if d.get("strategy") == "CUBE":
                cv = group_verts.get(d.get("cube_name"), [])
                if cv:
                    return sum((bl_base[i] for i in cv), Vector((0, 0, 0))) / len(cv)
            vis = d.get("vertex_indices", [])
            if vis:
                return sum((bl_base[i] for i in vis), Vector((0, 0, 0))) / len(vis)
            dp = d["default_position"]
            return Vector((dp[0], dp[1], dp[2]))

        for bn, bs in rig_json.items():
            b = eb.new(bn)
            b.head = ep(bs["head"])
            b.tail = ep(bs["tail"])
            if (b.tail - b.head).length < 0.004:
                b.tail = b.head + Vector((0, 0, 0.02))
        for bn, bs in rig_json.items():
            pn = bs.get("parent")
            if pn and pn in eb:
                eb[bn].parent = eb[pn]
        bpy.ops.object.mode_set(mode='OBJECT')

        # 3. Fit Outfit, Shoes, Hair, Eyes & Uncovered Skin via exact .mhclo!
        o_key, o_base = arch["outfit"]
        ov, ouv, ofaces, ow, _, o_del = parse_mhclo_and_deleted(
            zf, f"{o_base}.mhclo", f"{o_base}.obj", cur_mh, min_y, h_scale, base_weights
        )
        sh_key, sh_base, _ = arch["shoes"]
        shv, shuv, shfaces, shw, _, sh_del = parse_mhclo_and_deleted(
            zf, f"{sh_base}.mhclo", f"{sh_base}.obj", cur_mh, min_y, h_scale, base_weights
        )
        # Clean two-bone shoe weights so shoes never stretch
        clean_shw = []
        for co in shv:
            side = "Left" if co.x >= 0 else "Right"
            clean_shw.append({f"mixamorig:{side}Foot": 1.0})

        h_tuple = arch["hair"]
        h_key, h_base = h_tuple[0], h_tuple[1]
        hv, huv, hfaces, _, _, _ = parse_mhclo_and_deleted(
            zf, f"{h_base}.mhclo", f"{h_base}.obj", cur_mh, min_y, h_scale, base_weights
        )
        ev, euv, efaces, _, _, _ = parse_mhclo_and_deleted(
            zf, "eyes/low-poly/low-poly.mhclo", "eyes/low-poly/low-poly.obj", cur_mh, min_y, h_scale, base_weights
        )

        pv, puv, pfaces, pw, p_anchors, _ = parse_mhclo_and_deleted(
            zf, "proxymeshes/proxy741/proxy741.proxy", "proxymeshes/proxy741/proxy741.obj", cur_mh, min_y, h_scale, base_weights
        )
        raw_covered = o_del | sh_del
        # Shrink covered_set by 2 topological rings so coarse proxy741 skin triangles never show seam holes at waist/collar/cuffs!
        ring1_interior = {v for v in raw_covered if all(nb in raw_covered for nb in base_adj.get(v, ()))}
        covered_set = {v for v in ring1_interior if all(nb in ring1_interior for nb in base_adj.get(v, ()))}
        visible_pfaces = [
            (fv, fuv) for fv, fuv in pfaces
            if not all(
                p_anchors[vi][0] in covered_set and p_anchors[vi][1] in covered_set and p_anchors[vi][2] in covered_set
                for vi in fv
            )
        ]

        temp_parts = [
            ("Skin", create_submesh(f"{aid}_tmp_Skin", pv, puv, visible_pfaces, arm_o, pw, max_faces=310)),
            ("Outfit", create_submesh(f"{aid}_tmp_Outfit", ov, ouv, ofaces, arm_o, ow, max_faces=360)),
            ("Shoes", create_submesh(f"{aid}_tmp_Shoes", shv, shuv, shfaces, arm_o, clean_shw, max_faces=76)),
            ("Hair", create_submesh(f"{aid}_tmp_Hair", hv, huv, hfaces, arm_o, [], rigid_bone="mixamorig:Head", max_faces=140)),
            ("Eyes", create_submesh(f"{aid}_tmp_Eyes", ev, euv, efaces, arm_o, [], rigid_bone="mixamorig:Head", max_faces=56)),
        ]

        # 4. Evaluate Seated Basis + 3 Full-Body Skeletal Shape Keys (StandWave, CheerClap, IdleLook) with foot-pinning!
        rest_3x3 = {b.name: b.matrix_local.to_3x3() for b in arm_o.data.bones}
        ordered = []
        def visit(b):
            ordered.append(b.name)
            for ch in b.children:
                visit(ch)
        for rb in [b for b in arm_o.data.bones if b.parent is None]:
            visit(rb)

        def apply_armature_pose(pose_key):
            world_rots, hip_off = ANIM_POSES[pose_key]
            # Scale hip drop proportionally for female vs male stature so thighs rest squarely on the z=0.42m seat cushion
            scaled_hip = (hip_off[0], hip_off[1], hip_off[2] * (target_h / 1.78))
            dst_t = {}
            for bname in ordered:
                pb = arm_o.pose.bones[bname]
                pb.rotation_mode = 'QUATERNION'
                p_delta = Matrix.Identity(3)
                if pb.parent:
                    pn = pb.parent.name
                    p_delta = dst_t[pn] @ rest_3x3[pn].inverted()
                if bname in world_rots:
                    ex, ey, ez = world_rots[bname]
                    w_mat = Euler((ex, 0, ez)).to_matrix() @ Euler((0, ey, 0)).to_matrix()
                    r_dst = w_mat @ p_delta @ rest_3x3[bname]
                else:
                    r_dst = p_delta @ rest_3x3[bname]
                dst_t[bname] = r_dst
                if pb.parent is None:
                    rb = rest_3x3[bname].inverted() @ r_dst
                else:
                    pn = pb.parent.name
                    rb = rest_3x3[bname].inverted() @ rest_3x3[pn] @ dst_t[pn].inverted() @ r_dst
                pb.rotation_quaternion = rb.to_quaternion()

            arm_o.pose.bones["mixamorig:Hips"].location = rest_3x3["mixamorig:Hips"].inverted() @ Vector(scaled_hip)
            bpy.context.view_layer.update()

        pose_snapshots = {}  # pose_key -> { part_kind: [Vector, ...] }
        shoe_anchor_basis = None

        for p_key in ("Basis", "StandWave", "CheerClap", "IdleLook"):
            apply_armature_pose(p_key)
            deps = bpy.context.evaluated_depsgraph_get()

            # Compute exact shoe sole center Y and floor min Z so feet stay 100% pinned on the concrete tread (z=0.005)!
            shoe_tmp = dict(temp_parts)["Shoes"]
            shoe_eval = shoe_tmp.evaluated_get(deps).to_mesh()
            s_ys = [v.co.y for v in shoe_eval.vertices]
            s_zs = [v.co.z for v in shoe_eval.vertices]
            cur_shoe_y = sum(s_ys) / max(1, len(s_ys))
            cur_shoe_min_z = min(s_zs) if s_zs else 0.0
            shoe_tmp.evaluated_get(deps).to_mesh_clear()

            if p_key == "Basis":
                # Pin seated shoes flat onto concrete tread (z = 0.005, y = -0.24 in front of the 3D chair!)
                shift = Vector((0.0, -0.24 - cur_shoe_y, 0.005 - cur_shoe_min_z))
                shoe_anchor_basis = (-0.24, 0.005)
            else:
                # Lock standing/clapping/looking feet to the exact same concrete tread spot so knees unbend naturally!
                shift = Vector((0.0, shoe_anchor_basis[0] - cur_shoe_y, shoe_anchor_basis[1] - cur_shoe_min_z))

            snap = {}
            for part_kind, tmp_o in temp_parts:
                ev_o = tmp_o.evaluated_get(deps)
                ev_m = ev_o.to_mesh()
                snap[part_kind] = [v.co + shift for v in ev_m.vertices]
                ev_o.to_mesh_clear()
            pose_snapshots[p_key] = snap

        # 5. Bake Basis mesh + attach StandWave, CheerClap & IdleLook Shape Keys under Spectator_XX
        apply_armature_pose("Basis")
        deps = bpy.context.evaluated_depsgraph_get()
        grp_empty = bpy.data.objects.new(aid, None)
        bpy.context.collection.objects.link(grp_empty)
        exported_roots.append(grp_empty)

        total_tris = 0
        for part_kind, tmp_o in temp_parts:
            eval_o = tmp_o.evaluated_get(deps)
            baked_m = bpy.data.meshes.new_from_object(eval_o)
            baked_m.name = f"{aid}_{part_kind}Data"
            basis_coords = pose_snapshots["Basis"][part_kind]
            for vi, co in enumerate(basis_coords):
                baked_m.vertices[vi].co = co
            baked_m.update()

            final_o = bpy.data.objects.new(f"{aid}_{part_kind}", baked_m)
            bpy.context.collection.objects.link(final_o)
            final_o.parent = grp_empty

            sk_basis = final_o.shape_key_add(name="Basis", from_mix=False)
            for vi, co in enumerate(basis_coords):
                sk_basis.data[vi].co = co
            for sk_name in ("StandWave", "CheerClap", "IdleLook"):
                sk = final_o.shape_key_add(name=sk_name, from_mix=False)
                target_coords = pose_snapshots[sk_name][part_kind]
                for vi, co in enumerate(target_coords):
                    sk.data[vi].co = co

            total_tris += len(baked_m.polygons)

        # Remove temp armature & unbaked parts
        for _, tmp_o in temp_parts:
            bpy.data.objects.remove(tmp_o, do_unlink=True)
        bpy.data.objects.remove(arm_o, do_unlink=True)

        s_out = arch["skin"][0]
        e_out = arch["eye"][0]
        manifest["archetypes"].append({
            "id": aid,
            "gender": arch["gender"],
            "pose": "seated",
            "tintable": arch["tintable"],
            "hairColor": h_tuple[3],
            "parts": {
                "Skin": {
                    "map": tex_reg[s_out],
                    "normalMap": "/assets/textures/crowd/skin_pore_norm.jpg",
                },
                "Outfit": tex_reg[o_key],
                "Shoes": tex_reg[sh_key],
                "Hair": tex_reg[h_key],
                "Eyes": {"map": tex_reg[e_out]},
            },
        })
        print(f"[ARCHETYPE] Built {aid} ({arch['gender']}, 4-pose morphs, {o_key}, {total_tris} faces)")

    os.makedirs(PUBLIC_MODELS, exist_ok=True)
    out_glb = os.path.join(PUBLIC_MODELS, "crowd_humans.glb")
    valid_props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    gltf_kw = {
        "filepath": out_glb,
        "export_format": "GLB",
        "export_yup": True,
        "export_morph": True,
        "export_morph_normal": False,
        "export_morph_tangent": False,
    }
    bpy.ops.export_scene.gltf(**{k: v for k, v in gltf_kw.items() if k in valid_props})

    out_manifest = os.path.join(PUBLIC_MODELS, "crowd_manifest.json")
    with open(out_manifest, "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2)

    print(f"[SUCCESS] Exported 12 Multi-Map 3D Human Spectator Archetypes ({os.path.getsize(out_glb)/1024:.1f} KB) + {out_manifest}")


if __name__ == "__main__":
    main()
