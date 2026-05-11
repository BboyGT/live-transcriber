const lines     = document.getElementById('lines')
const waiting   = document.getElementById('waiting')
const dotLive   = document.getElementById('dot-live')
const btnClose  = document.getElementById('btn-close')

let interimEl = null
let hasStarted = false
let lineCount = 0

btnClose.addEventListener('click', () => window.overlayAPI.close())

window.overlayAPI.onTranscriptLine(({ text, type }) => {
  if (!hasStarted) {
    waiting.remove()
    hasStarted = true
    dotLive.classList.add('active')
  }

  if (type === 'status') {
    if (interimEl) {
      interimEl.textContent = text
    } else {
      interimEl = document.createElement('div')
      interimEl.className = 'line interim'
      interimEl.textContent = text
      lines.appendChild(interimEl)
    }
    lines.scrollTop = lines.scrollHeight
    return
  }

  if (type === 'interim') {
    if (!interimEl) {
      interimEl = document.createElement('div')
      interimEl.className = 'line interim'
      lines.appendChild(interimEl)
    }
    interimEl.textContent = text
  } else {
    if (interimEl) { interimEl.remove(); interimEl = null }
    const el = document.createElement('div')
    el.className = 'line final'
    el.textContent = text
    lines.appendChild(el)

    lineCount++
    const all = lines.querySelectorAll('.line.final')
    if (all.length > 6) all[0].remove()
  }

  lines.scrollTop = lines.scrollHeight
})
