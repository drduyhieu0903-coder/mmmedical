FROM node:20-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json server.js index.html styles.css app.js ipad.html ipad.css ipad.js viewer-3d.js clinical-media.js medical-imagery.js mesh-optimizer.js qr-generator.js storage-db.js three-engine.js upload-studio.js manifest.webmanifest manifest-ipad.webmanifest sw.js ./
COPY assets ./assets
COPY data ./data
COPY scripts ./scripts

RUN mkdir -p /var/data/mmcr/files

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8123 \
    MMCR_DATA_DIR=/var/data/mmcr \
    PYTHON_BIN=python3 \
    DISABLE_CLOUDFLARED=1

EXPOSE 8123

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8123) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
