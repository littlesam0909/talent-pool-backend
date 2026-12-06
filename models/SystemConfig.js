const mongoose = require('mongoose');

const SystemConfigSchema = new mongoose.Schema(
  {
    config_key: { type: String, required: true, unique: true, default: 'default' },
    default_academic_year: { type: String, default: '2026-2027', trim: true },
    scope_scores: { type: Map, of: Number, default: {} },
    award_scores: { type: Map, of: Number, default: {} },
    performance_scores: { type: Map, of: Number, default: {} },
    group_names: { type: [String], default: [] },
    updated_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('SystemConfig', SystemConfigSchema);