import { describe, it, expect } from 'vitest'
import { bootApp } from './helpers/bootApp'
import { makeNote, NOW, DAY } from './helpers/fixtures'

// Two notes closer than `spacing` count as overlapping (same rule as the sort layout).
const overlaps = (a, b, spacing = 10) =>
  a.x < b.x + b.w + spacing && a.x + a.w + spacing > b.x && a.y < b.y + b.h + spacing && a.y + a.h + spacing > b.y

const SIZES = [
  [300, 100],
  [300, 200],
  [250, 150],
  [400, 120],
  [200, 300],
  [300, 100],
]

const makeLayout = () => {
  const notes = SIZES.map(([w, h], i) => makeNote({ w, h, x: 37 * i + 3, y: 23 * i + 5, updatedAt: NOW - DAY }))
  const other = makeNote({ workspace: 1, x: 7, y: 7, updatedAt: NOW - DAY })
  return { notes, other }
}

const boot = (notes, localStorage = {}) =>
  bootApp({ chromeLocal: { notes, version: NOW - DAY }, localStorage: { last_clear_trash: NOW, ...localStorage } })

const expectPacked = (notes, maxX, maxY) => {
  for (const n of notes) {
    expect(n.x).toBeGreaterThanOrEqual(0)
    expect(n.y).toBeGreaterThanOrEqual(0)
    expect(n.x + n.w).toBeLessThanOrEqual(maxX)
    expect(n.y + n.h).toBeLessThanOrEqual(maxY)
  }

  for (let i = 0; i < notes.length; i++) {
    for (let j = i + 1; j < notes.length; j++) {
      expect(overlaps(notes[i], notes[j]), `${notes[i].id} overlaps ${notes[j].id}`).toBe(false)
    }
  }
}

describe('sort', () => {
  it('sort packs current workspace without overlap', async () => {
    const { notes, other } = makeLayout()
    const app = await boot([...notes, other])
    await app.advance(1000)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    const sorted = app.storedNotes().filter((n) => n.workspace === 0)
    expect(sorted).toHaveLength(SIZES.length)
    expectPacked(sorted, 1550, 900)

    for (const n of sorted) {
      expect(n.updatedAt).toBe(Date.now())
      expect(app.notePosition(n.id)).toEqual({ x: n.x, y: n.y })
    }
  })

  it('sort does not touch other workspaces', async () => {
    const { notes, other } = makeLayout()
    const app = await boot([...notes, other])

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    expect(app.storedNotes().find((n) => n.id === other.id)).toEqual(other)
  })

  it('drag on sort button packs into the dragged area', async () => {
    const { notes } = makeLayout()
    const app = await boot(notes)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mousemove', null, { clientX: 900, clientY: 500, buttons: 1 })
    await app.advance(200)
    await app.mouse('mouseup', null)

    // The dragged point sets the area: width = clientX, height = clientY + 100.
    expectPacked(app.storedNotes(), 900, 600)
  })

  it('crowded workspace: every note is still placed on screen', async () => {
    // 40 notes of about 300x160 need more room than the 1550x900 sort area: the ones that do not fit go to
    // extra layers, each offset by 30px, so they overlap but never sit exactly on top of another note.
    const crowded = Array.from({ length: 40 }, (_, i) => makeNote({ w: 300, h: 200 - (i % 3) * 40, x: i, y: i }))
    const app = await boot(crowded)
    await app.advance(1000)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    const sorted = app.storedNotes()
    expect(sorted).toHaveLength(40)
    for (const n of sorted) {
      expect(n.x).toBeGreaterThanOrEqual(0)
      expect(n.y).toBeGreaterThanOrEqual(0)
      expect(n.x + n.w).toBeLessThanOrEqual(1550)
      expect(n.y + n.h).toBeLessThanOrEqual(900)
      expect(n.updatedAt).toBe(Date.now())
    }

    expect(new Set(sorted.map((n) => `${n.x},${n.y}`)).size).toBe(40)
  })

  it('tiny mouse jitter while holding the sort button does not re-sort', async () => {
    const { notes } = makeLayout()
    const app = await boot(notes)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.advance(200)
    const afterClick = app.storedNotes()

    await app.mouse('mousemove', null, { clientX: 3, clientY: 3, buttons: 1 })
    await app.advance(200)
    await app.mouse('mouseup', null)

    expect(app.storedNotes()).toEqual(afterClick)
  })

  it('sort with no notes at all changes nothing', async () => {
    const app = await boot([])
    const writesBefore = app.chrome.storage.local.writes.length

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    expect(app.chrome.storage.local.writes).toHaveLength(writesBefore)
    expect(app.storedNotes()).toEqual([])
  })

  it('sort on empty workspace changes nothing', async () => {
    const { notes } = makeLayout()
    const app = await boot(notes, { workspace: 1 })
    const writesBefore = app.chrome.storage.local.writes.length

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    expect(app.chrome.storage.local.writes).toHaveLength(writesBefore)
    expect(app.storedNotes()).toEqual(notes)
  })
})

