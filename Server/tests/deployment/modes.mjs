import assert from 'node:assert/strict'
import {
  configureBuild,
  runtimeMode,
  stagingOrigins,
  checkTestDatabase,
} from '../../deploy/environment.mjs'

assert.equal(runtimeMode(true, 'development'), 'development')
assert.equal(runtimeMode(false, 'production'), 'production')
assert.equal(runtimeMode(false, 'staging'), 'staging')
for (const invalid of ['dev', '', 'STAGING', 'prod', 'development'])
  assert.throws(() => runtimeMode(false, invalid))
for (const invalid of ['staging', 'production']) assert.throws(() => runtimeMode(true, invalid))
const expected = [
  'http://192.0.2.40:6500',
  'http://192.0.2.40:6501',
  'http://192.0.2.40:6502',
  'http://192.0.2.40:6503',
]
assert.deepEqual(stagingOrigins('192.0.2.40'), expected)
for (const value of [
  '0.0.0.0',
  '127.0.0.1',
  '255.255.255.255',
  '1.2.3.4:6500',
  'example.com',
  '192.0.2.40/24',
  '::1',
  '',
])
  assert.throws(() => stagingOrigins(value))
const staging = { APP_ENV: 'staging', STAGING_IP: '192.0.2.40' }
assert.deepEqual(configureBuild(staging, true), [expected[0], expected[2]])
assert.equal(staging.VITE_GAME_ORIGIN, expected[2])
assert.equal(staging.VITE_PLAYER_ORIGIN, expected[0])
assert.throws(() => configureBuild(staging, false))
assert.throws(() => configureBuild({ ...staging, VITE_GAME_ORIGIN: expected[1] }, true))
for (const mode of ['production', 'development', 'typo'])
  assert.throws(() => configureBuild({ ...staging, APP_ENV: mode }, true))
assert.deepEqual(configureBuild({ APP_ENV: 'development' }, true), ['', ''])
const prod = {
  APP_ENV: 'production',
  VITE_PLAYER_ORIGIN: 'https://p.example',
  VITE_GAME_ORIGIN: 'https://g.example',
}
assert.deepEqual(configureBuild(prod, true), [prod.VITE_PLAYER_ORIGIN, prod.VITE_GAME_ORIGIN])
for (const bad of ['', 'http://g.example', prod.VITE_PLAYER_ORIGIN, 'https://g.example/test'])
  assert.throws(() => configureBuild({ ...prod, VITE_GAME_ORIGIN: bad }, true))
checkTestDatabase(new URL('postgres://db:5432/flipplay_test'))
for (const bad of ['postgres://cloud.example/flipplay_test', 'postgres://db/production'])
  assert.throws(() => checkTestDatabase(new URL(bad)))
console.log('PASS environment selection, four IP origins, production HTTPS and test database isolation')
