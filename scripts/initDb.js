const mongoose = require('mongoose');
require('dotenv').config();

const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const ActivityRecord = require('../models/ActivityRecord');
const SystemConfig = require('../models/SystemConfig');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/talent_pool';

async function initDatabase() {
  try {
    console.log('正在連線至 MongoDB...');
    await mongoose.connect(MONGO_URI);
    console.log('✅ MongoDB 連線成功！');

    console.log('正在建立與同步集合索引...');
    await Promise.all([
      Teacher.syncIndexes(),
      Student.syncIndexes(),
      ActivityRecord.syncIndexes(),
      SystemConfig.syncIndexes()
    ]);
    console.log('✅ 集合與索引建立完成！');

    // 建立預設系統組態與計分規則（使用 $setOnInsert 避免覆蓋管理員日後自訂權重）
    await SystemConfig.findOneAndUpdate(
      { config_key: 'default' },
      {
        $setOnInsert: {
          default_academic_year: '2026-2027',
          scope_scores: { '國際性': 3, '全港性': 2, '地區性': 1, '校內': 1 },
          award_scores: {
            '第一名/冠軍/金獎': 4,
            '第二名/亞軍/銀獎': 3,
            '第三名/季軍/銅獎': 2,
            '其他': 1,
            '沒有': 0
          },
          performance_scores: { '1': 1, '2': 2, '3': 3 },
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
        }
      },
      { upsert: true, new: true }
    );
    console.log('✅ 系統預設組態與計分規則已確認就緒！');

    console.log('🎉 資料庫模型與預設組態設定完成！');
    process.exit(0);
  } catch (error) {
    console.error('❌ 初始化失敗:', error);
    process.exit(1);
  }
}

initDatabase();