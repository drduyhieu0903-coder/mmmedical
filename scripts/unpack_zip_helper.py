"""
Safe ZIP extractor & metadata-driven clinical modality classifier for MMCR (/api/mmcr/import-zip).
Supports 3-tier classification:
  1. Explicit mmcr_manifest.json / metadata.json inside the ZIP archive
  2. Folder path conventions (e.g. 01_Facial/, 02_IOS_Upper/, baseline/, scan/, planning/, follow_up/)
  3. Filename keyword auto-classification across all 16 MMCR slots
Outputs JSON: {"manifest": {...}, "assets": [...]}
"""

import hashlib
import io
import json
import os
import re
import sys
import tempfile
import time
import zipfile

try:
    import trimesh
    from PIL import Image
    HAS_TRIMESH_BAKER = True
except Exception:
    HAS_TRIMESH_BAKER = False

ALLOWED_EXT = {
    "stl", "ply", "obj", "glb", "gltf",
    "png", "jpg", "jpeg", "webp",
    "mp4", "webm", "mov", "pdf",
}

MAX_TOTAL_UNCOMPRESSED = 350 * 1024 * 1024  # 350 MB zip-bomb guard

SLOT_PRESETS = {
    "facial": {
        "type": "3d", "modality": "facial", "subVariant": "", "subCategory": "extraoral",
        "iconSlug": "3d-facial-scan", "region": "Craniofacial Soft Tissue", "defaultPhase": "scan",
    },
    "ios-upper": {
        "type": "3d", "modality": "ios", "subVariant": "Upper Arch", "subCategory": "intraoral",
        "iconSlug": "ios-model", "region": "Maxillary Dental Arch", "defaultPhase": "scan",
    },
    "ios-lower": {
        "type": "3d", "modality": "ios", "subVariant": "Lower Arch", "subCategory": "intraoral",
        "iconSlug": "mandibular-arch-lower", "region": "Mandibular Dental Arch", "defaultPhase": "scan",
    },
    "cbct": {
        "type": "3d", "modality": "cbct", "subVariant": "", "subCategory": "radiograph",
        "iconSlug": "cbct-3d-scan", "region": "Craniofacial Bone Segmentation", "defaultPhase": "scan",
    },
    "exocad": {
        "type": "3d", "modality": "exocad", "subVariant": "", "subCategory": "occlusal",
        "iconSlug": "exocad-view", "region": "CAD Occlusion Setup", "defaultPhase": "planning",
    },
    "ceph-3d": {
        "type": "3d", "modality": "ceph", "subVariant": "", "subCategory": "radiograph",
        "iconSlug": "color-heatmap", "region": "3D Asymmetry Heatmap", "defaultPhase": "planning",
    },
    "photo-front": {
        "type": "image", "modality": "photo", "subVariant": "Frontal Rest", "subCategory": "extraoral",
        "iconSlug": "facial-photo-front", "region": "Extraoral Frontal Rest", "defaultPhase": "baseline",
    },
    "photo-smile": {
        "type": "image", "modality": "photo", "subVariant": "Social Smile", "subCategory": "extraoral",
        "iconSlug": "social-smile-followup", "region": "Extraoral Social Smile", "defaultPhase": "baseline",
    },
    "photo-profile": {
        "type": "image", "modality": "photo", "subVariant": "Profile 90°", "subCategory": "extraoral",
        "iconSlug": "facial-photo-profile", "region": "Extraoral Profile", "defaultPhase": "baseline",
    },
    "photo-intra-front": {
        "type": "image", "modality": "photo", "subVariant": "Intraoral Frontal", "subCategory": "intraoral",
        "iconSlug": "intraoral-frontal-photo", "region": "Intraoral Frontal MIP", "defaultPhase": "baseline",
    },
    "photo-intra-side": {
        "type": "image", "modality": "photo", "subVariant": "Intraoral Lateral", "subCategory": "intraoral",
        "iconSlug": "anterior-crossbite-view", "region": "Intraoral Lateral (L/R)", "defaultPhase": "baseline",
    },
    "photo-occlusal-upper": {
        "type": "image", "modality": "photo", "subVariant": "Upper Occlusal", "subCategory": "occlusal",
        "iconSlug": "maxillary-arch-mirror", "region": "Maxillary Occlusal Mirror", "defaultPhase": "baseline",
    },
    "photo-occlusal-lower": {
        "type": "image", "modality": "photo", "subVariant": "Lower Occlusal", "subCategory": "occlusal",
        "iconSlug": "mandibular-arch-mirror", "region": "Mandibular Occlusal Mirror", "defaultPhase": "baseline",
    },
    "photo-detail": {
        "type": "image", "modality": "photo", "subVariant": "Overjet / Detail", "subCategory": "intraoral",
        "iconSlug": "occlusal-view-upper-lower", "region": "Overjet / Clinical Detail", "defaultPhase": "baseline",
    },
    "xray-opg": {
        "type": "image", "modality": "photo", "subVariant": "Panoramic OPG", "subCategory": "radiograph",
        "iconSlug": "panoramic-opg", "region": "Panoramic Radiograph", "defaultPhase": "scan",
    },
    "xray-ceph": {
        "type": "image", "modality": "photo", "subVariant": "Cephalometric", "subCategory": "radiograph",
        "iconSlug": "lateral-cephalogram", "region": "Cephalometric Radiograph", "defaultPhase": "scan",
    },
    "video": {
        "type": "video", "modality": "video", "subVariant": "", "subCategory": "video",
        "iconSlug": "dynamic-occlusion-smile-arc", "region": "Dynamic Clinical Video", "defaultPhase": "baseline",
    },
    "report": {
        "type": "report", "modality": "report", "subVariant": "", "subCategory": "document",
        "iconSlug": "digital-case-summary", "region": "Clinical PDF Report", "defaultPhase": "planning",
    },
}

