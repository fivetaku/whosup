import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = mkdtempSync(join(tmpdir(), 'whosup-owner-audit-'))
const env = {
  HERDR_BIN_PATH: fileURLToPath(new URL('../test-support/fake-popup-guard-herdr.mjs', import.meta.url)),
  POPUP_GUARD_FIXTURES: root,
  WHOSUP_STATE_DIR: root,
  HERDR_PLUGIN_CONFIG_DIR: join(root, 'config'),
  WHOSUP_READONLY: '0',
  WHOSUP_TAILSCALE: '0',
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
const { todayStats } = await import('../src/board/board.mjs')
const { attachDir } = await import('../src/board/popup.mjs')
let next = 0

async function fixture(t, status) {
  const session = `whosuptest-guard-${++next}`
  const dir = join(root, session)
  mkdirSync(dir)
  writeFileSync(join(dir, 'state.json'), JSON.stringify(typeof status === 'string' ? { status } : status))
  writeFileSync(join(dir, 'calls.jsonl'), '')
  const db = openDb(':memory:')
  t.after(() => db.close())
  const now = new Date()
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  db.prepare(`INSERT INTO session (id, runtime, runtime_ref, provider, provider_session, first_seen, updated_at)
    VALUES (7, 'herdr', ?, 'claude', 'conversation-1', ?, ?)`).run(`${session}/w1:p1`, day.toISOString(), day.toISOString())
  const attention = db.prepare(`INSERT INTO event (session_id, at, field, before, after, source)
    VALUES (7, ?, 'requiresAttention', ?, ?, 'collector')`)
  attention.run(day.toISOString(), 'false', 'true')
  attention.run(day.toISOString(), 'true', 'false')
  attention.run(day.toISOString(), 'false', 'true')
  const server = await startBoard(db, { port: 0, heartbeatPath: join(dir, 'heartbeat') })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}/api/term`
  return {
    db,
    now,
    dir,
    // 마감은 멈춤을 잡는 상한일 뿐이다. 설정 조작(control)은 화면을 몇 번 다시 읽어 정상에서도 2~3초 걸리고, 기계가 바쁘면(부하 58 실측) 5초를 넘었다.
    state: () => fetch(`${base}/state?id=7`, { signal: AbortSignal.timeout(20000) }).then((r) => r.json()),
    post: (body, operation = 'send') => fetch(`${base}/${operation}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 7, ...body }),
      signal: AbortSignal.timeout(20000),
    }),
  }
}

test('successful owner text is audited once with its first 500 characters without counting as attention', async (t) => {
  const f = await fixture(t, 'idle')
  const text = 'Please explain this result. '.repeat(20)
  const before = todayStats(f.db, f.now)
  assert.deepEqual([before.raised, before.answered, before.within_3min], [2, 1, 1])

  const response = await f.post({ text, enter: true })

  assert.equal(response.status, 200)
  assert.equal((await response.json()).ok, true)
  const screen = JSON.parse(readFileSync(join(f.dir, 'state.json'), 'utf8'))
  assert.equal(screen.lastText, `\x1b[200~${text}\x1b[201~`, 'the accepted reply reached the fake terminal')
  assert.deepEqual(todayStats(f.db, f.now), before, 'owner replies do not resolve attention events')
  const rows = f.db.prepare("SELECT session_id, at, field, before, after, source FROM event WHERE field <> 'requiresAttention'").all()
  t.diagnostic(JSON.stringify({ http: response.status, events: rows, stats: todayStats(f.db, f.now) }))
  assert.equal(rows.length, 1, 'one successful reply must produce one owner audit event')
  const [event] = rows
  assert.deepEqual([event.session_id, event.field, event.before, event.source], [7, 'owner_input', null, 'owner'])
  assert.ok(Number.isFinite(Date.parse(event.at)), 'audit timestamp is parseable')
  const payload = JSON.parse(event.after)
  assert.equal(payload.kind, 'text')
  assert.equal(payload.text, text.slice(0, 500))
})

test('refused owner text records only its kind and reason without leaking input or changing attention', async (t) => {
  const f = await fixture(t, 'blocked')
  const text = 'private-owner-reply-do-not-persist'
  const before = todayStats(f.db, f.now)
  assert.deepEqual([before.raised, before.answered, before.within_3min], [2, 1, 1])

  const response = await f.post({ text, enter: true })

  assert.equal(response.status, 409)
  assert.deepEqual(await response.json(), { ok: false, code: 'prompt_blocked' })
  const screen = JSON.parse(readFileSync(join(f.dir, 'state.json'), 'utf8'))
  assert.equal(screen.lastText, undefined, 'refused input never reaches the terminal')
  assert.deepEqual(todayStats(f.db, f.now), before, 'refusal does not raise or resolve attention events')
  const allEvents = f.db.prepare('SELECT session_id, at, field, before, after, source FROM event').all()
  assert.equal(JSON.stringify(allEvents).includes(text), false, 'no event persists refused raw input')
  const rows = allEvents.filter((event) => event.field !== 'requiresAttention')
  t.diagnostic(JSON.stringify({ http: response.status, events: rows, stats: todayStats(f.db, f.now) }))
  assert.equal(rows.length, 1, 'one refused reply must produce one refusal audit event')
  const [event] = rows
  assert.deepEqual([event.session_id, event.field, event.before, event.source], [7, 'owner_input_refused', null, 'owner'])
  assert.ok(Number.isFinite(Date.parse(event.at)), 'audit timestamp is parseable')
  assert.deepEqual(JSON.parse(event.after), { kind: 'text', code: 'prompt_blocked' })
})

