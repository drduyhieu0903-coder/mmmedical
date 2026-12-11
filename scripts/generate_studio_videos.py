"""
Generate Dark-Navy 3D Studio Clinical Videos (.webm VP80, 960x540, 24 FPS, 15.0s)
using real vertex-colored 3D dental arches (ios_upper_arch.ply + ios_lower_arch.ply)
matching the dark-navy 3D holographic studio aesthetic of the 104-icon pack.

Outputs into assets/demo_videos/:
  - dynamic_occlusion_studio.webm + dynamic_occlusion_poster.jpg
  - jaw_excursion_tmj_studio.webm + jaw_excursion_poster.jpg
"""

import math
import os
import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS_DIR = os.path.join(ROOT, "assets", "demo_models")
OUT_DIR = os.path.join(ROOT, "assets", "demo_videos")
os.makedirs(OUT_DIR, exist_ok=True)

W, H = 960, 540
FPS = 24
DURATION = 15.0
N_FRAMES = int(FPS * DURATION)


def load_ply_decimated(path: str, grid_step: float = 0.88):
    with open(path, "rb") as f:
        hdr = []
        while True:
            line = f.readline().decode("ascii")
            hdr.append(line.strip())
            if line.strip() == "end_header":
                break
        body = f.read()

    nv = [int(x.split()[-1]) for x in hdr if x.startswith("element vertex")][0]
    nf = [int(x.split()[-1]) for x in hdr if x.startswith("element face")][0]
    v_dt = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("r", "u1"), ("g", "u1"), ("b", "u1")])
    verts = np.frombuffer(body[: nv * v_dt.itemsize], dtype=v_dt)
    f_dt = np.dtype([("n", "u1"), ("i0", "<i4"), ("i1", "<i4"), ("i2", "<i4")])
    faces = np.frombuffer(body[nv * v_dt.itemsize : nv * v_dt.itemsize + nf * f_dt.itemsize], dtype=f_dt)

    xyz = np.stack([verts["x"], verts["y"], verts["z"]], axis=1).astype(np.float32)
    # Flip Y to anterior-facing +Z and Z to +Y upright after loading
    bgr = np.stack([verts["b"], verts["g"], verts["r"]], axis=1).astype(np.float32)

    # Voxel vertex clustering
    q = np.floor(xyz / grid_step).astype(np.int32)
    keys = q[:, 0].astype(np.int64) * 73856093 ^ q[:, 1].astype(np.int64) * 19349663 ^ q[:, 2].astype(np.int64) * 83492791
    _, uniq_idx, inv = np.unique(keys, return_index=True, return_inverse=True)

    n_new = len(uniq_idx)
    counts = np.bincount(inv, minlength=n_new).astype(np.float32)[:, None]
    new_xyz = np.zeros((n_new, 3), dtype=np.float32)
    new_bgr = np.zeros((n_new, 3), dtype=np.float32)
    np.add.at(new_xyz, inv, xyz)
    np.add.at(new_bgr, inv, bgr)
    new_xyz /= counts
    new_bgr = np.clip(new_bgr / counts, 0, 255)

    tri_idx = np.stack([inv[faces["i0"]], inv[faces["i1"]], inv[faces["i2"]]], axis=1)
    valid = (tri_idx[:, 0] != tri_idx[:, 1]) & (tri_idx[:, 1] != tri_idx[:, 2]) & (tri_idx[:, 0] != tri_idx[:, 2])
    tri_idx = tri_idx[valid]

    # Deduplicate faces by sorted triplet
    s_tri = np.sort(tri_idx, axis=1)
    _, keep_f = np.unique(s_tri, axis=0, return_index=True)
    tri_idx = tri_idx[keep_f]

    # Filter out degenerate/over-stretched triangles and recompute normals
    v0 = new_xyz[tri_idx[:, 0]]
    v1 = new_xyz[tri_idx[:, 1]]
    v2 = new_xyz[tri_idx[:, 2]]
    e0 = np.linalg.norm(v1 - v0, axis=1)
    e1 = np.linalg.norm(v2 - v1, axis=1)
    e2 = np.linalg.norm(v0 - v2, axis=1)
    max_edge = np.maximum(np.maximum(e0, e1), e2)
    normals = np.cross(v1 - v0, v2 - v0)
    nlen = np.linalg.norm(normals, axis=1, keepdims=True)
    good = (nlen[:, 0] > 1e-5) & (max_edge < grid_step * 4.2)
    tri_idx = tri_idx[good]
    normals = normals[good] / nlen[good]

    tri_bgr = (new_bgr[tri_idx[:, 0]] + new_bgr[tri_idx[:, 1]] + new_bgr[tri_idx[:, 2]]) / 3.0
    return new_xyz, tri_idx, normals, tri_bgr


