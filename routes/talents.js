const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const ExcelJS = require('exceljs');
const router = express.Router();

const ActivityRecord = require('../models/ActivityRecord');
const Student = require('../models/Student');
const SystemConfig = require('../models/SystemConfig');
const { requireAuth, requireRole } = require('../middleware/auth');

// 設定記憶體暫存上傳（限制 5MB，僅允許 .xlsx 檔案）
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (
      file.originalname.toLowerCase().endsWith('.xlsx') ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ) {
      cb(null, true);
    } else {
      cb(new Error('僅支援上傳 .xlsx 格式的 Excel 檔案'));
    }
  }
});

// 所有端點皆需先通過登入驗證
router.use(requireAuth);

// 學校標準下拉選單字典
const SCHOOL_OPTIONS = {
  categories: ['校外', '校內'],
  participation_types: ['個人', '隊際'],
  scales: ['國際性', '全港性', '地區性', '校內'],
  activity_types: ['運動', '音樂', '表演藝術', '制服團隊', '學術', '科技', '其他'],
  awards: ['第一名/冠軍/金獎', '第二名/亞軍/銀獎', '第三名/季軍/銅獎', '其他', '沒有'],
  merits: ['好名', '優點', '小功', '大功', '沒有'],
  service_types: [
    '兒童或青少年服務',
    '長者服務',
    '身體傷殘或弱智人士服務',
    '環境保護或生態教育',
    '綜合服務及其他'
  ],
  smart_tags: [
    { key: 'linguistic', label: '語言智能出眾' },
    { key: 'logic_math', label: '邏輯數學智能出眾' },
    { key: 'interpersonal', label: '人際關係智能出眾' },
    { key: 'intrapersonal', label: '自省智能出眾' },
    { key: 'musical', label: '音樂智能出眾' },
    { key: 'spatial', label: '空間智能出眾' },
    { key: 'bodily', label: '身體動覺智能出眾' },
    { key: 'naturalist', label: '自然辨識智能出眾' }
  ],
  group_names: [
    '合唱團', '古箏班', '長笛班', '小提琴班', '木結他班(初階)', '木結他班(進階)',
    '夏威夷小結他', '流行樂爵士鼓班', '電結他班', '低音電結他班', '中文戲劇學會',
    'English Drama Club', '舞蹈學會', '香港基督少年軍', '香港紅十字會', '童軍', '弦樂小組',
    '流行樂隊', '流行聲樂班', '籃球隊 (男子)', '手球隊 (女子)', '足球隊 (男子)',
    '羽毛球隊', '田徑隊', '劍擊隊', '乒乓球隊', '中文學會 (中華文化興趣小組)',
    '數學學會 - 資優數學培訓 (中三至中五)', '基本法大使', '科學學會',
    '人文學科學會', '歷史學會', '科技與生活學會', '中文科', '英文科', '數學科',
    '公經社科', '中史科', '中國文學科', '公民教育科', '化學科', '世史科',
    '生物科', '地理科', '物理科', '科學科', '音樂科', '家政科', '商科',
    '設計與科技科', '普通話科', '視藝科', '經濟科', '電腦科', '創意媒體科',
    '歷史與文化科', '體育科', '校園電視台', '攝影學會', 'Smartteen', '高中OLE', '其他'
  ],
  teacher_names: [
    '何志偉', '余耀祖', '余雁真', '冼詠恩', '劉梓欣', '劉潔雯', '劉美姿校長', '劉芳鳴',
    '劉靜怡', '吳凱琪', '呂靖', '周以勒', '周幗瑛', '周淑仁', '張作儀', '張慧敏',
    '張灝森', '曾建達', '朱超平副校長', '李偉基', '李嘉雯', '李婉玲', '李靖廉', '林國華',
    '林子華', '林孝雯', '林家銘副校長', '林志偉', '梁卓宏', '楊偉文', '楊卓諺', '楊大衛',
    '游子潔', '潘佩珊', '潘振光', '王俊強', '王燕強', '王美紅', '盧毅豪', '程妍',
    '羅麗桃', '翟澧鳴', '范梓軒', '莊慧詩', '莊榮發', '蔡嘉豪', '蔡崇信', '蔡智慧',
    '蔡淑萍', '袁可龍', '謝敏玲', '連盈盈', '鄧鳴鳳', '鄭紫善', '鍾寶珍', '鍾穗霞',
    '鍾耀榮', '關樹明', '阮嘉雯', '陳錦帆', '魏進彥', '黃國源副校長', '黃琬懿', '黃紫薇'
  ]
};

// 多元智能鍵名與中文別名對照表
const SMART_TAG_ALIASES = {
  linguistic: 'linguistic',
  '語言': 'linguistic',
  '語言智能': 'linguistic',
  '語言智能出眾': 'linguistic',
  logic_math: 'logic_math',
  '邏輯數學': 'logic_math',
  '邏輯數學智能': 'logic_math',
  '邏輯數學智能出眾': 'logic_math',
  interpersonal: 'interpersonal',
  '人際關係': 'interpersonal',
  '人際關係智能': 'interpersonal',
  '人際關係智能出眾': 'interpersonal',
  intrapersonal: 'intrapersonal',
  '自省': 'intrapersonal',
  '自省智能': 'intrapersonal',
  '自省智能出眾': 'intrapersonal',
  musical: 'musical',
  '音樂': 'musical',
  '音樂智能': 'musical',
  '音樂智能出眾': 'musical',
  spatial: 'spatial',
  '空間': 'spatial',
  '空間智能': 'spatial',
  '空間智能出眾': 'spatial',
  bodily: 'bodily',
  '身體動覺': 'bodily',
  '身體動覺智能': 'bodily',
  '身體動覺智能出眾': 'bodily',
  naturalist: 'naturalist',
  '自然辨識': 'naturalist',
  '自然辨識智能': 'naturalist',
  '自然辨識智能出眾': 'naturalist'
};

// 允許排序的欄位白名單
const ALLOWED_SORT_FIELDS = new Set([
  'event_date',
  'total_score',
  'teacher_evaluation_score',
  'service_hours',
  'academic_year',
  'class_name',
  'class_no',
  'student_name',
  'student_id',
  'created_at',
  'updated_at'
]);

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 200;

const TEMPLATE_SAMPLE_NAMES = new Set(['陳大文', '陳小文', '張小文', '王小文', '黃小文']);

// 跳脫所有 RegExp 特殊字元（避免活動名稱如「(女子甲組)」破壞正規表示式）
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizeAcademicYear = (rawYear) => {
  const y = String(rawYear || '2026-2027').trim();
  return /^(\d{4})-(\d{2})$/.test(y) ? y.replace(/^(\d{4})-(\d{2})$/, '$1-20$2') : y;
};

// 正規化活動名稱供去重比對（去除頭尾空白、合併連續空白、統一小寫）
const normalizeEventName = (name) => {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
};

// 將 Date 轉為 UTC 'YYYY-MM-DD' 字串（無日期則回傳空字串）
const formatDateKeyUTC = (dateVal) => {
  if (!dateVal) return '';
  const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
};

// 建構去重唯一鍵：student_id + academic_year + record_type + event_date(YYYY-MM-DD或空字串) + normalize(event_name)
const buildDedupKey = ({ student_id, academic_year, record_type, event_date, event_name }) => {
  const sid = String(student_id || '').trim().toUpperCase();
  const year = normalizeAcademicYear(academic_year);
  const type = String(record_type || 'award').trim().toLowerCase();
  const dateKey = formatDateKeyUTC(event_date);
  const evtKey = normalizeEventName(event_name);
  return `${sid}|${year}|${type}|${dateKey}|${evtKey}`;
};

// Excel 儲存格取值輔助函式（自動解開 HLOOKUP 等公式儲存格與富文本）
const getCellValue = (cell) => {
  if (!cell || cell.value === null || cell.value === undefined) return null;
  const val = cell.value;
  if (typeof val === 'object') {
    if (val instanceof Date) return val;
    if (val.result !== undefined) return val.result;
    if (val.richText) return val.richText.map((t) => t.text).join('');
    if (val.text) return val.text;
  }
  return val;
};

const getCleanString = (cell) => {
  const val = getCellValue(cell);
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  return str === '#N/A' ? '' : str;
};

// 解析日期並統一正規化為 UTC 00:00:00.000Z（空白則回傳 null，支援 DD/MM/YYYY、YYYY-MM-DD、Excel Date 與序列值）
const parseExcelDate = (raw) => {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return null;
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return new Date(Date.UTC(raw.getUTCFullYear(), raw.getUTCMonth(), raw.getUTCDate(), 0, 0, 0, 0));
  }
  if (typeof raw === 'number') {
    const d = new Date(Math.round((raw - 25569) * 86400 * 1000));
    if (Number.isNaN(d.getTime())) return null;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
  }
  const str = String(raw).trim();
  // 香港常見 DD/MM/YYYY 或 DD-MM-YYYY
  const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    return new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]), 0, 0, 0, 0));
  }
  // ISO YYYY-MM-DD 或 YYYY/MM/DD
  const ymd = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    return new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), 0, 0, 0, 0));
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate(), 0, 0, 0, 0));
};

// 解析查詢篩選的 UTC 起迄時間（00:00:00.000Z 或 23:59:59.999Z）
const parseUTCDateBound = (raw, isEndOfDay = false) => {
  if (!raw || String(raw).trim() === '') return null;
  const str = String(raw).trim();

  let year;
  let month;
  let day;

  const ymd = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  const dmy = !ymd ? str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/) : null;

  if (ymd) {
    year = Number(ymd[1]);
    month = Number(ymd[2]) - 1;
    day = Number(ymd[3]);
  } else if (dmy) {
    year = Number(dmy[3]);
    month = Number(dmy[2]) - 1;
    day = Number(dmy[1]);
  } else {
    const parsed = new Date(str);
    if (Number.isNaN(parsed.getTime())) return null;
    year = parsed.getUTCFullYear();
    month = parsed.getUTCMonth();
    day = parsed.getUTCDate();
  }

  return isEndOfDay
    ? new Date(Date.UTC(year, month, day, 23, 59, 59, 999))
    : new Date(Date.UTC(year, month, day, 0, 0, 0, 0));
};

