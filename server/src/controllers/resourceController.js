const mongoose = require('mongoose');
const Course = require('../models/Course');
const Lesson = require('../models/Lesson');
const DeviceActivation = require('../models/DeviceActivation');
const Resource = require('../models/Resource');
const ResourceAccess = require('../models/ResourceAccess');
const { courseAccessFor, grantedCourseIds } = require('../services/enrolmentService');

/**
 * Study materials (PDFs, slides, documents, links).
 * Strictly course-specific: students ONLY see and access resources belonging
 * to the courses for which they have valid course access (verified Razorpay payment,
 * manual Admin course authorization, or Full Access).
 */

/** GET /api/courses/:courseId/resources — strictly course-authorized. */
async function listResourcesForCourse(req, res, next) {
  try {
    const { courseId } = req.params;
    if (!mongoose.isValidObjectId(courseId)) {
      return res.status(404).json({ error: 'Course not found' });
    }

    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ error: 'Course not found' });
    }

    const access = await courseAccessFor(req.user, courseId);
    if (!access.allowed) {
      return res.status(403).json({
        error:
          access.reason === 'expired'
            ? 'Your access to this course has expired'
            : access.reason === 'suspended'
            ? 'Your access to this course is suspended'
            : 'You do not have access to this course resources',
        code: 'COURSE_ACCESS_REQUIRED',
      });
    }

    const resources = await Resource.find({ courseId }).sort({ createdAt: 1 });
    res.json(resources);
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/resources/:id
 * Direct resource access authorization: verifies student has valid course access
 * for this specific resource before returning details. Prevents ID manipulation bypass.
 */
async function getResourceById(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ error: 'Resource not found' });
    }

    const resource = await Resource.findById(id).populate('courseId', 'title slug published');
    if (!resource) {
      return res.status(404).json({ error: 'Resource not found' });
    }

    const isStaff = req.user.role === 'admin';
    if (isStaff) {
      return res.json(resource);
    }

    // Platform-wide Placement Preparation Checklist: accessible to all authenticated learners
    if (
      resource.isPlacementChecklist ||
      resource.category === 'Placement Preparation Checklist' ||
      /Placement Preparation Checklist/i.test(resource.title || '')
    ) {
      return res.json(resource);
    }

    // Global resource authorization
    if (resource.isGlobal || !resource.courseId) {
      if (resource.visibility === 'admin_only') {
        return res.status(403).json({
          error: 'This resource is restricted to administrators.',
          code: 'ADMIN_ACCESS_REQUIRED',
        });
      }
      if (resource.visibility === 'enrolled_only') {
        const authorizedIds = await grantedCourseIds(req.user._id);
        const hasActiveCourse = Boolean(req.user.fullAccess || authorizedIds.length > 0);
        if (!hasActiveCourse) {
          return res.status(403).json({
            error: 'Enrollment in at least one course is required to access this resource.',
            code: 'ENROLLMENT_REQUIRED',
          });
        }
      } else if (resource.visibility === 'restricted' && !req.user.fullAccess) {
        return res.status(403).json({
          error: 'Special authorization required to open this global resource.',
          code: 'RESTRICTED_RESOURCE',
        });
      }
      return res.json(resource);
    }

    // Course-specific resource authorization
    const courseId = resource.courseId?._id || resource.courseId;
    const access = await courseAccessFor(req.user, courseId);
    if (!access.allowed) {
      return res.status(403).json({
        error:
          access.reason === 'suspended'
            ? 'Your access to this course is suspended'
            : access.reason === 'expired'
            ? 'Your access to this course has expired'
            : 'You do not have access to this course resource.',
        code: 'COURSE_ACCESS_REQUIRED',
      });
    }

    res.json(resource);
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/resources/mine — all published courses and platform-wide placement checklist.
 * Displays all published LMS courses dynamically.
 * Access control is strictly enforced on the backend:
 * - Authorized courses provide full resource data (including protected URLs).
 * - Unauthorized courses return safe preview metadata (title, description, type, count)
 *   while completely omitting protected URLs, along with an enrollment/payment CTA.
 * - Dedicated Placement Preparation Checklist is accessible to all authenticated learners.
 */
