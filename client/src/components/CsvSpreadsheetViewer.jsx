import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  fetchMaskedResourceCsvTable,
  toErrorMessage,
} from '../api/client';
import WatermarkOverlay from './viewers/WatermarkOverlay.jsx';

function colIndexToLetter(idx) {
  let n = idx + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * View-only, paginated spreadsheet viewer supporting XLS, XLSX, CSV, and TSV
 * with multi-sheet tabs, search, NO download/print buttons, disabled right-click,
 * and a student email watermark overlay.
 */
export default function CsvSpreadsheetViewer({
  contentPath,
  viewToken = '',
  title = 'Spreadsheet',
  docLabel = 'Spreadsheet',
  size = null,
  watermarkEmail = '',
  watermarkName = '',
}) {
  const [sheetIndex, setSheetIndex] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [tableData, setTableData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Reset pagination & active sheet when resource changes
  useEffect(() => {
    setSheetIndex(0);
    setPage(1);
    setSearchInput('');
    setDebouncedSearch('');
    setTableData(null);
    setLoadError('');
  }, [contentPath]);

  // Debounce dataset search queries so typing stays snappy on large files
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setDebouncedSearch(searchInput.trim());
    }, 260);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!contentPath) return undefined;
    let cancelled = false;
    setLoading(true);
    setLoadError('');

    fetchMaskedResourceCsvTable(
      contentPath,
      {
        sheet: sheetIndex,
        page,
        pageSize,
        q: debouncedSearch,
      },
      viewToken
    )
      .then((data) => {
        if (!cancelled) {
          setTableData(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(toErrorMessage(err, 'Unable to parse or load this spreadsheet.'));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [contentPath, sheetIndex, page, pageSize, debouncedSearch, viewToken]);

  const sheets = Array.isArray(tableData?.sheets) ? tableData.sheets : [];
  const headers = tableData?.headers || [];
  const rows = tableData?.rows || [];
  const totalRows = tableData?.totalRows ?? 0;
  const filteredRows = tableData?.filteredRows ?? totalRows;
  const totalColumns = tableData?.totalColumns ?? headers.length;
  const totalPages = Math.max(1, tableData?.totalPages ?? 1);
  const currentPage = Math.min(page, totalPages);
  const startRowDisplay = filteredRows === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endRowDisplay = Math.min(filteredRows, currentPage * pageSize);

  return (
    <div
      className="relative flex flex-1 flex-col overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-xs select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Spreadsheet Toolbar (read-only — zero download or print buttons) */}
      <div className="flex flex-col gap-3 border-b border-ink-200 bg-ink-50/75 px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-100/90 text-emerald-700">
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-sm font-bold text-ink-900">
                {tableData?.title || title}
              </h2>
              <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">
                {docLabel}
              </span>
              <span className="inline-flex items-center rounded-md border border-ink-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-ink-600">
                View Only
              </span>
            </div>
            <p className="text-[11px] font-medium text-ink-500">
              {tableData ? (
                <>
                  {totalRows.toLocaleString('en-IN')} rows · {totalColumns} columns
                  {sheets.length > 1 && ` · ${sheets.length} sheets`}
                  {debouncedSearch && ` · ${filteredRows.toLocaleString('en-IN')} matching`}
                </>
              ) : size ? (
                `${(size / 1024).toFixed(1)} KB spreadsheet`
              ) : (
                'Read-Only Spreadsheet View'
              )}
            </p>
          </div>
        </div>

        {/* Search Input */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1 sm:w-64 sm:flex-none">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search active sheet…"
              aria-label="Search rows in active sheet"
              className="h-9 w-full rounded-lg border border-ink-200 bg-white pl-8 pr-7 text-xs text-ink-900 placeholder:text-ink-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/15"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear dataset search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Sheet Tabs Bar (always shown when workbook has sheet metadata) */}
      {sheets.length > 0 && (
        <div
          role="tablist"
          aria-label="Workbook sheets"
          className="flex items-center gap-1 overflow-x-auto border-b border-ink-200 bg-ink-50/40 px-4 py-1.5"
        >
          {sheets.map((sheet) => {
            const isActive = sheet.index === sheetIndex;
            return (
              <button
                key={`${sheet.index}-${sheet.name}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  if (sheet.index !== sheetIndex) {
                    setSheetIndex(sheet.index);
                    setPage(1);
                  }
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  isActive
                    ? 'border border-emerald-300 bg-white text-emerald-800 shadow-2xs'
                    : 'border border-transparent text-ink-600 hover:bg-white/70 hover:text-ink-900'
                }`}
              >
                <span className="truncate max-w-[180px]">{sheet.name}</span>
                <span className="text-[10px] font-medium text-ink-400 tabular-nums">
                  ({sheet.totalRows})
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Spreadsheet Table Body */}
      {loadError ? (
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <AlertCircle className="h-8 w-8 text-rose-500" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-bold text-ink-900">Unable to Load Spreadsheet</h3>
          <p className="mt-1 max-w-md text-xs text-ink-600">{loadError}</p>
        </div>
      ) : loading && !tableData ? (
        <div className="flex flex-1 flex-col items-center justify-center py-20">
          <Loader2 className="h-7 w-7 animate-spin text-primary-600" aria-hidden="true" />
          <p className="mt-3 text-xs font-medium text-ink-600">Loading read-only sheet view…</p>
        </div>
      ) : headers.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center text-xs text-ink-500">
          This worksheet contains no rows or headers.
        </div>
      ) : (
        <div className="relative flex-1 overflow-auto max-h-[calc(100vh-20rem)] min-h-[380px] bg-white">
          <WatermarkOverlay email={watermarkEmail} name={watermarkName} />
          {loading && (
            <div className="pointer-events-none sticky top-10 z-30 flex justify-end px-4">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-white/95 px-2.5 py-1 text-[11px] font-medium text-primary-600 shadow-sm">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Updating…
              </span>
            </div>
          )}

          <table className="relative z-0 w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-ink-100">
                <th
                  scope="col"
                  className="sticky left-0 top-0 z-30 w-14 min-w-[3.5rem] border-b border-r border-ink-200 bg-ink-100 px-2 py-2 text-center font-mono text-[11px] font-bold text-ink-600"
                >
                  #
                </th>
                {headers.map((header, colIdx) => (
                  <th
                    key={`${colIdx}-${header}`}
                    scope="col"
                    title={header}
                    className="sticky top-0 z-20 min-w-[130px] max-w-[280px] border-b border-r border-ink-200 bg-ink-50 px-3 py-2 align-bottom"
                  >
                    <span className="block font-mono text-[10px] font-semibold text-ink-400">
                      {colIndexToLetter(colIdx)}
                    </span>
                    <span className="mt-0.5 block truncate font-bold text-ink-900">
                      {header}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={headers.length + 1}
                    className="px-4 py-12 text-center text-xs text-ink-500"
                  >
                    No rows match &ldquo;{debouncedSearch}&rdquo;.
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => (
                  <tr
                    key={row.rowNumber}
                    className={`transition-colors hover:bg-primary-50/40 ${
                      idx % 2 === 1 ? 'bg-ink-50/40' : 'bg-white'
                    }`}
                  >
                    <td className="sticky left-0 z-10 w-14 min-w-[3.5rem] border-r border-ink-100 bg-ink-50 px-2 py-1.5 text-center font-mono text-[11px] font-semibold tabular-nums text-ink-500">
                      {row.rowNumber}
                    </td>
                    {headers.map((_, colIdx) => {
                      const val = row.cells?.[colIdx] ?? '';
                      return (
                        <td
                          key={colIdx}
                          title={val !== '' ? String(val) : undefined}
                          className="max-w-[280px] truncate border-r border-ink-100 px-3 py-1.5 font-sans text-xs tabular-nums text-ink-800"
                        >
                          {val === '' ? <span className="text-ink-200">&nbsp;</span> : val}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination & Row Size Footer */}
      {tableData && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-200 bg-ink-50/60 px-4 py-2.5 text-xs text-ink-600 sm:px-5">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Showing{' '}
              <strong className="font-semibold text-ink-900 tabular-nums">
                {startRowDisplay.toLocaleString('en-IN')}–{endRowDisplay.toLocaleString('en-IN')}
              </strong>{' '}
              of{' '}
              <strong className="font-semibold text-ink-900 tabular-nums">
                {filteredRows.toLocaleString('en-IN')}
              </strong>{' '}
              rows
            </span>

            <label className="inline-flex items-center gap-1.5 text-[11.5px]">
              <span>Rows/page:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Rows per page"
                className="h-7 rounded-md border border-ink-200 bg-white px-2 text-xs font-medium text-ink-900 focus:border-primary-500 focus:outline-none"
              >
                {[50, 100, 250, 500].map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 text-xs font-semibold text-ink-800 transition hover:border-primary-500 hover:text-primary-600 disabled:opacity-45"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Prev
            </button>
            <span className="px-2 font-mono text-[11.5px] font-semibold text-ink-900">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 text-xs font-semibold text-ink-800 transition hover:border-primary-500 hover:text-primary-600 disabled:opacity-45"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
