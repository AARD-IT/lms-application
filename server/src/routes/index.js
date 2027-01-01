const express = require('express');
const courseController = require('../controllers/courseController');
const lessonController = require('../controllers/lessonController');
const videoController = require('../controllers/videoController');
const progressController = require('../controllers/progressController');
const notificationController = require('../controllers/notificationController');
const resourceController = require('../controllers/resourceController');
const adminController = require('../controllers/adminController');
const authController = require('../controllers/authController');
const certificateController = require('../controllers/certificateController');
const enrollmentController = require('../controllers/enrollmentController');
const uploadController = require('../controllers/uploadController');
const eventController = require('../controllers/eventController');
const submissionController = require('../controllers/submissionController');
const learnerController = require('../controllers/learnerController');
const paymentController = require('../controllers/paymentController');
const assignmentController = require('../controllers/assignmentController');
const settingsController = require('../controllers/settingsController');
const teamController = require('../controllers/teamController');
const insightsController = require('../controllers/adminInsightsController');
const reviewController = require('../controllers/reviewController');
const enquiryController = require('../controllers/enquiryController');
const ticketController = require('../controllers/ticketController');
const activationController = require('../controllers/activationController');
const packageController = require('../controllers/packageController');
const couponController = require('../controllers/couponController');
const paymentReminderController = require('../controllers/paymentReminderController');
const portalController = require('../controllers/portalController');
const adminActivationRoutes = require('./adminActivationRoutes');
const { requireAuth, optionalAuth, requireAdmin, requireSuperAdmin } = require('../middleware/authMiddleware');
const { requirePortalAccess } = require('../middleware/portalAccess');
const {
  requireCourseAccess,
  resolveCourseId,
} = require('../middleware/courseAccess');
const { uploadThumbnail } = require('../middleware/upload');
const { uploadDocument } = require('../middleware/fileUpload');
const driveService = require('../services/googleDriveService');

const router = express.Router();

/**
 * Two staff guards:
 *   staff — any admin account, including Support / Reviewer
 *   superAdmin — money, access, content, settings and the team
 */
const staff = [requireAuth, requireAdmin];
const superAdmin = [requireAuth, requireSuperAdmin];

// --- auth ---
router.post('/auth/register', authController.register);
router.post('/auth/login', authController.login);
router.post('/auth/logout', optionalAuth, authController.logout);
router.get('/auth/session', requireAuth, authController.checkSession);
router.post('/auth/forgot-password', authController.forgotPassword);
router.post('/auth/reset-password', authController.resetPassword);
router
  .route('/auth/complete-profile')
  .put(requireAuth, authController.completeProfile)
  .post(requireAuth, authController.completeProfile);
router
  .route('/complete-profile')
  .put(requireAuth, authController.completeProfile)
  .post(requireAuth, authController.completeProfile);

// --- device activation & PIN verification ---
router.post('/auth/activate', optionalAuth, activationController.activateDevice);
router.get(
  ['/auth/activation-status', '/activation-status', '/activation/status'],
  requireAuth,
  activationController.getActivationStatus
);

// --- 3-tier course packages ---
router.get('/packages', packageController.listPackages);
router.get('/packages/:id', packageController.getPackage);

// --- AI Job Portal & Project Portal access checks (server-enforced) ---
router.get('/portals/access', requireAuth, portalController.getPortalAccessSummary);
router.get(
  '/portals/ai-job-portal/access',
  requireAuth,
  requirePortalAccess('jobPortal'),
  portalController.verifyAiJobPortalAccess
);
router.get(
  '/portals/project-portal/access',
  requireAuth,
  requirePortalAccess('projectPortal'),
  portalController.verifyProjectPortalAccess
);

// --- coupons ---
router.get('/coupons/offer/:code', couponController.getOfferStatus);
router.post('/coupons/validate', optionalAuth, couponController.validateCoupon);
router.post('/coupons/activate', requireAuth, couponController.activateWithCoupon);
router.get('/coupons/eligible', requireAuth, couponController.getEligibleCoupons);
router.get('/admin/coupons/reports', ...staff, couponController.getCouponReports);
router.get('/admin/coupons/reports/export', ...staff, couponController.exportCouponReportsCsv);
router.get('/admin/coupons', ...staff, couponController.listCoupons);
router.get('/admin/coupons/:id', ...staff, couponController.getCoupon);
router.post('/admin/coupons', ...superAdmin, couponController.createCoupon);
router.put('/admin/coupons/:id', ...superAdmin, couponController.updateCoupon);
router.patch('/admin/coupons/:id', ...superAdmin, couponController.toggleCoupon);
router.delete('/admin/coupons/:id', ...superAdmin, couponController.deleteCoupon);

