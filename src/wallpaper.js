import storage from './core/storage'
import logger from './core/logger'
import media from './core/media'
import preload from './core/preload'
import util from './core/util'
import { dataUrlToBlob } from './core/dataUrl'
import fitImage, {
  targetSize,
  pageZoom,
  canFitBlob,
  fitKey,
  keepsOriginal,
  FIT_KEPT,
  FIT_FAILED,
} from './core/fitImage'

const DEFAULT_WALLPAPERS = [
  { url: 'img/w0.jpg', video: 'video/w0.mp4', active: true },
  { url: 'img/w1.jpg', video: 'video/w1.mp4' },
  { url: 'img/w2.jpg', video: 'video/w2.mp4' },
]

// Empty slots the user can fill from the settings panel. `editbale` (sic) is the stored key.
const PLACEHOLDER = { url: 'img/placeholder.png', editbale: true }
const SLOTS = 12
const VIDEO_KEY = /^wallpaper_videos_/

// `current`: the wallpaper on screen, its slot and URLs (a user slot's object URLs are revoked when it is replaced).
const wallpaper = { current: null }

wallpaper.init = () => {
  const wallpapers = [...DEFAULT_WALLPAPERS, ...Array(SLOTS - DEFAULT_WALLPAPERS.length).fill(PLACEHOLDER)]

  chrome.storage.local.set({ wallpapers })

  return wallpaper.cache(wallpapers)
}

// Keep the active wallpapers (with their slot number) in localStorage so that boot can pick one synchronously.
wallpaper.cache = (wallpapers) => {
  try {
    return (storage.wallpapers = wallpapers.map((w, slot) => ({ slot, ...w })).filter((w) => w.active))
  } catch (error) {
    alert('The value of wallpapers exceeded the quota')
    throw error
  }
}

// Turn the legacy metadata (data URLs inside `wallpapers`, `video: <index>`, `wallpaper_videos_N` keys) into
// Blobs in IndexedDB plus small metadata. Legacy keys go last, so an interrupted run can simply run again.
// `local` may be a read made a while ago (the boot read): what was written since (an upload, a toggle, a conversion
// mark, another tab) is never overwritten.
wallpaper.migrate = async (local) => {
  const { wallpapers } = local

  if (!Array.isArray(wallpapers)) {
    return
  }

  const legacyKeys = Object.keys(local).filter((key) => VIDEO_KEY.test(key))
  const blobs = new Map()

  // Decode everything first, slot by slot. A slot that fails to decode is logged and left exactly as it was
  // (metadata entry and video key), so it is tried again next boot and the other slots still migrate.
  const migrated = wallpapers.map((meta, slot) => {
    const video = local[`wallpaper_videos_${meta.video}`]

    if (typeof meta.url === 'string' && meta.url.startsWith('data:')) {
      try {
        blobs.set(slot, {
          image: dataUrlToBlob(meta.url),
          video: typeof video === 'string' && video.startsWith('data:') ? dataUrlToBlob(video) : null,
        })
      } catch (error) {
        logger.error(`Wallpaper slot ${slot} migration failed`, error)
        return meta
      }

      return { media: true, editbale: true, ...(meta.active === undefined ? {} : { active: meta.active }) }
    }

    if (typeof meta.video === 'number') {
      const rest = { ...meta }
      delete rest.video
      return typeof video === 'string' && video && !video.startsWith('data:') ? { ...rest, video } : rest
    }

    return meta
  })

  // A slot that already has media keeps it, checked in the write's own transaction: an upload made since the read,
  // or this migration's own write from a run that was interrupted.
  for (const [slot, value] of blobs) {
    await media.update(slot, (current) => (current ? undefined : value))
  }

  // Only the slots migrated here change, and only those still stored as they were read.
  const { wallpapers: current } = await chrome.storage.local.get('wallpapers')

  if (!Array.isArray(current)) {
    return
  }

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const next = current.map((meta, slot) =>
    migrated[slot] !== wallpapers[slot] && same(meta, wallpapers[slot]) ? migrated[slot] : meta,
  )

  await chrome.storage.local.set({ wallpapers: next })
  wallpaper.cache(next)

  // A video key still referenced (a slot left legacy: corrupt, or changed since the read) stays.
  const used = new Set(
    next.filter((meta) => typeof meta?.video === 'number').map((meta) => `wallpaper_videos_${meta.video}`),
  )
  const obsolete = legacyKeys.filter((key) => !used.has(key))

  if (obsolete.length) {
    await chrome.storage.local.remove(obsolete)
  }
}

