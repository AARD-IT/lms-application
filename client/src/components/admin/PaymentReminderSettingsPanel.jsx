import { useEffect, useState } from 'react';
import { BellRing, RotateCcw, Save, Settings } from 'lucide-react';
import { getPaymentReminderSettings, toErrorMessage, updatePaymentReminderSettings } from '../../api/client';
import Button from '../common/Button.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { LoadingRow, Panel, ReadOnlyNotice, Toggle, useFlash } from './ui.jsx';

const TEMPLATE_META = [
  { key: 'before_7', label: '7 Days Before Due Date' },
  { key: 'before_3', label: '3 Days Before Due Date' },
  { key: 'before_1', label: '1 Day Before Due Date' },
  { key: 'on_due', label: 'On Payment Due Date' },
  { key: 'overdue', label: 'Overdue Payment Reminder' },
];

const PLACEHOLDERS = ['{amount}', '{courseName}', '{dueDate}', '{learnerName}', '{daysRemaining}', '{daysOverdue}', '{paymentStatus}'];

const TIMEZONES = ['Asia/Kolkata', 'UTC', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York'];

export default function PaymentReminderSettingsPanel() {
  const { isSuperAdmin } = useAuth();
  const flash = useFlash();
  const showError = flash.error;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [defaults, setDefaults] = useState(null);
  const [form, setForm] = useState(null);
  const [daysInput, setDaysInput] = useState('7, 3, 1');

  useEffect(() => {
    setLoading(true);
    getPaymentReminderSettings()
      .then(({ config }) => {
        setForm({
          enabled: Boolean(config.enabled),
          timezone: config.timezone || 'Asia/Kolkata',
          dailyRunTime: config.dailyRunTime || '09:00',
          sendOnDueDate: config.sendOnDueDate !== false,
          firstOverdueDay: config.firstOverdueDay ?? 1,
          overdueRepeatDays: config.overdueRepeatDays ?? 3,
          maxOverdueReminders: config.maxOverdueReminders ?? 5,
          inAppEnabled: config.inAppEnabled !== false,
          emailEnabled: Boolean(config.emailEnabled),
          packageSettings: config.packageSettings || {
            basic_lms: { enabled: true, beforeDueDays: [7, 3, 1], maxOverdueReminders: 5 },
            partial_lms: { enabled: true, beforeDueDays: [7, 3, 1], maxOverdueReminders: 5 },
            full_lms: { enabled: true, beforeDueDays: [7, 3, 1], maxOverdueReminders: 5 },
          },
          templates: config.templates || {},
        });
        setDefaults(config.defaultTemplates || null);
        setDaysInput((config.beforeDueDays || [7, 3, 1]).join(', '));
      })
      .catch((err) => showError(toErrorMessage(err)))
      .finally(() => setLoading(false));
  }, [showError]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!isSuperAdmin || !form) return;
    setSaving(true);
    try {
      const parsedDays = daysInput
        .split(',')
        .map((d) => Number(d.trim()))
        .filter((d) => Number.isFinite(d) && d >= 1 && d <= 90);
      const { config } = await updatePaymentReminderSettings({
        ...form,
        beforeDueDays: parsedDays,
      });
      setDaysInput((config.beforeDueDays || [7, 3, 1]).join(', '));
      flash.success('Automated payment reminder schedule and templates saved.');
    } catch (err) {
      flash.error(toErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const resetTemplates = () => {
    if (!defaults) return;
    setForm((prev) => ({
      ...prev,
      templates: JSON.parse(JSON.stringify(defaults)),
    }));
  };

  if (loading || !form) {
    return (
      <div className="admin-card">
        <LoadingRow label="Loading payment reminder settings…" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {flash.node}
      {!isSuperAdmin && <ReadOnlyNotice />}

      <Panel
        icon={Settings}
        title="Schedule & Delivery Channels"
        description="Configure when daily automated payment reminders run and which notification channels are active."
      >
        <div className="divide-y divide-ink-100">
          <Toggle
            id="rem-enabled"
            label="Enable automatic payment due reminders"
            description="Runs automatically on the backend every day — no admin browser session required."
            checked={form.enabled}
            disabled={!isSuperAdmin}
            onChange={(checked) => setForm((f) => ({ ...f, enabled: checked }))}
          />
          <Toggle
            id="rem-inapp"
            label="In-app learner notification bell alerts"
            description="Delivers structured payment due alerts directly into the learner's LMS notification bell."
            checked={form.inAppEnabled}
            disabled={!isSuperAdmin}
            onChange={(checked) => setForm((f) => ({ ...f, inAppEnabled: checked }))}
          />
          <Toggle
            id="rem-email"
            label="Email payment reminders (optional)"
            description="Configured independently from in-app notifications. Off by default unless explicitly enabled."
            checked={form.emailEnabled}
            disabled={!isSuperAdmin}
            onChange={(checked) => setForm((f) => ({ ...f, emailEnabled: checked }))}
          />
          <Toggle
            id="rem-ondue"
            label="Send reminder on the due date"
            description="Triggers a 'Payment Due Today' alert on the exact calendar due date."
            checked={form.sendOnDueDate}
            disabled={!isSuperAdmin}
            onChange={(checked) => setForm((f) => ({ ...f, sendOnDueDate: checked }))}
          />
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="field-label" htmlFor="rem-time">Daily run time</label>
            <input
              id="rem-time"
              type="time"
              disabled={!isSuperAdmin}
              className="field-input"
              value={form.dailyRunTime}
              onChange={(e) => setForm((f) => ({ ...f, dailyRunTime: e.target.value }))}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="rem-tz">Schedule timezone</label>
            <select
              id="rem-tz"
              disabled={!isSuperAdmin}
              className="field-input"
              value={form.timezone}
              onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value }))}
            >
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="field-label" htmlFor="rem-before">Days before due date (comma-separated)</label>
            <input
              id="rem-before"
              type="text"
              disabled={!isSuperAdmin}
              className="field-input"
              value={daysInput}
              onChange={(e) => setDaysInput(e.target.value)}
              placeholder="7, 3, 1"
            />
          </div>

          <div>
            <label className="field-label" htmlFor="rem-first-over">First overdue reminder (days after due)</label>
            <input
              id="rem-first-over"
              type="number"
              min="1"
              max="30"
              disabled={!isSuperAdmin}
              className="field-input"
              value={form.firstOverdueDay}
              onChange={(e) => setForm((f) => ({ ...f, firstOverdueDay: Number(e.target.value) || 1 }))}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="rem-repeat-over">Overdue repeat interval (days)</label>
            <input
              id="rem-repeat-over"
              type="number"
              min="1"
              max="30"
              disabled={!isSuperAdmin}
              className="field-input"
              value={form.overdueRepeatDays}
              onChange={(e) => setForm((f) => ({ ...f, overdueRepeatDays: Number(e.target.value) || 3 }))}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="rem-max-over">Maximum overdue reminders</label>
            <input
              id="rem-max-over"
              type="number"
              min="0"
              max="30"
              disabled={!isSuperAdmin}
              className="field-input"
              value={form.maxOverdueReminders}
              onChange={(e) => setForm((f) => ({ ...f, maxOverdueReminders: Number(e.target.value) || 0 }))}
            />
          </div>
        </div>
      </Panel>

      <Panel
        icon={Settings}
        title="Package-Specific Reminder Overrides"
        description="Enable or customize reminder cadence independently for Basic LMS, Partial LMS, and Full LMS payment obligations."
      >
        <div className="grid gap-4 md:grid-cols-3">
          {[
            { key: 'basic_lms', label: 'Basic LMS' },
            { key: 'partial_lms', label: 'Partial LMS' },
            { key: 'full_lms', label: 'Full LMS' },
          ].map(({ key, label }) => {
            const pkg = form.packageSettings?.[key] || { enabled: true, beforeDueDays: [7, 3, 1], maxOverdueReminders: 5 };
            return (
              <div key={key} className="rounded-xl border border-ink-100 bg-[#F1F5F9]/50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#101827]">{label}</span>
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={pkg.enabled !== false}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        packageSettings: {
                          ...prev.packageSettings,
                          [key]: { ...pkg, enabled: e.target.checked },
                        },
                      }))
                    }
                    className="h-4 w-4 rounded border-ink-300 text-[#4361EE]"
                  />
                </div>
                <div>
                  <label className="field-label text-xs">Pre-due days</label>
                  <input
                    type="text"
                    disabled={!isSuperAdmin}
                    className="field-input text-xs"
                    value={(pkg.beforeDueDays || [7, 3, 1]).join(', ')}
                    onChange={(e) => {
                      const days = e.target.value
                        .split(',')
                        .map((n) => Number(n.trim()))
                        .filter((n) => Number.isFinite(n) && n >= 1 && n <= 90);
                      setForm((prev) => ({
                        ...prev,
                        packageSettings: {
                          ...prev.packageSettings,
                          [key]: { ...pkg, beforeDueDays: days },
                        },
                      }));
                    }}
                  />
                </div>
                <div>
                  <label className="field-label text-xs">Max overdue reminders</label>
                  <input
                    type="number"
                    min="0"
                    max="30"
                    disabled={!isSuperAdmin}
                    className="field-input text-xs"
                    value={pkg.maxOverdueReminders ?? 5}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        packageSettings: {
                          ...prev.packageSettings,
                          [key]: { ...pkg, maxOverdueReminders: Number(e.target.value) || 0 },
                        },
                      }))
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel
        icon={BellRing}
        title="Editable Reminder Templates"
        description="Dynamic placeholders are populated from each learner's real payment, installment and course records."
        actions={
          isSuperAdmin && defaults && (
            <Button type="button" size="sm" variant="secondary" onClick={resetTemplates}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset defaults
            </Button>
          )
        }
      >
        <div className="mb-5 flex flex-wrap items-center gap-1.5 rounded-xl border border-ink-100 bg-[#F1F5F9] px-3.5 py-2.5 text-xs text-[#1E293B]">
          <span className="font-semibold text-[#101827]">Placeholders:</span>
          {PLACEHOLDERS.map((tag) => (
            <code key={tag} className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#4361EE] ring-1 ring-ink-200/70">
              {tag}
            </code>
          ))}
        </div>

        <div className="space-y-4">
          {TEMPLATE_META.map(({ key, label }) => {
            const tpl = form.templates?.[key] || { title: '', message: '' };
            return (
              <div key={key} className="rounded-xl border border-ink-100 bg-white p-4">
                <p className="mb-3 text-sm font-semibold text-[#101827]">{label}</p>
                <div className="space-y-3">
                  <div>
                    <label className="field-label">Notification Title</label>
                    <input
                      type="text"
                      required
                      disabled={!isSuperAdmin}
                      className="field-input"
                      value={tpl.title}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          templates: {
                            ...prev.templates,
                            [key]: { ...tpl, title: e.target.value },
                          },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className="field-label">Message Body</label>
                    <textarea
                      required
                      disabled={!isSuperAdmin}
                      className="field-input min-h-[78px]"
                      value={tpl.message}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          templates: {
                            ...prev.templates,
                            [key]: { ...tpl, message: e.target.value },
                          },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {isSuperAdmin && (
          <div className="mt-6 flex justify-end">
            <Button type="submit" loading={saving} className="bg-[#4361EE] hover:bg-[#3451D1]">
              <Save className="h-4 w-4" aria-hidden="true" />
              Save Reminder Settings
            </Button>
          </div>
        )}
      </Panel>

      <Panel
        icon={Settings}
        title="Package-Specific Reminder Overrides"
        description="Enable or customize reminder cadence independently for Basic LMS, Partial LMS, and Full LMS payment obligations."
      >
        <div className="grid gap-4 md:grid-cols-3">
          {[
            { key: 'basic_lms', label: 'Basic LMS' },
            { key: 'partial_lms', label: 'Partial LMS' },
            { key: 'full_lms', label: 'Full LMS' },
          ].map(({ key, label }) => {
            const pkg = form.packageSettings?.[key] || { enabled: true, beforeDueDays: [7, 3, 1], maxOverdueReminders: 5 };
            return (
              <div key={key} className="rounded-xl border border-ink-100 bg-[#F1F5F9]/50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#101827]">{label}</span>
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={pkg.enabled !== false}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        packageSettings: {
                          ...prev.packageSettings,
                          [key]: { ...pkg, enabled: e.target.checked },
                        },
                      }))
                    }
                    className="h-4 w-4 rounded border-ink-300 text-[#4361EE]"
                  />
                </div>
                <div>
                  <label className="field-label text-xs">Pre-due days</label>
                  <input
                    type="text"
                    disabled={!isSuperAdmin}
                    className="field-input text-xs"
                    value={(pkg.beforeDueDays || [7, 3, 1]).join(', ')}
                    onChange={(e) => {
                      const days = e.target.value
                        .split(',')
                        .map((n) => Number(n.trim()))
                        .filter((n) => Number.isFinite(n) && n >= 1 && n <= 90);
                      setForm((prev) => ({
                        ...prev,
                        packageSettings: {
                          ...prev.packageSettings,
                          [key]: { ...pkg, beforeDueDays: days },
                        },
                      }));
                    }}
                  />
                </div>
                <div>
                  <label className="field-label text-xs">Max overdue reminders</label>
                  <input
                    type="number"
                    min="0"
                    max="30"
                    disabled={!isSuperAdmin}
                    className="field-input text-xs"
                    value={pkg.maxOverdueReminders ?? 5}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        packageSettings: {
                          ...prev.packageSettings,
                          [key]: { ...pkg, maxOverdueReminders: Number(e.target.value) || 0 },
                        },
                      }))
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
    </form>
  );
}
