import test from 'node:test'
import assert from 'node:assert/strict'
import { firstScreenQuality } from '../src/modules/publishing/trial-quality.mjs'

test('P31 cold body bytes use binary MiB and inclusive limits', () => {
  const mib = 1024 ** 2
  for (const [bytes, expected] of [
    [1, 'ok'],
    [2 * mib, 'ok'],
    [2 * mib + 1, 'ok'],
    [3 * mib - 1, 'ok'],
    [3 * mib, 'warning'],
    [3 * mib + 1, 'warning'],
    [4 * mib, 'warning'],
    [4 * mib + 1, 'over'],
    [9829636, 'over'],
  ])
    assert.equal(firstScreenQuality(bytes), expected)
})
test('P31 absence, zero and malformed measurements cannot qualify', () => {
  for (const bytes of [null, undefined, NaN, 0, -1, 1.2, '2000', [], Infinity])
    assert.equal(firstScreenQuality(bytes), 'unknown')
})
