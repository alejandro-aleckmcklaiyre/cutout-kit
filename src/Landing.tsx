import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Coffee } from '@phosphor-icons/react'
import { applyMask } from './mask'
import { defaults, render } from './paper'
import { printDefaults } from './print'

export function SupportButton({ href }: { href: string }) {
  return <a className="support-link support-button" href={href} target="_blank" rel="noopener noreferrer">
    <Coffee size={17} weight="bold" aria-hidden="true" /> Buy me a coffee
  </a>
}

const examples = ['Original image', 'Paper Cutout', 'Newsprint Clipping']

async function loadExample(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')?.drawImage(image, 0, 0)
  return canvas
}

function Examples() {
  const [images, setImages] = useState<string[]>(['/examples/portrait.jpg'])
  useEffect(() => {
    let active = true
    void Promise.all([loadExample('/examples/portrait.jpg'), loadExample('/examples/portrait-mask.png')]).then(([photo, mask]) => {
      if (!active) return
      const subject = applyMask(photo, mask)
      const output = document.createElement('canvas')
      render(output, subject, 'cutout', defaults, false)
      const cutout = output.toDataURL('image/png')
      render(output, subject, 'torn', defaults, true, photo, { look: 'halftone', settings: printDefaults })
      setImages(['/examples/portrait.jpg', cutout, output.toDataURL('image/png')])
    }).catch(() => { /* The source photo remains visible if derived examples are unavailable. */ })
    return () => { active = false }
  }, [])
  return <div className="landing-examples" aria-label="Cutout Kit examples">
    {examples.map((name, i) => <figure key={name}>
      <div>{images[i] && <img src={images[i]} alt={name + ' example using a photographic portrait'} />}</div>
      <figcaption>{name}</figcaption>
    </figure>)}
  </div>
}

export function Landing({ start, sample, sampleLabel, busy, feedback, support }: {
  start: () => void; sample: () => void; sampleLabel: string; busy: boolean; feedback: () => void; support?: string
}) {
  return <main className="landing">
    <section className="landing-hero">
      <div className="landing-copy">
        <h1>Make cutouts for your next video.</h1>
        <p>Remove the background, give your image an editorial look, and download a transparent PNG ready for your timeline.</p>
        <div className="landing-actions">
          <button className="primary" onClick={start}>Start editing <ArrowUpRight size={16} aria-hidden="true" /></button>
          <button className="secondary" disabled={busy} onClick={sample}>{sampleLabel}</button>
        </div>
      </div>
      <Examples />
    </section>
    <section className="landing-roadmap" aria-labelledby="roadmap-title">
      <div className="roadmap-header"><h2 id="roadmap-title">What's next</h2><button className="secondary" onClick={feedback}>Suggest a look</button></div>
      <ul>
        <li><strong>Press Markup</strong><p>Highlight a line, underline a quote, or circle a detail in a screenshot.</p></li>
        <li><strong>Archival Scan</strong><p>Give old photos and documents faded tones and scan texture.</p></li>
        <li><strong>Bold Sticker</strong><p>Make a cutout stand out on busy footage with a colored outline and offset shadow.</p></li>
      </ul>
    </section>
    {support && <footer className="landing-support"><div><strong>Support Cutout Kit</strong><p>Help keep the editor free and support new styles.</p></div><SupportButton href={support} /></footer>}
  </main>
}

const configuredFeedback = import.meta.env.VITE_FEEDBACK_URL?.trim()
const feedbackEndpoint = configuredFeedback && /^https:\/\/[^\s]+$/i.test(configuredFeedback) ? configuredFeedback : undefined

export function FeedbackDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const sending = useRef(false)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])

  async function submit(form: HTMLFormElement) {
    if (!feedbackEndpoint || sending.current) return
    const data = new FormData(form)
    const message = String(data.get('message') ?? '').trim()
    if (!message) {
      setError('Enter a message before sending.')
      setStatus('error')
      return
    }
    data.set('message', message)
    sending.current = true
    setStatus('sending')
    try {
      const response = await fetch(feedbackEndpoint, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: data,
        signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) {
        setError(response.status === 429 ? 'Too many submissions. Wait a moment and try again.' : 'Your feedback could not be sent. Try again.')
        setStatus('error')
        return
      }
      setStatus('sent')
    } catch {
      setError('Could not reach the feedback service. Check your connection and try again.')
      setStatus('error')
    } finally {
      sending.current = false
    }
  }

  return <dialog ref={dialog} className="library-dialog" aria-labelledby="feedback-title"
    onCancel={(event) => { event.preventDefault(); if (!sending.current) close() }}>
    <header><h2 id="feedback-title">Share feedback</h2><button onClick={close} disabled={status === 'sending'}>Close</button></header>
    {status === 'sent' ? <p role="status">Thanks. Your feedback was sent.</p> :
      <form className="library-form feedback-form" onSubmit={(event) => {
        event.preventDefault()
        void submit(event.currentTarget)
      }}>
        <label>Topic<select name="topic" defaultValue="Style or feature request">
          <option>Report a problem</option><option>Style or feature request</option><option>Other feedback</option>
        </select></label>
        <label>Message<textarea name="message" required maxLength={3000} rows={5} placeholder="Tell us what happened or what you would like to see." /></label>
        <label>Reply email (optional)<input type="email" name="email" maxLength={254} autoComplete="email" /></label>
        <p className="tool-help">Only the details you enter here are sent.</p>
        {!feedbackEndpoint && <p role="status">Feedback delivery is not configured yet.</p>}
        {status === 'error' && <p className="status error" role="alert">{error}</p>}
        <button className="primary" disabled={!feedbackEndpoint || status === 'sending'}>{status === 'sending' ? 'Sending...' : 'Send feedback'}</button>
      </form>}
  </dialog>
}
