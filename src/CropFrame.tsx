import { useEffect, useId, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { cropRect, imageOffset, repositionImage, resizeCrop, type Crop } from './crop'

const handles = [
  ['left', -1, 0], ['right', 1, 0], ['top', 0, -1], ['bottom', 0, 1],
  ['top left', -1, -1], ['top right', 1, -1],
  ['bottom left', -1, 1], ['bottom right', 1, 1],
] as const

export function CropFrame({ width, height, crop, change }: {
  width: number; height: number; crop: Crop; change: (crop: Crop) => void
}) {
  const shadeClip = useId()
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<AbortController | null>(null)
  useEffect(() => () => drag.current?.abort(), [])
  const frame = cropRect(width, height, crop)
  const { x, y } = frame
  const offset = imageOffset(width, height, crop)
  const bracket = Math.min(frame.width, frame.height, Math.max(width, height) / 20) / 3

  function point(clientX: number, clientY: number) {
    const matrix = svg.current?.getScreenCTM()
    return matrix ? new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse()) : null
  }

  function begin(event: ReactPointerEvent<SVGElement>, update: (dx: number, dy: number) => void) {
    if (event.button !== 0 || !event.isPrimary) return
    const start = point(event.clientX, event.clientY)
    if (!start) return
    event.preventDefault()
    drag.current?.abort()
    const controller = new AbortController()
    drag.current = controller
    const options = { signal: controller.signal }
    const { pointerId } = event
    window.addEventListener('pointermove', (next) => {
      if (next.pointerId !== pointerId) return
      const current = point(next.clientX, next.clientY)
      if (current) update(current.x - start.x, current.y - start.y)
    }, options)
    const end = (next: PointerEvent) => {
      if (next.pointerId === pointerId) controller.abort()
    }
    window.addEventListener('pointerup', end, options)
    window.addEventListener('pointercancel', end, options)
    window.addEventListener('blur', () => controller.abort(), options)
  }

  return <svg ref={svg} className="crop-frame" viewBox={`0 0 ${width} ${height}`} aria-label="Image crop frame">
    <defs><clipPath id={shadeClip}><rect x={offset.x} y={offset.y} width={width} height={height} /></clipPath></defs>
    <path className="crop-shade" clipPath={`url(#${shadeClip})`} fillRule="evenodd" d={`M0 0H${width}V${height}H0Z M${x} ${y}H${x + frame.width}V${y + frame.height}H${x}Z`} />
    <rect className="crop-border" x={x} y={y} width={frame.width} height={frame.height} vectorEffect="non-scaling-stroke" />
    {crop.ratio !== 'Original' && <rect className="crop-reposition" x={x} y={y} width={frame.width} height={frame.height}
      aria-label="Reposition image" onPointerDown={(event) => begin(event, (dx, dy) => change(repositionImage(width, height, crop, dx, dy)))} />}
    {crop.ratio !== 'Original' && <g className="crop-grid" aria-hidden="true">
      {[1, 2].map((step) => {
        const gx = x + frame.width * step / 3
        const gy = y + frame.height * step / 3
        return <path key={step} d={`M${gx} ${y}v${frame.height} M${x} ${gy}h${frame.width}`} vectorEffect="non-scaling-stroke" />
      })}
    </g>}
    {handles.map(([label, horizontal, vertical]) => {
      const cx = x + frame.width * (horizontal + 1) / 2
      const cy = y + frame.height * (vertical + 1) / 2
      const corner = horizontal !== 0 && vertical !== 0
      return <g key={label}>
      {corner && <path className="crop-corner-mark" aria-hidden="true" vectorEffect="non-scaling-stroke"
        d={`M${cx - horizontal * bracket} ${cy}H${cx}V${cy - vertical * bracket}`} />}
      <circle className={corner ? 'crop-handle corner-handle' : 'crop-handle'}
        cx={cx} cy={cy}
        r={Math.max(width, height) / (horizontal && vertical ? 107 : 140)}
        vectorEffect="non-scaling-stroke" role="button" tabIndex={0} aria-label={'Resize crop ' + label}
        style={{ cursor: !horizontal ? 'ns-resize' : !vertical ? 'ew-resize' : horizontal === vertical ? 'nwse-resize' : 'nesw-resize' }}
        onPointerDown={(event) => begin(event, (dx, dy) => change(resizeCrop(width, height, crop, horizontal, vertical, dx, dy)))}
        onKeyDown={(event) => {
          const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
          const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
          if (!dx && !dy) return
          event.preventDefault()
          const step = event.shiftKey ? 10 : 1
          change(resizeCrop(width, height, crop, horizontal, vertical, dx * step, dy * step))
        }} />
      </g>
    })}
  </svg>
}
