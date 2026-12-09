const express = require('express');
const multer = require('multer');
const ExcelJS = require('exceljs');
const router = express.Router();

const Student = require('../models/Student');
const ActivityRecord = require('../models/ActivityRecord');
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

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 200;

const ALLOWED_STUDENT_SORT_FIELDS = new Set([
  'total_accumulated_score',
  '_id',
  'name_ch',
  'name_en',
  'status',
  'createdAt',
  'updatedAt'
]);

const SMART_TAG_KEYS = [
  'linguistic',
  'logic_math',
  'interpersonal',
  'intrapersonal',
  'musical',
  'spatial',
  'bodily',
  'naturalist'
];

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

// 跳脫所有 RegExp 特殊字元
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizeAcademicYear = (rawYear) => {
  const y = String(rawYear || '2026-2027').trim();
  return /^(\d{4})-(\d{2})$/.test(y) ? y.replace(/^(\d{4})-(\d{2})$/, '$1-20$2') : y;
};

const normalizeGender = (rawGender) => {
  if (!rawGender) return '';
  const str = String(rawGender).trim().toUpperCase();
  if (str === 'M' || str === '男') return 'M';
  if (str === 'F' || str === '女') return 'F';
  return '';
};

const deriveGradeLevel = (className) => {
  const m = String(className || '').trim().match(/^([1-6])/);
  return m ? `F${m[1]}` : '';
};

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

// 建構班別匹配條件（支援單班 1A、整級 1 / F1 / F.1 / S1、多班逗號分隔 1A,1B）
const buildClassCondition = (rawClass) => {
  const rawCls = String(rawClass).trim().toUpperCase();
  const formMatch = rawCls.match(/^(?:[FS]\.?)?([1-6])$/);
  if (formMatch) {
    return new RegExp(`^${escapeRegex(formMatch[1])}[A-Z0-9]*$`, 'i');
  }
  if (rawCls.includes(',')) {
    const classes = rawCls
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    if (classes.length > 0) return { $in: classes };
  }
  return rawCls;
};

// 整理學生物件，依指定學年（或最新學年）附上 current_class 方便前端直接顯示
const formatStudentOutput = (stu, targetYear = '') => {
  const history = [...(stu.academic_history || [])].sort((a, b) =>
    String(a.academic_year || '').localeCompare(String(b.academic_year || ''))
  );
  const matchedHist = targetYear
    ? history.find((h) => h.academic_year === targetYear)
    : history[history.length - 1];
  const latestHist = history[history.length - 1] || null;

  return {
    ...stu,
    academic_history: history,
    current_class: matchedHist || latestHist
  };
};

