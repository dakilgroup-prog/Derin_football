"""
Headless Blender 4.4 Builder for:
  1. Photorealistic 3D Human Audience (public/assets/models/crowd_humans.glb)
     - Uses MakeHuman CC0 anatomical human mesh (proxy741 + 3D eyeballs + 3D hair cap)
     - Builds a 2048x2048 2x2 4-Ethnicity Photographic Human Skin/Face Atlas (crowd_skin_atlas.jpg)
     - Poses 3 distinct 3D human spectator archetypes (Fan_Seated, Fan_Standing, Fan_Cheering)
     - Encodes material regions in vertex colors (Skin, Hair, Eyes, Shirt/Jacket, Trousers)
       so a single GPU InstancedMesh per pose renders photographic human faces + club-colored woven tops!
  2. Continuous 360-Degree Curved European Football Arena (public/assets/models/stadium_arena.glb)
     - Smooth rounded-bowl 88-segment perimeter sweep (zero boxy gaps or corner cones)
     - Sculpted Lower & Upper stepped seating bowls with molded bucket-seat PBR texture
     - Illuminated glass VIP hospitality skyboxes, dual 360-deg LED ribbons & 2 suspended Jumbotrons
     - Radial structural steel cantilever roof trusses, PTFE membrane canopy & 360-deg floodlight ring
     - Exports exact stepped seat coordinates to public/assets/models/stadium_seats.json
"""

import os
import json
import gzip
import math
import zipfile
import struct
import zlib
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MH_DIR = os.path.join(REPO_ROOT, "assets_staging", "makehuman")
ZIP_PATH = os.path.join(MH_DIR, "makehuman_system_assets.zip")
PUBLIC_MODELS = os.path.join(REPO_ROOT, "public", "assets", "models")
PUBLIC_TEX = os.path.join(REPO_ROOT, "public", "assets", "textures")
HUMAN_TEX_DIR = os.path.join(PUBLIC_TEX, "human")


def build_4_ethnicity_skin_atlas():
    """Combines 4 real 2K photographic human skins into a 2048x2048 2x2 atlas (1024x1024 per quadrant):
       Bottom-Left (0,0): skin_light_1.jpg
       Bottom-Right (1,0): skin_olive_mature.jpg
       Top-Left (0,1): skin_asian_1.jpg
       Top-Right (1,1): skin_dark_1.jpg
    """
    atlas_path = os.path.join(HUMAN_TEX_DIR, "crowd_skin_atlas.jpg")
    if os.path.exists(atlas_path) and os.path.getsize(atlas_path) > 50000:
        return atlas_path

    quads = [
        ("skin_light_1.jpg", 0, 0),
        ("skin_olive_mature.jpg", 1024, 0),
        ("skin_asian_1.jpg", 0, 1024),
        ("skin_dark_1.jpg", 1024, 1024),
    ]
    atlas = bpy.data.images.new("CrowdSkinAtlas", width=2048, height=2048, alpha=False)
    atlas_px = [0.5] * (2048 * 2048 * 4)

    for fname, ox, oy in quads:
        img = bpy.data.images.load(os.path.join(HUMAN_TEX_DIR, fname))
        img.scale(1024, 1024)
        src_px = list(img.pixels)
        for row in range(1024):
            src_start = row * 1024 * 4
            dst_start = ((oy + row) * 2048 + ox) * 4
            atlas_px[dst_start:dst_start + 1024 * 4] = src_px[src_start:src_start + 1024 * 4]
        bpy.data.images.remove(img)

    atlas.pixels = atlas_px
    bpy.context.scene.render.image_settings.file_format = 'JPEG'
    bpy.context.scene.render.image_settings.quality = 90
    atlas.save_render(atlas_path)
    bpy.data.images.remove(atlas)
    print(f"[CROWD ATLAS] Saved 2048x2048 4-ethnicity photographic human atlas -> {atlas_path}")
    return atlas_path