// Free space trapped up-left of the notes, rasterized at 10px. The "envelope" is everything up-left of some
// note (the staircase from the top-left corner, notes inflated by the 10px gap); every free cell inside it is
// a hole the user sees between the sorted notes. Returns the hole share of the envelope and the number of
// holes of at least 100 cells (= 100x100 px).
const trappedSpace = (notes, width = 1550, height = 900) => {
  const cols = (width + 10) / 10
  const rows = (height + 10) / 10
  const occupied = new Uint8Array(cols * rows)
  const envelope = new Uint8Array(cols * rows)

  for (const n of notes) {
    for (let y = n.y / 10; y < (n.y + n.h + 10) / 10; y++) {
      for (let x = n.x / 10; x < (n.x + n.w + 10) / 10; x++) occupied[y * cols + x] = 1
    }
    for (let y = 1; y < (n.y + n.h + 10) / 10; y++) {
      for (let x = 1; x < (n.x + n.w + 10) / 10; x++) envelope[y * cols + x] = 1
    }
  }

  const hole = envelope.map((e, k) => e && !occupied[k])
  let holes = 0
  const seen = new Uint8Array(cols * rows)

  for (let k = 0; k < hole.length; k++) {
    if (!hole[k] || seen[k]) continue
    let size = 0
    const stack = [k]
    seen[k] = 1
    while (stack.length) {
      const c = stack.pop()
      size++
      for (const d of [1, -1, cols, -cols]) {
        const next = c + d
        if (
          next >= 0 &&
          next < hole.length &&
          hole[next] &&
          !seen[next] &&
          (d === cols || d === -cols || Math.floor(next / cols) === Math.floor(c / cols))
        ) {
          seen[next] = 1
          stack.push(next)
        }
      }
    }
    if (size >= 100) holes++
  }

  return { waste: hole.reduce((a, b) => a + b, 0) / envelope.reduce((a, b) => a + b, 0), holes }
}

// Deterministic note sizes (multiples of 10, the minimum note size is 300x100).
const randomSizes = (seed, count, { wMax = 500, hMax = 350 } = {}) => {
  let state = seed
  const random = () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  return Array.from({ length: count }, () => [
    300 + Math.floor(random() * ((wMax - 300) / 10 + 1)) * 10,
    100 + Math.floor(random() * ((hMax - 100) / 10 + 1)) * 10,
  ])
}

// Kinds of workspaces, from mostly default notes to big ones. Each takes a random() in [0, 1) and returns a size.
const step = (random, lo, hi) => lo + Math.floor(random() * ((hi - lo) / 10 + 1)) * 10
const SIZE_KINDS = {
  'mostly default notes': (r) => (r() < 0.7 ? [300, 100] : [step(r, 300, 450), step(r, 100, 250)]),
  'small': (r) => [step(r, 300, 400), step(r, 100, 200)],
  'medium': (r) => [step(r, 300, 500), step(r, 100, 350)],
  'big': (r) => [step(r, 400, 900), step(r, 250, 700)],
  'mixed small, medium and big': (r) => {
    const x = r()
    if (x < 0.6) return [step(r, 300, 400), step(r, 100, 200)]
    if (x < 0.9) return [step(r, 350, 550), step(r, 200, 400)]
    return [step(r, 600, 900), step(r, 400, 700)]
  },
  'tall narrow and wide short': (r) =>
    r() < 0.5 ? [step(r, 300, 360), step(r, 400, 700)] : [step(r, 600, 900), step(r, 100, 150)],
}

