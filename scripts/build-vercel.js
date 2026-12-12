const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public');

const STATIC_FILES = [
  'index.html',
  'styles.css',
  'app.js',
  'ipad.html',
  'ipad.css',
  'ipad.js',
  'viewer-3d.js',
  'cbct-mpr-viewer.js',
  'cbct-study-manager.js',
  'clinical-media.js',
  'medical-imagery.js',
  'mesh-optimizer.js',
  'qr-generator.js',
  'storage-db.js',
  'three-engine.js',
  'upload-studio.js',
  'manifest.webmanifest',
  'manifest-ipad.webmanifest',
  'sw.js'
];

const STATIC_DIRS = ['assets', 'data'];

if (fs.existsSync(OUT_DIR)) {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}
fs.mkdirSync(OUT_DIR, { recursive: true });

let copiedFiles = 0;
for (const file of STATIC_FILES) {
  const src = path.join(ROOT, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(OUT_DIR, file));
    copiedFiles += 1;
  }
}

for (const dir of STATIC_DIRS) {
  const src = path.join(ROOT, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(OUT_DIR, dir), { recursive: true });
  }
}

console.log(`[build-vercel] Prepared static output in public/ (${copiedFiles} root files + ${STATIC_DIRS.join(', ')})`);
