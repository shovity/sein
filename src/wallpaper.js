import storage from './core/storage'

const DEFAULT_WALLPAPERS = [
  { url: 'img/w0.jpg', video: 0, active: true },
  { url: 'img/w1.jpg', video: 1 },
  { url: 'img/w2.jpg', video: 2 },
]

const DEFAULT_VIDEOS = {
  wallpaper_videos_0: 'video/w0.mp4',
  wallpaper_videos_1: 'video/w1.mp4',
  wallpaper_videos_2: 'video/w2.mp4',
}

// Empty slots the user can fill from the settings panel. `editbale` (sic) is the stored key.
const PLACEHOLDER = { url: 'img/placeholder.png', editbale: true }
const SLOTS = 12

const wallpaper = {}

wallpaper.init = () => {
  chrome.storage.local.set({
    ...DEFAULT_VIDEOS,
    wallpapers: [...DEFAULT_WALLPAPERS, ...Array(SLOTS - DEFAULT_WALLPAPERS.length).fill(PLACEHOLDER)],
  })

  return wallpaper.cache(DEFAULT_WALLPAPERS)
}

// Keep the active wallpapers in localStorage so that boot can pick one synchronously.
wallpaper.cache = (wallpapers) => {
  try {
    return (storage.wallpapers = wallpapers.filter((w) => w.active))
  } catch (error) {
    alert('The value of wallpapers exceeded the quota')
    throw error
  }
}

wallpaper.boot = () => {
  const wallpapers = storage.wallpapers || wallpaper.init()
  const pick = wallpapers[Math.floor(Math.random() * wallpapers.length)]

  if (!pick) {
    return
  }

  window.wall.style.backgroundImage = `url(${pick.url})`

  if (pick.video > -1) {
    // Video data can be large: read it after the first paint.
    setTimeout(() => {
      const key = `wallpaper_videos_${pick.video}`

      chrome.storage.local.get(key, (data) => {
        const source = document.createElement('source')
        source.src = data[key]
        source.type = 'video/mp4'
        window.wall_video.appendChild(source)
      })
    })
  }
}

export default wallpaper
