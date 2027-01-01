const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const couponService = require('../src/services/couponService');

function makeOid() {
  return new mongoose.Types.ObjectId();
}

function evalExpr(doc, expr, vars = {}) {
  if (expr === true || expr === false) return expr;
  if (typeof expr === 'string') {
    if (expr.startsWith('$$')) {
      const parts = expr.slice(2).split('.');
      let cur = vars[parts[0]];
      for (const p of parts.slice(1)) cur = cur?.[p];
      return cur;
    }
    if (expr.startsWith('$')) {
      return doc[expr.slice(1)];
    }
    return expr;
  }
  if (!expr || typeof expr !== 'object' || expr instanceof Date || expr instanceof mongoose.Types.ObjectId) {
    return expr;
  }
  if ('$ifNull' in expr) {
    const val = evalExpr(doc, expr.$ifNull[0], vars);
    return val == null ? evalExpr(doc, expr.$ifNull[1], vars) : val;
  }
  if ('$filter' in expr) {
    const list = evalExpr(doc, expr.$filter.input, vars) || [];
    const asName = expr.$filter.as || 'this';
    return list.filter((item) => evalExpr(doc, expr.$filter.cond, { ...vars, [asName]: item }));
  }
  if ('$size' in expr) {
    const list = evalExpr(doc, expr.$size, vars);
    return Array.isArray(list) ? list.length : 0;
  }
  if ('$add' in expr) {
    return expr.$add.reduce((sum, item) => sum + Number(evalExpr(doc, item, vars) || 0), 0);
  }
  if ('$eq' in expr) {
    return String(evalExpr(doc, expr.$eq[0], vars)) === String(evalExpr(doc, expr.$eq[1], vars));
  }
  if ('$ne' in expr) {
    return String(evalExpr(doc, expr.$ne[0], vars)) !== String(evalExpr(doc, expr.$ne[1], vars));
  }
  if ('$gt' in expr) {
    const a = evalExpr(doc, expr.$gt[0], vars);
    const b = evalExpr(doc, expr.$gt[1], vars);
    if (a == null) return false;
    return (a instanceof Date ? a.getTime() : Number(a)) > (b instanceof Date ? b.getTime() : Number(b));
  }
  if ('$lt' in expr) {
    const a = evalExpr(doc, expr.$lt[0], vars);
    const b = evalExpr(doc, expr.$lt[1], vars);
    return (a instanceof Date ? a.getTime() : Number(a)) < (b instanceof Date ? b.getTime() : Number(b));
  }
  if ('$and' in expr) {
    return expr.$and.every((sub) => Boolean(evalExpr(doc, sub, vars)));
  }
  if ('$or' in expr) {
    return expr.$or.some((sub) => Boolean(evalExpr(doc, sub, vars)));
  }
  return expr;
}

function matchesFilter(doc, filter = {}) {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$expr') {
      if (!evalExpr(doc, v)) return false;
    } else if (k === '$and') {
      if (!v.every((sub) => matchesFilter(doc, sub))) return false;
    } else if (k === '$or') {
      if (!v.some((sub) => matchesFilter(doc, sub))) return false;
    } else if (k.includes('.')) {
      const [arrKey, subKey] = k.split('.');
      const list = Array.isArray(doc[arrKey]) ? doc[arrKey] : [];
      if (v && typeof v === 'object' && '$ne' in v) {
        if (list.some((item) => String(item?.[subKey]) === String(v.$ne))) return false;
      } else if (!list.some((item) => String(item?.[subKey]) === String(v))) {
        return false;
      }
    } else if (k === 'reservations' && v?.$elemMatch) {
      const list = Array.isArray(doc.reservations) ? doc.reservations : [];
      const ok = list.some((item) => {
        for (const [rk, rv] of Object.entries(v.$elemMatch)) {
          if (rv?.$gt) {
            if (!(new Date(item[rk]).getTime() > new Date(rv.$gt).getTime())) return false;
          } else if (String(item[rk]) !== String(rv)) {
            return false;
          }
        }
        return true;
      });
      if (!ok) return false;
    } else if (v && typeof v === 'object' && '$ne' in v) {
      if (String(doc[k]) === String(v.$ne)) return false;
    } else if (v && typeof v === 'object' && '$gt' in v) {
      if (!(new Date(doc[k]).getTime() > new Date(v.$gt).getTime())) return false;
    } else if (v && typeof v === 'object' && '$lte' in v) {
      if (!(new Date(doc[k]).getTime() <= new Date(v.$lte).getTime())) return false;
    } else if (String(doc[k] ?? '') !== String(v ?? '')) {
      return false;
    }
  }
  return true;
}

