import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { control, sendKey, sendText } from '../src/board/popup.mjs'
import * as popup from '../src/board/popup.mjs'
import { openDb } from '../src/db.mjs'
import { startBoard } from '../src/board/server.mjs'

const root = mkdtempSync(join(tmpdir(), 'whosup-popup-guard-'))
const previous = { HERDR_BIN_PATH: process.env.HERDR_BIN_PATH, POPUP_GUARD_FIXTURES: process.env.POPUP_GUARD_FIXTURES, WHOSUP_TAILSCALE: process.env.WHOSUP_TAILSCALE }
process.env.HERDR_BIN_PATH = fileURLToPath(new URL('../test-support/fake-popup-guard-herdr.mjs', import.meta.url))
process.env.POPUP_GUARD_FIXTURES = root
process.env.WHOSUP_TAILSCALE = '0'
after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(root, { recursive: true, force: true })
})

let next = 0
const row = { provider: 'claude', status: 'idle' } // Deliberately stale board state.
const approval = '\u2610 Fruit\n\u276f 1. Apple\n  2. Banana\nEnter to select \u00b7 Esc to cancel'
function fixture(state) {
  const session = `whosuptest-guard-${++next}`
  const dir = join(root, session)
  mkdirSync(dir)
  writeFileSync(join(dir, 'state.json'), JSON.stringify(state))
  writeFileSync(join(dir, 'calls.jsonl'), '')
  return {
    target: { session, pane: 'w1:p1', row },
    calls: () => readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
    state: () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')),
    update: (next) => writeFileSync(join(dir, 'state.json'), JSON.stringify(next)),
  }
}

const ordinary = '☐ Fruit\nWhich fruit?\n❯ 1. Apple\n  2. Banana\nEnter to select · ↑/↓ to navigate · Esc to cancel'
test('state exposes bound ordinary question and numbered labels', async () => {
  const f = fixture({ status: 'blocked', screen: ordinary })
  const s = await popup.readState(f.target, row)
  assert.equal(s.status, 'blocked')
  assert.equal(s.ask.question, 'Which fruit?')
  assert.deepEqual(s.ask.options, [{ number: 1, label: 'Apple' }, { number: 2, label: 'Banana' }])
  assert.match(s.ask.question_key, /^[a-f0-9]{64}$/)
  assert.match(s.ask.screen_gen, /^[a-f0-9]{64}$/)
})

// QA R-05: 휴대폰 42열에서는 끝줄 "Enter to select · ↑/↓ to navigate · Esc to cancel"(49자)이 두 줄로 꺾인다.
for (const [label, footer] of [
  ['hard-wrapped by the terminal at 42 columns', 'Enter to select · ↑/↓ to navigate · Esc to\n cancel'],
  ['word-wrapped by the program', 'Enter to select · ↑/↓ to navigate · Esc\nto cancel'],
  ['wrapped earlier', 'Enter to select · ↑/↓ to\nnavigate · Esc to cancel'],
]) {
  test(`state reads an ordinary question whose footer is ${label}`, async () => {
    const f = fixture({ status: 'blocked', screen: ordinary.replace('Enter to select · ↑/↓ to navigate · Esc to cancel', footer) })
    const s = await popup.readState(f.target, row)
    assert.equal(s.ask?.question, 'Which fruit?')
    assert.deepEqual(s.ask.options, [{ number: 1, label: 'Apple' }, { number: 2, label: 'Banana' }])
  })
}

test('history above the selector cannot hide an ordinary question (real 2026-11-26 screen shape)', async () => {
  const history = 'Raise the hook\'s "timeout" to allow more time.\nPlan:\n1. Read\n2. Write\n❯ Use the AskUserQuestion tool\n'
  const f = fixture({ status: 'blocked', screen: `${history}──────\n ${ordinary}`.replace('  2. Banana', '  2. Banana\n  3. Type something.\n──────\n  4. Chat about this') })
  const s = await popup.readState(f.target, row)
  assert.equal(s.ask?.question, 'Which fruit?')
  assert.deepEqual(s.ask.options.map((o) => o.number), [1, 2, 3, 4])
})

for (const [name, screen] of [
  ['permission', ordinary.replace('Which fruit?', 'Do you want to allow this tool?')],
  ['trust', ordinary.replace('Which fruit?', 'Do you trust this folder?')],
  ['plan', ordinary.replace('Which fruit?', 'Would you like to proceed with this plan?')],
  ['ambiguous', approval],
  ['missing question UI', ordinary.replace('☐ Fruit\n', '')],
]) {
  test(`${name}: no actionable ask and answer sends no keys`, async () => {
    const f = fixture({ status: 'blocked', screen })
    assert.equal((await popup.readState(f.target, row)).ask, null)
    assert.equal((await popup.answer(f.target, { question_key: 'x', screen_gen: 'x', choice: 1 })).ok, false)
    assert.deepEqual(writes(f), [])
  })
}