def make_studio_backdrop():
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    cx, cy = W * 0.44, H * 0.45
    dist = np.sqrt(((x - cx) / (W * 0.55)) ** 2 + ((y - cy) / (H * 0.65)) ** 2)
    glow = np.clip(1.0 - dist, 0.0, 1.0) ** 1.8

    bg = np.zeros((H, W, 3), dtype=np.float32)
    bg[:, :, 0] = 24 + glow * 44  # B
    bg[:, :, 1] = 11 + glow * 22  # G
    bg[:, :, 2] = 6 + glow * 10   # R
    bg_u8 = np.clip(bg, 0, 255).astype(np.uint8)

    # Subtle cyan technical grid
    for gx in range(0, W, 48):
        cv2.line(bg_u8, (gx, 0), (gx, H), (36, 22, 12), 1)
    for gy in range(0, H, 48):
        cv2.line(bg_u8, (0, gy), (W, gy), (36, 22, 12), 1)

    return bg_u8


def draw_pedestal(img, cx, cy, rx=165, ry=28):
    # Pedestal cylinder base matching the 104 icon style
    cv2.ellipse(img, (cx, cy + 32), (rx + 18, ry + 8), 0, 0, 360, (28, 16, 10), -1, cv2.LINE_AA)
    cv2.rectangle(img, (cx - rx, cy), (cx + rx, cy + 28), (52, 32, 20), -1)
    cv2.ellipse(img, (cx, cy + 28), (rx, ry), 0, 0, 180, (44, 26, 16), -1, cv2.LINE_AA)
    cv2.ellipse(img, (cx, cy + 28), (rx, ry), 0, 0, 180, (235, 175, 70), 1, cv2.LINE_AA)
    cv2.ellipse(img, (cx, cy), (rx, ry), 0, 0, 360, (72, 44, 26), -1, cv2.LINE_AA)
    cv2.ellipse(img, (cx, cy), (rx, ry), 0, 0, 360, (248, 196, 84), 2, cv2.LINE_AA)
    cv2.ellipse(img, (cx, cy - 3), (int(rx * 0.78), int(ry * 0.72)), 0, 0, 360, (120, 74, 42), 1, cv2.LINE_AA)


def rot_matrix(yaw_deg: float, pitch_deg: float):
    a = math.radians(yaw_deg)
    b = math.radians(pitch_deg)
    ry = np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]], dtype=np.float32)
    rx = np.array([[1, 0, 0], [0, math.cos(b), -math.sin(b)], [0, math.sin(b), math.cos(b)]], dtype=np.float32)
    return rx @ ry


def to_stage_coords(xyz):
    # Medit coords: X=left-right, Y=post-ant, Z=inf-sup -> Stage: X=X, Y=Z, Z=Y
    out = np.empty_like(xyz)
    out[:, 0] = xyz[:, 0]
    out[:, 1] = xyz[:, 2]
    out[:, 2] = xyz[:, 1]
    return out


