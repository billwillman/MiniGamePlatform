const escape = (v) =>
  String(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const number = (n) => n.toLocaleString('en-US')
const metric = (label, figure, caption) =>
  `<article><small>${label}</small><b>${figure}</b><span>${caption}</span></article>`

function local(r) {
  if (r.local !== 'PASS')
    return `<section><h2>本机复核未通过</h2>${r.fails.map((issue) => '<p class="amber">' + escape(issue) + '</p>').join('')}</section>`
  const { hotspot: h, failover: f, recovery: b } = r.server
  const steady = r.phases.find((v) => v.name === 'steady')
  const burst = r.phases.find((v) => v.name === 'burst')
  const phases = [
    ['持续请求', steady],
    ['突发请求', burst],
    ['热点读取', h.reads],
    ['同档写入', h.writes],
    ['单实例重连', f.reconnect],
    ['重启后目录', f.cold],
  ]
  const peak = Math.max(1, ...phases.map(([, v]) => v.p99))
  return `<div class="grid">
 ${metric('持续吞吐 · 请求/秒', number(steady.rps), steady.parallel + ' 路并发 · ' + steady.seconds + ' 秒')}
 ${metric('突发吞吐 · 请求/秒', number(burst.rps), burst.parallel + ' 路并发 · ' + burst.seconds + ' 秒')}
 ${metric('对局结算', r.rooms.settled + ' / ' + r.rooms.rooms, r.rooms.players + ' 个模拟账号')}
 ${metric('恢复并重新写档', (b.restoreMs / 1000).toFixed(2) + ' s', b.tables + ' 张表 · ' + b.objects + ' 个文件')}
 </div>
 <div class="columns">
 <section><h2>请求尾延迟</h2><div class="legend">毫秒 <i></i> P95 <i></i> P99</div>
 ${phases.map(([name, v]) => `<div class="bar"><div>${name}<small>${number(v.requests)} 次</small></div><div class="track"><div style="width:${(v.p99 / peak) * 100}%"><div style="width:${(v.p95 / Math.max(1, v.p99)) * 100}%"></div></div></div><b>${v.p95} / ${v.p99}</b></div>`).join('')}
 <p>持续和突发请求共 ${number(steady.errors + burst.errors)} 次错误。${h.lanes} 路热点混测中，${h.committed} 次写入成功，${h.conflicts} 次按预期返回版本冲突，${h.passed} 个试跑任务完成。</p></section>
 <section><h2>故障与恢复</h2><div class="legend">从发出退出指令起算</div><ol>${f.timeline.map(({ ms }, i) => `<li><b>+${number(ms)} ms</b>${['停止一个实例', '存活实例就绪', '恢复双实例', '本局结算一次'][i]}</li>`).join('')}</ol>
 <p>备份用时 ${b.backupMs} ms。恢复到新库后比对文件与数据，旧会话失效，重新登录后存档版本从 ${b.before} 升至 ${b.after}。</p>
 <p>灰度已回到 0%。混合负载核对了 ${number(r.writes)} 次写入。以上均为本机演练。</p></section>
 </div>
 <section><h2>手机模拟</h2><div class="devices">${r.devices
   .map(
     (
       d,
     ) => `<div><h3>${d.engine === 'webkit' ? 'WebKit' : 'Chromium'} <small>${escape(d.sample.viewport)} · ${escape(d.sample.renderer)}</small></h3>
 <strong class="${d.sample.frameP99Ms > 50 ? 'amber' : ''}">${d.sample.fps} FPS</strong>　帧间隔 P99 为 ${d.sample.frameP99Ms} ms
 <p>采样 ${d.sample.seconds} 秒 · ${d.pixels.length} 次画面检查 · ${d.resumeMs.length} 次断网<br>恢复至服务就绪最长 ${Math.max(...d.resumeMs)} ms</p></div>`,
   )
   .join('')}</div>
 <p class="amber">桌面模拟无法确定真机帧率和进程内存。${r.warnings.map((w) => escape(w.game) + ' 首屏 ' + (w.firstBytes / 1048576).toFixed(2) + ' MiB，超过 4 MiB 提醒线。').join('')}</p></section>`
}

export function render(r) {
  const hold = r.release === 'HOLD'
  const pending = r.field.filter((v) => v.status === 'pending').length
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
 <title>FlipPlay · P28 上线复核</title>
 <style>
 *{box-sizing:border-box}body{margin:0;color:#edf1f4;background:#101117;font:15px/1.6 system-ui,sans-serif;--lime:#c4ff4f;--ink:#aaafbd;--line:#363942}main{max-width:1110px;margin:auto;padding:24px max(14px,env(safe-area-inset-right)) max(50px,env(safe-area-inset-bottom)) max(14px,env(safe-area-inset-left))}
 header,.flex,.legend,li,.items>div{display:flex;gap:12px;align-items:center;justify-content:space-between}header{border-bottom:1px solid var(--line);padding-bottom:16px;color:var(--lime);font-size:21px;font-weight:850;font-style:italic}header span{font:13px monospace;color:var(--ink)}
 h1,h2,h3,p{margin:0}h1{font-size:clamp(26px,4.2vw,42px);letter-spacing:-.04em;padding:22px 0 7px}h2{font-size:19px}h3{font-size:17px;margin:12px 0}small,p,footer,article span,.legend{font-size:13px;color:var(--ink)}p{margin-top:12px}strong{color:var(--lime);font-size:21px}b,strong{font-variant-numeric:tabular-nums}em{display:inline-block;background:#342a1e;color:#ffd087;padding:5px 13px;border-radius:30px;font:600 14px system-ui}em.ok{background:#25341c;color:var(--lime)}.amber{color:#ffd087}
 .grid,.columns,.devices,.items{display:grid;gap:14px;grid-template-columns:repeat(2,minmax(0,1fr))}.grid{grid-template-columns:repeat(4,minmax(0,1fr));margin:22px 0 0}.items{column-gap:36px;row-gap:0}.items>div{border-bottom:1px solid var(--line);padding:12px 0;font-size:14px}.items small{flex-shrink:0}article,section{background:#1b1d25;border:1px solid #2d303a;border-radius:17px;padding:21px;min-width:0}article b{display:block;font-size:clamp(22px,3vw,32px);line-height:1.55}article:first-child b{color:var(--lime)}
 section,footer{margin-top:16px}ol{padding:0;margin:18px 0}li{justify-content:flex-start;padding:6px 0}li b{color:var(--lime);width:97px;font-size:13px}.legend{justify-content:flex-start;margin:4px 0 16px;font-size:12px}i{background:var(--lime);width:12px;height:8px;border-radius:4px}i+i{background:#a990ff}
 .bar{display:grid;grid-template-columns:80px 1fr 76px;gap:10px;align-items:center;font-size:13px;margin:9px 0}.bar small{display:block;font-size:11px}.bar b{text-align:right}.track,.track div{height:9px;border-radius:8px;background:#303340}.track>div{background:#a990ff}.track div div{background:var(--lime)}
 summary{-webkit-tap-highlight-color:transparent;display:flex;align-items:center;justify-content:space-between;font-size:18px;font-weight:bold;cursor:pointer;min-height:46px}summary::-webkit-details-marker{display:none}summary:after{content:'展开 ＋';font-size:14px;color:var(--lime)}details[open] summary:after{content:'收起 －'}footer{overflow-wrap:anywhere}
 @media(max-width:760px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.columns,.devices,.items{grid-template-columns:1fr}article,section{padding:15px}.grid,.columns{gap:9px}.columns{row-gap:0}.devices>div+div{border-top:1px solid var(--line)}main{padding-top:13px}}
 @media(max-width:410px){article{padding:10px}article small,article span{font-size:11px}.bar{grid-template-columns:70px 1fr 70px;gap:6px}summary{font-size:16px}.items>div{font-size:13px}header span{font-size:11px}}
 </style></head><body><main>
 <header>FlipPlay <span>P28 / ${escape(r.buildId.slice(0, 12))}</span></header>
 <h1>上线复核</h1><em class="${r.local === 'PASS' ? 'ok' : ''}">本机${r.local === 'PASS' ? '通过' : '未通过'}</em> <em>${hold ? '暂缓放量' : '等待人工决策'}</em>
 <p>${escape(r.reviewed.slice(0, 16).replace('T', ' '))} UTC　·　仅本机复核</p>
 ${local(r)}
 <section><details open><summary>现场复核 · ${pending} 项待补</summary><div class="items">${r.field.map((v) => `<div>${escape(v.label)}<small class="${v.status === 'pending' ? 'amber' : ''}">${{ pending: '待补', verified: '记录齐全', excluded: '本次不含' }[v.status]}</small></div>`).join('')}</div>
 <p>检查范围包括记录完整性、时效与预算。原始记录、设备来源和签字由独立复核人核实。</p></details></section>
 <footer>构建　${escape(r.buildId)}<br>游戏　${escape(r.snapshot || '待核对')}</footer></main></body></html>`
}
