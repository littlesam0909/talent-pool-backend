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