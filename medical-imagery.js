/**
 * Trình tạo ảnh lâm sàng 2D & X-quang / CBCT chất lượng cao bằng HTML5 Canvas
 * Tạo hình ảnh trực quan sắc nét (không phụ thuộc ảnh ngoài mạng) cho các ca bệnh Răng Hàm Mặt.
 */

export function renderMedicalImageToDataURL(item, caseObj) {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');

  const preset = caseObj?.modelPreset || 'class3';
  const type = item.type || 'panorama';

  if (type === 'ceph') {
    drawCephalometric(ctx, 960, 640, caseObj, preset);
  } else if (type === 'panorama') {
    drawPanoramic(ctx, 960, 640, caseObj, preset);
  } else if (type === 'cbct-slice') {
    drawCBCTSlice(ctx, 960, 640, caseObj, preset);
  } else if (type === 'intraoral-front' || type === 'intraoral-occlusal' || type === 'intraoral-palate') {
    drawIntraoralPhoto(ctx, 960, 640, caseObj, type, preset);
  } else if (type === 'facial-grid' || type === 'extraoral-profile') {
    drawExtraoralAnalysis(ctx, 960, 640, caseObj, type, preset);
  } else if (type === 'cleft-diagram') {
    drawCleftSurgicalDiagram(ctx, 960, 640, caseObj);
  } else {
    drawPanoramic(ctx, 960, 640, caseObj, preset);
  }

  // Watermark ẩn danh y khoa ở góc dưới
  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(16, 594, 420, 30);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.strokeRect(16, 594, 420, 30);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 13px "Inter", system-ui, sans-serif';
  ctx.fillText(`ANONYMIZED • ${caseObj.code} • ${item.viewTag || '2D'} • TRAINING ONLY`, 28, 614);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

function drawXrayBackground(ctx, w, h) {
  const grad = ctx.createRadialGradient(w * 0.52, h * 0.46, 40, w * 0.5, h * 0.5, w * 0.65);
  grad.addColorStop(0, '#1e293b');
  grad.addColorStop(0.55, '#0f172a');
  grad.addColorStop(1, '#020617');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Lưới đo đạc y khoa mờ
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 40) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = 0; y < h; y += 40) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
}

