const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Computes UTC Date instants matching calendar month boundaries in Asia/Kolkata (UTC+05:30).
 * Handles midnight on the 1st in IST and December -> January year rollovers accurately
 * regardless of the host server's local timezone.
 */
function getKolkataMonthBounds(now = new Date()) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const istShifted = new Date(nowDate.getTime() + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = istShifted.getUTCMonth();

  const thisMonthStart = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
  const prevMonthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS);

  return {
    now: nowDate,
    year,
    month,
    thisMonthStart,
    prevMonthStart,
  };
}

module.exports = {
  IST_OFFSET_MS,
  getKolkataMonthBounds,
};