test('answer rejects stale screen, changed incarnation, invalid choice and non-blocked state', async () => {
  const f = fixture({ status: 'blocked', screen: ordinary })
  const ask = (await popup.readState(f.target, row)).ask
  assert.equal((await popup.answer(f.target, { ...ask, screen_gen: 'stale', choice: 1 })).code, 'prompt_changed')
  assert.equal((await popup.answer(f.target, { ...ask, choice: 9 })).code, 'bad_choice')
  f.update({ status: 'blocked', screen: ordinary, incarnation: 'conversation-2' })
  assert.equal((await popup.answer(f.target, { ...ask, choice: 1 })).code, 'prompt_changed')
  f.update({ status: 'idle', screen: ordinary })
  assert.equal((await popup.answer(f.target, { ...ask, choice: 1 })).code, 'not_asking')
  assert.deepEqual(writes(f), [])
})

test('answer sends the explicit number, but no Enter after screen changes', async () => {
  const f = fixture({ status: 'blocked', screen: ordinary, afterWriteScreen: ordinary.replace('❯ 1.', '  1.').replace('  2.', '❯ 2.') })
  const ask = (await popup.readState(f.target, row)).ask
  const result = await popup.answer(f.target, { ...ask, choice: 2 })
  assert.equal(result.ok, true)
  assert.equal(result.confirmed, false)
  assert.deepEqual(writes(f), [['pane', 'send-keys', 'w1:p1', '2']])
})

test('answer never follows a number with Enter into an approval', async () => {
  const f = fixture({ status: 'blocked', screen: ordinary, afterWriteScreen: 'Do you want to proceed?\n❯ 1. Yes\n 2. No\nEnter to confirm' })
  const ask = (await popup.readState(f.target, row)).ask
  assert.equal((await popup.answer(f.target, { ...ask, choice: 1 })).confirmed, false)
  assert.deepEqual(enters(f), [])
})

test('answer only confirms an unchanged highlighted choice, cancellation sends Esc only', async () => {
  for (const body of [{ choice: 1 }, { cancel: true }]) {
    const f = fixture({ status: 'blocked', screen: ordinary })
    const ask = (await popup.readState(f.target, row)).ask
    assert.equal((await popup.answer(f.target, { ...ask, ...body })).ok, true)
    assert.deepEqual(writes(f).map((c) => c[3]), body.cancel ? ['esc'] : ['1', 'enter'])
  }
})

test('answer refuses Enter after an incarnation change caused by the number', async () => {
  const f = fixture({ status: 'blocked', screen: ordinary, afterWriteIncarnation: 'conversation-2' })
  const ask = (await popup.readState(f.target, row)).ask
  assert.equal((await popup.answer(f.target, { ...ask, choice: 1 })).confirmed, false)
  assert.deepEqual(writes(f).map((c) => c[3]), ['1'])
})

test('a missing live incarnation cannot produce an actionable binding', async () => {
  const f = fixture({ status: 'blocked', screen: ordinary, incarnation: '' })
  assert.equal((await popup.readState(f.target, row)).ask, null)
})