/**
 * In-memory atomic Coupon/Package/Enrollment harness modeling MongoDB atomic single-doc ops.
 */
function createCouponHarness({ fullLmsPrice = 60000 } = {}) {
  const coupons = [];
  const enrollments = [];
  const packages = [{ _id: makeOid(), identifier: 'full-lms', name: 'Full LMS Package – Tier 3', price: fullLmsPrice }];

  function wrapCoupon(data) {
    return {
      ...data,
      async save() {
        const idx = coupons.findIndex((c) => String(c._id) === String(this._id));
        if (idx >= 0) coupons[idx] = { ...this };
        return this;
      },
    };
  }

  const CouponModel = {
    _rows: coupons,
    async create(doc) {
      const created = wrapCoupon({
        _id: makeOid(),
        usedCount: 0,
        reservations: [],
        redemptions: [],
        eligibleEmails: [],
        eligibleUserIds: [],
        packageIdentifiers: [],
        courseIds: [],
        grantCourseIds: [],
        ...doc,
      });
      coupons.push(created);
      return created;
    },
    async findOne(filter) {
      const found = coupons.find((c) => matchesFilter(c, filter));
      return found ? wrapCoupon({ ...found }) : null;
    },
    async findById(id) {
      const found = coupons.find((c) => String(c._id) === String(id));
      return found ? wrapCoupon({ ...found }) : null;
    },
    async updateOne(filter, update) {
      const target = coupons.find((c) => matchesFilter(c, filter));
      if (!target) return { modifiedCount: 0 };
      if (update.$pull?.reservations) {
        const pull = update.$pull.reservations;
        target.reservations = (target.reservations || []).filter((r) => {
          if (pull.expiresAt?.$lte) return !(new Date(r.expiresAt).getTime() <= new Date(pull.expiresAt.$lte).getTime());
          if (pull.$or) {
            return !pull.$or.some((cond) =>
              Object.entries(cond).every(([ck, cv]) => String(r[ck]) === String(cv))
            );
          }
          return !Object.entries(pull).every(([ck, cv]) => String(r[ck]) === String(cv));
        });
      }
      if (update.$set) {
        for (const [sk, sv] of Object.entries(update.$set)) {
          if (sk.startsWith('reservations.$.')) {
            const field = sk.replace('reservations.$.', '');
            const idx = (target.reservations || []).findIndex((r) =>
              matchesFilter({ reservations: [r] }, { reservations: { $elemMatch: filter.reservations?.$elemMatch || {} } })
            );
            if (idx >= 0) target.reservations[idx][field] = sv;
          } else {
            target[sk] = sv;
          }
        }
      }
      return { modifiedCount: 1 };
    },
    async updateMany(filter, update) {
      let modifiedCount = 0;
      for (const target of coupons) {
        if (!matchesFilter(target, filter)) continue;
        if (update.$pull?.reservations) {
          const pull = update.$pull.reservations;
          const before = (target.reservations || []).length;
          target.reservations = (target.reservations || []).filter((r) => {
            if (pull.$or) {
              return !pull.$or.some((cond) =>
                Object.entries(cond).every(([ck, cv]) => String(r[ck]) === String(cv))
              );
            }
            return !Object.entries(pull).every(([ck, cv]) => String(r[ck]) === String(cv));
          });
          if (target.reservations.length !== before) modifiedCount += 1;
        }
      }
      return { modifiedCount };
    },
    async findOneAndUpdate(filter, update) {
      const target = coupons.find((c) => matchesFilter(c, filter));
      if (!target) return null;
      if (update.$inc) {
        for (const [ik, iv] of Object.entries(update.$inc)) {
          target[ik] = Number(target[ik] || 0) + Number(iv);
        }
      }
      if (update.$pull?.reservations) {
        const pull = update.$pull.reservations;
        target.reservations = (target.reservations || []).filter(
          (r) => !Object.entries(pull).every(([ck, cv]) => String(r[ck]) === String(cv))
        );
      }
      if (update.$push?.reservations) {
        target.reservations = [...(target.reservations || []), update.$push.reservations];
      }
      if (update.$push?.redemptions) {
        target.redemptions = [...(target.redemptions || []), update.$push.redemptions];
      }
      if (update.$set) {
        for (const [sk, sv] of Object.entries(update.$set)) {
          if (sk.startsWith('reservations.$.')) {
            const field = sk.replace('reservations.$.', '');
            const sid = filter['reservations.studentId'] || filter.reservations?.$elemMatch?.studentId;
            const item = (target.reservations || []).find((r) => String(r.studentId) === String(sid));
            if (item) item[field] = sv;
          } else {
            target[sk] = sv;
          }
        }
      }
      return wrapCoupon({ ...target });
    },
  };

  const EnrollmentModel = {
    _rows: enrollments,
    async countDocuments(filter) {
      return enrollments.filter((e) => matchesFilter(e, filter)).length;
    },
  };

  const PackageModel = {
    async findOne({ identifier }) {
      return packages.find((p) => p.identifier === identifier) || null;
    },
  };

  return { CouponModel, EnrollmentModel, PackageModel, coupons, enrollments, packages };
}

