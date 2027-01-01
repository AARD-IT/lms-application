import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  ChevronRight,
  ExternalLink,
  File,
  FileCode,
  FileSpreadsheet,
  FileText,
  Folder,
  Image as ImageIcon,
  Loader2,
  Lock,
  Presentation,
  Search,
  ShieldCheck,
  Video,
} from 'lucide-react';
import {
  createResourcePlaybackSession,
  fetchMaskedResourceContentBlob,
  fetchMaskedResourceNotebook,
  fetchMaskedResourceText,
  getMaskedResourceView,
  getResourceViewerByUuid,
  launchMaskedResourceColab,
  launchResourceColab,
  resolveMaskedStreamUrl,
  toErrorMessage,
} from '../api/client';
import { useAuth } from '../context/AuthContext.jsx';
import CsvSpreadsheetViewer from '../components/CsvSpreadsheetViewer.jsx';
import NotebookViewer from '../components/NotebookViewer.jsx';
import PlacementChecklistViewer from '../components/PlacementChecklistViewer.jsx';
import VideoPlayer from '../components/VideoPlayer.jsx';

const ITEM_UI = {
  folder: {
    icon: Folder,
    label: 'Folder',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    iconClass: 'bg-amber-100/80 text-amber-700',
  },
  notebook: {
    icon: FileCode,
    label: 'Notebook (.ipynb)',
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
    iconClass: 'bg-violet-100/80 text-violet-700',
  },
  pdf: {
    icon: FileText,
    label: 'PDF Document',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    iconClass: 'bg-rose-100/80 text-rose-700',
  },
  doc: {
    icon: FileText,
    label: 'Document',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    iconClass: 'bg-sky-100/80 text-sky-700',
  },
  sheets: {
    icon: FileSpreadsheet,
    label: 'Spreadsheet',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    iconClass: 'bg-emerald-100/80 text-emerald-700',
  },
  csv: {
    icon: FileSpreadsheet,
    label: 'CSV Dataset',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    iconClass: 'bg-emerald-100/80 text-emerald-700',
  },
  slides: {
    icon: Presentation,
    label: 'Slides',
    badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
    iconClass: 'bg-orange-100/80 text-orange-700',
  },
  image: {
    icon: ImageIcon,
    label: 'Image',
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200',
    iconClass: 'bg-teal-100/80 text-teal-700',
  },
  video: {
    icon: Video,
    label: 'Video',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    iconClass: 'bg-emerald-100/80 text-emerald-700',
  },
  text: {
    icon: FileCode,
    label: 'Text / Code',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    iconClass: 'bg-indigo-100/80 text-indigo-700',
  },
  file: {
    icon: File,
    label: 'File',
    badgeClass: 'bg-ink-100 text-ink-700 border-ink-200',
    iconClass: 'bg-ink-100 text-ink-600',
  },
};

function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Authenticated, clean UUID-path Resource Viewer mounted at `/resources/:resourceUuid/*`.
 * Uses clean path-based UUID URLs (`/resources/:rootUuid/folders/:subUuid/.../files/:fileUuid`)
 * with zero `?item=` query strings, zero Drive IDs, and zero Drive URLs exposed.
 */
