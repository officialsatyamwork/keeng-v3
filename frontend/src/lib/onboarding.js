/** First-time Super Admin still needs catalogue, staff, a demo booking, and trial start. */
export function needsSalonOnboarding(user) {
  if (!user || user.role !== 'super_admin') return false
  if (!(user.termsAcceptedAt || user.terms_accepted_at)) return true
  const sub = user.subscription || {}
  if (sub.trialActivated === false || sub.trial_activated === false) return true
  if (sub.status === 'pending_trial') return true
  return false
}

export const ONBOARDING_STEPS = [
  { id: 3, title: 'Catalogue', time: '3 min' },
  { id: 4, title: 'Add Staff', time: '1 min' },
  { id: 5, title: 'Customers', time: '1 min' },
  { id: 6, title: 'Demo booking', time: '1 min' },
  { id: 7, title: 'Start trial', time: '1 min' },
]
