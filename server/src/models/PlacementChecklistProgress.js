const mongoose = require('mongoose');

/**
 * Tracks a learner's personal completion state for Placement Checklist items
 * synced from the admin-configured spreadsheet.
 */
const placementChecklistProgressSchema = new mongoose.Schema(
  {
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    resourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Resource',
      required: true,
      index: true,
    },
    completedKeys: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
);

placementChecklistProgressSchema.index({ studentId: 1, resourceId: 1 }, { unique: true });

module.exports = mongoose.model('PlacementChecklistProgress', placementChecklistProgressSchema);
