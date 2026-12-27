/** Label for a closed booking slot. Leave and breaks stay distinct from a taken time. */
export function slotClosedLabel(reason) {
  if (reason === 'passed') return 'Passed'
  if (reason === 'leave') return 'On leave'
  if (reason === 'break') return 'On break'
  if (reason === 'shift') return 'Outside shift'
  if (reason === 'hours') return 'Outside hours'
  return 'Already booked'
}

export function slotHasPassed(slot) {
  const start = slot?.startsAt ? new Date(slot.startsAt).getTime() : NaN
  return Number.isFinite(start) && start <= Date.now()
}

export function slotIsClosed(slot) {
  return !slot || slot.bookable === false || slotHasPassed(slot)
}

export function slotClosedReason(slot) {
  if (slot?.closedReason) return slot.closedReason
  return slotHasPassed(slot) ? 'passed' : slot?.closedReason
}

export function hasOpenSlot(slots) {
  return (slots || []).some(slot => !slotIsClosed(slot))
}

/** After today's last bookable time, keep the next calendar day that still has hours. */
export function nextDayWithHours(days, current) {
  const index = (days || []).findIndex(day => day.key === current)
  return index >= 0 ? days[index + 1]?.key || current : current
}
