const express = require('express');
const router = express.Router();

const SystemConfig = require('../models/SystemConfig');
const ActivityRecord = require('../models/ActivityRecord');
const Student = require('../models/Student');
const { requireAuth, requireRole } = require('../middleware/auth');

router.use(requireAuth);

const DEFAULT_CONFIG = {
  config_key: 'default',
  default_academic_year: '2026-2027',
  scope_scores: {
    '國際性': 3,
    '全港性': 2,
    '地區性': 1,
    '校內': 1
  },
  award_scores: {
    '第一名/冠軍/金獎': 4,
    '第二名/亞軍/銀獎': 3,
    '第三名/季軍/銅獎': 2,
    '其他': 1,
    '沒有': 0
  },
  performance_scores: {
    '1': 1,
    '2': 2,
    '3': 3
  },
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
  ]
};

const normalizeAcademicYear = (rawYear) => {
  const y = String(rawYear || '').trim();
  if (/^(\d{4})-(\d{2})$/.test(y)) {
    return y.replace(/^(\d{4})-(\d{2})$/, '$1-20$2');
  }
  return y;
};

const mapToPlainObject = (mapOrObj, fallback = {}) => {
  if (!mapOrObj) return { ...fallback };
  if (mapOrObj instanceof Map) {
    return Object.fromEntries(mapOrObj.entries());
  }
  if (typeof mapOrObj === 'object' && Object.keys(mapOrObj).length > 0) {
    return { ...mapOrObj };
  }
  return { ...fallback };
};

// 驗證計分權重物件（確保每個鍵值皆為 >= 0 的有效數字）
const validateScoreMap = (rawObj, fieldLabel) => {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    return `${fieldLabel} 必須為鍵值對物件（Object）`;
  }
  const entries = Object.entries(rawObj);
  if (entries.length === 0) {
    return `${fieldLabel} 不可為空物件`;
  }
  for (const [k, v] of entries) {
    if (!String(k).trim()) {
      return `${fieldLabel} 包含空白鍵名`;
    }
    const num = Number(v);
    if (v === '' || v === null || v === undefined || Number.isNaN(num) || num < 0) {
      return `${fieldLabel} 中的「${k}」分數必須為大於或等於 0 的數字`;
    }
  }
  return null;
};

// 取得或自動初始化 'default' 設定（若只有舊 'scoring_rules' 則無縫繼承遷移）
const getOrInitConfig = async () => {
  let doc = await SystemConfig.findOne({ config_key: 'default' })
    .populate('updated_by', 'name email department')
    .lean();

  if (!doc) {
    const legacy = await SystemConfig.findOne({ config_key: 'scoring_rules' }).lean();
    const initialPayload = {
      config_key: 'default',
      default_academic_year: legacy?.default_academic_year || DEFAULT_CONFIG.default_academic_year,
      scope_scores: mapToPlainObject(legacy?.scope_scores, DEFAULT_CONFIG.scope_scores),
      award_scores: mapToPlainObject(legacy?.award_scores, DEFAULT_CONFIG.award_scores),
      performance_scores: mapToPlainObject(legacy?.performance_scores, DEFAULT_CONFIG.performance_scores),
      group_names:
        Array.isArray(legacy?.group_names) && legacy.group_names.length > 0
          ? legacy.group_names
          : DEFAULT_CONFIG.group_names
    };

    await SystemConfig.findOneAndUpdate(
      { config_key: 'default' },
      { $setOnInsert: initialPayload },
      { upsert: true, new: true }
    );

    doc = await SystemConfig.findOne({ config_key: 'default' })
      .populate('updated_by', 'name email department')
      .lean();
  }

  return {
    config_key: 'default',
    default_academic_year: doc.default_academic_year || DEFAULT_CONFIG.default_academic_year,
    scope_scores: mapToPlainObject(doc.scope_scores, DEFAULT_CONFIG.scope_scores),
    award_scores: mapToPlainObject(doc.award_scores, DEFAULT_CONFIG.award_scores),
    performance_scores: mapToPlainObject(doc.performance_scores, DEFAULT_CONFIG.performance_scores),
    group_names:
      Array.isArray(doc.group_names) && doc.group_names.length > 0
        ? doc.group_names
        : DEFAULT_CONFIG.group_names,
    updated_by: doc.updated_by || null,
    updatedAt: doc.updatedAt || null
  };
};

