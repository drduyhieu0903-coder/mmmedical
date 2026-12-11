"""
Build the complete 104-Icon 3D Dental Pack (512x512 rounded RGBA PNG + 6-size Windows ICO)
from D:/Desktop/facial scan/dental-icons/dental_104_icons_jpg_hd_pack.zip.

Syncs outputs identically to:
  1. d:/Desktop/facial scan/multimodal-medical-case-record/assets/icons/
  2. d:/Desktop/facial scan/dental-icons/
  3. C:/Users/DELL/.gemini/config/skills/dental-3d-icons/resources/
Also preserves 7 backward-compatible alias filenames for existing UI slugs.
"""

import csv
import io
import json
import os
import shutil
import struct
import zipfile
from PIL import Image, ImageDraw

ZIP_PATH = r"D:/Desktop/facial scan/dental-icons/dental_104_icons_jpg_hd_pack.zip"
OUT_DIRS = [
    r"d:/Desktop/facial scan/multimodal-medical-case-record/assets/icons",
    r"d:/Desktop/facial scan/dental-icons",
    r"C:/Users/DELL/.gemini/config/skills/dental-3d-icons/resources",
]

CATEGORY_LABELS = {
    "01_Core_Clinical_Media": ("core-clinical-media", "Core Clinical Media"),
    "02_3D_Scans_and_Models": ("3d-scans-and-models", "3D Scans & Models"),
    "03_Patient_Avatar_and_Records": ("patient-avatar-and-records", "Patient Avatar & Records"),
    "04_Followup_and_Occlusion": ("followup-and-occlusion", "Follow-up & Occlusion"),
    "05_Radiography_and_Photography": ("radiography-and-photography", "Radiography & Photography"),
    "06_AI_and_Treatment_Tools": ("ai-and-treatment-tools", "AI & Treatment Tools"),
    "07_Dental_Arch_Analysis": ("dental-arch-analysis", "Dental Arch Analysis"),
    "08_Maxillofacial_Surgery_and_VSP": ("maxillofacial-surgery-and-vsp", "Maxillofacial Surgery & VSP"),
    "09_Oral_Surgery_and_Impacted_Teeth": ("oral-surgery-and-impacted-teeth", "Oral Surgery & Impacted Teeth"),
    "10_Prosthodontics_and_Restorative": ("prosthodontics-and-restorative", "Prosthodontics & Restorative"),
    "11_Endodontics_and_Periodontics": ("endodontics-and-periodontics", "Endodontics & Periodontics"),
    "12_3D_Viewer_and_Mesh_Tools": ("3d-viewer-and-mesh-tools", "3D Viewer & Mesh Tools"),
    "13_Clinic_Workflow_and_UI": ("clinic-workflow-and-ui", "Clinic Workflow & UI"),
}

ALIASES = {
    "generic-patient-3d-hologram": ["generic-patient-hologram"],
    "anatomy-and-bone-avatar-3d": ["anatomy-bone-avatar-3d"],
    "panoramic-opg-v2": ["panoramic-opg-alt"],
    "lateral-cephalogram-v2": ["lateral-cephalogram-alt"],
    "frontal-facial-photo-camera": ["frontal-facial-photo"],
    "profile-facial-photo-camera": ["profile-facial-photo"],
    "export-and-share-case": ["export-share-case"],
}


def slug_to_label(slug: str) -> str:
    special = {
        "3d": "3D",
        "cbct": "CBCT",
        "ios": "IOS",
        "opg": "OPG",
        "pa": "PA",
        "ai": "AI",
        "tmj": "TMJ",
        "vsp": "VSP",
        "bsso": "BSSO",
        "ian": "IAN",
        "cad": "CAD",
        "cam": "CAM",
        "ui": "UI",
        "rx": "Rx",
        "ct": "CT",
        "id": "ID",
        "dicom": "DICOM",
    }
    words = []
    for w in slug.split("-"):
        words.append(special.get(w, w.capitalize()))
    return " ".join(words)


