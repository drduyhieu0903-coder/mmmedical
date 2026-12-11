/**
 * MMCR Clinical Media Helpers, View-Specific Acquisition Guides & CBCT MPR Renderer
 */

export function getIconPngUrl(slug) {
  return `./assets/icons/png/${slug}.png`;
}

export function getIconIcoUrl(slug) {
  return `./assets/icons/ico/${slug}.ico`;
}

export function getSyntheticAvatarUrl(patient, mode = 'portrait') {
  if (mode === 'hologram') return getIconPngUrl('generic-patient-hologram');
  if (mode === 'bone') return getIconPngUrl('anatomy-bone-avatar-3d');
  const g = String(patient?.gender || '').toLowerCase();
  if (g === 'male') return getIconPngUrl('male-patient-avatar-3d');
  return getIconPngUrl('female-patient-avatar-3d');
}

export function getModalityThumbUrl(slot) {
  if (slot === 'ios') return getIconPngUrl('ios-model');
  if (slot === 'cbct') return getIconPngUrl('cbct-3d-scan');
  if (slot === 'exocad') return getIconPngUrl('exocad-view');
  return getIconPngUrl('cephalometric-analysis');
}

export function getAssetCardThumbUrl(asset) {
  if (asset?.url && !asset.renderKind && asset.type === 'image') return asset.url;
  if (asset?.iconSlug) return getIconPngUrl(asset.iconSlug);
  const rk = asset?.renderKind || '';
  if (rk === 'extraoral-front') return getIconPngUrl('facial-photo-front');
  if (rk === 'extraoral-profile') return getIconPngUrl('facial-photo-profile');
  if (rk === 'extraoral-smile') return getIconPngUrl('social-smile-followup');
  if (rk === 'intraoral-front') return getIconPngUrl('intraoral-frontal');
  if (rk === 'occlusal-upper') return getIconPngUrl('maxillary-arch-mirror');
  if (rk === 'occlusal-lower') return getIconPngUrl('mandibular-arch-mirror');
  if (rk === 'ceph') return getIconPngUrl('lateral-cephalogram');
  if (rk === 'panorama') return getIconPngUrl('panoramic-opg');
  if (asset?.type === 'video') return getIconPngUrl('video-analysis');
  if (asset?.type === 'report') return getIconPngUrl('digital-case-summary');
  return getIconPngUrl('medical-history-case');
}

/**
 * Structured Vietnamese clinical acquisition & standardization guides
 * shown when inspecting an empty/template case record item before real patient files are uploaded.
 */