SLOT_ALIASES = {
    "facial_scan": "facial", "3d_facial": "facial", "face": "facial",
    "ios_upper": "ios-upper", "upper": "ios-upper", "maxilla": "ios-upper",
    "ios_lower": "ios-lower", "lower": "ios-lower", "mandible": "ios-lower",
    "cbct_3d": "cbct", "bone": "cbct", "segmentation": "cbct",
    "exocad_view": "exocad", "cad": "exocad", "vsp": "exocad",
    "frontal": "photo-front", "front": "photo-front", "extraoral_front": "photo-front",
    "smile": "photo-smile", "extraoral_smile": "photo-smile",
    "profile": "photo-profile", "extraoral_profile": "photo-profile",
    "intraoral_front": "photo-intra-front", "intra_front": "photo-intra-front",
    "intraoral_side": "photo-intra-side", "intra_side": "photo-intra-side", "buccal": "photo-intra-side",
    "occlusal_upper": "photo-occlusal-upper", "upper_occlusal": "photo-occlusal-upper",
    "occlusal_lower": "photo-occlusal-lower", "lower_occlusal": "photo-occlusal-lower",
    "overjet": "photo-detail", "detail": "photo-detail",
    "opg": "xray-opg", "panoramic": "xray-opg", "panorama": "xray-opg",
    "ceph": "xray-ceph", "cephalogram": "xray-ceph", "lateral_ceph": "xray-ceph", "pa_ceph": "xray-ceph",
    "pdf": "report", "summary": "report",
}


def detect_phase_from_path(rel_path: str):
    low = rel_path.lower()
    if any(k in low for k in ("follow_up", "followup", "follow-up", "post", "tai_kham")):
        return "follow_up"
    if any(k in low for k in ("planning", "plan", "exocad", "vsp", "ke_hoach")):
        return "planning"
    if any(k in low for k in ("baseline", "initial", "kham_dau", "t0")):
        return "baseline"
    if any(k in low for k in ("scan", "cbct", "ios", "thu_thap")):
        return "scan"
    return ""


FOLDER_SLOT_RULES = [
    ("01_3d_facial_scan", "facial"),
    ("02_ios_upper_arch", "ios-upper"),
    ("03_ios_lower_arch", "ios-lower"),
    ("04_cbct_3d_model", "cbct"),
    ("05_exocad_cad_setup", "exocad"),
    ("01_chinh_dien_nghi", "photo-front"),
    ("02_chinh_dien_cuoi", "photo-smile"),
    ("03_mat_ben_nghieng", "photo-profile"),
    ("04_khop_can_chinh_dien", "photo-intra-front"),
    ("05_khop_can_mat_ben", "photo-intra-side"),
    ("06_mat_nhai_ham_tren", "photo-occlusal-upper"),
    ("07_mat_nhai_ham_duoi", "photo-occlusal-lower"),
    ("08_can_canh_overjet", "photo-detail"),
    ("01_opg_toan_canh", "xray-opg"),
    ("02_ceph_so_nghieng", "xray-ceph"),
    ("08_video_dong", "video"),
    ("09_bao_cao_pdf", "report"),
]


