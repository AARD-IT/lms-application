/**
 * Repairs existing uploaded Resource + StoredFile records (and optionally Google Drive
 * files missing extensions or stored as application/octet-stream) using magic-byte sniffing.
 *
 * Run from server/:
 *   node src/scripts/repairUploadedResources.js             # repair uploads
 *   node src/scripts/repairUploadedResources.js --drive     # also inspect Drive items
 *   node src/scripts/repairUploadedResources.js --dry-run   # preview changes only
 */
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { repairExistingResourceMetadata } = require('../controllers/adminResourceFileController');

async function main() {
  const args = process.argv.slice(2);
  const inspectDrive = args.includes('--drive');
  const dryRun = args.includes('--dry-run');

  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set in server/.env');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Running resource metadata repair (inspectDrive=${inspectDrive}, dryRun=${dryRun})...`);

  const report = await repairExistingResourceMetadata({ inspectDrive, dryRun });
  console.log(JSON.stringify(report, null, 2));

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
