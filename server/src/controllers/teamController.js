const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const activity = require('../services/activityService');
const { temporaryPassword } = require('./learnerController');

/**
 * Admin team: the staff accounts and their roles.
 *
 *   super_admin — everything
 *   support     — Support / Reviewer: read learners and payments, review
 *                 tasks, view certificates, send notifications
 */

const ROLE_LABEL = {
  super_admin: 'Super Admin',
  support: 'Support / Reviewer',
  reviewer: 'Reviewer',
};
const ALLOWED_ADMIN_ROLES = Object.freeze(
  Array.isArray(User.ALLOWED_ADMIN_ROLES)
    ? User.ALLOWED_ADMIN_ROLES
    : Object.values(User.ADMIN_ROLES || {})
);
const isValidAdminRole = (role) => typeof role === 'string' && ALLOWED_ADMIN_ROLES.includes(role);
const normaliseEmail = (value) => String(value || '').trim().toLowerCase();

const PROTECTED_ADMIN_EMAILS = new Set(
  [
    'analyticsavenue@gmail.com',
    process.env.ADMIN_EMAIL || '',
    ...(process.env.PROTECTED_ADMIN_EMAILS || '').split(','),
  ]
    .map(normaliseEmail)
    .filter(Boolean)
);

function isProtectedSystemAdmin(member) {
  return Boolean(member && PROTECTED_ADMIN_EMAILS.has(normaliseEmail(member.email)));
}

/** Refuses a change or deletion that would leave the platform without an active super admin. */
async function wouldOrphan(member, next) {
  const isActiveSuper =
    member.staffRole() === 'super_admin' &&
    member.status !== 'suspended' &&
    member.status !== 'deleted';
  const losingSuper =
    isActiveSuper &&
    ((next.adminRole !== undefined && next.adminRole !== 'super_admin') ||
      next.status === 'suspended' ||
      next.status === 'deleted');
  if (!losingSuper) return false;

  const supers = await User.find({
    role: 'admin',
    status: { $nin: ['suspended', 'deleted'] },
  });
  return supers.filter((u) => u.staffRole() === 'super_admin').length <= 1;
}

