const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
})

export function activePacks(held, customerId) {
  if (!customerId) return []
  const now = Date.now()
  return (held || []).filter(row => (
    String(row.customerId) === String(customerId)
    && row.status === 'active'
    && new Date(row.expiresAt).getTime() > now
    && Number(row.sessionsUsed || 0) < Number(row.sessionsTotal || 0)
  ))
}

export function perkBits(customer, packs) {
  const bits = []
  if (customer?.membershipName) {
    const off = Number(customer.membershipDiscountPercent || 0)
    bits.push(off > 0 ? `${customer.membershipName} member · ${off}% off` : `${customer.membershipName} member`)
  }
  for (const pack of packs || []) {
    const left = Math.max(0, Number(pack.sessionsTotal || 0) - Number(pack.sessionsUsed || 0))
    bits.push(`${pack.packageName} · ${left} visit${left === 1 ? '' : 's'} left`)
  }
  const wallet = Number(customer?.walletBalance || 0)
  if (wallet > 0) bits.push(`Wallet ${inr.format(wallet)}`)
  return bits
}

export function perkSummary(customer, packs) {
  return perkBits(customer, packs).join(' · ')
}

export function GuestPerkIcons({ customer, packs, className = '' }) {
  const member = Boolean(customer?.membershipName)
  const hasPack = (packs || []).length > 0
  const wallet = Number(customer?.walletBalance || 0)
  if (!member && !hasPack && wallet <= 0) return null
  return (
    <span className={`inline-flex items-center gap-0.5 flex-shrink-0 ${className}`.trim()}>
      {member && (
        <span
          title={`${customer.membershipName} member`}
          aria-label={`${customer.membershipName} member`}
          className="inline-flex items-center justify-center w-[18px] h-[18px] rounded-full"
          style={{ background: 'var(--perk-member-badge)', color: '#FFFFFF' }}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2.2 11.6 3.4 5.8 6.2 8.2 8 3.6l1.8 4.6 2.8-2.4 1.2 5.8H2.2Z" fill="currentColor" />
            <path d="M2.4 12.4h11.2v1.2H2.4v-1.2Z" fill="currentColor" />
          </svg>
        </span>
      )}
      {hasPack && (
        <span
          title="Holds a package"
          aria-label="Holds a package"
          className="inline-flex items-center justify-center w-[18px] h-[18px] rounded-full"
          style={{ background: 'var(--perk-pack-badge)', color: '#FFFFFF' }}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2.4 5.2A1.6 1.6 0 0 1 4 3.6h8a1.6 1.6 0 0 1 1.6 1.6v1.1a1.3 1.3 0 0 0 0 2.6v1.1A1.6 1.6 0 0 1 12 12.4H4A1.6 1.6 0 0 1 2.4 10.8V9.7a1.3 1.3 0 0 0 0-2.6V5.2Z" stroke="currentColor" strokeWidth="1.3" />
            <path d="M6.2 5.4v5.2" stroke="currentColor" strokeWidth="1.3" strokeDasharray="1.2 1.2" />
          </svg>
        </span>
      )}
      {wallet > 0 && (
        <span
          title={`Wallet ${inr.format(wallet)}`}
          aria-label={`Wallet ${inr.format(wallet)}`}
          className="inline-flex items-center justify-center w-[18px] h-[18px] rounded-full"
          style={{ background: 'var(--success)', color: '#FFFFFF' }}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2.2" y="4.2" width="11.6" height="8.2" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
            <path d="M10.2 8.3h2.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
        </span>
      )}
    </span>
  )
}

function Chip({ kind, children }) {
  const look = {
    member: { background: 'var(--perk-member-soft)', color: 'var(--perk-member)', border: '1px solid var(--perk-member-badge)' },
    package: { background: 'var(--perk-pack-soft)', color: 'var(--perk-pack)', border: '1px solid var(--perk-pack-badge)' },
    wallet: { background: 'var(--success-soft)', color: 'var(--success)', border: '1px solid var(--success)' },
  }[kind]
  return (
    <span
      className="inline-flex items-center h-[20px] px-1.5 rounded-md text-[10.5px] font-semibold whitespace-nowrap"
      style={look}
    >
      {children}
    </span>
  )
}

export default function GuestPerks({ customer, packs, className = '' }) {
  const member = customer?.membershipName
  const off = Number(customer?.membershipDiscountPercent || 0)
  const wallet = Number(customer?.walletBalance || 0)
  const rows = packs || []
  if (!member && wallet <= 0 && rows.length === 0) return null
  return (
    <div className={`flex flex-wrap gap-1 ${className}`.trim()}>
      {member && (
        <Chip kind="member">
          {off > 0 ? `${member} member · ${off}% off` : `${member} member`}
        </Chip>
      )}
      {rows.map(pack => {
        const left = Math.max(0, Number(pack.sessionsTotal || 0) - Number(pack.sessionsUsed || 0))
        return (
          <Chip key={pack.id} kind="package">
            {pack.packageName} · {left} visit{left === 1 ? '' : 's'} left
          </Chip>
        )
      })}
      {wallet > 0 && <Chip kind="wallet">Wallet {inr.format(wallet)}</Chip>}
    </div>
  )
}
