// 세션 창 터미널 탭의 실시간 흐름(streamLive). 가짜 herdr(test-support/fake-popup-guard-herdr.mjs)의 가짜 attach 를 실제 PTY 도우미 안에서 띄운다.
// 가짜 attach 는 시작·크기 바뀜·끝을 attach.jsonl 에 적고, 흐름에 SIZE:<행>x<열> 을 찍는다. 실제 herdr 는 띄우지 않는다.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = mkdtempSync(join(tmpdir(), 'whosup-popup-stream-'))
const previous = { HERDR_BIN_PATH: process.env.HERDR_BIN_PATH, POPUP_GUARD_FIXTURES: process.env.POPUP_GUARD_FIXTURES }
process.env.HERDR_BIN_PATH = fileURLToPath(new URL('../test-support/fake-popup-guard-herdr.mjs', import.meta.url))
process.env.POPUP_GUARD_FIXTURES = root
const popup = await import('../src/board/popup.mjs')
after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(root, { recursive: true, force: true })
})

const skip = process.platform === 'win32'   // 실시간 흐름은 윈도우에서 unsupported
let next = 0
function fixture(state) {
  const session = `whosuptest-guard-${9000 + ++next}`
  const dir = join(root, session)
  mkdirSync(dir)
  writeFileSync(join(dir, 'state.json'), JSON.stringify(state))
  writeFileSync(join(dir, 'calls.jsonl'), '')
  const lines = (file) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  return {
    target: { session, pane: 'w1:p1', row: { id: 500 + next, provider: 'claude', status: 'idle' } },
    calls: () => lines('calls.jsonl'),
    attaches: () => lines('attach.jsonl'),
  }
}

// 브라우저 쪽 흐름 하나(요청·응답 흉내). 응답에 쓴 SSE 를 사건으로 모으고, 조건이 맞을 때까지(최대 ms) 기다린다.
function viewer() {
  const req = Object.assign(new EventEmitter(), { destroyed: false })
  const res = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false, writableNeedDrain: false, writeHead() {} })
  const events = [], waits = new Set()
  const settle = () => { for (const w of waits) if (w.pred(events)) { waits.delete(w); clearTimeout(w.timer); w.ok() } }
  res.write = (chunk) => {
    const s = String(chunk)
    if (s.startsWith(':')) events.push({ type: 'ping' })
    else {
      const m = /^(?:event: (\w+)\n)?data: (.*)\n\n$/s.exec(s)
      events.push(m[1] ? { type: m[1], data: JSON.parse(m[2]) } : { type: 'data', text: Buffer.from(m[2], 'base64').toString('utf8') })
    }
    settle()
    return true
  }
  res.end = () => { res.writableEnded = true; events.push({ type: 'closed' }); settle() }
  const until = (pred, what, ms = 4000) => (pred(events) ? Promise.resolve() : new Promise((ok, no) => {
    const w = { pred, ok, timer: setTimeout(() => { waits.delete(w); no(new Error(`timed out waiting for ${what}: ${JSON.stringify(events)}`)) }, ms) }
    waits.add(w)
  }))
  const sizes = () => events.filter((e) => e.type === 'data').flatMap((e) => [...e.text.matchAll(/SIZE:(\d+x\d+)/g)].map((m) => m[1]))
  return { req, res, events, until, sizes, stream: () => events.find((e) => e.type === 'size')?.data.stream, ends: () => events.filter((e) => e.type === 'end').map((e) => e.data) }
}
const sized = (v, size) => v.until(() => v.sizes().includes(size), `SIZE:${size}`)
const ended = (v) => v.until((e) => e.some((x) => x.type === 'closed'), 'end of stream')

test('같은 세션의 터미널 탭을 다른 화면이 열면 옛 흐름은 reason "taken" 으로 끝나고, 옛 attach 가 끝난 뒤에 --takeover 로 새로 붙는다', { skip }, async (t) => {
  const f = fixture({ status: 'idle' })
  const a = viewer(), b = viewer()
  t.after(() => { a.req.emit('close'); b.req.emit('close') })
  assert.deepEqual(await popup.streamLive(f.target, a.req, a.res), { ok: true, streaming: true })
  await sized(a, '40x120')
  assert.deepEqual(await popup.streamLive(f.target, b.req, b.res), { ok: true, streaming: true })
  assert.deepEqual(a.ends(), [{ reason: 'taken' }])
  assert.equal(a.res.writableEnded, true)
  await sized(b, '40x120')
  const log = f.attaches(), first = log[0].pid
  const exitAt = log.findIndex((x) => x.pid === first && x.kind === 'exit')
  const startAt = log.findIndex((x) => x.pid !== first && x.kind === 'start')
  assert.ok(exitAt >= 0 && exitAt < startAt, JSON.stringify(log))
  const attaches = f.calls().filter((c) => c[0] === 'terminal' && c[1] === 'attach')
  // herdr 0.9.3 은 --takeover 를 terminal_id 뒤에서만 받는다(앞에 두면 "unknown option").
  assert.deepEqual(attaches, [['terminal', 'attach', 'terminal-1', '--takeover'], ['terminal', 'attach', 'terminal-1', '--takeover']])
  assert.deepEqual(await popup.termInput(f.target, a.stream(), 'x'), { ok: false, code: 'no_stream' })
  assert.deepEqual(await popup.termInput(f.target, b.stream(), 'x'), { ok: true })
  b.req.emit('close')
  await ended(b)
  assert.deepEqual(b.ends(), [{}], '보통 끝은 data {} 그대로')
})

