const mongoose = require('mongoose');
const Event = require('../models/Event');
const Assignment = require('../models/Assignment');
const Submission = require('../models/Submission');
const CourseAccess = require('../models/CourseAccess');
const PlacementSlotBooking = require('../models/PlacementSlotBooking');

const PLACEMENT_WORKSHOP_SLUG = 'placement-workshop-2027';
const REQUIRED_TECH_TRACKS = ['SQL', 'Python', 'Data Science'];

const PLACEMENT_WORKSHOP_DEFINITION = {
  slug: PLACEMENT_WORKSHOP_SLUG,
  isPlacementWorkshop: true,
  requiresSlotBooking: true,
  title: 'DATA ANALYTICS & DATA SCIENCE – PLACEMENT DRIVE!',
  type: 'placement',
  mode: 'online',
  startsAt: new Date('2027-01-23T09:00:00+05:30'),
  endsAt: new Date('2027-02-28T23:59:59+05:30'),
  location: 'Online · Analytics Avenue Placement Drive',
  host: 'Analytics Avenue & HR Partners',
  summary:
    'Exciting placement opportunities across 5 industry sectors! Technologies: SQL | Python | Data Science. Prepare. Perform. Get Placed. Book Your Placement Slot Now!',
  descriptionHtml: [
    '<p><strong>Exciting placement opportunities across 5 industry sectors!</strong></p>',
    '<p>As instructed by our HR partners, ensure you are well-prepared with your allocated technologies:<br/><strong>SQL | Python | Data Science</strong></p>',
    '<p>Get ready to demonstrate your technical skills and participate in the upcoming recruitment drives across multiple industries.</p>',
    '<p>🎯 Prepare. Perform. Get Placed.<br/>📌 Book Your Placement Slot Now!</p>',
  ].join(''),
  published: true,
};

let workshopEnsured = false;

const PREP_WORKSHOP_COMMON = {
  title: 'PLACEMENT DRIVE WORKSHOP | JANUARY – MARCH 2027',
  type: 'workshop',
  mode: 'online',
  host: 'Kishor',
  location: 'Online · 2 hours, hands-on',
  showInPlacementTab: true,
  isPlacementWorkshop: false,
  requiresSlotBooking: false,
  summary:
    'Explore Upcoming Opportunities in Supply Chain, BFSI & E-commerce! Exclusive 2-hour hands-on placement preparation workshop for January–March 2027 recruitment drives.',
  descriptionHtml: [
    '<p><strong>Explore Upcoming Opportunities in Supply Chain, BFSI &amp; E-commerce!</strong></p>',
    '<p>Get ready for the upcoming recruitment drives with an exclusive 2-hour hands-on placement preparation workshop covering:</p>',
    '<ul>',
    '<li>Important technical and interview topics</li>',
    '<li>Industry-oriented resume preparation</li>',
    '<li>Application-based projects and practical interview scenarios</li>',
    '<li>Expert strategies to crack upcoming interviews</li>',
    '<li>Dedicated guidance from your allocated mentors</li>',
    '</ul>',
    '<p>Prepare strategically. Strengthen your skills. Get interview-ready for January–March 2027 recruitment opportunities!</p>',
  ].join(''),
  published: true,
};

const PLACEMENT_PREP_WORKSHOPS = [
  {
    ...PREP_WORKSHOP_COMMON,
    slug: 'placement-drive-workshop-dec-26-2026',
    startsAt: new Date('2026-12-26T18:00:00+05:30'),
    endsAt: new Date('2026-12-26T20:00:00+05:30'),
  },
  {
    ...PREP_WORKSHOP_COMMON,
    slug: 'placement-drive-workshop-dec-27-2026',
    startsAt: new Date('2026-12-27T20:00:00+05:30'),
    endsAt: new Date('2026-12-27T22:00:00+05:30'),
  },
];

/**
 * Ensures the 23 Jan 2027 – 28 Feb 2027 Placement Workshop and the Dec 26 & Dec 27 2026
 * Placement Drive Workshops exist in MongoDB.
 * Uses $setOnInsert so admin modifications are always preserved across restarts.
 */
