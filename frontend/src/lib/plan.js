export function planName(user) {
  return String(user?.subscription?.plan || user?.subscription?.licensePlan || user?.licensePlan || '').toLowerCase()
}

export function isElitePlan(user) {
  const license = String(user?.subscription?.licensePlan || user?.licensePlan || '').toLowerCase()
  if (license === 'elite' || license === 'plus') return true
  const name = planName(user)
  return name === 'elite' || name === 'plus'
}

export const ELITE_MODULES = new Set(['inventory', 'suppliers'])
