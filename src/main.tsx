import { createRoot } from 'react-dom/client'
import { ClerkProvider, useClerk, useUser } from '@clerk/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as CanvasPointerEvent } from 'react'
import { CaretLeft, CaretRight, Coffee, Crop as CropIcon, Eraser, Polygon, PaintBrush, SlidersHorizontal, ArrowCounterClockwise, DownloadSimple, ImageSquare, Scissors, Stack, UploadSimple } from '@phosphor-icons/react'
import { context, defaults, paperLayout, render, type Edge, type Settings } from './paper'
import { applyMask, drawOutline, makeMask, paintMask, type Brush, type Point } from './mask'
import { createAutomaticMask } from './autoCutout'
import { paletteKeys, paletteLabels, printDefaults, printLabels, type Palette, type PrintLook, type PrintSettings } from './print'
import { AuthDialog, LibraryDialog, SaveDialog } from './LibraryDialogs'
import { canvasPng, claimGuestExport, currentProfile, downloadFile, guestExports, guestLimit, saveProject,
  sessionKey, type Project, type ProjectDetails, type ProjectEdit } from './library'
import { afterPaint, ExportReview, GuideSpotlight, NumericSlider, WorkStatus, type PreparedPng } from './EditorControls'
import { tutorialSample } from './tutorialSample'
import { CropFrame } from './CropFrame'
import { cropImage, cropRect, cropRatios, imageOffset, repositionImage, type Crop, type CropRatio } from './crop'
import './style.css'

const controls: [keyof Settings, string][] = [
  ['roughness', 'Edge roughness'],
  ['texture', 'Grain strength'],
  ['shadow', 'Shadow'],
]
type PrintSlider = Exclude<keyof PrintSettings, 'palette'>
const printControls: Record<PrintLook, [PrintSlider, string][]> = {
  original: [],
  halftone: [['dotSize', 'Dot size'], ['halftoneContrast', 'Contrast'], ['inkFade', 'Ink fade']],
  risograph: [['risoContrast', 'Contrast']],
  xerox: [['threshold', 'Threshold'], ['grit', 'Grit']],
}
const supportUrl = import.meta.env.VITE_BUY_ME_A_COFFEE_URL?.trim()
const supportLink = /^https:\/\/(?:www\.)?buymeacoffee\.com\/[\w.-]+\/?$/i.test(supportUrl ?? '') ? supportUrl : undefined
const printSamples: Record<PrintLook, string> = { original: 'original', halftone: 'newsprint', risograph: 'riso', xerox: 'xerox' }
const printChoices = ['original', 'halftone', 'risograph', 'xerox'] as const

type Source = { canvas: HTMLCanvasElement; preview: HTMLCanvasElement; original: Blob; name: string; transparent: boolean }
type Profile = NonNullable<Awaited<ReturnType<typeof currentProfile>>>
type DialogName = 'export' | 'auth' | 'limit' | 'library' | 'save'
type Background = 'Checkerboard' | 'Light' | 'Dark'
const quickPresets: { name: string; look: PrintLook; edge: Edge; grain: boolean; sample: string }[] = [
  { name: 'Clean Cutout', look: 'original', edge: 'cutout', grain: false, sample: 'clean' },
  { name: 'Torn Portrait', look: 'original', edge: 'torn', grain: false, sample: 'torn' },
  { name: 'Newsprint Clipping', look: 'halftone', edge: 'torn', grain: true, sample: 'newsprint' },
  { name: 'Risograph Print', look: 'risograph', edge: 'none', grain: true, sample: 'riso' },
  { name: 'Photocopy', look: 'xerox', edge: 'none', grain: true, sample: 'xerox' },
]
const edgeSamples: Record<Edge, string> = { none: 'bare', cutout: 'clean', torn: 'torn' }
const maskIcons = { Outline: Polygon, Keep: PaintBrush, Erase: Eraser }

function EffectSample({ style }: { style: string }) {
  return <span className={`preset-sample preset-sample-${style}`} aria-hidden="true"><i /></span>
}

const edgeLabels: Record<Edge, string> = { none: 'None', cutout: 'Paper Cutout', torn: 'Torn Paper Edge' }
type Tool = 'Outline' | Brush

function makePreview(source: HTMLCanvasElement) {
  const ratio = Math.min(1, 800 / Math.max(source.width, source.height))
  if (ratio === 1) return source
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * ratio))
  canvas.height = Math.max(1, Math.round(source.height * ratio))
  context(canvas).drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

function brushLimit(canvas: HTMLCanvasElement) {
  return Math.max(60, Math.min(300, Math.round(Math.max(canvas.width, canvas.height) / 2)))
}

async function decodeImage(blob: Blob) {
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas is unavailable.')
    ctx.drawImage(bitmap, 0, 0)
    return canvas
  } finally {
    bitmap.close()
  }
}

function makeSource(canvas: HTMLCanvasElement, original: Blob, name: string): Source {
  const pixels = context(canvas).getImageData(0, 0, canvas.width, canvas.height).data
  let transparent = false
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] === 255) continue
    transparent = true
    break
  }
  return { canvas, preview: makePreview(canvas), original, name, transparent }
}

async function decodeProject(edit: ProjectEdit) {
  const canvas = await decodeImage(edit.original)
  const mask = edit.mask ? await decodeImage(edit.mask) : null
  if (mask && (mask.width !== canvas.width || mask.height !== canvas.height)) throw new Error('The mask size does not match the original.')
  return { source: makeSource(canvas, edit.original, edit.fileName), mask }
}

function imagePoint(event: CanvasPointerEvent<HTMLCanvasElement>, source: HTMLCanvasElement, edge: Edge) {
  const canvas = event.currentTarget
  const bounds = canvas.getBoundingClientRect()
  const scale = Math.min(bounds.width / canvas.width, bounds.height / canvas.height)
  const x = (event.clientX - bounds.left - (bounds.width - canvas.width * scale) / 2) / (canvas.width * scale)
  const y = (event.clientY - bounds.top - (bounds.height - canvas.height * scale) / 2) / (canvas.height * scale)
  // Paper Cutout insets the artwork to make room for its border and shadow.
  const inset = edge === 'none' ? 0 : paperLayout(source.width, source.height, edge).inset
  return {
    x: (x * source.width - inset) * source.width / (source.width - 2 * inset),
    y: (y * source.height - inset) * source.height / (source.height - 2 * inset),
  }
}

type EditSnapshot = { crop: Crop; edge: Edge; look: PrintLook; settings: Settings; printSettings: PrintSettings; grain: boolean; mask: HTMLCanvasElement | null }

function fittedRect(canvas: HTMLCanvasElement) {
  const box = canvas.getBoundingClientRect()
  const scale = Math.min(box.width / canvas.width, box.height / canvas.height)
  const width = canvas.width * scale, height = canvas.height * scale
  return { x: box.left + (box.width - width) / 2, y: box.top + (box.height - height) / 2, width, height }
}