const parseExcelBool = (raw) => {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1;
  if (!raw) return false;
  return ['true', 'yes', 'y', '1', '是', '有', '✓', '✔'].includes(String(raw).trim().toLowerCase());
};

const parseQueryBool = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  const s = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(s)) return true;
  if (['false', '0', 'no', 'n'].includes(s)) return false;
  return undefined;
};

const parseScore = (raw) => {
  const n = Number(raw);
  return [1, 2, 3].includes(n) ? n : 2;
};

// 讀取系統設定（相容 'default' 與 initDb 建立的 'scoring_rules'）
const loadSystemConfig = async () => {
  const configs = await SystemConfig.find({
    config_key: { $in: ['default', 'scoring_rules'] }
  }).lean();
  if (!configs || configs.length === 0) return null;
  return configs.find((c) => c.config_key === 'default') || configs[0];
};

// 從 Map 或 Plain Object 取分數值
const getScoreValue = (mapOrObj, key) => {
  if (!mapOrObj || key === undefined || key === null) return undefined;
  if (mapOrObj instanceof Map) return mapOrObj.get(key);
  return mapOrObj[key];
};

// 從 Student.academic_history 查找學生
const resolveStudentFromHistory = async ({ student_id, academic_year, class_name, class_no }) => {
  const year = normalizeAcademicYear(academic_year);

  if (student_id) {
    const stu = await Student.findOne({
      _id: new RegExp(`^${escapeRegex(String(student_id).trim())}$`, 'i')
    });
    if (!stu) return null;
    const hist = stu.academic_history.find((h) => h.academic_year === year)
      || stu.academic_history[stu.academic_history.length - 1];
    return {
      student_id: stu._id,
      student_name: stu.name_ch,
      academic_year: year,
      class_name: hist ? hist.class_name : String(class_name || '').toUpperCase().trim(),
      class_no: hist ? hist.class_no : Number(class_no)
    };
  }

  if (!class_name || class_no === undefined || class_no === null || class_no === '') {
    return null;
  }

  const normalizedClass = String(class_name).toUpperCase().trim();
  const normalizedNo = Number(class_no);
  if (Number.isNaN(normalizedNo)) return null;

  const stu = await Student.findOne({
    academic_history: {
      $elemMatch: {
        academic_year: year,
        class_name: normalizedClass,
        class_no: normalizedNo
      }
    }
  });

  if (!stu) return null;

  return {
    student_id: stu._id,
    student_name: stu.name_ch,
    academic_year: year,
    class_name: normalizedClass,
    class_no: normalizedNo
  };
};

// 驗證並正規化管理員核定的「其他」獎項分數（僅允許 null 或 0~4 整數）
const parseCustomAwardScore = (raw) => {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0 || num > 4) return NaN;
  return num;
};

// 計算單筆紀錄分數（當 award === '其他' 且管理員已核定 custom_award_score [0~4] 時，優先採用核定獎項分）
const computeRecordScore = async (
  { scale, award, custom_award_score, teacher_evaluation_score },
  cachedConfig = undefined
) => {
  const perf = Number(teacher_evaluation_score) || 2;
  const cfg = cachedConfig !== undefined ? cachedConfig : await loadSystemConfig();

  const hasValidCustom =
    award === '其他' &&
    custom_award_score !== null &&
    custom_award_score !== undefined &&
    custom_award_score !== '' &&
    [0, 1, 2, 3, 4].includes(Number(custom_award_score));

  if (!cfg) {
    return perf + (hasValidCustom ? Number(custom_award_score) : 0);
  }

  const scopePts = Number(getScoreValue(cfg.scope_scores, scale)) || 0;
  const awardPts = hasValidCustom
    ? Number(custom_award_score)
    : Number(getScoreValue(cfg.award_scores, award)) || 0;
  const rawPerfPts = getScoreValue(cfg.performance_scores, String(perf));
  const perfPts = rawPerfPts !== undefined ? Number(rawPerfPts) : perf;
  return scopePts + awardPts + perfPts;
};

// 同步更新 Student.talent_summary
const syncStudentTalentSummary = async (studentId) => {
  if (!studentId) return;
  const idRegex = new RegExp(`^${escapeRegex(String(studentId).trim())}$`, 'i');

  const result = await ActivityRecord.aggregate([
    { $match: { student_id: idRegex } },
    {
      $group: {
        _id: null,
        accumulated: {
          $sum: {
            $ifNull: ['$total_score', { $ifNull: ['$teacher_evaluation_score', 0] }]
          }
        }
      }
    }
  ]);

  const totalScore = result.length > 0 ? result[0].accumulated : 0;

  await Student.findOneAndUpdate(
    { _id: idRegex },
    {
      $set: {
        'talent_summary.total_accumulated_score': totalScore,
        'talent_summary.last_updated': new Date()
      }
    }
  );
};

// 全欄位動態查詢條件建構器（供列表查詢、統計端點與 Excel 匯出共用）
const buildQueryFilter = (query = {}) => {
  const {
    academic_year,
    record_type,
    class_name,
    class_no,
    student_id,
    student_name,
    category,
    participation_type,
    activity_type,
    service_type,
    volunteer_role,
    group_name,
    scale,
    award,
    other_award_note,
    recommended_merit,
    teacher_in_charge,
    organizer,
    event_name,
    has_certificate,
    has_trophy_or_medal,
    missing_other_note,
    pending_other_score,
    smart_tag,
    smart_tag_mode,
    date_from,
    date_to,
    min_score,
    max_score,
    teacher_evaluation_score,
    min_hours,
    max_hours,
    q
  } = query;

  const filter = {};
  const andConditions = [];

  // 1. 精準比對欄位
  if (academic_year && String(academic_year).trim()) {
    filter.academic_year = normalizeAcademicYear(academic_year);
  }
  if (record_type && String(record_type).trim()) {
    filter.record_type = String(record_type).trim();
  }
  if (class_name && String(class_name).trim()) {
    const rawCls = String(class_name).trim().toUpperCase();
    // 支援整級查詢（如 "1"、"F1"、"F.1"、"S1" -> 匹配 1A~1Z）或逗號分隔多班（如 "1A,1B"）
    const formMatch = rawCls.match(/^(?:[FS]\.?)?([1-6])$/);
    if (formMatch) {
      filter.class_name = new RegExp(`^${escapeRegex(formMatch[1])}[A-Z0-9]*$`, 'i');
    } else if (rawCls.includes(',')) {
      const classes = rawCls
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      if (classes.length > 0) {
        filter.class_name = { $in: classes };
      }
    } else {
      filter.class_name = rawCls;
    }
  }
  if (class_no !== undefined && class_no !== null && String(class_no).trim() !== '') {
    const parsedNo = Number(class_no);
    if (!Number.isNaN(parsedNo)) {
      filter.class_no = parsedNo;
    }
  }
  if (student_id && String(student_id).trim()) {
    filter.student_id = new RegExp(`^${escapeRegex(String(student_id).trim())}$`, 'i');
  }
  if (category && String(category).trim()) {
    filter.category = String(category).trim();
  }
  if (participation_type && String(participation_type).trim()) {
    filter.participation_type = String(participation_type).trim();
  }
  if (activity_type && String(activity_type).trim()) {
    filter.activity_type = String(activity_type).trim();
  }
  if (service_type && String(service_type).trim()) {
    filter.service_type = String(service_type).trim();
  }
  if (volunteer_role && String(volunteer_role).trim()) {
    filter.volunteer_role = String(volunteer_role).trim();
  }
  if (group_name && String(group_name).trim()) {
    filter.group_name = String(group_name).trim();
  }
  if (scale && String(scale).trim()) {
    filter.scale = String(scale).trim();
  }
  if (award && String(award).trim()) {
    filter.award = String(award).trim();
  }
  if (recommended_merit && String(recommended_merit).trim()) {
    filter.recommended_merit = String(recommended_merit).trim();
  }
  if (
    teacher_evaluation_score !== undefined &&
    teacher_evaluation_score !== null &&
    String(teacher_evaluation_score).trim() !== ''
  ) {
    const parsedEval = Number(teacher_evaluation_score);
    if (!Number.isNaN(parsedEval)) {
      filter.teacher_evaluation_score = parsedEval;
    }
  }

  // 2. 模糊關鍵字欄位（一律先 escapeRegex 跳脫括號等特殊字元）
  if (student_name && String(student_name).trim()) {
    filter.student_name = new RegExp(escapeRegex(String(student_name).trim()), 'i');
  }
  if (other_award_note && String(other_award_note).trim()) {
    filter.other_award_note = new RegExp(escapeRegex(String(other_award_note).trim()), 'i');
  }
  if (teacher_in_charge && String(teacher_in_charge).trim()) {
    filter.teacher_in_charge = new RegExp(escapeRegex(String(teacher_in_charge).trim()), 'i');
  }
  if (organizer && String(organizer).trim()) {
    filter.organizer = new RegExp(escapeRegex(String(organizer).trim()), 'i');
  }
  if (event_name && String(event_name).trim()) {
    filter.event_name = new RegExp(escapeRegex(String(event_name).trim()), 'i');
  }

  // 3. 布林與特殊條件
  const certBool = parseQueryBool(has_certificate);
  if (certBool !== undefined) {
    filter.has_certificate = certBool;
  }

  const trophyBool = parseQueryBool(has_trophy_or_medal);
  if (trophyBool !== undefined) {
    filter.has_trophy_or_medal = trophyBool;
  }

  // 一鍵篩出 award === '其他' 但 other_award_note 為空白待補填的紀錄
  if (parseQueryBool(missing_other_note) === true) {
    andConditions.push({
      award: '其他',
      $or: [
        { other_award_note: { $exists: false } },
        { other_award_note: null },
        { other_award_note: /^\s*$/ }
      ]
    });
  }

  // 一鍵篩出 award === '其他' 且尚未由管理員核定獎項分數（score_reviewed !== true）的紀錄
  const pendingBool = parseQueryBool(pending_other_score);
  if (pendingBool === true) {
    andConditions.push({
      award: '其他',
      score_reviewed: { $ne: true }
    });
  } else if (pendingBool === false) {
    andConditions.push({
      award: '其他',
      score_reviewed: true
    });
  }

  // 多元智能篩選（支援單選、逗號多選或陣列；預設採用 AND 條件，可傳 smart_tag_mode=or 切換為 OR）
  if (smart_tag !== undefined && smart_tag !== null && String(smart_tag).trim() !== '') {
    const rawTags = Array.isArray(smart_tag)
      ? smart_tag
      : String(smart_tag).split(',');
    const trimmedTags = rawTags.map((t) => String(t).trim()).filter(Boolean);

    if (trimmedTags.length > 0) {
      const resolvedKeys = trimmedTags.map((t) => SMART_TAG_ALIASES[t] || SMART_TAG_ALIASES[t.toLowerCase()]);
      if (resolvedKeys.some((k) => !k)) {
        // 若包含未定義的智能標籤，確保不會誤回傳未篩選資料
        andConditions.push({ _id: { $exists: false } });
      } else {
        const uniqueKeys = [...new Set(resolvedKeys)];
        const isOrMode = String(smart_tag_mode || 'and').trim().toLowerCase() === 'or';
        if (isOrMode && uniqueKeys.length > 1) {
          andConditions.push({
            $or: uniqueKeys.map((k) => ({ [`smart_tags.${k}`]: true }))
          });
        } else {
          uniqueKeys.forEach((k) => {
            andConditions.push({ [`smart_tags.${k}`]: true });
          });
        }
      }
    }
  }

  // 4. 區間條件（UTC 日期區間、總分區間、服務時數區間）
  const fromUTC = parseUTCDateBound(date_from, false);
  const toUTC = parseUTCDateBound(date_to, true);
  if (fromUTC || toUTC) {
    filter.event_date = {};
    if (fromUTC) filter.event_date.$gte = fromUTC;
    if (toUTC) filter.event_date.$lte = toUTC;
  }

  const hasMinScore = min_score !== undefined && min_score !== null && String(min_score).trim() !== '';
  const hasMaxScore = max_score !== undefined && max_score !== null && String(max_score).trim() !== '';
  if (hasMinScore || hasMaxScore) {
    const scoreCond = {};
    if (hasMinScore && !Number.isNaN(Number(min_score))) scoreCond.$gte = Number(min_score);
    if (hasMaxScore && !Number.isNaN(Number(max_score))) scoreCond.$lte = Number(max_score);
    if (Object.keys(scoreCond).length > 0) {
      filter.total_score = scoreCond;
    }
  }

  const hasMinHours = min_hours !== undefined && min_hours !== null && String(min_hours).trim() !== '';
  const hasMaxHours = max_hours !== undefined && max_hours !== null && String(max_hours).trim() !== '';
  if (hasMinHours || hasMaxHours) {
    const hoursCond = {};
    if (hasMinHours && !Number.isNaN(Number(min_hours))) hoursCond.$gte = Number(min_hours);
    if (hasMaxHours && !Number.isNaN(Number(max_hours))) hoursCond.$lte = Number(max_hours);
    if (Object.keys(hoursCond).length > 0) {
      filter.service_hours = hoursCond;
    }
  }

  // 5. 全域綜合關鍵字搜尋 q
  if (q && String(q).trim()) {
    const regex = new RegExp(escapeRegex(String(q).trim()), 'i');
    andConditions.push({
      $or: [
        { student_id: regex },
        { student_name: regex },
        { class_name: regex },
        { event_name: regex },
        { organizer: regex },
        { group_name: regex },
        { teacher_in_charge: regex },
        { other_award_note: regex }
      ]
    });
  }

  if (andConditions.length > 0) {
    filter.$and = andConditions;
  }

  return filter;
};

