// Normal localhost HTTP contracts. Guard, audit and remote policy belong to T3/T5/T6.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = mkdtempSync(join(tmpdir(), 'whosup-popup-routes-'))
const env = {
  HOME: root, USERPROFILE: root, TMPDIR: root,   // 윈도우의 homedir() 는 HOME 이 아니라 USERPROFILE 을 읽는다
  CLAUDE_PROJECTS_DIR: join(root, 'projects'),
  HERDR_BIN_PATH: fileURLToPath(new URL('../test-support/fake-popup-guard-herdr.mjs', import.meta.url)),
  POPUP_GUARD_FIXTURES: root,
  WHOSUP_STATE_DIR: root,
  HERDR_PLUGIN_CONFIG_DIR: join(root, 'config'),
  WHOSUP_READONLY: '0', WHOSUP_TAILSCALE: '0', WHOSUP_RUNTIMES: 'herdr',
  WHOSUP_STT_BIN: join(root, 'absent-stt'),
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
const { MAX_TEXT, UPLOAD_MAX, STT_MAX, BUILTIN_COMMANDS } = await import('../src/board/popup.mjs')
let next = 0
const screen = '\x1b[32mfixture terminal\x1b[0m\n\u2500\u2500\u2500 high \u00b7 /effort\n\u276f \n  \u23f8 manual mode on'
const at = '2026-01-01T00:00:00Z'
const prompt = JSON.stringify({ type: 'user', timestamp: at, message: { content: 'Explain the fixture.' } }) + '\n'
const reply = JSON.stringify({ type: 'assistant', timestamp: at, message: { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'Synthetic answer.' }] } }) + '\n'
const commands = join(root, '.claude', 'commands')
mkdirSync(commands, { recursive: true })
writeFileSync(join(commands, 'fixture-user.md'), 'User command')

