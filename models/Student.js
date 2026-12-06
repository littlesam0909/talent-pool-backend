const mongoose = require('mongoose');

const AcademicHistoryItemSchema = new mongoose.Schema(
  {
    academic_year: { type: String, required: true, trim: true },
    grade_level: { type: String, default: '', trim: true },
    class_name: { type: String, required: true, uppercase: true, trim: true },
    class_no: { type: Number, required: true }
  },
  { _id: false }
);

const StudentSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true, trim: true }, // 永久學號（如 S2611001、s1314017 或 HIST_...）
    name_ch: { type: String, required: true, trim: true, index: true },
    name_en: { type: String, default: '', trim: true },
    gender: { type: String, enum: ['M', 'F', ''], default: '' },
    house: { type: String, default: '', trim: true },
    status: {
      type: String,
      enum: ['active', 'graduated', 'left', 'withdrawn'],
      default: 'active',
      index: true
    },
    status_details: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },

    academic_history: [AcademicHistoryItemSchema],

    talent_summary: {
      total_accumulated_score: { type: Number, default: 0 },
      last_updated: { type: Date, default: Date.now }
    }
  },
  { timestamps: true }
);

StudentSchema.index({
  'academic_history.academic_year': 1,
  'academic_history.class_name': 1,
  'academic_history.class_no': 1
});
StudentSchema.index({ status: 1, 'talent_summary.total_accumulated_score': -1 });

module.exports = mongoose.model('Student', StudentSchema);