def make_rounded_mask(size: int = 512, radius: int = 72) -> Image.Image:
    scale = 2
    hi = Image.new("L", (size * scale, size * scale), 0)
    draw = ImageDraw.Draw(hi)
    draw.rounded_rectangle(
        [0, 0, size * scale - 1, size * scale - 1],
        radius=radius * scale,
        fill=255,
    )
    return hi.resize((size, size), Image.Resampling.LANCZOS)


def write_multi_ico(img: Image.Image, out_path: str, sizes=(16, 32, 48, 64, 128, 256)) -> None:
    png_blobs = []
    for s in sizes:
        sub = img.resize((s, s), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        sub.save(buf, format="PNG", compress_level=4)
        png_blobs.append((s, buf.getvalue()))

    count = len(png_blobs)
    header = struct.pack("<HHH", 0, 1, count)
    offset = 6 + 16 * count
    entries = []
    for s, blob in png_blobs:
        dim = 0 if s >= 256 else s
        entries.append(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(blob), offset))
        offset += len(blob)

    with open(out_path, "wb") as f:
        f.write(header)
        for e in entries:
            f.write(e)
        for _, blob in png_blobs:
            f.write(blob)


def main():
    primary_dir = OUT_DIRS[0]
    png_dir = os.path.join(primary_dir, "png")
    ico_dir = os.path.join(primary_dir, "ico")
    os.makedirs(png_dir, exist_ok=True)
    os.makedirs(ico_dir, exist_ok=True)

    mask = make_rounded_mask(512, 72)
    icons = []

    with zipfile.ZipFile(ZIP_PATH, "r") as z:
        csv_text = z.read("manifest_104_icons.csv").decode("utf-8-sig")
        rows = list(csv.DictReader(io.StringIO(csv_text)))

        for row in rows:
            folder = row["folder"].strip()
            rel_path = row["relative_path"].strip()
            base = os.path.splitext(row["filename"].strip())[0]
            slug = base.replace("_", "-").lower()
            cat_id, cat_label = CATEGORY_LABELS.get(folder, (folder.lower(), folder))

            raw_bytes = z.read(rel_path)
            im = Image.open(io.BytesIO(raw_bytes)).convert("RGBA")
            if im.size != (512, 512):
                im = im.resize((512, 512), Image.Resampling.LANCZOS)
            im.putalpha(mask)

            png_path = os.path.join(png_dir, f"{slug}.png")
            ico_path = os.path.join(ico_dir, f"{slug}.ico")
            im.save(png_path, format="PNG", compress_level=4)
            write_multi_ico(im, ico_path)

            for alias in ALIASES.get(slug, []):
                shutil.copy2(png_path, os.path.join(png_dir, f"{alias}.png"))
                shutil.copy2(ico_path, os.path.join(ico_dir, f"{alias}.ico"))

            icons.append({
                "index": int(row["index"]),
                "slug": slug,
                "label": slug_to_label(slug),
                "category": cat_id,
                "categoryLabel": cat_label,
                "folder": folder,
                "png": f"png/{slug}.png",
                "ico": f"ico/{slug}.ico",
                "size": "512x512",
                "icoSizes": [16, 32, 48, 64, 128, 256],
            })

    categories = [
        {"id": cid, "label": clabel}
        for cid, clabel in CATEGORY_LABELS.values()
    ]
    manifest = {
        "name": "MMCR 3D Dental HD Icon Pack",
        "version": "2.0.0",
        "total": len(icons),
        "categories": categories,
        "icons": icons,
    }
    manifest_path = os.path.join(primary_dir, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    # Mirror safely without removing existing dental_104_icons_jpg_hd_pack.zip in dental-icons/
    for dest_root in OUT_DIRS[1:]:
        os.makedirs(dest_root, exist_ok=True)
        for sub in ("png", "ico"):
            src_sub = os.path.join(primary_dir, sub)
            dst_sub = os.path.join(dest_root, sub)
            if os.path.exists(dst_sub):
                shutil.rmtree(dst_sub)
            shutil.copytree(src_sub, dst_sub)
        shutil.copy2(manifest_path, os.path.join(dest_root, "manifest.json"))

    print(f"Built {len(icons)} HD 512x512 PNG + 6-size ICO icons (+ aliases) into {len(OUT_DIRS)} destinations.")


if __name__ == "__main__":
    main()
