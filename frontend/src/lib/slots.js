/** Label for a closed booking slot. Leave and breaks stay distinct from a taken time. */
export function slotClosedLabel(reason) {
  if (reason === 'passed') return 'Passed'
  if (reason === 'leave') return 'On leave'
  if (reason === 'break') return 'On break'
  if (reason === 'shift') return 'Outside shift'
  if (reason === 'hours') return 'Outside hours'
  return 'Already booked'
}
