import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, X, Loader2, Search, Copy, Check, Pencil, Mail, KeyRound, UserX, UserCheck, Store, Trash2 } from 'lucide-react'
import { del, get, patch, post, put } from '../../lib/api'
import useOverlayLock from '../../hooks/useOverlayLock'

const localStaffEmail = email => String(email || '').toLowerCase().endsWith('@staff.keeng.local')
const visibleEmail = email => (localStaffEmail(email) ? '' : (email || ''))

function SelectedSalons({ ids, names, onRemove, onAdd, addOptions, disabled, limit, compact = false, stacked = false }) {
  const atLimit = typeof limit === 'number' && ids.length >= limit
  return (
    <div
      className={`${stacked ? 'flex flex-col items-stretch gap-1.5' : 'flex flex-wrap items-center gap-1.5'} ${compact || stacked ? 'min-w-0 w-full' : ''}`}
      onClick={e => e.stopPropagation()}
    >
      {ids.length === 0 && <span className="text-fg-muted text-xs">No salon</span>}
      {ids.map(id => (
        <span
          key={id}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs border max-w-full ${stacked ? 'w-fit' : ''}`}
          style={{ borderColor: 'var(--brand)', background: 'var(--brand-soft)', color: 'var(--text-primary)' }}
        >
          <span className="truncate">{names[id] || 'Salon'}</span>
          {onRemove && (
            <button
              type="button"
              disabled={disabled}
              aria-label={`Remove ${names[id] || 'salon'}`}
              onClick={() => onRemove(id)}
              className="opacity-70 hover:opacity-100 flex-shrink-0"
            >
              <X size={12} />
            </button>
          )}
        </span>
      ))}
      {onAdd && !atLimit && addOptions?.length > 0 && (
        <SearchSelect
          value=""
          disabled={disabled}
          onChange={id => { if (id) onAdd(id) }}
          options={addOptions}
          placeholder="Add"
          size={compact || stacked ? 'sm' : 'md'}
          className={stacked ? 'w-full' : compact ? 'w-[132px] max-w-full' : 'min-w-[180px]'}
        />
      )}
    </div>
  )
}
import SearchSelect from '../../components/ui/SearchSelect'
import SalonInviteSelect from '../../components/ui/SalonInviteSelect'
import DataTable from '../../components/ui/DataTable'
import RowMenu from '../../components/ui/RowMenu'
import { useAuth, ROLE_LABELS } from '../../store/auth'

const emptyInvite = { fullName: '', email: '', phone: '', role: 'staff', jobTitle: '', salonIds: [], branchLimit: '1', salonName: '' }

function normalizeHex(value) {
  return String(value || '').toUpperCase().replace(/[\s-]/g, '').replace(/^(SA|ST|A|M|E)/, '')
}

function HexCell({ value }) {
  const [copied, setCopied] = useState(false)
  if (!value) return <span className="text-fg-muted">—</span>
  return (
    <button
      type="button"
      title="Copy hex ID"
      onClick={async (e) => {
        e.stopPropagation()
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        } catch { /* ignore */ }
      }}
      className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold px-2 py-1 rounded-md whitespace-nowrap max-w-full"
      style={{
        background: 'var(--success-soft)',
        color: 'var(--success)',
        border: '1px solid color-mix(in srgb, var(--success) 35%, transparent)',
      }}
    >
      {copied ? <Check size={13} className="flex-shrink-0" /> : <Copy size={13} className="flex-shrink-0" />}
      <span>{value}</span>
    </button>
  )
}

export default function TeamAccess() {
  const me = useAuth(s => s.user)
  const bootstrap = useAuth(s => s.bootstrap)
  const biz = me?.tenant || null
  const salons = me?.salons || []
  const salonName = Object.fromEntries(salons.map(s => [s.id, s.name]))
  const isOwner = me?.role === 'platform_admin'
  const canManage = ['platform_admin', 'super_admin', 'admin', 'manager'].includes(me?.role)
  const roleOptions = {
    platform_admin: ['super_admin', 'admin', 'manager', 'employee', 'staff'],
    super_admin: ['admin', 'manager', 'employee', 'staff'],
    admin: ['manager', 'employee', 'staff'],
    manager: ['employee', 'staff'],
  }[me?.role] || ['staff']
  const manageable = new Set(roleOptions)

  const [params] = useSearchParams()
  const requestedQuery = params.get('q') || ''
  const [users, setUsers] = useState(null)
  const [query, setQuery] = useState(requestedQuery)
  const [roleFilter, setRoleFilter] = useState(requestedQuery ? 'all' : (isOwner ? 'super_admin' : 'all'))
  const [groupFilter, setGroupFilter] = useState('all')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [inviteLink, setInviteLink] = useState('')
  const [linkCopied, setLinkCopied] = useState(false)
  const [showInvite, setShowInvite] = useState(false)
  const [editing, setEditing] = useState(null)
  const [editForm, setEditForm] = useState({ fullName: '', email: '', phone: '', jobTitle: '', role: 'staff', salonIds: [], branchLimit: '1' })
  const [form, setForm] = useState(emptyInvite)
  const [fieldErrors, setFieldErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const [confirm, setConfirm] = useState(null) // { type, user }
  useOverlayLock(Boolean(confirm))
  const [salonRows, setSalonRows] = useState([])
  // When invite hits email_taken for an active user, offer to assign them instead.
  const [assignExisting, setAssignExisting] = useState(null) // { id, fullName, email, role, salonIds, pendingSalonIds }

  const load = useCallback(() => {
    get('/users?pageSize=100')
      .then(r => setUsers((r.items || []).filter(u => !String(u.email || '').endsWith('@removed.invalid'))))
      .catch(e => setError(e.message))
  }, [])
  useEffect(load, [load])
  useEffect(() => {
    if (!requestedQuery) return
    setQuery(requestedQuery)
    setRoleFilter('all')
  }, [requestedQuery])
  useEffect(() => {
    if (!isOwner) return
    get('/salons?includeInactive=false')
      .then(rows => setSalonRows(Array.isArray(rows) ? rows : []))
      .catch(() => setSalonRows([]))
  }, [isOwner, users])

  const replaceUser = (u) => setUsers(list => list.map(x => x.id === u.id ? u : x))
  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 3500) }
  const showInviteResult = (created) => {
    const emailed = created.inviteEmailSent !== false
    const groupHint = created.role === 'super_admin'
      ? created.hexCode
      : (created.sponsorHexCode || created.hexCode)
    setInviteLink(created.inviteLink || '')
    setLinkCopied(false)
    flash(
      emailed
        ? (groupHint ? `Invite emailed to ${created.email} · Group ${groupHint}` : `Invite emailed to ${created.email}`)
        : `Invite created for ${created.email}, but email failed — copy the link below`,
    )
  }
  const copyInviteLink = async () => {
    if (!inviteLink) return
    try {
      await navigator.clipboard.writeText(inviteLink)
      setLinkCopied(true)
      setTimeout(() => setLinkCopied(false), 2000)
    } catch {
      setError('Could not copy link')
    }
  }

  const run = async (id, fn) => {
    setBusyId(id); setError('')
    try { await fn() } catch (e) { setError(e.message) } finally { setBusyId(null) }
  }

  const moveTo = (u, salonId) => run(u.id, async () => replaceUser(await put(`/users/${u.id}/salons`, { salonIds: [salonId] })))
  const setUserSalons = (u, salonIds) => run(u.id, async () => replaceUser(await put(`/users/${u.id}/salons`, { salonIds })))
  const setActive = (u, isActive) => run(u.id, async () => replaceUser(await patch(`/users/${u.id}`, { isActive })))
  const resend = (u) => run(u.id, async () => {
    const updated = await post(`/users/${u.id}/resend-invite`)
    replaceUser(updated)
    showInviteResult(updated)
  })
  const sendReset = (u) => run(u.id, async () => { await post(`/users/${u.id}/send-reset`); flash(`Password reset emailed to ${u.email}`) })
  const removeAndDelete = (u) => run(u.id, async () => {
    await put(`/users/${u.id}/salons`, { salonIds: [] })
    const updated = await patch(`/users/${u.id}`, { isActive: false })
    replaceUser({ ...updated, salonIds: [] })
    setRoleFilter('removed')
    flash(`${u.fullName || u.email} moved to Removed`)
  })
  const permanentlyDelete = (u) => run(u.id, async () => {
    await del(`/users/${u.id}`)
    if (u.role === 'super_admin') load()
    else setUsers(list => (list || []).filter(x => x.id !== u.id))
    flash(`${u.fullName || u.email} deleted permanently`)
  })

  const askConfirm = (type, user) => setConfirm({ type, user })

  const runConfirm = async () => {
    if (!confirm) return
    const { type, user } = confirm
    setConfirm(null)
    if (type === 'disable') {
      await setActive(user, false)
      setRoleFilter('removed')
    }
    if (type === 'remove') await removeAndDelete(user)
    if (type === 'delete') await permanentlyDelete(user)
  }

  const openEdit = (u) => {
    setEditing(u)
    setEditForm({
      fullName: u.fullName || '',
      email: visibleEmail(u.email),
      phone: u.phone || '',
      jobTitle: u.jobTitle || '',
      role: u.role,
      salonIds: [...(u.salonIds || [])],
      branchLimit: String(u.branchLimit || 1),
    })
    setFieldErrors({})
    setError('')
  }

  const saveEdit = async (e) => {
    e.preventDefault()
    if (!editing) return
    const errs = {}
    if (!editForm.fullName.trim()) errs.fullName = 'Required'
    const staffLike = ['staff', 'employee'].includes(editForm.role)
    if (editForm.email.trim()) {
      if (!/\S+@\S+\.\S+/.test(editForm.email)) errs.email = 'Enter a valid email'
    } else if (!staffLike) {
      errs.email = 'Enter a valid email'
    }
    if (editForm.phone && !/^\d{10}$/.test(editForm.phone)) errs.phone = 'Enter a 10-digit number'
    if (!manageable.has(editForm.role) && editForm.role !== editing.role) errs.role = 'You cannot assign this role'
    if (editForm.role === 'super_admin' && isOwner) {
      const count = Number(editForm.branchLimit)
      if (!Number.isInteger(count) || count < 1) errs.branchLimit = 'Enter how many branches they can add'
    }
    if (editForm.role !== 'platform_admin' && !editForm.salonIds.length) errs.salonIds = 'Pick a salon'
    if (editForm.role !== 'super_admin' && editForm.salonIds.length > 1) {
      // single-salon roles keep one salon
    }
    setFieldErrors(errs)
    if (Object.keys(errs).length) return
    setSaving(true); setError('')
    try {
      const salonIds = editForm.role === 'super_admin'
        ? editForm.salonIds
        : editForm.salonIds.slice(0, 1)
      const patchBody = {
        fullName: editForm.fullName.trim(),
        ...(editForm.email.trim() ? { email: editForm.email.trim() } : {}),
        phone: editForm.phone || null,
        jobTitle: editForm.jobTitle.trim() || null,
        role: editForm.role,
      }
      if (editForm.role === 'super_admin' && isOwner) {
        patchBody.branchLimit = Number(editForm.branchLimit)
      }
      let updated = await patch(`/users/${editing.id}`, patchBody)
      if (editForm.role !== 'platform_admin') {
        updated = await put(`/users/${editing.id}/salons`, { salonIds })
      }
      replaceUser(updated)
      setEditing(null)
      flash(`Updated ${updated.fullName}`)
    } catch (err) {
      setFieldErrors(err.code === 'email_taken' ? { email: err.message } : (err.fields || {}))
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const roleTabs = useMemo(
    () => [
      { id: 'all', label: 'All' },
      ...roleOptions.map(r => ({ id: r, label: ROLE_LABELS[r] })),
      { id: 'removed', label: 'Removed' },
    ],
    // roleOptions is derived from me.role
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me?.role],
  )

  const saGroups = useMemo(() => {
    const map = new Map()
    for (const u of users || []) {
      if (!u.isActive) continue
      if (u.role === 'super_admin' && u.hexCode) {
        map.set(u.hexCode, {
          id: u.hexCode,
          name: u.fullName || 'Super Admin',
          salons: (u.salonIds || []).map(id => salonName[id]).filter(Boolean),
        })
      } else if (u.sponsorHexCode && !map.has(u.sponsorHexCode)) {
        map.set(u.sponsorHexCode, {
          id: u.sponsorHexCode,
          name: u.sponsorName || 'Super Admin',
          salons: [],
        })
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [users, salonName])

  const shown = useMemo(() => {
    let list = users || []
    if (roleFilter === 'removed') list = list.filter(u => !u.isActive)
    else {
      list = list.filter(u => u.isActive)
      if (roleFilter !== 'all') list = list.filter(u => u.role === roleFilter)
    }
    if (groupFilter !== 'all') {
      list = list.filter(u =>
        (u.role === 'super_admin' && u.hexCode === groupFilter)
        || u.sponsorHexCode === groupFilter,
      )
    }
    const q = query.trim().toLowerCase()
    if (q) {
      const qHex = normalizeHex(q)
      list = list.filter(u => {
        const hex = normalizeHex(u.hexCode || u.id)
        const groupHex = normalizeHex(u.sponsorHexCode || (u.role === 'super_admin' ? u.hexCode : ''))
        return (
          (u.fullName || '').toLowerCase().includes(q)
          || (u.email || '').toLowerCase().includes(q)
          || (u.phone || '').includes(q)
          || hex.includes(qHex)
          || groupHex.includes(qHex)
          || (u.hexCode || '').toLowerCase().includes(q)
          || (u.sponsorHexCode || '').toLowerCase().includes(q)
        )
      })
    }
    return [...list].sort((a, b) => {
      const ga = a.role === 'super_admin' ? (a.hexCode || '') : (a.sponsorHexCode || 'zzz')
      const gb = b.role === 'super_admin' ? (b.hexCode || '') : (b.sponsorHexCode || 'zzz')
      if (ga !== gb) return ga.localeCompare(gb)
      const sa = (a.salonIds || []).map(id => salonName[id] || '').join(',')
      const sb = (b.salonIds || []).map(id => salonName[id] || '').join(',')
      if (sa !== sb) return sa.localeCompare(sb)
      return (a.fullName || '').localeCompare(b.fullName || '')
    })
  }, [users, query, roleFilter, groupFilter, salonName])

  const clearFieldError = (...keys) => {
    setFieldErrors(errs => {
      if (!keys.some(k => errs[k])) return errs
      const next = { ...errs }
      for (const k of keys) delete next[k]
      return next
    })
  }

  const takenSuperAdminSalonIds = useMemo(() => {
    const ids = new Set()
    for (const u of users || []) {
      if (u.isActive && u.role === 'super_admin') {
        for (const id of u.salonIds || []) ids.add(id)
      }
    }
    return ids
  }, [users])

  const inviteSalonOptions = useMemo(() => {
    const source = isOwner && salonRows.length ? salonRows : salons
    return source
      .filter(s => form.role !== 'super_admin' || !takenSuperAdminSalonIds.has(s.id))
      .map(s => ({ value: s.id, label: s.name }))
  }, [isOwner, salonRows, salons, form.role, takenSuperAdminSalonIds])

  const createInviteSalon = async (name) => {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('Enter a salon name')
    const template = salonRows[0] || salons[0]
    const invitePhone = String(form.phone || '').replace(/\D/g, '').slice(0, 10)
    const templatePhone = String(template?.phone || '').replace(/\D/g, '').slice(0, 10)
    const phone = invitePhone.length === 10
      ? invitePhone
      : (templatePhone.length === 10 && templatePhone !== '9876500000' ? templatePhone : '0000000000')
    const created = await post('/salons', {
      name: trimmed,
      city: template?.city || biz?.city || 'Mumbai',
      address: template?.address || 'To be updated',
      phone,
    })
    await bootstrap()
    if (isOwner) {
      const rows = await get('/salons?includeInactive=false').catch(() => null)
      if (Array.isArray(rows)) setSalonRows(rows)
    }
    return created
  }

  const submitInvite = async (e) => {
    e.preventDefault()
    const errs = {}
    const email = form.email.trim()
    if (!form.fullName.trim()) errs.fullName = 'Required'
    if (!/\S+@\S+\.\S+/.test(email)) errs.email = 'Enter a valid email'
    if (form.phone && !/^\d{10}$/.test(form.phone)) errs.phone = 'Enter a 10-digit number'
    if (isOwner && form.role === 'super_admin') {
      const count = Number(form.branchLimit)
      if (!Number.isInteger(count) || count < 1) errs.branchLimit = 'Enter how many branches they can add'
    }
    if (!form.salonIds.length && !form.salonName.trim()) {
      errs.salonIds = 'Pick or add a salon'
    }
    setFieldErrors(errs)
    if (Object.keys(errs).length) return
    setSaving(true); setError('')
    try {
      let salonIds = form.salonIds.slice(0, 1)
      if (!salonIds.length && form.salonName.trim()) {
        const createdSalon = await createInviteSalon(form.salonName)
        salonIds = createdSalon?.id ? [createdSalon.id] : []
      }
      if (!salonIds.length) {
        setFieldErrors({ salonIds: 'Pick or add a salon' })
        return
      }
      const body = {
        fullName: form.fullName.trim(),
        email,
        phone: form.phone || null,
        role: form.role,
        jobTitle: form.jobTitle || null,
        salonIds,
      }
      if (isOwner && form.role === 'super_admin') {
        body.branchLimit = Number(form.branchLimit)
      }
      const created = await post('/users', body)
      setUsers(list => [...list, created])
      setShowInvite(false); setForm(emptyInvite)
      showInviteResult(created)
    } catch (err) {
      if (err.code === 'email_taken') {
        // Look up the existing user so we can offer to assign them to the salon.
        try {
          const list = await get('/users?pageSize=100')
          const existing = (list.items || []).find(
            u => (u.email || '').toLowerCase() === email.toLowerCase()
          )
          if (existing) {
            setAssignExisting({ ...existing, pendingSalonIds: form.salonIds })
            setShowInvite(false)
            setError('')
            return
          }
        } catch { /* fall through to generic error */ }
        setFieldErrors({ email: err.message })
      } else {
        setFieldErrors(err.fields || {})
      }
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const doAssignExisting = async (salonIds) => {
    if (!assignExisting) return
    setSaving(true); setError('')
    try {
      const updated = await post(`/users/${assignExisting.id}/assign-salon`, { salonIds })
      setUsers(list => {
        const exists = list.some(u => u.id === updated.id)
        return exists ? list.map(u => u.id === updated.id ? updated : u) : [...list, updated]
      })
      setAssignExisting(null)
      flash(`${updated.fullName} assigned to salon`)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  if (!users && !error) return <div className="h-40 rounded-xl animate-pulse" style={{ background: 'var(--surface)' }} />

  const renderAccess = (u, stacked = false) => {
    const self = u.id === me.id
    const editable = canManage && !self && manageable.has(u.role)
    if (u.role === 'platform_admin') return <span className="text-fg-2">All salons</span>
    if (u.role === 'super_admin' && isOwner) {
      const assigned = u.salonIds || []
      const addOptions = salons
        .filter(s => !assigned.includes(s.id))
        .map(s => ({ value: s.id, label: s.name }))
      return (
        <SelectedSalons
          compact
          stacked={stacked}
          ids={assigned}
          names={salonName}
          disabled={busyId === u.id || !editable}
          limit={u.branchLimit || undefined}
          addOptions={editable ? addOptions : []}
          onAdd={editable ? (id => setUserSalons(u, [...assigned, id])) : undefined}
        />
      )
    }
    if (editable && ['admin', 'manager', 'employee', 'staff'].includes(u.role)) {
      return (
        <div className={`min-w-0 w-full ${stacked ? '' : 'max-w-[220px]'}`} onClick={e => e.stopPropagation()}>
          <SearchSelect
            value={u.salonIds[0] || ''}
            disabled={busyId === u.id}
            onChange={id => moveTo(u, id)}
            options={salons.map(s => ({ value: s.id, label: s.name }))}
            placeholder="Salon"
            size="sm"
            className="w-full"
          />
        </div>
      )
    }
    return <span className="text-fg-2">{u.salonIds.map(id => salonName[id] || 'Other salon').join(', ') || '—'}</span>
  }

  const columns = [
    {
      key: 'fullName',
      label: 'Name',
      width: '24%',
      minWidth: 168,
      render: u => {
        const canEdit = canManage && u.id !== me.id && manageable.has(u.role)
        return (
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => canEdit && openEdit(u)}
            className={`text-left min-w-0 max-w-full ${canEdit ? 'hover:opacity-80' : ''}`}
          >
            <p className="text-fg font-semibold text-[14px] truncate">
              {u.fullName || 'Unnamed'}
              {u.id === me.id && <span className="text-fg-muted font-normal text-sm"> (you)</span>}
            </p>
            <p className="text-fg-muted text-xs truncate">{visibleEmail(u.email) || 'No login'}{u.phone ? ` · ${u.phone}` : ''}</p>
            {u.role !== 'super_admin' && (u.sponsorHexCode || u.salonIds?.length) ? (
              <p className="text-[11px] text-fg-2 mt-0.5 truncate">
                {u.sponsorName || u.sponsorHexCode
                  ? `Under ${u.sponsorName || u.sponsorHexCode}`
                  : null}
                {u.sponsorHexCode && u.salonIds?.length ? ' · ' : null}
                {(u.salonIds || []).map(id => salonName[id] || 'Salon').join(', ') || null}
              </p>
            ) : null}
          </button>
        )
      },
    },
    {
      key: 'groupId',
      label: 'Hex ID',
      width: 198,
      minWidth: 188,
      render: u => {
        if (u.role === 'super_admin') {
          const hex = u.hexCode || u.hex_code
          return (
            <div className="text-left min-w-0" onClick={e => e.stopPropagation()}>
              <HexCell value={hex} />
              <p className="text-[11px] text-fg-muted mt-0.5 whitespace-nowrap">Super Admin group</p>
            </div>
          )
        }
        if (u.sponsorHexCode || u.sponsor_hex_code || u.sponsorName) {
          return (
            <div className="text-left min-w-0" onClick={e => e.stopPropagation()}>
              <HexCell value={u.sponsorHexCode || u.sponsor_hex_code} />
              {u.sponsorName && <p className="text-[11px] text-fg-muted mt-0.5 truncate max-w-[190px]">{u.sponsorName}</p>}
            </div>
          )
        }
        return <span className="text-fg-muted">No Super Admin linked</span>
      },
    },
    {
      key: 'role',
      label: 'Role',
      width: 118,
      minWidth: 110,
      render: u => (
        <div className="text-fg-2 whitespace-nowrap">
          {ROLE_LABELS[u.role]}
          {u.role === 'super_admin' && u.branchLimit ? (
            <span className="text-fg-muted text-xs block">{u.branchLimit} branch{u.branchLimit === 1 ? '' : 'es'}</span>
          ) : null}
          {u.jobTitle && u.jobTitle !== ROLE_LABELS[u.role] ? (
            <span className="text-fg-muted text-xs block">{u.jobTitle}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'access',
      label: 'Salon access',
      minWidth: 168,
      render: u => renderAccess(u),
    },
    {
      key: 'status',
      label: 'Status',
      width: 140,
      minWidth: 140,
      render: u => (
        !u.isActive
          ? <span className="badge" style={{ background: 'var(--surface)', color: 'var(--text-muted)' }}>Disabled</span>
          : u.invitePending && localStaffEmail(u.email)
            ? <span className="badge" style={{ background: 'var(--surface)', color: 'var(--text-muted)' }}>No login</span>
          : u.invitePending
            ? <span className="badge" style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}>Invite sent</span>
            : <span className="badge" style={{ background: 'var(--success-soft)', color: 'var(--success)' }}>Active</span>
      ),
    },
  ]

  const renderActions = (u) => {
    const self = u.id === me.id
    const editable = canManage && !self && manageable.has(u.role)
    const items = []
    if (editable) items.push({ label: 'Edit', icon: Pencil, onClick: () => openEdit(u) })
    if (editable && u.invitePending && u.isActive && !localStaffEmail(u.email)) {
      items.push({ label: 'Resend invite', icon: Mail, onClick: () => resend(u) })
    }
    if (u.isActive && !u.invitePending) {
      items.push({ label: 'Reset password', icon: KeyRound, onClick: () => sendReset(u) })
    }
    if (editable) {
      items.push({
        label: u.isActive ? 'Disable login' : 'Enable account',
        icon: u.isActive ? UserX : UserCheck,
        onClick: () => (u.isActive ? askConfirm('disable', u) : setActive(u, true)),
        danger: u.isActive,
      })
    }
    if (editable && u.isActive) {
      items.push({
        label: 'Remove account',
        icon: Store,
        onClick: () => askConfirm('remove', u),
        danger: true,
      })
    }
    if (editable && !u.isActive) {
      items.push({
        label: 'Remove account',
        icon: Trash2,
        onClick: () => askConfirm('delete', u),
        danger: true,
      })
    }
    if (!items.length) return null
    return (
      <div className="flex justify-end items-center gap-1.5" onClick={e => e.stopPropagation()}>
        {busyId === u.id && <Loader2 size={16} className="animate-spin text-fg-2" />}
        <RowMenu items={items} label={`Actions for ${u.fullName || u.email}`} />
      </div>
    )
  }

  if (canManage) {
    columns.push({
      key: 'actions',
      label: '',
      align: 'right',
      width: 56,
      render: renderActions,
    })
  }

  const columnByKey = Object.fromEntries(columns.map(col => [col.key, col]))
  const renderMemberCard = (u) => (
    <article
      className="rounded-2xl p-4"
      style={{ border: '1px solid var(--card-border)', background: 'var(--card-bg)' }}
    >
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0">
          {columnByKey.fullName.render(u)}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {columnByKey.status.render(u)}
          {canManage ? renderActions(u) : null}
        </div>
      </div>
      <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted mb-1.5">Hex ID</p>
          {columnByKey.groupId.render(u)}
        </div>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted mb-1.5">Role</p>
          {columnByKey.role.render(u)}
        </div>
        <div className="min-w-0 sm:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted mb-1.5">Salon access</p>
          {renderAccess(u, true)}
        </div>
      </div>
    </article>
  )

  return (
    <div className="w-full space-y-4">
      {confirm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setConfirm(null)}>
          <div
            role="dialog"
            aria-modal="true"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl p-5 space-y-4"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <div>
              <h3 className="text-[15px] font-semibold text-fg">
                {confirm.type === 'delete' ? 'Delete account permanently?' : confirm.type === 'remove' ? 'Remove account?' : 'Disable login?'}
              </h3>
              <p className="text-[13px] text-fg-2 mt-1.5">
                {confirm.type === 'delete'
                  ? (confirm.user.role === 'super_admin'
                    ? `Delete ${confirm.user.fullName || confirm.user.email} from the database? Their admins, managers, employees, and staff will also be deleted, and this salon catalogue will be cleared. This cannot be undone.`
                    : `Delete ${confirm.user.fullName || confirm.user.email} from the database? This cannot be undone.`)
                  : confirm.type === 'remove'
                    ? `Remove salon access for ${confirm.user.fullName || confirm.user.email} and move them to Removed? You can enable them again from that tab.`
                    : `Disable login for ${confirm.user.fullName || confirm.user.email}? They move to Removed until you enable them again.`}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirm(null)} className="btn-ghost px-3 py-1.5 rounded-lg text-[13px] font-medium">
                Cancel
              </button>
              <button
                type="button"
                onClick={runConfirm}
                className="px-3.5 py-1.5 rounded-lg text-[13px] font-medium"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
              >
                {confirm.type === 'delete' ? 'Delete permanently' : confirm.type === 'remove' ? 'Remove account' : 'Disable'}
              </button>
            </div>
          </div>
        </div>
      )}

      {!showInvite && !editing && !assignExisting && (
        <>
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 className="text-[15px] font-semibold text-fg">{isOwner ? 'Team & Super Admins' : 'Team and salon access'}</h3>
            {canManage && (
              <button
                onClick={() => {
                  const role = roleFilter !== 'all' && manageable.has(roleFilter)
                    ? roleFilter
                    : (isOwner ? 'super_admin' : 'staff')
                  setShowInvite(true)
                  setForm({
                    ...emptyInvite,
                    role,
                    salonIds: [],
                  })
                  setFieldErrors({})
                  setError('')
                }}
                className="btn-primary px-3 py-1.5 rounded-lg text-[13px] font-medium flex items-center gap-1.5"
              >
                <Plus size={14} /> Invite member
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by role">
            {roleTabs.map(tab => {
              const on = roleFilter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setRoleFilter(tab.id)}
                  className="px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors"
                  style={on
                    ? { background: 'var(--brand-soft)', color: 'var(--text-primary)', border: '1px solid var(--brand)' }
                    : { background: 'transparent', color: 'var(--text-muted)', border: '1px solid var(--border)' }}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search by name, email, or Super Admin ID (SA-…)…"
              className="input-field pl-9 text-[13px]"
              style={{ minHeight: 40, borderRadius: 10 }}
            />
          </div>

          {saGroups.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by Super Admin group">
              <button
                type="button"
                role="tab"
                aria-selected={groupFilter === 'all'}
                onClick={() => setGroupFilter('all')}
                className="px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors"
                style={groupFilter === 'all'
                  ? { background: 'var(--brand-soft)', color: 'var(--text-primary)', border: '1px solid var(--brand)' }
                  : { background: 'transparent', color: 'var(--text-muted)', border: '1px solid var(--border)' }}
              >
                All groups
              </button>
              {saGroups.map(g => {
                const on = groupFilter === g.id
                const salonHint = g.salons.slice(0, 2).join(', ')
                return (
                  <button
                    key={g.id}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => setGroupFilter(g.id)}
                    className="px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors max-w-[220px] truncate"
                    title={`${g.name} · ${g.id}${salonHint ? ` · ${salonHint}` : ''}`}
                    style={on
                      ? { background: 'var(--brand-soft)', color: 'var(--text-primary)', border: '1px solid var(--brand)' }
                      : { background: 'transparent', color: 'var(--text-muted)', border: '1px solid var(--border)' }}
                  >
                    {g.name}
                    <span className="opacity-70 font-mono text-[11px]"> · {g.id}</span>
                  </button>
                )
              })}
            </div>
          )}

          {me?.role === 'super_admin' && me?.hexCode && (
            <div
              className="rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
              style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}
            >
              <div className="min-w-0">
                <p className="text-[12px] text-fg-muted">Your Super Admin ID</p>
                <p className="font-mono text-[14px] font-semibold text-fg tracking-wide">{me.hexCode}</p>
              </div>
              <HexCell value={me.hexCode} />
            </div>
          )}

          {error && <p role="alert" className="text-[13px]" style={{ color: 'var(--danger)' }}>{error}</p>}
          {notice && <p role="status" className="text-[13px]" style={{ color: 'var(--success)' }}>{notice}</p>}
          {inviteLink && (
            <div
              className="mt-2 flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl px-3 py-2.5"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <p className="text-[12px] text-fg-muted flex-1 min-w-0 break-all">{inviteLink}</p>
              <button
                type="button"
                onClick={copyInviteLink}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12px] font-semibold flex-shrink-0"
                style={{ background: 'var(--brand)', color: 'var(--invert-text)' }}
              >
                {linkCopied ? <Check size={14} /> : <Copy size={14} />}
                {linkCopied ? 'Copied' : 'Copy invite link'}
              </button>
            </div>
          )}

          <DataTable
            rows={shown}
            keyField="id"
            minWidth={900}
            cardsBelow="lg"
            renderCard={renderMemberCard}
            empty={
              roleFilter === 'removed'
                ? 'No removed accounts.'
                : (isOwner ? 'No people match that name or hex.' : 'No team members match.')
            }
            columns={columns}
          />
        </>
      )}

      {editing && (
        <form
          onSubmit={saveEdit}
          noValidate
          className="w-full rounded-xl p-4 space-y-3"
          style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-fg">Edit team member</h2>
              <p className="text-[12px] text-fg-muted mt-0.5">Update name, email, role, salon, and contact details.</p>
            </div>
            <button type="button" aria-label="Close" onClick={() => setEditing(null)} className="btn-icon-close">
              <X size={16} strokeWidth={2.25} />
            </button>
          </div>
          {error && (
            <p role="alert" className="text-[12px] rounded-lg px-2.5 py-2" style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}>
              {error}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="block sm:col-span-2">
              <span className="text-[11px] font-medium text-fg-2">Full name</span>
              <input
                autoComplete="name"
                value={editForm.fullName}
                onChange={e => setEditForm(f => ({ ...f, fullName: e.target.value }))}
                className={`input-field text-[13px] mt-1 ${fieldErrors.fullName ? 'input-error' : ''}`}
                style={{ minHeight: 38 }}
              />
              {fieldErrors.fullName && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.fullName}</p>}
            </label>
            <label className="block sm:col-span-2">
              <span className="text-[11px] font-medium text-fg-2">Email</span>
              <input
                type="email"
                autoComplete="email"
                value={editForm.email}
                onChange={e => setEditForm(f => ({ ...f, email: e.target.value }))}
                className={`input-field text-[13px] mt-1 ${fieldErrors.email ? 'input-error' : ''}`}
                style={{ minHeight: 38 }}
              />
              {fieldErrors.email && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.email}</p>}
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-fg-2">Phone</span>
              <input
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                value={editForm.phone}
                onChange={e => setEditForm(f => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                className={`input-field text-[13px] mt-1 ${fieldErrors.phone ? 'input-error' : ''}`}
                style={{ minHeight: 38 }}
              />
              {fieldErrors.phone && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.phone}</p>}
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-fg-2">Job title <span className="text-fg-muted font-normal">(optional)</span></span>
              <input
                value={editForm.jobTitle}
                onChange={e => setEditForm(f => ({ ...f, jobTitle: e.target.value }))}
                className="input-field text-[13px] mt-1"
                style={{ minHeight: 38 }}
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-fg-2">Role</span>
              <SearchSelect
                className="mt-1"
                value={editForm.role}
                onChange={role => setEditForm(f => ({
                  ...f,
                  role,
                  salonIds: role === 'super_admin' ? f.salonIds : f.salonIds.slice(0, 1),
                }))}
                options={[...new Set([editing.role, ...roleOptions])]
                  .filter(r => r !== 'platform_admin')
                  .map(r => ({ value: r, label: ROLE_LABELS[r] }))}
                placeholder="Role"
              />
              {fieldErrors.role && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.role}</p>}
            </label>
            {isOwner && editForm.role === 'super_admin' && (
              <label className="block">
                <span className="text-[11px] font-medium text-fg-2">Number of branches</span>
                <input
                  inputMode="numeric"
                  value={editForm.branchLimit}
                  onChange={e => setEditForm(f => ({ ...f, branchLimit: e.target.value.replace(/\D/g, '').slice(0, 3) }))}
                  className={`input-field text-[13px] mt-1 ${fieldErrors.branchLimit ? 'input-error' : ''}`}
                  style={{ minHeight: 38 }}
                />
                {fieldErrors.branchLimit && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.branchLimit}</p>}
              </label>
            )}
            <div className="block sm:col-span-2">
              <p className="text-[11px] font-medium text-fg-2 mb-1.5">Salon access</p>
              {editForm.role === 'super_admin' && isOwner ? (
                <SelectedSalons
                  ids={editForm.salonIds}
                  names={salonName}
                  limit={Number(editForm.branchLimit) || undefined}
                  addOptions={salons
                    .filter(s => !editForm.salonIds.includes(s.id))
                    .map(s => ({ value: s.id, label: s.name }))}
                  onRemove={id => setEditForm(f => ({ ...f, salonIds: f.salonIds.filter(x => x !== id) }))}
                  onAdd={id => setEditForm(f => ({ ...f, salonIds: [...f.salonIds, id] }))}
                />
              ) : (
                <select
                  value={editForm.salonIds[0] || ''}
                  onChange={e => setEditForm(f => ({ ...f, salonIds: e.target.value ? [e.target.value] : [] }))}
                  className={`input-field text-[13px] ${fieldErrors.salonIds ? 'input-error' : ''}`}
                  style={{ minHeight: 38 }}
                >
                  <option value="">Select salon</option>
                  {salons.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
              {fieldErrors.salonIds && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.salonIds}</p>}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setEditing(null)} className="btn-ghost px-3 py-1.5 rounded-lg text-[13px] font-medium">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary px-3.5 py-1.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5">
              {saving && <Loader2 size={14} className="animate-spin" />}
              Save changes
            </button>
          </div>
        </form>
      )}

      {assignExisting && (
        <div
          className="w-full rounded-xl p-4 space-y-3"
          style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-fg">User already exists</h2>
              <p className="text-[12px] text-fg-muted mt-0.5">
                <strong>{assignExisting.fullName}</strong> ({assignExisting.email}) is already on the team
                as <strong>{ROLE_LABELS[assignExisting.role]}</strong>.
                {assignExisting.salonIds?.length
                  ? ` Currently assigned to: ${assignExisting.salonIds.map(id => salonName[id] || 'a salon').join(', ')}.`
                  : ' They have no salon assigned yet.'}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => { setAssignExisting(null); setError('') }}
              className="btn-icon-close"
            >
              <X size={16} strokeWidth={2.25} />
            </button>
          </div>
          {error && (
            <p role="alert" className="text-[12px] rounded-lg px-2.5 py-2" style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}>
              {error}
            </p>
          )}
          <p className="text-[12px] text-fg-2">
            Would you like to assign them to the selected salon instead of creating a duplicate account?
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => { setAssignExisting(null); setShowInvite(true); setError('') }}
              className="btn-ghost px-3 py-1.5 rounded-lg text-[13px] font-medium"
            >
              Back to invite
            </button>
            <button
              type="button"
              disabled={saving || !assignExisting.pendingSalonIds?.length}
              onClick={() => doAssignExisting(assignExisting.pendingSalonIds)}
              className="btn-primary px-3.5 py-1.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              Assign to salon
            </button>
          </div>
        </div>
      )}

      {showInvite && (
        <form
          onSubmit={submitInvite}
          noValidate
          className="w-full rounded-xl p-4 space-y-3"
          style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-fg">Invite team member</h2>
              <p className="text-[12px] text-fg-muted mt-0.5">
                {isOwner
                  ? 'Select a role and send the invite. Login details go to their email.'
                  : 'An invite email lets them set a password within 7 days.'}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => { setShowInvite(false); setFieldErrors({}); setError('') }}
              className="btn-icon-close"
            >
              <X size={16} strokeWidth={2.25} />
            </button>
          </div>

          {error && (
            <p role="alert" className="text-[12px] rounded-lg px-2.5 py-2" style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}>
              {error}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="block sm:col-span-2">
              <span className="text-[11px] font-medium text-fg-2">Full name</span>
              <input
                id="i-fullName"
                autoFocus
                autoComplete="name"
                value={form.fullName}
                onChange={e => { setForm({ ...form, fullName: e.target.value }); clearFieldError('fullName') }}
                className={`input-field text-[13px] mt-1 ${fieldErrors.fullName ? 'input-error' : ''}`}
                style={{ minHeight: 38 }}
                placeholder="Name"
              />
              {fieldErrors.fullName && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.fullName}</p>}
            </label>
            <label className="block sm:col-span-2">
              <span className="text-[11px] font-medium text-fg-2">Email</span>
              <input
                id="i-email"
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={e => { setForm({ ...form, email: e.target.value }); clearFieldError('email') }}
                className={`input-field text-[13px] mt-1 ${fieldErrors.email ? 'input-error' : ''}`}
                style={{ minHeight: 38 }}
                placeholder="name@email.com"
              />
              {fieldErrors.email && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.email}</p>}
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-fg-2">Phone</span>
              <input
                id="i-phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                value={form.phone}
                onChange={e => { setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }); clearFieldError('phone') }}
                className={`input-field text-[13px] mt-1 ${fieldErrors.phone ? 'input-error' : ''}`}
                style={{ minHeight: 38 }}
                placeholder="10 digits"
              />
              {fieldErrors.phone && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.phone}</p>}
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-fg-2">Job title <span className="text-fg-muted font-normal">(optional)</span></span>
              <input
                id="i-jobTitle"
                value={form.jobTitle}
                onChange={e => setForm({ ...form, jobTitle: e.target.value })}
                className="input-field text-[13px] mt-1"
                style={{ minHeight: 38 }}
                placeholder="e.g. Stylist"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-fg-2">Role</span>
              <SearchSelect
                value={form.role}
                onChange={role => setForm({ ...form, role })}
                options={roleOptions.map(r => ({ value: r, label: ROLE_LABELS[r] }))}
                placeholder="Role"
                className="mt-1"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-fg-2">Salon name</span>
              <SalonInviteSelect
                className="mt-1"
                value={form.salonIds[0] || ''}
                placeholder="Salon name"
                options={inviteSalonOptions}
                onTextChange={salonName => {
                  setForm(f => ({ ...f, salonName }))
                  clearFieldError('salonIds')
                }}
                onChange={id => {
                  const row = salonRows.find(s => String(s.id) === String(id))
                  setForm(f => ({
                    ...f,
                    salonIds: id ? [id] : [],
                    salonName: id ? (row?.name || f.salonName) : f.salonName,
                  }))
                  clearFieldError('salonIds')
                }}
                onCreate={async (name) => {
                  setError('')
                  try {
                    const created = await createInviteSalon(name)
                    return created
                  } catch (err) {
                    setError(err.message)
                    throw err
                  }
                }}
              />
              <p className="text-[11px] text-fg-muted mt-1">Pick an existing salon, or type a new name. Send invite will add it.</p>
              {fieldErrors.salonIds && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.salonIds}</p>}
            </label>
            {isOwner && form.role === 'super_admin' && (
              <label className="block">
                <span className="text-[11px] font-medium text-fg-2">Number of branches</span>
                <input
                  inputMode="numeric"
                  value={form.branchLimit}
                  onChange={e => { setForm({ ...form, branchLimit: e.target.value.replace(/\D/g, '').slice(0, 3) }); clearFieldError('branchLimit') }}
                  className={`input-field text-[13px] mt-1 ${fieldErrors.branchLimit ? 'input-error' : ''}`}
                  style={{ minHeight: 38 }}
                  placeholder="1"
                />
                <p className="text-[11px] text-fg-muted mt-1">How many branches this Super Admin can add.</p>
                {fieldErrors.branchLimit && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.branchLimit}</p>}
              </label>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => { setShowInvite(false); setFieldErrors({}); setError('') }}
              className="btn-ghost px-3 py-1.5 rounded-lg text-[13px] font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-primary px-3.5 py-1.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              Send invite
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