// Paint #wall and #wall_video for `pick`. `mediaPromise` resolves to the IndexedDB value of a user slot.
// Returns false when a user slot has no media.
wallpaper.show = async (pick, mediaPromise) => {
  let image = pick.url
  let video = pick.video
  let type = 'video/mp4'

  if (pick.media) {
    const value = await mediaPromise
    util.mark('sein:wall-media')

    if (!value) {
      return false
    }

    image = URL.createObjectURL(value.image)
    video = value.video && URL.createObjectURL(value.video)
    type = value.video?.type || type
  }

  const previous = wallpaper.current
  window.wall.style.backgroundImage = `url(${image})`

  // A switch (see step): the old video stops with its element, and a fresh one (same attributes) plays the new one.
  if (previous) {
    window.wall_video.replaceWith(window.wall_video.cloneNode(false))

    for (const url of previous.objectUrls) {
      URL.revokeObjectURL(url)
    }
  }

  // A legacy (not yet migrated) pick still has a video index: nothing to play then.
  if (typeof video === 'string' && video) {
    const source = document.createElement('source')
    source.src = video
    source.type = type
    window.wall_video.appendChild(source)
  }

  wallpaper.current = { slot: pick.slot, image, objectUrls: pick.media ? [image, video].filter(Boolean) : [] }

  return true
}

// The slots that hold a wallpaper (a file of the extension, or user media), active or not, with their slot number.
wallpaper.slots = async () => {
  const { wallpapers } = await chrome.storage.local.get('wallpapers')

  return Array.isArray(wallpapers)
    ? wallpapers.map((w, slot) => ({ slot, ...w })).filter((w) => w.media || (w.url && w.url !== PLACEHOLDER.url))
    : []
}

// Show one slot; a user slot's media is read only now. False when it has none (an active one then stops being offered).
const showSlot = async (pick) => {
  try {
    if (await wallpaper.show(pick, pick.media ? media.get(pick.slot) : undefined)) {
      return true
    }

    logger.error(`Wallpaper slot ${pick.slot} has no media`)

    if (pick.active) {
      await deactivate(pick.slot)
    }
  } catch (error) {
    logger.error(`Wallpaper slot ${pick.slot} failed`, error)
  }

  return false
}

let stepping = Promise.resolve()

// Show the wallpaper `delta` slots after (or before) the one on screen, among all the slots that hold one. A slot that
// cannot be shown is skipped. Steps run one after the other.
wallpaper.step = (delta) => {
  stepping = stepping.then(async () => {
    const slots = await wallpaper.slots()
    const count = slots.length
    const index = slots.findIndex((w) => w.slot === wallpaper.current?.slot)
    const from = index >= 0 ? index : delta > 0 ? -1 : count

    for (let k = 1; k <= count; k++) {
      const pick = slots[(((from + delta * k) % count) + count) % count]

      if (pick.slot === wallpaper.current?.slot || (await showSlot(pick))) {
        return
      }
    }
  })

  return stepping
}

// Offer the wallpaper of `slot` to new tabs, or stop offering it.
wallpaper.setActive = async (slot, active) => {
  const { wallpapers } = await chrome.storage.local.get('wallpapers')

  if (!wallpapers?.[slot]) {
    return
  }

  wallpapers[slot] = { ...wallpapers[slot], active }
  await chrome.storage.local.set({ wallpapers })
  wallpaper.cache(wallpapers)
}

// A user slot whose media is gone: stop offering it.
const deactivate = async (slot) => {
  storage.wallpapers = storage.wallpapers.filter((w) => w.slot !== slot)

  const { wallpapers } = await chrome.storage.local.get('wallpapers')

  if (wallpapers?.[slot]) {
    wallpapers[slot].active = false
    await chrome.storage.local.set({ wallpapers })
  }
}

// Legacy data: data URLs or video indexes inside `wallpapers`, or any `wallpaper_videos_N` key left over.
wallpaper.isLegacy = (local) =>
  Object.keys(local).some((key) => VIDEO_KEY.test(key)) ||
  (Array.isArray(local.wallpapers) &&
    local.wallpapers.some(
      (w) => (typeof w.url === 'string' && w.url.startsWith('data:')) || typeof w.video === 'number',
    ))

// What the legacy check needs: the boot read, plus the `wallpaper_videos_N` keys when that read was not a full one
// (found with getKeys, read only when there are any).
const legacyData = async (boot) => {
  const local = await boot.local

  if (boot.full) {
    return local
  }

  const videoKeys = (await chrome.storage.local.getKeys()).filter((key) => VIDEO_KEY.test(key))
  return videoKeys.length ? { ...local, ...(await chrome.storage.local.get(videoKeys)) } : local
}

const migrateIfLegacy = async (local) => {
  if (!wallpaper.isLegacy(local)) {
    return
  }

  try {
    await wallpaper.migrate(local)
  } catch (error) {
    logger.error('Wallpaper migration failed', error)
  }
}

