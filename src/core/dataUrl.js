// Decode a `data:<type>[;base64],<payload>` URL into a Blob. Throws on a malformed URL.
export const dataUrlToBlob = (dataUrl) => {
  const match = /^data:([^,;]*)((?:;[^,;]*)*),/.exec(dataUrl)

  if (!match) {
    throw new Error('Not a data URL')
  }

  const [header, type, params] = match
  const payload = dataUrl.slice(header.length)
  const binary = /;base64/i.test(params) ? atob(payload) : decodeURIComponent(payload)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }

  return new Blob([bytes], { type })
}

// Encode a Blob as a data URL with FileReader (fetch cannot be used: tests intercept it).
export const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()

    reader.addEventListener('load', () => resolve(reader.result))
    reader.addEventListener('error', () => reject(reader.error))
    reader.readAsDataURL(blob)
  })
