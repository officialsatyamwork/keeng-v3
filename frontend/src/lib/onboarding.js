/** First-time Super Admin still needs staff, catalogue, a demo booking, and trial start. */
export function needsSalonOnboarding(user) {
  if (!user || user.role !== 'super_admin') return false
  if (!(user.termsAcceptedAt || user.terms_accepted_at)) return true
  const sub = user.subscription || {}
  if (sub.trialActivated === false || sub.trial_activated === false) return true
  if (sub.status === 'pending_trial') return true
  return false
}

export const ONBOARDING_STEPS = [
  { id: 3, title: 'Staff count', time: '1 min' },
  { id: 4, title: 'Add Staff', time: '2 min' },
  { id: 5, title: 'Catalogue', time: '3 min' },
  { id: 6, title: 'Customers', time: '1 min' },
  { id: 7, title: 'Demo booking', time: '1 min' },
  { id: 8, title: 'Start trial', time: '1 min' },
]

export function restoreOnboardingStep(data) {
  const draft = data?.draft || {}
  const count = Number(draft.staffCount) || 0
  if (count < 1) return 3
  let saved = Number(data?.step) || 3
  if (saved < 3) saved = 3
  if (saved > 8) saved = 8
  const added = Number(data?.staffAdded ?? (data?.staff || []).length) || 0
  if (saved > 4 && added < count) return 4
  if (saved > 5 && ((data?.unassignedServices || []).length || !(data?.services || []).length)) return 5
  return saved
}

export function unassignedServiceMessage(names) {
  const list = (names || []).filter(Boolean)
  if (!list.length) return ''
  return `Some services are not assigned to any staff member. Please assign at least one staff member to the following services: ${list.join(', ')}.`
}