// 建構排序物件（採用白名單防護）
const buildSortOption = (query = {}) => {
  const { sort_by, order } = query;
  if (sort_by && ALLOWED_SORT_FIELDS.has(String(sort_by).trim())) {
    const field = String(sort_by).trim();
    const dir = String(order || 'desc').trim().toLowerCase() === 'asc' ? 1 : -1;
    return { [field]: dir, _id: -1 };
  }
  return { academic_year: -1, event_date: -1, created_at: -1, class_name: 1, class_no: 1 };
};

// =========================================================================
// 1. 取得前端標準下拉選項（若 SystemConfig 有自訂清單則優先套用）
// =========================================================================
router.get('/options', async (req, res) => {
  try {
    const cfg = await loadSystemConfig();
    res.json({
      ...SCHOOL_OPTIONS,
      default_academic_year: cfg?.default_academic_year || '2026-2027',
      group_names:
        Array.isArray(cfg?.group_names) && cfg.group_names.length > 0
          ? cfg.group_names
          : SCHOOL_OPTIONS.group_names
    });
  } catch (error) {
    res.json(SCHOOL_OPTIONS);
  }
});

// =========================================================================
// 2. 活動與義工統計端點（套用與列表相同的全欄位篩選條件，置於 /:id 之前）
// =========================================================================
router.get('/stats', async (req, res) => {
  try {
    const filter = buildQueryFilter(req.query);

    const [facetResult] = await ActivityRecord.aggregate([
      { $match: filter },
      {
        $facet: {
          overview: [
            {
              $group: {
                _id: null,
                total_records: { $sum: 1 },
                award_records: {
                  $sum: { $cond: [{ $ne: ['$record_type', 'volunteer'] }, 1, 0] }
                },
                volunteer_records: {
                  $sum: { $cond: [{ $eq: ['$record_type', 'volunteer'] }, 1, 0] }
                },
                total_score_sum: { $sum: { $ifNull: ['$total_score', 0] } },
                total_service_hours: { $sum: { $ifNull: ['$service_hours', 0] } },
                unique_students: { $addToSet: '$student_id' },
                top3_award_records: {
                  $sum: {
                    $cond: [
                      {
                        $in: [
                          '$award',
                          ['第一名/冠軍/金獎', '第二名/亞軍/銀獎', '第三名/季軍/銅獎']
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                pending_other_scores: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$award', '其他'] },
                          { $ne: ['$score_reviewed', true] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                missing_other_notes: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$award', '其他'] },
                          {
                            $eq: [
                              { $trim: { input: { $ifNull: ['$other_award_note', ''] } } },
                              ''
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                }
              }
            }
          ],
          by_activity_type: [
            { $group: { _id: '$activity_type', count: { $sum: 1 } } },
            { $sort: { count: -1 } }
          ],
          by_scale: [
            { $group: { _id: '$scale', count: { $sum: 1 } } },
            { $sort: { count: -1 } }
          ],
          by_award: [
            { $match: { record_type: { $ne: 'volunteer' } } },
            { $group: { _id: '$award', count: { $sum: 1 } } },
            { $sort: { count: -1 } }
          ]
        }
      }
    ]);

    const ov = facetResult?.overview?.[0] || {
      total_records: 0,
      award_records: 0,
      volunteer_records: 0,
      total_score_sum: 0,
      total_service_hours: 0,
      unique_students: [],
      top3_award_records: 0,
      pending_other_scores: 0,
      missing_other_notes: 0
    };

    res.json({
      total_records: ov.total_records,
      award_records: ov.award_records,
      volunteer_records: ov.volunteer_records,
      unique_student_count: ov.unique_students.length,
      top3_award_records: ov.top3_award_records,
      pending_other_scores: ov.pending_other_scores,
      total_score_sum: ov.total_score_sum,
      total_service_hours: ov.total_service_hours,
      missing_other_notes: ov.missing_other_notes,
      by_activity_type: facetResult?.by_activity_type || [],
      by_scale: facetResult?.by_scale || [],
      by_award: facetResult?.by_award || []
    });
  } catch (error) {
    res.status(500).json({ message: '查詢統計資料失敗', error: error.message });
  }
});

// =========================================================================
// 3. 匯出學校標準雙工作表 Excel 報表（套用全欄位篩選並忽略分頁，置於 /:id 之前）
// =========================================================================
router.get('/export', async (req, res) => {
  try {
    const filter = buildQueryFilter(req.query);
    const sortOption = req.query.sort_by
      ? buildSortOption(req.query)
      : { academic_year: -1, event_date: 1, class_name: 1, class_no: 1 };

    const records = await ActivityRecord.find(filter)
      .sort(sortOption)
      .lean();

    const awardRecords = records.filter((r) => r.record_type !== 'volunteer');
    const volunteerRecords = records.filter((r) => r.record_type === 'volunteer');

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'NLSIPESS Talent Pool System';
    workbook.created = new Date();

    const yearLabel = req.query.academic_year ? normalizeAcademicYear(req.query.academic_year) : '全部學年';

    // --- 工作表 1：獎項 ---
    const wsAward = workbook.addWorksheet('獎項');
    wsAward.addRow([`校內外比賽參與及得獎資料（${yearLabel}）`]);
    wsAward.getRow(1).font = { bold: true, size: 14 };

    const awardHeaders = [
      '校內/校外', '個人/隊際', '日期', '班別', '學號', '得獎同學', '負責老師',
      '活動團體\n(學生的所屬團體)', '主辦單位', '比賽項目/ 活動名稱', '比賽/活動類型',
      '比賽/活動規模', '獎項', '其他獎項，請註明', '學生表現分數(1-3分) [由老師評分]',
      '證書', '獎盃/獎牌', '獎品', '獎金\n(學生)', '獎金\n(老師)', '建議獎勵', '獎勵數目'
    ];
    const awardHeaderRow = wsAward.addRow(awardHeaders);
    awardHeaderRow.height = 32;
    awardHeaderRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });

    awardRecords.forEach((rec) => {
      const dateStr = formatDateKeyUTC(rec.event_date);
      wsAward.addRow([
        rec.category || '校外',
        rec.participation_type || '個人',
        dateStr,
        rec.class_name || '',
        rec.class_no || '',
        rec.student_name || '',
        rec.teacher_in_charge || '',
        rec.group_name || '',
        rec.organizer || '',
        rec.event_name || '',
        rec.activity_type || '',
        rec.scale || '',
        rec.award || '沒有',
        rec.other_award_note || '',
        rec.teacher_evaluation_score || 2,
        Boolean(rec.has_certificate),
        Boolean(rec.has_trophy_or_medal),
        rec.prize_item || '',
        Number(rec.student_cash_prize) || 0,
        Number(rec.teacher_cash_prize) || 0,
        rec.recommended_merit || '',
        Number(rec.merit_count) || 0
      ]);
    });

    wsAward.columns = [
      { width: 11 }, { width: 11 }, { width: 13 }, { width: 8 }, { width: 8 },
      { width: 12 }, { width: 12 }, { width: 20 }, { width: 22 }, { width: 32 },
      { width: 14 }, { width: 13 }, { width: 18 }, { width: 18 }, { width: 16 },
      { width: 8 }, { width: 10 }, { width: 14 }, { width: 10 }, { width: 10 },
      { width: 11 }, { width: 10 }
    ];

    // --- 工作表 2：義工服務 ---
    const wsVol = workbook.addWorksheet('義工服務');
    wsVol.addRow([`學生義工服務參與紀錄（${yearLabel}）`]);
    wsVol.getRow(1).font = { bold: true, size: 14 };

    const volHeaders = [
      '日期', '班別', '學號', '得獎同學', '負責老師', '活動團體\n(學生的所屬團體)',
      '主辦單位', '義工服務項目/名稱', '服務類型', '服務規模', '學生參加角色',
      '時數(小時)', '學生表現分數(1-3分)\n[由老師評分]'
    ];
    const volHeaderRow = wsVol.addRow(volHeaders);
    volHeaderRow.height = 32;
    volHeaderRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E75B6' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });

    volunteerRecords.forEach((rec) => {
      const dateStr = formatDateKeyUTC(rec.event_date);
      wsVol.addRow([
        dateStr,
        rec.class_name || '',
        rec.class_no || '',
        rec.student_name || '',
        rec.teacher_in_charge || '',
        rec.group_name || '',
        rec.organizer || '',
        rec.event_name || '',
        rec.service_type || '',
        rec.scale || '',
        rec.volunteer_role || '參加者',
        Number(rec.service_hours) || 0,
        rec.teacher_evaluation_score || 2
      ]);
    });

    wsVol.columns = [
      { width: 13 }, { width: 8 }, { width: 8 }, { width: 12 }, { width: 12 },
      { width: 20 }, { width: 22 }, { width: 32 }, { width: 22 }, { width: 13 },
      { width: 14 }, { width: 12 }, { width: 16 }
    ];

    const filename = encodeURIComponent(`校內外比賽及義工紀錄_${yearLabel}.xlsx`);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    res.status(500).json({ message: '匯出 Excel 失敗', error: error.message });
  }
});

// =========================================================================
// 3B. 下載空白雙工作表 Excel 標準匯入範本（含下拉選單驗證與自動略過的範例列，置於 /:id 之前）
// =========================================================================
router.get('/template', async (req, res) => {
  try {
    const cfg = await loadSystemConfig();
    const yearLabel = req.query.academic_year
      ? normalizeAcademicYear(req.query.academic_year)
      : (cfg?.default_academic_year || '2026-2027');
    const groupList =
      Array.isArray(cfg?.group_names) && cfg.group_names.length > 0
        ? cfg.group_names
        : SCHOOL_OPTIONS.group_names;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'NLSIPESS Talent Pool System';
    workbook.created = new Date();

    // --- 工作表 1：獎項 ---
    const wsAward = workbook.addWorksheet('獎項');
    wsAward.addRow([`校內外比賽參與及得獎資料匯入範本（${yearLabel}）`]);
    wsAward.getRow(1).font = { bold: true, size: 14 };

    const awardHeaders = [
      '校內/校外', '個人/隊際', '日期', '班別', '學號', '得獎同學', '負責老師',
      '活動團體\n(學生的所屬團體)', '主辦單位', '比賽項目/ 活動名稱', '比賽/活動類型',
      '比賽/活動規模', '獎項', '其他獎項，請註明', '學生表現分數(1-3分) [由老師評分]',
      '證書', '獎盃/獎牌', '獎品', '獎金\n(學生)', '獎金\n(老師)', '建議獎勵', '獎勵數目', '', '備註(系統自動略過範例列)'
    ];
    const awardHeaderRow = wsAward.addRow(awardHeaders);
    awardHeaderRow.height = 32;
    awardHeaderRow.eachCell((cell, colNum) => {
      if (colNum <= 22 || colNum === 24) {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      }
    });

    // 第 3 列：2022 範例列（匯入時系統會自動辨識並略過，方便老師參考填寫格式）
    const awardSample = wsAward.addRow([
      '校外', '個人', '2022-05-15', '1A', 1, '陳大文', '陳老師',
      '乒乓球隊', '中國香港學界體育聯會', '學界乒乓球比賽(男丙單打)', '運動',
      '地區性', '第一名/冠軍/金獎', '', 3,
      '是', '是', '', 0, 0, '小功', 1, '', '例子記錄（請從第 4 列開始填寫，或直接覆蓋此列）'
    ]);
    awardSample.font = { italic: true, color: { argb: 'FF666666' } };

    wsAward.columns = [
      { width: 11 }, { width: 11 }, { width: 14 }, { width: 8 }, { width: 8 },
      { width: 12 }, { width: 12 }, { width: 22 }, { width: 22 }, { width: 32 },
      { width: 15 }, { width: 14 }, { width: 18 }, { width: 18 }, { width: 16 },
      { width: 8 }, { width: 10 }, { width: 14 }, { width: 10 }, { width: 10 },
      { width: 11 }, { width: 10 }, { width: 3 }, { width: 36 }
    ];

    // --- 工作表 2：義工服務 ---
    const wsVol = workbook.addWorksheet('義工服務');
    wsVol.addRow([`學生義工服務參與紀錄匯入範本（${yearLabel}）`]);
    wsVol.getRow(1).font = { bold: true, size: 14 };

    const volHeaders = [
      '日期', '班別', '學號', '得獎同學', '負責老師', '活動團體\n(學生的所屬團體)',
      '主辦單位', '義工服務項目/名稱', '服務類型', '服務規模', '學生參加角色',
      '時數(小時)', '學生表現分數(1-3分)\n[由老師評分]'
    ];
    const volHeaderRow = wsVol.addRow(volHeaders);
    volHeaderRow.height = 32;
    volHeaderRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E75B6' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });

    const volSample = wsVol.addRow([
      '2022-06-20', '1A', 1, '陳大文', '李老師', '童軍',
      '屯門區青少年中心', '長者中心探訪活動', '長者服務', '地區性', '參加者', 4, 3
    ]);
    volSample.font = { italic: true, color: { argb: 'FF666666' } };

    wsVol.columns = [
      { width: 14 }, { width: 8 }, { width: 8 }, { width: 12 }, { width: 12 },
      { width: 22 }, { width: 22 }, { width: 32 }, { width: 24 }, { width: 13 },
      { width: 14 }, { width: 12 }, { width: 16 }
    ];

    // --- 隱藏參考工作表：存放 60+ 個活動團體供 Excel 下拉驗證引用（避免超過 Excel 255 字元上限） ---
    const wsRef = workbook.addWorksheet('選項參考', { state: 'veryHidden' });
    groupList.forEach((g, idx) => {
      wsRef.getCell(idx + 1, 1).value = g;
    });
    const groupRangeFormula = `'選項參考'!$A$1:$A$${groupList.length}`;

    // 為第 3 至 200 列套用下拉選單驗證
    for (let r = 3; r <= 200; r++) {
      wsAward.getCell(r, 1).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${SCHOOL_OPTIONS.categories.join(',')}"`]
      };
      wsAward.getCell(r, 2).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${SCHOOL_OPTIONS.participation_types.join(',')}"`]
      };
      wsAward.getCell(r, 8).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [groupRangeFormula]
      };
      wsAward.getCell(r, 11).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${SCHOOL_OPTIONS.activity_types.join(',')}"`]
      };
      wsAward.getCell(r, 12).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${SCHOOL_OPTIONS.scales.join(',')}"`]
      };
      wsAward.getCell(r, 13).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${SCHOOL_OPTIONS.awards.join(',')}"`]
      };
      wsAward.getCell(r, 15).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"1,2,3"']
      };
      wsAward.getCell(r, 16).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"是,否"']
      };
      wsAward.getCell(r, 17).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"是,否"']
      };
      wsAward.getCell(r, 21).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${SCHOOL_OPTIONS.merits.join(',')}"`]
      };

      wsVol.getCell(r, 6).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [groupRangeFormula]
      };
      wsVol.getCell(r, 9).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${SCHOOL_OPTIONS.service_types.join(',')}"`]
      };
      wsVol.getCell(r, 10).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${SCHOOL_OPTIONS.scales.join(',')}"`]
      };
      wsVol.getCell(r, 11).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"參加者,統籌者"']
      };
      wsVol.getCell(r, 13).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"1,2,3"']
      };
    }

    const filename = encodeURIComponent(`比賽獎項及義工紀錄匯入範本_${yearLabel}.xlsx`);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    res.status(500).json({ message: '產生 Excel 範本失敗', error: error.message });
  }
});

