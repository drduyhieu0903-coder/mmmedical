"""
Extract 48 3D Dental & Craniofacial UI Icons from 6 uploaded sprite sheets
into 256x256 RGBA rounded PNGs + multi-size Windows ICOs (16, 32, 48, 64, 256).

Outputs identically into:
  1. d:/Desktop/facial scan/multimodal-medical-case-record/assets/icons/
  2. d:/Desktop/facial scan/dental-icons/
  3. C:/Users/DELL/.gemini/config/skills/dental-3d-icons/resources/
Also generates a visual verification contact sheet in scratch/.
"""

import io
import json
import os
import shutil
import struct
from PIL import Image, ImageDraw

UPLOAD_DIR = r"C:/Users/DELL/.gemini/antigravity/brain/e10e1671-0ad7-4c2c-826c-23c8abbbde30/.user_uploaded"
SCRATCH_SHEET = r"C:/Users/DELL/.gemini/antigravity/brain/e10e1671-0ad7-4c2c-826c-23c8abbbde30/scratch/icons_contact_sheet.png"

OUT_DIRS = [
    r"d:/Desktop/facial scan/multimodal-medical-case-record/assets/icons",
    r"d:/Desktop/facial scan/dental-icons",
    r"C:/Users/DELL/.gemini/config/skills/dental-3d-icons/resources",
]

# Measured inner artwork boxes (excluding outer rounded frame border & bottom text labels)
SHEET1_COLS = [(22, 237), (280, 495), (537, 752), (795, 1009)]
SHEET1_ROWS = [(18, 189), (260, 430)]

SHEET26_COLS = [(25, 234), (279, 488), (534, 743), (788, 997)]
SHEET26_ROWS = [(21, 227), (308, 513)]

