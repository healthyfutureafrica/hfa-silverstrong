// Free trial for new patients: while Mobile Money is not connected (and during the pilot), every new patient gets
// the plan they chose free for PATIENT_TRIAL_DAYS days (30 by default; 0 turns the trial off). When it ends, the
// patient pays as usual; a payment made during the trial starts after the trial's last day (see payments.js).
// Patients registered before the trial existed and who never paid get the same trial once, at server start.
const { SUBSCRIPTION_XAF } = require('./payments');

const day = date => date.toISOString().slice(0, 10);

function trialSubscription(tier, days, now = new Date()) {
  const end = new Date(now.getTime() + days * 86400000);
  return {
    tier, status: 'active', trial: true, trialDays: days, startDate: day(now), renewalDate: day(end),
    amount: SUBSCRIPTION_XAF[tier], currency: 'XAF', monthlyVisitsAllowed: tier === 'premium' ? 1 : 0, paymentStatus: 'trial'
  };
}

/** Gives the trial to patients who registered earlier, chose a plan and never paid. Returns how many. */
function grantTrialsToUnpaid(store, days, now = new Date()) {
  if (!(days > 0)) return 0;
  let count = 0;
  for (const row of store.db.prepare("SELECT id, profile FROM users WHERE role='patient' AND status='active'").all()) {
    let subscription;
    try { subscription = JSON.parse(row.profile || '{}').subscription; } catch { continue; }
    if (!subscription || subscription.status !== 'pending_payment' || subscription.paymentId || subscription.trial || !SUBSCRIPTION_XAF[subscription.tier]) continue;
    store.updateUser(row.id, { profile: { subscription: trialSubscription(subscription.tier, days, now) } });
    store.audit(row.id, 'FREE_TRIAL_STARTED', { targetId: row.id, details: { plan: subscription.tier, days, reason: 'registered_before_trial' } });
    count++;
  }
  return count;
}

module.exports = { trialSubscription, grantTrialsToUnpaid };