/** GET /api/admin/team */
async function listTeam(_req, res, next) {
  try {
    const team = await User.find({ role: 'admin', status: { $ne: 'deleted' } }).sort({
      createdAt: 1,
    });
    res.json(
      team.map((member) => ({
        ...member.toJSON(),
        isProtected: isProtectedSystemAdmin(member),
      }))
    );
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/team  body: { name, email, adminRole, password? }
 * Without a password a temporary one is generated and returned once.
 */
async function addMember(req, res, next) {
  try {
    const { name, adminRole } = req.body || {};
    const email = normaliseEmail(req.body?.email);
    if (!name || !email) return res.status(400).json({ error: 'Name and email are required' });
    if (!isValidAdminRole(adminRole)) return res.status(400).json({ error: 'Choose a role' });
    if (await User.exists({ email })) {
      return res.status(400).json({ error: 'An account with this email already exists' });
    }

    const given = String(req.body?.password || '');
    if (given && given.length < 8) return res.status(400).json({ error: 'Use at least 8 characters for the password' });
    const password = given || temporaryPassword();

    const member = await User.create({
      name: String(name).trim().slice(0, 80),
      email,
      password,
      role: 'admin',
      adminRole,
    });

    await activity.log(req, {
      category: 'team',
      action: 'team.member_added',
      summary: `Added ${member.name} (${member.email}) to the team as ${ROLE_LABEL[adminRole]}`,
      entityType: 'user',
      entityId: member._id,
    });

    res.status(201).json({ member, temporaryPassword: given ? undefined : password });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/team/:id  body: { adminRole?, status? } */
async function updateMember(req, res, next) {
  try {
    if (!req.params.id || !mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Valid team member ID is required' });
    }
    const member = await User.findOne({ _id: req.params.id, role: 'admin', status: { $ne: 'deleted' } });
    if (!member) return res.status(404).json({ error: 'Team member not found' });

    const { adminRole, status } = req.body || {};
    if (adminRole !== undefined && !isValidAdminRole(adminRole)) {
      return res.status(400).json({ error: 'Unknown role' });
    }
    if (status !== undefined && !['active', 'suspended'].includes(status)) {
      return res.status(400).json({ error: 'Unknown status' });
    }
    if (String(member._id) === String(req.user._id)) {
      return res.status(400).json({ error: 'You cannot change your own role or status' });
    }
    if (await wouldOrphan(member, { adminRole, status })) {
      return res.status(400).json({ error: 'There must always be at least one active Super Admin' });
    }

    const changes = [];
    if (adminRole !== undefined && adminRole !== member.staffRole()) {
      changes.push(`role ${ROLE_LABEL[member.staffRole()]} → ${ROLE_LABEL[adminRole]}`);
      member.adminRole = adminRole;
    }
    if (status !== undefined && status !== member.status) {
      changes.push(status === 'suspended' ? 'deactivated' : 're-activated');
      member.status = status;
      member.suspendedAt = status === 'suspended' ? new Date() : undefined;
    }
    if (!changes.length) return res.json(member);

    await member.save();
    await activity.log(req, {
      category: 'team',
      action: 'team.member_updated',
      summary: `${member.name} (${member.email}): ${changes.join(', ')}`,
      entityType: 'user',
      entityId: member._id,
    });

    res.json(member);
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/admin/team/:id
 * Soft-deletes an unwanted admin account while terminating all sessions,
 * scrambling credentials, freeing the email, and preserving audit history.
 * Strictly restricted to Super Admins with self/last-super-admin/system guards.
 */
async function deleteMember(req, res, next) {
  try {
    if (!req.user || req.user.role !== 'admin' || req.user.staffRole() !== 'super_admin') {
      return res.status(403).json({ error: 'Only a Super Admin can delete admin accounts.' });
    }

    const { id } = req.params;
    if (!id || !mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Valid admin ID is required.' });
    }

    const member = await User.findById(id);
    if (!member || member.status === 'deleted') {
      return res.status(404).json({ error: 'Admin account not found.' });
    }

    if (member.role !== 'admin') {
      return res.status(403).json({
        error: 'Learner accounts cannot be deleted through Team & Roles management.',
      });
    }

    if (String(member._id) === String(req.user._id)) {
      return res.status(400).json({
        error: 'You cannot delete your own currently logged-in account.',
      });
    }

    if (isProtectedSystemAdmin(member)) {
      return res.status(403).json({
        error: 'This protected system Admin account cannot be deleted.',
      });
    }

    if (await wouldOrphan(member, { status: 'deleted' })) {
      return res.status(400).json({
        error: 'Cannot delete the last active Super Admin account. At least one active Super Admin must remain.',
      });
    }

    const memberName = member.name;
    const memberEmail = member.email;
    const memberRole = member.staffRole();

    member.email = `deleted_admin_${member._id}_${Date.now()}@deleted.local`;
    member.password = crypto.randomBytes(32).toString('hex');
    member.status = 'deleted';
    member.currentSessionId = null;
    member.passwordChangedAt = new Date();
    member.resetPasswordTokenHash = undefined;
    member.resetPasswordExpires = undefined;
    member.lockUntil = undefined;
    member.deletedAt = new Date();
    member.deletedBy = req.user._id;

    await member.save();

    await activity.log(req, {
      category: 'team',
      action: 'team.member_deleted',
      summary: `Deleted admin account "${memberName}" (${memberEmail}, ${ROLE_LABEL[memberRole] || memberRole})`,
      entityType: 'user',
      entityId: member._id,
      meta: {
        deletedAdminId: String(member._id),
        deletedAdminName: memberName,
        deletedAdminEmail: memberEmail,
        deletedAdminRole: memberRole,
      },
    });

    res.json({
      success: true,
      deletedId: String(member._id),
      message: `Admin account "${memberName}" (${memberEmail}) has been removed.`,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listTeam,
  addMember,
  updateMember,
  deleteMember,
  ROLE_LABEL,
  isProtectedSystemAdmin,
};
