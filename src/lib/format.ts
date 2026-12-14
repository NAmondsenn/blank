export const pct = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}%`)

export function scoreTone(v: number | null | undefined) {
  if (v == null) return 'none'
  if (v >= 0.8) return 'good'
  if (v >= 0.6) return 'fair'
  return 'weak'
}

export function ago(ms: number | null) {
  if (!ms) return 'Never tested'
  const days = Math.floor((Date.now() - ms) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  if (days < 14) return 'A week ago'
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  return `${Math.floor(days / 30)} months ago`
}

export function daysUntil(date: string | null) {
  if (!date) return null
  const today = new Date()
  const midnight = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.round((Date.parse(date) - midnight) / 86_400_000)
}

export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

export function dateShort(ms: number) {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export function greeting() {
  const h = new Date().getHours()
  return h < 5 ? 'Late one' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

export const SOURCE_LABEL: Record<string, string> = { note: 'Note', pdf: 'Slides', template: 'Template', keyfacts: 'Key facts' }
