// =========================================================================
// 2. 更新系統設定（僅限管理員 admin：計分權重、預設學年、學校活動團體清單，含原子樂觀鎖）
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