def infer_slot_from_path(rel_path: str, ext: str):
    low = rel_path.lower()
    for folder_key, slot in FOLDER_SLOT_RULES:
        if folder_key in low:
            return slot

    if ext in {"stl", "ply", "obj", "glb", "gltf"}:
        if any(k in low for k in ("upper", "maxilla", "ham_tren", "hamtren", "maxillary")):
            return "ios-upper"
        if any(k in low for k in ("lower", "mandib", "ham_duoi", "hamduoi", "mandibular")):
            return "ios-lower"
        if any(k in low for k in ("cbct", "bone", "skull", "seg", "xuong", "dicom")):
            return "cbct"
        if any(k in low for k in ("exo", "occlu", "bite", "wax", "crown", "cad", "splint")):
            return "exocad"
        if any(k in low for k in ("asym", "heat", "ceph")):
            return "ceph-3d"
        if any(k in low for k in ("ios", "arch", "dental", "tooth", "scan_ham")):
            return "ios-upper"
        return "facial"

    if ext in {"mp4", "webm", "mov"}:
        return "video"
    if ext == "pdf":
        return "report"

    # 2D images & radiographs
    if any(k in low for k in ("opg", "panor", "toan_canh")):
        return "xray-opg"
    if any(k in low for k in ("ceph", "so_nghieng", "so_thang", "xray", "x_quang")):
        return "xray-ceph"
    if any(k in low for k in ("occlu", "mirror", "mat_nhai")):
        if any(k in low for k in ("lower", "mandib", "duoi")):
            return "photo-occlusal-lower"
        return "photo-occlusal-upper"
    if any(k in low for k in ("overjet", "can_chia", "canh", "detail")):
        return "photo-detail"
    if any(k in low for k in ("intra", "crossbite", "trong_mieng", "khop_can")):
        if any(k in low for k in ("side", "left", "right", "trai", "phai", "ben", "buccal", "lateral")):
            return "photo-intra-side"
        return "photo-intra-front"
    if any(k in low for k in ("smile", "cuoi")):
        return "photo-smile"
    if any(k in low for k in ("profile", "nghieng", "mat_ben", "lateral_face")):
        return "photo-profile"
    return "photo-front"


def normalize_slot(slot_raw: str):
    if not slot_raw:
        return ""
    s = slot_raw.strip().lower().replace(" ", "-")
    if s in SLOT_PRESETS:
        return s
    s_under = s.replace("-", "_")
    if s_under in SLOT_ALIASES:
        return SLOT_ALIASES[s_under]
    return ""


def build_manifest_lookup(manifest: dict):
    by_path = {}
    by_basename = {}
    for entry in manifest.get("assets") or []:
        if not isinstance(entry, dict):
            continue
        p = str(entry.get("path") or entry.get("file") or "").replace("\\", "/").lstrip("./").lower()
        if p:
            by_path[p] = entry
            by_basename[os.path.basename(p)] = entry
    return by_path, by_basename


