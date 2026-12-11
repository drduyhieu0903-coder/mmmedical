@echo off
title Med3D QR - Server & Cloudflare Tunnel
echo Dang khoi chay Med3D QR Server & Cloudflare Quick Tunnel...
cd /d "%~dp0"
start "" "http://localhost:8123"
node server.js
pause
