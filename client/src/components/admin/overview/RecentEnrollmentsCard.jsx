import { Link } from 'react-router-dom';
import { UserCheck, Users } from 'lucide-react';
import { EmptyRow, Initials, Pill, timeAgo } from '../ui.jsx';

const STATUS_PILL = {
  Active: { tone: 'green', label: 'Active' },
  'Pending Activation': { tone: 'amber', label: 'Pending Activation' },
  Suspended: { tone: 'red', label: 'Suspended' },
};

function formatEnrolmentDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Responsive recent enrolments table listing learner name, program/package,
 * enrolment date, and activation status.
 */
export default function RecentEnrollmentsCard({ recentEnrollments = [] }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_2px_10px_rgba(16,24,39,0.04)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1F5F9] px-5 py-4 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#4361EE]/10 text-[#4361EE]">
            <UserCheck className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-[#101827]">Recent Enrollments</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">Latest confirmed learners and activation states</p>
          </div>
        </div>
        <Link
          to="/admin/learners?enrolment=enrolled"
          className="text-[13px] font-semibold text-[#4361EE] hover:text-[#3451D1]"
        >
          View all enrolled
        </Link>
      </div>

      {recentEnrollments.length === 0 ? (
        <EmptyRow icon={Users} title="No enrolments yet" description="Confirmed learners will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#F1F5F9] bg-[#F1F5F9]/60 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3 sm:px-6">Learner Name</th>
                <th className="px-4 py-3">Program / Package</th>
                <th className="px-4 py-3">Enrolment Date</th>
                <th className="px-5 py-3 text-right sm:px-6">Activation Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-[13px]">
              {recentEnrollments.map((row) => {
                const pill = STATUS_PILL[row.activationStatus] || {
                  tone: 'gray',
                  label: row.activationStatus || 'Unknown',
                };
                return (
                  <tr key={row.id} className="transition hover:bg-[#F1F5F9]/45">
                    <td className="px-5 py-3.5 sm:px-6">
                      <Link to={`/admin/learners/${row.id}`} className="flex items-center gap-3 group">
                        <Initials name={row.name} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#101827] group-hover:text-[#4361EE]">
                            {row.name}
                          </p>
                          <p className="truncate text-[11.5px] text-slate-500">{row.email}</p>
                        </div>
                      </Link>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center rounded-lg bg-[#F1F5F9] px-2.5 py-1 text-[12px] font-medium text-[#1E293B]">
                        {row.program}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 tabular-nums">
                      <span className="font-medium text-[#101827]">{formatEnrolmentDate(row.enrolledAt)}</span>
                      <span className="ml-2 text-[11.5px] text-slate-400">{timeAgo(row.enrolledAt)}</span>
                    </td>
                    <td className="px-5 py-3.5 text-right sm:px-6">
                      <Pill tone={pill.tone}>{pill.label}</Pill>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