// =========================================================================
// 4. 匯入學校標準 Excel 檔案（含雙工作表解析、dry_run 預檢與重複紀錄防護）
// =========================================================================
router.post('/import', (req, res) => {
  upload.single('file')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ message: uploadErr.message || '檔案上傳失敗' });
    }
    if (!req.file) {
      return res.status(400).json({ message: '請選擇要上傳的 .xlsx 檔案（欄位名稱：file）' });
    }

    try {
      const sysCfg = await loadSystemConfig();
      const fallbackYear = sysCfg?.default_academic_year || '2026-2027';
      const targetYear = normalizeAcademicYear(
        req.body?.academic_year || req.query?.academic_year || fallbackYear
      );
      const isDryRun = String(req.body?.dry_run || req.query?.dry_run).toLowerCase() === 'true';

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(req.file.buffer);

      const candidateItems = [];
      const errors = [];
      let skippedSampleRows = 0;

      // --- 解析「獎項」工作表 ---
      const wsAward = workbook.getWorksheet('獎項');
      if (wsAward) {
        for (let r = 3; r <= wsAward.rowCount; r++) {
          const row = wsAward.getRow(r);
          const className = getCleanString(row.getCell(4)).toUpperCase();
          const classNoRaw = getCellValue(row.getCell(5));
          const rawStudentName = getCleanString(row.getCell(6));
          const eventName = getCleanString(row.getCell(10));
          const noteCol = getCleanString(row.getCell(24));

          // 略過空白列
          if (!className && (classNoRaw === null || classNoRaw === '') && !eventName) {
            continue;
          }

          const rawDateCell = getCellValue(row.getCell(3));
          const parsedDate = parseExcelDate(rawDateCell);

          // 自動略過學校範本內建的 2022 範例紀錄
          if (
            noteCol.includes('例子記錄') ||
            (TEMPLATE_SAMPLE_NAMES.has(rawStudentName) && parsedDate && parsedDate.getUTCFullYear() === 2022)
          ) {
            skippedSampleRows++;
            continue;
          }

          if (rawDateCell !== null && rawDateCell !== undefined && String(rawDateCell).trim() !== '' && !parsedDate) {
            errors.push({
              sheet: '獎項',
              row: r,
              reason: `日期格式無效（${String(rawDateCell).trim()}），請使用 YYYY-MM-DD 或 DD/MM/YYYY`
            });
            continue;
          }

          if (!className || classNoRaw === null || classNoRaw === '' || !eventName) {
            errors.push({
              sheet: '獎項',
              row: r,
              reason: '缺少必填欄位（班別、學號或比賽/活動名稱）'
            });
            continue;
          }

          const resolved = await resolveStudentFromHistory({
            academic_year: targetYear,
            class_name: className,
            class_no: classNoRaw
          });

          if (!resolved) {
            errors.push({
              sheet: '獎項',
              row: r,
              reason: `在 ${targetYear} 學年名冊中找不到 ${className} 班 ${classNoRaw} 號學生`
            });
            continue;
          }

          const scale = getCleanString(row.getCell(12)) || '全港性';
          const award = getCleanString(row.getCell(13)) || '沒有';
          const evalScore = parseScore(getCellValue(row.getCell(15)));
          const totalScore = await computeRecordScore(
            { scale, award, teacher_evaluation_score: evalScore },
            sysCfg
          );

          candidateItems.push({
            sheet: '獎項',
            row: r,
            doc: {
              student_id: resolved.student_id,
              student_name: resolved.student_name,
              academic_year: resolved.academic_year,
              class_name: resolved.class_name,
              class_no: resolved.class_no,
              record_type: 'award',
              category: getCleanString(row.getCell(1)) || '校外',
              participation_type: getCleanString(row.getCell(2)) || '個人',
              event_date: parsedDate,
              teacher_in_charge: getCleanString(row.getCell(7)) || '未註明',
              group_name: getCleanString(row.getCell(8)),
              organizer: getCleanString(row.getCell(9)),
              event_name: eventName,
              activity_type: getCleanString(row.getCell(11)) || '其他',
              scale,
              award,
              other_award_note: getCleanString(row.getCell(14)),
              teacher_evaluation_score: evalScore,
              total_score: totalScore,
              has_certificate: parseExcelBool(getCellValue(row.getCell(16))),
              has_trophy_or_medal: parseExcelBool(getCellValue(row.getCell(17))),
              prize_item: getCleanString(row.getCell(18)),
              student_cash_prize: Number(getCellValue(row.getCell(19))) || 0,
              teacher_cash_prize: Number(getCellValue(row.getCell(20))) || 0,
              recommended_merit: getCleanString(row.getCell(21)),
              merit_count: Number(getCellValue(row.getCell(22))) || 0,
              import_source: `excel_import:${req.file.originalname}`,
              created_by: req.session.teacherId,
              updated_by: req.session.teacherId
            }
          });
        }
      }

      // --- 解析「義工服務」工作表 ---
      const wsVol = workbook.getWorksheet('義工服務');
      if (wsVol) {
        for (let r = 3; r <= wsVol.rowCount; r++) {
          const row = wsVol.getRow(r);
          const className = getCleanString(row.getCell(2)).toUpperCase();
          const classNoRaw = getCellValue(row.getCell(3));
          const rawStudentName = getCleanString(row.getCell(4));
          const eventName = getCleanString(row.getCell(8)) || getCleanString(row.getCell(9));

          if (!className && (classNoRaw === null || classNoRaw === '') && !eventName) {
            continue;
          }

          const rawDateCell = getCellValue(row.getCell(1));
          const parsedDate = parseExcelDate(rawDateCell);

          if (TEMPLATE_SAMPLE_NAMES.has(rawStudentName) && parsedDate && parsedDate.getUTCFullYear() === 2022) {
            skippedSampleRows++;
            continue;
          }

          if (rawDateCell !== null && rawDateCell !== undefined && String(rawDateCell).trim() !== '' && !parsedDate) {
            errors.push({
              sheet: '義工服務',
              row: r,
              reason: `日期格式無效（${String(rawDateCell).trim()}），請使用 YYYY-MM-DD 或 DD/MM/YYYY`
            });
            continue;
          }

          if (!className || classNoRaw === null || classNoRaw === '' || !eventName) {
            errors.push({
              sheet: '義工服務',
              row: r,
              reason: '缺少必填欄位（班別、學號或義工服務名稱/類型）'
            });
            continue;
          }

          const resolved = await resolveStudentFromHistory({
            academic_year: targetYear,
            class_name: className,
            class_no: classNoRaw
          });

          if (!resolved) {
            errors.push({
              sheet: '義工服務',
              row: r,
              reason: `在 ${targetYear} 學年名冊中找不到 ${className} 班 ${classNoRaw} 號學生`
            });
            continue;
          }

          const scale = getCleanString(row.getCell(10)) || '地區性';
          const evalScore = parseScore(getCellValue(row.getCell(13)));
          const totalScore = await computeRecordScore(
            { scale, award: '沒有', teacher_evaluation_score: evalScore },
            sysCfg
          );

          candidateItems.push({
            sheet: '義工服務',
            row: r,
            doc: {
              student_id: resolved.student_id,
              student_name: resolved.student_name,
              academic_year: resolved.academic_year,
              class_name: resolved.class_name,
              class_no: resolved.class_no,
              record_type: 'volunteer',
              category: '校外',
              participation_type: '個人',
              event_date: parsedDate,
              teacher_in_charge: getCleanString(row.getCell(5)) || '未註明',
              group_name: getCleanString(row.getCell(6)),
              organizer: getCleanString(row.getCell(7)),
              event_name: eventName,
              activity_type: '服務/領袖',
              service_type: getCleanString(row.getCell(9)),
              scale,
              volunteer_role: getCleanString(row.getCell(11)) || '參加者',
              service_hours: Number(getCellValue(row.getCell(12))) || 0,
              teacher_evaluation_score: evalScore,
              total_score: totalScore,
              import_source: `excel_import:${req.file.originalname}`,
              created_by: req.session.teacherId,
              updated_by: req.session.teacherId
            }
          });
        }
      }

      if (!wsAward && !wsVol) {
        return res.status(400).json({
          message: 'Excel 檔案中找不到「獎項」或「義工服務」工作表，請使用學校標準範本'
        });
      }

      // --- 重複紀錄偵測（同時比對資料庫既有紀錄與同一份 Excel 內的重複列） ---
      const existingDedupKeys = new Set();
      if (candidateItems.length > 0) {
        const uniqueSids = [...new Set(candidateItems.map((item) => item.doc.student_id))];
        const sidRegexes = uniqueSids.map((sid) => new RegExp(`^${escapeRegex(sid)}$`, 'i'));

        const existingRecords = await ActivityRecord.find({
          academic_year: targetYear,
          student_id: { $in: sidRegexes }
        })
          .select('student_id academic_year record_type event_date event_name')
          .lean();

        for (const rec of existingRecords) {
          existingDedupKeys.add(buildDedupKey(rec));
        }
      }

      const seenInFileKeys = new Set();
      const docsToInsert = [];
      const duplicates = [];

      for (const item of candidateItems) {
        const key = buildDedupKey(item.doc);
        const inDb = existingDedupKeys.has(key);
        const inFile = seenInFileKeys.has(key);

        if (inDb || inFile) {
          duplicates.push({
            sheet: item.sheet,
            row: item.row,
            student_id: item.doc.student_id,
            student_name: item.doc.student_name,
            class_name: item.doc.class_name,
            class_no: item.doc.class_no,
            record_type: item.doc.record_type,
            event_date: formatDateKeyUTC(item.doc.event_date),
            event_name: item.doc.event_name,
            reason: inDb ? '資料庫已存在相同紀錄，自動略過' : '同一份 Excel 內重複出現相同紀錄，自動略過'
          });
          continue;
        }

        seenInFileKeys.add(key);
        docsToInsert.push(item.doc);
      }

      // 若為預檢模式（dry_run=true），直接回傳解析與去重結果而不寫入資料庫
      if (isDryRun) {
        return res.json({
          dry_run: true,
          academic_year: targetYear,
          valid_count: docsToInsert.length,
          skipped_duplicates: duplicates.length,
          duplicates,
          skipped_sample_rows: skippedSampleRows,
          error_count: errors.length,
          errors,
          preview: docsToInsert.slice(0, 10)
        });
      }

      if (docsToInsert.length === 0) {
        if (duplicates.length > 0 && errors.length === 0) {
          return res.status(200).json({
            message: `檔案內所有紀錄皆已存在，已自動略過 ${duplicates.length} 筆重複紀錄`,
            academic_year: targetYear,
            imported_count: 0,
            affected_students: 0,
            skipped_duplicates: duplicates.length,
            duplicates,
            skipped_sample_rows: skippedSampleRows,
            error_count: 0,
            errors: []
          });
        }

        return res.status(400).json({
          message: '沒有可匯入的有效紀錄（請確認是否只包含範本範例列、重複紀錄或存在格式錯誤）',
          skipped_duplicates: duplicates.length,
          duplicates,
          skipped_sample_rows: skippedSampleRows,
          error_count: errors.length,
          errors
        });
      }

      const inserted = await ActivityRecord.insertMany(docsToInsert);

      // 同步重算所有受影響學生的 talent_summary.total_accumulated_score
      const affectedStudentIds = [...new Set(inserted.map((d) => d.student_id))];
      for (const sid of affectedStudentIds) {
        await syncStudentTalentSummary(sid);
      }

      res.status(201).json({
        message:
          duplicates.length > 0
            ? `成功匯入 ${inserted.length} 筆紀錄（已自動略過 ${duplicates.length} 筆重複紀錄）`
            : `成功匯入 ${inserted.length} 筆紀錄`,
        academic_year: targetYear,
        imported_count: inserted.length,
        affected_students: affectedStudentIds.length,
        skipped_duplicates: duplicates.length,
        duplicates,
        skipped_sample_rows: skippedSampleRows,
        error_count: errors.length,
        errors
      });
    } catch (error) {
      res.status(500).json({ message: '解析或匯入 Excel 失敗', error: error.message });
    }
  });
});

