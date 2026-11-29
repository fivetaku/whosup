// 보드 안 세션 창 × herdr-core(Ovis·Herdr 앱) 세션. 가짜 코어(소켓)만 쓴다 — 실제 코어·앱·herdr는 띄우지 않는다.
// 판의 행은 낡았다고 보고(status 'idle'), 매번 코어에서 새로 읽은 상태·화면만 입력의 근거가 되는지 본다.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { closeSync, constants as fsConstants, createReadStream, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { startFakeCore, agentTerm, term } from '../test-support/fake-core.mjs'

const posixAttach = { skip: process.platform === 'win32' ? '터미널 탭 attach(실시간 흐름)는 윈도우에서 unsupported 로 거절한다(CHANGELOG 0.2.3: refused on Windows)' : false }
const dir = mkdtempSync(join(tmpdir(), 'wpc-'))
const SOCK = join(dir, 'core.sock')
Object.assign(process.env, {
  HC_SOCKET: SOCK, HC_SESSION: 'whosuptest-popcore', HERDR_BIN: join(dir, 'no-herdr'),
  WHOSUP_STATE_DIR: join(dir, 'state'), HERDR_PLUGIN_CONFIG_DIR: join(dir, 'config'),
  CLAUDE_PROJECTS_DIR: join(dir, 'claude', 'projects'), WHOSUP_READONLY: '0', WHOSUP_TAILSCALE: '0',
})
delete process.env.HERDR_BIN_PATH
delete process.env.WHOSUP_RUNTIMES
mkdirSync(process.env.CLAUDE_PROJECTS_DIR, { recursive: true })
mkdirSync(join(dir, 'claude', 'sessions'), { recursive: true })
const SID = '22222222-2222-4222-8222-222222222222'
writeFileSync(join(dir, 'claude', 'sessions', '70001.json'), JSON.stringify({ pid: 70001, sessionId: SID, cwd: '/work' }))
;(await import('../src/runtime/ovis.mjs'))._setLookup({ registryDirs: () => [], userDataDirs: () => [] })
const popup = await import('../src/board/popup.mjs')
const { writePopup } = await import('../src/board/popup-write.mjs')
const { openDb } = await import('../src/db.mjs')
const { startBoard } = await import('../src/board/server.mjs')

const fake = await startFakeCore(SOCK)
after(async () => { await fake.close(); rmSync(dir, { recursive: true, force: true }) })

const at = '2026-01-01T00:00:00Z'
const IDLE = 'Done.\n────────\n❯ \n────────\n? for shortcuts'
const QUESTION = '☐ Fruit\nWhich fruit?\n❯ 1. Apple\n  2. Banana\nEnter to select · ↑/↓ to navigate · Esc to cancel'
const PERMISSION = 'Bash command\n  touch /tmp/x\nDo you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel'
let nextId = 0
// 코어 터미널 t1 하나와 그 세션 행 하나. incarnation = 판이 기억한 그 터미널(created_ms 문자열).
function setup(t1, screen, { incarnation } = {}) {
  fake.override = null
  fake.terminals.clear(); fake.screens.clear(); fake.calls.length = 0; fake.written.length = 0
  fake.add(t1)
  fake.screens.set('t1', screen)
  const db = openDb(':memory:')
  const id = ++nextId
  db.prepare(`INSERT INTO session (id, runtime, runtime_ref, provider, provider_session, cwd, status, fields_json, first_seen, updated_at)
    VALUES (?, 'herdr-core', 'whosuptest-popcore/t1', 'claude', ?, '/work', 'idle', ?, ?, ?)`)
    .run(id, SID, JSON.stringify({ incarnation: incarnation === undefined ? String(t1.created_ms) : incarnation }), at, at)
  const target = popup.targetOf(db, id)
  return { db, id, target, sends: () => fake.calls.filter((c) => c.method === 'terminal.send').map((c) => c.params) }
}
const gen = (text) => createHash('sha256').update(text).digest('hex')
const rpcError = (kind) => `${JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: kind, data: { kind } } })}\n`

test('대상: 코어 세션을 열고, 화면은 그 세션의 코어에서만 읽는다', async () => {
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  assert.deepEqual([f.target.rt, f.target.ref], ['core', 'whosuptest-popcore/t1'])
  assert.deepEqual(await popup.readScreen(f.target), { ok: true, text: IDLE, gen: gen(IDLE) })
  const s = await popup.readState(f.target, f.target.row)
  assert.deepEqual([s.status, s.claude, s.ask], ['idle', true, null])
  assert.ok(fake.touched().every(([m, t]) => ['terminal.get', 'terminal.read'].includes(m) && t === 't1'))
  assert.deepEqual(fake.written, [])
  // 같은 주소의 다른 터미널·끝난 터미널·없는 터미널의 화면은 보여 주지 않는다(no_session)
  const other = setup(agentTerm('t1', 'idle'), 'someone else', { incarnation: '1' })
  await assert.rejects(popup.readScreen(other.target), { code: 'no_session' })
  fake.set('t1', { state: 'finished' })
  await assert.rejects(popup.readScreen(setup(agentTerm('t1', 'idle', { state: 'finished' }), IDLE).target), { code: 'no_session' })
  const gone = setup(agentTerm('t1', 'idle'), IDLE)
  fake.terminals.clear()
  await assert.rejects(popup.readScreen(gone.target), { code: 'no_session' })
  assert.equal(fake.calls.filter((c) => c.method === 'terminal.read').length, 0)
})

