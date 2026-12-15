import { useEffect, useState } from 'react';
import {
  GraduationCap,
  History,
  Layers,
  RotateCcw,
  Search,
  ShieldAlert,
  UserCog,
} from 'lucide-react';
import { getActivity, toErrorMessage } from '../../api/client';
import { usePageMeta } from '../../components/layout/DashboardLayout.jsx';
import Button from '../../components/common/Button.jsx';
import {
  Alert,
  EmptyRow,
  FilterBar,
  FilterField,
  LoadingRow,
  PageHeader,
  Panel,
  Pill,
  formatDate,
} from '../../components/admin/ui.jsx';

/**
 * Admin → Activity log: append-only audit log organized into All Activities,
 * Admin Activity, Learner Activity, and Security Activity tabs.
 */

const TABS = [
  { id: 'all', label: 'All Activities', icon: Layers, empty: 'No activity records match these filters.' },
  { id: 'admin', label: 'Admin Activity', icon: UserCog, empty: 'No admin actions found for these filters.' },
  { id: 'learner', label: 'Learner Activity', icon: GraduationCap, empty: 'No learner activities found for these filters.' },
  { id: 'security', label: 'Security Activity', icon: ShieldAlert, empty: 'No security events found for these filters.' },
];

const CATEGORIES = [
  ['pricing', 'Pricing', 'amber'],
  ['publishing', 'Publishing', 'blue'],
  ['enrolment', 'Enrolment', 'green'],
  ['payment', 'Payment', 'amber'],
  ['learner', 'Learner', 'blue'],
  ['course', 'Course', 'blue'],
  ['task', 'Task', 'blue'],
  ['certificate', 'Certificate', 'green'],
  ['support', 'Support', 'blue'],
  ['auth', 'Auth', 'gray'],
  ['settings', 'Settings', 'gray'],
  ['team', 'Team', 'gray'],
  ['security', 'Security', 'red'],
];
const CATEGORY_META = Object.fromEntries(CATEGORIES.map(([value, label, tone]) => [value, { label, tone }]));

const ACTOR_BADGE = {
  admin: { label: 'Admin', tone: 'blue' },
  learner: { label: 'Learner', tone: 'green' },
  system: { label: 'System', tone: 'gray' },
  unknown: { label: 'Unknown', tone: 'amber' },
};

const GROUP_BADGE = {
  admin: { label: 'Admin', tone: 'blue' },
  learner: { label: 'Learner', tone: 'green' },
  security: { label: 'Security', tone: 'red' },
};

const EMPTY_FILTERS = { category: '', actorType: '', search: '', from: '', to: '' };

