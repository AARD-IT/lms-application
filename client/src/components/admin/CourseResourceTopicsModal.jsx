import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Briefcase,
  Check,
  ClipboardPaste,
  FileText,
  FolderOpen,
  Globe,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  addResource,
  getCourseResourceTopics,
  replaceCourseResourceFile,
  saveCourseResourceTopics,
  toErrorMessage,
  updateResource,
  uploadCourseResourceFile,
} from '../../api/client';
import Button from '../common/Button.jsx';
import Modal from '../common/Modal.jsx';
import {
  MIXED_VALUE,
  RESOURCE_TYPES,
  VISIBILITY_OPTIONS,
  buildTopicsDraftSignature,
  collectDeleteImpact,
  createClientKey,
  createEmptyItem,
  createEmptyTopic,
  getItemKey,
  getTopicKey,
  isUnchangedLegacyHttpItem,
  isValidHttpsUrl,
  parseBulkResourceLinks,
  topicHasValidationError,
  validateCourseTopicsDraft,
} from './courseResourceUtils.js';

const CHECKLIST_DEFAULT_DESC =
  'Get job-ready with a structured placement preparation checklist covering resume preparation, technical skills, interview practice, portfolio building, communication skills and career readiness.';

const EMPTY_SINGLE_FORM = {
  isPlacementChecklist: false,
  isGlobal: true,
  title: '',
  url: '',
  originalUrl: '',
  type: 'pdf',
  category: 'General',
  visibility: 'all_learners',
  description: '',
  isActive: true,
};

const VISIBILITY_LABEL_MAP = Object.fromEntries(VISIBILITY_OPTIONS.map((v) => [v.value, v.label]));

const SUPPORTED_UPLOAD_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.csv', '.tsv',
  '.ipynb', '.txt', '.md', '.markdown', '.py', '.js', '.jsx', '.mjs', '.cjs',
  '.ts', '.tsx', '.sql', '.json', '.yaml', '.yml', '.r', '.java', '.c', '.h',
  '.cpp', '.cc', '.cxx', '.hpp', '.cs', '.go', '.rs', '.php', '.rb', '.sh',
  '.bash', '.bat', '.ps1', '.html', '.htm', '.css', '.scss', '.xml', '.ini',
  '.cfg', '.conf', '.log', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg',
]);

const ACCEPT_ATTR = Array.from(SUPPORTED_UPLOAD_EXTENSIONS).join(',');

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Shared Notes / Materials section inside the Right Panel of the Topic Workspace.
 * Supports direct file upload, replace, rename, and delete for PDFs, Office docs,
 * spreadsheets, notebooks, code, TXT, and images — blocking unsupported formats cleanly.
 */