test('hides banner before first activation, starts 48h once, and off/on reactivation does not restart window', async () => {
  const { CouponModel, PackageModel } = createCouponHarness({ fullLmsPrice: 60000 });
  const coupon = await couponService.ensureNewYearCoupon({ CouponModel });

  // Before admin activates -> hidden banner, no countdown, no "Offer ended"
  const t0 = new Date('2027-01-01T10:00:00.000Z');
  const beforeAct = await couponService.getOfferSummary('NEWYEAR50', { CouponModel, PackageModel, now: t0 });
  assert.equal(beforeAct.showBanner, false);
  assert.equal(beforeAct.offerPhase, 'unactivated');

  // Admin first activation sets 48-hour expiry
  const activated = await CouponModel.findOne({ code: 'NEWYEAR50' });
  activated.active = true;
  couponService.applyAdminActivationTiming(activated, true, { now: t0 });
  await activated.save();

  const expectedExpiry = new Date(t0.getTime() + 48 * 60 * 60 * 1000).toISOString();
  const activeSummary = await couponService.getOfferSummary('NEWYEAR50', { CouponModel, PackageModel, now: t0 });
  assert.equal(activeSummary.showBanner, true);
  assert.equal(activeSummary.offerPhase, 'active');
  assert.equal(activeSummary.expiresAt, expectedExpiry);
  assert.equal(activeSummary.spotsLeft, 50);
  assert.equal(activeSummary.originalPrice, 60000);
  assert.equal(activeSummary.finalPrice, 30000);

  // Admin turns coupon OFF, then turns ON 10 hours later -> expiry MUST remain original 48h timestamp
  const t10 = new Date(t0.getTime() + 10 * 60 * 60 * 1000);
  const loaded = await CouponModel.findOne({ code: 'NEWYEAR50' });
  loaded.active = false;
  await loaded.save();
  loaded.active = true;
  couponService.applyAdminActivationTiming(loaded, true, { now: t10 });
  await loaded.save();

  assert.equal(new Date(loaded.expiresAt).toISOString(), expectedExpiry);
});