SHEETS = [
    {
        "file": "media_1796269547703_ff93857f.jpg",
        "cols": SHEET1_COLS,
        "rows": SHEET1_ROWS,
        "items": [
            (0, 0, "facial-photo-front", "Facial Photo (Front)", "extraoral"),
            (0, 1, "facial-photo-profile", "Facial Photo (Profile)", "extraoral"),
            (0, 2, "intraoral-frontal", "Intraoral (Frontal)", "intraoral"),
            (0, 3, "occlusal-view-upper-lower", "Occlusal View (Upper/Lower)", "occlusal"),
            (1, 0, "lateral-cephalogram", "Lateral Cephalogram", "radiograph"),
            (1, 1, "panoramic-opg", "Panoramic (OPG)", "radiograph"),
            (1, 2, "digital-case-summary", "Digital Case Summary", "clinical-record"),
            (1, 3, "video-analysis", "Video Analysis", "video"),
        ],
    },
    {
        "file": "media_1796269588235_62e1d0fe.jpg",
        "cols": SHEET26_COLS,
        "rows": SHEET26_ROWS,
        "items": [
            (0, 0, "3d-facial-scan", "3D Facial Scan", "3d-modality"),
            (0, 1, "intraoral-scan", "Intraoral Scan", "3d-modality"),
            (0, 2, "cbct-cone-beam-ct", "CBCT (Cone Beam CT)", "3d-modality"),
            (0, 3, "exocad-view", "Exocad View", "3d-modality"),
            (1, 0, "ios-model", "IOS Model", "3d-modality"),
            (1, 1, "cephalometric-analysis", "Cephalometric (Analysis)", "analysis"),
            (1, 2, "video-analysis-smile-arc", "Video Analysis (Smile Arc)", "video"),
            (1, 3, "patient-twin-vision", "Patient Twin Vision", "brand-twin"),
        ],
    },
    {
        "file": "media_1796269668036_2e0a033f.jpg",
        "cols": SHEET26_COLS,
        "rows": SHEET26_ROWS,
        "items": [
            (0, 0, "female-patient-avatar-3d", "Female Patient Avatar (3D)", "avatar"),
            (0, 1, "male-patient-avatar-3d", "Male Patient Avatar (3D)", "avatar"),
            (0, 2, "generic-patient-hologram", "Generic Patient (3D Hologram)", "avatar"),
            (0, 3, "anatomy-bone-avatar-3d", "Anatomy & Bone Avatar (3D)", "avatar"),
            (1, 0, "patient-info-id", "Patient Info / ID", "clinical-record"),
            (1, 1, "case-timeline", "Case Timeline", "clinical-record"),
            (1, 2, "medical-history-case", "Medical History / Case #", "clinical-record"),
            (1, 3, "complete-status", "Complete (Status)", "clinical-record"),
        ],
    },
    {
        "file": "media_1796269729371_b3441e15.jpg",
        "cols": SHEET26_COLS,
        "rows": SHEET26_ROWS,
        "items": [
            (0, 0, "social-smile-followup", "Social Smile (Follow-up)", "extraoral"),
            (0, 1, "dynamic-occlusion-smile-arc", "Dynamic Occlusion & Smile Arc", "video"),
            (0, 2, "followup-jaw-excursion-video", "Follow-up Jaw Excursion Video", "video"),
            (0, 3, "anterior-crossbite-view", "Anterior Crossbite View", "intraoral"),
            (1, 0, "maxillary-arch-mirror", "Maxillary Arch Mirror", "occlusal"),
            (1, 1, "mandibular-arch-mirror", "Mandibular Arch Mirror", "occlusal"),
            (1, 2, "structured-planning-note", "Structured Planning Note", "clinical-record"),
            (1, 3, "post-setup-evaluation", "Post-Setup Evaluation", "analysis"),
        ],
    },
    {
        "file": "media_1796269984279_5d909149.jpg",
        "cols": SHEET26_COLS,
        "rows": SHEET26_ROWS,
        "items": [
            (0, 0, "panoramic-opg-alt", "Panoramic OPG", "radiograph"),
            (0, 1, "lateral-cephalogram-alt", "Lateral Cephalogram (Alt)", "radiograph"),
            (0, 2, "pa-cephalogram", "PA Cephalogram", "radiograph"),
            (0, 3, "cbct-3d-scan", "CBCT 3D Scan", "3d-modality"),
            (1, 0, "frontal-facial-photo", "Frontal Facial Photo", "extraoral"),
            (1, 1, "profile-facial-photo", "Profile Facial Photo", "extraoral"),
            (1, 2, "intraoral-occlusal-photo", "Intraoral Occlusal Photo", "occlusal"),
            (1, 3, "intraoral-frontal-photo", "Intraoral Frontal Photo", "intraoral"),
        ],
    },
    {
        "file": "media_1796270054714_72fb819d.jpg",
        "cols": SHEET26_COLS,
        "rows": SHEET26_ROWS,
        "items": [
            (0, 0, "diagnostic-ai-analyze", "Diagnostic AI Analyze", "specialty"),
            (0, 1, "treatment-planning-3d", "Treatment Planning (3D)", "analysis"),
            (0, 2, "treatment-outcome-simulation", "Treatment Outcome (Simulation)", "analysis"),
            (0, 3, "dicom-slices-viewer", "DICOM Slices Viewer", "3d-modality"),
            (1, 0, "orthodontic-bracket-braces", "Orthodontic Bracket (Braces)", "specialty"),
            (1, 1, "dental-implant-3d", "Dental Implant (3D)", "specialty"),
            (1, 2, "jaw-joint-tmj-analysis", "Jaw Joint (TMJ) Analysis", "specialty"),
            (1, 3, "export-share-case", "Export & Share Case", "clinical-record"),
        ],
    },
]


def make_rounded_mask(size: int, radius: int) -> Image.Image:
    scale = 4
    hi = Image.new("L", (size * scale, size * scale), 0)
    draw = ImageDraw.Draw(hi)
    draw.rounded_rectangle(
        [0, 0, size * scale - 1, size * scale - 1],
        radius=radius * scale,
        fill=255,
    )
    return hi.resize((size, size), Image.Resampling.LANCZOS)