const seededRandom = (seed) => {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

// Two notes can share the 1550x900 screen (10px margin and gap) side by side or one above the other.
const canShare = ([w1, h1], [w2, h2]) => w1 + w2 <= 1530 || h1 + h2 <= 880

// `count` workspaces of a kind, each filling (notes plus gaps) 10% to 60% of the 1550x900 screen, and with no
// two notes too big to share it.
const sampleWorkspaces = (kind, count) => {
  const random = seededRandom(1 + Object.keys(SIZE_KINDS).indexOf(kind) * 7919)
  const workspaces = []

  while (workspaces.length < count) {
    const target = 0.1 + random() * 0.5
    const sizes = []
    let area = 0

    while (area < target * 1550 * 900) {
      const [w, h] = SIZE_KINDS[kind](random)
      sizes.push([w, h])
      area += (w + 10) * (h + 10)
    }

    const fits = sizes.every((a, i) => sizes.every((b, j) => i >= j || canShare(a, b)))

    if (fits && area <= 0.65 * 1550 * 900 && sizes.length >= 2) {
      workspaces.push(sizes)
    }
  }

  return workspaces
}

// A workspace that tiles a W x H block exactly: the block (with 10px gaps) is cut at random, again and again,
// into pieces no smaller than a note. So a layout with no trapped space at all exists.
const puzzleWorkspace = (seed) => {
  const random = seededRandom(seed)
  const W = step(random, 700, 1540)
  const H = step(random, 400, 890)
  const pieces = []

  // A piece is the note plus its 10px gap on the right and bottom.
  const cut = (w, h, depth) => {
    const canCutX = w >= 2 * 310
    const canCutY = h >= 2 * 110

    if ((!canCutX && !canCutY) || (depth > 1 && random() < 0.25)) {
      pieces.push([w - 10, h - 10])
      return
    }

    if (canCutX && (!canCutY || random() < w / (w + h))) {
      const left = step(random, 310, w - 310)
      cut(left, h, depth + 1)
      cut(w - left, h, depth + 1)
    } else {
      const top = step(random, 110, h - 110)
      cut(w, top, depth + 1)
      cut(w, h - top, depth + 1)
    }
  }

  cut(W + 10, H + 10, 0)
  return { sizes: pieces, W, H }
}

const sortSizes = async (sizes, { area } = {}) => {
  const notes = sizes.map(([w, h], i) => makeNote({ w, h, x: (97 * i) % 1200, y: (61 * i) % 500 }))
  const app = await boot(notes)
  await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
  if (area) {
    await app.mouse('mousemove', null, { clientX: area[0], clientY: area[1] - 100, buttons: 1 })
    await app.advance(200)
  }
  await app.mouse('mouseup', null)
  return { app, sorted: app.storedNotes() }
}

describe('sort layout', () => {
  it('starts at the top-left corner, 10px from the edges', async () => {
    const { sorted } = await sortSizes(SIZES)

    expect(Math.min(...sorted.map((n) => n.x))).toBe(10)
    expect(Math.min(...sorted.map((n) => n.y))).toBe(10)
    expect(sorted.some((n) => n.x === 10 && n.y === 10)).toBe(true)
  })

  it('every note sits on the margin or exactly 10px after another note', async () => {
    const { sorted } = await sortSizes(SIZES)

    // Every note but the corner one sits right after another note (10px gap) or on the margin, on both axes.
    for (const n of sorted) {
      const leftOk = n.x === 10 || sorted.some((o) => o.x + o.w + 10 === n.x)
      const topOk = n.y === 10 || sorted.some((o) => o.y + o.h + 10 === n.y)
      expect(leftOk && topOk, `${n.w}x${n.h} at ${n.x},${n.y}`).toBe(true)
    }
  })

  it('10 default notes fill the left column first, then start the next one at the top', async () => {
    const { sorted } = await sortSizes(Array(10).fill([300, 100]))

    const positions = sorted.map(({ x, y }) => `${x},${y}`).sort()
    const expected = [...[0, 1, 2, 3, 4, 5, 6, 7].map((row) => `10,${10 + row * 110}`), '320,10', '320,120'].sort()
    expect(positions).toEqual(expected)
    expect(trappedSpace(sorted)).toEqual({ waste: 0, holes: 0 })
  })

  it('leans left: the basic 6 notes stay in the left 45% of the screen', async () => {
    // Packing for the fewest holes alone put them in a 1500px wide strip across the top. Without resizing they
    // fit 620px wide and 750px high, with a small hole; resized, 670px wide and 570px high, with none.
    const { sorted } = await sortSizes(SIZES)

    expect(Math.max(...sorted.map((n) => n.x + n.w))).toBeLessThanOrEqual(670)
  })

  it.each([
    // Packed into the full height only and without resizing, these left 7.6% trapped space and one hole, and
    // 13.6% and three holes.
    [
      '5 notes',
      [
        [500, 100],
        [350, 250],
        [360, 310],
        [420, 330],
        [470, 200],
      ],
      0,
      0.03,
    ],
    [
      '11 notes',
      [
        [500, 250],
        [370, 310],
        [430, 320],
        [350, 340],
        [420, 240],
        [340, 190],
        [400, 210],
        [500, 260],
        [330, 240],
        [370, 230],
        [320, 220],
      ],
      1,
      0.02,
    ],
  ])('also tries shorter areas, which leave fewer holes: %s', async (_, sizes, maxHoles, maxWaste) => {
    const { sorted } = await sortSizes(sizes)

    expectPacked(sorted, 1550, 900)
    const { waste, holes } = trappedSpace(sorted)
    expect(holes).toBeLessThanOrEqual(maxHoles)
    expect(waste).toBeLessThan(maxWaste)
  })

  it('leans left on random workspaces: the notes are pulled into the left part of the screen', async () => {
    for (let seed = 1; seed <= 10; seed++) {
      const sizes = randomSizes(seed, 4 + (seed % 5))
      const { sorted } = await sortSizes(sizes)
      const area = sorted.reduce((sum, n) => sum + n.w * n.h, 0)
      const centre = sorted.reduce((sum, n) => sum + (n.x + n.w / 2) * n.w * n.h, 0) / area

      // A few notes take a small part of the 1550x900 screen: their area-weighted centre stays on its left side
      // (measured: 230px to 462px).
      expect(centre, `seed ${seed}`).toBeLessThan(500)
    }
  })

  it.each([
    // Without resizing: 1 hole and 3% trapped space for the mixed sizes, 2 holes and 6% for the small notes.
    ['the 6 notes of the basic layout', SIZES, 0, 0.001],
    ['one big note and many small ones', [[700, 600], ...Array(9).fill([300, 100]), [300, 150], [350, 120]], 0, 0.001],
    ['mixed sizes', randomSizes(7, 9), 0, 0.005],
    ['many small notes', randomSizes(11, 20, { wMax: 360, hMax: 180 }), 0, 0.005],
  ])('leaves (almost) no hole up-left of the notes: %s', async (_, sizes, maxHoles, maxWaste) => {
    const { sorted } = await sortSizes(sizes)

    expectPacked(sorted, 1550, 900)
    const { waste, holes } = trappedSpace(sorted)
    expect(holes).toBeLessThanOrEqual(maxHoles)
    expect(waste).toBeLessThan(maxWaste)
  })

  it('a narrow note next to a wide one does not leave a column gap on the left', async () => {
    // The old column layout put the 200px note under the 400px one, leaving a 200px wide gap on its right.
    const { sorted } = await sortSizes([
      [400, 300],
      [300, 300],
      [300, 300],
      [300, 200],
      [300, 200],
    ])

    expectPacked(sorted, 1550, 900)
    expect(trappedSpace(sorted).holes).toBe(0)
  })

  it('20 random workspaces: no overlap, on screen, little trapped space', async () => {
    let totalWaste = 0

    for (let seed = 1; seed <= 20; seed++) {
      const { sorted } = await sortSizes(randomSizes(seed, 4 + (seed % 8)))
      expectPacked(sorted, 1550, 900)
      totalWaste += trappedSpace(sorted).waste
    }

    // Measured: 0.02% (1% without resizing).
    expect(totalWaste / 20).toBeLessThan(0.002)
  })

  it.each(Object.keys(SIZE_KINDS))(
    '8 workspaces of %s notes: packed, from the corner, little trapped space',
    async (kind) => {
      let waste = 0
      let holes = 0

      for (const sizes of sampleWorkspaces(kind, 8)) {
        const { sorted } = await sortSizes(sizes)

        expectPacked(sorted, 1550, 900)
        expect(sorted.some((n) => n.x === 10 && n.y === 10)).toBe(true)

        const trapped = trappedSpace(sorted)
        waste += trapped.waste
        holes += trapped.holes
      }

      // Measured: up to 0.09% trapped space (0.45% to 1.8% without resizing) and no hole.
      expect(waste / 8).toBeLessThan(0.002)
      expect(holes).toBe(0)
    },
  )

  it('20 puzzle workspaces that tile a block exactly: packed, with little trapped space', async () => {
    let waste = 0
    let holes = 0
    let perfect = 0

    for (let seed = 1; seed <= 20; seed++) {
      const { sizes } = puzzleWorkspace(seed)
      const { sorted } = await sortSizes(sizes)

      expectPacked(sorted, 1550, 900)
      const trapped = trappedSpace(sorted)
      waste += trapped.waste
      holes += trapped.holes
      perfect += trapped.waste === 0
    }

    // Measured: 19 of 20 packed with no trapped space at all, 0.01% on average, no hole (without resizing: 14 of
    // 20, 0.72%, 0.25 holes).
    expect(perfect).toBeGreaterThanOrEqual(18)
    expect(waste / 20).toBeLessThan(0.001)
    expect(holes).toBe(0)
  })

  it('packs into the dragged area without holes', async () => {
    const { sorted } = await sortSizes(randomSizes(9, 5, { wMax: 380, hMax: 200 }), { area: [900, 600] })

    expectPacked(sorted, 900, 600)
    expect(trappedSpace(sorted, 900, 600).holes).toBe(0)
  })

  it('never stacks notes that fit the dragged area', async () => {
    // A narrower trial area may run out of room; a layout stacking notes there must not win over a real one.
    const { sorted } = await sortSizes(
      [
        [340, 330],
        [310, 200],
        [340, 120],
      ],
      { area: [900, 600] },
    )

    expectPacked(sorted, 900, 600)
  })

  it('small workspaces in a dragged area: no overlap, inside the area', async () => {
    for (let seed = 1; seed <= 15; seed++) {
      const { sorted } = await sortSizes(randomSizes(seed, 2 + (seed % 3), { wMax: 400, hMax: 250 }), {
        area: [900, 600],
      })
      expectPacked(sorted, 900, 600)
    }
  })

  it('a note bigger than the dragged area goes to the top-left corner', async () => {
    const { sorted } = await sortSizes([[600, 400]], { area: [400, 300] })

    expect(sorted[0]).toMatchObject({ x: 10, y: 10 })
  })

  it('the layout depends only on the notes, not on where they were', async () => {
    const sizes = randomSizes(5, 8)
    const { sorted: first } = await sortSizes(sizes)

    const moved = sizes.map(([w, h], i) => makeNote({ w, h, x: 1000 - 50 * i, y: 20 * i }))
    const app = await boot(moved)
    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    expect(app.storedNotes().map(({ x, y }) => ({ x, y }))).toEqual(first.map(({ x, y }) => ({ x, y })))
  })

  it('sorting again keeps the same layout and sizes: resizing does not add up', async () => {
    const { app, sorted } = await sortSizes(randomSizes(3, 10))

    await app.advance(200)
    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    const layout = (notes) => notes.map(({ x, y, w, h, baseW, baseH }) => ({ x, y, w, h, baseW, baseH }))
    expect(layout(app.storedNotes())).toEqual(layout(sorted))
  })
})

describe('sort resizing', () => {
  it('resizes notes by at most 20% of their width and 30% of their height, and keeps their own size', async () => {
    const sizes = [...randomSizes(11, 10, { wMax: 450, hMax: 250 }), ...randomSizes(4, 2, { wMax: 700, hMax: 500 })]
    const { sorted } = await sortSizes(sizes)

    expectPacked(sorted, 1550, 900)
    let resized = 0

    for (const [i, n] of sorted.entries()) {
      const [w, h] = sizes[i]
      expect(n.w, `note ${i} width`).toBeGreaterThanOrEqual(Math.max(300, w * 0.8))
      expect(n.w, `note ${i} width`).toBeLessThanOrEqual(w * 1.2)
      expect(n.h, `note ${i} height`).toBeGreaterThanOrEqual(Math.max(100, h * 0.7))
      expect(n.h, `note ${i} height`).toBeLessThanOrEqual(h * 1.3)

      if (n.w !== w || n.h !== h) {
        expect(n).toMatchObject({ baseW: w, baseH: h })
        resized++
      } else {
        expect(n).not.toHaveProperty('baseW')
      }
    }

    expect(resized).toBeGreaterThan(0)
  })

  it('a resized note keeps its size range from the size the user gave it', async () => {
    // Sorted before into 340x120: the range is still around 300x100, so the note can grow to 360 wide, not 408.
    const note = makeNote({ w: 340, h: 120, baseW: 300, baseH: 100 })
    const app = await boot([note])

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    // Alone, it has no hole to fill: it gets back its own size.
    const [sorted] = app.storedNotes()
    expect(sorted).toMatchObject({ x: 10, y: 10, w: 300, h: 100 })
    expect(sorted).not.toHaveProperty('baseW')
  })

  it('never makes a note so small that its text needs a scrollbar', async () => {
    // jsdom has no layout: the editor's height, measured with `height: auto`, is 20px per line of 10px wide
    // characters, plus its 10px padding top and bottom (the editor is 20px narrower than the note inside).
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'offsetHeight')
    const textHeight = (length, width) => Math.ceil((length * 10) / (width - 20)) * 20 + 20
    Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        if (this.classList.contains('note-editor') && this.style.height === 'auto') {
          return Math.max(80, textHeight(this.textContent.length, parseFloat(this.style.width)))
        }
        return 0
      },
    })

    try {
      // Notes whose text fills 70% to 100% of them: those that are full cannot get narrower or shorter.
      const sizes = randomSizes(22, 14, { wMax: 450, hMax: 300 })
      const notes = sizes.map(([w, h], i) => {
        const lines = Math.max(1, Math.floor((((h - 40) / 20) * (7 + (i % 4))) / 10))
        const msg = 'x'.repeat(Math.floor(((w - 20) / 10) * lines))
        return makeNote({ w, h, msg, x: (97 * i) % 1200, y: (61 * i) % 500 })
      })
      const app = await boot(notes)
      await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
      await app.mouse('mouseup', null)

      const sorted = app.storedNotes()
      expectPacked(sorted, 1550, 900)

      for (const n of sorted) {
        expect(n.h - 20, `${n.w}x${n.h}`).toBeGreaterThanOrEqual(textHeight(n.msg.length, n.w))
      }

      // Some note got narrower: its text then needs more lines, so it got at least that much taller.
      expect(sorted.some((n) => n.w < n.baseW)).toBe(true)
    } finally {
      Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', descriptor)
    }
  })

  it('trims blank space at the start and end of each note before sorting', async () => {
    const notes = [
      makeNote({ msg: '<div><br></div>\u00a0 hello <b>world </b> <br><div><br></div><div> </div>' }),
      makeNote({ msg: '<br><img src="a.png"><br><br>' }),
      makeNote({ msg: 'line one<div>line two</div><div><br></div>' }),
      makeNote({ msg: 'unchanged<div>two</div>' }),
      makeNote({ msg: '' }),
    ]
    const app = await boot(notes)

    await app.mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })
    await app.mouse('mouseup', null)

    expect(app.storedNotes().map((n) => n.msg)).toEqual([
      'hello <b>world</b>',
      '<img src="a.png">',
      'line one<div>line two</div>',
      'unchanged<div>two</div>',
      '',
    ])
    expect(app.noteEl(notes[0].id).querySelector('.note-editor').innerHTML).toBe('hello <b>world</b>')
  })

  it.each([
    // Its text needs 500px: the note gets just tall enough (plus the 20px top bar), and that is its own height.
    ['grows to show all its text', 500, 520],
    // Pulled taller than its text, it shrinks back to fit it.
    ['shrinks to its text', 150, 170],
    // Never taller than the screen (900px less the margins): its text still scrolls.
    ['grows no taller than the screen', 2000, 880],
  ])('a note first gets just tall enough for its text: %s', async (_, textHeight, height) => {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        return this.classList.contains('note-editor') && this.style.height === 'auto' ? textHeight : 0
      },
    })

    try {
      const { sorted } = await sortSizes([[400, 200]])

      expect(sorted[0]).toMatchObject({ x: 10, y: 10, w: 400, h: height })
      expect(sorted[0]).not.toHaveProperty('baseH')
    } finally {
      Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', descriptor)
    }
  })
})
