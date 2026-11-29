// Synthetic connections drive the actual HTTP handler; no tailnet listener or service is contacted.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = mkdtempSync(join(tmpdir(), 'whosup-remote-contract-'))
const env = {
  HOME: root,
  HERDR_BIN_PATH: fileURLToPath(new URL('../test-support/fake-popup-guard-herdr.mjs', import.meta.url)),
  POPUP_GUARD_FIXTURES: root,
  WHOSUP_STATE_DIR: root,
  HERDR_PLUGIN_CONFIG_DIR: join(root, 'config'),
  WHOSUP_READONLY: '0',
  WHOSUP_TAILSCALE: '0',
  WHOSUP_RUNTIMES: 'herdr',
}
const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
Object.assign(process.env, env)
after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(root, { recursive: true, force: true })
})
const { openDb } = await import('../src/db.mjs')
const { setSettings } = await import('../src/settings.mjs')
const { createBoardServer, setTailnet } = await import('../src/board/server.mjs')
const info = { ip4: '100.64.0.2', ips: ['100.64.0.2'], names: ['fixture.ts.net'], dns: 'fixture.ts.net' }
const local = { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1', localPort: 4899 }
const remote = { ...local, localAddress: '100.64.0.2', remoteAddress: '100.64.0.3' }
let next = 0

function fixture(t, options = {}) {
  const session = `whosuptest-guard-${++next}`
  const dir = join(root, session)
  mkdirSync(dir)
  // The live write guard requires an editable prompt, not only an idle status.
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'idle', screen: '\u276f ' }))
  writeFileSync(join(dir, 'calls.jsonl'), '')
  const db = openDb(':memory:')
  db.prepare(`INSERT INTO session (id, runtime, runtime_ref, provider, cwd, first_seen, updated_at)
    VALUES (7, 'herdr', ?, 'claude', ?, '', '')`).run(`${session}/w1:p1`, dir)
  const server = createBoardServer(db, options)
  setTailnet(info)
  t.after(() => {
    server.emit('close')
    db.close()
    setTailnet(null)
    process.env.WHOSUP_READONLY = '0'
  })
  // Record emitted response bytes and completion, not an alternate router.
  const request = (path, connection = remote, init = {}) => new Promise((resolve) => {
    const req = Readable.from(init.method === 'POST' ? [Buffer.from(JSON.stringify(init.body ?? { id: 7, text: 'hello' }))] : [])
    Object.assign(req, {
      url: path,
      method: init.method ?? 'GET',
      headers: { host: 'localhost:4899', origin: 'http://localhost:4899', 'content-type': 'application/json', ...init.headers },
      socket: connection,
    })
    const res = new EventEmitter()
    let status = 200
    Object.assign(res, {
      writeHead: (code) => { status = code; return res },
      write: (body) => { if (init.stream) resolve({ status, body: String(body) }); return true },
      end: (body = '') => { res.emit('finish'); resolve({ status, body: String(body) }) },
    })
    server.emit('request', req, res)
  })
  return { db, dir, request, calls: () => readFileSync(join(dir, 'calls.jsonl'), 'utf8') }
}

