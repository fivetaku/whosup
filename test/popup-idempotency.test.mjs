import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { page, state, deferred } from '../test-support/popup-ui.mjs'

const root = mkdtempSync(join(tmpdir(), 'whosup-idempotency-'))
const env = {
  HERDR_BIN_PATH: fileURLToPath(new URL('../test-support/fake-popup-guard-herdr.mjs', import.meta.url)),
  POPUP_GUARD_FIXTURES: root, WHOSUP_STATE_DIR: root,
  HERDR_PLUGIN_CONFIG_DIR: join(root, 'config'), WHOSUP_READONLY: '0', WHOSUP_TAILSCALE: '0',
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
const { startBoard } = await import('../src/board/server.mjs')
let next = 0
async function fixture(t) {
  const db = openDb(':memory:')
  const dirs = new Map()
  for (const id of [7, 8]) {
    const session = `whosuptest-guard-${++next}`, dir = join(root, session)
    mkdirSync(dir); dirs.set(id, dir)
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'idle' }))
    writeFileSync(join(dir, 'calls.jsonl'), '')
    db.prepare(`INSERT INTO session (id, runtime, runtime_ref, provider, provider_session, first_seen, updated_at)
      VALUES (?, 'herdr', ?, 'claude', 'conversation-1', 'now', 'now')`).run(id, `${session}/w1:p1`)
  }
  const server = await startBoard(db, { port: 0, heartbeatPath: join(dirs.get(7), 'heartbeat') })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
    db.close()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const receipts = []
  let loseResponse = false
  server.prependListener('request', (req, res) => {
    if (req.method !== 'POST') return
    receipts.push(req.url)
    if (loseResponse) {
      loseResponse = false
      // Dispatch and audit finish normally, then the peer loses the response.
      res.end = () => { req.socket.destroy(); return res }
    }
  })
  return {
    db, receipts,
    loseResponse() { loseResponse = true },
    calls: (id = 7) => readFileSync(join(dirs.get(id), 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((s) => JSON.parse(s)),
    update: (state) => writeFileSync(join(dirs.get(7), 'state.json'), JSON.stringify(state)),
    events: () => db.prepare("SELECT field, after FROM event WHERE source = 'owner'").all(),
    post: (body, operation = 'send') => fetch(`http://127.0.0.1:${address.port}/api/term/${operation}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 7, ...body }), signal: AbortSignal.timeout(10000),
    }),
  }
}
const apple = { text: 'Apple', enter: true, request_id: 'apple-gesture-0001' }
const writes = (f) => f.calls().filter((c) => ['send-text', 'send-keys'].includes(c[1]))

test('lost response and repeated HTTP receipts dispatch one text, one Enter and one audit event', async (t) => {
  const f = await fixture(t)
  f.loseResponse()
  await assert.rejects(f.post(apple), TypeError)
  const responses = [await f.post(apple), await f.post(apple)]

  assert.deepEqual(await Promise.all(responses.map((r) => r.json())), [{ ok: true }, { ok: true }])
  assert.equal(f.receipts.length, 3)
  assert.deepEqual(writes(f), [['pane', 'send-text', 'w1:p1', '\x1b[200~Apple\x1b[201~'], ['pane', 'send-keys', 'w1:p1', 'enter']])
  assert.deepEqual(f.events().map((e) => JSON.parse(e.after)), [{ kind: 'text', text: 'Apple' }])
  t.diagnostic(JSON.stringify({ httpReceipts: f.receipts.length, terminalWrites: writes(f).length, auditEvents: f.events().length }))
})

test('duplicate while in flight joins the original outcome instead of busy or a second dispatch', async (t) => {
  const f = await fixture(t)
  const responses = await Promise.all([f.post(apple), f.post(apple)])

  assert.deepEqual(responses.map((r) => r.status), [200, 200])
  assert.deepEqual(await Promise.all(responses.map((r) => r.json())), [{ ok: true }, { ok: true }])
  assert.equal(writes(f).length, 2)
  assert.equal(f.events().length, 1)
})

test('distinct deliberate submissions with identical text each reach the terminal and audit', async (t) => {
  const f = await fixture(t)
  for (const request_id of ['apple-gesture-0001', 'apple-gesture-0002']) {
    assert.equal((await f.post({ ...apple, request_id })).status, 200)
  }
  assert.equal(writes(f).length, 4)
  assert.equal(f.events().length, 2)
})

test('same gesture with changed content is refused without an extra write or audit', async (t) => {
  const f = await fixture(t)
  assert.equal((await f.post(apple)).status, 200)
  const response = await f.post({ ...apple, text: 'Banana' })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'request_conflict')
  assert.equal(writes(f).length, 2)
  assert.equal(f.events().length, 1)
})

test('a request ID is scoped to its target, not shared across panes', async (t) => {
  const f = await fixture(t)
  for (const id of [7, 8]) assert.equal((await f.post({ ...apple, id })).status, 200)
  for (const id of [7, 8]) {
    assert.equal(f.calls(id).filter((c) => c[1] === 'send-text').length, 1)
  }
  assert.equal(f.events().length, 2)
})

test('a refused outcome is replayed even after the pane becomes writable without an extra audit', async (t) => {
  const f = await fixture(t)
  f.update({ status: 'blocked', screen: 'Apple or Banana?' })
  const first = await (await f.post(apple)).json()
  f.update({ status: 'idle' })
  const second = await (await f.post(apple)).json()
  assert.deepEqual(first, { ok: false, code: 'prompt_blocked' })
  assert.deepEqual(second, first)
  assert.deepEqual(writes(f), [])
  assert.deepEqual(f.events().map((e) => JSON.parse(e.after)), [{ kind: 'text', code: 'prompt_blocked' }])
})

test('audit failure is replayed without repeating the accepted terminal write', async (t) => {
  const f = await fixture(t)
  f.db.exec("CREATE TRIGGER fail_owner_audit BEFORE INSERT ON event WHEN NEW.source = 'owner' BEGIN SELECT RAISE(FAIL, 'apple audit unavailable'); END")
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await f.post(apple)).json(), { ok: true, audit: { ok: false, code: 'audit_failed' } })
  }
  assert.equal(writes(f).length, 2)
  assert.equal(f.events().length, 0)
})

test('invalid IDs never dispatch; clients without an ID retain deliberate submission behavior', async (t) => {
  const f = await fixture(t)
  for (const request_id of [null, 1, [], '', 'a'.repeat(129)]) {
    assert.equal((await f.post({ ...apple, request_id })).status, 400)
  }
  assert.deepEqual(writes(f), [])
  assert.deepEqual(f.events(), [])
  for (let i = 0; i < 2; i++) assert.equal((await f.post({ text: 'Apple', enter: true })).status, 200)
  assert.equal(writes(f).length, 4)
  assert.equal(f.events().length, 2)
})

test('a full recent-outcome window refuses new operations without evicting a replay receipt', async (t) => {
  const f = await fixture(t)
  const body = { key: 'banana', request_id: 'apple-gesture-0000' }
  for (let i = 0; i < 1024; i++) {
    const r = await f.post({ ...body, request_id: `apple-gesture-${String(i).padStart(4, '0')}` }, 'key')
    assert.equal(r.status, 400)
    await r.arrayBuffer()
  }
  assert.equal((await f.post(apple)).status, 409, 'reusing an ID with a different operation conflicts')
  const full = await f.post({ ...apple, request_id: 'apple-gesture-new1' })
  assert.equal(full.status, 429)
  assert.equal((await full.json()).code, 'request_window_full')
  assert.equal((await f.post(body, 'key')).status, 400, 'the oldest result remains replayable')
  assert.deepEqual(f.calls(), [])
  assert.deepEqual(f.events(), [])
})

test('popup Enter creates one identified operation, retains an ambiguous draft, and never automatically resends', async () => {
  const ui = page()
  await ui.load(state('idle', null))
  await ui.input('Apple')
  const reply = deferred(); ui.replies.push(reply.promise)
  const refresh = ui.nextState(), first = ui.enter()
  reply.reject(new TypeError('apple response lost'))
  ;(await refresh).resolve(state('idle', null)); await first
  await new Promise(setImmediate) // DOM keydown does not return its async send.

  assert.equal(ui.sent.length, 1, 'one DOM Enter invokes post once')
  assert.equal(ui.p.el.querySelector('textarea').value, 'Apple')
  const firstId = ui.sent[0][1].request_id
  assert.equal(typeof firstId, 'string')
  assert.ok(firstId.length >= 16)
  const secondRefresh = ui.nextState(), second = ui.enter()
  ;(await secondRefresh).resolve(state('idle', null)); await second
  await new Promise(setImmediate)
  assert.equal(ui.sent.length, 2)
  assert.notEqual(ui.sent[1][1].request_id, firstId, 'a deliberate second Enter has a new identity')
  assert.equal(ui.p.el.querySelector('textarea').value, '')
})