test('HTTP state and answer use the same binding; guards are 409 and invalid choices are 400', async () => {
  const f = fixture({ status: 'blocked', screen: ordinary })
  const db = openDb(':memory:')
  db.prepare("INSERT INTO session (runtime, runtime_ref, provider, provider_session, first_seen, updated_at) VALUES ('herdr', ?, 'claude', 'conversation-1', 'now', 'now')").run(`${f.target.session}/w1:p1`)
  const server = await startBoard(db, { port: 0, heartbeatPath: join(root, 'heartbeat') })
  const base = `http://127.0.0.1:${server.address().port}`
  const post = (path, body) => fetch(`${base}/api/term/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, ...body }) })
  try {
    const state = await (await fetch(`${base}/api/term/state?id=1`)).json()
    assert.equal(state.ask.options[1].number, 2)
    assert.equal((await post('send', { text: 'hello', enter: true })).status, 409)
    assert.equal((await post('key', { key: 'enter' })).status, 409)
    assert.equal((await post('answer', { ...state.ask, choice: 9 })).status, 400)
    assert.equal((await post('answer', { ...state.ask, screen_gen: 'old', choice: 1 })).status, 409)
    assert.deepEqual(writes(f), [])
    const response = await post('answer', { ...state.ask, cancel: true })
    assert.equal(response.status, 200)
    assert.deepEqual(writes(f).map((c) => c[3]), ['esc'])
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
    db.close()
  }
})

for (const [kind, value] of [['ultracode', true], ['effort', 'high'], ['model', 'opus']]) {
  test(`${kind}: command prompt timeout never sends Enter`, async () => {
    const f = fixture({ status: 'idle', screen: '❯ ' })
    const r = await control(f.target, row, kind, value, { waitMs: 0 })
    assert.equal(r.code, 'not_found')
    assert.deepEqual(enters(f), [])
  })
}

test('all writes share one pane lock', async () => {
  const f = fixture({ status: 'idle' })
  const first = sendText(f.target, 'hello', true)
  assert.equal((await sendKey(f.target, 'enter')).code, 'busy')
  assert.equal((await first).ok, true)
  assert.equal(enters(f).length, 1)
})
const writes = (f) => f.calls().filter((c) => c[0] === 'pane' && ['send-text', 'send-keys'].includes(c[1]))
const enters = (f) => writes(f).filter((c) => c[1] === 'send-keys' && c[3] === 'enter')
const inputFrame = '────────────────\n❯ \n────────────────\n? for shortcuts'
for (const [label, history] of [
  ['resolved menu', `${ordinary}\nSelected Apple. Done.`],
  ['quoted help', 'Example: "Do you want to proceed?"\nUse Enter to select; Esc to cancel.'],
]) {
  test(`active boundary: idle input below ${label} accepts text and Enter`, async (t) => {
    const f = fixture({ status: 'idle', screen: `${history}\n${inputFrame}` })
    const result = await sendText(f.target, 'hello', true)
    t.diagnostic(JSON.stringify({ result, writes: writes(f) }))
    assert.equal(result.ok, true)
    assert.deepEqual(writes(f).map((c) => c[1]), ['send-text', 'send-keys'])
    assert.equal(enters(f).length, 1)
  })
}
// 실측 2026-11-26: 오너 환경의 상태줄 두 줄과 덧붙은 모드 줄 때문에 답한 뒤 일반 글이 409 prompt_blocked였다.
const statusFooter = '◆ Opus(M) │ █░░░ │ 8% │ 81K/1.0M │ $0.69\n📁 wordstat (main*) │ 🔑 73729032 │ ⏱️ 4m\n⏸ manual mode on · ← 2 agents'
const framed = (footer) => `────────────────\n❯ \n────────────────\n${footer}`
test('active boundary: idle input with a user status line and a suffixed mode line accepts text and Enter', async () => {
  const f = fixture({ status: 'idle', screen: `⏺ Answered: → Banana\n${framed(statusFooter)}` })
  assert.equal((await sendText(f.target, 'hello', true)).ok, true)
  assert.deepEqual(writes(f).map((c) => c[1]), ['send-text', 'send-keys'])
})
// QA R-05: 휴대폰 42열에서는 모드 줄(45자)이 두 줄로 꺾인다. 이어진 줄이 선택지·확인 문구가 아니면 입력창이다.
test('active boundary: idle input whose mode line wraps at 42 columns accepts text and Enter', async () => {
  const f = fixture({ status: 'idle', screen: framed('⏵⏵ bypass permissions on (shift+tab to\ncycle)') })
  assert.equal((await sendText(f.target, 'hello', true)).ok, true)
  assert.deepEqual(writes(f).map((c) => c[1]), ['send-text', 'send-keys'])
})
for (const [label, footer] of [
  ['a picker instead of the mode line', '◆ Opus(M) │ 8%\n/help   Show help\n/clear  Clear conversation'],
  ['a picker above the mode line', '/help   Show help\n⏸ manual mode on'],
  ['numbered choices above the mode line', '1. Yes\n2. No\n⏸ manual mode on'],
  ['a confirmation above the mode line', 'Do you want to proceed?\n⏸ manual mode on'],
  ['a status line only', '◆ Opus(M) │ 8%'],
  ['choices after a wrapped mode line', '⏵⏵ bypass permissions on (shift+tab to\n1. Yes\n2. No'],
]) {
  test(`active boundary: idle input with ${label} refuses all writes`, async () => {
    const f = fixture({ status: 'idle', screen: framed(footer) })
    const result = await sendText(f.target, 'hello', true)
    assert.equal(result.code, 'prompt_blocked')
    assert.deepEqual(writes(f), [])
  })
}
for (const [label, screen] of [
  ['active permission', 'Do you want to allow this tool?\n❯ 1. Yes\n  2. No\nEnter to confirm · Esc to cancel'],
  ['active ambiguous', approval],
  ['menu after old prompt', `${inputFrame}\n${approval}`],
  ['unframed uncertain prompt', `${approval}\n❯ `],
  ['quoted frame', `Example:\n\`\`\`\n${approval}\n${inputFrame}\n\`\`\``],
  ['ambiguous framed selection', 'Do you want to allow this tool?\n────────────────\n❯ Yes\n────────────────'],
]) {
  test(`active boundary: idle ${label} still refuses all writes`, async (t) => {
    const f = fixture({ status: 'idle', screen })
    const result = await sendText(f.target, 'hello', true)
    t.diagnostic(JSON.stringify({ result, writes: writes(f) }))
    assert.equal(result.ok, false)
    assert.equal(result.code, 'prompt_blocked')
    assert.deepEqual(writes(f), [])
  })
}
for (const [label, operation] of [
  ['text', (t) => sendText(t, 'hello', true)],
  ['Enter', (t) => sendKey(t, 'enter')],
  ['control', (t) => control(t, row, 'ultracode', true)],
]) {
  test(`active boundary: screen read failure sends zero writes for ${label}`, async () => {
    const f = fixture({ status: 'idle', failScreen: true })
    await assert.rejects(operation(f.target), /fixture screen read failed/)
    assert.deepEqual(writes(f), [])
  })
}
const operations = [
  ['text', (t) => sendText(t, 'hello', true)],
  ['empty Enter', (t) => sendText(t, '', true)],
  ['number key', (t) => sendKey(t, '1')],
  ['Enter key', (t) => sendKey(t, 'enter')],
  ['control chip', (t) => control(t, row, 'ultracode', true)],
]

