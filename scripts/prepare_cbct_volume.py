"""
De-identified 3D CBCT Volume & OPG Preview Builder for MMCR Web Workstation.
Extracts volumetric axial DICOM series (e.g. NNT Series 11) from .rar / .zip / folder,
strips ALL patient PHI tags, downsamples 2x2x2 isotropically with anti-aliasing,
computes a default dental arch curve & focal center, and writes:
  - assets/demo_cbct/cbct_sample_vol.vxl  (gzipped int16_le HU volume)
  - assets/demo_cbct/cbct_sample_meta.json
  - assets/demo_cbct/cbct_sample_opg.png
  - assets/demo_cbct/cbct_sample_scout_lat.png
"""

import gzip
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import numpy as np
import pydicom
from PIL import Image
from scipy.ndimage import zoom


ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_ARCHIVE = ROOT_DIR / "ctcb sample.rar"
OUT_DIR = ROOT_DIR / "assets" / "demo_cbct"
UNRAR_CANDIDATES = [
    r"C:\Program Files\WinRAR\UnRAR.exe",
    r"C:\Program Files (x86)\WinRAR\UnRAR.exe",
    "unrar",
]


def find_unrar():
    for cand in UNRAR_CANDIDATES:
        if os.path.isfile(cand) or shutil.which(cand):
            return cand
    return None


def extract_dicom_sources(src_path: Path, tmp_dir: Path):
    """Extract only needed DICOM files into tmp_dir (or collect from directory)."""
    if src_path.is_dir():
        return [p for p in src_path.rglob("*.dcm")]

    ext = src_path.suffix.lower()
    if ext == ".zip":
        with zipfile.ZipFile(src_path, "r") as zf:
            for member in zf.infolist():
                if member.is_dir():
                    continue
                bn = os.path.basename(member.filename)
                if bn.lower().endswith(".dcm"):
                    target = tmp_dir / bn
                    with zf.open(member) as src_f, open(target, "wb") as dst_f:
                        shutil.copyfileobj(src_f, dst_f)
        return sorted(tmp_dir.glob("*.dcm"))

    if ext == ".rar":
        unrar = find_unrar()
        if not unrar:
            raise RuntimeError("WinRAR UnRAR.exe not found; cannot extract .rar archive.")
        # Batch extract axial series + OPG + Scout in fast UnRAR calls
        for pattern in ("*47b80h3ejfcc0301*.dcm", "*47b80h3ejfcc10051001.dcm", "*47b80h3ejfcc0200100*.dcm"):
            subprocess.run(
                [unrar, "e", "-inul", "-y", str(src_path), pattern, str(tmp_dir) + os.sep],
                check=False,
            )
        files = sorted(tmp_dir.glob("*.dcm"))
        if not files:
            # Fallback: extract all .dcm
            subprocess.run(
                [unrar, "e", "-inul", "-y", str(src_path), "*.dcm", str(tmp_dir) + os.sep],
                check=True,
            )
            files = sorted(tmp_dir.glob("*.dcm"))
        return files

    raise ValueError(f"Unsupported input: {src_path}")


def safe_float_list(val, default):
    if val is None:
        return default
    try:
        return [float(x) for x in val]
    except Exception:
        return default


def save_windowed_png(ds, out_path: Path, flip_x: bool = False):
    arr = ds.pixel_array.astype(np.float32)
    if arr.ndim == 3:
        arr = arr[:, :, 0]
    slope = float(getattr(ds, "RescaleSlope", 1.0) or 1.0)
    inter = float(getattr(ds, "RescaleIntercept", 0.0) or 0.0)
    hu = arr * slope + inter

    wc = getattr(ds, "WindowCenter", None)
    ww = getattr(ds, "WindowWidth", None)
    if isinstance(wc, pydicom.multival.MultiValue):
        wc = wc[0]
    if isinstance(ww, pydicom.multival.MultiValue):
        ww = ww[0]

    # Use robust percentile clipping if DICOM WW/WC is extreme (e.g., uint16 overlays at 65535)
    valid = hu[hu < 4500]
    if valid.size < 100:
        valid = hu
    p_low, p_high = np.percentile(valid, [2.0, 99.3])
    if wc is not None and ww is not None and float(ww) > 10 and abs(float(wc)) < 3000 and float(ww) < 6000:
        lo = max(p_low - 150.0, float(wc) - float(ww) * 0.5)
        hi = min(p_high + 150.0, float(wc) + float(ww) * 0.5)
        if hi <= lo + 50:
            lo, hi = float(p_low), float(p_high)
    else:
        lo, hi = float(p_low), float(p_high)

    norm = np.clip((hu - lo) / max(1.0, hi - lo), 0.0, 1.0)
    img_u8 = (norm * 255.0).astype(np.uint8)
    if flip_x:
        img_u8 = np.fliplr(img_u8)
    Image.fromarray(img_u8).save(out_path, optimize=True)