def render_meshes(img, meshes, R, cx, cy, scale=5.4):
    """
    Fast vectorized shading + depth-sorted triangle rasterization in OpenCV.
    meshes: list of (xyz_stage, normals_stage, tri_idx, tri_bgr, offset_vec)
    """
    light1 = np.array([0.38, 0.72, 0.58], dtype=np.float32)
    light1 /= np.linalg.norm(light1)
    light2 = np.array([-0.65, 0.25, -0.45], dtype=np.float32)
    light2 /= np.linalg.norm(light2)

    all_pts2d = []
    all_depths = []
    all_cols = []

    for xyz, nrm, tri, bgr, off in meshes:
        pts = (xyz + off) @ R.T
        nrm_r = nrm @ R.T

        # Backface cull in camera view (+Z towards viewer)
        # Note flipped cross product orientation -> keep abs or front-facing
        z_view = pts[tri[:, 0], 2] + pts[tri[:, 1], 2] + pts[tri[:, 2], 2]
        facing = nrm_r[:, 2]
        # Compute lighting with gentle two-sided fill so inner occlusal anatomy stays bright
        ndotl1 = np.maximum(np.abs(nrm_r @ light1), 0.15)
        ndotl2 = np.maximum(np.abs(nrm_r @ light2), 0.0)
        spec = np.power(np.clip(np.abs(nrm_r[:, 2]), 0.0, 1.0), 12) * 28.0

        lit = bgr * (0.42 + 0.68 * ndotl1[:, None]) + np.array([45, 28, 12], dtype=np.float32) * ndotl2[:, None] + spec[:, None]
        lit = np.clip(lit, 0, 255).astype(np.uint8)

        px = (pts[:, 0] * scale + cx).astype(np.int32)
        py = (-pts[:, 1] * scale + cy).astype(np.int32)
        tris_2d = np.stack(
            [
                np.stack([px[tri[:, 0]], py[tri[:, 0]]], axis=1),
                np.stack([px[tri[:, 1]], py[tri[:, 1]]], axis=1),
                np.stack([px[tri[:, 2]], py[tri[:, 2]]], axis=1),
            ],
            axis=1,
        )
        all_pts2d.append(tris_2d)
        all_depths.append(z_view)
        all_cols.append(lit)

    pts2d = np.concatenate(all_pts2d, axis=0)
    depths = np.concatenate(all_depths, axis=0)
    cols = np.concatenate(all_cols, axis=0)

    order = np.argsort(depths)  # far to near (smaller Z first)
    pts2d = pts2d[order]
    cols = cols[order]

    fill = cv2.fillConvexPoly
    for i in range(len(order)):
        c = cols[i]
        fill(img, pts2d[i], (int(c[0]), int(c[1]), int(c[2])))


def draw_hud_and_posselt(img, t, phase_text, open_mm, lat_mm, mode="occlusion"):
    # Top-left clinical phase pill
    cv2.rectangle(img, (22, 18), (430, 56), (22, 14, 8), -1)
    cv2.rectangle(img, (22, 18), (430, 56), (235, 175, 70), 1)
    cv2.putText(img, phase_text, (34, 43), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (250, 215, 120), 2, cv2.LINE_AA)

    # Top-right governance/demo badge
    cv2.rectangle(img, (690, 18), (938, 48), (22, 14, 8), -1)
    cv2.rectangle(img, (690, 18), (938, 48), (180, 130, 50), 1)
    cv2.putText(img, "3D KINEMATIC STUDIO DEMO", (702, 38), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (240, 200, 110), 1, cv2.LINE_AA)

    # Right holographic telemetry card
    px0, py0, px1, py1 = 640, 74, 936, 428
    overlay = img.copy()
    cv2.rectangle(overlay, (px0, py0), (px1, py1), (28, 16, 10), -1)
    cv2.addWeighted(overlay, 0.72, img, 0.28, 0, img)
    cv2.rectangle(img, (px0, py0), (px1, py1), (180, 130, 55), 1)

    if mode == "occlusion":
        cv2.putText(img, "SAGITTAL JAW ENVELOPE", (px0 + 16, py0 + 28), cv2.FONT_HERSHEY_SIMPLEX, 0.54, (248, 198, 95), 1, cv2.LINE_AA)
        # Draw Posselt's envelope schematic
        env = np.array([[720, 140], [790, 148], [860, 162], [848, 222], [805, 275], [750, 295], [712, 232]], dtype=np.int32)
        cv2.polylines(img, [env], True, (220, 165, 65), 2, cv2.LINE_AA)
        # Moving dot along envelope based on open_mm and lat_mm
        dot_x = int(725 + abs(lat_mm) * 9 + (open_mm / 45.0) * 32)
        dot_y = int(146 + (open_mm / 45.0) * 145)
        cv2.circle(img, (dot_x, dot_y), 7, (80, 210, 255), -1, cv2.LINE_AA)
        cv2.circle(img, (dot_x, dot_y), 11, (248, 210, 95), 1, cv2.LINE_AA)
    else:
        cv2.putText(img, "BILATERAL TMJ EXCURSION", (px0 + 14, py0 + 28), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (248, 198, 95), 1, cv2.LINE_AA)
        # Draw acoustic / condylar trajectory waveform
        pts_l = []
        pts_r = []
        for k in range(44):
            xx = px0 + 18 + k * 6
            yy_l = int(185 + math.sin(k * 0.32 + t * 2.4) * (10 + open_mm * 0.65))
            yy_r = int(255 + math.cos(k * 0.28 + t * 2.1) * (8 + abs(lat_mm) * 2.5 + open_mm * 0.45))
            pts_l.append([xx, yy_l])
            pts_r.append([xx, yy_r])
        cv2.polylines(img, [np.array(pts_l, dtype=np.int32)], False, (245, 190, 80), 2, cv2.LINE_AA)
        cv2.polylines(img, [np.array(pts_r, dtype=np.int32)], False, (90, 180, 255), 2, cv2.LINE_AA)
        cv2.putText(img, "L-Condyle Trace", (px0 + 18, 146), cv2.FONT_HERSHEY_SIMPLEX, 0.44, (245, 190, 80), 1, cv2.LINE_AA)
        cv2.putText(img, "R-Condyle Trace", (px0 + 150, 146), cv2.FONT_HERSHEY_SIMPLEX, 0.44, (90, 180, 255), 1, cv2.LINE_AA)

    # Numeric readouts
    cv2.putText(img, f"Interincisal Open: {open_mm:4.1f} mm", (px0 + 16, 342), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (235, 240, 248), 1, cv2.LINE_AA)
    cv2.putText(img, f"Lateral Shift:    {lat_mm:+4.1f} mm", (px0 + 16, 372), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (235, 240, 248), 1, cv2.LINE_AA)
    cv2.putText(img, f"Time: {t:4.1f}s / {DURATION:.0f}.0s", (px0 + 16, 404), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (180, 200, 225), 1, cv2.LINE_AA)

    # Bottom glowing audio/occlusal contact waveform bar
    cv2.rectangle(img, (22, 466), (936, 514), (20, 12, 7), -1)
    cv2.rectangle(img, (22, 466), (936, 514), (140, 100, 45), 1)
    for b in range(52):
        bx = 44 + b * 17
        bh = int(4 + abs(math.sin(b * 0.42 + t * 3.1)) * (14 if open_mm < 2.0 else 6))
        col = (245, 200, 90) if open_mm < 2.5 else (110, 175, 245)
        cv2.line(img, (bx, 490 - bh), (bx, 490 + bh), col, 3, cv2.LINE_AA)


