// Wallpaper images are stored already cropped and compressed to the size of a maximized window, so that the browser
// decodes a small image at boot instead of the original multi-megapixel file.

// The maximized-window size in device pixels. Zero where the screen is unknown.
export const targetSize = () => ({
  w: Math.round(window.screen.availWidth * window.devicePixelRatio),
  h: Math.round(window.screen.availHeight * window.devicePixelRatio),
})

export const isValidSize = ({ w, h }) => Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0

// Blobs are decoded with createImageBitmap: without it (or without a screen size) images are left as they are.
export const canFitBlob = (size) => isValidSize(size) && typeof createImageBitmap === 'function'

// The metadata value of an image fitted to `size`.
export const fitKey = ({ w, h }) => `${w}x${h}`

const toBlob = (canvas) =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Cannot encode the image'))), 'image/webp', 0.85),
  )

// Center-crop `source` (a Blob or a <video>) to the aspect ratio of `w x h` (what `background-size: cover` shows),
// scale the crop down to at most `w x h` (never up), and encode it as WebP.
const fitImage = async (source, { w, h }) => {
  const isBlob = typeof source.videoWidth !== 'number'
  const bitmap = isBlob ? await createImageBitmap(source) : null

  try {
    const width = isBlob ? bitmap.width : source.videoWidth
    const height = isBlob ? bitmap.height : source.videoHeight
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

    return await toBlob(canvas)
  } finally {
    bitmap?.close?.()
  }
}

export default fitImage
