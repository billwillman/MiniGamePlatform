import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

async function json(dir, name) {
  try {
    return JSON.parse(await readFile(join(dir, name + '.json'), 'utf8'))
  } catch {
    return null
  }
}
const positive = (n) => Number.isFinite(n) && n > 0
export async function review(
  dir,
  buildId,
  field = process.env.P10_FIELD_DIR,
  p20 = false,
  p19 = false,
  p27 = false,
) {
  const policy = await json('Server/deploy', 'p10-policy')
  const limits = policy.local
  const fails = [],
    pending = []
  const data = async (name) => {
    const report = await json(dir, name)
    const age = Date.now() - Date.parse(report?.end)
    if (
      report?.complete !== true ||
      report.buildId !== buildId ||
      !(age >= 0 && age <= limits.maxAgeHours * 3600000)
    ) {
      fails.push(name + ' 缺失、不完整、构建不一致或已过期')
      return null
    }
    return report.result
  }
  if (p20 && !(await data('platform'))?.passed)
    fails.push('P11–P18 集成或 P20 许愿、投诉与多语言检查未通过')
  if (p27) {
    for (const key of ['community', 'sdk', 'multiplayer']) {
      const task = await data(key)
      if (!task?.passed) fails.push(key + ' 集成验收未完成')
      if (
        key === 'sdk' &&
        !['skyline', 'moonhop'].every((id) =>
          task?.packages?.some(
            (p) => p.id === id && p.resumed && p.interactiveMs > 0 && !p.errors.length,
          ),
        )
      )
        fails.push('独立引擎样例不足两款')
    }
  }
  if (p19) {
    const rooms = await data('rooms')
    if (
      !rooms?.passed ||
      !rooms.simulatedMobile ||
      rooms.nodes !== 2 ||
      rooms.players !== 128 ||
      rooms.rooms !== 64 ||
      rooms.settled !== 64 ||
      rooms.moves?.requests !== 448 ||
      rooms.matching?.requests !== 128 ||
      rooms.fanout?.requests !== 48
    )
      fails.push('P19 跨实例匹配、观战、手机模拟或结算未通过')
    for (const name of ['matching', 'moves', 'fanout']) {
      const item = rooms?.[name]
      if (
        !positive(item?.p95) ||
        item.p95 > limits.maxEndpointP95Ms ||
        item.p99 < item.p95 ||
        !positive(item.p99) ||
        item.p99 > limits.maxEndpointP99Ms
      )
        fails.push('联机 ' + name + ' 延迟超出预算或未测')
    }
  }
  const cap = await data('capacity')
  const devices = await data('mobile')
  if (
    !cap?.reconciled ||
    !cap.rollback ||
    !cap.failover ||
    !cap.writes ||
    cap.users !== 8 ||
    JSON.stringify(cap.distribution) !== '[0,1,5,10,0]'
  )
    fails.push('存档、灰度或恢复校验未通过')
  for (const name of ['warm', 'steady', 'burst']) {
    const phase = Array.isArray(cap?.phases) && cap.phases.find((p) => p.name === name)
    if (!phase || phase.errors > limits.maxErrors || !phase.pool?.lockSamples || phase.pool.missed)
      fails.push(name + ' 请求错误或监控采样不完整')
    if (
      name === 'steady' &&
      !(phase?.seconds >= limits.minSteadySeconds && phase.parallel >= limits.minSteadyClients)
    )
      fails.push('持续测试时长或客户端数不足')
    if (name === 'burst' && !(phase?.parallel >= limits.minBurstClients)) fails.push('突发客户端数不足')
    for (const route of [
      'catalog',
      'game',
      'save',
      'saveRead',
      'me',
      'history',
      'career',
      'leaderboard',
    ]) {
      const item = phase?.endpoints?.[route]
      if (
        !(
          item?.requests > 0 &&
          item.errors <= limits.maxErrors &&
          item.p95 >= 0 &&
          item.p95 <= limits.maxEndpointP95Ms &&
          item.p99 >= item.p95 &&
          item.p99 <= limits.maxEndpointP99Ms
        )
      )
        fails.push(name + ' / ' + route + ' 超出本地预算或未测')
    }
  }
  for (const engine of ['chromium', 'webkit']) {
    const item = Array.isArray(devices) && devices.find((d) => d.engine === engine)
    if (!item?.simulated || !positive(item.sample?.frames) || item.sample.snapshot !== cap?.snapshot)
      fails.push('缺少同一游戏版本的 ' + engine + ' 手机模拟结果')
  }
  const ops = field ? await json(field, 'field') : null
  const match = !!ops && ops.buildId === buildId
  for (const platform of ['android', 'ios']) {
    const phone = field ? await json(field, platform) : null
    const evidence = ops?.[platform]
    if (
      !match ||
      typeof evidence?.model !== 'string' ||
      !evidence.model.trim() ||
      evidence.physical !== true ||
      !positive(evidence.processPeakMiB) ||
      !positive(phone?.fps) ||
      !positive(phone?.frameP99Ms) ||
      phone.schema !== 'flipplay.device.v1' ||
      phone.snapshot !== cap?.snapshot ||
      phone.seconds < policy.physicalMinimumSeconds ||
      !positive(phone.seconds) ||
      !positive(phone.firstDrawMs) ||
      !positive(phone.readyMs) ||
      !Array.isArray(phone.viewports) ||
      !phone.viewports.some((v) => /^\d+ × \d+$/.test(v) && +v.split(' × ')[0] < +v.split(' × ')[1]) ||
      !phone.viewports.some((v) => /^\d+ × \d+$/.test(v) && +v.split(' × ')[0] > +v.split(' × ')[1])
    )
      pending.push(platform + ' 真机验收')
  }
  for (const [key, title] of Object.entries({
    ...(p19 ? { rooms: '跨网络双机对战、移动切网、事件流与故障恢复' } : {}),
    cloud: '云端资源、邮件和监控联调',
    capacity: '目标地区容量与延迟预算',
    restore: '备份恢复和故障通知',
    canary: '真实灰度与回退验证',
  })) {
    if (
      !match ||
      ops[key]?.passed !== true ||
      typeof ops[key]?.evidence !== 'string' ||
      !ops[key].evidence.trim()
    )
      pending.push(title)
  }
  return {
    buildId,
    ...(p27
      ? { phase: 'P27', scope: 'P11–P27 集成、创作者试跑与分析、移动端、双人及四人联机' }
      : p19
        ? { phase: 'P19', scope: 'P11–P20 平台、单机游戏与双人回合制联机' }
        : p20
          ? { phase: 'P20', scope: '单机游戏与平台功能，不含 P19 联机' }
          : {}),
    reviewed: new Date().toISOString(),
    local: fails.length ? 'FAIL' : 'PASS',
    release: fails.length || pending.length ? 'HOLD' : 'REVIEW_REQUIRED',
    fails,
    pending,
  }
}
