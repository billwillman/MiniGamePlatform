import { join } from 'node:path'
import { review } from './p10-review.mjs'
import { read, folder, baseline, methodId } from './p28-measure.mjs'
import { frameSample, fieldChecks, fieldLabels, privateInputs } from './p28-field.mjs'

const pos = (n) => Number.isFinite(n) && n > 0
const count = (n) => Number.isSafeInteger(n) && n > 0
const digest = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const timestamp = (v) => (typeof v === 'string' ? Date.parse(v) : NaN)
export function recent(data, build, age, now) {
  const start = timestamp(data?.start),
    end = timestamp(data?.end)
  return (
    digest(build) &&
    data?.buildId === build &&
    data.complete === true &&
    start <= end &&
    now >= end &&
    now - start <= age * 3600000
  )
}

function timings(data, expected, p) {
  const seq = [data?.p50, data?.p95, data?.p99, data?.max]
  return (
    count(expected) &&
    data?.requests === expected &&
    seq.every((v, i) => Number.isFinite(v) && v >= 0 && (!i || v >= seq[i - 1])) &&
    data.p95 <= p.maxHotP95Ms &&
    data.p99 <= p.maxHotP99Ms
  )
}

export function measured(data, { build, method, snapshot, now, age, plan: p }) {
  const failures = []
  const check = (ok, issue) => {
    if (!ok) failures.push(issue)
  }
  if (!recent(data, build, age, now) || !digest(method) || data.method !== method)
    return ['演练缺失、不完整、超时或构建与测试方法已变更']
  const { hotspot: h, failover: f, recovery: r } = data.server ?? {}
  check(digest(snapshot) && data.server?.snapshot === snapshot, '演练与基线的游戏快照不一致')
  check(
    h?.lanes === p.hotLanes &&
      h.nodes === 2 &&
      h.unexpected === 0 &&
      h.committed === p.rounds &&
      h.conflicts === p.rounds * (p.contenders - 1),
    '热点竞争写入或版本冲突计数不符',
  )
  check(
    h?.backlog === p.backlog &&
      h.passed === p.backlog &&
      count(h.overlapped) &&
      h.overlapped <= p.rounds &&
      pos(h.queueMs),
    '缺少试跑积压与在线流量重叠记录或试跑未完成',
  )
  check(timings(h?.reads, p.rounds * (p.hotLanes - p.contenders), p), '热点读取样本或延迟超出预算')
  check(timings(h?.writes, p.rounds * p.contenders, p), '热点写入样本或延迟超出预算')
  check(
    timings(f?.reconnect, p.fanout, p) && timings(f?.cold, p.fanout, p),
    '单实例重连或冷启动不符合预算',
  )
  const steps = f?.timeline
  check(
    Array.isArray(steps) &&
      steps.length === 4 &&
      ['drain', 'single-node', 'restart', 'settled'].every(
        (event, i) =>
          steps[i]?.event === event &&
          Number.isFinite(steps[i].ms) &&
          (i ? steps[i].ms >= steps[i - 1].ms : steps[i].ms === 0),
      ) &&
      f.survivorMs === steps[1].ms &&
      f.survivorMs <= p.maxUnavailableMs,
    '退出、接管、重启或结算时序异常',
  )
  check(
    r?.tables === 9 &&
      count(r.dumpBytes) &&
      count(r.objects) &&
      count(r.bytes) &&
      r.unchanged === true &&
      r.reauthenticated === true &&
      r.settlements === 1 &&
      r.restoredNodes === 2 &&
      r.before === p.rounds &&
      r.after === p.rounds + 1 &&
      count(r.retired?.login_challenges) &&
      count(r.retired?.player_sessions) &&
      pos(r.backupMs) &&
      pos(r.restoreMs) &&
      r.restoreMs <= p.restoreBudgetMs,
    '恢复时间、数据一致性、旧会话失效或重新写档验证失败',
  )
  const devices = Array.isArray(data.devices) ? data.devices : []
  check(devices.length === 2, '手机模拟数量不符')
  for (const engine of ['chromium', 'webkit']) {
    const d = devices.find((v) => v?.engine === engine)
    const sample = d?.sample
    const time = timestamp(sample?.recorded)
    check(
      d?.retained === true &&
        d.simulated === true &&
        sample?.simulated === true &&
        d.delayMs >= 240 &&
        time >= timestamp(data.start) &&
        time <= timestamp(data.end) &&
        frameSample(sample, snapshot, p.mobileSeconds) &&
        sample.offline >= p.rotationCycles &&
        Array.isArray(d.resumeMs) &&
        d.resumeMs.length === p.rotationCycles &&
        d.resumeMs.every((ms) => pos(ms) && ms <= p.maxMobileResumeMs) &&
        Array.isArray(d.pixels) &&
        d.pixels.length === 2 * p.rotationCycles &&
        d.pixels.every((v) => pos(v) && v > 0.025 && v <= 1),
      engine + ' 触控、转屏画面、断网恢复或采样不足',
    )
  }
  return failures
}