test('validates NEWYEAR50 for Full LMS only and rejects expired window with "Offer ended"', async () => {
  const { CouponModel, EnrollmentModel, PackageModel } = createCouponHarness({ fullLmsPrice: 60000 });
  const c = await couponService.ensureNewYearCoupon({ CouponModel });
  const t0 = new Date('2027-01-01T10:00:00.000Z');
  c.active = true;
  couponService.applyAdminActivationTiming(c, true, { now: t0 });
  await c.save();

  const student = { _id: makeOid(), email: 'learner1@example.com' };

  // Valid code -> 50% off Full LMS price from DB
  const validRes = await couponService.validateAndCalculateDiscount({
    code: 'NEWYEAR50',
    baseAmount: 60000,
    targetType: 'full_lms',
    packageIdentifier: 'full-lms',
    user: student,
    now: new Date(t0.getTime() + 60 * 60 * 1000),
    CouponModel,
    EnrollmentModel,
  });
  assert.equal(validRes.originalAmount, 60000);
  assert.equal(validRes.discountAmount, 30000);
  assert.equal(validRes.finalAmount, 30000);

  // Restricted to Full LMS only
  await assert.rejects(
    couponService.validateAndCalculateDiscount({
      code: 'NEWYEAR50',
      baseAmount: 15000,
      targetType: 'package',
      packageIdentifier: 'core-skills',
      user: student,
      now: t0,
      CouponModel,
      EnrollmentModel,
    }),
    /Full LMS/i
  );

  // Past 48h expiry -> "Offer ended" & full price fallback in offer summary
  const tExpired = new Date(t0.getTime() + 48 * 60 * 60 * 1000 + 1000);
  await assert.rejects(
    couponService.validateAndCalculateDiscount({
      code: 'NEWYEAR50',
      baseAmount: 60000,
      targetType: 'full_lms',
      packageIdentifier: 'full-lms',
      user: student,
      now: tExpired,
      CouponModel,
      EnrollmentModel,
    }),
    /Offer ended/
  );

  const endedSummary = await couponService.getOfferSummary('NEWYEAR50', { CouponModel, PackageModel, now: tExpired });
  assert.equal(endedSummary.offerEnded, true);
  assert.equal(endedSummary.finalPrice, 60000);
  assert.equal(endedSummary.discountAmount, 0);
});

test('prevents 51st buyer and simultaneous last-spot race, honours valid reservation past expiry, and releases abandoned hold', async () => {
  const { CouponModel, EnrollmentModel, PackageModel } = createCouponHarness({ fullLmsPrice: 60000 });
  const c = await couponService.ensureNewYearCoupon({ CouponModel });
  const t0 = new Date('2027-01-01T10:00:00.000Z');
  c.active = true;
  couponService.applyAdminActivationTiming(c, true, { now: t0 });
  c.usedCount = 49; // 1 spot left out of 50!
  await c.save();

  const buyer50 = { _id: makeOid(), name: 'Buyer 50', email: 'b50@example.com' };
  const buyer51 = { _id: makeOid(), name: 'Buyer 51', email: 'b51@example.com' };
  const enr50 = { _id: makeOid(), studentId: buyer50._id, transactionId: 'TXN-50', amount: 30000, originalAmount: 60000, discountAmount: 30000, couponCode: 'NEWYEAR50', packageIdentifier: 'full-lms' };
  const enr51 = { _id: makeOid(), studentId: buyer51._id, transactionId: 'TXN-51', amount: 30000, originalAmount: 60000, discountAmount: 30000, couponCode: 'NEWYEAR50', packageIdentifier: 'full-lms' };

  // Two buyers race simultaneously for the last (50th) spot before expiry
  const tNearExpiry = new Date(t0.getTime() + 47 * 60 * 60 * 1000 + 55 * 60 * 1000);
  const raceResults = await Promise.allSettled([
    couponService.reserveCouponSpot({
      code: 'NEWYEAR50',
      enrollmentId: enr50._id,
      studentId: buyer50._id,
      orderId: 'order_50',
      ttlMs: 15 * 60 * 1000,
      now: tNearExpiry,
      CouponModel,
      EnrollmentModel,
    }),
    couponService.reserveCouponSpot({
      code: 'NEWYEAR50',
      enrollmentId: enr51._id,
      studentId: buyer51._id,
      orderId: 'order_51',
      ttlMs: 15 * 60 * 1000,
      now: tNearExpiry,
      CouponModel,
      EnrollmentModel,
    }),
  ]);

  const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
  const rejected = raceResults.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason.message, /Offer ended/);

  // Abandoned checkout releases spot so the waiting buyer can reserve it
  await couponService.releaseCouponReservation({
    code: 'NEWYEAR50',
    enrollmentId: enr50._id,
    CouponModel,
  });
  const afterAbandon = await couponService.getOfferSummary('NEWYEAR50', { CouponModel, PackageModel, now: tNearExpiry });
  assert.equal(afterAbandon.spotsLeft, 1);

  // Buyer 51 reserves the freed 50th spot just before the 48h window ends,
  // then pays 2 minutes AFTER the 48h mark while their reservation is still valid (Condition 5).
  await couponService.reserveCouponSpot({
    code: 'NEWYEAR50',
    enrollmentId: enr51._id,
    studentId: buyer51._id,
    orderId: 'order_51_retry',
    ttlMs: 15 * 60 * 1000,
    now: tNearExpiry,
    CouponModel,
    EnrollmentModel,
  });

  const t2MinAfterExpiry = new Date(t0.getTime() + 48 * 60 * 60 * 1000 + 2 * 60 * 1000);
  const firstSettle = await couponService.redeemCouponForEnrollment({
    couponCode: 'NEWYEAR50',
    enrollment: enr51,
    user: buyer51,
    paymentId: 'pay_51_ok',
    now: t2MinAfterExpiry,
    CouponModel,
    skipAudit: true,
  });
  assert.equal(firstSettle.redeemed, true);
  assert.equal(firstSettle.coupon.usedCount, 50);

  // Duplicate verify + webhook for the same payment counts only once and does NOT fail (Condition 3)
  const duplicateWebhook = await couponService.redeemCouponForEnrollment({
    couponCode: 'NEWYEAR50',
    enrollment: enr51,
    user: buyer51,
    paymentId: 'pay_51_ok',
    now: t2MinAfterExpiry,
    CouponModel,
    skipAudit: true,
  });
  assert.equal(duplicateWebhook.redeemed, true);
  assert.equal(duplicateWebhook.alreadyRedeemed, true);
  assert.equal(duplicateWebhook.coupon.usedCount, 50);

  // Repeat use by the same user for a different order is blocked by perUserLimit: 1
  await assert.rejects(
    couponService.validateAndCalculateDiscount({
      code: 'NEWYEAR50',
      baseAmount: 60000,
      targetType: 'full_lms',
      packageIdentifier: 'full-lms',
      user: buyer51,
      now: tNearExpiry,
      CouponModel,
      EnrollmentModel,
    }),
    /usage limit|Offer ended/
  );
});