// =========================================================================
// 5. 查詢得獎與義工紀錄列表（支援全欄位組合搜尋、排序白名單與分頁上限）
// =========================================================================
router.get('/', async (req, res) => {
  try {
    const filter = buildQueryFilter(req.query);
    const sortOption = buildSortOption(req.query);

    const rawPage = parseInt(req.query.page, 10);
    const rawLimit = parseInt(req.query.limit, 10);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, MAX_PAGE_LIMIT)
        : DEFAULT_PAGE_LIMIT;
    const skip = (page - 1) * limit;

    const [total, records] = await Promise.all([
      ActivityRecord.countDocuments(filter),
      ActivityRecord.find(filter)
        .sort(sortOption)
        .skip(skip)
        .limit(limit)
        .lean()
    ]);

    res.json({
      total,
      page,
      limit,
      total_pages: total > 0 ? Math.ceil(total / limit) : 0,
      count: records.length,
      records
    });
  } catch (error) {
    res.status(500).json({ message: '查詢紀錄失敗', error: error.message });
  }
});

// =========================================================================
// 6. 新增單筆紀錄
// =========================================================================
router.post('/', async (req, res) => {
  try {
    const payload = req.body || {};
    const { student_id, academic_year, class_name, class_no, event_name, teacher_in_charge } = payload;

    if (!event_name || !teacher_in_charge) {
      return res.status(400).json({ message: '請完整填寫比賽/活動名稱及負責老師' });
    }

    const resolved = await resolveStudentFromHistory({ student_id, academic_year, class_name, class_no });
    if (!resolved) {
      return res.status(404).json({
        message: `在 ${normalizeAcademicYear(academic_year)} 學年名冊中找不到該學生（${class_name || ''} ${class_no || ''}）`
      });
    }

    const isVolunteer = payload.record_type === 'volunteer';
    const effectiveAward = isVolunteer ? '沒有' : (payload.award || '沒有');

    let customAwardScore = null;
    let scoreReviewed = false;
    if (
      !isVolunteer &&
      effectiveAward === '其他' &&
      req.session.role === 'admin' &&
      payload.custom_award_score !== undefined &&
      payload.custom_award_score !== null &&
      payload.custom_award_score !== ''
    ) {
      const parsedCustom = parseCustomAwardScore(payload.custom_award_score);
      if (Number.isNaN(parsedCustom)) {
        return res.status(400).json({
          message: '「其他」獎項分數必須為 0 至 4 的整數（0 參與性質 ～ 4 等同冠軍）'
        });
      }
      customAwardScore = parsedCustom;
      scoreReviewed = parsedCustom !== null;
    }

    const totalScore = await computeRecordScore({
      scale: payload.scale,
      award: effectiveAward,
      custom_award_score: customAwardScore,
      teacher_evaluation_score: payload.teacher_evaluation_score
    });

    let normalizedEventDate;
    if (payload.event_date !== undefined) {
      const hasRawDate = payload.event_date !== null && String(payload.event_date).trim() !== '';
      normalizedEventDate = parseExcelDate(payload.event_date);
      if (hasRawDate && !normalizedEventDate) {
        return res.status(400).json({ message: '日期格式無效，請使用 YYYY-MM-DD 或 DD/MM/YYYY' });
      }
    }

    const cleanPayload = { ...payload };
    delete cleanPayload._id;
    delete cleanPayload.custom_award_score;
    delete cleanPayload.score_reviewed;

    const newRecord = await ActivityRecord.create({
      ...cleanPayload,
      ...(normalizedEventDate !== undefined ? { event_date: normalizedEventDate } : {}),
      award: effectiveAward,
      custom_award_score: customAwardScore,
      score_reviewed: scoreReviewed,
      student_id: resolved.student_id,
      student_name: resolved.student_name,
      academic_year: resolved.academic_year,
      class_name: resolved.class_name,
      class_no: resolved.class_no,
      total_score: totalScore,
      import_source: 'web_form',
      created_by: req.session.teacherId,
      updated_by: req.session.teacherId
    });

    await syncStudentTalentSummary(resolved.student_id);

    res.status(201).json({
      message: '紀錄建立成功',
      record: newRecord
    });
  } catch (error) {
    res.status(500).json({ message: '建立紀錄失敗', error: error.message });
  }
});

