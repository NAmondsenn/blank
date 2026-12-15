import { useEffect, useRef, useState } from 'react'
import { slideImage } from '../lib/pdf'
import './slide.css'

// A slide of a PDF drawn in the browser, once it comes near the screen. Until then it holds a 4:3 place of night glass.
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
    <div ref={box} className={`si ${src ? 'si-ready' : ''} ${className}`}>
      {src ? <img src={src} alt={`Slide ${index + 1}`} draggable={false} /> : failed ? <span className="si-failed">Slide {index + 1} couldn't be drawn</span> : <span className="si-wait" />}
    </div>
  )
}