test('크기를 가져간 흐름이 닫히면 터미널을 herdr 배치 크기로 되돌린 뒤에 끝낸다(휴대폰 42열이 남지 않게)', { skip }, async (t) => {
  const f = fixture({ status: 'idle', rows: 40, cols: 120 })
  const v = viewer()
  t.after(() => v.req.emit('close'))
  assert.deepEqual(await popup.streamLive(f.target, v.req, v.res), { ok: true, streaming: true })
  await sized(v, '40x120')
  assert.deepEqual(popup.termResize(f.target, v.stream(), 36, 42), { ok: true })
  await sized(v, '36x42')
  v.req.emit('close')
  await ended(v)
  assert.deepEqual(v.sizes(), ['40x120', '36x42', '40x120'])
  assert.deepEqual(f.attaches().filter((x) => x.kind !== 'exit').map((x) => [x.kind, x.size.join('x')]), [['start', '40x120'], ['resize', '36x42'], ['resize', '40x120']])
  assert.deepEqual(v.ends(), [{}])
})

test('크기를 가져가지 않은 흐름은 닫을 때 크기를 건드리지 않는다', { skip }, async (t) => {
  const f = fixture({ status: 'idle', rows: 40, cols: 120 })
  const v = viewer()
  t.after(() => v.req.emit('close'))
  await popup.streamLive(f.target, v.req, v.res)
  await sized(v, '40x120')
  v.req.emit('close')
  await ended(v)
  assert.deepEqual(f.attaches().map((x) => x.kind).filter((k) => k !== 'exit'), ['start'])
})

// 데스크톱 QA D6: herdr attach 는 프로그램이 켠 커서 모드(DECCKM, less 등)를 창에 알리지 않아 창은 늘 CSI 방향키를 보낸다.
// 방향키만 든 조각은 pane send-keys(그 pane 의 모드대로 바꿔 넣는다)로 보내고, 그 밖의 바이트는 attach 로 그대로 넘긴다.
test('방향키만 든 입력은 herdr send-keys 로, 수식키 방향키·글자가 섞인 조각은 attach 로 그대로 간다', { skip }, async (t) => {
  const f = fixture({ status: 'idle' })
  const v = viewer()
  t.after(() => v.req.emit('close'))
  await popup.streamLive(f.target, v.req, v.res)
  await sized(v, '40x120')
  const raw = () => v.events.filter((e) => e.type === 'data').flatMap((e) => [...e.text.matchAll(/IN:([0-9a-f]+)/g)].map((m) => m[1]))
  const keys = () => f.calls().filter((c) => c[0] === 'pane' && c[1] === 'send-keys')
  assert.deepEqual(await popup.termInput(f.target, v.stream(), '\x1b[A'), { ok: true })
  assert.deepEqual(await popup.termInput(f.target, v.stream(), '\x1bOB\x1b[A\x1b[C\x1b[D'), { ok: true })
  assert.deepEqual(keys(), [['pane', 'send-keys', 'w1:p1', 'up'], ['pane', 'send-keys', 'w1:p1', 'down', 'up', 'right', 'left']])
  assert.deepEqual(await popup.termInput(f.target, v.stream(), '\x1b[1;2A'), { ok: true })
  await v.until(() => raw().includes('1b5b313b3241'), 'modified arrow on the attach')
  assert.deepEqual(await popup.termInput(f.target, v.stream(), 'x\x1b[A'), { ok: true })
  await v.until(() => raw().includes('781b5b41'), 'mixed chunk on the attach')
  assert.deepEqual(raw(), ['1b5b313b3241', '781b5b41'], '방향키만 든 조각은 attach 로 가지 않는다')
  assert.equal(keys().length, 2)
})

test('열린 흐름에는 ping 주석을 쓰고, 응답이 끊겼거나 내보내지 못한 채 쌓이기만 하면 흐름을 끝낸다', { skip }, async (t) => {
  for (const kind of ['destroyed', 'stalled']) {
    const f = fixture({ status: 'idle' })
    const v = viewer()
    t.after(() => v.req.emit('close'))
    let closed
    const gone = new Promise((r) => { closed = r })
    assert.deepEqual(await popup.streamLive(f.target, v.req, v.res, { pingMs: 30, onClose: closed }), { ok: true, streaming: true })
    await v.until((e) => e.some((x) => x.type === 'ping'), 'ping')
    if (kind === 'destroyed') v.res.destroyed = true
    else v.res.writableNeedDrain = true
    let timer
    await Promise.race([gone, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`${kind}: stream not ended`)), 4000) })]).finally(() => clearTimeout(timer))
    assert.deepEqual(await popup.termInput(f.target, v.stream(), 'x'), { ok: false, code: 'no_stream' }, kind)
  }
})