// Synthetic startup selector matching the reported idle/ask:null condition.
// The disposable real-screen probe retained no screen dump; this is not a replay.
const onboarding = `Welcome to Claude Code!
Let's get started.
Choose the text style that looks best with your terminal
To change this later, run /theme
❯ 1. Dark mode
  2. Light mode
  3. Dark mode (colorblind-friendly)
  4. Light mode (colorblind-friendly)`
for (const [name, operation] of operations) {
  test(`onboarding idle: ${name} sends no writes without an editable input`, async (t) => {
    const f = fixture({ status: 'idle', screen: onboarding })
    const state = await popup.readState(f.target, row)
    assert.equal(state.status, 'idle')
    assert.equal(state.ask, null)
    const result = await operation(f.target)
    t.diagnostic(JSON.stringify({ result, writes: writes(f) }))
    assert.equal(result.ok, false)
    assert.deepEqual(writes(f), [])
  })
}
test('onboarding history above a verified ordinary input remains usable', async () => {
  const f = fixture({ status: 'idle', screen: `${onboarding}\n${inputFrame}` })
  assert.equal((await sendText(f.target, 'hello', true)).ok, true)
  assert.equal(writes(f).length, 2)
})
for (const status of ['working', 'done']) {
  test(`verified ordinary input remains usable while ${status}`, async () => {
    const f = fixture({ status, screen: inputFrame })
    assert.equal((await sendText(f.target, 'hello', true)).ok, true)
    assert.equal(writes(f).length, 2)
  })
}
for (const screen of ['', 'Welcome to Claude Code!\nChoose a theme', '❯  1. Dark mode']) {
  test(`onboarding without a verified input: ${JSON.stringify(screen)}`, async () => {
    for (const [, operation] of operations) {
      const f = fixture({ status: 'idle', screen })
      assert.equal((await operation(f.target)).ok, false)
      assert.deepEqual(writes(f), [])
    }
  })
}

for (const [name, operation] of operations) {
  test(`blocked: ${name} returns prompt_blocked with zero writes`, async (t) => {
    const f = fixture({ status: 'blocked', screen: approval })
    const result = await operation(f.target)
    t.diagnostic(JSON.stringify({ result, calls: f.calls() }))
    assert.deepEqual({ ok: result.ok, code: result.code, writes: writes(f) }, { ok: false, code: 'prompt_blocked', writes: [] })
  })
}