def format_square_icon(patch: Image.Image, size: int = 256, bg=(7, 12, 26, 255)) -> Image.Image:
    pw, ph = patch.size
    canvas = Image.new("RGBA", (size, size), bg)
    # Fit inside 256x256 cleanly while preserving exact aspect ratio
    scale = min((size - 8) / pw, (size - 8) / ph)
    nw = max(1, int(round(pw * scale)))
    nh = max(1, int(round(ph * scale)))
    resized = patch.convert("RGBA").resize((nw, nh), Image.Resampling.LANCZOS)
    ox = (size - nw) // 2
    oy = (size - nh) // 2
    canvas.paste(resized, (ox, oy), resized)
    mask = make_rounded_mask(size, 36)
    canvas.putalpha(mask)
    return canvas


def write_multi_ico(img: Image.Image, out_path: str, sizes=(16, 32, 48, 64, 256)) -> None:
    """Write strict 32-bit RGBA PNG-compressed multi-resolution Windows ICO."""
    png_blobs = []
    for s in sizes:
        sub = img if img.size == (s, s) else img.resize((s, s), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        sub.save(buf, format="PNG", optimize=True)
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

    manifest_icons = []
    rendered_thumbs = []

    for sheet in SHEETS:
        src_path = os.path.join(UPLOAD_DIR, sheet["file"])
        im = Image.open(src_path).convert("RGBA")
        cols = sheet["cols"]
        rows = sheet["rows"]

        for r, c, slug, label, category in sheet["items"]:
            x0, x1 = cols[c]
            y0, y1 = rows[r]
            patch = im.crop((x0, y0, x1, y1))
            icon_img = format_square_icon(patch, size=256)

            png_path = os.path.join(png_dir, f"{slug}.png")
            ico_path = os.path.join(ico_dir, f"{slug}.ico")
            icon_img.save(png_path, format="PNG", optimize=True)
            write_multi_ico(icon_img, ico_path)

            manifest_icons.append({
                "slug": slug,
                "label": label,
                "category": category,
                "png": f"png/{slug}.png",
                "ico": f"ico/{slug}.ico",
                "size": "256x256",
                "icoSizes": [16, 32, 48, 64, 256],
            })
            rendered_thumbs.append((slug, icon_img))

    manifest = {
        "name": "MMCR 3D Dental Icon Pack",
        "version": "1.0.0",
        "total": len(manifest_icons),
        "categories": sorted(list({m["category"] for m in manifest_icons})),
        "icons": manifest_icons,
    }
    manifest_path = os.path.join(primary_dir, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    # Mirror to workspace standalone dental-icons/ & global Antigravity skill resources/
    for dest_root in OUT_DIRS[1:]:
        os.makedirs(dest_root, exist_ok=True)
        for sub in ("png", "ico"):
            src_sub = os.path.join(primary_dir, sub)
            dst_sub = os.path.join(dest_root, sub)
            if os.path.exists(dst_sub):
                shutil.rmtree(dst_sub)
            shutil.copytree(src_sub, dst_sub)
        shutil.copy2(manifest_path, os.path.join(dest_root, "manifest.json"))

    # Visual contact sheet (8x6 grid at 128x128 tiles)
    os.makedirs(os.path.dirname(SCRATCH_SHEET), exist_ok=True)
    cols_n, rows_n = 8, 6
    tile = 136
    sheet_img = Image.new("RGBA", (cols_n * tile + 16, rows_n * tile + 16), (11, 19, 38, 255))
    for idx, (slug, ic) in enumerate(rendered_thumbs):
        r, c = divmod(idx, cols_n)
        thumb = ic.resize((120, 120), Image.Resampling.LANCZOS)
        sheet_img.paste(thumb, (8 + c * tile + 8, 8 + r * tile + 8), thumb)
    sheet_img.convert("RGB").save(SCRATCH_SHEET, format="PNG")
    print(f"Extracted {len(manifest_icons)} PNG + ICO icons cleanly across {len(OUT_DIRS)} locations.")


if __name__ == "__main__":
    main()