// 核心批次升班／名冊同步商業邏輯（供 JSON /promote 與 Excel /roster/import 共用）
const applyRosterBatch = async ({
  targetYear,
  rosterItems,
  isDryRun = false,
  autoArchiveMissing = false,
  forceArchive = false
}) => {
  if (autoArchiveMissing && rosterItems.length < 50 && !forceArchive) {
    const err = new Error(
      `目前名冊僅有 ${rosterItems.length} 位學生（少於 50 人），為防止誤將全校其他學生標記為離校/畢業，已攔截自動歸檔。若確定要執行，請傳入 force_archive=true`
    );
    err.statusCode = 400;
    throw err;
  }

  // 一次載入現有學生建立不分大小寫索引（相容 s1314017 與 S2611001）
  const existingStudents = await Student.find({}).lean();
  const existingMap = new Map();
  for (const s of existingStudents) {
    existingMap.set(String(s._id).toUpperCase(), s);
  }

  const seenRosterUpperIds = new Set();
  const bulkOps = [];
  const previewChanges = [];
  let newCount = 0;
  let updatedHistoryCount = 0;
  let updatedInfoCount = 0;
  let graduatedCount = 0;
  let leftCount = 0;

  for (const item of rosterItems) {
    const rawId = String(item.student_id).trim();
    const upperKey = rawId.toUpperCase();
    seenRosterUpperIds.add(upperKey);

    const normalizedClass = String(item.class_name).trim().toUpperCase();
    const normalizedNo = Number(item.class_no);
    const gradeLevel = item.grade_level || deriveGradeLevel(normalizedClass);
    const gender = normalizeGender(item.gender);
    const nameCh = String(item.name_ch).trim();
    const nameEn = item.name_en !== undefined ? String(item.name_en).trim() : undefined;
    const house = item.house !== undefined ? String(item.house).trim() : undefined;

    const existing = existingMap.get(upperKey);

    if (!existing) {
      // 新生寫入
      newCount++;
      const newDoc = {
        _id: rawId,
        name_ch: nameCh,
        name_en: nameEn || '',
        gender,
        house: house || '',
        status: 'active',
        academic_history: [
          {
            academic_year: targetYear,
            grade_level: gradeLevel,
            class_name: normalizedClass,
            class_no: normalizedNo
          }
        ],
        talent_summary: {
          total_accumulated_score: 0,
          last_updated: new Date()
        }
      };

      if (previewChanges.length < 15) {
        previewChanges.push({
          action: 'create_new',
          student_id: rawId,
          name_ch: nameCh,
          academic_year: targetYear,
          class_name: normalizedClass,
          class_no: normalizedNo
        });
      }

      bulkOps.push({
        updateOne: {
          filter: { _id: rawId },
          update: { $setOnInsert: newDoc },
          upsert: true
        }
      });
    } else {
      // 舊生升班或修正同年度班別（冪等更新 academic_history，不產生重複學年項目）
      const historyList = [...(existing.academic_history || [])];
      const yearIdx = historyList.findIndex((h) => h.academic_year === targetYear);
      let historyChanged = false;

      if (yearIdx === -1) {
        historyList.push({
          academic_year: targetYear,
          grade_level: gradeLevel,
          class_name: normalizedClass,
          class_no: normalizedNo
        });
        historyChanged = true;
        updatedHistoryCount++;
      } else {
        const cur = historyList[yearIdx];
        if (
          cur.class_name !== normalizedClass ||
          Number(cur.class_no) !== normalizedNo ||
          (gradeLevel && cur.grade_level !== gradeLevel)
        ) {
          historyList[yearIdx] = {
            ...cur,
            grade_level: gradeLevel || cur.grade_level || '',
            class_name: normalizedClass,
            class_no: normalizedNo
          };
          historyChanged = true;
          updatedHistoryCount++;
        }
      }

      historyList.sort((a, b) =>
        String(a.academic_year || '').localeCompare(String(b.academic_year || ''))
      );

      const setFields = {
        name_ch: nameCh,
        status: 'active',
        academic_history: historyList
      };
      if (nameEn !== undefined && nameEn !== '') setFields.name_en = nameEn;
      if (gender) setFields.gender = gender;
      if (house !== undefined && house !== '') setFields.house = house;

      if (!historyChanged) {
        updatedInfoCount++;
      } else if (previewChanges.length < 15) {
        previewChanges.push({
          action: yearIdx === -1 ? 'append_academic_year' : 'update_academic_year',
          student_id: existing._id,
          name_ch: nameCh,
          academic_year: targetYear,
          class_name: normalizedClass,
          class_no: normalizedNo
        });
      }

      bulkOps.push({
        updateOne: {
          filter: { _id: existing._id },
          update: { $set: setFields }
        }
      });
    }
  }

  // 若啟用 autoArchiveMissing，將原本在學但未出現在新名冊的舊生標記為 graduated（原中六）或 left（原中一至中五）
  if (autoArchiveMissing) {
    for (const stu of existingStudents) {
      const upperKey = String(stu._id).toUpperCase();
      if (stu.status !== 'active' || seenRosterUpperIds.has(upperKey)) {
        continue;
      }

      const sortedHist = [...(stu.academic_history || [])].sort((a, b) =>
        String(a.academic_year || '').localeCompare(String(b.academic_year || ''))
      );
      const lastHist = sortedHist[sortedHist.length - 1];
      const formMatch = String(lastHist?.class_name || '').match(/^([1-6])/);
      const formNum = formMatch ? Number(formMatch[1]) : null;
      const nextStatus = formNum === 6 ? 'graduated' : 'left';

      if (nextStatus === 'graduated') graduatedCount++;
      else leftCount++;

      if (previewChanges.length < 20) {
        previewChanges.push({
          action: nextStatus === 'graduated' ? 'mark_graduated' : 'mark_left',
          student_id: stu._id,
          name_ch: stu.name_ch,
          last_academic_year: lastHist?.academic_year || '',
          last_class_name: lastHist?.class_name || ''
        });
      }

      bulkOps.push({
        updateOne: {
          filter: { _id: stu._id },
          update: {
            $set: {
              status: nextStatus,
              status_details: {
                ...(stu.status_details || {}),
                left_form:
                  nextStatus === 'graduated'
                    ? '中六畢業'
                    : formNum
                      ? `中${formNum} (F.${formNum})`
                      : '未知年級',
                last_academic_year: lastHist?.academic_year || '',
                last_class_name: lastHist?.class_name || '',
                last_class_no: lastHist?.class_no || 0,
                archived_on_year: targetYear,
                source_remark: `${targetYear} 學年升班名冊更新時自動歸檔`
              }
            }
          }
        }
      });
    }
  }

  if (!isDryRun && bulkOps.length > 0) {
    await Student.bulkWrite(bulkOps);
  }

  return {
    dry_run: isDryRun,
    academic_year: targetYear,
    roster_total: rosterItems.length,
    new_students: newCount,
    promoted_or_updated_class: updatedHistoryCount,
    unchanged_class_info_synced: updatedInfoCount,
    auto_archive_missing: autoArchiveMissing,
    archived_graduated: graduatedCount,
    archived_left: leftCount,
    preview_changes: previewChanges
  };
};

