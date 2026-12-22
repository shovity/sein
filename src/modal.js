const modal = {}

modal.hide = () => {
  window.modal.classList.remove('modal-show')
}

// Shows `node` (an element, never html: what the modal shows comes from notes, which are data).
modal.show = (node) => {
  window.modal_content.replaceChildren(node)
  window.modal.classList.add('modal-show')
}

window.modal.addEventListener('click', ({ target }) => {
  if (target.id === 'modal') {
    modal.hide()
  }
})

export default modal
