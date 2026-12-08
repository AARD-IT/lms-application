import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  downloadProtectedResourceFile,
  fetchMaskedResourceCsvTable,
  toErrorMessage,
} from '../api/client';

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

function deriveSafeFilename(title, ext) {
  const base = String(title || 'dataset')
    .replace(/\.(csv|xlsx)$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'dataset';
  return `${base}.${ext}`;
}

/**
 * Lightweight, paginated Excel-style spreadsheet viewer for protected CSV datasets.
 * Fetches only the active page + search slice from the authorized backend endpoint so
 * large CSV datasets stay smooth without freezing the browser.
 */
export default function CsvSpreadsheetViewer({
  contentPath,
  downloadCsvPath,
  downloadExcelPath,
  title = 'Dataset',
  docLabel = 'CSV Dataset',
  size = null,
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [tableData, setTableData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [downloadingFormat, setDownloadingFormat] = useState('');
  const [downloadError, setDownloadError] = useState('');

  // Reset pagination when resource changes
  useEffect(() => {
    setPage(1);
    setSearchInput('');
    setDebouncedSearch('');
    setTableData(null);
    setLoadError('');
    setDownloadError('');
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

    fetchMaskedResourceCsvTable(contentPath, {
      page,
      pageSize,
      q: debouncedSearch,
    })
      .then((data) => {
        if (!cancelled) {
          setTableData(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(toErrorMessage(err, 'Unable to parse or load this CSV dataset.'));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [contentPath, page, pageSize, debouncedSearch]);

  async function handleDownload(format) {
    const targetPath = format === 'xlsx' ? downloadExcelPath : downloadCsvPath;
    if (!targetPath || downloadingFormat) return;
    setDownloadingFormat(format);
    setDownloadError('');
    try {
      await downloadProtectedResourceFile(
        targetPath,
        deriveSafeFilename(tableData?.title || title, format)
      );
    } catch (err) {
      setDownloadError(
        toErrorMessage(
          err,
          `Failed to download ${format === 'xlsx' ? 'Excel workbook' : 'CSV dataset'}.`
        )
      );
    } finally {
      setDownloadingFormat('');
    }
  }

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
    <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-xs">
      {/* Spreadsheet Toolbar */}
      <div className="flex flex-col gap-3 border-b border-[#E2E8F0] bg-[#F1F5F9]/75 px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-100/90 text-emerald-700">
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-sm font-bold text-[#101827]">
                {tableData?.title || title}
              </h2>
              <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">
                {docLabel}
              </span>
            </div>
            <p className="text-[11px] font-medium text-[#475569]">
              {tableData ? (
                <>
                  {totalRows.toLocaleString('en-IN')} rows · {totalColumns} columns
                  {debouncedSearch && ` · ${filteredRows.toLocaleString('en-IN')} matching`}
                </>
              ) : size ? (
                `${(size / 1024).toFixed(1)} KB dataset`
              ) : (
                'Spreadsheet View'
              )}
            </p>
          </div>
        </div>

        {/* Search + Download Excel / CSV Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1 sm:w-56 sm:flex-none">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search dataset…"
              aria-label="Search rows in dataset"
              className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] pl-8 pr-7 text-xs text-[#101827] placeholder:text-[#64748B] focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear dataset search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#101827]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => handleDownload('csv')}
            disabled={!downloadCsvPath || Boolean(downloadingFormat)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#1E293B] shadow-2xs transition hover:border-[#4361EE] hover:text-[#4361EE] disabled:opacity-55"
          >
            {downloadingFormat === 'csv' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Download CSV</span>
          </button>

          <button
            type="button"
            onClick={() => handleDownload('xlsx')}
            disabled={!downloadExcelPath || Boolean(downloadingFormat)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#4361EE] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#3651D4] disabled:opacity-55"
          >
            {downloadingFormat === 'xlsx' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Download Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {downloadError && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{downloadError}</span>
        </div>
      )}

      {/* Spreadsheet Table Body */}
      {loadError ? (
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <AlertCircle className="h-8 w-8 text-rose-500" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-bold text-[#101827]">Unable to Load CSV Dataset</h3>
          <p className="mt-1 max-w-md text-xs text-[#475569]">{loadError}</p>
        </div>
      ) : loading && !tableData ? (
        <div className="flex flex-1 flex-col items-center justify-center py-20">
          <Loader2 className="h-7 w-7 animate-spin text-[#4361EE]" aria-hidden="true" />
          <p className="mt-3 text-xs font-medium text-[#475569]">Parsing dataset into spreadsheet view…</p>
        </div>
      ) : headers.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center text-xs text-[#64748B]">
          This CSV file contains no rows or headers.
        </div>
      ) : (
        <div className="relative flex-1 overflow-auto max-h-[calc(100vh-19rem)] min-h-[380px] bg-white">
          {loading && (
            <div className="pointer-events-none sticky top-10 z-30 flex justify-end px-4">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white/95 px-2.5 py-1 text-[11px] font-medium text-[#4361EE] shadow-sm">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Updating…
              </span>
            </div>
          )}

          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-[#F1F5F9]">
                <th
                  scope="col"
                  className="sticky left-0 top-0 z-30 w-14 min-w-[3.5rem] border-b border-r border-[#CBD5E1] bg-[#E2E8F0]/85 px-2 py-2 text-center font-mono text-[11px] font-bold text-[#475569]"
                >
                  #
                </th>
                {headers.map((header, colIdx) => (
                  <th
                    key={`${colIdx}-${header}`}
                    scope="col"
                    title={header}
                    className="sticky top-0 z-20 min-w-[130px] max-w-[280px] border-b border-r border-[#CBD5E1] bg-[#F1F5F9] px-3 py-2 align-bottom"
                  >
                    <span className="block font-mono text-[10px] font-semibold text-[#64748B]">
                      {colIndexToLetter(colIdx)}
                    </span>
                    <span className="mt-0.5 block truncate font-bold text-[#101827]">
                      {header}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={headers.length + 1}
                    className="px-4 py-12 text-center text-xs text-[#64748B]"
                  >
                    No dataset rows match &ldquo;{debouncedSearch}&rdquo;.
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => (
                  <tr
                    key={row.rowNumber}
                    className={`transition-colors hover:bg-[#4361EE]/[0.04] ${
                      idx % 2 === 1 ? 'bg-[#F8FAFC]/60' : 'bg-[#FFFFFF]'
                    }`}
                  >
                    <td className="sticky left-0 z-10 w-14 min-w-[3.5rem] border-r border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1.5 text-center font-mono text-[11px] font-semibold tabular-nums text-[#64748B]">
                      {row.rowNumber}
                    </td>
                    {headers.map((_, colIdx) => {
                      const val = row.cells?.[colIdx] ?? '';
                      return (
                        <td
                          key={colIdx}
                          title={val !== '' ? String(val) : undefined}
                          className="max-w-[280px] truncate border-r border-[#E2E8F0] px-3 py-1.5 font-sans text-xs tabular-nums text-[#1E293B]"
                        >
                          {val === '' ? <span className="text-[#CBD5E1]">&nbsp;</span> : val}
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F1F5F9]/60 px-4 py-2.5 text-xs text-[#475569] sm:px-5">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Showing{' '}
              <strong className="font-semibold text-[#101827] tabular-nums">
                {startRowDisplay.toLocaleString('en-IN')}–{endRowDisplay.toLocaleString('en-IN')}
              </strong>{' '}
              of{' '}
              <strong className="font-semibold text-[#101827] tabular-nums">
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
                className="h-7 rounded-md border border-[#CBD5E1] bg-white px-2 text-xs font-medium text-[#101827] focus:border-[#4361EE] focus:outline-none"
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
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#1E293B] transition hover:border-[#4361EE] hover:text-[#4361EE] disabled:opacity-45"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Prev
            </button>
            <span className="px-2 font-mono text-[11.5px] font-semibold text-[#101827]">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#1E293B] transition hover:border-[#4361EE] hover:text-[#4361EE] disabled:opacity-45"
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
