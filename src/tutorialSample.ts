import { context } from './paper'

const width = 720
const height = 720
const silhouette = 'M99 720Q104 590 184 550L259 510 278 455Q228 420 225 339L213 278Q205 183 279 134Q346 94 425 121Q508 153 518 241L523 327Q526 415 466 465L480 510 555 550Q635 586 641 720Z'

export function tutorialSample() {
  const image = document.createElement('canvas')
  image.width = width
  image.height = height
  const ctx = context(image)
  const background = ctx.createLinearGradient(60, 0, 680, 720)
  background.addColorStop(0, '#f1c662')
  background.addColorStop(1, '#cf7757')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#ffe3a280'
  ctx.beginPath()
  ctx.arc(548, 180, 136, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#9c584a45'
  for (let x = -200; x < 840; x += 54) {
    ctx.fill(new Path2D(`M${x} 720h22l292-296h-22Z`))
  }

  const subject = new Path2D(silhouette)
  ctx.fillStyle = '#233b42'
  ctx.fill(subject)
  ctx.save()
  ctx.clip(subject)
  ctx.fillStyle = '#507e75'
  ctx.fill(new Path2D('M94 720L189 550 269 512 360 595 476 506 556 551 658 720Z'))
  ctx.fillStyle = '#c37a50'
  ctx.fill(new Path2D('M281 423L465 422 478 510Q399 602 358 577Q297 545 259 510Z'))
  const skin = ctx.createLinearGradient(240, 220, 490, 470)
  skin.addColorStop(0, '#ffd29b')
  skin.addColorStop(1, '#c77955')
  ctx.fillStyle = skin
  ctx.fill(new Path2D('M255 250Q300 178 395 177Q464 180 496 243L495 350Q481 462 392 478Q304 491 255 394Q233 344 255 250Z'))
  ctx.fillStyle = '#3b292b'
  ctx.fill(new Path2D('M216 324L205 267 251 157 352 110 456 121 514 182 530 302 492 282Q467 226 433 218Q349 252 274 229L253 335Z'))
  ctx.strokeStyle = '#442c2c'
  ctx.lineWidth = 8
  ctx.lineCap = 'round'
  ctx.stroke(new Path2D('M285 306Q308 291 333 302M405 300Q432 287 453 303M340 397Q377 420 416 391'))
  ctx.strokeStyle = '#a45a45'
  ctx.lineWidth = 5
  ctx.stroke(new Path2D('M376 310L363 358 384 363'))
  ctx.restore()

  const mask = document.createElement('canvas')
  mask.width = width
  mask.height = height
  context(mask).fill(subject)
  return { image, mask }
}
