import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Briefcase,
  Building,
  Calendar,
  CheckCircle2,
  Clock,
  DollarSign,
  ExternalLink,
  Eye,
  FileCheck,
  FileText,
  Globe,
  GraduationCap,
  HelpCircle,
  KeyRound,
  Link2,
  Mail,
  MapPin,
  Phone,
  Receipt,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { getActivationStatus, toErrorMessage } from '../api/client.js';
import Button from '../components/common/Button.jsx';
import Input from '../components/common/Input.jsx';
import Badge from '../components/common/Badge.jsx';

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
    return parsed.protocol === 'https:' && /^(drive|docs|colab\.research)\.google\.com$/i.test(parsed.hostname.replace(/^www\./, ''));
  } catch {
    return false;
  }
}

export default function PersonalDetails() {
  const { student, submitProfileCompletion, isAuthenticated } = useAuth();
  const navigate = useNavigate();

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
    hasCareerGap: Boolean(student?.hasCareerGap),
    careerGapDuration: student?.careerGapDuration || '',
    careerGapReason: student?.careerGapReason || '',
    currentCompany: student?.currentCompany || '',
    joiningDate: student?.joiningDate ? new Date(student.joiningDate).toISOString().split('T')[0] : '',
    programJoiningDate: student?.programJoiningDate ? new Date(student.programJoiningDate).toISOString().split('T')[0] : '',
    currentCtc: student?.currentCtc || '',
    previousCompany: student?.previousCompany || '',
    previousDesignation: student?.previousDesignation || '',
    resumeUrl: student?.resumeUrl || '',
    paymentReceiptUrl: student?.paymentReceiptUrl || '',
    paymentReceiptNotes: student?.paymentReceiptNotes || '',
  });

  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(Boolean(student?.profileCompleted));
  const [activationData, setActivationData] = useState(null);

  useEffect(() => {
    if (student) {
      setForm((prev) => ({
        name: student.name || prev.name,
        phone: student.phone || prev.phone,
        phone2: student.phone2 || prev.phone2,
        age: student.age != null ? String(student.age) : prev.age,
        city: student.city || prev.city,
        country: student.country || prev.country || 'India',
        education: student.education || prev.education,
        headline: student.headline || prev.headline,
        bio: student.bio || prev.bio,
        learningObjectives: student.learningObjectives || student.bio || prev.learningObjectives,
        currentDesignation: student.currentDesignation || prev.currentDesignation,
        employmentStatus: student.employmentStatus || prev.employmentStatus || 'Fresher',
        hasCareerGap: student.hasCareerGap !== undefined ? Boolean(student.hasCareerGap) : prev.hasCareerGap,
        careerGapDuration: student.careerGapDuration || prev.careerGapDuration,
        careerGapReason: student.careerGapReason || prev.careerGapReason,
        currentCompany: student.currentCompany || prev.currentCompany,
        joiningDate: student.joiningDate ? new Date(student.joiningDate).toISOString().split('T')[0] : prev.joiningDate,
        programJoiningDate: student.programJoiningDate ? new Date(student.programJoiningDate).toISOString().split('T')[0] : prev.programJoiningDate,
        currentCtc: student.currentCtc || prev.currentCtc,
        previousCompany: student.previousCompany || prev.previousCompany,
        previousDesignation: student.previousDesignation || prev.previousDesignation,
        resumeUrl: student.resumeUrl || prev.resumeUrl,
        paymentReceiptUrl: student.paymentReceiptUrl || prev.paymentReceiptUrl,
        paymentReceiptNotes: student.paymentReceiptNotes || prev.paymentReceiptNotes,
      }));
      if (student.profileCompleted) {
        setSubmitted(true);
      }
    }
  }, [student]);

  useEffect(() => {
    if (isAuthenticated) {
      getActivationStatus()
        .then(setActivationData)
        .catch(() => {});
    }
  }, [isAuthenticated, submitted]);

  const setField = (field) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const validate = () => {
    const errs = {};
    if (!form.name.trim()) errs.name = 'Full name is required';

    if (!form.phone.trim()) {
      errs.phone = 'Contact phone number 1 is required';
    } else if (!/^[+\d][\d\s-]{6,19}$/.test(form.phone.trim())) {
      errs.phone = 'Enter a valid phone number (e.g. +91 9876543210)';
    }

    if (form.phone2 && form.phone2.trim()) {
      if (!/^[+\d][\d\s-]{6,19}$/.test(form.phone2.trim())) {
        errs.phone2 = 'Enter a valid secondary phone number';
      }
    }

    if (!form.age || !String(form.age).trim()) {
      errs.age = 'Age is required';
    } else {
      const parsedAge = Number(form.age);
      if (isNaN(parsedAge) || parsedAge < 16 || parsedAge > 100) {
        errs.age = 'Enter a valid age between 16 and 100';
      }
    }

    if (!form.city.trim()) errs.city = 'City / Location is required';
    if (!form.country.trim()) errs.country = 'Country is required';
    if (!form.programJoiningDate || !String(form.programJoiningDate).trim()) {
      errs.programJoiningDate = 'Program Joining Date is required';
    } else if (isNaN(new Date(form.programJoiningDate).getTime())) {
      errs.programJoiningDate = 'Please select a valid Program Joining Date';
    }
    if (!form.education.trim()) errs.education = 'Educational background is required';

    if (form.hasCareerGap && !form.careerGapDuration.trim()) {
      errs.careerGapDuration = 'Please specify the career gap duration (e.g. 1 year)';
    }

    if (form.employmentStatus === 'Currently Employed') {
      if (!form.currentCompany.trim()) errs.currentCompany = 'Current company name is required';
    }

    if (form.resumeUrl && form.resumeUrl.trim()) {
      if (!isGoogleDriveUrl(form.resumeUrl.trim())) {
        errs.resumeUrl = 'Please provide a valid Google Drive link (e.g. https://drive.google.com/file/d/...)';
      }
    }

    if (form.paymentReceiptUrl && form.paymentReceiptUrl.trim()) {
      if (!isGoogleDriveUrl(form.paymentReceiptUrl.trim())) {
        errs.paymentReceiptUrl = 'Please provide a valid Google Drive link (e.g. https://drive.google.com/file/d/...)';
      }
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError('');
    if (!validate()) {
      setSubmitError('Please correct the highlighted errors before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      await submitProfileCompletion({
        ...form,
        age: Number(form.age),
      });
      navigate('/courses', { replace: true });
    } catch (err) {
      setSubmitError(toErrorMessage(err, 'Failed to save onboarding details. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (student && student.role !== 'admin' && student.profileCompleted) {
    return <Navigate to="/courses" replace />;
  }

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Header Branding */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary-100 text-primary-700 text-xs font-semibold uppercase tracking-wider">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Learner Onboarding &amp; Profile</span>
          </div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">
            Comprehensive Learner Profile
          </h1>
          <p className="text-sm text-slate-600 max-w-xl mx-auto">
            Please complete your personal, educational, professional, and verification details below. This enables payment verification, 3-tier package authorization, and customized career guidance.
          </p>
        </div>

        {/* 3-Step Onboarding Pipeline Indicator */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div
              className={`flex items-start gap-3 p-3 rounded-xl border transition-colors ${
                submitted ? 'bg-emerald-50 border-emerald-200' : 'bg-primary-50 border-primary-200'
              }`}
            >
              <div
                className={`p-2 rounded-lg ${
                  submitted ? 'bg-emerald-600 text-white' : 'bg-primary-600 text-white'
                }`}
              >
                {submitted ? <CheckCircle2 className="h-4 w-4" /> : <User className="h-4 w-4" />}
              </div>
              <div className="text-xs">
                <span className="font-bold text-slate-900 block">1. Profile &amp; Documents</span>
                <span className={submitted ? 'text-emerald-700 font-medium' : 'text-primary-700 font-medium'}>
                  {submitted ? 'Submitted' : 'In Progress'}
                </span>
              </div>
            </div>

            <div
              className={`flex items-start gap-3 p-3 rounded-xl border transition-colors ${
                activationData?.paymentStatus === 'verified'
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div
                className={`p-2 rounded-lg ${
                  activationData?.paymentStatus === 'verified'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                <Clock className="h-4 w-4" />
              </div>
              <div className="text-xs">
                <span className="font-bold text-slate-900 block">2. Payment Verification</span>
                <span
                  className={
                    activationData?.paymentStatus === 'verified'
                      ? 'text-emerald-700 font-medium'
                      : 'text-slate-500'
                  }
                >
                  {activationData?.paymentStatus === 'verified' ? 'Payment Verified' : 'Awaiting Admin Review'}
                </span>
              </div>
            </div>

            <div
              className={`flex items-start gap-3 p-3 rounded-xl border transition-colors ${
                activationData?.isActivated
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div
                className={`p-2 rounded-lg ${
                  activationData?.isActivated ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
                }`}
              >
                <KeyRound className="h-4 w-4" />
              </div>
              <div className="text-xs">
                <span className="font-bold text-slate-900 block">3. Package Activation</span>
                <span className={activationData?.isActivated ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                  {activationData?.isActivated ? 'Courses Unlocked' : 'Single-use 4-Digit PIN'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Confirmation Status Banner when Details are Submitted */}
        {submitted ? (
          <div className="bg-white rounded-2xl border border-emerald-200 p-6 md:p-8 shadow-xs space-y-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-emerald-100 text-emerald-700 rounded-2xl shrink-0">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <div className="space-y-1">
                <h2 className="text-xl font-bold text-slate-900">
                  {activationData?.isActivated
                    ? 'Course Package Activated!'
                    : activationData?.status === 'pin_generated'
                    ? 'Activation PIN Ready!'
                    : 'Profile & Documents Submitted Successfully!'}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {activationData?.isActivated
                    ? 'Your device is authenticated and your course package is unlocked. You can start learning immediately.'
                    : activationData?.status === 'pin_generated'
                    ? 'Your payment has been verified and your 4-digit activation PIN was delivered to your LMS Notifications.'
                    : 'Your onboarding information has been recorded in the database. Our Admin team will review your payment receipt, assign your package, and generate your activation PIN.'}
                </p>
              </div>
            </div>

            {/* Profile Overview Card */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Submitted Profile Summary
                </h3>
                <button
                  type="button"
                  onClick={() => setSubmitted(false)}
                  className="text-xs font-semibold text-primary-600 hover:text-primary-700 underline"
                >
                  Edit / Update Profile
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-700">
                <div>
                  <span className="text-slate-500 block">Full Name:</span>
                  <span className="font-semibold text-slate-900">{form.name || student?.name}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Registered Email:</span>
                  <span className="font-mono text-slate-900">{student?.email}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Phone 1 (Primary):</span>
                  <span className="font-semibold text-slate-900">{form.phone || student?.phone}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Phone 2 (Secondary):</span>
                  <span className="text-slate-900">{form.phone2 || student?.phone2 || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Age:</span>
                  <span className="font-semibold text-slate-900">{form.age || student?.age || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Location:</span>
                  <span className="font-semibold text-slate-900">
                    {form.city || student?.city}, {form.country || student?.country || 'India'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Education:</span>
                  <span className="font-semibold text-slate-900">{form.education || student?.education}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Program Joining Date:</span>
                  <span className="font-semibold text-slate-900">
                    {form.programJoiningDate || (student?.programJoiningDate ? new Date(student.programJoiningDate).toISOString().split('T')[0] : null) || 'Not provided'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Employment Status:</span>
                  <span className="font-semibold text-slate-900">
                    {form.employmentStatus || student?.employmentStatus || 'Fresher'}
                  </span>
                </div>
                {form.currentCompany && (
                  <div>
                    <span className="text-slate-500 block">Current Company:</span>
                    <span className="font-semibold text-slate-900">{form.currentCompany}</span>
                  </div>
                )}
                {form.currentDesignation && (
                  <div>
                    <span className="text-slate-500 block">Designation:</span>
                    <span className="font-semibold text-slate-900">{form.currentDesignation}</span>
                  </div>
                )}
                {form.currentCtc && (
                  <div>
                    <span className="text-slate-500 block">Current CTC:</span>
                    <span className="font-semibold text-slate-900">{form.currentCtc}</span>
                  </div>
                )}
                {form.hasCareerGap && (
                  <div className="md:col-span-2">
                    <span className="text-slate-500 block">Career Gap:</span>
                    <span className="font-semibold text-slate-900">
                      Yes ({form.careerGapDuration}) {form.careerGapReason ? `— ${form.careerGapReason}` : ''}
                    </span>
                  </div>
                )}
              </div>

              {/* Document Links */}
              <div className="border-t border-slate-200 pt-3 flex flex-wrap items-center gap-3">
                {form.resumeUrl && isGoogleDriveUrl(form.resumeUrl) && (
                  <a
                    href={form.resumeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-primary-700 hover:bg-slate-50 shadow-2xs"
                  >
                    <FileText className="h-3.5 w-3.5 text-primary-600" />
                    <span>View Submitted Resume</span>
                    <ExternalLink className="h-3 w-3 text-slate-400" />
                  </a>
                )}
                {form.paymentReceiptUrl && isGoogleDriveUrl(form.paymentReceiptUrl) && (
                  <a
                    href={form.paymentReceiptUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-emerald-700 hover:bg-slate-50 shadow-2xs"
                  >
                    <Receipt className="h-3.5 w-3.5 text-emerald-600" />
                    <span>View Payment Receipt</span>
                    <ExternalLink className="h-3 w-3 text-slate-400" />
                  </a>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-primary-200 bg-primary-50/50 p-4 space-y-2">
              <div className="flex items-center gap-2 text-primary-900 font-semibold text-sm">
                <KeyRound className="h-4 w-4 text-primary-600" />
                <span>Next steps in your onboarding</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {activationData?.isActivated
                  ? 'Your courses and learning resources are unlocked. Click "Go to My Courses" below to access your curriculum.'
                  : activationData?.status === 'pin_generated'
                  ? 'Your 4-digit activation PIN is available in your LMS Notifications. Click "Enter Activation PIN" to complete device activation.'
                  : 'Once the Administrator verifies your payment and assigns your course package (Core Skills, Advanced Skills, or Full LMS), you will receive an LMS notification containing your individual 4-digit activation PIN.'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
              {activationData?.isActivated ? (
                <Button
                  variant="primary"
                  to="/my-courses"
                  className="w-full sm:w-auto flex items-center justify-center gap-2"
                  onClick={() => navigate('/my-courses')}
                >
                  <BookOpen className="h-4 w-4" />
                  <span>Go to My Courses</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              ) : (
                <Button
                  variant="primary"
                  to="/activate"
                  className="w-full sm:w-auto flex items-center justify-center gap-2"
                  onClick={() => navigate('/activate')}
                >
                  <KeyRound className="h-4 w-4" />
                  <span>Enter Activation PIN</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              )}
              <Button
                variant="outline"
                to="/notifications"
                className="w-full sm:w-auto"
                onClick={() => navigate('/notifications')}
              >
                Check LMS Notifications
              </Button>
              <button
                type="button"
                onClick={() => setSubmitted(false)}
                className="text-xs text-primary-600 hover:text-primary-700 underline py-2 sm:ml-auto"
              >
                Edit details
              </button>
            </div>
          </div>
        ) : (
          /* Multi-Section Comprehensive Onboarding Form */
          <div className="bg-white rounded-2xl border border-slate-200 p-6 md:p-8 shadow-xs">
            {submitError && (
              <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3 text-red-700 text-sm">
                <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
                <span>{submitError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-8">
              {/* ======================================================= */}
              {/* SECTION 1: PERSONAL INFORMATION                         */}
              {/* ======================================================= */}
              <div className="space-y-4">
                <div className="border-b border-slate-200 pb-2">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <User className="h-4 w-4 text-primary-600" />
                    <span>Section 1: Personal &amp; Contact Information</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Basic identification and contact details for official LMS record keeping.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Full Name */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Full Name <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={form.name}
                        onChange={setField('name')}
                        placeholder="e.g. Rahul Sharma"
                        className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 transition-colors ${
                          errors.name ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      />
                    </div>
                    {errors.name && <p className="text-xs text-red-600 mt-1">{errors.name}</p>}
                  </div>

                  {/* Email (Read-only) */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Registered Email <span className="text-slate-400 font-normal">(Read-only)</span>
                    </label>
                    <div className="relative">
                      <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="email"
                        value={student?.email || ''}
                        disabled
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-100 text-sm text-slate-500 cursor-not-allowed font-mono"
                      />
                    </div>
                  </div>

                  {/* Phone 1 */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Primary Phone Number <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="tel"
                        value={form.phone}
                        onChange={setField('phone')}
                        placeholder="e.g. +91 9876543210"
                        className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 transition-colors ${
                          errors.phone ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      />
                    </div>
                    {errors.phone && <p className="text-xs text-red-600 mt-1">{errors.phone}</p>}
                  </div>

                  {/* Phone 2 */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Secondary Phone Number <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <div className="relative">
                      <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="tel"
                        value={form.phone2}
                        onChange={setField('phone2')}
                        placeholder="e.g. +91 9123456789"
                        className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 transition-colors ${
                          errors.phone2 ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      />
                    </div>
                    {errors.phone2 && <p className="text-xs text-red-600 mt-1">{errors.phone2}</p>}
                  </div>

                  {/* Age */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Age <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="number"
                      min={16}
                      max={100}
                      value={form.age}
                      onChange={setField('age')}
                      placeholder="e.g. 24"
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 transition-colors ${
                        errors.age ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                      }`}
                    />
                    {errors.age && <p className="text-xs text-red-600 mt-1">{errors.age}</p>}
                  </div>

                  {/* City */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      City / Location <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={form.city}
                        onChange={setField('city')}
                        placeholder="e.g. Bangalore, Karnataka"
                        className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 transition-colors ${
                          errors.city ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      />
                    </div>
                    {errors.city && <p className="text-xs text-red-600 mt-1">{errors.city}</p>}
                  </div>

                  {/* Country */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Country <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Globe className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                      <select
                        value={form.country}
                        onChange={setField('country')}
                        className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 transition-colors ${
                          errors.country ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      >
                        {COUNTRIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    {errors.country && <p className="text-xs text-red-600 mt-1">{errors.country}</p>}
                  </div>

                  {/* Program Joining Date */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Program Joining Date <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Calendar className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="date"
                        value={form.programJoiningDate}
                        onChange={setField('programJoiningDate')}
                        className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 transition-colors ${
                          errors.programJoiningDate ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      />
                    </div>
                    {errors.programJoiningDate ? (
                      <p className="text-xs text-red-600 mt-1">{errors.programJoiningDate}</p>
                    ) : (
                      <p className="text-[11px] text-slate-500 mt-1">
                        Date you officially joined or are scheduled to join this program.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* ======================================================= */}
              {/* SECTION 2: EDUCATION                                    */}
              {/* ======================================================= */}
              <div className="space-y-4">
                <div className="border-b border-slate-200 pb-2">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <GraduationCap className="h-4 w-4 text-primary-600" />
                    <span>Section 2: Educational Background</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select your highest or current qualification level.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Highest Educational Qualification <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <GraduationCap className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                    <select
                      value={form.education}
                      onChange={setField('education')}
                      className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 transition-colors ${
                        errors.education ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <option value="">Select your education level...</option>
                      {EDUCATION_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  {errors.education && <p className="text-xs text-red-600 mt-1">{errors.education}</p>}
                </div>
              </div>

              {/* ======================================================= */}
              {/* SECTION 3: PROFESSIONAL INFORMATION                     */}
              {/* ======================================================= */}
              <div className="space-y-4">
                <div className="border-b border-slate-200 pb-2">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Briefcase className="h-4 w-4 text-primary-600" />
                    <span>Section 3: Professional Information &amp; Status</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Your current occupation, career gap status, and employment state.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Current Designation */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Current Designation / Title <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      value={form.currentDesignation}
                      onChange={setField('currentDesignation')}
                      placeholder="e.g. Associate Analyst / Trainee / Student"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                    />
                  </div>

                  {/* Employment Status */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Current Employment Status <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={form.employmentStatus}
                      onChange={setField('employmentStatus')}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                    >
                      {EMPLOYMENT_STATUSES.map((st) => (
                        <option key={st.value} value={st.value}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Career Gap Section */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-slate-800 block">Do you have a Career Gap?</span>
                      <span className="text-[11px] text-slate-500">
                        Indicate if you have taken a break between education or employment.
                      </span>
                    </div>
                    <div className="flex items-center gap-4">
                      <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-slate-700">
                        <input
                          type="radio"
                          name="careerGapOption"
                          checked={form.hasCareerGap === true}
                          onChange={() => setForm((prev) => ({ ...prev, hasCareerGap: true }))}
                          className="text-primary-600 focus:ring-primary-500"
                        />
                        Yes
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-slate-700">
                        <input
                          type="radio"
                          name="careerGapOption"
                          checked={form.hasCareerGap === false}
                          onChange={() =>
                            setForm((prev) => ({
                              ...prev,
                              hasCareerGap: false,
                              careerGapDuration: '',
                              careerGapReason: '',
                            }))
                          }
                          className="text-primary-600 focus:ring-primary-500"
                        />
                        No
                      </label>
                    </div>
                  </div>

                  {form.hasCareerGap && (
                    <div className="pt-2 grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-200">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                          Gap Duration <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={form.careerGapDuration}
                          onChange={setField('careerGapDuration')}
                          placeholder="e.g. 1 Year, 6 Months"
                          className={`w-full px-3.5 py-2 rounded-xl border text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 ${
                            errors.careerGapDuration ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                          }`}
                        />
                        {errors.careerGapDuration && (
                          <p className="text-xs text-red-600 mt-1">{errors.careerGapDuration}</p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                          Reason / Explanation <span className="text-slate-400 font-normal">(Optional)</span>
                        </label>
                        <input
                          type="text"
                          value={form.careerGapReason}
                          onChange={setField('careerGapReason')}
                          placeholder="e.g. Exam prep, health, family care"
                          className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* ======================================================= */}
              {/* SECTION 4: EMPLOYMENT DETAILS (DYNAMIC)                */}
              {/* ======================================================= */}
              {form.employmentStatus === 'Currently Employed' && (
                <div className="space-y-4">
                  <div className="border-b border-slate-200 pb-2">
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Building className="h-4 w-4 text-primary-600" />
                      <span>Section 4: Current Employment Details</span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Provide information about your active employer and compensation.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Current Company */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        Current Company Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={form.currentCompany}
                        onChange={setField('currentCompany')}
                        placeholder="e.g. Infosys, TCS, Cognizant, etc."
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 ${
                          errors.currentCompany ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      />
                      {errors.currentCompany && (
                        <p className="text-xs text-red-600 mt-1">{errors.currentCompany}</p>
                      )}
                    </div>

                    {/* Joining Date */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        Joining Date <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <div className="relative">
                        <Calendar className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                        <input
                          type="date"
                          value={form.joiningDate}
                          onChange={setField('joiningDate')}
                          className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                        />
                      </div>
                    </div>

                    {/* Current CTC */}
                    <div className="md:col-span-2">
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        Current CTC / Compensation <span className="text-slate-400 font-normal">(Optional, in ₹ LPA)</span>
                      </label>
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                          ₹
                        </span>
                        <input
                          type="text"
                          value={form.currentCtc}
                          onChange={setField('currentCtc')}
                          placeholder="e.g. 6.5 LPA or ₹6,50,000"
                          className="w-full pl-8 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Sensitive data: Compensation details are strictly confidential and visible only to authorized Administrators.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {(form.employmentStatus === 'Unemployed' || form.employmentStatus === 'Career Break') && (
                <div className="space-y-4">
                  <div className="border-b border-slate-200 pb-2">
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Building className="h-4 w-4 text-primary-600" />
                      <span>Section 4: Previous Employment Details</span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Share details about your previous work experience (if applicable).
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        Previous Company Name <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.previousCompany}
                        onChange={setField('previousCompany')}
                        placeholder="e.g. Wipro, HCL, etc."
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        Previous Designation <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.previousDesignation}
                        onChange={setField('previousDesignation')}
                        placeholder="e.g. Operations Executive / Analyst"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* ======================================================= */}
              {/* SECTION 5: DOCUMENTS VIA GOOGLE DRIVE                   */}
              {/* ======================================================= */}
              <div className="space-y-4">
                <div className="border-b border-slate-200 pb-2">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <FileText className="h-4 w-4 text-primary-600" />
                    <span>Section 5: Verification Documents (Google Drive)</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Upload your files to Google Drive, enable "Viewer access for anyone with the link", and paste the shareable URLs below.
                  </p>
                </div>

                <div className="space-y-5">
                  {/* Resume Link */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                        Resume Google Drive Link <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      {form.resumeUrl && isGoogleDriveUrl(form.resumeUrl) && (
                        <a
                          href={form.resumeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 hover:text-primary-700"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>View Resume Link</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Upload your latest resume to Google Drive, enable Viewer access for anyone with the link where appropriate, and paste the shareable link below.
                    </p>
                    <div className="relative">
                      <Link2 className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="url"
                        value={form.resumeUrl}
                        onChange={setField('resumeUrl')}
                        placeholder="https://drive.google.com/file/d/..."
                        className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 ${
                          errors.resumeUrl ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      />
                    </div>
                    {errors.resumeUrl && <p className="text-xs text-red-600 mt-1">{errors.resumeUrl}</p>}
                  </div>

                  {/* Payment Receipt Link */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                        Payment Receipt / Invoice Google Drive Link <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      {form.paymentReceiptUrl && isGoogleDriveUrl(form.paymentReceiptUrl) && (
                        <a
                          href={form.paymentReceiptUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:text-emerald-700"
                        >
                          <Receipt className="h-3.5 w-3.5" />
                          <span>View Receipt Link</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Upload your payment receipt or invoice to Google Drive, enable Viewer access for anyone with the link where appropriate, and paste the shareable link below.
                    </p>
                    <div className="relative">
                      <Receipt className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="url"
                        value={form.paymentReceiptUrl}
                        onChange={setField('paymentReceiptUrl')}
                        placeholder="https://drive.google.com/file/d/..."
                        className={`w-full pl-10 pr-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 ${
                          errors.paymentReceiptUrl ? 'border-red-300 bg-red-50/30' : 'border-slate-200 bg-white'
                        }`}
                      />
                    </div>
                    {errors.paymentReceiptUrl && (
                      <p className="text-xs text-red-600 mt-1">{errors.paymentReceiptUrl}</p>
                    )}

                    <div className="pt-2">
                      <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                        Payment Reference / Receipt Notes <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={form.paymentReceiptNotes}
                        onChange={setField('paymentReceiptNotes')}
                        placeholder="e.g. Paid ₹4,999 via UPI to Admin Axis Bank on 28th Nov"
                        className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* ======================================================= */}
              {/* SECTION 6: LEARNING OBJECTIVES & BACKGROUND             */}
              {/* ======================================================= */}
              <div className="space-y-4">
                <div className="border-b border-slate-200 pb-2">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-primary-600" />
                    <span>Section 6: Learning Goals &amp; Career Aspirations</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Help our mentor team tailor guidance to your personal career objectives.
                  </p>
                </div>

                <div className="space-y-4">
                  {/* Headline / Career Goal */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Professional Goal / Target Role <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      value={form.headline}
                      onChange={setField('headline')}
                      placeholder="e.g. Aspiring Senior Data Analyst / BI Developer"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                    />
                  </div>

                  {/* Learning Objectives */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Learning Objectives / Program Expectations <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <textarea
                      rows={3}
                      value={form.learningObjectives}
                      onChange={setField('learningObjectives')}
                      placeholder="What specific skills or career milestones do you hope to achieve through Analytics Avenue?"
                      className="w-full p-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 resize-none"
                    />
                  </div>
                </div>
              </div>

              {/* Submission Footer */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
                <p className="text-xs text-slate-500 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>Protected under Analytics Avenue LMS privacy &amp; access control standards.</span>
                </p>

                <Button
                  type="submit"
                  variant="primary"
                  disabled={submitting}
                  className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3"
                >
                  <span>{submitting ? 'Saving Information...' : 'Submit Profile & Documents'}</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
