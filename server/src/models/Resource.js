const mongoose = require('mongoose');

const resourceSchema = new mongoose.Schema(
  {
    // Optional course association: null for Global Resources, or ObjectId for course-specific
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null, index: true },
    isGlobal: { type: Boolean, default: false, index: true },
    isPlacementChecklist: { type: Boolean, default: false, index: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    // A shareable link (Google Drive "anyone with the link", a hosted PDF, slides, video, etc).
    url: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ['pdf', 'doc', 'slides', 'link', 'video'],
      default: 'pdf',
      index: true,
    },
    category: { type: String, default: 'General', trim: true, index: true },
    visibility: {
      type: String,
      enum: ['all_learners', 'enrolled_only', 'restricted', 'admin_only'],
      default: 'all_learners',
      index: true,
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

resourceSchema.index({ courseId: 1, createdAt: 1 });
resourceSchema.index({ isGlobal: 1, visibility: 1 });

resourceSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Resource', resourceSchema);