// --- admin external payment verification & coupon assignment ---
router.get('/admin/external-payments', ...staff, couponController.listExternalPayments);
router.post('/admin/external-payments', ...superAdmin, couponController.createExternalPayment);
router.patch('/admin/external-payments/:id/verify', ...superAdmin, couponController.verifyExternalPayment);
router.post('/admin/external-payments/:id/assign-coupon', ...superAdmin, couponController.assignCouponToExternalPayment);

// --- legacy activation route rejection ---
router.all(['/activation', '/activation/*', '/admin/activations', '/admin/activations/*'], (_req, res) => {
  res.status(410).json({
    error: 'This legacy activation route has been permanently deprecated. Please use /api/auth/activate or /api/admin/activation.',
    code: 'LEGACY_ACTIVATION_ROUTE_DEPRECATED',
  });
});

// --- me ---
router.get('/me', requireAuth, authController.getMe);
router.put('/me', requireAuth, authController.updateMe);
router.put('/me/password', requireAuth, authController.changePassword);

// --- health / architecture panel ---
router.get('/health', (_req, res) => {
  const drive = driveService.getConfigSummary();

  res.json({
    status: 'ok',
    videoSource: drive.configured ? 'google-drive' : 'local-demo-media',
    driveConfigured: drive.configured,
    // Booleans only. The service-account address, private key and Drive file
    // ids stay server-side — this endpoint is unauthenticated.
    driveFolderConfigured: Boolean(drive.folderId),
    student: 'Real Auth Enabled',
  });
});

// --- platform settings anyone may read (branding, how to pay) ---
router.get('/settings/public', settingsController.getPublic);

// --- courses (publicly browsable; `hasAccess` reflects whoever, if anyone, is signed in) ---
router.get('/courses', optionalAuth, courseController.listCourses);
router.get('/courses/:id', optionalAuth, courseController.getCourse);
router.get('/courses/:courseId/curriculum', optionalAuth, lessonController.getCurriculumPreview);

// --- admin courses ---
router.post('/admin/courses', ...superAdmin, adminController.createCourse);
router.put('/admin/courses/:id', ...superAdmin, adminController.updateCourse);
router.patch('/admin/courses/:id/study-material-count', ...superAdmin, adminController.updateCourseStudyMaterialCount);
router.delete('/admin/courses/:id', ...superAdmin, adminController.deleteCourse);

// --- admin: overview ---
router.get('/admin/courses/stats', ...staff, adminController.getCourseStats);
router.get('/admin/overview', ...staff, insightsController.getOverview);

// --- admin: learners ---
router.get('/admin/learners', ...staff, learnerController.listLearners);
router.get('/admin/learners/:id', ...staff, learnerController.getLearner);
router.patch('/admin/learners/:id/status', ...superAdmin, learnerController.setLearnerStatus);
router.delete('/admin/learners/:id', ...superAdmin, learnerController.deleteLearner);
// Full Access (every course, now and later) and Limited Access to selected materials.
router.patch('/admin/learners/:id/full-access', ...superAdmin, learnerController.setLearnerFullAccess);
router.patch('/admin/learners/:id/full-lms-coupon-approval', ...superAdmin, learnerController.setFullLmsCouponApproval);
router.put('/admin/learners/:id/materials', ...superAdmin, learnerController.setLearnerMaterials);
router.post('/admin/learners/:id/enrol', ...superAdmin, learnerController.enrolLearner);
router.delete('/admin/learners/:id/enrol/:courseId', ...superAdmin, learnerController.unenrolLearner);
router.post('/admin/learners/:id/courses/:courseId/suspend', ...superAdmin, learnerController.suspendCourseAccess);
router.post('/admin/learners/:id/courses/:courseId/reactivate', ...superAdmin, learnerController.reactivateCourseAccess);
router.post('/admin/learners/:id/suspend-course', ...superAdmin, learnerController.suspendCourseAccess);
router.post('/admin/learners/:id/reactivate-course', ...superAdmin, learnerController.reactivateCourseAccess);
router.post('/admin/users/:id/reset-password', ...superAdmin, learnerController.resetUserPassword);
router.put('/admin/learners/:id/profile', ...superAdmin, learnerController.updateLearnerProfile);
router.post('/admin/learners/:id/sync-sheets', ...staff, learnerController.syncLearnerToSheets);
router.post('/admin/learners-sheets/sync-all', ...staff, learnerController.syncAllLearnersToSheets);
router.post('/admin/learners-sheets/sync-signups', ...staff, learnerController.syncAllSignupsToSheets);
router.post('/admin/learners-sheets/reconcile', ...staff, learnerController.reconcileSheets);
router.get('/admin/learners-sheets/failures', ...staff, learnerController.getSheetsFailures);
router.get('/admin/learners-sheets/test', ...staff, learnerController.testSheetsConnection);