export function getClinicalGuideSpec(asset) {
  const rk = asset?.renderKind || '';
  const isPaCeph = asset?.iconSlug === 'pa-cephalogram' || /\bpa\b/i.test(asset?.title || '');

  const specs = {
    'extraoral-front': {
      slotId: 'photo-front',
      iconSlug: 'facial-photo-front',
      titleVi: 'Hướng dẫn chụp Ảnh chính diện nghỉ (Frontal Rest)',
      subtitle: 'Ảnh ngoài mặt thẳng chuẩn bị trước khi đưa lên hồ sơ Digital Patient Twin',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Đầu tư thế tự nhiên (NHP)', 'Đường nối 2 đồng tử ngang', 'Môi thả lỏng tự nhiên', 'Phông nền đơn sắc'],
      steps: [
        { num: '01', title: 'Định vị tư thế đầu tự nhiên (NHP)', detail: 'Bệnh nhân nhìn thẳng vào ống kính đặt ngang tầm mắt, hai đồng tử nằm trên cùng một đường ngang song song sàn nhà, không ngẩng hay cúi.' },
        { num: '02', title: 'Thiết lập máy ảnh & ánh sáng', detail: 'Dùng tiêu cự 85–105 mm (hoặc camera chân dung tránh méo mũi), hai nguồn sáng đều hai bên trên nền xám/xanh/đen mờ để không đổ bóng.' },
        { num: '03', title: 'Trạng thái môi & che thông tin', detail: 'Hai hàm chạm nhẹ ở vị trí nghỉ, môi khép thả lỏng; vén gọn tóc khỏi trán và tai; không chụp kèm thẻ tên cá nhân hoặc bảng thông tin định danh.' },
        { num: '04', title: 'Kiểm tra & tải file lên hồ sơ', detail: 'Đảm bảo ảnh nét ở sống mũi và hai tai lộ cân đối, xuất file .JPG / .PNG rồi bấm nút tải vào đúng ô Chính diện nghỉ (Frontal).' }
      ]
    },
    'extraoral-profile': {
      slotId: 'photo-profile',
      iconSlug: 'facial-photo-profile',
      titleVi: 'Hướng dẫn chụp Ảnh mặt bên / Nghiêng 90° (Profile)',
      subtitle: 'Đánh giá tương quan xương hàm, góc mũi–môi và đường thẩm mỹ Ricketts E-Line',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Vuông góc chính xác 90°', 'Mặt phẳng Frankfurt ngang', 'Lộ rõ vành tai & cằm', 'Không lộ lông mi mắt đối diện'],
      steps: [
        { num: '01', title: 'Căn góc nghiêng chuẩn 90°', detail: 'Bệnh nhân xoay vuông góc 90° so với trục ống kính (mặt nhìn sang phải), sao cho không thấy hàng mi mắt hoặc khóe mắt phía đối diện.' },
        { num: '02', title: 'Đưa mặt phẳng Frankfurt nằm ngang', detail: 'Điều chỉnh đường nối bờ trên ống tai ngoài – bờ dưới ổ mắt song song với sàn nhà; môi thả lỏng, răng chạm nhẹ.' },
        { num: '03', title: 'Bộc lộ đường viền mô mềm', detail: 'Vén hết tóc ra sau tai để lộ rõ trán, gốc mũi, đỉnh mũi, nhân trung, môi trên/dưới, rãnh môi–cằm và cằm phục vụ phân tích đường E-Line.' },
        { num: '04', title: 'Ẩn danh & lưu đúng góc chụp', detail: 'Không để lộ biển tên trong khung hình; xuất .JPG / .PNG sắc nét và tải vào ô Mặt bên / Nghiêng (Profile).' }
      ]
    },
    'extraoral-smile': {
      slotId: 'photo-smile',
      iconSlug: 'social-smile-followup',
      titleVi: 'Hướng dẫn chụp Ảnh chính diện cười (Social Smile)',
      subtitle: 'Đánh giá cung cười, đường giữa răng–mặt và độ lộ thân răng / nướu',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Nụ cười xã giao tự nhiên', 'Thấy rõ rìa cắn hàm trên', 'Đường giữa răng trùng trục mặt', 'Không nghiêng mặt phẳng nhai'],
      steps: [
        { num: '01', title: 'Hướng dẫn nụ cười tự nhiên', detail: 'Giữ nguyên tư thế đầu tự nhiên (NHP) ngang tầm mắt như ảnh chính diện nghỉ, yêu cầu bệnh nhân cười xã giao lặp lại được.' },
        { num: '02', title: 'Lấy nét vào khối răng cửa', detail: 'Đảm bảo độ sắc nét ở rìa cắn nhóm răng cửa trên, hành lang tối hai bên và đường viền nướu khi cười.' },
        { num: '03', title: 'Đối chiếu bất cân xứng', detail: 'Kiểm tra mặt phẳng cắn vùng răng cửa có bị nghiêng hay lệch đường giữa răng trên so với trục nhân trung không.' },
        { num: '04', title: 'Tải lên hồ sơ theo dõi', detail: 'Lưu ảnh .JPG / .PNG đã ẩn danh và tải vào ô Chính diện cười (Smile) đúng đợt khám (Baseline hoặc Follow-up).' }
      ]
    },
    'intraoral-front': {
      slotId: 'photo-intra-front',
      iconSlug: asset?.iconSlug || 'intraoral-frontal-photo',
      titleVi: 'Hướng dẫn chụp Ảnh khớp cắn chính diện (Intraoral Frontal)',
      subtitle: 'Ghi nhận tương quan cắn khít lồng múi tối đa, đường giữa hai hàm và độ cắn phủ / cắn ngược',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Cắn khít lồng múi tối đa', 'Mặt phẳng nhai nằm ngang', 'Đủ ngách hành lang đến răng hàm', 'Banh miệng kéo đều không vướng môi'],
      steps: [
        { num: '01', title: 'Đặt banh miệng & làm sạch', detail: 'Đặt 2 banh miệng nhựa kéo nhẹ sang ngang và hơi hướng ra trước để vén hết môi khỏi mặt ngoài răng; hút sạch bọt nước bọt.' },
        { num: '02', title: 'Kiểm tra cắn khít đúng vị trí', detail: 'Yêu cầu bệnh nhân cắn khít ở vị trí lồng múi tối đa (MIP), đặt trục ống kính vuông góc mặt ngoài răng cửa và lấy nét vùng răng cửa–răng nanh.' },
        { num: '03', title: 'Căn bố cục cân đối', detail: 'Mặt phẳng nhai nằm ngang đúng giữa ảnh, thấy đủ từ vùng răng nanh/tiền hàm hai bên và ngách tiền đình trên–dưới.' },
        { num: '04', title: 'Lưu & tải vào ô Khớp cắn chính diện', detail: 'Xuất file .JPG / .PNG rõ nét (bổ sung ảnh nghiêng trái/phải và cận cảnh overjet nếu cần) và tải lên đúng mục.' }
      ]
    },
    'occlusal-upper': {
      slotId: 'photo-occlusal-upper',
      iconSlug: 'maxillary-arch-mirror',
      titleVi: 'Hướng dẫn chụp Ảnh mặt nhai hàm trên (Upper Occlusal)',
      subtitle: 'Chụp qua gương mặt nhai ghi nhận hình thái cung răng, chen chúc và nếp khẩu cái',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Gương hơ ấm chống mờ sương', 'Thấy hết răng hàm lớn cuối', 'Đường giữa khẩu cái thẳng trục ảnh', 'Ảnh lật đúng chiều giải phẫu'],
      steps: [
        { num: '01', title: 'Chuẩn bị gương & banh miệng chữ V', detail: 'Làm ấm gương mặt nhai (hoặc dùng thổi hơi) tránh đọng sương; đặt banh miệng kéo môi trên lên trên, mặt gương đặt sát cung hàm dưới.' },
        { num: '02', title: 'Định hướng góc chụp vuông góc', detail: 'Hướng ống kính vuông góc với ảnh phản chiếu của mặt nhai hàm trên để tránh méo hình và lộ đủ từ răng cửa đến mặt xa răng cối cuối cùng.' },
        { num: '03', title: 'Căn đường giữa & loại bỏ viền gương', detail: 'Căn đường giữa vòm khẩu cái thẳng đứng theo trục giữa ảnh, hạn chế dính đầu ngón tay hoặc viền khung gương thừa.' },
        { num: '04', title: 'Lật ảnh & tải lên', detail: 'Lật ảnh đúng quy ước giải phẫu lâm sàng (bên phải bệnh nhân nằm bên trái màn hình) rồi tải file .JPG / .PNG vào ô Mặt nhai hàm trên.' }
      ]
    },
    'occlusal-lower': {
      slotId: 'photo-occlusal-lower',
      iconSlug: 'mandibular-arch-mirror',
      titleVi: 'Hướng dẫn chụp Ảnh mặt nhai hàm dưới (Lower Occlusal)',
      subtitle: 'Ghi nhận độ chen chúc vùng răng cửa dưới, hình thái cung hàm và bề rộng liên răng nanh',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Đẩy lưỡi ra sau gương', 'Thấy đủ mặt nhai đến răng số 7', 'Không đọng nước bọt trên rìa cắn', 'Lật ảnh đúng quy ước'],
      steps: [
        { num: '01', title: 'Đặt gương & kiểm soát lưỡi', detail: 'Yêu cầu bệnh nhân hơi ngửa đầu, co nhẹ lưỡi ra sau lưng gương trong khi mặt gương nâng sát vòm miệng trên để thấy trọn cung hàm dưới.' },
        { num: '02', title: 'Chiếu sáng đều mặt nhai', detail: 'Chỉnh flash vòng chiếu đều xuống sàn miệng và rãnh nhai răng hàm lớn dưới, thổi khô mặt nhai trước khi bấm máy.' },
        { num: '03', title: 'Kiểm tra đủ răng & khớp cân xứng', detail: 'Phải nhìn thấy trọn vẹn hai bên cung răng đến răng hàm cuối và hình chiếu vòm mặt lưỡi nhóm răng cửa dưới.' },
        { num: '04', title: 'Lật ảnh & tải vào hồ sơ', detail: 'Lật ảnh đúng chiều giải phẫu rồi tải file .JPG / .PNG vào ô Mặt nhai hàm dưới.' }
      ]
    },
    ceph: isPaCeph ? {
      slotId: 'xray-ceph',
      iconSlug: 'pa-cephalogram',
      titleVi: 'Hướng dẫn tải Phim sọ thẳng (PA Cephalogram)',
      subtitle: 'Đánh giá bất cân xứng xương hàm mặt theo chiều ngang và mặt phẳng nhai chính diện',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Đặt đầu cân trong cephalostat', 'Mỏm chũm & hốc mắt cân 2 bên', 'Rõ đường giữa trán–mào gà–cằm', 'Đã xóa họ tên bệnh nhân'],
      steps: [
        { num: '01', title: 'Chuẩn hóa tư thế chụp PA', detail: 'Hai ống tai cố định cân bằng trong cephalostat, đường Frankfurt song song sàn nhà, bệnh nhân cắn khít ở lồng múi tối đa.' },
        { num: '02', title: 'Kiểm tra chất lượng phim X-quang', detail: 'Thấy rõ hốc mắt, xoang trán, vách mũi, bờ xương cành lên và góc hàm hai bên để đánh giá lệch đường giữa xương.' },
        { num: '03', title: 'Ẩn danh trước khi tải lên', detail: 'Cắt bỏ hoặc che vùng chữ chứa họ tên, ngày sinh, số CCCD trên góc phim X-quang (chỉ giữ mã nghiên cứu VH-2025-xxx).' },
        { num: '04', title: 'Tải lên hệ thống', detail: 'Xuất file ảnh .JPG / .PNG độ phân giải đầy đủ và tải vào ô Phim Ceph (Nghiêng / PA).' }
      ]
    } : {
      slotId: 'xray-ceph',
      iconSlug: 'lateral-cephalogram',
      titleVi: 'Hướng dẫn tải Phim sọ nghiêng (Lateral Cephalogram)',
      subtitle: 'Phân tích các mốc đo sọ S–N–A–B–Me, độ nghiêng trục răng cửa và đường viền mô mềm',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Chồng khít hai góc hàm', 'Rõ hố yên S, Nasion, điểm A/B', 'Hiển thị rõ mô mềm mũi–môi–cằm', 'Đã ẩn danh góc phim'],
      steps: [
        { num: '01', title: 'Đặt đầu chuẩn trong cephalostat', detail: 'Tháo kính, khuyên tai và kẹp kim loại; cắn nhẹ lồng múi tối đa với môi thả lỏng để thấy rõ mô mềm thật.' },
        { num: '02', title: 'Kiểm tra mốc giải phẫu', detail: 'Phim đạt chuẩn phải thấy rõ thước hiệu chuẩn (nếu có), hố yên (Sella), Nasion, xương hàm trên/dưới và bóng mô mềm đầu mũi tới cằm.' },
        { num: '03', title: 'Xóa thông tin định danh', detail: 'Ẩn toàn bộ tên thật, mã bệnh án viện hoặc ngày sinh in ở góc phim trước khi đưa lên dashboard chia sẻ QR.' },
        { num: '04', title: 'Tải vào ô Phim Ceph', detail: 'Xuất file .JPG / .PNG không nén quá mức và tải vào ô Phim Ceph (Nghiêng / PA).' }
      ]
    },
    panorama: {
      slotId: 'xray-opg',
      iconSlug: 'panoramic-opg',
      titleVi: 'Hướng dẫn tải Phim toàn cảnh (Panoramic / OPG)',
      subtitle: 'Khảo sát toàn bộ bộ răng, chân răng, răng ngầm / răng khôn, xoang hàm và lồi cầu hai bên',
      formats: ['.JPG', '.PNG', '.WEBP'],
      checkpoints: ['Cân đối lồi cầu trái & phải', 'Thấy trọn chóp răng & răng khôn', 'Lưỡi áp sát vòm miệng (ít bóng khí)', 'Đã xóa thông tin bệnh nhân'],
      steps: [
        { num: '01', title: 'Định vị tư thế chụp OPG chuẩn', detail: 'Cắn đúng rãnh định vị, lưng thẳng giảm bóng chồng cột sống cổ, lưỡi ép lên vòm miệng và giữ bất động suốt chu kỳ quét.' },
        { num: '02', title: 'Kiểm tra trường nhìn toàn hàm', detail: 'Hình rõ hai lồi cầu xương hàm dưới cân xứng, nền xoang hàm, ống thần kinh răng dưới và toàn bộ chóp răng.' },
        { num: '03', title: 'Che tên & thông tin cá nhân', detail: 'Xóa hoặc che họ tên bệnh nhân / bác sĩ ở góc phim OPG trước khi tải lên nhằm tuân thủ bảo mật dữ liệu y tế.' },
        { num: '04', title: 'Tải lên hệ thống', detail: 'Xuất ảnh .JPG / .PNG sắc nét và kéo thả vào ô Phim toàn cảnh (OPG).' }
      ]
    },
    'report-summary': {
      slotId: 'report',
      iconSlug: asset?.iconSlug || 'digital-case-summary',
      titleVi: `Hướng dẫn tải ${asset?.title || 'Báo cáo lâm sàng (PDF)'}`,
      subtitle: 'Tài liệu tóm tắt ca bệnh, mục tiêu điều trị hoặc đánh giá kết quả sau điều trị bằng file .PDF sạch',
      formats: ['.PDF', '.ZIP'],
      checkpoints: ['Định dạng .PDF sạch rõ chữ', 'Tóm tắt chẩn đoán & mục tiêu', 'Không chứa tên thật / SĐT / CCCD', 'Gắn đúng đợt khám'],
      steps: [
        { num: '01', title: 'Chuẩn bị nội dung bệnh án', detail: 'Tổng hợp ngắn gọn lý do khám, tóm tắt khớp cắn/xương, kế hoạch điều trị theo từng giai đoạn hoặc bảng đánh giá sau setup.' },
        { num: '02', title: 'Kiểm tra ẩn danh tài liệu', detail: 'Dùng mã hồ sơ (ví dụ VH-2025-001) thay cho họ tên, địa chỉ, số điện thoại hoặc số bảo hiểm trước khi xuất bản PDF.' },
        { num: '03', title: 'Xuất file PDF nhẹ & rõ nét', detail: 'Khuyên xuất file .PDF dung lượng vừa phải (< 20 MB) để người xem trên điện thoại qua mã QR mở trực tiếp nhanh chóng.' },
        { num: '04', title: 'Tải lên ô Báo cáo PDF / Gói .ZIP', detail: 'Bấm nút bên dưới hoặc kéo thả file .PDF (hoặc cả gói .ZIP bệnh án) vào ô Báo cáo PDF / Gói .ZIP.' }
      ]
    }
  };

  return specs[rk] || specs['report-summary'];
}