// =========================================================================
// 1. 讀取系統設定（已登入教師與管理員皆可讀取，方便前端顯示預設學年與計分標準）
// =========================================================================
router.get('/', async (req, res) => {
  try {
    const config = await getOrInitConfig();
    res.json({ config });
  } catch (error) {
    res.status(500).json({ message: '讀取系統設定失敗', error: error.message });
  }
});

// =========================================================================
// 2. 更新系統設定（僅限管理員 admin：計分權重、預設學年、學校活動團體清單）
// =========================================================================
router.put('/', requireRole('admin'), async (req, res) => {
  try {
    const {
      default_academic_year,
      scope_scores,
      award_scores,
      performance_scores,
      group_names,
      expected_updated_at,
      expectedUpdatedAt
    } = req.body || {};

    // 確保基礎 default 文件已初始化
    const currentCfg = await getOrInitConfig();
    const rawExpectedTs =
      expected_updated_at !== undefined ? expected_updated_at : expectedUpdatedAt;

    const casFilter = { config_key: 'default' };
    if (rawExpectedTs !== undefined && rawExpectedTs !== null && rawExpectedTs !== '') {
      const expectedDate = new Date(rawExpectedTs);
      if (Number.isNaN(expectedDate.getTime())) {
        return res.status(400).json({ message: '無效的 expected_updated_at 時間戳格式' });
      }
      if (
        currentCfg.updatedAt &&
        new Date(currentCfg.updatedAt).getTime() !== expectedDate.getTime()
      ) {
        return res.status(409).json({
          conflict: true,
          message: '系統設定剛被另一位管理員修改過，請重新載入最新設定後再儲存',
          latest_config: currentCfg
        });
      }
      casFilter.updatedAt = expectedDate;
    }

    const updates = {
      updated_by: req.session.teacherId
    };

    if (default_academic_year !== undefined) {
      const normalizedYear = normalizeAcademicYear(default_academic_year);
      if (!/^\d{4}-\d{4}$/.test(normalizedYear)) {
        return res.status(400).json({
          message: '預設學年格式無效，請使用 YYYY-YYYY 格式（例如 2026-2027）'
        });
      }
      updates.default_academic_year = normalizedYear;
    }

    if (scope_scores !== undefined) {
      const err = validateScoreMap(scope_scores, '活動規模計分（scope_scores）');
      if (err) return res.status(400).json({ message: err });
      const cleaned = {};
      for (const [k, v] of Object.entries(scope_scores)) {
        cleaned[String(k).trim()] = Number(v);
      }
      updates.scope_scores = cleaned;
    }

    if (award_scores !== undefined) {
      const err = validateScoreMap(award_scores, '獎項計分（award_scores）');
      if (err) return res.status(400).json({ message: err });
      const cleaned = {};
      for (const [k, v] of Object.entries(award_scores)) {
        cleaned[String(k).trim()] = Number(v);
      }
      updates.award_scores = cleaned;
    }

    if (performance_scores !== undefined) {
      const err = validateScoreMap(performance_scores, '老師評分權重（performance_scores）');
      if (err) return res.status(400).json({ message: err });
      const cleaned = {};
      for (const [k, v] of Object.entries(performance_scores)) {
        cleaned[String(k).trim()] = Number(v);
      }
      updates.performance_scores = cleaned;
    }

    if (group_names !== undefined) {
      if (!Array.isArray(group_names)) {
        return res.status(400).json({ message: '活動團體清單（group_names）必須為字串陣列' });
      }
      const uniqueGroups = [
        ...new Set(group_names.map((g) => String(g || '').trim()).filter(Boolean))
      ];
      if (uniqueGroups.length === 0) {
        return res.status(400).json({ message: '活動團體清單不可為空' });
      }
      updates.group_names = uniqueGroups;
    }

    const updatedDoc = await SystemConfig.findOneAndUpdate(
      casFilter,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!updatedDoc) {
      const latestCfg = await getOrInitConfig();
      return res.status(409).json({
        conflict: true,
        message: '系統設定剛被另一位管理員修改過，請重新載入最新設定後再儲存',
        latest_config: latestCfg
      });
    }

    const updatedConfig = await getOrInitConfig();

    res.json({
      message: '系統設定已成功更新',
      config: updatedConfig
    });
  } catch (error) {
    res.status(500).json({ message: '更新系統設定失敗', error: error.message });
  }
});

