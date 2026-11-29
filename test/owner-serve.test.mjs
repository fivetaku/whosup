import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ownerLogin } from '../src/board/tailnet.mjs'
import { ownerServeConfig } from '../src/board/owner-serve.mjs'
import { dns, host, login, origin, ownerFixture } from '../test-support/owner-serve.mjs'

const root = mkdtempSync(join(tmpdir(), 'whosup-owner-'))
Object.assign(process.env, { HOME: root, USERPROFILE: root, WHOSUP_STATE_DIR: root, CLAUDE_PROJECTS_DIR: join(root, 'projects'),
  HERDR_BIN_PATH: fileURLToPath(new URL('../test-support/fake-popup-guard-herdr.mjs', import.meta.url)), POPUP_GUARD_FIXTURES: root,
  WHOSUP_RUNTIMES: 'herdr', WHOSUP_TAILSCALE: '0', WHOSUP_READONLY: '0', HC_SOCKET: join(root, 'absent.sock') })
after(() => rmSync(root, { recursive: true, force: true }))
const { openDb } = await import('../src/db.mjs')
const { startBoard } = await import('../src/board/server.mjs')

test('node ownership is one untagged Self.UserID profile; display names and peer records are irrelevant', () => {
  const make = () => ({ BackendState: 'Running', Self: { UserID: 17 }, User: { 19: { ID: 19, LoginName: 'other@github' }, 17: { ID: 17, LoginName: login, DisplayName: 'Somebody else' } } })
  assert.equal(ownerLogin(make()), login)
  for (const change of [s => { s.Self.Tags = ['tag:service'] }, s => { s.Self.Tags = 'invalid' }, s => { s.BackendState = 'Stopped' },
    s => { delete s.Self.UserID }, s => { s.Self.UserID = 0 }, s => { s.Self.UserID = 2 ** 56 }, s => { s.User[17].ID = 19 },
    s => { delete s.User[17] }, s => { delete s.User[17].LoginName }, s => { s.User[19].LoginName = login.toUpperCase() }]) {
    const s = make(); change(s); assert.equal(ownerLogin(s), null)
  }
})

test('configuration is all-or-nothing and can name only the device HTTPS origin', () => {
  const env = { WHOSUP_OWNER_SERVE_PORT: '4791', WHOSUP_OWNER_SERVE_ORIGIN: origin, WHOSUP_OWNER_SERVE_KEY: '12'.repeat(32) }
  const config = (patch) => ownerServeConfig({ ...env, ...patch }, { dns }, 4790)
  assert.equal(config({}).port, 4791)
  for (const key of ['', '1'.repeat(63), '1'.repeat(65), 'z'.repeat(64)]) assert.equal(config({ WHOSUP_OWNER_SERVE_KEY: key }), null)
  for (const port of ['0', '4790', '65536', '1.5']) assert.equal(config({ WHOSUP_OWNER_SERVE_PORT: port }), null)
  for (const o of ['', `http://${host}`, 'https://desk:8443', origin + '/', origin + '?a', `https://u@${host}`, 'https://other.fixture.ts.net:8443']) assert.equal(config({ WHOSUP_OWNER_SERVE_ORIGIN: o }), null)
})

test('unset owner configuration does not query Tailscale or create an extra listener', async () => {
  for (const k of ['PORT', 'ORIGIN', 'KEY']) delete process.env['WHOSUP_OWNER_SERVE_' + k]
  const db = openDb(':memory:'); let calls = 0
  const s = await startBoard(db, { port: 0, lookupTailnet: async () => { calls++; return null } })
  try { assert.equal(calls, 0); assert.equal(s.ownerServePort, undefined); assert.equal(s.ownerServeError, undefined) }
  finally { await new Promise((r) => s.close(r)); db.close() }
})