test('보내기: 쉬는 세션에는 붙여넣고 Enter 한 번 — 막힌 프로그램엔 치지 말고(force:false) 상태가 그대로일 때만(if)', async () => {
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  assert.deepEqual(await popup.sendText(f.target, 'hello\nworld', true), { ok: true })
  assert.deepEqual(fake.written, [{ terminal: 't1', text: 'hello\nworld' }])
  assert.deepEqual(f.sends().map(({ force, if: when }) => [force, when]), [[false, 'idle']])
  const w = setup(agentTerm('t1', 'working'), IDLE)
  assert.deepEqual(await popup.sendText(w.target, 'next', true), { ok: true })
  assert.deepEqual(w.sends().map(({ force, if: when }) => [force, when]), [[false, 'working']])
  const d = setup(agentTerm('t1', 'done', { turn: 1 }), IDLE)
  // 턴을 끝내고 입력을 기다리는 done 은 코어가 if 로 받지 않는다 — 조건 없이, 그래도 force:false
  assert.deepEqual(await popup.sendText(d.target, 'more', true), { ok: true })
  assert.deepEqual(d.sends().map(({ force, if: when }) => [force, when]), [[false, undefined]])
  // 별도 Enter는 전송 대기 중 다른 질문을 확인할 수 있어 보내지 않는다.
  const e = setup(agentTerm('t1', 'idle'), IDLE)
  assert.deepEqual(await popup.sendText(e.target, '', true), { ok: false, code: 'unsupported' })
  assert.deepEqual(await popup.sendText(e.target, ' \t\n', true), { ok: false, code: 'unsupported' })
  assert.deepEqual(fake.written, [])
})

test('막힘·셸·모름·다른 터미널: 글도 Enter 도 숫자도 치지 않는다', async () => {
  const cases = [
    [agentTerm('t1', 'blocked', { kind: 'question' }), QUESTION, {}, 'prompt_blocked'],
    [agentTerm('t1', 'blocked', { kind: 'permission' }), PERMISSION, {}, 'prompt_blocked'],
    [term('t1'), '$ ', {}, 'no_agent'],
    [agentTerm('t1', 'idle'), IDLE, { incarnation: '1794000000999' }, 'state_unknown'],   // 같은 주소의 다른 터미널
    [agentTerm('t1', 'idle', { state: 'finished' }), IDLE, {}, 'state_unknown'],
    [agentTerm('t1', 'idle'), IDLE, { incarnation: null }, 'state_unknown'],
  ]
  for (const [t1, screen, opts, code] of cases) {
    const f = setup(t1, screen, opts)
    assert.deepEqual(await popup.sendText(f.target, 'hello', true), { ok: false, code }, code)
    assert.deepEqual(await popup.sendText(f.target, '', true), { ok: false, code: 'unsupported' })
    for (const key of ['enter', '1', 'shift-tab']) assert.deepEqual(await popup.sendKey(f.target, key), { ok: false, code: 'unsupported' })
    assert.deepEqual(fake.written, [], code)
  }
})

test('쉬는 상태라도 화면에 확인 창이 떠 있으면 치지 않는다(코어 상태만 믿지 않는다)', async () => {
  const f = setup(agentTerm('t1', 'idle'), PERMISSION)
  assert.deepEqual(await popup.sendText(f.target, 'yes', true), { ok: false, code: 'prompt_blocked' })
  assert.deepEqual(fake.written, [])
})

test('확인 뒤 코어가 거절하면(상태가 바뀜·막힘·끝남) 그 코드로 답하고 다시 보내지 않는다', async () => {
  // 가로챙 요청은 가짜 코어의 calls 에 쌓이지 않는다 — 보낸 횟수는 여기서 센다
  let sent = 0
  const refuseSend = (answer) => (method) => (method === 'terminal.send' ? (sent++, answer) : undefined)
  for (const [kind, code] of [['status_mismatch', 'prompt_changed'], ['blocked', 'prompt_blocked'], ['finished', 'no_session']]) {
    const f = setup(agentTerm('t1', 'idle'), IDLE)
    sent = 0
    fake.override = refuseSend(rpcError(kind))
    const r = await writePopup(f.db, 'send', { id: f.id, text: 'hello', enter: true })
    assert.deepEqual([r.status, r.body], [409, { ok: false, code }], kind)
    assert.equal(sent, 1, kind)
    const audit = f.db.prepare("SELECT field, after FROM event WHERE source = 'owner'").all()
    assert.deepEqual(audit.map((a) => [a.field, JSON.parse(a.after).code]), [['owner_input_refused', code]], kind)
  }
  // 답 없이 끊긴 연결: 들어갔는지 모른다 — pane_error, 다시 보내지 않는다, 입력 기록도 남기지 않는다
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  sent = 0
  fake.override = refuseSend('close')
  const r = await writePopup(f.db, 'send', { id: f.id, text: 'hello', enter: true })
  assert.deepEqual([r.status, r.body], [409, { ok: false, code: 'pane_error' }])
  assert.equal(sent, 1)
  assert.deepEqual(f.db.prepare("SELECT field FROM event WHERE source = 'owner'").all(), [])
})