// --- admin: per-student course access (used by the notification composer) ---
router.get('/admin/students', ...staff, adminController.listStudents);
router.get('/admin/students/:studentId/access', ...staff, adminController.getStudentAccess);
router.post('/admin/access', ...superAdmin, adminController.grantAccess);
router.delete('/admin/access', ...superAdmin, adminController.revokeAccess);
router.post('/admin/access/bulk', ...superAdmin, adminController.bulkGrantAccess);

// --- admin: payments ---
// report.pdf and package/revenue routes declared before /:id routes so literal paths win.
router.get('/admin/payments/package-management', ...staff, paymentController.getPackageManagement);
router.get('/admin/payments/revenue-report', ...staff, paymentController.getRevenueReport);
router.post('/admin/payments/upgrade', ...superAdmin, paymentController.upgradeLearnerPackage);
router.get('/admin/payments', ...staff, paymentController.listPayments);
router.get('/admin/payments/report.pdf', ...staff, paymentController.downloadReport);
router.patch('/admin/payments/:id', ...superAdmin, paymentController.updatePayment);
router.post('/admin/payments/:id/confirm', ...superAdmin, paymentController.confirmPayment);
router.post('/admin/payments/:id/fail', ...superAdmin, paymentController.failPayment);
router.post('/admin/payments/:id/cancel', ...superAdmin, paymentController.cancelPayment);
router.post('/admin/payments/:id/retry', ...superAdmin, paymentController.retryPayment);
router.get('/admin/enrollments', ...staff, enrollmentController.listAll);

// --- admin: device activation & PIN management ---
router.use('/admin/activation', adminActivationRoutes);

// --- admin: image uploads (course thumbnails, platform logo) ---
router.post('/admin/uploads/image', ...superAdmin, uploadThumbnail, uploadController.uploadImage);
router.delete('/admin/uploads/thumbnails/:filename', ...superAdmin, uploadController.deleteImage);

// --- admin: notifications composer & automated payment reminders ---
router.post('/admin/notifications', ...staff, adminController.broadcastNotification);
router.get('/admin/payment-reminders/upgrade-candidates', ...staff, paymentReminderController.getUpgradeCandidates);
router.post('/admin/payment-reminders/upgrade-campaigns/send', ...staff, paymentReminderController.sendUpgradeCampaign);
router.get('/admin/payment-reminders/overview', ...staff, paymentReminderController.getOverview);
router.get('/admin/payment-reminders/history', ...staff, paymentReminderController.getHistory);
router.get('/admin/payment-reminders/settings', ...staff, paymentReminderController.getSettings);
router.put('/admin/payment-reminders/settings', ...superAdmin, paymentReminderController.saveSettings);
router.post('/admin/payment-reminders/run', ...superAdmin, paymentReminderController.runNow);
router.post('/admin/payment-reminders/:targetType/:targetId/send', ...staff, paymentReminderController.sendManualReminder);
router.post('/admin/payment-reminders/logs/:logId/retry', ...staff, paymentReminderController.retryLog);
router.patch('/admin/payment-reminders/learners/:studentId/pause', ...superAdmin, paymentReminderController.pauseLearnerReminders);
router.patch('/admin/payment-reminders/learners/:studentId/resume', ...superAdmin, paymentReminderController.resumeLearnerReminders);
router.patch('/admin/payment-reminders/:targetType/:targetId/due-date', ...superAdmin, paymentReminderController.updateTargetDueDate);
router.post('/admin/payment-reminders/enrollments/:enrollmentId/installments', ...superAdmin, paymentReminderController.createInstallmentPlan);
router.post('/admin/payment-reminders/installments/:installmentId/record-payment', ...superAdmin, paymentReminderController.recordInstallmentPayment);