async function listMine(req, res, next) {
  try {
    const user = req.user;
    const isStaff = user.role === 'admin';
    const hasFullAccess = Boolean(user.fullAccess);

    // 1. Fetch Platform-wide Placement Preparation Checklist
    let placementChecklist = await Resource.findOne({
      $or: [
        { isPlacementChecklist: true },
        { category: 'Placement Preparation Checklist' },
        { title: /Placement Preparation Checklist/i },
      ],
    }).sort({ updatedAt: -1 });

    if (!placementChecklist) {
      try {
        placementChecklist = await Resource.create({
          title: 'Placement Preparation Checklist',
          description:
            'Get job-ready with a structured placement preparation checklist covering resume preparation, technical skills, interview practice, portfolio building, communication skills and career readiness.',
          url: 'https://drive.google.com/file/d/1PlacementPreparationChecklistGuide/view?usp=sharing',
          type: 'link',
          category: 'Placement Preparation Checklist',
          visibility: 'all_learners',
          isGlobal: true,
          isPlacementChecklist: true,
        });
      } catch (_e) {
        // Fallback if concurrent insert
        placementChecklist = await Resource.findOne({
          $or: [
            { isPlacementChecklist: true },
            { category: 'Placement Preparation Checklist' },
            { title: /Placement Preparation Checklist/i },
          ],
        });
      }
    }

    let placementChecklistData = null;
    if (placementChecklist) {
      placementChecklistData = {
        _id: placementChecklist._id,
        id: placementChecklist._id,
        title: placementChecklist.title,
        description: placementChecklist.description,
        url: placementChecklist.url, // Accessible to all authenticated learners
        type: placementChecklist.type,
        category: placementChecklist.category,
        isPlacementChecklist: true,
        updatedAt: placementChecklist.updatedAt,
      };
    }

    // 2. Fetch all published courses (or all courses for staff)
    const courseFilter = isStaff ? {} : { published: { $ne: false } };
    const courses = await Course.find(courseFilter)
      .select('title slug description thumbnail accent category price level hours lessons published')
      .sort({ createdAt: 1 });

    // Fetch resources and actual lesson counts belonging to these published courses
    const courseIds = courses.map((c) => c._id);
    const [resources, lessonCounts] = await Promise.all([
      Resource.find({
        courseId: { $in: courseIds },
        isGlobal: { $ne: true },
        isPlacementChecklist: { $ne: true },
      }).sort({ createdAt: 1 }),
      Lesson.aggregate([
        { $match: { courseId: { $in: courseIds } } },
        { $group: { _id: '$courseId', count: { $sum: 1 } } },
      ]),
    ]);

    const lessonCountByCourse = new Map(
      lessonCounts.map((item) => [String(item._id), item.count])
    );

    const byCourse = new Map();
    for (const resource of resources) {
      const key = String(resource.courseId);
      if (!byCourse.has(key)) byCourse.set(key, []);
      byCourse.get(key).push(resource);
    }

    // Build course-resource groups
    const courseGroups = await Promise.all(
      courses.map(async (course) => {
        const key = String(course._id);
        const courseResources = byCourse.get(key) || [];

        // Dynamic centralized access check: supports manual admin grant, razorpay payment,
        // PIN/package activation, fullAccess, or staff
        const accessCheck = await courseAccessFor(user, course._id);
        const isAuthorized = Boolean(accessCheck.allowed);

        let restriction = null;
        if (!isAuthorized) {
          restriction = {
            reason: 'course_unauthorized',
            message: 'Complete the course enrollment and payment to unlock the study materials.',
            ctaType: 'enroll_now',
            ctaLabel: 'Enroll Now',
            ctaLink: `/courses/${course.slug || course._id}`,
          };
        }

        // Strict Backend Security:
        // For authorized courses: provide full resource records including protected URL
        // For unauthorized courses: return safe preview metadata, strictly omitting URL
        const safeResources = isAuthorized
          ? courseResources
          : courseResources.map((r) => ({
              _id: r._id,
              id: r._id,
              courseId: r.courseId,
              title: r.title,
              description: r.description || '',
              type: r.type,
              category: r.category || 'General',
              restricted: true,
              createdAt: r.createdAt,
            }));

        return {
          course: {
            _id: course._id,
            id: course._id,
            title: course.title,
            slug: course.slug,
            description: course.description || '',
            thumbnail: course.thumbnail,
            accent: course.accent,
            category: course.category,
            price: course.price,
            level: course.level || 'All Levels',
            hours: course.hours || 0,
            lessonCount:
              lessonCountByCourse.get(key) ??
              (Array.isArray(course.lessons) ? course.lessons.length : 0),
          },
          access: isAuthorized ? (isStaff || hasFullAccess ? 'full' : 'course') : 'restricted',
          isAuthorized,
          restriction,
          resources: safeResources,
          totalCount: courseResources.length,
        };
      })
    );

    res.json({
      courses: courseGroups,
      placementChecklist: placementChecklistData,
    });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/resources — all materials (course-specific + global) for Resource Library */
async function listAll(_req, res, next) {
  try {
    const resources = await Resource.find().populate('courseId', 'title slug').sort({ createdAt: -1 });
    res.json(
      resources.map((r) => {
        const json = r.toJSON();
        const resId = r._id ? String(r._id) : (json.id ? String(json.id) : null);
        return {
          ...json,
          _id: resId,
          id: resId,
          courseId: r.courseId?._id ? String(r.courseId._id) : (r.courseId || null),
          courseTitle: r.courseId?.title || (r.isGlobal || !r.courseId ? 'Global Resource (All LMS)' : 'None'),
          courseSlug: r.courseId?.slug || null,
          isGlobal: Boolean(r.isGlobal || !r.courseId),
          visibility: r.visibility || 'all_learners',
          category: r.category || 'General',
        };
      })
    );
  } catch (err) {
    next(err);
  }
}

module.exports = { listResourcesForCourse, getResourceById, listMine, listAll };
