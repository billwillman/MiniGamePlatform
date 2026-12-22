import { createHash } from 'node:crypto'
import { lstat, readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const text = (v) =>
  typeof v === 'string' && v.trim().length > 0 && !/^(?:todo|tbd|n\/a|待填|示例|-)$/i.test(v.trim())
const pos = (v) => Number.isFinite(v) && v > 0
const count = (v) => Number.isSafeInteger(v) && v > 0
const nonnegative = (v) => Number.isFinite(v) && v >= 0
const trueFields = (entry, list) => list.every((k) => entry?.[k] === true)
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const fieldLabels = {
  goals: '目标地区、容量与设备预算',
  roster: '独立主值、备值与复核人',
  android: 'Android 真机',
  ios: 'iOS 真机',
  rooms: '跨网络联机与恢复',
  capacity: '目标地区混合压力',
  cloud: '云端资源、邮件与告警',
  restore: '异地恢复与存档对账',
  canary: '真实灰度与回滚',
  duty: '值班交接与升级演习',
  rights: '游戏、媒体及引擎授权',
  unity: 'Unity WebGL 实包',
}
const phonePlatforms = ['android', 'ios']
export function dimensions(sample) {
  if (!Array.isArray(sample?.viewports)) return false
  const sizes = sample.viewports.map((s) => typeof s === 'string' && /^([1-9]\d*) × ([1-9]\d*)$/.exec(s))
  return sizes.some((p) => p && +p[1] < +p[2]) && sizes.some((p) => p && +p[1] > +p[2])
}
export function frameSample(sample, snapshot, minSeconds) {
  return (
    sample?.schema === 'flipplay.device.v1' &&
    sample.game === 'webgl' &&
    sample.snapshot === snapshot &&
    ['webgpu', 'webgl2', 'webgl', 'canvas2d'].includes(sample.renderer) &&
    dimensions(sample) &&
    count(sample.frames) &&
    pos(sample.seconds) &&
    sample.seconds >= minSeconds &&
    pos(sample.firstDrawMs) &&
    pos(sample.readyMs) &&
    pos(sample.fps) &&
    Math.abs(sample.frames / sample.seconds - sample.fps) <= Math.max(1, sample.fps * 0.03) &&
    pos(sample.frameP95Ms) &&
    pos(sample.frameP99Ms) &&
    sample.frameP99Ms >= sample.frameP95Ms
  )
}
export async function privateInputs(dir) {
  const result = {}
  if (!dir) return result
  for (const key of ['field', ...phonePlatforms]) {
    const path = join(dir, key + '.json')
    try {
      const info = await lstat(path)
      if (!info.isFile() || info.size > 256 * 1024) continue
      const bytes = await readFile(path)
      result[key] = {
        value: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')),
        hash: digest(bytes),
      }
    } catch {
      /* Never surface private paths or malformed file contents. */
    }
  }
  return result
}
export async function template(dir, buildId, snapshot) {
  const data = JSON.parse(await readFile('Server/deploy/p28-field.example.json', 'utf8'))
  for (const item of Object.values(data))
    if (item && typeof item === 'object' && 'buildId' in item) item.buildId = buildId
  Object.assign(data, { buildId, snapshot })
  const target = join(dir, 'templates', buildId)
  await mkdir(target, { recursive: true })
  await writeFile(join(target, 'field.json'), JSON.stringify(data, null, 2) + '\n', {
    flag: 'wx',
  }).catch((e) => {
    if (e.code !== 'EEXIST') throw e
  })
  return target
}

// The public report contains fixed labels only. No model names, staff names or evidence locations.
export function fieldChecks(inputs, buildId, snapshot, policy, now = Date.now()) {
  const f = inputs?.field?.value,
    g = f?.goals,
    r = f?.roster
  const active =
    /^[a-f0-9]{64}$/.test(snapshot) &&
    /^[a-f0-9]{64}$/.test(buildId) &&
    f?.schema === 'flipplay.field.v2' &&
    f?.buildId === buildId &&
    f.snapshot === snapshot
  const fresh = (date) =>
    text(date) &&
    Number.isFinite(Date.parse(date)) &&
    Date.parse(date) <= now &&
    now - Date.parse(date) <= policy.maxAgeHours * 3600000
  const people = [r?.primary, r?.backup, r?.reviewer]
  const unique = new Set(people.filter(text).map((p) => p.trim().toLowerCase())).size === 3
  const results = {}
  results.roster = unique
  results.goals =
    text(g?.region) &&
    count(g?.peakUsers) &&
    count(g?.roomPlayers) &&
    g.roomPlayers <= g.peakUsers &&
    pos(g.startsPerSecond) &&
    pos(g.p95Ms) &&
    pos(g.p99Ms) &&
    g.p95Ms <= g.p99Ms &&
    nonnegative(g.errorRatePct) &&
    g.errorRatePct < 100 &&
    pos(g.rtoSeconds) &&
    nonnegative(g.rpoSeconds) &&
    pos(g.minFps) &&
    pos(g.frameP99Ms) &&
    pos(g.peakMiB) &&
    typeof g.unityWebGL === 'boolean'
  for (const os of phonePlatforms) {
    const input = inputs?.[os],
      s = input?.value,
      meta = f?.[os]
    results[os] = !!(
      results.goals &&
      meta?.buildId === buildId &&
      meta?.physical === true &&
      [meta.model, meta.browser, meta.os, meta.operator, meta.reference].every(text) &&
      pos(meta.processPeakMiB) &&
      meta.processPeakMiB <= g.peakMiB &&
      /^[a-f0-9]{64}$/.test(input?.hash) &&
      input.hash === meta.sha256 &&
      inputs.android?.hash !== inputs.ios?.hash &&
      (inputs.android?.value?.recorded !== inputs.ios?.value?.recorded ||
        inputs.android?.value?.frames !== inputs.ios?.value?.frames) &&
      fresh(s?.recorded) &&
      s?.simulated !== true &&
      frameSample(s, snapshot, policy.minimumSeconds) &&
      count(s.offline) &&
      count(s.backgrounds) &&
      s.fps >= g.minFps &&
      s.frameP99Ms <= g.frameP99Ms
    )
  }
  const base = (item) =>
    item?.buildId === buildId &&
    item.passed === true &&
    text(item.operator) &&
    text(item.reference) &&
    fresh(item.observedAt)
  const c = f?.capacity,
    z = f?.restore,
    y = f?.canary,
    u = f?.rooms
  results.rooms =
    base(u) &&
    trueFields(u, ['crossNetwork', 'networkSwitch', 'reconnected', 'eventsRecovered']) &&
    u.settlements === 1 &&
    count(u.participants) &&
    u.participants >= 2
  results.capacity =
    results.goals &&
    base(c) &&
    c.region === g.region &&
    trueFields(c, ['trialBacklog', 'cacheCold']) &&
    pos(c.seconds) &&
    c.seconds >= policy.minimumSeconds &&
    count(c.peakUsers) &&
    c.peakUsers >= g.peakUsers &&
    count(c.roomPlayers) &&
    c.roomPlayers >= g.roomPlayers &&
    c.roomPlayers <= c.peakUsers &&
    pos(c.startsPerSecond) &&
    c.startsPerSecond >= g.startsPerSecond &&
    nonnegative(c.errorRatePct) &&
    c.errorRatePct <= g.errorRatePct &&
    pos(c.p95Ms) &&
    c.p95Ms <= g.p95Ms &&
    pos(c.p99Ms) &&
    c.p99Ms >= c.p95Ms &&
    c.p99Ms <= g.p99Ms
  results.cloud =
    base(f?.cloud) && trueFields(f.cloud, ['https', 'objects', 'cdn', 'mail', 'alertsReceived'])
  results.restore =
    results.goals &&
    base(z) &&
    trueFields(z, ['otherSite', 'objectHashes', 'saveVerified', 'obsoleteSessionsRejected']) &&
    pos(z.rtoSeconds) &&
    z.rtoSeconds <= g.rtoSeconds &&
    nonnegative(z.rpoSeconds) &&
    z.rpoSeconds <= g.rpoSeconds
  results.canary =
    base(y) &&
    count(y.peakPercent) &&
    y.peakPercent <= 10 &&
    trueFields(y, ['rollback', 'writesReconciled']) &&
    y.finalPercent === 0 &&
    pos(y.minutes) &&
    y.minutes >= policy.minimumCanaryMinutes
  results.duty =
    unique &&
    base(f?.duty) &&
    f.duty.operator === r.reviewer &&
    trueFields(f.duty, ['primaryAck', 'backupAck', 'reviewerConfirmed', 'escalationTested'])
  results.rights = base(f?.rights) && trueFields(f.rights, ['games', 'media', 'engines'])
  results.unity =
    results.goals &&
    (g.unityWebGL === false ||
      (base(f?.unity) && text(f.unity.version) && trueFields(f.unity, ['touch', 'suspendResume'])))
  return Object.entries(fieldLabels).map(([key, label]) => ({
    key,
    label,
    status:
      !active || !results[key] ? 'pending' : key === 'unity' && !g.unityWebGL ? 'excluded' : 'verified',
  }))
}