export async function baselineCheck(build, age, now = Date.now()) {
  const result = await review(baseline, build, null, true, true, true).catch(() => ({
    fails: ['基线记录格式错误'],
  }))
  const fails = [...result.fails]
  const records = {}
  for (const name of ['platform', 'community', 'sdk', 'multiplayer', 'rooms', 'capacity', 'mobile']) {
    const record = await read(join(baseline, name + '.json')).catch(() => null)
    if (!recent(record, build, age, now)) fails.push(name + ' 缺少有效的同版记录')
    else records[name] = record.result
  }
  if (
    !['skyline', 'moonhop', 'pulse'].every(
      (id) =>
        Array.isArray(records.sdk?.packages) &&
        records.sdk.packages.some(
          (p) =>
            p?.id === id &&
            p.resumed === true &&
            count(p.bytes) &&
            pos(p.interactiveMs) &&
            Array.isArray(p.errors) &&
            !p.errors.length,
        ),
    )
  )
    fails.push('HTML5、Godot 或 Cocos 实包试跑未通过')
  const cap = records.capacity
  const phases = Array.isArray(cap?.phases) ? cap.phases : []
  if (
    phases.length !== 3 ||
    !digest(cap?.snapshot) ||
    !count(cap?.writes) ||
    !['warm', 'steady', 'burst'].every((name) => {
      const phase = phases.find((v) => v?.name === name)
      return (
        phase?.errors === 0 &&
        count(phase.requests) &&
        pos(phase.pool?.lockSamples) &&
        phase.pool.missed === 0 &&
        pos(phase.rps) &&
        count(phase.parallel) &&
        pos(phase.seconds) &&
        pos(phase.p95) &&
        pos(phase.p99) &&
        phase.p99 >= phase.p95
      )
    })
  )
    fails.push('缺少有效的混合负载统计')
  return { fails, records }
}

export function verdict(buildId, now, fails, field) {
  return {
    phase: 'P28',
    buildId,
    reviewed: new Date(now).toISOString(),
    local: fails.length ? 'FAIL' : 'PASS',
    release:
      fails.length ||
      !Object.keys(fieldLabels).every((key) =>
        field.some(
          (i) =>
            i.key === key && (i.status === 'verified' || (key === 'unity' && i.status === 'excluded')),
        ),
      )
        ? 'HOLD'
        : 'REVIEW_REQUIRED',
    fails,
    field,
  }
}

export async function evaluate(build, privateDir) {
  const now = Date.now()
  const policy = await read('Server/deploy/p28-policy.json')
  const age = (await read('Server/deploy/p10-policy.json')).local.maxAgeHours
  const { fails, records } = await baselineCheck(build, age, now)
  const data = await read(join(folder, 'measurements.json')).catch(() => null)
  const method = await methodId()
  const snapshot = records.capacity?.snapshot
  fails.push(...measured(data, { build, method, snapshot, now, age, plan: policy.local }))
  const field = fieldChecks(await privateInputs(privateDir), build, snapshot, policy.field, now)
  const report = verdict(build, now, fails, field)
  report.method = method
  if (digest(snapshot)) report.snapshot = snapshot
  if (!fails.length) {
    report.measured = data.end
    report.server = data.server
    report.devices = data.devices
    report.phases = records.capacity.phases.map(
      ({ name, parallel, seconds, requests, rps, p95, p99, errors }) => ({
        name,
        parallel,
        seconds,
        requests,
        rps,
        p95,
        p99,
        errors,
      }),
    )
    report.writes = records.capacity.writes
    const { players, rooms, settled } = records.rooms
    report.rooms = { players, rooms, settled }
    report.warnings = records.sdk.packages
      .filter((p) => p?.warning)
      .map((p) => ({ game: p.id, firstBytes: p.bytes }))
  }
  return report
}
