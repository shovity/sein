// Wallpaper images are stored already cropped and compressed to the size of a maximized window, so that the browser
// decodes a small image at boot instead of the original multi-megapixel file.

// The maximized-window size in the screen's native pixels, in its own orientation. Zero where the screen is unknown.
// devicePixelRatio is the screen's scale times the page zoom, so `zoom` (see pageZoom) is divided out. The ratio is
// floored at 1, so the stored image is never smaller than the window in CSS pixels.
export const targetSize = (zoom) => {
  const ratio = Math.max(1, (window.devicePixelRatio || 1) / zoom)

  return {
    w: Math.round(window.screen.availWidth * ratio),
    h: Math.round(window.screen.availHeight * ratio),
  }
}

// Chrome's zoom levels: outerWidth / innerWidth is read as one of them, or not at all.
const ZOOM_LEVELS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]
// outerWidth also counts the window's frame: a few percent at most above the zoom level.
const FRAME_SLACK = 1.04

// From the window size, when chrome.tabs cannot tell: outerWidth is in screen pixels, innerWidth in CSS pixels. Any
// other ratio (a docked DevTools or side panel narrows innerWidth) is not trusted: null.
const zoomFromWindow = () => {
  const ratio = window.outerWidth / window.innerWidth

  if (!Number.isFinite(ratio) || ratio <= 0) {
    return null
  }

  return ZOOM_LEVELS.find((level) => ratio >= level - 0.005 && ratio <= level * FRAME_SLACK) ?? null
}

// The zoom factor of this page, or null when it cannot be known (then nothing is converted: a wrong zoom would store
// the image too small for good). Asked once, before a conversion: never on the way to the first paint.
export const pageZoom = async () => {
  try {
    if (chrome.tabs?.getZoom && chrome.tabs.getCurrent) {
      const tab = await chrome.tabs.getCurrent()
      const zoom = tab?.id === undefined ? undefined : await chrome.tabs.getZoom(tab.id)

      if (Number.isFinite(zoom) && zoom > 0) {
        return zoom
      }
    }
  } catch {
    // Fall back on the window size.
  }

  return zoomFromWindow()
}

export const isValidSize = ({ w, h }) => Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0

// Blobs are decoded with createImageBitmap: without it (or without a screen size) images are left as they are.
export const canFitBlob = (size) => isValidSize(size) && typeof createImageBitmap === 'function'

// The metadata value of an image fitted to `size`. Other values of `fit` are markers, never a size: FIT_KEPT and
// FIT_FAILED.
export const fitKey = ({ w, h }) => `${w}x${h}`

// The original image is kept as it is: it already fits, gains nothing from a conversion, or must not be converted
// (animated or vector).
export const FIT_KEPT = 'kept'
// The conversion failed (the image could not be decoded or encoded): the original image is kept.
export const FIT_FAILED = 'failed'

const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length))
const bytesAt = async (blob, at, length) => new Uint8Array(await blob.slice(at, at + length).arrayBuffer())

// Chunks of a container read one header at a time, so a large chunk before the one looked for is never read whole.
// `header(bytes)` gives { type, size } (the whole chunk, header included) of the 8 bytes at a chunk's start;
// `stop(type)` answers true, false, or undefined to go on.
const MAX_CHUNKS = 64

const scanChunks = async (blob, at, header, stop) => {
  for (let i = 0; i < MAX_CHUNKS && at + 8 <= blob.size; i++) {
    const { type, size } = header(await bytesAt(blob, at, 8))
    const answer = stop(type)

    if (answer !== undefined) {
      return answer
    }

    at += size
  }

  return false
}

// WebP: RIFF chunks with little endian sizes, padded to even. Animated when the VP8X header sets the animation flag,
// or an ANIM chunk is there.
const isAnimatedWebp = async (blob) => {
  const head = await bytesAt(blob, 0, 21)

  if (ascii(head, 0, 4) !== 'RIFF' || ascii(head, 8, 4) !== 'WEBP') {
    return false
  }

  if (ascii(head, 12, 4) === 'VP8X' && head[20] & 0x02) {
    return true
  }

  return scanChunks(
    blob,
    12,
    (bytes) => {
      const size = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0
      return { type: ascii(bytes, 0, 4), size: 8 + size + (size % 2) }
    },
    (type) => (type === 'ANIM' ? true : undefined),
  )
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

// APNG: an acTL chunk before the first IDAT. Chunks: big endian length, type, data, CRC.
const isApng = async (blob) => {
  const signature = await bytesAt(blob, 0, 8)

  if (!PNG_SIGNATURE.every((byte, i) => signature[i] === byte)) {
    return false
  }

  return scanChunks(
    blob,
    8,
    (bytes) => ({
      type: ascii(bytes, 4, 4),
      size: 12 + (((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0),
    }),
    (type) => (type === 'acTL' ? true : type === 'IDAT' || type === 'IEND' ? false : undefined),
  )
}

const isGif = async (blob) => ascii(await bytesAt(blob, 0, 4), 0, 4) === 'GIF8'

// AVIF (an ISO BMFF `ftyp` box with an avif or avis brand): always kept, still or sequence.
const isAvif = async (blob) => {
  const head = await bytesAt(blob, 4, 8)
  return ascii(head, 0, 4) === 'ftyp' && ['avif', 'avis'].includes(ascii(head, 4, 4))
}

// Images a conversion would spoil: animated ones (GIF, animated WebP, APNG; AVIF, which may be a sequence) lose their
// animation, vector ones (SVG) their sharpness. The bytes are read, not only the type: a file's type comes from its
// name. Bytes that cannot be read count as a reason to keep: nothing is converted that was not looked at.
export const keepsOriginal = async (blob) => {
  if (['image/gif', 'image/svg+xml', 'image/avif'].includes(blob.type)) {
    return true
  }

  try {
    return (await isGif(blob)) || (await isAvif(blob)) || (await isAnimatedWebp(blob)) || (await isApng(blob))
  } catch {
    return true
  }
}

const toBlob = (canvas) =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Cannot encode the image'))), 'image/webp', 0.85),
  )

// Center-crop `source` (a Blob or a <video>) to the aspect ratio of `w x h` (what `background-size: cover` shows),
// scale the crop down to at most `w x h` (never up), and encode it as WebP. A Blob that already fits within `w x h`,
// or whose WebP is not smaller, is returned as it is (the caller compares the result with `source`).
const fitImage = async (source, { w, h }) => {
  const isBlob = typeof source.videoWidth !== 'number'
  const bitmap = isBlob ? await createImageBitmap(source) : null

  try {
    const width = isBlob ? bitmap.width : source.videoWidth
    const height = isBlob ? bitmap.height : source.videoHeight

    if (isBlob && width <= w && height <= h) {
      return source
    }

    const ratio = w / h
    const cropW = width / height > ratio ? height * ratio : width
    const cropH = width / height > ratio ? height : width / ratio
    const scale = Math.min(1, w / cropW, h / cropH)
    const canvas = document.createElement('canvas')

    canvas.width = Math.max(1, Math.round(cropW * scale))
    canvas.height = Math.max(1, Math.round(cropH * scale))

    canvas
      .getContext('2d')
      .drawImage(
        bitmap || source,
        (width - cropW) / 2,
        (height - cropH) / 2,
        cropW,
        cropH,
        0,
        0,
        canvas.width,
        canvas.height,
      )

    const blob = await toBlob(canvas)
    return isBlob && blob.size >= source.size ? source : blob
  } finally {
    bitmap?.close?.()
  }
}

export default fitImage
