/** Label for a closed booking slot. Leave and breaks stay distinct from a taken time. */
export function slotClosedLabel(reason) {
  if (reason === 'passed') return 'Passed'
  if (reason === 'leave') return 'On leave'
  if (reason === 'break') return 'On break'
  if (reason === 'shift') return 'Outside shift'
  if (reason === 'hours') return 'Outside hours'
  return 'Already booked'
}

export function hasOpenSlot(slots) {
  return (slots || []).some(slot => slot.bookable !== false)
}

/** After today's last bookable time, keep the next calendar day that still has hours. */
export function nextDayWithHours(days, current) {
  const index = (days || []).findIndex(day => day.key === current)
  return index >= 0 ? days[index + 1]?.key || current : current
}
