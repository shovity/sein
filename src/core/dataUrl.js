const ESCAPE = /%[0-9a-f]{2}/gi

// The bytes of a URL-encoded payload, as a browser decodes a data URL: each %XX is that byte, a % that starts no
// escape stays as it is, and every other character is UTF-8. As parts for a Blob, so a large payload is never spread.
const percentDecode = (payload) => {
  const encoder = new TextEncoder()
  const parts = []
  let end = 0

  for (const match of payload.matchAll(ESCAPE)) {
    parts.push(encoder.encode(payload.slice(end, match.index)), Uint8Array.of(parseInt(match[0].slice(1), 16)))
    end = match.index + 3
  }

  parts.push(encoder.encode(payload.slice(end)))
  return parts
}

const base64Decode = (payload) => {
  const binary = atob(payload)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }

  return bytes
}

// Decode a `data:<type>[;base64],<payload>` URL into a Blob. Throws on a malformed URL.
export const dataUrlToBlob = (dataUrl) => {
  const match = /^data:([^,;]*)((?:;[^,;]*)*),/.exec(dataUrl)

  if (!match) {
    throw new Error('Not a data URL')
  }

  const [header, type, params] = match
  const payload = dataUrl.slice(header.length)
  const parts = /;base64/i.test(params) ? [base64Decode(payload)] : percentDecode(payload)

  return new Blob(parts, { type })
}

// Encode a Blob as a data URL with FileReader (fetch cannot be used: tests intercept it).
export const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()

    reader.addEventListener('load', () => resolve(reader.result))
    reader.addEventListener('error', () => reject(reader.error))
    reader.readAsDataURL(blob)
  })