export default function AdminActivity() {
  const [activeTab, setActiveTab] = useState('all');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({
    entries: [],
    total: 0,
    page: 1,
    pages: 1,
    counts: { all: 0, admin: 0, learner: 0, security: 0 },
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  usePageMeta('Activity log', 'Admin, learner, and security audit trail.');

  useEffect(() => {
    const id = setTimeout(() => {
      setFilters((prev) => (prev.search === query.trim() ? prev : { ...prev, search: query.trim() }));
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const params = Object.fromEntries(
      Object.entries({ group: activeTab, ...filters, page }).filter(([, v]) => v)
    );
    getActivity(params)
      .then((result) => {
        if (cancelled) return;
        setData({
          entries: result.entries || [],
          total: result.total || 0,
          page: result.page || 1,
          pages: result.pages || 1,
          counts: result.counts || { all: result.total || 0, admin: 0, learner: 0, security: 0 },
        });
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(toErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, filters, page]);

  const setFilter = (key) => (event) => {
    setFilters((prev) => ({ ...prev, [key]: event.target.value }));
    setPage(1);
  };

  const resetFilters = () => {
    setQuery('');
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    filters.category || filters.actorType || filters.search || filters.from || filters.to
  );

  const currentTab = TABS.find((t) => t.id === activeTab) || TABS[0];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={History}
        title="Activity log"
        description="Structured audit trail across Admin, Learner, and Security activities with historical records preserved."
      />

      <Alert tone="error">{error}</Alert>

      {/* Category tabs */}
      <div
        role="tablist"
        aria-label="Activity log categories"
        className="flex flex-wrap gap-2 border-b border-ink-100 pb-3"
      >
        {TABS.map((tab) => {
          const TabIcon = tab.icon;
          const isSelected = activeTab === tab.id;
          const tabCount = data.counts?.[tab.id] ?? 0;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => {
                setActiveTab(tab.id);
                setPage(1);
              }}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-[13px] font-medium transition ${
                isSelected
                  ? 'border-primary-600 bg-primary-600 text-white shadow-sm'
                  : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-surface-muted'
              }`}
            >
              <TabIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                  isSelected ? 'bg-white/20 text-white' : 'bg-ink-100 text-ink-700'
                }`}
              >
                {tabCount}
              </span>
            </button>
          );
        })}
      </div>

      <Panel
        icon={currentTab.icon}
        title={`${currentTab.label} · ${data.total} ${data.total === 1 ? 'entry' : 'entries'}`}
        bodyClassName=""
      >
        <FilterBar>
          <FilterField label="Search" className="lg:flex-1">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-primary-400"
                aria-hidden="true"
              />
              <input
                type="search"
                className="admin-field w-full pl-9"
                placeholder="Search actor name, email, or activity description"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </FilterField>

          <FilterField label="Actor type" className="lg:w-40">
            <select className="admin-field" value={filters.actorType} onChange={setFilter('actorType')}>
              <option value="">All actors</option>
              <option value="admin">Admin</option>
              <option value="learner">Learner</option>
              <option value="system">System</option>
              <option value="unknown">Unknown</option>
            </select>
          </FilterField>

          <FilterField label="Category" className="lg:w-44">
            <select className="admin-field" value={filters.category} onChange={setFilter('category')}>
              <option value="">All categories</option>
              {CATEGORIES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </FilterField>

          <FilterField label="From" className="lg:w-36">
            <input type="date" className="admin-field" value={filters.from} onChange={setFilter('from')} />
          </FilterField>

          <FilterField label="To" className="lg:w-36">
            <input type="date" className="admin-field" value={filters.to} onChange={setFilter('to')} />
          </FilterField>

          {hasActiveFilters && (
            <div className="flex items-end">
              <Button size="sm" variant="secondary" onClick={resetFilters}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </Button>
            </div>
          )}
        </FilterBar>

        {loading && !data.entries.length ? (
          <LoadingRow label="Loading activity…" />
        ) : data.entries.length === 0 ? (
          <EmptyRow icon={currentTab.icon} title={currentTab.empty} />
        ) : (
          <div className="overflow-x-auto">
            <table className="admin-table min-w-[54rem]">
              <thead>
                <tr>
                  <th>Date &amp; time</th>
                  <th>Actor</th>
                  <th>Classification</th>
                  <th>Activity &amp; affected record</th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((entry) => {
                  const catMeta = CATEGORY_META[entry.category] || { label: entry.category, tone: 'gray' };
                  const actorMeta = ACTOR_BADGE[entry.actorType] || ACTOR_BADGE.unknown;
                  const groupMeta = GROUP_BADGE[entry.activityGroup] || GROUP_BADGE.admin;
                  const targetHint = entry.entityType
                    ? `${entry.entityType}${entry.entityId ? ` · ${String(entry.entityId).slice(-8)}` : ''}`
                    : '';

                  return (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap text-[12.5px] tabular-nums text-ink-600">
                        {formatDate(entry.createdAt, true)}
                      </td>

                      <td>
                        <div className="flex items-center gap-2">
                          <p className="text-[13px] font-medium text-ink-900">
                            {entry.actorName || actorMeta.label}
                          </p>
                          <Pill tone={actorMeta.tone}>{actorMeta.label}</Pill>
                        </div>
                        {entry.actorEmail ? (
                          <p className="mt-0.5 text-[11.5px] text-ink-400">{entry.actorEmail}</p>
                        ) : null}
                      </td>

                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {activeTab === 'all' && (
                            <Pill tone={groupMeta.tone}>{groupMeta.label}</Pill>
                          )}
                          <Pill tone={catMeta.tone}>{catMeta.label}</Pill>
                        </div>
                      </td>

                      <td className="text-[13px] text-ink-800">
                        <p>{entry.summary}</p>
                        {(targetHint || entry.action) && (
                          <p className="mt-0.5 text-[11.5px] text-ink-400">
                            {entry.action}
                            {targetHint ? ` · ${targetHint}` : ''}
                          </p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {data.pages > 1 && (
          <div className="flex items-center justify-between border-t border-ink-100 px-6 py-3 text-[13px] text-ink-600">
            <span className="tabular-nums">
              Page {data.page} of {data.pages} ({data.total} total)
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Newer
              </Button>
              <Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
                Older
              </Button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