function drawCephalometric(ctx, w, h, caseObj, preset) {
  drawXrayBackground(ctx, w, h);

  // Bóng mô mềm mặt nghiêng
  ctx.save();
  ctx.fillStyle = 'rgba(203, 213, 225, 0.14)';
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(310, 80);
  ctx.quadraticCurveTo(560, 70, 620, 175); // trán
  ctx.quadraticCurveTo(645, 225, 685, 295); // mũi
  ctx.quadraticCurveTo(665, 315, 645, 332); // nhân trung
  const lowerLipX = preset === 'class3' ? 672 : 638;
  ctx.quadraticCurveTo(652, 355, 640, 368); // môi trên
  ctx.quadraticCurveTo(lowerLipX, 395, lowerLipX - 8, 425); // môi dưới
  ctx.quadraticCurveTo(lowerLipX + 12, 468, lowerLipX - 18, 495); // cằm
  ctx.quadraticCurveTo(585, 520, 520, 525); // cổ
  ctx.lineTo(440, 580);
  ctx.lineTo(290, 580);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Hộp sọ & Nền sọ
  ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.18)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(320, 150);
  ctx.bezierCurveTo(360, 95, 550, 95, 600, 185);
  ctx.lineTo(612, 245); // Nasion
  ctx.lineTo(520, 230); // Sella region
  ctx.quadraticCurveTo(465, 225, 450, 248); // Sella turcica
  ctx.lineTo(395, 330);
  ctx.stroke();

  // Xương hàm trên (Maxilla)
  ctx.beginPath();
  ctx.moveTo(618, 310); // ANS
  ctx.quadraticCurveTo(560, 315, 515, 318); // PNS
  ctx.lineTo(525, 342);
  ctx.quadraticCurveTo(575, 345, 608, 362); // A-point
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Xương hàm dưới (Mandible)
  const mandShift = preset === 'class3' ? 28 : 0;
  ctx.beginPath();
  ctx.moveTo(435, 320); // Condyle
  ctx.lineTo(430, 445); // Gonion
  ctx.quadraticCurveTo(510, 488, 635 + mandShift, 490); // Menton/Pogonion
  ctx.quadraticCurveTo(648 + mandShift, 465, 628 + mandShift, 422); // B-point
  ctx.lineTo(535 + mandShift * 0.5, 412);
  ctx.lineTo(475, 335); // Coronoid
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Răng cửa trên & dưới
  ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
  ctx.beginPath();
  ctx.ellipse(614, 372, 6, 17, -0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(622 + mandShift, 382, 6, 17, 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Đường đo góc Ceph (SNA / SNB / ANB)
  const S = [455, 236];
  const N = [612, 245];
  const A = [608, 350];
  const B = [625 + mandShift, 425];

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(...S); ctx.lineTo(...N);
  ctx.lineTo(...A);
  ctx.moveTo(...N); ctx.lineTo(...B);
  ctx.stroke();
  ctx.setLineDash([]);

  // Đánh dấu điểm mốc
  const pts = [
    { pt: S, label: 'S (Sella)' },
    { pt: N, label: 'N (Nasion)' },
    { pt: A, label: 'A' },
    { pt: B, label: 'B' }
  ];
  pts.forEach(({ pt, label }) => {
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath(); ctx.arc(pt[0], pt[1], 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText(label, pt[0] + 10, pt[1] + 4);
  });

  // Bảng thông số Ceph
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fillRect(670, 32, 258, 152);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.strokeRect(670, 32, 258, 152);
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 14px Inter, sans-serif';
  ctx.fillText('CEPHALOMETRIC TRACE', 688, 58);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '13px monospace';
  ctx.fillText('SNA : 79.5°  (Norm: 82°±2)', 688, 86);
  ctx.fillText('SNB : 85.2°  (Norm: 80°±2)', 688, 110);
  ctx.fillStyle = '#fb7185';
  ctx.fillText('ANB : -5.7°  (Skeletal III)', 688, 134);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('Wits: -8.4 mm', 688, 158);
  ctx.restore();
}

function drawPanoramic(ctx, w, h, caseObj, preset) {
  drawXrayBackground(ctx, w, h);

  ctx.save();
  // Khung xương hàm trên và hàm dưới toàn cảnh
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 2;

  // Xoang hàm hai bên
  ctx.beginPath();
  ctx.ellipse(305, 225, 85, 55, 0.1, 0, Math.PI * 2);
  ctx.ellipse(655, 225, 85, 55, -0.1, 0, Math.PI * 2);
  ctx.stroke();

  // Xương hàm dưới parabol
  ctx.beginPath();
  ctx.moveTo(135, 195);
  ctx.quadraticCurveTo(130, 415, 250, 455);
  ctx.quadraticCurveTo(480, 515, 710, 455);
  ctx.quadraticCurveTo(830, 415, 825, 195);
  ctx.lineTo(790, 210);
  ctx.quadraticCurveTo(790, 385, 690, 415);
  ctx.quadraticCurveTo(480, 470, 270, 415);
  ctx.quadraticCurveTo(170, 385, 170, 210);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Đường đi ống thần kinh răng dưới (IAN)
  ctx.strokeStyle = preset === 'wisdom' || preset === 'implant' ? 'rgba(251, 191, 36, 0.85)' : 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(158, 290);
  ctx.quadraticCurveTo(215, 425, 385, 442);
  ctx.moveTo(802, 290);
  ctx.quadraticCurveTo(745, 425, 575, 442);
  ctx.stroke();
  ctx.setLineDash([]);

  // Vẽ 16 vị trí răng hàm trên & 16 vị trí răng hàm dưới
  const drawTooth = (cx, cy, rw, rh, angle, isImplant = false, isImpacted = false) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    if (isImplant) {
      // Vẽ trụ Implant Titanium sáng kim loại
      ctx.fillStyle = '#e2e8f0';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.fillRect(-rw * 0.45, -rh * 0.2, rw * 0.9, rh * 0.95);
      ctx.strokeRect(-rw * 0.45, -rh * 0.2, rw * 0.9, rh * 0.95);
      for (let y = 0; y < rh * 0.7; y += 6) {
        ctx.beginPath(); ctx.moveTo(-rw * 0.45, y); ctx.lineTo(rw * 0.45, y); ctx.stroke();
      }
      ctx.restore();
      return;
    }
    ctx.fillStyle = isImpacted ? 'rgba(251, 113, 133, 0.72)' : 'rgba(241, 245, 249, 0.78)';
    ctx.strokeStyle = isImpacted ? '#fb7185' : 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-rw / 2, -rh / 2, rw, rh, 6);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };

  for (let i = -7; i <= 7; i++) {
    const t = i / 7;
    const x = 480 + t * 265;
    const curveY = 305 - Math.cos(t * 1.1) * 18;
    const rw = Math.abs(i) >= 5 ? 26 : 18;
    // Hàm trên
    drawTooth(x, curveY - 35, rw, 52, t * 0.12);
    // Hàm dưới
    const isR36 = preset === 'implant' && i === 5;
    drawTooth(x, curveY + 42, rw, 54, -t * 0.1, isR36, false);
  }

  // Răng khôn 48 mọc lệch ngầm (nếu preset === 'wisdom' hoặc 'class3')
  if (preset === 'wisdom') {
    drawTooth(218, 368, 25, 50, 0.85, false, true);
    ctx.fillStyle = '#fb7185';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.fillText('R48 mọc lệch gần 45° — Sát ống thần kinh IAN', 48, 535);
  } else if (preset === 'implant') {
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.fillText('Vùng R36: Mất răng đơn lẻ — Đánh giá đặt Implant Ø4.5×10 mm', 48, 535);
  }

  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 15px Inter, sans-serif';
  ctx.fillText('R (PHẢI)', 36, 48);
  ctx.fillText('L (TRÁI)', 860, 48);
  ctx.restore();
}