// =========================================================================
// 3. 依最新計分權重批次重算紀錄與學生累積總分（僅限管理員 admin）
// =========================================================================
router.post('/recalculate', requireRole('admin'), async (req, res) => {
  try {
    const { academic_year, include_history } = req.body || {};
    const cfg = await getOrInitConfig();

    const recordFilter = {};
    if (academic_year && String(academic_year).trim()) {
      recordFilter.academic_year = normalizeAcademicYear(academic_year);
    }
    // 預設保護歷史總表的原始匯入總分，除非管理員明確指定 include_history=true
    if (include_history !== true && String(include_history).toLowerCase() !== 'true') {
      recordFilter.import_source = { $ne: '人才庫總表_歷史數據' };
    }

    const targetRecords = await ActivityRecord.find(recordFilter)
      .select('_id record_type scale award custom_award_score teacher_evaluation_score total_score')
      .lean();

    const bulkOps = [];
    for (const rec of targetRecords) {
      const perf = Number(rec.teacher_evaluation_score) || 2;
      const scopePts = Number(cfg.scope_scores[rec.scale]) || 0;
      const awardKey = rec.record_type === 'volunteer' ? '沒有' : rec.award;
      const hasCustomOtherScore =
        awardKey === '其他' &&
        rec.custom_award_score !== null &&
        rec.custom_award_score !== undefined &&
        [0, 1, 2, 3, 4].includes(Number(rec.custom_award_score));
      const awardPts = hasCustomOtherScore
        ? Number(rec.custom_award_score)
        : Number(cfg.award_scores[awardKey]) || 0;
      const rawPerfPts = cfg.performance_scores[String(perf)];
      const perfPts = rawPerfPts !== undefined ? Number(rawPerfPts) : perf;
      const nextScore = scopePts + awardPts + perfPts;

      if (rec.total_score !== nextScore) {
        bulkOps.push({
          updateOne: {
            filter: { _id: rec._id },
            update: { $set: { total_score: nextScore } }
          }
        });
      }
    }

    if (bulkOps.length > 0) {
      await ActivityRecord.bulkWrite(bulkOps);
    }

    // 同步重算全校學生的 talent_summary.total_accumulated_score
    const scoreSummary = await ActivityRecord.aggregate([
      {
        $group: {
          _id: '$student_id',
          accumulated: {
            $sum: { $ifNull: ['$total_score', { $ifNull: ['$teacher_evaluation_score', 0] }] }
          }
        }
      }
    ]);

    const scoreMap = new Map(scoreSummary.map((s) => [String(s._id).toUpperCase(), s.accumulated]));
    const allStudents = await Student.find({}, '_id').lean();
    const studentOps = allStudents.map((stu) => ({
      updateOne: {
        filter: { _id: stu._id },
        update: {
          $set: {
            'talent_summary.total_accumulated_score':
              scoreMap.get(String(stu._id).toUpperCase()) || 0,
            'talent_summary.last_updated': new Date()
          }
        }
      }
    }));

    if (studentOps.length > 0) {
      await Student.bulkWrite(studentOps);
    }

    res.json({
      message: `重算完成：共檢查 ${targetRecords.length} 筆紀錄、更新 ${bulkOps.length} 筆積分，並同步 ${studentOps.length} 位學生累積總分`,
      scanned_records: targetRecords.length,
      updated_records: bulkOps.length,
      synced_students: studentOps.length
    });
  } catch (error) {
    res.status(500).json({ message: '批次重算分數失敗', error: error.message });
  }
});

module.exports = router;