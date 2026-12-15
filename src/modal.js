const modal = {}

modal.hide = () => {
  window.modal.classList.remove('modal-show')
}

modal.show = (content) => {
  window.modal_content.innerHTML = content
  window.modal.classList.add('modal-show')
}

window.modal.addEventListener('click', ({ target }) => {
  if (target.id === 'modal') {
    modal.hide()
  }
})

export default modal
