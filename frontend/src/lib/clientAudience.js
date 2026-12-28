export function staffServesClient(person, clientGender) {
  if (clientGender !== 'women' && clientGender !== 'men') return true
  const audience = person?.clientAudience || 'all'
  if (audience === 'all' || audience === 'custom') return true
  return audience === clientGender
}

export function bookingClientGender({ explicit, customerGender, services } = {}) {
  if (explicit === 'women' || explicit === 'men') return explicit
  if (customerGender === 'women' || customerGender === 'men') return customerGender
  const whos = new Set((services || []).map(row => row.forWhom || 'all'))
  if (whos.has('women') && !whos.has('men')) return 'women'
  if (whos.has('men') && !whos.has('women')) return 'men'
  return ''
}
