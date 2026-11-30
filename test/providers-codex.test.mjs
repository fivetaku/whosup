// Codex 어댑터: rollout 기록(~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl) → 말풍선·칩. 도구 출력·생각(reasoning)은 Claude 처럼 뺀다.
// 대화 탭은 codex 해석기(runtime/sessions.mjs)가 그 칸의 대화를 살아 있는 프로세스로 확정한 행(fields.sidSeen)에서만 켜진다.
// 확정하지 못한 행은 대화 기능이 꺼지고, 창의 대화 탭이 까닭 한 줄을 보인다(D-codex: ~/.codex/hooks.json 은 건드리지 않는다).
// 실제 ~/.codex 를 읽지 않게 CODEX_HOME 을 임시 폴더로 잡는다. 픽스처는 실제 rollout 의 줄 모양을 따른 지어낸 내용이다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'

const dir = mkdtempSync(join(tmpdir(), 'wcodex-chat-'))
process.env.CODEX_HOME = join(dir, 'codex')
const { capsOf, transcriptOf } = await import('../src/board/providers/index.mjs')
const codex = await import('../src/board/providers/codex.mjs')
const { readChat } = await import('../src/board/popup.mjs')
const { _resetCodexCache } = await import('../src/runtime/sessions.mjs')
const { loadSqlite } = await import('../src/sqlite.mjs')
const { page, copyOf } = await import('../test-support/popup-ui.mjs')

const FIXTURE = new URL('./fixtures/codex-rollout.jsonl', import.meta.url)
const LINES = readFileSync(FIXTURE, 'utf8').split('\n')
const SENTINELS = ['DEVELOPER-SENTINEL', 'AGENTS-SENTINEL', 'ENV-SENTINEL', 'WORLD-SENTINEL', 'BASE-INSTRUCTIONS-SENTINEL', 'REASONING-SENTINEL', 'ENCRYPTED-SENTINEL',
  'COMMAND-OUTPUT-SENTINEL', 'TOOL-OUTPUT-SENTINEL', 'FUNCTION-OUTPUT-SENTINEL', 'SUBAGENT-PROMPT-SENTINEL', 'PATCH-STDOUT-SENTINEL', 'COMPACT-RETAINED-SENTINEL', 'SUBAGENT-NOTE-SENTINEL', 'base64']

test('rollout 줄 → Claude 와 같은 모양의 말풍선(요청·답·도구 요약·압축·중단)', () => {
  const at = (s) => `2026-11-29T05:00:${String(s).padStart(2, '0')}.000Z`
  assert.deepEqual(codex.chatFromLines(LINES), [
    { role: 'user', text: 'Add a greeting to the README.', at: at(2) },
    { role: 'assistant', text: 'I will read the README first.', at: at(4) },
    { role: 'tool', name: 'exec', text: 'const r = await tools.exec_command({ cmd: "cat README.md" }) return r', at: at(5) },
    { role: 'tool', name: 'wait', text: 'let the build settle', at: at(7) },
    { role: 'tool', name: 'web_search', text: 'markdown greeting style', at: at(8) },
    { role: 'assistant', text: 'Done: the README now greets readers.', at: at(11) },
    { role: 'note', text: 'Conversation compacted', at: at(20), compact: true },
    { role: 'note', text: '[Request interrupted by user]', at: at(21) },
    { role: 'user', text: 'Thanks, say hi.', at: at(23) },
  ])
})

test('도구 출력·생각·개발자 지시·주입된 문맥(AGENTS.md·환경·이미지·하위 에이전트 알림)은 말풍선에 나오지 않는다', () => {
  const shown = JSON.stringify(codex.chatFromLines(LINES))
  for (const s of SENTINELS) assert.ok(!shown.includes(s), s)
  // 같은 말이 event_msg(item_completed)로 한 번 더 적히지만 두 번 보이지 않는다
  assert.equal(codex.chatFromLines(LINES).filter((m) => m.text === 'I will read the README first.').length, 1)
})

test('모델·추론 수준(보기만): 마지막 turn_context 의 model·effort, 잘린 끝줄은 건너뛴다', () => {
  assert.equal(codex.modelFromLines(LINES), 'gpt-fixture')
  assert.deepEqual(codex.effortFromLines(LINES), { effort: 'high', ultracode: null })
  const later = [...LINES, JSON.stringify({ timestamp: '2026-11-29T05:01:00.000Z', type: 'turn_context', payload: { turn_id: 't-later', cwd: '/w/one', model: 'gpt-later', effort: 'xhigh' } }), '{"timestamp":"2026-11-29T05:02:00.000Z","type":"turn_context","payload":{"model":"half']
  assert.equal(codex.modelFromLines(later), 'gpt-later')
  assert.deepEqual(codex.effortFromLines(later), { effort: 'xhigh', ultracode: null })
  assert.equal(codex.modelFromLines([]), null)
  assert.deepEqual(codex.effortFromLines([]), { effort: null, ultracode: null })
})

test('쓰는 중인(잘린) 마지막 줄·깨진 줄은 건너뛴다', () => {
  const last = LINES.filter(Boolean).at(-1)
  assert.deepEqual(codex.chatFromLines([last.slice(0, 60), '{not json', '']), [])
})

