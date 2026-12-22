import { LocalDevice, type Topic, type Transport } from '@mini/web-shared'
import '../ui/device-lab.css'

export function deviceLab() {
  const shell = document.createElement('main')
  shell.className = 'device-lab'
  shell.innerHTML = `<header><a href="/">← 回到游戏</a><button id="swap">切换账号 A</button></header>
 <h1>双端联调 <small>本机模拟</small></h1>
 <p>在同一浏览器打开两个页面，选择相同通道和配对码。只使用测试账号，不会请求硬件权限或发送系统通知。</p>
 <section><h2>01 · 设备连接</h2>
 <label><input id="allow" type="checkbox"> 允许本次模拟连接和消息</label>
 <div><select id="kind" aria-label="模拟通道"><option value="ble">蓝牙</option><option value="lan">局域网</option></select>
 <input id="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" aria-label="六位配对码"><button id="pair">配对</button></div>
 <div><button id="confirm">确认对端</button><button id="leave">断开</button><button id="send">发送向右</button></div>
 <output id="status" aria-live="polite"></output></section>
 <section><h2>02 · 消息偏好</h2>
 <div><label><input type="checkbox" data-topic="release"> 上新</label><label><input type="checkbox" data-topic="friend"> 好友</label><label><input type="checkbox" data-topic="match"> 对局</label></div>
 <div><button id="push">模拟好友消息</button><button id="repeat">重复投递</button></div>
 <output id="inbox" aria-live="polite"></output></section>`
  document.body.replaceChildren(shell)
  const item = <T extends HTMLElement = HTMLButtonElement>(id: string) =>
    shell.querySelector<T>('#' + id)!
  const allow = item<HTMLInputElement>('allow'),
    code = item<HTMLInputElement>('code')
  const topics = Array.from(shell.querySelectorAll<HTMLInputElement>('[data-topic]'))
  const labels = {
    idle: '未连接',
    waiting: '等待另一端加入',
    confirm: '请在两端确认',
    connected: '已连接',
    expired: '连接已超时',
    blocked: '权限不足或通道不可用',
  }
  let inbox = 0,
    seq = 0,
    received = 0,
    second = false
  const device = new LocalDevice('local-demo/v1', (move) => {
    if (move) received++
    refresh()
  })
  const freshCode = () => {
    code.value = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 900000))
  }
  function refresh() {
    item('send').disabled = device.state !== 'connected'
    item('confirm').disabled = device.state !== 'confirm'
    item('pair').disabled = !allow.checked || !/^\d{6}$/.test(code.value)
    item('leave').disabled = !['connected', 'waiting', 'confirm'].includes(device.state)
    for (const input of topics) {
      input.disabled = !allow.checked
      input.checked = device.topics.has(input.dataset.topic as Topic)
    }
    item('status').textContent = labels[device.state] + ' · 收到动作 ' + received
    item('inbox').textContent = '收到好友消息 ' + inbox + ' 条'
    item('swap').textContent = '切换账号 · 当前 ' + (second ? 'B' : 'A')
    item('push').disabled = !allow.checked
    item('repeat').disabled = !allow.checked || !seq
  }
  function clear() {
    allow.checked = false
    inbox = seq = received = 0
    freshCode()
    device.reset()
  }
  item('swap').onclick = () => {
    second = !second
    clear()
  }
  allow.onchange = () => {
    if (!allow.checked) clear()
    device.authorize(allow.checked)
  }
  code.oninput = () => device.disconnect()
  item('kind').onchange = () => device.disconnect()
  item('pair').onclick = () =>
    device.pair(item<HTMLSelectElement>('kind').value as Transport, code.value)
  item('confirm').onclick = () => device.confirm()
  item('leave').onclick = () => device.disconnect()
  item('send').onclick = () => device.move('right')
  topics.forEach(
    (input) => (input.onchange = () => device.subscribe(input.dataset.topic as Topic, input.checked)),
  )
  function deliver() {
    if (device.receive('friend', 'f-' + seq)) inbox++
    refresh()
  }
  item('push').onclick = () => {
    seq++
    deliver()
  }
  item('repeat').onclick = deliver
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) device.disconnect()
  })
  window.addEventListener('pagehide', clear)
  clear()
}