// =========================================================================
// 7. 批次建立同一比賽多位參賽學生紀錄（支援每行學生各自獨立設定獎項、其他獎項註明、表現分與獎勵）
// =========================================================================
router.post('/batch', async (req, res) => {
  try {
    const { common_data, students } = req.body || {};

    if (!common_data || !Array.isArray(students) || students.length === 0) {
      return res.status(400).json({ message: '請提供共同活動資料（common_data）與至少一位學生（students）' });
    }

    const { event_name, teacher_in_charge, academic_year } = common_data;
    if (!event_name || !teacher_in_charge) {
      return res.status(400).json({ message: '共同活動資料需包含活動名稱與負責老師' });
    }

    let normalizedEventDate;
    if (common_data.event_date !== undefined) {
      const hasRawDate =
        common_data.event_date !== null && String(common_data.event_date).trim() !== '';
      normalizedEventDate = parseExcelDate(common_data.event_date);
      if (hasRawDate && !normalizedEventDate) {
        return res.status(400).json({ message: '日期格式無效，請使用 YYYY-MM-DD 或 DD/MM/YYYY' });
      }
    }

    const sysCfg = await loadSystemConfig();
    const isVolunteer = common_data.record_type === 'volunteer';
    const cleanCommon = { ...common_data };
    delete cleanCommon._id;
    delete cleanCommon.custom_award_score;
    delete cleanCommon.score_reviewed;

    const docsToInsert = [];
    const affectedStudentIds = new Set();

    for (const stu of students) {
      const resolved = await resolveStudentFromHistory({
        student_id: stu.student_id,
        academic_year: stu.academic_year || academic_year,
        class_name: stu.class_name,
        class_no: stu.class_no
      });

      if (!resolved) {
        return res.status(404).json({
          message: `在學年名冊中找不到學生：${stu.student_id || `${stu.class_name} ${stu.class_no}`}`
        });
      }

      // 每行學生獨立獎項與明細（若學生列未傳入則 fallback 至 common_data）
      const stuAward = isVolunteer ? '沒有' : (stu.award ?? common_data.award ?? '沒有');
      const stuOtherNote =
        stu.other_award_note !== undefined
          ? String(stu.other_award_note || '').trim()
          : String(common_data.other_award_note || '').trim();
      const evalScore = parseScore(
        stu.teacher_evaluation_score ?? common_data.teacher_evaluation_score ?? 2
      );

      let stuCustomScore = null;
      let stuScoreReviewed = false;
      if (
        !isVolunteer &&
        stuAward === '其他' &&
        req.session.role === 'admin' &&
        stu.custom_award_score !== undefined &&
        stu.custom_award_score !== null &&
        stu.custom_award_score !== ''
      ) {
        const parsedCustom = parseCustomAwardScore(stu.custom_award_score);
        if (Number.isNaN(parsedCustom)) {
          return res.status(400).json({
            message: `學生 ${resolved.student_name} 的「其他」獎項分數必須為 0 至 4 的整數`
          });
        }
        stuCustomScore = parsedCustom;
        stuScoreReviewed = parsedCustom !== null;
      }

      const totalScore = await computeRecordScore(
        {
          scale: common_data.scale,
          award: stuAward,
          custom_award_score: stuCustomScore,
          teacher_evaluation_score: evalScore
        },
        sysCfg
      );

      affectedStudentIds.add(resolved.student_id);
      docsToInsert.push({
        ...cleanCommon,
        ...(normalizedEventDate !== undefined ? { event_date: normalizedEventDate } : {}),
        participation_type:
          stu.participation_type ||
          common_data.participation_type ||
          (students.length > 1 ? '隊際' : '個人'),
        student_id: resolved.student_id,
        student_name: resolved.student_name,
        academic_year: resolved.academic_year,
        class_name: resolved.class_name,
        class_no: resolved.class_no,
        award: stuAward,
        other_award_note: stuOtherNote,
        custom_award_score: stuCustomScore,
        score_reviewed: stuScoreReviewed,
        has_certificate:
          stu.has_certificate !== undefined
            ? Boolean(stu.has_certificate)
            : Boolean(common_data.has_certificate),
        has_trophy_or_medal:
          stu.has_trophy_or_medal !== undefined
            ? Boolean(stu.has_trophy_or_medal)
            : Boolean(common_data.has_trophy_or_medal),
        prize_item:
          stu.prize_item !== undefined
            ? String(stu.prize_item || '').trim()
            : String(common_data.prize_item || '').trim(),
        student_cash_prize:
          stu.student_cash_prize !== undefined
            ? Number(stu.student_cash_prize) || 0
            : Number(common_data.student_cash_prize) || 0,
        teacher_cash_prize:
          stu.teacher_cash_prize !== undefined
            ? Number(stu.teacher_cash_prize) || 0
            : Number(common_data.teacher_cash_prize) || 0,
        recommended_merit:
          stu.recommended_merit !== undefined
            ? String(stu.recommended_merit || '').trim()
            : String(common_data.recommended_merit || '').trim(),
        merit_count:
          stu.merit_count !== undefined
            ? Number(stu.merit_count) || 0
            : Number(common_data.merit_count) || 0,
        ...(stu.smart_tags !== undefined ? { smart_tags: stu.smart_tags } : {}),
        teacher_evaluation_score: evalScore,
        total_score: totalScore,
        import_source: 'web_form_batch',
        created_by: req.session.teacherId,
        updated_by: req.session.teacherId
      });
    }

    const createdRecords = await ActivityRecord.insertMany(docsToInsert);

    for (const sid of affectedStudentIds) {
      await syncStudentTalentSummary(sid);
    }

    res.status(201).json({
      message: `成功為 ${createdRecords.length} 位同學建立比賽紀錄`,
      count: createdRecords.length,
      records: createdRecords
    });
  } catch (error) {
    res.status(500).json({ message: '批次建立紀錄失敗', error: error.message });
  }
});