export default function ResourceViewPage() {
  const { resourceUuid, resourceToken, '*': hierarchySubpath = '' } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const legacyItemToken = searchParams.get('item') || '';
  const activeKey = `${resourceUuid || ''}|${hierarchySubpath}|${legacyItemToken}|${resourceToken || ''}`;

  const [meta, setMeta] = useState(null);
  const [notebookData, setNotebookData] = useState(null);
  const [blobUrl, setBlobUrl] = useState('');
  const [videoStreamUrl, setVideoStreamUrl] = useState('');
  const [textContent, setTextContent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [contentLoading, setContentLoading] = useState(false);
  const [colabLaunching, setColabLaunching] = useState(false);
  const [colabNotice, setColabNotice] = useState(null);
  const [error, setError] = useState(null);
  const [folderQuery, setFolderQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    let createdObjectUrl = '';
    let renewTimer = null;

    setLoading(true);
    setContentLoading(false);
    setError(null);
    setMeta(null);
    setNotebookData(null);
    setTextContent(null);
    setBlobUrl('');
    setVideoStreamUrl('');
    setColabNotice(null);
    setFolderQuery('');

    async function refreshPlaybackSession(playbackSessionPath, updateStreamUrl = true) {
      const session = await createResourcePlaybackSession(playbackSessionPath);
      if (cancelled) return;
      if (updateStreamUrl && session?.streamUrl) {
        setVideoStreamUrl(resolveMaskedStreamUrl(session.streamUrl));
      }
      renewTimer = setTimeout(() => {
        refreshPlaybackSession(playbackSessionPath, false).catch(() => {});
      }, 12 * 60 * 1000);
    }

    async function loadResource() {
      try {
        const viewMeta = resourceUuid
          ? await getResourceViewerByUuid(resourceUuid, hierarchySubpath, legacyItemToken)
          : await getMaskedResourceView(resourceToken);

        if (cancelled) return;

        // Normalize legacy ObjectId / ?item= / /resource/:token URLs to clean `/resources/:uuid/...`
        const currentFull = `${location.pathname}${location.search || ''}`;
        if (viewMeta?.canonicalPath && currentFull !== viewMeta.canonicalPath) {
          navigate(viewMeta.canonicalPath, { replace: true });
        }

        setMeta(viewMeta);
        setLoading(false);

        if (viewMeta.viewMode === 'video' && viewMeta.playbackSessionPath) {
          setContentLoading(true);
          await refreshPlaybackSession(viewMeta.playbackSessionPath, true);
          if (!cancelled) setContentLoading(false);
        } else if (viewMeta.viewMode === 'notebook' && viewMeta.contentPath) {
          setContentLoading(true);
          const nb = await fetchMaskedResourceNotebook(viewMeta.contentPath);
          if (!cancelled) {
            setNotebookData(nb);
            setContentLoading(false);
          }
        } else if (
          (viewMeta.viewMode === 'pdf' || viewMeta.viewMode === 'image') &&
          viewMeta.contentPath
        ) {
          setContentLoading(true);
          const blob = await fetchMaskedResourceContentBlob(viewMeta.contentPath);
          if (cancelled) return;
          createdObjectUrl = URL.createObjectURL(blob);
          setBlobUrl(createdObjectUrl);
          setContentLoading(false);
        } else if (viewMeta.viewMode === 'text' && viewMeta.contentPath) {
          setContentLoading(true);
          const txt = await fetchMaskedResourceText(viewMeta.contentPath);
          if (!cancelled) {
            setTextContent(txt);
            setContentLoading(false);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoading(false);
          setContentLoading(false);
          setError({
            status: err?.response?.status,
            message: toErrorMessage(err, 'Unable to open this protected resource.'),
          });
        }
      }
    }

    loadResource();

    return () => {
      cancelled = true;
      if (renewTimer) clearTimeout(renewTimer);
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
    };
  }, [activeKey, resourceUuid, hierarchySubpath, legacyItemToken, resourceToken, location.pathname, location.search, navigate]);

  async function handleOpenInColab({ colabPath, token } = {}) {
    if ((!colabPath && !token) || colabLaunching) return;
    setColabLaunching(true);
    setColabNotice(null);

    const popup = window.open('about:blank', '_blank');
    if (popup) {
      try {
        popup.opener = null;
      } catch {
        /* ignore */
      }
    }

    try {
      const data = colabPath
        ? await launchResourceColab(colabPath)
        : await launchMaskedResourceColab(token);

      if (data?.colabUrl) {
        if (popup && !popup.closed) {
          popup.location.replace(data.colabUrl);
          setColabNotice({
            type: 'info',
            message:
              data.copyInstructions ||
              'Opened in Google Colab. Use File → Save a copy in Drive to run and edit your personal copy.',
          });
        } else {
          setColabNotice({
            type: 'popup',
            colabUrl: data.colabUrl,
            message: 'Popup was blocked by the browser. Click below to open Google Colab.',
          });
        }
      } else {
        if (popup && !popup.closed) popup.close();
        setColabNotice({ type: 'error', message: 'Google Colab launch link is unavailable.' });
      }
    } catch (err) {
      if (popup && !popup.closed) popup.close();
      setColabNotice({
        type: 'error',
        message: toErrorMessage(err, 'Unable to open this notebook in Google Colab.'),
      });
    } finally {
      setColabLaunching(false);
    }
  }

  const filteredFolderItems = useMemo(() => {
    const items = meta?.items || [];
    const q = folderQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.title?.toLowerCase().includes(q));
  }, [meta, folderQuery]);

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-ink-50">
        <Loader2 className="h-8 w-8 animate-spin text-primary-600" />
        <p className="mt-3 text-sm font-medium text-ink-600">Verifying resource authorization…</p>
      </div>
    );
  }

  if (error) {
    const isDenied = error.status === 403 || error.status === 429;
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-50 px-4">
        <div className="w-full max-w-lg rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-rose-50 text-rose-600">
            {isDenied ? <Lock className="h-6 w-6" /> : <AlertCircle className="h-6 w-6" />}
          </div>
          <h1 className="mt-4 text-lg font-bold text-ink-900">
            {error.status === 429
              ? 'Temporarily Rate-Limited'
              : error.status === 403
              ? 'Access Restricted'
              : 'Resource Unavailable'}
          </h1>
          <p className="mt-2 text-sm text-ink-600">{error.message}</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/resources"
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-primary-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Course Resources
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const breadcrumbs = meta?.breadcrumbs || [];
  const isNotebook =
    (meta?.viewMode === 'notebook' || meta?.viewMode === 'colab') && meta?.colabSupported;

  return (
    <div
      className="flex min-h-screen flex-col bg-ink-50"
      onContextMenu={(e) => {
        if (meta?.viewMode === 'pdf' || meta?.viewMode === 'image' || meta?.viewMode === 'video') {
          e.preventDefault();
        }
      }}
    >
      <header className="sticky top-0 z-20 border-b border-ink-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to="/resources"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Resources
            </Link>
            <div className="min-w-0">
              {meta?.courseTitle && (
                <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-primary-600">
                  {meta.courseTitle}
                </p>
              )}
              <h1 className="truncate text-sm font-bold text-ink-900 sm:text-base">{meta?.title}</h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isNotebook && (
              <button
                type="button"
                onClick={() =>
                  handleOpenInColab({
                    colabPath: meta.colabLaunchPath,
                    token: resourceToken,
                  })
                }
                disabled={colabLaunching}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700 disabled:opacity-60"
              >
                {colabLaunching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5" />
                )}
                Open in Google Colab
              </button>
            )}
            {meta?.docLabel && (
              <span className="hidden rounded-lg border border-ink-200 bg-ink-50 px-2.5 py-1 text-[11px] font-semibold text-ink-700 sm:inline-flex">
                {meta.docLabel}
              </span>
            )}
            <span
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800"
              title="Authenticated UUID-mapped LMS resource delivery"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              {isNotebook
                ? 'Authorized Notebook'
                : meta?.viewMode === 'csv'
                ? 'Authorized Dataset'
                : 'Protected Stream'}
            </span>
          </div>
        </div>

        {breadcrumbs.length > 0 && (
          <nav
            aria-label="Folder breadcrumbs"
            className="mx-auto flex max-w-7xl flex-wrap items-center gap-1 border-t border-ink-100 px-4 py-2 text-xs sm:px-6"
          >
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <span key={crumb.path || idx} className="inline-flex items-center gap-1">
                  {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-ink-400" />}
                  {isLast ? (
                    <span className="font-semibold text-ink-900">{crumb.title}</span>
                  ) : (
                    <Link to={crumb.path} className="font-medium text-primary-700 hover:underline">
                      {crumb.title}
                    </Link>
                  )}
                </span>
              );
            })}
          </nav>
        )}
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 sm:px-6">
        {colabNotice && (
          <div
            className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              colabNotice.type === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-primary-200 bg-primary-50/70 text-primary-900'
            }`}
          >
            <span>{colabNotice.message}</span>
            {colabNotice.colabUrl && (
              <a
                href={colabNotice.colabUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-primary-600 px-3 py-1.5 font-semibold text-white hover:bg-primary-700"
              >
                Launch Google Colab <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}

        {isNotebook && (
          <div className="mb-5 flex flex-col justify-between gap-4 rounded-2xl border border-primary-200/80 bg-white p-5 shadow-2xs sm:flex-row sm:items-center">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary-600 shrink-0" />
                <h2 className="text-sm font-bold text-ink-900">Google Colab Notebook Resource</h2>
              </div>
              {meta.description && (
                <p className="text-xs leading-relaxed text-ink-600">{meta.description}</p>
              )}
              <p className="text-[11px] font-medium text-ink-500">
                Open this notebook in Google Colab and use{' '}
                <strong className="text-ink-700">File → Save a copy in Drive</strong> to execute cells and
                work on your personal copy.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                handleOpenInColab({
                  colabPath: meta.colabLaunchPath,
                  token: resourceToken,
                })
              }
              disabled={colabLaunching}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-primary-700 disabled:opacity-60"
            >
              {colabLaunching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ExternalLink className="h-4 w-4" />
              )}
              Open in Google Colab
            </button>
          </div>
        )}

        {meta?.viewMode === 'folder' && (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 rounded-2xl border border-ink-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-bold text-ink-900">Folder Contents</h2>
                <p className="text-xs text-ink-500">
                  {meta.items?.length || 0} {meta.items?.length === 1 ? 'item' : 'items'} available in this protected folder.
                </p>
              </div>
              <div className="relative min-w-[220px]">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
                <input
                  type="text"
                  value={folderQuery}
                  onChange={(e) => setFolderQuery(e.target.value)}
                  placeholder="Filter items..."
                  className="w-full rounded-xl border border-ink-200 bg-white pl-9 pr-3 py-1.5 text-xs text-ink-800 placeholder:text-ink-400 focus:border-primary-500 focus:outline-none"
                />
              </div>
            </div>

            {filteredFolderItems.length === 0 ? (
              <div className="rounded-2xl border border-ink-200 bg-white p-10 text-center text-sm text-ink-500">
                No files or subfolders match your filter in this directory.
              </div>
            ) : (
              <div className="divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-xs">
                {filteredFolderItems.map((item) => {
                  const ui = ITEM_UI[item.kind] || ITEM_UI.file;
                  const Icon = ui.icon;
                  const sizeLabel = formatFileSize(item.size);
                  const isColabItem = Boolean((item.openInColab || item.colabSupported) && item.colabLaunchPath);
                  return (
                    <div
                      key={item.uuid || item.path}
                      className="flex flex-col justify-between gap-3 px-4 py-3.5 transition hover:bg-primary-50/40 sm:flex-row sm:items-center"
                    >
                      {isColabItem ? (
                        <button
                          type="button"
                          onClick={() => handleOpenInColab({ colabPath: item.colabLaunchPath })}
                          disabled={colabLaunching}
                          className="group flex min-w-0 flex-1 items-center gap-3.5 text-left"
                        >
                          <span
                            className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${ui.iconClass}`}
                          >
                            <Icon className="h-5 w-5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-ink-900 group-hover:text-primary-700">
                              {item.title}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-500">
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 font-medium ${ui.badgeClass}`}
                              >
                                {ui.label}
                              </span>
                              {sizeLabel && <span>{sizeLabel}</span>}
                            </div>
                          </div>
                        </button>
                      ) : (
                        <Link to={item.path} className="group flex min-w-0 flex-1 items-center gap-3.5">
                          <span
                            className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${ui.iconClass}`}
                          >
                            <Icon className="h-5 w-5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-ink-900 group-hover:text-primary-700">
                              {item.title}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-500">
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 font-medium ${ui.badgeClass}`}
                              >
                                {ui.label}
                              </span>
                              {sizeLabel && <span>{sizeLabel}</span>}
                            </div>
                          </div>
                        </Link>
                      )}

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        {isColabItem ? (
                          <button
                            type="button"
                            onClick={() => handleOpenInColab({ colabPath: item.colabLaunchPath })}
                            disabled={colabLaunching}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-primary-700 disabled:opacity-60"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Open in Colab
                          </button>
                        ) : (
                          <Link
                            to={item.path}
                            className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-50"
                          >
                            <span>{item.isFolder ? 'Open Folder' : 'Open'}</span>
                            <ChevronRight className="h-3.5 w-3.5 text-ink-400" />
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {contentLoading && (
          <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-ink-200 bg-white py-20">
            <Loader2 className="h-7 w-7 animate-spin text-primary-600" />
            <p className="mt-3 text-xs font-medium text-ink-600">Loading protected resource…</p>
          </div>
        )}

        {!contentLoading && meta?.viewMode === 'placement_checklist' && (
          <PlacementChecklistViewer meta={meta} />
        )}

        {!contentLoading && meta?.viewMode === 'notebook' && notebookData && (
          <NotebookViewer notebook={notebookData} />
        )}

        {!contentLoading && meta?.viewMode === 'pdf' && blobUrl && (
          <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-xs">
            <iframe
              title={meta.title || 'Protected PDF Viewer'}
              src={`${blobUrl}#toolbar=0&navpanes=0`}
              className="h-[calc(100vh-11rem)] min-h-[580px] w-full border-0"
              referrerPolicy="no-referrer"
            />
          </div>
        )}

        {!contentLoading && meta?.viewMode === 'image' && blobUrl && (
          <div className="flex flex-1 items-center justify-center rounded-2xl border border-ink-200 bg-ink-900 p-6">
            <img
              src={blobUrl}
              alt={meta.title || 'Protected course visual'}
              className="max-h-[80vh] max-w-full rounded-lg object-contain shadow-lg"
              draggable={false}
            />
          </div>
        )}

        {!contentLoading && meta?.viewMode === 'csv' && meta?.contentPath && (
          <CsvSpreadsheetViewer
            contentPath={meta.contentPath}
            downloadCsvPath={meta.downloadCsvPath}
            downloadExcelPath={meta.downloadExcelPath}
            title={meta.title}
            docLabel={meta.docLabel}
            size={meta.size}
          />
        )}

        {!contentLoading && meta?.viewMode === 'text' && textContent !== null && (
          <div className="overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-xs">
            <div className="border-b border-ink-100 bg-ink-50 px-4 py-2 text-xs font-semibold text-ink-700">
              Text / Source Preview
            </div>
            <pre className="max-h-[78vh] overflow-auto p-5 font-mono text-xs leading-relaxed text-ink-800 whitespace-pre-wrap">
              {textContent}
            </pre>
          </div>
        )}

        {!contentLoading && meta?.viewMode === 'video' && videoStreamUrl && (
          <div className="mx-auto w-full max-w-5xl space-y-3">
            <VideoPlayer
              src={videoStreamUrl}
              watermark={user ? { name: user.name || 'Learner', label: user.email } : undefined}
              showDetails={user?.role === 'admin'}
            />
            {meta.description && (
              <div className="rounded-xl border border-ink-200 bg-white p-4 text-xs leading-relaxed text-ink-600">
                {meta.description}
              </div>
            )}
          </div>
        )}

        {meta?.viewMode === 'external' && meta.externalUrl && (
          <div className="mx-auto my-8 max-w-lg rounded-2xl border border-ink-200 bg-white p-8 text-center shadow-xs">
            <h2 className="text-base font-bold text-ink-900">{meta.title}</h2>
            <p className="mt-2 text-xs text-ink-600">
              This reference material points to an external public resource outside Google Drive.
            </p>
            <a
              href={meta.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-primary-700"
            >
              Open External Link <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        {meta?.viewMode === 'unsupported' && (
          <div className="mx-auto my-8 max-w-lg rounded-2xl border border-ink-200 bg-white p-8 text-center shadow-xs">
            <AlertCircle className="mx-auto h-8 w-8 text-amber-500" />
            <h2 className="mt-3 text-base font-bold text-ink-900">View-Only Preview Unavailable</h2>
            <p className="mt-2 text-xs leading-relaxed text-ink-600">
              This file format cannot be rendered directly inside the browser in view-only mode, and raw downloads are disabled to protect course materials.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
