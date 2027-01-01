import { useEffect, useState } from 'react';
import {
  Award,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck,
  FileText,
  Globe,
  GraduationCap,
  HelpCircle,
  Link2,
  Lock,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Receipt,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Target,
  User,
  X,
} from 'lucide-react';
import { toErrorMessage } from '../api/client';
import { usePageMeta } from '../components/layout/DashboardLayout.jsx';
import Avatar from '../components/common/Avatar.jsx';
import Badge from '../components/common/Badge.jsx';
import Button from '../components/common/Button.jsx';
import Input from '../components/common/Input.jsx';
import Skeleton from '../components/common/Skeleton.jsx';
import { ErrorState } from '../components/States.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useLearningData from '../hooks/useLearningData.js';
import { formatWatchTime } from '../utils/course.js';

const EDUCATION_OPTIONS = [
  "Bachelor's Degree (Engineering / Tech)",
  "Bachelor's Degree (Commerce / Business / Arts / Science)",
  "Master's Degree / Post-Graduation",
  'Diploma / Vocational Training',
  'Higher Secondary / High School',
  'Working Professional (Transitioning to Data / Tech)',
  'Other',
];

const EMPLOYMENT_STATUSES = [
  { value: 'Fresher', label: 'Fresher / College Student' },
  { value: 'Currently Employed', label: 'Currently Employed' },
  { value: 'Unemployed', label: 'Unemployed (Actively Job Seeking)' },
  { value: 'Career Break', label: 'Career Break / Parental Leave' },
  { value: 'Other', label: 'Other / Freelancer' },
];

const COUNTRIES = [
  'India',
  'United States',
  'United Kingdom',
  'United Arab Emirates',
  'Canada',
  'Australia',
  'Singapore',
  'Germany',
  'Saudi Arabia',
  'Qatar',
  'Malaysia',
  'Kuwait',
  'Oman',
  'Bahrain',
  'New Zealand',
  'Ireland',
  'Netherlands',
  'Other',
];

function isGoogleDriveUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      /^(drive|docs|colab\.research)\.google\.com$/i.test(parsed.hostname.replace(/^www\./, ''))
    );
  } catch {
    return false;
  }
}

