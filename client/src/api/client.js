import axios from 'axios';

/**
 * Where the Express API lives.
 *
 * Empty in development and in any single-origin deployment: requests go to
 * our own origin (/api/...), which the Vite dev server proxies to Express.
 *
 * On a split deploy (static frontend on Vercel, Node backend elsewhere) set
 * VITE_API_URL to the backend origin, e.g. https://lms-demo-api.onrender.com
 * — no trailing slash. The backend must then list the frontend origin in
 * CLIENT_URL so CORS allows it.
 *
 * Either way the client has no Google credentials and no knowledge of Drive.
 */
const API_ORIGIN = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export { API_ORIGIN };

export const api = axios.create({ baseURL: `${API_ORIGIN}/api` });

/* ---------------------------------------------------------------------------
 * Connection resilience
 *
 * The API runs on Render, which restarts and (on its free tier) sleeps when
 * idle; learners are often on mobile data, where the connection drops or
 * changes mid-request (ERR_NETWORK_CHANGED, ERR_INTERNET_DISCONNECTED, DNS
 * lookups that fail once). A single failed request used to leave a page
 * empty until it was reloaded.
 *
 * So reads (GET) are given a timeout and retried a few times with a growing
 * delay — and, when the browser is offline, as soon as it is back online.
 * Writes are never retried automatically: repeating a POST could pay or
 * submit twice.
 * ------------------------------------------------------------------------- */

const READ_TIMEOUT_MS = 40000;
const RETRY_DELAYS_MS = [1000, 2500, 5000];
// What Render answers while an instance restarts, deploys or wakes up.
const RETRYABLE_STATUS = new Set([502, 503, 504]);
const OFFLINE_WAIT_MS = 30000;

const isRead = (config) => ['get', 'head'].includes(String(config?.method || 'get').toLowerCase());

/**
 * Unique, persistent identifier for this browser/device (System A).
 * Used for 1-time PIN first device activation and hardware session locking.
 */
export function getOrCreateDeviceId() {
  try {
    let id = localStorage.getItem('lms.device_id');
    if (!id) {
      id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : 'dev-' + Math.random().toString(36).substring(2) + Date.now().toString(36);
      localStorage.setItem('lms.device_id', id);
    }
    return id;
  } catch {
    return 'dev-browser-temp';
  }
}

api.interceptors.request.use((config) => {
  if (isRead(config) && !config.timeout) config.timeout = READ_TIMEOUT_MS;
  try {
    const deviceId = getOrCreateDeviceId();
    if (deviceId && config.headers && !config.headers['x-device-id']) {
      config.headers['x-device-id'] = deviceId;
    }
  } catch {}
  return config;
});

function isRetryable(error) {
  const config = error?.config;
  if (!config || config.retry === false || !isRead(config)) return false;
  if (axios.isCancel(error) || error.code === 'ERR_CANCELED') return false;
  const status = error.response?.status;
  // No response at all: offline, DNS failure, connection reset or timeout.
  return status ? RETRYABLE_STATUS.has(status) : true;
}

/** Waits before a retry; while offline, until the connection is back (or a cap). */
function waitBeforeRetry(attempt) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const delay = offline ? OFFLINE_WAIT_MS : RETRY_DELAYS_MS[attempt] * (0.8 + Math.random() * 0.4);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, delay);
    if (offline) window.addEventListener('online', done);
  });
}

/**
 * If a session token is present it is sent on every request in the Authorization header.
 * Verified by the backend JWT authentication middleware on protected endpoints.
 */
export function setAuthToken(token) {
  if (token) api.defaults.headers.common.Authorization = `Bearer ${token}`;
  else delete api.defaults.headers.common.Authorization;
}

/**
 * Called when the server rejects our token.
 *
 * AuthContext registers a handler here on mount. Keeping it as a callback
 * rather than importing the context avoids a cycle (context -> client ->
 * context) and keeps this module free of React.
 */
let onUnauthorized = null;

export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler;
}

/**
 * A 401 on an authenticated route means the stored token is expired or no
 * longer valid, and nothing the student does will succeed until they sign in
 * again.
 *
 * Without this, an expired token left the app in a half-signed-in state:
 * endpoints using optionalAuth (the course catalogue) still answered, so the
 * dashboard rendered normally, while every requireAuth page — Certificates,
 * Progress, Notifications — failed with a bare "Invalid or expired token".
 */
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error?.response?.status;
    const url = error?.config?.url || '';

    // /auth/login and /auth/register answer 401 for bad credentials. That is
    // a form error for a signed-out visitor, not an expired session.
    const isAuthAttempt = url.includes('/auth/login') || url.includes('/auth/register');

    // Only meaningful if we actually sent a token.
    const hadToken = Boolean(api.defaults.headers.common.Authorization);

    if (status === 401 && !isAuthAttempt && hadToken) {
      onUnauthorized?.(error?.response?.data);
    }

    // A read that failed for connection reasons gets another go or three.
    if (isRetryable(error)) {
      const { config } = error;
      const attempt = config.retryAttempt || 0;
      if (attempt < RETRY_DELAYS_MS.length) {
        config.retryAttempt = attempt + 1;
        await waitBeforeRetry(attempt);
        return api.request(config);
      }
    }

    return Promise.reject(error);
  }
);

