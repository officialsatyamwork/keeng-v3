import { useEffect } from 'react'

export default function useOverlayLock(active = true) {
  useEffect(() => {
    if (!active) return undefined
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const main = document.querySelector('main')
    const mainPrev = main ? main.style.overflow : ''
    if (main) main.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
      if (main) main.style.overflow = mainPrev
    }
  }, [active])
}
