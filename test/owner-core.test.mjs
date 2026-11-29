// 소유자 원격 작업 × 앱(herdr-core) 세션. 가짜 코어(소켓)와 소유자 전용 리스너만 쓴다 — 실제 코어·앱·Tailscale은 띄우지 않는다.
// 원격 소유자는 앱 세션에 로컬과 같이 글과 답을 보낸다. 들어갈지는 서버의 코어 가드(can_submit과 같은 규칙)가 정한다.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentTerm, startFakeCore } from '../test-support/fake-core.mjs'
import { ownerFixture } from '../test-support/owner-serve.mjs'

const dir = mkdtempSync(join(tmpdir(), 'whosup-owner-core-'))
const SOCK = join(dir, 'core.sock')
Object.assign(process.env, {
  HOME: dir, USERPROFILE: dir, HC_SOCKET: SOCK, HC_SESSION: 'whosuptest-ownercore', HERDR_BIN: join(dir, 'no-herdr'),
  WHOSUP_STATE_DIR: join(dir, 'state'), HERDR_PLUGIN_CONFIG_DIR: join(dir, 'config'),
  CLAUDE_PROJECTS_DIR: join(dir, 'claude', 'projects'), WHOSUP_READONLY: '0', WHOSUP_TAILSCALE: '0',
})
delete process.env.HERDR_BIN_PATH
delete process.env.WHOSUP_RUNTIMES
mkdirSync(process.env.CLAUDE_PROJECTS_DIR, { recursive: true })
mkdirSync(join(dir, 'claude', 'sessions'), { recursive: true })
const SID = '33333333-3333-4333-8333-333333333333'
writeFileSync(join(dir, 'claude', 'sessions', '70001.json'), JSON.stringify({ pid: 70001, sessionId: SID, cwd: '/work' }))
;(await import('../src/runtime/ovis.mjs'))._setLookup({ registryDirs: () => [], userDataDirs: () => [] })
const { openDb } = await import('../src/db.mjs')

const fake = await startFakeCore(SOCK)
after(async () => { await fake.close(); rmSync(dir, { recursive: true, force: true }) })

const at = '2026-01-01T00:00:00Z'
const IDLE = 'Done.\n────────\n❯ \n────────\n? for shortcuts'
const QUESTION = '☐ Fruit\nWhich fruit?\n❯ 1. Apple\n  2. Banana\nEnter to select · ↑/↓ to navigate · Esc to cancel'

test('remote owner: an app session gets text only while the core guard allows it, and bound answers', async (t) => {
  const t1 = fake.add(agentTerm('t1', 'idle'))
  fake.screens.set('t1', IDLE)
  const db = openDb(':memory:'); t.after(() => db.close())
  db.prepare(`INSERT INTO session (id, runtime, runtime_ref, provider, provider_session, cwd, status, fields_json, first_seen, updated_at)
    VALUES (5, 'herdr-core', 'whosuptest-ownercore/t1', 'claude', ?, '/work', 'idle', ?, ?, ?)`).run(SID, JSON.stringify({ incarnation: String(t1.created_ms) }), at, at)
  const { call } = await ownerFixture(t, db)
  const send = (text) => call('/api/term/send', { body: { id: 5, text, enter: true } })

  assert.equal((await call('/api/board')).body.owner_work, true)
  assert.equal((await call('/api/term/state?id=5')).body.can_submit, true)
  assert.deepEqual(await send('hello'), { status: 200, body: { ok: true } })
  assert.deepEqual(fake.written, [{ terminal: 't1', text: 'hello' }])

  // The agent stops reporting its state. The core itself would type this (no if, no block), so only the
  // server's guard (can_submit false) keeps it out.
  fake.set('t1', { status: null })
  assert.equal((await call('/api/term/state?id=5')).body.can_submit, false)
  const unknown = await send('unreported')
  assert.deepEqual(unknown, { status: 409, body: { ok: false, code: 'state_unknown' } })
  assert.deepEqual(fake.written, [{ terminal: 't1', text: 'hello' }])

  // A blocked program: the core guard refuses the text and nothing is typed.
  fake.set('t1', { status: { app: 'claude-code', state: 'blocked' } })
  fake.screens.set('t1', QUESTION)
  const s = (await call('/api/term/state?id=5')).body
  assert.equal(s.can_submit, false)
  assert.deepEqual(await send('again'), { status: 409, body: { ok: false, code: 'prompt_blocked' } })
  assert.deepEqual(fake.written, [{ terminal: 't1', text: 'hello' }])
  // The ordinary question on the current screen takes one bound answer.
  assert.equal(s.ask?.kind, 'question')
  const answered = await call('/api/term/answer', { body: { id: 5, choice: 2, question_key: s.ask.question_key, screen_gen: s.ask.screen_gen } })
  assert.equal(answered.body.ok, true)
  assert.deepEqual(fake.written.slice(1, 2), [{ terminal: 't1', keys: ['2'] }])
})
