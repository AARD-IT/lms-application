import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CalendarCheck, CheckCircle2, Loader2 } from 'lucide-react';
import Modal from '../common/Modal.jsx';
import { getEnquiryOptions, submitConsultation } from '../../api/client';
import { useAuth } from '../../context/AuthContext.jsx';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DIGITS = /^\+?[\d\s()-]{7,20}$/;

const FALLBACK_STATUSES = [
  'Student',
  'Fresher / job seeker',
  'Working professional',
  'Career break',
  'Business owner / freelancer',
];

const COUNTRY_CODES = ['+91', '+1', '+44', '+61', '+65', '+971', '+966', '+974', '+965', '+968', '+60', '+49'];

const INITIAL_FORM = {
  name: '',
  email: '',
  countryCode: '+91',
  phone: '',
  careerStatus: '',
  designation: '',
  city: '',
  alternatePhone: '',
  message: '',
  website: '',
};

const validNumber = (value) => DIGITS.test(value.trim()) && value.replace(/\D/g, '').length >= 7;

function Field({ id, label, required, error, children }) {
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2">
        <label htmlFor={id} className="block text-[14px] font-semibold text-[#101827]">
          {label}
          {required && <span className="ml-1 text-red-500" aria-hidden="true">*</span>}
        </label>
        {error && (
          <p id={`${id}-error`} className="text-xs font-medium text-red-600">
            {error}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

const inputClass = (error, width = 'w-full') =>
  `h-11 ${width} rounded-xl border bg-white px-3.5 text-[14px] text-[#101827] placeholder:text-[#94A3B8] transition focus:outline-none focus:ring-2 ${
    error
      ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
      : 'border-[#CBD5E1] focus:border-[#4361EE] focus:ring-[#4361EE]/20'
  }`;

/**
 * One-to-One Consultation booking modal triggered from the landing page CTA.
 * Syncs submissions directly via backend API to the configured Google Sheet.
 */
export default function ConsultationModal({ open, onClose }) {
  const { student } = useAuth();
  const [form, setForm] = useState(INITIAL_FORM);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [careerStatuses, setCareerStatuses] = useState(FALLBACK_STATUSES);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setForm({
      ...INITIAL_FORM,
      name: student?.name || '',
      email: student?.email || '',
      phone: student?.phone || '',
      city: student?.city || '',
    });
    setErrors({});
    setSubmitError('');
    setSuccessMsg('');
    inFlightRef.current = false;

    getEnquiryOptions()
      .then((data) => {
        if (Array.isArray(data?.careerStatuses) && data.careerStatuses.length > 0) {
          setCareerStatuses(data.careerStatuses);
        }
      })
      .catch(() => {});
  }, [open, student]);

  const set = (key) => (event) => {
    setForm((prev) => ({ ...prev, [key]: event.target.value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
    if (submitError) setSubmitError('');
  };

  const validate = () => {
    const next = {};
    if (form.name.trim().length < 2) next.name = 'Enter your full name';
    if (!EMAIL.test(form.email.trim())) next.email = 'Enter a valid email';
    if (!validNumber(form.phone)) next.phone = 'Enter a valid phone number';
    if (!form.careerStatus) next.careerStatus = 'Select your status';
    if (form.city.trim().length < 2) next.city = 'Enter your location';
    if (!validNumber(form.alternatePhone)) next.alternatePhone = 'Enter a valid number';
    if (form.message.trim().length < 3) next.message = form.message.trim() ? 'Too short' : 'Required';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (inFlightRef.current || submitting) return;
    setSubmitError('');
    if (!validate()) return;

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const cleanPhone = form.phone.trim();
      const fullPhone = cleanPhone.startsWith('+') ? cleanPhone : `${form.countryCode} ${cleanPhone}`;
      const { countryCode: _skip, ...payload } = form;
      const res = await submitConsultation({
        ...payload,
        phone: fullPhone,
        program: 'One-to-One Consultation',
      });
      setSuccessMsg(
        res?.message ||
          'Your consultation request has been submitted successfully. Our team will contact you within 24 hours.'
      );
      setForm(INITIAL_FORM);
    } catch {
      // Preserve entered fields on failure as required
      setSubmitError('Unable to submit your request right now. Please try again.');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const describe = (key) => (errors[key] ? `consult-${key}-error` : undefined);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      label="Book Your One-to-One Consultation"
      panelClassName="max-w-4xl p-0"
    >
      <div
        className="h-1.5 w-full"
        style={{ background: 'linear-gradient(90deg, #4361EE 0%, #7C3AED 55%, #06B6D4 100%)' }}
        aria-hidden="true"
      />

      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,36%)_minmax(0,1fr)]">
        <aside className="flex flex-col justify-center border-b border-[#E2E8F0] bg-[#F1F5F9] px-6 py-6 text-center sm:px-8 md:border-b-0 md:border-r md:py-8">
          <span className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-[#4361EE]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#4361EE]">
            Personal Guidance
          </span>
          <h2 className="mt-3 font-['Sora',sans-serif] text-2xl font-extrabold leading-snug text-[#101827] sm:text-[28px]">
            One-to-One{' '}
            <span className="inline-block rounded-md bg-[#4361EE] px-2.5 py-0.5 text-white">
              Consultation
            </span>
          </h2>
          <p className="mx-auto mt-3 max-w-xs text-sm leading-relaxed text-[#475569]">
            Speak directly with our Analytics Avenue admissions advisor for roadmap planning, course selection, and batch details.
          </p>
        </aside>

        <section className="px-6 py-6 sm:px-8 md:py-7">
          {successMsg ? (
            <div className="flex h-full flex-col items-center justify-center py-8 text-center">
              <CheckCircle2 className="h-14 w-14 text-emerald-500" aria-hidden="true" />
              <h3 className="mt-4 font-['Sora',sans-serif] text-2xl font-bold text-[#101827]">
                Consultation Booked!
              </h3>
              <p role="status" className="mt-3 max-w-md text-sm leading-relaxed text-[#475569]">
                {successMsg}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-6 rounded-xl bg-[#4361EE] px-8 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#3651D4]"
              >
                Close
              </button>
            </div>
          ) : (
            <>
              <h3 className="font-['Sora',sans-serif] text-2xl font-extrabold text-[#101827]">
                Book Your One-to-One Consultation
              </h3>
              <p className="mt-1 text-sm text-[#475569]">
                Fill in your details — our team will reach out within 24 hours.
              </p>

              <form onSubmit={handleSubmit} noValidate className="mt-5">
                {submitError && (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-700"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{submitError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
                  <Field id="consult-name" label="Name" required error={errors.name}>
                    <input
                      id="consult-name"
                      type="text"
                      required
                      disabled={submitting}
                      className={inputClass(errors.name)}
                      autoComplete="name"
                      maxLength={80}
                      placeholder="Your full name"
                      value={form.name}
                      onChange={set('name')}
                      aria-invalid={Boolean(errors.name)}
                      aria-describedby={describe('name')}
                    />
                  </Field>

                  <Field id="consult-email" label="Email" required error={errors.email}>
                    <input
                      id="consult-email"
                      type="email"
                      required
                      disabled={submitting}
                      className={inputClass(errors.email)}
                      autoComplete="email"
                      maxLength={120}
                      placeholder="your@email.com"
                      value={form.email}
                      onChange={set('email')}
                      aria-invalid={Boolean(errors.email)}
                      aria-describedby={describe('email')}
                    />
                  </Field>

                  <Field id="consult-phone" label="Phone" required error={errors.phone}>
                    <div className="flex gap-2">
                      <select
                        aria-label="Country code"
                        disabled={submitting}
                        className={`${inputClass(undefined, 'w-[5.75rem]')} shrink-0 !px-2.5`}
                        value={form.countryCode}
                        onChange={set('countryCode')}
                      >
                        {COUNTRY_CODES.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                      </select>
                      <input
                        id="consult-phone"
                        type="tel"
                        required
                        disabled={submitting}
                        className={inputClass(errors.phone, 'min-w-0 flex-1')}
                        autoComplete="tel-national"
                        maxLength={15}
                        placeholder="98765 43210"
                        value={form.phone}
                        onChange={set('phone')}
                        aria-invalid={Boolean(errors.phone)}
                        aria-describedby={describe('phone')}
                      />
                    </div>
                  </Field>

                  <Field id="consult-status" label="Status" required error={errors.careerStatus}>
                    <select
                      id="consult-status"
                      required
                      disabled={submitting}
                      className={inputClass(errors.careerStatus)}
                      value={form.careerStatus}
                      onChange={set('careerStatus')}
                      aria-invalid={Boolean(errors.careerStatus)}
                      aria-describedby={describe('careerStatus')}
                    >
                      <option value="">Select your status</option>
                      {careerStatuses.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field id="consult-designation" label="Designation">
                    <input
                      id="consult-designation"
                      type="text"
                      disabled={submitting}
                      className={inputClass()}
                      autoComplete="organization-title"
                      maxLength={100}
                      placeholder="Current designation (optional)"
                      value={form.designation}
                      onChange={set('designation')}
                    />
                  </Field>

                  <Field id="consult-city" label="Location" required error={errors.city}>
                    <input
                      id="consult-city"
                      type="text"
                      required
                      disabled={submitting}
                      className={inputClass(errors.city)}
                      autoComplete="address-level2"
                      maxLength={80}
                      placeholder="City, Country"
                      value={form.city}
                      onChange={set('city')}
                      aria-invalid={Boolean(errors.city)}
                      aria-describedby={describe('city')}
                    />
                  </Field>

                  <Field id="consult-alt" label="Alternative Number" required error={errors.alternatePhone}>
                    <input
                      id="consult-alt"
                      type="tel"
                      required
                      disabled={submitting}
                      className={inputClass(errors.alternatePhone)}
                      maxLength={15}
                      placeholder="Alternate number"
                      value={form.alternatePhone}
                      onChange={set('alternatePhone')}
                      aria-invalid={Boolean(errors.alternatePhone)}
                      aria-describedby={describe('alternatePhone')}
                    />
                  </Field>

                  <Field id="consult-summary" label="Brief Profile Summary" required error={errors.message}>
                    <input
                      id="consult-summary"
                      type="text"
                      required
                      disabled={submitting}
                      className={inputClass(errors.message)}
                      maxLength={1000}
                      placeholder="Share your goals or background"
                      value={form.message}
                      onChange={set('message')}
                      aria-invalid={Boolean(errors.message)}
                      aria-describedby={describe('message')}
                    />
                  </Field>
                </div>

                {/* Honeypot */}
                <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
                  <label htmlFor="consult-website">Website</label>
                  <input id="consult-website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} />
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex h-11 min-w-[140px] items-center justify-center gap-2 rounded-xl bg-[#4361EE] px-7 text-sm font-semibold text-white shadow-[0_8px_20px_-6px_rgba(67,97,238,0.55)] transition hover:bg-[#3651D4] disabled:cursor-not-allowed disabled:opacity-65"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                    )}
                    {submitting ? 'Booking…' : 'Book'}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onClose}
                    className="inline-flex h-11 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white px-5 text-sm font-semibold text-[#1E293B] transition hover:bg-[#F1F5F9] disabled:opacity-50"
                  >
                    Close
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}
