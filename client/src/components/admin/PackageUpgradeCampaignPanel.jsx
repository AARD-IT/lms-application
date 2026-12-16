import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Search, Send, Sparkles } from 'lucide-react';
import {
  getUpgradeCampaignCandidates,
  sendPackageUpgradeCampaign,
  toErrorMessage,
} from '../../api/client';
import Button from '../common/Button.jsx';
import { AdminTabs, EmptyRow, LoadingRow, Panel, Pill, formatMoney, useFlash } from './ui.jsx';

const DEFAULT_CAMPAIGN_TEMPLATES = {
  basic_lms: {
    title: 'Complete Your Learning Package Upgrade',
    message:
      'You are currently enrolled in the Basic LMS package. Complete your eligible outstanding payment or contact our admissions team to explore upgrading your access to the Full LMS package, including Statistics, Workshop, Data Science and Generative AI.',
  },
  partial_lms: {
    title: 'Upgrade to Full LMS',
    message:
      'You currently have access to the Partial LMS package. Complete your eligible remaining payment or contact our admissions team to upgrade to Full LMS and unlock Data Science and Generative AI learning resources along with your existing courses.',
  },
};

export default function PackageUpgradeCampaignPanel() {
  const flash = useFlash();
  const showError = flash.error;

  const [tier, setTier] = useState('basic_lms');
  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [title, setTitle] = useState(DEFAULT_CAMPAIGN_TEMPLATES.basic_lms.title);
  const [message, setMessage] = useState(DEFAULT_CAMPAIGN_TEMPLATES.basic_lms.message);
  const [forceResend, setForceResend] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    return getUpgradeCampaignCandidates({ packageTier: tier, search: search.trim() || undefined })
      .then((res) => {
        setData(res);
        setSelectedIds([]);
      })
      .catch((err) => showError(toErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [tier, search, showError]);

  useEffect(() => {
    const t = DEFAULT_CAMPAIGN_TEMPLATES[tier];
    if (t) {
      setTitle(t.title);
      setMessage(t.message);
    }
  }, [tier]);

  useEffect(() => {
    const id = setTimeout(() => load(), 180);
    return () => clearTimeout(id);
  }, [load]);

  const candidates = data?.learners || [];
  const counts = data?.packageCounts || {};

  const toggleAll = () => {
    if (selectedIds.length === candidates.length) setSelectedIds([]);
    else setSelectedIds(candidates.map((c) => c.studentId));
  };

  const toggleOne = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!selectedIds.length) {
      flash.error('Select at least one eligible learner.');
      return;
    }
    setSending(true);
    try {
      const res = await sendPackageUpgradeCampaign({
        targetPackageTier: tier,
        studentIds: selectedIds,
        title,
        message,
        forceResend,
      });
      flash.success(
        `Upgrade campaign sent to ${res.sentCount} learner(s)${
          res.skippedDuplicateCount ? ` (${res.skippedDuplicateCount} already notified skipped)` : ''
        }.`
      );
      await load();
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {flash.node}

      <Panel
        icon={Sparkles}
        title="Full LMS Package Upgrade Campaigns"
        description="Target eligible Basic LMS or Partial LMS learners with package upgrade notifications. Full LMS learners are strictly excluded."
        bodyClassName=""
      >
        <div className="flex flex-col gap-3 border-b border-ink-100 bg-[#F1F5F9]/70 px-5 py-3.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <AdminTabs
            value={tier}
            onChange={setTier}
            tabs={[
              { value: 'basic_lms', label: 'Basic LMS Learners', count: counts.basic_lms || 0 },
              { value: 'partial_lms', label: 'Partial LMS Learners', count: counts.partial_lms || 0 },
            ]}
          />

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search eligible learners…"
              className="w-full rounded-lg border border-ink-200 bg-white py-2 pl-9 pr-3 text-sm text-[#101827] placeholder:text-ink-400 focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/20"
            />
          </div>
        </div>

        <form onSubmit={handleSend} className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[1fr_1.15fr]">
          <div className="space-y-4">
            <div>
              <label className="field-label">Campaign Title</label>
              <input
                type="text"
                required
                className="field-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div>
              <label className="field-label">Upgrade Notification Message</label>
              <textarea
                required
                className="field-input min-h-[125px]"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-[#1E293B]">
              <input
                type="checkbox"
                checked={forceResend}
                onChange={(e) => setForceResend(e.target.checked)}
                className="h-4 w-4 rounded border-ink-300 text-[#4361EE]"
              />
              Allow resending even if this learner already received an earlier upgrade notice
            </label>

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs font-medium text-ink-500">
                {selectedIds.length} of {candidates.length} selected
              </span>
              <Button type="submit" loading={sending} disabled={sending || selectedIds.length === 0} className="bg-[#7C3AED] hover:bg-[#6D28D9]">
                <Send className="h-4 w-4" aria-hidden="true" />
                Send Upgrade Campaign
              </Button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-ink-100">
            <div className="flex items-center justify-between border-b border-ink-100 bg-[#101827] px-4 py-2.5 text-xs font-semibold text-white">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={candidates.length > 0 && selectedIds.length === candidates.length}
                  onChange={toggleAll}
                  className="h-3.5 w-3.5 rounded"
                />
                Eligible {tier === 'basic_lms' ? 'Basic LMS' : 'Partial LMS'} Learners ({candidates.length})
              </label>
              <span className="text-[11px] text-ink-300">Full LMS price: {formatMoney(candidates[0]?.upgradeFullPrice || 60000)}</span>
            </div>

            {loading ? (
              <LoadingRow label="Loading eligible learners…" />
            ) : candidates.length === 0 ? (
              <EmptyRow
                icon={ArrowUpRight}
                title="No eligible learners found"
                description="Learners on Full LMS already have full access and are excluded automatically."
              />
            ) : (
              <ul className="max-h-[340px] divide-y divide-ink-100 overflow-y-auto bg-white">
                {candidates.map((learner) => {
                  const checked = selectedIds.includes(learner.studentId);
                  return (
                    <li key={learner.studentId}>
                      <label className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm transition hover:bg-[#F1F5F9]/60">
                        <div className="flex min-w-0 items-center gap-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleOne(learner.studentId)}
                            className="h-4 w-4 shrink-0 rounded border-ink-300 text-[#4361EE]"
                          />
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[#101827]">{learner.name}</p>
                            <p className="truncate text-xs text-ink-500">{learner.email}</p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {learner.outstandingAmount > 0 && (
                            <span className="text-xs font-semibold text-amber-700">
                              Due {formatMoney(learner.outstandingAmount)}
                            </span>
                          )}
                          {learner.upgradeCampaignAlreadySent ? (
                            <Pill tone="green">
                              <CheckCircle2 className="h-3 w-3" />
                              Notified
                            </Pill>
                          ) : (
                            <Pill tone="blue">Eligible</Pill>
                          )}
                        </div>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </form>
      </Panel>
    </div>
  );
}