// =========================================================================
// 1. 搜尋與篩選學生列表（支援學年、班別/整級、在學狀態、總分門檻與特定活動領域獵才）
// =========================================================================
router.get('/', async (req, res) => {
  try {
    const {
      academic_year,
      class_name,
      class_no,
      status,
      gender,
      house,
      student_id,
      name,
      q,
      min_total_score,
      max_total_score,
      // 跨活動紀錄（ActivityRecord）領域獵才篩選參數
      activity_type,
      group_name,
      record_type,
      smart_tag,
      smart_tag_mode,
      award,
      scale,
      min_service_hours,
      record_academic_year,
      // 排序與分頁
      sort_by,
      order,
      page: rawPageParam,
      limit: rawLimitParam
    } = req.query;

    const rawPage = parseInt(rawPageParam, 10);
    const rawLimit = parseInt(rawLimitParam, 10);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, MAX_PAGE_LIMIT)
        : DEFAULT_PAGE_LIMIT;
    const skip = (page - 1) * limit;

    const filter = {};
    const andConditions = [];

    // 1. 在學狀態篩選（相容 left 與早期 withdrawn）
    if (status && String(status).trim() && String(status).trim().toLowerCase() !== 'all') {
      const s = String(status).trim().toLowerCase();
      if (s === 'left' || s === 'withdrawn') {
        filter.status = { $in: ['left', 'withdrawn'] };
      } else {
        filter.status = s;
      }
    }

    // 2. 學年 + 班別 + 班號（使用 $elemMatch 確保同一學年內班別與學號精準對應）
    const normalizedYear =
      academic_year && String(academic_year).trim() ? normalizeAcademicYear(academic_year) : '';
    const hasClass = class_name && String(class_name).trim();
    const hasClassNo =
      class_no !== undefined && class_no !== null && String(class_no).trim() !== '' && !Number.isNaN(Number(class_no));

    if (normalizedYear || hasClass || hasClassNo) {
      const elem = {};
      if (normalizedYear) elem.academic_year = normalizedYear;
      if (hasClass) elem.class_name = buildClassCondition(class_name);
      if (hasClassNo) elem.class_no = Number(class_no);
      filter.academic_history = { $elemMatch: elem };
    }

    // 3. 性別、社別、學號、姓名與綜合關鍵字（全部先 escapeRegex）
    if (gender && String(gender).trim()) {
      const g = normalizeGender(gender);
      if (g) filter.gender = g;
    }
    if (house && String(house).trim()) {
      filter.house = new RegExp(`^${escapeRegex(String(house).trim())}$`, 'i');
    }
    if (student_id && String(student_id).trim()) {
      andConditions.push({
        _id: new RegExp(`^${escapeRegex(String(student_id).trim())}$`, 'i')
      });
    }
    if (name && String(name).trim()) {
      const nameRegex = new RegExp(escapeRegex(String(name).trim()), 'i');
      andConditions.push({
        $or: [{ name_ch: nameRegex }, { name_en: nameRegex }]
      });
    }
    if (q && String(q).trim()) {
      const qRegex = new RegExp(escapeRegex(String(q).trim()), 'i');
      andConditions.push({
        $or: [
          { _id: qRegex },
          { name_ch: qRegex },
          { name_en: qRegex },
          { 'academic_history.class_name': qRegex }
        ]
      });
    }

    // 4. 累積總分門檻篩選
    const hasMinTotal =
      min_total_score !== undefined && min_total_score !== null && String(min_total_score).trim() !== '';
    const hasMaxTotal =
      max_total_score !== undefined && max_total_score !== null && String(max_total_score).trim() !== '';
    if (hasMinTotal || hasMaxTotal) {
      const scoreRange = {};
      if (hasMinTotal && !Number.isNaN(Number(min_total_score))) scoreRange.$gte = Number(min_total_score);
      if (hasMaxTotal && !Number.isNaN(Number(max_total_score))) scoreRange.$lte = Number(max_total_score);
      if (Object.keys(scoreRange).length > 0) {
        filter['talent_summary.total_accumulated_score'] = scoreRange;
      }
    }

    // 5. 特定活動領域／多元智能／義工時數跨表篩選（ActivityRecord -> Student._id）
    const hasMinHours =
      min_service_hours !== undefined &&
      min_service_hours !== null &&
      String(min_service_hours).trim() !== '' &&
      !Number.isNaN(Number(min_service_hours));

    const hasDomainFilter = Boolean(
      (activity_type && String(activity_type).trim()) ||
      (group_name && String(group_name).trim()) ||
      (record_type && String(record_type).trim()) ||
      (smart_tag && String(smart_tag).trim()) ||
      (award && String(award).trim()) ||
      (scale && String(scale).trim()) ||
      (record_academic_year && String(record_academic_year).trim()) ||
      hasMinHours
    );

    let domainStatsMap = null;

    if (hasDomainFilter) {
      const recMatch = {};
      const recAnd = [];

      if (record_academic_year && String(record_academic_year).trim()) {
        recMatch.academic_year = normalizeAcademicYear(record_academic_year);
      }
      if (activity_type && String(activity_type).trim()) {
        recMatch.activity_type = String(activity_type).trim();
      }
      if (group_name && String(group_name).trim()) {
        recMatch.group_name = String(group_name).trim();
      }
      if (record_type && String(record_type).trim()) {
        recMatch.record_type = String(record_type).trim();
      }
      if (award && String(award).trim()) {
        recMatch.award = String(award).trim();
      }
      if (scale && String(scale).trim()) {
        recMatch.scale = String(scale).trim();
      }

      if (smart_tag !== undefined && smart_tag !== null && String(smart_tag).trim() !== '') {
        const rawTags = Array.isArray(smart_tag) ? smart_tag : String(smart_tag).split(',');
        const trimmedTags = rawTags.map((t) => String(t).trim()).filter(Boolean);
        if (trimmedTags.length > 0) {
          const resolvedKeys = trimmedTags.map(
            (t) => SMART_TAG_ALIASES[t] || SMART_TAG_ALIASES[t.toLowerCase()]
          );
          if (resolvedKeys.some((k) => !k)) {
            recAnd.push({ _id: { $exists: false } });
          } else {
            const uniqueKeys = [...new Set(resolvedKeys)];
            const isOrMode = String(smart_tag_mode || 'and').trim().toLowerCase() === 'or';
            if (isOrMode && uniqueKeys.length > 1) {
              recAnd.push({ $or: uniqueKeys.map((k) => ({ [`smart_tags.${k}`]: true })) });
            } else {
              uniqueKeys.forEach((k) => recAnd.push({ [`smart_tags.${k}`]: true }));
            }
          }
        }
      }

      if (recAnd.length > 0) {
        recMatch.$and = recAnd;
      }

      const pipeline = [
        { $match: recMatch },
        {
          $group: {
            _id: '$student_id',
            matched_record_count: { $sum: 1 },
            matched_domain_score: { $sum: { $ifNull: ['$total_score', 0] } },
            matched_service_hours: { $sum: { $ifNull: ['$service_hours', 0] } }
          }
        }
      ];

      if (hasMinHours) {
        pipeline.push({
          $match: { matched_service_hours: { $gte: Number(min_service_hours) } }
        });
      }

      const matchedAgg = await ActivityRecord.aggregate(pipeline);
      if (matchedAgg.length === 0) {
        return res.json({
          total: 0,
          page,
          limit,
          total_pages: 0,
          count: 0,
          students: []
        });
      }

      domainStatsMap = new Map();
      const matchedIds = [];
      for (const item of matchedAgg) {
        if (!item._id) continue;
        matchedIds.push(item._id);
        domainStatsMap.set(String(item._id).toUpperCase(), {
          matched_record_count: item.matched_record_count,
          matched_domain_score: item.matched_domain_score,
          matched_service_hours: item.matched_service_hours
        });
      }

      andConditions.push({ _id: { $in: matchedIds } });
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    // 6. 排序（預設依累積總分由高至低，再依學號排序）
    let sortOption = { 'talent_summary.total_accumulated_score': -1, _id: 1 };
    if (sort_by && ALLOWED_STUDENT_SORT_FIELDS.has(String(sort_by).trim())) {
      const rawField = String(sort_by).trim();
      const mongoField =
        rawField === 'total_accumulated_score'
          ? 'talent_summary.total_accumulated_score'
          : rawField;
      const dir = String(order || 'desc').trim().toLowerCase() === 'asc' ? 1 : -1;
      sortOption = { [mongoField]: dir, _id: 1 };
    }

    const [total, rawStudents] = await Promise.all([
      Student.countDocuments(filter),
      Student.find(filter)
        .sort(sortOption)
        .skip(skip)
        .limit(limit)
        .lean()
    ]);

    const students = rawStudents.map((stu) => {
      const formatted = formatStudentOutput(stu, normalizedYear);
      if (domainStatsMap) {
        formatted.domain_match = domainStatsMap.get(String(stu._id).toUpperCase()) || null;
      }
      return formatted;
    });

    res.json({
      total,
      page,
      limit,
      total_pages: total > 0 ? Math.ceil(total / limit) : 0,
      count: students.length,
      students
    });
  } catch (error) {
    res.status(500).json({ message: '查詢學生列表失敗', error: error.message });
  }
});

