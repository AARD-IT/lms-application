const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const Resource = require('../models/Resource');
const driveService = require('../services/googleDriveService');

async function seedFolderHierarchy(resource, maxDepth = 4) {
  if (!resource.driveFolderId || !driveService.isConfigured()) return 0;

  let syncedCount = 0;
  const queue = [{ driveId: resource.driveFolderId, parentUuid: resource.uuid, depth: 0 }];
  const visited = new Set([resource.driveFolderId]);

  while (queue.length > 0) {
    const { driveId, parentUuid, depth } = queue.shift();
    if (depth >= maxDepth) continue;

    let meta;
    try {
      meta = await driveService.getDriveItemMetadata(driveId);
    } catch {
      continue;
    }
    if (meta?.mimeType !== 'application/vnd.google-apps.folder') continue;

    let children = [];
    try {
      children = await driveService.listDriveFolderItems(driveId);
    } catch {
      continue;
    }

    const syncedNodes = await Resource.syncFolderNodes(resource._id, parentUuid, children);
    syncedCount += syncedNodes.length;

    for (const node of syncedNodes) {
      if (node.isFolder && !visited.has(node.driveId)) {
        visited.add(node.driveId);
        queue.push({ driveId: node.driveId, parentUuid: node.uuid, depth: depth + 1 });
      }
    }
  }

  return syncedCount;
}

async function main() {
  await connectDB();
  const rootUpdated = await Resource.ensureResourceUuids();
  const resources = await Resource.find({ isActive: { $ne: false } });
  let totalNodes = 0;
  for (const res of resources) {
    totalNodes += await seedFolderHierarchy(res, 4);
  }
  console.log(
    `[migration] Resource UUID backfill complete. Updated roots: ${rootUpdated}, synced folder/file nodes: ${totalNodes}.`
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('[migration] Failed:', err);
  process.exit(1);
});