test('앱 세션의 일반 질문: 지금 화면의 질문에만 숫자 키 하나로 답하고, 낡은 화면·권한 확인 창에는 치지 않는다', async () => {
  const f = setup(agentTerm('t1', 'blocked', { kind: 'question' }), QUESTION)
  const s = await popup.readState(f.target, f.target.row)
  assert.equal(s.ask?.question, 'Which fruit?')
  assert.deepEqual(await popup.answer(f.target, { choice: 2, question_key: s.ask.question_key, screen_gen: 'stale' }), { ok: false, code: 'prompt_changed' })
  assert.deepEqual(fake.written, [])
  assert.deepEqual(await popup.answer(f.target, { choice: 2, question_key: s.ask.question_key, screen_gen: s.ask.screen_gen }), { ok: true, confirmed: false })
  assert.deepEqual(fake.written, [{ terminal: 't1', keys: ['2'] }])
  const p = setup(agentTerm('t1', 'blocked', { kind: 'permission' }), PERMISSION)
  assert.equal((await popup.readState(p.target, p.target.row)).ask, null)
  assert.deepEqual(await popup.answer(p.target, { choice: 1, question_key: 'x', screen_gen: 'y' }), { ok: false, code: 'prompt_changed' })
  assert.deepEqual(fake.written, [])
})

// Claude Code 의 여러 질문 묶음(실측 2026-11-27 화면 모양): 위에 탭 줄, │ 로 시작하는 질문(화면 폭에서 잘림), 설명 줄이 붙은 선택지.
const BUNDLE = [
  'earlier chat that may say anything: Bash command, Do you want to',
  '──────────────────────────────',
  '←  ☐ Scope  ☐ Notice  ☐ Data  ✔ Submit  →',
  '',
  '│ How far should round three go? Research shows the linear range is narrow and only',
  '│ 85 fractions fall inside it, so the full option is risky',
  '',
  '❯ 1. Required plus checks (Recommended)',
  '     Batch-verify lanes and markers before the deadline.',
  '  2. Required only',
  '     Leave the ladder feature off.',
  '  3. Everything',
  '  4. Type something.',
  '──────────────────────────────',
  '  5. Chat about this',
  '',
  'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
].join('\n')
test('여러 질문 묶음도 선택지로 읽는다 — 잘린 질문 글, 설명 줄, 글을 치는 선택지 표시', async () => {
  const f = setup(agentTerm('t1', 'blocked', { kind: 'question' }), BUNDLE)
  const s = await popup.readState(f.target, f.target.row)
  assert.equal(s.ask?.question, 'How far should round three go? Research shows the linear range is narrow and only 85 fractions fall inside it, so the full option is risky')
  assert.deepEqual(s.ask.options.map((o) => [o.number, o.input === true]), [[1, false], [2, false], [3, false], [4, true], [5, false]])
  assert.deepEqual(await popup.answer(f.target, { choice: 1, question_key: s.ask.question_key, screen_gen: s.ask.screen_gen }), { ok: true, confirmed: true })
  assert.deepEqual(fake.written, [{ terminal: 't1', keys: ['1'] }, { terminal: 't1', keys: ['enter'] }])
  // 같은 모양이라도 권한 상자 제목이 선택 창 안에 있으면 질문으로 보지 않는다
  const p = setup(agentTerm('t1', 'blocked', { kind: 'question' }), BUNDLE.replace('│ How far', '│ Bash command\n│ How far'))
  assert.equal((await popup.readState(p.target, p.target.row)).ask, null)
})

test('화면 오른쪽 세로선(같은 열에 여러 줄)이 있어도 질문·입력창을 읽는다', async () => {
  const ruled = (text) => text.split('\n').map((l) => `${l.padEnd(80)} │`).join('\n')
  assert.equal(popup.dropRightRule(ruled('a\nb\nc')), 'a\nb\nc')
  assert.equal(popup.dropRightRule('one │\ntwo'), 'one │\ntwo')                     // 한 줄만이면 내용으로 본다
  assert.equal(popup.dropRightRule(['가나 │', 'abcd │', 'ab가 │', '다 │'].join('\n')), '가나\nabcd\nab가\n다 │')   // 표시 너비(한글 2칸)가 같은 줄만
  const f = setup(agentTerm('t1', 'blocked', { kind: 'question' }), ruled(BUNDLE))
  const s = await popup.readState(f.target, f.target.row)
  assert.equal(s.ask?.options.length, 5)
  const idle = setup(agentTerm('t1', 'idle'), ruled(IDLE))
  assert.deepEqual(await popup.sendText(idle.target, 'hello', true), { ok: true })
})

