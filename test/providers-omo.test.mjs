import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as omo from '../src/board/providers/omo.mjs'
import { capsOf } from '../src/board/providers/index.mjs'
import { readChat } from '../src/board/popup.mjs'
import { _resetOmoCache } from '../src/runtime/sessions.mjs'

// test/fixtures/omo-session.jsonl: OMO 세션 기록과 같은 구조(머리줄·lifecycle·사용자·답·생각·도구 호출과 결과·깨운 알림·훅 입력·압축)에 지어낸 내용.
// 말풍선에 나오면 안 되는 글에는 SECRET- 를 붙였다.
const FIXTURE = new URL('./fixtures/omo-session.jsonl', import.meta.url)
const LINES = readFileSync(FIXTURE, 'utf8').split('\n')
const SID = '7f3c2a10-5b1e-4c2d-9a8b-0c1d2e3f4a5b'

test('OMO turns on chat, stats, answer buttons, the / list and the read-only model display', () => {
  assert.deepEqual({ ...capsOf({ provider: 'omo' }) }, { chat: true, stats: true, ask: true, commands: true, model: true, control: false })
  assert.equal(typeof omo.chatFromLines, 'function')
  assert.equal(typeof omo.metaFromLines, 'function')
  assert.equal(typeof omo.askFromScreen, 'function')
})

// 모델·추론 수준(보기만): 마지막 모델 바꾸기(model_change)나 답의 model, 마지막 생각 수준(thinking_level_change·답의 thinkingLevel).
test('OMO modelFromLines/effortFromLines read the last model and thinking level, skipping a half-written last line', () => {
  assert.equal(omo.modelFromLines(LINES), 'claude-fixture-model')
  assert.deepEqual(omo.effortFromLines(LINES), { effort: 'high', ultracode: null })
  const later = [...LINES,
    JSON.stringify({ type: 'model_change', id: 'b0000001', parentId: 'a0000002', timestamp: '2026-11-20T11:00:00.000Z', provider: 'openai', modelId: 'gpt-later' }),
    JSON.stringify({ type: 'thinking_level_change', id: 'b0000002', parentId: 'b0000001', timestamp: '2026-11-20T11:00:00.000Z', thinkingLevel: 'xhigh' }),
    '{"type":"message","id":"b0000003","message":{"role":"assistant","model":"half-writ']
  assert.equal(omo.modelFromLines(later), 'gpt-later')
  assert.deepEqual(omo.effortFromLines(later), { effort: 'xhigh', ultracode: null })
  assert.equal(omo.modelFromLines([]), null)
  assert.deepEqual(omo.effortFromLines([]), { effort: null, ultracode: null })
})

// test/fixtures/agent_screens.json: 실제 화면(rig 22, omo-ai 5.1.79, 2026-11-29)에서 경로만 /tmp/x 로 바꾼 것.
const SCREENS = JSON.parse(readFileSync(new URL('./fixtures/agent_screens.json', import.meta.url), 'utf8'))
test('OMO askFromScreen reads the real ask-user question: question, numbered options, no own-answer row', () => {
  assert.deepEqual(omo.askFromScreen(SCREENS.omo_question), {
    question: 'Which color do you prefer?', kind: 'question',
    options: [{ number: 1, label: 'red' }, { number: 2, label: 'green' }, { number: 3, label: 'blue' }],
  })
})
test('OMO askFromScreen gives no buttons for the real permission prompt', () => {
  assert.equal(omo.askFromScreen(SCREENS.omo_permission), null)
})
// 숫자 하나가 바로 제출하는 창(질문 하나·하나만 고르기·선택지에 초점)만 단추를 띄운다(ask-user-question-keys handleOptionsKey).
for (const [label, edit] of [
  ['several questions (a number only moves to the next one)', (s) => s.replace('→ Color    Submit', '→ Color    Size    Submit')],
  ['a multi-select question (a number only toggles)', (s) => s.replace('Submit (0/1 answered) - Enter advances', 'Submit (0/1 answered) - Enter toggles; Tab to Submit')],
  ['the Submit tab in focus', (s) => s.replace('→ Color    Submit', '  Color    → Submit')],
  ['the own-answer editor in focus', (s) => s.replace(/ ↑↓ move {2}1-9 select.*/, ' enter save and next  ↑↓ back to options  tab next question  esc discard')],
  ['a second question window below', (s) => `${s}\n Ask user · 29m`],
  ['options numbered out of order', (s) => s.replace('   2. green', '   4. green')],
]) {
  test(`OMO askFromScreen gives no buttons for ${label}`, () => {
    const scr = edit(SCREENS.omo_question)
    assert.notEqual(scr, SCREENS.omo_question)
    assert.equal(omo.askFromScreen(scr), null)
  })
}
test('OMO askFromScreen keeps the first line of an option and skips its description line', () => {
  const scr = SCREENS.omo_question.replace('   2. green\n', '   2. green\n     like grass\n')
  assert.deepEqual(omo.askFromScreen(scr).options.map((o) => o.label), ['red', 'green', 'blue'])
})