test('handles expired reservation when late payment still arrives by returning non-redeemed signal without exceeding maxUses', async () => {
  const { CouponModel, EnrollmentModel } = createCouponHarness({ fullLmsPrice: 60000 });
  const c = await couponService.ensureNewYearCoupon({ CouponModel });
  const t0 = new Date('2027-01-01T10:00:00.000Z');
  c.active = true;
  couponService.applyAdminActivationTiming(c, true, { now: t0 });
  c.usedCount = 49;
  await c.save();

  const lateBuyer = { _id: makeOid(), name: 'Late Buyer', email: 'late@example.com' };
  const lateEnr = { _id: makeOid(), studentId: lateBuyer._id, transactionId: 'TXN-LATE', amount: 30000, couponCode: 'NEWYEAR50' };

  await couponService.reserveCouponSpot({
    code: 'NEWYEAR50',
    enrollmentId: lateEnr._id,
    studentId: lateBuyer._id,
    orderId: 'order_late',
    ttlMs: 5 * 60 * 1000, // 5 min hold
    now: t0,
    CouponModel,
    EnrollmentModel,
  });

  // 10 minutes later (reservation expired!), another buyer claims the 50th spot
  const t10 = new Date(t0.getTime() + 10 * 60 * 1000);
  const fastBuyer = { _id: makeOid(), name: 'Fast Buyer', email: 'fast@example.com' };
  const fastEnr = { _id: makeOid(), studentId: fastBuyer._id, transactionId: 'TXN-FAST', amount: 30000, couponCode: 'NEWYEAR50' };
  await couponService.reserveCouponSpot({
    code: 'NEWYEAR50',
    enrollmentId: fastEnr._id,
    studentId: fastBuyer._id,
    orderId: 'order_fast',
    ttlMs: 15 * 60 * 1000,
    now: t10,
    CouponModel,
    EnrollmentModel,
  });
  await couponService.redeemCouponForEnrollment({
    couponCode: 'NEWYEAR50',
    enrollment: fastEnr,
    user: fastBuyer,
    paymentId: 'pay_fast',
    now: t10,
    CouponModel,
    skipAudit: true,
  });

  // Now lateBuyer's payment settles -> reservation gone & 50/50 claimed -> does NOT exceed 50 & signals recovery (refund/admin flag)
  const lateAttempt = await couponService.redeemCouponForEnrollment({
    couponCode: 'NEWYEAR50',
    enrollment: lateEnr,
    user: lateBuyer,
    paymentId: 'pay_late',
    now: t10,
    CouponModel,
    skipAudit: true,
  });
  assert.equal(lateAttempt.redeemed, false);
  assert.equal(lateAttempt.reason, 'RESERVATION_LOST_OFFER_ENDED');
  assert.equal(lateAttempt.coupon.usedCount, 50);
});

