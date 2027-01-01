import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Briefcase,
  ExternalLink,
  FileCode,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  Link as LinkIcon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Video,
} from 'lucide-react';
import {
  deleteResource,
  getAllResources,
  getCourses,
  repairResourceMetadata,
  toErrorMessage,
} from '../../api/client';
import { usePageMeta } from '../../components/layout/DashboardLayout.jsx';
import Button from '../../components/common/Button.jsx';
import Modal from '../../components/common/Modal.jsx';
import CourseResourceTopicsModal from '../../components/admin/CourseResourceTopicsModal.jsx';
import {
  EmptyRow,
  FilterBar,
  FilterField,
  LoadingRow,
  PageHeader,
  Panel,
  Pill,
  StatTile,
  useFlash,
} from '../../components/admin/ui.jsx';

const RESOURCE_TYPES = [
  { value: 'pdf', label: 'PDF Document', icon: FileText },
  { value: 'doc', label: 'Document / Sheet', icon: FileSpreadsheet },
  { value: 'slides', label: 'Presentation / Slides', icon: FileCode },
  { value: 'link', label: 'Web Link / Tool', icon: LinkIcon },
  { value: 'video', label: 'Video / Recording', icon: Video },
];

const VISIBILITY_OPTIONS = [
  { value: 'all_learners', label: 'All Learners', tone: 'green', desc: 'Accessible to all registered learners' },
  { value: 'enrolled_only', label: 'Enrolled Learners Only', tone: 'blue', desc: 'Accessible only if learner is enrolled in the course' },
  { value: 'restricted', label: 'Restricted / Locked', tone: 'amber', desc: 'Visible in catalog but locked until authorized' },
  { value: 'admin_only', label: 'Admin Only', tone: 'red', desc: 'Hidden from learners; admin preview only' },
];

