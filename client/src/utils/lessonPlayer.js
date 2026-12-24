/**
 * Group an ordered list of lessons into module sections based on `folderName`.
 * Preserves first-seen module order and original lesson ordering.
 */
export function groupLessonsIntoModules(lessons = []) {
  if (!Array.isArray(lessons) || lessons.length === 0) return [];

  const groups = [];
  const byKey = new Map();

  for (const lesson of lessons) {
    const rawName = String(lesson?.folderName || '').trim();
    const title = rawName || 'Course Content';
    const key = rawName ? `name:${rawName.toLowerCase()}` : 'default';

    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        title,
        isDefault: !rawName,
        lessons: [],
        completedCount: 0,
      };
      byKey.set(key, group);
      groups.push(group);
    }

    group.lessons.push(lesson);
    if (lesson?.progress?.completed) {
      group.completedCount += 1;
    }
  }

  return groups;
}

/**
 * Determine initial playback seek position and whether to show the
 * "Resumed from MM:SS" notice. Finished lessons always start from 0:00.
 */
export function resolveInitialResumeState(progressData, lessonDuration = 0) {
  if (!progressData || progressData._loadFailed) {
    return { resumeAt: 0, resumedFromPos: null };
  }
  if (progressData.completed) {
    return { resumeAt: 0, resumedFromPos: null };
  }

  const rawPos = Math.max(0, Number(progressData.position) || 0);
  if (rawPos <= 0) {
    return { resumeAt: 0, resumedFromPos: null };
  }

  const effectiveDuration = Math.max(
    Number(progressData.duration) || 0,
    Number(lessonDuration) || 0
  );

  if (effectiveDuration > 10 && rawPos >= effectiveDuration - 5) {
    return { resumeAt: 0, resumedFromPos: null };
  }

  return {
    resumeAt: rawPos,
    resumedFromPos: Math.floor(rawPos),
  };
}
