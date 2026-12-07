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
  addResource,
  deleteResource,
  getAllResources,
  getCourses,
  toErrorMessage,
  updateResource,
} from '../../api/client';
import { safeExternalUrl } from '../../utils/url.js';
import { usePageMeta } from '../../components/layout/DashboardLayout.jsx';
import Button from '../../components/common/Button.jsx';
import Modal from '../../components/common/Modal.jsx';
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

const CHECKLIST_DEFAULT_DESC =
  'Get job-ready with a structured placement preparation checklist covering resume preparation, technical skills, interview practice, portfolio building, communication skills and career readiness.';

const EMPTY_FORM = {
  scopeMode: 'course', // 'placement', 'course', 'global'
  isGlobal: false,
  isPlacementChecklist: false,
  courseId: '',
  title: '',
  url: '',
  type: 'pdf',
  category: 'General',
  visibility: 'all_learners',
  description: '',
  isActive: true,
};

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
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [editingResource, setEditingResource] = useState(null);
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
        const courseTitleMatch = item.courseId?.title?.toLowerCase().includes(q);
        if (!titleMatch && !descMatch && !catMatch && !courseTitleMatch) return false;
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
    setFormData(EMPTY_FORM);
    setEditingResource(null);
    setAddModalOpen(true);
  };

  const handleOpenEdit = (res) => {
    setEditingResource(res);
    const isChecklist = isChecklistResource(res);
    const scopeMode = isChecklist ? 'placement' : res.isGlobal || !res.courseId ? 'global' : 'course';

    setFormData({
      scopeMode,
      isPlacementChecklist: isChecklist,
      isGlobal: Boolean(res.isGlobal || !res.courseId || isChecklist),
      courseId: res.courseId?._id || res.courseId?.id || res.courseId || '',
      title: res.title || '',
      url: res.url || '',
      type: res.type || 'link',
      category: res.category || (isChecklist ? 'Placement Preparation Checklist' : 'General'),
      visibility: res.visibility || 'all_learners',
      description: res.description || '',
      isActive: res.isActive !== false,
    });
    setAddModalOpen(true);
  };

  const handleSubmitForm = async (e) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      flash.error('Please enter a resource title.');
      return;
    }
    if (!safeExternalUrl(formData.url)) {
      flash.error('The resource link must be a valid external URL starting with https://');
      return;
    }

    if (formData.scopeMode === 'course' && !formData.courseId) {
      flash.error('Please select an associated course for course-specific materials.');
      return;
    }

    setSubmitting(true);
    try {
      const isChecklist = formData.scopeMode === 'placement';
      const isGlobal = formData.scopeMode === 'global' || isChecklist;

      const payload = {
        title: formData.title.trim(),
        url: formData.url.trim(),
        type: formData.type,
        category: isChecklist ? 'Placement Preparation Checklist' : formData.category?.trim() || 'General',
        visibility: isChecklist ? 'all_learners' : formData.visibility,
        description: formData.description?.trim() || '',
        isGlobal,
        isPlacementChecklist: isChecklist,
        courseId: isGlobal ? null : formData.courseId,
        isActive: formData.isActive !== false,
      };

      if (editingResource) {
        const editId = editingResource.id || editingResource._id;
        const updated = await updateResource(editId, payload);
        flash.success('Resource updated successfully.');
        const updatedRes = { ...editingResource, ...updated, id: editId, _id: editId };
        setResources((prev) =>
          prev.map((r) => ((r.id || r._id) === editId ? updatedRes : r))
        );
      } else {
        const created = await addResource(payload);
        flash.success('Resource added successfully.');
        const newRes = { ...created, id: created?.id || created?._id, _id: created?._id || created?.id };
        setResources((prev) => [newRes, ...prev]);
      }
      setAddModalOpen(false);
      setEditingResource(null);
    } catch (err) {
      flash.error(toErrorMessage(err, 'Failed to save resource'));
    } finally {
      setSubmitting(false);
    }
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Resource Library"
        description="Manage study materials, Placement Preparation Checklist, documents, and reference guides across all LMS courses."
        actions={
          <div className="flex items-center gap-2">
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
        description="Comprehensive list of downloadable study materials and reference guides."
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
                        {res.url ? (
                          <a
                            href={res.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-800 hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Open Link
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

      {/* Add / Edit Resource Modal */}
      <Modal
        open={addModalOpen}
        onClose={() => !submitting && setAddModalOpen(false)}
        title={editingResource ? 'Edit Resource' : 'Add New Resource'}
      >
        <form onSubmit={handleSubmitForm} className="space-y-4">
          {/* Scope Selector */}
          <div>
            <label className="field-label mb-1.5 block">Resource Scope</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {/* Placement Checklist */}
              <button
                type="button"
                onClick={() =>
                  setFormData((p) => ({
                    ...p,
                    scopeMode: 'placement',
                    isPlacementChecklist: true,
                    isGlobal: true,
                    courseId: '',
                    title: p.title || 'Placement Preparation Checklist',
                    category: 'Placement Preparation Checklist',
                    visibility: 'all_learners',
                    description: p.description || CHECKLIST_DEFAULT_DESC,
                  }))
                }
                className={`flex flex-col items-center justify-center rounded-lg border p-3 text-center transition ${
                  formData.scopeMode === 'placement'
                    ? 'border-emerald-600 bg-emerald-50/50 text-emerald-900 font-semibold ring-1 ring-emerald-600'
                    : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                }`}
              >
                <Briefcase
                  className={`mb-1.5 h-5 w-5 ${
                    formData.scopeMode === 'placement' ? 'text-emerald-600' : 'text-ink-500'
                  }`}
                />
                <span className="text-xs">Placement Checklist</span>
                <span className="text-[10px] text-ink-400 font-normal">All learners</span>
              </button>

              {/* Course-Specific */}
              <button
                type="button"
                onClick={() =>
                  setFormData((p) => ({
                    ...p,
                    scopeMode: 'course',
                    isPlacementChecklist: false,
                    isGlobal: false,
                    category: p.category === 'Placement Preparation Checklist' ? 'General' : p.category,
                  }))
                }
                className={`flex flex-col items-center justify-center rounded-lg border p-3 text-center transition ${
                  formData.scopeMode === 'course'
                    ? 'border-primary-600 bg-primary-50/50 text-primary-900 font-semibold ring-1 ring-primary-600'
                    : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                }`}
              >
                <BookOpen
                  className={`mb-1.5 h-5 w-5 ${
                    formData.scopeMode === 'course' ? 'text-primary-600' : 'text-ink-500'
                  }`}
                />
                <span className="text-xs">Course-Specific</span>
                <span className="text-[10px] text-ink-400 font-normal">Tied to course</span>
              </button>

              {/* Global */}
              <button
                type="button"
                onClick={() =>
                  setFormData((p) => ({
                    ...p,
                    scopeMode: 'global',
                    isPlacementChecklist: false,
                    isGlobal: true,
                    courseId: '',
                    category: p.category === 'Placement Preparation Checklist' ? 'General' : p.category,
                  }))
                }
                className={`flex flex-col items-center justify-center rounded-lg border p-3 text-center transition ${
                  formData.scopeMode === 'global'
                    ? 'border-primary-600 bg-primary-50/50 text-primary-900 font-semibold ring-1 ring-primary-600'
                    : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                }`}
              >
                <Globe
                  className={`mb-1.5 h-5 w-5 ${
                    formData.scopeMode === 'global' ? 'text-primary-600' : 'text-ink-500'
                  }`}
                />
                <span className="text-xs">Platform Global</span>
                <span className="text-[10px] text-ink-400 font-normal">General platform</span>
              </button>
            </div>
          </div>

          {/* Course Dropdown (if course-specific) */}
          {formData.scopeMode === 'course' && (
            <div>
              <label htmlFor="res-course-select" className="field-label">
                Associated Course <span className="text-red-500">*</span>
              </label>
              <select
                id="res-course-select"
                className="field-input"
                value={formData.courseId}
                onChange={(e) => setFormData((p) => ({ ...p, courseId: e.target.value }))}
                required={formData.scopeMode === 'course'}
              >
                <option value="">Select a course...</option>
                {courses.map((c) => {
                  const cId = c.id || c._id;
                  return (
                    <option key={cId} value={cId}>
                      {c.title}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {/* Title */}
          <div>
            <label htmlFor="res-title-input" className="field-label">
              Resource Title <span className="text-red-500">*</span>
            </label>
            <input
              id="res-title-input"
              type="text"
              className="field-input"
              placeholder={
                formData.scopeMode === 'placement'
                  ? 'Placement Preparation Checklist'
                  : 'e.g. Complete Python Cheat Sheet & Reference'
              }
              value={formData.title}
              onChange={(e) => setFormData((p) => ({ ...p, title: e.target.value }))}
              required
            />
          </div>

          {/* URL */}
          <div>
            <label htmlFor="res-url-input" className="field-label">
              Resource URL (Google Drive / Cloud Link) <span className="text-red-500">*</span>
            </label>
            <input
              id="res-url-input"
              type="url"
              className="field-input"
              placeholder="https://drive.google.com/file/d/..."
              value={formData.url}
              onChange={(e) => setFormData((p) => ({ ...p, url: e.target.value }))}
              required
            />
            <p className="mt-1 text-xs text-ink-400">Must be a secure https:// link.</p>
          </div>

          {/* Type & Visibility Row */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="res-type-select" className="field-label">
                Resource Type
              </label>
              <select
                id="res-type-select"
                className="field-input"
                value={formData.type}
                onChange={(e) => setFormData((p) => ({ ...p, type: e.target.value }))}
              >
                {RESOURCE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="res-visibility-select" className="field-label">
                Access Visibility
              </label>
              <select
                id="res-visibility-select"
                className="field-input"
                value={formData.visibility}
                onChange={(e) => setFormData((p) => ({ ...p, visibility: e.target.value }))}
                disabled={formData.scopeMode === 'placement'}
              >
                {VISIBILITY_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label}
                  </option>
                ))}
              </select>
              {formData.scopeMode === 'placement' && (
                <p className="mt-1 text-[11px] text-ink-400">
                  Placement Checklist is automatically accessible to all learners.
                </p>
              )}
            </div>
          </div>

          {/* Category */}
          {formData.scopeMode !== 'placement' && (
            <div>
              <label htmlFor="res-category-input" className="field-label">
                Category
              </label>
              <input
                id="res-category-input"
                type="text"
                list="resource-categories"
                className="field-input"
                placeholder="e.g. Cheat Sheets, Notes, Datasets, Interview Prep"
                value={formData.category}
                onChange={(e) => setFormData((p) => ({ ...p, category: e.target.value }))}
              />
              <datalist id="resource-categories">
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

          {/* Description */}
          <div>
            <label htmlFor="res-description-input" className="field-label">
              Description (Optional)
            </label>
            <textarea
              id="res-description-input"
              rows={2}
              className="field-input resize-y"
              placeholder="Brief summary or instructions for learners"
              value={formData.description}
              onChange={(e) => setFormData((p) => ({ ...p, description: e.target.value }))}
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs font-medium text-ink-700 cursor-pointer select-none">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-500"
              checked={formData.isActive !== false}
              onChange={(e) => setFormData((p) => ({ ...p, isActive: e.target.checked }))}
            />
            <span>Active resource (enabled for authorized learners)</span>
          </label>

          {/* Footer Actions */}
          <div className="flex justify-end gap-2 pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setAddModalOpen(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? 'Saving...' : editingResource ? 'Save Changes' : 'Add Resource'}
            </Button>
          </div>
        </form>
      </Modal>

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
            longer be able to access or download this resource.
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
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
