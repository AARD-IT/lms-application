import { useEffect, useState } from 'react';
import { LayoutDashboard, Users } from 'lucide-react';
import { getAdminOverview, toErrorMessage } from '../../api/client';
import { usePageMeta } from '../../components/layout/DashboardLayout.jsx';
import Button from '../../components/common/Button.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert, LoadingRow, PageHeader } from '../../components/admin/ui.jsx';
import KpiCardRow from '../../components/admin/overview/KpiCardRow.jsx';
import EnrollmentActivationTrendCard from '../../components/admin/overview/EnrollmentActivationTrendCard.jsx';
import LearnerStatusDonutCard from '../../components/admin/overview/LearnerStatusDonutCard.jsx';
import EnrollmentByProgramCard from '../../components/admin/overview/EnrollmentByProgramCard.jsx';
import CourseEnrollmentsChartCard from '../../components/admin/overview/CourseEnrollmentsChartCard.jsx';
import PaymentOverviewCard from '../../components/admin/overview/PaymentOverviewCard.jsx';
import CourseProgressCard from '../../components/admin/overview/CourseProgressCard.jsx';
import RecentEnrollmentsCard from '../../components/admin/overview/RecentEnrollmentsCard.jsx';
import KeyInsightsCard from '../../components/admin/overview/KeyInsightsCard.jsx';

/** Admin home: redesigned analytical overview strictly scoped to the inner dashboard content area. */
export default function AdminOverview() {
  const { student, isSuperAdmin } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  usePageMeta('Dashboard', 'Everything happening across the platform.');

  useEffect(() => {
    getAdminOverview()
      .then((overview) => setData(overview))
      .catch((err) => setError(toErrorMessage(err)));
  }, []);

  const firstName = (student?.name || '').split(' ')[0];
  const enrolments = data?.enrolments || {};

  return (
    <div className="space-y-6">
      <PageHeader
        icon={LayoutDashboard}
        title={`Welcome back${firstName ? `, ${firstName}` : ''}`}
        description="Enrolments, learner activations, course progress and verified collections at a glance."
        actions={
          <>
            <Button to="/admin/learners" variant="secondary" size="sm">
              <Users className="h-4 w-4" aria-hidden="true" />
              Learners
            </Button>
            <Button to="/admin/notifications" size="sm">
              Send notification
            </Button>
          </>
        }
      />

      <Alert tone="error">{error}</Alert>

      {!data ? (
        !error && (
          <div className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_2px_10px_rgba(16,24,39,0.04)]">
            <LoadingRow label="Loading dashboard…" />
          </div>
        )
      ) : (
        <>
          {/* 1. Six KPI metric cards in one row on desktop */}
          <KpiCardRow data={data} isSuperAdmin={isSuperAdmin} />

          {/* 2. Enrollment & Activation Trend (7d / 30d / 90d) + Learner Status Donut */}
          <div className="grid gap-6 xl:grid-cols-[1.45fr_1fr]">
            <EnrollmentActivationTrendCard trends={data.trends} />
            <LearnerStatusDonutCard breakdown={data.learnerStatusBreakdown} />
          </div>

          {/* 3. Course Enrollments Over Time (Area/Line) + Enrollment by Program (Horizontal Bars) */}
          <div className="grid gap-6 xl:grid-cols-[1.25fr_1fr]">
            <CourseEnrollmentsChartCard
              trends={data.trends}
              totalCourseEnrolments={enrolments.totalCourseEnrolments ?? 0}
            />
            <EnrollmentByProgramCard
              programs={data.programBreakdown || []}
              enrolledTotal={enrolments.totalLearners ?? 0}
            />
          </div>

          {/* 4. Payment Overview + Course Progress + Key Insights */}
          <div className="grid gap-6 lg:grid-cols-3">
            <PaymentOverviewCard payments={data.payments} comparisons={data.comparisons} />
            <CourseProgressCard summary={data.courseProgressSummary} />
            <KeyInsightsCard data={data} />
          </div>

          {/* 5. Recent Enrollments Table */}
          <RecentEnrollmentsCard recentEnrollments={data.recentEnrollments || []} />
        </>
      )}
    </div>
  );
}
