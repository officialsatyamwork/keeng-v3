/** First-time Super Admin still needs catalogue setup and terms before the dashboard. */
export function needsSalonOnboarding(user) {
  if (!user || user.role !== 'super_admin') return false
  return !(user.termsAcceptedAt || user.terms_accepted_at)
}