def parse_obj_header_meta(obj_bytes: bytes):
    """Extract scanner metadata (Scaniverse/Polycam/ArUco), unit, and mtllib reference from OBJ header."""
    meta = {"vendor": "", "unit": "", "mtllibs": []}
    head = obj_bytes[:16384].decode("utf-8", errors="ignore")
    version = ""
    mode = ""
    for line in head.splitlines()[:120]:
        s = line.strip()
        low = s.lower()
        if "scaniverse" in low:
            meta["vendor"] = "Scaniverse"
        elif "polycam" in low and not meta["vendor"]:
            meta["vendor"] = "Polycam"
        elif "kiri" in low and not meta["vendor"]:
            meta["vendor"] = "KIRI Engine"
        elif "aruco" in low and not meta["vendor"]:
            meta["vendor"] = "ArUco Photogrammetry"
        m_ver = re.match(r"^#\s*version:\s*(.+)$", s, re.I)
        if m_ver:
            version = m_ver.group(1).strip()
        m_mode = re.match(r"^#\s*mode:\s*(.+)$", s, re.I)
        if m_mode:
            mode = m_mode.group(1).strip()
        m_unit = re.match(r"^#\s*unit:\s*([a-zA-Z]+)", s, re.I)
        if m_unit:
            meta["unit"] = m_unit.group(1).strip().lower()
        m_mtl = re.match(r"^mtllib\s+(.+)$", s, re.I)
        if m_mtl:
            meta["mtllibs"].append(m_mtl.group(1).strip())
    if meta["vendor"] == "Scaniverse":
        parts = ["Scaniverse"]
        if version:
            parts.append(version)
        if mode:
            parts.append(f"({mode})")
        meta["vendor"] = " ".join(parts)
    return meta


def parse_mtl_textures(mtl_bytes: bytes):
    tex_names = []
    for line in mtl_bytes.decode("utf-8", errors="ignore").splitlines():
        s = line.strip()
        m = re.match(r"^(?:map_Kd|map_Ka|map_d)\s+(.+)$", s, re.I)
        if m:
            # Handle optional flags before filename; take last token or full path
            val = m.group(1).strip()
            tex_names.append(os.path.basename(val.replace("\\", "/")))
    return tex_names


def find_zip_member(all_members_by_norm: dict, folder_norm: str, target_basename: str):
    """Find a sibling member inside the same folder (or anywhere by basename)."""
    cand = f"{folder_norm}/{target_basename}".lstrip("/").lower()
    if cand in all_members_by_norm:
        return all_members_by_norm[cand]
    tlow = target_basename.lower()
    for norm_low, info in all_members_by_norm.items():
        if os.path.basename(norm_low) == tlow:
            return info
    return None


