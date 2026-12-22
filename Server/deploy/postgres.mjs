// Dedicated loopback cluster for P9 only. Never attach to or stop a system service.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'

const bin = process.env.P9_PG_BIN || resolve('node_modules/p9-db/pgsql/bin')
const exe = (name) => join(bin, name + (process.platform === 'win32' ? '.exe' : ''))
export async function postgres(root, port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid P9_PG_PORT')
  await access(exe('pg_ctl')).catch(() => {
    throw Error('Set P9_PG_BIN to PostgreSQL 17 bin. See docs/P9_Staging.md')
  })
  await mkdir(root, { recursive: true, mode: 0o700 })
  const dir = join(root, 'postgres'),
    pw = join(root, 'postgres.key')
  try {
    await writeFile(pw, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
  }
  const password = (await readFile(pw, 'utf8')).trim()
  if (!/^[a-f0-9]{64}$/.test(password)) throw Error('Check local P9 key')
  const run = (name, args) =>
    execFileSync(exe(name), args, {
      windowsHide: true,
      timeout: 90000,
      env: {
        ...process.env,
        PGPASSWORD: password,
        PGHOST: '127.0.0.1',
        PGUSER: 'flipplay',
        PGPORT: String(port),
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    })
  try {
    await access(join(dir, 'PG_VERSION'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    run('initdb', [
      '-D',
      dir,
      '-U',
      'flipplay',
      '-A',
      'scram-sha-256',
      '--pwfile',
      pw,
      '--encoding=UTF8',
      '--locale=C',
    ])
  }
  run('pg_ctl', [
    '-D',
    dir,
    '-l',
    join(root, 'postgres.log'),
    '-o',
    '-h 127.0.0.1 -p ' + port,
    '-w',
    'start',
  ])
  let running = true
  const url = 'postgresql://flipplay:' + password + '@127.0.0.1:' + port + '/'
  return {
    url: url + 'postgres',
    backup(file) {
      run('pg_dump', ['--format=custom', '--no-owner', '--file', file, 'postgres'])
    },
    restore(file) {
      const name = 'verify_' + randomBytes(8).toString('hex')
      run('createdb', [name])
      run('pg_restore', ['--no-owner', '--no-acl', '--exit-on-error', '-d', name, file])
      return url + name
    },
    stop() {
      if (running) {
        run('pg_ctl', ['-D', dir, '-w', 'stop', '-m', 'fast'])
        running = false
      }
    },
  }
}
