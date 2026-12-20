// Wallpaper images are stored already cropped and compressed to the size of a maximized window, so that the browser
// decodes a small image at boot instead of the original multi-megapixel file.

// The maximized-window size in device pixels, in the screen's own orientation. Zero where the screen is unknown. The
// ratio is floored at 1: a page zoomed out (a ratio below 1) must not shrink the stored image for good.
export const targetSize = () => {
  const ratio = Math.max(1, window.devicePixelRatio || 1)

  return {
    w: Math.round(window.screen.availWidth * ratio),
    h: Math.round(window.screen.availHeight * ratio),
  }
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

// Animated (GIF) and vector (SVG) images: a conversion would lose the animation or the sharpness.
export const keepsOriginal = (blob) => blob.type === 'image/gif' || blob.type === 'image/svg+xml'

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