// --- admin: certificates register (and the template preview) ---
router.get('/admin/certificates', ...staff, insightsController.listCertificates);
router.post('/admin/certificates/sample', ...staff, certificateController.sample);

// --- admin: course reviews (Support / Reviewer can moderate) ---
router.get('/admin/reviews', ...staff, reviewController.listAll);
router.patch('/admin/reviews/:id', ...staff, reviewController.moderate);
router.delete('/admin/reviews/:id', ...staff, reviewController.remove);

// --- admin: "Enroll Now" enquiries and their Google Sheet copy ---
// The literal /sync path is declared before /:id/sync.
router.get('/admin/enquiries', ...staff, enquiryController.listAll);
router.post('/admin/enquiries/sync', ...staff, enquiryController.resyncAll);
router.post('/admin/enquiries/:id/sync', ...staff, enquiryController.resync);
router.post('/admin/integrations/google-sheet/test', ...superAdmin, enquiryController.testSheet);

// --- admin: settings, team, activity log ---
router.get('/admin/settings', ...superAdmin, settingsController.getAdmin);
router.put('/admin/settings', ...superAdmin, settingsController.updateAdmin);
router.post('/admin/settings/test-email', ...superAdmin, settingsController.sendTestEmail);
router.get('/admin/team', ...superAdmin, teamController.listTeam);
router.post('/admin/team', ...superAdmin, teamController.addMember);
router.patch('/admin/team/:id', ...superAdmin, teamController.updateMember);
router.delete('/admin/team/:id', ...superAdmin, teamController.deleteMember);
router.get('/admin/activity', ...superAdmin, insightsController.listActivity);

// --- lessons (require an active access grant for the lesson's course) ---
router.get(
  '/courses/:courseId/lessons',
  requireAuth,
  requireCourseAccess(resolveCourseId.fromParam('courseId')),
  lessonController.listLessonsForCourse
);
router.get(
  '/lessons/:id',
  requireAuth,
  requireCourseAccess(resolveCourseId.fromLessonParam('id')),
  lessonController.getLesson
);

// --- admin lessons ---
router.get('/admin/courses/:courseId/lessons', ...staff, adminController.getCourseLessons);
router.put('/admin/courses/:courseId/lessons/reorder', ...superAdmin, adminController.reorderLessons);
router.post('/admin/lessons', ...superAdmin, adminController.addLesson);
router.put('/admin/lessons/:id', ...superAdmin, adminController.updateLesson);
router.patch('/admin/lessons/:id/study-material-count', ...superAdmin, adminController.updateLessonStudyMaterialCount);
router.delete('/admin/lessons/:id', ...superAdmin, adminController.deleteLesson);

// --- resources (study materials / PDFs / videos) ---
// Strictly course-authorized & UUID-mapped: every folder & nested subfolder uses UUID paths.
router.get('/courses/:courseId/resources', requireAuth, resourceController.listResourcesForCourse);
router.get('/resources/mine', requireAuth, resourceController.listMine);
router.get('/resources/:id/view', requireAuth, resourceController.getResourceViewer);
router.get('/resources/:id/tree/*', requireAuth, resourceController.getResourceTreeViewer);
router.post('/resources/:id/playback-session', requireAuth, resourceController.createResourcePlaybackSession);
router.post(
  '/resources/:id/files/:fileUuid/playback-session',
  requireAuth,
  resourceController.createResourcePlaybackSession
);
router.post('/resources/:id/colab', requireAuth, resourceController.launchResourceColab);
router.post('/resources/:id/files/:fileUuid/colab', requireAuth, resourceController.launchResourceColab);
router.patch(
  '/resources/:id/checklist-progress',
  requireAuth,
  resourceController.togglePlacementChecklistProgress
);
router.get(
  '/resources/:id/files/:fileUuid/content',
  resourceController.requireResourceStreamAuth,
  resourceController.streamResourceContent
);
router.get(
  '/resources/:id/content',
  resourceController.requireResourceStreamAuth,
  resourceController.streamResourceContent
);
router.get('/resources/:id', requireAuth, resourceController.getResourceById);
router.post('/resource/:token/colab', requireAuth, resourceController.launchMaskedResourceColab);
router.get(
  '/resource/:token/content',
  resourceController.requireResourceStreamAuth,
  resourceController.streamMaskedResourceContent
);
router.get('/resource/:token', requireAuth, resourceController.getMaskedResourceView);