def build_stadium_terrace_and_seat_textures():
    """Generates high-res PBR maps for:
       1. Concrete terrace treads & risers with baked under-seat & step-corner contact shadows:
          - stadium_terrace_diff.jpg, stadium_terrace_norm.jpg, stadium_terrace_ao.jpg (512x512)
       2. Sculpted 3D molded stadium bucket-seat shell & cast-aluminum bracket:
          - stadium_seat_shell_diff.jpg, stadium_seat_shell_norm.jpg,
            stadium_seat_shell_rough.jpg, stadium_seat_shell_ao.jpg (512x512)
    """
    os.makedirs(PUBLIC_TEX, exist_ok=True)
    terr_diff_p = os.path.join(PUBLIC_TEX, "stadium_terrace_diff.jpg")
    terr_norm_p = os.path.join(PUBLIC_TEX, "stadium_terrace_norm.jpg")
    terr_ao_p = os.path.join(PUBLIC_TEX, "stadium_terrace_ao.jpg")

    seat_diff_p = os.path.join(PUBLIC_TEX, "stadium_seat_shell_diff.jpg")
    seat_norm_p = os.path.join(PUBLIC_TEX, "stadium_seat_shell_norm.jpg")
    seat_rough_p = os.path.join(PUBLIC_TEX, "stadium_seat_shell_rough.jpg")
    seat_ao_p = os.path.join(PUBLIC_TEX, "stadium_seat_shell_ao.jpg")

    def save_buf(name, w, h, buf, path, quality=92):
        im = bpy.data.images.new(name, width=w, height=h, alpha=False)
        im.pixels = buf
        bpy.context.scene.render.image_settings.file_format = 'JPEG'
        bpy.context.scene.render.image_settings.quality = quality
        im.save_render(path)
        bpy.data.images.remove(im)

    # Load scanned concrete_diff if available so terrace steps inherit authentic concrete aggregate grain
    conc_src_p = os.path.join(PUBLIC_TEX, "concrete_diff.jpg")
    conc_px = None
    CW, CH = 512, 512
    if os.path.exists(conc_src_p):
        c_im = bpy.data.images.load(conc_src_p)
        c_im.scale(CW, CH)
        conc_px = list(c_im.pixels)
        bpy.data.images.remove(c_im)

    # 1. Concrete Terrace Treads (v: 0.00..0.58, front lip -> back riser crease) & Risers (v: 0.58..1.00)
    td = [0.0] * (CW * CH * 4)
    tn = [0.0] * (CW * CH * 4)
    ta = [0.0] * (CW * CH * 4)

    for y in range(CH):
        v = y / (CH - 1)
        for x in range(CW):
            u = x / (CW - 1)
            idx = (y * CW + x) * 4

            if conc_px:
                cr, cg, cb = conc_px[idx], conc_px[idx + 1], conc_px[idx + 2]
                grain = (cr + cg + cb) / 3.0
            else:
                grain = 0.45 + 0.06 * math.sin(x * 0.37) * math.cos(y * 0.41)
                cr, cg, cb = grain * 0.96, grain * 0.98, grain * 1.02

            # Subtle precast concrete slab expansion joints every 4 seats horizontally
            col18 = u * 18.0
            in_aisle = col18 < 1.85
            joint_x = abs((u * 6.0) - round(u * 6.0)) < 0.014

            nx_val, ny_val = 0.5, 0.5
            if v < 0.58:
                # Horizontal concrete tread: v=0 is front step edge, v=0.58 is deep back riser corner under seats
                tv = v / 0.58
                # Deep under-seat contact shadow band (tv in 0.42..0.96) + riser corner AO (tv -> 1.0)
                under_seat_shadow = 0.36 * math.exp(-((tv - 0.70) / 0.22) ** 2) if not in_aisle else 0.0
                corner_ao = 0.34 * (tv ** 2.6)
                front_nos_highlight = 0.10 * math.exp(-((tv - 0.04) / 0.04) ** 2)
                ao = max(0.22, min(1.0, 1.0 - under_seat_shadow - corner_ao))

                base_r = (0.31 + 0.18 * grain + front_nos_highlight)
                base_g = (0.34 + 0.18 * grain + front_nos_highlight)
                base_b = (0.39 + 0.19 * grain + front_nos_highlight)

                # Crisp yellow anti-slip stair nosing on vomitory stair aisles
                if in_aisle and tv < 0.11:
                    base_r, base_g, base_b = 0.88, 0.71, 0.12
                    ny_val = 0.66
                elif tv < 0.035:
                    ny_val = 0.62
                elif tv > 0.94:
                    ny_val = 0.36
            else:
                # Vertical concrete riser: v=0.58 is bottom foot crease, v=1.00 is top overhang under next row
                rv = (v - 0.58) / 0.42
                bottom_crease = 0.38 * math.exp(-(rv / 0.16) ** 2)
                top_overhang_shadow = 0.42 * math.exp(-((1.0 - rv) / 0.20) ** 2)
                ao = max(0.20, min(1.0, 0.90 - bottom_crease - top_overhang_shadow))

                base_r = 0.24 + 0.15 * grain
                base_g = 0.27 + 0.15 * grain
                base_b = 0.32 + 0.16 * grain
                ny_val = 0.42 if rv > 0.85 else 0.52

            if joint_x:
                ao *= 0.76
                nx_val = 0.38

            micro = (grain - 0.5) * 0.14
            td[idx] = max(0.0, min(1.0, base_r * ao))
            td[idx + 1] = max(0.0, min(1.0, base_g * ao))
            td[idx + 2] = max(0.0, min(1.0, base_b * ao))
            td[idx + 3] = 1.0

            tn[idx] = max(0.0, min(1.0, nx_val + micro))
            tn[idx + 1] = max(0.0, min(1.0, ny_val + micro))
            tn[idx + 2] = 1.0
            tn[idx + 3] = 1.0

            ta[idx] = ao
            ta[idx + 1] = ao
            ta[idx + 2] = ao
            ta[idx + 3] = 1.0

    save_buf("TerrDiff", CW, CH, td, terr_diff_p)
    save_buf("TerrNorm", CW, CH, tn, terr_norm_p)
    save_buf("TerrAO", CW, CH, ta, terr_ao_p)

    # 2. Sculpted 3D Stadium Bucket-Seat Shell PBR Maps (neutral white/light-grey shaded shell so instanceColor tints cleanly!)
    # UV layout:
    #   v in [0.00, 0.24]: Dark cast-aluminum mounting stanchion / under-bracket
    #   v in [0.24, 0.56]: Contoured dished seat pan (v=0.24 waterfall front lip -> v=0.56 deep hinge crease)
    #   v in [0.56, 1.00]: Ergonomic lumbar backrest with molded spine ribs & glossy perimeter bevel
    SW, SH = 512, 512
    sd = [0.0] * (SW * SH * 4)
    sn = [0.0] * (SW * SH * 4)
    sr = [0.0] * (SW * SH * 4)
    sa = [0.0] * (SW * SH * 4)

    for y in range(SH):
        v = y / (SH - 1)
        for x in range(SW):
            u = x / (SW - 1)
            idx = (y * SW + x) * 4
            cx = (u - 0.5) * 2.0  # -1..+1 across seat width

            if v < 0.24:
                # Powder-coated dark charcoal aluminum stanchion bracket
                ao = 0.45 + 0.35 * (v / 0.24)
                val = 0.16 * ao
                sd[idx], sd[idx + 1], sd[idx + 2], sd[idx + 3] = val, val * 1.02, val * 1.06, 1.0
                sn[idx], sn[idx + 1], sn[idx + 2], sn[idx + 3] = 0.5, 0.5, 1.0, 1.0
                sr[idx] = sr[idx + 1] = sr[idx + 2] = 0.48
                sr[idx + 3] = 1.0
                sa[idx] = sa[idx + 1] = sa[idx + 2] = ao
                sa[idx + 3] = 1.0
            else:
                # Molded polypropylene bucket shell
                is_back = v >= 0.56
                sv = (v - 0.56) / 0.44 if is_back else (v - 0.24) / 0.32
                # Deep hinge crease AO at v = 0.56 where seat pan meets backrest + side bolster contour
                hinge_dist = abs(v - 0.56)
                hinge_ao = 1.0 - 0.52 * math.exp(-(hinge_dist / 0.055) ** 2)
                dish_ao = 1.0 - 0.16 * (1.0 - min(1.0, cx * cx)) * (1.0 - abs(sv - 0.5))
                rim_highlight = 0.08 * math.exp(-((1.0 - abs(cx)) / 0.10) ** 2)

                # Subtle molded ergonomic recessed groove & drainage dimple in center of seat/backrest
                rib = 0.0
                nx_s, ny_s = 0.5 - cx * 0.16, 0.5
                if is_back and 0.18 < sv < 0.82 and abs(cx) < 0.52:
                    # 3 vertical ergonomic backrest ribs
                    rib_wave = math.sin(cx * math.pi * 5.0)
                    rib = 0.045 * rib_wave
                    nx_s += 0.11 * math.cos(cx * math.pi * 5.0)
                elif not is_back and 0.25 < sv < 0.78 and abs(cx) < 0.55:
                    # Subtle contoured thigh dish
                    ny_s += (sv - 0.5) * 0.14

                # Fine polypropylene micro-grain
                p_grain = 0.018 * math.sin(x * 0.9) * math.cos(y * 0.9)
                ao = max(0.32, min(1.0, hinge_ao * dish_ao))
                albedo = max(0.25, min(1.0, (0.90 + rim_highlight + rib + p_grain) * ao))

                # Glossy rim (roughness ~0.28), satin textured dish center (roughness ~0.46)
                rough = 0.30 if abs(cx) > 0.82 or (is_back and sv > 0.88) else (0.45 + p_grain * 1.5)

                sd[idx], sd[idx + 1], sd[idx + 2], sd[idx + 3] = albedo, albedo, albedo, 1.0
                sn[idx] = max(0.0, min(1.0, nx_s + p_grain))
                sn[idx + 1] = max(0.0, min(1.0, ny_s + p_grain))
                sn[idx + 2] = 1.0
                sn[idx + 3] = 1.0
                sr[idx] = sr[idx + 1] = sr[idx + 2] = max(0.18, min(0.85, rough))
                sr[idx + 3] = 1.0
                sa[idx] = sa[idx + 1] = sa[idx + 2] = ao
                sa[idx + 3] = 1.0

    save_buf("SeatShellDiff", SW, SH, sd, seat_diff_p)
    save_buf("SeatShellNorm", SW, SH, sn, seat_norm_p)
    save_buf("SeatShellRough", SW, SH, sr, seat_rough_p)
    save_buf("SeatShellAO", SW, SH, sa, seat_ao_p)

    # 3. Dedicated PBR Texture Sets for Tunnels, Concourse Walkways, Roof Membrane, Steel & Outer Facade!
    tun_diff_p = os.path.join(PUBLIC_TEX, "stadium_tunnel_diff.jpg")
    tun_norm_p = os.path.join(PUBLIC_TEX, "stadium_tunnel_norm.jpg")
    tun_rough_p = os.path.join(PUBLIC_TEX, "stadium_tunnel_rough.jpg")

    walk_diff_p = os.path.join(PUBLIC_TEX, "stadium_walkway_diff.jpg")
    walk_norm_p = os.path.join(PUBLIC_TEX, "stadium_walkway_norm.jpg")

    roof_diff_p = os.path.join(PUBLIC_TEX, "stadium_roof_diff.jpg")
    roof_norm_p = os.path.join(PUBLIC_TEX, "stadium_roof_norm.jpg")

    fac_diff_p = os.path.join(PUBLIC_TEX, "stadium_facade_diff.jpg")
    fac_norm_p = os.path.join(PUBLIC_TEX, "stadium_facade_norm.jpg")

    # 3A. Dark Architectural Weathered Charcoal-Concrete Tunnel PBR Atlas (512x512 — NO light/cyan/yellow funny colors!):
    #   v in [0.00, 0.30]: Deep dark asphalt/charcoal concrete tunnel floor (RGB 0.04..0.10)
    #   v in [0.30, 0.74]: Dark shadowed cast-concrete tunnel walls with form-tie joints & deep interior AO shadow fade
    #   v in [0.74, 1.00]: Dark shadowed concrete tunnel soffit ceiling with subtle dim industrial downlight spots
    TW, TH = 512, 512
    tud = [0.0] * (TW * TH * 4)
    tun_n = [0.0] * (TW * TH * 4)
    tur = [0.0] * (TW * TH * 4)
    for y in range(TH):
        v = y / (TH - 1)
        for x in range(TW):
            u = x / (TW - 1)
            idx = (y * TW + x) * 4
            c_grain = conc_px[idx] if conc_px else (0.45 + 0.05 * math.sin(x * 0.3) * math.cos(y * 0.3))
        # Depth occlusion gradient along u (u=0 tunnel mouth -> u=1 deep dark interior shadow!)
            depth_ao = 0.14 + 0.86 * ((1.0 - u) ** 1.35)
            panel_seam = abs((u * 6.0) - round(u * 6.0)) < 0.022
            nx_t, ny_t, rough_t = 0.5, 0.5, 0.86

            if v < 0.30:
                tread_stud = 0.022 * math.sin(x * 0.75) * math.cos(y * 0.75)
                base = (0.14 + 0.12 * c_grain + tread_stud) * (0.72 if panel_seam else 1.0) * depth_ao
                r, g, b = base * 0.94, base * 0.97, base * 1.05
                rough_t = 0.84
                nx_t += tread_stud * 2.2
                ny_t += tread_stud * 2.2
            elif v < 0.74:
                wv = (v - 0.30) / 0.44
                rib_w = math.sin(u * math.pi * 24.0)
                horiz_joint = abs((wv * 3.0) - round(wv * 3.0)) < 0.028
                seam_f = 0.62 if (panel_seam or horiz_joint) else 1.0
                # Corner AO darkening at floor (wv->0) and ceiling (wv->1)
                wall_ao = (1.0 - 0.34 * math.exp(-(wv / 0.18) ** 2)) * (1.0 - 0.28 * math.exp(-((1.0 - wv) / 0.18) ** 2))
                base = (0.19 + 0.14 * c_grain + 0.022 * rib_w) * seam_f * wall_ao * depth_ao
                r, g, b = base * 0.93, base * 0.97, base * 1.05
                nx_t += 0.14 * math.cos(u * math.pi * 24.0)
                if panel_seam:
                    nx_t = 0.32
                if horiz_joint:
                    ny_t = 0.32
                rough_t = 0.85
            else:
                cv = (v - 0.74) / 0.26
                coffer_beam = abs((u * 4.0) - round(u * 4.0)) < 0.05
                in_dim_fixture = (0.44 < cv < 0.56) and (0.40 < ((u * 4.0) % 1.0) < 0.60)
                if in_dim_fixture:
                    val = 0.34 * depth_ao + 0.06
                    r, g, b = val * 0.96, val * 0.98, val
                    rough_t = 0.35
                else:
                    base = (0.13 + 0.11 * c_grain) * (0.68 if coffer_beam else 1.0) * depth_ao
                    r, g, b = base * 0.94, base * 0.97, base * 1.05
                    rough_t = 0.88

            tud[idx], tud[idx + 1], tud[idx + 2], tud[idx + 3] = max(0, min(1, r)), max(0, min(1, g)), max(0, min(1, b)), 1.0
            tun_n[idx], tun_n[idx + 1], tun_n[idx + 2], tun_n[idx + 3] = max(0, min(1, nx_t)), max(0, min(1, ny_t)), 1.0, 1.0
            tur[idx] = tur[idx + 1] = tur[idx + 2] = rough_t
            tur[idx + 3] = 1.0

    save_buf("TunnelDiff", TW, TH, tud, tun_diff_p)
    save_buf("TunnelNorm", TW, TH, tun_n, tun_norm_p)
    save_buf("TunnelRough", TW, TH, tur, tun_rough_p)

    # 3B. Dark Architectural Grey Concourse Walkway Paver Tiles (256x256 — dark cool slate, NO bright beige/yellow!)
    WW = 256
    wkd = [0.0] * (WW * WW * 4)
    wkn = [0.0] * (WW * WW * 4)
    for y in range(WW):
        v = y / (WW - 1)
        for x in range(WW):
            u = x / (WW - 1)
            idx = (y * WW + x) * 4
            c_idx = ((y * 2) % CW * CW + ((x * 2) % CW)) * 4
            g_val = conc_px[c_idx] if conc_px else 0.45
            gx = abs((u * 4.0) - round(u * 4.0)) < 0.025
            gy = abs((v * 4.0) - round(v * 4.0)) < 0.025
            drain = 0.48 < v < 0.52
            nx_w, ny_w = 0.5, 0.5
            if drain:
                slot = ((x // 4) % 2) == 0
                val = 0.09 if slot else 0.18
                r, g, b = val, val * 1.02, val * 1.06
                ny_w = 0.36 if slot else 0.64
            else:
                seam = 0.76 if (gx or gy) else 1.0
                base = (0.19 + 0.11 * g_val) * seam
                r, g, b = base * 0.94, base * 0.97, base * 1.05
                if gx: nx_w = 0.36
                if gy: ny_w = 0.36
            wkd[idx], wkd[idx + 1], wkd[idx + 2], wkd[idx + 3] = r, g, b, 1.0
            wkn[idx], wkn[idx + 1], wkn[idx + 2], wkn[idx + 3] = nx_w, ny_w, 1.0, 1.0
    save_buf("WalkDiff", WW, WW, wkd, walk_diff_p)
    save_buf("WalkNorm", WW, WW, wkn, walk_norm_p)

    # 3C. Tensioned PTFE Stadium Roof Membrane & Structural Panel Seams (256x256)
    rfd = [0.0] * (WW * WW * 4)
    rfn = [0.0] * (WW * WW * 4)
    for y in range(WW):
        v = y / (WW - 1)
        for x in range(WW):
            u = x / (WW - 1)
            idx = (y * WW + x) * 4
            cable_u = abs((u * 4.0) - round(u * 4.0)) < 0.03
            baffle_v = math.sin(v * math.pi * 16.0)
            weave = 0.015 * math.sin(x * 1.1) * math.cos(y * 1.1)
            val = (0.88 + 0.04 * baffle_v + weave) * (0.76 if cable_u else 1.0)
            rfd[idx], rfd[idx + 1], rfd[idx + 2], rfd[idx + 3] = val * 0.98, val * 0.99, min(1.0, val * 1.02), 1.0
            rfn[idx] = 0.35 if cable_u else 0.5 + weave
            rfn[idx + 1] = max(0.0, min(1.0, 0.5 + 0.14 * math.cos(v * math.pi * 16.0)))
            rfn[idx + 2] = 1.0
            rfn[idx + 3] = 1.0
    save_buf("RoofDiff", WW, WW, rfd, roof_diff_p)
    save_buf("RoofNorm", WW, WW, rfn, roof_norm_p)

    # 3D. Architectural Diagrid Louvered Metallic Stadium Outer Facade (256x256)
    fcd = [0.0] * (WW * WW * 4)
    fcn = [0.0] * (WW * WW * 4)
    for y in range(WW):
        v = y / (WW - 1)
        for x in range(WW):
            u = x / (WW - 1)
            idx = (y * WW + x) * 4
            d1 = abs(((u + v) * 4.0) - round((u + v) * 4.0)) < 0.045
            d2 = abs(((u - v) * 4.0) - round((u - v) * 4.0)) < 0.045
            louver = math.sin(v * math.pi * 28.0)
            if d1 or d2:
                # Brushed titanium structural diagrid ribs
                r, g, b = 0.42, 0.47, 0.56
                nx_f, ny_f = 0.66 if d1 else 0.34, 0.64
            elif louver > 0.65:
                # Subtle illuminated blue stadium facade louver slit
                r, g, b = 0.14, 0.36, 0.68
                nx_f, ny_f = 0.5, 0.68
            else:
                base = 0.14 + 0.05 * louver
                r, g, b = base * 0.88, base * 0.98, base * 1.24
                nx_f, ny_f = 0.5, 0.5 + 0.16 * math.cos(v * math.pi * 28.0)
            fcd[idx], fcd[idx + 1], fcd[idx + 2], fcd[idx + 3] = r, g, b, 1.0
            fcn[idx], fcn[idx + 1], fcn[idx + 2], fcn[idx + 3] = nx_f, max(0, min(1, ny_f)), 1.0, 1.0
    save_buf("FacadeDiff", WW, WW, fcd, fac_diff_p)
    save_buf("FacadeNorm", WW, WW, fcn, fac_norm_p)

    # 3E. Cool Dark Slate Architectural Stadium Concrete Wall Texture (256x256 — replaces sandy tan concrete_diff.jpg in GLB!)
    dark_conc_p = os.path.join(PUBLIC_TEX, "stadium_concrete_dark_diff.jpg")
    dcd = [0.0] * (WW * WW * 4)
    for y in range(WW):
        v = y / (WW - 1)
        for x in range(WW):
            u = x / (WW - 1)
            idx = (y * WW + x) * 4
            c_idx = ((y * 2) % CW * CW + ((x * 2) % CW)) * 4
            g_val = conc_px[c_idx] if conc_px else 0.45
            p_seam = abs((u * 3.0) - round(u * 3.0)) < 0.018 or abs((v * 2.0) - round(v * 2.0)) < 0.022
            base = (0.20 + 0.13 * g_val) * (0.76 if p_seam else 1.0)
            dcd[idx], dcd[idx + 1], dcd[idx + 2], dcd[idx + 3] = base * 0.93, base * 0.97, base * 1.05, 1.0
    save_buf("DarkConcreteDiff", WW, WW, dcd, dark_conc_p)

    print(f"[STADIUM PBR] Generated shadowed terrace, 3D seat, tunnel, walkway, roof & facade PBR textures -> {PUBLIC_TEX}")
    return (
        terr_diff_p, terr_norm_p, terr_ao_p,
        tun_diff_p, tun_norm_p, tun_rough_p,
        walk_diff_p, walk_norm_p,
        roof_diff_p, roof_norm_p,
        fac_diff_p, fac_norm_p,
    )


def build_3d_stadium_seat_glb():
    """Exports a physical, contoured 3D UEFA-style stadium bucket seat + riser stanchion (stadium_seat.glb).
       Local Blender coordinates (so export_yup=True maps -Y_bl -> +Z_three facing pitch, +Z_bl -> +Y_three height):
         - Floor level: z_bl = 0.0
         - Front waterfall knee edge toward pitch: y_bl = -0.10 (-> z_three = +0.10)
         - Seat pan rear hinge: y_bl = +0.34 (-> z_three = -0.34)
         - Backrest top crest: y_bl = +0.42, z_bl = 0.87 (-> z_three = -0.42, y_three = 0.87)
         - Concrete riser mounting flange: y_bl = +0.44 (-> z_three = -0.44)
    """
    bpy.ops.wm.read_factory_settings(use_empty=True)

    mesh = bpy.data.meshes.new("StadiumSeat3DData")
    obj = bpy.data.objects.new("StadiumSeat3D", mesh)
    bpy.context.collection.objects.link(obj)

    bm = bmesh.new()
    uv_lay = bm.loops.layers.uv.verify()

    # 1. Contoured Bucket Shell (5 cross-sections along X x 7 profile stations from front waterfall lip to top of backrest)
    x_cols = [-0.225, -0.15, 0.0, 0.15, 0.225]
    u_cols = [0.02, 0.22, 0.50, 0.78, 0.98]

    # Stations: (y_bl, z_bl, side_bolster_dz, side_bolster_dy, thickness, uv_v)
    stations = [
        (-0.10, 0.395, 0.015, 0.00, 0.032, 0.25),   # Front waterfall knee lip
        (-0.01, 0.432, 0.028, 0.00, 0.034, 0.34),   # Mid-front thigh support
        (0.17,  0.418, 0.038, 0.00, 0.036, 0.46),   # Dished seat pocket
        (0.33,  0.425, 0.036, -0.01, 0.038, 0.56),  # Rear seat-to-backrest hinge
        (0.365, 0.555, 0.025, -0.025, 0.034, 0.69), # Lower lumbar support
        (0.395, 0.720, 0.022, -0.028, 0.030, 0.85), # Mid-upper backrest
        (0.415, 0.865, -0.018, -0.015, 0.026, 0.98),# Rounded ergonomic shoulder crest
    ]

    top_grid = []
    bot_grid = []
    for y_b, z_b, dz_side, dy_side, thick, vv in stations:
        t_row, b_row = [], []
        for xc, uc in zip(x_cols, u_cols):
            edge_f = (abs(xc) / 0.225) ** 1.7
            vz = z_b + dz_side * edge_f
            vy = y_b + dy_side * edge_f
            # Slight normal offset for back/underside shell thickness
            is_back = vv > 0.57
            by = vy + (thick if is_back else 0.008)
            bz = vz - (0.008 if is_back else thick)
            t_row.append((bm.verts.new((xc, vy, vz)), (uc, vv)))
            b_row.append((bm.verts.new((xc, by, bz)), (uc, max(0.25, vv - 0.02))))
        top_grid.append(t_row)
        bot_grid.append(b_row)

    ns = len(stations)
    nc = len(x_cols)

    def add_quad(v0, uv0, v1, uv1, v2, uv2, v3, uv3, smooth=True):
        try:
            f = bm.faces.new((v0, v1, v2, v3))
            f.smooth = smooth
            for lp, uv in zip(f.loops, (uv0, uv1, uv2, uv3)):
                lp[uv_lay].uv = uv
        except ValueError:
            pass

    for si in range(ns - 1):
        for ci in range(nc - 1):
            # Front/top sitting surface (CCW facing upward / toward -Y pitch!)
            v00, uv00 = top_grid[si][ci]
            v10, uv10 = top_grid[si][ci + 1]
            v11, uv11 = top_grid[si + 1][ci + 1]
            v01, uv01 = top_grid[si + 1][ci]
            add_quad(v00, uv00, v01, uv01, v11, uv11, v10, uv10, True)

            # Rear/underside shell surface
            b00, buv00 = bot_grid[si][ci]
            b10, buv10 = bot_grid[si][ci + 1]
            b11, buv11 = bot_grid[si + 1][ci + 1]
            b01, buv01 = bot_grid[si + 1][ci]
            add_quad(b00, buv00, b10, buv10, b11, buv11, b01, buv01, True)

        # Left & right side rim caps
        tl0, uvl0 = top_grid[si][0]
        tl1, uvl1 = top_grid[si + 1][0]
        bl1, buvl1 = bot_grid[si + 1][0]
        bl0, buvl0 = bot_grid[si][0]
        add_quad(tl0, uvl0, bl0, buvl0, bl1, buvl1, tl1, uvl1, True)

        tr0, uvr0 = top_grid[si][-1]
        tr1, uvr1 = top_grid[si + 1][-1]
        br1, buvr1 = bot_grid[si + 1][-1]
        br0, buvr0 = bot_grid[si][-1]
        add_quad(tr0, uvr0, tr1, uvr1, br1, buvr1, br0, buvr0, True)

    # Top crest & front waterfall lip rim caps
    for ci in range(nc - 1):
        add_quad(
            top_grid[0][ci][0], top_grid[0][ci][1],
            top_grid[0][ci + 1][0], top_grid[0][ci + 1][1],
            bot_grid[0][ci + 1][0], bot_grid[0][ci + 1][1],
            bot_grid[0][ci][0], bot_grid[0][ci][1], True
        )
        add_quad(
            top_grid[-1][ci][0], top_grid[-1][ci][1],
            bot_grid[-1][ci][0], bot_grid[-1][ci][1],
            bot_grid[-1][ci + 1][0], bot_grid[-1][ci + 1][1],
            top_grid[-1][ci + 1][0], top_grid[-1][ci + 1][1], True
        )

    # 2. Cast-Aluminum Riser Stanchion Spine (bolted from under seat pan z=0.39 back into concrete riser y=+0.44, z=0.14..0.34)
    # Mapped to UV v in [0.02..0.22] so it stays dark charcoal metallic regardless of seat shell color!
    bw = 0.038
    st_pts = [
        (-bw, 0.08, 0.36), (bw, 0.08, 0.36),
        (bw, 0.44, 0.30), (-bw, 0.44, 0.30),
        (-bw, 0.08, 0.40), (bw, 0.08, 0.40),
        (bw, 0.44, 0.16), (-bw, 0.44, 0.16),
    ]
    svs = [bm.verts.new(p) for p in st_pts]
    st_uv = ((0.2, 0.04), (0.8, 0.04), (0.8, 0.20), (0.2, 0.20))
    for q in ((0, 1, 2, 3), (4, 7, 6, 5), (0, 3, 7, 4), (1, 5, 6, 2), (3, 2, 6, 7)):
        add_quad(svs[q[0]], st_uv[0], svs[q[1]], st_uv[1], svs[q[2]], st_uv[2], svs[q[3]], st_uv[3], False)

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    os.makedirs(PUBLIC_MODELS, exist_ok=True)
    out_seat = os.path.join(PUBLIC_MODELS, "stadium_seat.glb")
    bpy.ops.export_scene.gltf(filepath=out_seat, export_format='GLB', export_yup=True)
    print(f"[SUCCESS] Exported 3D Sculpted Stadium Bucket Seat ({os.path.getsize(out_seat)/1024:.1f} KB) -> {out_seat}")


def parse_obj_with_groups(text, only_group=None):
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


def fit_mhclo(zf, mhclo_entry, obj_entry, base_verts_mh, min_y_mh, h_scale, base_weights):
    lines = zf.read(mhclo_entry).decode("utf-8").splitlines()
    _, uvs, faces, _ = parse_obj_with_groups(zf.read(obj_entry).decode("utf-8"))
    scales = [1.0, 1.0, 1.0]
    in_v = False
    out_mh = []
    out_w = []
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
        elif l.startswith("verts "):
            in_v = True
        elif in_v:
            p = l.split()
            if p[0] == "delete_verts":
                in_v = False
                continue
            if not p[0].isdigit():
                continue
            if len(p) == 1:
                vi = int(p[0])
                out_mh.append(list(base_verts_mh[vi]))
                out_w.append(dict(base_weights.get(vi, {})))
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

    bl_v = [Vector((x * 0.1 * h_scale, -z * 0.1 * h_scale, (y - min_y_mh) * 0.1 * h_scale)) for x, y, z in out_mh]
    return bl_v, uvs, faces, out_w


def build_crowd_humans_glb(zf):
    """Exports crowd_humans.glb containing 3 posed 3D human spectators (Fan_Seated, Fan_Standing, Fan_Cheering)
    with real MakeHuman anatomy, 3D eyes, 3D hair cap, and region-encoded vertex colors."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build_4_ethnicity_skin_atlas()

    with open(os.path.join(MH_DIR, "base.obj"), "r", encoding="utf-8") as f:
        base_verts_mh, _, body_faces, group_verts = parse_obj_with_groups(f.read(), only_group="body")

    # Apply male/athletic proportion blend so spectators have natural adult human proportions
    for tname, tw in [("caucasian-male-young.target.gz", 0.55), ("african-male-young.target.gz", 0.25)]:
        tp = os.path.join(MH_DIR, "targets", tname)
        if os.path.exists(tp):
            with gzip.open(tp, "rt", encoding="utf-8") as gf:
                for line in gf:
                    p = line.split()
                    if len(p) >= 4 and p[0].isdigit():
                        vi = int(p[0])
                        base_verts_mh[vi][0] += float(p[1]) * tw
                        base_verts_mh[vi][1] += float(p[2]) * tw
                        base_verts_mh[vi][2] += float(p[3]) * tw

    b_vis = {vi for fv, _ in body_faces for vi in fv}
    ys = [base_verts_mh[i][1] for i in b_vis]
    min_y = min(ys)
    h_scale = 1.76 / ((max(ys) - min_y) * 0.1)
    bl_base = [Vector((x * 0.1 * h_scale, -z * 0.1 * h_scale, (y - min_y) * 0.1 * h_scale)) for x, y, z in base_verts_mh]

    rig_json = json.load(open(os.path.join(MH_DIR, "rigs", "rig.mixamo.json")))["bones"]
    w_raw = json.load(open(os.path.join(MH_DIR, "rigs", "weights.mixamo.json")))["weights"]
    base_weights = {}
    for bn, pairs in w_raw.items():
        for vi, w in pairs:
            if w > 0.001:
                base_weights.setdefault(vi, {})[bn] = w

    # Build temporary posing armature
    arm_d = bpy.data.armatures.new("FanArmData")
    arm_o = bpy.data.objects.new("FanArm", arm_d)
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

    # Fit proxy741 human body + 3D low-poly eyes + sculpted 3D hair cap!
    pv, puv, pf, pw = fit_mhclo(zf, "proxymeshes/proxy741/proxy741.proxy", "proxymeshes/proxy741/proxy741.obj", base_verts_mh, min_y, h_scale, base_weights)
    ev, euv, ef, _ = fit_mhclo(zf, "eyes/low-poly/low-poly.mhclo", "eyes/low-poly/low-poly.obj", base_verts_mh, min_y, h_scale, base_weights)

    # Combine proxy741 body + 3D eyeballs + inflated 3D hair cap into one unified ~890-face human mesh!
    mesh = bpy.data.meshes.new("BaseFanHumanData")
    fan_base = bpy.data.objects.new("BaseFanHuman", mesh)
    bpy.context.collection.objects.link(fan_base)

    bm = bmesh.new()
    uv_lay = bm.loops.layers.uv.verify()
    col_lay = bm.loops.layers.color.verify()

    all_weights = []
    bm_v = []

    # 1. Add proxy741 body vertices (slightly inflate shirt & pants outward by 4mm for clothed silhouette!)
    tmp_bm = bmesh.new()
    tbv = [tmp_bm.verts.new(v) for v in pv]
    tmp_bm.verts.ensure_lookup_table()
    for fv, _ in pf:
        try:
            tmp_bm.faces.new([tbv[i] for i in fv])
        except ValueError:
            pass
    tmp_bm.normal_update()
    p_norms = [v.normal.copy() for v in tbv]
    tmp_bm.free()

    for i, co in enumerate(pv):
        wd = pw[i]
        fore_w = sum(w for bn, w in wd.items() if "ForeArm" in bn or "Hand" in bn)
        is_shirt = 0.88 <= co.z <= 1.43 and fore_w < 0.25
        is_pants = 0.08 <= co.z < 0.88
        infl = 0.006 if is_shirt else (0.005 if is_pants else 0.0)
        v = bm.verts.new(co + p_norms[i] * infl)
        bm_v.append(v)
        all_weights.append(wd)

    # Add proxy741 faces with region vertex color tags:
    # Skin=(1,0,0), Hair=(0,1,0), Eyes=(0,0,1), Jacket/Jersey=(0,1,1), Pants/Shoes=(1,0,1)
    hair_cap_faces = []
    for fv, fuv in pf:
        try:
            f = bm.faces.new([bm_v[i] for i in fv])
            f.smooth = True
        except ValueError:
            continue
        coords = [pv[i] for i in fv]
        avg_z = sum(c.z for c in coords) / len(coords)
        avg_y = sum(c.y for c in coords) / len(coords)
        fore_w = sum(sum(w for bn, w in pw[i].items() if "ForeArm" in bn or "Hand" in bn) for i in fv) / len(fv)

        # Record scalp faces for 3D hair cap
        if avg_z > 1.65 or (avg_z > 1.56 and avg_y > -0.025):
            hair_cap_faces.append(fv)

        if avg_z > 1.43 or fore_w >= 0.28:
            reg_col = (1.0, 0.0, 0.0, 1.0)  # Photographic Human Face / Neck / Hands Skin!
        elif avg_z >= 0.88:
            reg_col = (0.0, 1.0, 1.0, 1.0)  # Woven Fan Jersey / Jacket (tinted per-instance!)
        else:
            reg_col = (1.0, 0.0, 1.0, 1.0)  # Trousers / Jeans / Sneakers

        for loop, uvi, vi in zip(f.loops, fuv, fv):
            if reg_col == (1.0, 0.0, 0.0, 1.0):
                # Scale UV into bottom-left 0..0.5 quadrant of 2x2 4-ethnicity skin atlas!
                u0, v0 = puv[uvi] if uvi < len(puv) else (0.5, 0.5)
                loop[uv_lay].uv = (u0 * 0.5, v0 * 0.5)
            else:
                co = pv[vi]
                loop[uv_lay].uv = (0.5 - co.x * 1.4, (co.z - 0.1) * 1.2)
            loop[col_lay] = reg_col

    # 2. Add Sculpted 3D Hair Cap over scalp!
    h_map = {}
    for fv in hair_cap_faces:
        nfv = []
        for vi in fv:
            if vi not in h_map:
                v = bm.verts.new(pv[vi] + p_norms[vi] * 0.0085)
                h_map[vi] = v
                all_weights.append({"mixamorig:Head": 1.0})
            nfv.append(h_map[vi])
        try:
            f = bm.faces.new(nfv)
            f.smooth = True
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_lay].uv = ((co.x + 0.12) * 3.5, (co.y + 0.14) * 3.5)
                loop[col_lay] = (0.0, 1.0, 0.0, 1.0)  # Hair region
        except ValueError:
            pass

    # 3. Add 3D Eyeballs!
    e_base = len(all_weights)
    e_verts = []
    for co in ev:
        v = bm.verts.new(co)
        e_verts.append(v)
        all_weights.append({"mixamorig:Head": 1.0})
    for fv, fuv in ef:
        try:
            f = bm.faces.new([e_verts[i] for i in fv])
            f.smooth = True
            for loop, uvi in zip(f.loops, fuv):
                loop[uv_lay].uv = euv[uvi] if uvi < len(euv) else (0.5, 0.5)
                loop[col_lay] = (0.0, 0.0, 1.0, 1.0)  # Eye region
        except ValueError:
            pass

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    vgs = {b.name: fan_base.vertex_groups.new(name=b.name) for b in arm_o.data.bones}
    for vi, wd in enumerate(all_weights):
        tot = sum(wd.values())
        if tot > 1e-4:
            for bn, w in wd.items():
                if bn in vgs and w > 0.001:
                    vgs[bn].add([vi], w / tot, 'REPLACE')

    fan_base.parent = arm_o
    mod = fan_base.modifiers.new(name="Armature", type='ARMATURE')
    mod.object = arm_o

    # Helper to pose FanArm and bake a static posed mesh for zero-CPU GPU instancing!
    rest_3x3 = {b.name: b.matrix_local.to_3x3() for b in arm_o.data.bones}
    ordered = []
    def visit(b):
        ordered.append(b.name)
        for ch in b.children:
            visit(ch)
    for rb in [b for b in arm_o.data.bones if b.parent is None]:
        visit(rb)

    def bake_posed_fan(pose_name, world_rots, hip_offset):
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

        arm_o.pose.bones["mixamorig:Hips"].location = rest_3x3["mixamorig:Hips"].inverted() @ Vector(hip_offset)
        bpy.context.view_layer.update()

        deps = bpy.context.evaluated_depsgraph_get()
        eval_obj = fan_base.evaluated_get(deps)
        baked_mesh = bpy.data.meshes.new_from_object(eval_obj)
        baked_mesh.name = pose_name + "Data"
        out_o = bpy.data.objects.new(pose_name, baked_mesh)
        bpy.context.collection.objects.link(out_o)
        return out_o

    # Pose 1: Seated Stadium Spectator (hips lowered onto bucket seat, thighs horizontal -1.48 rad, knees bent +1.45 rad, hands near lap)
    bake_posed_fan("Fan_Seated", {
        "mixamorig:Spine": (0.10, 0, 0),
        "mixamorig:LeftUpLeg": (-1.46, -0.08, 0),
        "mixamorig:RightUpLeg": (-1.46, 0.08, 0),
        "mixamorig:LeftLeg": (1.42, 0, 0),
        "mixamorig:RightLeg": (1.42, 0, 0),
        "mixamorig:LeftArm": (-0.35, 0.62, 0),
        "mixamorig:RightArm": (-0.35, -0.62, 0),
        "mixamorig:LeftForeArm": (-0.75, 0, -0.22),
        "mixamorig:RightForeArm": (-0.75, 0, 0.22),
    }, (0, 0.14, -0.44))

    # Pose 2: Standing Clapping Supporter
    bake_posed_fan("Fan_Standing", {
        "mixamorig:Spine": (0.04, 0, 0),
        "mixamorig:LeftUpLeg": (-0.06, -0.05, 0),
        "mixamorig:RightUpLeg": (-0.06, 0.05, 0),
        "mixamorig:LeftLeg": (0.12, 0, 0),
        "mixamorig:RightLeg": (0.12, 0, 0),
        "mixamorig:LeftArm": (-0.42, 0.58, 0),
        "mixamorig:RightArm": (-0.42, -0.58, 0),
        "mixamorig:LeftForeArm": (-1.05, 0, -0.32),
        "mixamorig:RightForeArm": (-1.05, 0, 0.32),
    }, (0, 0, -0.02))

    # Pose 3: Standing Both-Arms-High Cheering Ultra!
    bake_posed_fan("Fan_Cheering", {
        "mixamorig:Spine": (-0.06, 0, 0),
        "mixamorig:Head": (-0.12, 0, 0),
        "mixamorig:LeftUpLeg": (-0.08, -0.08, 0),
        "mixamorig:RightUpLeg": (-0.08, 0.08, 0),
        "mixamorig:LeftLeg": (0.14, 0, 0),
        "mixamorig:RightLeg": (0.14, 0, 0),
        "mixamorig:LeftArm": (-0.25, -1.05, 0),
        "mixamorig:RightArm": (-0.25, 1.05, 0),
        "mixamorig:LeftForeArm": (-0.35, 0, 0),
        "mixamorig:RightForeArm": (-0.35, 0, 0),
    }, (0, 0, 0.0))

    # Remove temp armature & base unposed object before exporting clean 3-variant crowd GLB
    bpy.data.objects.remove(fan_base, do_unlink=True)
    bpy.data.objects.remove(arm_o, do_unlink=True)

    # Also save photographic hair strand texture to public/assets/textures/human/fan_hair.png
    fan_hair_out = os.path.join(HUMAN_TEX_DIR, "fan_hair.png")
    if not os.path.exists(fan_hair_out):
        with open(fan_hair_out, "wb") as hf:
            hf.write(zf.read("hair/short02/short02_diffuse.png"))

    os.makedirs(PUBLIC_MODELS, exist_ok=True)
    out_crowd = os.path.join(PUBLIC_MODELS, "crowd_humans.glb")
    valid_props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    kw = {
        "filepath": out_crowd,
        "export_format": "GLB",
        "export_yup": True,
        "export_vertex_color": "ACTIVE",
        "export_all_vertex_colors": True,
    }
    bpy.ops.export_scene.gltf(**{k: v for k, v in kw.items() if k in valid_props})
    print(f"[SUCCESS] Exported 3D Human Spectators GLB ({os.path.getsize(out_crowd)/1024:.1f} KB) -> {out_crowd}")


def ring_point(theta, half_x, half_z, corner_r, radial_offset):
    """Smooth rounded-rectangle stadium perimeter ring (X along 105m length, Y along 68m width in Blender!)."""
    # Inner straight segments + circular corner arcs of radius (corner_r + radial_offset)
    inner_x = half_x - corner_r
    inner_z = half_z - corner_r
    r_eff = corner_r + radial_offset

    # Map parameter theta (0..2pi) uniformly by arc-length around the rounded stadium bowl!
    len_straight_x = 2.0 * inner_x
    len_straight_z = 2.0 * inner_z
    len_corner = 0.5 * math.pi * r_eff
    total_perim = 2.0 * len_straight_x + 2.0 * len_straight_z + 4.0 * len_corner
    s = ((theta % (2.0 * math.pi)) / (2.0 * math.pi)) * total_perim

    # Traverse: 1. South straight (-inner_x..+inner_x at y = -(inner_z + r_eff))
    if s < len_straight_x:
        t = s / len_straight_x
        x = -inner_x + t * len_straight_x
        y = -(inner_z + r_eff)
        nx, ny = 0.0, -1.0
    elif s < len_straight_x + len_corner:
        ang = -0.5 * math.pi + ((s - len_straight_x) / len_corner) * (0.5 * math.pi)
        nx, ny = math.cos(ang), math.sin(ang)
        x, y = inner_x + nx * r_eff, -inner_z + ny * r_eff
    elif s < len_straight_x + len_corner + len_straight_z:
        t = (s - len_straight_x - len_corner) / len_straight_z
        x = inner_x + r_eff
        y = -inner_z + t * len_straight_z
        nx, ny = 1.0, 0.0
    elif s < len_straight_x + 2 * len_corner + len_straight_z:
        ang = ((s - len_straight_x - len_corner - len_straight_z) / len_corner) * (0.5 * math.pi)
        nx, ny = math.cos(ang), math.sin(ang)
        x, y = inner_x + nx * r_eff, inner_z + ny * r_eff
    elif s < 2 * len_straight_x + 2 * len_corner + len_straight_z:
        t = (s - len_straight_x - 2 * len_corner - len_straight_z) / len_straight_x
        x = inner_x - t * len_straight_x
        y = inner_z + r_eff
        nx, ny = 0.0, 1.0
    elif s < 2 * len_straight_x + 3 * len_corner + len_straight_z:
        ang = 0.5 * math.pi + ((s - 2 * len_straight_x - 2 * len_corner - len_straight_z) / len_corner) * (0.5 * math.pi)
        nx, ny = math.cos(ang), math.sin(ang)
        x, y = -inner_x + nx * r_eff, inner_z + ny * r_eff
    elif s < 2 * len_straight_x + 3 * len_corner + 2 * len_straight_z:
        t = (s - 2 * len_straight_x - 3 * len_corner - len_straight_z) / len_straight_z
        x = -(inner_x + r_eff)
        y = inner_z - t * len_straight_z
        nx, ny = -1.0, 0.0
    else:
        ang = math.pi + ((s - 2 * len_straight_x - 3 * len_corner - 2 * len_straight_z) / len_corner) * (0.5 * math.pi)
        nx, ny = math.cos(ang), math.sin(ang)
        x, y = -inner_x + nx * r_eff, -inner_z + ny * r_eff

    return x, y, nx, ny, total_perim


def build_curved_european_stadium_glb():
    """Builds a continuous 360-degree rounded-bowl UEFA-style stadium GLB + 3D bucket-seat & spectator placements."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    (
        terr_diff_p, terr_norm_p, _,
        tun_diff_p, tun_norm_p, _,
        walk_diff_p, walk_norm_p,
        roof_diff_p, roof_norm_p,
        fac_diff_p, fac_norm_p,
    ) = build_stadium_terrace_and_seat_textures()

    def make_mat(name, col, rough=0.7, metal=0.0, emit=None, tex_path=None, norm_path=None):
        m = bpy.data.materials.new(name=name)
        m.use_nodes = True
        nt = m.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*col, 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if emit:
            bsdf.inputs["Emission Color"].default_value = (*emit, 1.0)
            bsdf.inputs["Emission Strength"].default_value = 2.4
        if tex_path and os.path.exists(tex_path):
            t = nt.nodes.new("ShaderNodeTexImage")
            t.image = bpy.data.images.load(tex_path)
            if col != (1.0, 1.0, 1.0):
                mul = nt.nodes.new("ShaderNodeMixRGB")
                mul.blend_type = 'MULTIPLY'
                mul.inputs["Fac"].default_value = 1.0
                mul.inputs["Color2"].default_value = (*col, 1.0)
                nt.links.new(t.outputs["Color"], mul.inputs["Color1"])
                nt.links.new(mul.outputs["Color"], bsdf.inputs["Base Color"])
            else:
                nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
        if norm_path and os.path.exists(norm_path):
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = bpy.data.images.load(norm_path)
            tn.image.colorspace_settings.name = 'Non-Color'
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = 0.85
            nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
        return m

    mats = [
        make_mat("Mat_Arena_Concrete", (1.0, 1.0, 1.0), rough=0.86,
                 tex_path=os.path.join(PUBLIC_TEX, "stadium_concrete_dark_diff.jpg"),
                 norm_path=os.path.join(PUBLIC_TEX, "concrete_norm.jpg")),  # 0: Cool dark architectural slate concrete (zero sandy beige!)
        make_mat("Mat_Arena_Terraces", (1.0, 1.0, 1.0), rough=0.82,
                 tex_path=terr_diff_p, norm_path=terr_norm_p),  # 1
        make_mat("Mat_Arena_GlassVIP", (0.08, 0.14, 0.24), rough=0.08, metal=0.25, emit=(0.35, 0.26, 0.12)),  # 2
        make_mat("Mat_Arena_LED", (0.05, 0.22, 0.48), rough=0.25, emit=(0.12, 0.58, 0.95)),  # 3
        make_mat("Mat_Arena_Steel", (0.32, 0.36, 0.42), rough=0.36, metal=0.80,
                 norm_path=os.path.join(PUBLIC_TEX, "concrete_norm.jpg")),  # 4: Dark gunmetal structural steel (no bright white bars!)
        make_mat("Mat_Arena_RoofMembrane", (1.0, 1.0, 1.0), rough=0.40, metal=0.06,
                 tex_path=roof_diff_p, norm_path=roof_norm_p),  # 5
        make_mat("Mat_Arena_Floodlights", (1.0, 0.98, 0.92), rough=0.12, emit=(1.0, 0.97, 0.90)),  # 6
        make_mat("Mat_Arena_OuterFacade", (1.0, 1.0, 1.0), rough=0.38, metal=0.62,
                 tex_path=fac_diff_p, norm_path=fac_norm_p),  # 7
        make_mat("Mat_Arena_Walkway", (1.0, 1.0, 1.0), rough=0.78,
                 tex_path=walk_diff_p, norm_path=walk_norm_p),  # 8
        make_mat("Mat_Arena_TunnelPBR", (1.0, 1.0, 1.0), rough=0.85,
                 tex_path=tun_diff_p, norm_path=tun_norm_p),  # 9: Dark shadowed concrete tunnel walls/floor/ceiling
        make_mat("Mat_Arena_TunnelDeep", (0.18, 0.19, 0.22), rough=0.92,
                 tex_path=tun_diff_p, norm_path=tun_norm_p),  # 10: Deep pitch-dark rear tunnel recess
        make_mat("Mat_Arena_Jumbotron", (0.06, 0.14, 0.28), rough=0.18, emit=(0.20, 0.55, 0.92)),  # 11
        make_mat("Mat_Arena_Scoreboard", (0.05, 0.10, 0.22), rough=0.18, emit=(0.22, 0.65, 0.98)),  # 12
        make_mat("Mat_Arena_Carpet", (0.12, 0.15, 0.20), rough=0.85,
                 norm_path=os.path.join(PUBLIC_TEX, "fabric_norm.jpg")),  # 13: Dark charcoal rubberized players' walkout mat
    ]

    mesh = bpy.data.meshes.new("StadiumArenaMeshData")
    obj = bpy.data.objects.new("StadiumArena", mesh)
    bpy.context.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)

    bm = bmesh.new()
    uv_lay = bm.loops.layers.uv.verify()

    HALF_X = 58.2
    HALF_Z = 39.8
    CORNER_R = 18.5
    N_SEG = 96

    # Cross-section profile: list of (radial_d, height_z, mat_index_to_next, uv_v_scale)
    # Includes UEFA Category 4 Lower Perimeter Concourse Walk Area & Mid-Tier 360 Promenade Walkway!
    profile = [
        (0.0, 0.0, 0, 1.0),        # Pitch-side podium wall base
        (0.0, 1.05, 4, 1.0),       # Front safety parapet / glass balustrade rail
        (0.18, 1.05, 0, 1.0),      # Parapet inner drop
        (0.18, 0.82, 8, 1.0),      # 2.1m Lower Perimeter Concourse Walk Area (circulating 360 around pitch!)
        (2.28, 0.82, 0, 1.0),      # Inner walkway riser to Row 0
        (2.28, 1.35, 1, 0.125),    # First seating tier start
    ]
    # Tier 1 Lower Bowl: 12 sculpted stepped seating rows!
    d_cur, z_cur = 2.28, 1.35
    tier1_treads = []
    tier1_prof_start = len(profile) - 1
    for r in range(12):
        d_next = d_cur + 0.92
        profile.append((d_cur, z_cur, 1, 0.125))
        tier1_treads.append((d_cur + 0.48, z_cur + 0.43, 1))
        d_cur = d_next
        z_next = z_cur + 0.56
        profile.append((d_cur, z_cur, 1, 0.125))
        z_cur = z_next

    # Mid-Bowl 2.6m Wide 360 Concourse Promenade Walkway + 360 LED Ribbon + 2-Tier Glass VIP Hospitality Skyboxes!
    mid_walk_z = z_cur
    mid_walk_d = d_cur
    profile.extend([
        (d_cur, z_cur, 8, 1.0),                  # Mid-tier 360 Concourse Walk Area!
        (d_cur + 2.6, z_cur, 0, 1.0),            # Back of mid-tier promenade
        (d_cur + 2.6, z_cur + 1.05, 3, 1.0),     # Mid-tier 360 LED Fascia Ribbon!
        (d_cur + 2.8, z_cur + 1.05, 2, 1.0),     # Glass VIP Hospitality Skyboxes base
        (d_cur + 2.8, z_cur + 4.15, 0, 1.0),     # Glass VIP Hospitality Skyboxes ceiling
        (d_cur + 1.2, z_cur + 4.45, 4, 1.0),     # Upper bowl cantilever balcony balustrade!
        (d_cur + 1.4, z_cur + 4.45, 8, 1.0),     # Upper bowl front walkway aisle!
        (d_cur + 3.0, z_cur + 4.45, 1, 0.125),   # Upper bowl Row 0 start
    ])

    # Tier 2 Upper Bowl: 14 steeper monumental seating rows!
    d_cur = d_cur + 3.0
    z_cur = z_cur + 4.45
    tier2_treads = []
    tier2_prof_start = len(profile) - 1
    for r in range(14):
        d_next = d_cur + 0.90
        profile.append((d_cur, z_cur, 1, 0.125))
        tier2_treads.append((d_cur + 0.46, z_cur + 0.43, 2))
        d_cur = d_next
        z_next = z_cur + 0.70
        profile.append((d_cur, z_cur, 1, 0.125))
        z_cur = z_next

    # Upper Crown Concourse Walkway + Sweeping Translucent Roof Canopy + 360 Floodlight Catwalk + Architectural Facade!
    upper_crown_z = z_cur
    roof_top_z = z_cur + 3.8
    roof_inner_d = 3.6
    outer_max_d = d_cur + 2.8
    profile.extend([
        (d_cur, z_cur, 8, 1.0),                      # Upper crown panoramic walkway!
        (d_cur + 2.4, z_cur, 0, 1.0),                # Crown parapet wall
        (d_cur + 2.4, roof_top_z, 5, 1.0),           # Outer roof crown -> PTFE Roof Membrane
        (roof_inner_d, roof_top_z - 1.35, 6, 1.0),   # Inner oculus edge -> 360 Floodlight Projector Ring!
        (roof_inner_d, roof_top_z - 1.95, 5, 1.0),   # Floodlight face -> Under-roof acoustic soffit
        (d_cur + 2.0, z_cur + 2.0, 7, 1.0),          # Soffit back -> Sculpted curved metallic outer stadium facade!
        (outer_max_d + 1.2, 13.0, 7, 1.0),
        (d_cur + 2.2, 0.0, 0, 1.0),
    ])

    # Identify STRICTLY ORTHOGONAL Straight-Stand segments ONLY (NEVER place tunnels on diagonal curved corners!)
    # A segment [s_i -> s_next] is strictly orthogonal only if BOTH endpoints share the exact axis-aligned normal (|nx|>0.999 or |ny|>0.999)!
    seg_coords = []
    for s_i in range(N_SEG):
        th = (s_i / N_SEG) * 2.0 * math.pi
        xb, yb, nx, ny, perim = ring_point(th, HALF_X, HALF_Z, CORNER_R, 0.0)
        seg_coords.append((xb, yb, nx, ny, th))

    def is_strictly_orthogonal_seg(i):
        in_x = HALF_X - CORNER_R - 2.5
        in_z = HALF_Z - CORNER_R - 2.5
        x0, y0, nx0, ny0, _ = seg_coords[i]
        x1, y1, nx1, ny1, _ = seg_coords[(i + 1) % N_SEG]
        on_ns = abs(ny0) > 0.999 and abs(ny1) > 0.999 and abs(x0) < in_x and abs(x1) < in_x
        on_ew = abs(nx0) > 0.999 and abs(nx1) > 0.999 and abs(y0) < in_z and abs(y1) < in_z
        return on_ns or on_ew

    north_straight = [i for i in range(N_SEG) if is_strictly_orthogonal_seg(i) and seg_coords[i][1] > 25.0]
    south_straight = [i for i in range(N_SEG) if is_strictly_orthogonal_seg(i) and seg_coords[i][1] < -25.0]
    east_straight = [i for i in range(N_SEG) if is_strictly_orthogonal_seg(i) and seg_coords[i][0] > 35.0]
    west_straight = [i for i in range(N_SEG) if is_strictly_orthogonal_seg(i) and seg_coords[i][0] < -35.0]

    # Central North Players' Tunnel (strictly centered on North straight stand, 100% orthogonal to touchline!)
    north_mid_seg = min(north_straight, key=lambda i: abs(0.5 * (seg_coords[i][0] + seg_coords[(i + 1) % N_SEG][0])))
    player_tunnel_segs = {north_mid_seg}

    def pick_even_straight(lst, count, exclude_set):
        usable = [i for i in lst if i not in exclude_set and (i - 1) % N_SEG not in exclude_set and (i + 1) % N_SEG not in exclude_set]
        if not usable or count <= 0:
            return []
        if len(usable) <= count:
            return usable[:1]
        out = []
        for c_i in range(count):
            pos = int(round((c_i + 0.5) * len(usable) / count - 0.5))
            pos = max(0, min(len(usable) - 1, pos))
            out.append(usable[pos])
        return out

    # Strictly orthogonal Audience Vomitory Tunnels on North, South, East, and West straight stands ONLY!
    lower_vom_segs = set(
        pick_even_straight(north_straight, 4, player_tunnel_segs)
        + pick_even_straight(south_straight, 4, set())
        + pick_even_straight(east_straight, 2, set())
        + pick_even_straight(west_straight, 2, set())
    )
    upper_vom_segs = set(
        pick_even_straight(north_straight, 3, lower_vom_segs)
        + pick_even_straight(south_straight, 3, lower_vom_segs)
        + pick_even_straight(east_straight, 1, lower_vom_segs)
        + pick_even_straight(west_straight, 1, lower_vom_segs)
    )

    # Profile index windows carved open to create 100% FLUSH rectangular recessed stairwell tunnels!
    pt_p_top = tier1_prof_start + 6
    pt_p_range = set(range(0, pt_p_top))
    # Lower audience vomitories cut rows 3..7 of Tier 1 (8 profile segments = 4 complete rows)
    lv_p_lo, lv_p_hi = tier1_prof_start + 6, tier1_prof_start + 14
    lv_p_range = set(range(lv_p_lo, lv_p_hi))
    # Upper audience vomitories cut rows 3..7 of Tier 2
    uv_p_lo, uv_p_hi = tier2_prof_start + 6, tier2_prof_start + 14
    uv_p_range = set(range(uv_p_lo, uv_p_hi))

    # Generate 96xlen(profile) vertex grid around 360-degree arena
    rings = []
    for s_i in range(N_SEG):
        theta = (s_i / N_SEG) * 2.0 * math.pi
        col_verts = []
        for d_off, hz, _, _ in profile:
            x, y, _, _, perim = ring_point(theta, HALF_X, HALF_Z, CORNER_R, d_off)
            col_verts.append((bm.verts.new((x, y, hz)), perim * (s_i / N_SEG)))
        rings.append(col_verts)

    def add_uv_face(verts_quad, mat_i, uvs_quad=None, smooth=False):
        try:
            fc = bm.faces.new(verts_quad)
            fc.material_index = mat_i
            fc.smooth = smooth
            q_uvs = uvs_quad or [(0, 0), (1, 0), (1, 1), (0, 1)]
            for lp, uv in zip(fc.loops, q_uvs):
                lp[uv_lay].uv = uv
            return fc
        except ValueError:
            return None

    n_prof = len(profile)
    for s_i in range(N_SEG):
        s_next = (s_i + 1) % N_SEG
        u0_base = s_i / N_SEG
        u1_base = (s_i + 1) / N_SEG
        for p_i in range(n_prof - 1):
            # Carve open real 3D mouths for Players' Tunnel & 18 Audience Vomitory Tunnels!
            if s_i in player_tunnel_segs and p_i in pt_p_range:
                continue
            if s_i in lower_vom_segs and p_i in lv_p_range:
                continue
            if s_i in upper_vom_segs and p_i in uv_p_range:
                continue

            v00, _ = rings[s_i][p_i]
            v10, _ = rings[s_next][p_i]
            v11, _ = rings[s_next][p_i + 1]
            v01, _ = rings[s_i][p_i + 1]
            mat_idx = profile[p_i][2]
            try:
                f = bm.faces.new((v00, v10, v11, v01))
                f.material_index = mat_idx
                f.smooth = mat_idx in (2, 3, 5, 7)
            except ValueError:
                continue

            if mat_idx == 1:
                u0 = u0_base * 24.0
                u1 = u1_base * 24.0
                is_riser = abs(v01.co.z - v00.co.z) > 0.05
                v_lo, v_hi = (0.58, 1.00) if is_riser else (0.00, 0.58)
                uvs = [(u0, v_lo), (u1, v_lo), (u1, v_hi), (u0, v_hi)]
            elif mat_idx == 8:
                # Concourse Promenade Walkways: proper 1-tile-per-4m arc tiling!
                u0 = u0_base * 96.0
                u1 = u1_base * 96.0
                uvs = [(u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0)]
            elif mat_idx in (5, 7):
                # Roof PTFE membrane & Diagrid Outer Facade: clean proportional architectural panel tiling
                u0 = u0_base * 48.0
                u1 = u1_base * 48.0
                uvs = [(u0, 0.0), (u1, 0.0), (u1, 2.5), (u0, 2.5)]
            else:
                u0 = u0_base * 48.0
                u1 = u1_base * 48.0
                uvs = [(u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0)]
            for loop, uv in zip(f.loops, uvs):
                loop[uv_lay].uv = uv

    # Build 100% FLUSH, STRICTLY ORTHOGONAL Dark Recessed Audience Vomitory Tunnels!
    #   - ZERO protruding diagonal curb walls above the stepped seating slope!
    #   - Left & right cheek walls drop straight vertically down from each exact step vertex rings[s][p_k] to z_floor!
    #   - Horizontal dark tunnel floor runs straight back under the vertical doorway cut into Row 7 into a deep dark corridor!
    def build_vomitory_portal(s_idx, p_lo, p_hi):
        s_nxt = (s_idx + 1) % N_SEG
        v_lo_L = rings[s_idx][p_lo][0]
        v_lo_R = rings[s_nxt][p_lo][0]
        v_hi_L = rings[s_idx][p_hi][0]
        v_hi_R = rings[s_nxt][p_hi][0]
        z_floor = v_lo_L.co.z
        z_top = v_hi_L.co.z

        # Exact orthogonal outward normal of this straight stand!
        _, _, nx, ny, _ = seg_coords[s_idx]
        deep_dist = 7.5

        # 1. Exact Step-Matched Vertical Left & Right Cheek Walls (100% flush with concrete steps — ZERO diagonal wedge protruding above steps!)
        for side_ring, flip_n in [(s_idx, False), (s_nxt, True)]:
            for p_k in range(p_lo, p_hi):
                rt0 = rings[side_ring][p_k][0]
                rt1 = rings[side_ring][p_k + 1][0]
                rb0 = bm.verts.new((rt0.co.x, rt0.co.y, z_floor))
                rb1 = bm.verts.new((rt1.co.x, rt1.co.y, z_floor))
                # Only horizontal treads create lateral area when projected vertically to z_floor
                if (Vector((rt1.co.x - rt0.co.x, rt1.co.y - rt0.co.y))).length > 0.02 and (rt0.co.z > z_floor + 0.02 or rt1.co.z > z_floor + 0.02):
                    u_a = (p_k - p_lo) * 0.25
                    u_b = u_a + 0.25
                    v_t0 = 0.31 + min(0.41, ((rt0.co.z - z_floor) / max(0.5, z_top - z_floor)) * 0.41)
                    v_t1 = 0.31 + min(0.41, ((rt1.co.z - z_floor) / max(0.5, z_top - z_floor)) * 0.41)
                    if not flip_n:
                        add_uv_face((rb0, rb1, rt1, rt0), 9, [(u_a, 0.31), (u_b, 0.31), (u_b, v_t1), (u_a, v_t0)])
                    else:
                        add_uv_face((rb1, rb0, rt0, rt1), 9, [(u_b, 0.31), (u_a, 0.31), (u_a, v_t0), (u_b, v_t1)])

        # 2. Orthogonal Rectangular Portal Opening at Back of Well (v_hi_L/R at z_floor .. z_top) + Deep Dark Interior Corridor!
        m_fl_L = bm.verts.new((v_hi_L.co.x, v_hi_L.co.y, z_floor))
        m_fl_R = bm.verts.new((v_hi_R.co.x, v_hi_R.co.y, z_floor))
        b_fl_L = bm.verts.new((v_hi_L.co.x + nx * deep_dist, v_hi_L.co.y + ny * deep_dist, z_floor))
        b_fl_R = bm.verts.new((v_hi_R.co.x + nx * deep_dist, v_hi_R.co.y + ny * deep_dist, z_floor))

        z_arch = z_top - 0.28  # Clean dark concrete lintel header flush under the upper row tread!
        m_ce_L = bm.verts.new((v_hi_L.co.x, v_hi_L.co.y, z_arch))
        m_ce_R = bm.verts.new((v_hi_R.co.x, v_hi_R.co.y, z_arch))
        b_ce_L = bm.verts.new((v_hi_L.co.x + nx * deep_dist, v_hi_L.co.y + ny * deep_dist, z_arch))
        b_ce_R = bm.verts.new((v_hi_R.co.x + nx * deep_dist, v_hi_R.co.y + ny * deep_dist, z_arch))

        # Flush dark concrete header beam bridging between m_ce_L..R and v_hi_L..R (uses dark tunnel PBR map — zero light eyebrow bar!)
        add_uv_face((m_ce_L, m_ce_R, v_hi_R, v_hi_L), 9, [(0.08, 0.34), (0.32, 0.34), (0.32, 0.70), (0.08, 0.70)])

        # Forecourt well floor (v_lo -> m_fl) + deep dark interior corridor floor (m_fl -> b_fl, u: 0 -> 1 fades into deep shadow!)
        add_uv_face((v_lo_L, v_lo_R, m_fl_R, m_fl_L), 9, [(0.0, 0.02), (0.0, 0.28), (0.35, 0.28), (0.35, 0.02)])
        add_uv_face((m_fl_L, m_fl_R, b_fl_R, b_fl_L), 9, [(0.35, 0.02), (0.35, 0.28), (1.0, 0.28), (1.0, 0.02)])

        # Deep dark tunnel ceiling, side walls & pitch-dark concourse back wall
        add_uv_face((m_ce_L, b_ce_L, b_ce_R, m_ce_R), 9, [(0.25, 0.75), (1.0, 0.75), (1.0, 0.99), (0.25, 0.99)])
        add_uv_face((m_fl_L, b_fl_L, b_ce_L, m_ce_L), 9, [(0.25, 0.31), (1.0, 0.31), (1.0, 0.73), (0.25, 0.73)])
        add_uv_face((m_fl_R, m_ce_R, b_ce_R, b_fl_R), 9, [(0.25, 0.31), (0.25, 0.73), (1.0, 0.73), (1.0, 0.31)])
        add_uv_face((b_fl_L, b_fl_R, b_ce_R, b_ce_L), 10, [(0.85, 0.31), (1.0, 0.31), (1.0, 0.73), (0.85, 0.73)])

    for s_v in lower_vom_segs:
        build_vomitory_portal(s_v, lv_p_lo, lv_p_hi)
    for s_v in upper_vom_segs:
        build_vomitory_portal(s_v, uv_p_lo, uv_p_hi)

    # Build STRICTLY ORTHOGONAL, FLUSH, DARK RECESSED Central Players' Tunnel (North Main Stand x=0)!
    s_pt_L = north_mid_seg
    s_pt_R = (north_mid_seg + 1) % N_SEG
    v_pt_fL = rings[s_pt_L][0][0]
    v_pt_fR = rings[s_pt_R][0][0]
    v_pt_tL = rings[s_pt_L][pt_p_top][0]
    v_pt_tR = rings[s_pt_R][pt_p_top][0]
    z_pt_top = v_pt_tL.co.z
    z_pt_clear = z_pt_top - 0.36
    _, _, p_nx, p_ny, _ = seg_coords[north_mid_seg]
    pt_deep = 15.0

    # 1. Exact Step-Matched Left & Right Concrete Reveal Cheek Walls (100% flush with surrounding steps!)
    for side_s, flip_w in [(s_pt_L, False), (s_pt_R, True)]:
        for p_k in range(pt_p_top):
            rv0 = rings[side_s][p_k][0]
            rv1 = rings[side_s][p_k + 1][0]
            bv0 = bm.verts.new((rv0.co.x, rv0.co.y, 0.015))
            bv1 = bm.verts.new((rv1.co.x, rv1.co.y, 0.015))
            if (Vector((rv1.co.x - rv0.co.x, rv1.co.y - rv0.co.y))).length > 0.02 and (rv0.co.z > 0.03 or rv1.co.z > 0.03):
                q = (bv0, bv1, rv1, rv0) if not flip_w else (bv1, bv0, rv0, rv1)
                add_uv_face(q, 9, [(0.15, 0.31), (0.35, 0.31), (0.35, 0.68), (0.15, 0.68)])

    # 2. Recessed Concrete Portal Header under Row 3 (NO protruding white bar, flush at Row 3 riser!)
    m_pt_flL = bm.verts.new((v_pt_tL.co.x, v_pt_tL.co.y, 0.015))
    m_pt_flR = bm.verts.new((v_pt_tR.co.x, v_pt_tR.co.y, 0.015))
    b_pt_flL = bm.verts.new((v_pt_tL.co.x + p_nx * pt_deep, v_pt_tL.co.y + p_ny * pt_deep, 0.015))
    b_pt_flR = bm.verts.new((v_pt_tR.co.x + p_nx * pt_deep, v_pt_tR.co.y + p_ny * pt_deep, 0.015))

    m_pt_ceL = bm.verts.new((v_pt_tL.co.x, v_pt_tL.co.y, z_pt_clear))
    m_pt_ceR = bm.verts.new((v_pt_tR.co.x, v_pt_tR.co.y, z_pt_clear))
    b_pt_ceL = bm.verts.new((v_pt_tL.co.x + p_nx * pt_deep, v_pt_tL.co.y + p_ny * pt_deep, z_pt_clear))
    b_pt_ceR = bm.verts.new((v_pt_tR.co.x + p_nx * pt_deep, v_pt_tR.co.y + p_ny * pt_deep, z_pt_clear))

    add_uv_face((m_pt_ceL, m_pt_ceR, v_pt_tR, v_pt_tL), 9, [(0.08, 0.34), (0.32, 0.34), (0.32, 0.70), (0.08, 0.70)])

    # 3. Dark Shadowed Players' Tunnel Floor, Walls, Ceiling & Deep Dressing-Room Shadow Backplane (u: 0.1 -> 1.0 depth fade!)
    f_pt_flL = bm.verts.new((v_pt_fL.co.x, v_pt_fL.co.y, 0.015))
    f_pt_flR = bm.verts.new((v_pt_fR.co.x, v_pt_fR.co.y, 0.015))
    add_uv_face((f_pt_flL, f_pt_flR, m_pt_flR, m_pt_flL), 9, [(0.05, 0.02), (0.05, 0.28), (0.30, 0.28), (0.30, 0.02)])
    add_uv_face((m_pt_flL, m_pt_flR, b_pt_flR, b_pt_flL), 9, [(0.30, 0.02), (0.30, 0.28), (1.0, 0.28), (1.0, 0.02)])
    add_uv_face((m_pt_ceL, b_pt_ceL, b_pt_ceR, m_pt_ceR), 9, [(0.25, 0.75), (1.0, 0.75), (1.0, 0.99), (0.25, 0.99)])
    add_uv_face((m_pt_flL, b_pt_flL, b_pt_ceL, m_pt_ceL), 9, [(0.25, 0.31), (1.0, 0.31), (1.0, 0.73), (0.25, 0.73)])
    add_uv_face((m_pt_flR, m_pt_ceR, b_pt_ceR, b_pt_flR), 9, [(0.25, 0.31), (0.25, 0.73), (1.0, 0.73), (1.0, 0.31)])
    add_uv_face((b_pt_flL, b_pt_flR, b_pt_ceR, b_pt_ceL), 10, [(0.88, 0.31), (1.0, 0.31), (1.0, 0.73), (0.88, 0.73)])

    # Add 48 Radial Structural Steel Space-Frame Cantilever Roof Ribs + Discrete Roof Floodlight Projector Pods!
    for s_i in range(0, N_SEG, 2):
        theta = (s_i / N_SEG) * 2.0 * math.pi
        x0, y0, nx, ny, _ = ring_point(theta, HALF_X, HALF_Z, CORNER_R, roof_inner_d)
        x1, y1, _, _, _ = ring_point(theta, HALF_X, HALF_Z, CORNER_R, d_cur + 2.4)
        tx, ty = -ny * 0.26, nx * 0.26
        z_in = roof_top_z - 2.25
        z_out = roof_top_z - 0.35
        b0 = bm.verts.new((x0 - tx, y0 - ty, z_in))
        b1 = bm.verts.new((x0 + tx, y0 + ty, z_in))
        b2 = bm.verts.new((x1 + tx, y1 + ty, z_out - 0.85))
        b3 = bm.verts.new((x1 - tx, y1 - ty, z_out - 0.85))
        t0 = bm.verts.new((x0 - tx, y0 - ty, z_in + 0.90))
        t1 = bm.verts.new((x0 + tx, y0 + ty, z_in + 0.90))
        t2 = bm.verts.new((x1 + tx, y1 + ty, z_out + 0.25))
        t3 = bm.verts.new((x1 - tx, y1 - ty, z_out + 0.25))
        for quad in [(b0, b1, b2, b3), (t0, t3, t2, t1), (b0, b3, t3, t0), (b1, t1, t2, b2)]:
            add_uv_face(quad, 4)

        # High-Intensity Roof Catwalk Floodlight Projector Bank Pod every 4th segment
        if s_i % 4 == 0:
            fx0 = bm.verts.new((x0 - tx * 2.2, y0 - ty * 2.2, z_in - 0.55))
            fx1 = bm.verts.new((x0 + tx * 2.2, y0 + ty * 2.2, z_in - 0.55))
            fx2 = bm.verts.new((x0 + tx * 2.2, y0 + ty * 2.2, z_in + 0.15))
            fx3 = bm.verts.new((x0 - tx * 2.2, y0 - ty * 2.2, z_in + 0.15))
            add_uv_face((fx0, fx1, fx2, fx3), 6)

    # Add 4 Iconic Towering Corner Broadcast Floodlight Masts & Multi-Lamp Projector Arrays!
    for sx_c in (-1.0, 1.0):
        for sy_c in (-1.0, 1.0):
            ang_c = math.atan2(sy_c, sx_c)
            if ang_c < 0:
                ang_c += 2.0 * math.pi
            # Snap to corner arc midpoint
            mx = sx_c * (HALF_X - CORNER_R + (CORNER_R + d_cur + 1.8) * 0.7071)
            my = sy_c * (HALF_Z - CORNER_R + (CORNER_R + d_cur + 1.8) * 0.7071)
            mast_top = roof_top_z + 11.5
            mw = 0.65
            # Vertical steel lattice tower pylon
            m_b = [
                bm.verts.new((mx - mw, my - mw, upper_crown_z)),
                bm.verts.new((mx + mw, my - mw, upper_crown_z)),
                bm.verts.new((mx + mw, my + mw, upper_crown_z)),
                bm.verts.new((mx - mw, my + mw, upper_crown_z)),
            ]
            m_t = [
                bm.verts.new((mx - mw * 0.7, my - mw * 0.7, mast_top)),
                bm.verts.new((mx + mw * 0.7, my - mw * 0.7, mast_top)),
                bm.verts.new((mx + mw * 0.7, my + mw * 0.7, mast_top)),
                bm.verts.new((mx - mw * 0.7, my + mw * 0.7, mast_top)),
            ]
            for k in range(4):
                kn = (k + 1) % 4
                add_uv_face((m_b[k], m_b[kn], m_t[kn], m_t[k]), 4)

            # Tilted 8.4m x 4.2m Stadium Floodlight Head Bank aimed toward pitch center (0, 0)!
            to_p = Vector((-mx, -my, 0.0)).normalized()
            lat = Vector((-to_p.y, to_p.x, 0.0)) * 4.2
            fp_lo = mast_top - 3.6
            fp_hi = mast_top + 0.8
            fh0 = bm.verts.new((mx - lat.x + to_p.x * 0.8, my - lat.y + to_p.y * 0.8, fp_lo))
            fh1 = bm.verts.new((mx + lat.x + to_p.x * 0.8, my + lat.y + to_p.y * 0.8, fp_lo))
            fh2 = bm.verts.new((mx + lat.x - to_p.x * 0.4, my + lat.y - to_p.y * 0.4, fp_hi))
            fh3 = bm.verts.new((mx - lat.x - to_p.x * 0.4, my - lat.y - to_p.y * 0.4, fp_hi))
            bh0 = bm.verts.new((mx - lat.x - to_p.x * 0.3, my - lat.y - to_p.y * 0.3, fp_lo))
            bh1 = bm.verts.new((mx + lat.x - to_p.x * 0.3, my + lat.y - to_p.y * 0.3, fp_lo))
            bh2 = bm.verts.new((mx + lat.x - to_p.x * 1.1, my + lat.y - to_p.y * 1.1, fp_hi))
            bh3 = bm.verts.new((mx - lat.x - to_p.x * 1.1, my - lat.y - to_p.y * 1.1, fp_hi))
            add_uv_face((fh0, fh1, fh2, fh3), 6)
            add_uv_face((bh1, bh0, bh3, bh2), 4)

    # Add 2 Giant Suspended 16:9 Ultra-HD Stadium Video Screens (West -X & East +X) with Live Broadcast UVs!
    for sgn in (-1.0, 1.0):
        jx = sgn * (HALF_X + 4.2)
        jz = roof_top_z - 5.2
        hw, hh, hd = 0.42, 8.6, 4.8  # 17.2m wide x 9.6m tall giant stadium display!
        c_box = [
            bm.verts.new((jx - hw, -hh, jz - hd)),
            bm.verts.new((jx + hw, -hh, jz - hd)),
            bm.verts.new((jx + hw, hh, jz - hd)),
            bm.verts.new((jx - hw, hh, jz - hd)),
            bm.verts.new((jx - hw, -hh, jz + hd)),
            bm.verts.new((jx + hw, -hh, jz + hd)),
            bm.verts.new((jx + hw, hh, jz + hd)),
            bm.verts.new((jx - hw, hh, jz + hd)),
        ]
        # Screen face pointing inward toward pitch center gets Mat_Arena_Jumbotron (11) with clean upright [0..1] UVs!
        if sgn > 0:
            add_uv_face((c_box[0], c_box[3], c_box[7], c_box[4]), 11, [(0, 0), (1, 0), (1, 1), (0, 1)])
            add_uv_face((c_box[1], c_box[5], c_box[6], c_box[2]), 4)
        else:
            add_uv_face((c_box[1], c_box[5], c_box[6], c_box[2]), 11, [(1, 1), (1, 0), (0, 0), (0, 1)])
            add_uv_face((c_box[0], c_box[3], c_box[7], c_box[4]), 4)
        add_uv_face((c_box[0], c_box[1], c_box[2], c_box[3]), 4)
        add_uv_face((c_box[4], c_box[7], c_box[6], c_box[5]), 4)
        # Steel suspension gantry struts up to roof canopy
        for sy_s in (-hh * 0.65, hh * 0.65):
            s0 = bm.verts.new((jx - 0.18, sy_s - 0.18, jz + hd))
            s1 = bm.verts.new((jx + 0.18, sy_s + 0.18, jz + hd))
            s2 = bm.verts.new((jx + 0.18, sy_s + 0.18, roof_top_z - 1.1))
            s3 = bm.verts.new((jx - 0.18, sy_s - 0.18, roof_top_z - 1.1))
            add_uv_face((s0, s1, s2, s3), 4)

    # Add Central North Roof-Fascia Digital Stadium Scoreboard (18.4m x 3.0m) facing main TV Broadcast Camera!
    sb_y = HALF_Z + 3.8
    sb_z = roof_top_z - 3.6
    sb_hw, sb_hd, sb_hh = 9.2, 0.35, 1.55
    sb_v = [
        bm.verts.new((-sb_hw, sb_y - sb_hd, sb_z - sb_hh)),
        bm.verts.new((sb_hw, sb_y - sb_hd, sb_z - sb_hh)),
        bm.verts.new((sb_hw, sb_y - sb_hd, sb_z + sb_hh)),
        bm.verts.new((-sb_hw, sb_y - sb_hd, sb_z + sb_hh)),
        bm.verts.new((-sb_hw, sb_y + sb_hd, sb_z - sb_hh)),
        bm.verts.new((sb_hw, sb_y + sb_hd, sb_z - sb_hh)),
        bm.verts.new((sb_hw, sb_y + sb_hd, sb_z + sb_hh)),
        bm.verts.new((-sb_hw, sb_y + sb_hd, sb_z + sb_hh)),
    ]
    # Front face (-Y in Blender -> +Z in Three.js facing pitch & broadcast camera!) gets Mat_Arena_Scoreboard (12)
    add_uv_face((sb_v[1], sb_v[0], sb_v[3], sb_v[2]), 12, [(1, 0), (0, 0), (0, 1), (1, 1)])
    add_uv_face((sb_v[4], sb_v[5], sb_v[6], sb_v[7]), 4)
    add_uv_face((sb_v[3], sb_v[2], sb_v[6], sb_v[7]), 4)
    add_uv_face((sb_v[0], sb_v[1], sb_v[5], sb_v[4]), 4)

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    # Export Stadium GLB
    os.makedirs(PUBLIC_MODELS, exist_ok=True)
    out_stad = os.path.join(PUBLIC_MODELS, "stadium_arena.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_stad,
        export_format='GLB',
        export_yup=True,
    )
    print(f"[SUCCESS] Exported Curved 360-Deg Stadium GLB ({os.path.getsize(out_stad)/1024:.1f} KB) -> {out_stad}")

    # Export physical 3D stadium chairs (stadium_all_seats.json) + occupied 3D spectator seats (stadium_seats.json)!
    # Note: Blender (x_bl, y_bl, z_bl) -> Three.js (x_bl, z_bl, -y_bl)!
    all_chairs_out = []
    seats_out = []
    all_treads = tier1_treads + tier2_treads

    seed = 202612
    def rand():
        nonlocal seed
        seed = (seed * 16807) % 2147483647
        return (seed - 1) / 2147483646

    def wrap_pi(a):
        while a > math.pi:
            a -= 2.0 * math.pi
        while a < -math.pi:
            a += 2.0 * math.pi
        return a

    for row_idx, (d_seat, z_seat, tier_num) in enumerate(all_treads):
        _, _, _, _, perim = ring_point(0.0, HALF_X, HALF_Z, CORNER_R, d_seat)
        # Optimized 0.80m bucket-seat spacing (~11,400 physical 3D chairs + ~4,700 spectators — smooth 60FPS!)
        n_around = int(perim / 0.80)
        aisle_mod = max(16, n_around // 24)
        t1_row = row_idx if tier_num == 1 else -1
        t2_row = (row_idx - 12) if tier_num == 2 else -1

        for k in range(n_around):
            # Leave clean concrete vomitory stairways aligned vertically up every tier!
            if (k % aisle_mod) in (0, 1):
                continue

            theta = (k / n_around) * 2.0 * math.pi
            seg_i = int((theta / (2.0 * math.pi)) * N_SEG) % N_SEG

            # Keep seats & spectators clear of the orthogonal Players' Tunnel & all Audience Vomitory Tunnels!
            if seg_i in player_tunnel_segs and tier_num == 1 and t1_row <= 3:
                continue
            if seg_i in lower_vom_segs and tier_num == 1 and 2 <= t1_row <= 8:
                continue
            if seg_i in upper_vom_segs and tier_num == 2 and 2 <= t2_row <= 8:
                continue

            xb, yb, nx, ny, _ = ring_point(theta, HALF_X, HALF_Z, CORNER_R, d_seat)
            # Three.js floor tread coordinates: X = xb, Y = z_seat - 0.43 (exact concrete tread floor), Z = -yb
            tx, ty, tz = round(xb, 2), round(z_seat - 0.43, 2), round(-yb, 2)

            chair_yaw = round(math.atan2(-nx, ny), 3)

            is_vip_midfield = (tier_num == 1 and row_idx >= 8 and abs(tx) < 18.0)
            is_white_stripe = (row_idx in (2, 9, 15, 22) and ((k // 3) % 5 == 0)) or (((row_idx * 11 + k * 7) % 29) == 0)
            if is_vip_midfield:
                seat_color_code = 3
            elif is_white_stripe:
                seat_color_code = 2
            elif (row_idx + (k // 6)) % 3 == 0:
                seat_color_code = 1
            else:
                seat_color_code = 0

            all_chairs_out.append([tx, ty, tz, chair_yaw, tier_num, seat_color_code])

            occ_prob = 0.46 if tier_num == 1 else 0.34
            if rand() > occ_prob:
                continue

            # Spectator sits squarely in the 3D chair with a natural slight 18% turn toward pitch center
            center_yaw = math.atan2(-tx, -tz)
            fan_yaw = round(chair_yaw + wrap_pi(center_yaw - chair_yaw) * 0.18, 3)

            # Encode supporter role in pose/sector slot:
            #   0 = Home Standard Seated Fan
            #   1 = Home Passionate Ultra (behind West -X goal & lower curve — more frequent chants/claps)
            #   2 = Away Supporter Sector (NE corner bowl: tx > 24 and tz < -14)
            is_away_sector = (tx > 26.0 and tz < -12.0)
            is_home_ultra = (tx < -52.0 and tier_num == 1)
            sector_code = 2 if is_away_sector else (1 if is_home_ultra else 0)
            seats_out.append([tx, ty, tz, fan_yaw, tier_num, sector_code])

    all_chairs_path = os.path.join(PUBLIC_MODELS, "stadium_all_seats.json")
    with open(all_chairs_path, "w", encoding="utf-8") as f:
        json.dump(all_chairs_out, f)

    seats_json_path = os.path.join(PUBLIC_MODELS, "stadium_seats.json")
    with open(seats_json_path, "w", encoding="utf-8") as f:
        json.dump(seats_out, f)
    print(f"[SUCCESS] Exported {len(all_chairs_out)} 3D stadium chairs + {len(seats_out)} occupied spectator seats!")

    build_3d_stadium_seat_glb()


def main():
    build_curved_european_stadium_glb()


if __name__ == "__main__":
    main()