async function ensurePlacementWorkshopEvent({ force = false } = {}) {
  if (workshopEnsured && !force) return null;
  try {
    const existing = await Event.findOne({
      $or: [{ slug: PLACEMENT_WORKSHOP_SLUG }, { isPlacementWorkshop: true }],
    }).lean();

    if (!existing) {
      await Event.findOneAndUpdate(
        { slug: PLACEMENT_WORKSHOP_SLUG },
        { $setOnInsert: PLACEMENT_WORKSHOP_DEFINITION },
        { upsert: true, new: true }
      );
    }

    for (const def of PLACEMENT_PREP_WORKSHOPS) {
      await Event.findOneAndUpdate(
        { slug: def.slug },
        { $setOnInsert: def },
        { upsert: true, new: true }
      );
    }

    workshopEnsured = true;
    return existing;
  } catch (err) {
    console.warn('[placementWorkshop] Failed ensuring placement workshop:', err.message);
    return null;
  }
}

/**
 * Resolves an Assignment into one of the three placement tracks ('SQL', 'Python', 'Data Science'),
 * or null if the task belongs to an unrelated domain (such as Power BI or Gen AI).
 */
function resolveTaskPlacementTrack(assignment) {
  const explicitDomain = String(assignment?.domain || '').trim();
  if (REQUIRED_TECH_TRACKS.includes(explicitDomain)) {
    return explicitDomain;
  }

  // Fallback only when legacy assignments have domain=''
  const combined = `${assignment?.category || ''} ${assignment?.courseId?.title || ''} ${assignment?.title || ''}`;
  if (/data\s*science/i.test(combined)) return 'Data Science';
  if (/\bsql\b/i.test(combined)) return 'SQL';
  if (/\bpython\b/i.test(combined)) return 'Python';
  return null;
}

/**
 * Pure calculator computing per-track task completion for SQL, Python, and Data Science
 * strictly from allocated Assignment documents and student Submission records.
 */
function computeTaskProgressFromRecords(assignments = [], submissions = []) {
  const latestSubmissionByAssignment = new Map();
  for (const sub of submissions) {
    if (!sub?.assignmentId) continue;
    const key = String(sub.assignmentId);
    const prev = latestSubmissionByAssignment.get(key);
    const subTs = sub.createdAt ? new Date(sub.createdAt).getTime() : 0;
    const prevTs = prev?.createdAt ? new Date(prev.createdAt).getTime() : 0;
    if (!prev || subTs >= prevTs) {
      latestSubmissionByAssignment.set(key, sub);
    }
  }

  const tracks = {
    SQL: { domain: 'SQL', completed: 0, total: 0, pendingTasks: [] },
    Python: { domain: 'Python', completed: 0, total: 0, pendingTasks: [] },
    'Data Science': { domain: 'Data Science', completed: 0, total: 0, pendingTasks: [] },
  };

  for (const assignment of assignments) {
    const trackKey = resolveTaskPlacementTrack(assignment);
    if (!trackKey || !tracks[trackKey]) continue;

    const bucket = tracks[trackKey];
    bucket.total += 1;

    const latestSub = latestSubmissionByAssignment.get(String(assignment._id || assignment.id));
    const isSubmitted = Boolean(latestSub && latestSub.status !== 'needs_revision');
    if (isSubmitted) {
      bucket.completed += 1;
    } else {
      bucket.pendingTasks.push({
        id: String(assignment._id || assignment.id),
        title: assignment.title || 'Untitled task',
        dueDate: assignment.dueDate || null,
        status: latestSub?.status === 'needs_revision' ? 'needs_revision' : 'pending',
      });
    }
  }

  const totalAllocated = tracks.SQL.total + tracks.Python.total + tracks['Data Science'].total;
  const totalCompleted = tracks.SQL.completed + tracks.Python.completed + tracks['Data Science'].completed;
  const totalPending = totalAllocated - totalCompleted;
  const hasAllocatedTasks = totalAllocated > 0;
  const allTasksSubmitted = hasAllocatedTasks && totalPending === 0;

  let eligibilityStatus = 'eligible';
  if (!hasAllocatedTasks) {
    eligibilityStatus = 'no_tasks_allocated';
  } else if (totalPending > 0) {
    eligibilityStatus = 'tasks_pending';
  }

  return {
    tracks,
    totalAllocated,
    totalCompleted,
    totalPending,
    hasAllocatedTasks,
    allTasksSubmitted,
    eligibilityStatus,
  };
}

/**
 * Fetches live allocated tasks (`Assignment`) and student submissions (`Submission`)
 * matching the exact authorization logic of `assignmentController.listForLearner`.
 */