// --- course reviews ---
router.get('/courses/:courseId/reviews', optionalAuth, reviewController.listForCourse);
router.post(
  '/courses/:courseId/reviews',
  requireAuth,
  requireCourseAccess(resolveCourseId.fromParam('courseId')),
  reviewController.saveMine
);
router.delete('/courses/:courseId/reviews/mine', requireAuth, reviewController.deleteMine);

// --- "Enroll Now" enquiry & One-to-One Consultation forms (public; copied to Google Sheets) ---
router.get('/enquiries/options', enquiryController.options);
router.post('/enquiries', optionalAuth, enquiryController.create);
router.post('/consultations', optionalAuth, enquiryController.createConsultation);

// --- admin resources ---
router.get('/admin/courses/:courseId/resources/topics', ...staff, adminController.getCourseResourceTopics);
router.put('/admin/courses/:courseId/resources/topics', ...superAdmin, adminController.saveCourseResourceTopics);
router.get('/admin/resources', ...staff, resourceController.listAll);
router.post('/admin/resources', ...superAdmin, adminController.addResource);
router.put('/admin/resources/:id', ...superAdmin, adminController.updateResource);
router.delete('/admin/resources/:id', ...superAdmin, adminController.deleteResource);

// --- video (the demo's core endpoint) ---
router.get(
  '/videos/:lessonId/stream',
  requireAuth,
  requireCourseAccess(resolveCourseId.fromLessonParam('lessonId')),
  videoController.streamLessonVideo
);
router.get(
  '/videos/:lessonId/info',
  requireAuth,
  requireCourseAccess(resolveCourseId.fromLessonParam('lessonId')),
  videoController.getVideoInfo
);

// --- progress ---
router.post(
  '/progress',
  requireAuth,
  requireCourseAccess(resolveCourseId.fromLessonBody('lessonId')),
  progressController.saveProgress
);
router.get('/progress/:lessonId', requireAuth, progressController.getProgress);

// --- notifications ---
router.get('/notifications', requireAuth, notificationController.listNotifications);
router.patch('/notifications/:id/read', requireAuth, notificationController.markRead);
router.patch('/notifications/read-all', requireAuth, notificationController.markAllRead);

// --- upcoming events (publicly browsable; join links gated server-side) ---
router.get('/events', optionalAuth, eventController.listEvents);
router.get('/events/announcement', optionalAuth, eventController.getLatestAnnouncement);
router.get('/events/:id/placement-slot', requireAuth, eventController.getPlacementSlot);
router.post('/events/:id/placement-slot', requireAuth, eventController.bookPlacementSlot);
router.get('/events/:id/join', requireAuth, eventController.joinEvent);
router.post('/events/:id/join', requireAuth, eventController.joinEvent);
router.get('/events/:id', optionalAuth, eventController.getEvent);

// --- admin: events ---
router.get('/admin/events/audiences', ...staff, eventController.getAudienceOptions);
router.get('/admin/events/learners', ...staff, eventController.listEventSelectionLearners);
router.post('/admin/events/learners', ...staff, eventController.listEventSelectionLearners);
router.post('/admin/events/preview-notifications', ...staff, eventController.previewEventNotifications);
router.get('/admin/events', ...staff, eventController.listAllEvents);
router.post('/admin/events', ...superAdmin, eventController.createEvent);
router.put('/admin/events/:id', ...superAdmin, eventController.updateEvent);
router.post('/admin/events/:id/approvals', ...superAdmin, eventController.approveEventLearners);
router.delete('/admin/events/:id/approvals/:studentId', ...superAdmin, eventController.revokeEventLearnerApproval);
router.delete('/admin/events/:id', ...superAdmin, eventController.deleteEvent);

// --- task submissions ---
// The category list is public so the form can render before anything is sent.
router.get('/submissions/categories', submissionController.listCategories);
router.get('/submissions/overview', requireAuth, submissionController.getOverview);
router.get('/submissions/mine', requireAuth, submissionController.listMine);
router.post('/submissions', requireAuth, submissionController.createSubmission);
router.delete('/submissions/:id', requireAuth, submissionController.withdraw);

// File uploads for submissions (resumes, documents, pbix, sql, screenshots)
router.post('/submissions/upload', requireAuth, uploadDocument, submissionController.uploadFile);
router.get('/uploads/documents/:filename', submissionController.serveDocument);