export default function Profile() {
  const { student, updateProfile } = useAuth();
  const { courses, status, error, completedCourses, watchedSeconds, completedLessonCount } =
    useLearningData();

  const [isEditing, setIsEditing] = useState(false);
  const [activeTab, setActiveTab] = useState('all'); // 'all', 'personal', 'education', 'employment', 'goals', 'documents'

  const [form, setForm] = useState({
    name: student?.name || '',
    phone: student?.phone || '',
    phone2: student?.phone2 || '',
    age: student?.age != null ? String(student.age) : '',
    city: student?.city || '',
    country: student?.country || 'India',
    education: student?.education || '',
    headline: student?.headline || '',
    bio: student?.bio || '',
    learningObjectives: student?.learningObjectives || student?.bio || '',
    currentDesignation: student?.currentDesignation || '',
    employmentStatus: student?.employmentStatus || 'Fresher',
    workStatus: student?.workStatus || '',
    collegeName: student?.collegeName || '',
    department: student?.department || '',
    yearOfStudy: student?.yearOfStudy || '',
    organizationName: student?.organizationName || '',
    designation: student?.designation || '',
    hasCareerGap: Boolean(student?.hasCareerGap),
    careerGapDuration: student?.careerGapDuration || '',
    careerGapReason: student?.careerGapReason || '',
    currentCompany: student?.currentCompany || '',
    joiningDate: student?.joiningDate
      ? new Date(student.joiningDate).toISOString().split('T')[0]
      : '',
    programJoiningDate: student?.programJoiningDate
      ? new Date(student.programJoiningDate).toISOString().split('T')[0]
      : '',
    currentCtc: student?.currentCtc || '',
    previousCompany: student?.previousCompany || '',
    previousDesignation: student?.previousDesignation || '',
    resumeUrl: student?.resumeUrl || '',
    paymentReceiptUrl: student?.paymentReceiptUrl || '',
    paymentReceiptNotes: student?.paymentReceiptNotes || '',
  });

  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [validationErrors, setValidationErrors] = useState({});

  usePageMeta('Learner Profile', 'Manage your comprehensive personal and onboarding profile.');

  useEffect(() => {
    if (student) {
      setForm({
        name: student.name || '',
        phone: student.phone || '',
        phone2: student.phone2 || '',
        age: student.age != null ? String(student.age) : '',
        city: student.city || '',
        country: student.country || 'India',
        education: student.education || '',
        headline: student.headline || '',
        bio: student.bio || '',
        learningObjectives: student.learningObjectives || student.bio || '',
        currentDesignation: student.currentDesignation || '',
        employmentStatus: student.employmentStatus || 'Fresher',
        workStatus: student.workStatus || '',
        collegeName: student.collegeName || '',
        department: student.department || '',
        yearOfStudy: student.yearOfStudy || '',
        organizationName: student.organizationName || '',
        designation: student.designation || '',
        hasCareerGap: Boolean(student.hasCareerGap),
        careerGapDuration: student.careerGapDuration || '',
        careerGapReason: student.careerGapReason || '',
        currentCompany: student.currentCompany || '',
        joiningDate: student.joiningDate
          ? new Date(student.joiningDate).toISOString().split('T')[0]
          : '',
        programJoiningDate: student.programJoiningDate
          ? new Date(student.programJoiningDate).toISOString().split('T')[0]
          : '',
        currentCtc: student.currentCtc || '',
        previousCompany: student.previousCompany || '',
        previousDesignation: student.previousDesignation || '',
        resumeUrl: student.resumeUrl || '',
        paymentReceiptUrl: student.paymentReceiptUrl || '',
        paymentReceiptNotes: student.paymentReceiptNotes || '',
      });
    }
  }, [student]);

  const setField = (name) => (event) => {
    const value =
      event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((prev) => ({ ...prev, [name]: value }));
    setSaved(false);
    if (validationErrors[name]) {
      setValidationErrors((prev) => ({ ...prev, [name]: '' }));
    }
  };

  const handleCancel = () => {
    if (student) {
      setForm({
        name: student.name || '',
        phone: student.phone || '',
        phone2: student.phone2 || '',
        age: student.age != null ? String(student.age) : '',
        city: student.city || '',
        country: student.country || 'India',
        education: student.education || '',
        headline: student.headline || '',
        bio: student.bio || '',
        learningObjectives: student.learningObjectives || student.bio || '',
        currentDesignation: student.currentDesignation || '',
        employmentStatus: student.employmentStatus || 'Fresher',
        workStatus: student.workStatus || '',
        collegeName: student.collegeName || '',
        department: student.department || '',
        yearOfStudy: student.yearOfStudy || '',
        organizationName: student.organizationName || '',
        designation: student.designation || '',
        hasCareerGap: Boolean(student.hasCareerGap),
        careerGapDuration: student.careerGapDuration || '',
        careerGapReason: student.careerGapReason || '',
        currentCompany: student.currentCompany || '',
        joiningDate: student.joiningDate
          ? new Date(student.joiningDate).toISOString().split('T')[0]
          : '',
        programJoiningDate: student.programJoiningDate
          ? new Date(student.programJoiningDate).toISOString().split('T')[0]
          : '',
        currentCtc: student.currentCtc || '',
        previousCompany: student.previousCompany || '',
        previousDesignation: student.previousDesignation || '',
        resumeUrl: student.resumeUrl || '',
        paymentReceiptUrl: student.paymentReceiptUrl || '',
        paymentReceiptNotes: student.paymentReceiptNotes || '',
      });
    }
    setValidationErrors({});
    setSaveError('');
    setIsEditing(false);
  };

  const validate = () => {
    const errs = {};
    if (!form.name.trim()) errs.name = 'Full name is required.';
    if (!form.phone.trim()) errs.phone = 'Phone number is required.';
    if (form.age && (isNaN(Number(form.age)) || Number(form.age) < 16 || Number(form.age) > 100)) {
      errs.age = 'Age must be between 16 and 100.';
    }
    if (form.resumeUrl && form.resumeUrl.trim() && !isGoogleDriveUrl(form.resumeUrl)) {
      errs.resumeUrl = 'Resume link must be a valid Google Drive URL (https://drive.google.com/...)';
    }
    if (
      form.paymentReceiptUrl &&
      form.paymentReceiptUrl.trim() &&
      !isGoogleDriveUrl(form.paymentReceiptUrl)
    ) {
      errs.paymentReceiptUrl =
        'Payment receipt link must be a valid Google Drive URL (https://drive.google.com/...)';
    }
    setValidationErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!validate()) {
      setSaveError('Please correct the highlighted errors before saving.');
      return;
    }

    setSaving(true);
    setSaveError('');
    try {
      await updateProfile(form);
      setSaved(true);
      setIsEditing(false);
      setTimeout(() => setSaved(false), 5000);
    } catch (err) {
      setSaveError(toErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (status === 'error') return <ErrorState message={error} />;

  const stats = [
    { icon: BookOpen, label: 'Courses enrolled', value: courses.length },
    { icon: Award, label: 'Courses completed', value: completedCourses.length },
    { icon: Clock, label: 'Time learned', value: formatWatchTime(watchedSeconds) },
  ];

  const syncStatus = student?.googleSheetsSyncStatus || 'synced';

  return (
    <div className="space-y-6">
      {/* --- Identity header ------------------------------------------ */}
      <section className="card overflow-hidden">
        <div className="h-28 bg-gradient-to-br from-primary-700 via-primary-600 to-primary-500" />

        <div className="px-6 pb-6">
          <div className="-mt-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-end gap-4">
              <div className="relative">
                <Avatar
                  name={student?.name}
                  src={student?.avatar}
                  size="xl"
                  className="ring-4 ring-white"
                />
                <span
                  className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-ink-100 text-ink-500"
                  title="Avatar uploads are managed through account settings"
                >
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </div>

              <div className="mt-10 pb-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-bold text-ink-900">{student?.name}</h2>
                  {student?.profileCompleted ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                      <CheckCircle2 className="h-3 w-3" /> Onboarding Complete
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                      Onboarding Incomplete
                    </span>
                  )}
                </div>
                <p className="text-sm text-ink-500">{form.headline || 'Learner / Aspiring Data Professional'}</p>
              </div>
            </div>

            <div className="mt-10 flex flex-wrap items-center gap-3 self-start sm:self-auto">
              <Badge tone="primary">{completedLessonCount} lessons completed</Badge>
              {student?.role !== 'admin' && !student?.profileCompleted && (
                <Button to="/complete-profile" size="sm">
                  Complete Profile
                </Button>
              )}
              {!isEditing ? (
                <Button variant="outline" size="sm" onClick={() => setIsEditing(true)}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                  Edit Profile
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={handleCancel}>
                  <X className="mr-1.5 h-3.5 w-3.5" />
                  Cancel
                </Button>
              )}
            </div>
          </div>

          <dl className="mt-7 grid gap-4 border-t border-ink-100 pt-6 sm:grid-cols-3">
            {status === 'loading'
              ? Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-14" />)
              : stats.map(({ icon: Icon, label, value }) => (
                  <div key={label} className="flex items-center gap-3">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary-50 text-primary-600">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <dd className="text-lg font-bold leading-tight text-ink-900">{value}</dd>
                      <dt className="text-xs text-ink-500">{label}</dt>
                    </div>
                  </div>
                ))}
          </dl>
        </div>
      </section>

      {/* --- Feedback Banners --- */}
      {saved && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          <div>
            <p className="font-semibold">Profile updated successfully!</p>
            <p className="text-xs text-emerald-700">
              Your onboarding information has been updated in the database and synchronized with Google Sheets.
            </p>
          </div>
        </div>
      )}

      {saveError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <X className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div className="flex-1">
            <p className="font-semibold">Update failed</p>
            <p className="text-xs text-red-700">{saveError}</p>
          </div>
          <button type="button" onClick={() => setSaveError('')} className="text-red-600 hover:opacity-80">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* --- Main Profile Form / Details Sections --- */}
      <form onSubmit={onSubmit} className="space-y-6">
        {/* Section 1: Personal Information */}
        <section className="card p-6">
          <div className="flex items-center justify-between border-b border-ink-100 pb-4">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-600">
                <User className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-ink-900">1. Personal Information</h3>
                <p className="text-xs text-ink-500">Contact and identity details.</p>
              </div>
            </div>
            {!isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="text-xs font-semibold text-primary-600 hover:underline"
              >
                Edit
              </button>
            )}
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Input
                label="Full Name"
                icon={User}
                value={form.name}
                onChange={setField('name')}
                disabled={!isEditing}
                error={validationErrors.name}
              />
            </div>

            <div>
              <Input
                label="Registered Email (Account ID)"
                type="email"
                icon={Mail}
                value={student?.email || ''}
                disabled
                hint="Registered email is read-only. Contact support to change."
              />
            </div>

            <div>
              <Input
                label="Primary Phone"
                type="tel"
                icon={Phone}
                value={form.phone}
                onChange={setField('phone')}
                disabled={!isEditing}
                error={validationErrors.phone}
              />
            </div>

            <div>
              <Input
                label="Secondary Phone (Alternate)"
                type="tel"
                icon={Phone}
                value={form.phone2}
                onChange={setField('phone2')}
                disabled={!isEditing}
                placeholder="Optional backup number"
              />
            </div>

            <div>
              <Input
                label="Age"
                type="number"
                icon={Calendar}
                value={form.age}
                onChange={setField('age')}
                disabled={!isEditing}
                error={validationErrors.age}
                placeholder="e.g. 24"
              />
            </div>

            <div>
              <Input
                label="City / Location"
                icon={MapPin}
                value={form.city}
                onChange={setField('city')}
                disabled={!isEditing}
              />
            </div>

            <div>
              <label htmlFor="country-select" className="field-label">
                Country
              </label>
              {isEditing ? (
                <select
                  id="country-select"
                  className="field-input"
                  value={form.country}
                  onChange={setField('country')}
                >
                  {COUNTRIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex h-10 items-center rounded-xl border border-ink-100 bg-ink-50/50 px-3 text-sm text-ink-800">
                  <Globe className="mr-2 h-4 w-4 text-ink-400" />
                  {form.country || 'India'}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="program-joining-date" className="field-label">
                Program Joining Date
              </label>
              {isEditing ? (
                <input
                  id="program-joining-date"
                  type="date"
                  className="field-input"
                  value={form.programJoiningDate}
                  onChange={setField('programJoiningDate')}
                />
              ) : (
                <div className="flex h-10 items-center rounded-xl border border-ink-100 bg-ink-50/50 px-3 text-sm text-ink-800">
                  <Calendar className="mr-2 h-4 w-4 text-ink-400" />
                  {form.programJoiningDate || 'Not provided'}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 2: Educational Background */}
        <section className="card p-6">
          <div className="flex items-center justify-between border-b border-ink-100 pb-4">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-600">
                <GraduationCap className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-ink-900">2. Education & Qualification</h3>
                <p className="text-xs text-ink-500">Academic background and highest completed qualification.</p>
              </div>
            </div>
            {!isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="text-xs font-semibold text-primary-600 hover:underline"
              >
                Edit
              </button>
            )}
          </div>

          <div className="mt-5 space-y-4">
            <div>
              <label htmlFor="education-select" className="field-label">
                Highest Qualification / Degree
              </label>
              {isEditing ? (
                <div className="space-y-2">
                  <select
                    id="education-select"
                    className="field-input"
                    value={EDUCATION_OPTIONS.includes(form.education) ? form.education : 'Other'}
                    onChange={(e) => {
                      if (e.target.value !== 'Other') {
                        setForm((prev) => ({ ...prev, education: e.target.value }));
                      } else {
                        setForm((prev) => ({ ...prev, education: '' }));
                      }
                      setSaved(false);
                    }}
                  >
                    <option value="">Select qualification...</option>
                    {EDUCATION_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                  {(!EDUCATION_OPTIONS.includes(form.education) || form.education === 'Other') && (
                    <input
                      type="text"
                      className="field-input"
                      placeholder="Specify your degree / major / institution"
                      value={form.education}
                      onChange={setField('education')}
                    />
                  )}
                </div>
              ) : (
                <div className="flex h-10 items-center rounded-xl border border-ink-100 bg-ink-50/50 px-3 text-sm font-medium text-ink-800">
                  <GraduationCap className="mr-2 h-4 w-4 text-ink-400" />
                  {form.education || 'Not specified'}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 3: Professional & Employment History */}
        <section className="card p-6">
          <div className="flex items-center justify-between border-b border-ink-100 pb-4">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-600">
                <Briefcase className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-ink-900">3. Employment & Career Details</h3>
                <p className="text-xs text-ink-500">Current work status, role, compensation, and career history.</p>
              </div>
            </div>
            {!isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="text-xs font-semibold text-primary-600 hover:underline"
              >
                Edit
              </button>
            )}
          </div>

          <div className="mt-5 space-y-5">
            {form.workStatus && (
              <div className="rounded-xl border border-ink-100 bg-ink-50/50 p-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                      Work Status
                    </span>
                    <p className="mt-1 text-sm font-semibold text-ink-900">{form.workStatus}</p>
                  </div>
                  {form.workStatus === 'Student' && (
                    <>
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                          College Name
                        </span>
                        <p className="mt-1 text-sm text-ink-800">{form.collegeName || 'Not provided'}</p>
                      </div>
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                          Department
                        </span>
                        <p className="mt-1 text-sm text-ink-800">{form.department || 'Not provided'}</p>
                      </div>
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                          Year of Study
                        </span>
                        <p className="mt-1 text-sm text-ink-800">{form.yearOfStudy || 'Not provided'}</p>
                      </div>
                    </>
                  )}
                  {(form.workStatus === 'Working' || form.workStatus === 'Professional') && (
                    <>
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                          Organization Name
                        </span>
                        <p className="mt-1 text-sm text-ink-800">{form.organizationName || 'Not provided'}</p>
                      </div>
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                          Designation
                        </span>
                        <p className="mt-1 text-sm text-ink-800">{form.designation || 'Not provided'}</p>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="employment-status" className="field-label">
                  Employment Status
                </label>
                {isEditing ? (
                  <select
                    id="employment-status"
                    className="field-input"
                    value={form.employmentStatus}
                    onChange={setField('employmentStatus')}
                  >
                    {EMPLOYMENT_STATUSES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="flex h-10 items-center rounded-xl border border-ink-100 bg-ink-50/50 px-3 text-sm text-ink-800">
                    <span className="capitalize">{form.employmentStatus || 'Fresher'}</span>
                  </div>
                )}
              </div>

              <div>
                <Input
                  label="Current Designation"
                  icon={User}
                  value={form.currentDesignation}
                  onChange={setField('currentDesignation')}
                  disabled={!isEditing}
                  placeholder="e.g. Data Analyst, Associate"
                />
              </div>
            </div>

            {/* Employed fields */}
            {(form.employmentStatus === 'Currently Employed' ||
              form.employmentStatus === 'employed') && (
              <div className="rounded-xl border border-primary-100 bg-primary-50/30 p-4">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-primary-900">
                  Current Organization Details
                </h4>
                <div className="mt-3 grid gap-4 sm:grid-cols-3">
                  <Input
                    label="Current Company"
                    icon={Building2}
                    value={form.currentCompany}
                    onChange={setField('currentCompany')}
                    disabled={!isEditing}
                    placeholder="Company name"
                  />
                  <Input
                    label="Joining Date"
                    type="date"
                    icon={Calendar}
                    value={form.joiningDate}
                    onChange={setField('joiningDate')}
                    disabled={!isEditing}
                  />
                  <Input
                    label="Current CTC (LPA)"
                    icon={Lock}
                    value={form.currentCtc}
                    onChange={setField('currentCtc')}
                    disabled={!isEditing}
                    placeholder="e.g. 6.5"
                    hint="Confidential"
                  />
                </div>
              </div>
            )}

            {/* Unemployed / Career Break fields */}
            {(form.employmentStatus === 'Unemployed' ||
              form.employmentStatus === 'Career Break' ||
              form.employmentStatus === 'unemployed' ||
              form.employmentStatus === 'break') && (
              <div className="rounded-xl border border-ink-200 bg-ink-50/50 p-4">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-800">
                  Previous Corporate Experience
                </h4>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Previous Company"
                    icon={Building2}
                    value={form.previousCompany}
                    onChange={setField('previousCompany')}
                    disabled={!isEditing}
                    placeholder="Last organization"
                  />
                  <Input
                    label="Previous Designation"
                    icon={Briefcase}
                    value={form.previousDesignation}
                    onChange={setField('previousDesignation')}
                    disabled={!isEditing}
                    placeholder="e.g. Junior Developer"
                  />
                </div>
              </div>
            )}

            {/* Career Gap Section */}
            <div className="rounded-xl border border-ink-100 bg-white p-4">
              <div className="flex items-center justify-between">
                <div>
                  <label htmlFor="career-gap-toggle" className="text-sm font-medium text-ink-900">
                    Do you have a Career Gap?
                  </label>
                  <p className="text-xs text-ink-500">
                    Indicate if you took time off for education, personal reasons, or career transitions.
                  </p>
                </div>
                {isEditing ? (
                  <input
                    id="career-gap-toggle"
                    type="checkbox"
                    checked={form.hasCareerGap}
                    onChange={setField('hasCareerGap')}
                    className="h-5 w-5 rounded border-ink-300 text-primary-600 focus:ring-primary-500"
                  />
                ) : (
                  <span
                    className={`inline-flex items-center rounded-lg px-2.5 py-0.5 text-xs font-semibold ${
                      form.hasCareerGap ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {form.hasCareerGap ? 'Yes' : 'No'}
                  </span>
                )}
              </div>

              {form.hasCareerGap && (
                <div className="mt-4 grid gap-4 border-t border-ink-100 pt-3 sm:grid-cols-2">
                  <Input
                    label="Gap Duration"
                    icon={Clock}
                    value={form.careerGapDuration}
                    onChange={setField('careerGapDuration')}
                    disabled={!isEditing}
                    placeholder="e.g. 1 year, 6 months"
                  />
                  <div>
                    <label htmlFor="gap-reason-input" className="field-label">
                      Reason for Career Gap
                    </label>
                    <input
                      id="gap-reason-input"
                      type="text"
                      className="field-input"
                      value={form.careerGapReason}
                      onChange={setField('careerGapReason')}
                      disabled={!isEditing}
                      placeholder="e.g. Upskilling, Family obligations, Relocation"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 4: Learning Goals & Headline */}
        <section className="card p-6">
          <div className="flex items-center justify-between border-b border-ink-100 pb-4">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-600">
                <Target className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-ink-900">4. Learning Goals & Bio</h3>
                <p className="text-xs text-ink-500">How you present your career aspirations to mentors and peers.</p>
              </div>
            </div>
            {!isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="text-xs font-semibold text-primary-600 hover:underline"
              >
                Edit
              </button>
            )}
          </div>

          <div className="mt-5 space-y-4">
            <Input
              label="Professional Headline / Goal"
              placeholder="e.g. Aspiring Power BI & SQL Developer targeting Analytics roles"
              value={form.headline}
              onChange={setField('headline')}
              disabled={!isEditing}
            />

            <div>
              <label htmlFor="learning-objectives-input" className="field-label">
                Learning Objectives & Target Roles
              </label>
              <textarea
                id="learning-objectives-input"
                rows={3}
                value={form.learningObjectives}
                onChange={setField('learningObjectives')}
                disabled={!isEditing}
                placeholder="What skills, technologies, or job outcomes are you aiming to achieve in this program?"
                className="field-input resize-y leading-relaxed"
              />
            </div>

            <div>
              <label htmlFor="profile-bio-input" className="field-label">
                About You
              </label>
              <textarea
                id="profile-bio-input"
                rows={3}
                value={form.bio}
                onChange={setField('bio')}
                disabled={!isEditing}
                placeholder="A brief self-introduction — your background and interests."
                className="field-input resize-y leading-relaxed"
              />
            </div>
          </div>
        </section>

        {/* Section 5: Documents (Google Drive Links) */}
        <section className="card p-6">
          <div className="flex items-center justify-between border-b border-ink-100 pb-4">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-600">
                <FileText className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-ink-900">5. Documents & Verification Links</h3>
                <p className="text-xs text-ink-500">Google Drive shareable links to your Resume and Payment Invoice.</p>
              </div>
            </div>
            {!isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="text-xs font-semibold text-primary-600 hover:underline"
              >
                Edit
              </button>
            )}
          </div>

          <div className="mt-5 grid gap-6 md:grid-cols-2">
            {/* Resume Link Card */}
            <div className="flex flex-col justify-between rounded-xl border border-ink-200 bg-white p-4 shadow-sm">
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-primary-600" />
                    <h4 className="text-xs font-semibold text-ink-900">Resume / CV Google Drive Link</h4>
                  </div>
                  {form.resumeUrl ? (
                    <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      Provided
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-600">
                      Pending
                    </span>
                  )}
                </div>

                <p className="mt-2 text-xs text-ink-500 leading-relaxed">
                  Upload your latest resume to Google Drive, enable viewer access (&quot;Anyone with the link can view&quot;), and paste the link below.
                </p>

                {isEditing ? (
                  <div className="mt-3">
                    <Input
                      label="Resume Drive URL"
                      icon={Link2}
                      type="url"
                      placeholder="https://drive.google.com/file/d/..."
                      value={form.resumeUrl}
                      onChange={setField('resumeUrl')}
                      error={validationErrors.resumeUrl}
                    />
                  </div>
                ) : form.resumeUrl ? (
                  <p className="mt-3 truncate font-mono text-[11px] text-ink-700 bg-ink-50 rounded p-2 border border-ink-100">
                    {form.resumeUrl}
                  </p>
                ) : (
                  <p className="mt-3 text-xs italic text-ink-400">No resume link provided yet.</p>
                )}
              </div>

              {form.resumeUrl && (
                <div className="mt-4 flex items-center gap-2 border-t border-ink-100 pt-3">
                  <a
                    href={form.resumeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-primary-700"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Resume in Drive
                  </a>
                </div>
              )}
            </div>

            {/* Payment Invoice Link Card */}
            <div className="flex flex-col justify-between rounded-xl border border-ink-200 bg-white p-4 shadow-sm">
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Receipt className="h-4 w-4 text-primary-600" />
                    <h4 className="text-xs font-semibold text-ink-900">Payment Receipt / Invoice Drive Link</h4>
                  </div>
                  {form.paymentReceiptUrl ? (
                    <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      Provided
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-600">
                      Optional
                    </span>
                  )}
                </div>

                <p className="mt-2 text-xs text-ink-500 leading-relaxed">
                  Upload your payment receipt, bank transfer slip, or invoice to Google Drive, enable viewer access, and paste the link below.
                </p>

                {isEditing ? (
                  <div className="mt-3 space-y-3">
                    <Input
                      label="Payment Receipt Drive URL"
                      icon={Link2}
                      type="url"
                      placeholder="https://drive.google.com/file/d/..."
                      value={form.paymentReceiptUrl}
                      onChange={setField('paymentReceiptUrl')}
                      error={validationErrors.paymentReceiptUrl}
                    />
                    <Input
                      label="Transaction Notes / UTR / Reference"
                      placeholder="e.g. UTR #123456789 paid via UPI"
                      value={form.paymentReceiptNotes}
                      onChange={setField('paymentReceiptNotes')}
                    />
                  </div>
                ) : form.paymentReceiptUrl ? (
                  <div className="mt-3 space-y-2">
                    <p className="truncate font-mono text-[11px] text-ink-700 bg-ink-50 rounded p-2 border border-ink-100">
                      {form.paymentReceiptUrl}
                    </p>
                    {form.paymentReceiptNotes && (
                      <p className="text-xs text-ink-600">
                        <strong className="text-ink-800">Notes:</strong> {form.paymentReceiptNotes}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-xs italic text-ink-400">No payment receipt link provided.</p>
                )}
              </div>

              {form.paymentReceiptUrl && (
                <div className="mt-4 flex items-center gap-2 border-t border-ink-100 pt-3">
                  <a
                    href={form.paymentReceiptUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-primary-700"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Receipt in Drive
                  </a>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* --- Action Controls Bottom Bar --- */}
        {isEditing && (
          <div className="card sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-4 border-2 border-primary-500 p-4 shadow-lg sm:p-5">
            <div className="flex items-center gap-2 text-sm text-ink-600">
              <Sparkles className="h-4 w-4 text-primary-600" />
              <span>Unsaved changes will be stored to the database and synchronized with Google Sheets.</span>
            </div>
            <div className="flex items-center gap-3">
              <Button type="button" variant="secondary" onClick={handleCancel} disabled={saving}>
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving}>
                <Save className="mr-1.5 h-4 w-4" />
                Save Changes
              </Button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