// =========================================================================
// 2. 管理員新增單一學生（如學期中插班生）
// =========================================================================
router.post('/', requireRole('admin'), async (req, res) => {
  try {
    const {
      student_id,
      name_ch,
      name_en,
      gender,
      house,
      status,
      academic_year,
      class_name,
      class_no
    } = req.body || {};

    if (!student_id || !name_ch || !class_name || class_no === undefined || class_no === '') {
      return res.status(400).json({
        message: '請完整填寫永久學號（student_id）、中文姓名（name_ch）、班別（class_name）與班號（class_no）'
      });
    }

    const cleanId = String(student_id).trim();
    const existing = await Student.findOne({
      _id: new RegExp(`^${escapeRegex(cleanId)}$`, 'i')
    });
    if (existing) {
      return res.status(409).json({
        message: `永久學號 ${existing._id} 已存在（${existing.name_ch}），如需升班或改資料請使用更新端點`
      });
    }

    const year = normalizeAcademicYear(academic_year);
    const normalizedClass = String(class_name).trim().toUpperCase();
    const normalizedNo = Number(class_no);
    if (Number.isNaN(normalizedNo)) {
      return res.status(400).json({ message: '班號（class_no）必須為有效數字' });
    }

    const created = await Student.create({
      _id: cleanId,
      name_ch: String(name_ch).trim(),
      name_en: String(name_en || '').trim(),
      gender: normalizeGender(gender),
      house: String(house || '').trim(),
      status: ['active', 'graduated', 'left'].includes(status) ? status : 'active',
      academic_history: [
        {
          academic_year: year,
          grade_level: deriveGradeLevel(normalizedClass),
          class_name: normalizedClass,
          class_no: normalizedNo
        }
      ],
      talent_summary: {
        total_accumulated_score: 0,
        last_updated: new Date()
      }
    });

    res.status(201).json({
      message: '學生檔案建立成功',
      student: formatStudentOutput(created.toObject(), year)
    });
  } catch (error) {
    res.status(500).json({ message: '新增學生失敗', error: error.message });
  }
});

