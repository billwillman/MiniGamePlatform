const el = (s) => document.querySelector(s)
const modeButtons = [...document.querySelectorAll('[data-mode]')]
const input = el('input'),
  submit = el('[type=submit]'),
  link = el('a'),
  out = el('output')
let mode = 'unity'
const size = (n) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(2) + ' MiB'
function clear() {
  if (link.hasAttribute('href')) URL.revokeObjectURL(link.href)
  link.hidden = true
  link.removeAttribute('href')
  out.textContent = ''
}
function select() {
  clear()
  const file = input.files[0]
  el('#name').textContent = file ? file.name + ' · ' + size(file.size) : '点击选文件或拖到这里'
  submit.disabled = !file || !file.size || file.size > 64 * 1048576
  if (file && submit.disabled) out.textContent = '请选择非空且不超过 64 MiB 的文件'
}
function configure(next) {
  mode = next
  const join = mode === 'restore'
  modeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)))
  input.accept = join ? '.zip' : '.wasm,.zip'
  input.value = ''
  el('#type').textContent = (join ? '分片 ZIP' : '.wasm 或含单个 .wasm 的 ZIP') + ' · 最多 64 MiB'
  el('#info').textContent = join
    ? '支持本工具生成的 ZIP、星环点亮压缩包和月球接力轻量包。只还原运行文件，无法还原源工程。'
    : (mode === 'unity'
        ? 'Unity 每片按 4 MiB 起分，使用 part- 前缀。'
        : 'Godot 每片按 4,930,000 字节起分，使用 runtime- 前缀。') +
      ' 压缩后超过 1 MiB 的分片会继续拆小。'
  submit.textContent = join ? '还原文件' : '生成分片'
  select()
}
modeButtons.forEach((b) => (b.onclick = () => configure(b.dataset.mode)))
input.onchange = select
el('form').onsubmit = async (e) => {
  e.preventDefault()
  const file = input.files[0]
  if (!file || submit.disabled) return
  clear()
  const controls = [...modeButtons, submit, input]
  controls.forEach((b) => (b.disabled = true))
  out.textContent = '正在本机处理并校验，请稍候…'
  try {
    const response = await fetch('/' + mode, { method: 'POST', body: file })
    if (!response.ok) throw Error(await response.text())
    const info = JSON.parse(response.headers.get('X-Parts'))
    const blob = await response.blob()
    link.href = URL.createObjectURL(blob)
    link.download = info.engine + (mode === 'restore' ? '-restored' : '-parts') + '.zip'
    link.hidden = false
    out.textContent =
      info.parts +
      ' 片 · 原始 Wasm ' +
      size(info.bytes) +
      ' · 输出 ' +
      size(blob.size) +
      '。' +
      (info.verified ? '校验通过。' : '原包无清单，请对照原文件。') +
      ' SHA-256 ' +
      info.sha256
  } catch (error) {
    out.textContent = '处理失败。' + error.message
  } finally {
    controls.forEach((b) => (b.disabled = false))
  }
}
configure(mode)
