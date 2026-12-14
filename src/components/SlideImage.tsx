import { useEffect, useRef, useState } from 'react'
import { slideImage } from '../lib/pdf'

export function SlideImage({ file, index, width = 640, className = '', eager = false }: { file: string; index: number; width?: number; className?: string; eager?: boolean }) {
  const [src, setSrc] = useState<string | null>(null)
  const [visible, setVisible] = useState(eager)
  const [failed, setFailed] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (visible || !box.current) return
    const io = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) setVisible(true) }, { rootMargin: '400px' })
    io.observe(box.current)
    return () => io.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible) return
    let live = true
    slideImage(file, index, width).then(s => live && setSrc(s)).catch(e => { console.error('slide', index + 1, e); if (live) setFailed(true) })
    return () => { live = false }
  }, [visible, file, index, width])

  return (
    <div ref={box} className={`slide-img ${src ? 'ready' : ''} ${className}`}>
      {src ? <img src={src} alt={`Slide ${index + 1}`} draggable={false} /> : failed ? <span className="slide-failed">Slide {index + 1} couldn't be drawn</span> : <span className="slide-loading" />}
    </div>
  )
}
