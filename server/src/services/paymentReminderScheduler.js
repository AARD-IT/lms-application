const { getOrCreateConfig, getZonedParts, runDueReminderSweep } = require('./paymentReminderService');

const CHECK_INTERVAL_MS = 60 * 1000;

let timer = null;
let ticking = false;

/**
 * Checks whether today's scheduled run window has opened and has not yet
 * completed in the configured timezone. Because state (`lastRunDateKey`) is
 * persisted in MongoDB, restarts and Render free-tier sleep periods catch up
 * automatically on boot or the next tick.
 */
async function checkAndRunIfDue(source = 'scheduler') {
  if (ticking) return null;
  ticking = true;
  try {
    const config = await getOrCreateConfig();
    if (!config.enabled) return null;

    const now = new Date();
    const parts = getZonedParts(now, config.timezone || 'Asia/Kolkata');
    const dueTime = config.dailyRunTime || '09:00';

    if (config.lastRunDateKey === parts.dateKey) return null;
    if (parts.timeStr < dueTime) return null;

    const summary = await runDueReminderSweep({
      referenceDate: now,
      triggerSource: source,
    });
    if (summary && !summary.skippedDisabled && !summary.skippedLocked) {
      console.log(
        `[payment-reminders] ${source} sweep (${parts.dateKey} ${parts.timeStr} ${config.timezone}): checked=${summary.checked} sent=${summary.sent} failed=${summary.failed} skipped=${summary.skipped}`
      );
    }
    return summary;
  } catch (err) {
    console.error('[payment-reminders] scheduler error:', err?.message || err);
    return null;
  } finally {
    ticking = false;
  }
}

function start() {
  if (timer) return;
  // Immediate startup catch-up check after MongoDB connects
  setTimeout(() => {
    checkAndRunIfDue('catchup').catch(() => {});
  }, 3000).unref();

  timer = setInterval(() => {
    checkAndRunIfDue('scheduler').catch(() => {});
  }, CHECK_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
  console.log('[payment-reminders] background scheduler active');
}

function stop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = { start, stop, checkAndRunIfDue };
