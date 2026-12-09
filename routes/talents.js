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
// 9C. 修改單筆紀錄（含 Redis 軟鎖檢查 + 3-Way 欄位自動合併 + 原子樂觀鎖 + 鎖定學生身分）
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

    const scoringFieldChanged =
      nextRecordType !== existing.record_type ||
      nextScale !== existing.scale ||
      nextAward !== existing.award ||
      nextEval !== existing.teacher_evaluation_score;

    // 僅當計分相關欄位（類別、規模、獎項、老師評分）實際變動時才重新計算分數，保護歷史紀錄原分數
    if (scoringFieldChanged) {
      updates.total_score = await computeRecordScore({
        scale: nextScale,
        award: nextRecordType === 'volunteer' ? '沒有' : nextAward,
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