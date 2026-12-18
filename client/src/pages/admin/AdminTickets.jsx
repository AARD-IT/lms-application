import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Eye,
  Filter,
  History,
  LifeBuoy,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Tag,
  Ticket,
  Trash2,
  User,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  adminReplyToTicket,
  bulkDeleteAdminTickets,
  deleteAdminTicket,
  getAdminTickets,
  getAdminTicketStats,
  getTicket,
  getTicketAssignees,
  retryTicketEmails,
  toErrorMessage,
  updateAdminTicket,
  updateTicketStatus,
} from '../../api/client';
import { useNotifications } from '../../context/NotificationContext.jsx';

const TECHNOLOGIES = [
  'Python',
  'SQL',
  'Power BI',
  'Data Analytics',
  'Data Science',
  'Machine Learning',
  'Generative AI',
  'Other',
];

const STATUS_CONFIG = {
  open: { label: 'Open', color: 'bg-blue-50 text-blue-700 border-blue-200' },
  under_review: { label: 'Under Review', color: 'bg-amber-50 text-amber-700 border-amber-200' },
  awaiting_student_response: { label: 'Awaiting Student Response', color: 'bg-purple-50 text-purple-700 border-purple-200' },
  resolved: { label: 'Resolved', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  closed: { label: 'Closed', color: 'bg-slate-100 text-slate-700 border-slate-200' },
};

const PRIORITY_CONFIG = {
  low: { label: 'Low', color: 'bg-slate-100 text-slate-700 border-slate-200' },
  medium: { label: 'Medium', color: 'bg-sky-50 text-sky-700 border-sky-200' },
  high: { label: 'High', color: 'bg-amber-50 text-amber-700 border-amber-200' },
  urgent: { label: 'Urgent', color: 'bg-rose-50 text-rose-700 border-rose-200' },
};

const GOOGLE_DRIVE_REGEX = /https?:\/\/(drive|docs)\.google\.com\/[^\s]+/i;

function StatusBadge({ status }) {
  const config = STATUS_CONFIG[status] || { label: status, color: 'bg-slate-100 text-slate-700 border-slate-200' };
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${config.color}`}>
      {config.label}
    </span>
  );
}

function PriorityBadge({ priority }) {
  const key = String(priority || 'medium').toLowerCase();
  const config = PRIORITY_CONFIG[key] || PRIORITY_CONFIG.medium;
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${config.color}`}>
      {config.label}
    </span>
  );
}

