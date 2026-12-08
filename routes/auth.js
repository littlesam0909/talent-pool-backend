const express = require('express');
const rateLimit = require('express-rate-limit');
const Teacher = require('../models/Teacher');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// 防暴力破解：同一個 IP 在 15 分鐘內最多嘗試登入失敗 5 次（成功登入不計入額度）
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  message: { success: false, message: '登入嘗試次數過多，請 15 分鐘後再試' },
  standardHeaders: true,
  legacyHeaders: false
});

// 防已解鎖裝置遭暴力猜測舊密碼：同一 IP 15 分鐘內最多允許 5 次密碼驗證失敗
const passwordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  message: { success: false, message: '密碼驗證失敗次數過多，請 15 分鐘後再試' },
  standardHeaders: true,
  legacyHeaders: false
});

// 1. 老師登入：POST /api/auth/login
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ success: false, message: '請輸入電郵與密碼' });
    }

    // 明確選取平時隱藏的 password 欄位
    const teacher = await Teacher.findOne({ email: String(email).toLowerCase().trim() }).select('+password');
    if (!teacher || !teacher.is_active) {
      return res.status(401).json({ success: false, message: '電郵或密碼錯誤，或帳號已停用' });
    }

    const isMatch = await teacher.comparePassword(String(password));
    if (!isMatch) {
      return res.status(401).json({ success: false, message: '電郵或密碼錯誤' });
    }

    // 更新最後登入時間
    await Teacher.updateOne({ _id: teacher._id }, { $set: { last_login: new Date() } });

    // 重新生成 Session ID 防止 Session Fixation 攻擊
    req.session.regenerate((err) => {
      if (err) {
        return res.status(500).json({ success: false, message: '建立連線階段失敗' });
      }
      req.session.teacherId = teacher._id.toString();
      req.session.role = teacher.role;
      req.session.name = teacher.name;

      res.json({
        success: true,
        teacher: {
          id: teacher._id,
          name: teacher.name,
          email: teacher.email,
          department: teacher.department,
          role: teacher.role
        }
      });
    });
  } catch (error) {
    console.error('Login Error:', error);
    res.status(500).json({ success: false, message: '伺服器內部錯誤' });
  }
});

// 2. 老師登出：POST /api/auth/logout
router.post('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ success: false, message: '登出失敗' });
    }
    // 帶上與建立 Session 一致的 Cookie 屬性（Express 5 / HTTPS 瀏覽器相容）
    res.clearCookie('tp.sid', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/'
    });
    res.json({ success: true, message: '已成功登出' });
  });
});

// 3. 取得目前登入狀態：GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
  try {
    const teacher = await Teacher.findById(req.session.teacherId);
    if (!teacher || !teacher.is_active) {
      return res.status(401).json({ success: false, message: '帳號無效或已停用' });
    }
    res.json({
      success: true,
      teacher: {
        id: teacher._id,
        name: teacher.name,
        email: teacher.email,
        department: teacher.department,
        role: teacher.role
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: '伺服器內部錯誤' });
  }
});

// 輔助函式：修改密碼後清除同一位老師在「其他裝置／瀏覽器」的舊 Session，保留目前連線
const revokeOtherSessions = (req, teacherId) => {
  return new Promise((resolve) => {
    const store = req.sessionStore;
    if (!store || typeof store.all !== 'function') {
      return resolve(0);
    }

    store.all((err, sessions) => {
      if (err || !Array.isArray(sessions)) {
        return resolve(0);
      }

      const otherSessions = sessions.filter((sess) => {
        const sid = sess?.id || sess?.sid;
        return (
          sess &&
          String(sess.teacherId) === String(teacherId) &&
          sid &&
          String(sid) !== String(req.sessionID)
        );
      });

      if (otherSessions.length === 0) {
        return resolve(0);
      }

      let revoked = 0;
      let pending = otherSessions.length;

      otherSessions.forEach((sess) => {
        const sid = sess.id || sess.sid;
        store.destroy(sid, (destroyErr) => {
          if (!destroyErr) revoked += 1;
          pending -= 1;
          if (pending === 0) resolve(revoked);
        });
      });
    });
  });
};

// 4. 教師自主修改密碼：PATCH /api/auth/password（需驗證舊密碼 + 速率限制保護）
router.patch('/password', requireAuth, passwordLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const currentPassword = body.currentPassword ?? body.oldPassword ?? body.current_password;
    const newPassword = body.newPassword ?? body.new_password;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: '請同時輸入目前密碼（currentPassword）與新密碼（newPassword）'
      });
    }

    if (String(newPassword).length < 8) {
      return res.status(400).json({
        success: false,
        message: '新密碼長度至少需要 8 個字元'
      });
    }

    if (String(currentPassword) === String(newPassword)) {
      return res.status(400).json({
        success: false,
        message: '新密碼不可與目前密碼相同'
      });
    }

    const teacher = await Teacher.findById(req.session.teacherId).select('+password');
    if (!teacher || !teacher.is_active) {
      return res.status(401).json({
        success: false,
        message: '帳號無效或已停用'
      });
    }

    const isMatch = await teacher.comparePassword(String(currentPassword));
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: '目前密碼不正確'
      });
    }

    // 使用 .save() 觸發 Teacher 模型的 bcrypt 12 輪密碼雜湊鉤子
    teacher.password = String(newPassword);
    await teacher.save();

    const revokedOtherSessions = await revokeOtherSessions(req, teacher._id);

    res.json({
      success: true,
      message: '密碼修改成功',
      revokedOtherSessions
    });
  } catch (error) {
    console.error('Change Password Error:', error);
    res.status(500).json({ success: false, message: '修改密碼失敗' });
  }
});

module.exports = router;