def bake_textured_obj_to_glb(z: zipfile.ZipFile, obj_info, obj_norm: str, all_members_by_norm: dict, out_glb_path: str):
    """
    Detect Scaniverse / Photogrammetry OBJ + MTL + JPG/PNG bundle inside ZIP and bake into
    a single web-optimized, metric-calibrated (meter->mm), centered GLB with embedded 2K JPEG texture.
    Returns (meta_dict, consumed_norm_paths_set) or (None, set()) if not a textured OBJ bundle.
    """
    if not HAS_TRIMESH_BAKER:
        return None, set()

    obj_bytes = z.read(obj_info.filename)
    header_meta = parse_obj_header_meta(obj_bytes)
    folder_norm = os.path.dirname(obj_norm)
    stem = os.path.splitext(os.path.basename(obj_norm))[0]

    # Locate linked .mtl
    mtl_info = None
    for m_name in header_meta["mtllibs"]:
        mtl_info = find_zip_member(all_members_by_norm, folder_norm, os.path.basename(m_name))
        if mtl_info:
            break
    if not mtl_info:
        mtl_info = find_zip_member(all_members_by_norm, folder_norm, f"{stem}.mtl")

    # Locate linked texture image (.jpg/.jpeg/.png/.webp)
    tex_infos = []
    if mtl_info:
        for tname in parse_mtl_textures(z.read(mtl_info.filename)):
            ti = find_zip_member(all_members_by_norm, folder_norm, tname)
            if ti:
                tex_infos.append(ti)
    if not tex_infos:
        for ext in ("jpg", "jpeg", "png", "webp"):
            ti = find_zip_member(all_members_by_norm, folder_norm, f"{stem}.{ext}")
            if ti:
                tex_infos.append(ti)
                break

    if not tex_infos:
        return None, set()

    consumed = set()
    if mtl_info:
        consumed.add(mtl_info.filename.replace("\\", "/").lstrip("./").lower())
    for ti in tex_infos:
        consumed.add(ti.filename.replace("\\", "/").lstrip("./").lower())

    with tempfile.TemporaryDirectory() as td:
        obj_local = os.path.join(td, os.path.basename(obj_norm))
        with open(obj_local, "wb") as f:
            f.write(obj_bytes)
        if mtl_info:
            with open(os.path.join(td, os.path.basename(mtl_info.filename)), "wb") as f:
                f.write(z.read(mtl_info.filename))
        primary_tex_local = None
        for ti in tex_infos:
            tl = os.path.join(td, os.path.basename(ti.filename))
            with open(tl, "wb") as f:
                f.write(z.read(ti.filename))
            if primary_tex_local is None:
                primary_tex_local = tl

        mesh = trimesh.load(obj_local, force="mesh", process=False)
        if not isinstance(mesh, trimesh.Trimesh) or len(mesh.vertices) == 0:
            return None, set()

        # Metric unit normalization -> mm (Scaniverse / ArUco meter exports)
        unit_note = "mm (1:1 web preview)"
        max_extent = float(max(mesh.extents)) if len(mesh.extents) else 0.0
        if header_meta["unit"] in ("meter", "meters", "m") or (not header_meta["unit"] and 0.03 <= max_extent <= 1.2):
            mesh.apply_scale(1000.0)
            unit_note = "mm (converted from meter 1:1)"
        elif header_meta["unit"] in ("cm", "centimeter", "centimeters"):
            mesh.apply_scale(10.0)
            unit_note = "mm (converted from cm 1:1)"

        # Center cleanly at origin
        mesh.apply_translation(-mesh.centroid)

        # Optimize 8K/4K texture to crisp web-ready 2048px JPEG for smooth mobile QR rendering
        im = Image.open(primary_tex_local).convert("RGB")
        if max(im.size) > 2048:
            im.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
        jpg_buf = io.BytesIO()
        im.save(jpg_buf, format="JPEG", quality=88, optimize=True)
        jpg_buf.seek(0)
        im_jpg = Image.open(jpg_buf)
        im_jpg.load()

        uv = getattr(mesh.visual, "uv", None)
        if uv is not None and len(uv) == len(mesh.vertices):
            pbr = trimesh.visual.material.PBRMaterial(
                baseColorTexture=im_jpg,
                roughnessFactor=0.72,
                metallicFactor=0.0,
                doubleSided=True,
            )
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=pbr)

        mesh.export(out_glb_path)

    return {
        "vendor": header_meta["vendor"] or "Photogrammetry / Textured OBJ",
        "units": unit_note,
        "originalFormat": f"OBJ+MTL+{os.path.splitext(tex_infos[0].filename)[1].lstrip('.').upper()}",
        "previewFormat": "GLB (Textured 1:1 mm)",
        "extentsMm": [round(float(v), 1) for v in mesh.extents],
    }, consumed