test('터미널에서 답하기: 키는 사람이 본 화면이 그대로일 때만 들어간다 — 권한 확인 창에도, 낡은 화면에는 아니다', async () => {
  const f = setup(agentTerm('t1', 'blocked', { kind: 'permission' }), PERMISSION)
  const seen = (await popup.readScreen(f.target)).gen
  assert.deepEqual(await popup.sendKey(f.target, 'down'), { ok: false, code: 'unsupported' })
  assert.deepEqual(await popup.sendKey(f.target, 'down', gen('another screen')), { ok: false, code: 'prompt_changed' })
  assert.deepEqual(await popup.sendKey(f.target, 'bogus', seen), { ok: false, code: 'bad_request' })
  assert.deepEqual(await popup.sendKey(f.target, 'down', 'not-a-hash'), { ok: false, code: 'bad_request' })
  assert.deepEqual(fake.written, [])
  assert.deepEqual(await popup.sendKey(f.target, 'down', seen), { ok: true })
  assert.deepEqual(await popup.sendKey(f.target, '1', seen), { ok: true })
  assert.deepEqual(await popup.sendKey(f.target, 'enter', seen), { ok: true })
  assert.deepEqual(fake.written.map((w) => w.keys[0]), ['down', '1', 'enter'])
  // 다른 터미널·끝난 터미널에는 화면 지문이 맞아도 치지 않는다
  const other = setup(agentTerm('t1', 'blocked', { kind: 'permission' }), PERMISSION, { incarnation: '1' })
  assert.deepEqual(await popup.sendKey(other.target, 'enter', seen), { ok: false, code: 'state_unknown' })
  assert.deepEqual(fake.written, [])
  // 감사 기록에는 키만 남는다
  const h = setup(agentTerm('t1', 'blocked', { kind: 'permission' }), PERMISSION)
  const r = await writePopup(h.db, 'key', { id: h.id, key: 'enter', screen_gen: seen })
  assert.deepEqual([r.status, r.body], [200, { ok: true }])
  assert.deepEqual(h.db.prepare("SELECT after FROM event WHERE source = 'owner'").all().map((a) => JSON.parse(a.after)), [{ kind: 'key', key: 'enter' }])
})
test('Esc·Ctrl+C 는 막힌 세션에도 간다 — 그 터미널이 살아 있고 판이 기억한 그 터미널일 때만', async () => {
  const f = setup(agentTerm('t1', 'blocked', { kind: 'permission' }), PERMISSION)
  assert.deepEqual(await popup.sendKey(f.target, 'esc'), { ok: true })
  assert.deepEqual(await popup.sendKey(f.target, 'c-c'), { ok: true })
  assert.deepEqual(fake.written, [{ terminal: 't1', keys: ['esc'] }, { terminal: 't1', keys: ['ctrl+c'] }])
  // 판이 숫자로 기억했어도 같은 터미널이면 같은 것으로 본다(문자열로 비교)
  const n = setup(agentTerm('t1', 'blocked', { kind: 'question' }), QUESTION)
  n.db.prepare('UPDATE session SET fields_json = ? WHERE id = ?').run(JSON.stringify({ incarnation: fake.terminals.get('t1').created_ms }), n.id)
  assert.deepEqual(await popup.sendKey(popup.targetOf(n.db, n.id), 'esc'), { ok: true })
  const g = setup(agentTerm('t1', 'blocked', { kind: 'question' }), QUESTION, { incarnation: '1' })
  assert.deepEqual(await popup.sendKey(g.target, 'esc'), { ok: false, code: 'state_unknown' })
  assert.deepEqual(fake.written, [])
})

test('OMO 처럼 상태를 스스로 알리는 다른 에이전트: 대화 id 없이도 같은 프로그램이면 보내고, 막히면 치지 않는다', async () => {
  const OMO_SCREEN = ' pi  ~/work\n  some output\n > \n idle · 3 tools'
  const omoTerm = (state) => term('t1', { argv: ['bun', 'omo'], foreground: { argv: ['bun', 'omo'], cwd: '/work', name: 'bun', pid: 70001 }, status: { app: 'omo', state }, status_ms: 1794000100000, turn: 1 })
  const row = (t1) => {
    const f = setup(t1, OMO_SCREEN)
    f.db.prepare("UPDATE session SET provider = 'omo', provider_session = NULL WHERE id = ?").run(f.id)
    return { ...f, target: popup.targetOf(f.db, f.id) }
  }
  const idle = row(omoTerm('idle'))
  const s = await popup.readState(idle.target, idle.target.row)
  assert.deepEqual([s.status, s.can_submit, s.claude], ['idle', true, false])
  assert.deepEqual(await popup.sendText(idle.target, 'hello omo', true), { ok: true })
  assert.deepEqual(idle.sends().map(({ text, force, if: when }) => [text, force, when]), [['hello omo', false, 'idle']])
  const blocked = row(omoTerm('blocked'))
  assert.deepEqual(await popup.sendText(blocked.target, 'answer?', true), { ok: false, code: 'prompt_blocked' })
  assert.deepEqual(await popup.sendKey(blocked.target, 'esc'), { ok: true })
  assert.deepEqual(fake.written, [{ terminal: 't1', keys: ['esc'] }])
  // 같은 터미널을 다른 프로그램이 차지했으면 같은 세션이 아니다
  const other = row(omoTerm('idle'))
  fake.set('t1', { status: { app: 'claude-code', state: 'idle' } })
  assert.deepEqual(await popup.sendText(other.target, 'nope', true), { ok: false, code: 'state_unknown' })
  assert.deepEqual(await popup.sendKey(other.target, 'esc'), { ok: false, code: 'state_unknown' })
  assert.deepEqual(fake.written, [])
})

test('보관된 세션 줄로 온 입력은 같은 주소의 새 세션으로 바꿔 보내지 않는다', async () => {
  const f = setup(agentTerm('t1', 'blocked', { kind: 'permission' }), PERMISSION)
  // 수집기가 만드는 모양(collector.mjs detach): 옛 줄은 보관되고 주소가 ‘주소#id’로 바뀌며, 같은 주소에 새 줄이 생긴다
  const fresh = f.id + 1000
  f.db.prepare("UPDATE session SET archived = 1, runtime_ref = runtime_ref || '#' || id, provider_session = 'old-conversation' WHERE id = ?").run(f.id)
  f.db.prepare(`INSERT INTO session (id, runtime, runtime_ref, provider, provider_session, cwd, status, fields_json, first_seen, updated_at)
    VALUES (?, 'herdr-core', 'whosuptest-popcore/t1', 'claude', ?, '/work', 'blocked', ?, ?, ?)`)
    .run(fresh, SID, JSON.stringify({ incarnation: String(fake.terminals.get('t1').created_ms) }), at, at)
  assert.deepEqual(popup.targetOf(f.db, f.id), { error: 'no_session' })
  for (const key of ['esc', 'c-c']) {
    const r = await writePopup(f.db, 'key', { id: f.id, key })
    assert.deepEqual([r.status, r.body], [409, { ok: false, code: 'no_session' }], key)
  }
  assert.deepEqual(fake.written, [])
  // 창이 새 줄로 따라간 뒤(새 id)에는 그 터미널에 간다
  const r = await writePopup(f.db, 'key', { id: fresh, key: 'esc' })
  assert.deepEqual([r.status, r.body], [200, { ok: true }])
  assert.deepEqual(fake.written, [{ terminal: 't1', keys: ['esc'] }])
})