const ordinary = '☐ Fruit\nWhich fruit?\n❯ 1. Apple\n  2. Banana\nEnter to select · ↑/↓ to navigate · Esc to cancel'
for (const scenario of [
  { name: 'key', state: 'idle', operation: 'key', body: { key: 'enter' }, payload: { kind: 'key', key: 'enter' } },
  { name: 'escape while blocked', state: 'blocked', operation: 'key', body: { key: 'esc' }, payload: { kind: 'key', key: 'esc' } },
  { name: 'control', state: 'idle', operation: 'control', body: { kind: 'ultracode', value: true }, payload: { kind: 'control', control: 'ultracode' } },
  { name: 'confirmed answer', state: { status: 'blocked', screen: ordinary }, operation: 'answer', body: { choice: 1, confirmed: false }, payload: { kind: 'answer', choice: 1, ask_kind: 'question', confirmed: true } },
  { name: 'cancelled answer', state: { status: 'blocked', screen: ordinary }, operation: 'answer', body: { cancel: true, confirmed: true }, payload: { kind: 'answer', key: 'esc', ask_kind: 'question', confirmed: false } },
  { name: 'unconfirmed answer', state: { status: 'blocked', screen: ordinary, afterWriteScreen: 'Next question?' }, operation: 'answer', body: { choice: 2, confirmed: true }, payload: { kind: 'answer', choice: 2, ask_kind: 'question', confirmed: false } },
]) {
  test(`${scenario.name} produces one owner event containing only accepted metadata`, async (t) => {
    const f = await fixture(t, scenario.state)
    const binding = scenario.operation === 'answer' ? (await f.state()).ask : {}
    const expected = { ...scenario.payload, ...(binding.question_key ? { question_key: binding.question_key } : {}) }

    const response = await f.post({ ...binding, ...scenario.body, text: 'do-not-copy', ask_kind: 'approval', extra: 'private' }, scenario.operation)

    assert.equal(response.status, 200)
    const reply = await response.json()
    assert.equal(reply.ok, true)
    if (scenario.operation === 'answer') assert.equal(reply.confirmed, scenario.payload.confirmed)
    const rows = f.db.prepare("SELECT session_id, at, field, before, after, source FROM event WHERE source = 'owner'").all()
    assert.equal(rows.length, 1)
    assert.deepEqual([rows[0].session_id, rows[0].field, rows[0].before, rows[0].source], [7, 'owner_input', null, 'owner'])
    assert.ok(Number.isFinite(Date.parse(rows[0].at)))
    assert.deepEqual(JSON.parse(rows[0].after), expected)
  })
}

for (const scenario of [
  { operation: 'key', state: 'blocked', body: { key: 'enter' }, code: 'prompt_blocked' },
  { operation: 'control', state: 'working', body: { kind: 'ultracode', value: true }, code: 'working' },
  { operation: 'answer', state: { status: 'blocked', screen: ordinary }, body: { question_key: 'stale', screen_gen: 'stale', choice: 1 }, code: 'prompt_changed' },
  { operation: 'answer', state: { status: 'blocked', screen: ordinary }, body: { choice: 9 }, code: 'bad_choice', bind: true },
]) {
  test(`${scenario.operation} refusal ${scenario.code} persists only kind and code`, async (t) => {
    const f = await fixture(t, scenario.state)
    const binding = scenario.bind ? (await f.state()).ask : {}

    const response = await f.post({ ...binding, ...scenario.body, text: 'private-refused-input' }, scenario.operation)

    assert.equal(response.status, scenario.code === 'bad_choice' ? 400 : 409)
    assert.equal((await response.json()).code, scenario.code)
    const rows = f.db.prepare("SELECT field, after FROM event WHERE source = 'owner'").all()
    assert.deepEqual(rows.map((r) => ({ field: r.field, payload: JSON.parse(r.after) })),
      [{ field: 'owner_input_refused', payload: { kind: scenario.operation, code: scenario.code } }])
    const calls = readFileSync(join(f.dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((s) => JSON.parse(s))
    assert.equal(calls.some((c) => ['send-text', 'send-keys'].includes(c[1])), false)
  })
}

test('successful attachment send excludes attachment paths from its audit event', async (t) => {
  const f = await fixture(t, 'idle')
  const image = join(attachDir(), 'audit-private-image.png')

  const response = await f.post({ text: 'Describe this', images: [image] })

  assert.equal(response.status, 200)
  const rows = f.db.prepare("SELECT after FROM event WHERE source = 'owner'").all()
  assert.deepEqual(rows.map((r) => JSON.parse(r.after)), [{ kind: 'text', text: 'Describe this' }])
  assert.equal(JSON.parse(readFileSync(join(f.dir, 'state.json'), 'utf8')).lastText, `\x1b[200~${image}\x1b[201~`)
})

test('audit storage failure preserves successful dispatch so clients do not retry the input', async (t) => {
  const f = await fixture(t, 'idle')
  f.db.exec("CREATE TRIGGER fail_owner_audit BEFORE INSERT ON event WHEN NEW.source = 'owner' BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END")

  const response = await f.post({ text: 'send once' })

  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, audit: { ok: false, code: 'audit_failed' } })
  const calls = readFileSync(join(f.dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((s) => JSON.parse(s))
  assert.deepEqual(calls.filter((c) => c[1] === 'send-text'), [['pane', 'send-text', 'w1:p1', '\x1b[200~send once\x1b[201~']])
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM event WHERE source = 'owner'").get().n, 0)
})

test('invalid input is rejected before dispatch without a success or guard-refusal event', async (t) => {
  const f = await fixture(t, 'idle')

  const response = await f.post({ key: 'unlisted' }, 'key')

  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'bad_request')
  assert.deepEqual(f.db.prepare("SELECT after FROM event WHERE source = 'owner'").all(), [])
  assert.equal(readFileSync(join(f.dir, 'calls.jsonl'), 'utf8'), '')
})
