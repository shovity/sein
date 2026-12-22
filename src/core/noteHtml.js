// The stored form of a note's html: each image is `<img data-img="<hash>">` (see images.js), with no `src`. On screen
// the `src` is an object URL; it never reaches storage.
import images from './images'
import logger from './logger'
import { dataUrlToBlob, blobToDataUrl } from './dataUrl'

const REF = /data-img="([^"]+)"/g

// Parsed into a template, which is inert: its images are not loaded.
const parse = (html) => {
  const template = document.createElement('template')
  template.innerHTML = html
  return template
}

// Elements a note never shows: scripts and anything that loads or runs other content.
const DROPPED =
  'script,noscript,template,iframe,frame,frameset,object,embed,applet,portal,base,link,meta,style,form,input,button,textarea,select,' +
  // SVG animation can set an attribute (an href) to any value, past the attribute checks below.
  'animate,set,animateMotion,animateTransform,discard,foreignObject,use'
const URL_ATTRS = new Set([
  'href',
  'src',
  'srcset',
  'action',
  'formaction',
  'xlink:href',
  'poster',
  'background',
  'ping',
])
// `javascript:` and the like (checked once blanks and control characters are taken out).
const SCRIPT_URL = /^(?:javascript|vbscript|data):/i
const IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon);/i

// Note html with nothing that can run: no scripts or embedded documents, no `on*` handlers, no `javascript:` (or
// other script) URLs; only an image keeps a `data:` image. Notes come from storage, other tabs and the sync server, so their
// html is data: it goes through here before it reaches the page. Returns an inert fragment.
export const sanitize = (html) => {
  const root = parse(html || '').content

  root.querySelectorAll(DROPPED).forEach((el) => el.remove())

  for (const el of root.querySelectorAll('*')) {
    for (const { name, value } of [...el.attributes]) {
      const lower = name.toLowerCase()

      if (lower.startsWith('on') || lower === 'srcdoc' || lower === 'contenteditable') {
        el.removeAttribute(name)
      } else if (URL_ATTRS.has(lower)) {
        // eslint-disable-next-line no-control-regex
        const url = value.replace(/[\u0000-\u0020\u007f-\u009f]/g, '')

        if (SCRIPT_URL.test(url) && !(lower === 'src' && el.localName === 'img' && IMAGE_DATA.test(url))) {
          el.removeAttribute(name)
        }
      }
    }
  }

  return root
}

// The hashes `msg` references, each once, in order.
export const imageRefs = (msg) => [...new Set(Array.from(msg?.matchAll(REF) ?? [], (match) => match[1]))]

// Store every inline (`data:`) image of `msg` and reference it instead. An image that cannot be decoded or stored stays
// inline, counted in `failed`; the others still go.
export const extractImages = async (msg) => {
  const template = parse(msg)
  const inline = template.content.querySelectorAll('img[src^="data:"]')
  let failed = 0

  if (!inline.length) {
    return { msg, refs: imageRefs(msg), failed }
  }

  for (const img of inline) {
    try {
      const hash = await images.put(dataUrlToBlob(img.getAttribute('src')))
      img.setAttribute('data-img', hash)
      img.removeAttribute('src')
    } catch (error) {
      failed++
      logger.error('Note image could not be stored', error)
    }
  }

  const html = template.innerHTML
  return { msg: html, refs: imageRefs(html), failed }
}

// An inline `src` (`data:`) is the image itself: it is kept wherever a stored image's `src` is dropped, so an image the
// store lacks (one that could not be stored, or a pulled note whose image is still inline) is never lost.
const isInline = (img) => img.getAttribute('src')?.startsWith('data:')

// The html to store for an editor: its own, less the `src` of its stored images (an inline one stays).
export const serialize = (editor) => {
  if (!editor.querySelector('img[data-img]')) {
    return editor.innerHTML
  }

  const template = parse(editor.innerHTML)

  for (const img of template.content.querySelectorAll('img[data-img]')) {
    if (!isInline(img)) {
      img.removeAttribute('src')
    }
  }

  return template.innerHTML
}

const warned = new Set()

// Show the stored images under `root` from `urls` (hash -> object URL). One not there keeps no `src`, unless inline.
export const attachImages = (root, urls) => {
  for (const img of root.querySelectorAll('img[data-img]')) {
    const hash = img.getAttribute('data-img')
    const url = urls.get(hash)

    if (url) {
      img.src = url
    } else if (!isInline(img)) {
      img.removeAttribute('src')

      if (!warned.has(hash)) {
        warned.add(hash)
        logger.warning('Note image missing:', hash)
      }
    }
  }
}

// `msg` with each stored image put back inline (`src="data:..."`), keeping its `data-img`.
export const inlineImages = async (msg) => {
  const refs = imageRefs(msg)

  if (!refs.length) {
    return msg
  }

  const blobs = await images.getMany(refs)
  const template = parse(msg)

  for (const img of template.content.querySelectorAll('img[data-img]')) {
    const blob = blobs.get(img.getAttribute('data-img'))

    if (blob) {
      img.setAttribute('src', await blobToDataUrl(blob))
    }
  }

  return template.innerHTML
}