test('actual dedicated listener enforces prefix, provenance and account, then lets the owner work like a local user', async (t) => {
  const db = openDb(':memory:'); t.after(() => db.close())
  const session = 'whosuptest-guard-77', dir = join(root, session)
  mkdirSync(dir); writeFileSync(join(dir, 'calls.jsonl'), '')
  const state = (s) => writeFileSync(join(dir, 'state.json'), JSON.stringify(s))
  state({ status: 'idle', screen: '❯ ' })
  db.prepare("INSERT INTO session (id, runtime, runtime_ref, cwd, first_seen, updated_at) VALUES (7,'herdr',?,?,'',''), (8,'herdr-core','fixture/t1',?,'','')").run(`${session}/w1:p1`, dir, dir)
  const { call, status, key } = await ownerFixture(t, db)
  const text = { id: 7, text: 'fixture' }, send = '/api/term/send'
  for (const path of ['/', '/api/board', '/api/term/stream?id=7', send]) {
    for (const prefix of ['', '/' + key.slice(0, -1), '/' + key + 'x']) assert.equal((await call(path, { prefix, ...(path === send && { body: text }) })).status, 403)
  }
  for (const headers of [{ host: 'localhost' }, { 'x-forwarded-host': dns }, { 'x-forwarded-proto': 'http' },
    { 'x-forwarded-for': '127.0.0.1' }, { 'x-forwarded-for': '100.64.999.1' }, { 'x-forwarded-for': '100.64.0.1, 100.64.0.2' },
    { 'tailscale-funnel-request': 'true' }, { origin: 'null' }, { origin: undefined }, { origin: `https://${dns}` },
    { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { 'tailscale-user-login': [login, login] }]) {
    assert.equal((await call(send, { body: text, headers })).status, 403, JSON.stringify(headers))
  }
  assert.equal((await call(send, { direct: true, prefix: '', body: text, headers: { host: 'localhost' } })).status, 403)
  for (const identity of [undefined, login.split('@')[0], 'other@github']) {
    const headers = { 'tailscale-user-login': identity }
    const b = (await call('/api/board', { headers })).body
    assert.equal(b.remote, true); assert.equal(b.owner_work, false); assert.equal(b.secure_origin, undefined)
    assert.equal((await call(send, { headers, body: text })).status, 403)
    assert.equal((await call('/api/skip-next', { headers, body: { id: 7 } })).status, 403)
  }
  assert.equal(db.prepare('SELECT skip_next_until FROM session WHERE id = 7').get().skip_next_until, null)
  const b = (await call('/api/board?view=1')).body
  assert.equal(b.remote, true); assert.equal(b.owner_work, true); assert.equal(typeof b.client_defaults, 'object'); assert.equal(b.secure_origin, origin)
  for (const path of ['/api/folders', '/api/dirs', '/api/stt', '/api/term/files?id=7']) assert.equal((await call(path)).status, 200, path)
  // Only routes that act on the server computer's own screen stay closed to the owner.
  const denied = { status: 403, body: { error: 'read-only', code: 'remote_read_only' } }
  assert.deepEqual(await call('/api/warm'), denied)
  assert.deepEqual(await call('/api/ovis/start', { body: {} }), denied)
  for (const [path, body] of [['/api/seen', { id: 7 }], ['/api/pin', { id: 7 }], ['/api/settings', { settings: {} }]]) assert.equal((await call(path, { body })).body.ok, true, path)
  assert.ok(db.prepare('SELECT pinned_at FROM session WHERE id = 7').get().pinned_at)
  for (const body of [{ id: '7' }, {}]) assert.equal((await call('/api/skip-next', { body })).status, 400, JSON.stringify(body))
  assert.deepEqual(await call('/api/skip-next', { body: { id: 7, raise: true } }), { status: 200, body: { ok: true } })
  assert.ok(db.prepare('SELECT skip_next_until FROM session WHERE id = 7').get().skip_next_until)
  // Slash commands are ordinary owner input now.
  assert.equal((await call(send, { body: { ...text, text: '/model' } })).body.ok, true)
  assert.match(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).lastText, /\/model/)
  assert.equal((await call(send, { body: text })).body.ok, true)
  state({ status: 'blocked', screen: readFileSync(new URL('./fixtures/choice-question.txt', import.meta.url), 'utf8') })
  assert.equal((await call(send, { body: text })).body.code, 'prompt_blocked')
  const { ask } = (await call('/api/term/state?id=7')).body
  assert.ok(ask?.question_key)
  assert.equal((await call('/api/term/answer', { body: { id: 7, choice: 1, question_key: ask.question_key, screen_gen: ask.screen_gen } })).body.ok, true)
  status.ownerLogin = null
  assert.equal((await call(send, { body: text })).status, 403)
  status.ownerLogin = login; process.env.WHOSUP_READONLY = '1'
  try {
    assert.equal((await call('/api/board')).body.owner_work, false)
    assert.equal((await call('/api/folders')).body.code, 'read_only')
    assert.equal((await call(send, { body: text })).body.code, 'read_only')
    assert.equal((await call('/api/skip-next', { body: { id: 7 } })).body.code, 'read_only')
  } finally { process.env.WHOSUP_READONLY = '0' }
})

test('owner terminal tab: keys, raw terminal routes and uploads are open to the owner like a local user', async (t) => {
  const db = openDb(':memory:'); t.after(() => db.close())
  const session = 'whosuptest-guard-78', dir = join(root, session)
  mkdirSync(dir); writeFileSync(join(dir, 'calls.jsonl'), '')
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'idle', screen: '❯ ' }))
  db.prepare("INSERT INTO session (id, runtime, runtime_ref, cwd, first_seen, updated_at) VALUES (7,'herdr',?,?,'','')").run(`${session}/w1:p1`, dir)
  const { call } = await ownerFixture(t, db)
  assert.equal((await call('/api/board?view=1')).body.owner_work, true)
  const stream = 'a1b2c3d4e5f6a1b2c3d4e5f6'
  // No live stream is attached here: the routes answer for that stream, not with the remote refusal.
  for (const [path, body] of [['/api/term/input', { id: 7, stream, data: 'x' }], ['/api/term/resize', { id: 7, stream, rows: 30, cols: 90 }]]) {
    assert.deepEqual(await call(path, { body }), { status: 409, body: { ok: false, code: 'no_stream' } }, path)
  }
  assert.deepEqual(await call('/api/term/key', { body: { id: 7, key: 'enter' } }), { status: 200, body: { ok: true } })
  assert.ok(readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).some((line) => { const c = JSON.parse(line); return c[1] === 'send-keys' && c.includes('enter') }))
  const up = await call('/api/term/upload?id=7&name=a.txt', { body: 'fixture', headers: { 'content-type': 'application/octet-stream' } })
  assert.equal(up.status, 200); assert.equal(up.body.ok, true)
  rmSync(up.body.path, { force: true })
})

// 원격 소유자 화면은 서버가 원격에 닫아 둔 /api/warm 을 부르지 않는다(403 이 3초마다 나갔다, QA R-11). 로컬 화면은 그대로 부른다.
test('board warm-up asks /api/warm only where the server allows it — never from a remote owner screen', () => {
  const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
  const src = [html.match(/^const can = .*$/m)[0], html.match(/^let warmAt = 0$/m)[0], html.match(/^const warm = .*$/m)[0]].join('\n')
  for (const [board, want] of [[{ readonly: false, remote: true, owner_work: true }, []], [{ readonly: false, remote: false }, ['/api/warm']]]) {
    const asked = []
    new Function('board', 'fetch', `${src}; warm()`)(board, (url) => { asked.push(url); return Promise.resolve() })
    assert.deepEqual(asked, want, JSON.stringify(board))
  }
})
