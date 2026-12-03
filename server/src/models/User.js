const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { USER_ROLES, ADMIN_ROLES } = require('../constants');

/**
 * Staff permissions within the admin panel. Every staff account has
 * role 'admin' (so the many `role: { $ne: 'admin' }` learner queries keep
 * working); `adminRole` narrows what it may do. Accounts created before the
 * field existed have no value and are treated as super admins.
 */
const ALLOWED_ADMIN_ROLES = Object.values(ADMIN_ROLES);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true },
    role: { type: String, enum: Object.values(USER_ROLES), default: USER_ROLES.STUDENT },
    adminRole: { type: String, enum: ALLOWED_ADMIN_ROLES },

    // --- profile / contact -------------------------------------------------
    phone: { type: String, default: '', trim: true },
    phone2: { type: String, default: '', trim: true },
    age: { type: Number, min: 1, max: 120 },
    city: { type: String, default: '', trim: true },
    country: { type: String, default: 'India', trim: true },
    education: { type: String, default: '', trim: true },
    headline: { type: String, default: '', trim: true },
    bio: { type: String, default: '', trim: true },
    learningObjectives: { type: String, default: '', trim: true },

    // --- professional & employment details ---------------------------------
    currentDesignation: { type: String, default: '', trim: true },
    employmentStatus: {
      type: String,
      enum: [
        'Fresher',
        'Currently Employed',
        'Unemployed',
        'Career Break',
        'Other',
        'employed',
        'unemployed',
        'break',
        'fresher',
        'other',
        '',
      ],
      default: 'Fresher',
    },
    hasCareerGap: { type: Boolean, default: false },
    careerGapDuration: { type: String, default: '', trim: true },
    careerGapReason: { type: String, default: '', trim: true },
    currentCompany: { type: String, default: '', trim: true },
    joiningDate: { type: Date, default: null },
    programJoiningDate: { type: Date, default: null },
    currentCtc: { type: String, default: '', trim: true },
    previousCompany: { type: String, default: '', trim: true },
    previousDesignation: { type: String, default: '', trim: true },

    // --- documents (Google Drive links) ------------------------------------
    resumeUrl: { type: String, default: '', trim: true },
    paymentReceiptUrl: { type: String, default: '', trim: true },
    paymentReceiptNotes: { type: String, default: '', trim: true },

    profileCompleted: { type: Boolean, default: false, index: true },
    profileCompletedAt: { type: Date },
    onboardingSubmittedAt: { type: Date },

    // --- google sheets synchronization tracking ----------------------------
    googleSheetsSyncStatus: {
      type: String,
      enum: ['pending', 'synced', 'failed'],
      default: 'pending',
      index: true,
    },
    googleSheetsSyncedAt: { type: Date, default: null },
    googleSheetsSyncError: { type: String, default: '', trim: true },
    googleSheetsRowIndex: { type: Number, default: null },
    googleSheetsTabName: { type: String, default: '', trim: true },

    // --- account state -----------------------------------------------------
    // A suspended or deleted account cannot sign in, and any token it still holds stops
    // working on the next request.
    status: { type: String, enum: ['active', 'suspended', 'deleted'], default: 'active', index: true },
    suspendedAt: { type: Date },
    suspendedReason: { type: String, default: '' },
    deletedAt: { type: Date },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    lastLoginAt: { type: Date },

    // --- course access -------------------------------------------------------
    // Full Access: every course and every study material, including courses
    // added later. Individually granted or paid courses (CourseAccess rows)
    // are kept separately, so switching this off never takes those away.
    fullAccess: { type: Boolean, default: false, index: true },
    fullAccessGrantedAt: { type: Date },
    fullAccessGrantedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // --- security ----------------------------------------------------------
    // Tokens issued before this moment are rejected, so changing or resetting
    // a password signs out every other session.
    passwordChangedAt: { type: Date },
    resetPasswordTokenHash: { type: String },
    resetPasswordExpires: { type: Date },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date },

    // --- single-device session tracking ------------------------------------
    // Holds the unique identifier of the user's active session.
    // When a login occurs on another device/browser, this is updated,
    // invalidating any previous session.
    currentSessionId: { type: String, default: null, index: true },

    // Distinguishes pre-cutoff legacy accounts from newly registered learners
    // using automated Google Sheets + category PIN activation.
    activationWorkflow: {
      type: String,
      enum: ['legacy', 'category_pin'],
      default: 'legacy',
      index: true,
    },
  },
  { timestamps: true }
);

// Hash password before saving
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  try {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    // Skipped for brand-new accounts: their first token is issued in the same
    // second, and a JWT `iat` has one-second resolution.
    if (!this.isNew) this.passwordChangedAt = new Date();
    next();
  } catch (err) {
    next(err);
  }
});

// Compare password
userSchema.methods.comparePassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

/** The effective staff role, or null for learners. */
userSchema.methods.staffRole = function staffRole() {
  if (this.role !== 'admin') return null;
  return this.adminRole || 'super_admin';
};

// Exclude password and security bookkeeping from JSON output
userSchema.set('toJSON', {
  transform(doc, ret) {
    delete ret.password;
    delete ret.__v;
    delete ret.resetPasswordTokenHash;
    delete ret.resetPasswordExpires;
    delete ret.failedLoginAttempts;
    delete ret.lockUntil;
    delete ret.passwordChangedAt;
    delete ret.currentSessionId;
    if (ret.role === 'admin') ret.adminRole = ret.adminRole || 'super_admin';
    // Map _id to id to match the expected frontend shape for 'student'
    ret.id = ret._id;
    delete ret._id;
    return ret;
  },
});

const User = mongoose.model('User', userSchema);
User.ADMIN_ROLES = ADMIN_ROLES;
User.ALLOWED_ADMIN_ROLES = ALLOWED_ADMIN_ROLES;

module.exports = User;
