import bpy, numpy as np, json, struct
bpy.ops.import_scene.gltf(filepath=r"C:\Users\AME\3Dtest\public\assets\models\soccer_athlete.glb")
arm = bpy.data.objects['SoccerArmature']
arm.data.pose_position = 'REST'
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()

def world_verts(name):
    o = bpy.data.objects[name]
    ev = o.evaluated_get(dg)
    me = ev.to_mesh()
    mw = np.array(o.matrix_world)
    co = np.array([v.co for v in me.vertices])
    co = co @ mw[:3, :3].T + mw[:3, 3]
    return o, ev, me, co

_, _, eme, eco = world_verts('AthleteEyes')
L = eco[eco[:, 0] < eco[:, 0].mean()].mean(0)
R = eco[eco[:, 0] >= eco[:, 0].mean()].mean(0)
if L[0] > R[0]: L, R = R, L
E = (L + R) / 2
d = np.linalg.norm(R - L)
print('EYES', L, R, 'd', d)
_, _, tme, tco = world_verts('AthleteTeeth')
T = tco.mean(0)
print('TEETH center ey', -(T[2] - E[2]) / d, 'ex', (T[0] - E[0]) / d, 'front y', tco[:, 1].min(), 'eye y', E[1])

so, sev, sme, sco = world_verts('AthleteBodySkin')
mw = np.array(so.matrix_world)
nrm = np.array([v.normal for v in sme.vertices]) @ mw[:3, :3].T
nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9
ex = (sco[:, 0] - E[0]) / d
ey = -(sco[:, 2] - E[2]) / d
depth = (sco[:, 1] - E[1]) / d
facing = -nrm[:, 1]
headmask = (np.abs(ex) < 2.6) & (ey > -3.2) & (ey < 3.6) & (depth < 1.2)
nose_i = np.where(headmask & (np.abs(ex) < 0.3) & (ey > 0) & (ey < 1.5))[0]
ni = nose_i[np.argmin(sco[nose_i, 1])]
print('NOSE tip ey', ey[ni], 'ex', ex[ni], 'depth', depth[ni])
ch = np.where(headmask & (np.abs(ex) < 0.2) & (facing > 0.2))[0]
print('lowest frontal ey (chin approx)', ey[ch].max())

uvl = sme.uv_layers.active.data
sme.calc_loop_triangles()
X0, Y0, X1, Y1 = 680, 300, 1024, 760
W, H = X1 - X0, Y1 - Y0
out = np.full((H, W, 3), -32768, dtype=np.int16)
zbuf = np.full((H, W), 1e9)
cnt = 0
for tri in sme.loop_triangles:
    vs = tri.vertices
    if not all(headmask[v] for v in vs):
        continue
    uv = np.array([uvl[l].uv for l in tri.loops])
    px = uv[:, 0] * 1024 - X0
    py = (1 - uv[:, 1]) * 1024 - Y0
    if px.min() < 0 or py.min() < 0 or px.max() >= W or py.max() >= H:
        continue
    cnt += 1
    xa, xb = int(np.floor(px.min())), int(np.ceil(px.max()))
    ya, yb = int(np.floor(py.min())), int(np.ceil(py.max()))
    gx, gy = np.meshgrid(np.arange(xa, xb + 1) + 0.5, np.arange(ya, yb + 1) + 0.5)
    x0, y0 = px[0], py[0]
    x1, y1 = px[1], py[1]
    x2, y2 = px[2], py[2]
    den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
    if abs(den) < 1e-9:
        continue
    a = ((y1 - y2) * (gx - x2) + (x2 - x1) * (gy - y2)) / den
    b = ((y2 - y0) * (gx - x2) + (x0 - x2) * (gy - y2)) / den
    c = 1 - a - b
    m = (a >= -0.02) & (b >= -0.02) & (c >= -0.02)
    if not m.any():
        continue
    iy = (gy[m] - 0.5).astype(int)
    ix = (gx[m] - 0.5).astype(int)
    ok = (ix >= 0) & (ix < W) & (iy >= 0) & (iy < H)
    iy, ix = iy[ok], ix[ok]
    aa, bb, cc = a[m][ok], b[m][ok], c[m][ok]
    vex = aa * ex[vs[0]] + bb * ex[vs[1]] + cc * ex[vs[2]]
    vey = aa * ey[vs[0]] + bb * ey[vs[1]] + cc * ey[vs[2]]
    vfa = aa * facing[vs[0]] + bb * facing[vs[1]] + cc * facing[vs[2]]
    out[iy, ix, 0] = np.clip(vex * 1000, -32000, 32000).astype(np.int16)
    out[iy, ix, 1] = np.clip(vey * 1000, -32000, 32000).astype(np.int16)
    out[iy, ix, 2] = np.clip(vfa * 1000, -1000, 1000).astype(np.int16)

cov = out[:, :, 2] > -32768
ys, xs = np.where(cov)
print('triangles', cnt, 'covered', cov.sum(), 'bbox canvas x', xs.min() + X0, xs.max() + X0, 'y', ys.min() + Y0, ys.max() + Y0)
bx0, bx1, by0, by1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
crop = np.ascontiguousarray(out[by0:by1, bx0:bx1])
hdr = struct.pack('<4i', int(bx0 + X0), int(by0 + Y0), int(bx1 - bx0), int(by1 - by0))
with open(r"C:\Users\AME\3Dtest\public\assets\models\face_projection.bin", 'wb') as f:
    f.write(hdr)
    f.write(crop.tobytes())
# landmark texels: find texel nearest to eye/mouth projected coords
for nm, (tx, ty) in {'eyeL': (-0.5, 0), 'eyeR': (0.5, 0), 'nose': (ex[ni], ey[ni])}.items():
    dd = (crop[:, :, 0] / 1000 - tx) ** 2 + (crop[:, :, 1] / 1000 - ty) ** 2 + (crop[:, :, 2] < 300) * 99
    yy, xx = np.unravel_index(np.argmin(dd), dd.shape)
    print('LM', nm, 'canvas', xx + bx0 + X0, yy + by0 + Y0)