// =========================================================================
// 3. 新學年升班／JSON 批次名冊更新 API（管理員專用，置於 /:id 之前）
// =========================================================================
router.post('/promote', requireRole('admin'), async (req, res) => {
  try {
    const {
      academic_year,
      students,
      dry_run,
      auto_archive_missing,
      force_archive
    } = req.body || {};

    if (!academic_year || !Array.isArray(students) || students.length === 0) {
      return res.status(400).json({
        message: '請提供目標學年（academic_year）與至少一筆學生名冊陣列（students）'
      });
    }

    const targetYear = normalizeAcademicYear(academic_year);
    const isDryRun = String(dry_run).toLowerCase() === 'true' || dry_run === true;
    const autoArchive =
      String(auto_archive_missing).toLowerCase() === 'true' || auto_archive_missing === true;
    const forceArchive =
      String(force_archive).toLowerCase() === 'true' || force_archive === true;

    const errors = [];
    const validItems = [];

    students.forEach((stu, idx) => {
      const sid = String(stu.student_id || stu._id || '').trim();
      const nameCh = String(stu.name_ch || '').trim();
      const cls = String(stu.class_name || '').trim().toUpperCase();
      const clsNo = Number(stu.class_no);

      if (!sid || !nameCh || !cls || stu.class_no === undefined || stu.class_no === '' || Number.isNaN(clsNo)) {
        errors.push({
          index: idx,
          student_id: sid,
          reason: '缺少必填欄位（student_id、name_ch、class_name 或有效的 class_no）'
        });
        return;
      }

      validItems.push({
        student_id: sid,
        name_ch: nameCh,
        name_en: stu.name_en,
        gender: stu.gender,
        house: stu.house,
        class_name: cls,
        class_no: clsNo,
        grade_level: stu.grade_level
      });
    });

    if (errors.length > 0) {
      return res.status(400).json({
        message: '名冊資料存在格式錯誤，未執行任何資料庫寫入',
        error_count: errors.length,
        errors
      });
    }

    const summary = await applyRosterBatch({
      targetYear,
      rosterItems: validItems,
      isDryRun,
      autoArchiveMissing: autoArchive,
      forceArchive
    });

    res.json({
      message: isDryRun
        ? `[預檢完成] 預計新增 ${summary.new_students} 位新生、更新 ${summary.promoted_or_updated_class} 位舊生班別`
        : `成功完成 ${targetYear} 學年升班與名冊更新`,
      ...summary
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      message: error.message || '執行升班名冊更新失敗'
    });
  }
});