function formatDate(dateString) {
  if (!dateString) return '—';
  const d = new Date(dateString);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

export default function AdminTickets() {
  const [tickets, setTickets] = useState([]);
  const [stats, setStats] = useState({
    total: 0,
    open: 0,
    under_review: 0,
    awaiting_student_response: 0,
    resolved: 0,
    closed: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters & Pagination
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [techFilter, setTechFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [totalTickets, setTotalTickets] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const PAGE_SIZE = 50;

  // Selected ticket for details modal
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [newStatusSelection, setNewStatusSelection] = useState('');

  // Reply state
  const [replyMessage, setReplyMessage] = useState('');
  const [replyStatus, setReplyStatus] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [retryingEmails, setRetryingEmails] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionWarning, setActionWarning] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [pageSuccess, setPageSuccess] = useState('');
  const [pageError, setPageError] = useState('');

  // Assignees & Edit Ticket modal state
  const [assignees, setAssignees] = useState([]);
  const [editingTicket, setEditingTicket] = useState(null);
  const [editForm, setEditForm] = useState({
    issueTitle: '',
    issueDescription: '',
    technology: 'Python',
    priority: 'medium',
    status: 'open',
    assignedAdminId: '',
    internalRemarks: '',
    proofDriveLink: '',
    statusNote: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  // Single & bulk deletion state
  const [selectedIds, setSelectedIds] = useState([]);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const selectAllRef = useRef(null);

  const { notifications } = useNotifications();
  const mountedAtRef = useRef(Date.now());
  const seenTicketNotifIdsRef = useRef(new Set());

  const loadData = async ({ silent = false, targetPage = page } = {}) => {
    try {
      if (!silent) setLoading(true);
      setError('');
      const params = {
        page: targetPage,
        limit: PAGE_SIZE,
      };
      if (statusFilter !== 'all') params.status = statusFilter;
      if (techFilter !== 'all') params.technology = techFilter;
      if (search.trim()) params.search = search.trim();
      if (fromDate) params.from = fromDate;
      if (toDate) params.to = toDate;

      const ticketsRes = await getAdminTickets(params);

      setTickets(ticketsRes?.tickets || []);
      setTotalTickets(Number(ticketsRes?.total ?? ticketsRes?.tickets?.length ?? 0));
      setTotalPages(Math.max(1, Number(ticketsRes?.totalPages || 1)));
      if (ticketsRes?.page) setPage(Number(ticketsRes.page));

      if (ticketsRes?.stats) {
        setStats(ticketsRes.stats);
      } else {
        const statsRes = await getAdminTicketStats();
        if (statsRes?.stats) setStats(statsRes.stats);
      }
    } catch (err) {
      if (!silent) setError(toErrorMessage(err, 'Failed to load tickets.'));
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    loadData({ targetPage: 1 });
  }, [statusFilter, techFilter, fromDate, toDate]);

  useEffect(() => {
    getTicketAssignees()
      .then((res) => {
        if (Array.isArray(res?.assignees)) setAssignees(res.assignees);
      })
      .catch(() => {});
  }, []);

  // Keep selectedIds synced with currently loaded tickets
  useEffect(() => {
    const validIds = new Set(tickets.map((t) => t._id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [tickets]);

  const allVisibleSelected = tickets.length > 0 && tickets.every((t) => selectedIds.includes(t._id));
  const someVisibleSelected = selectedIds.length > 0 && !allVisibleSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(tickets.map((t) => t._id));
    }
  };

  const toggleSelectOne = (ticketObjectId) => {
    setSelectedIds((prev) =>
      prev.includes(ticketObjectId)
        ? prev.filter((id) => id !== ticketObjectId)
        : [...prev, ticketObjectId]
    );
  };

  const openSingleDeleteConfirm = (ticket) => {
    setDeleteError('');
    setDeleteConfirm({ mode: 'single', ticket });
  };

  const openBulkDeleteConfirm = () => {
    if (selectedIds.length === 0) return;
    setDeleteError('');
    setDeleteConfirm({ mode: 'bulk', ticketIds: [...selectedIds], count: selectedIds.length });
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirm || deleting) return;
    setDeleteError('');
    setPageError('');

    try {
      setDeleting(true);
      let latestRes = null;
      if (deleteConfirm.mode === 'single') {
        const target = deleteConfirm.ticket;
        latestRes = await deleteAdminTicket(target._id);
        setSelectedIds((prev) => prev.filter((id) => id !== target._id));
        if (selectedTicket && selectedTicket._id === target._id) setSelectedTicket(null);
        if (editingTicket && editingTicket._id === target._id) setEditingTicket(null);
        setPageSuccess(latestRes?.message || `Ticket ${target.ticketId} deleted successfully.`);
      } else {
        const idsToDelete = deleteConfirm.ticketIds;
        latestRes = await bulkDeleteAdminTickets(idsToDelete);
        const deletedSet = new Set(latestRes?.deletedIds || idsToDelete);
        setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)));
        if (selectedTicket && deletedSet.has(selectedTicket._id)) setSelectedTicket(null);
        if (editingTicket && deletedSet.has(editingTicket._id)) setEditingTicket(null);
        setPageSuccess(
          latestRes?.message || `Deleted ${latestRes?.deletedCount || idsToDelete.length} selected ticket(s) successfully.`
        );
      }
      if (latestRes?.stats) {
        setStats(latestRes.stats);
      }
      setDeleteConfirm(null);
      await loadData({ silent: true, targetPage: page });
    } catch (err) {
      const msg = toErrorMessage(err, 'Failed to delete ticket(s).');
      setDeleteError(msg);
      setPageError(msg);
    } finally {
      setDeleting(false);
    }
  };

  // Auto-refresh Admin Ticket Management list & stats when a real-time support_ticket arrives
  useEffect(() => {
    const newTicketNotifs = (notifications || []).filter((n) => {
      if (n.type !== 'support_ticket') return false;
      if (seenTicketNotifIdsRef.current.has(n.id)) return false;
      const createdMs = n.createdAt ? new Date(n.createdAt).getTime() : 0;
      return createdMs >= mountedAtRef.current - 2000;
    });
    if (newTicketNotifs.length === 0) return;
    newTicketNotifs.forEach((n) => seenTicketNotifIdsRef.current.add(n.id));
    loadData({ silent: true });
  }, [notifications]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setPage(1);
    loadData({ targetPage: 1 });
  };

  const openTicketModal = async (ticket) => {
    setSelectedTicket(ticket);
    setNewStatusSelection(ticket.status);
    setStatusNote('');
    setReplyMessage('');
    setReplyStatus('');
    setActionError('');
    setActionWarning('');
    setActionSuccess('');

    try {
      setLoadingDetails(true);
      const res = await getTicket(ticket._id);
      if (res?.ticket) {
        setSelectedTicket(res.ticket);
        setNewStatusSelection(res.ticket.status);
      }
    } catch (err) {
      console.error('Failed to load full ticket details:', err);
    } finally {
      setLoadingDetails(false);
    }
  };

  const handleUpdateStatus = async () => {
    if (!selectedTicket || !newStatusSelection) return;
    try {
      setStatusUpdating(true);
      setActionError('');
      setActionWarning('');
      setActionSuccess('');

      const res = await updateTicketStatus(selectedTicket._id, {
        status: newStatusSelection,
        note: statusNote.trim(),
      });

      if (res?.ticket) {
        setSelectedTicket(res.ticket);
        const statusLabel = STATUS_CONFIG[newStatusSelection]?.label || newStatusSelection;
        const emailMeta = res.emailNotification;
        if (res.unchanged) {
          setActionSuccess(res.message || `Ticket status is already ${statusLabel}.`);
        } else if (emailMeta?.attempted && emailMeta?.sent) {
          setActionSuccess(
            `Status updated to ${statusLabel} and email notification sent to ${emailMeta.recipient || selectedTicket.studentEmail}.`
          );
        } else if (emailMeta?.attempted && !emailMeta?.sent) {
          setActionWarning(
            `Status updated to ${statusLabel}, but email notification could not be sent${
              emailMeta.error ? ` (${emailMeta.error})` : ''
            }. Use "Retry Failed" to resend.`
          );
        } else {
          setActionSuccess(`Status updated to ${statusLabel}.`);
        }
        setStatusNote('');
        // Refresh stats & ticket in list
        setTickets((prev) => prev.map((t) => (t._id === res.ticket._id ? res.ticket : t)));
        getAdminTicketStats().then((s) => s?.stats && setStats(s.stats));
      }
    } catch (err) {
      setActionError(toErrorMessage(err, 'Failed to update ticket status.'));
    } finally {
      setStatusUpdating(false);
    }
  };

  const handleRetryEmails = async () => {
    if (!selectedTicket) return;
    try {
      setRetryingEmails(true);
      setActionError('');
      setActionWarning('');
      setActionSuccess('');
      const retryRes = await retryTicketEmails(selectedTicket._id);
      const res = await getTicket(selectedTicket._id);
      if (res?.ticket) {
        setSelectedTicket(res.ticket);
      }
      const failedRemaining = (res?.ticket?.emailNotifications || []).filter(
        (n) => n.deliveryStatus !== 'sent'
      ).length;
      if (failedRemaining > 0 && retryRes?.retrySummary?.sent === 0) {
        setActionWarning(
          `Retry processed (${retryRes?.retrySummary?.sent || 0} sent, ${failedRemaining} still failed). Check email log details.`
        );
      } else {
        setActionSuccess('Email notification retry processed successfully.');
      }
    } catch (err) {
      setActionError(toErrorMessage(err, 'Failed to retry support email notifications.'));
    } finally {
      setRetryingEmails(false);
    }
  };

  const handleSendAdminReply = async (e) => {
    e.preventDefault();
    if (!selectedTicket || !replyMessage.trim()) return;

    try {
      setSendingReply(true);
      setActionError('');
      setActionWarning('');
      setActionSuccess('');

      const payload = { message: replyMessage.trim() };
      if (replyStatus) payload.newStatus = replyStatus;

      const res = await adminReplyToTicket(selectedTicket._id, payload);

      if (res?.ticket) {
        setSelectedTicket(res.ticket);
        setReplyMessage('');
        setReplyStatus('');
        const emailMeta = res.emailNotification;
        if (emailMeta?.attempted && emailMeta?.sent) {
          setActionSuccess(
            res.statusChanged
              ? `Reply saved, status updated, and consolidated email sent to ${emailMeta.recipient || selectedTicket.studentEmail}.`
              : `Reply saved and email notification sent to ${emailMeta.recipient || selectedTicket.studentEmail}.`
          );
        } else if (emailMeta?.attempted && !emailMeta?.sent) {
          setActionWarning(
            `Reply saved in LMS${res.statusChanged ? ' and status updated' : ''}, but email delivery failed${
              emailMeta.error ? ` (${emailMeta.error})` : ''
            }. Use "Retry Failed" below to resend.`
          );
        } else {
          setActionSuccess('Reply saved successfully.');
        }
        // Refresh list
        setTickets((prev) => prev.map((t) => (t._id === res.ticket._id ? res.ticket : t)));
        getAdminTicketStats().then((s) => s?.stats && setStats(s.stats));
      }
    } catch (err) {
      setActionError(toErrorMessage(err, 'Failed to send reply.'));
    } finally {
      setSendingReply(false);
    }
  };

  const openEditModal = async (ticket) => {
    const normalizeForm = (t) => ({
      issueTitle: t.issueTitle || '',
      issueDescription: t.issueDescription || '',
      technology: t.technology || 'Python',
      priority: t.priority || 'medium',
      status: t.status || 'open',
      assignedAdminId: String(t.assignedAdminId?._id || t.assignedAdminId || ''),
      internalRemarks: t.internalRemarks || '',
      proofDriveLink: t.proofDriveLink || '',
      statusNote: '',
    });

    setEditingTicket(ticket);
    setEditForm(normalizeForm(ticket));
    setEditError('');

    try {
      const res = await getTicket(ticket._id);
      if (res?.ticket) {
        setEditingTicket(res.ticket);
        setEditForm(normalizeForm(res.ticket));
      }
    } catch {
      /* keep table row values if fetch fails */
    }
  };

  const handleSaveTicketEdit = async (e) => {
    e.preventDefault();
    if (!editingTicket) return;
    setEditError('');

    const cleanDesc = editForm.issueDescription.trim();
    if (!cleanDesc || cleanDesc.length < 10) {
      setEditError('Issue description must be at least 10 characters.');
      return;
    }

    const cleanProof = editForm.proofDriveLink.trim();
    if (cleanProof && !GOOGLE_DRIVE_REGEX.test(cleanProof)) {
      setEditError('Please provide a valid Google Drive or Google Docs URL, or leave blank.');
      return;
    }

    try {
      setSavingEdit(true);
      const payload = {
        issueTitle: editForm.issueTitle.trim(),
        issueDescription: cleanDesc,
        technology: editForm.technology,
        priority: editForm.priority,
        status: editForm.status,
        assignedAdminId: editForm.assignedAdminId || null,
        internalRemarks: editForm.internalRemarks.trim(),
        proofDriveLink: cleanProof,
        ...(editForm.status !== editingTicket.status && editForm.statusNote.trim()
          ? { statusNote: editForm.statusNote.trim() }
          : {}),
      };

      const res = await updateAdminTicket(editingTicket._id, payload);
      if (res?.ticket) {
        setTickets((prev) => prev.map((t) => (t._id === res.ticket._id ? res.ticket : t)));
        if (selectedTicket && selectedTicket._id === res.ticket._id) {
          setSelectedTicket(res.ticket);
          setNewStatusSelection(res.ticket.status);
          setActionSuccess(res.message || 'Ticket updated successfully.');
        }
        setPageSuccess(res.message || `Ticket ${res.ticket.ticketId} updated successfully.`);
        getAdminTicketStats().then((s) => s?.stats && setStats(s.stats));
        setEditingTicket(null);
      }
    } catch (err) {
      setEditError(toErrorMessage(err, 'Failed to save ticket changes.'));
    } finally {
      setSavingEdit(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setTechFilter('all');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
            Support Ticket Management
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            Review technical queries, inspect Google Drive proof documents, respond to learners and resolve tickets.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadData({ targetPage: page })}
          disabled={loading}
          className="inline-flex items-center gap-2 self-start rounded-xl border border-ink-200 bg-white px-4 py-2.5 text-xs font-semibold text-ink-700 shadow-sm transition hover:bg-ink-50 sm:self-center"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-primary-600' : ''}`} />
          <span>Refresh Tickets</span>
        </button>
      </div>

      {pageError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 shadow-sm">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span className="font-medium">{pageError}</span>
          </div>
          <button
            type="button"
            onClick={() => setPageError('')}
            className="rounded p-1 text-red-600 hover:bg-red-100"
            aria-label="Dismiss error"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {pageSuccess && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 shadow-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="font-medium">{pageSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setPageSuccess('')}
            className="rounded p-1 text-emerald-600 hover:bg-emerald-100"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Dynamic Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-ink-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-500">Total Tickets</p>
          <p className="mt-1 text-2xl font-bold text-ink-900">{stats.total}</p>
        </div>

        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Open</p>
          <p className="mt-1 text-2xl font-bold text-blue-900">{stats.open}</p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">Under Review</p>
          <p className="mt-1 text-2xl font-bold text-amber-900">{stats.under_review}</p>
        </div>

        <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-purple-700">Awaiting Response</p>
          <p className="mt-1 text-2xl font-bold text-purple-900">{stats.awaiting_student_response}</p>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Resolved</p>
          <p className="mt-1 text-2xl font-bold text-emerald-900">{stats.resolved}</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-100 p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">Closed</p>
          <p className="mt-1 text-2xl font-bold text-slate-800">{stats.closed}</p>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm sm:p-5">
        <form onSubmit={handleSearchSubmit} className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
          {/* Search Input */}
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-ink-500">Search</label>
            <div className="relative mt-1">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ID, student name, email..."
                className="block w-full rounded-lg border border-ink-200 py-1.5 pl-8 pr-3 text-xs text-ink-900 placeholder:text-ink-400 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              />
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
            </div>
          </div>

          {/* Technology Filter */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-ink-500">Technology</label>
            <select
              value={techFilter}
              onChange={(e) => setTechFilter(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-ink-200 py-1.5 px-2.5 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
            >
              <option value="all">All Technologies</option>
              {TECHNOLOGIES.map((tech) => (
                <option key={tech} value={tech}>{tech}</option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-ink-500">Status</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-ink-200 py-1.5 px-2.5 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
            >
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="under_review">Under Review</option>
              <option value="awaiting_student_response">Awaiting Response</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </div>

          {/* Date From */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-ink-500">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-ink-200 py-1 px-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
            />
          </div>

          {/* Date To */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-ink-500">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-ink-200 py-1 px-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
            />
          </div>
        </form>

        {(search || statusFilter !== 'all' || techFilter !== 'all' || fromDate || toDate) && (
          <div className="mt-3 flex items-center justify-between border-t border-ink-100 pt-2.5 text-xs">
            <span className="text-ink-500">Filters active</span>
            <button
              type="button"
              onClick={clearFilters}
              className="font-semibold text-primary-600 hover:text-primary-700 hover:underline"
            >
              Reset all filters
            </button>
          </div>
        )}
      </div>

      {/* Ticket Management Table */}
      <div className="overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-sm">
        {loading ? (
          <div className="flex min-h-[300px] flex-col items-center justify-center gap-2">
            <Loader2 className="h-7 w-7 animate-spin text-primary-600" />
            <p className="text-xs text-ink-500">Loading support tickets...</p>
          </div>
        ) : error ? (
          <div className="p-8 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-red-500" />
            <p className="mt-2 text-sm font-semibold text-red-800">{error}</p>
            <button
              type="button"
              onClick={() => loadData({ targetPage: page })}
              className="mt-4 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        ) : tickets.length === 0 ? (
          <div className="p-10 text-center">
            <Ticket className="mx-auto h-10 w-10 text-ink-300" />
            <h3 className="mt-2 text-sm font-bold text-ink-900">No support tickets found</h3>
            <p className="mt-1 text-xs text-ink-500">
              Try modifying your search or filter parameters.
            </p>
          </div>
        ) : (
          <>
            {selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-red-200 bg-red-50/70 px-4 py-3 text-xs">
                <div className="flex items-center gap-2 font-semibold text-red-900">
                  <span>{selectedIds.length} ticket{selectedIds.length === 1 ? '' : 's'} selected</span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="font-medium text-ink-600 underline hover:text-ink-900"
                  >
                    Clear selection
                  </button>
                </div>
                <button
                  type="button"
                  onClick={openBulkDeleteConfirm}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-red-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Selected ({selectedIds.length})</span>
                </button>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-ink-200 text-left text-xs">
                <thead className="bg-ink-50/70 font-semibold text-ink-700">
                  <tr>
                    <th scope="col" className="w-10 px-4 py-3.5">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all tickets"
                        className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
                      />
                    </th>
                    <th scope="col" className="px-4 py-3.5">Ticket ID</th>
                    <th scope="col" className="px-4 py-3.5">Student</th>
                    <th scope="col" className="px-4 py-3.5">Technology</th>
                    <th scope="col" className="px-4 py-3.5">Issue Summary</th>
                    <th scope="col" className="px-4 py-3.5">Priority</th>
                    <th scope="col" className="px-4 py-3.5">Status</th>
                    <th scope="col" className="px-4 py-3.5">Assigned To</th>
                    <th scope="col" className="px-4 py-3.5">Submitted On</th>
                    <th scope="col" className="px-4 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100 font-normal text-ink-700">
                  {tickets.map((ticket) => {
                    const isChecked = selectedIds.includes(ticket._id);
                    return (
                      <tr
                        key={ticket._id}
                        className={`transition hover:bg-ink-50/40 ${isChecked ? 'bg-primary-50/30' : ''}`}
                      >
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectOne(ticket._id)}
                            aria-label={`Select ticket ${ticket.ticketId}`}
                            className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
                          />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <span className="font-mono font-bold text-primary-700">
                            {ticket.ticketId}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <Link
                            to={`/admin/learners/${ticket.studentId}`}
                            className="font-medium text-ink-900 hover:text-primary-600 hover:underline"
                            title="View learner profile"
                          >
                            {ticket.studentName}
                          </Link>
                          <div className="text-[11px] text-ink-500">{ticket.studentEmail}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <span className="rounded-md bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-800">
                            {ticket.technology}
                          </span>
                        </td>
                        <td className="max-w-[220px] px-4 py-3.5" title={ticket.issueTitle || ticket.issueDescription}>
                          {ticket.issueTitle && (
                            <div className="truncate font-semibold text-ink-900">{ticket.issueTitle}</div>
                          )}
                          <div className="truncate text-ink-600">{ticket.issueDescription}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <PriorityBadge priority={ticket.priority} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <StatusBadge status={ticket.status} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-ink-600">
                          {ticket.assignedAdminId?.name || (
                            <span className="text-ink-400">Unassigned</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-ink-500">
                          {formatDate(ticket.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditModal(ticket)}
                              className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-50"
                              title="Edit ticket"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openTicketModal(ticket)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-primary-200 bg-primary-50 px-3 py-1.5 text-xs font-semibold text-primary-700 transition hover:bg-primary-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>View Details</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openSingleDeleteConfirm(ticket)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100"
                              title="Delete ticket"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 bg-ink-50/40 px-4 py-3 text-xs text-ink-600">
              <span>
                Showing <strong className="text-ink-900">{(page - 1) * PAGE_SIZE + 1}</strong>&ndash;
                <strong className="text-ink-900">{Math.min(page * PAGE_SIZE, totalTickets)}</strong> of{' '}
                <strong className="text-ink-900">{totalTickets}</strong> ticket{totalTickets === 1 ? '' : 's'}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1 || loading}
                    onClick={() => loadData({ targetPage: page - 1 })}
                    className="rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <span className="font-medium text-ink-700">
                    Page {page} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages || loading}
                    onClick={() => loadData({ targetPage: page + 1 })}
                    className="rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Ticket Details & Review Modal */}
      {selectedTicket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-ink-900/60 p-3 sm:p-6 backdrop-blur-sm">
          <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl border border-ink-200 bg-white shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-ink-100 px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary-600 text-white shadow-sm">
                  <Ticket className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-base font-bold text-ink-900">
                      {selectedTicket.ticketId}
                    </span>
                    <StatusBadge status={selectedTicket.status} />
                    <PriorityBadge priority={selectedTicket.priority} />
                  </div>
                  <p className="text-xs text-ink-500">
                    Technology: <strong>{selectedTicket.technology}</strong> &bull; Submitted {formatDate(selectedTicket.createdAt)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openEditModal(selectedTicket)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-50"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit Ticket</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedTicket(null)}
                  className="rounded-lg p-2 text-ink-400 hover:bg-ink-100 hover:text-ink-600"
                  aria-label="Close dialog"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Content */}
            <div className="flex-1 space-y-6 overflow-y-auto p-6">
              {/* Feedback Alert */}
              {actionError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                  <span>{actionError}</span>
                </div>
              )}
              {actionWarning && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>{actionWarning}</span>
                </div>
              )}
              {actionSuccess && (
                <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  <span>{actionSuccess}</span>
                </div>
              )}

              {/* Grid: Section A & Section B */}
              <div className="grid gap-4 sm:grid-cols-2">
                {/* Section A: Student Information */}
                <div className="rounded-xl border border-ink-200 bg-ink-50/40 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink-500">
                    Section A &bull; Student Information
                  </h3>
                  <dl className="mt-3 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-ink-500">Student Name:</dt>
                      <dd className="font-semibold text-ink-900">{selectedTicket.studentName}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-ink-500">Student Email:</dt>
                      <dd className="font-semibold text-ink-900">{selectedTicket.studentEmail}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-ink-500">Student ID:</dt>
                      <dd className="font-mono text-ink-600">
                        {String(selectedTicket.studentId?._id || selectedTicket.studentId)}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 border-t border-ink-200/60 pt-2 text-right">
                    <Link
                      to={`/admin/learners/${selectedTicket.studentId?._id || selectedTicket.studentId}`}
                      target="_blank"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary-600 hover:underline"
                    >
                      <span>Open Full Student Profile</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                </div>

                {/* Section B: Ticket Information */}
                <div className="rounded-xl border border-ink-200 bg-ink-50/40 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink-500">
                    Section B &bull; Ticket Details
                  </h3>
                  <dl className="mt-3 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-ink-500">Ticket ID:</dt>
                      <dd className="font-mono font-bold text-primary-700">{selectedTicket.ticketId}</dd>
                    </div>
                    {selectedTicket.issueTitle && (
                      <div className="flex justify-between gap-3">
                        <dt className="shrink-0 text-ink-500">Title:</dt>
                        <dd className="text-right font-semibold text-ink-900">{selectedTicket.issueTitle}</dd>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <dt className="text-ink-500">Technology:</dt>
                      <dd className="font-semibold text-ink-900">{selectedTicket.technology}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-ink-500">Priority:</dt>
                      <dd><PriorityBadge priority={selectedTicket.priority} /></dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-ink-500">Current Status:</dt>
                      <dd><StatusBadge status={selectedTicket.status} /></dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="shrink-0 text-ink-500">Assigned To:</dt>
                      <dd className="text-right font-medium text-ink-800">
                        {selectedTicket.assignedAdminId?.name || 'Unassigned'}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-ink-500">Submitted At:</dt>
                      <dd className="text-ink-700">{formatDate(selectedTicket.createdAt)}</dd>
                    </div>
                  </dl>

                  {Array.isArray(selectedTicket.emailNotifications) &&
                    selectedTicket.emailNotifications.length > 0 && (
                      <div className="mt-3 border-t border-ink-200 pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-ink-500">
                            Email Notification Log
                          </span>
                          {selectedTicket.emailNotifications.some((n) => n.deliveryStatus !== 'sent') && (
                            <button
                              type="button"
                              onClick={handleRetryEmails}
                              disabled={retryingEmails}
                              className="inline-flex items-center gap-1 rounded border border-primary-200 bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-700 transition hover:bg-primary-100 disabled:opacity-50"
                            >
                              {retryingEmails ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3 w-3" />
                              )}
                              <span>Retry Failed</span>
                            </button>
                          )}
                        </div>
                        <ul className="mt-2 space-y-1.5 text-[11px]">
                          {selectedTicket.emailNotifications.map((log) => {
                            const typeLabel =
                              log.notificationType === 'admin_reply'
                                ? 'Reply'
                                : log.notificationType === 'status_updated'
                                  ? 'Status'
                                  : 'Created';
                            return (
                              <li
                                key={log._id || `${log.notificationType}-${log.recipient}`}
                                className="flex items-center justify-between gap-2 rounded-md bg-white px-2.5 py-1.5 ring-1 ring-ink-200/70"
                              >
                                <div className="min-w-0 flex items-center gap-1.5">
                                  <span className="shrink-0 rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold text-ink-600">
                                    {typeLabel}
                                  </span>
                                  <span className="truncate font-medium text-ink-700" title={log.recipient}>
                                    {log.recipient}
                                  </span>
                                </div>
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 font-semibold capitalize ${
                                    log.deliveryStatus === 'sent'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : log.deliveryStatus === 'failed'
                                        ? 'bg-rose-50 text-rose-700'
                                        : 'bg-amber-50 text-amber-700'
                                  }`}
                                  title={log.errorDetails || ''}
                                >
                                  {log.deliveryStatus}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                </div>
              </div>

              {/* Section C: Attached Proof (Google Drive) */}
              {selectedTicket.proofDriveLink && (
                <div className="rounded-xl border border-primary-200 bg-primary-50/40 p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-primary-800">
                        Section C &bull; Attached Proof (Google Drive)
                      </h3>
                      <p className="mt-1 truncate text-xs text-ink-600 max-w-lg" title={selectedTicket.proofDriveLink}>
                        {selectedTicket.proofDriveLink}
                      </p>
                    </div>

                    <a
                      href={selectedTicket.proofDriveLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-700"
                    >
                      <span>Open Proof in New Tab</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              )}

              {/* Issue Description */}
              <div className="rounded-xl border border-ink-200 bg-white p-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-ink-500">
                  Full Issue Description
                </h4>
                {selectedTicket.issueTitle && (
                  <p className="mt-2 text-sm font-bold text-ink-900">{selectedTicket.issueTitle}</p>
                )}
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-900">
                  {selectedTicket.issueDescription}
                </p>
              </div>

              {/* Internal Admin Remarks (Private) */}
              {selectedTicket.internalRemarks && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
                      <Lock className="h-3.5 w-3.5 text-slate-500" />
                      <span>Internal Admin Remarks</span>
                    </h4>
                    <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                      Internal Only &bull; Hidden from Learner
                    </span>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                    {selectedTicket.internalRemarks}
                  </p>
                </div>
              )}

              {/* Section D: Ticket Status Management */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/30 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-900">
                  Section D &bull; Ticket Status Management
                </h3>
                <p className="mt-0.5 text-xs text-ink-500">
                  Changing status triggers an automated email notification to the student.
                </p>

                <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <select
                    value={newStatusSelection}
                    onChange={(e) => setNewStatusSelection(e.target.value)}
                    className="rounded-lg border border-ink-200 bg-white py-1.5 px-3 text-xs text-ink-900 focus:border-primary-500 focus:outline-none"
                  >
                    <option value="open">Open</option>
                    <option value="under_review">Under Review</option>
                    <option value="awaiting_student_response">Awaiting Student Response</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                  </select>

                  <input
                    type="text"
                    value={statusNote}
                    onChange={(e) => setStatusNote(e.target.value)}
                    placeholder="Optional note for student / internal record..."
                    className="flex-1 rounded-lg border border-ink-200 bg-white py-1.5 px-3 text-xs text-ink-900 placeholder:text-ink-400 focus:border-primary-500 focus:outline-none"
                  />

                  <button
                    type="button"
                    onClick={handleUpdateStatus}
                    disabled={statusUpdating || newStatusSelection === selectedTicket.status}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-ink-900 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-ink-800 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {statusUpdating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    )}
                    <span>Update Status</span>
                  </button>
                </div>
              </div>

              {/* Section E: Conversation History */}
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink-500">
                    Section E &bull; Conversation History ({selectedTicket.messages?.length || 0})
                  </h3>
                  <span className="text-[11px] text-ink-400">
                    Chronological order
                  </span>
                </div>

                <div className="space-y-3.5">
                  {(selectedTicket.messages || []).map((msg, idx) => {
                    const isAdmin = msg.senderRole === 'admin';
                    return (
                      <div
                        key={msg._id || idx}
                        className={`flex gap-3 rounded-xl p-4 ${
                          isAdmin
                            ? 'border border-primary-200 bg-primary-50/50'
                            : 'border border-ink-200 bg-ink-50/30'
                        }`}
                      >
                        <div
                          className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold ${
                            isAdmin ? 'bg-primary-600 text-white' : 'bg-ink-200 text-ink-700'
                          }`}
                        >
                          {isAdmin ? <ShieldCheck className="h-4 w-4" /> : <User className="h-4 w-4" />}
                        </div>

                        <div className="flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-ink-900">
                                {msg.senderName}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.2 text-[10px] font-semibold ${
                                  isAdmin
                                    ? 'bg-primary-100 text-primary-800'
                                    : 'bg-ink-200/60 text-ink-700'
                                }`}
                              >
                                {isAdmin ? 'Admin / Support' : 'Student'}
                              </span>
                            </div>
                            <span className="text-[11px] text-ink-400">
                              {formatDate(msg.createdAt)}
                            </span>
                          </div>

                          <p className="mt-1.5 whitespace-pre-wrap text-xs text-ink-800 leading-relaxed">
                            {msg.message}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Section F: Admin Reply Form */}
              <form onSubmit={handleSendAdminReply} className="rounded-xl border border-ink-200 bg-white p-4 shadow-sm">
                <h3 className="text-xs font-bold uppercase tracking-wider text-ink-700">
                  Section F &bull; Send Response to Student
                </h3>
                <p className="mt-0.5 text-xs text-ink-500">
                  The student will immediately receive your response in LMS and an email notification with your reply.
                </p>

                <textarea
                  rows={4}
                  value={replyMessage}
                  onChange={(e) => setReplyMessage(e.target.value)}
                  placeholder="Type your response to the student here..."
                  required
                  className="mt-3 block w-full rounded-xl border border-ink-200 p-3 text-xs text-ink-900 shadow-sm placeholder:text-ink-400 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                />

                <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-ink-600">Also update status to:</label>
                    <select
                      value={replyStatus}
                      onChange={(e) => setReplyStatus(e.target.value)}
                      className="rounded-lg border border-ink-200 bg-white py-1 px-2.5 text-xs text-ink-900 focus:border-primary-500 focus:outline-none"
                    >
                      <option value="">Keep current ({STATUS_CONFIG[selectedTicket.status]?.label || selectedTicket.status})</option>
                      <option value="awaiting_student_response">Awaiting Student Response</option>
                      <option value="under_review">Under Review</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>

                  <button
                    type="submit"
                    disabled={sendingReply || !replyMessage.trim()}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {sendingReply ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Sending Reply...</span>
                      </>
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5" />
                        <span>Send Reply</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {/* Section G: Admin Ticket Audit & Edit History */}
              <div className="rounded-xl border border-ink-200 bg-ink-50/40 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-600">
                    <History className="h-3.5 w-3.5 text-ink-500" />
                    <span>Section G &bull; Ticket Edit &amp; Audit History ({selectedTicket.editHistory?.length || 0})</span>
                  </h3>
                  <span className="text-[11px] text-ink-400">Admin audit trail</span>
                </div>

                {Array.isArray(selectedTicket.editHistory) && selectedTicket.editHistory.length > 0 ? (
                  <div className="mt-3 space-y-2">
                    {[...selectedTicket.editHistory].reverse().map((entry, idx) => (
                      <div
                        key={entry._id || idx}
                        className="rounded-lg border border-ink-200/80 bg-white px-3 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold text-ink-900">
                            {entry.fieldLabel || entry.field}
                          </span>
                          <span className="text-[11px] text-ink-400">
                            Edited by <strong className="text-ink-700">{entry.editorName}</strong> &bull; {formatDate(entry.editedAt)}
                          </span>
                        </div>
                        <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2 text-[11px]">
                          <div className="rounded bg-rose-50/70 px-2 py-1 text-rose-900">
                            <span className="font-semibold text-rose-700">Previous: </span>
                            <span className="break-words">{entry.previousValue || '—'}</span>
                          </div>
                          <div className="rounded bg-emerald-50/70 px-2 py-1 text-emerald-900">
                            <span className="font-semibold text-emerald-700">New: </span>
                            <span className="break-words">{entry.newValue || '—'}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-ink-500">
                    No admin field edits recorded for this ticket yet.
                  </p>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end border-t border-ink-100 bg-ink-50/40 px-6 py-3">
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="rounded-lg border border-ink-200 bg-white px-4 py-2 text-xs font-semibold text-ink-700 hover:bg-ink-50"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Edit Ticket Modal */}
      {editingTicket && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-ink-900/65 p-3 sm:p-6 backdrop-blur-sm">
          <div className="relative flex max-h-[92vh] w-full max-w-3xl flex-col rounded-2xl border border-ink-200 bg-white shadow-2xl">
            {/* Edit Modal Header */}
            <div className="flex items-center justify-between border-b border-ink-100 px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-ink-900 text-white shadow-sm">
                  <Pencil className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-ink-900">Edit Support Ticket</h2>
                    <span className="font-mono text-xs font-bold text-primary-700 bg-primary-50 border border-primary-200 px-2 py-0.5 rounded-md">
                      {editingTicket.ticketId}
                    </span>
                  </div>
                  <p className="text-xs text-ink-500">
                    Update ticket details, classification, assignment and internal remarks.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingTicket(null)}
                className="rounded-lg p-2 text-ink-400 hover:bg-ink-100 hover:text-ink-600 disabled:opacity-50"
                aria-label="Close edit dialog"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTicketEdit} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-5 overflow-y-auto p-6">
                {editError && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                    <span>{editError}</span>
                  </div>
                )}

                {/* Read-Only Preserved Identity Section */}
                <div className="rounded-xl border border-ink-200 bg-ink-50/70 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-500">
                      <Lock className="h-3.5 w-3.5" />
                      <span>Preserved Ticket &amp; Learner Identity</span>
                    </span>
                    <span className="rounded bg-ink-200/70 px-2 py-0.5 text-[10px] font-semibold text-ink-700">
                      Read-Only
                    </span>
                  </div>
                  <div className="mt-3 grid gap-3 text-xs sm:grid-cols-3">
                    <div>
                      <span className="text-[11px] text-ink-500">Ticket ID</span>
                      <p className="font-mono font-bold text-ink-900">{editingTicket.ticketId}</p>
                    </div>
                    <div>
                      <span className="text-[11px] text-ink-500">Learner Name</span>
                      <p className="font-semibold text-ink-900">{editingTicket.studentName}</p>
                    </div>
                    <div>
                      <span className="text-[11px] text-ink-500">Learner Email</span>
                      <p className="truncate font-medium text-ink-700" title={editingTicket.studentEmail}>
                        {editingTicket.studentEmail}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Editable Fields */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-ink-700">
                      Ticket Title
                    </label>
                    <input
                      type="text"
                      maxLength={180}
                      value={editForm.issueTitle}
                      onChange={(e) => setEditForm((f) => ({ ...f, issueTitle: e.target.value }))}
                      placeholder="Short summary title for the ticket..."
                      className="mt-1.5 block w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-ink-700">
                      Technology / Category
                    </label>
                    <select
                      value={editForm.technology}
                      onChange={(e) => setEditForm((f) => ({ ...f, technology: e.target.value }))}
                      className="mt-1.5 block w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                    >
                      {TECHNOLOGIES.map((tech) => (
                        <option key={tech} value={tech}>{tech}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-ink-700">
                      Priority
                    </label>
                    <select
                      value={editForm.priority}
                      onChange={(e) => setEditForm((f) => ({ ...f, priority: e.target.value }))}
                      className="mt-1.5 block w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-ink-700">
                      Ticket Status
                    </label>
                    <select
                      value={editForm.status}
                      onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
                      className="mt-1.5 block w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                    >
                      {Object.entries(STATUS_CONFIG).map(([val, cfg]) => (
                        <option key={val} value={val}>{cfg.label}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-ink-700">
                      Assigned Support Member
                    </label>
                    <select
                      value={editForm.assignedAdminId}
                      onChange={(e) => setEditForm((f) => ({ ...f, assignedAdminId: e.target.value }))}
                      className="mt-1.5 block w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                    >
                      <option value="">Unassigned</option>
                      {assignees.map((member) => (
                        <option key={member._id} value={member._id}>
                          {member.name} ({member.email})
                        </option>
                      ))}
                    </select>
                  </div>

                  {editForm.status !== editingTicket.status && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-amber-800">
                        Status Change Note (Optional &bull; Sent with learner status notification)
                      </label>
                      <input
                        type="text"
                        value={editForm.statusNote}
                        onChange={(e) => setEditForm((f) => ({ ...f, statusNote: e.target.value }))}
                        placeholder="Optional note explaining this status update..."
                        className="mt-1.5 block w-full rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                      />
                    </div>
                  )}

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-ink-700">
                      Proof / Google Drive Link (Optional)
                    </label>
                    <input
                      type="url"
                      value={editForm.proofDriveLink}
                      onChange={(e) => setEditForm((f) => ({ ...f, proofDriveLink: e.target.value }))}
                      placeholder="https://drive.google.com/..."
                      className="mt-1.5 block w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-ink-700">
                      Issue Description <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      rows={4}
                      required
                      value={editForm.issueDescription}
                      onChange={(e) => setEditForm((f) => ({ ...f, issueDescription: e.target.value }))}
                      className="mt-1.5 block w-full rounded-xl border border-ink-200 bg-white p-3 text-xs text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <Lock className="h-3.5 w-3.5 text-slate-500" />
                        <span>Internal Admin Remarks</span>
                      </label>
                      <span className="text-[11px] font-medium text-slate-500">
                        Visible only to admins (never sent to learners)
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      maxLength={2000}
                      value={editForm.internalRemarks}
                      onChange={(e) => setEditForm((f) => ({ ...f, internalRemarks: e.target.value }))}
                      placeholder="Add internal investigation notes, handoff instructions, or root-cause remarks..."
                      className="mt-1.5 block w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-ink-900 focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
                    />
                  </div>
                </div>
              </div>

              {/* Edit Modal Footer */}
              <div className="flex items-center justify-end gap-3 border-t border-ink-100 bg-ink-50/50 px-6 py-3.5">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditingTicket(null)}
                  className="rounded-xl border border-ink-200 bg-white px-4 py-2 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingEdit ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Saving Changes...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-3.5 w-3.5" />
                      <span>Save Changes</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Individual & Bulk Delete Confirmation Dialog */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-900/65 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-ticket-modal-title"
            className="w-full max-w-md rounded-2xl border border-ink-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-50 text-red-600 border border-red-200">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h2 id="delete-ticket-modal-title" className="text-base font-bold text-ink-900">
                  {deleteConfirm.mode === 'single' ? 'Delete Ticket?' : 'Delete Selected Tickets?'}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-600">
                  {deleteConfirm.mode === 'single'
                    ? 'Are you sure you want to delete this ticket? This action cannot be undone.'
                    : `Are you sure you want to delete ${deleteConfirm.count} selected ticket${
                        deleteConfirm.count === 1 ? '' : 's'
                      }? This action cannot be undone.`}
                </p>

                {deleteConfirm.mode === 'single' && deleteConfirm.ticket && (
                  <div className="mt-3 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-xs">
                    <span className="font-mono font-bold text-primary-700">
                      {deleteConfirm.ticket.ticketId}
                    </span>
                    <span className="mx-1.5 text-ink-400">&bull;</span>
                    <span className="font-medium text-ink-800">{deleteConfirm.ticket.studentName}</span>
                  </div>
                )}

                {deleteError && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                    <span>{deleteError}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setDeleteConfirm(null);
                  setDeleteError('');
                }}
                className="rounded-xl border border-ink-200 bg-white px-4 py-2 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>
                      {deleteConfirm.mode === 'single'
                        ? 'Delete'
                        : `Delete ${deleteConfirm.count} Ticket${deleteConfirm.count === 1 ? '' : 's'}`}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

