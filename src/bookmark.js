import storage from './core/storage'

const bookmark = {
  bookmarkBarElement: window.bookmark_bar,
}

const stateKey = (parentId) => `bookmark:parent:${parentId}`

// Bookmark titles and urls are text, never html.
const escape = (text) =>
  String(text ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]),
  )

// A bookmarklet (`javascript:` url) would run code on this page: it is not shown.
const SCRIPT_URL = /^\s*javascript:/i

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

  if (!url || SCRIPT_URL.test(url)) {
    return ''
  }

  return `
    <a class="item" href="${escape(url)}">
        <img src="${chrome.runtime.getURL('/_favicon/')}?pageUrl=${escape(url)}">
        <div class="title">${escape(title)}</div>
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
  // Only the two states the bar writes: a restored backup can hold anything under this key.
  const status = storage[stateKey(parentId)] === 'close' ? 'close' : 'open'

  return `
    <div class="parent ${status}">
        <div class="parent-header" data-parent-id="${escape(parentId)}">
            <span class="icon icon-folder"></span>
            <div class="label">${escape(label)}</div>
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

bookmark.boot = () => {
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