def main():
    if len(sys.argv) < 3:
        sys.exit(1)
    zip_path = sys.argv[1]
    files_dir = sys.argv[2]
    os.makedirs(files_dir, exist_ok=True)

    manifest = {}
    results = []
    total_size = 0
    stamp = int(time.time() * 1000)

    with zipfile.ZipFile(zip_path, "r") as z:
        all_members_by_norm = {}
        valid_infos = []

        # Pass 1: index members & find mmcr_manifest.json or metadata.json
        for info in z.infolist():
            if info.is_dir():
                continue
            norm = info.filename.replace("\\", "/").lstrip("./")
            if norm.startswith("__MACOSX") or "/." in norm or norm.startswith(".") or ".." in norm:
                continue
            all_members_by_norm[norm.lower()] = info
            valid_infos.append((norm, info))

            base = os.path.basename(norm).lower()
            if base in ("mmcr_manifest.json", "metadata.json") and norm.count("/") <= 1 and not manifest:
                try:
                    manifest = json.loads(z.read(info.filename).decode("utf-8-sig"))
                except Exception:
                    manifest = {}

        by_path, by_basename = build_manifest_lookup(manifest)
        consumed_paths = set()
        baked_obj_results = {}

        # Pass 1.5: bake textured OBJ + MTL + JPG/PNG bundles (e.g. Scaniverse) into single GLB
        for idx, (norm, info) in enumerate(valid_infos):
            if os.path.splitext(norm.lower())[1] != ".obj":
                continue
            asset_id = f"AST-ZIP-{stamp:x}-{idx}".upper()
            out_glb_name = f"{asset_id}.glb"
            out_glb_path = os.path.join(files_dir, out_glb_name)
            try:
                baked_meta, consumed = bake_textured_obj_to_glb(z, info, norm, all_members_by_norm, out_glb_path)
                if baked_meta and os.path.exists(out_glb_path):
                    consumed_paths.update(consumed)
                    baked_obj_results[norm.lower()] = (asset_id, out_glb_name, out_glb_path, baked_meta)
            except Exception:
                if os.path.exists(out_glb_path):
                    os.remove(out_glb_path)

        # Pass 2: emit assets (skipping consumed MTL & texture atlas images)
        for idx, (name, info) in enumerate(valid_infos):
            base_name = os.path.basename(name)
            if base_name.lower() in ("mmcr_manifest.json", "metadata.json"):
                continue
            if name.lower() in consumed_paths:
                continue

            ext = os.path.splitext(name.lower())[1].lstrip(".")
            if ext not in ALLOWED_EXT:
                continue

            total_size += info.file_size
            if total_size > MAX_TOTAL_UNCOMPRESSED:
                raise RuntimeError("ZIP archive uncompressed size exceeds 350 MB safety limit")

            baked = baked_obj_results.get(name.lower())
            if baked:
                asset_id, out_name, out_path, baked_meta = baked
                with open(out_path, "rb") as f:
                    raw = f.read()
                sha = hashlib.sha256(raw).hexdigest()
                out_ext = "glb"
            else:
                raw = z.read(info.filename)
                sha = hashlib.sha256(raw).hexdigest()
                asset_id = f"AST-ZIP-{stamp:x}-{idx}".upper()
                out_name = f"{asset_id}.{ext}"
                out_path = os.path.join(files_dir, out_name)
                with open(out_path, "wb") as out_f:
                    out_f.write(raw)
                out_ext = ext
                baked_meta = None

            # Match manifest entry (exact path -> path without top-level folder -> basename)
            low_name = name.lower()
            stripped_top = low_name.split("/", 1)[1] if "/" in low_name else low_name
            m_entry = by_path.get(low_name) or by_path.get(stripped_top) or by_basename.get(base_name.lower()) or {}

            slot = normalize_slot(str(m_entry.get("slot") or "")) or infer_slot_from_path(name, ext)
            preset = SLOT_PRESETS.get(slot, SLOT_PRESETS["photo-front"])

            clean_base = re.sub(r"[_-]+", " ", os.path.splitext(base_name)[0]).strip() or base_name
            title = str(m_entry.get("title") or clean_base)
            phase = str(m_entry.get("phase") or detect_phase_from_path(name) or preset["defaultPhase"])
            encounter_key = str(m_entry.get("encounterKey") or m_entry.get("encounterId") or phase)

            icon_slug = str(m_entry.get("iconSlug") or preset["iconSlug"])
            if slot == "xray-ceph" and re.search(r"\bpa\b|so_thang", low_name):
                icon_slug = "pa-cephalogram"

            results.append({
                "id": asset_id,
                "fileName": out_name,
                "origName": base_name,
                "zipPath": name,
                "ext": out_ext,
                "byteLength": len(raw),
                "sha256": sha,
                "slot": slot,
                "type": m_entry.get("type") or preset["type"],
                "modality": m_entry.get("modality") or preset["modality"],
                "subCategory": m_entry.get("subCategory") or preset["subCategory"],
                "subVariant": m_entry.get("subVariant") or preset["subVariant"],
                "iconSlug": icon_slug,
                "region": m_entry.get("region") or preset["region"],
                "title": title,
                "viewTag": str(m_entry.get("viewTag") or preset["subVariant"] or preset["region"]),
                "phase": phase,
                "encounterKey": encounter_key,
                "capturedAt": m_entry.get("capturedAt") or "",
                "deviceVendor": m_entry.get("deviceVendor") or (baked_meta["vendor"] if baked_meta else ""),
                "originalFormat": baked_meta["originalFormat"] if baked_meta else out_ext.upper(),
                "previewFormat": baked_meta["previewFormat"] if baked_meta else out_ext.upper(),
                "units": baked_meta["units"] if baked_meta else "mm (uncalibrated web preview)",
                "matchedBy": "manifest" if m_entry else ("scaniverse-glb" if baked_meta else "auto-path"),
            })

    print(json.dumps({"manifest": manifest, "assets": results}, ensure_ascii=False))


if __name__ == "__main__":
    main()