test('코어 세션에서 안 되는 것: Enter 없는 글·이미지 따로 붙여넣기는 unsupported, 아무것도 치지 않는다', async () => {
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  assert.deepEqual(await popup.sendText(f.target, 'draft only', false), { ok: false, code: 'unsupported' })
  assert.deepEqual(await popup.sendText(f.target, '', true, [join(popup.attachDir(), 'a.png')]), { ok: false, code: 'unsupported' })
  assert.deepEqual(fake.written, [])
  const r = await writePopup(f.db, 'send', { id: f.id, text: 'draft only', enter: false })
  assert.deepEqual([r.status, r.body], [409, { ok: false, code: 'unsupported' }])
  assert.deepEqual(f.db.prepare("SELECT field FROM event WHERE source = 'owner'").all().map((a) => a.field), ['owner_input_refused'])
})

test('터미널 탭 입력: 그 세션에 열린 흐름에만 들어간다 — 모양이 틀리거나 모르는 흐름이면 아무것도 치지 않는다', async () => {
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  assert.deepEqual(await popup.termInput(f.target, 'nope', 'x'), { ok: false, code: 'bad_request' })
  assert.deepEqual(await popup.termInput(f.target, 'a'.repeat(24), ''), { ok: false, code: 'bad_request' })
  assert.deepEqual(await popup.termInput(f.target, 'a'.repeat(24), 'x'.repeat(popup.MAX_INPUT + 1)), { ok: false, code: 'bad_request' })
  assert.deepEqual(await popup.termInput(f.target, 'a'.repeat(24), 'x'), { ok: false, code: 'no_stream' })
  assert.deepEqual(fake.written, [])
})

test('터미널 탭 흐름: attach 는 이미 raw 인 PTY 에서 뜨고, 붙자마자 친 Enter·Ctrl+C 도 바이트 그대로 간다(줄바꿈·신호로 바뀌지 않는다)', posixAttach, async (t) => {
  // 가짜 attach: 스스로 raw 로 바꾸지 않는다. 뜨자마자 PTY 의 입력 모드를 알리고, 받은 두 바이트를 16진으로 돌려준다.
  const fakeHc = join(dir, 'fake-hc.sh')
  writeFileSync(fakeHc, "#!/bin/sh\nprintf 'MODE:'; stty -a | tr ' \\t' '\\n\\n' | grep -xE -- '-?(icanon|isig|icrnl|echo)' | tr '\\n' ,; printf ':GOT:'; dd bs=1 count=2 2>/dev/null | od -An -tx1 | tr -d ' \\n'; printf ':END'\n", { mode: 0o755 })
  const was = process.env.HC_BIN; process.env.HC_BIN = fakeHc
  t.after(() => { if (was === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = was })
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  const req = Object.assign(new EventEmitter(), { destroyed: false })
  const res = Object.assign(new EventEmitter(), { destroyed: false, writeHead() {}, end() {} })
  const chunks = []
  let seen = '', gotHex
  const got = new Promise((r) => { gotHex = r })
  res.write = (s) => {
    chunks.push(String(s))
    const m = /^data: (\S+)/.exec(String(s))
    if (m) { seen += Buffer.from(m[1], 'base64').toString('latin1'); const g = /MODE:([^:]*):GOT:(\w*):END/.exec(seen); if (g) gotHex(g.slice(1)) }
    return true
  }
  t.after(() => req.emit('close'))
  assert.deepEqual(await popup.streamLive(f.target, req, res), { ok: true, streaming: true })
  const stream = JSON.parse(chunks[0].split('data: ')[1]).stream
  assert.deepEqual(await popup.termInput(f.target, stream, '\r\x03'), { ok: true })   // 도우미가 뜨자마자, 가짜 attach 가 읽기 전에
  let timer
  const [mode, hex] = await Promise.race([got, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no reply: ${JSON.stringify(seen)}`)), 5000) })]).finally(() => clearTimeout(timer))
  assert.deepEqual(mode.split(',').filter(Boolean).sort(), ['-echo', '-icanon', '-icrnl', '-isig'])   // exec 하는 순간 이미 raw
  assert.equal(hex, '0d03')
})

test('터미널 탭 흐름: 크기를 가져간 흐름이 닫히면 앱 터미널을 가져가기 전 크기로 되돌린 뒤에 끝낸다', posixAttach, async (t) => {
  // 가짜 attach: PTY 크기를 처음과 바뀔 때마다 SIZE:<행>x<열> 로 알린다.
  const fakeHc = join(dir, 'fake-hc-size.mjs')
  writeFileSync(fakeHc, `#!${process.execPath}\nconst p = () => process.stdout.write('SIZE:' + process.stdout.rows + 'x' + process.stdout.columns + '\\r\\n')\np(); process.stdout.on('resize', p); process.stdin.resume()\n`, { mode: 0o755 })
  const was = process.env.HC_BIN; process.env.HC_BIN = fakeHc
  t.after(() => { if (was === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = was })
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  const req = Object.assign(new EventEmitter(), { destroyed: false })
  const res = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false, writeHead() {} })
  const chunks = [], sizes = [], waits = []
  const check = () => { for (const w of [...waits]) if (w.pred()) { waits.splice(waits.indexOf(w), 1); w.ok() } }
  res.write = (s) => {
    chunks.push(String(s))
    const m = /^data: (\S+)/.exec(String(s))
    if (m) for (const x of Buffer.from(m[1], 'base64').toString('latin1').matchAll(/SIZE:(\d+x\d+)/g)) sizes.push(x[1])
    check(); return true
  }
  res.end = () => { res.writableEnded = true; check() }
  const until = (pred, what) => new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error(`timed out waiting for ${what}: ${JSON.stringify(sizes)}`)), 5000)
    waits.push({ pred, ok: () => { clearTimeout(timer); ok() } }); check()
  })
  t.after(() => req.emit('close'))
  assert.deepEqual(await popup.streamLive(f.target, req, res), { ok: true, streaming: true })
  await until(() => sizes.includes('40x120'), 'attach size')
  const stream = JSON.parse(chunks[0].split('data: ')[1]).stream
  assert.deepEqual(popup.termResize(f.target, stream, 36, 42), { ok: true })
  await until(() => sizes.includes('36x42'), 'claimed size')
  req.emit('close')
  await until(() => res.writableEnded, 'end of stream')
  assert.deepEqual(sizes, ['40x120', '36x42', '40x120'])
})