def compute_arch_and_center(vol_zyx: np.ndarray, sp: list):
    """Compute a sensible mandibular/maxillary focal center and initial curved OPG spline."""
    nz, ny, nx = vol_zyx.shape

    # Scan occlusal/mandibular Z band (24%-48% of height from inferior) for tooth enamel (HU > 1650)
    z0 = int(nz * 0.24)
    z1 = int(nz * 0.48)
    tooth_counts = np.sum(vol_zyx[z0:z1] > 1650, axis=(1, 2))
    best_z = z0 + int(np.argmax(tooth_counts)) if tooth_counts.size else int(nz * 0.36)

    # Project dental/alveolar slab (+/- 8mm) around occlusal plane
    band_lo = max(0, best_z - int(8 / sp[2]))
    band_hi = min(nz, best_z + int(10 / sp[2]))
    mip_xy = np.max(vol_zyx[band_lo:band_hi], axis=0)

    # Compute center of mass of enamel/dense alveolar crest (HU > 1200)
    mask = mip_xy > 1200
    if np.sum(mask) > 80:
        ys, xs = np.nonzero(mask)
        cx_norm = float(np.mean(xs) / nx)
        cy_norm = float(np.mean(ys) / ny)
    else:
        cx_norm, cy_norm = 0.5, 0.38

    cz_norm = float(best_z / nz)

    # Fit 7 anatomical U-shaped control points across the dental arch (Right molar -> Incisors -> Left molar)
    mid_band = mip_xy[int(ny * 0.14) : int(ny * 0.60), int(nx * 0.42) : int(nx * 0.58)]
    bone_ys = np.where(np.max(mid_band, axis=1) > 1200)[0]
    y_ant = float((int(ny * 0.14) + bone_ys[0]) / ny) if bone_ys.size else 0.25
    y_ant = float(np.clip(y_ant + 0.01, 0.18, 0.36))

    # Find posterior molar / ramus arch extent in Y band [0.45..0.68]
    y_post = float(np.clip(y_ant + 0.42, 0.48, 0.68))
    post_row = mip_xy[int(ny * (y_post - 0.10)) : int(ny * (y_post + 0.06)), :]
    cols_bone = np.where(np.max(post_row, axis=0) > 900)[0] if post_row.size else np.array([])
    if cols_bone.size > 10:
        x_right = float(np.clip(np.percentile(cols_bone, 5) / nx, 0.16, 0.34))
        x_left = float(np.clip(np.percentile(cols_bone, 95) / nx, 0.66, 0.84))
    else:
        x_right, x_left = 0.24, 0.76

    dx = (x_left - x_right) * 0.5
    xm = (x_left + x_right) * 0.5
    dy = y_post - y_ant
    arch_pts = []
    for u in np.linspace(-1.0, 1.0, 7):
        px = xm + u * dx
        py = y_ant + dy * (u * u) * 0.88 + 0.04 * abs(u) * dy
        arch_pts.append([round(float(px), 4), round(float(py), 4)])

    return [round(cx_norm, 4), round(float(np.clip(cy_norm, 0.24, 0.54)), 4), round(cz_norm, 4)], arch_pts


