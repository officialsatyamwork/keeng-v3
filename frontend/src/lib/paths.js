/** Super Admin group hex for URL scoping (own hex for SA, sponsor hex for their team). */
export function groupHex(user) {
  if (!user) return null
  if (user.role === 'super_admin') return user.hexCode || user.hex_code || null
  return user.sponsorHexCode || user.sponsor_hex_code || null
}

/** Match SA-XXXXXXXXXXXXXXXX (and similar) path segments. */
export function isHexSegment(seg) {
  return /^[A-Z]{1,2}-[0-9A-F]{8,32}$/i.test(String(seg || '').trim())
}

/**
 * Desk path for the signed-in user.
 * @param {object|null} user
 * @param {string} suffix e.g. '' | '/settings' | '/billing?billId=1'
 */
export function deskPath(user, suffix = '') {
  const extra = suffix.startsWith('/') || suffix.startsWith('?') || !suffix
    ? suffix
    : `/${suffix}`
  const hex = groupHex(user)
  if (hex) return `/${hex}/dashboard${extra}`
  return `/dashboard${extra}`
}

/** Strip a leading /{hex} from a path so we can compare module segments. */
export function stripGroupHex(pathname) {
  const parts = String(pathname || '').split('/').filter(Boolean)
  if (parts.length && isHexSegment(parts[0])) {
    return `/${parts.slice(1).join('/')}`
  }
  return pathname || '/'
}

/** True when pathname is under the desk (with or without hex prefix). */
export function isDeskPath(pathname) {
  const stripped = stripGroupHex(pathname)
  return stripped === '/dashboard' || stripped.startsWith('/dashboard/')
}
