import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { Slide } from './types'
import { PdfReadError } from './pdf-error'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const DATA = '/pdfjs/'
const MAX_PAGES = 400
type Doc = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>

// PDF.js 6 builds no code with eval (its old isEvalSupported option and the font path it guarded are gone; a test
// checks the build Blank ships has neither eval nor new Function), so nothing here leans on the CSP refusing eval.
function load(data: Uint8Array | string) {
  return pdfjs.getDocument({
    ...(typeof data === 'string' ? { url: data } : { data }),
    cMapUrl: `${DATA}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${DATA}standard_fonts/`,
    wasmUrl: `${DATA}wasm/`,
    iccUrl: `${DATA}iccs/`,
  })
}

type Line = { text: string; size: number; y: number }

const BULLET = /^[\s•◦▪▫‣⁃●○■□–—\-*·]+/
const FOOTERISH = /^(\d+|page \d+( of \d+)?|\d+\s*\/\s*\d+)$/i

async function pageLines(doc: Doc, n: number) {
  const page = await doc.getPage(n)
  const view = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const rows: { y: number; size: number; parts: { x: number; s: string }[] }[] = []
  for (const it of content.items as { str: string; transform: number[]; height: number }[]) {
    if (!it.str || !it.str.trim()) continue
    const size = Math.hypot(it.transform[2], it.transform[3]) || it.height
    const x = it.transform[4]
    const y = it.transform[5]
    let row = rows.find(r => Math.abs(r.y - y) < Math.max(2, size * 0.4))
    if (!row) { row = { y, size, parts: [] }; rows.push(row) }
    row.size = Math.max(row.size, size)
    row.parts.push({ x, s: it.str })
  }
  rows.sort((a, b) => b.y - a.y)
  const lines: Line[] = rows.map(r => ({
    text: r.parts.sort((a, b) => a.x - b.x).map(p => p.s).join(' ').replace(/\s+/g, ' ').trim(),
    size: r.size,
    y: r.y / view.height,
  }))
  // Pictures on the page: a slide that is mostly a diagram becomes one whole-slide point.
  let picture = false
  try {
    const ops = await page.getOperatorList()
    const kinds = new Set<number>([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject, pdfjs.OPS.paintImageXObjectRepeat, pdfjs.OPS.paintInlineImageXObjectGroup])
    picture = ops.fnArray.some((f: number) => kinds.has(f))
  } catch { /* some pages refuse; treat as text */ }
  page.cleanup()
  return { lines, picture }
}

/** Turn a lecture PDF into slides: a title, the text lines as points, and whether the slide is mainly a picture. A PDF
 * that won't open throws a PdfReadError worded to show; anything pdf.js throws past that is its own (the page words it,
 * uploadErrorText in topic.ts). */
export async function readSlides(file: File, onProgress: (done: number, total: number) => void): Promise<Slide[]> {
  const task = load(new Uint8Array(await file.arrayBuffer()))
  let doc: Doc
  try {
    doc = await task.promise
  } catch (err) {
    if ((err as Error)?.name === 'PasswordException') throw new PdfReadError('That PDF is locked with a password.')
    throw new PdfReadError("That file couldn't be read as a PDF.")
  }
  try {
    const total = Math.min(doc.numPages, MAX_PAGES)
    const raw: { lines: Line[]; picture: boolean }[] = []
    for (let n = 1; n <= total; n++) {
      raw.push(await pageLines(doc, n))
      onProgress(n, total)
    }
    // Lines that repeat on many slides (module codes, the university's name, footers) are furniture, not content.
    // Page numbers are blanked first, so "Newcastle University 2" and "Newcastle University 3" count as the same line.
    const key = (t: string) => t.replace(/\d+/g, '#')
    const counts = new Map<string, number>()
    for (const p of raw) for (const t of new Set(p.lines.map(l => key(l.text)))) counts.set(t, (counts.get(t) || 0) + 1)
    const furniture = (t: string) => total >= 4 && (counts.get(key(t)) || 0) >= Math.max(3, total * 0.4)

    return raw.map(({ lines, picture }) => {
      const kept = lines.filter(l => !FOOTERISH.test(l.text) && !furniture(l.text) && l.text.length > 1)
      // The title is the biggest text in the top part of the slide.
      const top = kept.filter(l => l.y > 0.55)
      const biggest = (top.length ? top : kept).reduce<Line | null>((a, l) => (!a || l.size > a.size + 0.5 ? l : a), null)
      const title = biggest?.text || ''
      const body: string[] = []
      let lastSize = 0
      for (const l of kept) {
        if (l === biggest) continue
        const t = l.text.replace(BULLET, '').trim()
        if (!t) continue
        const bulleted = BULLET.test(l.text)
        const prev = body.length - 1
        // A line that starts in lower case at the same size continues the line above (text wrapped on the slide).
        if (prev >= 0 && !bulleted && /^[a-z(,;]/.test(t) && Math.abs(l.size - lastSize) < 1) body[prev] = `${body[prev]} ${t}`
        else body.push(t)
        lastSize = l.size
      }
      const whole = body.length === 0 || (picture && body.length <= 1)
      return { title, lines: whole ? [] : body, whole, picture }
    })
  } finally {
    task.destroy()
  }
}

// Rendering for display: one open document, pictures cached by page and width. A page shows one PDF at a time, so opening
// another lets go of the last one and its pictures.
const docs = new Map<string, Promise<Doc>>()
const pictures = new Map<string, Promise<string>>()

function letGoOfOthers(file: string) {
  for (const [name, doc] of docs) {
    if (name === file) continue
    docs.delete(name)
    doc.then(d => d.loadingTask.destroy()).catch(() => { /* it never opened */ })
  }
  for (const [key, picture] of pictures) {
    if (key.startsWith(`${file}:`)) continue
    pictures.delete(key)
    picture.then(url => URL.revokeObjectURL(url)).catch(() => { /* it was never drawn */ })
  }
}

export function slideImage(file: string, index: number, width: number): Promise<string> {
  const key = `${file}:${index}:${width}`
  let p = pictures.get(key)
  if (!p) {
    p = (async () => {
      let d = docs.get(file)
      if (!d) {
        letGoOfOthers(file)
        const opening = load(`/api/files/${file}`).promise
        docs.set(file, opening)
        // A load that fails (a blip on a bus) is forgotten, so the next slide tries again.
        opening.catch(() => { if (docs.get(file) === opening) docs.delete(file) })
        d = opening
      }
      const doc = await d!
      const page = await doc.getPage(index + 1)
      const natural = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: width / natural.width })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      await page.render({ canvas, viewport }).promise
      const blob: Blob = await new Promise((ok, bad) => canvas.toBlob(b => (b ? ok(b) : bad(new Error('render'))), 'image/jpeg', 0.86))
      return URL.createObjectURL(blob)
    })()
    pictures.set(key, p)
    p.catch(() => pictures.delete(key))
  }
  return p
}