function renderOutput(canvas: HTMLCanvasElement, image: HTMLCanvasElement, original: HTMLCanvasElement,
  edge: Edge, settings: Settings, grain: boolean, crop: Crop, print?: { look: PrintLook; settings: PrintSettings }) {
  render(canvas, image, edge, settings, grain, original, print)
  return cropImage(canvas, crop)
}

type HostedAuth = {
  ready: boolean
  profile: Pick<Profile, 'id' | 'email'> | null
  signIn: () => void
  signOut: () => Promise<unknown>
}

const tutorialKey = 'cutout-kit-tutorial-seen'
const tutorialSteps = [
  { title: 'Remove the background', text: 'In Tools, click Remove Background to isolate the subject.' },
  { title: 'Pick a preset', text: 'Try Newsprint Clipping on the left, or pick any other preset.' },
  { title: 'Make it yours', text: 'Open Adjust in Tools and change a setting, or keep the preset as it is.' },
  { title: 'Download your asset', text: 'Click Download PNG to get a transparent image for your video editor.' },
] as const

const originalCrop: Crop = { ratio: 'Original', x: 50, y: 50 }

function App({ hostedAuth }: { hostedAuth?: HostedAuth }) {
  const [page, setPage] = useState<'home' | 'editor' | 'dashboard'>('home')
  const [zoom, setZoom] = useState(100)
  const [presetsOpen, setPresetsOpen] = useState(true)
  const [toolsOpen, setToolsOpen] = useState(true)
  const [crop, setCrop] = useState<Crop>(originalCrop)
  const [draftCrop, setDraftCrop] = useState<Crop>()
  const cropping = draftCrop !== undefined
  const [source, setSource] = useState<Source>()
  const [tutorialStep, setTutorialStep] = useState<number>()
  const [spotlight, setSpotlight] = useState<{ target: HTMLElement; step: number; replay: number }>()
  const [tutorialSeen, setTutorialSeen] = useState(() => {
    try { return localStorage.getItem(tutorialKey) === 'yes' } catch { return false }
  })
  const [tutorialComplete, setTutorialComplete] = useState(false)
  const sampleMask = useRef<{ source: Source; mask: HTMLCanvasElement } | null>(null)
  const [localProfile, setProfile] = useState<Profile | null>(null)
  const profile = hostedAuth ? hostedAuth.profile : localProfile
  const [guestReady, setGuestReady] = useState(false)
  const sessionReady = guestReady && (hostedAuth?.ready ?? true)
  const [guestCount, setGuestCount] = useState(0)
  const [dialog, setDialog] = useState<DialogName>()
  const [activeProject, setActiveProject] = useState<(ProjectDetails & { id: string; owner: string })>()
  const [selectedEdge, setEdge] = useState<Edge>('none')
  const [look, setLook] = useState<PrintLook>('original')
  const [printSettings, setPrintSettings] = useState(printDefaults)
  const [grain, setGrain] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const [adjust, setAdjust] = useState(false)
  const [settings, setSettings] = useState(defaults)
  const [background, setBackground] = useState<Background>('Checkerboard')
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [preparedPng, setPreparedPng] = useState<PreparedPng>()
  const [exportError, setExportError] = useState('')
  const [exportStarted, setExportStarted] = useState(0)
  const [previewWork, setPreviewWork] = useState<{ label: string; started: number }>()
  const [maskWork, setMaskWork] = useState<{ label: string; started: number }>()
  const exportRequest = useRef(0)
  const brushOutline = useRef<HTMLSpanElement>(null)
  const [saving, setSaving] = useState(false)
  const saveLock = useRef(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)
  const [tool, setTool] = useState<Tool | null>(null)
  const [outline, setOutline] = useState<Point[]>([])
  const [brushSize, setBrushSize] = useState(24)
  const [maskRevision, setMaskRevision] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const previewBuffer = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const zoomTarget = useRef<{ x: number; y: number; u: number; v: number } | null>(null)
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null)
  const spaceHeld = useRef(false)
  const [panReady, setPanReady] = useState(false)
  const [panning, setPanning] = useState(false)
  const history = useRef<{ source?: Source; items: EditSnapshot[]; index: number }>({ items: [], index: 0 })
  const [, refreshHistory] = useState(0)
  const [editFinished, finishEdit] = useState(0)
  const sliderPointer = useRef(false)
  const request = useRef(0)
  const exportLock = useRef(false)
  const mask = useRef<HTMLCanvasElement | null>(null)
  const maskedPreview = useRef<{ source: Source; revision: number; image: HTMLCanvasElement } | null>(null)
  const stroke = useRef<{ tool: Brush; pointerId: number; point: Point } | null>(null)
  const offset = source && draftCrop ? imageOffset(source.canvas.width, source.canvas.height, draftCrop) : { x: 0, y: 0 }
  const outputFrame = source && cropRect(source.canvas.width, source.canvas.height, draftCrop ?? crop)
  const openedProject = activeProject?.owner === profile?.id ? activeProject : undefined
  const hasMask = maskRevision > 0
  const canUseEdge = Boolean(source && (source.transparent || hasMask))
  const edge = canUseEdge ? selectedEdge : 'none'
  const pendingEdge = source && !canUseEdge && selectedEdge !== 'none' ? selectedEdge : null
  const hasEdge = edge !== 'none'
  const hasEffect = hasEdge || grain || look !== 'original'
  const maxBrushSize = source ? brushLimit(source.canvas) : 60

  useEffect(() => {
    void Promise.allSettled([hostedAuth ? Promise.resolve(null) : currentProfile(), guestExports()]).then(([session, count]) => {
      if (session.status === 'fulfilled') setProfile(session.value)
      if (count.status === 'fulfilled') setGuestCount(count.value)
      setGuestReady(true)
    })
  }, [])

  useLayoutEffect(() => {
    if (!source || stroke.current || sliderPointer.current) return
    const snapshot = { crop, edge: selectedEdge, look, settings, printSettings, grain, mask: mask.current }
    const track = history.current
    if (track.source !== source) {
      history.current = { source, items: [snapshot], index: 0 }
    } else {
      const current = track.items[track.index]
      if (current && current.crop === crop && current.edge === selectedEdge && current.look === look &&
          current.settings === settings && current.printSettings === printSettings && current.grain === grain && current.mask === mask.current) return
      const items = [...track.items.slice(0, track.index + 1), snapshot].slice(-30)
      let bytes = 0
      const masks = new Set<HTMLCanvasElement>()
      let start = items.length - 1
      for (; start >= 0; start--) {
        const canvas = items[start].mask
        if (canvas && !masks.has(canvas)) {
          bytes += canvas.width * canvas.height * 4
          masks.add(canvas)
        }
        if (bytes > 96 * 1024 * 1024 && start < items.length - 2) break
      }
      track.items = items.slice(start + 1)
      track.index = track.items.length - 1
    }
    refreshHistory((value) => value + 1)
  }, [source, crop, selectedEdge, look, settings, printSettings, grain, maskRevision, editFinished])

  function travelHistory(direction: -1 | 1) {
    const track = history.current
    const next = track.index + direction
    const snapshot = track.items[next]
    if (!snapshot || cropping || busy || exporting || stroke.current || sliderPointer.current) return
    track.index = next
    mask.current = snapshot.mask
    maskedPreview.current = null
    setMaskRevision((revision) => snapshot.mask ? revision + 1 : 0)
    setCrop(snapshot.crop)
    setEdge(snapshot.edge)
    setLook(snapshot.look)
    setSettings(snapshot.settings)
    setPrintSettings(snapshot.printSettings)
    setGrain(snapshot.grain)
    setShowOriginal(false)
    refreshHistory((value) => value + 1)
  }

  useLayoutEffect(() => {
    if (page !== 'editor' || !source || !preview.current) return
    const original = showOriginal || tool === 'Outline'
    const visibleCrop = cropping || tool ? originalCrop : crop
    const visibleEdge = original ? 'none' : edge
    const visibleGrain = grain && !original
    const print = original ? undefined : { look, settings: printSettings }
    const renderPreview = (fullQuality: boolean) => {
      const display = preview.current
      if (!display) return
      let image = fullQuality ? source.canvas : source.preview
      if (!original && mask.current) {
        if (fullQuality) {
          image = applyMask(source.canvas, mask.current)
        } else {
          if (maskedPreview.current?.source !== source || maskedPreview.current.revision !== maskRevision) {
            maskedPreview.current = { source, revision: maskRevision, image: applyMask(source.preview, mask.current) }
          }
          image = maskedPreview.current.image
        }
      }
      const buffer = (previewBuffer.current ??= document.createElement('canvas'))
      const result = renderOutput(buffer, image, source.canvas, visibleEdge, settings, visibleGrain, visibleCrop, print)
      display.width = result.width
      display.height = result.height
      context(display).drawImage(result, 0, 0)
      if (tool === 'Outline') drawOutline(display, outline, source.canvas)
    }

    const started = Date.now()
    const detailNeeded = source.preview !== source.canvas && !tool && !sliderPointer.current
    const showWork = !original && (visibleEdge !== 'none' || visibleGrain || look !== 'original') && !tool && !sliderPointer.current
    setPreviewWork(showWork ? { label: 'Applying effects', started } : undefined)
    let frame: number
    const paint = () => {
      try {
        renderPreview(false)
        if (showWork && detailNeeded) setPreviewWork({ label: 'Refining preview', started })
      } catch {
        setError(true)
        setMessage('The preview could not be rendered. Try a smaller image.')
      } finally {
        if (!detailNeeded) setPreviewWork(undefined)
      }
    }
    frame = requestAnimationFrame(() => { if (showWork) frame = requestAnimationFrame(paint); else paint() })
    const detail = detailNeeded
      ? window.setTimeout(() => {
          try {
            renderPreview(true)
          } catch {
            setError(true)
            setMessage('The full-resolution preview could not be rendered. The reduced preview is still available.')
          } finally {
            setPreviewWork(undefined)
          }
        }, 220)
      : undefined
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(detail)
    }
  }, [page, cropping, crop, source, edge, grain, look, printSettings, showOriginal, settings, tool, outline, maskRevision, editFinished])

  useLayoutEffect(() => {
    const viewport = stage.current
    const target = zoomTarget.current
    zoomTarget.current = null
    if (viewport && target && preview.current) {
      const image = fittedRect(preview.current)
      viewport.scrollLeft += image.x + image.width * target.u - target.x
      viewport.scrollTop += image.y + image.height * target.v - target.y
    } else if (viewport) {
      viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2
      viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2
    }
  }, [zoom, page, source])

  useEffect(() => {
    const viewport = stage.current
    if (page !== 'editor' || !source || !viewport) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !event.deltaY) return
      event.preventDefault()
      const next = Math.max(100, Math.min(300, zoom + (event.deltaY < 0 ? 25 : -25)))
      if (next === zoom) return
      const canvas = preview.current
      if (!canvas) return
      const image = fittedRect(canvas)
      zoomTarget.current = { x: event.clientX, y: event.clientY,
        u: (event.clientX - image.x) / image.width, v: (event.clientY - image.y) / image.height }
      setZoom(next)
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', onWheel)
  }, [page, source, zoom])

  useEffect(() => {
    if (!draftCrop || page !== 'editor' || dialog) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setDraftCrop(undefined)
      } else if (event.key === 'Enter' && !(event.target instanceof HTMLElement &&
          event.target.closest('input, select, button, textarea, summary'))) {
        event.preventDefault()
        setCrop(draftCrop)
        setDraftCrop(undefined)
        setZoom(100)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [draftCrop, page, dialog])

  useEffect(() => {
    const release = () => {
      if (sliderPointer.current) {
        sliderPointer.current = false
        finishEdit((value) => value + 1)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (page !== 'editor' || dialog || !source || event.defaultPrevented) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable ||
          target.closest('textarea, select, input:not([type=range])'))) return
      if (event.code === 'Space' && zoom > 100 && (stage.current?.matches(':hover') || !(target instanceof HTMLElement && target.closest('button, input, summary')))) {
        event.preventDefault()
        spaceHeld.current = true
        setPanReady(true)
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      event.preventDefault()
      travelHistory(key === 'y' || event.shiftKey ? 1 : -1)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        spaceHeld.current = false
        setPanReady(false)
      }
    }
    const onBlur = () => {
      spaceHeld.current = false
      setPanReady(false)
      release()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      window.removeEventListener('blur', onBlur)
    }
  })

  function rememberTutorial() {
    try { localStorage.setItem(tutorialKey, 'yes') } catch { /* The walkthrough also works without storage. */ }
    setTutorialSeen(true)
  }

  function advanceTutorial(step: number) {
    setTutorialStep((current) => current === step ? step + 1 : current)
    if (step === 0) setPresetsOpen(true)
    if (step === 1) setToolsOpen(true)
  }

  async function startTutorial(useSample: boolean) {
    if (busy || exporting || saving || cropping) return
    setTutorialComplete(false)
    setSpotlight(undefined)
    setToolsOpen(true)
    setPresetsOpen(true)
    if (useSample || !source) {
      const id = ++request.current
      setBusy(true)
      setError(false)
      setMessage('')
      try {
        const sample = tutorialSample()
        const original = await canvasPng(sample.image)
        if (id !== request.current) return
        const next = makeSource(sample.image, original, 'cutout-kit-sample.png')
        openEdit(next, null)
        sampleMask.current = { source: next, mask: sample.mask }
        setActiveProject(undefined)
        setTutorialStep(0)
      } catch {
        if (id === request.current) {
          setPage('editor')
          setError(true)
          setMessage('The sample could not be opened. You can import your own image.')
        }
      } finally {
        if (id === request.current) setBusy(false)
      }
    } else {
      chooseTool(null)
      setTutorialStep(hasMask || source.transparent ? 1 : 0)
    }
  }

  function applyPreset(preset: typeof quickPresets[number]) {
    chooseTool(null)
    setLook(preset.look)
    setEdge(preset.edge)
    setGrain(preset.grain)
    setSettings(defaults)
    setPrintSettings(printDefaults)
    if (tutorialStep === 1) advanceTutorial(1)
  }

  function startPan(event: CanvasPointerEvent<HTMLDivElement>) {
    if (zoom === 100 || event.button !== 0 || !event.isPrimary ||
        (!spaceHeld.current && (tool || cropping))) return
    event.preventDefault()
    event.stopPropagation()
    const stage = event.currentTarget
    stage.setPointerCapture(event.pointerId)
    pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop }
    setPanning(true)
  }

  function movePan(event: CanvasPointerEvent<HTMLDivElement>) {
    const active = pan.current
    if (active?.id !== event.pointerId) return
    event.stopPropagation()
    event.currentTarget.scrollLeft = active.left + active.x - event.clientX
    event.currentTarget.scrollTop = active.top + active.y - event.clientY
  }

  function stopPan(event: CanvasPointerEvent<HTMLDivElement>) {
    if (pan.current?.id !== event.pointerId) return
    pan.current = null
    setPanning(false)
  }

  function chooseTool(next: Tool | null) {
    stroke.current = null
    setTool(next)
    setOutline([])
    setShowOriginal(false)
  }

  function applyOutline() {
    if (!source || outline.length < 3) return
    mask.current = makeMask(source.canvas, outline)
    setMaskRevision((revision) => revision + 1)
    chooseTool(null)
  }

  function showBrush(event: CanvasPointerEvent<HTMLCanvasElement>) {
    const ring = brushOutline.current
    if (!ring || !source || (tool !== 'Keep' && tool !== 'Erase')) return
    const canvas = event.currentTarget
    const point = imagePoint(event, source.canvas, edge)
    if (point.x < 0 || point.y < 0 || point.x > source.canvas.width || point.y > source.canvas.height) {
      ring.style.visibility = 'hidden'
      return
    }
    const inset = edge === 'none' ? 0 : paperLayout(source.canvas.width, source.canvas.height, edge).inset
    const width = fittedRect(canvas).width
    const diameter = brushSize * width * (source.canvas.width - 2 * inset) / (source.canvas.width ** 2)
    const bounds = canvas.getBoundingClientRect()
    ring.style.left = `${event.clientX - bounds.left}px`
    ring.style.top = `${event.clientY - bounds.top}px`
    ring.style.width = ring.style.height = `${diameter}px`
    ring.style.visibility = 'visible'
  }

  function startMark(event: CanvasPointerEvent<HTMLCanvasElement>) {
    if (!source || !tool || busy || exporting || event.button !== 0 || !event.isPrimary) return
    const point = imagePoint(event, source.canvas, tool === 'Outline' ? 'none' : edge)
    if (point.x < 0 || point.y < 0 || point.x > source.canvas.width || point.y > source.canvas.height) return
    if (tool === 'Outline') {
      setOutline((points) => [...points, point])
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    const current = makeMask(source.canvas)
    if (mask.current) {
      const ctx = context(current)
      ctx.clearRect(0, 0, current.width, current.height)
      ctx.drawImage(mask.current, 0, 0)
    }
    mask.current = current
    stroke.current = { tool, pointerId: event.pointerId, point }
    paintMask(current, tool, brushSize, point, point)
    setMaskRevision((revision) => revision + 1)
  }

  function moveMark(event: CanvasPointerEvent<HTMLCanvasElement>) {
    showBrush(event)
    const active = stroke.current
    if (!source || !active || active.pointerId !== event.pointerId || !mask.current) return
    if (!(event.buttons & 1)) {
      stopMark(event)
      return
    }
    const point = imagePoint(event, source.canvas, edge)
    paintMask(mask.current, active.tool, brushSize, active.point, point)
    active.point = point
    setMaskRevision((revision) => revision + 1)
  }

  function stopMark(event: CanvasPointerEvent<HTMLCanvasElement>) {
    if (stroke.current?.pointerId !== event.pointerId) return
    stroke.current = null
    finishEdit((value) => value + 1)
  }

  function openEdit(nextSource: Source, nextMask: HTMLCanvasElement | null, edit?: ProjectEdit) {
    chooseTool(null)
    mask.current = nextMask
    maskedPreview.current = null
    setMaskRevision(nextMask ? 1 : 0)
    const defaultBrush = Math.max(12, Math.round(Math.max(nextSource.canvas.width, nextSource.canvas.height) / 25))
    setBrushSize(Math.min(brushLimit(nextSource.canvas), edit?.brushSize ?? defaultBrush))
    setEdge(edit?.edge ?? 'none')
    setLook(edit?.look ?? 'original')
    setPrintSettings(edit?.printSettings ?? printDefaults)
    setGrain(edit?.grain ?? false)
    setSettings(edit?.settings ?? defaults)
    setAdjust(false)
    setZoom(100)
    setCrop(edit?.crop ?? originalCrop)
    setDraftCrop(undefined)
    sampleMask.current = null
    setTutorialStep(undefined)
    setTutorialComplete(false)
    setSource(nextSource)
    setPage('editor')
  }

  async function openSavedProject(project: Project) {
    const decoded = await decodeProject(project)
    openEdit(decoded.source, decoded.mask, project)
    setActiveProject(project)
    setMessage('')
    setError(false)
    setDialog(undefined)
  }

  async function saveCurrentProject(details: ProjectDetails, projectId?: string) {
    if (!source || !profile || saveLock.current) return
    saveLock.current = true
    setSaving(true)
    try {
      const thumbnail = document.createElement('canvas')
      render(thumbnail, applyMask(source.preview, mask.current), edge, settings, grain, source.canvas, { look, settings: printSettings })
      const edit = {
        crop, thumbnail: await canvasPng(cropImage(thumbnail, crop)),
        original: source.original, fileName: source.name, mask: mask.current ? await canvasPng(mask.current) : null,
        edge, look, grain, settings, printSettings, brushSize,
      }
      const project = await saveProject(profile.id, details, edit, projectId)
      setActiveProject(project)
      setDialog(undefined)
      setError(false)
      setMessage(projectId ? 'Project changes saved.' : 'Project saved in this browser.')
    } finally {
      saveLock.current = false
      setSaving(false)
    }
  }

  function saveChanges() {
    if (!openedProject) return
    void saveCurrentProject({ name: openedProject.name, collection: openedProject.collection }, openedProject.id).catch(() => {
      setError(true)
      setMessage('Could not save project changes. Try again.')
    })
  }

  async function restoreProject(backup: ProjectEdit & ProjectDetails) {
    if (!profile) return
    const decoded = await decodeProject(backup)
    const { name, collection, ...edit } = backup
    const thumbnail = document.createElement('canvas')
    render(thumbnail, applyMask(decoded.source.preview, decoded.mask), edit.edge, edit.settings, edit.grain,
      decoded.source.canvas, { look: edit.look, settings: edit.printSettings })
    const image = edit.crop ? cropImage(thumbnail, edit.crop) : thumbnail
    await saveProject(profile.id, { name, collection }, { ...edit, thumbnail: await canvasPng(image) })
  }

  async function importImage(file?: File) {
    if (!file) return
    setMaskWork(undefined)
    const id = ++request.current
    setBusy(true)
    setMessage('')
    setError(false)
    try {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
        throw new Error('Choose a PNG, JPEG, or WebP image.')
      }
      const canvas = await decodeImage(file)
      if (id !== request.current) return
      const mime = /\.png$/i.test(file.name) ? 'image/png' : /\.webp$/i.test(file.name) ? 'image/webp' : 'image/jpeg'
      const original = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ? file : file.slice(0, file.size, mime)
      const nextSource = makeSource(canvas, original, file.name)
      openEdit(nextSource, null)
      setActiveProject(undefined)
    } catch (failure) {
      if (id !== request.current) return
      setError(true)
      setMessage(failure instanceof Error && failure.message.startsWith('Choose')
        ? failure.message : 'This image could not be opened. Try another file.')
    } finally {
      if (id === request.current) setBusy(false)
    }
  }

  async function removeBackground() {
    if (!source || busy || exporting) return
    const id = ++request.current
    const started = Date.now()
    chooseTool(null)
    setBusy(true)
    setError(false)
    setMessage('')
    setMaskWork({ label: 'Preparing background removal', started })
    try {
      await afterPaint()
      if (id !== request.current) return
      const sample = sampleMask.current
      const nextMask = sample?.source === source ? sample.mask : await createAutomaticMask(source.canvas, (phase) => {
        if (id === request.current) {
          setMaskWork({ label: phase === 'loading' ? 'Loading background removal model' : 'Removing background', started })
          setMessage(phase === 'loading' ? 'Loading background removal model…' : 'Processing background removal…')
        }
      })
      if (id !== request.current) return
      mask.current = nextMask
      setMaskRevision((revision) => revision + 1)
      setMessage('Background removed. Use Keep or Erase to refine the edges.')
      if (tutorialStep === 0) advanceTutorial(0)
    } catch {
      if (id !== request.current) return
      setError(true)
      setMessage('Background removal failed. Check your connection and try again.')
    } finally {
      if (id === request.current) {
        setBusy(false)
        setMaskWork(undefined)
      }
    }
  }

  async function openExportReview() {
    if (!source || cropping || busy || exporting || !sessionReady) return
    const id = ++exportRequest.current
    setPreparedPng(undefined)
    setExportError('')
    setExportStarted(Date.now())
    setDialog('export')
    await afterPaint()
    if (id !== exportRequest.current) return
    try {
      const result = renderOutput(document.createElement('canvas'), applyMask(source.canvas, mask.current), source.canvas,
        edge, settings, grain, crop, { look, settings: printSettings })
      const blob = await canvasPng(result)
      if (id !== exportRequest.current) return
      const base = source.name.replace(/\.[^.]+$/, '') || 'image'
      const printSuffix = look === 'original' ? '' : `-${look}`
      const edgeSuffix = edge === 'cutout' ? '-paper-cutout' : edge === 'torn' ? '-torn-paper-edge' : ''
      const suffix = printSuffix + edgeSuffix || (grain ? '-paper-grain' : hasMask ? '-cutout' : '-original')
      setPreparedPng({ blob, name: base + suffix, width: result.width, height: result.height })
    } catch {
      if (id === exportRequest.current) setExportError('The PNG could not be prepared. Close this review and try again.')
    }
  }

  function closeExportReview() {
    exportRequest.current++
    setPreparedPng(undefined)
    setDialog(undefined)
  }

  async function downloadPreparedPng(name: string) {
    if (!preparedPng || exportLock.current) return
    exportLock.current = true
    setExporting(true)
    setExportError('')
    try {
      const session = hostedAuth ? hostedAuth.profile : await currentProfile()
      let limitReached = false
      if (!session) {
        const count = await claimGuestExport()
        setGuestCount(count ?? guestLimit)
        if (count === null) {
          closeExportReview()
          setDialog('limit')
          return
        }
        limitReached = count === guestLimit
      }
      const filename = name.trim().replace(/\.png$/i, '') || preparedPng.name
      downloadFile(preparedPng.blob, `${filename}.png`)
      closeExportReview()
      if (limitReached) setDialog('limit')
      setMessage('PNG download ready.')
      if (tutorialStep === 3) {
        rememberTutorial()
        setTutorialStep(undefined)
        setTutorialComplete(true)
      }
    } catch {
      setExportError('The PNG could not be downloaded. Try again.')
    } finally {
      exportLock.current = false
      setExporting(false)
    }
  }

  return (
    <div className="app" onPointerDownCapture={(event) => {
      if (!cropping && event.target instanceof HTMLInputElement && event.target.type === 'range') sliderPointer.current = true
    }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
      event.preventDefault()
      if (!exporting && !saving && !dialog) void importImage(event.dataTransfer.files[0])
    }}>
      <input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp" onChange={(event) => {
        void importImage(event.currentTarget.files?.[0])
        event.currentTarget.value = ''
      }} />
      <header className="top">
        <button className="brand brand-link" onClick={() => setPage('home')}><span className="brand-icon"><Scissors size={22} weight="bold" /></span><strong>Cutout Kit</strong></button>
        <div className="actions">
          {page === 'home' && <button className="secondary" onClick={() => setPage('editor')}>Open editor</button>}
          {profile ? <>
            {page !== 'dashboard' && <button className="secondary" disabled={busy || exporting || saving} onClick={() => page === 'editor' ? setDialog('library') : setPage('dashboard')}>Library</button>}
            {page === 'editor' && <button className="secondary" onClick={() => setPage('dashboard')}>Dashboard</button>}
            {page === 'editor' && <>
              {openedProject && <button className="secondary save-changes" disabled={!source || cropping || busy || exporting || saving} onClick={saveChanges}>{saving ? 'Saving…' : 'Save changes'}</button>}
              <button className="secondary" disabled={!source || cropping || busy || exporting || saving} onClick={() => setDialog('save')}>{openedProject ? 'Save a copy' : 'Save project'}</button>
            </>}
            <button className="secondary" disabled={busy || exporting} title={profile.email} onClick={() => {
              if (hostedAuth) {
                void hostedAuth.signOut().catch(() => {
                  setError(true)
                  setMessage('Could not sign out. Try again.')
                })
              } else {
                localStorage.removeItem(sessionKey)
              }
              setProfile(null)
              setActiveProject(undefined)
            }}>Sign out</button>
          </> : <>
            {sessionReady && <span className="guest-count">{Math.max(0, guestLimit - guestCount)} guest exports left</span>}
            <button className="secondary" disabled={!sessionReady || exporting} onClick={() => hostedAuth ? hostedAuth.signIn() : setDialog('auth')}>Sign in</button>
          </>}
          {page === 'editor' && <button className="secondary" disabled={busy || exporting || saving || cropping}
            onClick={() => void startTutorial(false)}>How to use</button>}
          {page === 'editor' && <><button className="secondary" disabled={exporting || saving} onClick={() => input.current?.click()}><UploadSimple size={17} /> Import image</button>
          <button className="primary" disabled={!source || cropping || busy || exporting || !sessionReady} data-guide="export" onClick={() => void openExportReview()}><DownloadSimple size={18} /> {exporting ? 'Preparing PNG…' : 'Download PNG'}</button></>}
        </div>
      </header>
      {page === 'home' && <main className="landing">
        <div className="landing-copy">
          <h1>Make the cut.<br />Make it yours.</h1>
          <p>Turn any photo into a paper cutout, a newsprint clipping, or a two-tone print. Export a transparent PNG for your next video.</p>
          <button className="primary" onClick={() => setPage('editor')}>Start editing <span aria-hidden="true">↗</span></button>
          <button className="secondary" disabled={busy} onClick={() => void startTutorial(true)}>{tutorialSeen ? 'Replay sample tutorial' : 'Try a sample'}</button>
          {supportLink && <a className="support-link" href={supportLink} target="_blank" rel="noopener noreferrer"><Coffee size={16} /> Buy me a coffee</a>}
        </div>
        <div className="landing-art" aria-hidden="true">
          <div className="landing-sheet landing-sheet-back" />
          <div className="landing-sheet landing-sheet-front"><span /><span /><span /></div>
        </div>
      </main>}
      {page === 'dashboard' && <main className="dashboard">
        <div className="dashboard-heading"><div><h1>Project library</h1><p>Saved in this browser</p></div>
          <button className="primary" onClick={() => setPage('editor')}>Back to editor</button></div>
        {profile ? <LibraryDialog inline owner={profile.id} close={() => setPage('editor')} open={openSavedProject} restore={restoreProject}
          detailsChanged={(id, details) => setActiveProject((project) => project?.id === id ? { ...project, ...details } : project)} /> :
          <p>Sign in to open your saved projects.</p>}
      </main>}
      {page === 'editor' && tutorialStep !== undefined && <section className="tutorial-bar" role="dialog" aria-label="Editor walkthrough">
        <div role="status"><span className="tutorial-count">Step {tutorialStep + 1} of {tutorialSteps.length}</span>
          <strong>{tutorialSteps[tutorialStep].title}</strong>
          <span>{tutorialSteps[tutorialStep].text}</span>
        </div>
        <div className="tutorial-actions">
          {tutorialStep === 2 && <button className="secondary" onClick={() => advanceTutorial(2)}>Continue to download</button>}
          <button className="secondary" onClick={() => {
            const selector = tutorialStep === 0 ? '[data-guide=background]' : tutorialStep === 1 ? '.quick-preset' : tutorialStep === 2 ? '.adjust-header button' : '[data-guide=export]'
            if (tutorialStep === 0 || tutorialStep === 2) setToolsOpen(true)
            if (tutorialStep === 1) setPresetsOpen(true)
            requestAnimationFrame(() => {
              const target = document.querySelector<HTMLElement>(selector)
              target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
              target?.focus({ preventScroll: true })
              if (target) setSpotlight((previous) => ({ target, step: tutorialStep, replay: (previous?.replay ?? 0) + 1 }))
            })
          }}>Show me where</button>
          <button className="secondary" onClick={() => { rememberTutorial(); setTutorialStep(undefined) }}>Skip tutorial</button>
        </div>
      </section>}
      {page === 'editor' && spotlight && spotlight.step === tutorialStep && !dialog &&
        <GuideSpotlight key={spotlight.replay} target={spotlight.target} />}
      {page === 'editor' && tutorialComplete && <section className="tutorial-bar" role="dialog" aria-label="Tutorial completed">
        <div role="status"><strong>Sample workflow complete</strong><span>You can now import your own image.</span></div>
        <button className="plain" onClick={() => setTutorialComplete(false)}>Dismiss</button>
      </section>}
      {page === 'editor' && <main data-tutorial-step={tutorialStep} className={`editor ${presetsOpen ? '' : 'presets-collapsed'} ${toolsOpen ? '' : 'tools-collapsed'}`}>
        <aside className="panel presets-panel" aria-label="Presets">
          <div className="editor-panel-heading">
            <button className="panel-collapse" title={presetsOpen ? 'Collapse presets' : 'Expand presets'}
              aria-label={presetsOpen ? 'Collapse presets' : 'Expand presets'} aria-expanded={presetsOpen}
              aria-controls="editor-presets" onClick={() => setPresetsOpen(!presetsOpen)}>
              {presetsOpen ? <CaretLeft /> : <CaretRight />}
            </button>
            {presetsOpen && <h2>Presets</h2>}
          </div>
          <div id="editor-presets" hidden={!presetsOpen}>
            {tutorialStep === 1 && <p className="guide-callout">Choose a preset</p>}
            <div className="preset-gallery">
              {quickPresets.map((preset) => <button className="quick-preset" key={preset.name}
                disabled={!source || cropping || busy || exporting}
                aria-pressed={look === preset.look && selectedEdge === preset.edge && grain === preset.grain &&
                  settings === defaults && printSettings === printDefaults}
                onClick={() => applyPreset(preset)}>
                <EffectSample style={preset.sample} />
                <span>{preset.name}</span>
              </button>)}
            </div>
            {!source && <p className="tool-help preset-help">Import an image to try a preset.</p>}
          </div>
        </aside>
        <section className="preview" aria-label="Image preview">
          <div className="toolbar">
            <span className="filename"><ImageSquare size={17} /> <span>{source?.name ?? 'Untitled image'}</span></span>
            {source && <div className="segmented zoom-controls" aria-label="Preview zoom">
              <button aria-label="Zoom out" disabled={zoom <= 100} onClick={() => setZoom(zoom - 25)}>−</button>
              <button title="Reset zoom" onClick={() => setZoom(100)}>{zoom}%</button>
              <button aria-label="Zoom in" disabled={zoom >= 300} onClick={() => setZoom(zoom + 25)}>+</button>
            </div>}
            <div className="segmented history-controls" aria-label="Edit history">
              <button title="Undo (Ctrl+Z)" disabled={cropping || busy || exporting || history.current.index === 0} onClick={() => travelHistory(-1)}>Undo</button>
              <button title="Redo (Ctrl+Shift+Z or Ctrl+Y)" disabled={cropping || busy || exporting || history.current.index >= history.current.items.length - 1} onClick={() => travelHistory(1)}>Redo</button>
            </div>
            <div className="segmented" aria-label="Preview mode">
              <button disabled={!source} aria-pressed={showOriginal || tool === 'Outline' || (!hasEffect && !hasMask)} onClick={() => {
                chooseTool(null)
                setShowOriginal(true)
              }}>Original</button>
              <button disabled={!hasEffect && !hasMask} aria-pressed={(hasEffect || hasMask) && !showOriginal && tool !== 'Outline'} onClick={() => chooseTool(null)}>
                {hasEffect ? 'Effect' : 'Cutout'}
              </button>
            </div>
          </div>
          <div ref={stage} className={`stage ${background.toLowerCase()} ${source ? 'zoom-stage' : ''} ${panning ? 'panning' : zoom > 100 && (panReady || (!tool && !cropping)) ? 'can-pan' : ''}`}
            onPointerDownCapture={startPan} onPointerMoveCapture={movePan}
            onPointerUpCapture={stopPan} onPointerCancelCapture={stopPan} onLostPointerCapture={stopPan}>
            {source ? <div className="zoom-surface" style={{ width: `${zoom}%`, height: `${zoom}%` }}><div className="crop-image-layer" style={{
                clipPath: cropping ? `inset(max(0px, calc((100cqh - 100cqw * ${source.canvas.height / source.canvas.width}) / 2)) max(0px, calc((100cqw - 100cqh * ${source.canvas.width / source.canvas.height}) / 2)))` : undefined,
              }}><canvas ref={preview} tabIndex={tool === 'Outline' ? 0 : undefined} role="img"
              style={{ width: '100%', height: '100%', maxWidth: 'none', maxHeight: 'none',
                translate: [offset.x, offset.y].map((value) => `calc(${Math.sign(value)} * min(${Math.abs(value) * 100 / source.canvas.width}cqw, ${Math.abs(value) * 100 / source.canvas.height}cqh))`).join(' ') }}
              className={tool ? 'mask-canvas' : undefined}
              aria-label={tool === 'Outline' ? 'Image outline editor' : showOriginal ? 'Original image preview' :
                look !== 'original' ? printLabels[look] + ' preview' : hasEdge ? edgeLabels[edge] + ' preview' :
                hasMask ? 'Masked image preview' : grain ? 'Paper Grain preview' : 'Original image preview'}
              onPointerDown={startMark} onPointerMove={moveMark}
              onPointerEnter={showBrush} onPointerLeave={() => { if (brushOutline.current) brushOutline.current.style.visibility = 'hidden' }} onPointerUp={stopMark}
              onPointerCancel={stopMark} onLostPointerCapture={(event) => {
                if (!event.buttons) stopMark(event)
              }}
              onKeyDown={(event) => {
                if (tool !== 'Outline') return
                if (event.key === 'Enter') applyOutline()
                if (event.key === 'Escape') chooseTool(null)
              }} /></div>
              {(tool === 'Keep' || tool === 'Erase') && <span ref={brushOutline} className="brush-outline" aria-hidden="true" />}
              {draftCrop && <CropFrame width={source.canvas.width} height={source.canvas.height} crop={draftCrop} change={setDraftCrop} />}
              </div> :
              <div className="empty">
                <div className="empty-icon"><ImageSquare size={40} weight="thin" /></div>
                <h2>{busy ? 'Opening image…' : 'Drop an image here'}</h2>
                <p>PNG, JPEG, or WebP</p>
                <button className="secondary" onClick={() => input.current?.click()}>Browse files</button>
              </div>}
          </div>
          <div className="preview-footer">
            {(maskWork ?? previewWork) && <WorkStatus {...(maskWork ?? previewWork)!} />}
            <span className="dimensions">{outputFrame ? `${Math.round(outputFrame.width)} × ${Math.round(outputFrame.height)} px` : 'No image loaded'}</span>
            <div className="backgrounds" aria-label="Preview background">
              <span>Background</span>
              {(['Checkerboard', 'Light', 'Dark'] as const).map((value) =>
                <button key={value} aria-label={value} title={value} aria-pressed={background === value} onClick={() => setBackground(value)}>
                  <span className={value.toLowerCase()} />
                </button>)}
            </div>
            {pendingEdge && !cropping && <div className="preset-pending" role="status">
              <span>Remove the background to add {edgeLabels[pendingEdge]}.</span>
              <button className="secondary" disabled={busy || exporting} onClick={() => void removeBackground()}>Remove Background</button>
            </div>}
          </div>
        </section>
        <aside id="editor-tools" className="panel" aria-label="Effects and adjustments" tabIndex={toolsOpen ? 0 : -1}>
          <div className="editor-panel-heading">
            {toolsOpen && <h2>Tools</h2>}
            <button className="panel-collapse" title={toolsOpen ? 'Collapse tools' : 'Expand tools'}
              aria-label={toolsOpen ? 'Collapse tools' : 'Expand tools'} aria-expanded={toolsOpen}
              aria-controls="editor-tools-content" onClick={() => setToolsOpen(!toolsOpen)}>
              {toolsOpen ? <CaretRight /> : <CaretLeft />}
            </button>
          </div>
          <div id="editor-tools-content" hidden={!toolsOpen}>
          <section className="mask-panel crop-panel">
            {!draftCrop ? <button className="secondary" disabled={!source || busy || exporting} onClick={() => {
              chooseTool(null)
              setDraftCrop(crop)
            }}><CropIcon size={16} aria-hidden="true" /> Crop</button> : <>
              <h2>Crop</h2>
              <label>Aspect ratio
                <select value={draftCrop.ratio} onChange={(event) => setDraftCrop({ ...originalCrop, ratio: event.currentTarget.value as CropRatio })}>
                  {Object.keys(cropRatios).map((ratio) => <option key={ratio}>{ratio}</option>)}
                </select>
              </label>
              {source && draftCrop.ratio !== 'Original' && <details className="crop-advanced">
                <summary>Advanced</summary>
                <div className="controls crop-controls">
                  {(['x', 'y'] as const).map((axis) => <label key={axis}><span>{axis === 'x' ? 'Horizontal image position' : 'Vertical image position'}</span>
                    <input type="range" min="-100" max="100" step="any"
                      value={axis === 'x' ? draftCrop.imageX ?? 0 : draftCrop.imageY ?? 0}
                      onChange={(event) => {
                        const w = source.canvas.width, h = source.canvas.height
                        const current = imageOffset(w, h, draftCrop)
                        const next = event.currentTarget.valueAsNumber / 100
                        setDraftCrop(repositionImage(w, h, draftCrop, axis === 'x' ? w * next - current.x : 0, axis === 'y' ? h * next - current.y : 0))
                      }} />
                  </label>)}
                </div>
              </details>}
              <div className="crop-actions">
                <button className="primary" onClick={() => { setCrop(draftCrop); setDraftCrop(undefined); setZoom(100) }}>Done</button>
                <button className="secondary" onClick={() => setDraftCrop(undefined)}>Cancel</button>
                <button className="plain" onClick={() => setDraftCrop(originalCrop)}>Reset crop</button>
              </div>
            </>}
          </section>
          {!cropping && <>
          <section className="mask-panel" aria-label="Background removal">
            <h2><Scissors size={19} /> Background removal</h2>
            {tutorialStep === 0 && <p className="guide-callout">Start here</p>}
            <button data-guide="background" className="primary" disabled={!source || busy || exporting} onClick={() => void removeBackground()}>
              <Scissors size={16} aria-hidden="true" /> {maskWork ? 'Working…' : 'Remove Background'}
            </button>
            <div className="mask-tools" style={{ marginTop: 8 }}>
              {(['Outline', 'Keep', 'Erase'] as const).map((value) => {
                const Icon = maskIcons[value]
                return <button key={value} aria-pressed={tool === value} disabled={!source || busy || exporting || (value === 'Keep' && !hasMask)}
                  onClick={() => chooseTool(tool === value ? null : value)}><Icon size={15} aria-hidden="true" />{value}</button>
              })}
            </div>
            {tool === 'Outline' && <>
              <p className="tool-help">Click around the area you want to keep, then apply the outline.</p>
              <div className="mask-actions">
                <button disabled={outline.length < 3 || busy || exporting} onClick={applyOutline}>Apply outline</button>
                <button disabled={!outline.length} onClick={() => setOutline((points) => points.slice(0, -1))}>Undo point</button>
              </div>
            </>}
            {(tool === 'Keep' || tool === 'Erase') && <div className="controls mask-controls">
              <NumericSlider label="Brush size" value={brushSize} min={2} max={maxBrushSize} unit="px" change={setBrushSize} />
            </div>}
            {hasMask && tool !== 'Outline' && <button className="clear-mask" disabled={busy || exporting} onClick={() => {
              chooseTool(null)
              if (!source?.transparent) setEdge('none')
              mask.current = null
              maskedPreview.current = null
              setMaskRevision(0)
            }}>Reset mask</button>}
          </section>
          <section className="effect-group" aria-labelledby="print-look">
            <h2 id="print-look"><Stack size={19} /> Print Look</h2>
            <div className="effect-options" role="group" aria-labelledby="print-look">
              {printChoices.map((choice) => (
                <button key={choice} aria-pressed={look === choice} disabled={!source || busy || tool === 'Outline'} onClick={() => {
                  setLook(choice)
                  setShowOriginal(false)
                }}><EffectSample style={printSamples[choice]} /><span>{printLabels[choice]}</span></button>
              ))}
            </div>
          </section>
          <section className="effect-group" aria-labelledby="edge-treatment">
            <h2 id="edge-treatment">Edge Treatment</h2>
            <div className="effect-options" role="group" aria-labelledby="edge-treatment" aria-describedby={source && !canUseEdge ? 'edge-help' : undefined}>
              {(['none', 'cutout', 'torn'] as const).map((choice) => (
                <button key={choice} aria-pressed={edge === choice} disabled={!canUseEdge || busy || tool === 'Outline'} onClick={() => {
                  stroke.current = null
                  setEdge(choice)
                  setShowOriginal(false)
                }}><EffectSample style={edgeSamples[choice]} /><span>{edgeLabels[choice]}</span></button>
              ))}
            </div>
            {source && !canUseEdge && <p className="tool-help" id="edge-help">Use Remove Background or apply a mask to enable paper edges.</p>}
          </section>
          <section className="effect-group" aria-labelledby="paper-grain">
            <h2 id="paper-grain">Paper Grain</h2>
            <label className="grain-toggle">
              <input type="checkbox" disabled={!source || busy || tool === 'Outline'} checked={grain} onChange={(event) => {
                setGrain(event.currentTarget.checked)
                setShowOriginal(false)
              }} />
              <EffectSample style="grain" /><span>Add grain</span>
            </label>
          </section>
          {tutorialStep === 2 && <p className="guide-callout">Open Adjust to fine-tune</p>}
          <div className="adjust-header">
            <button className="plain" disabled={!hasEffect} aria-expanded={adjust && hasEffect} aria-controls={adjust && hasEffect ? 'adjustments' : undefined} onClick={() => setAdjust(!adjust)}>
              <SlidersHorizontal size={15} aria-hidden="true" /> Adjust <span aria-hidden="true">{adjust && hasEffect ? '−' : '+'}</span>
            </button>
            {hasEffect && adjust && <button className="reset" title="Reset adjustments" aria-label="Reset adjustments" onClick={() => {
              setSettings(defaults)
              setPrintSettings(printDefaults)
              setShowOriginal(false)
            }}><ArrowCounterClockwise size={16} /></button>}
          </div>
          {hasEffect && adjust && <div id="adjustments" className="controls">
            {look === 'risograph' && <label>
              <span>Palette</span>
              <select value={printSettings.palette} onChange={(event) => {
                setPrintSettings({ ...printSettings, palette: event.currentTarget.value as Palette })
                if (tutorialStep === 2) advanceTutorial(2)
                setShowOriginal(false)
              }}>
                {paletteKeys.map((palette) => <option key={palette} value={palette}>{paletteLabels[palette]}</option>)}
              </select>
            </label>}
            {printControls[look].map(([key, label]) => <NumericSlider key={key} label={label} value={printSettings[key]} change={(value) => {
                setPrintSettings({ ...printSettings, [key]: value })
                setShowOriginal(false)
                if (tutorialStep === 2) advanceTutorial(2)
              }} />)}
            {controls.filter(([key]) => key === 'texture' ? grain : key === 'roughness' ? edge === 'torn' : hasEdge).map(([key, label]) => <NumericSlider key={key} label={label} value={settings[key]} change={(value) => {
                setSettings({ ...settings, [key]: value })
                setShowOriginal(false)
                if (tutorialStep === 2) advanceTutorial(2)
              }} />)}
          </div>}
          </>}
          <p className={error ? 'status error' : 'status'} role={error ? 'alert' : 'status'}>{message || (busy ? 'Opening image…' : '')}</p>
          </div>
        </aside>
      </main>}
      {dialog === 'export' && <ExportReview prepared={preparedPng} started={exportStarted} error={exportError}
        downloading={exporting} supportLink={supportLink} close={closeExportReview} download={(name) => void downloadPreparedPng(name)} />}
      {dialog === 'limit' && hostedAuth && !profile && <dialog className="library-dialog" open aria-label="Guest export limit">
        <header><h2>Guest export limit reached</h2><button onClick={() => setDialog(undefined)}>Close</button></header>
        <p>Sign in to keep editing this image and download it.</p>
        <button className="primary" onClick={() => { setDialog(undefined); hostedAuth.signIn() }}>Sign in</button>
      </dialog>}
      {!hostedAuth && (dialog === 'auth' || dialog === 'limit') && <AuthDialog limited={dialog === 'limit'} close={() => setDialog(undefined)} complete={(account) => {
        setProfile(account)
        setDialog(undefined)
      }} />}
      {dialog === 'library' && profile && <LibraryDialog dashboard={() => { setDialog(undefined); setPage('dashboard') }} owner={profile.id} close={() => setDialog(undefined)} open={openSavedProject} restore={restoreProject}
        detailsChanged={(id, details) => setActiveProject((project) => project?.id === id ? { ...project, ...details } : project)} />}
      {dialog === 'save' && profile && source && <SaveDialog owner={profile.id} copy={Boolean(openedProject)} close={() => setDialog(undefined)} save={saveCurrentProject}
        details={openedProject ? { name: `${openedProject.name.slice(0, 115)} copy`, collection: openedProject.collection } : { name: source.name.replace(/\.[^.]+$/, '').slice(0, 120), collection: '' }} />}
    </div>
  )
}

function HostedApp() {
  const clerk = useClerk()
  const { isLoaded, user } = useUser()
  return <App hostedAuth={{
    ready: isLoaded,
    profile: user ? { id: user.id, email: user.primaryEmailAddress?.emailAddress ?? '' } : null,
    signIn: () => clerk.openSignIn(),
    signOut: () => clerk.signOut(),
  }} />
}

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim()
createRoot(document.getElementById('root')!).render(publishableKey
  ? <ClerkProvider publishableKey={publishableKey}><HostedApp /></ClerkProvider>
  : <App />,
)