test('칩: 마지막 턴 시간(task_complete)·마지막 요청 시각·하위 에이전트 수(spawn_agent)·편집량(FileChange diff)', () => {
  assert.deepEqual(codex.metaFromLines(LINES), {
    turnMs: 9000, turnAt: '2026-11-29T05:00:11.000Z', promptAt: '2026-11-29T05:00:23.000Z', agents: 1, launched: [], finished: [], add: 3, del: 1, skills: null,
  })
})

// ── 해석기가 확정한 행에서만 대화 ──
const C1 = '01a22400-1111-7222-8333-944455556666'
const C2 = '01a22400-1111-7222-8333-944455557777'
const C3 = '01a22400-1111-7222-8333-944455558888'
const CWD = '/tmp/fixture-proj'
const day = join(process.env.CODEX_HOME, 'sessions', '2026', '11', '29')
mkdirSync(day, { recursive: true })
const rollout = (id) => join(day, `rollout-2026-11-29T05-00-00-${id}.jsonl`)
// 한 폴더(같은 날짜 폴더·같은 cwd)에 후보 rollout 이 둘: 폴더로 짐작하면 둘 중 하나를 고르게 된다.
copyFileSync(FIXTURE, rollout(C1)); copyFileSync(FIXTURE, rollout(C2))
const { DatabaseSync } = await loadSqlite()
const tdb = new DatabaseSync(join(process.env.CODEX_HOME, 'state_5.sqlite'))
tdb.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, source TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, has_user_event INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, first_user_message TEXT NOT NULL DEFAULT '', thread_source TEXT)")
const now = Math.floor(Date.now() / 1000)
for (const [id, file] of [[C1, rollout(C1)], [C2, rollout(C2)], [C3, join(day, `rollout-gone-${C3}.jsonl`)]])
  tdb.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, file, now - 60, now, 'cli', CWD, 'say hi', 0, 0, 'say hi', 'user')
tdb.close()
const row = (o, fields = {}) => ({ id: 7, provider: 'codex', provider_session: null, cwd: CWD, fields_json: JSON.stringify(fields), ...o })

test('후보 rollout 이 한 폴더에 둘이고 해석기가 확정하지 못한 행: 대화·칩 표시가 꺼지고 대화 탭 까닭을 돌려준다', () => {
  _resetCodexCache()
  for (const [r, reason] of [
    [row({}, { sidWhy: 'no_record' }), 'no_record'],        // SessionStart 훅 기록이 없다
    [row({}, { sidWhy: 'daemon' }), 'daemon'],              // --no-daemon 없이 떴다
    [row({}), 'no_record'],                                 // 까닭을 모른다(훅 기록 없음과 같다)
    [row({ provider_session: C1 }), 'unconfirmed'],         // `codex resume <id>` 실행 인자 등 확인 필요(direct 아님)
    [row({ provider_session: C1 }, { sidSeen: C2 }), 'unconfirmed'],   // 예전에 확정한 대화가 다른 대화다
    [row({ provider_session: C3 }, { sidSeen: C3 }), 'no_file'],       // 확정했지만 rollout 파일이 없다
  ]) {
    const caps = capsOf(r)
    assert.equal(caps.chat, false, reason)
    assert.equal(caps.stats, false, reason)
    assert.equal(transcriptOf(r), null, reason)
    assert.deepEqual(readChat(r), { ok: true, chat: false, reason }, reason)
  }
})

test('해석기가 살아 있는 프로세스로 확정한 행(sidSeen = provider_session): 그 대화의 rollout 으로 말풍선과 칩', () => {
  _resetCodexCache()
  const r = row({ provider_session: C1 }, { sidSeen: C1, sidSeenAt: new Date().toISOString() })
  assert.deepEqual({ ...capsOf(r) }, { chat: true, stats: true, ask: false, commands: true, model: true, control: false })
  assert.equal(transcriptOf(r), rollout(C1))
  const got = readChat(r)
  assert.equal(got.chat, true)
  assert.equal(got.messages.at(-1).text, 'Thanks, say hi.')
  assert.equal(got.meta.turnMs, 9000)
  // 창의 상태 줄(에이전트 상태만 있고 세션 행이 아닌 것)은 던지지 않고 꺼진다
  assert.equal(capsOf({ provider: 'codex', status: 'idle' }).chat, false)
})

test('창: 대화가 없다는 답에 까닭이 오면 대화 탭이 그 까닭을 설명으로 갖고 한 줄 안내로도 보인다', async () => {
  const EN = copyOf('en'), ui = page('en')
  const tab = ui.p.el.querySelector('[data-pop-tab="chat"]'), note = ui.p.el.querySelector('.popnote')
  await setImmediate()
  ui.reads.filter((r) => r.url.startsWith('/api/term/chat?')).forEach((r) => r.resolve({ ok: true, chat: false, reason: 'no_record' }))
  for (let i = 0; i < 4; i++) await setImmediate()
  assert.equal(tab.getAttribute('aria-description'), EN.noChatWhy.no_record)
  assert.equal(tab.title, EN.noChatWhy.no_record)
  assert.equal(note.textContent, EN.noChatWhy.no_record)
  assert.ok(note.classList.contains('on'))
  assert.equal(ui.p.tab, 'term')
  for (const k of ['no_record', 'daemon', 'unconfirmed', 'no_file']) assert.equal(typeof EN.noChatWhy[k], 'string', k)
})
