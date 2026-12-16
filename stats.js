'use strict';

const { STATUSES } = require('./validate');

/** Add days to a YYYY-MM-DD string using UTC maths, so DST and month ends are safe. */
function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const byFollowUpDate = (a, b) => a.followUpOn.localeCompare(b.followUpOn);
const brief = ({ id, company, role, followUpOn }) => ({ id, company, role, followUpOn });

/**
 * Summarise the pipeline.
 *
 * "Submitted" means anything past the wishlist. Because each application stores
 * only its *current* status, interviewRate is the share of submitted applications
 * that are currently at interview or offer stage (not "ever reached interview").
 *
 * ISO dates compare correctly as plain strings, which keeps this free of Date objects.
 */
function computeStats(applications, today, { upcomingDays = 7 } = {}) {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const app of applications) byStatus[app.status] += 1;

  const submitted = applications.length - byStatus.wishlist;
  const percent = (n) => (submitted === 0 ? null : Math.round((n / submitted) * 100));

  // Only live applications need chasing; offers and rejections are closed loops.
  const chasing = applications.filter(
    (a) => a.followUpOn && (a.status === 'applied' || a.status === 'interview'),
  );
  const horizon = addDays(today, upcomingDays);

  return {
    total: applications.length,
    byStatus,
    submitted,
    interviewRate: percent(byStatus.interview + byStatus.offer),
    offerRate: percent(byStatus.offer),
    overdue: chasing.filter((a) => a.followUpOn < today).sort(byFollowUpDate).map(brief),
    upcoming: chasing
      .filter((a) => a.followUpOn >= today && a.followUpOn <= horizon)
      .sort(byFollowUpDate)
      .map(brief),
  };
}

module.exports = { computeStats, addDays };