export const getMe = () => api.get('/me').then((r) => r.data);
export const getHealth = () => api.get('/health').then((r) => r.data);

// --- auth -----------------------------------------------------------------
// Database-backed auth endpoints providing JWT sessions and single-device activation.
export const login = (credentials) => api.post('/auth/login', credentials).then((r) => r.data);
export const register = (payload) => api.post('/auth/register', payload).then((r) => r.data);
export const logout = () => api.post('/auth/logout').then((r) => r.data);
export const checkSession = () => api.get('/auth/session').then((r) => r.data);
export const forgotPassword = (email) => api.post('/auth/forgot-password', { email }).then((r) => r.data);
export const resetPassword = (payload) => api.post('/auth/reset-password', payload).then((r) => r.data);
export const updateMe = (payload) => api.put('/me', payload).then((r) => r.data);
export const changePassword = (payload) => api.put('/me/password', payload).then((r) => r.data);

// --- platform settings ------------------------------------------------------
export const getPublicSettings = () => api.get('/settings/public').then((r) => r.data);

// --- courses --------------------------------------------------------------
export const getCourses = () =>
  api.get('/courses').then((r) => {
    if (!Array.isArray(r.data)) {
      throw new Error('The course API returned an invalid response. Check VITE_API_URL.');
    }
    return r.data;
  });
export const getCourse = (courseId) => api.get(`/courses/${courseId}`).then((r) => r.data);
export const getCourseCurriculum = (courseId) =>
  api.get(`/courses/${courseId}/curriculum`).then((r) => r.data);
export const getCourseLessons = (courseId) =>
  api.get(`/courses/${courseId}/lessons`).then((r) => r.data);
export const getLesson = (lessonId) => api.get(`/lessons/${lessonId}`).then((r) => r.data);
export const getCourseResources = (courseId) =>
  api.get(`/courses/${courseId}/resources`).then((r) => r.data);
export const getResourceById = (resourceId) =>
  api.get(`/resources/${resourceId}`).then((r) => r.data);
export const getResourceViewerByUuid = (identifier, hierarchySubpath = '', legacyItemToken = '') => {
  const cleanSub = String(hierarchySubpath || '').replace(/^\/+|\/+$/g, '');
  const base = `/resources/${encodeURIComponent(identifier)}`;
  if (cleanSub) {
    return api.get(`${base}/tree/${cleanSub}`).then((r) => r.data);
  }
  return api
    .get(`${base}/view`, {
      params: legacyItemToken ? { item: legacyItemToken } : undefined,
    })
    .then((r) => r.data);
};
export const getMaskedResourceView = (resourceToken) =>
  api.get(`/resource/${encodeURIComponent(resourceToken)}`).then((r) => r.data);
export const createResourcePlaybackSession = (playbackSessionPath) =>
  api.post(playbackSessionPath, {}, { withCredentials: true }).then((r) => r.data);
export const createResourceViewSession = (viewSessionPath) =>
  api.post(viewSessionPath, {}, { withCredentials: true }).then((r) => r.data);
export const launchResourceColab = (colabPath) =>
  api.post(colabPath).then((r) => r.data);
export const launchMaskedResourceColab = (resourceToken) =>
  api.post(`/resource/${encodeURIComponent(resourceToken)}/colab`).then((r) => r.data);
export const togglePlacementChecklistProgress = (progressPath, payload) =>
  api.patch(progressPath, payload).then((r) => r.data);

const buildViewHeaders = (viewToken) =>
  viewToken ? { 'X-Resource-View-Token': viewToken } : undefined;

export const fetchMaskedResourceNotebook = (contentPath, viewToken = '') =>
  api.get(contentPath, { headers: buildViewHeaders(viewToken), withCredentials: true }).then((r) => r.data);
export const fetchMaskedResourceText = (contentPath, viewToken = '') =>
  api
    .get(contentPath, {
      responseType: 'text',
      transformResponse: [(v) => v],
      headers: buildViewHeaders(viewToken),
      withCredentials: true,
    })
    .then((r) => r.data);
export const fetchMaskedResourceCsvTable = (contentPath, params = {}, viewToken = '') =>
  api
    .get(contentPath, { params, headers: buildViewHeaders(viewToken), withCredentials: true })
    .then((r) => r.data);
export const fetchMaskedResourceContentBlob = (contentPath, viewToken = '') =>
  api
    .get(contentPath, {
      responseType: 'blob',
      headers: buildViewHeaders(viewToken),
      withCredentials: true,
    })
    .then((r) => r.data);