// QA D16: 가짜 코어에 붙은 실제 hc attach 는 SIGTERM 으로 끝나지 않아 창을 닫은 뒤에도 ppid 1 로 남았다. 가짜 attach 도 SIGTERM·SIGHUP 을
// 무시하고, 살아 있는 동안 FIFO 의 쓰는 쪽을 들고 있다 — 열리면 떠 있는 것이고, 프로세스가 죽으면(SIGKILL 포함) 읽는 쪽이 EOF 를 받는다.
test('터미널 탭 흐름: 창을 닫으면 SIGTERM 을 무시하는 attach 도 남지 않는다', { skip: process.platform === 'win32' }, async (t) => {
  const fifo = join(dir, 'stubborn.fifo'), pidFile = join(dir, 'stubborn.pid'), script = join(dir, 'stubborn-hc.sh')
  execFileSync('mkfifo', [fifo])
  writeFileSync(script, `#!/bin/sh\necho $$ > '${pidFile}'\ntrap '' TERM HUP\nexec 3>'${fifo}'\nwhile :; do sleep 1 3>&-; done\n`, { mode: 0o755 })
  const was = process.env.HC_BIN; process.env.HC_BIN = script
  let running
  const started = new Promise((resolve) => { running = resolve })
  const gone = new Promise((resolve) => createReadStream(fifo).on('open', running).on('end', resolve).on('error', resolve).resume())
  t.after(() => {
    if (was === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = was
    try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL') } catch {}   // 실패한 실행이 남긴 것만
    try { closeSync(openSync(fifo, fsConstants.O_WRONLY | fsConstants.O_NONBLOCK)) } catch {}   // attach 가 뜨지 못했으면 기다리는 열기를 푼다
  })
  const within = (p, what) => { let timer; return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`timed out: ${what}`)), 12000) })]).finally(() => clearTimeout(timer)) }
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  const req = Object.assign(new EventEmitter(), { destroyed: false })
  const res = Object.assign(new EventEmitter(), { destroyed: false, writeHead() {}, write() { return true }, end() {} })
  assert.deepEqual(await popup.streamLive(f.target, req, res), { ok: true, streaming: true })
  await within(started, 'the attach to start')
  req.emit('close')
  await within(gone, 'the attach to exit after the popup closed')
})

// GAP-6: 보드가 SIGTERM 으로 끝날 때(bin/whosup.mjs stop → stopAllLive) 창이 가져간 크기를 남기면 안 된다. 격리 rig 실측: 붙은 클라이언트가
// 없는 herdr 데스크는 보드를 끈 뒤에도 30x80 이었다(창을 닫으면 40x120 으로 돌아왔다). 가짜 attach 는 크기를 알리고, SIGTERM·SIGHUP·입력 끝을
// 무시하며, 살아 있는 동안 FIFO 의 쓰는 쪽을 든다(위 D16 테스트와 같은 확인).
test('보드를 끄면(stopAllLive) 크기를 가져간 흐름도 원래 크기로 되돌린 뒤 끝나고, SIGTERM 을 무시하는 attach 도 남지 않는다', { skip: process.platform === 'win32' }, async (t) => {
  const fifo = join(dir, 'shutdown.fifo'), pidFile = join(dir, 'shutdown.pid'), script = join(dir, 'shutdown-hc.mjs')
  execFileSync('mkfifo', [fifo])
  writeFileSync(script, `#!${process.execPath}\nimport { openSync, writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid))\nprocess.on('SIGTERM', () => {}).on('SIGHUP', () => {})\nopenSync(${JSON.stringify(fifo)}, 'w')\nconst p = () => { try { process.stdout.write('SIZE:' + process.stdout.rows + 'x' + process.stdout.columns + '\\r\\n') } catch {} }\nprocess.stdout.on('error', () => {})\np(); process.stdout.on('resize', p); process.stdin.on('error', () => {}).resume(); setInterval(() => {}, 1000)\n`, { mode: 0o755 })
  const was = process.env.HC_BIN; process.env.HC_BIN = script
  const gone = new Promise((resolve) => createReadStream(fifo).on('end', resolve).on('error', resolve).resume())
  t.after(() => {
    if (was === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = was
    try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL') } catch {}   // 실패한 실행이 남긴 것만
    try { closeSync(openSync(fifo, fsConstants.O_WRONLY | fsConstants.O_NONBLOCK)) } catch {}
  })
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  const req = Object.assign(new EventEmitter(), { destroyed: false })
  const res = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false, writeHead() {} })
  const chunks = [], sizes = [], waits = []
  const check = () => { for (const w of [...waits]) if (w.pred()) { waits.splice(waits.indexOf(w), 1); w.ok() } }
  res.write = (s) => {
    chunks.push(String(s))
    const m = /^data: (\S+)/.exec(String(s))
    if (m) for (const x of Buffer.from(m[1], 'base64').toString('latin1').matchAll(/SIZE:(\d+x\d+)/g)) sizes.push(x[1])
    check(); return true
  }
  res.end = () => { res.writableEnded = true; check() }
  const until = (p, what) => { let timer; return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`timed out waiting for ${what}: ${JSON.stringify(sizes)}`)), 12000) })]).finally(() => clearTimeout(timer)) }
  const when = (pred) => new Promise((ok) => { waits.push({ pred, ok }); check() })
  assert.deepEqual(await popup.streamLive(f.target, req, res), { ok: true, streaming: true })
  await until(when(() => sizes.includes('40x120')), 'attach size')
  const stream = JSON.parse(chunks[0].split('data: ')[1]).stream
  assert.deepEqual(popup.termResize(f.target, stream, 36, 42), { ok: true })
  await until(when(() => sizes.includes('36x42')), 'claimed size')
  await until(popup.stopAllLive(), 'stopAllLive')
  assert.deepEqual(sizes, ['40x120', '36x42', '40x120'])
  assert.equal(res.writableEnded, true)
  assert.equal(popup.liveCount(), 0)
  await until(gone, 'the attach to exit after shutdown')
})

