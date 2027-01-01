/**
 * Audits database resource counts per course, comparing any legacy manual
 * `course.studyMaterialCount` override against the live MongoDB Resource counts
 * (topic study materials, General Materials, Mentor Live Session Contents, inactive/admin-only).
 *
 * Run from server/:
 *   node src/scripts/auditCourseResources.js
 */
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const Course = require('../models/Course');
const Resource = require('../models/Resource');
const { isMentorLiveSessionTitle } = require('../utils/fileFormats');

async function main() {
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set in server/.env');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGODB_URI);
  const courses = await Course.find().sort({ createdAt: 1 }).lean();

  for (const course of courses) {
    const allResources = await Resource.find({
      courseId: course._id,
      isGlobal: { $ne: true },
      isPlacementChecklist: { $ne: true },
    })
      .sort({ topicOrder: 1, itemOrder: 1, createdAt: 1 })
      .lean();

    const activeVisible = allResources.filter(
      (r) => r.isActive !== false && r.visibility !== 'admin_only'
    );
    const topicMaterials = activeVisible.filter(
      (r) =>
        (r.topicId || r.topicTitle) &&
        !r.isMentorLiveSession &&
        !isMentorLiveSessionTitle(r.topicTitle)
    );
    const generalMaterials = activeVisible.filter((r) => !r.topicId && !r.topicTitle);
    const mentorLive = activeVisible.filter(
      (r) => r.isMentorLiveSession || isMentorLiveSessionTitle(r.topicTitle)
    );
    const excluded = allResources.filter(
      (r) => r.isActive === false || r.visibility === 'admin_only'
    );

    console.log('\n============================================================');
    console.log(`Course: ${course.title} (${course._id})`);
    console.log(`Legacy manual course.studyMaterialCount: ${course.studyMaterialCount ?? 'null'}`);
    console.log(`DB Combined Active Total: ${activeVisible.length}`);
    console.log(`  - Topic Study Materials: ${topicMaterials.length}`);
    console.log(`  - General Materials (no topic): ${generalMaterials.length}`);
    console.log(`  - Mentor Live Session Contents: ${mentorLive.length}`);
    console.log(`  - Excluded (inactive / admin_only): ${excluded.length}`);

    activeVisible.forEach((r, idx) => {
      const folder = r.topicTitle || 'General Materials';
      console.log(
        `    ${idx + 1}. [${folder}] ${r.title} | ext=${r.fileExtension || 'NONE'} | mime=${r.mimeType || 'NONE'} | storage=${r.storageType || 'drive'} | visibility=${r.visibility}`
      );
    });
  }

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