/** Downloads an authorized CSV / Excel resource file via authenticated API blob without exposing Drive URLs. */
export async function downloadProtectedResourceFile(downloadPath, fallbackFilename = 'dataset') {
  const response = await api.get(downloadPath, { responseType: 'blob', timeout: 120000 });
  let filename = fallbackFilename;
  const disposition = response.headers?.['content-disposition'] || '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  if (utf8Match?.[1]) {
    try {
      filename = decodeURIComponent(utf8Match[1]);
    } catch {
      filename = utf8Match[1];
    }
  } else if (plainMatch?.[1]) {
    filename = plainMatch[1];
  }

  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function resolveMaskedStreamUrl(streamUrl) {
  if (!streamUrl) return '';
  if (/^https?:\/\//i.test(streamUrl)) return streamUrl;
  return `${API_ORIGIN}${streamUrl}`;
}

// --- admin ----------------------------------------------------------------
export const createCourse = (payload) => api.post('/admin/courses', payload).then((r) => r.data);
export const updateCourse = (courseId, payload) => api.put(`/admin/courses/${courseId}`, payload).then((r) => r.data);
export const updateCourseStudyMaterialCount = (courseId, studyMaterialCount) =>
  api.patch(`/admin/courses/${courseId}/study-material-count`, { studyMaterialCount }).then((r) => r.data);
export const deleteCourse = (courseId) => api.delete(`/admin/courses/${courseId}`).then((r) => r.data);
export const getAdminCourseLessons = (courseId) => api.get(`/admin/courses/${courseId}/lessons`).then((r) => r.data);
export const reorderLessons = (courseId, payload) => api.put(`/admin/courses/${courseId}/lessons/reorder`, payload).then((r) => r.data);
export const addLesson = (payload) => api.post('/admin/lessons', payload).then((r) => r.data);
export const updateLesson = (lessonId, payload) => api.put(`/admin/lessons/${lessonId}`, payload).then((r) => r.data);
export const updateLessonStudyMaterialCount = (lessonId, studyMaterialCount) =>
  api.patch(`/admin/lessons/${lessonId}/study-material-count`, { studyMaterialCount }).then((r) => r.data);
export const deleteLesson = (lessonId) => api.delete(`/admin/lessons/${lessonId}`).then((r) => r.data);

// --- admin: overview stats ---------------------------------------------------
export const getCourseStats = () => api.get('/admin/courses/stats').then((r) => r.data);

// --- admin: per-student course access --------------------------------------
export const getStudents = () => api.get('/admin/students').then((r) => r.data);
export const getStudentAccess = (studentId) =>
  api.get(`/admin/students/${studentId}/access`).then((r) => r.data);
export const grantAccess = (studentId, courseId) =>
  api.post('/admin/access', { studentId, courseId }).then((r) => r.data);
export const revokeAccess = (studentId, courseId) =>
  api.delete('/admin/access', { data: { studentId, courseId } }).then((r) => r.data);
export const bulkGrantAccess = (studentIds, courseId) =>
  api.post('/admin/access/bulk', { studentIds, courseId }).then((r) => r.data);
export const broadcastNotification = (payload) =>
  api.post('/admin/notifications', payload).then((r) => r.data);

// --- admin: automated payment due reminders ---------------------------------
export const getPaymentReminderOverview = (params) =>
  api.get('/admin/payment-reminders/overview', { params }).then((r) => r.data);
export const getPaymentReminderHistory = (params) =>
  api.get('/admin/payment-reminders/history', { params }).then((r) => r.data);
export const getPaymentReminderSettings = () =>
  api.get('/admin/payment-reminders/settings').then((r) => r.data);
export const updatePaymentReminderSettings = (payload) =>
  api.put('/admin/payment-reminders/settings', payload).then((r) => r.data);
export const runPaymentReminderSweep = () =>
  api.post('/admin/payment-reminders/run').then((r) => r.data);
export const sendManualPaymentReminder = (targetType, targetId, payload) =>
  api.post(`/admin/payment-reminders/${targetType}/${targetId}/send`, payload).then((r) => r.data);
export const retryPaymentReminderLog = (logId) =>
  api.post(`/admin/payment-reminders/logs/${logId}/retry`).then((r) => r.data);
export const pauseLearnerPaymentReminders = (studentId, reason) =>
  api.patch(`/admin/payment-reminders/learners/${studentId}/pause`, { reason }).then((r) => r.data);
export const resumeLearnerPaymentReminders = (studentId) =>
  api.patch(`/admin/payment-reminders/learners/${studentId}/resume`).then((r) => r.data);
export const updatePaymentReminderDueDate = (targetType, targetId, dueDate) =>
  api.patch(`/admin/payment-reminders/${targetType}/${targetId}/due-date`, { dueDate }).then((r) => r.data);
export const createPaymentInstallmentPlan = (enrollmentId, installments) =>
  api.post(`/admin/payment-reminders/enrollments/${enrollmentId}/installments`, { installments }).then((r) => r.data);
export const recordPaymentInstallmentPayment = (installmentId, payload) =>
  api.post(`/admin/payment-reminders/installments/${installmentId}/record-payment`, payload).then((r) => r.data);
export const getUpgradeCampaignCandidates = (params) =>
  api.get('/admin/payment-reminders/upgrade-candidates', { params }).then((r) => r.data);
export const sendPackageUpgradeCampaign = (payload) =>
  api.post('/admin/payment-reminders/upgrade-campaigns/send', payload).then((r) => r.data);

// --- admin: package payment management & source-separated revenue -----------
export const getPackagePaymentManagement = (params) =>
  api.get('/admin/payments/package-management', { params }).then((r) => r.data);
export const getRevenueReport = () => api.get('/admin/payments/revenue-report').then((r) => r.data);
export const upgradeLearnerPackage = (payload) => api.post('/admin/payments/upgrade', payload).then((r) => r.data);
export const getMyPaymentSummary = () => api.get('/payments/my-summary').then((r) => r.data);

// --- admin: enrolments (used by the notification composer) ------------------
export const getEnrollments = (status) =>
  api.get('/admin/enrollments', { params: status ? { status } : undefined }).then((r) => r.data);

// --- admin: overview ----------------------------------------------------------
export const getAdminOverview = () => api.get('/admin/overview').then((r) => r.data);

// --- admin: learners ----------------------------------------------------------
export const getLearners = (params) => api.get('/admin/learners', { params }).then((r) => r.data);
export const getLearner = (id) => api.get(`/admin/learners/${id}`).then((r) => r.data);
export const setLearnerStatus = (id, status, reason) =>
  api.patch(`/admin/learners/${id}/status`, { status, reason }).then((r) => r.data);
export const deleteLearner = (id) => api.delete(`/admin/learners/${id}`).then((r) => r.data);
export const enrolLearner = (id, courseId) =>
  api.post(`/admin/learners/${id}/enrol`, { courseId }).then((r) => r.data);
export const unenrolLearner = (id, courseId) =>
  api.delete(`/admin/learners/${id}/enrol/${courseId}`).then((r) => r.data);
export const suspendCourseAccess = (learnerId, courseId, reason) =>
  api.post(`/admin/learners/${learnerId}/courses/${courseId}/suspend`, { reason }).then((r) => r.data);
export const reactivateCourseAccess = (learnerId, courseId) =>
  api.post(`/admin/learners/${learnerId}/courses/${courseId}/reactivate`).then((r) => r.data);
/** Full Access: every course and material, including courses added later. */
export const setLearnerFullAccess = (id, enabled) =>
  api.patch(`/admin/learners/${id}/full-access`, { enabled }).then((r) => r.data);
export const setLearnerFullLmsCouponApproval = (id, approved) =>
  api.patch(`/admin/learners/${id}/full-lms-coupon-approval`, { approved }).then((r) => r.data);
/** Limited Access to materials: replaces the set of study materials shared with the learner. */
export const setLearnerMaterials = (id, resourceIds) =>
  api.put(`/admin/learners/${id}/materials`, { resourceIds }).then((r) => r.data);
/** mode: 'link' emails a reset link, 'temporary' returns a one-time password. */
export const resetUserPassword = (id, mode) =>
  api.post(`/admin/users/${id}/reset-password`, { mode }).then((r) => r.data);
export const updateLearnerProfile = (id, payload) =>
  api.put(`/admin/learners/${id}/profile`, payload).then((r) => r.data);
export const syncLearnerToSheets = (id) =>
  api.post(`/admin/learners/${id}/sync-sheets`).then((r) => r.data);
export const syncAllLearnersToSheets = (options = {}) =>
  api.post('/admin/learners-sheets/sync-all', options).then((r) => r.data);
export const reconcileLearnersSheets = (options = {}) =>
  api.post('/admin/learners-sheets/reconcile', options).then((r) => r.data);
export const getLearnersSheetsFailures = (limit = 20) =>
  api.get('/admin/learners-sheets/failures', { params: { limit } }).then((r) => r.data);
export const testLearnersSheets = (spreadsheetId) =>
  api.get('/admin/learners-sheets/test', { params: spreadsheetId ? { spreadsheetId } : undefined }).then((r) => r.data);

// --- admin: payments ------------------------------------------------------------
export const getPayments = (params) => api.get('/admin/payments', { params }).then((r) => r.data);
export const confirmPayment = (id, reference) =>
  api.post(`/admin/payments/${id}/confirm`, { reference }).then((r) => r.data);
export const failPayment = (id, reason) =>
  api.post(`/admin/payments/${id}/fail`, { reason }).then((r) => r.data);
export const cancelPayment = (id) => api.post(`/admin/payments/${id}/cancel`).then((r) => r.data);
export const retryPayment = (id) => api.post(`/admin/payments/${id}/retry`).then((r) => r.data);
export const updatePayment = (id, payload) => api.patch(`/admin/payments/${id}`, payload).then((r) => r.data);

/** Fetches the PDF with the session's token and hands it to the browser as a download. */
export async function downloadPaymentsReport(params) {
  // Building the PDF can take a while on a small server.
  const response = await api.get('/admin/payments/report.pdf', { params, responseType: 'blob', timeout: 120000 });
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = `payments-report-${new Date().toISOString().slice(0, 10)}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- admin: certificates, settings, team, activity -------------------------------
export const getAdminCertificates = (params) =>
  api.get('/admin/certificates', { params }).then((r) => r.data);
export const getAdminSettings = () => api.get('/admin/settings').then((r) => r.data);
export const updateAdminSettings = (patch) => api.put('/admin/settings', patch).then((r) => r.data);
export const sendTestEmail = () => api.post('/admin/settings/test-email').then((r) => r.data);
export const testGoogleSheet = () => api.post('/admin/integrations/google-sheet/test').then((r) => r.data);

// --- admin: reviews ------------------------------------------------------------
export const getAdminReviews = (params) => api.get('/admin/reviews', { params }).then((r) => r.data);
export const moderateReview = (id, payload) => api.patch(`/admin/reviews/${id}`, payload).then((r) => r.data);
export const deleteReview = (id) => api.delete(`/admin/reviews/${id}`).then((r) => r.data);

// --- admin: "Enroll Now" enquiries -----------------------------------------------
export const getEnquiries = (params) => api.get('/admin/enquiries', { params }).then((r) => r.data);
export const resyncEnquiry = (id) => api.post(`/admin/enquiries/${id}/sync`).then((r) => r.data);
export const resyncAllEnquiries = () => api.post('/admin/enquiries/sync').then((r) => r.data);
export const getTeam = () => api.get('/admin/team').then((r) => r.data);
export const addTeamMember = (payload) => api.post('/admin/team', payload).then((r) => r.data);
export const updateTeamMember = (id, payload) => api.patch(`/admin/team/${id}`, payload).then((r) => r.data);
export const deleteTeamMember = (id) => api.delete(`/admin/team/${id}`).then((r) => r.data);
export const getActivity = (params) => api.get('/admin/activity', { params }).then((r) => r.data);

// --- assignments (student-specific tasks with a due date) -------------------------
export const getAssignments = () => api.get('/assignments').then((r) => r.data);
export const getAssignment = (id) => api.get(`/assignments/${id}`).then((r) => r.data);
export const getAdminAssignments = () => api.get('/admin/assignments').then((r) => r.data);
export const createAssignment = (payload) => api.post('/admin/assignments', payload).then((r) => r.data);
export const updateAssignment = (id, payload) => api.put(`/admin/assignments/${id}`, payload).then((r) => r.data);
export const deleteAssignment = (id) => api.delete(`/admin/assignments/${id}`).then((r) => r.data);
export const getAdminStudentCertifications = (params) =>
  api.get('/admin/student-certifications', { params }).then((r) => r.data);

// --- online payment (Razorpay) ------------------------------------------------------
export const createRazorpayOrder = (courseId, options = {}) =>
  api.post('/payments/razorpay/order', { ...(courseId ? { courseId } : {}), ...options }).then((r) => r.data);
export const verifyRazorpayPayment = (payload) =>
  api.post('/payments/razorpay/verify', payload).then((r) => r.data);
export const reportRazorpayFailure = (payload) =>
  api.post('/payments/razorpay/failed', payload).then((r) => r.data);
export const abandonRazorpayOrder = (orderId) =>
  api.post('/payments/razorpay/abandon', { orderId }).then((r) => r.data);

// --- admin: thumbnail uploads -----------------------------------------------
/** Uploads an image file and resolves to its served path, e.g. /uploads/... */
export const uploadCourseImage = (file, onProgress) => {
  const body = new FormData();
  body.append('file', file);

  return api
    .post('/admin/uploads/image', body, {
      // Let the browser set Content-Type so it can add the multipart boundary.
      onUploadProgress: (event) => {
        if (!onProgress || !event.total) return;
        onProgress(Math.round((event.loaded / event.total) * 100));
      },
    })
    .then((r) => r.data);
};

export const deleteCourseImage = (filename) =>
  api.delete(`/admin/uploads/thumbnails/${filename}`).then((r) => r.data);

/**
 * Turns a stored media path into something an <img> can load.
 *
 * Uploads are stored as site-relative paths ("/uploads/..."), which are
 * served by the API. On a split deploy the frontend and API are different
 * origins, so a bare relative path would resolve against the frontend and
 * 404 — this prefixes API_ORIGIN when there is one. Absolute URLs (an
 * Unsplash or Drive link an admin pasted) are returned untouched.
 */
export function resolveMediaUrl(url) {
  if (!url) return '';
  if (/^(https?:)?\/\//i.test(url) || url.startsWith('data:')) return url;
  if (url.startsWith('/uploads/')) return `${API_ORIGIN}${url}`;
  return url;
}

// --- study materials ----------------------------------------------------------
/** Every material this learner can open, grouped by course. */
export const getMyResources = () => api.get('/resources/mine').then((r) => r.data);

// --- course reviews -----------------------------------------------------------
export const getCourseReviews = (courseId) => api.get(`/courses/${courseId}/reviews`).then((r) => r.data);
export const saveCourseReview = (courseId, payload) =>
  api.post(`/courses/${courseId}/reviews`, payload).then((r) => r.data);
export const deleteMyCourseReview = (courseId) =>
  api.delete(`/courses/${courseId}/reviews/mine`).then((r) => r.data);

// --- "Enroll Now" enquiry form ----------------------------------------------------
export const submitEnquiry = (payload) => api.post('/enquiries', payload).then((r) => r.data);
export const submitConsultation = (payload) => api.post('/consultations', payload).then((r) => r.data);
export const getEnquiryOptions = () => api.get('/enquiries/options').then((r) => r.data);

// --- admin: resources -------------------------------------------------------
export const getAllResources = () => api.get('/admin/resources').then((r) => r.data);
export const getCourseResourceTopics = (courseId) =>
  api.get(`/admin/courses/${courseId}/resources/topics`).then((r) => r.data);
export const saveCourseResourceTopics = (courseId, payload) =>
  api.put(`/admin/courses/${courseId}/resources/topics`, payload).then((r) => r.data);
export const addResource = (payload) => api.post('/admin/resources', payload).then((r) => r.data);
export const updateResource = (resourceId, payload) =>
  api.put(`/admin/resources/${resourceId}`, payload).then((r) => r.data);
export const deleteResource = (resourceId) =>
  api.delete(`/admin/resources/${resourceId}`).then((r) => r.data);
export const uploadCourseResourceFile = (courseId, formData, onProgress) =>
  api
    .post(`/admin/courses/${courseId}/resources/upload`, formData, {
      onUploadProgress: (event) => {
        if (!onProgress || !event.total) return;
        onProgress(Math.round((event.loaded / event.total) * 100));
      },
    })
    .then((r) => r.data);
export const renameCourseResource = (resourceId, payload) =>
  api.put(`/admin/resources/${resourceId}/rename`, payload).then((r) => r.data);
export const replaceCourseResourceFile = (resourceId, formData, onProgress) =>
  api
    .put(`/admin/resources/${resourceId}/replace`, formData, {
      onUploadProgress: (event) => {
        if (!onProgress || !event.total) return;
        onProgress(Math.round((event.loaded / event.total) * 100));
      },
    })
    .then((r) => r.data);
export const repairResourceMetadata = (payload = {}) =>
  api.post('/admin/resources/repair-metadata', payload).then((r) => r.data);

// --- notifications ----------------------------------------------------------
export const getNotifications = (cursor) =>
  api.get('/notifications', { params: cursor ? { cursor } : undefined }).then((r) => r.data);
export const markNotificationRead = (id) => api.patch(`/notifications/${id}/read`).then((r) => r.data);
export const markAllNotificationsRead = () => api.patch('/notifications/read-all').then((r) => r.data);

// --- certificates -----------------------------------------------------------
// Course certificates are generated server-side on completion; this list is
// the record of what has been issued. Sample certificates are an admin-only
// preview (Admin → Certificates).
export const getCertificates = () => api.get('/certificates').then((r) => r.data);
export const issueCertificate = (courseId) =>
  api.post('/certificates/issue', { courseId }).then((r) => r.data);
export const verifyCertificate = (serial) =>
  api.get(`/certificates/verify/${serial}`).then((r) => r.data);

// --- enrolment / checkout ---------------------------------------------------
export const enrol = (courseId, method, options = {}) =>
  api.post('/enrollments', { ...(courseId ? { courseId } : {}), method, ...options }).then((r) => r.data);
export const getMyEnrollments = () => api.get('/enrollments/mine').then((r) => r.data);
export const getCouponOffer = (code = 'NEWYEAR50') =>
  api.get(`/coupons/offer/${encodeURIComponent(code)}`).then((r) => r.data);
export const validateCoupon = (payload) => api.post('/coupons/validate', payload).then((r) => r.data);
export const activateWithCoupon = (payload) => api.post('/coupons/activate', payload).then((r) => r.data);
export const getEligibleCoupons = () => api.get('/coupons/eligible').then((r) => r.data);

// --- admin: coupons ---------------------------------------------------------
export const getAdminCoupons = (params) => api.get('/admin/coupons', { params }).then((r) => r.data);
export const getAdminCouponReports = (params) => api.get('/admin/coupons/reports', { params }).then((r) => r.data);
export const exportAdminCouponReportsCsv = (params) =>
  api.get('/admin/coupons/reports/export', { params, responseType: 'blob' }).then((r) => r.data);
export const getAdminCoupon = (id) => api.get(`/admin/coupons/${id}`).then((r) => r.data);
export const createAdminCoupon = (payload) => api.post('/admin/coupons', payload).then((r) => r.data);
export const updateAdminCoupon = (id, payload) => api.put(`/admin/coupons/${id}`, payload).then((r) => r.data);
export const toggleAdminCoupon = (id, payload) => api.patch(`/admin/coupons/${id}`, payload).then((r) => r.data);
export const deleteAdminCoupon = (id) => api.delete(`/admin/coupons/${id}`).then((r) => r.data);

// --- admin: external payment verification & coupon assignment ---------------
export const getExternalPayments = (params) =>
  api.get('/admin/external-payments', { params }).then((r) => r.data);
export const createExternalPayment = (payload) =>
  api.post('/admin/external-payments', payload).then((r) => r.data);
export const verifyExternalPayment = (id, payload) =>
  api.patch(`/admin/external-payments/${id}/verify`, payload).then((r) => r.data);
export const assignCouponToExternalPayment = (id, payload) =>
  api.post(`/admin/external-payments/${id}/assign-coupon`, payload).then((r) => r.data);

// --- upcoming events --------------------------------------------------------
export const getEvents = (scope = 'upcoming', params = {}) =>
  api.get('/events', { params: { scope, ...params } }).then((r) => r.data);
export const getLatestEventAnnouncement = () =>
  api.get('/events/announcement').then((r) => r.data);
export const getEvent = (id) => api.get(`/events/${id}`).then((r) => r.data);
export const joinEvent = (id) => api.post(`/events/${id}/join`).then((r) => r.data);
export const getPlacementSlotStatus = (id) =>
  api.get(`/events/${id}/placement-slot`).then((r) => r.data);
export const bookPlacementSlot = (id) =>
  api.post(`/events/${id}/placement-slot`).then((r) => r.data);

// --- admin: events ----------------------------------------------------------
export const getEventAudiences = () => api.get('/admin/events/audiences').then((r) => r.data);
export const previewEventNotifications = (payload) =>
  api.post('/admin/events/preview-notifications', payload).then((r) => r.data);
export const getAllEvents = () => api.get('/admin/events').then((r) => r.data);
export const createEvent = (payload) => api.post('/admin/events', payload).then((r) => r.data);
export const updateEvent = (id, payload) => api.put(`/admin/events/${id}`, payload).then((r) => r.data);
export const deleteEvent = (id) => api.delete(`/admin/events/${id}`).then((r) => r.data);

// --- task submissions -------------------------------------------------------
export const getSubmissionCategories = () =>
  api.get('/submissions/categories').then((r) => r.data);
export const getSubmissionOverview = () =>
  api.get('/submissions/overview').then((r) => r.data);
export const getMySubmissions = () => api.get('/submissions/mine').then((r) => r.data);
export const createSubmission = (payload) => api.post('/submissions', payload).then((r) => r.data);
export const withdrawSubmission = (id) => api.delete(`/submissions/${id}`).then((r) => r.data);

export const uploadSubmissionFile = (file) => {
  const formData = new FormData();
  formData.append('file', file);
  return api.post('/submissions/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then((r) => r.data);
};

export const getMyCertifications = () =>
  api.get('/submissions/certifications/mine').then((r) => r.data);
export const addCertification = (payload) =>
  api.post('/submissions/certifications', payload).then((r) => r.data);
export const deleteCertification = (id) =>
  api.delete(`/submissions/certifications/${id}`).then((r) => r.data);

export const getMyResume = () =>
  api.get('/submissions/resume/mine').then((r) => r.data);
export const saveResume = (payload) =>
  api.post('/submissions/resume', payload).then((r) => r.data);
export const deleteResume = (id) =>
  api.delete(`/submissions/resume/${id}`).then((r) => r.data);

export const getMyPortfolio = () =>
  api.get('/submissions/portfolio/mine').then((r) => r.data);
export const savePortfolio = (payload) =>
  api.put('/submissions/portfolio', payload).then((r) => r.data);

// --- admin: submission review ----------------------------------------------
export const getAllSubmissions = (params) =>
  api.get('/admin/submissions', { params }).then((r) => r.data);
export const reviewSubmission = (id, payload) =>
  api.patch(`/admin/submissions/${id}`, payload).then((r) => r.data);

// --- progress -------------------------------------------------------------
export const getProgress = (lessonId) => api.get(`/progress/${lessonId}`).then((r) => r.data);
export const saveProgress = (payload) => api.post('/progress', payload).then((r) => r.data);
export const saveProgressKeepalive = (payload) => {
  try {
    const headers = { 'Content-Type': 'application/json' };
    const auth = api.defaults.headers.common.Authorization;
    if (auth) headers.Authorization = auth;
    const deviceId = getOrCreateDeviceId();
    if (deviceId) headers['x-device-id'] = deviceId;

    return fetch(`${API_ORIGIN}/api/progress`, {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers,
      body: JSON.stringify(payload),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
};

/**
 * The video element's src. Always our own API — never a drive.google.com URL.
 * Relative when API_ORIGIN is empty, absolute on a split deploy.
 */
export const streamUrl = (lessonId) => {
  let token = '';
  try {
    const session = JSON.parse(localStorage.getItem('lms.session'));
    if (session && session.token) token = session.token;
  } catch (e) {
    // ignore
  }
  const qs = token ? `?token=${token}` : '';
  return `${API_ORIGIN}/api/videos/${lessonId}/stream${qs}`;
};

// --- support tickets (student) ---
export const createTicket = (payload) => api.post('/tickets', payload).then((r) => r.data);
export const getMyTickets = (params) => api.get('/tickets/my-tickets', { params }).then((r) => r.data);
export const getTicket = (id) => api.get(`/tickets/${id}`).then((r) => r.data);
export const replyToTicket = (id, payload) => api.post(`/tickets/${id}/reply`, payload).then((r) => r.data);

// --- support tickets (admin) ---
export const getAdminTickets = (params) => api.get('/admin/tickets', { params }).then((r) => r.data);
export const getAdminTicketStats = () => api.get('/admin/tickets/stats').then((r) => r.data);
export const getTicketAssignees = () => api.get('/admin/tickets/assignees').then((r) => r.data);
export const updateAdminTicket = (id, payload) => api.put(`/admin/tickets/${id}`, payload).then((r) => r.data);
export const deleteAdminTicket = (id) => api.delete(`/admin/tickets/${id}`).then((r) => r.data);
export const bulkDeleteAdminTickets = (ticketIds) => api.post('/admin/tickets/bulk-delete', { ticketIds }).then((r) => r.data);
export const updateTicketStatus = (id, payload) => api.patch(`/admin/tickets/${id}/status`, payload).then((r) => r.data);
export const adminReplyToTicket = (id, payload) => api.post(`/admin/tickets/${id}/reply`, payload).then((r) => r.data);
export const retryTicketEmails = (id) => api.post(`/admin/tickets/${id}/retry-emails`).then((r) => r.data);

// --- onboarding & personal details ---
let completeProfileRouteSupported = null;
let activationStatusRouteSupported = null;

// Complete profile onboarding for personal details (supports fallback if older deployed backend is in use)
export const completeProfile = async (payload) => {
  if (completeProfileRouteSupported === false) {
    const fallback = await api.put('/me', {
      ...payload,
      profileCompleted: true,
    });
    return {
      message: 'Personal details saved successfully.',
      student: fallback.data,
    };
  }

  try {
    const response = await api.put('/auth/complete-profile', payload);
    completeProfileRouteSupported = true;
    return response.data;
  } catch (err) {
    // If backend answers 404 (e.g. client pointed to a remote backend version not yet updated),
    // remember route status and fall back to /me to ensure learner profile update succeeds without disrupting onboarding.
    if (err?.response?.status === 404) {
      completeProfileRouteSupported = false;
      const fallback = await api.put('/me', {
        ...payload,
        profileCompleted: true,
      });
      return {
        message: 'Personal details saved successfully.',
        student: fallback.data,
      };
    }
    throw err;
  }
};

// --- 3-tier course packages ---
export const getPackages = () => api.get('/packages').then((r) => r.data);
export const getPackage = (id) => api.get(`/packages/${id}`).then((r) => r.data);
export const getAdminPackages = () => api.get('/admin/activation/packages').then((r) => r.data);
export const updatePackageCourses = (id, payload) =>
  api.put(`/admin/activation/packages/${id}/courses`, payload).then((r) => r.data);
export const authorizeActivationCategory = (payload) =>
  api.post('/admin/activation/authorize-category', payload).then((r) => r.data);

// --- device activation & PIN system (student) ---
export const activateDevice = (payload) =>
  api.post('/auth/activate', payload).then((r) => r.data);

export const getActivationStatus = async () => {
  if (activationStatusRouteSupported === false) {
    try {
      const me = await api.get('/me').then((r) => r.data);
      return {
        hasActivation: true,
        status: me?.profileCompleted ? 'payment_pending' : 'profile_incomplete',
        isActivated: Boolean(me?.fullAccess),
        paymentStatus: me?.fullAccess ? 'verified' : 'pending',
        profileCompleted: Boolean(me?.profileCompleted),
        authorizedCourses: [],
      };
    } catch {
      return { hasActivation: false, status: 'profile_incomplete', isActivated: false };
    }
  }

  try {
    const response = await api.get('/auth/activation-status');
    activationStatusRouteSupported = true;
    return response.data;
  } catch (err) {
    if (err?.response?.status === 404) {
      activationStatusRouteSupported = false;
      try {
        const me = await api.get('/me').then((r) => r.data);
        return {
          hasActivation: true,
          status: me?.profileCompleted ? 'payment_pending' : 'profile_incomplete',
          isActivated: Boolean(me?.fullAccess),
          paymentStatus: me?.fullAccess ? 'verified' : 'pending',
          profileCompleted: Boolean(me?.profileCompleted),
          authorizedCourses: [],
        };
      } catch {
        return { hasActivation: false, status: 'profile_incomplete', isActivated: false };
      }
    }
    throw err;
  }
};

// --- device activation & PIN management (admin) ---
export const getAdminCategories = () =>
  api.get('/admin/activation/categories').then((r) => r.data);
export const getStudentActivation = (studentId) =>
  api.get(`/admin/activation/student/${studentId}`).then((r) => r.data);
export const listActivations = (params) =>
  api.get('/admin/activation/list', { params }).then((r) => r.data);
export const verifyActivationPayment = (payload) =>
  api.post('/admin/activation/verify-payment', payload).then((r) => r.data);
export const authorizeActivationCourses = (payload) =>
  api.post('/admin/activation/authorize-courses', payload).then((r) => r.data);
export const resetActivation = (payload) =>
  api.post('/admin/activation/reset', payload).then((r) => r.data);
export const revokeActivation = (payload) =>
  api.post('/admin/activation/revoke', payload).then((r) => r.data);
export const reauthorizeActivation = (payload) =>
  api.post('/admin/activation/reauthorize', payload).then((r) => r.data);

/** Normalises an axios failure into a message we can show a student. */
export function toErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  const responseError = err?.response?.data?.error;
  if (typeof responseError === 'string') return responseError;
  if (responseError && typeof responseError.message === 'string') return responseError.message;

  // Connection problems: say what happened in plain words, not "Network Error".
  if (err?.isAxiosError) {
    if (err.code === 'ERR_CANCELED') return fallback;
    const status = err.response?.status;
    if (status && RETRYABLE_STATUS.has(status)) {
      return 'The server is temporarily unavailable. Please try again in a moment.';
    }
    if (!err.response) {
      return err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT'
        ? 'The server is taking too long to respond. Please try again in a moment.'
        : "We couldn't reach the server. Check your internet connection and try again.";
    }
  }

  if (typeof err?.message === 'string') return err.message;
  return fallback;
}