// =========================================================================
// 3B. 下載空白學生名冊 Excel 標準匯入範本（含 F1~F6 六個年級工作表，管理員專用，置於 /:id 之前）
// =========================================================================
router.get('/roster/template', requireRole('admin'), async (req, res) => {
  try {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'NLSIPESS Talent Pool System';
    workbook.created = new Date();

    const headers = ['學生編號', '班別', '班號', '英文姓名', '中文姓名', '性別', '社'];

    ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'].forEach((sheetName) => {
      const ws = workbook.addWorksheet(sheetName);
      const headerRow = ws.addRow(headers);
      headerRow.height = 28;
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      });

      ws.columns = [
        { width: 16 },
        { width: 10 },
        { width: 10 },
        { width: 26 },
        { width: 14 },
        { width: 10 },
        { width: 10 }
      ];

      for (let r = 2; r <= 200; r++) {
        ws.getCell(r, 6).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: ['"男,女"']
        };
      }
    });

    const filename = encodeURIComponent('學生名冊升班匯入範本_F1至F6.xlsx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    res.status(500).json({ message: '產生學生名冊範本失敗', error: error.message });
  }
});

// =========================================================================
// 4. 新學年升班／Excel 名冊上傳更新 API（相容學校 F1~F6 多工作表，管理員專用，置於 /:id 之前）
// =========================================================================
router.post('/roster/import', requireRole('admin'), (req, res) => {
  upload.single('file')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ message: uploadErr.message || '檔案上傳失敗' });
    }
    if (!req.file) {
      return res.status(400).json({ message: '請選擇要上傳的學生名冊 .xlsx 檔案（欄位名稱：file）' });
    }

    try {
      const cfg = await SystemConfig.findOne({
        config_key: { $in: ['default', 'scoring_rules'] }
      }).lean();
      const fallbackYear = cfg?.default_academic_year || '2026-2027';
      const targetYear = normalizeAcademicYear(
        req.body?.academic_year || req.query?.academic_year || fallbackYear
      );
      const isDryRun = String(req.body?.dry_run || req.query?.dry_run).toLowerCase() === 'true';
      const autoArchive =
        String(req.body?.auto_archive_missing || req.query?.auto_archive_missing).toLowerCase() === 'true';
      const forceArchive =
        String(req.body?.force_archive || req.query?.force_archive).toLowerCase() === 'true';

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(req.file.buffer);

      const rosterItems = [];
      const errors = [];

      workbook.eachSheet((worksheet) => {
        if (worksheet.rowCount < 2) return;

        // 讀取第 1 列標題列建立欄位索引對照
        const headerRow = worksheet.getRow(1);
        const colMap = {};
        headerRow.eachCell((cell, colNumber) => {
          const headerText = getCleanString(cell).replace(/\s+/g, '');
          if (['學生編號', '學號id', 'student_id', 'studentid'].includes(headerText.toLowerCase()) || headerText === '學生編號') {
            colMap.student_id = colNumber;
          } else if (headerText === '班別' || headerText.toLowerCase() === 'class' || headerText.toLowerCase() === 'class_name') {
            colMap.class_name = colNumber;
          } else if (['班號', '學號', 'class_no', 'classno'].includes(headerText.toLowerCase()) || headerText === '班號' || headerText === '學號') {
            colMap.class_no = colNumber;
          } else if (headerText === '中文姓名' || headerText === '姓名' || headerText.toLowerCase() === 'name_ch') {
            colMap.name_ch = colNumber;
          } else if (headerText === '英文姓名' || headerText.toLowerCase() === 'name_en') {
            colMap.name_en = colNumber;
          } else if (headerText === '性別' || headerText.toLowerCase() === 'gender' || headerText.toLowerCase() === 'sex') {
            colMap.gender = colNumber;
          } else if (headerText === '社' || headerText === '社別' || headerText.toLowerCase() === 'house') {
            colMap.house = colNumber;
          }
        });

        // 略過非學生名冊的工作表（例如說明頁）
        if (!colMap.student_id || !colMap.name_ch || !colMap.class_name || !colMap.class_no) {
          return;
        }

        for (let r = 2; r <= worksheet.rowCount; r++) {
          const row = worksheet.getRow(r);
          const studentId = getCleanString(row.getCell(colMap.student_id));
          const nameCh = getCleanString(row.getCell(colMap.name_ch));
          const className = getCleanString(row.getCell(colMap.class_name)).toUpperCase();
          const classNoRaw = getCellValue(row.getCell(colMap.class_no));

          // 略過全空白列
          if (!studentId && !nameCh && !className && (classNoRaw === null || classNoRaw === '')) {
            continue;
          }

          const classNo = Number(classNoRaw);
          if (!studentId || !nameCh) {
            errors.push({
              sheet: worksheet.name,
              row: r,
              reason: '缺少「學生編號」或「中文姓名」'
            });
            continue;
          }
          if (!className || classNoRaw === null || classNoRaw === '' || Number.isNaN(classNo)) {
            errors.push({
              sheet: worksheet.name,
              row: r,
              reason: `學生 ${nameCh} (${studentId}) 缺少或無效的「班別」/「班號」`
            });
            continue;
          }

          rosterItems.push({
            student_id: studentId,
            name_ch: nameCh,
            name_en: colMap.name_en ? getCleanString(row.getCell(colMap.name_en)) : undefined,
            gender: colMap.gender ? getCleanString(row.getCell(colMap.gender)) : undefined,
            house: colMap.house ? getCleanString(row.getCell(colMap.house)) : undefined,
            class_name: className,
            class_no: classNo,
            grade_level: deriveGradeLevel(className)
          });
        }
      });

      if (rosterItems.length === 0 && errors.length === 0) {
        return res.status(400).json({
          message: '在 Excel 檔案中找不到包含「學生編號、班別、班號、中文姓名」的有效工作表'
        });
      }

      if (errors.length > 0) {
        return res.status(400).json({
          message: 'Excel 名冊預檢發現格式錯誤，未寫入任何資料庫紀錄',
          error_count: errors.length,
          errors
        });
      }

      const summary = await applyRosterBatch({
        targetYear,
        rosterItems,
        isDryRun,
        autoArchiveMissing: autoArchive,
        forceArchive
      });

      res.status(isDryRun ? 200 : 201).json({
        message: isDryRun
          ? `[預檢完成] 共解析 ${rosterItems.length} 位學生，預計新增 ${summary.new_students} 位新生、更新 ${summary.promoted_or_updated_class} 位舊生班別`
          : `成功匯入 ${targetYear} 學年學生名冊（共 ${rosterItems.length} 人）`,
        ...summary
      });
    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message || '匯入學生名冊失敗'
      });
    }
  });
});