// =========================================================================
// 8. 查詢單筆紀錄詳情（置於 /options、/stats、/export、/template 之後）
// =========================================================================
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: '無效的紀錄 ID 格式' });
    }

    const record = await ActivityRecord.findById(id).lean();
    if (!record) {
      return res.status(404).json({ message: '找不到該筆紀錄' });
    }

    res.json({ record });
  } catch (error) {
    res.status(500).json({ message: '查詢單筆紀錄失敗', error: error.message });
  }
});

// =========================================================================
// 編輯軟鎖（Redis Ephemeral Edit Lock）與 3-Way 欄位級智慧合併輔助函式
// =========================================================================
const EDIT_LOCK_TTL_SECONDS = 180; // 編輯軟鎖預設 3 分鐘自動過期（前端可每 60 秒續約，斷線亦絕不死鎖）
const getEditLockKey = (recordId) => `tp:lock:talent:${recordId}`;

const EDITABLE_RECORD_FIELDS = [
  'record_type',
  'category',
  'participation_type',
  'event_date',
  'teacher_in_charge',
  'group_name',
  'organizer',
  'event_name',
  'scale',
  'activity_type',
  'award',
  'other_award_note',
  'custom_award_score',
  'has_certificate',
  'has_trophy_or_medal',
  'prize_item',
  'student_cash_prize',
  'teacher_cash_prize',
  'recommended_merit',
  'merit_count',
  'service_type',
  'volunteer_role',
  'service_hours',
  'teacher_evaluation_score',
  'smart_tags'
];

const SMART_TAG_FIELD_KEYS = [
  'linguistic',
  'logic_math',
  'interpersonal',
  'intrapersonal',
  'musical',
  'spatial',
  'bodily',
  'naturalist'
];

const isRecordFieldEqual = (field, valA, valB) => {
  if (field === 'event_date') {
    const keyA = formatDateKeyUTC(parseExcelDate(valA));
    const keyB = formatDateKeyUTC(parseExcelDate(valB));
    return keyA === keyB;
  }
  if (field === 'custom_award_score') {
    const normA = valA === null || valA === undefined || valA === '' ? null : Number(valA);
    const normB = valB === null || valB === undefined || valB === '' ? null : Number(valB);
    return normA === normB;
  }
  if (field === 'smart_tags') {
    const objA = valA && typeof valA === 'object' ? valA : {};
    const objB = valB && typeof valB === 'object' ? valB : {};
    return SMART_TAG_FIELD_KEYS.every((k) => Boolean(objA[k]) === Boolean(objB[k]));
  }
  if (field === 'has_certificate' || field === 'has_trophy_or_medal') {
    return Boolean(valA) === Boolean(valB);
  }
  if (
    [
      'student_cash_prize',
      'teacher_cash_prize',
      'merit_count',
      'service_hours',
      'teacher_evaluation_score'
    ].includes(field)
  ) {
    return (Number(valA) || 0) === (Number(valB) || 0);
  }
  return String(valA ?? '').trim() === String(valB ?? '').trim();
};

const readRedisEditLock = async (req, recordId) => {
  try {
    const redisClient = req.app.get('redisClient');
    if (!redisClient || !redisClient.isOpen) return null;
    const key = getEditLockKey(recordId);
    const raw = await redisClient.get(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const ttl = await redisClient.ttl(key);
    return {
      ...parsed,
      remainingSeconds: ttl > 0 ? ttl : 0
    };
  } catch (err) {
    return null;
  }
};

const releaseRedisEditLockIfOwned = async (req, recordId) => {
  try {
    const redisClient = req.app.get('redisClient');
    if (!redisClient || !redisClient.isOpen) return false;
    const key = getEditLockKey(recordId);
    const raw = await redisClient.get(key);
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    if (
      String(parsed.teacherId) === String(req.session.teacherId) ||
      req.session.role === 'admin'
    ) {
      await redisClient.del(key);
      return true;
    }
    return false;
  } catch (err) {
    return false;
  }
};

// =========================================================================
// 9A. 開啟編輯視窗時取得／續約即時軟鎖（讓第二位老師開窗瞬間即收到預警，免白填表單）
// =========================================================================
router.post('/:id/lock', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: '無效的紀錄 ID 格式' });
    }

    const record = await ActivityRecord.findById(id).lean();
    if (!record) {
      return res.status(404).json({ message: '找不到該筆紀錄' });
    }

    const currentLock = await readRedisEditLock(req, id);
    const isSelf =
      currentLock && String(currentLock.teacherId) === String(req.session.teacherId);
    const isAdminForce = req.session.role === 'admin' && req.body?.force === true;

    if (currentLock && !isSelf && !isAdminForce) {
      return res.status(423).json({
        locked: true,
        is_owner: false,
        message: `${currentLock.teacherName} 正在編輯此筆紀錄，為免衝突目前暫時鎖定為唯讀預覽`,
        holder: currentLock,
        record
      });
    }

    const redisClient = req.app.get('redisClient');
    const lockPayload = {
      teacherId: String(req.session.teacherId),
      teacherName: req.session.name || '其他老師',
      lockedAt: isSelf ? currentLock.lockedAt : new Date().toISOString()
    };

    if (redisClient && redisClient.isOpen) {
      await redisClient.set(getEditLockKey(id), JSON.stringify(lockPayload), {
        EX: EDIT_LOCK_TTL_SECONDS
      });
    }

    res.json({
      locked: true,
      is_owner: true,
      ttl_seconds: EDIT_LOCK_TTL_SECONDS,
      holder: { ...lockPayload, remainingSeconds: EDIT_LOCK_TTL_SECONDS },
      record
    });
  } catch (error) {
    res.status(500).json({ message: '取得編輯鎖定狀態失敗', error: error.message });
  }
});

// =========================================================================
// 9B. 關閉／取消編輯視窗時主動釋放軟鎖
// =========================================================================
router.delete('/:id/lock', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: '無效的紀錄 ID 格式' });
    }

    const released = await releaseRedisEditLockIfOwned(req, id);
    res.json({ released });
  } catch (error) {
    res.status(500).json({ message: '釋放編輯鎖失敗', error: error.message });
  }
});