/**
 * Interactive CBCT Multi-Planar Slice Simulator (Axial / Coronal / Sagittal)
 * Demonstrates architectural separation: OHIF DICOM Study vs Three.js Surface Mesh.
 */
export function drawCBCTMprSlices(canvases, sliceNorm, windowWidth = 1.0, windowLevel = 0.0) {
  const { axial, coronal, sagittal } = canvases;
  if (axial) renderMprPlane(axial, 'AXIAL', sliceNorm.axial, windowWidth, windowLevel);
  if (coronal) renderMprPlane(coronal, 'CORONAL', sliceNorm.coronal, windowWidth, windowLevel);
  if (sagittal) renderMprPlane(sagittal, 'SAGITTAL', sliceNorm.sagittal, windowWidth, windowLevel);
}

function renderMprPlane(canvas, plane, pos, ww, wl) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, w, h);

  const bright = Math.max(0.45, Math.min(1.5, 1 + wl * 0.5));
  const boneTone = Math.round(Math.min(255, 225 * bright * Math.min(1.2, ww)));
  const softTone = Math.round(Math.min(180, 95 * bright));

  ctx.save();
  ctx.translate(w / 2, h / 2);

  if (plane === 'AXIAL') {
    const jawScale = 0.78 + Math.sin(pos * Math.PI) * 0.24;
    // Soft tissue contour
    ctx.fillStyle = `rgb(${softTone}, ${softTone}, ${softTone + 8})`;
    ctx.beginPath();
    ctx.ellipse(0, 6, 86 * jawScale, 102 * jawScale, 0, 0, Math.PI * 2);
    ctx.fill();
    // Airway
    ctx.fillStyle = '#020617';
    ctx.beginPath(); ctx.ellipse(0, 34, 18, 12, 0, 0, Math.PI * 2); ctx.fill();
    // Cortical arch bone
    ctx.strokeStyle = `rgb(${boneTone}, ${boneTone}, ${boneTone})`;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, -10, 56 * jawScale, Math.PI * 0.9, Math.PI * 2.1);
    ctx.stroke();
    // Teeth cross-sections
    if (pos > 0.32 && pos < 0.72) {
      ctx.fillStyle = '#ffffff';
      for (let i = -4; i <= 4; i++) {
        const a = (i / 5) * 1.15 - Math.PI / 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 52 * jawScale, -10 + Math.sin(a) * 52 * jawScale, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (plane === 'CORONAL') {
    const depth = 0.8 + pos * 0.35;
    ctx.fillStyle = `rgb(${softTone}, ${softTone}, ${softTone})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 78 * depth, 92, 0, 0, Math.PI * 2);
    ctx.fill();
    // Sinus cavities
    ctx.fillStyle = '#020617';
    ctx.beginPath(); ctx.ellipse(-28, -14, 18, 22, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(28, -14, 18, 22, 0, 0, Math.PI * 2); ctx.fill();
    // Mandible + ramus cortical outline
    ctx.strokeStyle = `rgb(${boneTone}, ${boneTone}, ${boneTone})`;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(-62, -16); ctx.lineTo(-54, 62); ctx.lineTo(0, 76); ctx.lineTo(54, 62); ctx.lineTo(62, -16);
    ctx.stroke();
  } else {
    // SAGITTAL
    ctx.fillStyle = `rgb(${softTone}, ${softTone}, ${softTone})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 82, 92, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgb(${boneTone}, ${boneTone}, ${boneTone})`;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(-10, -24, 64, Math.PI, Math.PI * 2.1);
    ctx.lineTo(54, 12);
    ctx.stroke();
    // Class III mandibular body
    ctx.beginPath();
    ctx.moveTo(-42, 42); ctx.lineTo(58, 66); ctx.lineTo(36, 74); ctx.lineTo(-48, 52);
    ctx.stroke();
  }

  // Crosshair lines
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.48)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(-w / 2, (pos - 0.5) * 90); ctx.lineTo(w / 2, (pos - 0.5) * 90); ctx.stroke();
  ctx.beginPath(); ctx.moveTo((pos - 0.5) * 90, -h / 2); ctx.lineTo((pos - 0.5) * 90, h / 2); ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 11px JetBrains Mono, monospace';
  ctx.fillText(`${plane} • SLICE ${Math.round(pos * 120)}/120`, 10, 18);
}