for (const [label, state, code] of [
  ['shell', { status: 'shell' }, 'no_agent'],
  ['unknown', { status: 'unrecognized-agent-state' }, 'state_unknown'],
  ['failed pane lookup', { status: 'idle', failLookup: 'pane' }, 'state_unknown'],
  ['failed agent lookup', { status: 'idle', failLookup: 'agent' }, 'state_unknown'],
]) {
  for (const [name, operation] of [operations[0], operations[3], operations[4]]) {
    test(`${label}: ${name} returns ${code} with zero writes`, async (t) => {
      const f = fixture(state)
      const result = await operation(f.target)
      t.diagnostic(JSON.stringify({ result, calls: f.calls() }))
      assert.deepEqual({ ok: result.ok, code: result.code, writes: writes(f) }, { ok: false, code, writes: [] })
    })
  }
}

for (const key of ['esc', 'c-c']) {
  test(`blocked: ${key} remains available`, async () => {
    const f = fixture({ status: 'blocked', screen: approval })
    assert.equal((await sendKey(f.target, key)).ok, true)
    assert.deepEqual(writes(f), [['pane', 'send-keys', 'w1:p1', key === 'c-c' ? 'ctrl+c' : key]])
  })
}

test('idle: real sendText sends one paste and one Enter', async (t) => {
  const f = fixture({ status: 'idle' })
  assert.equal((await sendText(f.target, 'hello', true)).ok, true)
  t.diagnostic(JSON.stringify({ calls: f.calls() }))
  assert.deepEqual(writes(f), [
    ['pane', 'send-text', 'w1:p1', '\x1b[200~hello\x1b[201~'],
    ['pane', 'send-keys', 'w1:p1', 'enter'],
  ])
})

for (const [name, operation] of [operations[0], operations[4]]) {
  test(`state changes after text: ${name} rechecks before Enter`, async (t) => {
    const f = fixture({ status: 'idle', afterTextStatus: 'blocked' })
    const result = await operation(f.target)
    t.diagnostic(JSON.stringify({ result, state: f.state(), calls: f.calls() }))
    assert.equal(f.state().status, 'blocked', 'fixture switched status at the send-text event')
    assert.equal(writes(f).filter((c) => c[1] === 'send-text').length, 1, 'text was accepted while idle')
    assert.deepEqual({ ok: result.ok, code: result.code, enters: enters(f) }, { ok: false, code: 'prompt_blocked', enters: [] })
  })
}

// ── OMO·Codex: 실제 화면(test/fixtures/agent_screens.json, rig 22 실측)으로 답 단추와 거절 ──
const agentScreens = JSON.parse(readFileSync(new URL('./fixtures/agent_screens.json', import.meta.url), 'utf8'))
const asAgent = (f, provider) => ({ ...f.target, row: { provider, status: 'idle' } })
test('OMO question: state binds the real question and a button sends only its number, which submits it', async () => {
  const f = fixture({ status: 'blocked', agent: 'omo', screen: agentScreens.omo_question, afterWriteScreen: 'answered' })
  const t = asAgent(f, 'omo')
  const s = await popup.readState(t, t.row)
  assert.equal(s.ask?.question, 'Which color do you prefer?')
  assert.deepEqual(s.ask.options.map((o) => o.label), ['red', 'green', 'blue'])
  assert.deepEqual(await popup.answer(t, { question_key: s.ask.question_key, screen_gen: s.ask.screen_gen, choice: 2 }), { ok: true, confirmed: true })
  assert.deepEqual(writes(f), [['pane', 'send-keys', 'w1:p1', '2']])
})
test('OMO question: a changed screen fingerprint (the countdown ticked) sends nothing', async () => {
  const f = fixture({ status: 'blocked', agent: 'omo', screen: agentScreens.omo_question })
  const t = asAgent(f, 'omo')
  const ask = (await popup.readState(t, t.row)).ask
  assert.ok(ask)
  f.update({ ...f.state(), screen: agentScreens.omo_question.replace('Ask user · 30m', 'Ask user · 29m') })
  assert.equal((await popup.answer(t, { ...ask, choice: 1 })).code, 'prompt_changed')
  assert.deepEqual(writes(f), [])
})
for (const [name, agent] of [['omo_permission', 'omo'], ['codex_approval', 'codex']]) {
  test(`${name}: no buttons; an answer and text are refused with zero writes`, async () => {
    const f = fixture({ status: 'blocked', agent, screen: agentScreens[name] })
    const t = asAgent(f, agent)
    assert.equal((await popup.readState(t, t.row)).ask, null)
    assert.equal((await popup.answer(t, { question_key: 'x', screen_gen: 'x', choice: 1 })).ok, false)
    assert.equal((await sendText(t, '1', true)).code, 'prompt_blocked')
    assert.deepEqual(writes(f), [])
  })
}