// `first` is the pick preload already made, with its media already being read.
const paint = async (candidates, first) => {
  while (candidates.length) {
    const pick = first ?? candidates[Math.floor(Math.random() * candidates.length)]
    const mediaPromise = pick.media ? (pick === first ? preload().media : media.get(pick.slot)) : undefined
    first = undefined

    try {
      if (await wallpaper.show(pick, mediaPromise)) {
        return
      }

      logger.error(`Wallpaper slot ${pick.slot} has no media`)
      await deactivate(pick.slot)
    } catch (error) {
      logger.error(`Wallpaper slot ${pick.slot} failed`, error)
    }

    // Never pick the same slot twice in one boot.
    candidates = candidates.filter((w) => w !== pick)
  }
}

// Convert one user slot that still holds an original image (metadata without `fit`) to the cropped, compressed
// version. The video stays as it is. The image is written first and `fit` only after that, so an interrupted run
// converts the slot again. The current tab is not repainted. Nothing runs while the page zoom is unknown: the target
// size could not be told from the screen's native pixels.
wallpaper.fitOne = async () => {
  const zoom = await pageZoom()
  const size = zoom ? targetSize(zoom) : { w: 0, h: 0 }

  if (!canFitBlob(size)) {
    return
  }

  const { wallpapers } = await chrome.storage.local.get('wallpapers')
  const slot = Array.isArray(wallpapers) ? wallpapers.findIndex((w) => w.media && !w.fit) : -1

  if (slot < 0) {
    return
  }

  const rev = wallpapers[slot].rev

  // The slot as stored now, or undefined when it was replaced (another `rev`), cleared or converted meanwhile. The
  // `rev` is a stamp written with every upload: Blobs read from IndexedDB are copies, so they cannot be compared.
  const unchanged = async () => {
    const current = (await chrome.storage.local.get('wallpapers')).wallpapers

    return current?.[slot]?.media && !current[slot].fit && current[slot].rev === rev ? current : undefined
  }

  // Set `fit` on the slot's metadata, only while it is still the slot this run started with.
  const mark = async (fit) => {
    const current = await unchanged()

    if (current) {
      current[slot] = { ...current[slot], fit }
      await chrome.storage.local.set({ wallpapers: current })
    }
  }

  try {
    const value = await media.get(slot)

    if (!value?.image) {
      // Mark it so that later boots move on to the next slot.
      logger.error(`Wallpaper slot ${slot} has no image to convert`)
      return await mark(FIT_FAILED)
    }

    if (await keepsOriginal(value.image)) {
      return await mark(FIT_KEPT)
    }

    let image

    try {
      image = await fitImage(value.image, size)
    } catch (error) {
      // The image cannot be decoded or encoded: the original stays, and the slot is skipped from now on.
      logger.error(`Wallpaper slot ${slot} image conversion failed`, error)
      return await mark(FIT_FAILED)
    }

    // The user may have replaced or cleared the slot while the image was converted: then drop the result.
    if (!(await unchanged())) {
      return
    }

    // Nothing to gain (it already fits, or the WebP is not smaller): the original stays as it is.
    if (image === value.image) {
      return await mark(FIT_KEPT)
    }

    // Written only if the slot still holds what was converted, checked in the same transaction: an upload writes its
    // media (with its `rev`) before its metadata, so it may land after the check above. A value from before `rev` was
    // stored has none: then the image's size and type must match too.
    const same = (current) =>
      current?.rev === value.rev && current?.image?.size === value.image.size && current.image.type === value.image.type

    if (await media.update(slot, (current) => (same(current) ? { ...current, image } : undefined))) {
      await mark(fitKey(size))
    }
  } catch (error) {
    // A storage error (IndexedDB blocked or failing): the slot is left as it is, and a later boot tries again.
    logger.error(`Wallpaper slot ${slot} image conversion failed`, error)
  }
}

wallpaper.boot = async () => {
  try {
    const boot = preload()
    let candidates = boot.cache
    let pick = boot.pick
    let checked = false

    // Without the cache, or with a legacy one, the stored metadata decides what to show: read it first.
    if (!candidates || candidates.some((w) => w.slot === undefined)) {
      const local = await legacyData(boot)
      checked = true
      pick = undefined

      await migrateIfLegacy(local)
      candidates = storage.wallpapers

      if (!candidates || candidates.some((w) => w.slot === undefined)) {
        // Never overwrite stored metadata with the defaults: they may point at user media.
        candidates = Array.isArray(local.wallpapers) ? wallpaper.cache(local.wallpapers) : wallpaper.init()
      }
    }

    await paint(candidates, pick)

    util.idle(() => wallpaper.fitOne().catch((error) => logger.error('Wallpaper image conversion failed', error)))

    // The cache looked fine: look for legacy data in the background, after the first paint.
    if (!checked) {
      util.idle(() =>
        legacyData(boot)
          .then(migrateIfLegacy)
          .catch((error) => logger.error('Wallpaper legacy check failed', error)),
      )
    }
  } catch (error) {
    logger.error('Wallpaper boot failed', error)
  }
}

export default wallpaper
