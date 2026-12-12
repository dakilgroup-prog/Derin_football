"""
Headless Blender 4.4 Photorealistic 3D Soccer Athlete Pipeline.
Combines:
  - CC0 MakeHuman 19k-vertex anatomical human topology + male muscularity morphs
  - 6 real 2K photographic male human skin textures + real laser-scanned skin pore normal map
  - 5 real photographic human iris/sclera eye textures on high-poly 3D eyeballs
  - Real 3D eyebrows, 3D teeth (visible during speech), and 5 toggleable 3D hairstyles
  - 4 live glTF facial morph targets (Face_African, Face_Asian, Face_Mature, Mouth_Open lip-sync)
  - Anatomical fitted soccer kit (Jersey, Shorts, Socks) + studded leather cleats
  - Studio-authored 65-bone Mixamo vertex weights + retargeted optical mocap & soccer action clips
"""

import os
import io
import json
import gzip
import math
import shutil
import zipfile
import bpy
import bmesh
from mathutils import Vector, Matrix, Quaternion, Euler


REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MH_DIR = os.path.join(REPO_ROOT, "assets_staging", "makehuman")
ZIP_PATH = os.path.join(MH_DIR, "makehuman_system_assets.zip")
SOLDIER_GLB = os.path.join(REPO_ROOT, "assets_staging", "Soldier.glb")
LPS_NORM = os.path.join(REPO_ROOT, "assets_staging", "LPS_Norm.jpg")

HUMAN_TEX_DIR = os.path.join(REPO_ROOT, "public", "assets", "textures", "human")
OUT_GLB = os.path.join(REPO_ROOT, "public", "assets", "models", "soccer_athlete.glb")


def build_seamless_skin_pore_normal(out_path):
    """Generates a true seamless, periodic 256x256 dermatological micro-pore normal map
    (replaces tiling LPS_Norm.jpg full-head scan 18x18 which caused rugged bumpy embossed skin!)."""
    W = 256
    px = [0.0] * (W * W * 4)
    two_pi = 2.0 * math.pi
    for y in range(W):
        uy = (y / W) * two_pi
        for x in range(W):
            ux = (x / W) * two_pi
            # Multi-harmonic periodic isotropic micro-pore & fine skin grain
            gx = (
                math.cos(ux * 19 + math.sin(uy * 17)) * 0.028
                + math.cos(ux * 37 - uy * 29) * 0.022
                + math.cos(ux * 61 + uy * 53) * 0.015
            )
            gy = (
                math.sin(uy * 19 + math.cos(ux * 23)) * 0.028
                + math.sin(uy * 31 + ux * 41) * 0.022
                + math.sin(uy * 59 - ux * 47) * 0.015
            )
            idx = (y * W + x) * 4
            px[idx] = max(0.0, min(1.0, 0.5 + gx))
            px[idx + 1] = max(0.0, min(1.0, 0.5 + gy))
            px[idx + 2] = 1.0
            px[idx + 3] = 1.0

    im = bpy.data.images.new("SeamlessSkinPore", width=W, height=W, alpha=False)
    im.pixels = px
    bpy.context.scene.render.image_settings.file_format = 'JPEG'
    bpy.context.scene.render.image_settings.quality = 94
    im.save_render(out_path)
    bpy.data.images.remove(im)
    crowd_pore = os.path.join(REPO_ROOT, "public", "assets", "textures", "crowd", "skin_pore_norm.jpg")
    if os.path.exists(os.path.dirname(crowd_pore)):
        shutil.copyfile(out_path, crowd_pore)


def build_photoreal_closeup_lawn_textures():
    """Generates a seamless 1024x1024 dense ryegrass stadium lawn PBR set (diff + norm + rough) using numpy
    so both wide broadcast views and extreme close-ups show crisp, realistic mowed grass blades (no cones or blur!)."""
    import numpy as np
    tex_dir = os.path.join(REPO_ROOT, "public", "assets", "textures")
    os.makedirs(tex_dir, exist_ok=True)
    diff_p = os.path.join(tex_dir, "stadium_lawn_diff.jpg")
    norm_p = os.path.join(tex_dir, "stadium_lawn_norm.jpg")
    rough_p = os.path.join(tex_dir, "stadium_lawn_rough.jpg")

    N = 512
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    u = (xx / N) * (2.0 * np.pi)
    v = (yy / N) * (2.0 * np.pi)

    # Multi-directional dense fine grass-bladeinterference fields (periodic 2*pi so 100% seamless tileable!)
    # Combines short mowed vertical/diagonal ryegrass blades at 6 orientations & spatial frequencies
    b1 = np.sin(u * 42.0 + np.sin(v * 7.0) * 1.6)
    b2 = np.sin((u * 36.0 + v * 11.0) + np.cos(u * 9.0) * 1.4)
    b3 = np.sin((u * 53.0 - v * 14.0) + np.sin(v * 13.0) * 1.3)
    b4 = np.cos(u * 79.0 + v * 19.0 + np.sin(u * 17.0))
    b5 = np.sin(u * 112.0 - v * 23.0)
    clump = 0.5 + 0.5 * np.sin(u * 5.0 + np.cos(v * 4.0)) * np.cos(v * 6.0 - np.sin(u * 3.0))

    # Crisp individual grass blade ridges (sharp crests, dark root thatch between blades!)
    ridges = (
        np.maximum(0.0, b1) ** 1.7 * 0.30
        + np.maximum(0.0, b2) ** 1.8 * 0.26
        + np.maximum(0.0, b3) ** 1.8 * 0.24
        + np.maximum(0.0, b4) ** 2.0 * 0.18
        + np.maximum(0.0, b5) ** 2.2 * 0.14
    )
    height = np.clip(ridges * (0.82 + 0.32 * clump), 0.0, 1.0)

    # Classic broadcast soccer field green grass palette (true perennial ryegrass emerald-turf green: #1e611a shadow -> #358c2b blade -> #52ad3b tip!)
    r = np.clip(0.115 + height * 0.205 + clump * 0.024, 0.0, 1.0)
    g = np.clip(0.365 + height * 0.315 + clump * 0.035, 0.0, 1.0)
    b = np.clip(0.095 + height * 0.135 + clump * 0.016, 0.0, 1.0)

    # Compute crisp tangent-space normal map from periodic height field finite differences
    dh_dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 2.4
    dh_dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 2.4
    nz = np.ones_like(height)
    inv_len = 1.0 / np.sqrt(dh_dx * dh_dx + dh_dy * dh_dy + nz * nz)
    nx_img = np.clip(0.5 - dh_dx * inv_len * 0.5, 0.0, 1.0)
    ny_img = np.clip(0.5 - dh_dy * inv_len * 0.5, 0.0, 1.0)
    nz_img = np.clip(0.5 + nz * inv_len * 0.5, 0.5, 1.0)

    # Blade tips have glossy waxy cuticle (lower roughness ~0.42), deep root thatch is matte (~0.88)
    rough = np.clip(0.88 - height * 0.44, 0.35, 0.94)

    def save_np_rgb(name, r_c, g_c, b_c, out_p):
        rgba = np.stack([r_c, g_c, b_c, np.ones_like(r_c)], axis=-1).ravel().tolist()
        im = bpy.data.images.new(name, width=N, height=N, alpha=False)
        im.pixels = rgba
        bpy.context.scene.render.image_settings.file_format = 'JPEG'
        bpy.context.scene.render.image_settings.quality = 93
        im.save_render(out_p)
        bpy.data.images.remove(im)

    save_np_rgb("LawnDiff", r, g, b, diff_p)
    save_np_rgb("LawnNorm", nx_img, ny_img, nz_img, norm_p)
    save_np_rgb("LawnRough", rough, rough, rough, rough_p)
    print(f"[LAWN PBR] Generated seamless close-up stadium ryegrass lawn PBR maps -> {tex_dir}")


def extract_and_prepare_textures(zf):
    os.makedirs(HUMAN_TEX_DIR, exist_ok=True)
    build_seamless_skin_pore_normal(os.path.join(HUMAN_TEX_DIR, "skin_pore_norm.jpg"))
    build_photoreal_closeup_lawn_textures()

    skin_sources = {
        "skin_light_1.jpg": "skins/young_caucasian_male/young_lightskinned_male_diffuse.png",
        "skin_light_2.jpg": "skins/young_caucasian_male2/young_lightskinned_male_diffuse2.png",
        "skin_olive_mature.jpg": "skins/middleage_caucasian_male/middleage_lightskinned_male_diffuse.png",
        "skin_asian_1.jpg": "skins/young_asian_male/young_lightskinned_male_diffuse3.png",
        "skin_dark_1.jpg": "skins/young_african_male/young_darkskinned_male_diffuse.png",
        "skin_dark_2.jpg": "skins/middleage_african_male/middleage_darkskinned_male_diffuse.png",
    }

    bpy.context.scene.render.image_settings.file_format = 'JPEG'
    bpy.context.scene.render.image_settings.quality = 92

    for out_name, zip_entry in skin_sources.items():
        out_p = os.path.join(HUMAN_TEX_DIR, out_name)
        if os.path.exists(out_p) and os.path.getsize(out_p) > 20000:
            continue
        tmp_png = os.path.join(MH_DIR, "_tmp_skin.png")
        with open(tmp_png, "wb") as f:
            f.write(zf.read(zip_entry))
        img = bpy.data.images.load(tmp_png)
        if img.size[0] > 2048:
            img.scale(2048, 2048)
        img.save_render(out_p)
        bpy.data.images.remove(img)
        os.remove(tmp_png)
        print(f"[SKIN] Prepared 2K photographic skin: {out_name}")

    eye_sources = {
        "eye_brown.png": "eyes/materials/brown_eye.png",
        "eye_hazel.png": "eyes/materials/brownlight_eye.png",
        "eye_green.png": "eyes/materials/green_eye.png",
        "eye_blue.png": "eyes/materials/blue_eye.png",
        "eye_grey.png": "eyes/materials/grey_eye.png",
    }
    for out_name, zip_entry in eye_sources.items():
        out_p = os.path.join(HUMAN_TEX_DIR, out_name)
        with open(out_p, "wb") as f:
            f.write(zf.read(zip_entry))

    aux_extract = {
        "eyebrow.png": "eyebrows/eyebrow005/eyebrow005.png",
        "teeth.png": "teeth/teeth_base/teeth.png",
        "hair_short02_diff.png": "hair/short02/short02_diffuse.png",
        "hair_short02_norm.png": "hair/short02/short02_normal.png",
        "hair_short04_diff.png": "hair/short04/short04_diffuse.png",
        "hair_short01_diff.png": "hair/short01/short01_diffuse.png",
        "hair_afro_diff.png": "hair/afro01/afro_diffuse.png",
        "hair_long_diff.png": "hair/long01/long01_diffuse.png",
        "shoes04_diff.png": "clothes/shoes04/shoes04_diffuse.png",
        "shoes04_norm.png": "clothes/shoes04/shoes04_normal.png",
    }
    aux_dir = os.path.join(MH_DIR, "extracted_tex")
    os.makedirs(aux_dir, exist_ok=True)
    for out_name, zip_entry in aux_extract.items():
        p_out = os.path.join(aux_dir, out_name)
        with open(p_out, "wb") as f:
            f.write(zf.read(zip_entry))
        if out_name.startswith(("hair_", "shoes")):
            im = bpy.data.images.load(p_out)
            if im.size[0] > 1024:
                im.scale(1024, 1024)
                im.save()
            bpy.data.images.remove(im)
    return aux_dir


def parse_obj_text(text, only_group=None):
    verts = []
    uvs = []
    faces = []  # list of (v_indices, uv_indices)
    group_verts = {}
    cur_group = None
    for line in text.splitlines():
        if line.startswith("v "):
            parts = line.split()
            verts.append([float(parts[1]), float(parts[2]), float(parts[3])])
        elif line.startswith("vt "):
            parts = line.split()
            uvs.append((float(parts[1]), float(parts[2])))
        elif line.startswith("g "):
            cur_group = line.split()[1] if len(line.split()) > 1 else None
        elif line.startswith("f "):
            parts = line.split()[1:]
            v_idx = []
            uv_idx = []
            for p in parts:
                sp = p.split("/")
                vi = int(sp[0]) - 1
                v_idx.append(vi)
                uv_idx.append(int(sp[1]) - 1 if len(sp) > 1 and sp[1] else 0)
                if cur_group:
                    group_verts.setdefault(cur_group, set()).add(vi)
            if not only_group or cur_group == only_group:
                faces.append((v_idx, uv_idx))
    return verts, uvs, faces, group_verts


def load_target_deltas(filename):
    path = os.path.join(MH_DIR, "targets", filename)
    deltas = {}
    if not os.path.exists(path):
        return deltas
    opener = gzip.open if filename.endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as f:
        for line in f:
            if not line or line.startswith("#"):
                continue
            parts = line.split()
            if len(parts) >= 4:
                deltas[int(parts[0])] = (float(parts[1]), float(parts[2]), float(parts[3]))
    return deltas


def apply_deltas(verts, deltas, weight):
    for idx, (dx, dy, dz) in deltas.items():
        if idx < len(verts):
            verts[idx][0] += dx * weight
            verts[idx][1] += dy * weight
            verts[idx][2] += dz * weight


def mh_to_blender_coords(verts_mh, min_y_mh, height_scale):
    """Transform MakeHuman decimeters (X right/left, Y up, Z front) -> Blender meters (+Z up, -Y front)."""
    out = []
    for x, y, z in verts_mh:
        bx = x * 0.1 * height_scale
        by = -z * 0.1 * height_scale
        bz = (y - min_y_mh) * 0.1 * height_scale
        out.append(Vector((bx, by, bz)))
    return out


def fit_mhclo_accessory(zf, mhclo_entry, obj_entry, base_verts_mh, min_y_mh, height_scale, base_weights):
    mhclo_lines = zf.read(mhclo_entry).decode("utf-8").splitlines()
    obj_text = zf.read(obj_entry).decode("utf-8")
    _, acc_uvs, acc_faces, _ = parse_obj_text(obj_text)

    scales = [1.0, 1.0, 1.0]
    in_verts = False
    acc_verts_mh = []
    acc_weights = []

    for raw in mhclo_lines:
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("x_scale "):
            p = line.split()
            scales[0] = abs(base_verts_mh[int(p[1])][0] - base_verts_mh[int(p[2])][0]) / float(p[3])
        elif line.startswith("y_scale "):
            p = line.split()
            scales[1] = abs(base_verts_mh[int(p[1])][1] - base_verts_mh[int(p[2])][1]) / float(p[3])
        elif line.startswith("z_scale "):
            p = line.split()
            scales[2] = abs(base_verts_mh[int(p[1])][2] - base_verts_mh[int(p[2])][2]) / float(p[3])
        elif line.startswith("verts "):
            in_verts = True
        elif in_verts:
            p = line.split()
            if p[0] == "delete_verts":
                in_verts = False
                continue
            if not p[0].isdigit():
                continue
            if len(p) == 1:
                vi = int(p[0])
                acc_verts_mh.append(list(base_verts_mh[vi]))
                acc_weights.append(dict(base_weights.get(vi, {})))
            elif len(p) >= 9:
                v1, v2, v3 = int(p[0]), int(p[1]), int(p[2])
                w1, w2, w3 = float(p[3]), float(p[4]), float(p[5])
                ox, oy, oz = float(p[6]), float(p[7]), float(p[8])
                px = w1 * base_verts_mh[v1][0] + w2 * base_verts_mh[v2][0] + w3 * base_verts_mh[v3][0] + ox * scales[0]
                py = w1 * base_verts_mh[v1][1] + w2 * base_verts_mh[v2][1] + w3 * base_verts_mh[v3][1] + oy * scales[1]
                pz = w1 * base_verts_mh[v1][2] + w2 * base_verts_mh[v2][2] + w3 * base_verts_mh[v3][2] + oz * scales[2]
                acc_verts_mh.append([px, py, pz])
                wdict = {}
                for vi, wi in ((v1, w1), (v2, w2), (v3, w3)):
                    for bname, bw in base_weights.get(vi, {}).items():
                        wdict[bname] = wdict.get(bname, 0.0) + bw * wi
                acc_weights.append(wdict)

    bl_verts = mh_to_blender_coords(acc_verts_mh, min_y_mh, height_scale)
    return bl_verts, acc_uvs, acc_faces, acc_weights