def build_video(filename: str, poster_name: str, upper_mesh, lower_mesh, mode: str):
    out_path = os.path.join(OUT_DIR, filename)
    poster_path = os.path.join(OUT_DIR, poster_name)
    fourcc = cv2.VideoWriter_fourcc(*"VP80")
    writer = cv2.VideoWriter(out_path, fourcc, FPS, (W, H))
    if not writer.isOpened():
        raise RuntimeError(f"Failed to open VideoWriter for {out_path}")

    bg_base = make_studio_backdrop()
    u_xyz, u_tri, u_nrm, u_bgr = upper_mesh
    l_xyz, l_tri, l_nrm, l_bgr = lower_mesh

    # Center both arches jointly
    joint_center = np.array([1.2, 13.5, 2.0], dtype=np.float32)
    u_xyz_c = u_xyz - joint_center
    l_xyz_c = l_xyz - joint_center

    trail_pts = []

    for f_idx in range(N_FRAMES):
        t = f_idx / FPS
        frame = bg_base.copy()
        draw_pedestal(frame, 332, 405, rx=185, ry=28)

        # Compute realistic clinical jaw kinematics across the 4 phases
        if t < 3.5:
            phase = "01 | REST & CENTRIC OCCLUSION"
            open_mm = 1.2 + 0.8 * math.sin((t / 3.5) * math.pi)
            lat_mm = 0.0
            yaw = -24.0 + (t / 3.5) * 14.0
            pitch = -12.0
        elif t < 7.5:
            phase = "02 | DYNAMIC SMILE ARC & MIDLINE"
            p = (t - 3.5) / 4.0
            open_mm = 2.0 + 6.5 * math.sin(p * math.pi)
            lat_mm = -0.6 * math.sin(p * math.pi)
            yaw = -10.0 + math.sin(p * math.pi * 2) * 18.0
            pitch = -8.0
        elif t < 11.5:
            phase = "03 | MANDIBULAR OPENING (44.2 MM)"
            p = (t - 7.5) / 4.0
            open_mm = 2.0 + 42.2 * math.sin(p * math.pi)
            lat_mm = -1.8 * math.sin(p * math.pi)
            yaw = -22.0 + p * 38.0
            pitch = -14.0
        else:
            phase = "04 | LATERAL EXCURSION & MIP"
            p = (t - 11.5) / 3.5
            open_mm = 4.0 * math.sin(p * math.pi)
            lat_mm = 6.2 * math.sin(p * math.pi * 2)
            yaw = 16.0 - p * 36.0
            pitch = -10.0

        # Apply mandibular hinge + opening drop around condylar axis
        hinge_angle = math.radians(open_mm * 0.48)
        ca, sa = math.cos(hinge_angle), math.sin(hinge_angle)
        # Rotate lower arch around posterior condylar pivot (y=0, z=-45)
        l_pts = l_xyz_c.copy()
        l_nrm_cur = l_nrm.copy()
        py_rel = l_pts[:, 1]
        pz_rel = l_pts[:, 2] + 45.0
        l_pts[:, 1] = py_rel * ca - pz_rel * sa - open_mm * 0.18
        l_pts[:, 2] = py_rel * sa + pz_rel * ca - 45.0
        l_pts[:, 0] += lat_mm
        l_nrm_cur[:, 1] = l_nrm[:, 1] * ca - l_nrm[:, 2] * sa
        l_nrm_cur[:, 2] = l_nrm[:, 1] * sa + l_nrm[:, 2] * ca

        R = rot_matrix(yaw, pitch)
        render_meshes(
            frame,
            [
                (u_xyz_c, u_nrm, u_tri, u_bgr, np.array([0, 4.0, 0], dtype=np.float32)),
                (l_pts, l_nrm_cur, l_tri, l_bgr, np.array([0, 4.0, 0], dtype=np.float32)),
            ],
            R,
            cx=332,
            cy=255,
            scale=5.3,
        )

        # Draw glowing 3D excursion ribbon on anterior lower incisal point
        incisal = np.array([lat_mm, -4.0 - open_mm * 0.55, 16.0], dtype=np.float32) @ R.T
        sx, sy = int(incisal[0] * 5.3 + 332), int(-incisal[1] * 5.3 + 255)
        trail_pts.append([sx, sy])
        if len(trail_pts) > 36:
            trail_pts.pop(0)
        if len(trail_pts) >= 2:
            cv2.polylines(frame, [np.array(trail_pts, dtype=np.int32)], False, (248, 196, 80), 2, cv2.LINE_AA)
            cv2.circle(frame, (sx, sy), 5, (80, 220, 255), -1, cv2.LINE_AA)

        # Phase 2 smile arc highlight
        if 3.5 <= t < 7.5:
            cv2.ellipse(frame, (332, 240), (118, 36), 0, 15, 165, (248, 210, 95), 2, cv2.LINE_AA)

        draw_hud_and_posselt(frame, t, phase, open_mm, lat_mm, mode=mode)
        writer.write(frame)

        # Save clean high-craft poster frame (frame ~ 225 where opening excursion looks great)
        if f_idx == 220:
            cv2.imwrite(poster_path, frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92])

    writer.release()
    print(f"Generated {out_path} ({os.path.getsize(out_path)} B) + poster {poster_path}")


def main():
    u_xyz_raw, u_tri, u_nrm_raw, u_bgr = load_ply_decimated(os.path.join(MODELS_DIR, "ios_upper_arch.ply"), grid_step=1.15)
    l_xyz_raw, l_tri, l_nrm_raw, l_bgr = load_ply_decimated(os.path.join(MODELS_DIR, "ios_lower_arch.ply"), grid_step=1.15)
    print(f"Decimated meshes: upper={len(u_tri)} tris, lower={len(l_tri)} tris")

    u_mesh = (to_stage_coords(u_xyz_raw), u_tri, to_stage_coords(u_nrm_raw), u_bgr)
    l_mesh = (to_stage_coords(l_xyz_raw), l_tri, to_stage_coords(l_nrm_raw), l_bgr)

    build_video("dynamic_occlusion_studio.webm", "dynamic_occlusion_poster.jpg", u_mesh, l_mesh, mode="occlusion")
    build_video("jaw_excursion_tmj_studio.webm", "jaw_excursion_poster.jpg", u_mesh, l_mesh, mode="tmj")


if __name__ == "__main__":
    main()
