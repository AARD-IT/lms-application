require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { connectDB } = require('../config/db');
const Resource = require('../models/Resource');
const ResourceAccess = require('../models/ResourceAccess');

/**
 * Exports a timestamped JSON backup of the `resources` and `resourceaccesses`
 * collections without modifying or deleting any records.
 */
async function main() {
  await connectDB();

  const [resources, resourceAccesses] = await Promise.all([
    Resource.find().lean(),
    ResourceAccess.find().lean(),
  ]);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.resolve(__dirname, '..', '..', 'backups');
  fs.mkdirSync(backupDir, { recursive: true });

  const filePath = path.join(backupDir, `resources-and-access-${stamp}.json`);
  const payload = {
    createdAt: new Date().toISOString(),
    counts: {
      resources: resources.length,
      resourceAccesses: resourceAccesses.length,
    },
    collections: {
      resources,
      resourceAccesses,
    },
  };

  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
  console.log(
    `[backup] Saved ${resources.length} Resource doc(s) and ${resourceAccesses.length} ResourceAccess doc(s) to ${filePath}`
  );
  process.exit(0);
}

main().catch((err) => {
  console.error('[backup] Failed:', err);
  process.exit(1);
});