def build_blender_mesh_object(name, bl_verts, uvs, faces, mat, arm_obj, vert_weights, rigid_bone=None):
    mesh = bpy.data.meshes.new(name + "Data")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    bm_verts = [bm.verts.new(co) for co in bl_verts]
    bm.verts.ensure_lookup_table()

    for v_indices, uv_indices in faces:
        try:
            f_verts = [bm_verts[i] for i in v_indices]
            if len(set(f_verts)) < 3:
                continue
            f = bm.faces.new(f_verts)
            f.smooth = True
            for loop, uvi in zip(f.loops, uv_indices):
                if 0 <= uvi < len(uvs):
                    loop[uv_layer].uv = uvs[uvi]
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
        for vi, wdict in enumerate(vert_weights):
            tot = sum(wdict.values())
            if tot > 1e-4:
                for bname, w in wdict.items():
                    if bname in vgs and w > 0.001:
                        vgs[bname].add([vi], w / tot, 'REPLACE')

    obj.parent = arm_obj
    mod = obj.modifiers.new(name="Armature", type='ARMATURE')
    mod.object = arm_obj
    return obj


def make_textured_mat(name, img_path=None, normal_path=None, rough_val=0.55, metal_val=0.0, alpha_blend=False, base_col=(1, 1, 1)):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    if alpha_blend:
        mat.blend_method = 'CLIP' if hasattr(mat, 'blend_method') else 'HASHED'
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_col, 1.0)
    bsdf.inputs["Roughness"].default_value = rough_val
    bsdf.inputs["Metallic"].default_value = metal_val

    if img_path and os.path.exists(img_path):
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(img_path)
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if alpha_blend:
            nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])

    if normal_path and os.path.exists(normal_path):
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = bpy.data.images.load(normal_path)
        ntex.image.colorspace_settings.name = 'Non-Color'
        nnode = nt.nodes.new("ShaderNodeNormalMap")
        nnode.inputs["Strength"].default_value = 0.65
        nt.links.new(ntex.outputs["Color"], nnode.inputs["Color"])
        nt.links.new(nnode.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def extract_fitted_garment(
    name, body_bl_verts, body_normals, body_faces, base_weights, arm_obj, mat,
    face_predicate, normal_offset_m, uv_projector, snap_boundary_fn=None,
    face_uv_projector=None, relax_iters=4
):
    sub_vert_map = {}
    orig_of_sub = []
    new_verts = []
    new_weights = []
    selected_faces = [fv for fv, _ in body_faces if face_predicate([body_bl_verts[i] for i in fv])]

    # Detect boundary edges & boundary ring adjacency for smooth tailored hems!
    edge_counts = {}
    vert_neighbors = {}
    boundary_neighbors = {}
    for fv in selected_faces:
        n = len(fv)
        for k in range(n):
            a, b = fv[k], fv[(k + 1) % n]
            ek = (a, b) if a < b else (b, a)
            edge_counts[ek] = edge_counts.get(ek, 0) + 1

    boundary_orig_verts = set()
    for (a, b), cnt in edge_counts.items():
        vert_neighbors.setdefault(a, set()).add(b)
        vert_neighbors.setdefault(b, set()).add(a)
        if cnt == 1:
            boundary_orig_verts.add(a)
            boundary_orig_verts.add(b)
            boundary_neighbors.setdefault(a, set()).add(b)
            boundary_neighbors.setdefault(b, set()).add(a)

    for v_indices in selected_faces:
        for orig_vi in v_indices:
            if orig_vi not in sub_vert_map:
                sub_vert_map[orig_vi] = len(new_verts)
                orig_of_sub.append(orig_vi)
                co = body_bl_verts[orig_vi] + body_normals[orig_vi] * normal_offset_m
                if snap_boundary_fn and orig_vi in boundary_orig_verts:
                    co = snap_boundary_fn(co)
                new_verts.append(co)
                new_weights.append(dict(base_weights.get(orig_vi, {})))

    # Smooth tailored fabric relaxation: eliminates rugged pec/rib/navel bumps & sawtooth collar/sleeve hems!
    min_clear = normal_offset_m * 0.72
    for _ in range(relax_iters):
        updated = list(new_verts)
        for sub_i, orig_vi in enumerate(orig_of_sub):
            cur = new_verts[sub_i]
            if orig_vi in boundary_orig_verts:
                b_nbs = [sub_vert_map[nb] for nb in boundary_neighbors.get(orig_vi, ()) if nb in sub_vert_map]
                if b_nbs:
                    avg_b = sum((new_verts[j] for j in b_nbs), Vector((0, 0, 0))) / len(b_nbs)
                    sm = cur.lerp(avg_b, 0.48)
                    if snap_boundary_fn:
                        sm = snap_boundary_fn(sm)
                    updated[sub_i] = sm
            else:
                nbs = [sub_vert_map[nb] for nb in vert_neighbors.get(orig_vi, ()) if nb in sub_vert_map]
                if nbs:
                    avg_n = sum((new_verts[j] for j in nbs), Vector((0, 0, 0))) / len(nbs)
                    sm = cur.lerp(avg_n, 0.38)
                    # Enforce minimum clearance outside underlying skin so skin never pokes through during animation!
                    nrm = body_normals[orig_vi]
                    diff_b = sm - body_bl_verts[orig_vi]
                    proj = diff_b.dot(nrm)
                    if proj < min_clear:
                        sm = sm + nrm * (min_clear - proj)
                    updated[sub_i] = sm
        new_verts = updated

    new_faces = []
    new_uvs = []
    for v_indices in selected_faces:
        mapped_f = [sub_vert_map[orig_vi] for orig_vi in v_indices]
        f_coords = [new_verts[nvi] for nvi in mapped_f]
        if face_uv_projector:
            f_uv_list = face_uv_projector(f_coords)
        else:
            f_uv_list = [uv_projector(co) for co in f_coords]
        mapped_uv = []
        for uv_pt in f_uv_list:
            mapped_uv.append(len(new_uvs))
            new_uvs.append(uv_pt)
        new_faces.append((mapped_f, mapped_uv))

    return build_blender_mesh_object(name, new_verts, new_uvs, new_faces, mat, arm_obj, new_weights)


def retarget_soldier_mocap_and_soccer_actions(dst_arm):
    """Imports Soldier.glb temporarily, retargets real optical mocap Idle, Walk, Run/Jog, Sprint,
    and builds natural biomechanically posed soccer actions on the 65-bone Mixamo rig."""
    existing_objs = set(bpy.data.objects)
    existing_acts = set(bpy.data.actions)

    bpy.ops.import_scene.gltf(filepath=SOLDIER_GLB)
    new_objs = [o for o in bpy.data.objects if o not in existing_objs]
    src_arm = next((o for o in new_objs if o.type == 'ARMATURE'), None)
    imported_acts = {}
    for a in list(bpy.data.actions):
        if a not in existing_acts:
            orig_name = a.name
            a.name = f"_src_{orig_name}"
            imported_acts[orig_name] = a

    dst_arm.animation_data_create()
    baked_actions = []

    dst_rest_3x3 = {b.name: b.matrix_local.to_3x3() for b in dst_arm.data.bones}
    dst_rest_dir = {b.name: (b.tail_local - b.head_local).normalized() for b in dst_arm.data.bones}
    dst_hips_rest_z = dst_arm.data.bones["mixamorig:Hips"].head_local.z

    # Order bones parent-before-child
    ordered_bones = []
    def visit(b):
        ordered_bones.append(b.name)
        for ch in b.children:
            visit(ch)
    for root_b in [b for b in dst_arm.data.bones if b.parent is None]:
        visit(root_b)

    if src_arm and "TPose" in imported_acts:
        src_arm.animation_data_create()
        src_arm.animation_data.action = imported_acts["TPose"]
        bpy.context.scene.frame_set(0)
        bpy.context.view_layer.update()

        # Soldier.glb faces +Y with 0.01 cm scale & 90-deg X object transform;
        # Rotate 180 deg around World Z so Soldier faces -Y (+X LeftArm, +Z Up) matching MakeHuman!
        s_obj_rot = Matrix.Rotation(math.pi, 3, 'Z') @ src_arm.matrix_world.to_3x3().normalized()
        s_obj_scale = src_arm.matrix_world.to_scale().x

        def get_src_world_head(pb):
            return s_obj_rot @ (pb.head * s_obj_scale)

        primary_child = {
            "mixamorig:Hips": "mixamorig:Spine",
            "mixamorig:Spine": "mixamorig:Spine1",
            "mixamorig:Spine1": "mixamorig:Spine2",
            "mixamorig:Spine2": "mixamorig:Neck",
            "mixamorig:Neck": "mixamorig:Head",
            "mixamorig:LeftShoulder": "mixamorig:LeftArm",
            "mixamorig:LeftArm": "mixamorig:LeftForeArm",
            "mixamorig:LeftForeArm": "mixamorig:LeftHand",
            "mixamorig:RightShoulder": "mixamorig:RightArm",
            "mixamorig:RightArm": "mixamorig:RightForeArm",
            "mixamorig:RightForeArm": "mixamorig:RightHand",
            "mixamorig:LeftUpLeg": "mixamorig:LeftLeg",
            "mixamorig:LeftLeg": "mixamorig:LeftFoot",
            "mixamorig:LeftFoot": "mixamorig:LeftToeBase",
            "mixamorig:RightUpLeg": "mixamorig:RightLeg",
            "mixamorig:RightLeg": "mixamorig:RightFoot",
            "mixamorig:RightFoot": "mixamorig:RightToeBase",
        }

        def build_orthonormal_frame(u_vec, ref_hint):
            u = u_vec.normalized()
            w = u.cross(ref_hint)
            if w.length < 1e-4:
                w = u.cross(Vector((0, -1, 0)) if abs(u.y) < 0.9 else Vector((1, 0, 0)))
            w.normalize()
            v = w.cross(u).normalized()
            # Columns [u, v, w]
            return Matrix(((u.x, v.x, w.x), (u.y, v.y, w.y), (u.z, v.z, w.z)))

        def sample_src_frames():
            pts = {bn: get_src_world_head(src_arm.pose.bones[bn]) for bn in src_arm.pose.bones.keys()}
            hip_lat = (pts["mixamorig:LeftUpLeg"] - pts["mixamorig:RightUpLeg"]).normalized()
            sh_lat = (pts["mixamorig:LeftArm"] - pts["mixamorig:RightArm"]).normalized()

            frames = {}
            for bn, ch in primary_child.items():
                if bn not in pts or ch not in pts:
                    continue
                u = (pts[ch] - pts[bn]).normalized()
                if bn in ("mixamorig:Hips", "mixamorig:Spine"):
                    hint = hip_lat
                elif bn in ("mixamorig:Spine1", "mixamorig:Spine2", "mixamorig:Neck"):
                    hint = sh_lat
                elif "Arm" in bn or "Shoulder" in bn:
                    # Forward/up hint prevents 180-deg elbow roll inversion!
                    side = "Left" if "Left" in bn else "Right"
                    hand_p = pts.get(f"mixamorig:{side}Hand", pts[ch])
                    idx_p = pts.get(f"mixamorig:{side}HandIndex1")
                    pnk_p = pts.get(f"mixamorig:{side}HandPinky1")
                    if idx_p and pnk_p:
                        hint = (idx_p - pnk_p).normalized()
                    else:
                        hint = Vector((0, -1, 0))
                else:
                    # Legs: use hip lateral axis so knees always hinge forward (-Y)!
                    hint = hip_lat
                frames[bn] = build_orthonormal_frame(u, hint)

            # Head tracks Neck frame + local head delta
            if "mixamorig:Neck" in frames:
                frames["mixamorig:Head"] = frames["mixamorig:Neck"].copy()
            return frames

        src_tpose_frames = sample_src_frames()
        src_hips_ref_pos = get_src_world_head(src_arm.pose.bones["mixamorig:Hips"])
        height_ratio = dst_hips_rest_z / max(0.4, src_hips_ref_pos.z)

        def retarget_clip(src_act_name, dst_act_name, sprint_boost=False):
            if src_act_name not in imported_acts:
                return
            src_act = imported_acts[src_act_name]
            src_arm.animation_data.action = src_act
            f_start = int(round(src_act.frame_range[0]))
            f_end = int(round(src_act.frame_range[1]))

            out_act = bpy.data.actions.new(name=dst_act_name)
            dst_arm.animation_data.action = out_act
            baked_actions.append(out_act)

            for pb in dst_arm.pose.bones:
                pb.rotation_mode = 'QUATERNION'
                pb.rotation_quaternion = (1, 0, 0, 0)
                pb.location = (0, 0, 0)

            # Pre-sample all frames so gait phase is 100% centered and peak-normalized to [-1..+1]
            # using direct 3D thigh vectors (immune to Euler decomposition bias or Soldier rifle asymmetry!)
            all_cur_frames = {}
            raw_leg_diffs = {}
            for f in range(f_start, f_end + 1):
                bpy.context.scene.frame_set(f)
                bpy.context.view_layer.update()
                cf = sample_src_frames()
                all_cur_frames[f] = cf
                # Column 0 of UpLeg frame is unit thigh vector hip->knee (-Y = forward, +Y = backward)
                u_l_y = cf["mixamorig:LeftUpLeg"][1][0]
                u_r_y = cf["mixamorig:RightUpLeg"][1][0]
                raw_leg_diffs[f] = u_l_y - u_r_y

            d_min = min(raw_leg_diffs.values())
            d_max = max(raw_leg_diffs.values())
            d_mid = 0.5 * (d_min + d_max)
            d_half = max(0.08, 0.5 * (d_max - d_min))

            # Exact angle required to drop MakeHuman's rest A-pose upper arm straight down beside the ribs
            u_rest_l = dst_rest_dir["mixamorig:LeftArm"]
            rest_arm_out_angle = math.atan2(abs(u_rest_l.x), max(1e-4, -u_rest_l.z))

            for f in range(f_start, f_end + 1):
                bpy.context.scene.frame_set(f)
                bpy.context.view_layer.update()
                cur_frames = all_cur_frames[f]

                dst_target_3x3 = {}
                # Compute STRICT 180-degree alternating runner/walker arm swing & natural relaxed hang beside ribs!
                # Note on world-space Euler X for downward arms (-Z):
                #   NEGATIVE X (-0.75) swings arm FORWARD (-Y in front of torso)
                #   POSITIVE X (+0.65) swings arm BACKWARD (+Y behind hip/ribs!)
                phase_t = ((f - f_start) / max(1, (f_end - f_start))) * 2.0 * math.pi

                is_idle = dst_act_name == "Idle"
                is_walk = dst_act_name == "Walk"
                # Centered [-1..+1] contralateral gait wave (+1 = Right leg forward -> Left arm forward, Right arm BACK!)
                gait_norm = max(-1.0, min(1.0, (raw_leg_diffs[f] - d_mid) / d_half)) if not is_idle else 0.0

                torso_twist_amp = 0.05 if is_idle else (0.14 if is_walk else (0.32 if sprint_boost else 0.22))
                torso_lean = 0.03 if is_idle else (0.04 if is_walk else (0.16 if sprint_boost else 0.09))
                idle_sway = math.sin(phase_t) if is_idle else 0.0
                idle_step_l = max(0.0, idle_sway) * 0.12 if is_idle else 0.0
                idle_step_r = max(0.0, -idle_sway) * 0.12 if is_idle else 0.0

                # Arm pitch (>0 = BACKWARD behind hip, <0 = FORWARD):
                if is_idle:
                    # Standing: relaxed straight down (~6 deg from vertical) beside outer thighs, zero outward flare!
                    swing_l = math.sin(phase_t) * 0.04 + 0.06
                    swing_r = -math.sin(phase_t) * 0.04 + 0.06
                    elbow_rel_l = 0.05
                    elbow_rel_r = 0.05
                    adduct_l = rest_arm_out_angle - 0.11
                    adduct_r = -(rest_arm_out_angle - 0.11)
                    finger_base_curl = 0.28
                elif is_walk:
                    # Walking: relaxed straight-arm pendulum beside hips/pockets (+0.24 behind hip <-> -0.24 forward), minimal elbow bend!
                    swing_l = (-gait_norm * 0.24) if gait_norm >= 0.0 else (-gait_norm * 0.24)
                    swing_r = (gait_norm * 0.24) if gait_norm < 0.0 else (gait_norm * 0.24)
                    elbow_rel_l = 0.06 + max(0.0, -swing_l) * 0.14
                    elbow_rel_r = 0.06 + max(0.0, -swing_r) * 0.14
                    adduct_l = rest_arm_out_angle - 0.11
                    adduct_r = -(rest_arm_out_angle - 0.11)
                    finger_base_curl = 0.32
                else:
                    # Jogging & Sprinting: true 180-deg alternating sagittal runner arm drive (rib/chest height forward, behind-hip backswing, never blocking face!)
                    fwd_amp = 0.64 if sprint_boost else 0.50
                    bwd_amp = 0.70 if sprint_boost else 0.56
                    swing_l = (-gait_norm * fwd_amp) if gait_norm >= 0.0 else (-gait_norm * bwd_amp)
                    swing_r = (gait_norm * fwd_amp) if gait_norm < 0.0 else (gait_norm * bwd_amp)
                    # Relative elbow bend: ~0.78..0.90 rad on forward pump (chest/rib height), opening to ~0.20..0.24 rad on backswing (clearly behind hip!)
                    l_fwd01 = max(0.0, min(1.0, (0.45 - swing_l) / 1.05))
                    r_fwd01 = max(0.0, min(1.0, (0.45 - swing_r) / 1.05))
                    max_el = 0.90 if sprint_boost else 0.78
                    min_el = 0.24 if sprint_boost else 0.20
                    elbow_rel_l = min_el + l_fwd01 * (max_el - min_el)
                    elbow_rel_r = min_el + r_fwd01 * (max_el - min_el)
                    adduct_l = rest_arm_out_angle - 0.14
                    adduct_r = -(rest_arm_out_angle - 0.14)
                    finger_base_curl = 0.56 if sprint_boost else 0.48

                sh_factor = 0.0 if (is_idle or is_walk) else 0.06
                cross_factor = 0.0 if (is_idle or is_walk) else 0.05
                fore_z = 0.0 if (is_idle or is_walk) else 0.03

                for bname in ordered_bones:
                    pb = dst_arm.pose.bones[bname]
                    if bname == "mixamorig:LeftShoulder":
                        pname = pb.parent.name
                        p_delta = dst_target_3x3[pname] @ dst_rest_3x3[pname].inverted()
                        sh_rot = Euler((0.0, 0.0, swing_l * sh_factor)).to_matrix()
                        r_dst = sh_rot @ p_delta @ dst_rest_3x3[bname]
                    elif bname == "mixamorig:RightShoulder":
                        pname = pb.parent.name
                        p_delta = dst_target_3x3[pname] @ dst_rest_3x3[pname].inverted()
                        sh_rot = Euler((0.0, 0.0, -swing_r * sh_factor)).to_matrix()
                        r_dst = sh_rot @ p_delta @ dst_rest_3x3[bname]
                    elif bname == "mixamorig:LeftArm":
                        pname = pb.parent.name
                        p_delta = dst_target_3x3[pname] @ dst_rest_3x3[pname].inverted()
                        cross_l = max(0.0, -swing_l) * cross_factor
                        w_rot = Euler((swing_l, 0.0, -cross_l)).to_matrix() @ Euler((0.0, adduct_l, 0.0)).to_matrix()
                        r_dst = w_rot @ p_delta @ dst_rest_3x3[bname]
                    elif bname == "mixamorig:RightArm":
                        pname = pb.parent.name
                        p_delta = dst_target_3x3[pname] @ dst_rest_3x3[pname].inverted()
                        cross_r = max(0.0, -swing_r) * cross_factor
                        w_rot = Euler((swing_r, 0.0, cross_r)).to_matrix() @ Euler((0.0, adduct_r, 0.0)).to_matrix()
                        r_dst = w_rot @ p_delta @ dst_rest_3x3[bname]
                    elif bname == "mixamorig:LeftForeArm":
                        pname = pb.parent.name
                        p_delta = dst_target_3x3[pname] @ dst_rest_3x3[pname].inverted()
                        w_bend = Euler((-elbow_rel_l, 0.0, -fore_z)).to_matrix()
                        r_dst = w_bend @ p_delta @ dst_rest_3x3[bname]
                    elif bname == "mixamorig:RightForeArm":
                        pname = pb.parent.name
                        p_delta = dst_target_3x3[pname] @ dst_rest_3x3[pname].inverted()
                        w_bend = Euler((-elbow_rel_r, 0.0, fore_z)).to_matrix()
                        r_dst = w_bend @ p_delta @ dst_rest_3x3[bname]
                    elif ("LeftHand" in bname or "RightHand" in bname) and bname not in ("mixamorig:LeftHand", "mixamorig:RightHand"):
                        # Natural relaxed finger curl into the palm (eliminates stiff splayed mannequin hands!)
                        is_left_h = "LeftHand" in bname
                        hand_bn = "mixamorig:LeftHand" if is_left_h else "mixamorig:RightHand"
                        hand_delta = dst_target_3x3[hand_bn] @ dst_rest_3x3[hand_bn].inverted()
                        sgn_h = 1.0 if is_left_h else -1.0
                        lvl = 1 if bname.endswith("1") else (2 if bname.endswith("2") else 3)
                        if "Thumb" in bname:
                            f_rot = Matrix.Rotation(-sgn_h * (0.20 * lvl), 3, 'Z')
                        else:
                            f_rot = Matrix.Rotation(sgn_h * (finger_base_curl * lvl * 0.85), 3, 'Y')
                        r_dst = hand_delta @ f_rot @ dst_rest_3x3[bname]
                    elif bname in ("mixamorig:Spine", "mixamorig:Spine1", "mixamorig:Spine2"):
                        delta_world = cur_frames[bname] @ src_tpose_frames[bname].inverted()
                        sp_w = 0.25 if bname.endswith("Spine") else (0.40 if bname.endswith("Spine1") else 0.50)
                        breathe_x = math.sin(phase_t * 2.0) * 0.03 if is_idle else math.sin(phase_t * 2.0) * 0.025
                        # Contralateral shoulder-hip counter-rotation: when gait_norm > 0 (Left arm forward), Left shoulder rotates forward (-Z)!
                        twist_z = -gait_norm * torso_twist_amp * sp_w + (math.sin(phase_t) * 0.08 * sp_w if is_idle else 0.0)
                        roll_y = -gait_norm * torso_twist_amp * 0.16 * sp_w + (idle_sway * 0.05 * sp_w if is_idle else 0.0)
                        upper_dyn = Euler((torso_lean * sp_w + breathe_x, roll_y, twist_z)).to_matrix()
                        r_dst = upper_dyn @ delta_world @ dst_rest_3x3[bname]
                    elif bname in ("mixamorig:Neck", "mixamorig:Head"):
                        pname = pb.parent.name
                        p_delta = dst_target_3x3[pname] @ dst_rest_3x3[pname].inverted()
                        stab_z = gait_norm * torso_twist_amp * 0.35 + (math.sin(phase_t + 0.8) * 0.12 if is_idle else 0.0)
                        stab_x = -torso_lean * 0.42 + (math.cos(phase_t * 2.0) * 0.035 if is_idle else 0.0)
                        r_dst = Euler((stab_x, 0.0, stab_z)).to_matrix() @ p_delta @ dst_rest_3x3[bname]
                    elif bname in cur_frames and bname in src_tpose_frames:
                        delta_world = cur_frames[bname] @ src_tpose_frames[bname].inverted()
                        if is_idle:
                            if bname == "mixamorig:LeftUpLeg":
                                delta_world = Euler((-idle_step_l, -0.04, 0)).to_matrix() @ delta_world
                            elif bname == "mixamorig:RightUpLeg":
                                delta_world = Euler((-idle_step_r, 0.04, 0)).to_matrix() @ delta_world
                            elif bname == "mixamorig:LeftLeg":
                                delta_world = Euler((idle_step_l * 1.8, 0, 0)).to_matrix() @ delta_world
                            elif bname == "mixamorig:RightLeg":
                                delta_world = Euler((idle_step_r * 1.8, 0, 0)).to_matrix() @ delta_world
                        elif dst_act_name == "Jog":
                            if "UpLeg" in bname:
                                q = delta_world.to_quaternion()
                                q.angle *= 1.10
                                delta_world = q.to_matrix()
                        elif sprint_boost:
                            if "UpLeg" in bname:
                                q = delta_world.to_quaternion()
                                q.angle *= 1.32
                                delta_world = q.to_matrix()
                            elif "Leg" in bname and "UpLeg" not in bname:
                                q = delta_world.to_quaternion()
                                q.angle *= 1.16
                                delta_world = q.to_matrix()
                        r_dst = delta_world @ dst_rest_3x3[bname]
                    else:
                        if pb.parent:
                            parent_name = pb.parent.name
                            r_dst = dst_target_3x3[parent_name] @ dst_rest_3x3[parent_name].inverted() @ dst_rest_3x3[bname]
                        else:
                            r_dst = dst_rest_3x3[bname]

                    dst_target_3x3[bname] = r_dst

                    if pb.parent is None:
                        r_basis = dst_rest_3x3[bname].inverted() @ r_dst
                    else:
                        pname = pb.parent.name
                        r_basis = dst_rest_3x3[bname].inverted() @ dst_rest_3x3[pname] @ dst_target_3x3[pname].inverted() @ r_dst

                    pb.rotation_quaternion = r_basis.to_quaternion()
                    pb.keyframe_insert(data_path="rotation_quaternion", frame=f - f_start)

                spb_hips = src_arm.pose.bones["mixamorig:Hips"]
                world_delta = (get_src_world_head(spb_hips) - src_hips_ref_pos) * height_ratio
                hips_pb = dst_arm.pose.bones["mixamorig:Hips"]
                z_boost = 1.32 if sprint_boost else 1.08
                idle_lat_x = idle_sway * 0.045 if is_idle else 0.0
                idle_bob_z = -abs(idle_sway) * 0.025 if is_idle else 0.0
                hips_local_move = dst_rest_3x3["mixamorig:Hips"].inverted() @ Vector((
                    world_delta.x * 0.65 + idle_lat_x,
                    0.0,
                    world_delta.z * z_boost + idle_bob_z,
                ))
                hips_pb.location = hips_local_move
                hips_pb.keyframe_insert(data_path="location", frame=f - f_start)

            print(f"[MOCAP] Retargeted optical mocap '{src_act_name}' -> '{dst_act_name}' ({f_end - f_start + 1} frames)")

        retarget_clip("Idle", "Idle", sprint_boost=False)
        retarget_clip("Walk", "Walk", sprint_boost=False)
        retarget_clip("Run", "Jog", sprint_boost=False)
        retarget_clip("Run", "Sprint", sprint_boost=True)

    # Clean up temporary Soldier objects & actions
    for o in new_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for a in imported_acts.values():
        bpy.data.actions.remove(a)

    # Exact rest-pose upper-arm angle from vertical (-Z) for clean close-to-rib adduction
    _u_rest_arm = dst_rest_dir["mixamorig:LeftArm"]
    _rest_out = math.atan2(abs(_u_rest_arm.x), max(1e-4, -_u_rest_arm.z))
    _tucked_adduct = _rest_out - 0.12

    # Helper to pose Mixamo rig using world-space Euler rotations (X: pitch forward+, Y: roll, Z: yaw)
    def set_world_pose_frame(frame, world_rots, hip_world_offset=(0, 0, 0)):
        bpy.context.scene.frame_set(frame)
        dst_target_3x3 = {}
        # Default arms tucked cleanly down beside the ribs (ZERO A-pose flare!) with relaxed natural elbows (-0.14 rad)
        base_arm_drop = {
            "mixamorig:LeftArm": Euler((0.0, _tucked_adduct, 0.0)),
            "mixamorig:RightArm": Euler((0.0, -_tucked_adduct, 0.0)),
            "mixamorig:LeftForeArm": Euler((-0.14, 0.0, -0.06)),
            "mixamorig:RightForeArm": Euler((-0.14, 0.0, 0.06)),
        }
        merged = {**base_arm_drop, **world_rots}

        for bname in ordered_bones:
            pb = dst_arm.pose.bones[bname]
            pb.rotation_mode = 'QUATERNION'
            parent_delta = Matrix.Identity(3)
            if pb.parent:
                pname = pb.parent.name
                parent_delta = dst_target_3x3[pname] @ dst_rest_3x3[pname].inverted()

            if bname in merged:
                eul = merged[bname] if isinstance(merged[bname], Euler) else Euler(merged[bname])
                w_mat = Euler((eul.x, 0.0, eul.z)).to_matrix() @ Euler((0.0, eul.y, 0.0)).to_matrix()
                r_dst = w_mat @ parent_delta @ dst_rest_3x3[bname]
            elif ("LeftHand" in bname or "RightHand" in bname) and bname not in ("mixamorig:LeftHand", "mixamorig:RightHand"):
                is_left_h = "LeftHand" in bname
                hand_bn = "mixamorig:LeftHand" if is_left_h else "mixamorig:RightHand"
                hand_delta = dst_target_3x3[hand_bn] @ dst_rest_3x3[hand_bn].inverted()
                sgn_h = 1.0 if is_left_h else -1.0
                lvl = 1 if bname.endswith("1") else (2 if bname.endswith("2") else 3)
                if "Thumb" in bname:
                    f_rot = Matrix.Rotation(-sgn_h * (0.20 * lvl), 3, 'Z')
                else:
                    f_rot = Matrix.Rotation(sgn_h * (0.38 * lvl * 0.85), 3, 'Y')
                r_dst = hand_delta @ f_rot @ dst_rest_3x3[bname]
            else:
                r_dst = parent_delta @ dst_rest_3x3[bname]

            dst_target_3x3[bname] = r_dst
            if pb.parent is None:
                r_basis = dst_rest_3x3[bname].inverted() @ r_dst
            else:
                pname = pb.parent.name
                r_basis = dst_rest_3x3[bname].inverted() @ dst_rest_3x3[pname] @ dst_target_3x3[pname].inverted() @ r_dst

            pb.rotation_quaternion = r_basis.to_quaternion()
            pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)

        hips_pb = dst_arm.pose.bones["mixamorig:Hips"]
        hips_pb.location = dst_rest_3x3["mixamorig:Hips"].inverted() @ Vector(hip_world_offset)
        hips_pb.keyframe_insert(data_path="location", frame=frame)

    def make_soccer_action(name):
        act = bpy.data.actions.new(name=name)
        dst_arm.animation_data.action = act
        baked_actions.append(act)
        return act

    # Note: In World space (+Z up, -Y front):
    # Upward Spine (+Z): +X pitches forward (-Y).
    # Downward Legs/Arms (-Z): -X swings forward (-Y), +X swings backward (+Y, e.g. knee bend!).

    # Smooth C2 curve helper so every field & goalkeeper action is sampled densely (every 2 frames) with fluid upper+lower body motion!
    def smooth01(t):
        t = max(0.0, min(1.0, t))
        return t * t * (3.0 - 2.0 * t)

    def bell(t, center, width):
        d = (t - center) / max(1e-4, width)
        return math.exp(-d * d)

    def bake_curve_clip(name, total_frames, step, eval_fn):
        make_soccer_action(name)
        frames = list(range(0, total_frames + 1, step))
        if frames[-1] != total_frames:
            frames.append(total_frames)
        for f in frames:
            t = f / max(1, total_frames)
            rots, hip_off = eval_fn(t)
            set_world_pose_frame(f, rots, hip_off)

    # 1. DRIBBLE (Close-control ball-carrying run: true alternating one-forward / one-behind arms + agile upper-body feints!)
    def eval_dribble(t):
        ph = t * 2.0 * math.pi
        s1 = math.sin(ph)
        c1 = math.cos(ph)
        feint = math.sin(ph) * 0.14
        # s1 > 0: Left leg swings forward -> Right arm swings forward (-0.52), Left arm swings BACKWARD (+0.56) behind hip!
        sw_l = (s1 * 0.56) if s1 >= 0.0 else (s1 * 0.52)
        sw_r = (-s1 * 0.56) if s1 <= 0.0 else (-s1 * 0.52)
        # Relative elbow flexion (always <= 0, added onto parent LeftArm delta):
        # -0.20 rad slight natural bend on backswing (+0.56 - 0.20 = +0.36 behind hip!), flexing to -0.78 rad on forward drive (rib height)!
        el_l = -0.20 - max(0.0, -sw_l / 0.52) * 0.58
        el_r = -0.20 - max(0.0, -sw_r / 0.52) * 0.58
        drib_add = _rest_out - 0.16
        lul = -0.66 * max(0.0, s1) + 0.36 * max(0.0, -s1) - 0.12
        rul = -0.66 * max(0.0, -s1) + 0.36 * max(0.0, s1) - 0.12
        ll = 0.42 + 0.68 * max(0.0, -c1)
        rl = 0.42 + 0.68 * max(0.0, c1)
        return ({
            "mixamorig:Hips": (0.04, feint * 0.35, -s1 * 0.12),
            "mixamorig:Spine": (0.14, feint * 0.50, s1 * 0.16),
            "mixamorig:Spine1": (0.10, feint * 0.55, s1 * 0.22),
            "mixamorig:Spine2": (0.07, feint * 0.40, s1 * 0.24),
            "mixamorig:Neck": (0.12, 0, -s1 * 0.14),
            "mixamorig:Head": (0.16 + 0.05 * abs(c1), -feint * 0.35, -s1 * 0.16),
            "mixamorig:LeftShoulder": (0, 0.0, sw_l * 0.06),
            "mixamorig:RightShoulder": (0, 0.0, -sw_r * 0.06),
            "mixamorig:LeftArm": (sw_l, drib_add, -max(0.0, -sw_l) * 0.05),
            "mixamorig:RightArm": (sw_r, -drib_add, max(0.0, -sw_r) * 0.05),
            "mixamorig:LeftForeArm": (el_l, 0, -0.03),
            "mixamorig:RightForeArm": (el_r, 0, 0.03),
            "mixamorig:LeftUpLeg": (lul, -0.09, 0),
            "mixamorig:RightUpLeg": (rul, 0.09, 0),
            "mixamorig:LeftLeg": (ll, 0, 0),
            "mixamorig:RightLeg": (rl, 0, 0),
        }, (feint * 0.22, 0.0, -0.05 + abs(s1) * 0.05))
    bake_curve_clip("Dribble", 20, 2, eval_dribble)

    # 2. TURN PIVOT (Sharp athletic cut / turn-around: deep knee coil, torso & head whipping into the turn, wide counterbalance arms!)
    def eval_turn_pivot(t):
        coil = bell(t, 0.45, 0.28)
        whip = math.sin(t * math.pi)
        return ({
            "mixamorig:Hips": (0.08 * coil, 0.18 * coil, 0.34 * whip),
            "mixamorig:Spine": (0.20 * coil, 0.22 * coil, 0.28 * whip),
            "mixamorig:Spine1": (0.14 * coil, 0.18 * coil, 0.32 * whip),
            "mixamorig:Spine2": (0.08 * coil, 0.12 * coil, 0.34 * whip),
            "mixamorig:Head": (-0.12 * coil, 0.0, 0.38 * whip),
            "mixamorig:LeftArm": (-0.38 * whip, 0.18, -0.22 * coil),
            "mixamorig:RightArm": (0.28 * whip, -0.22, 0.26 * coil),
            "mixamorig:LeftForeArm": (-0.85 - 0.30 * coil, 0, -0.25),
            "mixamorig:RightForeArm": (-0.75 - 0.25 * coil, 0, 0.25),
            "mixamorig:LeftUpLeg": (-0.58 * coil - 0.12, -0.22 * coil, 0.18 * whip),
            "mixamorig:RightUpLeg": (-0.42 * coil - 0.10, 0.24 * coil, 0.14 * whip),
            "mixamorig:LeftLeg": (1.02 * coil + 0.18, 0, 0),
            "mixamorig:RightLeg": (0.78 * coil + 0.18, 0, 0),
        }, (0.08 * coil, 0.0, -0.14 * coil))
    bake_curve_clip("TurnPivot", 16, 2, eval_turn_pivot)

    # 3. JOCKEY (Fluid defensive shuffle with tucked natural balance arms — no flaring or both-hands-out tray pose!)
    def eval_jockey(t):
        ph = t * 2.0 * math.pi
        s1 = math.sin(ph)
        step_l = max(0.0, s1)
        step_r = max(0.0, -s1)
        return ({
            "mixamorig:Spine": (0.18, s1 * 0.06, -s1 * 0.10),
            "mixamorig:Spine1": (0.12, s1 * 0.05, -s1 * 0.12),
            "mixamorig:Spine2": (0.07, 0, -s1 * 0.10),
            "mixamorig:Head": (-0.22, 0, s1 * 0.14),
            "mixamorig:LeftArm": (s1 * 0.24 - 0.10, 0.68, -0.06),
            "mixamorig:RightArm": (-s1 * 0.24 - 0.10, -0.68, 0.06),
            "mixamorig:LeftForeArm": (-0.42 - step_r * 0.18, 0, -0.10),
            "mixamorig:RightForeArm": (-0.42 - step_l * 0.18, 0, 0.10),
            "mixamorig:LeftUpLeg": (-0.46 - step_l * 0.30, -0.18, 0),
            "mixamorig:RightUpLeg": (-0.46 - step_r * 0.30, 0.18, 0),
            "mixamorig:LeftLeg": (0.86 + step_l * 0.34, 0, 0),
            "mixamorig:RightLeg": (0.86 + step_r * 0.34, 0, 0),
        }, (s1 * 0.07, 0.0, -0.13 + abs(s1) * 0.06))
    bake_curve_clip("Jockey", 24, 2, eval_jockey)

    # 4. PASS (Full upper-body kinetic chain twist & sweeping balance arm + crisp inside-foot pass)
    def eval_pass(t):
        wind = bell(t, 0.18, 0.18)
        strike = bell(t, 0.52, 0.20)
        twist = 0.26 * wind - 0.32 * strike
        return ({
            "mixamorig:Hips": (0.04, -0.08 * strike, twist * 0.6),
            "mixamorig:Spine": (0.12, -0.08 * strike, twist * 0.7),
            "mixamorig:Spine1": (0.08, -0.06 * strike, twist * 0.9),
            "mixamorig:Spine2": (0.05, 0.0, twist * 1.0),
            "mixamorig:Head": (0.16 * wind - 0.06 * strike, 0, -twist * 0.6),
            "mixamorig:LeftArm": (-0.42 - 0.38 * strike, 0.22 - 0.32 * strike, -0.18),
            "mixamorig:RightArm": (0.22 * wind - 0.30 * strike, -0.45, 0.15),
            "mixamorig:LeftForeArm": (-0.72 + 0.25 * strike, 0, -0.22),
            "mixamorig:RightForeArm": (-0.78, 0, 0.20),
            "mixamorig:LeftUpLeg": (-0.32 * wind + 0.14 * strike - 0.08, -0.08, 0),
            "mixamorig:LeftLeg": (0.44 * wind + 0.26 * (1 - wind), 0, 0),
            "mixamorig:RightUpLeg": (0.52 * wind - 0.82 * strike - 0.12 * (1 - wind - strike), -0.10 * strike, -0.34 * strike),
            "mixamorig:RightLeg": (0.92 * wind + 0.18 * strike + 0.30 * max(0, t - 0.65), 0, 0),
        }, (0.0, -0.05 * strike, -0.04 * (wind + strike)))
    bake_curve_clip("Pass", 14, 2, eval_pass)

    # 5. CROSS LOFTED (Diagonal leaned-back Beckham/De Bruyne whipped cross & long ball!)
    def eval_cross(t):
        wind = bell(t, 0.22, 0.18)
        whip = bell(t, 0.56, 0.22)
        twist = 0.38 * wind - 0.48 * whip
        lean_roll = -0.24 * whip - 0.10 * wind
        return ({
            "mixamorig:Hips": (-0.06 * whip, lean_roll * 0.7, twist * 0.7),
            "mixamorig:Spine": (0.14 * wind - 0.10 * whip, lean_roll * 0.8, twist * 0.8),
            "mixamorig:Spine1": (0.10 * wind - 0.08 * whip, lean_roll * 0.8, twist * 1.0),
            "mixamorig:Spine2": (0.06 * wind - 0.06 * whip, lean_roll * 0.5, twist * 1.1),
            "mixamorig:Head": (0.18 * wind - 0.12 * whip, -lean_roll * 0.6, -twist * 0.5),
            "mixamorig:LeftArm": (-0.52 - 0.35 * whip, -0.28 * whip + 0.12, -0.25),
            "mixamorig:RightArm": (0.38 * wind - 0.45 * whip, -0.38, 0.20),
            "mixamorig:LeftForeArm": (-0.42, 0, -0.18),
            "mixamorig:RightForeArm": (-0.68, 0, 0.22),
            "mixamorig:LeftUpLeg": (-0.42 * wind + 0.22 * whip - 0.10, -0.16, 0),
            "mixamorig:LeftLeg": (0.56 * wind + 0.24 * (1 - wind), 0, 0),
            "mixamorig:RightUpLeg": (0.78 * wind - 1.08 * whip - 0.16, 0.10 * wind - 0.18 * whip, -0.26 * whip),
            "mixamorig:RightLeg": (1.24 * wind + 0.14 * whip + 0.35 * max(0, t - 0.7), 0, 0),
        }, (-0.06 * whip, -0.06 * whip, -0.06 * wind + 0.03 * whip))
    bake_curve_clip("CrossLofted", 18, 2, eval_cross)

    # 6. SHOOT (Explosive full-body chest/shoulder coil & counter-whip instep power strike!)
    def eval_shoot(t):
        coil = bell(t, 0.22, 0.18)
        blast = bell(t, 0.54, 0.20)
        recov = smooth01((t - 0.68) / 0.32)
        twist = 0.42 * coil - 0.52 * blast
        return ({
            "mixamorig:Hips": (0.08 * coil - 0.10 * blast, -0.16 * blast, twist * 0.65),
            "mixamorig:Spine": (0.20 * coil - 0.08 * blast + 0.08 * recov, -0.14 * blast, twist * 0.8),
            "mixamorig:Spine1": (0.14 * coil - 0.06 * blast, -0.10 * blast, twist * 1.0),
            "mixamorig:Spine2": (0.10 * coil - 0.06 * blast, -0.06 * blast, twist * 1.15),
            "mixamorig:Head": (0.22 * coil - 0.12 * blast, 0.08 * blast, -twist * 0.55),
            "mixamorig:LeftShoulder": (0, -0.10 * blast, twist * 0.3),
            "mixamorig:RightShoulder": (0, 0.08 * coil, twist * 0.3),
            "mixamorig:LeftArm": (-0.78 * coil + 0.38 * blast - 0.20 * recov, 0.08 - 0.32 * coil + 0.38 * blast, -0.22),
            "mixamorig:RightArm": (0.52 * coil - 0.65 * blast - 0.18 * recov, -0.35, 0.22),
            "mixamorig:LeftForeArm": (-0.65 - 0.35 * coil, 0, -0.20),
            "mixamorig:RightForeArm": (-0.75 - 0.30 * blast, 0, 0.20),
            "mixamorig:LeftUpLeg": (-0.48 * coil + 0.30 * blast - 0.16 * recov, -0.14, 0),
            "mixamorig:LeftLeg": (0.58 * coil + 0.22 * blast + 0.34 * recov, 0, 0),
            "mixamorig:RightUpLeg": (0.96 * coil - 1.28 * blast - 0.32 * recov, 0.14 * coil - 0.08 * blast, -0.14 * blast),
            "mixamorig:RightLeg": (1.46 * coil + 0.08 * blast + 0.44 * recov, 0, 0),
        }, (0.0, -0.09 * blast, -0.08 * coil + 0.07 * blast - 0.02 * recov))
    bake_curve_clip("Shoot", 18, 2, eval_shoot)

    # 7. TACKLE (Dynamic shoulder-drop lunging challenge, wide balance arms & fluid recovery)
    def eval_tackle(t):
        lunge = bell(t, 0.42, 0.24)
        return ({
            "mixamorig:Hips": (0.14 * lunge, 0.12 * lunge, -0.24 * lunge),
            "mixamorig:Spine": (0.34 * lunge + 0.10, 0.10 * lunge, -0.22 * lunge),
            "mixamorig:Spine1": (0.20 * lunge, 0.08 * lunge, -0.20 * lunge),
            "mixamorig:Spine2": (0.12 * lunge, 0.0, -0.18 * lunge),
            "mixamorig:Head": (-0.24 * lunge, 0, 0.22 * lunge),
            "mixamorig:LeftArm": (-0.62 * lunge - 0.15, 0.18, -0.25 * lunge),
            "mixamorig:RightArm": (0.32 * lunge - 0.15, -0.28, 0.22 * lunge),
            "mixamorig:LeftForeArm": (-0.78, 0, -0.20),
            "mixamorig:RightForeArm": (-0.68, 0, 0.20),
            "mixamorig:LeftUpLeg": (0.58 * lunge - 0.22, -0.14, 0),
            "mixamorig:LeftLeg": (1.18 * lunge + 0.32, 0, 0),
            "mixamorig:RightUpLeg": (-1.18 * lunge - 0.20, 0.12, 0),
            "mixamorig:RightLeg": (0.16 * lunge + 0.36 * (1 - lunge), 0, 0),
        }, (0.0, -0.24 * lunge, -0.32 * lunge - 0.03))
    bake_curve_clip("Tackle", 18, 2, eval_tackle)

    # 8. HEADER (Explosive aerial jump load -> deep mid-air chest & neck arch-back -> unmistakable jackknife forehead power snap -> cushioned landing)
    def eval_header(t):
        coil = bell(t, 0.14, 0.11)
        arch = bell(t, 0.38, 0.15)
        snap = bell(t, 0.62, 0.16)
        land = smooth01((t - 0.80) / 0.20)
        air = math.sin(max(0.0, min(1.0, (t - 0.14) / 0.70)) * math.pi) if 0.14 < t < 0.84 else 0.0
        sp_pitch = 0.26 * coil - 0.38 * arch + 0.44 * snap + 0.12 * land
        return ({
            "mixamorig:Hips": (0.10 * coil - 0.12 * arch + 0.14 * snap, 0, 0),
            "mixamorig:Spine": (sp_pitch * 0.50, 0, 0),
            "mixamorig:Spine1": (sp_pitch * 0.62, 0, 0),
            "mixamorig:Spine2": (sp_pitch * 0.75, 0, 0),
            "mixamorig:Neck": (-0.28 * arch + 0.36 * snap, 0, 0),
            "mixamorig:Head": (-0.38 * arch + 0.52 * snap, 0, 0),
            "mixamorig:LeftShoulder": (0, -0.10 * air, 0),
            "mixamorig:RightShoulder": (0, 0.10 * air, 0),
            "mixamorig:LeftArm": (-0.52 * arch + 0.36 * snap - 0.12, -0.32 * air + 0.42, -0.10 * arch),
            "mixamorig:RightArm": (-0.52 * arch + 0.36 * snap - 0.12, 0.32 * air - 0.42, 0.10 * arch),
            "mixamorig:LeftForeArm": (-0.96 - 0.20 * arch, 0, -0.18),
            "mixamorig:RightForeArm": (-0.96 - 0.20 * arch, 0, 0.18),
            "mixamorig:LeftUpLeg": (-0.62 * coil + 0.34 * arch - 0.16 * snap - 0.24 * land, -0.11, 0),
            "mixamorig:RightUpLeg": (-0.62 * coil + 0.26 * arch - 0.22 * snap - 0.24 * land, 0.11, 0),
            "mixamorig:LeftLeg": (1.14 * coil + 0.92 * air + 0.32, 0, 0),
            "mixamorig:RightLeg": (1.14 * coil + 0.72 * air + 0.32, 0, 0),
        }, (0.0, -0.10 * snap + 0.05 * arch, -0.18 * coil + 0.38 * air - 0.06 * land))
    bake_curve_clip("Header", 22, 2, eval_header)

    # 9. CALL FOR BALL & 10. CELEBRATE (Expressive running stride + torso twist + overhead waves / double-arm goal triumph!)
    def eval_call_for_ball(t):
        ph = t * 2.0 * math.pi
        s1, c1 = math.sin(ph), math.cos(ph)
        return ({
            "mixamorig:Spine": (0.10, 0, -0.14 + s1 * 0.10),
            "mixamorig:Spine1": (0.06, 0, -0.16 + s1 * 0.12),
            "mixamorig:Spine2": (0.04, 0, -0.18 + s1 * 0.12),
            "mixamorig:Head": (-0.12, 0, 0.22),
            "mixamorig:RightShoulder": (0, 0.14, 0),
            "mixamorig:RightArm": (-0.22, 1.54 + s1 * 0.24, 0),
            "mixamorig:RightForeArm": (-0.28 - s1 * 0.22, 0, 0),
            "mixamorig:LeftArm": (-0.25 + s1 * 0.55, 0.48, 0),
            "mixamorig:LeftForeArm": (-0.95, 0, -0.18),
            "mixamorig:LeftUpLeg": (-0.60 * max(0, s1) + 0.34 * max(0, -s1) - 0.10, -0.06, 0),
            "mixamorig:RightUpLeg": (-0.60 * max(0, -s1) + 0.34 * max(0, s1) - 0.10, 0.06, 0),
            "mixamorig:LeftLeg": (0.42 + 0.62 * max(0, -c1), 0, 0),
            "mixamorig:RightLeg": (0.42 + 0.62 * max(0, c1), 0, 0),
        }, (0.0, 0.0, 0.04 * abs(s1) - 0.02))
    bake_curve_clip("CallForBall", 20, 2, eval_call_for_ball)

    def eval_celebrate(t):
        ph = t * 2.0 * math.pi
        s1, c1 = math.sin(ph), math.cos(ph)
        pump = math.sin(ph * 2.0) * 0.22
        return ({
            "mixamorig:Spine": (-0.08, s1 * 0.08, s1 * 0.16),
            "mixamorig:Spine1": (-0.08, 0, s1 * 0.18),
            "mixamorig:Spine2": (-0.06, 0, s1 * 0.18),
            "mixamorig:Head": (-0.22, 0, -s1 * 0.12),
            "mixamorig:LeftShoulder": (0, -0.16, 0),
            "mixamorig:RightShoulder": (0, 0.16, 0),
            "mixamorig:LeftArm": (-0.24, -1.52 - pump, 0),
            "mixamorig:RightArm": (-0.24, 1.52 + pump, 0),
            "mixamorig:LeftForeArm": (-0.42 - pump * 0.5, 0, 0),
            "mixamorig:RightForeArm": (-0.42 - pump * 0.5, 0, 0),
            "mixamorig:LeftUpLeg": (-0.64 * max(0, s1) + 0.36 * max(0, -s1) - 0.10, -0.08, 0),
            "mixamorig:RightUpLeg": (-0.64 * max(0, -s1) + 0.36 * max(0, s1) - 0.10, 0.08, 0),
            "mixamorig:LeftLeg": (0.44 + 0.68 * max(0, -c1), 0, 0),
            "mixamorig:RightLeg": (0.44 + 0.68 * max(0, c1), 0, 0),
        }, (0.0, 0.0, 0.06 * abs(s1) - 0.01))
    bake_curve_clip("Celebrate", 24, 2, eval_celebrate)

    # =========================================================================
    # FLUID, GROUNDED, DENSE-SAMPLED 30-FPS GOALKEEPER SUITE (ZERO POGO-JUMPING!)
    # =========================================================================

    # 11. KEEPER READY (Smooth grounded athletic goalkeeper stance: soft weight transfer, breathing chest, active gloves & head scan)
    def eval_keeper_ready(t):
        ph = t * 2.0 * math.pi
        sway = math.sin(ph)
        breathe = math.sin(ph * 2.0)
        crouch = 0.028 * breathe
        return ({
            "mixamorig:Hips": (0.06, sway * 0.04, 0),
            "mixamorig:Spine": (0.20 + crouch * 0.4, sway * 0.05, -sway * 0.06),
            "mixamorig:Spine1": (0.14 + crouch * 0.5, 0, -sway * 0.06),
            "mixamorig:Spine2": (0.08, 0, -sway * 0.05),
            "mixamorig:Neck": (-0.14, 0, sway * 0.08),
            "mixamorig:Head": (-0.22, 0, sway * 0.12),
            "mixamorig:LeftShoulder": (0, 0.04, 0),
            "mixamorig:RightShoulder": (0, -0.04, 0),
            "mixamorig:LeftArm": (-0.48 + breathe * 0.05, 0.30, -0.10),
            "mixamorig:RightArm": (-0.48 + breathe * 0.05, -0.30, 0.10),
            "mixamorig:LeftForeArm": (-0.98 - breathe * 0.07, 0, -0.26),
            "mixamorig:RightForeArm": (-0.98 - breathe * 0.07, 0, 0.26),
            "mixamorig:LeftUpLeg": (-0.50 - crouch - max(0, sway) * 0.06, -0.20, 0),
            "mixamorig:RightUpLeg": (-0.50 - crouch - max(0, -sway) * 0.06, 0.20, 0),
            "mixamorig:LeftLeg": (0.92 + crouch * 1.6 + max(0, sway) * 0.08, 0, 0),
            "mixamorig:RightLeg": (0.92 + crouch * 1.6 + max(0, -sway) * 0.08, 0, 0),
        }, (sway * 0.055, 0.0, -0.15 - crouch * 0.8))
    bake_curve_clip("KeeperReady", 36, 2, eval_keeper_ready)

    # 12. KEEPER SHUFFLE (Smooth grounded lateral goal-mouth side-step footwork — square chest, coiled hips, ready gloves!)
    def eval_keeper_shuffle(t):
        ph = t * 2.0 * math.pi
        s1 = math.sin(ph)
        lift_l = max(0.0, s1)
        lift_r = max(0.0, -s1)
        return ({
            "mixamorig:Hips": (0.06, s1 * 0.06, 0),
            "mixamorig:Spine": (0.22, s1 * 0.05, -s1 * 0.05),
            "mixamorig:Spine1": (0.14, 0, -s1 * 0.05),
            "mixamorig:Spine2": (0.08, 0, 0),
            "mixamorig:Head": (-0.26, 0, s1 * 0.06),
            "mixamorig:LeftArm": (-0.52 - lift_r * 0.12, 0.26 - lift_l * 0.14, -0.12),
            "mixamorig:RightArm": (-0.52 - lift_l * 0.12, -0.26 + lift_r * 0.14, 0.12),
            "mixamorig:LeftForeArm": (-1.02, 0, -0.24),
            "mixamorig:RightForeArm": (-1.02, 0, 0.24),
            "mixamorig:LeftUpLeg": (-0.52 - lift_l * 0.22, -0.22 - lift_l * 0.14, 0),
            "mixamorig:RightUpLeg": (-0.52 - lift_r * 0.22, 0.22 + lift_r * 0.14, 0),
            "mixamorig:LeftLeg": (0.94 + lift_l * 0.28, 0, 0),
            "mixamorig:RightLeg": (0.94 + lift_r * 0.28, 0, 0),
        }, (s1 * 0.09, 0.0, -0.16 + abs(s1) * 0.04))
    bake_curve_clip("KeeperShuffle", 24, 2, eval_keeper_shuffle)

    # 13 & 14. FLUID GK HIGH / MID-AIR FLYING TOP-CORNER DIVES (DiveLeft / DiveRight)
    # Note: In set_world_pose_frame, child bones INHERIT Hips' roll via parent_delta!
    # So Hips carries the main lateral tilt (~1.05 rad = 60 deg upward-and-outward), Spine adds only a graceful +0.08 rad C-arc per bone,
    # legs trail cleanly in line behind the hips (zero upside-down flip!), and BOTH arms extend overhead (-1.92 / +1.92) together toward the top corner!
    for act_name, sgn in [("DiveLeft", 1.0), ("DiveRight", -1.0)]:
        def make_eval_dive_high(s_dir):
            def eval_dive(t):
                coil = bell(t, 0.13, 0.11)
                flight = bell(t, 0.44, 0.20)
                land = bell(t, 0.70, 0.15)
                recov = smooth01((t - 0.76) / 0.24)

                hip_roll = s_dir * (0.20 * coil + 1.04 * flight + 1.22 * land) * (1.0 - recov)
                sp_arc = s_dir * (0.05 * coil + 0.10 * flight - 0.03 * land) * (1.0 - recov)
                reach = smooth01((t - 0.10) / 0.28) * (1.0 - smooth01((t - 0.64) / 0.22))

                # Both arms extend overhead together along the diving body axis toward the upper corner!
                l_arm_y = (0.30 * (1 - reach) + (-1.94 if s_dir > 0 else -1.76) * reach) * (1 - recov) + 0.30 * recov
                r_arm_y = (-0.30 * (1 - reach) + (1.76 if s_dir > 0 else 1.94) * reach) * (1 - recov) - 0.30 * recov
                el_bend = -0.95 * (1 - reach) - 0.10 * reach - 0.75 * land * (1 - reach)

                lat_x = s_dir * (0.18 * coil + 1.02 * flight + 0.86 * land) * (1.0 - recov)
                hip_z = -0.22 * coil + 0.32 * flight - 0.42 * land - 0.15 * recov
                top_leg_tuck = -0.36 * flight if s_dir > 0 else -0.14 * flight
                bot_leg_tuck = -0.14 * flight if s_dir > 0 else -0.36 * flight

                return ({
                    "mixamorig:Hips": (0.06 * (1 - flight), hip_roll, -s_dir * 0.10 * flight),
                    "mixamorig:Spine": (0.16 * coil - 0.06 * flight + 0.18 * recov, sp_arc, 0),
                    "mixamorig:Spine1": (0.10 * coil - 0.05 * flight + 0.12 * recov, sp_arc, 0),
                    "mixamorig:Spine2": (-0.04 * flight + 0.06 * recov, sp_arc, 0),
                    "mixamorig:Head": (-0.24 - 0.16 * flight, -s_dir * 0.10 * flight, -s_dir * 0.22 * flight),
                    "mixamorig:LeftShoulder": (0, -0.16 * reach, 0),
                    "mixamorig:RightShoulder": (0, 0.16 * reach, 0),
                    "mixamorig:LeftArm": (-0.38 * (1 - reach) - 0.20 * reach, l_arm_y, 0),
                    "mixamorig:RightArm": (-0.38 * (1 - reach) - 0.20 * reach, r_arm_y, 0),
                    "mixamorig:LeftForeArm": (el_bend, 0, -0.16 * (1 - reach)),
                    "mixamorig:RightForeArm": (el_bend, 0, 0.16 * (1 - reach)),
                    "mixamorig:LeftUpLeg": (-0.56 * coil + top_leg_tuck - 0.54 * land - 0.48 * recov, -0.16 * (1 - flight) - 0.08 * flight, 0),
                    "mixamorig:RightUpLeg": (-0.56 * coil + bot_leg_tuck - 0.54 * land - 0.48 * recov, 0.16 * (1 - flight) + 0.08 * flight, 0),
                    "mixamorig:LeftLeg": (1.02 * coil + (0.48 if s_dir > 0 else 0.18) * flight + 0.92 * land + 0.88 * recov, 0, 0),
                    "mixamorig:RightLeg": (1.02 * coil + (0.18 if s_dir > 0 else 0.48) * flight + 0.92 * land + 0.88 * recov, 0, 0),
                }, (lat_x, -0.06 * flight, hip_z))
            return eval_dive
        bake_curve_clip(act_name, 32, 2, make_eval_dive_high(sgn))

    # 15 & 16. FLUID GK LOW GRASS-SKIMMING DIVES (KeeperDiveLowLeft / KeeperDiveLowRight: horizontal 84-deg body skim right along the turf!)
    for low_name, sgn in [("KeeperDiveLowLeft", 1.0), ("KeeperDiveLowRight", -1.0)]:
        def make_eval_dive_low(s_dir):
            def eval_low(t):
                coil = bell(t, 0.12, 0.10)
                skim = bell(t, 0.42, 0.20)
                land = bell(t, 0.68, 0.16)
                recov = smooth01((t - 0.76) / 0.24)

                # Hips roll 84 deg (1.46 rad) flat along the grass; child Spine & Legs inherit this cleanly without over-rolling!
                hip_roll = s_dir * (0.42 * coil + 1.46 * skim + 1.32 * land) * (1.0 - recov)
                sp_arc = s_dir * (0.04 * coil + 0.05 * skim) * (1.0 - recov)
                reach = smooth01((t - 0.08) / 0.26) * (1.0 - smooth01((t - 0.64) / 0.22))

                # Bottom arm shoots flat along the grass (-1.92/+1.92 overhead in local torso space = horizontal along turf!); top hand reaches right beside it!
                l_arm_y = (0.35 * (1 - reach) + (-1.92 if s_dir > 0 else -1.55) * reach) * (1 - recov) + 0.30 * recov
                r_arm_y = (-0.35 * (1 - reach) + (1.55 if s_dir > 0 else 1.92) * reach) * (1 - recov) - 0.30 * recov
                l_el = -0.90 * (1 - reach) - (0.08 if s_dir > 0 else 0.36) * reach
                r_el = -0.90 * (1 - reach) - (0.36 if s_dir > 0 else 0.08) * reach

                lat_x = s_dir * (0.28 * coil + 1.12 * skim + 0.94 * land) * (1.0 - recov)
                hip_z = -0.34 * coil - 0.62 * skim - 0.60 * land - 0.15 * recov

                return ({
                    "mixamorig:Hips": (0.10 * (1 - recov), hip_roll, -s_dir * 0.08 * skim),
                    "mixamorig:Spine": (0.20 * coil + 0.08 * skim + 0.20 * recov, sp_arc, 0),
                    "mixamorig:Spine1": (0.12 * coil + 0.06 * skim + 0.14 * recov, sp_arc, 0),
                    "mixamorig:Spine2": (0.06 * recov, sp_arc, 0),
                    "mixamorig:Head": (-0.26, -s_dir * 0.18 * skim, -s_dir * 0.24 * skim),
                    "mixamorig:LeftArm": (-0.50 * (1 - reach) - 0.24 * reach, l_arm_y, 0),
                    "mixamorig:RightArm": (-0.50 * (1 - reach) - 0.24 * reach, r_arm_y, 0),
                    "mixamorig:LeftForeArm": (l_el, 0, -0.14 * (1 - reach)),
                    "mixamorig:RightForeArm": (r_el, 0, 0.14 * (1 - reach)),
                    "mixamorig:LeftUpLeg": (-0.70 * coil - 0.22 * skim - 0.56 * land - 0.50 * recov, -0.18 * (1 - skim) - 0.06 * skim, 0),
                    "mixamorig:RightUpLeg": (-0.70 * coil - 0.22 * skim - 0.56 * land - 0.50 * recov, 0.18 * (1 - skim) + 0.06 * skim, 0),
                    "mixamorig:LeftLeg": (1.24 * coil + 0.36 * skim + 0.98 * land + 0.90 * recov, 0, 0),
                    "mixamorig:RightLeg": (1.24 * coil + 0.36 * skim + 0.98 * land + 0.90 * recov, 0, 0),
                }, (lat_x, -0.10 * skim, hip_z))
            return eval_low
        bake_curve_clip(low_name, 28, 2, make_eval_dive_low(sgn))

    # 17. KEEPER SAVE LOW CENTER (Fast K-block knee drop, low two-hand ground scoop & tight chest smother for central ground shots!)
    def eval_gk_save_low_center(t):
        drop = bell(t, 0.36, 0.18)
        cradle = bell(t, 0.66, 0.18)
        recov = smooth01((t - 0.78) / 0.22)
        return ({
            "mixamorig:Hips": (0.18 * drop + 0.12 * cradle, 0, 0),
            "mixamorig:Spine": (0.46 * drop + 0.34 * cradle + 0.20 * recov, 0, 0),
            "mixamorig:Spine1": (0.34 * drop + 0.24 * cradle + 0.14 * recov, 0, 0),
            "mixamorig:Spine2": (0.20 * drop + 0.16 * cradle + 0.08 * recov, 0, 0),
            "mixamorig:Head": (-0.34 * drop - 0.12 * cradle - 0.22 * recov, 0, 0),
            "mixamorig:LeftArm": (-0.88 * drop - 0.68 * cradle - 0.48 * recov, 0.64 * drop + 0.46 * cradle + 0.30 * recov, -0.16),
            "mixamorig:RightArm": (-0.88 * drop - 0.68 * cradle - 0.48 * recov, -0.64 * drop - 0.46 * cradle - 0.30 * recov, 0.16),
            "mixamorig:LeftForeArm": (-0.24 * drop - 1.24 * cradle - 0.98 * recov, 0, -0.28 * (cradle + recov)),
            "mixamorig:RightForeArm": (-0.24 * drop - 1.24 * cradle - 0.98 * recov, 0, 0.28 * (cradle + recov)),
            "mixamorig:LeftUpLeg": (-0.96 * drop - 0.78 * cradle - 0.50 * recov, -0.20, 0),
            "mixamorig:LeftLeg": (1.46 * drop + 1.32 * cradle + 0.92 * recov, 0, 0),
            "mixamorig:RightUpLeg": (-0.26 * drop - 0.32 * cradle - 0.50 * recov, 0.22, -0.18 * (drop + cradle)),
            "mixamorig:RightLeg": (1.48 * drop + 1.38 * cradle + 0.92 * recov, 0, 0),
        }, (0.0, -0.12 * drop, -0.46 * drop - 0.38 * cradle - 0.15 * recov))
    bake_curve_clip("KeeperSaveLowCenter", 24, 2, eval_gk_save_low_center)

    # 18. KEEPER CATCH CHEST (Athletic hop & W-hand chest basket catch + secure cradle for waist/chest/face-height shots!)
    def eval_gk_catch_chest(t):
        prep = bell(t, 0.15, 0.11)
        catch = bell(t, 0.44, 0.18)
        secure = bell(t, 0.74, 0.18)
        settle = smooth01((t - 0.82) / 0.18)
        return ({
            "mixamorig:Spine": (0.22 * prep + 0.08 * catch + 0.28 * secure + 0.20 * settle, 0, 0),
            "mixamorig:Spine1": (0.14 * prep + 0.06 * catch + 0.20 * secure + 0.14 * settle, 0, 0),
            "mixamorig:Spine2": (0.08 * prep + 0.14 * secure + 0.08 * settle, 0, 0),
            "mixamorig:Head": (-0.22 * prep - 0.16 * catch + 0.08 * secure - 0.22 * settle, 0, 0),
            "mixamorig:LeftArm": (-0.52 * prep - 0.86 * catch - 0.66 * secure - 0.48 * settle, 0.30 * prep + 0.42 * (catch + secure) + 0.30 * settle, -0.24 * (catch + secure)),
            "mixamorig:RightArm": (-0.52 * prep - 0.86 * catch - 0.66 * secure - 0.48 * settle, -0.30 * prep - 0.42 * (catch + secure) - 0.30 * settle, 0.24 * (catch + secure)),
            "mixamorig:LeftForeArm": (-0.98 * prep - 0.72 * catch - 1.28 * secure - 0.98 * settle, 0, -0.32 * (catch + secure)),
            "mixamorig:RightForeArm": (-0.98 * prep - 0.72 * catch - 1.28 * secure - 0.98 * settle, 0, 0.32 * (catch + secure)),
            "mixamorig:LeftUpLeg": (-0.58 * prep - 0.36 * catch - 0.56 * secure - 0.50 * settle, -0.18, 0),
            "mixamorig:RightUpLeg": (-0.58 * prep - 0.44 * catch - 0.56 * secure - 0.50 * settle, 0.18, 0),
            "mixamorig:LeftLeg": (1.04 * prep + 0.68 * catch + 1.02 * secure + 0.92 * settle, 0, 0),
            "mixamorig:RightLeg": (1.04 * prep + 0.82 * catch + 1.02 * secure + 0.92 * settle, 0, 0),
        }, (0.0, 0.05 * catch, -0.18 * prep + 0.10 * catch - 0.18 * secure - 0.15 * settle))
    bake_curve_clip("KeeperCatchChest", 22, 2, eval_gk_catch_chest)

    # 19. FLUID GK HIGH CROSSBAR LEAP ("KeeperJumpHigh": 30 frames, vertical two-handed high catch / tip-over with protective knee!)
    def eval_gk_jump_high(t):
        coil = bell(t, 0.14, 0.11)
        soar = bell(t, 0.46, 0.20)
        clutch = bell(t, 0.72, 0.16)
        settle = smooth01((t - 0.80) / 0.20)
        reach = soar
        return ({
            "mixamorig:Spine": (0.24 * coil - 0.12 * soar + 0.16 * clutch + 0.20 * settle, 0, 0),
            "mixamorig:Spine1": (0.16 * coil - 0.10 * soar + 0.12 * clutch + 0.14 * settle, 0, 0),
            "mixamorig:Spine2": (0.08 * coil - 0.08 * soar + 0.08 * clutch, 0, 0),
            "mixamorig:Head": (-0.18 * coil - 0.28 * soar + 0.10 * clutch - 0.20 * settle, 0, 0),
            "mixamorig:LeftShoulder": (0, -0.18 * reach, 0),
            "mixamorig:RightShoulder": (0, 0.18 * reach, 0),
            "mixamorig:LeftArm": (0.26 * coil - 0.20 * soar - 0.68 * clutch - 0.48 * settle, 0.45 * coil - 1.82 * soar + 0.22 * clutch + 0.30 * settle, 0),
            "mixamorig:RightArm": (0.26 * coil - 0.20 * soar - 0.68 * clutch - 0.48 * settle, -0.45 * coil + 1.82 * soar - 0.22 * clutch - 0.30 * settle, 0),
            "mixamorig:LeftForeArm": (-0.75 * coil - 0.14 * soar - 1.15 * clutch - 0.95 * settle, 0, -0.28 * (clutch + settle)),
            "mixamorig:RightForeArm": (-0.75 * coil - 0.14 * soar - 1.15 * clutch - 0.95 * settle, 0, 0.28 * (clutch + settle)),
            "mixamorig:LeftUpLeg": (-0.60 * coil + 0.12 * soar - 0.32 * clutch - 0.48 * settle, -0.14, 0),
            "mixamorig:LeftLeg": (1.12 * coil + 0.24 * soar + 0.56 * clutch + 0.88 * settle, 0, 0),
            "mixamorig:RightUpLeg": (-0.60 * coil - 0.96 * soar - 0.46 * clutch - 0.48 * settle, 0.14, 0),
            "mixamorig:RightLeg": (1.12 * coil + 1.30 * soar + 0.74 * clutch + 0.88 * settle, 0, 0),
        }, (0.0, -0.04 * soar, -0.20 * coil + 0.42 * soar + 0.10 * clutch - 0.15 * settle))
    bake_curve_clip("KeeperJumpHigh", 30, 2, eval_gk_jump_high)

    # 20. KEEPER PUNT (Shooting the ball away from hands: two-hand hold -> left-hand ball drop -> leaned-back booming volley punt!)
    def eval_gk_punt(t):
        hold = 1.0 - smooth01(t / 0.30)
        wind = bell(t, 0.34, 0.14)
        punt = bell(t, 0.58, 0.16)
        recov = smooth01((t - 0.76) / 0.24)
        twist = 0.38 * wind - 0.48 * punt
        return ({
            "mixamorig:Hips": (-0.12 * punt, -0.20 * punt, twist * 0.65),
            "mixamorig:Spine": (0.14 * hold + 0.12 * wind - 0.14 * punt + 0.18 * recov, -0.18 * punt, twist * 0.80),
            "mixamorig:Spine1": (0.10 * hold + 0.08 * wind - 0.10 * punt + 0.12 * recov, -0.14 * punt, twist * 1.00),
            "mixamorig:Spine2": (0.06 * hold - 0.08 * punt + 0.06 * recov, -0.08 * punt, twist * 1.10),
            "mixamorig:Head": (0.20 * (hold + wind) - 0.14 * punt - 0.18 * recov, 0.10 * punt, -twist * 0.55),
            "mixamorig:LeftArm": (-0.72 * hold - 0.82 * wind - 0.38 * punt - 0.48 * recov, 0.48 * hold + 0.38 * wind + 0.08 * punt + 0.30 * recov, -0.18),
            "mixamorig:RightArm": (-0.70 * hold + 0.46 * wind - 0.56 * punt - 0.48 * recov, -0.48 * hold - 0.42 * (wind + punt) - 0.30 * recov, 0.18),
            "mixamorig:LeftForeArm": (-0.84 * hold - 0.36 * wind - 0.64 * punt - 0.96 * recov, 0, -0.22),
            "mixamorig:RightForeArm": (-0.84 * hold - 0.68 * (wind + punt) - 0.96 * recov, 0, 0.22),
            "mixamorig:LeftUpLeg": (-0.34 * hold - 0.48 * wind + 0.24 * punt - 0.48 * recov, -0.14, 0),
            "mixamorig:LeftLeg": (0.62 * hold + 0.58 * wind + 0.22 * punt + 0.88 * recov, 0, 0),
            "mixamorig:RightUpLeg": (-0.34 * hold + 0.92 * wind - 1.34 * punt - 0.48 * recov, 0.12 * wind - 0.10 * punt, -0.18 * punt),
            "mixamorig:RightLeg": (0.62 * hold + 1.44 * wind + 0.08 * punt + 0.88 * recov, 0, 0),
        }, (0.0, -0.14 * punt, -0.10 * hold - 0.08 * wind + 0.10 * punt - 0.15 * recov))
    bake_curve_clip("KeeperPunt", 26, 2, eval_gk_punt)

    # 21. KEEPER GOAL KICK (Making a placed start kick: dynamic approach stride -> deep plant beside ball -> booming high aerial launch!)
    def eval_gk_goalkick(t):
        stride = bell(t, 0.16, 0.11)
        plant = bell(t, 0.36, 0.14)
        boom = bell(t, 0.58, 0.16)
        recov = smooth01((t - 0.76) / 0.24)
        twist = 0.44 * plant - 0.54 * boom
        return ({
            "mixamorig:Hips": (0.08 * stride - 0.12 * boom, -0.22 * boom, twist * 0.68),
            "mixamorig:Spine": (0.18 * (stride + plant) - 0.14 * boom + 0.16 * recov, -0.20 * boom, twist * 0.82),
            "mixamorig:Spine1": (0.12 * (stride + plant) - 0.10 * boom + 0.10 * recov, -0.14 * boom, twist * 1.02),
            "mixamorig:Spine2": (0.08 * plant - 0.08 * boom + 0.06 * recov, -0.08 * boom, twist * 1.15),
            "mixamorig:Head": (0.24 * plant - 0.16 * boom - 0.16 * recov, 0.10 * boom, -twist * 0.55),
            "mixamorig:LeftArm": (0.32 * stride - 0.82 * plant + 0.32 * boom - 0.45 * recov, 0.55 * stride - 0.12 * plant + 0.32 * boom + 0.30 * recov, -0.24 * plant),
            "mixamorig:RightArm": (-0.42 * stride + 0.54 * plant - 0.68 * boom - 0.45 * recov, -0.45, 0.22),
            "mixamorig:LeftForeArm": (-0.55 * stride - 0.78 * plant - 0.62 * boom - 0.92 * recov, 0, -0.20),
            "mixamorig:RightForeArm": (-0.72 - 0.28 * boom, 0, 0.20),
            "mixamorig:LeftUpLeg": (0.36 * stride - 0.56 * plant + 0.28 * boom - 0.46 * recov, -0.16, 0),
            "mixamorig:LeftLeg": (0.74 * stride + 0.64 * plant + 0.20 * boom + 0.86 * recov, 0, 0),
            "mixamorig:RightUpLeg": (-0.54 * stride + 1.04 * plant - 1.38 * boom - 0.46 * recov, 0.14 * plant - 0.12 * boom, -0.22 * boom),
            "mixamorig:RightLeg": (0.86 * stride + 1.50 * plant + 0.06 * boom + 0.86 * recov, 0, 0),
        }, (0.0, 0.18 * stride - 0.12 * boom, -0.10 * plant + 0.09 * boom - 0.14 * recov))
    bake_curve_clip("KeeperGoalKick", 28, 2, eval_gk_goalkick)

    # =========================================================================
    # SET-PIECE, REFEREE OFFICIATING & PLAYER RITUAL ANIMATION SUITE
    # =========================================================================

    # 22. REF POINT FOUL (Left hand brings whistle to mouth -> authoritative right-arm straight horizontal direction signal!)
    def eval_ref_point_foul(t):
        whis = bell(t, 0.16, 0.13)
        point = smooth01((t - 0.10) / 0.20) * (1.0 - smooth01((t - 0.86) / 0.14))
        return ({
            "mixamorig:Hips": (0.04 * point, 0, -0.18 * point),
            "mixamorig:Spine": (0.08 * point, 0, -0.16 * point),
            "mixamorig:Spine1": (0.06 * point, 0, -0.14 * point),
            "mixamorig:Head": (0.06 * whis - 0.08 * point, 0, 0.24 * point),
            "mixamorig:LeftArm": (-0.98 * whis - 0.18 * (1 - whis), 0.44 * whis + 0.78 * (1 - whis), -0.34 * whis),
            "mixamorig:LeftForeArm": (-1.48 * whis - 0.22 * (1 - whis), 0, -0.42 * whis),
            "mixamorig:RightShoulder": (0, -0.06 * point, 0.12 * point),
            "mixamorig:RightArm": (-1.46 * point, -0.82 * (1 - point) - 0.62 * point, 0.08 * point),
            "mixamorig:RightForeArm": (-0.10 * point - 0.18 * (1 - point), 0, 0),
            "mixamorig:LeftUpLeg": (-0.28 * point - 0.06, -0.12, 0),
            "mixamorig:LeftLeg": (0.42 * point + 0.12, 0, 0),
            "mixamorig:RightUpLeg": (0.18 * point - 0.06, 0.12, 0),
            "mixamorig:RightLeg": (0.16, 0, 0),
        }, (0.0, -0.08 * point, -0.04 * point))
    bake_curve_clip("RefPointFoul", 26, 2, eval_ref_point_foul)

    # 23. REF SHOW CARD (Reaches into left-chest pocket -> brandishes 3D Yellow/Red Card high overhead!)
    def eval_ref_show_card(t):
        pocket = bell(t, 0.16, 0.11)
        up = smooth01((t - 0.24) / 0.18) * (1.0 - smooth01((t - 0.88) / 0.12))
        return ({
            "mixamorig:Spine": (0.10 * pocket - 0.07 * up, 0, 0.14 * pocket - 0.08 * up),
            "mixamorig:Spine1": (0.08 * pocket - 0.06 * up, 0, 0.16 * pocket - 0.08 * up),
            "mixamorig:Head": (0.16 * pocket - 0.16 * up, 0, 0.06 * up),
            "mixamorig:LeftArm": (-0.22 * up, 0.78, 0),
            "mixamorig:LeftForeArm": (-0.34, 0, -0.10),
            "mixamorig:RightShoulder": (0, 0.22 * up, 0),
            "mixamorig:RightArm": (-0.82 * pocket - 0.22 * up, -0.58 * pocket - 0.82 * (1 - pocket - up) + 1.88 * up, 0.54 * pocket),
            "mixamorig:RightForeArm": (-1.30 * pocket - 0.08 * up - 0.16 * (1 - pocket - up), 0, 0.36 * pocket),
            "mixamorig:LeftUpLeg": (-0.12, -0.10, 0),
            "mixamorig:RightUpLeg": (-0.08, 0.10, 0),
            "mixamorig:LeftLeg": (0.18, 0, 0),
            "mixamorig:RightLeg": (0.16, 0, 0),
        }, (0.0, 0.0, 0.02 * up))
    bake_curve_clip("RefShowCard", 32, 2, eval_ref_show_card)

    # 24. REF SIGNAL INDIRECT / LINESMAN OFFSIDE FLAG VERTICAL (Official FIFA vertical straight-up right-arm / flag signal!)
    def eval_ref_indirect(t):
        whis = bell(t, 0.16, 0.13)
        up = smooth01(t / 0.18) * (1.0 - smooth01((t - 0.88) / 0.12))
        return ({
            "mixamorig:Spine": (-0.05 * up, 0, 0),
            "mixamorig:Spine1": (-0.04 * up, 0, 0),
            "mixamorig:Head": (-0.10 * up, 0, 0),
            "mixamorig:LeftArm": (-0.94 * whis - 0.10 * (1 - whis), 0.45 * whis + 0.80 * (1 - whis), -0.32 * whis),
            "mixamorig:LeftForeArm": (-1.44 * whis - 0.18 * (1 - whis), 0, -0.40 * whis),
            "mixamorig:RightShoulder": (0, 0.20 * up, 0),
            "mixamorig:RightArm": (-0.12 * up, -0.82 * (1 - up) + 1.92 * up, 0),
            "mixamorig:RightForeArm": (-0.06, 0, 0),
            "mixamorig:LeftUpLeg": (-0.08, -0.09, 0),
            "mixamorig:RightUpLeg": (-0.08, 0.09, 0),
            "mixamorig:LeftLeg": (0.14, 0, 0),
            "mixamorig:RightLeg": (0.14, 0, 0),
        }, (0.0, 0.0, 0.0))
    bake_curve_clip("RefSignalIndirect", 28, 2, eval_ref_indirect)

    # 25. LINESMAN FLAG ACROSS (Official Assistant Referee 45-deg forward/directional flag signal for Throw-In & Corner Kick!)
    def eval_linesman_flag(t):
        sig = smooth01(t / 0.18) * (1.0 - smooth01((t - 0.88) / 0.12))
        return ({
            "mixamorig:Spine": (0.04 * sig, 0, -0.10 * sig),
            "mixamorig:Head": (-0.06 * sig, 0, 0.10 * sig),
            "mixamorig:LeftArm": (0.0, 0.82, 0),
            "mixamorig:LeftForeArm": (-0.16, 0, 0),
            "mixamorig:RightShoulder": (0, 0.08 * sig, 0),
            "mixamorig:RightArm": (-1.35 * sig, -0.82 * (1 - sig) - 0.42 * sig, 0),
            "mixamorig:RightForeArm": (-0.06, 0, 0),
            "mixamorig:LeftUpLeg": (-0.08, -0.10, 0),
            "mixamorig:RightUpLeg": (-0.08, 0.10, 0),
            "mixamorig:LeftLeg": (0.14, 0, 0),
            "mixamorig:RightLeg": (0.14, 0, 0),
        }, (0.0, 0.0, 0.0))
    bake_curve_clip("LinesmanFlagAcross", 26, 2, eval_linesman_flag)

    # 26. THROW IN (Authentic two-handed overhead soccer throw-in ritual: arch back with ball behind head -> step & whip forward!)
    def eval_throw_in(t):
        load = smooth01(t / 0.34) * (1.0 - smooth01((t - 0.50) / 0.14))
        hurl = bell(t, 0.62, 0.15)
        recov = smooth01((t - 0.78) / 0.22)
        sp_x = -0.24 * load + 0.34 * hurl + 0.08 * recov
        return ({
            "mixamorig:Hips": (-0.08 * load + 0.12 * hurl, 0, 0),
            "mixamorig:Spine": (sp_x * 0.5, 0, 0),
            "mixamorig:Spine1": (sp_x * 0.6, 0, 0),
            "mixamorig:Spine2": (sp_x * 0.7, 0, 0),
            "mixamorig:Neck": (-0.16 * load + 0.18 * hurl, 0, 0),
            "mixamorig:Head": (-0.22 * load + 0.20 * hurl, 0, 0),
            "mixamorig:LeftShoulder": (0, -0.18 * (load + hurl), 0),
            "mixamorig:RightShoulder": (0, 0.18 * (load + hurl), 0),
            "mixamorig:LeftArm": (0.28 * load - 1.38 * hurl - 0.20 * recov, -1.86 * load - 0.55 * hurl + 0.78 * recov, -0.14 * (load + hurl)),
            "mixamorig:RightArm": (0.28 * load - 1.38 * hurl - 0.20 * recov, 1.86 * load + 0.55 * hurl - 0.78 * recov, 0.14 * (load + hurl)),
            "mixamorig:LeftForeArm": (-1.22 * load - 0.24 * hurl - 0.30 * recov, 0, -0.18),
            "mixamorig:RightForeArm": (-1.22 * load - 0.24 * hurl - 0.30 * recov, 0, 0.18),
            "mixamorig:LeftUpLeg": (-0.16 * load - 0.42 * hurl - 0.18 * recov, -0.10, 0),
            "mixamorig:LeftLeg": (0.28 * load + 0.52 * hurl + 0.24 * recov, 0, 0),
            "mixamorig:RightUpLeg": (0.22 * load + 0.36 * hurl - 0.10 * recov, 0.10, 0),
            "mixamorig:RightLeg": (0.34 * load + 0.44 * hurl + 0.20 * recov, 0, 0),
        }, (0.0, 0.06 * load - 0.14 * hurl, -0.05 * (load + hurl)))
    bake_curve_clip("ThrowIn", 28, 2, eval_throw_in)

    # 27. PLAYER FALL FOUL (108 frames = 3.6s @ 30fps! Player trips, crashes flat onto the grass, and writhes/struggles on the ground for several seconds!)
    def eval_player_fall_foul(t):
        # Phase 1 (0.00..0.13): Clipped ankle trip & forward/sideways crash down onto the turf
        # Phase 2 (0.13..0.80): 2.4+ seconds lying flat on the grass writhing side-to-side, clutching injured shin, kicking free leg & slapping turf!
        # Phase 3 (0.80..1.00): Gingerly rolls onto one knee & hand and pushes back up to standing
        trip = bell(t, 0.08, 0.055)
        down = smooth01((t - 0.10) / 0.09) * (1.0 - smooth01((t - 0.79) / 0.13))
        kneel = bell(t, 0.86, 0.065)
        recov = smooth01((t - 0.88) / 0.12)

        w_ph = t * 2.0 * math.pi
        roll_wave = math.sin(w_ph * 2.35)          # 2.35 full side-to-side writhing body rolls on the grass!
        crunch = 0.5 + 0.5 * math.sin(w_ph * 3.6)  # Abdominal pain spasms curling toward injured knee
        kick_l = 0.5 + 0.5 * math.sin(w_ph * 4.2 + 0.7)  # Free left leg kicking/pedaling against the grass
        head_toss = math.sin(w_ph * 4.8)           # Agonized head tossing side-to-side
        turf_slap = max(0.0, math.sin(w_ph * 2.35 - 0.5))  # Left arm alternately waving/slapping turf in frustration & clutching shin

        hip_pitch = 0.42 * trip - 1.40 * down + 0.28 * kneel
        hip_roll = (0.24 + 0.56 * roll_wave) * down + 0.25 * kneel
        hip_yaw = (0.18 * roll_wave) * down

        return ({
            "mixamorig:Hips": (hip_pitch, hip_roll, hip_yaw),
            "mixamorig:Spine": (0.32 * trip + (0.26 + 0.20 * crunch) * down + 0.36 * kneel + 0.14 * recov, 0.14 * roll_wave * down, 0.10 * roll_wave * down),
            "mixamorig:Spine1": (0.22 * trip + (0.22 + 0.16 * crunch) * down + 0.24 * kneel + 0.10 * recov, 0.10 * roll_wave * down, 0),
            "mixamorig:Spine2": ((0.14 + 0.10 * crunch) * down + 0.12 * kneel, 0, 0),
            "mixamorig:Neck": ((0.16 + 0.12 * crunch) * down, 0, head_toss * 0.16 * down),
            "mixamorig:Head": ((0.18 + 0.16 * crunch) * down - 0.12 * kneel - 0.08 * recov, 0.10 * roll_wave * down, head_toss * 0.34 * down),
            # Note: Spine is reclined at ~-0.85 rad on the grass, so rest-adducted arms ALREADY point toward the drawn-up knees!
            # Left arm alternates between clutching the injured right knee (-0.26) and slapping the turf beside him (+0.24) in frustration!
            "mixamorig:LeftArm": (
                -0.55 * trip + (-0.26 + 0.50 * turf_slap) * down - 0.52 * kneel - 0.16 * recov,
                0.20 * trip + (0.68 - 0.38 * turf_slap) * down + 0.58 * kneel + 0.78 * recov,
                (-0.34 * (1.0 - turf_slap)) * down,
            ),
            # Right arm stays wrapped directly onto the fouled right knee/shin!
            "mixamorig:RightArm": (
                -0.45 * trip - (0.28 + 0.10 * crunch) * down - 0.38 * kneel - 0.16 * recov,
                -0.20 * trip - 0.66 * down - 0.65 * kneel - 0.78 * recov,
                0.36 * down,
            ),
            "mixamorig:LeftForeArm": (-0.42 * trip - (0.52 - 0.34 * turf_slap) * down - 0.38 * kneel - 0.22 * recov, 0, -0.22),
            "mixamorig:RightForeArm": (-0.42 * trip - (0.56 + 0.14 * crunch) * down - 0.52 * kneel - 0.22 * recov, 0, 0.24),
            # Uninjured left leg bicycles/kicks in pain above the grass while injured right knee is pulled tight to chest!
            "mixamorig:LeftUpLeg": (-0.48 * trip - (0.36 + 0.46 * kick_l) * down - 0.72 * kneel - 0.18 * recov, -0.16, 0),
            "mixamorig:LeftLeg": (0.88 * trip + (0.34 + 0.78 * kick_l) * down + 1.12 * kneel + 0.30 * recov, 0, 0),
            "mixamorig:RightUpLeg": (0.38 * trip - (1.18 + 0.16 * crunch) * down - 0.42 * kneel - 0.18 * recov, 0.16, -0.12 * down),
            "mixamorig:RightLeg": (1.16 * trip + (1.82 + 0.14 * crunch) * down + 0.96 * kneel + 0.30 * recov, 0, 0),
        }, (
            (0.22 * roll_wave) * down,
            -0.22 * trip - (0.24 + 0.08 * crunch) * down - 0.08 * kneel,
            -0.16 * trip - 0.78 * down - 0.27 * kneel - 0.04 * recov,
        ))
    bake_curve_clip("PlayerFallFoul", 108, 2, eval_player_fall_foul)

    # 28. PLAYER PROTEST (Offending or offside player pleads to referee with both palms raised & shaking head!)
    def eval_player_protest(t):
        ph = t * 2.0 * math.pi
        plead = math.sin(ph * 2.0)
        shake = math.sin(ph * 2.0 + 0.6)
        return ({
            "mixamorig:Spine": (0.12, 0, shake * 0.06),
            "mixamorig:Spine1": (0.08, 0, shake * 0.08),
            "mixamorig:Head": (-0.12, plead * 0.05, shake * 0.26),
            "mixamorig:LeftArm": (-0.74 - plead * 0.12, 0.40, -0.10),
            "mixamorig:RightArm": (-0.74 - plead * 0.12, -0.40, 0.10),
            "mixamorig:LeftForeArm": (-0.78 + plead * 0.18, 0, 0.20),
            "mixamorig:RightForeArm": (-0.78 + plead * 0.18, 0, -0.20),
            "mixamorig:LeftUpLeg": (-0.14, -0.12, 0),
            "mixamorig:RightUpLeg": (-0.14, 0.12, 0),
            "mixamorig:LeftLeg": (0.26, 0, 0),
            "mixamorig:RightLeg": (0.26, 0, 0),
        }, (0.0, 0.0, -0.03 + abs(plead) * 0.02))
    bake_curve_clip("PlayerProtest", 28, 2, eval_player_protest)

    # 29. WALL GUARD (Defensive Free-Kick Wall Ritual: shoulder-to-shoulder protective stance, hands clasped low guarding groin!)
    def eval_wall_guard(t):
        ph = t * 2.0 * math.pi
        brace = math.sin(ph)
        return ({
            "mixamorig:Spine": (0.14, 0, 0),
            "mixamorig:Spine1": (0.10, 0, 0),
            "mixamorig:Head": (-0.18, 0, brace * 0.04),
            "mixamorig:LeftArm": (-0.34, 0.86, -0.26),
            "mixamorig:RightArm": (-0.34, -0.86, 0.26),
            "mixamorig:LeftForeArm": (-0.42, 0, -0.36),
            "mixamorig:RightForeArm": (-0.42, 0, 0.36),
            "mixamorig:LeftUpLeg": (-0.16, -0.07, 0),
            "mixamorig:RightUpLeg": (-0.16, 0.07, 0),
            "mixamorig:LeftLeg": (0.30, 0, 0),
            "mixamorig:RightLeg": (0.30, 0, 0),
        }, (0.0, 0.0, -0.04 + abs(brace) * 0.025))
    bake_curve_clip("WallGuard", 30, 2, eval_wall_guard)

    dst_arm.animation_data.action = None
    for act in baked_actions:
        track = dst_arm.animation_data.nla_tracks.new()
        track.name = act.name
        strip = track.strips.new(act.name, int(act.frame_range[0]), act)
        strip.name = act.name


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30

    zf = zipfile.ZipFile(ZIP_PATH)
    aux_dir = extract_and_prepare_textures(zf)

    # 1. Load MakeHuman base.obj (including g joint-* helper cube vertex groups for exact CUBE rig pivots!)
    with open(os.path.join(MH_DIR, "base.obj"), "r", encoding="utf-8") as f:
        base_verts_mh, base_uvs, body_faces, group_verts = parse_obj_text(f.read(), only_group="body")

    d_cauc = load_target_deltas("caucasian-male-young.target.gz")
    d_afr = load_target_deltas("african-male-young.target.gz")
    d_asn = load_target_deltas("asian-male-young.target.gz")
    d_old = load_target_deltas("caucasian-male-old.target.gz")
    d_musc = load_target_deltas("universal-male-young-maxmuscle-averageweight.target")

    apply_deltas(base_verts_mh, d_cauc, 0.62)
    apply_deltas(base_verts_mh, d_afr, 0.20)
    apply_deltas(base_verts_mh, d_asn, 0.18)
    apply_deltas(base_verts_mh, d_musc, 0.58)

    body_vert_indices = {vi for f_v, _ in body_faces for vi in f_v}
    ys_mh = [base_verts_mh[i][1] for i in body_vert_indices]
    min_y_mh = min(ys_mh) - 0.12  # 1.2cm sole clearance for cleats
    raw_height_m = (max(ys_mh) - min_y_mh) * 0.1
    height_scale = 1.80 / raw_height_m

    bl_verts = mh_to_blender_coords(base_verts_mh, min_y_mh, height_scale)

    # Compute smooth vertex normals on morphed full body for exact anatomical garment inflation
    tmp_bm = bmesh.new()
    tmp_bv = [tmp_bm.verts.new(v) for v in bl_verts]
    tmp_bm.verts.ensure_lookup_table()
    for fv, _ in body_faces:
        try:
            tmp_bm.faces.new([tmp_bv[i] for i in fv])
        except ValueError:
            pass
    tmp_bm.normal_update()
    body_normals = [v.normal.copy() for v in tmp_bv]
    tmp_bm.free()

    # 2. Load studio Mixamo rig & vertex weights
    rig_json = json.load(open(os.path.join(MH_DIR, "rigs", "rig.mixamo.json")))["bones"]
    weights_raw = json.load(open(os.path.join(MH_DIR, "rigs", "weights.mixamo.json")))["weights"]
    base_weights = {}
    for bname, pairs in weights_raw.items():
        for vi, w in pairs:
            if w > 0.001:
                base_weights.setdefault(vi, {})[bname] = w

    arm_data = bpy.data.armatures.new("SoccerArmatureData")
    arm_obj = bpy.data.objects.new("SoccerArmature", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones

    def endpoint_pos(ep_dict):
        strat = ep_dict.get("strategy")
        if strat == "CUBE":
            cname = ep_dict.get("cube_name")
            cverts = group_verts.get(cname, [])
            if cverts:
                s = Vector((0, 0, 0))
                for idx in cverts:
                    s += bl_verts[idx]
                return s / len(cverts)
        vis = ep_dict.get("vertex_indices", [])
        if vis:
            s = Vector((0, 0, 0))
            for idx in vis:
                s += bl_verts[idx]
            return s / len(vis)
        dp = ep_dict["default_position"]
        return Vector((dp[0], dp[1], dp[2]))

    for bname, bspec in rig_json.items():
        b = eb.new(bname)
        b.head = endpoint_pos(bspec["head"])
        b.tail = endpoint_pos(bspec["tail"])
        if (b.tail - b.head).length < 0.004:
            b.tail = b.head + Vector((0, 0, 0.02))
        b.roll = bspec.get("roll", 0.0)

    for bname, bspec in rig_json.items():
        pname = bspec.get("parent")
        if pname and pname in eb:
            eb[bname].parent = eb[pname]
            eb[bname].use_connect = bspec.get("use_connect", False)

    bpy.ops.object.mode_set(mode='OBJECT')

    # 3. Create Photorealistic PBR Materials
    mat_skin = make_textured_mat(
        "Mat_Skin",
        os.path.join(HUMAN_TEX_DIR, "skin_light_1.jpg"),
        os.path.join(HUMAN_TEX_DIR, "skin_pore_norm.jpg"),
        rough_val=0.52,
    )
    mat_eyes = make_textured_mat(
        "Mat_Eyes",
        os.path.join(HUMAN_TEX_DIR, "eye_brown.png"),
        rough_val=0.04,
    )
    mat_brows = make_textured_mat(
        "Mat_Eyebrows",
        os.path.join(aux_dir, "eyebrow.png"),
        rough_val=0.75,
        alpha_blend=True,
    )
    mat_teeth = make_textured_mat(
        "Mat_Teeth",
        os.path.join(aux_dir, "teeth.png"),
        rough_val=0.25,
    )

    fabric_norm = os.path.join(REPO_ROOT, "public", "assets", "textures", "fabric_norm.jpg")
    mat_jersey = make_textured_mat("Mat_Jersey", normal_path=fabric_norm, rough_val=0.74, base_col=(0.12, 0.36, 0.85))
    mat_shorts = make_textured_mat("Mat_Shorts", normal_path=fabric_norm, rough_val=0.76, base_col=(0.95, 0.96, 0.98))
    mat_socks = make_textured_mat("Mat_Socks", normal_path=fabric_norm, rough_val=0.78, base_col=(0.12, 0.36, 0.85))
    mat_boots = make_textured_mat(
        "Mat_Boots",
        os.path.join(aux_dir, "shoes04_diff.png"),
        os.path.join(aux_dir, "shoes04_norm.png"),
        rough_val=0.30,
        metal_val=0.08,
        base_col=(1.0, 1.0, 1.0),
    )

    # 4. Build Continuous Body Skin Mesh (excluding only feet inside boots z < 0.11 so there are NEVER collar/hem gaps!)
    def is_visible_skin_face(coords):
        avg_z = sum(c.z for c in coords) / len(coords)
        return avg_z >= 0.11

    skin_vert_map = {}
    skin_verts = []
    skin_orig_indices = []
    skin_weights = []
    skin_faces = []
    for fv, fuv in body_faces:
        coords = [bl_verts[i] for i in fv]
        if not is_visible_skin_face(coords):
            continue
        mf = []
        for vi in fv:
            if vi not in skin_vert_map:
                skin_vert_map[vi] = len(skin_verts)
                skin_verts.append(bl_verts[vi])
                skin_orig_indices.append(vi)
                skin_weights.append(dict(base_weights.get(vi, {})))
            mf.append(skin_vert_map[vi])
        skin_faces.append((mf, fuv))

    skin_obj = build_blender_mesh_object(
        "AthleteBodySkin", skin_verts, base_uvs, skin_faces, mat_skin, arm_obj, skin_weights
    )

    # Add 4 Live Facial Morph Targets (Shape Keys) for distinct craniofacial identity + live voice lip-sync!
    sk_basis = skin_obj.shape_key_add(name="Basis", from_mix=False)

    def add_head_morph_key(key_name, target_deltas, strength=1.0):
        sk = skin_obj.shape_key_add(name=key_name, from_mix=False)
        for local_i, orig_vi in enumerate(skin_orig_indices):
            base_co = skin_verts[local_i]
            if base_co.z < 1.46 or orig_vi not in target_deltas:
                sk.data[local_i].co = base_co
                continue
            blend = min(1.0, (base_co.z - 1.46) / 0.08) * strength
            dx, dy, dz = target_deltas[orig_vi]
            delta_bl = Vector((dx * 0.1, -dz * 0.1, dy * 0.1)) * height_scale * blend
            sk.data[local_i].co = base_co + delta_bl

    add_head_morph_key("Face_African", {k: (
        d_afr.get(k, (0, 0, 0))[0] - d_cauc.get(k, (0, 0, 0))[0],
        d_afr.get(k, (0, 0, 0))[1] - d_cauc.get(k, (0, 0, 0))[1],
        d_afr.get(k, (0, 0, 0))[2] - d_cauc.get(k, (0, 0, 0))[2],
    ) for k in set(d_afr) | set(d_cauc)}, strength=0.85)

    add_head_morph_key("Face_Asian", {k: (
        d_asn.get(k, (0, 0, 0))[0] - d_cauc.get(k, (0, 0, 0))[0],
        d_asn.get(k, (0, 0, 0))[1] - d_cauc.get(k, (0, 0, 0))[1],
        d_asn.get(k, (0, 0, 0))[2] - d_cauc.get(k, (0, 0, 0))[2],
    ) for k in set(d_asn) | set(d_cauc)}, strength=0.85)

    add_head_morph_key("Face_Mature", {k: (
        d_old.get(k, (0, 0, 0))[0] - d_cauc.get(k, (0, 0, 0))[0],
        d_old.get(k, (0, 0, 0))[1] - d_cauc.get(k, (0, 0, 0))[1],
        d_old.get(k, (0, 0, 0))[2] - d_cauc.get(k, (0, 0, 0))[2],
    ) for k in set(d_old) | set(d_cauc)}, strength=0.65)

    # Mouth_Open shape key for live TTS voice lip-sync (lower lip & jaw drop smoothly)
    sk_mouth = skin_obj.shape_key_add(name="Mouth_Open", from_mix=False)
    for local_i, base_co in enumerate(skin_verts):
        # Nose tip is around z=1.63, mouth slit ~1.595, chin ~1.535, front face y < -0.07
        if 1.52 < base_co.z < 1.596 and base_co.y < -0.055 and abs(base_co.x) < 0.068:
            jaw_w = max(0.0, 1.0 - abs(base_co.z - 1.572) / 0.048) * max(0.0, (-base_co.y - 0.055) / 0.055)
            sk_mouth.data[local_i].co = base_co + Vector((0.0, 0.004 * jaw_w, -0.015 * jaw_w))
        else:
            sk_mouth.data[local_i].co = base_co

    # 5. Fit Realistic Single-Shell Eyeballs (with clear front irises!), Eyebrows, Teeth, 5 Hairstyles & Cleats
    for name, mhclo_p, obj_p, mat, r_bone in [
        ("AthleteEyes", "eyes/low-poly/low-poly.mhclo", "eyes/low-poly/low-poly.obj", mat_eyes, "mixamorig:Head"),
        ("AthleteEyebrows", "eyebrows/eyebrow005/eyebrow005.mhclo", "eyebrows/eyebrow005/eyebrow005.obj", mat_brows, "mixamorig:Head"),
        ("AthleteTeeth", "teeth/teeth_base/teeth_base.mhclo", "teeth/teeth_base/teeth_base.obj", mat_teeth, "mixamorig:Head"),
    ]:
        av, auv, af, aw = fit_mhclo_accessory(zf, mhclo_p, obj_p, base_verts_mh, min_y_mh, height_scale, base_weights)
        build_blender_mesh_object(name, av, auv, af, mat, arm_obj, aw, rigid_bone=r_bone)

    # Fit Watertight Low-Cut Mapped Leather Soccer Cleats (taper collar smoothly instead of deleting top faces!)
    bv, buv, bf, _ = fit_mhclo_accessory(
        zf, "clothes/shoes04/shoes04.mhclo", "clothes/shoes04/shoes04.obj",
        base_verts_mh, min_y_mh, height_scale, base_weights
    )
    sleek_bv = []
    boot_weights = []
    for co in bv:
        c2 = co.copy()
        if c2.z > 0.102:
            c2.z = 0.102 + (c2.z - 0.102) * 0.22
        sleek_bv.append(c2)
        side = "Left" if c2.x >= 0 else "Right"
        toe_w = max(0.0, min(1.0, (-c2.y - 0.08) / 0.08))
        boot_weights.append({
            f"mixamorig:{side}Foot": 1.0 - toe_w,
            f"mixamorig:{side}ToeBase": toe_w,
        })
    build_blender_mesh_object("AthleteBoots", sleek_bv, buv, bf, mat_boots, arm_obj, boot_weights)

    hair_specs = [
        ("Hair_short", "hair/short02/short02.mhclo", "hair/short02/short02.obj", "hair_short02_diff.png", "hair_short02_norm.png"),
        ("Hair_fade", "hair/short04/short04.mhclo", "hair/short04/short04.obj", "hair_short04_diff.png", None),
        ("Hair_curly", "hair/short01/short01.mhclo", "hair/short01/short01.obj", "hair_short01_diff.png", None),
        ("Hair_afro", "hair/afro01/afro01.mhclo", "hair/afro01/afro01.obj", "hair_afro_diff.png", None),
        ("Hair_long", "hair/long01/long01.mhclo", "hair/long01/long01.obj", "hair_long_diff.png", None),
    ]
    for hname, mhclo_p, obj_p, diff_f, norm_f in hair_specs:
        hmat = make_textured_mat(
            f"Mat_{hname}",
            os.path.join(aux_dir, diff_f),
            os.path.join(aux_dir, norm_f) if norm_f else None,
            rough_val=0.68,
            alpha_blend=True,
        )
        av, auv, af, aw = fit_mhclo_accessory(zf, mhclo_p, obj_p, base_verts_mh, min_y_mh, height_scale, base_weights)
        build_blender_mesh_object(hname, av, auv, af, hmat, arm_obj, aw, rigid_bone="mixamorig:Head")

    # 6. Extract Fitted Anatomical Soccer Jersey, Shorts & High Socks with tailored snapped hems!
    # 6. Extract Fitted Anatomical Soccer Jersey, Shorts & High Socks using bone weights for tailored A-pose sleeves!
    sh_l = arm_obj.data.bones["mixamorig:LeftArm"].head_local.copy()
    el_l = arm_obj.data.bones["mixamorig:LeftForeArm"].head_local.copy()
    arm_len = max(0.15, (el_l - sh_l).length)

    def is_jersey_face_idx(v_indices):
        coords = [bl_verts[i] for i in v_indices]
        avg_z = sum(c.z for c in coords) / len(coords)
        avg_ax = sum(abs(c.x) for c in coords) / len(coords)
        avg_y = sum(c.y for c in coords) / len(coords)
        if avg_z < 0.935 or avg_z > 1.525:
            return False
        # Exclude forearm/hand faces cleanly
        for vi in v_indices:
            wd = base_weights.get(vi, {})
            fore_w = sum(w for bn, w in wd.items() if "ForeArm" in bn or "Hand" in bn)
            if fore_w > 0.08:
                return False
        # Cut short sleeve cleanly at 62% down the upper arm bone!
        if avg_ax > 0.16:
            p_sym = Vector((avg_ax, avg_y, avg_z))
            along = (p_sym - sh_l).dot((el_l - sh_l).normalized()) / arm_len
            if along > 0.62:
                return False
        # Smooth rounded crew-neck collar opening
        neck_rad = math.hypot(avg_ax / 0.082, (avg_y + 0.012) / 0.082)
        if avg_z > 1.442 and neck_rad < 1.0:
            return False
        return True

    # Per-face clean 3-Island Jersey UV Mapping (Sleeves v: 0.91..0.99, Back Torso v: 0.47..0.89, Front Torso v: 0.04..0.44)
    # Eliminates 100% of ribcage/shoulder side-seam text smearing & un-mirrors front chest text!
    arm_dir_l = (el_l - sh_l).normalized()
    sh_r = arm_obj.data.bones["mixamorig:RightArm"].head_local.copy()
    el_r = arm_obj.data.bones["mixamorig:RightForeArm"].head_local.copy()
    arm_dir_r = (el_r - sh_r).normalized()

    def snap_jersey_boundaries(co):
        out = co.copy()
        if out.z < 1.01:
            out.z = 0.935
        elif abs(out.x) > 0.175:
            sh = sh_l if out.x > 0 else sh_r
            ad = arm_dir_l if out.x > 0 else arm_dir_r
            along = (out - sh).dot(ad) / arm_len
            if along > 0.52:
                out = out + ad * ((0.62 - along) * arm_len)
        return out

    def jersey_face_uvs(f_coords):
        avg_ax = sum(abs(c.x) for c in f_coords) / len(f_coords)
        avg_y = sum(c.y for c in f_coords) / len(f_coords)
        # 1. Dedicated Sleeve UV Island (v in [0.91..0.99] -> sleeve color + secondary cuff band at v~0.915!)
        if avg_ax > 0.182:
            uvs_out = []
            for co in f_coords:
                sh = sh_l if co.x > 0 else sh_r
                ad = arm_dir_l if co.x > 0 else arm_dir_r
                along = max(0.0, min(1.0, (co - sh).dot(ad) / (arm_len * 0.62)))
                ang_u = 0.5 + math.atan2(co.y, co.z - sh.z) / (2.0 * math.pi)
                # along=1.0 is sleeve cuff hem -> maps to v=0.915 cuff trim band!
                uvs_out.append((max(0.04, min(0.96, ang_u)), 0.99 - along * 0.078))
            return uvs_out

        # 2. Back Torso Island (avg_y >= 0.0 -> v in [0.47..0.89]: crisp surname + giant squad number!)
        if avg_y >= 0.0:
            return [
                (
                    max(0.06, min(0.94, 0.5 - (co.x / 0.215) * 0.36)),
                    0.47 + max(0.0, min(1.0, (co.z - 0.935) / 0.55)) * 0.42,
                )
                for co in f_coords
            ]

        # 3. Front Torso Island (avg_y < 0.0 -> v in [0.04..0.44]: upright left-to-right sponsor & left-chest crest!)
        return [
            (
                max(0.06, min(0.94, 0.5 + (co.x / 0.215) * 0.36)),
                0.04 + max(0.0, min(1.0, (co.z - 0.935) / 0.55)) * 0.40,
            )
            for co in f_coords
        ]

    jersey_body_faces = [(fv, fuv) for fv, fuv in body_faces if is_jersey_face_idx(fv)]

    extract_fitted_garment(
        "AthleteJersey", bl_verts, body_normals, jersey_body_faces, base_weights, arm_obj, mat_jersey,
        lambda _: True, normal_offset_m=0.0075, uv_projector=lambda _: (0.5, 0.5),
        snap_boundary_fn=snap_jersey_boundaries,
        face_uv_projector=jersey_face_uvs,
        relax_iters=5,
    )

    def snap_shorts_hem(co):
        out = co.copy()
        if out.z > 0.89:
            out.z = 0.955
        elif out.z < 0.73:
            out.z = 0.642
            if out.y < 0.0:
                out.y -= 0.0045
        return out

    def shorts_face_uvs(f_coords):
        avg_y = sum(c.y for c in f_coords) / len(f_coords)
        sgn_x = 1.0 if avg_y < 0.0 else -1.0
        v_base = 0.04 if avg_y < 0.0 else 0.52
        return [
            (
                max(0.04, min(0.96, 0.5 + sgn_x * (co.x / 0.24) * 0.40)),
                v_base + max(0.0, min(1.0, (co.z - 0.630) / 0.325)) * 0.44,
            )
            for co in f_coords
        ]

    extract_fitted_garment(
        "AthleteShorts", bl_verts, body_normals, body_faces, base_weights, arm_obj, mat_shorts,
        lambda coords: 0.630 <= (sum(c.z for c in coords) / len(coords)) <= 0.955 and (sum(abs(c.x) for c in coords) / len(coords)) < 0.25,
        normal_offset_m=0.0145,
        uv_projector=lambda _: (0.5, 0.5),
        snap_boundary_fn=snap_shorts_hem,
        face_uv_projector=shorts_face_uvs,
        relax_iters=5,
    )

    def snap_socks_hem(co):
        out = co.copy()
        if out.z > 0.40:
            out.z = 0.445
        return out

    extract_fitted_garment(
        "AthleteSocks", bl_verts, body_normals, body_faces, base_weights, arm_obj, mat_socks,
        lambda coords: 0.075 <= (sum(c.z for c in coords) / len(coords)) <= 0.445,
        normal_offset_m=0.0075,
        uv_projector=lambda co: (0.5 - co.x * 1.8, max(0.05, min(0.95, (co.z - 0.075) / 0.37))),
        snap_boundary_fn=snap_socks_hem,
        relax_iters=4,
    )

    # 7. Retarget Real Optical Motion-Capture & Bake Soccer Animations
    retarget_soldier_mocap_and_soccer_actions(arm_obj)

    # 8. Export Final Photorealistic Rigged GLB
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    valid_props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    kwargs = {
        "filepath": OUT_GLB,
        "export_format": "GLB",
        "export_yup": True,
        "export_apply": False,
        "export_skins": True,
        "export_morph": True,
        "export_animations": True,
        "export_animation_mode": "NLA_TRACKS",
        "export_image_format": "AUTO",
    }
    filtered = {k: v for k, v in kwargs.items() if k in valid_props}
    bpy.ops.export_scene.gltf(**filtered)
    size_mb = os.path.getsize(OUT_GLB) / (1024 * 1024)
    print(f"[SUCCESS] Exported Photorealistic Athlete GLB ({size_mb:.2f} MB) -> {OUT_GLB}")


if __name__ == "__main__":
    main()