export default function AdminResources() {
  const flash = useFlash();
  usePageMeta('Resource Library', 'Centralized study materials, documents, guides and platform resources.');

  const [resources, setResources] = useState([]);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [filterScope, setFilterScope] = useState('all'); // 'all', 'placement', 'course', 'global'
  const [filterCourse, setFilterCourse] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [filterVisibility, setFilterVisibility] = useState('all');

  // Modals
  const [modalConfig, setModalConfig] = useState({
    open: false,
    initialScope: 'course',
    initialCourseId: '',
    initialTopicId: '',
    initialHighlightItemId: '',
    editingSingleResource: null,
  });
  const [deleteConfirm, setDeleteConfirm] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [resList, courseList] = await Promise.all([
        getAllResources().catch((err) => {
          console.error('Failed to load resources:', err);
          throw err;
        }),
        getCourses().catch((err) => {
          console.error('Failed to load courses:', err);
          return [];
        }),
      ]);
      setResources(Array.isArray(resList) ? resList : []);
      setCourses(Array.isArray(courseList) ? courseList : []);
    } catch (err) {
      const msg = toErrorMessage(err, 'Failed to load resource library');
      setError(msg);
      flash.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const isChecklistResource = (item) => {
    return Boolean(
      item.isPlacementChecklist ||
        item.category === 'Placement Preparation Checklist' ||
        /Placement Preparation Checklist/i.test(item.title || '')
    );
  };

  // Filtered resources
  const filtered = useMemo(() => {
    return resources.filter((item) => {
      const isChecklist = isChecklistResource(item);

      // Scope
      if (filterScope === 'placement' && !isChecklist) return false;
      if (filterScope === 'course' && (item.isGlobal || !item.courseId || isChecklist)) return false;
      if (filterScope === 'global' && (!item.isGlobal || isChecklist)) return false;

      // Specific course
      if (filterCourse !== 'all') {
        const itemCourseId = item.courseId?._id || item.courseId?.id || item.courseId;
        if (itemCourseId !== filterCourse) return false;
      }

      // Type
      if (filterType !== 'all' && item.type !== filterType) return false;

      // Visibility
      if (filterVisibility !== 'all' && item.visibility !== filterVisibility) return false;

      // Search
      if (search.trim()) {
        const q = search.toLowerCase();
        const titleMatch = item.title?.toLowerCase().includes(q);
        const descMatch = item.description?.toLowerCase().includes(q);
        const catMatch = item.category?.toLowerCase().includes(q);
        const topicMatch = item.topicTitle?.toLowerCase().includes(q);
        const courseTitleMatch = item.courseId?.title?.toLowerCase().includes(q);
        if (!titleMatch && !descMatch && !catMatch && !topicMatch && !courseTitleMatch) return false;
      }

      return true;
    });
  }, [resources, filterScope, filterCourse, filterType, filterVisibility, search]);

  // Statistics
  const stats = useMemo(() => {
    const total = resources.length;
    const placementCount = resources.filter(isChecklistResource).length;
    const courseCount = resources.filter((r) => !r.isGlobal && r.courseId && !isChecklistResource(r)).length;
    const globalCount = resources.filter((r) => (r.isGlobal || !r.courseId) && !isChecklistResource(r)).length;
    return { total, placementCount, courseCount, globalCount };
  }, [resources]);

  // Handlers
  const handleOpenAdd = () => {
    setModalConfig({
      open: true,
      initialScope:
        filterScope === 'placement' || filterScope === 'global' ? filterScope : 'course',
      initialCourseId: filterCourse !== 'all' ? filterCourse : '',
      initialTopicId: '',
      initialHighlightItemId: '',
      editingSingleResource: null,
    });
  };

  const handleOpenEdit = (res) => {
    const isChecklist = isChecklistResource(res);
    const scopeMode = isChecklist ? 'placement' : res.isGlobal || !res.courseId ? 'global' : 'course';

    if (scopeMode === 'course') {
      setModalConfig({
        open: true,
        initialScope: 'course',
        initialCourseId: res.courseId?._id || res.courseId?.id || res.courseId || '',
        initialTopicId: res.topicId || '',
        initialHighlightItemId: res.id || res._id || '',
        editingSingleResource: null,
      });
      return;
    }

    setModalConfig({
      open: true,
      initialScope: scopeMode,
      initialCourseId: '',
      initialTopicId: '',
      initialHighlightItemId: '',
      editingSingleResource: res,
    });
  };

  const handleModalSaved = (info) => {
    flash.success(info?.message || 'Resources saved successfully.');
    loadData();
  };

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    setSubmitting(true);
    const targetId = deleteConfirm.id || deleteConfirm._id;
    try {
      await deleteResource(targetId);
      flash.success('Resource deleted successfully.');
      setResources((prev) => prev.filter((r) => (r.id || r._id) !== targetId));
      setDeleteConfirm(null);
    } catch (err) {
      flash.error(toErrorMessage(err, 'Failed to delete resource'));
    } finally {
      setSubmitting(false);
    }
  };

  const getTypeIcon = (type) => {
    const found = RESOURCE_TYPES.find((t) => t.value === type);
    return found ? found.icon : FileText;
  };

  const getVisibilityPill = (visibility) => {
    const opt = VISIBILITY_OPTIONS.find((v) => v.value === visibility) || VISIBILITY_OPTIONS[0];
    return <Pill tone={opt.tone}>{opt.label}</Pill>;
  };

  const [repairing, setRepairing] = useState(false);

  const handleRepairMetadata = async () => {
    setRepairing(true);
    try {
      const report = await repairResourceMetadata({ inspectDrive: false, dryRun: false });
      const count = (report?.repairedUploads?.length || 0) + (report?.repairedDrive?.length || 0);
      flash.success(
        count > 0
          ? `Repaired file extension / MIME metadata for ${count} resource(s).`
          : 'All uploaded resource files already have valid extensions and MIME types.'
      );
      loadData();
    } catch (err) {
      flash.error(toErrorMessage(err, 'Failed to repair resource metadata.'));
    } finally {
      setRepairing(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Resource Library"
        description="Manage study materials, Mentor Live Session Contents, Placement Preparation Checklist, and uploaded view-only documents across all LMS courses."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRepairMetadata}
              disabled={repairing || loading}
              className="inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`h-4 w-4 ${repairing ? 'animate-spin' : ''}`} />
              {repairing ? 'Repairing…' : 'Repair File Metadata'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={loadData}
              disabled={loading}
              className="inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleOpenAdd}
              className="inline-flex items-center gap-1.5"
            >
              <Plus className="h-4 w-4" />
              Add Resource
            </Button>
          </div>
        }
      />

      {flash.node}

      {/* Stat Tiles */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatTile label="Total Resources" value={stats.total} />
        <StatTile label="Placement Checklist" value={stats.placementCount} />
        <StatTile label="Course-Specific Materials" value={stats.courseCount} />
      </div>

      {/* Filter and Search Bar */}
      <FilterBar>
        <FilterField label="Search">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              type="text"
              placeholder="Search title, category, course..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="field-input pl-9"
            />
          </div>
        </FilterField>

        <FilterField label="Scope">
          <select
            value={filterScope}
            onChange={(e) => {
              setFilterScope(e.target.value);
              if (e.target.value !== 'course') setFilterCourse('all');
            }}
            className="field-input"
          >
            <option value="all">All Scopes</option>
            <option value="placement">Placement Checklist Only</option>
            <option value="course">Course-Specific Materials</option>
            <option value="global">Platform Global</option>
          </select>
        </FilterField>

        {filterScope === 'course' && (
          <FilterField label="Course">
            <select
              value={filterCourse}
              onChange={(e) => setFilterCourse(e.target.value)}
              className="field-input"
            >
              <option value="all">All Courses</option>
              {courses.map((c) => {
                const cId = c.id || c._id;
                return (
                  <option key={cId} value={cId}>
                    {c.title}
                  </option>
                );
              })}
            </select>
          </FilterField>
        )}

        <FilterField label="Type">
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="field-input"
          >
            <option value="all">All Types</option>
            {RESOURCE_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="Visibility">
          <select
            value={filterVisibility}
            onChange={(e) => setFilterVisibility(e.target.value)}
            className="field-input"
          >
            <option value="all">All Visibilities</option>
            {VISIBILITY_OPTIONS.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        </FilterField>
      </FilterBar>

      {/* Resource Table */}
      <Panel
        title={`All Resources (${filtered.length})`}
        description="Comprehensive list of view-only study materials and Mentor Live Session files."
        bodyClassName="p-0"
      >
        {loading ? (
          <LoadingRow label="Loading resource library…" />
        ) : error ? (
          <div className="flex flex-col items-center justify-center p-8 text-center">
            <p className="text-sm font-medium text-red-600">{error}</p>
            <Button variant="secondary" size="sm" className="mt-4 inline-flex items-center gap-1.5" onClick={loadData}>
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <EmptyRow
            icon={FolderOpen}
            title={resources.length === 0 ? 'No study materials in library' : 'No resources match filters'}
            description={
              resources.length === 0
                ? 'Get started by creating your first course-specific or platform-wide resource.'
                : 'Try adjusting your search terms, scope, or type filters.'
            }
            action={
              resources.length === 0 ? (
                <Button onClick={handleOpenAdd} size="sm" className="inline-flex items-center gap-1.5">
                  <Plus className="h-4 w-4" />
                  Add Resource
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setFilterScope('all');
                    setFilterCourse('all');
                    setFilterType('all');
                    setFilterVisibility('all');
                  }}
                >
                  Clear Filters
                </Button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-ink-100 bg-ink-50/50 text-[12px] font-semibold uppercase tracking-wider text-ink-500">
                <tr>
                  <th className="px-5 py-3.5 sm:px-6">Resource Title & Info</th>
                  <th className="px-4 py-3.5">Scope / Course</th>
                  <th className="px-4 py-3.5">Category</th>
                  <th className="px-4 py-3.5">Visibility</th>
                  <th className="px-4 py-3.5">Link</th>
                  <th className="px-5 py-3.5 text-right sm:px-6">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {filtered.map((res) => {
                  const resKey = res.id || res._id;
                  const TypeIcon = getTypeIcon(res.type);
                  const isChecklist = isChecklistResource(res);
                  const isGlobalRes = Boolean(res.isGlobal || !res.courseId);
                  const courseTitle = res.courseId?.title || (typeof res.courseId === 'string' ? res.courseId : '');

                  return (
                    <tr key={resKey} className="transition-colors hover:bg-ink-50/40">
                      <td className="px-5 py-4 sm:px-6">
                        <div className="flex items-start gap-3">
                          <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            isChecklist ? 'bg-emerald-100 text-emerald-700' : 'bg-primary-50 text-primary-600'
                          }`}>
                            {isChecklist ? <Briefcase className="h-4 w-4" /> : <TypeIcon className="h-4 w-4" />}
                          </div>
                          <div className="min-w-0 max-w-md">
                            <div className="flex flex-wrap items-center gap-2 font-medium text-ink-900">
                              <span className="line-clamp-1">{res.title}</span>
                              {res.topicTitle && (
                                <span className="rounded bg-primary-50 px-1.5 py-0.5 text-[10px] font-semibold text-primary-700 ring-1 ring-inset ring-primary-200">
                                  {res.topicTitle} · {res.resourceGroup === 'notes' ? 'Note' : 'Material'}
                                </span>
                              )}
                              {res.isActive === false && (
                                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
                                  Inactive
                                </span>
                              )}
                            </div>
                            {res.uuid && (
                              <div className="mt-0.5 font-mono text-[11px] text-ink-400 truncate">
                                /resources/{res.uuid}
                              </div>
                            )}
                            {res.description && (
                              <div className="mt-0.5 text-xs text-ink-500 line-clamp-2">
                                {res.description}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-4 whitespace-nowrap">
                        {isChecklist ? (
                          <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
                            <Briefcase className="h-3.5 w-3.5 text-emerald-600" />
                            Placement Checklist
                          </span>
                        ) : isGlobalRes ? (
                          <span className="inline-flex items-center gap-1.5 rounded-md bg-purple-50 px-2.5 py-1 text-xs font-medium text-purple-700 ring-1 ring-inset ring-purple-600/10">
                            <Globe className="h-3.5 w-3.5" />
                            Platform Global
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-md bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-600/10 max-w-xs truncate">
                            <BookOpen className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{courseTitle || 'Course Associated'}</span>
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-4 whitespace-nowrap">
                        <span className="rounded bg-ink-100 px-2 py-0.5 text-xs font-medium text-ink-700">
                          {res.category || 'General'}
                        </span>
                      </td>

                      <td className="px-4 py-4 whitespace-nowrap">
                        {getVisibilityPill(res.visibility)}
                      </td>

                      <td className="px-4 py-4 whitespace-nowrap">
                        {res.storageType === 'upload' ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                            Uploaded {res.fileExtension ? res.fileExtension.toUpperCase() : 'File'}
                          </span>
                        ) : res.url ? (
                          <a
                            href={res.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-800 hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Admin Source
                          </a>
                        ) : (
                          <span className="text-xs text-ink-400">None</span>
                        )}
                      </td>

                      <td className="px-5 py-4 text-right whitespace-nowrap sm:px-6">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(res)}
                            className="rounded p-1.5 text-ink-500 transition hover:bg-ink-100 hover:text-ink-800"
                            title="Edit Resource"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirm(res)}
                            className="rounded p-1.5 text-red-500 transition hover:bg-red-50 hover:text-red-700"
                            title="Delete Resource"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Add / Edit Resource Workspace Modal */}
      <CourseResourceTopicsModal
        open={modalConfig.open}
        onClose={() => setModalConfig((s) => ({ ...s, open: false }))}
        courses={courses}
        initialScope={modalConfig.initialScope}
        initialCourseId={modalConfig.initialCourseId}
        initialTopicId={modalConfig.initialTopicId}
        initialHighlightItemId={modalConfig.initialHighlightItemId}
        editingSingleResource={modalConfig.editingSingleResource}
        onSaved={handleModalSaved}
      />

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteConfirm)}
        onClose={() => !submitting && setDeleteConfirm(null)}
        title="Delete Resource"
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-600">
            Are you sure you want to delete{' '}
            <strong className="text-ink-900">{deleteConfirm?.title}</strong>? Learners will no
            longer be able to access or download this resource, and any direct resource access grants will be removed.
          </p>

          {deleteConfirm?.hasDriveFolder && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900">
              Warning: This resource links to a Google Drive folder
              {deleteConfirm.nodeCount ? ` (${deleteConfirm.nodeCount} cached nested items)` : ''}.
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDeleteConfirm(null)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={handleDelete}
              disabled={submitting}
            >
              {submitting ? 'Deleting...' : 'Delete Resource'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
