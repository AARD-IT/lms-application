const MENTOR_LIVE_ORDER = -100;
const MENTOR_LIVE_TITLE = 'Mentor Live Session Contents';

function isMentorLive(title) {
  return String(title || '').trim().toLowerCase() === MENTOR_LIVE_TITLE.toLowerCase();
}

/**
 * Groups a course's learner-visible resources into ordered topic folders
 * using `topicId` and `topicTitle`, placing untopicked items into
 * "General Materials".
 *
 * Pinned folders (e.g. "Mentor Live Session Contents" in Data Science and Machine Learning)
 * stay visible above other topics even when empty (0 files) while unfiltered.
 */
export function groupCourseResourcesByTopic(resources = [], pinnedFolders = [], { includeEmptyPinned = true } = {}) {
  const folderMap = new Map();

  // Seed pinned folders first so they remain present even with 0 files
  if (includeEmptyPinned && Array.isArray(pinnedFolders)) {
    for (let i = 0; i < pinnedFolders.length; i++) {
      const pf = pinnedFolders[i];
      if (!pf?.topicTitle) continue;
      const rawId = String(pf.topicId || '').trim();
      const rawTitle = String(pf.topicTitle).trim();
      const key = rawId ? `id:${rawId}` : `title:${rawTitle.toLowerCase()}`;
      if (!folderMap.has(key)) {
        folderMap.set(key, {
          topicKey: key,
          topicId: rawId,
          topicTitle: rawTitle,
          topicOrder: Number.isFinite(Number(pf.topicOrder))
            ? Number(pf.topicOrder)
            : isMentorLive(rawTitle)
            ? MENTOR_LIVE_ORDER
            : -50 + i,
          isMentorLiveSession: Boolean(pf.isMentorLiveSession || isMentorLive(rawTitle)),
          isPinned: true,
          firstSeen: -100 + i,
          notes: [],
          materials: [],
        });
      }
    }
  }

  for (let i = 0; i < resources.length; i++) {
    const res = resources[i];
    if (!res) continue;

    const rawTopicId = String(res.topicId || '').trim();
    const rawTopicTitle = String(res.topicTitle || '').trim();
    const hasTopic = Boolean(rawTopicId || rawTopicTitle);
    const mentorLive = Boolean(res.isMentorLiveSession || isMentorLive(rawTopicTitle));

    // Merge Mentor Live Session items into the pinned Mentor Live Session folder if present
    let key;
    if (mentorLive) {
      const existingPinned = Array.from(folderMap.values()).find(
        (f) => f.isMentorLiveSession || isMentorLive(f.topicTitle)
      );
      key = existingPinned
        ? existingPinned.topicKey
        : rawTopicId
        ? `id:${rawTopicId}`
        : `title:${MENTOR_LIVE_TITLE.toLowerCase()}`;
    } else {
      key = hasTopic
        ? rawTopicId
          ? `id:${rawTopicId}`
          : `title:${rawTopicTitle.toLowerCase()}`
        : '__general_materials__';
    }

    const title = mentorLive
      ? MENTOR_LIVE_TITLE
      : hasTopic
      ? rawTopicTitle || 'General Materials'
      : 'General Materials';

    const order = mentorLive
      ? MENTOR_LIVE_ORDER
      : hasTopic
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
        isMentorLiveSession: mentorLive,
        isPinned: false,
        firstSeen: i,
        notes: [],
        materials: [],
      });
    }

    const folder = folderMap.get(key);
    if (
      hasTopic &&
      !mentorLive &&
      Number.isFinite(Number(res.topicOrder)) &&
      Number(res.topicOrder) < folder.topicOrder
    ) {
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
    .filter((folder) => folder.totalCount > 0 || (includeEmptyPinned && folder.isPinned))
    .sort((a, b) => {
      if (a.isMentorLiveSession !== b.isMentorLiveSession) {
        return a.isMentorLiveSession ? -1 : 1;
      }
      return a.topicOrder - b.topicOrder || a.firstSeen - b.firstSeen;
    });
}