async function fixture(t) {
  const session = `whosuptest-guard-${++next}`
  const dir = join(root, session)
  mkdirSync(join(dir, '.claude', 'commands'), { recursive: true })
  writeFileSync(join(dir, '.claude', 'commands', 'fixture-project.md'), 'Project command')
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ status: 'idle', screen }))
  writeFileSync(join(dir, 'calls.jsonl'), '')
  const conversation = randomUUID()
  const project = join(env.CLAUDE_PROJECTS_DIR, session)
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, `${conversation}.jsonl`), prompt + reply)
  const db = openDb(':memory:')
  const insert = db.prepare(`INSERT INTO session (id, runtime, runtime_ref, provider, provider_session, cwd, status, first_seen, updated_at)
    VALUES (?, ?, ?, 'claude', ?, ?, 'working', ?, ?)`)
  insert.run(7, 'herdr', `${session}/w1:p1`, conversation, dir, at, at)
  insert.run(8, 'tmux', 'fixture/t1', conversation, dir, at, at)   // 창이 열지 않는 런타임(herdr-core 는 test/popup-core.test.mjs)
  t.after(() => db.close())
  const server = await startBoard(db, { port: 0, heartbeatPath: join(dir, 'heartbeat') })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return {
    base: `http://127.0.0.1:${address.port}`,
    dir,
    calls: () => readFileSync(join(dir, 'calls.jsonl'), 'utf8'),
    get: (path) => fetch(`http://127.0.0.1:${address.port}${path}`, { signal: AbortSignal.timeout(5000) }),
    post: (operation, body) => fetch(`http://127.0.0.1:${address.port}/api/term/${operation}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    }),
  }
}

test('GET screen preserves terminal ANSI bytes in the client text field', async (t) => {
  const f = await fixture(t)
  const response = await f.get('/api/term/screen?id=7')
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^application\/json/)
  assert.deepEqual(await response.json(), { ok: true, text: screen + '\n', gen: createHash('sha256').update(screen + '\n').digest('hex') })
})

test('GET state combines live status with terminal settings and the selected conversation model', async (t) => {
  const f = await fixture(t)
  const response = await f.get('/api/term/state?id=7')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    ok: true, status: 'idle', mode: 'manual', effort: 'high', ultracode: false,
    model: 'claude-sonnet-5-5', modelLabel: 'Sonnet 5.5', claude: true, ask: null,
    agent_caps: { chat: true, stats: true, ask: true, commands: true, model: true, control: true },
  })
})

for (const incremental of [false, true]) {
  test(`GET chat ${incremental ? 'forwards the byte cursor' : 'returns the initial conversation'} with the requested id`, async (t) => {
    const f = await fixture(t)
    const response = await f.get(`/api/term/chat?id=7${incremental ? `&after=${Buffer.byteLength(prompt)}` : ''}`)
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual({ ok: body.ok, chat: body.chat, id: body.id, reset: body.reset, offset: body.offset },
      { ok: true, chat: true, id: 7, reset: !incremental, offset: Buffer.byteLength(prompt + reply) })
    assert.deepEqual(body.messages, [
      ...(!incremental ? [{ role: 'user', text: 'Explain the fixture.', at }] : []),
      { role: 'assistant', text: 'Synthetic answer.', at },
    ])
    assert.equal(f.calls(), '', 'chat reads the synthetic log without touching the terminal')
  })
}

test('GET commands returns client command objects from the selected project and isolated home', async (t) => {
  const f = await fixture(t)
  const response = await f.get('/api/term/commands?id=7')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, commands: [
    ...BUILTIN_COMMANDS.map(([name, desc]) => ({ name, desc, kind: 'builtin' })),
    { name: 'fixture-user', desc: '', kind: 'command' },
    { name: 'fixture-project', desc: '', kind: 'command' },
  ] })
  assert.equal(f.calls(), '')
})

// GET query coercion and POST JSON ids are separate transport boundaries.
for (const scenario of [
  { label: 'absent', query: '', body: {}, getStatus: 409, postStatus: 400, getCode: 'no_session', postCode: 'bad_request' },
  { label: 'missing row', query: '?id=999', body: { id: 999 }, getStatus: 409, postStatus: 409, getCode: 'no_session', postCode: 'no_session' },
  { label: 'unsupported runtime', query: '?id=8', body: { id: 8 }, getStatus: 409, postStatus: 409, getCode: 'unsupported', postCode: 'unsupported' },
  { label: 'invalid type', query: '?id=invalid', body: { id: '7' }, getStatus: 400, postStatus: 400, getCode: 'bad_request', postCode: 'bad_request' },
]) {
  for (const method of ['GET', 'POST']) {
    test(`${method} rejects ${scenario.label} session ids before invoking herdr`, async (t) => {
      const f = await fixture(t)
      const response = method === 'GET'
        ? await f.get(`/api/term/screen${scenario.query}`)
        : await f.post('send', { ...scenario.body, text: 'hello' })
      assert.equal(response.status, method === 'GET' ? scenario.getStatus : scenario.postStatus)
      assert.deepEqual(await response.json(), { ok: false, code: method === 'GET' ? scenario.getCode : scenario.postCode })
      assert.equal(f.calls(), '')
    })
  }
}

// T5 already owns unlisted string keys. These cover JSON types and send validation over HTTP.
for (const [label, operation, input] of [
  ['numeric text', 'send', { text: 42 }],
  ['object text', 'send', { text: {} }],
  ['array text', 'send', { text: [] }],
  ['boolean text', 'send', { text: false }],
  ['text above the character limit', 'send', { text: 'x'.repeat(MAX_TEXT + 1) }],
  ['NUL text', 'send', { text: 'a\0b' }],
  ['escape text', 'send', { text: 'a\x1bb' }],
  ['non-array images', 'send', { text: 'hello', images: {} }],
  ['non-string image', 'send', { text: 'hello', images: [42] }],
  ['numeric key', 'key', { key: 1 }],
  ['missing key', 'key', {}],
]) {
  test(`POST ${operation} rejects ${label} with 400 before invoking herdr`, async (t) => {
    const f = await fixture(t)
    const response = await f.post(operation, { id: 7, ...input })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { ok: false, code: 'bad_request' })
    assert.equal(f.calls(), '')
  })
}

test('POST send accepts exactly MAX_TEXT multibyte characters without truncating them', async (t) => {
  const f = await fixture(t)
  const text = '\uac00'.repeat(MAX_TEXT)
  writeFileSync(join(f.dir, 'state.json'), JSON.stringify({ status: 'idle' }))
  const response = await f.post('send', { id: 7, text, enter: false })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  assert.equal(JSON.parse(readFileSync(join(f.dir, 'state.json'), 'utf8')).lastText, `\x1b[200~${text}\x1b[201~`)
})

for (const [path, raw] of [['/api/term/send', '{"id":7,'], ['/api/seen', 'null'], ['/api/settings', '{bad']]) {
  test(`POST ${path} with a malformed JSON body (${raw}) answers 400 bad_json and writes nothing`, async (t) => {
    const f = await fixture(t)
    const response = await fetch(f.base + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: raw, signal: AbortSignal.timeout(5000),
    })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'bad json', code: 'bad_json' })
    assert.equal(f.calls(), '')
  })
}

for (const [path, type, limit] of [
  ['/api/term/upload?id=7&name=fixture.png', 'image/png', UPLOAD_MAX],
  ['/api/stt?lang=en', 'audio/webm', STT_MAX],
]) {
  test(`POST ${path} rejects a declared oversized attachment without receiving its body`, async (t) => {
    const f = await fixture(t)
    const response = await new Promise((resolve, reject) => {
      const req = request(f.base + path, {
        method: 'POST', agent: false, signal: AbortSignal.timeout(5000),
        headers: { 'content-type': type, 'content-length': String(limit + 1) },
      }, (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => { body += chunk })
        res.on('error', reject)
        res.on('end', () => resolve({ status: res.statusCode, connection: res.headers.connection, body: JSON.parse(body) }))
      })
      req.on('error', reject)
      t.after(() => req.destroy())
      req.flushHeaders()
    })
    assert.deepEqual(response, { status: 413, connection: 'close', body: { error: 'body too large', code: 'body_too_large' } })
    assert.equal(f.calls(), '')
  })
}

test('STT discovery reports no engine and audio POST returns deterministic 501 no_stt', async (t) => {
  const f = await fixture(t)
  // The resolver also probes fixed system paths: PATH alone cannot isolate it.
  // Hide only executable candidates at the filesystem boundary, never execute STT.
  const exists = fs.existsSync
  const probe = t.mock.method(fs, 'existsSync', (path) =>
    ['whisper', 'mlx_whisper', 'absent-stt'].includes(basename(String(path))) ? false : exists(path))
  syncBuiltinESMExports()
  t.after(() => { probe.mock.restore(); syncBuiltinESMExports() })
  await t.test('GET discovery', async () => {
    const response = await f.get('/api/stt')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true, engine: null })
  })
  await t.test('POST audio', async () => {
    const response = await fetch(`${f.base}/api/stt?lang=en`, {
      method: 'POST', headers: { 'content-type': 'audio/webm' },
      body: Buffer.from('synthetic audio'), signal: AbortSignal.timeout(5000),
    })
    assert.equal(response.status, 501)
    assert.deepEqual(await response.json(), { ok: false, code: 'no_stt' })
    assert.equal(f.calls(), '')
  })
})