async function evaluatePlacementTaskProgress(studentId) {
  if (!studentId || !mongoose.Types.ObjectId.isValid(String(studentId))) {
    return computeTaskProgressFromRecords([], []);
  }

  const [priorSubmissions, suspendedAccesses] = await Promise.all([
    Submission.find({ studentId, assignmentId: { $ne: null } }).select('assignmentId').lean(),
    CourseAccess.find({ studentId, suspended: true }).select('courseId').lean(),
  ]);

  const submittedAssignmentIds = priorSubmissions
    .map((s) => s.assignmentId)
    .filter((id) => Boolean(id) && mongoose.Types.ObjectId.isValid(id));

  const filter = {
    published: true,
    $or: [
      { assignedStudentIds: studentId },
      ...(submittedAssignmentIds.length > 0 ? [{ _id: { $in: submittedAssignmentIds } }] : []),
    ],
  };

  const suspendedCourseIds = suspendedAccesses.map((a) => a.courseId).filter(Boolean);
  if (suspendedCourseIds.length > 0) {
    filter.courseId = { $nin: suspendedCourseIds };
  }

  const assignments = await Assignment.find(filter)
    .populate('courseId', 'title')
    .select('_id title domain category dueDate courseId')
    .sort({ dueDate: 1, createdAt: -1 })
    .lean();

  const submissions = assignments.length
    ? await Submission.find({
        studentId,
        assignmentId: { $in: assignments.map((a) => a._id) },
      })
        .select('assignmentId status createdAt')
        .lean()
    : [];

  return computeTaskProgressFromRecords(assignments, submissions);
}

/**
 * Returns a Set of confirmed slot-booked Event IDs for a student across the given events.
 */
async function getBookedEventIdSetForUser(studentId, eventIds = []) {
  if (!studentId || !eventIds.length) return new Set();
  const bookings = await PlacementSlotBooking.find({
    studentId,
    eventId: { $in: eventIds },
    status: 'confirmed',
  })
    .select('eventId')
    .lean();
  return new Set(bookings.map((b) => String(b.eventId)));
}

async function getWorkshopSlotStatus(eventId, studentId) {
  const [booking, taskProgress] = await Promise.all([
    PlacementSlotBooking.findOne({ eventId, studentId, status: 'confirmed' }).lean(),
    evaluatePlacementTaskProgress(studentId),
  ]);

  return {
    eventId: String(eventId),
    booked: Boolean(booking),
    bookedAt: booking?.bookedAt || null,
    taskProgress,
  };
}

async function bookWorkshopSlot(eventId, studentId) {
  const taskProgress = await evaluatePlacementTaskProgress(studentId);
  if (!taskProgress.hasAllocatedTasks) {
    const err = new Error('No tasks have been allocated yet. Contact your mentor.');
    err.status = 403;
    err.code = 'NO_TASKS_ALLOCATED';
    err.taskProgress = taskProgress;
    throw err;
  }
  if (!taskProgress.allTasksSubmitted) {
    const err = new Error(
      'Complete and submit all allocated SQL, Python, and Data Science tasks in the LMS Tasks Section before booking your slot.'
    );
    err.status = 403;
    err.code = 'TASKS_PENDING';
    err.taskProgress = taskProgress;
    throw err;
  }

  const booking = await PlacementSlotBooking.findOneAndUpdate(
    { eventId, studentId },
    {
      $set: {
        status: 'confirmed',
        bookedAt: new Date(),
        taskSnapshot: {
          sql: {
            completed: taskProgress.tracks.SQL.completed,
            total: taskProgress.tracks.SQL.total,
          },
          python: {
            completed: taskProgress.tracks.Python.completed,
            total: taskProgress.tracks.Python.total,
          },
          dataScience: {
            completed: taskProgress.tracks['Data Science'].completed,
            total: taskProgress.tracks['Data Science'].total,
          },
        },
      },
    },
    { upsert: true, new: true }
  ).lean();

  return {
    eventId: String(eventId),
    booked: true,
    bookedAt: booking.bookedAt,
    taskProgress,
  };
}

module.exports = {
  PLACEMENT_WORKSHOP_SLUG,
  REQUIRED_TECH_TRACKS,
  PLACEMENT_WORKSHOP_DEFINITION,
  PLACEMENT_PREP_WORKSHOPS,
  ensurePlacementWorkshopEvent,
  resolveTaskPlacementTrack,
  computeTaskProgressFromRecords,
  evaluatePlacementTaskProgress,
  getBookedEventIdSetForUser,
  getWorkshopSlotStatus,
  bookWorkshopSlot,
};
