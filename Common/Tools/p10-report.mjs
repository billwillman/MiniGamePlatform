import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
const safe = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const count = (n) => Number(n).toLocaleString('en-US')
const labels = {
  catalog: '目录',
  game: '游戏 HTML',
  me: '身份',
  history: '最近玩过',
  saveRead: '读取存档',
  save: '写入存档',
  career: '战绩',
  leaderboard: '榜单',
}
const stages = { warm: '预热', steady: '持续负载', burst: '突发负载' }
export async function renderReport(folder, verdict) {
  const valid = verdict.local === 'PASS'
  const phases = valid
    ? JSON.parse(await readFile(join(folder, 'capacity.json'), 'utf8')).result.phases
    : []
  const total = (k) => phases.reduce((s, p) => s + p[k], 0)
  const body = phases
    .map((p) => {
      const items = Object.entries(p.endpoints).sort((a, b) => b[1].p99 - a[1].p99)
      const max = Math.max(1, ...items.map(([, x]) => x.p99))
      const rows = items
        .map(
          ([key, x]) =>
            `<tr><th>${safe(labels[key] || key)}</th><td>${count(x.requests)}</td><td>${count(x.p50)}</td><td>${count(x.p95)}</td><td><span style="--p:${(100 * x.p99) / max}%">${count(x.p99)}</span></td><td>${count(x.errors)}</td></tr>`,
        )
        .join('')
      return `<details ${p.name === 'steady' ? 'open' : ''}><summary>${safe(stages[p.name])} · ${count(p.parallel)} 路 <small>${count(p.seconds)} 秒 · ${count(p.rps)} 请求/秒</small></summary>
   <table><thead><tr><th>请求</th><th>次数</th><th>P50</th><th>P95</th><th>P99</th><th>错误</th></tr></thead><tbody>${rows}</tbody></table>
   <p>整段 P99 为 ${count(p.p99)} ms。每秒采样，单池最多占用 ${count(p.pool.maxUsed)} 个连接，最多 ${count(p.pool.maxWaiting)} 个请求等待连接。</p></details>`
    })
    .join('')
  const online =
    valid && ['P19', 'P27'].includes(verdict.phase)
      ? JSON.parse(await readFile(join(folder, 'rooms.json'), 'utf8')).result
      : null
  const roomStats = online
    ? `<h2>双人联机专项</h2><p>${count(online.players)} 个模拟账号，${count(online.settled)} 局各结算一次。观战统计从提交落子到收到版本通知。</p><table><thead><tr><th>项目</th><th>样本</th><th>P50</th><th>P95</th><th>P99</th></tr></thead><tbody>${[
        ['匹配', online.matching],
        ['落子', online.moves],
        ['观战', online.fanout],
      ]
        .map(
          ([name, v]) =>
            `<tr><th>${name}</th><td>${count(v.requests)}</td><td>${count(v.p50)}</td><td>${count(v.p95)}</td><td>${count(v.p99)}</td></tr>`,
        )
        .join(
          '',
        )}</tbody></table><p>单位为毫秒。联机专项在两个本机进程上运行，与三进程混合负载分开计量。</p>`
    : ''
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FlipPlay · 上线评审</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101116;color:#f3f4fb;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{width:min(900px,94vw);margin:36px auto 60px}b{color:#bafa4b;letter-spacing:1px}h1{font-size:clamp(26px,4vw,40px);line-height:1.2;margin:12px 0}
p,small,thead{color:#a9afbf}section{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
article,details,aside{background:#1b1d26;border-radius:16px;padding:18px;margin:6px 0;border:1px solid #2c303d}article{font-size:clamp(18px,3vw,30px);font-weight:bold}small{font-size:13px;font-weight:400;display:block}
summary{cursor:pointer;font-weight:700}summary small{float:right}summary::marker{color:#bafa4b}
table{width:100%;border-collapse:collapse;margin:12px 0}th,td{text-align:right;padding:9px 6px;border-bottom:1px solid #30323c}th:first-child{text-align:left;font-weight:500}
span{display:block;background:linear-gradient(to right,#405330 var(--p),transparent var(--p));padding-right:3px}details p{font-size:13px;margin-bottom:0}
aside{border-color:#715035;margin:16px 0}aside strong{color:#ffc07b}ul{padding-left:20px;columns:2;margin:12px 0 0}li{break-inside:avoid}footer{color:#989eaf;font-size:13px}
@media(max-width:580px){main{margin-top:20px}summary small{float:none}table{font-size:12px}article,details,aside{padding:12px 8px}th,td{padding:9px 2px}small{font-size:11px}section{gap:5px}ul{columns:1;font-size:13px}}
</style><main><b>FLIPPLAY　/　${safe(verdict.phase || 'P10')}</b><h1>上线评审</h1>${verdict.phase === 'P27' ? '<p>本机检查涵盖版本试跑、社区与分享、关卡重试、愿望回链、授权离线和双人、四人联机。模拟触控结果与真机验证分别记录。</p>' : verdict.phase === 'P19' ? '<p>覆盖 P11–P20 平台回归及星轨四连的联机、重连、结算和手机模拟。</p>' : verdict.phase === 'P20' ? '<p>范围为单机游戏与平台功能。许愿审核、举报、重复投票、多语言回退和 P11–P18 联调一并检查。本次 P20 评审范围不含联机。</p>' : ''}
<footer>${safe(verdict.reviewed.slice(0, 16).replace('T', ' '))} UTC · 构建 ${safe(verdict.buildId.slice(0, 12))}</footer>
<aside><strong>${verdict.release === 'HOLD' ? '暂缓放量' : '等待人工评审'}</strong>　本机验收${valid ? '通过' : '未通过'}<ul>${[...verdict.fails, ...verdict.pending].map((t) => '<li>' + safe(t) + '</li>').join('')}</ul></aside>
${
  valid
    ? `<section><article><small>本机混合请求</small>${count(total('requests'))}</article><article><small>写入并对账</small>${count(phases.reduce((s, p) => s + p.endpoints.save.requests, 0))}</article><article><small>请求错误</small>${count(total('errors'))}</article></section>
${roomStats}<h2>接口延迟</h2><p>点击各阶段查看分项。延迟单位为毫秒，色条按该阶段最长的 P99 等比显示。</p>${body}<p>两个稳定进程和一个候选进程共用本机 PostgreSQL。客户端按固定间隔循环请求，结果仅供本地回归比较。</p>`
    : ''
}</main></html>`
  await writeFile(join(folder, 'report.html'), html)
}