// Certifications
router.get('/submissions/certifications/mine', requireAuth, submissionController.listCertifications);
router.post('/submissions/certifications', requireAuth, submissionController.addCertification);
router.delete('/submissions/certifications/:id', requireAuth, submissionController.deleteCertification);

// Resume
router.get('/submissions/resume/mine', requireAuth, submissionController.getResume);
router.post('/submissions/resume', requireAuth, submissionController.uploadResume);
router.delete('/submissions/resume/:id', requireAuth, submissionController.deleteResume);

// Portfolio & AI consultation
router.get('/submissions/portfolio/mine', requireAuth, submissionController.getPortfolio);
router.put('/submissions/portfolio', requireAuth, submissionController.updatePortfolio);

// --- assignments (student-specific tasks with a due date) ---
router.get('/assignments', requireAuth, assignmentController.listForLearner);
router.get('/assignments/:id', requireAuth, assignmentController.getAssignment);
router.get('/admin/assignments', ...staff, assignmentController.listAll);
router.post('/admin/assignments', ...superAdmin, assignmentController.create);
router.put('/admin/assignments/:id', ...superAdmin, assignmentController.update);
router.delete('/admin/assignments/:id', ...superAdmin, assignmentController.remove);

// --- admin: submission review queue & certification register ---
router.get('/admin/submissions', ...staff, submissionController.listAll);
router.get('/admin/student-certifications', ...staff, submissionController.listAdminCertifications);
router.patch('/admin/submissions/:id', ...staff, submissionController.review);

// --- certificates ---
// `verify` is public on purpose: a certificate serial is meant to be
// checkable by an employer who has no account here. It is declared before
// the authenticated routes so the more specific path wins.
router.get('/certificates/verify/:serial', certificateController.verify);
router.get('/certificates', requireAuth, certificateController.listMine);
router.post('/certificates/issue', requireAuth, certificateController.issue);
// Sample certificates are an admin-only preview now: POST /admin/certificates/sample.
router.delete('/certificates/:id', requireAuth, certificateController.remove);

// --- enrolment / checkout ---
router.post('/enrollments', requireAuth, enrollmentController.enrol);
router.get('/enrollments/mine', requireAuth, enrollmentController.listMine);

// --- online payment (Razorpay) & learner payment summary ---
router.get('/payments/my-summary', requireAuth, paymentController.getMyPaymentSummary);
router.post('/payments/razorpay/order', requireAuth, paymentController.createRazorpayOrder);
router.post('/payments/razorpay/verify', requireAuth, paymentController.verifyRazorpayPayment);
router.post('/payments/razorpay/failed', requireAuth, paymentController.reportRazorpayFailure);
router.post('/payments/razorpay/abandon', requireAuth, paymentController.abandonRazorpayOrder);
// Public: authenticated by the X-Razorpay-Signature HMAC over the raw body.
router.post('/payments/webhook/razorpay', paymentController.razorpayWebhook);
// External cron hook authenticated by CRON_SECRET / settings cronSecret.
router.post('/cron/payment-reminders', paymentReminderController.externalCronTrigger);

// --- student support tickets ---
router.post('/tickets', requireAuth, ticketController.createTicket);
router.get('/tickets/my-tickets', requireAuth, ticketController.getMyTickets);
router.get('/tickets/:ticketId', requireAuth, ticketController.getTicketById);
router.post('/tickets/:ticketId/reply', requireAuth, ticketController.studentReply);

// --- admin support tickets ---
router.get('/admin/tickets/stats', ...staff, ticketController.getAdminTicketStats);
router.get('/admin/tickets/assignees', ...staff, ticketController.listTicketAssignees);
router.post('/admin/tickets/bulk-delete', ...staff, ticketController.bulkDeleteTickets);
router.delete('/admin/tickets/bulk-delete', ...staff, ticketController.bulkDeleteTickets);
router.get('/admin/tickets', ...staff, ticketController.listAdminTickets);
router.get('/admin/tickets/:ticketId', ...staff, ticketController.getTicketById);
router.put('/admin/tickets/:ticketId', ...staff, ticketController.updateTicket);
router.patch('/admin/tickets/:ticketId', ...staff, ticketController.updateTicket);
router.delete('/admin/tickets/:ticketId', ...staff, ticketController.deleteTicket);
router.patch('/admin/tickets/:ticketId/status', ...staff, ticketController.updateTicketStatus);
router.post('/admin/tickets/:ticketId/reply', ...staff, ticketController.adminReply);

module.exports = router;
