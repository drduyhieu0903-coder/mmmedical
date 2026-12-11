/**
 * Dữ liệu ca bệnh Răng Hàm Mặt mẫu (Đã ẩn danh chuẩn đào tạo y khoa)
 * Multimodal Medical Case Record (MMCR)
 */

export const SPECIALTY_CATEGORIES = [
  { id: 'all', label: 'Tất cả ca bệnh', en: 'All Cases' },
  { id: 'orthognathic', label: 'Chỉnh nha & Chỉnh hình xương hàm', en: 'Orthodontics & Orthognathic' },
  { id: 'cleft', label: 'Khe hở môi - vòm miệng (VSP)', en: 'Cleft Lip & Palate' },
  { id: 'implant', label: 'Cấy ghép Implant kỹ thuật số', en: 'Digital Implantology' },
  { id: 'craniofacial', label: 'Nhân trắc & Chồng hình 3D', en: '3D Facial Anthropometry' },
  { id: 'oral-surgery', label: 'Tiểu phẫu & Răng khôn ngầm', en: 'Oral Surgery' },
  { id: 'trauma', label: 'Chấn thương Hàm Mặt', en: 'Maxillofacial Trauma' }
];

export const INITIAL_CASES = [
  {
    id: 'RHM-2026-001',
    code: 'RHM-2026-001',
    title: 'Sai khớp cắn hạng III xương — Phẫu thuật chỉnh hình hai hàm kết hợp chỉnh nha',
    subtitle: 'Skeletal Class III Malocclusion — Orthodontic-Orthognathic Approach',
    category: 'orthognathic',
    categoryLabel: 'Chỉnh nha - Chỉnh hình hàm',
    difficulty: 'Nâng cao',
    updatedAt: '2026-11-18',
    author: 'Nhóm SV Y6 RHM • Cố vấn: TS.BS. Nguyễn Minh Tuấn',
    scanSource: 'Intraoral Scanner (3Shape TRIOS) + Extraoral Facial Scan',
    scanQuality: 'Độ phân giải lưới 0.05 mm (142,800 mặt tam giác) • Đã hiệu chuẩn mặt phẳng Frankfurt',
    ethics: {
      anonymized: true,
      consentSigned: true,
      consentCode: 'IRB-EDU-2026-041',
      disclaimer: 'Dữ liệu học tập đã ẩn danh hoàn toàn; mô hình 3D chỉ phục vụ giảng dạy, không thay thế EMR hoặc chỉ định lâm sàng.'
    },
    accessControl: {
      scope: 'student_class',
      scopeLabel: 'Sinh viên lớp RHM Y5-Y6 & Giảng viên',
      pinRequired: true,
      pinCode: '2026',
      expiresDays: 30,
      revoked: false
    },
    modelPreset: 'class3',
    hasPrePostMorph: true,
    prePostLabels: {
      pre: 'Trước điều trị (Khớp cắn ngược -4.2 mm)',
      post: 'Mô phỏng sau BSSO + Le Fort I (Khớp cắn hạng I)'
    },
    patientProfile: {
      alias: 'BN-01 (Ẩn danh)',
      age: '21 tuổi',
      gender: 'Nam',
      occupation: 'Sinh viên đại học',
      chiefComplaint: 'Móm vùng hàm dưới, cắn ngược các răng cửa, khó nhai thức ăn dai và thiếu tự tin khi giao tiếp.'
    },
    clinicalData: {
      historyOfPresentIllness: 'Bệnh nhân nhận thấy hàm dưới đưa ra trước từ tuổi dậy thì (14–15 tuổi) và tăng dần đến năm 19 tuổi. Chưa từng điều trị chỉnh nha hay phẫu thuật trước đây. Gần đây có mỏi nhẹ khớp thái dương hàm (TMJ) bên phải khi ăn nhai kéo dài.',
      medicalHistory: 'Toàn thân khỏe mạnh, chưa ghi nhận bệnh lý nội khoa mạn tính hay tiền sử dị ứng thuốc. Gia đình có anh trai ruột có xu hướng cằm đưa nhẹ ra trước.',
      extraoralExam: [
        'Mặt nghiêng lõm (Concave profile), góc mũi-môi tù, môi dưới nhô hơn môi trên rõ rệt.',
        'Chiều cao tầng mặt dưới tăng nhẹ (+3.5 mm so với tầng mặt giữa).',
        'Đường giữa nhân trung trùng đường giữa mặt; cằm lệch sang trái khoảng 1.5 mm.',
        'Khớp thái dương hàm: Không có tiếng lục cục khi há ngậm, biên độ há miệng 44 mm.'
      ],
      intraoralExam: [
        'Tương quan răng hàm lớn thứ nhất (R6) hai bên: Hạng III Angle (hàm dưới đưa trước gần 1 múi răng).',
        'Độ cắn chìa (Overjet): -4.2 mm (cắn ngược toàn bộ nhóm răng cửa từ R13 đến R23).',
        'Độ cắn phủ (Overbite): +1.8 mm; đường cong Spee hàm dưới phẳng nhẹ.',
        'Nha chu: Vệ sinh răng miệng khá, không túi nha chu bệnh lý, niêm mạc hồng hào.'
      ],
      paraclinical: [
        'Phim Cephalometric nghiêng: SNA = 79.5° (kém phát triển nhẹ xương hàm trên), SNB = 85.2° (quá phát xương hàm dưới), ANB = -5.7°, Wits appraisal = -8.4 mm.',
        'Phim Panorama: Đủ 32 răng, hai răng khôn hàm dưới 38, 48 mọc kẹt nhẹ, chưa có tiêu xương ổ răng.',
        'Dữ liệu quét 3D trong miệng & khuôn mặt: Xác định sự bất hài hòa xương hai hàm, tương quan cung răng hình chữ U.'
      ],
      diagnosis: 'Sai khớp cắn hạng III xương mức độ nặng do quá phát xương hàm dưới phối hợp thiểu sản nhẹ xương hàm trên (ANB = -5.7°, Overjet = -4.2 mm).',
      treatmentPlan: [
        { phase: 'Giai đoạn 1 (12–14 tháng)', detail: 'Chỉnh nha tiền phẫu giải bù trừ trục răng cửa trên/dưới, làm phẳng cung răng và nhổ răng 38, 48 chuẩn bị đường cắt BSSO.' },
        { phase: 'Giai đoạn 2 (Phẫu thuật VSP)', detail: 'Phẫu thuật cắt xương hàm trên Le Fort I tiến ra trước +3.5 mm kết hợp cắt xương chẻ dọc ngành lên hàm dưới (BSSO) lùi sau -5.0 mm.' },
        { phase: 'Giai đoạn 3 (6 tháng)', detail: 'Chỉnh nha hậu phẫu tinh chỉnh lồng múi khớp cắn hạng I và đeo hàm duy trì cố định/tháo lắp.' }
      ],
      instructorFeedback: 'Ca bệnh điển hình để sinh viên phân biệt giữa sai khớp cắn hạng III do răng (pseudo-Class III) và hạng III do xương thật sự. Chú ý quan sát tương quan chóp răng cửa và mặt phẳng khớp cắn trên mô hình 3D khi kéo thanh trượt Trước–Sau.'
    },
    annotations: [
      {
        id: 'ann-1',
        title: 'Vùng cắn ngược nhóm răng cửa (-4.2 mm)',
        description: 'Răng cửa dưới phủ ngoài răng cửa trên, tạo độ cắn chìa âm -4.2 mm đặc trưng của hạng III xương.',
        position: [0.0, -0.15, 2.05],
        category: 'Khớp cắn',
        author: 'TS.BS. Nguyễn Minh Tuấn'
      },
      {
        id: 'ann-2',
        title: 'Tương quan răng hàm R6 hạng III',
        description: 'Đỉnh múi ngoài-gần răng 16 nằm phía sau rãnh ngoài-gần răng 46 hơn 4.5 mm.',
        position: [1.55, -0.1, 0.25],
        category: 'Răng hàm',
        author: 'Sinh viên nhóm 2'
      },
      {
        id: 'ann-3',
        title: 'Điểm Pogonion (Pg) nhô trước',
        description: 'Cằm nhô ra trước quá mức trên đường tham chiếu mặt phẳng thẳng đứng tự nhiên (N-vertical).',
        position: [0.0, -1.65, 2.1],
        category: 'Mốc sọ mặt',
        author: 'TS.BS. Nguyễn Minh Tuấn'
      }
    ],
    media2D: [
      { id: 'img-1', type: 'ceph', title: 'Phim sọ nghiêng Cephalometric', caption: 'ANB = -5.7°, Wits = -8.4 mm, góc mặt phẳng hàm dưới FMA = 29°', viewTag: 'X-quang' },
      { id: 'img-2', type: 'intraoral-front', title: 'Ảnh trong miệng — Khớp cắn trực diện', caption: 'Ghi nhận cắn ngược vùng răng trước R13–R23 và lệch đường giữa dưới 1.5 mm', viewTag: 'Trong miệng' },
      { id: 'img-3', type: 'panorama', title: 'Phim toàn cảnh Panorama', caption: 'Đánh giá chân răng, xoang hàm và vị trí răng 38, 48 trước phẫu thuật BSSO', viewTag: 'X-quang' },
      { id: 'img-4', type: 'extraoral-profile', title: 'Ảnh ngoài mặt góc nghiêng (Profile)', caption: 'Mặt nghiêng lõm, môi dưới nhô trước môi trên, góc mũi-môi tù', viewTag: 'Ngoài mặt' }
    ],
    multimedia: {
      videoTitle: 'Mô phỏng quy trình quét hai cung răng 3D & Lập kế hoạch phẫu thuật chỉnh hình hàm',
      duration: '02:45',
      scriptSummary: 'Video minh họa cách quét mẫu hàm kỹ thuật số, định vị khớp cắn trung tâm và mô phỏng dịch chuyển xương hàm trên/dưới trên không gian 3D.',
      audioNarration: 'Đây là hồ sơ ca bệnh RHM-2026-001: bệnh nhân nam 21 tuổi chẩn đoán sai khớp cắn hạng III xương nặng với độ cắn chìa âm 4.2 milimét. Mời các bạn xoay mô hình 3D và kéo thanh trượt trước sau để quan sát sự dịch chuyển của cung hàm dưới khi lùi sau 5 milimét và hàm trên tiến trước 3.5 milimét.'
    }
  },
  {
    id: 'RHM-2026-002',
    code: 'RHM-2026-002',
    title: 'Khe hở môi – vòm miệng toàn bộ bên trái (Lập kế hoạch phẫu thuật ảo VSP với ArUco)',
    subtitle: 'Complete Left Unilateral Cleft Lip & Palate — ArUco-Assisted 3D VSP',
    category: 'cleft',
    categoryLabel: 'Phẫu thuật Khe hở môi vòm',
    difficulty: 'Chuyên sâu',
    updatedAt: '2026-11-22',
    author: 'Nhóm NC Phẫu thuật Tạo hình Hàm Mặt • Cố vấn: PGS.TS. Lê Hoàng Nam',
    scanSource: 'Multi-View RGB Photogrammetry + ArUco Calibration Markers',
    scanQuality: 'Sai số tái tạo RMS 0.38 mm (hiệu chuẩn tỷ lệ 1:1 qua ArUco 4x4)',
    ethics: {
      anonymized: true,
      consentSigned: true,
      consentCode: 'ETH-PED-2026-019',
      disclaimer: 'Hình ảnh mô hình hóa đã che/loại bỏ thông tin định danh trẻ và có sự đồng thuận bằng văn bản của phụ huynh cho đào tạo.'
    },
    accessControl: {
      scope: 'instructor_approved',
      scopeLabel: 'Lớp chuyên khoa Phẫu thuật Hàm Mặt (Có mã PIN)',
      pinRequired: true,
      pinCode: '2026',
      expiresDays: 14,
      revoked: false
    },
    modelPreset: 'cleft',
    hasPrePostMorph: true,
    prePostLabels: {
      pre: 'Trước mổ (Khe hở môi trái rộng 8.4 mm)',
      post: 'Mô phỏng sau tạo hình môi vạt Millard cải tiến'
    },
    patientProfile: {
      alias: 'BN-02 (Ẩn danh - Nhi)',
      age: '4.5 tháng tuổi',
      gender: 'Nam',
      occupation: 'Bệnh nhi chuẩn bị phẫu thuật tạo hình môi thì 1',
      chiefComplaint: 'Khe hở môi trên và vòm miệng bên trái bẩm sinh, khó bú mẹ, sặc sữa nhẹ lên mũi.'
    },
    clinicalData: {
      historyOfPresentIllness: 'Phát hiện khe hở môi - vòm miệng một bên trái từ lúc mới sinh (siêu âm thai tuần 22 đã nghi ngờ). Trẻ được hướng dẫn đeo khí cụ chỉnh hình mũi - cung hàm trước mổ (NAM) từ tuần thứ 3 sau sinh giúp thu hẹp khe hở từ 12.0 mm xuống 8.4 mm.',
      medicalHistory: 'Sinh đủ tháng 39 tuần, cân nặng lúc sinh 3.2 kg, hiện tại 6.8 kg. Tim phổi bình thường, không kèm hội chứng di truyền toàn thân khác.',
      extraoralExam: [
        'Khe hở môi trên hoàn toàn bên trái kéo dài tới nền mũi trái.',
        'Cánh mũi trái (Alare trái) xẹp, kéo lệch sang ngang và xuống dưới; trụ mũi (Columella) nghiêng về phía lành.',
        'Chiều dài nhân trung bên khe hở bị ngắn hơn bên lành 3.8 mm.',
        'Hệ thống mốc nhân trắc học 3D đo bằng ArUco: Khoảng cách CphL–CphL\' = 8.4 mm; Subnasale–Labiale superius = 6.2 mm.'
      ],
      intraoralExam: [
        'Khe hở cung hàm vùng răng 62 và khe hở vòm miệng cứng/mềm liên thông khoang mũi - miệng bên trái.',
        'Mẩu tiền hàm (Premaxilla) xoay nhẹ sang bên phải do lực kéo cơ vòng môi không cân xứng.'
      ],
      paraclinical: [
        'Tái tạo 3D khuôn mặt đa góc nhìn có gắn ArUco Marker trên trán chuẩn tỷ lệ thực tế (Scale 1:1).',
        'Xét nghiệm tiền phẫu: Công thức máu, đông máu cơ bản, sinh hóa trong giới hạn cho phép gây mê phẫu thuật.'
      ],
      diagnosis: 'Khe hở môi – cung hàm – vòm miệng toàn bộ một bên trái (LAHSAL: L-A-H-S-A-L bên trái mức độ hoàn toàn).',
      treatmentPlan: [
        { phase: 'Trước phẫu thuật (Hiện tại)', detail: 'Đo đạc các mốc giải phẫu 3D (Sn, Cph, Ch, Al) từ dữ liệu ảnh RGB + ArUco để tính toán chính xác vạt đẩy - xoay.' },
        { phase: 'Phẫu thuật thì 1 (4.5–5 tháng tuổi)', detail: 'Tạo hình môi theo kỹ thuật Millard cải tiến (Rotation-Advancement) kết hợp giải phóng sụn cánh mũi trái.' },
        { phase: 'Theo dõi & Thì 2 (12–18 tháng)', detail: 'Đánh giá đối xứng sẹo môi sau mổ bằng quét 3D và lên lịch phẫu thuật đóng khe hở vòm miệng.' }
      ],
      instructorFeedback: 'Đây là ứng dụng thực tiễn của quy trình tái tạo 3D chi phí thấp sử dụng ArUco Marker. Sinh viên hãy dùng thước đo 3D trong trình xem để đo lại khoảng cách giữa 2 điểm Cph hai bên khe hở và kiểm tra sự cân xứng cánh mũi sau khi kéo thanh trượt mô phỏng.'
    },
    annotations: [
      {
        id: 'ann-c1',
        title: 'Điểm Crista Philtri bên khe hở (CphL\')',
        description: 'Mốc giải phẫu quan trọng nhất để thiết kế đỉnh cung Cupid khi xoay vạt Millard.',
        position: [0.42, -0.35, 1.85],
        category: 'Mốc nhân trắc 3D',
        author: 'PGS.TS. Lê Hoàng Nam'
      },
      {
        id: 'ann-c2',
        title: 'Biến dạng cánh mũi trái (Alare Left)',
        description: 'Chân cánh mũi trái bị kéo dẹt ngang và thấp hơn 2.9 mm so với bên phải lành.',
        position: [0.68, 0.15, 1.72],
        category: 'Giải phẫu mũi',
        author: 'PGS.TS. Lê Hoàng Nam'
      },
      {
        id: 'ann-c3',
        title: 'Vị trí chuẩn hóa ArUco Marker (30x30 mm)',
        description: 'Mốc định chuẩn kích thước thực giúp mô hình 3D tái tạo từ video điện thoại đạt tỷ lệ mm chính xác.',
        position: [0.0, 1.65, 1.55],
        category: 'Hiệu chuẩn 3D',
        author: 'Nhóm nghiên cứu VSP'
      }
    ],
    media2D: [
      { id: 'img-c1', type: 'facial-grid', title: 'Ảnh lưới nhân trắc 3D & ArUco', caption: 'Đánh dấu 12 mốc giải phẫu môi-mũi chuẩn bị lập kế hoạch vạt xoay Millard', viewTag: 'Ngoài mặt' },
      { id: 'img-c2', type: 'cleft-diagram', title: 'Sơ đồ thiết kế đường rạch VSP', caption: 'Tính toán chiều dài vạt A-B-C bù đắp thiếu hụt chiều cao nhân trung bên trái', viewTag: 'Lập kế hoạch' },
      { id: 'img-c3', type: 'intraoral-palate', title: 'Ảnh vòm miệng trước phẫu thuật', caption: 'Khe hở cung hàm và vòm miệng thông thương khoang mũi trái', viewTag: 'Trong miệng' }
    ],
    multimedia: {
      videoTitle: 'Quy trình thu nhận video đa góc nhìn với ArUco Marker tái tạo mô hình VSP 3D',
      duration: '03:12',
      scriptSummary: 'Minh họa thuật toán nhận diện ArUco trên trán trẻ, tách nền, tái tạo lưới khuôn mặt và đo khoảng cách nhân trắc 3D phục vụ hội chẩn.',
      audioNarration: 'Ca bệnh RHM-2026-002 trình bày một trường hợp khe hở môi vòm miệng toàn bộ bên trái ở trẻ 4.5 tháng tuổi. Mô hình 3D được tái tạo từ camera RGB thông thường kết hợp thẻ ArUco giúp định chuẩn kích thước thật mà không cần máy quét đắt tiền.'
    }
  },
  {
    id: 'RHM-2026-003',
    code: 'RHM-2026-003',
    title: 'Mất răng 36 lâu ngày & Tiêu xương ổ răng — Cấy ghép Implant có máng hướng dẫn 3D',
    subtitle: 'Long-standing #36 Edentulism — Guided Dental Implant Placement',
    category: 'implant',
    categoryLabel: 'Cấy ghép Implant',
    difficulty: 'Trung bình',
    updatedAt: '2026-11-15',
    author: 'Nhóm SV Y5 RHM • Cố vấn: ThS.BS. Trần Quốc Bảo',
    scanSource: 'Intraoral Scan (STL) + CBCT Segmentation',
    scanQuality: 'Chồng hình STL–DICOM sai số < 0.12 mm • Định vị ống thần kinh răng dưới',
    ethics: {
      anonymized: true,
      consentSigned: true,
      consentCode: 'IRB-IMP-2026-088',
      disclaimer: 'Dữ liệu học tập đã xóa toàn bộ tag DICOM nhận diện cá nhân.'
    },
    accessControl: {
      scope: 'student_class',
      scopeLabel: 'Sinh viên RHM học phần Phục hình & Implant',
      pinRequired: false,
      pinCode: '2026',
      expiresDays: 60,
      revoked: false
    },
    modelPreset: 'implant',
    hasPrePostMorph: true,
    prePostLabels: {
      pre: 'Hiện trạng (Mất răng 36, tiêu xương ngang)',
      post: 'Hoàn tất cấy trụ Implant Ø4.5×10 mm & Mão Zirconia'
    },
    patientProfile: {
      alias: 'BN-03 (Ẩn danh)',
      age: '42 tuổi',
      gender: 'Nữ',
      occupation: 'Kế toán',
      chiefComplaint: 'Mất răng hàm dưới bên trái (R36) đã 5 năm, ăn nhai kém bên trái và răng trên (R26) hơi trồi xuống.'
    },
    clinicalData: {
      historyOfPresentIllness: 'Răng 36 đã nhổ cách đây 5 năm do sâu vỡ lớn biến chứng viêm quanh chóp. Bệnh nhân chưa làm phục hình thay thế. Khoảng 1 năm nay thấy thức ăn dễ giắt vùng R35–R37 và răng 37 có xu hướng nghiêng gần nhẹ.',
      medicalHistory: 'Không đái tháo đường, không tăng huyết áp, không hút thuốc lá, không dùng thuốc chống hủy xương (Bisphosphonate).',
      extraoralExam: [
        'Khuôn mặt cân xứng, không sưng nề, hạch vùng cổ không sờ chạm.',
        'Độ há miệng tối đa 46 mm, đường cười trung bình.'
      ],
      intraoralExam: [
        'Khoảng mất răng R36 chiều gần-xa còn 9.2 mm (R37 nghiêng gần nhẹ ~8°).',
        'Chiều cao khoảng phục hình (từ sống hàm đến mặt nhai R26): 7.0 mm.',
        'Sống hàm vùng R36 tiêu nhẹ chiều ngoài-trong (loại Seibert I), chiều rộng niêm mạc sừng hóa 3.5 mm.'
      ],
      paraclinical: [
        'CBCT lát cắt vùng R36: Chiều rộng xương còn lại đỉnh sống hàm 6.2 mm; chiều cao từ mào xương tới bờ trên ống thần kinh răng dưới (IAN) là 12.8 mm.',
        'Mật độ xương vùng R36 đạt loại D2 (khoảng 780 HU trên CBCT).'
      ],
      diagnosis: 'Mất răng 36 đơn lẻ lâu ngày (Kennedy loại III), tiêu xương ổ răng mức độ nhẹ theo chiều ngang, khoảng cách tới ống thần kinh răng dưới an toàn cho Implant.',
      treatmentPlan: [
        { phase: 'Thiết kế kỹ thuật số', detail: 'Chồng hình scan cung răng STL và phim CBCT để định vị Implant Ø4.5 × 10 mm cách ống thần kinh răng dưới 2.8 mm và chế tạo máng hướng dẫn phẫu thuật in 3D.' },
        { phase: 'Phẫu thuật cấy ghép', detail: 'Đặt 01 trụ Implant Titanium thông qua máng hướng dẫn không lật vạt (Flapless), đạt lực vặn ban đầu 38 Ncm.' },
        { phase: 'Phục hình sau 3 tháng', detail: 'Lấy dấu kỹ thuật số (Scanbody) và gắn mão sứ Zirconia bắt vít.' }
      ],
      instructorFeedback: 'Hãy chuyển trình xem 3D sang chế độ X-Ray bán trong suốt để quan sát khoảng cách an toàn 2.8 mm giữa chóp trụ Implant và đường đi ống thần kinh răng dưới màu vàng.'
    },
    annotations: [
      {
        id: 'ann-i1',
        title: 'Trụ Implant Ø4.5 × 10 mm vùng R36',
        description: 'Đặt theo trục lực nhai hướng tâm với rãnh trung tâm răng đối diện R26.',
        position: [1.36, -0.42, 0.72],
        category: 'Implant 3D',
        author: 'ThS.BS. Trần Quốc Bảo'
      },
      {
        id: 'ann-i2',
        title: 'Ống thần kinh răng dưới (IAN)',
        description: 'Khoảng cách an toàn từ chóp Implant đến trần ống thần kinh là 2.8 mm (> mức tối thiểu 2.0 mm).',
        position: [1.38, -0.92, 0.45],
        category: 'Giải phẫu nguy hiểm',
        author: 'ThS.BS. Trần Quốc Bảo'
      }
    ],
    media2D: [
      { id: 'img-i1', type: 'cbct-slice', title: 'Lát cắt CBCT vùng răng 36', caption: 'Đo xương 6.2 × 12.8 mm và khoảng cách 2.8 mm đến ống thần kinh răng dưới', viewTag: 'CBCT' },
      { id: 'img-i2', type: 'panorama', title: 'Phim toàn cảnh kiểm tra mất răng 36', caption: 'Răng 37 nghiêng gần nhẹ, R26 trồi nhẹ 1 mm vào khoảng mất răng', viewTag: 'X-quang' },
      { id: 'img-i3', type: 'intraoral-occlusal', title: 'Ảnh mặt nhai hàm dưới', caption: 'Đánh giá chiều rộng sống hàm và độ rộng niêm mạc sừng hóa vùng R36', viewTag: 'Trong miệng' }
    ],
    multimedia: {
      videoTitle: 'Chồng hình STL–CBCT và In 3D máng hướng dẫn phẫu thuật Implant',
      duration: '02:20',
      scriptSummary: 'Video minh họa từng bước đồng bộ file scan trong miệng với dữ liệu CBCT và xuất tệp STL máng hướng dẫn.',
      audioNarration: 'Hồ sơ RHM-2026-003 minh họa ca cấy ghép Implant vùng răng 36. Sinh viên có thể bật chế độ X-Ray trong khung 3D để nhìn xuyên qua xương hàm dưới và đánh giá vị trí trụ Titanium so với ống thần kinh.'
    }
  },
  {
    id: 'RHM-2026-004',
    code: 'RHM-2026-004',
    title: 'Bất đối xứng khuôn mặt & Lệch cằm — Phân tích chồng hình 3D Facial Scan & Bản đồ nhiệt',
    subtitle: 'Craniofacial Asymmetry — 3D Mirroring & Heatmap Deviation Analysis',
    category: 'craniofacial',
    categoryLabel: 'Nhân trắc & Chồng hình 3D',
    difficulty: 'Nâng cao',
    updatedAt: '2026-11-10',
    author: 'Nhóm NC FaceBase VN • Cố vấn: TS.BS. Phạm Thanh Hà',
    scanSource: 'Structured-Light 3D Facial Scanner (Bellus3D / EinScan)',
    scanQuality: 'Bản đồ độ lệch đối xứng trái-phải chuẩn hóa bề mặt (Mirroring RMS)',
    ethics: {
      anonymized: true,
      consentSigned: true,
      consentCode: 'IRB-FBV-2026-102',
      disclaimer: 'Lưới khuôn mặt 3D chỉ biểu diễn hình thái bề mặt không kết cấu da định danh hoặc đã ẩn vùng mắt theo quy định.'
    },
    accessControl: {
      scope: 'student_class',
      scopeLabel: 'Sinh viên & Nhóm nghiên cứu FaceBase',
      pinRequired: true,
      pinCode: '2026',
      expiresDays: 30,
      revoked: false
    },
    modelPreset: 'asymmetry',
    hasPrePostMorph: false,
    patientProfile: {
      alias: 'BN-04 (Ẩn danh)',
      age: '24 tuổi',
      gender: 'Nữ',
      occupation: 'Nhân viên văn phòng',
      chiefComplaint: 'Khuôn mặt mất cân đối hai bên rõ khi chụp ảnh, cằm lệch sang phải và khớp cắn chéo bên phải.'
    },
    clinicalData: {
      historyOfPresentIllness: 'Tình trạng lệch cằm xuất hiện từ năm 16 tuổi và ổn định dần sau năm 21 tuổi. Bệnh nhân có thói quen nhai một bên phải kéo dài nhiều năm.',
      medicalHistory: 'Không có tiền sử chấn thương vùng cằm hay phẫu thuật hàm mặt.',
      extraoralExam: [
        'Đường nối hai đồng tử (Interpupillary line) nằm ngang nhưng mặt phẳng nối hai khóe miệng nghiêng xuống phải 2.5°.',
        'Điểm cằm (Menton) lệch sang bên phải 5.8 mm so với mặt phẳng đối xứng giữa (Mid-sagittal plane).',
        'Thể tích vùng góc hàm trái phì đại nhẹ hơn góc hàm phải (+3.2 mm trên bản đồ nhiệt đối xứng).'
      ],
      intraoralExam: [
        'Đường giữa cung răng dưới lệch phải 4.5 mm.',
        'Cắn chéo (Crossbite) phía sau bên phải từ R14–R16 với R44–R46.',
        'Mặt phẳng nhai nghiêng (Occlusal canting) cao hơn ở bên phải 2.8 mm.'
      ],
      paraclinical: [
        'Phân tích chồng hình phản chiếu (3D Mirroring): Điểm lệch cực đại tại vùng góc hàm và cằm đạt +4.8 mm (vùng màu đỏ trên Heatmap).',
        'Xạ hình xương (Bone SPECT) kết luận lồi cầu hai bên đã ngừng tăng trưởng bệnh lý.'
      ],
      diagnosis: 'Bất đối xứng khuôn mặt tầng mặt dưới dạng tăng sản lồi cầu lành tính ổn định bên trái, lệch Menton sang phải 5.8 mm và nghiêng mặt phẳng nhai.',
      treatmentPlan: [
        { phase: 'Đánh giá hình thái 3D', detail: 'Sử dụng thuật toán đối xứng gương (Mirror Registration) xác định chính xác vùng bù trừ mô mềm và xương.' },
        { phase: 'Can thiệp chỉnh hình', detail: 'Nắn chỉnh răng giải bù trừ kết hợp phẫu thuật xoay hàm trên hiệu chỉnh nghiêng mặt phẳng nhai và trượt cằm (Genioplasty) về đường giữa.' }
      ],
      instructorFeedback: 'Chuyển trình xem 3D sang chế độ "Bản đồ độ lệch (Heatmap)" và bật lớp "Mặt phẳng tham chiếu" để nhìn rõ mặt phẳng đối xứng giữa (Mid-sagittal) cắt qua cằm lệch như thế nào.'
    },
    annotations: [
      {
        id: 'ann-a1',
        title: 'Lệch điểm Menton sang phải (+5.8 mm)',
        description: 'Vùng màu đỏ trên bản đồ nhiệt biểu thị sai lệch lớn nhất so với nửa mặt đối diện khi phản chiếu gương.',
        position: [-0.45, -1.65, 1.75],
        category: 'Bất đối xứng',
        author: 'TS.BS. Phạm Thanh Hà'
      },
      {
        id: 'ann-a2',
        title: 'Mặt phẳng đối xứng giữa (Mid-sagittal)',
        description: 'Mặt phẳng đi qua Nasion và vuông góc với đường nối hai khóe mắt ngoài làm chuẩn tham chiếu.',
        position: [0.0, 0.4, 2.05],
        category: 'Tham chiếu 3D',
        author: 'TS.BS. Phạm Thanh Hà'
      }
    ],
    media2D: [
      { id: 'img-a1', type: 'facial-grid', title: 'Bản đồ phân tích đối xứng khuôn mặt', caption: 'Lệch trục cằm 5.8 mm sang phải và nghiêng đường nối khóe miệng 2.5°', viewTag: 'Ngoài mặt' },
      { id: 'img-a2', type: 'panorama', title: 'Phim toàn cảnh đánh giá lồi cầu', caption: 'Chiều cao ngành lên hàm dưới bên trái dài hơn bên phải 4.2 mm', viewTag: 'X-quang' }
    ],
    multimedia: {
      videoTitle: 'Phương pháp chồng hình phản chiếu 3D đánh giá bất đối xứng khuôn mặt',
      duration: '01:58',
      scriptSummary: 'Trình diễn thuật toán ICP (Iterative Closest Point) lật gương nửa mặt và sinh bản đồ màu độ lệch từng milimét.',
      audioNarration: 'Ca bệnh RHM-2026-004 tập trung vào phân tích bất đối xứng khuôn mặt. Hãy nhấn nút Bản đồ nhiệt Heatmap trong trình xem 3D để quan sát mức độ lệch của vùng cằm và góc hàm.'
    }
  },
  {
    id: 'RHM-2026-005',
    code: 'RHM-2026-005',
    title: 'Răng khôn 48 mọc lệch ngầm gần 45° — Đánh giá liên quan ống thần kinh răng dưới',
    subtitle: 'Impacted Mandibular Third Molar (#48) — Inferior Alveolar Nerve Risk',
    category: 'oral-surgery',
    categoryLabel: 'Tiểu phẫu Hàm Mặt',
    difficulty: 'Cơ bản',
    updatedAt: '2026-11-05',
    author: 'Nhóm SV Y4 RHM • Cố vấn: ThS.BS. Đỗ Văn Khải',
    scanSource: 'CBCT Bone/Tooth Segmentation + Intraoral Scan',
    scanQuality: 'Tái tạo tách lớp riêng biệt răng 47, răng 48 và ống thần kinh răng dưới',
    ethics: {
      anonymized: true,
      consentSigned: true,
      consentCode: 'IRB-OS-2026-054',
      disclaimer: 'Hồ sơ phục vụ sinh viên Y4 thực hành đọc tương quan giải phẫu trước nhổ răng khôn.'
    },
    accessControl: {
      scope: 'student_class',
      scopeLabel: 'Mở cho toàn bộ sinh viên RHM',
      pinRequired: false,
      pinCode: '2026',
      expiresDays: 90,
      revoked: false
    },
    modelPreset: 'wisdom',
    hasPrePostMorph: false,
    patientProfile: {
      alias: 'BN-05 (Ẩn danh)',
      age: '23 tuổi',
      gender: 'Nam',
      occupation: 'Kỹ sư phần mềm',
      chiefComplaint: 'Đau âm ỉ vùng góc hàm dưới phải tái đi tái lại 3 đợt trong năm, sưng nhẹ lợi trùm răng 48.'
    },
    clinicalData: {
      historyOfPresentIllness: 'Đợt cấp gần nhất cách đây 10 ngày gây đau khi nuốt, há miệng hơi hạn chế. Đã điều trị kháng sinh, giảm đau ổn định tình trạng viêm cấp trước khi chuyển kế hoạch nhổ phẫu thuật.',
      medicalHistory: 'Khỏe mạnh, không tiền sử chảy máu kéo dài hay dị ứng thuốc tê Lidocaine.',
      extraoralExam: [
        'Không sưng nề vùng góc hàm phải tại thời điểm khám.',
        'Cảm giác vùng môi dưới và cằm bên phải hoàn toàn bình thường.'
      ],
      intraoralExam: [
        'Răng 48 mọc kẹt một phần dưới niêm mạc, thấy 1/3 múi xa-ngoài.',
        'Lợi trùm xung quanh răng 48 hết nề đỏ, vùng mặt xa răng 47 có dấu hiệu giắt thức ăn.'
      ],
      paraclinical: [
        'Phân loại Pell & Gregory: Loại II, vị trí B; Phân loại Winter: Mọc lệch gần (Mesioangular) góc 45° so với trục răng 47.',
        'CBCT: Chóp chân răng gần của R48 tiếp xúc sát thành trên ống thần kinh răng dưới (không còn lớp xương xốp ngăn cách), ống thần kinh chạy phía ngoài chóp chân răng.'
      ],
      diagnosis: 'Răng khôn 48 mọc lệch gần ngầm một phần (Pell & Gregory IIB), biến chứng viêm quanh thân răng tái phát, chân răng tiếp xúc sát ống thần kinh răng dưới.',
      treatmentPlan: [
        { phase: 'Chuẩn bị tiền phẫu', detail: 'Giải thích rõ nguy cơ tê môi cằm tạm thời (1–3%) do chóp chân răng sát ống thần kinh.' },
        { phase: 'Phẫu thuật nhổ R48', detail: 'Mở vạt tam giác, mở xương phía ngoài-xa, chia cắt thân răng 48 thành 2 phần (Sectioning) để lấy ra không tỳ đè xuống chóp chân răng.' }
      ],
      instructorFeedback: 'Bài học kinh điển cho sinh viên Y4: Khi bật chế độ X-Ray bán trong suốt ở mô hình 3D, các em sẽ thấy rõ tại sao tuyệt đối không được dùng lực bẩy thẳng xuống dưới mà phải chia cắt thân răng.'
    },
    annotations: [
      {
        id: 'ann-w1',
        title: 'Răng khôn 48 lệch gần 45°',
        description: 'Thân răng kẹt dưới đường vòng lớn nhất phía xa răng 47, cần đường cắt chia thân răng trước khi nhổ.',
        position: [-1.62, -0.35, -0.35],
        category: 'Răng ngầm',
        author: 'ThS.BS. Đỗ Văn Khải'
      },
      {
        id: 'ann-w2',
        title: 'Điểm tiếp xúc ống thần kinh răng dưới',
        description: 'Chóp chân răng 48 nằm sát bờ trên ống thần kinh bên phải; quan sát rõ nhất ở chế độ X-Ray.',
        position: [-1.56, -0.86, -0.65],
        category: 'Giải phẫu nguy hiểm',
        author: 'ThS.BS. Đỗ Văn Khải'
      }
    ],
    media2D: [
      { id: 'img-w1', type: 'panorama', title: 'Phim Panorama vùng góc hàm phải', caption: 'Dấu hiệu tối vùng chóp chân răng 48 chồng lên đường viền ống thần kinh', viewTag: 'X-quang' },
      { id: 'img-w2', type: 'cbct-slice', title: 'Lát cắt đứng ngang CBCT R48', caption: 'Xác định ống thần kinh chạy lệch phía má (buccal) của chóp chân răng 48', viewTag: 'CBCT' }
    ],
    multimedia: {
      videoTitle: 'Kỹ thuật chia cắt thân răng 48 bảo tồn ống thần kinh răng dưới',
      duration: '02:05',
      scriptSummary: 'Minh họa đường rạch vạt, hướng mũi khoan chia cắt thân răng và kiểm tra ổ huyệt sau lấy răng.',
      audioNarration: 'Ca bệnh RHM-2026-005 trình bày ca nhổ răng khôn 48 mọc lệch gần sát ống thần kinh. Mời bạn chuyển sang chế độ xem X-Ray để quan sát đường đi ống thần kinh màu vàng chạy ngay dưới chóp răng.'
    }
  },
  {
    id: 'RHM-2026-006',
    code: 'RHM-2026-006',
    title: 'Gãy phức hợp gò má – cung tiếp trái (ZMC) — Tái tạo 3D và cố định nẹp vít Titanium',
    subtitle: 'Left Zygomaticomaxillary Complex Fracture — 3D Reduction & ORIF',
    category: 'trauma',
    categoryLabel: 'Chấn thương Hàm Mặt',
    difficulty: 'Chuyên sâu',
    updatedAt: '2026-11-02',
    author: 'Nhóm SV Y6 RHM • Cố vấn: BS.CKII. Vũ Đức Anh',
    scanSource: 'CT Scan Bone Segmentation + Virtual Fracture Reduction',
    scanQuality: 'Lưới xương tầng giữa mặt 3D đa mảnh gãy tách rời + Mô phỏng nẹp vít',
    ethics: {
      anonymized: true,
      consentSigned: true,
      consentCode: 'IRB-TRM-2026-011',
      disclaimer: 'Dữ liệu hình ảnh CT chấn thương đã tách bỏ thông tin hành chính theo quy chuẩn hội chẩn giảng dạy.'
    },
    accessControl: {
      scope: 'instructor_approved',
      scopeLabel: 'Hội chẩn chuyên khoa & Sinh viên sau đại học',
      pinRequired: true,
      pinCode: '2026',
      expiresDays: 30,
      revoked: false
    },
    modelPreset: 'trauma',
    hasPrePostMorph: true,
    prePostLabels: {
      pre: 'Di lệch gãy gò má trái (Lõm -5.5 mm)',
      post: 'Sau nắn chỉnh & Cố định nẹp chữ L Titanium'
    },
    patientProfile: {
      alias: 'BN-06 (Ẩn danh)',
      age: '29 tuổi',
      gender: 'Nam',
      occupation: 'Công nhân xây dựng',
      chiefComplaint: 'Sưng bầm vùng gò má trái, tê nửa mặt trái và há miệng hạn chế sau tai nạn giao thông 2 ngày.'
    },
    clinicalData: {
      historyOfPresentIllness: 'Tai nạn xe máy ngã đập vùng gò má trái xuống nền cứng, không mất tri giác, không nôn ói. Sau tai nạn thấy xẹp gò má trái và tê bì cánh mũi – môi trên bên trái.',
      medicalHistory: 'Khỏe mạnh, đã loại trừ chấn thương sọ não cấp tính tại khoa Cấp cứu.',
      extraoralExam: [
        'Giảm độ nhô vùng gò má trái so với bên phải khi nhìn từ trên xuống (góc nhìn Hirtz).',
        'Sờ thấy khuyết bậc thang (Step deformity) tại bờ dưới ổ mắt trái và khớp trán-gò má trái.',
        'Giảm cảm giác vùng chi phối nhánh thần kinh dưới ổ mắt trái (V2).',
        'Thị lực hai mắt bình thường, không song thị.'
      ],
      intraoralExam: [
        'Tụ máu ngách tiền đình hàm trên bên trái vùng R25–R27.',
        'Há miệng hạn chế 22 mm do mảnh gãy cung tiếp chèn ép mỏm vẹt xương hàm dưới.'
      ],
      paraclinical: [
        'CT-Scan 3D tầng giữa mặt: Gãy phức hợp gò má – cung tiếp trái di lệch vào trong và xoay xuống dưới (Knight & North nhóm IV).'
      ],
      diagnosis: 'Gãy kín phức hợp xương gò má – cung tiếp bên trái có di lệch (Knight & North nhóm IV), chèn ép mỏm vẹt gây hạn chế há miệng và chèn ép lỗ dưới ổ mắt.',
      treatmentPlan: [
        { phase: 'Nắn chỉnh ảo 3D', detail: 'Lấy nửa mặt phải lành đối xứng gương sang trái để xác định vị trí giải phẫu đích cho khối xương gò má.' },
        { phase: 'Phẫu thuật kết hợp xương (ORIF)', detail: 'Nắn chỉnh khối gò má qua đường rạch ngách tiền đình trên và cố định bằng nẹp Titanium chữ L tại trụ gò má-hàm và bờ dưới ổ mắt.' }
      ],
      instructorFeedback: 'Hãy kéo thanh trượt Trước–Sau trong trình xem 3D để quan sát quá trình khối xương gò má màu cam được đưa trở lại vị trí đối xứng và cố định bằng 2 nẹp Titanium.'
    },
    annotations: [
      {
        id: 'ann-t1',
        title: 'Khuyết bậc thang bờ dưới ổ mắt trái',
        description: 'Vị trí đường gãy đi qua lỗ thần kinh dưới ổ mắt gây triệu chứng tê bì môi trên – cánh mũi trái.',
        position: [0.95, 0.35, 1.55],
        category: 'Đường gãy',
        author: 'BS.CKII. Vũ Đức Anh'
      },
      {
        id: 'ann-t2',
        title: 'Nẹp Titanium cố định trụ gò má – hàm',
        description: 'Nẹp chữ L 1.5 mm chịu lực chính giúp chống xoay và giữ vững khối xương sau nắn chỉnh.',
        position: [1.35, -0.15, 1.35],
        category: 'Kết hợp xương',
        author: 'BS.CKII. Vũ Đức Anh'
      }
    ],
    media2D: [
      { id: 'img-t1', type: 'cbct-slice', title: 'Ảnh tái tạo CT tầng giữa mặt', caption: 'Thấy rõ 3 đường gãy gò má: khớp trán-gò má, bờ dưới ổ mắt và trụ gò má-hàm', viewTag: 'CT 3D' },
      { id: 'img-t2', type: 'extraoral-profile', title: 'Góc nhìn từ trên xuống (Bird-eye view)', caption: 'Đánh giá mức độ xẹp độ nhô gò má trái -5.5 mm trước mổ', viewTag: 'Ngoài mặt' }
    ],
    multimedia: {
      videoTitle: 'Mô phỏng nắn chỉnh khối gò má & Đặt nẹp Titanium cố định 2 điểm',
      duration: '02:34',
      scriptSummary: 'Trình bày các đường tiếp cận phẫu thuật ít sẹo mặt và nguyên tắc đặt nẹp dọc theo các trụ chịu lực tầng giữa mặt.',
      audioNarration: 'Ca bệnh RHM-2026-006 là trường hợp gãy phức hợp gò má cung tiếp trái di lệch. Bạn có thể xoay góc nhìn từ trên xuống để đánh giá độ lõm gò má, sau đó kéo thanh trượt để xem mô phỏng kết hợp xương bằng nẹp Titanium.'
    }
  }
];