function drawCBCTSlice(ctx, w, h, caseObj, preset) {
  drawXrayBackground(ctx, w, h);

  ctx.save();
  // Chia 3 khung lát cắt CBCT: Axial / Coronal / Sagittal
  const panels = [
    { x: 30, y: 36, pw: 285, ph: 530, title: 'CORONAL SLICE (Mặt cắt đứng ngang)' },
    { x: 337, y: 36, pw: 285, ph: 530, title: 'SAGITTAL SLICE (Mặt cắt đứng dọc)' },
    { x: 644, y: 36, pw: 285, ph: 530, title: '3D VOLUME / AXIAL VIEW' }
  ];

  panels.forEach((p, idx) => {
    ctx.fillStyle = '#090f1d';
    ctx.fillRect(p.x, p.y, p.pw, p.ph);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.strokeRect(p.x, p.y, p.pw, p.ph);

    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 12px Inter, sans-serif';
    ctx.fillText(p.title, p.x + 14, p.y + 24);

    // Tâm chữ thập định vị CBCT
    const cx = p.x + p.pw / 2;
    const cy = p.y + p.ph / 2;
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
    ctx.beginPath();
    ctx.moveTo(cx, p.y + 36); ctx.lineTo(cx, p.y + p.ph - 15);
    ctx.moveTo(p.x + 12, cy); ctx.lineTo(p.x + p.pw - 12, cy);
    ctx.stroke();

    // Hình thái xương ổ răng / khối xương mặt cắt
    ctx.fillStyle = 'rgba(226, 232, 240, 0.25)';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;

    if (idx === 0) {
      // Lát cắt xương hàm hình chữ U ngược
      ctx.beginPath();
      ctx.moveTo(cx - 52, cy + 160);
      ctx.quadraticCurveTo(cx - 60, cy - 30, cx - 22, cy - 75);
      ctx.quadraticCurveTo(cx, cy - 90, cx + 22, cy - 75);
      ctx.quadraticCurveTo(cx + 60, cy - 30, cx + 52, cy + 160);
      ctx.closePath();
      ctx.fill(); ctx.stroke();

      // Ống thần kinh răng dưới (tròn vàng)
      ctx.fillStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.beginPath(); ctx.arc(cx + 4, cy + 80, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fde047';
      ctx.font = '12px monospace';
      ctx.fillText('IAN', cx + 20, cy + 84);

      if (preset === 'implant') {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.fillRect(cx - 16, cy - 75, 32, 115);
        ctx.strokeStyle = '#38bdf8';
        ctx.strokeRect(cx - 16, cy - 75, 32, 115);
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('2.8 mm safety', cx - 44, cy + 56);
      } else if (preset === 'wisdom') {
        ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
        ctx.beginPath();
        ctx.ellipse(cx - 6, cy - 18, 28, 65, 0.15, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (idx === 1) {
      ctx.beginPath();
      ctx.roundRect(cx - 95, cy - 45, 190, 155, 22);
      ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - 95, cy + 68);
      ctx.quadraticCurveTo(cx, cy + 78, cx + 95, cy + 60);
      ctx.stroke();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '12px monospace';
      ctx.fillText('H: 12.8 mm | W: 6.2 mm', p.x + 20, p.y + p.ph - 24);
    } else {
      // Lát cắt Axial / ZMC trauma
      ctx.beginPath();
      ctx.ellipse(cx, cy, 95, 125, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      if (preset === 'trauma') {
        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cx + 68, cy - 45);
        ctx.lineTo(cx + 85, cy + 20);
        ctx.stroke();
        ctx.fillStyle = '#fb7185';
        ctx.fillText('ZMC Fracture (-5.5 mm)', p.x + 20, p.y + p.ph - 24);
      }
    }
  });
  ctx.restore();
}

function drawIntraoralPhoto(ctx, w, h, caseObj, type, preset) {
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#3b1019');
  bg.addColorStop(0.5, '#68212f');
  bg.addColorStop(1, '#3b1019');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  // Khoang miệng tối bên trong
  ctx.fillStyle = '#240910';
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, 360, 210, 0, 0, Math.PI * 2);
  ctx.fill();

  // Lợi hàm trên & hàm dưới
  const drawArch = (isUpper) => {
    const baseY = isUpper ? 215 : 415;
    ctx.fillStyle = '#e07a8a';
    ctx.beginPath();
    ctx.ellipse(w / 2, isUpper ? baseY - 52 : baseY + 52, 310, 90, 0, 0, Math.PI * 2);
    ctx.fill();

    // Vẽ từng răng trong miệng
    for (let i = -5; i <= 5; i++) {
      if (preset === 'implant' && !isUpper && i === 4) {
        // Khoảng mất răng 36
        continue;
      }
      const x = w / 2 + i * 48 + (preset === 'class3' && !isUpper ? -6 : 0);
      const scale = 1 - Math.abs(i) * 0.04;
      const tw = (Math.abs(i) <= 1 ? 42 : 34) * scale;
      const th = (Math.abs(i) <= 1 ? 72 : 58) * scale;
      const y = isUpper ? baseY + Math.abs(i) * 4 : baseY - Math.abs(i) * 4;

      const toothGrad = ctx.createLinearGradient(x, y - th / 2, x, y + th / 2);
      toothGrad.addColorStop(0, '#fffdf7');
      toothGrad.addColorStop(0.7, '#f4ebd9');
      toothGrad.addColorStop(1, '#e6d8bd');

      ctx.fillStyle = toothGrad;
      ctx.strokeStyle = 'rgba(180, 140, 110, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x - tw / 2, y - th / 2, tw, th, 10);
      ctx.fill();
      ctx.stroke();
    }
  };

  if (preset === 'class3') {
    // Hạng III: Hàm dưới che phía trước hàm trên vùng răng cửa
    drawArch(true);
    drawArch(false);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(330, 265, 300, 120);
    ctx.setLineDash([]);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 15px Inter, sans-serif';
    ctx.fillText('Khớp cắn ngược vùng răng trước (Overjet: -4.2 mm)', 295, 130);
  } else {
    drawArch(false);
    drawArch(true);
  }

  ctx.restore();
}

function drawExtraoralAnalysis(ctx, w, h, caseObj, type, preset) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(1, '#1e293b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  // Khung lưới 3D khuôn mặt nhân trắc
  const cx = w / 2;
  const cy = h / 2;
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.fillStyle = 'rgba(226, 184, 155, 0.22)';
  ctx.lineWidth = 2;

  ctx.beginPath();
  ctx.ellipse(cx, cy - 10, 165, 225, preset === 'asymmetry' ? 0.04 : 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Đường trục dọc đối xứng giữa
  ctx.strokeStyle = '#22c55e';
  ctx.setLineDash([8, 5]);
  ctx.beginPath();
  ctx.moveTo(cx, 40); ctx.lineTo(cx, 595);
  ctx.moveTo(220, cy - 65); ctx.lineTo(740, cy - 65);
  ctx.stroke();
  ctx.setLineDash([]);

  // Thanh che vùng mắt bảo đảm ẩn danh
  ctx.fillStyle = '#020617';
  ctx.fillRect(cx - 125, cy - 88, 250, 44);
  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 12px Inter, sans-serif';
  ctx.fillText('PRIVACY MASK (ĐÃ ẨN DANH MẮT)', cx - 108, cy - 61);

  // Vẽ ArUco Marker trên trán nếu là ca khe hở môi
  if (preset === 'cleft') {
    const mx = cx - 28, my = 115, ms = 56;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(mx - 4, my - 4, ms + 8, ms + 8);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(mx, my, ms, ms);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(mx + 10, my + 10, 16, 16);
    ctx.fillRect(mx + 30, my + 28, 16, 16);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText('ArUco Calibration 30×30mm', cx + 48, 146);

    // Khe hở môi trái
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx + 28, cy + 48);
    ctx.lineTo(cx + 38, cy + 92);
    ctx.stroke();
  }

  // Các điểm mốc nhân trắc học
  const landmarks = [
    { x: cx, y: cy - 110, name: 'G (Glabella)' },
    { x: cx, y: cy + 42, name: 'Sn (Subnasale)' },
    { x: cx + (preset === 'asymmetry' ? -24 : 0), y: cy + 178, name: 'Me (Menton)' }
  ];
  landmarks.forEach((lm) => {
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath(); ctx.arc(lm.x, lm.y, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 13px Inter, sans-serif';
    ctx.fillText(lm.name, lm.x + 12, lm.y + 5);
  });

  ctx.restore();
}

function drawCleftSurgicalDiagram(ctx, w, h, caseObj) {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  const cx = w / 2, cy = h / 2;
  // Đường môi & nền mũi
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cx - 180, cy + 75);
  ctx.quadraticCurveTo(cx - 60, cy + 45, cx - 10, cy + 52);
  ctx.lineTo(cx - 18, cy - 45);
  ctx.moveTo(cx + 48, cy - 42);
  ctx.lineTo(cx + 36, cy + 55);
  ctx.quadraticCurveTo(cx + 95, cy + 50, cx + 185, cy + 75);
  ctx.stroke();

  // Đường rạch vạt xoay - đẩy Millard
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 5]);
  ctx.beginPath();
  ctx.moveTo(cx - 10, cy + 52);
  ctx.quadraticCurveTo(cx - 35, cy - 15, cx - 8, cy - 55);
  ctx.moveTo(cx + 36, cy + 55);
  ctx.lineTo(cx + 52, cy - 38);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 18px Inter, sans-serif';
  ctx.fillText('SƠ ĐỒ THIẾT KẾ VẠT XOAY – ĐẨY MILLARD CẢI TIẾN (VSP)', 170, 62);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '14px Inter, sans-serif';
  ctx.fillText('Khoảng cách khe hở CphL – CphL\': 8.4 mm  |  Chênh lệch chiều cao nhân trung: 3.8 mm', 180, 560);
  ctx.restore();
}
