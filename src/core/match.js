// Text matching for the palette: case and accent insensitive (`hoa don` finds `Hóa đơn`), a substring first, else
// (when allowed) the query's letters in order (`pwd` finds `Playwright docs`).

const normalizeChar = (ch) => ch.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()

export const normalize = (text) => [...String(text)].map(normalizeChar).join('')

// The normalized text, and for each of its characters the index in `text` it came from. Worth keeping for a text
// matched again and again (match takes it in place of the text).
export const prepare = (text) => {
  let norm = ''
  const from = []
  let index = 0

  for (const ch of String(text)) {
    for (const n of normalizeChar(ch)) {
      norm += n
      from.push(index)
    }

    index += ch.length
  }

  return { norm, from, length: index }
}

const isWordChar = (ch) => /[\p{L}\p{N}]/u.test(ch)

// The range in `text` that normalized characters start..end-1 came from.
const span = (prepared, start, end) => {
  const last = end < prepared.from.length ? prepared.from[end] : prepared.length
  return [prepared.from[start], last === prepared.from[start] ? prepared.from[start] + 1 : last]
}

const merge = (ranges) =>
  ranges.reduce((out, range) => {
    const prev = out[out.length - 1]

    if (prev && prev[1] >= range[0]) {
      prev[1] = Math.max(prev[1], range[1])
    } else {
      out.push([...range])
    }

    return out
  }, [])

/**
 * Match `query` (already normalized and trimmed) against `text`.
 * @param  {string}  query
 * @param  {string|Object} text, or what prepare(text) returned
 * @param  {boolean} [loose=true] also match the query's letters in order, not only a substring
 * @return {{ score: number, ranges: number[][] } | null} ranges index `text`, as [start, end)
 */
export const match = (query, text, loose = true) => {
  if (!query || !text) {
    return null
  }

  const prepared = typeof text === 'string' ? prepare(text) : text
  const { norm } = prepared
  let best = null

  // A substring: at the start of the text, else at a word start, else anywhere. The best occurrence counts.
  for (let at = norm.indexOf(query); at >= 0; at = norm.indexOf(query, at + 1)) {
    const score = at === 0 ? 150 : !isWordChar(norm[at - 1]) ? 125 : 100

    if (!best || score > best.score) {
      best = { score, ranges: [span(prepared, at, at + query.length)] }
    }

    if (score === 150) {
      break
    }
  }

  if (best || !loose) {
    return best
  }

  // The letters in order (spaces in the query are skipped): fewer, longer runs score higher, always below 100.
  const ranges = []
  let from = 0
  let runs = 0
  let previous = -2

  for (const ch of query) {
    if (ch === ' ') {
      continue
    }

    const at = norm.indexOf(ch, from)

    if (at < 0) {
      return null
    }

    if (at !== previous + 1) {
      runs++
    }

    ranges.push(span(prepared, at, at + 1))
    previous = at
    from = at + 1
  }

  return { score: Math.max(1, 60 - runs * 5), ranges: merge(ranges) }
}

// `text` as html, with the ranges wrapped in <mark>. `escape` turns a piece of text into html.
export const highlight = (text, ranges, escape) => {
  let html = ''
  let at = 0

  for (const [start, end] of ranges || []) {
    html += escape(text.slice(at, start)) + `<mark>${escape(text.slice(start, end))}</mark>`
    at = end
  }

  return html + escape(text.slice(at))
}
