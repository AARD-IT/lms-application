require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const Lesson = require('../models/Lesson');

/**
 * Optional safe backfill for legacy Lesson documents where `studyMaterialCount`
 * has not been set yet (`$exists: false`). Leaves explicit numbers (including 0) untouched.
 */
async function main() {
  await connectDB();
  const result = await Lesson.updateMany(
    { studyMaterialCount: { $exists: false } },
    { $set: { studyMaterialCount: null } }
  );
  console.log('[backfillLessonMaterialCounts] Matched:', result.matchedCount, 'Modified:', result.modifiedCount);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('[backfillLessonMaterialCounts] Error:', err);
  process.exit(1);
});