// =========================================================================
// 5. 查詢單一學生的完整個人檔案、歷年班別軌跡、各領域積分統計與所有活動／義工明細
// =========================================================================
router.get('/:id', async (req, res) => {
  try {
    const rawId = decodeURIComponent(String(req.params.id || '')).trim();
    if (!rawId) {
      return res.status(400).json({ message: '請提供學生永久學號' });
    }

    const idRegex = new RegExp(`^${escapeRegex(rawId)}$`, 'i');
    const student = await Student.findOne({ _id: idRegex }).lean();
    if (!student) {
      return res.status(404).json({ message: '找不到該學生的個人檔案' });
    }

    // 查詢該學生的所有獎項與義工紀錄明細
    const records = await ActivityRecord.find({ student_id: idRegex })
      .sort({ academic_year: -1, event_date: -1, created_at: -1 })
      .lean();

    // 計算各領域積分統計、歷年統計與多元智能雷達統計
    let awardCount = 0;
    let volunteerCount = 0;
    let totalScore = 0;
    let totalServiceHours = 0;

    const byDomainMap = new Map();
    const byYearMap = new Map();
    const smartTagsSummary = {};
    SMART_TAG_KEYS.forEach((k) => {
      smartTagsSummary[k] = 0;
    });

    for (const rec of records) {
      const isVol = rec.record_type === 'volunteer';
      const score =
        rec.total_score !== undefined && rec.total_score !== null
          ? Number(rec.total_score) || 0
          : Number(rec.teacher_evaluation_score) || 0;
      const hours = Number(rec.service_hours) || 0;

      if (isVol) volunteerCount++;
      else awardCount++;

      totalScore += score;
      totalServiceHours += hours;

      // 按活動領域統計
      const domainKey = rec.activity_type || (isVol ? '服務/領袖' : '其他');
      const curDomain = byDomainMap.get(domainKey) || {
        activity_type: domainKey,
        count: 0,
        total_score: 0,
        service_hours: 0
      };
      curDomain.count += 1;
      curDomain.total_score += score;
      curDomain.service_hours += hours;
      byDomainMap.set(domainKey, curDomain);

      // 按學年統計
      const yearKey = rec.academic_year || '未知學年';
      const curYear = byYearMap.get(yearKey) || {
        academic_year: yearKey,
        record_count: 0,
        award_count: 0,
        volunteer_count: 0,
        total_score: 0,
        service_hours: 0
      };
      curYear.record_count += 1;
      if (isVol) curYear.volunteer_count += 1;
      else curYear.award_count += 1;
      curYear.total_score += score;
      curYear.service_hours += hours;
      byYearMap.set(yearKey, curYear);

      // 按 8 項多元智能統計
      if (rec.smart_tags && typeof rec.smart_tags === 'object') {
        for (const key of SMART_TAG_KEYS) {
          if (rec.smart_tags[key] === true) {
            smartTagsSummary[key] += 1;
          }
        }
      }
    }

    const byActivityType = [...byDomainMap.values()].sort(
      (a, b) => b.total_score - a.total_score || b.count - a.count
    );
    const byAcademicYear = [...byYearMap.values()].sort((a, b) =>
      String(b.academic_year).localeCompare(String(a.academic_year))
    );

    res.json({
      student: formatStudentOutput(student),
      stats: {
        total_records: records.length,
        award_count: awardCount,
        volunteer_count: volunteerCount,
        total_score: totalScore,
        total_service_hours: totalServiceHours,
        by_activity_type: byActivityType,
        by_academic_year: byAcademicYear,
        smart_tags_summary: smartTagsSummary
      },
      records
    });
  } catch (error) {
    res.status(500).json({ message: '查詢學生詳細檔案失敗', error: error.message });
  }
});

