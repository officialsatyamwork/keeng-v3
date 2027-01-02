import { categoryIllustration } from '../../data/categoryIllustrations'

export default function CategoryIcon({ name, label, className = '' }) {
  const src = categoryIllustration({ name, label })
  const title = label || name || 'Category'
  if (!src) return null
  return (
    <img
      src={src}
      alt={`${title} illustration`}
      width={346}
      height={313}
      loading="lazy"
      decoding="async"
      className={`block max-w-full object-contain self-start ${className || 'w-[112px] h-auto'}`.trim()}
    />
  )
}