test('OMO chatFromLines gives the Claude bubble shape: user, assistant text, tool calls, compaction divider', () => {
  assert.deepEqual(omo.chatFromLines(LINES), [
    { role: 'user', text: 'Rename the helper and add a note file.', at: '2026-11-20T10:00:05.000Z' },
    { role: 'assistant', text: "I'll rename it first.", at: '2026-11-20T10:00:09.000Z' },
    { role: 'tool', name: 'edit', text: '/tmp/omo-fixture-proj/util.js', at: '2026-11-20T10:00:09.000Z' },
    { role: 'tool', name: 'task', text: 'Find callers of the helper', at: '2026-11-20T10:00:14.000Z' },
    { role: 'tool', name: 'write', text: '/tmp/omo-fixture-proj/NOTE.md', at: '2026-11-20T10:00:20.000Z' },
    { role: 'tool', name: 'edit', text: '/tmp/omo-fixture-proj/missing.js', at: '2026-11-20T10:00:25.000Z' },
    { role: 'assistant', text: 'Renamed and wrote the note.', at: '2026-11-20T10:00:39.000Z' },
    { role: 'note', text: 'Conversation compacted', at: '2026-11-20T10:01:30.000Z', compact: true },
    { role: 'user', text: 'What changed?', at: '2026-11-20T10:01:41.000Z' },
    { role: 'assistant', text: 'Only the helper name.', at: '2026-11-20T10:01:51.000Z' },
  ])
})

test('toolResult and thinking never appear in bubbles', () => {
  const out = JSON.stringify(omo.chatFromLines(LINES))
  // 생각·도구 결과·훅이 넣은 입력·깨운 알림·압축 요약 본문은 보이지 않는다(보는 사람에게 내부 내용을 넘기지 않는다).
  assert.equal(out.includes('SECRET-'), false, out)
  // toolResult 를 role 로 바꿔 넣은 줄도 말풍선이 되지 않는다.
  const leak = JSON.stringify({ type: 'message', id: 'b1', parentId: null, timestamp: '2026-11-20T10:00:00.000Z', message: { role: 'toolResult', toolCallId: 'x', toolName: 'read', content: [{ type: 'text', text: 'SECRET-FILE' }], isError: false, timestamp: 0 } })
  const think = JSON.stringify({ type: 'message', id: 'b2', parentId: null, timestamp: '2026-11-20T10:00:00.000Z', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'SECRET-MIND' }], stopReason: 'stop', timestamp: 0 } })
  assert.deepEqual(omo.chatFromLines([leak, think]), [])
})

test('truncated last line skipped', () => {
  const cut = LINES.filter(Boolean)
  const whole = omo.chatFromLines(cut)
  const i = cut.findIndex((l) => l.includes('Only the helper name.'))   // 마지막 답 줄(a0000022)을 쓰다 만 것이 끝줄
  const torn = [...cut.slice(0, i), cut[i].slice(0, Math.floor(cut[i].length / 2))]
  const out = omo.chatFromLines(torn)
  assert.deepEqual(out, whole.slice(0, -1))
  assert.equal(JSON.stringify(out).includes('Only the helper'), false)
})

test('OMO metaFromLines: work time from the run lifecycle, subagents, edit volume from successful edit/write patches', () => {
  const m = omo.metaFromLines(LINES)
  // 마지막 실행: 10:01:40 시작 → 10:01:52 끝. 실행 중에 상태가 바뀌면(질문 대기 → 다시 실행) since 는 그 상태의 시작으로 바뀌고,
  // 끝 항목은 앞 상태의 since 를 그대로 싣는다(실측) — 시작은 실행의 첫 항목, 끝은 끝 항목의 시각으로 잰다.
  assert.equal(m.turnMs, 12000)
  assert.equal(m.turnAt, '2026-11-20T10:01:52.000Z')
  assert.equal(m.promptAt, '2026-11-20T10:01:40.000Z')
  assert.equal(m.agents, 1)
  assert.deepEqual(m.launched, ['st_fixture01'])
  assert.deepEqual(m.finished, ['st_fixture01'])
  assert.equal(m.add, 3)                               // edit +1, write(새 파일) +2, 실패한 edit 은 세지 않는다
  assert.equal(m.del, 1)
  // 실행이 아직 끝나지 않았으면 작업 시간은 없고 시작 시각만 있다.
  const open = omo.metaFromLines(LINES.filter(Boolean).slice(0, 6))
  assert.equal(open.turnMs, null)
  assert.equal(open.promptAt, '2026-11-20T10:00:05.000Z')
  // 기록에 그 정보가 없으면 칩 값은 비어 있다.
  assert.deepEqual(omo.metaFromLines([LINES[0]]), { turnMs: null, turnAt: null, promptAt: null, agents: 0, launched: [], finished: [], add: 0, del: 0, skills: null })
})

test('readChat reads an OMO session through the omo resolver and skips a half-written last line', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'whosup-omo-chat-'))
  const before = process.env.OMO_CODING_AGENT_DIR
  process.env.OMO_CODING_AGENT_DIR = root
  _resetOmoCache()
  t.after(() => { if (before === undefined) delete process.env.OMO_CODING_AGENT_DIR; else process.env.OMO_CODING_AGENT_DIR = before; _resetOmoCache() })
  const dir = join(root, 'sessions', '--tmp-omo-fixture-proj--')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `2026-11-20T10-00-00-000Z_${SID}.jsonl`)
  const body = readFileSync(FIXTURE, 'utf8')
  writeFileSync(file, `${body}{"type":"message","id":"a0000024","parentId":"a0000023","timestamp":"2026-11-20T10:02:00.000Z","message":{"role":"assistant","content":[{"type":"text","text":"half`)
  const r = readChat({ provider: 'omo', provider_session: SID })
  assert.equal(r.chat, true)
  assert.equal(r.reset, true)
  assert.equal(r.offset, Buffer.byteLength(body))
  assert.deepEqual(r.messages.map((x) => x.role), ['user', 'assistant', 'tool', 'tool', 'tool', 'tool', 'assistant', 'note', 'user', 'assistant'])
  assert.equal(JSON.stringify(r.messages).includes('half'), false)
  assert.equal(r.meta.turnMs, 12000)
  assert.equal('skills' in r.meta, false)
})