// =========================================================================
// 6. 管理員更新單一學生資料、在學狀態（如中途退學/畢業）或補登學年班別（含原子樂觀鎖）
// =========================================================================
router.patch('/:id', requireRole('admin'), async (req, res) => {
  try {
    const rawId = decodeURIComponent(String(req.params.id || '')).trim();
    const idRegex = new RegExp(`^${escapeRegex(rawId)}$`, 'i');

    const existing = await Student.findOne({ _id: idRegex }).lean();
    if (!existing) {
      return res.status(404).json({ message: '找不到該學生檔案' });
    }

    const {
      name_ch,
      name_en,
      gender,
      house,
      status,
      status_details,
      academic_entry, // 選填：{ academic_year, class_name, class_no } 用於新增或修正單一學年班別
      expected_updated_at,
      expectedUpdatedAt
    } = req.body || {};

    const rawExpectedTs =
      expected_updated_at !== undefined ? expected_updated_at : expectedUpdatedAt;
    const casFilter = { _id: existing._id };

    if (rawExpectedTs !== undefined && rawExpectedTs !== null && rawExpectedTs !== '') {
      const expectedDate = new Date(rawExpectedTs);
      if (Number.isNaN(expectedDate.getTime())) {
        return res.status(400).json({ message: '無效的 expected_updated_at 時間戳格式' });
      }
      if (!existing.updatedAt || new Date(existing.updatedAt).getTime() !== expectedDate.getTime()) {
        return res.status(409).json({
          conflict: true,
          message: '此學生檔案剛被另一位管理員修改過，請重新整理取得最新資料後再儲存',
          latest_student: formatStudentOutput(existing)
        });
      }
      casFilter.updatedAt = expectedDate;
    } else if (existing.updatedAt) {
      casFilter.updatedAt = existing.updatedAt;
    }

    const setUpdates = {};
    if (name_ch !== undefined && String(name_ch).trim()) {
      setUpdates.name_ch = String(name_ch).trim();
    }
    if (name_en !== undefined) {
      setUpdates.name_en = String(name_en).trim();
    }
    if (gender !== undefined) {
      setUpdates.gender = normalizeGender(gender);
    }
    if (house !== undefined) {
      setUpdates.house = String(house).trim();
    }
    if (status !== undefined) {
      if (!['active', 'graduated', 'left', 'withdrawn'].includes(status)) {
        return res.status(400).json({ message: '在學狀態（status）只能為 active、graduated 或 left' });
      }
      setUpdates.status = status;
    }
    if (status_details !== undefined && typeof status_details === 'object') {
      setUpdates.status_details = {
        ...(existing.status_details || {}),
        ...status_details
      };
    }

    if (academic_entry && typeof academic_entry === 'object') {
      const entryYear = normalizeAcademicYear(academic_entry.academic_year);
      const entryClass = String(academic_entry.class_name || '').trim().toUpperCase();
      const entryNo = Number(academic_entry.class_no);

      if (!entryClass || academic_entry.class_no === undefined || Number.isNaN(entryNo)) {
        return res.status(400).json({
          message: 'academic_entry 必須包含有效的 class_name 與 class_no'
        });
      }

      const historyList = [...(existing.academic_history || [])];
      const idx = historyList.findIndex((h) => h.academic_year === entryYear);
      const nextEntry = {
        academic_year: entryYear,
        grade_level: academic_entry.grade_level || deriveGradeLevel(entryClass),
        class_name: entryClass,
        class_no: entryNo
      };

      if (idx === -1) historyList.push(nextEntry);
      else historyList[idx] = nextEntry;

      historyList.sort((a, b) =>
        String(a.academic_year || '').localeCompare(String(b.academic_year || ''))
      );
      setUpdates.academic_history = historyList;
    }

    const updatedStudent = await Student.findOneAndUpdate(
      casFilter,
      { $set: setUpdates },
      { new: true, runValidators: true }
    ).lean();

    if (!updatedStudent) {
      const latestStu = await Student.findById(existing._id).lean();
      return res.status(409).json({
        conflict: true,
        message: '此學生檔案剛被另一位管理員修改過，請重新整理取得最新資料後再儲存',
        latest_student: latestStu ? formatStudentOutput(latestStu) : null
      });
    }

    res.json({
      message: '學生資料更新成功',
      student: formatStudentOutput(updatedStudent)
    });
  } catch (error) {
    res.status(500).json({ message: '更新學生資料失敗', error: error.message });
  }
});

module.exports = router;