def main():
    src = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else DEFAULT_ARCHIVE
    if not src.exists():
        raise FileNotFoundError(f"CBCT archive not found: {src}")

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="mmcr_cbct_") as td:
        tmp_dir = Path(td)
        dcm_files = extract_dicom_sources(src, tmp_dir)
        if not dcm_files:
            raise RuntimeError("No .dcm files found in archive")

        # Separate axial volumetric stack (Series 11 / multiple matching 2D slices) vs OPG & Scout
        axial_slices = []
        opg_ds = None
        scout_lat_ds = None

        for fp in dcm_files:
            ds = pydicom.dcmread(fp, force=True)
            rows = int(getattr(ds, "Rows", 0) or 0)
            cols = int(getattr(ds, "Columns", 0) or 0)
            samples = int(getattr(ds, "SamplesPerPixel", 1) or 1)
            desc = str(getattr(ds, "SeriesDescription", "") or "").lower()
            ser = int(getattr(ds, "SeriesNumber", 0) or 0)
            inst = int(getattr(ds, "InstanceNumber", 0) or 0)

            if "47b80h3ejfcc10051001" in fp.name.lower() or (ser == 51 and rows >= 500 and cols >= 650 and samples == 1):
                opg_ds = ds
                continue
            if "47b80h3ejfcc02001001" in fp.name.lower() or ("scout" in desc and inst == 1):
                scout_lat_ds = ds
                continue

            if samples == 1 and "scout" not in desc and "multiplanar" not in desc and "3d" not in desc:
                ipp = safe_float_list(getattr(ds, "ImagePositionPatient", None), [0.0, 0.0, float(inst)])
                iop = safe_float_list(getattr(ds, "ImageOrientationPatient", None), [1, 0, 0, 0, 1, 0])
                # Filter axial slices (IOP ~ [1,0,0, 0,1,0])
                if abs(iop[0]) > 0.9 and abs(iop[4]) > 0.9:
                    axial_slices.append((ipp[2], inst, ds))

        if len(axial_slices) < 20:
            raise RuntimeError(f"Expected axial stack, found only {len(axial_slices)} slices")

        # Group by (Rows, Columns) to pick the primary volumetric series cleanly
        dim_groups = {}
        for z_pos, inst, ds in axial_slices:
            key = (int(ds.Rows), int(ds.Columns))
            dim_groups.setdefault(key, []).append((z_pos, inst, ds))
        best_dim = max(dim_groups.keys(), key=lambda k: len(dim_groups[k]))
        stack = dim_groups[best_dim]
        stack.sort(key=lambda item: (item[0], item[1]))

        ref_ds = stack[0][2]
        src_ny, src_nx = int(ref_ds.Rows), int(ref_ds.Columns)
        src_nz = len(stack)
        sp_xy = safe_float_list(getattr(ref_ds, "PixelSpacing", None), [0.3, 0.3])
        sp_z = abs(stack[1][0] - stack[0][0]) if src_nz > 1 else float(getattr(ref_ds, "SliceThickness", 0.3) or 0.3)
        if sp_z <= 0.01:
            sp_z = float(getattr(ref_ds, "SliceThickness", 0.3) or 0.3)

        vol_raw = np.empty((src_nz, src_ny, src_nx), dtype=np.float32)
        for i, (_, _, ds) in enumerate(stack):
            slope = float(getattr(ds, "RescaleSlope", 1.0) or 1.0)
            inter = float(getattr(ds, "RescaleIntercept", -1000.0))
            vol_raw[i] = ds.pixel_array.astype(np.float32) * slope + inter

        # 2x2x2 anti-aliased block average -> then 0.90x spline resample (~2.22x total -> 0.667mm isotropic)
        nz2 = (src_nz // 2) * 2
        ny2 = (src_ny // 2) * 2
        nx2 = (src_nx // 2) * 2
        vol_ds = (
            vol_raw[:nz2, :ny2, :nx2]
            .reshape(nz2 // 2, 2, ny2 // 2, 2, nx2 // 2, 2)
            .mean(axis=(1, 3, 5))
        )
        del vol_raw

        factor = 2.0 / 2.25
        vol_ds = zoom(vol_ds, (factor, factor, factor), order=1, prefilter=False)
        eff_scale = 2.25

        # Clamp HU range, snap air below -880 HU to -1000, quantize step=8 HU
        vol_ds = np.clip(vol_ds, -1000.0, 3500.0)
        vol_ds[vol_ds < -880.0] = -1000.0
        vol_q = (np.rint(vol_ds / 8.0) * 8.0).astype("<i2")
        del vol_ds

        # Crop outer dead-air (-1000 HU) margins with an 8-voxel safety pad so head fills viewport & shrinks download
        nz0, ny0, nx0 = vol_q.shape
        head_mask = vol_q > -850
        if np.any(head_mask):
            zs, ys, xs = np.nonzero(head_mask)
            pad = 8
            z_lo, z_hi = max(0, int(zs.min()) - pad), min(nz0, int(zs.max()) + pad + 1)
            y_lo, y_hi = max(0, int(ys.min()) - pad), min(ny0, int(ys.max()) + pad + 1)
            x_lo, x_hi = max(0, int(xs.min()) - pad), min(nx0, int(xs.max()) + pad + 1)
            vol_q = np.ascontiguousarray(vol_q[z_lo:z_hi, y_lo:y_hi, x_lo:x_hi])

        nz, ny, nx = vol_q.shape
        out_sp = [round(sp_xy[1] * eff_scale, 4), round(sp_xy[0] * eff_scale, 4), round(sp_z * eff_scale, 4)]

        # Planar byte-split int16 encoding (all LSBs then all MSBs) improves gzip compression ~45% losslessly
        raw_bytes = vol_q.tobytes(order="C")
        raw_u8 = np.frombuffer(raw_bytes, dtype=np.uint8)
        planar_bytes = np.concatenate([raw_u8[0::2], raw_u8[1::2]]).tobytes()
        gz_bytes = gzip.compress(planar_bytes, compresslevel=9)
        vol_path = OUT_DIR / "cbct_sample_vol.vxl"
        vol_path.write_bytes(gz_bytes)

        default_center, arch_curve = compute_arch_and_center(vol_q, out_sp)

        if opg_ds is not None:
            save_windowed_png(opg_ds, OUT_DIR / "cbct_sample_opg.png")
        if scout_lat_ds is not None:
            save_windowed_png(scout_lat_ds, OUT_DIR / "cbct_sample_scout_lat.png")

        meta = {
            "schema": "mmcr-cbct-volume-v1",
            "studyId": "MMCR-CBCT-NNT-01",
            "title": f"CBCT Hàm Mặt Thực Tế ({sp_xy[0]:.1f}→{out_sp[0]:.2f}mm Isotropic • {src_nz} Slices)",
            "scanner": "NNT HYBPLUS Dental CBCT (De-identified)",
            "dims": [int(nx), int(ny), int(nz)],
            "spacingMm": out_sp,
            "sourceDims": [int(src_nx), int(src_ny), int(src_nz)],
            "sourceSpacingMm": [round(sp_xy[1], 4), round(sp_xy[0], 4), round(sp_z, 4)],
            "fovMm": [round(nx * out_sp[0], 1), round(ny * out_sp[1], 1), round(nz * out_sp[2], 1)],
            "orientation": "LPS",
            "encoding": "int16_planar_gzip",
            "huMin": int(vol_q.min()),
            "huMax": int(vol_q.max()),
            "defaultCenter": default_center,
            "defaultWindow": {"wl": 550, "ww": 2300},
            "archCurve": arch_curve,
            "opgPreviewUrl": "./assets/demo_cbct/cbct_sample_opg.png" if opg_ds is not None else None,
            "scoutPreviewUrl": "./assets/demo_cbct/cbct_sample_scout_lat.png" if scout_lat_ds is not None else None,
        }
        meta_path = OUT_DIR / "cbct_sample_meta.json"
        meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")

        print(f"SUCCESS: dims={meta['dims']} spacing={out_sp}mm")
        print(f"Volume: {vol_path} -> {len(gz_bytes)/1024/1024:.2f} MB (raw {len(raw_bytes)/1024/1024:.2f} MB)")
        print(f"Center={default_center}, ArchCurve={arch_curve}")


if __name__ == "__main__":
    main()