// 설정 칩: Claude Code 화면을 흉내 낸다. 명령은 코어 한 요청(terminal.send, if idle)으로, 고르기·순환 키는 한 키씩(terminal.keys).
const PROMPT = (mode, border = '────────') => `Done.\n${border}\n❯ \n────────\n  ⏵⏵ ${mode} mode on (shift+tab to cycle)`
test('코어 세션 설정 칩: 울트라코드는 명령 한 줄을 코어 한 요청으로 붙여넣고 Enter 한다(if idle)', async () => {
  const f = setup(agentTerm('t1', 'idle'), PROMPT('auto'))
  fake.override = (method, p) => { if (method === 'terminal.send' && p.text === '/effort ultracode on') fake.screens.set('t1', PROMPT('auto', '─── high · ultracode · ───')) }
  const r = await popup.control(f.target, f.target.row, 'ultracode', true, { waitMs: 1500 })
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.ultracode, true)
  assert.deepEqual(f.sends(), [{ terminal: 't1', text: '/effort ultracode on', force: false, if: 'idle' }])
  assert.deepEqual(fake.calls.filter((c) => c.method === 'terminal.keys'), [], '키를 따로 치지 않는다')
})
test('코어 세션 설정 칩: 권한 모드는 shift+tab 을 한 키씩, 화면에 목표가 보일 때까지 보낸다', async () => {
  const f = setup(agentTerm('t1', 'idle'), PROMPT('manual'))
  fake.override = (method, p) => { if (method === 'terminal.keys' && p.keys?.[0] === 'shift+tab') fake.screens.set('t1', PROMPT('auto')) }
  const r = await popup.control(f.target, f.target.row, 'mode', 'auto', { waitMs: 1500 })
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.mode, 'auto')
  assert.deepEqual(fake.calls.filter((c) => c.method === 'terminal.keys').map((c) => c.params.keys), [['shift+tab']])
  assert.deepEqual(f.sends(), [])
})
// Claude Code 2.1.332 의 /model 고르기 화면(실측): 맨 아래에 번호 없는 '▸ More models' 줄이 있다.
const MODEL_ROWS = ['Default (recommended)  Opus 5.5 · Best for everyday', 'Opus 5.5               For complex work', 'Fable 5.2              For your toughest', 'Sonnet 5.5             Most efficient', 'Haiku 5.5              Fastest']
const MODEL_PICKER = (sel, check = 4) => `Done.\n▔▔▔▔▔▔▔▔\n  Select model\n  Your pick is the default for new sessions.\n${MODEL_ROWS.map((r, i) => `  ${i + 1 === sel ? '❯' : ' '} ${i + 1}.  ${i + 1 === check ? r.replace(/^(\S+ \S+)/, '$1 ✔') : r}  x`).join('\n')}\n  ${sel === 6 ? '❯' : ' '} ▸   More models\n  s to use this session only · Enter to save · Esc to cancel`
test('코어 세션 모델: 번호 없는 More models 줄로 내려가지 않고 목표 번호로 곧장 가서 s(이 세션만)로 고른다', async () => {
  const f = setup(agentTerm('t1', 'idle'), PROMPT('auto'))
  let sel = 4
  fake.override = (method, p) => {
    if (method === 'terminal.send' && p.text === '/model') fake.screens.set('t1', MODEL_PICKER(sel))
    if (method === 'terminal.keys') {
      const k = p.keys[0]
      if (k === 'up' || k === 'down') { sel += k === 'up' ? -1 : 1; fake.screens.set('t1', MODEL_PICKER(sel)) }
      if (k === 's') fake.screens.set('t1', `Done.\n  ⎿  Set model to Opus 5.5 for this session only\n────────\n❯ \n────────\n  ⏵⏵ auto mode on`)
    }
  }
  const r = await popup.control(f.target, f.target.row, 'model', 'opus', { waitMs: 1500 })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(fake.calls.filter((c) => c.method === 'terminal.keys').map((c) => c.params.keys[0]), ['up', 'up', 's'], 'Sonnet(4) → Opus(2): 위로 두 번, Enter·숫자 없음')
})
test('코어 세션 모델: 고르지 못하면 열린 고르기 화면을 Esc 로 닫는다(아무것도 저장하지 않는다)', async () => {
  const f = setup(agentTerm('t1', 'idle'), PROMPT('auto'))
  fake.override = (method, p) => {
    if (method === 'terminal.send' && p.text === '/model') fake.screens.set('t1', MODEL_PICKER(4))
    if (method === 'terminal.keys' && p.keys[0] === 'esc') fake.screens.set('t1', PROMPT('auto'))
  }
  const r = await popup.control(f.target, f.target.row, 'model', 'nosuchmodel', { waitMs: 500 })
  assert.equal(r.ok, false); assert.equal(r.code, 'not_reached')
  assert.deepEqual(fake.calls.filter((c) => c.method === 'terminal.keys').map((c) => c.params.keys[0]), ['esc'])
})
test('코어 세션 설정 칩: 새 세션 입력창의 안내 문구(Try "…")는 쓰다 만 글로 보지 않는다', async () => {
  const fresh = 'Welcome\n────────\n❯\u00a0Try "how do I log an error?"\n────────\n  ⏵⏵ auto mode on (shift+tab to cycle)'
  const f = setup(agentTerm('t1', 'idle'), fresh)
  fake.override = (method, p) => { if (method === 'terminal.send' && p.text === '/effort ultracode on') fake.screens.set('t1', fresh.replace('────────\n❯', '─── high · ultracode · ───\n❯')) }
  const r = await popup.control(f.target, f.target.row, 'ultracode', true, { waitMs: 1500 })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(f.sends().map((x) => x.text), ['/effort ultracode on'])
})
test('코어 세션 설정 칩: 쓰다 만 글·일하는 중·막힌 화면에서는 아무것도 치지 않는다', async () => {
  for (const [status, screen, code] of [['idle', 'Done.\n────────\n❯ half typed\n────────\n  ⏵⏵ auto mode on', 'draft'], ['working', PROMPT('auto'), 'working'], ['blocked', QUESTION, 'prompt_blocked']]) {
    const f = setup(agentTerm('t1', status), screen)
    const r = await popup.control(f.target, f.target.row, 'ultracode', true, { waitMs: 300 })
    assert.equal(r.ok, false, status); assert.equal(r.code, code, `${status}: ${r.code}`)
    assert.deepEqual(fake.written, [], status)
  }
})
test('코어 세션 설정 칩: 명령을 보내기 직전 화면이 바뀌었으면 보내지 않는다', async () => {
  const f = setup(agentTerm('t1', 'idle'), PROMPT('auto'))
  let reads = 0
  fake.override = (method) => { if (method === 'terminal.read' && ++reads === 2) fake.screens.set('t1', PROMPT('auto') + '\nnew line') }
  const r = await popup.control(f.target, f.target.row, 'ultracode', true, { waitMs: 300 })
  assert.equal(r.ok, false); assert.equal(r.code, 'prompt_changed')
  assert.deepEqual(fake.written, [])
})

