import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  ClipboardList,
  ExternalLink,
  FolderOpen,
  Search,
  X,
} from 'lucide-react';
import { togglePlacementChecklistProgress, toErrorMessage } from '../api/client.js';
import { safeExternalUrl } from '../utils/url.js';

function renderCellContent(value) {
  const text = String(value ?? '').trim();
  if (!text) return <span className="text-ink-300">—</span>;

  const safeHref = /^https?:\/\//i.test(text) ? safeExternalUrl(text) : '';
  if (safeHref) {
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-medium text-primary-700 hover:underline break-all"
      >
        <span>Open Link</span>
        <ExternalLink className="h-3 w-3 shrink-0" />
      </a>
    );
  }
  return <span className="break-words">{text}</span>;
}

/**
 * Structured learner-side Placement Checklist viewer powered by the admin-linked
 * Excel or Google Sheets workbook (preserving exact tabs, categories, columns, and rows).
 */
export default function PlacementChecklistViewer({ meta }) {
  const sheets = useMemo(() => (Array.isArray(meta?.sheets) ? meta.sheets : []), [meta]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [completedKeys, setCompletedKeys] = useState(() =>
    Array.isArray(meta?.completedKeys) ? meta.completedKeys : []
  );
  const [savingKey, setSavingKey] = useState('');
  const [toggleError, setToggleError] = useState('');

  const completedSet = useMemo(() => new Set(completedKeys), [completedKeys]);
  const activeSheet = sheets[activeSheetIdx] || sheets[0] || null;

  const allItems = useMemo(
    () => sheets.flatMap((sheet) => (Array.isArray(sheet.items) ? sheet.items : [])),
    [sheets]
  );

  const totalCount = allItems.length;
  const completedCount = useMemo(
    () => allItems.filter((item) => completedSet.has(item.itemKey)).length,
    [allItems, completedSet]
  );
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  const categories = useMemo(() => {
    if (!activeSheet) return [];
    const seen = [];
    for (const item of activeSheet.items || []) {
      const cat = item.category || activeSheet.name;
      if (!seen.includes(cat)) seen.push(cat);
    }
    return seen;
  }, [activeSheet]);

  const groupedItems = useMemo(() => {
    if (!activeSheet) return [];
    const needle = query.trim().toLowerCase();
    const groups = new Map();

    for (const item of activeSheet.items || []) {
      const cat = item.category || activeSheet.name;
      if (selectedCategory !== 'all' && cat !== selectedCategory) continue;

      const isDone = completedSet.has(item.itemKey);
      if (statusFilter === 'completed' && !isDone) continue;
      if (statusFilter === 'pending' && isDone) continue;

      if (needle) {
        const hay = [item.title, cat, ...(item.cells || [])].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(needle)) continue;
      }

      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(item);
    }

    return Array.from(groups.entries()).map(([category, items]) => ({ category, items }));
  }, [activeSheet, selectedCategory, statusFilter, query, completedSet]);

  const handleToggleItem = async (itemKey) => {
    if (!meta?.progressSavePath || savingKey) return;
    const nextCompleted = !completedSet.has(itemKey);
    const prevKeys = completedKeys;

    setToggleError('');
    setSavingKey(itemKey);
    setCompletedKeys((curr) => {
      const next = new Set(curr);
      if (nextCompleted) next.add(itemKey);
      else next.delete(itemKey);
      return Array.from(next);
    });

    try {
      const res = await togglePlacementChecklistProgress(meta.progressSavePath, {
        itemKey,
        completed: nextCompleted,
      });
      if (Array.isArray(res?.completedKeys)) {
        setCompletedKeys(res.completedKeys);
      }
    } catch (err) {
      setCompletedKeys(prevKeys);
      setToggleError(toErrorMessage(err, 'Could not save checklist progress. Please try again.'));
    } finally {
      setSavingKey('');
    }
  };

  if (!meta?.configured || sheets.length === 0) {
    return (
      <div className="mx-auto my-6 max-w-2xl rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-xs">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-amber-600">
          <AlertCircle className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-ink-900">
          {meta?.title || 'Placement Preparation Checklist'}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          {meta?.message ||
            'The Placement Checklist spreadsheet has not been linked yet. Once an administrator links the official spreadsheet, your structured checklist will appear here.'}
        </p>
      </div>
    );
  }

  const visibleHeaders = activeSheet.headers || [];

  return (
    <div className="space-y-5">
      {/* Header & Overall Progress Summary */}
      <section className="rounded-2xl border border-ink-200 bg-white p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary-50 text-primary-600">
                <ClipboardList className="h-5 w-5" />
              </span>
              <h2 className="text-lg font-bold text-ink-900 sm:text-xl">{meta.title}</h2>
            </div>
            {meta.description && (
              <p className="text-xs sm:text-[13px] leading-relaxed text-ink-600 max-w-3xl">
                {meta.description}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="rounded-xl border border-ink-200 bg-ink-50/70 px-4 py-2.5 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Completed</p>
              <p className="mt-0.5 text-lg font-extrabold tabular-nums text-emerald-700">
                {completedCount}/{totalCount}
              </p>
            </div>
            <div className="rounded-xl border border-primary-200 bg-primary-50/70 px-4 py-2.5 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-primary-700">Readiness</p>
              <p className="mt-0.5 text-lg font-extrabold tabular-nums text-primary-700">{progressPct}%</p>
            </div>
          </div>
        </div>

        <div className="mt-4">
          <div className="h-2 w-full overflow-hidden rounded-full bg-ink-100">
            <div
              className="h-full rounded-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </section>

      {toggleError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {toggleError}
        </div>
      )}

      {/* Multi-Sheet Tabs (if the Excel/Google Sheet has multiple tabs) */}
      {sheets.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-ink-200 bg-white p-1.5">
          {sheets.map((sheet, idx) => {
            const active = idx === activeSheetIdx;
            const sheetDone = (sheet.items || []).filter((it) => completedSet.has(it.itemKey)).length;
            return (
              <button
                key={sheet.name}
                type="button"
                onClick={() => {
                  setActiveSheetIdx(idx);
                  setSelectedCategory('all');
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active ? 'bg-primary-600 text-white shadow-2xs' : 'text-ink-700 hover:bg-ink-50'
                }`}
              >
                <span>{sheet.name}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-ink-100 text-ink-600'
                  }`}
                >
                  {sheetDone}/{(sheet.items || []).length}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Search, Status & Category Navigation */}
      <div className="flex flex-col gap-3 rounded-2xl border border-ink-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search checklist tasks, skills, or categories..."
              className="w-full rounded-xl border border-ink-200 bg-ink-50/40 pl-9 pr-8 py-2 text-xs text-ink-900 placeholder:text-ink-400 focus:border-primary-500 focus:bg-white focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-600"
                aria-label="Clear checklist search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-ink-200 bg-ink-50/50 p-1 text-xs self-start sm:self-auto">
            {[
              { id: 'all', label: 'All Items' },
              { id: 'pending', label: 'Pending' },
              { id: 'completed', label: 'Completed' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`rounded-lg px-3 py-1 text-[11px] font-semibold transition ${
                  statusFilter === opt.id
                    ? 'bg-white text-primary-700 shadow-2xs'
                    : 'text-ink-600 hover:text-ink-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {categories.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-ink-100">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                selectedCategory === 'all'
                  ? 'bg-primary-600 text-white'
                  : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
              }`}
            >
              All Categories ({(activeSheet.items || []).length})
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  selectedCategory === cat
                    ? 'bg-primary-600 text-white'
                    : 'bg-ink-100 text-ink-700 hover:bg-ink-200'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Category Sections */}
      {groupedItems.length === 0 ? (
        <div className="rounded-2xl border border-ink-200 bg-white p-10 text-center text-sm text-ink-500">
          No checklist items match your current search or filter.
        </div>
      ) : (
        <div className="space-y-4">
          {groupedItems.map(({ category, items }) => {
            const catDone = items.filter((it) => completedSet.has(it.itemKey)).length;
            return (
              <div
                key={category}
                className="overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 bg-ink-50/70 px-5 py-3">
                  <div className="flex items-center gap-2.5">
                    <FolderOpen className="h-4 w-4 text-primary-600 shrink-0" />
                    <h3 className="text-sm font-bold text-ink-900">{category}</h3>
                  </div>
                  <span className="rounded-full bg-white border border-ink-200 px-2.5 py-0.5 text-[11px] font-semibold text-ink-700 tabular-nums">
                    {catDone}/{items.length} completed
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-ink-100 bg-ink-50/30 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                        <th className="w-12 py-2.5 pl-5 pr-2">Done</th>
                        {visibleHeaders.map((header, idx) => (
                          <th key={`${header}-${idx}`} className="py-2.5 px-3">
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink-100">
                      {items.map((item) => {
                        const isDone = completedSet.has(item.itemKey);
                        const isSaving = savingKey === item.itemKey;
                        return (
                          <tr
                            key={item.itemKey}
                            className={`transition-colors ${
                              isDone ? 'bg-emerald-50/35' : 'hover:bg-ink-50/40'
                            }`}
                          >
                            <td className="py-3 pl-5 pr-2 align-top">
                              <button
                                type="button"
                                onClick={() => handleToggleItem(item.itemKey)}
                                disabled={Boolean(savingKey)}
                                aria-pressed={isDone}
                                aria-label={
                                  isDone
                                    ? `Mark "${item.title}" as pending`
                                    : `Mark "${item.title}" as completed`
                                }
                                className="rounded-md p-0.5 text-primary-600 transition hover:scale-105 disabled:opacity-50"
                              >
                                {isDone ? (
                                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                                ) : (
                                  <Circle
                                    className={`h-5 w-5 ${
                                      isSaving ? 'text-primary-400 animate-pulse' : 'text-ink-300'
                                    }`}
                                  />
                                )}
                              </button>
                            </td>
                            {visibleHeaders.map((_header, colIdx) => (
                              <td
                                key={`${item.itemKey}-${colIdx}`}
                                className={`py-3 px-3 align-top leading-relaxed ${
                                  colIdx === activeSheet.primaryColumnIndex
                                    ? isDone
                                      ? 'font-semibold text-ink-500 line-through'
                                      : 'font-semibold text-ink-900'
                                    : 'text-ink-700'
                                }`}
                              >
                                {renderCellContent(item.cells?.[colIdx])}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