for (const path of [
  '/api/term/send', '/api/term/key', '/api/term/answer', '/api/term/control', '/api/term/input', '/api/term/resize', '/api/term/press',
  '/api/term/upload?id=7', '/api/stt', '/api/seen', '/api/skip-next', '/api/settings', '/api/new',
]) {
  test(`remote POST ${path} is refused before runtime dispatch or audit`, async (t) => {
    const f = fixture(t)
    const response = await f.request(path, remote, { method: 'POST' })
    assert.equal(response.status, 403)
    assert.equal(JSON.parse(response.body).code, 'remote_read_only')
    assert.equal(f.calls(), '')
    assert.deepEqual(f.db.prepare('SELECT * FROM event').all(), [])
    assert.equal(f.db.prepare('SELECT seen_at FROM session WHERE id = 7').get().seen_at, null)
  })
}
for (const path of ['/api/warm', '/api/folders', '/api/dirs', '/api/term/files?id=7', '/api/term/stream?id=7', '/api/term/future?id=7']) {
  test(`remote GET ${path} is denied before any runtime command`, async (t) => {
    const f = fixture(t)
    const response = await f.request(path)
    assert.equal(response.status, 403)
    assert.equal(JSON.parse(response.body).code, 'remote_read_only')
    assert.equal(f.calls(), '')
  })
}
for (const connection of [
  { ...remote, remoteAddress: '127.0.0.1' },
  { ...local, remoteAddress: '100.64.0.3' },
  { ...local, localAddress: 'fd7a:115c:a1e0::2', remoteAddress: 'fd7a:115c:a1e0::3' },
  { ...local, localAddress: undefined },
]) {
  test(`connection ${JSON.stringify(connection)} cannot obtain write authority from local Host`, async (t) => {
    const f = fixture(t)
    const response = await f.request('/api/term/send', connection, { method: 'POST' })
    assert.equal(response.status, 403)
    assert.equal(JSON.parse(response.body).code, 'remote_read_only')
    assert.equal(f.calls(), '')
  })
}
for (const method of ['PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
  test(`remote ${method} cannot dispatch even to an observational path`, async (t) => {
    const f = fixture(t)
    const response = await f.request('/api/board', remote, { method })
    assert.equal(response.status, 403)
    assert.equal(JSON.parse(response.body).code, 'remote_read_only')
    assert.equal(f.calls(), '')
  })
}
for (const headers of [
  { host: 'fixture.ts.net', origin: 'https://fixture.ts.net' },
  { forwarded: 'for=192.0.2.1;proto=https' },
  { 'x-forwarded-for': '127.0.0.1' },
  { 'x-forwarded-host': 'localhost' },
  { 'x-forwarded-proto': 'https' },
  { 'tailscale-user-login': 'fixture@example.invalid' },
]) {
  test(`forwarded loopback request ${JSON.stringify(headers)} is read-only`, async (t) => {
    const f = fixture(t)
    const response = await f.request('/api/term/send', local, { method: 'POST', headers })
    assert.equal(response.status, 403)
    assert.equal(JSON.parse(response.body).code, 'remote_read_only')
    assert.equal(f.calls(), '')
  })
}
test('direct tailnet: only an untagged device of the node owner works like a local user; others, tagged nodes and whois errors stay read-only', async (t) => {
  const f = fixture(t)
  const profile = (login, tags = null) => ({ Node: { User: 4, Tags: tags }, UserProfile: { ID: 4, LoginName: login } })
  const book = { '100.64.0.3': profile('owner@example.invalid'), '100.64.0.4': profile('guest@example.invalid'), '100.64.0.5': profile('owner@example.invalid', ['tag:ci']) }
  setTailnet(info, { lookup: async () => ({ ...info, ownerLogin: 'owner@example.invalid' }), whois: async (ip) => { if (ip === '100.64.0.6') throw new Error('whois failed'); return book[ip] ?? null } })
  const headers = { host: '100.64.0.2:4899', origin: 'http://100.64.0.2:4899' }
  const board = async (connection) => JSON.parse((await f.request('/api/board', connection, { headers })).body)
  for (const ip of ['100.64.0.4', '100.64.0.5', '100.64.0.6']) {
    const connection = { ...remote, remoteAddress: ip }
    assert.equal((await board(connection)).owner_work, false, ip)
    const refused = await f.request('/api/term/send', connection, { method: 'POST', headers })
    assert.equal(JSON.parse(refused.body).code, 'remote_read_only', ip)
  }
  assert.equal(f.calls(), '')
  // Host and Origin checks still hold for the owner.
  assert.equal((await f.request('/api/term/send', remote, { method: 'POST', headers: { ...headers, origin: 'https://untrusted.invalid' } })).status, 403)
  assert.equal((await f.request('/api/term/send', remote, { method: 'POST', headers: { host: 'untrusted.invalid' } })).status, 403)
  assert.equal(f.calls(), '')
  const b = await board(remote)
  assert.deepEqual([b.remote, b.owner_work], [true, true])
  const sent = await f.request('/api/term/send', remote, { method: 'POST', headers, body: { id: 7, text: '/model' } })
  assert.equal(sent.status, 200, sent.body)
  assert.match(JSON.parse(readFileSync(join(f.dir, 'state.json'), 'utf8')).lastText, /\/model/)
  process.env.WHOSUP_READONLY = '1'
  assert.equal(JSON.parse((await f.request('/api/term/send', remote, { method: 'POST', headers })).body).code, 'read_only')
})
test('ordinary local popup input with identical Host and Origin still reaches the terminal', async (t) => {
  const f = fixture(t)
  const response = await f.request('/api/term/send', local, { method: 'POST' })
  assert.equal(response.status, 200, response.body)
  assert.equal(JSON.parse(response.body).ok, true)
  assert.equal(JSON.parse(readFileSync(join(f.dir, 'state.json'), 'utf8')).lastText, '\x1b[200~hello\x1b[201~')
})
test('skip-next only changes rotation, and only for a valid local write', async (t) => {
  const f = fixture(t)
  f.db.exec("UPDATE session SET status = 'idle', first_seen = datetime('now'), updated_at = datetime('now') WHERE id = 7")
  const skip = (id, headers = {}) => f.request('/api/skip-next', local, { method: 'POST', body: { id }, headers })
  const board = async () => JSON.parse((await f.request('/api/board', local)).body)
  process.env.WHOSUP_READONLY = '1'
  const denied = await skip(7)
  assert.equal(denied.status, 403)
  assert.equal(JSON.parse(denied.body).code, 'read_only')
  process.env.WHOSUP_READONLY = '0'
  assert.equal((await skip(7, { origin: 'https://untrusted.invalid' })).status, 403)
  assert.equal((await skip('7')).status, 400)
  assert.equal((await skip(999)).status, 409)
  assert.equal((await board()).next.id, 7)
  const ok = await skip(7)
  assert.equal(ok.status, 200)
  assert.deepEqual(JSON.parse(ok.body), { ok: true })
  const b = await board()
  assert.equal(b.next, null)
  assert.deepEqual(b.order, [])
  assert.equal(b.columns.carry[0].seen_at, null)
})
for (const readonly of [false, true]) {
  for (const operation of ['screen', 'state', 'chat', 'commands']) {
    test(`${readonly ? 'WHOSUP_READONLY' : 'remote'} permits observational popup ${operation}`, async (t) => {
      const f = fixture(t)
      process.env.WHOSUP_READONLY = readonly ? '1' : '0'
      const response = await f.request(`/api/term/${operation}?id=7`, readonly ? local : remote)
      assert.equal(response.status, 200)
      assert.equal(JSON.parse(response.body).ok, true)
      const calls = f.calls().trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
      assert.equal(calls.some((cmd) => ['send-text', 'send-keys', 'attach'].includes(cmd[1])), false)
    })
  }
}
for (const path of ['/api/term/files?id=7', '/api/term/stream?id=7', '/api/term/future?id=7', '/api/warm']) {
  test(`WHOSUP_READONLY denies non-observational ${path}`, async (t) => {
    const f = fixture(t)
    process.env.WHOSUP_READONLY = '1'
    const response = await f.request(path, local)
    assert.equal(response.status, 403)
    assert.equal(JSON.parse(response.body).code, 'read_only')
    assert.equal(f.calls(), '')
  })
}
for (const [connection, expected] of [[local, false], [remote, true]]) {
  test(`board reports remote=${expected} from connection provenance`, async (t) => {
    const f = fixture(t)
    const response = await f.request('/api/board', connection)
    assert.equal(response.status, 200)
    assert.equal(JSON.parse(response.body).remote, expected)
  })
}
test('remote board observation does not update the local view heartbeat', async (t) => {
  const heartbeatPath = join(root, 'heartbeat')
  writeFileSync(heartbeatPath, 'unchanged')
  const f = fixture(t, { heartbeatPath })
  const response = await f.request('/api/board?view=1')
  assert.equal(response.status, 200)
  assert.equal(readFileSync(heartbeatPath, 'utf8'), 'unchanged')
})
test('remote event subscription leaves the local connection heartbeat untouched', async (t) => {
  const connected = join(root, 'board-connected')
  writeFileSync(connected, 'unchanged')
  const f = fixture(t, { heartbeatPath: join(root, 'heartbeat') })
  const response = await f.request('/api/events', remote, { stream: true })
  assert.equal(response.status, 200)
  assert.equal(response.body, ': ok\n\n')
  assert.equal(readFileSync(connected, 'utf8'), 'unchanged')
})
test('remote autoconf observation never runs pending redetection', async (t) => {
  // Observe the configured callback itself, since it is an external side-effect boundary.
  let detections = 0
  const f = fixture(t, { redetect: async () => { detections++; return {} } })
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 6000)
  const response = await f.request('/api/autoconf')
  assert.equal(response.status, 200)
  assert.equal(detections, 0)
})
for (const headers of [{ host: 'untrusted.invalid' }, { origin: 'https://untrusted.invalid' }, { 'sec-fetch-site': 'cross-site' }]) {
  test(`observational popup retains validation for ${JSON.stringify(headers)}`, async (t) => {
    const f = fixture(t)
    const response = await f.request('/api/term/screen?id=7', remote, { headers })
    assert.equal(response.status, 403)
    assert.equal(f.calls(), '')
  })
}
test('remote settings observation omits saved web addresses, the local board still reads them', async (t) => {
  const f = fixture(t)
  const saved = 'https://web.example/?pane={pane}&token=fixture'
  assert.equal(setSettings(f.db, { 'open_url:main': saved }).ok, true)
  const away = await f.request('/api/settings')
  assert.equal(away.status, 200)
  assert.equal(JSON.parse(away.body).settings['open_url:main'], undefined)
  const here = await f.request('/api/settings', local)
  assert.equal(JSON.parse(here.body).settings['open_url:main'], saved)
})
