import storage from './core/storage'

const bookmark = {
  bookmarkBarElement: window.bookmark_bar,
}

const stateKey = (parentId) => `bookmark:parent:${parentId}`

/**
 * HTML of one bookmark. A folder renders as its own group, after the current one.
 * @param  {Object} node
 * @return {string}
 */
bookmark.create = (node) => {
  const { url, title, children } = node

  if (children) {
    setTimeout(() => bookmark.render(node))
    return ''
  }

  return `
    <a class="item" href="${url}">
        <img src="${chrome.runtime.getURL('/_favicon/')}?pageUrl=${url}">
        <div class="title">${title}</div>
    </a>`
}

/**
 * HTML of a group of bookmarks, open or closed as last toggled.
 * @param  {Object} node
 * @return {string}
 */
bookmark.createParent = (node) => {
  const label = node.title
  const childs = node.children.map(bookmark.create).join('')
  const parentId = `${label}-${node.parentId || 'root'}`
  const status = storage[stateKey(parentId)] || 'open'

  return `
    <div class="parent ${status}">
        <div class="parent-header" data-parent-id="${parentId}">
            <span class="icon icon-folder"></span>
            <div class="label">${label}</div>
        </div>
        <div class="stopgrap"></div>
        <div class="parent-childs">${childs}</div>
    </div>`
}

/**
 * Append a group to the bookmark bar.
 * @param  {Object}  node
 * @param  {Boolean} [clear=false] empty the bar first
 */
bookmark.render = (node, clear = false) => {
  if (clear) {
    bookmark.bookmarkBarElement.innerHTML = ''
  }

  // insertAdjacentHTML, not `innerHTML +=`: the groups already there are not re-parsed (and their icons
  // not reloaded) for every folder.
  bookmark.bookmarkBarElement.insertAdjacentHTML('beforeend', bookmark.createParent(node))
}

/**
 * Open or close a group, and remember it.
 * @param  {HTMLElement} header the group's .parent-header
 */
bookmark.toggleOpenParent = (header) => {
  const key = stateKey(header.getAttribute('data-parent-id'))
  const open = storage[key] === 'close' ? 'open' : 'close'
  storage[key] = open
  header.parentNode.className = `parent ${open}`
}

bookmark.fetch = () => {
  chrome.topSites.get((tops) => {
    bookmark.render({ children: tops, title: 'Most visited' }, true)

    chrome.bookmarks.getTree((bookmarks) => {
      bookmark.render(bookmarks[0].children[0])
    })
  })
}

// The bar opens on hover of a 1px strip at the right edge, easy to hit only when the screen edge stops the
// mouse. In a small window the mouse runs past it, and a page sees no mouse outside its window, so instead:
// leaving the window within EDGE px of the right edge and coming back there within RETURN_MS opens the bar.
const EDGE = 100
const RETURN_MS = 2000

bookmark.watchEdge = () => {
  const bar = window.r_snack
  let lastX = null
  let leftAt = null

  document.addEventListener('mouseout', ({ relatedTarget }) => {
    if (!relatedTarget && lastX !== null && lastX >= window.innerWidth - EDGE) {
      leftAt = Date.now()
    }
  })

  document.addEventListener('mousemove', ({ clientX, target }) => {
    const nearEdge = clientX >= window.innerWidth - EDGE

    if (leftAt !== null) {
      if (nearEdge && Date.now() - leftAt <= RETURN_MS) {
        bar.classList.add('open')
      }

      leftAt = null
    } else if (!nearEdge && !bar.contains(target)) {
      bar.classList.remove('open')
    }

    lastX = clientX
  })
}

bookmark.boot = () => {
  bookmark.watchEdge()

  bookmark.bookmarkBarElement.addEventListener('click', ({ target }) => {
    const header = [target, target.parentNode].find((el) => el.hasAttribute?.('data-parent-id'))

    if (header) {
      bookmark.toggleOpenParent(header)
    }
  })

  for (const change of ['onCreated', 'onRemoved', 'onChanged', 'onMoved']) {
    chrome.bookmarks[change].addListener(bookmark.fetch)
  }

  bookmark.fetch()
}

export default bookmark
