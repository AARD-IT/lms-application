import { Link } from 'react-router-dom';
import { ArrowRight, LogIn, UserPlus } from 'lucide-react';
import Modal from '../common/Modal.jsx';

/**
 * Authentication entry modal opened from the public landing page hero CTA
 * ("Sign Up / Login"). Routes visitors directly into the existing registration
 * or login flows while preserving existing auth routes and branding.
 */
export default function AuthEntryModal({ open, onClose }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Sign Up or Login to Analytics Avenue LMS"
      panelClassName="max-w-md p-6 sm:p-7"
    >
      <div className="space-y-5">
        <div>
          <span className="inline-flex items-center rounded-full bg-primary-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-primary-700">
            Analytics Avenue LMS
          </span>
          <h2 className="mt-3 text-xl font-bold text-[#101827]">
            Sign Up or Login
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
            New to Analytics Avenue? Create your learner account in under a minute, or log in to resume your courses.
          </p>
        </div>

        <div className="space-y-3">
          <Link
            to="/register"
            onClick={onClose}
            className="group flex items-center justify-between gap-4 rounded-xl bg-[#4361EE] px-4 py-3.5 text-white shadow-sm transition hover:bg-[#3651D4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE] focus-visible:ring-offset-2"
          >
            <div className="flex items-center gap-3.5">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white/15">
                <UserPlus className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-semibold">Sign Up — Create Account</p>
                <p className="text-xs text-white/85">New learner registration</p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>

          <Link
            to="/login?redirect=%2Fdashboard"
            onClick={onClose}
            className="group flex items-center justify-between gap-4 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-3.5 text-[#101827] transition hover:border-[#4361EE]/40 hover:bg-[#F1F5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE] focus-visible:ring-offset-2"
          >
            <div className="flex items-center gap-3.5">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#101827] text-white">
                <LogIn className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#101827]">Login to Dashboard</p>
                <p className="text-xs text-[#475569]">Existing learner or admin sign in</p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#475569] transition-transform group-hover:translate-x-0.5 group-hover:text-[#4361EE]" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </Modal>
  );
}