function TopicItemsSection({
  group,
  title,
  emptyLabel,
  courseId,
  items,
  topic,
  topicErrors,
  highlightItemId,
  onAddItem,
  onBulkAddItems,
  onUpdateItem,
  onRequestRemoveItem,
  onFileUploaded,
  onFileReplaced,
}) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteWarning, setPasteWarning] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [replacingId, setReplacingId] = useState('');
  const [uploadNotice, setUploadNotice] = useState(null);
  const uploadInputRef = useRef(null);
  const replaceInputRef = useRef(null);
  const replaceTargetRef = useRef(null);
  const isNotes = group === 'notes';

  const validateClientFile = (file) => {
    const name = String(file?.name || '');
    const dotIdx = name.lastIndexOf('.');
    const ext = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
    if (ext && !SUPPORTED_UPLOAD_EXTENSIONS.has(ext)) {
      return `Format "${ext}" is not supported for view-only preview. Allowed: PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, CSV, IPYNB, TXT, code files, and images.`;
    }
    if (file.size > 50 * 1024 * 1024) {
      return 'File exceeds the 50 MB upload limit.';
    }
    return '';
  };

  const handleUploadPick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !courseId) return;

    const clientErr = validateClientFile(file);
    if (clientErr) {
      setUploadNotice({ type: 'error', text: clientErr });
      return;
    }

    setUploadingFile(true);
    setUploadNotice(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('topicId', topic.isNewTopic ? '' : topic.topicId || '');
      formData.append('topicTitle', topic.topicTitle || '');
      formData.append('resourceGroup', group);
      formData.append('category', topic.category && topic.category !== MIXED_VALUE ? topic.category : 'General');
      formData.append(
        'visibility',
        topic.visibility && topic.visibility !== MIXED_VALUE
          ? topic.visibility
          : topic.isMentorLiveSession
          ? 'enrolled_only'
          : 'enrolled_only'
      );

      const res = await uploadCourseResourceFile(courseId, formData);
      if (res?.warning) {
        setUploadNotice({ type: 'warning', text: res.warning });
      } else {
        setUploadNotice({
          type: 'success',
          text: `Uploaded "${res?.resource?.title || file.name}" (${res?.resource?.fileExtension || ''}).`,
        });
      }
      onFileUploaded?.(res?.resource);
    } catch (err) {
      setUploadNotice({
        type: 'error',
        text: toErrorMessage(err, 'Failed to upload file.'),
      });
    } finally {
      setUploadingFile(false);
    }
  };

  const triggerReplace = (item) => {
    replaceTargetRef.current = item;
    replaceInputRef.current?.click();
  };

  const handleReplacePick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetItem = replaceTargetRef.current;
    replaceTargetRef.current = null;
    if (!file || !targetItem?.id) return;

    const clientErr = validateClientFile(file);
    if (clientErr) {
      setUploadNotice({ type: 'error', text: clientErr });
      return;
    }

    setReplacingId(String(targetItem.id));
    setUploadNotice(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await replaceCourseResourceFile(targetItem.id, formData);
      if (res?.warning) {
        setUploadNotice({ type: 'warning', text: res.warning });
      } else {
        setUploadNotice({
          type: 'success',
          text: `Replaced "${targetItem.title}" with "${file.name}".`,
        });
      }
      onFileReplaced?.(res?.resource);
    } catch (err) {
      setUploadNotice({
        type: 'error',
        text: toErrorMessage(err, 'Failed to replace file.'),
      });
    } finally {
      setReplacingId('');
    }
  };

  const handleBulkSubmit = () => {
    const { entries, invalidLines } = parseBulkResourceLinks(pasteText, group, topic);
    if (entries.length === 0 && invalidLines.length === 0) {
      setPasteWarning('Paste one or more Google Drive or https:// links (one per line).');
      return;
    }
    if (entries.length > 0) {
      onBulkAddItems(group, entries);
    }
    if (invalidLines.length > 0) {
      setPasteText(invalidLines.join('\n'));
      setPasteWarning(
        `${entries.length} row(s) added. ${invalidLines.length} line(s) must start with https:// and were kept above to fix.`
      );
      return;
    }
    setPasteText('');
    setPasteWarning('');
    setPasteOpen(false);
  };

  const handleUrlPaste = (itemKey, item, e) => {
    const text = e.clipboardData?.getData('text') || '';
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length <= 1) return;

    e.preventDefault();
    const { entries, invalidLines } = parseBulkResourceLinks(text, group, topic);
    if (entries.length === 0) {
      setPasteOpen(true);
      setPasteText(text);
      setPasteWarning('Multi-line links must start with https://.');
      return;
    }

    const canReuseCurrentRow = !String(item.url || '').trim();
    if (canReuseCurrentRow) {
      const [first, ...rest] = entries;
      onUpdateItem(group, itemKey, {
        url: first.url,
        type: item.id ? item.type : first.type,
      });
      if (rest.length > 0) {
        onBulkAddItems(group, rest);
      }
    } else {
      onBulkAddItems(group, entries);
    }

    if (invalidLines.length > 0) {
      setPasteOpen(true);
      setPasteText(invalidLines.join('\n'));
      setPasteWarning(`${invalidLines.length} pasted line(s) did not start with https://.`);
    }
  };

  return (
    <section className="rounded-xl border border-ink-200/80 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 bg-ink-50/40 px-4 py-3">
        <div className="flex items-center gap-2">
          <span
            className={`grid h-7 w-7 place-items-center rounded-lg ${
              isNotes ? 'bg-primary-50 text-primary-600' : 'bg-indigo-50 text-indigo-600'
            }`}
          >
            {isNotes ? <FileText className="h-4 w-4" /> : <FolderOpen className="h-4 w-4" />}
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-semibold text-ink-900">{title}</h4>
              <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-700 tabular-nums">
                {items.length}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={uploadInputRef}
            type="file"
            accept={ACCEPT_ATTR}
            onChange={handleUploadPick}
            className="hidden"
          />
          <input
            ref={replaceInputRef}
            type="file"
            accept={ACCEPT_ATTR}
            onChange={handleReplacePick}
            className="hidden"
          />
          {courseId && (
            <button
              type="button"
              disabled={uploadingFile}
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {uploadingFile ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              {uploadingFile ? 'Uploading…' : 'Upload File'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setPasteOpen((v) => !v);
              setPasteWarning('');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-medium text-ink-700 transition hover:bg-ink-50"
          >
            <ClipboardPaste className="h-3.5 w-3.5 text-primary-600" />
            Paste Drive Links
          </button>
          <button
            type="button"
            onClick={() => onAddItem(group)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-50 px-2.5 py-1.5 text-xs font-semibold text-primary-700 ring-1 ring-inset ring-primary-200 transition hover:bg-primary-100"
          >
            <Plus className="h-3.5 w-3.5" />
            Add {isNotes ? 'Note' : 'Material'}
          </button>
        </div>
      </div>

      {uploadNotice && (
        <div
          role={uploadNotice.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2 border-b px-4 py-2.5 text-xs font-medium ${
            uploadNotice.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-700'
              : uploadNotice.type === 'warning'
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <span>{uploadNotice.text}</span>
          <button
            type="button"
            onClick={() => setUploadNotice(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
            aria-label="Dismiss notice"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {pasteOpen && (
        <div className="border-b border-primary-100 bg-primary-50/40 p-3.5 space-y-2">
          <label className="block text-xs font-semibold text-ink-800">
            Paste Google Drive / Resource Links (one https:// URL per line)
          </label>
          <textarea
            rows={3}
            value={pasteText}
            onChange={(e) => {
              setPasteText(e.target.value);
              if (pasteWarning) setPasteWarning('');
            }}
            placeholder={'https://drive.google.com/file/d/.../view\nhttps://drive.google.com/drive/folders/...'}
            className="field-input resize-y text-xs font-mono"
          />
          {pasteWarning && (
            <p className="text-xs font-medium text-amber-700">{pasteWarning}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setPasteOpen(false);
                setPasteText('');
                setPasteWarning('');
              }}
            >
              Close
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={handleBulkSubmit}>
              Create Rows
            </Button>
          </div>
        </div>
      )}

      <div className="divide-y divide-ink-100">
        {items.length === 0 ? (
          <div className="px-4 py-5 text-center text-xs text-ink-500">
            {emptyLabel}
          </div>
        ) : (
          items.map((item, idx) => {
            const itemKey = getItemKey(item, group, idx);
            const itemErr = topicErrors?.items?.[itemKey] || {};
            const legacyHttpUnchanged = isUnchangedLegacyHttpItem(item);
            const highlighted = Boolean(highlightItemId && item.id === highlightItemId);

            return (
              <div
                key={itemKey}
                className={`p-3.5 transition ${
                  highlighted ? 'bg-primary-50/40 ring-1 ring-inset ring-primary-200' : 'hover:bg-ink-50/30'
                }`}
              >
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[148px_minmax(0,1fr)_minmax(0,1.25fr)_auto] md:items-start">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-ink-500">
                      Resource Type
                    </label>
                    <select
                      value={item.type || 'pdf'}
                      onChange={(e) => onUpdateItem(group, itemKey, { type: e.target.value })}
                      className="field-input py-2 text-xs"
                      aria-label={`${title} row ${idx + 1} type`}
                    >
                      {RESOURCE_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-ink-500">
                      Title <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={item.title || ''}
                      onChange={(e) => onUpdateItem(group, itemKey, { title: e.target.value })}
                      placeholder={isNotes ? 'e.g. Linear Regression Notes' : 'e.g. Dataset / Colab Notebook'}
                      className={`field-input py-2 text-xs ${
                        itemErr.title ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''
                      }`}
                    />
                    {itemErr.title && <p className="mt-1 text-[11px] font-medium text-red-600">{itemErr.title}</p>}
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-ink-500">
                      {item.storageType === 'upload' ? 'Uploaded File (Private Storage)' : 'URL (https://)'}{' '}
                      {item.storageType !== 'upload' && <span className="text-red-500">*</span>}
                    </label>
                    {item.storageType === 'upload' ? (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-1.5 text-xs">
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-emerald-900">
                            {item.originalFilename || 'Stored File'}
                          </span>
                          <span className="ml-1.5 text-[10px] text-emerald-700">
                            {item.fileExtension || ''}
                            {item.fileSize ? ` · ${formatBytes(item.fileSize)}` : ''}
                          </span>
                        </div>
                        {item.id && (
                          <button
                            type="button"
                            disabled={replacingId === String(item.id)}
                            onClick={() => triggerReplace(item)}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"
                          >
                            {replacingId === String(item.id) ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Upload className="h-3 w-3" />
                            )}
                            Replace
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        <input
                          type="url"
                          value={item.url || ''}
                          onChange={(e) => onUpdateItem(group, itemKey, { url: e.target.value })}
                          onPaste={(e) => handleUrlPaste(itemKey, item, e)}
                          placeholder="https://drive.google.com/..."
                          className={`field-input py-2 text-xs ${
                            itemErr.url ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''
                          }`}
                        />
                        {itemErr.url && <p className="mt-1 text-[11px] font-medium text-red-600">{itemErr.url}</p>}
                      </>
                    )}
                  </div>

                  <div className="flex justify-end md:pt-5">
                    <button
                      type="button"
                      onClick={() => onRequestRemoveItem(group, itemKey, item)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                      title="Remove item"
                      aria-label={`Remove ${item.title || 'resource'}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Metadata & Warning Indicators preserved from backend */}
                {(item.isActive === false ||
                  legacyHttpUnchanged ||
                  item.hasDriveFolder ||
                  item.grantCount > 0 ||
                  topic.visibility === MIXED_VALUE ||
                  topic.category === MIXED_VALUE) && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    {item.isActive === false && (
                      <span className="inline-flex items-center rounded-md bg-rose-50 px-2 py-0.5 font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
                        Inactive
                      </span>
                    )}
                    {legacyHttpUnchanged && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                        <AlertTriangle className="h-3 w-3 text-amber-600" />
                        Legacy http:// link (preserved while unchanged)
                      </span>
                    )}
                    {item.hasDriveFolder && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 font-medium text-blue-700 ring-1 ring-inset ring-blue-200">
                        <FolderOpen className="h-3 w-3" />
                        Drive Folder{item.nodeCount ? ` (${item.nodeCount} cached)` : ''}
                      </span>
                    )}
                    {item.grantCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                        {item.grantCount} Direct Grant{item.grantCount === 1 ? '' : 's'}
                      </span>
                    )}
                    {topic.visibility === MIXED_VALUE && (
                      <span className="inline-flex items-center rounded-md bg-ink-100 px-2 py-0.5 font-medium text-ink-700">
                        Visibility: {VISIBILITY_LABEL_MAP[item.visibility] || item.visibility}
                      </span>
                    )}
                    {topic.category === MIXED_VALUE && (
                      <span className="inline-flex items-center rounded-md bg-ink-100 px-2 py-0.5 font-medium text-ink-700">
                        Category: {item.category || 'General'}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

/**
 * Wide (~1040px) modal for managing Resources:
 *  - Course-Specific: Two-panel Topics + Notes & Materials bulk editor
 *  - Placement Checklist / Platform Global: Single-resource editor
 */
export default function CourseResourceTopicsModal({
  open,
  onClose,
  courses = [],
  initialScope = 'course',
  initialCourseId = '',
  initialTopicId = '',
  initialHighlightItemId = '',
  editingSingleResource = null,
  onSaved,
}) {
  const [scopeMode, setScopeMode] = useState('course');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [staleConflict, setStaleConflict] = useState(false);

  // --- Single-resource state (Placement Checklist / Platform Global) ---
  const [singleForm, setSingleForm] = useState(EMPTY_SINGLE_FORM);
  const [singleBaselineSig, setSingleBaselineSig] = useState('');
  const [singleErrors, setSingleErrors] = useState({});

  // --- Course-Specific Topic Workspace state ---
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [loadingTopics, setLoadingTopics] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [courseVersion, setCourseVersion] = useState('');
  const [topics, setTopics] = useState([]);
  const [deletedResourceIds, setDeletedResourceIds] = useState([]);
  const [baselineSig, setBaselineSig] = useState('');
  const [selectedTopicKey, setSelectedTopicKey] = useState('');
  const [renamingTopicKey, setRenamingTopicKey] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [validationErrors, setValidationErrors] = useState({ courseId: '', topicsEmpty: '', topics: {} });

  // Track original category/visibility per topic so admin can revert back to Mixed
  const originalMixedMetaRef = useRef({});

  // --- Confirmation Dialogs ---
  const [deleteTopicConfirm, setDeleteTopicConfirm] = useState(null);
  const [deleteItemConfirm, setDeleteItemConfirm] = useState(null);
  const [unsavedPrompt, setUnsavedPrompt] = useState(null); // { message, onConfirm }

  const loadCourseTopics = useCallback(
    async (cId, preferredTopicId = '', preferredItemId = '') => {
      if (!cId) {
        setTopics([]);
        setDeletedResourceIds([]);
        setCourseVersion('');
        setSelectedTopicKey('');
        setBaselineSig(buildTopicsDraftSignature({ courseId: '', topics: [], deletedResourceIds: [] }));
        originalMixedMetaRef.current = {};
        return;
      }

      setLoadingTopics(true);
      setLoadError('');
      setStaleConflict(false);
      setSubmitError('');
      try {
        const res = await getCourseResourceTopics(cId);
        const loadedTopics = Array.isArray(res?.topics)
          ? res.topics.map((t, idx) => ({
              topicId: t.topicId || createClientKey('topic'),
              clientKey: t.topicId || createClientKey(`topic_${idx}`),
              isNewTopic: false,
              isMentorLiveSession: Boolean(t.isMentorLiveSession),
              topicTitle: t.topicTitle || 'General Resources',
              category: t.category || 'General',
              visibility: t.visibility || 'all_learners',
              notes: (t.notes || []).map((n) => ({ ...n, clientKey: n.id || createClientKey('note') })),
              materials: (t.materials || []).map((m) => ({ ...m, clientKey: m.id || createClientKey('mat') })),
            }))
          : [];

        const mixedMeta = {};
        loadedTopics.forEach((t, idx) => {
          const key = getTopicKey(t, idx);
          mixedMeta[key] = {
            hadMixedCategory: t.category === MIXED_VALUE,
            hadMixedVisibility: t.visibility === MIXED_VALUE,
          };
        });
        originalMixedMetaRef.current = mixedMeta;

        setTopics(loadedTopics);
        setDeletedResourceIds([]);
        setCourseVersion(res?.version || '');
        setValidationErrors({ courseId: '', topicsEmpty: '', topics: {} });

        if (loadedTopics.length > 0) {
          const targetByTopic = preferredTopicId
            ? loadedTopics.find((t) => t.topicId === preferredTopicId)
            : null;
          const targetByItem =
            !targetByTopic && preferredItemId
              ? loadedTopics.find(
                  (t) =>
                    (t.notes || []).some((n) => n.id === preferredItemId) ||
                    (t.materials || []).some((m) => m.id === preferredItemId)
                )
              : null;
          const active = targetByTopic || targetByItem || loadedTopics[0];
          setSelectedTopicKey(getTopicKey(active, 0));
        } else {
          setSelectedTopicKey('');
        }

        setBaselineSig(
          buildTopicsDraftSignature({
            courseId: cId,
            topics: loadedTopics,
            deletedResourceIds: [],
          })
        );
      } catch (err) {
        setLoadError(toErrorMessage(err, 'Failed to load existing course topics and resources.'));
      } finally {
        setLoadingTopics(false);
      }
    },
    []
  );

  // Initialize modal state whenever opened
  useEffect(() => {
    if (!open) return;

    setSubmitError('');
    setStaleConflict(false);
    setLoadError('');
    setSingleErrors({});
    setValidationErrors({ courseId: '', topicsEmpty: '', topics: {} });
    setDeleteTopicConfirm(null);
    setDeleteItemConfirm(null);
    setUnsavedPrompt(null);
    setRenamingTopicKey('');

    if (initialScope === 'placement' || initialScope === 'global') {
      setScopeMode(initialScope);
      const nextSingle = editingSingleResource
        ? {
            isPlacementChecklist: initialScope === 'placement',
            isGlobal: true,
            title: editingSingleResource.title || '',
            url: editingSingleResource.url || '',
            originalUrl: editingSingleResource.url || '',
            type: editingSingleResource.type || 'link',
            category:
              editingSingleResource.category ||
              (initialScope === 'placement' ? 'Placement Preparation Checklist' : 'General'),
            visibility: initialScope === 'placement' ? 'all_learners' : editingSingleResource.visibility || 'all_learners',
            description: editingSingleResource.description || '',
            isActive: editingSingleResource.isActive !== false,
          }
        : initialScope === 'placement'
        ? {
            ...EMPTY_SINGLE_FORM,
            isPlacementChecklist: true,
            isGlobal: true,
            title: 'Placement Preparation Checklist',
            category: 'Placement Preparation Checklist',
            visibility: 'all_learners',
            description: CHECKLIST_DEFAULT_DESC,
          }
        : { ...EMPTY_SINGLE_FORM, isPlacementChecklist: false, isGlobal: true };

      setSingleForm(nextSingle);
      setSingleBaselineSig(JSON.stringify(nextSingle));
      setSelectedCourseId('');
      setTopics([]);
      setDeletedResourceIds([]);
      setBaselineSig(buildTopicsDraftSignature({ courseId: '', topics: [], deletedResourceIds: [] }));
      return;
    }

    setScopeMode('course');
    setSingleForm({ ...EMPTY_SINGLE_FORM });
    setSingleBaselineSig(JSON.stringify(EMPTY_SINGLE_FORM));
    const cId = initialCourseId || '';
    setSelectedCourseId(cId);
    loadCourseTopics(cId, initialTopicId, initialHighlightItemId);
  }, [open, initialScope, initialCourseId, initialTopicId, initialHighlightItemId, editingSingleResource, loadCourseTopics]);

  const currentCourseSig = useMemo(
    () => buildTopicsDraftSignature({ courseId: selectedCourseId, topics, deletedResourceIds }),
    [selectedCourseId, topics, deletedResourceIds]
  );

  const isDirty = useMemo(() => {
    if (!open) return false;
    if (scopeMode === 'course') {
      return Boolean(baselineSig) && currentCourseSig !== baselineSig;
    }
    return Boolean(singleBaselineSig) && JSON.stringify(singleForm) !== singleBaselineSig;
  }, [open, scopeMode, baselineSig, currentCourseSig, singleBaselineSig, singleForm]);

  const selectedTopicIndex = useMemo(() => {
    const idx = topics.findIndex((t, i) => getTopicKey(t, i) === selectedTopicKey);
    return idx >= 0 ? idx : topics.length > 0 ? 0 : -1;
  }, [topics, selectedTopicKey]);

  const selectedTopic = selectedTopicIndex >= 0 ? topics[selectedTopicIndex] : null;
  const activeTopicKey = selectedTopic ? getTopicKey(selectedTopic, selectedTopicIndex) : '';

  const confirmIfDirty = (message, action) => {
    if (!isDirty) {
      action();
      return;
    }
    setUnsavedPrompt({
      message,
      onConfirm: () => {
        setUnsavedPrompt(null);
        action();
      },
    });
  };

  const handleRequestClose = () => {
    if (submitting) return;
    if (deleteTopicConfirm || deleteItemConfirm || unsavedPrompt) {
      setDeleteTopicConfirm(null);
      setDeleteItemConfirm(null);
      setUnsavedPrompt(null);
      return;
    }
    confirmIfDirty('You have unsaved changes. Discard your changes and close the editor?', () => {
      onClose?.();
    });
  };

  const handleScopeSwitch = (nextScope) => {
    if (nextScope === scopeMode || submitting) return;
    confirmIfDirty('Switching resource scope will discard your unsaved edits. Continue?', () => {
      setScopeMode(nextScope);
      setSubmitError('');
      setSingleErrors({});
      setValidationErrors({ courseId: '', topicsEmpty: '', topics: {} });

      if (nextScope === 'placement') {
        const nextSingle = {
          ...EMPTY_SINGLE_FORM,
          isPlacementChecklist: true,
          isGlobal: true,
          title: 'Placement Preparation Checklist',
          category: 'Placement Preparation Checklist',
          visibility: 'all_learners',
          description: CHECKLIST_DEFAULT_DESC,
        };
        setSingleForm(nextSingle);
        setSingleBaselineSig(JSON.stringify(nextSingle));
      } else if (nextScope === 'global') {
        const nextSingle = {
          ...EMPTY_SINGLE_FORM,
          isPlacementChecklist: false,
          isGlobal: true,
        };
        setSingleForm(nextSingle);
        setSingleBaselineSig(JSON.stringify(nextSingle));
      } else {
        setSelectedCourseId('');
        loadCourseTopics('');
      }
    });
  };

  const handleCourseSelectChange = (nextCourseId) => {
    if (nextCourseId === selectedCourseId) return;
    confirmIfDirty('Switching courses will discard unsaved topic/resource changes. Continue?', () => {
      setSelectedCourseId(nextCourseId);
      loadCourseTopics(nextCourseId);
    });
  };

  // --- Topic Actions ---
  const handleAddTopic = () => {
    const newTopic = createEmptyTopic(`Topic ${topics.length + 1}`, {
      notes: [createEmptyItem('notes')],
      materials: [],
    });
    const nextKey = getTopicKey(newTopic, topics.length);
    setTopics((prev) => [...prev, newTopic]);
    setSelectedTopicKey(nextKey);
    setValidationErrors((prev) => ({ ...prev, topicsEmpty: '' }));
  };

  const handleUpdateSelectedTopic = (patch) => {
    if (!activeTopicKey) return;
    setTopics((prev) =>
      prev.map((t, idx) => (getTopicKey(t, idx) === activeTopicKey ? { ...t, ...patch } : t))
    );
  };

  const handleMoveTopic = (index, direction) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= topics.length) return;
    setTopics((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  const commitInlineRename = (topicKey) => {
    const clean = renameDraft.trim();
    if (clean) {
      setTopics((prev) =>
        prev.map((t, idx) => (getTopicKey(t, idx) === topicKey ? { ...t, topicTitle: clean } : t))
      );
    }
    setRenamingTopicKey('');
  };

  const handleConfirmDeleteTopic = () => {
    if (!deleteTopicConfirm) return;
    const { topicKey, topic } = deleteTopicConfirm;
    const idsToDelete = [...(topic.notes || []), ...(topic.materials || [])]
      .filter((item) => Boolean(item.id))
      .map((item) => String(item.id));

    if (idsToDelete.length > 0) {
      setDeletedResourceIds((prev) => Array.from(new Set([...prev, ...idsToDelete])));
    }

    setTopics((prev) => {
      const remaining = prev.filter((t, idx) => getTopicKey(t, idx) !== topicKey);
      if (activeTopicKey === topicKey) {
        setSelectedTopicKey(remaining[0] ? getTopicKey(remaining[0], 0) : '');
      }
      return remaining;
    });
    setDeleteTopicConfirm(null);
  };

  // --- Item Row Actions ---
  const handleAddItem = (group) => {
    if (!selectedTopic) return;
    const item = createEmptyItem(group, {
      category: selectedTopic.category && selectedTopic.category !== MIXED_VALUE ? selectedTopic.category : 'General',
      visibility:
        selectedTopic.visibility && selectedTopic.visibility !== MIXED_VALUE
          ? selectedTopic.visibility
          : 'enrolled_only',
    });
    handleUpdateSelectedTopic({
      [group]: [...(selectedTopic[group] || []), item],
    });
  };

  const handleBulkAddItems = (group, newItems) => {
    if (!selectedTopic || !newItems.length) return;
    handleUpdateSelectedTopic({
      [group]: [...(selectedTopic[group] || []), ...newItems],
    });
  };

  const handleUpdateItem = (group, itemKey, patch) => {
    if (!selectedTopic) return;
    handleUpdateSelectedTopic({
      [group]: (selectedTopic[group] || []).map((item, idx) =>
        getItemKey(item, group, idx) === itemKey ? { ...item, ...patch } : item
      ),
    });
  };

  const executeRemoveItem = (group, itemKey, item) => {
    if (!selectedTopic) return;
    if (item?.id) {
      setDeletedResourceIds((prev) => Array.from(new Set([...prev, String(item.id)])));
    }
    handleUpdateSelectedTopic({
      [group]: (selectedTopic[group] || []).filter((r, idx) => getItemKey(r, group, idx) !== itemKey),
    });
  };

  const handleRequestRemoveItem = (group, itemKey, item) => {
    if (item?.id && (item.hasDriveFolder || Number(item.grantCount || 0) > 0)) {
      setDeleteItemConfirm({ group, itemKey, item });
      return;
    }
    executeRemoveItem(group, itemKey, item);
  };

  // --- Save Handlers ---
  const handleSaveSingle = async () => {
    const errs = {};
    if (!singleForm.title.trim()) errs.title = 'Please enter a resource title.';
    const trimmedUrl = singleForm.url.trim();
    const isUnchangedLegacy =
      Boolean(editingSingleResource) &&
      trimmedUrl === String(singleForm.originalUrl || '').trim() &&
      /^http:\/\//i.test(trimmedUrl);

    if (!trimmedUrl) {
      errs.url = 'Resource URL is required.';
    } else if (!isValidHttpsUrl(trimmedUrl) && !isUnchangedLegacy) {
      errs.url = 'URL must start with https://';
    }

    if (Object.keys(errs).length > 0) {
      setSingleErrors(errs);
      return;
    }

    setSingleErrors({});
    setSubmitError('');
    setSubmitting(true);
    try {
      const isChecklist = scopeMode === 'placement';
      const payload = {
        title: singleForm.title.trim(),
        url: trimmedUrl,
        type: singleForm.type,
        category: isChecklist ? 'Placement Preparation Checklist' : singleForm.category.trim() || 'General',
        visibility: isChecklist ? 'all_learners' : singleForm.visibility,
        description: singleForm.description.trim(),
        isGlobal: true,
        isPlacementChecklist: isChecklist,
        courseId: null,
        isActive: singleForm.isActive !== false,
      };

      if (editingSingleResource) {
        const editId = editingSingleResource.id || editingSingleResource._id;
        await updateResource(editId, payload);
        onSaved?.({ mode: 'single', action: 'updated', message: 'Resource updated successfully.' });
      } else {
        await addResource(payload);
        onSaved?.({ mode: 'single', action: 'created', message: 'Resource added successfully.' });
      }
      onClose?.();
    } catch (err) {
      setSubmitError(toErrorMessage(err, 'Failed to save resource.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveCourseTopics = async () => {
    setSubmitError('');
    setStaleConflict(false);

    const { valid, errors } = validateCourseTopicsDraft({
      courseId: selectedCourseId,
      topics,
    });
    setValidationErrors(errors);

    if (!valid) {
      // Jump to the first topic with an error so the admin immediately sees it
      const firstErroredIdx = topics.findIndex((t, i) =>
        topicHasValidationError(errors, getTopicKey(t, i))
      );
      if (firstErroredIdx >= 0) {
        setSelectedTopicKey(getTopicKey(topics[firstErroredIdx], firstErroredIdx));
      }
      setSubmitError('Please fix the highlighted fields before saving.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await saveCourseResourceTopics(selectedCourseId, {
        expectedVersion: courseVersion,
        deletedResourceIds,
        topics: topics.map((t, idx) => ({
          topicId: t.isNewTopic ? '' : t.topicId,
          clientKey: getTopicKey(t, idx),
          topicTitle: t.topicTitle.trim(),
          category: t.category === MIXED_VALUE ? MIXED_VALUE : t.category.trim() || 'General',
          visibility: t.visibility || MIXED_VALUE,
          notes: (t.notes || []).map((n, i) => ({
            id: n.id || null,
            clientKey: getItemKey(n, 'notes', i),
            type: n.type || 'pdf',
            title: String(n.title || '').trim(),
            url: String(n.url || '').trim(),
            storageType: n.storageType || 'drive',
            category: n.category,
            visibility: n.visibility,
          })),
          materials: (t.materials || []).map((m, i) => ({
            id: m.id || null,
            clientKey: getItemKey(m, 'materials', i),
            type: m.type || 'pdf',
            title: String(m.title || '').trim(),
            url: String(m.url || '').trim(),
            storageType: m.storageType || 'drive',
            category: m.category,
            visibility: m.visibility,
          })),
        })),
      });

      const s = result?.summary || {};
      const parts = [];
      if (s.createdCount) parts.push(`${s.createdCount} added`);
      if (s.updatedCount) parts.push(`${s.updatedCount} updated`);
      if (s.deletedCount) parts.push(`${s.deletedCount} removed`);
      const summaryText = parts.length ? ` (${parts.join(', ')})` : '';

      onSaved?.({
        mode: 'course_topics',
        courseId: selectedCourseId,
        message: `Course resources saved${summaryText}.`,
      });
      onClose?.();
    } catch (err) {
      const resp = err?.response?.data;
      if (err?.response?.status === 409 || resp?.code === 'STALE_COURSE_RESOURCES') {
        setStaleConflict(true);
        setSubmitError(resp?.error || 'Course resources changed since you opened this editor.');
      } else if (resp?.fieldErrors) {
        const mergedErr = {
          courseId: '',
          topicsEmpty: '',
          topics: resp.fieldErrors.topics || {},
        };
        setValidationErrors(mergedErr);
        const firstErroredIdx = topics.findIndex((t, i) =>
          topicHasValidationError(mergedErr, getTopicKey(t, i))
        );
        if (firstErroredIdx >= 0) {
          setSelectedTopicKey(getTopicKey(topics[firstErroredIdx], firstErroredIdx));
        }
        setSubmitError(resp?.error || 'Please fix the highlighted validation errors.');
      } else {
        setSubmitError(toErrorMessage(err, 'Failed to save course resources.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (submitting) return;
    if (scopeMode === 'course') {
      handleSaveCourseTopics();
    } else {
      handleSaveSingle();
    }
  };

  const selectedTopicOriginalMixed = originalMixedMetaRef.current[activeTopicKey] || {};
  const selectedTopicErrors = validationErrors.topics?.[activeTopicKey] || {};
  const deleteTopicImpact = useMemo(() => {
    if (!deleteTopicConfirm?.topic) return null;
    const allItems = [
      ...(deleteTopicConfirm.topic.notes || []),
      ...(deleteTopicConfirm.topic.materials || []),
    ];
    return collectDeleteImpact(allItems);
  }, [deleteTopicConfirm]);

  const footerNode = (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
        {isDirty && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
            Unsaved changes
          </span>
        )}
        {scopeMode === 'course' && deletedResourceIds.length > 0 && (
          <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-1 font-medium text-rose-700 ring-1 ring-inset ring-rose-200">
            {deletedResourceIds.length} queued for deletion on save
          </span>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        <Button type="button" variant="secondary" onClick={handleRequestClose} disabled={submitting}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          loading={submitting}
          disabled={submitting || (scopeMode === 'course' && loadingTopics)}
          onClick={handleSubmit}
        >
          {submitting ? 'Saving...' : 'Save Resources'}
        </Button>
      </div>
    </>
  );

  return (
    <>
      <Modal
        open={open}
        onClose={handleRequestClose}
        fixedLayout
        panelClassName="max-w-[1040px]"
        title={editingSingleResource ? 'Edit Resource' : 'Manage Course & Platform Resources'}
        description={
          scopeMode === 'course'
            ? 'Organize course study materials by topic, manage Notes & Materials, and bulk-paste Google Drive links.'
            : 'Configure a Placement Checklist or Platform Global resource.'
        }
        footer={footerNode}
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Top Scope Selector + Course Selector */}
          <div className="rounded-xl border border-ink-200/80 bg-ink-50/40 p-4 space-y-4">
            <div>
              <label className="field-label mb-1.5 block">Resource Scope</label>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => handleScopeSwitch('placement')}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                    scopeMode === 'placement'
                      ? 'border-emerald-600 bg-emerald-50/60 text-emerald-950 ring-1 ring-emerald-600'
                      : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                  }`}
                >
                  <Briefcase
                    className={`h-5 w-5 shrink-0 ${
                      scopeMode === 'placement' ? 'text-emerald-600' : 'text-ink-500'
                    }`}
                  />
                  <div>
                    <div className="text-xs font-semibold">Placement Checklist</div>
                    <div className="text-[11px] text-ink-500">All learners</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleScopeSwitch('course')}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                    scopeMode === 'course'
                      ? 'border-primary-600 bg-primary-50/60 text-primary-950 ring-1 ring-primary-600'
                      : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                  }`}
                >
                  <BookOpen
                    className={`h-5 w-5 shrink-0 ${
                      scopeMode === 'course' ? 'text-primary-600' : 'text-ink-500'
                    }`}
                  />
                  <div>
                    <div className="text-xs font-semibold">Course-Specific</div>
                    <div className="text-[11px] text-ink-500">Topics, Notes & Materials</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleScopeSwitch('global')}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                    scopeMode === 'global'
                      ? 'border-primary-600 bg-primary-50/60 text-primary-950 ring-1 ring-primary-600'
                      : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                  }`}
                >
                  <Globe
                    className={`h-5 w-5 shrink-0 ${
                      scopeMode === 'global' ? 'text-primary-600' : 'text-ink-500'
                    }`}
                  />
                  <div>
                    <div className="text-xs font-semibold">Platform Global</div>
                    <div className="text-[11px] text-ink-500">General platform</div>
                  </div>
                </button>
              </div>
            </div>

            {scopeMode === 'course' && (
              <div>
                <label htmlFor="topics-course-select" className="field-label">
                  Associated Course <span className="text-red-500">*</span>
                </label>
                <select
                  id="topics-course-select"
                  className={`field-input ${
                    validationErrors.courseId ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''
                  }`}
                  value={selectedCourseId}
                  onChange={(e) => handleCourseSelectChange(e.target.value)}
                  disabled={loadingTopics}
                >
                  <option value="">Select a course to load or add topics...</option>
                  {courses.map((c) => {
                    const cId = c.id || c._id;
                    return (
                      <option key={cId} value={cId}>
                        {c.title}
                      </option>
                    );
                  })}
                </select>
                {validationErrors.courseId && (
                  <p className="mt-1 text-xs font-medium text-red-600">{validationErrors.courseId}</p>
                )}
              </div>
            )}
          </div>

          {/* Error / Stale Conflict Banner */}
          {submitError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
            >
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-red-600" />
                <span>{submitError}</span>
              </div>
              {staleConflict && selectedCourseId && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => loadCourseTopics(selectedCourseId, activeTopicKey)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reload Latest Course Data
                </Button>
              )}
            </div>
          )}

          {/* COURSE-SPECIFIC WORKSPACE */}
          {scopeMode === 'course' ? (
            !selectedCourseId ? (
              <div className="rounded-xl border border-dashed border-ink-200 bg-ink-50/30 px-6 py-10 text-center">
                <BookOpen className="mx-auto h-8 w-8 text-primary-500" />
                <h3 className="mt-3 text-sm font-semibold text-ink-900">
                  Select a course to manage its topics
                </h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-ink-500">
                  Existing topics, notes, and materials will load automatically so you can add, rename, reorder, and update everything in one place.
                </p>
              </div>
            ) : loadingTopics ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-ink-100 bg-white py-12 text-ink-500">
                <Loader2 className="h-6 w-6 animate-spin text-primary-600" />
                <p className="mt-2 text-xs font-medium">Loading course topics and resources...</p>
              </div>
            ) : loadError ? (
              <div className="rounded-xl border border-red-200 bg-red-50/70 p-6 text-center">
                <p className="text-xs font-semibold text-red-700">{loadError}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="mt-3"
                  onClick={() => loadCourseTopics(selectedCourseId, activeTopicKey)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-[290px_minmax(0,1fr)]">
                {/* LEFT PANEL: TOPICS */}
                <aside className="flex flex-col rounded-xl border border-ink-200/80 bg-ink-50/40">
                  <div className="flex items-center justify-between gap-2 border-b border-ink-200/70 px-3.5 py-3">
                    <div className="flex items-center gap-1.5">
                      <Layers className="h-4 w-4 text-primary-600" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-ink-800">
                        Topics ({topics.length})
                      </h3>
                    </div>
                    <Button type="button" size="sm" variant="soft" onClick={handleAddTopic}>
                      <Plus className="h-3.5 w-3.5" />
                      Add Topic
                    </Button>
                  </div>

                  {validationErrors.topicsEmpty && (
                    <div className="mx-3 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                      {validationErrors.topicsEmpty}
                    </div>
                  )}

                  <div className="max-h-[460px] space-y-2 overflow-y-auto p-3">
                    {topics.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-ink-200 bg-white p-4 text-center text-xs text-ink-500">
                        No topics yet for this course. Click <strong>Add Topic</strong> to begin.
                      </div>
                    ) : (
                      topics.map((topic, idx) => {
                        const tKey = getTopicKey(topic, idx);
                        const isSelected = tKey === activeTopicKey;
                        const hasErr = topicHasValidationError(validationErrors, tKey);
                        const notesCount = (topic.notes || []).length;
                        const materialsCount = (topic.materials || []).length;
                        const isRenaming = renamingTopicKey === tKey;

                        return (
                          <div
                            key={tKey}
                            className={`group rounded-xl border p-2.5 transition ${
                              hasErr
                                ? isSelected
                                  ? 'border-red-500 bg-red-50/40 ring-1 ring-red-500'
                                  : 'border-red-300 bg-red-50/30 hover:border-red-400'
                                : isSelected
                                ? 'border-primary-600 bg-white shadow-xs ring-1 ring-primary-600'
                                : 'border-ink-200/80 bg-white hover:border-primary-300'
                            }`}
                          >
                            {isRenaming ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  autoFocus
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitInlineRename(tKey);
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setRenamingTopicKey('');
                                    }
                                  }}
                                  className="field-input py-1 px-2 text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() => commitInlineRename(tKey)}
                                  className="rounded-md p-1 text-emerald-600 hover:bg-emerald-50"
                                  title="Save topic name"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingTopicKey('')}
                                  className="rounded-md p-1 text-ink-400 hover:bg-ink-100"
                                  title="Cancel rename"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTopicKey(tKey)}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`truncate text-xs font-semibold ${
                                        isSelected ? 'text-primary-900' : 'text-ink-900'
                                      }`}
                                    >
                                      {topic.topicTitle?.trim() || 'Untitled Topic'}
                                    </span>
                                    {hasErr && (
                                      <span
                                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold text-white"
                                        title="This topic has validation errors"
                                      >
                                        !
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-[11px] text-ink-500 tabular-nums">
                                    {notesCount} {notesCount === 1 ? 'Note' : 'Notes'} · {materialsCount}{' '}
                                    {materialsCount === 1 ? 'Material' : 'Materials'}
                                  </p>
                                </button>

                                <div className="flex shrink-0 items-center gap-0.5">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => handleMoveTopic(idx, -1)}
                                    className="rounded p-1 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700 disabled:opacity-30"
                                    title="Move topic up"
                                    aria-label="Move topic up"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === topics.length - 1}
                                    onClick={() => handleMoveTopic(idx, 1)}
                                    className="rounded p-1 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700 disabled:opacity-30"
                                    title="Move topic down"
                                    aria-label="Move topic down"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRenamingTopicKey(tKey);
                                      setRenameDraft(topic.topicTitle || '');
                                    }}
                                    className="rounded p-1 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
                                    title="Rename topic"
                                    aria-label="Rename topic"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTopicConfirm({ topicKey: tKey, topic })}
                                    className="rounded p-1 text-red-400 transition hover:bg-red-50 hover:text-red-600"
                                    title="Delete topic"
                                    aria-label="Delete topic"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </aside>

                {/* RIGHT PANEL: SELECTED TOPIC */}
                <div className="min-w-0 space-y-4">
                  {!selectedTopic ? (
                    <div className="rounded-xl border border-dashed border-ink-200 bg-white px-6 py-10 text-center">
                      <Layers className="mx-auto h-7 w-7 text-ink-400" />
                      <p className="mt-2 text-xs font-medium text-ink-600">
                        Add a topic on the left panel to add Notes and Materials.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        className="mt-3"
                        onClick={handleAddTopic}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add First Topic
                      </Button>
                    </div>
                  ) : (
                    <>
                      {/* Topic Header Fields */}
                      <div className="rounded-xl border border-ink-200/80 bg-white p-4 space-y-3">
                        {selectedTopicErrors.empty && (
                          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                            {selectedTopicErrors.empty}
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div className="sm:col-span-1">
                            <label htmlFor="topic-title-input" className="field-label text-xs">
                              Topic Title <span className="text-red-500">*</span>
                            </label>
                            <input
                              id="topic-title-input"
                              type="text"
                              value={selectedTopic.topicTitle || ''}
                              onChange={(e) => handleUpdateSelectedTopic({ topicTitle: e.target.value })}
                              placeholder="e.g. Linear Regression"
                              className={`field-input py-2 text-xs ${
                                selectedTopicErrors.topicTitle
                                  ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                                  : ''
                              }`}
                            />
                            {selectedTopicErrors.topicTitle && (
                              <p className="mt-1 text-[11px] font-medium text-red-600">
                                {selectedTopicErrors.topicTitle}
                              </p>
                            )}
                          </div>

                          <div>
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                              <label htmlFor="topic-category-input" className="text-xs font-medium text-ink-800">
                                Category
                              </label>
                              {selectedTopic.category === MIXED_VALUE ? (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                                  Mixed
                                </span>
                              ) : (
                                selectedTopicOriginalMixed.hadMixedCategory && (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateSelectedTopic({ category: MIXED_VALUE })}
                                    className="text-[10px] font-semibold text-primary-600 hover:underline"
                                  >
                                    Restore Mixed
                                  </button>
                                )
                              )}
                            </div>
                            <input
                              id="topic-category-input"
                              type="text"
                              list="topic-resource-categories"
                              value={selectedTopic.category === MIXED_VALUE ? '' : selectedTopic.category || ''}
                              onChange={(e) =>
                                handleUpdateSelectedTopic({
                                  category: e.target.value,
                                })
                              }
                              placeholder={
                                selectedTopic.category === MIXED_VALUE
                                  ? 'Mixed (keep item values)'
                                  : 'e.g. Lecture Notes, Datasets'
                              }
                              className="field-input py-2 text-xs"
                            />
                            <datalist id="topic-resource-categories">
                              <option value="General" />
                              <option value="Lecture Notes" />
                              <option value="Cheat Sheets" />
                              <option value="Datasets" />
                              <option value="Templates" />
                              <option value="Interview Prep" />
                              <option value="Project Files" />
                            </datalist>
                          </div>

                          <div>
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                              <label htmlFor="topic-visibility-select" className="text-xs font-medium text-ink-800">
                                Access Visibility
                              </label>
                              {selectedTopic.visibility === MIXED_VALUE && (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                                  Mixed
                                </span>
                              )}
                            </div>
                            <select
                              id="topic-visibility-select"
                              value={selectedTopic.visibility || 'all_learners'}
                              onChange={(e) => handleUpdateSelectedTopic({ visibility: e.target.value })}
                              className="field-input py-2 text-xs"
                            >
                              {selectedTopicOriginalMixed.hadMixedVisibility && (
                                <option value={MIXED_VALUE}>Mixed — keep each item&apos;s value</option>
                              )}
                              {VISIBILITY_OPTIONS.map((v) => (
                                <option key={v.value} value={v.value}>
                                  {v.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {(selectedTopic.category === MIXED_VALUE || selectedTopic.visibility === MIXED_VALUE) && (
                          <p className="text-[11px] text-amber-800">
                            Items in this topic have differing values. Keeping <strong>Mixed</strong> preserves every existing item&apos;s own setting without accidentally widening access.
                          </p>
                        )}
                      </div>

                      {/* NOTES SECTION */}
                      <TopicItemsSection
                        group="notes"
                        title="Notes"
                        emptyLabel="No notes in this topic yet. Upload a PDF/document or paste Drive links."
                        courseId={selectedCourseId}
                        items={selectedTopic.notes || []}
                        topic={selectedTopic}
                        topicErrors={selectedTopicErrors}
                        highlightItemId={initialHighlightItemId}
                        onAddItem={handleAddItem}
                        onBulkAddItems={handleBulkAddItems}
                        onUpdateItem={handleUpdateItem}
                        onRequestRemoveItem={handleRequestRemoveItem}
                        onFileUploaded={(uploaded) =>
                          loadCourseTopics(selectedCourseId, uploaded?.topicId || activeTopicKey)
                        }
                        onFileReplaced={(replaced) =>
                          loadCourseTopics(selectedCourseId, replaced?.topicId || activeTopicKey)
                        }
                      />

                      {/* MATERIALS SECTION */}
                      <TopicItemsSection
                        group="materials"
                        title="Materials"
                        emptyLabel="No materials in this topic yet. Upload a PDF/document or paste Drive links."
                        courseId={selectedCourseId}
                        items={selectedTopic.materials || []}
                        topic={selectedTopic}
                        topicErrors={selectedTopicErrors}
                        highlightItemId={initialHighlightItemId}
                        onAddItem={handleAddItem}
                        onBulkAddItems={handleBulkAddItems}
                        onUpdateItem={handleUpdateItem}
                        onRequestRemoveItem={handleRequestRemoveItem}
                        onFileUploaded={(uploaded) =>
                          loadCourseTopics(selectedCourseId, uploaded?.topicId || activeTopicKey)
                        }
                        onFileReplaced={(replaced) =>
                          loadCourseTopics(selectedCourseId, replaced?.topicId || activeTopicKey)
                        }
                      />
                    </>
                  )}
                </div>
              </div>
            )
          ) : (
            /* SINGLE-RESOURCE EDITOR FOR PLACEMENT CHECKLIST & PLATFORM GLOBAL */
            <div className="space-y-4">
              <div>
                <label htmlFor="single-res-title" className="field-label">
                  Resource Title <span className="text-red-500">*</span>
                </label>
                <input
                  id="single-res-title"
                  type="text"
                  className={`field-input ${
                    singleErrors.title ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''
                  }`}
                  placeholder={
                    scopeMode === 'placement'
                      ? 'Placement Preparation Checklist'
                      : 'e.g. Complete Python Cheat Sheet & Reference'
                  }
                  value={singleForm.title}
                  onChange={(e) => setSingleForm((p) => ({ ...p, title: e.target.value }))}
                />
                {singleErrors.title && (
                  <p className="mt-1 text-xs font-medium text-red-600">{singleErrors.title}</p>
                )}
              </div>

              <div>
                <label htmlFor="single-res-url" className="field-label">
                  Resource URL (Google Drive / Cloud Link) <span className="text-red-500">*</span>
                </label>
                <input
                  id="single-res-url"
                  type="url"
                  className={`field-input ${
                    singleErrors.url ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''
                  }`}
                  placeholder="https://drive.google.com/file/d/..."
                  value={singleForm.url}
                  onChange={(e) => setSingleForm((p) => ({ ...p, url: e.target.value }))}
                />
                {singleErrors.url ? (
                  <p className="mt-1 text-xs font-medium text-red-600">{singleErrors.url}</p>
                ) : (
                  <p className="mt-1 text-xs text-ink-400">
                    {isUnchangedLegacyHttpItem({
                      id: editingSingleResource?.id || editingSingleResource?._id,
                      url: singleForm.url,
                      originalUrl: singleForm.originalUrl,
                    })
                      ? 'Legacy http:// link detected — preserved while unchanged; new or updated links must start with https://'
                      : 'Must be a secure https:// link.'}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="single-res-type" className="field-label">
                    Resource Type
                  </label>
                  <select
                    id="single-res-type"
                    className="field-input"
                    value={singleForm.type}
                    onChange={(e) => setSingleForm((p) => ({ ...p, type: e.target.value }))}
                  >
                    {RESOURCE_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="single-res-visibility" className="field-label">
                    Access Visibility
                  </label>
                  <select
                    id="single-res-visibility"
                    className="field-input"
                    value={singleForm.visibility}
                    onChange={(e) => setSingleForm((p) => ({ ...p, visibility: e.target.value }))}
                    disabled={scopeMode === 'placement'}
                  >
                    {VISIBILITY_OPTIONS.map((v) => (
                      <option key={v.value} value={v.value}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                  {scopeMode === 'placement' && (
                    <p className="mt-1 text-[11px] text-ink-400">
                      Placement Checklist is automatically accessible to all learners.
                    </p>
                  )}
                </div>
              </div>

              {scopeMode !== 'placement' && (
                <div>
                  <label htmlFor="single-res-category" className="field-label">
                    Category
                  </label>
                  <input
                    id="single-res-category"
                    type="text"
                    list="single-resource-categories"
                    className="field-input"
                    placeholder="e.g. Cheat Sheets, Notes, Datasets, Interview Prep"
                    value={singleForm.category}
                    onChange={(e) => setSingleForm((p) => ({ ...p, category: e.target.value }))}
                  />
                  <datalist id="single-resource-categories">
                    <option value="General" />
                    <option value="Cheat Sheets" />
                    <option value="Lecture Notes" />
                    <option value="Datasets" />
                    <option value="Templates" />
                    <option value="Interview Prep" />
                    <option value="Project Files" />
                  </datalist>
                </div>
              )}

              <div>
                <label htmlFor="single-res-description" className="field-label">
                  Description (Optional)
                </label>
                <textarea
                  id="single-res-description"
                  rows={2}
                  className="field-input resize-y"
                  placeholder="Brief summary or instructions for learners"
                  value={singleForm.description}
                  onChange={(e) => setSingleForm((p) => ({ ...p, description: e.target.value }))}
                />
              </div>

              <label className="flex cursor-pointer select-none items-center gap-2.5 text-xs font-medium text-ink-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-500"
                  checked={singleForm.isActive !== false}
                  onChange={(e) => setSingleForm((p) => ({ ...p, isActive: e.target.checked }))}
                />
                <span>Active resource (enabled for authorized learners)</span>
              </label>
            </div>
          )}
        </form>
      </Modal>

      {/* Delete Topic Confirmation Modal */}
      <Modal
        open={Boolean(deleteTopicConfirm)}
        onClose={() => setDeleteTopicConfirm(null)}
        title="Delete Topic?"
        panelClassName="max-w-md p-6"
      >
        {deleteTopicConfirm && (
          <div className="space-y-4">
            <p className="text-sm text-ink-700">
              Are you sure you want to remove topic{' '}
              <strong className="text-ink-900">
                {deleteTopicConfirm.topic.topicTitle || 'Untitled Topic'}
              </strong>{' '}
              ({deleteTopicImpact?.totalItems || 0} item
              {(deleteTopicImpact?.totalItems || 0) === 1 ? '' : 's'})?
            </p>

            {deleteTopicImpact &&
              (deleteTopicImpact.driveFolderCount > 0 || deleteTopicImpact.totalGrantCount > 0) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>Warning: Protected items in this topic</span>
                  </div>
                  {deleteTopicImpact.driveFolderCount > 0 && (
                    <p>
                      • {deleteTopicImpact.driveFolderCount} item(s) link to Google Drive folders; deleting them will remove masked folder access on save.
                    </p>
                  )}
                  {deleteTopicImpact.totalGrantCount > 0 && (
                    <p>
                      • {deleteTopicImpact.grantItemsCount} item(s) have {deleteTopicImpact.totalGrantCount} direct learner access grant(s) that will be revoked on save.
                    </p>
                  )}
                </div>
              )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={() => setDeleteTopicConfirm(null)}>
                Cancel
              </Button>
              <Button type="button" variant="danger" onClick={handleConfirmDeleteTopic}>
                Delete Topic
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Single Item Warning Modal (Drive Folder or Access Grants) */}
      <Modal
        open={Boolean(deleteItemConfirm)}
        onClose={() => setDeleteItemConfirm(null)}
        title="Remove Protected Resource?"
        panelClassName="max-w-md p-6"
      >
        {deleteItemConfirm && (
          <div className="space-y-4">
            <p className="text-sm text-ink-700">
              Remove <strong className="text-ink-900">{deleteItemConfirm.item.title || 'this resource'}</strong>?
            </p>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>Deletion Impact</span>
              </div>
              {deleteItemConfirm.item.hasDriveFolder && (
                <p>
                  • This resource maps to a Google Drive folder
                  {deleteItemConfirm.item.nodeCount ? ` (${deleteItemConfirm.item.nodeCount} cached nested items)` : ''}. Learners will lose access to this folder once you save.
                </p>
              )}
              {Number(deleteItemConfirm.item.grantCount || 0) > 0 && (
                <p>
                  • {deleteItemConfirm.item.grantCount} learner(s) have direct Resource Access grants to this item, which will be revoked on save.
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={() => setDeleteItemConfirm(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={() => {
                  executeRemoveItem(
                    deleteItemConfirm.group,
                    deleteItemConfirm.itemKey,
                    deleteItemConfirm.item
                  );
                  setDeleteItemConfirm(null);
                }}
              >
                Remove Resource
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Unsaved Changes Confirmation Modal */}
      <Modal
        open={Boolean(unsavedPrompt)}
        onClose={() => setUnsavedPrompt(null)}
        title="Unsaved Changes"
        panelClassName="max-w-md p-6"
      >
        {unsavedPrompt && (
          <div className="space-y-4">
            <p className="text-sm text-ink-700">{unsavedPrompt.message}</p>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={() => setUnsavedPrompt(null)}>
                Keep Editing
              </Button>
              <Button type="button" variant="danger" onClick={unsavedPrompt.onConfirm}>
                Discard Changes
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