// =========================================================================
// 9C. 修改單筆紀錄（一般教師可修正文字資料；僅管理員可核定「其他」獎項的 0~4 獎項分數）
// =========================================================================
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: '無效的紀錄 ID 格式' });
    }

    const existing = await ActivityRecord.findById(id).lean();
    if (!existing) {
      return res.status(404).json({ message: '找不到該筆紀錄' });
    }

    const body = req.body || {};
    const forceOverride =
      body.force_override === true || String(body.force_override).toLowerCase() === 'true';

    // 1. 檢查目前是否有另一位老師正持有活躍編輯軟鎖
    const currentLock = await readRedisEditLock(req, id);
    if (
      currentLock &&
      String(currentLock.teacherId) !== String(req.session.teacherId) &&
      !(req.session.role === 'admin' && forceOverride)
    ) {
      return res.status(423).json({
        locked: true,
        is_owner: false,
        message: `${currentLock.teacherName} 目前正在編輯此筆紀錄，請稍候再試`,
        holder: currentLock,
        latest_record: existing
      });
    }

    const hasExpectedTs =
      body.expected_updated_at !== undefined || body.expectedUpdatedAt !== undefined;
    const rawExpectedTs =
      body.expected_updated_at !== undefined ? body.expected_updated_at : body.expectedUpdatedAt;
    const baseRecord = body.base_record || body.baseRecord || null;

    // 清理並鎖定不可修改的學生身分與系統控制欄位
    const updates = { ...body };
    delete updates._id;
    delete updates.student_id;
    delete updates.student_name;
    delete updates.academic_year;
    delete updates.class_name;
    delete updates.class_no;
    delete updates.created_by;
    delete updates.created_at;
    delete updates.updated_at;
    delete updates.expected_updated_at;
    delete updates.expectedUpdatedAt;
    delete updates.base_record;
    delete updates.baseRecord;
    delete updates.force_override;
    delete updates.import_source;
    delete updates.total_score;
    delete updates.score_reviewed;

    // 權限與格式檢查：「其他」獎項的專屬獎項分數（custom_award_score）僅限管理員（admin）修改，且限定 0~4 整數
    const callerSentCustomScore = updates.custom_award_score !== undefined;
    if (callerSentCustomScore) {
      if (req.session.role !== 'admin') {
        const triedToChange = !isRecordFieldEqual(
          'custom_award_score',
          updates.custom_award_score,
          existing.custom_award_score ?? null
        );
        if (triedToChange) {
          return res.status(403).json({
            message: '權限不足：只有系統管理員可核定或修改「其他」獎項的獎項分數'
          });
        }
        delete updates.custom_award_score;
      } else {
        const parsedCustom = parseCustomAwardScore(updates.custom_award_score);
        if (Number.isNaN(parsedCustom)) {
          return res.status(400).json({
            message: '「其他」獎項分數必須為 0 至 4 的整數（0 參與性質 ～ 4 等同冠軍）'
          });
        }
        updates.custom_award_score = parsedCustom;
      }
    }

    if (updates.event_date !== undefined) {
      const hasRawDate = updates.event_date !== null && String(updates.event_date).trim() !== '';
      const parsedDate = parseExcelDate(updates.event_date);
      if (hasRawDate && !parsedDate) {
        return res.status(400).json({ message: '日期格式無效，請使用 YYYY-MM-DD 或 DD/MM/YYYY' });
      }
      updates.event_date = parsedDate;
    }

    // 2. 判斷開啟視窗期間是否有其他老師已更新過此筆資料
    let versionMismatch = false;
    if (hasExpectedTs && !forceOverride) {
      if (rawExpectedTs === null || rawExpectedTs === '') {
        if (existing.updated_at) versionMismatch = true;
      } else {
        const expectedDate = new Date(rawExpectedTs);
        if (Number.isNaN(expectedDate.getTime())) {
          return res.status(400).json({ message: '無效的 expected_updated_at 時間戳格式' });
        }
        if (!existing.updated_at || new Date(existing.updated_at).getTime() !== expectedDate.getTime()) {
          versionMismatch = true;
        }
      }
    }

    let autoMerged = false;

    // 3. 若期間曾被他人修改過（例如閒置超過 3 分鐘軟鎖過期），啟動 3-Way 欄位級智慧合併
    if (versionMismatch) {
      if (baseRecord && typeof baseRecord === 'object') {
        const conflictingFields = [];

        for (const field of Object.keys(updates)) {
          if (!EDITABLE_RECORD_FIELDS.includes(field)) continue;

          const userChanged = !isRecordFieldEqual(field, updates[field], baseRecord[field]);
          if (!userChanged) {
            // 當前老師根本沒動這個欄位 -> 移除此欄，保留另一位老師剛存入的最新值
            delete updates[field];
            continue;
          }

          const otherTeacherChanged = !isRecordFieldEqual(field, existing[field], baseRecord[field]);
          const differsFromLatest = !isRecordFieldEqual(field, updates[field], existing[field]);

          if (otherTeacherChanged && differsFromLatest) {
            conflictingFields.push({
              field,
              base_value: baseRecord[field] ?? null,
              latest_value: existing[field] ?? null,
              your_value: updates[field] ?? null
            });
          }
        }

        if (conflictingFields.length > 0) {
          return res.status(409).json({
            conflict: true,
            message: `有 ${conflictingFields.length} 個欄位剛被其他老師修改為不同內容，請確認要保留的版本（無需重填整張表單）`,
            conflicting_fields: conflictingFields,
            latest_record: existing
          });
        }

        // 兩人改的是不同欄位 -> 無衝突自動合併成功！
        autoMerged = true;
      } else {
        return res.status(409).json({
          conflict: true,
          message: '此紀錄剛被其他老師更新過，請確認最新內容後再儲存（或傳入 base_record 啟用自動合併）',
          latest_record: existing
        });
      }
    }

    updates.updated_by = req.session.teacherId;

    // 以目前資料庫實際的 existing.updated_at 作為 MongoDB 底層原子 CAS 條件，杜絕微秒級競爭
    const casFilter = { _id: id };
    if (existing.updated_at) {
      casFilter.updated_at = existing.updated_at;
    } else {
      casFilter.$or = [{ updated_at: { $exists: false } }, { updated_at: null }];
    }

    const nextRecordType = updates.record_type ?? existing.record_type;
    const nextScale = updates.scale ?? existing.scale;
    const nextAward = updates.award ?? existing.award;
    const nextEval =
      updates.teacher_evaluation_score !== undefined
        ? Number(updates.teacher_evaluation_score)
        : existing.teacher_evaluation_score;

    // 同步處理 custom_award_score 與 score_reviewed 狀態
    if (nextAward !== '其他') {
      if (existing.custom_award_score !== null && existing.custom_award_score !== undefined) {
        updates.custom_award_score = null;
        updates.score_reviewed = false;
      } else {
        delete updates.custom_award_score;
      }
    } else if (req.session.role === 'admin' && updates.custom_award_score !== undefined) {
      // 管理員明確核定了「其他」獎項分數（即使核定為 1 分，也標記為 score_reviewed: true）
      updates.score_reviewed = updates.custom_award_score !== null;
    } else if (existing.award !== '其他' && nextAward === '其他') {
      // 由非「其他」改為「其他」但尚未核分 -> 排入待管理員核定清單
      updates.custom_award_score = null;
      updates.score_reviewed = false;
    }

    const prevCustomScore =
      existing.custom_award_score !== undefined ? existing.custom_award_score : null;
    const nextCustomScore =
      updates.custom_award_score !== undefined ? updates.custom_award_score : prevCustomScore;

    const scoringFieldChanged =
      nextRecordType !== existing.record_type ||
      nextScale !== existing.scale ||
      nextAward !== existing.award ||
      nextEval !== existing.teacher_evaluation_score ||
      !isRecordFieldEqual('custom_award_score', nextCustomScore, prevCustomScore) ||
      (req.session.role === 'admin' && updates.score_reviewed === true);

    // 僅當計分相關欄位（類別、規模、獎項、管理員核定獎項分、老師評分）實際變動時才重新計算分數
    if (scoringFieldChanged) {
      updates.total_score = await computeRecordScore({
        scale: nextScale,
        award: nextRecordType === 'volunteer' ? '沒有' : nextAward,
        custom_award_score: nextRecordType === 'volunteer' ? null : nextCustomScore,
        teacher_evaluation_score: nextEval
      });
    }

    const updatedRecord = await ActivityRecord.findOneAndUpdate(
      casFilter,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!updatedRecord) {
      const latestRecord = await ActivityRecord.findById(id).lean();
      return res.status(409).json({
        conflict: true,
        message: '此紀錄剛在同一瞬間被其他老師更新，請再按一次儲存以合併最新變更',
        latest_record: latestRecord
      });
    }

    if (scoringFieldChanged) {
      await syncStudentTalentSummary(existing.student_id);
    }

    // 儲存成功後立即釋放該筆紀錄在 Redis 的編輯軟鎖
    await releaseRedisEditLockIfOwned(req, id);

    res.json({
      message: autoMerged
        ? '紀錄更新成功（已自動合併其他老師期間修改的不同欄位）'
        : '紀錄更新成功',
      auto_merged: autoMerged,
      record: updatedRecord
    });
  } catch (error) {
    res.status(500).json({ message: '更新紀錄失敗', error: error.message });
  }
});

// =========================================================================
// 10. 刪除紀錄（嚴格限定僅限管理員 admin 可執行，並同步重算學生累積總分）
// =========================================================================
router.delete('/:id', requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: '無效的紀錄 ID 格式' });
    }

    const deletedRecord = await ActivityRecord.findByIdAndDelete(id);
    if (!deletedRecord) {
      return res.status(404).json({ message: '找不到該筆紀錄' });
    }

    await syncStudentTalentSummary(deletedRecord.student_id);

    res.json({
      message: `已刪除紀錄（${deletedRecord.class_name} ${deletedRecord.student_name} - ${deletedRecord.event_name}）`
    });
  } catch (error) {
    res.status(500).json({ message: '刪除紀錄失敗', error: error.message });
  }
});

module.exports = router;