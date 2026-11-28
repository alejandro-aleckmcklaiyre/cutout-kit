import { context } from './paper'

export const cropRatios = { Original: 0, Custom: 0, '1:1': 1, '16:9': 16 / 9, '9:16': 9 / 16, '4:3': 4 / 3, '4:5': 4 / 5 }
export type CropRatio = keyof typeof cropRatios
export type Crop = { ratio: CropRatio; x: number; y: number; width?: number; height?: number; imageX?: number; imageY?: number }
type Axis = -1 | 0 | 1

const clamp = (n: number, lower: number, upper: number) => Math.min(upper, Math.max(lower, n))

export function cropRect(width: number, height: number, crop: Crop) {
  const ratio = cropRatios[crop.ratio]
  if (crop.ratio === 'Original') return { x: 0, y: 0, width, height }
  const w = Math.min(width, ratio
    ? Math.min(height * ratio, width * (crop.width ?? 100) / 100)
    : width * (crop.width ?? 80) / 100)
  const h = ratio ? w / ratio : height * (crop.height ?? 80) / 100
  return { x: (width - w) * crop.x / 100, y: (height - h) * crop.y / 100, width: w, height: h }
}

export function imageOffset(width: number, height: number, crop: Crop) {
  const frame = cropRect(width, height, crop)
  return {
    x: clamp(width * (crop.imageX ?? 0) / 100, frame.x + frame.width - width, frame.x),
    y: clamp(height * (crop.imageY ?? 0) / 100, frame.y + frame.height - height, frame.y),
  }
}

export function repositionImage(width: number, height: number, crop: Crop, dx: number, dy: number) {
  const { x, y } = imageOffset(width, height, crop)
  const next = imageOffset(width, height, { ...crop, imageX: (x + dx) * 100 / width, imageY: (y + dy) * 100 / height })
  return { ...crop, imageX: next.x * 100 / width, imageY: next.y * 100 / height }
}

export function resizeCrop(width: number, height: number, crop: Crop, horizontal: Axis, vertical: Axis, dx: number, dy: number) {
  const frame = cropRect(width, height, crop)
  const image = imageOffset(width, height, crop)
  const left = Math.max(0, image.x)
  const top = Math.max(0, image.y)
  const right = Math.min(width, image.x + width)
  const bottom = Math.min(height, image.y + height)
  const anchorX = frame.x + frame.width * (1 - horizontal) / 2
  const anchorY = frame.y + frame.height * (1 - vertical) / 2
  const maxW = horizontal < 0 ? anchorX - left : horizontal > 0 ? right - anchorX : 2 * Math.min(anchorX - left, right - anchorX)
  const maxH = vertical < 0 ? anchorY - top : vertical > 0 ? bottom - anchorY : 2 * Math.min(anchorY - top, bottom - anchorY)
  const ratio = cropRatios[crop.ratio]
  let w = horizontal ? clamp(frame.width + horizontal * dx, Math.min(frame.width, width / 10), Math.max(frame.width, maxW)) : frame.width
  let h = vertical ? clamp(frame.height + vertical * dy, Math.min(frame.height, height / 10), Math.max(frame.height, maxH)) : frame.height

  if (ratio) {
    let desired = horizontal ? frame.width + horizontal * dx : (frame.height + vertical * dy) * ratio
    if (horizontal && vertical) {
      // Project corner movement onto the locked diagonal.
      const inverse = 1 / ratio
      desired = frame.width + (horizontal * dx + vertical * dy * inverse) / (1 + inverse * inverse)
    }
    const limit = Math.min(maxW, maxH * ratio)
    w = clamp(desired, Math.min(frame.width, Math.max(1, ratio), limit), limit)
    h = w / ratio
  }
  const x = clamp(anchorX - w * (1 - horizontal) / 2, left, Math.max(left, right - w))
  const y = clamp(anchorY - h * (1 - vertical) / 2, top, Math.max(top, bottom - h))
  return {
    ...crop, ratio: crop.ratio === 'Original' ? 'Custom' as const : crop.ratio,
    width: Math.min(100, w * 100 / width), height: Math.min(100, h * 100 / height),
    x: width - w < 1e-7 ? 50 : clamp(x * 100 / (width - w), 0, 100),
    y: height - h < 1e-7 ? 50 : clamp(y * 100 / (height - h), 0, 100),
    imageX: image.x * 100 / width, imageY: image.y * 100 / height,
  }
}

export function cropImage(canvas: HTMLCanvasElement, crop: Crop) {
  if (crop.ratio === 'Original') return canvas
  const frame = cropRect(canvas.width, canvas.height, crop)
  const offset = imageOffset(canvas.width, canvas.height, crop)
  const result = document.createElement('canvas')
  result.width = Math.max(1, Math.round(frame.width))
  result.height = Math.max(1, Math.round(frame.height))
  context(result).drawImage(canvas, frame.x - offset.x, frame.y - offset.y, frame.width, frame.height, 0, 0, result.width, result.height)
  return result
}

export function readCrop(value: unknown): Crop | undefined {
  if (value === undefined) return undefined
  if (value && typeof value === 'object' && 'ratio' in value && 'x' in value && 'y' in value) {
    const { ratio, x, y } = value
    const field = (key: 'width' | 'height' | 'imageX' | 'imageY') => (value as Record<string, unknown>)[key]
    const between = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && n >= lo && n <= hi
    const w = field('width'), h = field('height'), imageX = field('imageX'), imageY = field('imageY')
    if (typeof ratio === 'string' && Object.hasOwn(cropRatios, ratio) && between(x, 0, 100) && between(y, 0, 100) &&
        (w === undefined || between(w, Number.MIN_VALUE, 100)) && (h === undefined || between(h, Number.MIN_VALUE, 100)) &&
        (imageX === undefined || between(imageX, -100, 100)) && (imageY === undefined || between(imageY, -100, 100))) {
      return { ratio: ratio as CropRatio, x, y, width: w, height: h, imageX, imageY }
    }
  }
  throw new Error('Invalid crop settings.')
}