test('HTTP: 쓰기 가능한 로컬 보드에서 코어 세션 화면을 읽고 보낸 입력은 기록된다. 읽기 전용 보드는 보내기를 막는다', async (t) => {
  const f = setup(agentTerm('t1', 'idle'), IDLE)
  const server = await startBoard(f.db, { port: 0, heartbeatPath: join(dir, 'heartbeat') })
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)) })
  const base = `http://127.0.0.1:${server.address().port}`
  const post = (body) => fetch(`${base}/api/term/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
  const screen = await fetch(`${base}/api/term/screen?id=${f.id}`, { signal: AbortSignal.timeout(5000) })
  assert.deepEqual([screen.status, await screen.json()], [200, { ok: true, text: IDLE, gen: gen(IDLE) }])
  const sent = await post({ id: f.id, text: 'hello', enter: true })
  assert.deepEqual([sent.status, await sent.json()], [200, { ok: true }])
  assert.deepEqual(f.db.prepare("SELECT field, after FROM event WHERE source = 'owner'").all().map((a) => [a.field, JSON.parse(a.after).text]), [['owner_input', 'hello']])
  // 앱 세션도 올리기를 받는다. 창이 그 경로를 글에 붙여 보내고, 코어에는 붙여넣고 Enter 한 번으로 간다.
  const upload = await fetch(`${base}/api/term/upload?id=${f.id}&name=a.png`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: new Uint8Array([1, 2, 3]), signal: AbortSignal.timeout(5000) })
  const up = await upload.json()
  assert.equal(upload.status, 200); assert.ok(up.ok && up.path.startsWith(popup.attachDir() + sep) && up.path.endsWith('-a.png'), up.path)
  const withFile = await post({ id: f.id, text: `look\n${up.path}`, enter: true })
  assert.deepEqual([withFile.status, await withFile.json()], [200, { ok: true }])
  process.env.WHOSUP_READONLY = '1'
  t.after(() => { process.env.WHOSUP_READONLY = '0' })
  const ro = await post({ id: f.id, text: 'again', enter: true })
  assert.equal(ro.status, 403)
  assert.deepEqual(fake.written, [{ terminal: 't1', text: 'hello' }, { terminal: 't1', text: `look\n${up.path}` }], '첨부 경로는 글과 함께 한 번에 간다. 읽기 전용이 된 뒤에는 아무것도 치지 않는다')
})
