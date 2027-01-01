require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const { applyCourseCatalogUpdates } = require('../services/courseCatalogMigrationService');

async function main() {
  await connectDB();
  const result = await applyCourseCatalogUpdates();
  console.log('[updateCourseCatalogContent] Updated courses:', result.updated.length);
  for (const item of result.updated) {
    console.log(`  - "${item.previousTitle}" -> "${item.title}" (${item.id})`);
  }
  if (result.unmatchedSpecs.length > 0) {
    console.log('[updateCourseCatalogContent] Unmatched course specs:', result.unmatchedSpecs.join(', '));
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('[updateCourseCatalogContent] Failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
