import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

export type PreparedPng = { blob: Blob; name: string; width: number; height: number }
export function afterPaint() {
  return document.hidden ? Promise.resolve() :
    new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}
export function WorkStatus({ label, started }: { label: string; started: number }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const update = () => setSeconds(Math.floor((Date.now() - started) / 1000))
    update()
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [started])
  return <div className="work-status" role="status"><i aria-hidden="true" />{label} <span>{seconds}s</span></div>
}
export function NumericSlider({ label, value, min = 0, max = 100, unit = '%', change }: {
  label: string; value: number; min?: number; max?: number; unit?: string; change: (value: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  const id = useId()
  return <div className="numeric-slider">
    <div><label htmlFor={id}>{label}</label><div className="number-field">
      <input type="number" aria-label={`${label} value`} min={min} max={max} step={1} value={draft ?? value}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={(event) => {
          const input = event.currentTarget.value; if (input.trim() && Number.isFinite(Number(input))) {
            const next = Math.round(Math.max(min, Math.min(max, Number(input))))
            if (next !== value) change(next)
          }
          setDraft(undefined)
        }}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} /><span aria-hidden="true">{unit}</span>
    </div></div>
    <input id={id} type="range" min={min} max={max} value={value} onChange={(event) => change(event.currentTarget.valueAsNumber)} />
  </div>
}
export function ExportReview({ prepared, started, error, downloading, supportLink, close, download }: {
  prepared?: PreparedPng; started: number; error: string; downloading: boolean; supportLink?: string
  close: () => void; download: (name: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [url, setUrl] = useState('')
  const [name, setName] = useState<string>()
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    if (!prepared) return
    const next = URL.createObjectURL(prepared.blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [prepared])
  return <dialog ref={dialog} className="library-dialog export-review" aria-labelledby="export-title"
    onCancel={(event) => { event.preventDefault(); if (!downloading) close() }}>
    <header><h2 id="export-title">Review PNG</h2><button onClick={close} disabled={downloading}>Cancel</button></header>
    <div className="export-body">
      <div className="export-preview checkerboard">{url ? <img src={url} alt="PNG export preview" /> :
        error ? <span>Preview unavailable</span> : <WorkStatus label="Rendering PNG preview" started={started} />}</div>
      <div className="export-details">
        <label>File name<input value={name ?? prepared?.name ?? ''} disabled={!prepared || downloading}
          maxLength={160} onChange={(event) => setName(event.currentTarget.value)} /></label>
        <dl><div><dt>Format</dt><dd>PNG</dd></div><div><dt>Dimensions</dt><dd>{prepared ? `${prepared.width} × ${prepared.height} px` : '—'}</dd></div>
          <div><dt>File size</dt><dd>{prepared ? (prepared.blob.size / 1024).toFixed(0) + ' KB' : '—'}</dd></div></dl>
        {error && <p className="status error" role="alert">{error}</p>}
      </div>
    </div>
    <footer>
      {supportLink && <a className="support-link" href={supportLink} target="_blank" rel="noopener noreferrer">Buy me a coffee</a>}
      <button className="primary" disabled={!prepared || downloading} onClick={() => download(name ?? prepared?.name ?? 'image')}>
        {downloading ? 'Downloading…' : 'Download PNG'}
      </button>
    </footer>
  </dialog>
}

export function GuideSpotlight({ target }: { target: HTMLElement }) {
  const [bounds, setBounds] = useState<DOMRect>()
  useLayoutEffect(() => {
    let active = true
    const update = () => { if (active) setBounds(target.getBoundingClientRect()) }
    const observer = new ResizeObserver(update)
    observer.observe(target)
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    const timeout = window.setTimeout(() => { active = false; setBounds(undefined) }, 2400)
    return () => {
      window.clearTimeout(timeout)
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [target])
  if (!bounds?.width || !bounds.height) return null
  const inset = 5
  return <div className="guide-spotlight" aria-hidden="true" style={{
    left: bounds.left - inset, top: bounds.top - inset,
    width: bounds.width + 2 * inset, height: bounds.height + 2 * inset,
  }} />
}
