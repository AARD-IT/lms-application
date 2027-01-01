/**
 * Reports (default dry-run) and optionally backfills (--apply) AI Job Portal
 * and Project Portal access for existing Tier 3 (Full LMS) coupons and the
 * students who have already redeemed them.
 *
 * Usage:
 *   Dry-run report (no DB changes):
 *     node server/src/scripts/backfillTier3PortalAccess.js
 *
 *   Apply changes (only after admin approval):
 *     node server/src/scripts/backfillTier3PortalAccess.js --apply
 */
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const Coupon = require('../models/Coupon');
const UserEntitlement = require('../models/UserEntitlement');
const { PORTAL_BENEFIT_LABELS } = require('../constants');

const APPLY = process.argv.includes('--apply');

function mergeBenefits(benefits = []) {
  const list = Array.isArray(benefits) ? benefits.map((b) => String(b || '').trim()).filter(Boolean) : [];
  const lowerSet = new Set(list.map((b) => b.toLowerCase()));
  if (!lowerSet.has(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL.toLowerCase())) {
    list.push(PORTAL_BENEFIT_LABELS.AI_JOB_PORTAL);
  }
  if (!lowerSet.has(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL.toLowerCase())) {
    list.push(PORTAL_BENEFIT_LABELS.PROJECT_PORTAL);
  }
  return list;
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set in server/.env');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log(`[tier3-backfill] Connected (${APPLY ? 'APPLY MODE' : 'DRY-RUN REPORT ONLY'}).`);

  const tier3Coupons = await Coupon.find({
    $or: [{ couponTier: 'full_lms' }, { grantsFullAccess: true }],
  });

  const couponsMissingPortals = tier3Coupons.filter(
    (c) => !c.hasAiJobPortal || !c.hasProjectPortal || !c.grantsFullAccess
  );

  const tier3CouponIds = tier3Coupons.map((c) => c._id);
  const entitlements = await UserEntitlement.find({
    source: 'coupon',
    $or: [
      { packageTier: 'full_lms' },
      ...(tier3CouponIds.length ? [{ couponId: { $in: tier3CouponIds } }] : []),
    ],
  });

  const entitlementsMissingPortals = entitlements.filter(
    (e) => !e.portalAccess?.jobPortal || !e.portalAccess?.projectPortal
  );
  const uniqueAffectedStudents = new Set(
    entitlementsMissingPortals.map((e) => String(e.studentId))
  );

  console.log(`\nTier 3 / Full LMS coupons found           : ${tier3Coupons.length}`);
  console.log(`Coupons missing portal flags              : ${couponsMissingPortals.length}`);
  for (const c of couponsMissingPortals) {
    console.log(
      `  - ${c.code} (tier=${c.couponTier || 'custom'}, used=${c.usedCount || 0}, hasAiJobPortal=${Boolean(c.hasAiJobPortal)}, hasProjectPortal=${Boolean(c.hasProjectPortal)})`
    );
  }

  console.log(`\nTier 3 coupon entitlements found          : ${entitlements.length}`);
  console.log(`Entitlements missing portal access        : ${entitlementsMissingPortals.length}`);
  console.log(`Unique students missing portal access     : ${uniqueAffectedStudents.size}`);

  if (!APPLY) {
    console.log('\n[tier3-backfill] Dry-run complete. No records were modified.');
    console.log('[tier3-backfill] Re-run with --apply after approval to grant both portals.');
    await mongoose.disconnect();
    return;
  }

  let updatedCoupons = 0;
  for (const c of couponsMissingPortals) {
    c.grantsFullAccess = true;
    c.hasAiJobPortal = true;
    c.hasProjectPortal = true;
    c.programBenefits = mergeBenefits(c.programBenefits);
    await c.save();
    updatedCoupons += 1;
  }

  let updatedEntitlements = 0;
  for (const e of entitlementsMissingPortals) {
    e.portalAccess = { jobPortal: true, projectPortal: true };
    e.metadata = {
      ...(e.metadata || {}),
      hasAiJobPortal: true,
      hasProjectPortal: true,
      tier3PortalBackfilledAt: new Date().toISOString(),
    };
    await e.save();
    updatedEntitlements += 1;
  }

  console.log(`\n[tier3-backfill] Applied: updated ${updatedCoupons} coupon(s) and ${updatedEntitlements} entitlement(s).`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('[tier3-backfill] Failed:', err);
  process.exit(1);
});