test('normalizes case and internal spaces and returns specific messages and IST end date', async () => {
  const { CouponModel, EnrollmentModel, PackageModel } = createCouponHarness({ fullLmsPrice: 60000 });
  const c = await couponService.ensureNewYearCoupon({ CouponModel });
  const student = { _id: makeOid(), name: 'Asha', email: 'asha@example.com' };
  const t0 = new Date('2027-01-01T10:00:00.000Z');

  // Inactive -> specific "not started" message even with lowercase + spaces
  await assert.rejects(
    couponService.validateAndCalculateDiscount({
      code: '  new year 50  ',
      baseAmount: 60000,
      targetType: 'full_lms',
      packageIdentifier: 'full-lms',
      user: student,
      now: t0,
      CouponModel,
      EnrollmentModel,
    }),
    /not started/i
  );

  // Activate at t0 -> mixed case and spaces validate cleanly & summary exposes IST end time
  c.active = true;
  couponService.applyAdminActivationTiming(c, true, { now: t0 });
  await c.save();

  const summary = await couponService.getOfferSummary('new year 50', { CouponModel, PackageModel, now: t0 });
  assert.equal(summary.code, 'NEWYEAR50');
  assert.match(summary.expiresAtIst, /IST$/);

  const validRes = await couponService.validateAndCalculateDiscount({
    code: '  nEw YeAr 50 ',
    baseAmount: 60000,
    targetType: 'full_lms',
    packageIdentifier: 'full-lms',
    user: student,
    now: t0,
    CouponModel,
    EnrollmentModel,
  });
  assert.equal(validRes.code, 'NEWYEAR50');
  assert.equal(validRes.discountAmount, 30000);
  assert.equal(validRes.finalAmount, 30000);

  // Expired -> specific "expired" + "Offer ended"
  const tExpired = new Date(t0.getTime() + 48 * 60 * 60 * 1000 + 5000);
  await assert.rejects(
    couponService.validateAndCalculateDiscount({
      code: 'newyear50',
      baseAmount: 60000,
      targetType: 'full_lms',
      packageIdentifier: 'full-lms',
      user: student,
      now: tExpired,
      CouponModel,
      EnrollmentModel,
    }),
    /Offer ended.*expired/i
  );

  // Sold out -> specific "sold out" + "Offer ended"
  c.usedCount = 50;
  await c.save();
  await assert.rejects(
    couponService.validateAndCalculateDiscount({
      code: 'newyear50',
      baseAmount: 60000,
      targetType: 'full_lms',
      packageIdentifier: 'full-lms',
      user: student,
      now: t0,
      CouponModel,
      EnrollmentModel,
    }),
    /Offer ended.*sold out/i
  );

  // Already used by same student -> specific "already used"
  c.usedCount = 1;
  c.redemptions.push({ studentId: student._id, redeemedAt: t0 });
  await c.save();
  await assert.rejects(
    couponService.validateAndCalculateDiscount({
      code: 'NEWYEAR50',
      baseAmount: 60000,
      targetType: 'full_lms',
      packageIdentifier: 'full-lms',
      user: student,
      now: t0,
      CouponModel,
      EnrollmentModel,
    }),
    /already used/i
  );
});
