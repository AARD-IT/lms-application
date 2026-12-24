/**
 * Groups a course's learner-visible resources into ordered topic folders
 * using `topicId` and `topicTitle`, placing untopicked items into
 * "General Materials" and hiding empty folders and empty groups.
 */
export function groupCourseResourcesByTopic(resources = []) {
  const folderMap = new Map();

  for (let i = 0; i < resources.length; i++) {
    const res = resources[i];
    if (!res) continue;

    const rawTopicId = String(res.topicId || '').trim();
    const rawTopicTitle = String(res.topicTitle || '').trim();
    const hasTopic = Boolean(rawTopicId || rawTopicTitle);

    const key = hasTopic
      ? rawTopicId
        ? `id:${rawTopicId}`
        : `title:${rawTopicTitle.toLowerCase()}`
      : '__general_materials__';

    const title = hasTopic ? rawTopicTitle || 'General Materials' : 'General Materials';
    const order = hasTopic
      ? Number.isFinite(Number(res.topicOrder))
        ? Number(res.topicOrder)
        : 0
      : Number.MAX_SAFE_INTEGER;

    if (!folderMap.has(key)) {
      folderMap.set(key, {
        topicKey: key,
        topicId: rawTopicId,
        topicTitle: title,
        topicOrder: order,
        firstSeen: i,
        notes: [],
        materials: [],
      });
    }

    const folder = folderMap.get(key);
    if (hasTopic && Number.isFinite(Number(res.topicOrder)) && Number(res.topicOrder) < folder.topicOrder) {
      folder.topicOrder = Number(res.topicOrder);
    }

    if (res.resourceGroup === 'notes') {
      folder.notes.push(res);
    } else {
      folder.materials.push(res);
    }
  }

  return Array.from(folderMap.values())
    .map((folder) => {
      const sortItems = (a, b) =>
        Number(a.itemOrder || 0) - Number(b.itemOrder || 0) ||
        new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();

      const notes = [...folder.notes].sort(sortItems);
      const materials = [...folder.materials].sort(sortItems);
      return {
        ...folder,
        notes,
        materials,
        totalCount: notes.length + materials.length,
      };
    })
    .filter((folder) => folder.totalCount > 0)
    .sort((a, b) => a.topicOrder - b.topicOrder || a.firstSeen - b.firstSeen);
}
