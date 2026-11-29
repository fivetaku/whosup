// 이어 여는 명령(resumeCommand)과 omo 게이트(resume_auto:omo): claude 문자열은 예전과 바이트 단위로 같고, omo 는 대화 기록 헤더의 폴더로 cd 한 뒤
// `omo --session <id>`. 게이트가 꺼져 있으면 데스크 켜기·이어서 열기 같은 자동 경로가 omo 를 열지 않는다(사람이 확인한 요청만).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = mkdtempSync(join(tmpdir(), 'whosup-rcmd-'))
process.env.CLAUDE_PROJECTS_DIR = join(root, 'claude', 'projects')
process.env.OMO_CODING_AGENT_DIR = join(root, 'omo')
process.env.HERDR_BIN = fileURLToPath(new URL('../test-support/fake-herdr.mjs', import.meta.url))
mkdirSync(process.env.CLAUDE_PROJECTS_DIR, { recursive: true })
const { openDb } = await import('../src/db.mjs')
const { getSettings, setSettings } = await import('../src/settings.mjs')
const { resumeCommand, shQuote, clearContextCache } = await import('../src/board/context.mjs')
const { resumeFor } = await import('../src/board/board.mjs')
const { resumeSession, startHerdrDesk, _clearResumeHolds, _clearInflight } = await import('../src/board/server.mjs')
const { omoDirName } = await import('../src/runtime/sessions.mjs')

const SID = '11111111-1111-4111-8111-111111111111'
const OMO = '01a21541-0000-7000-8000-000000000001'
const OMO_CWD = "/Users/me/한글 폴더/it's"
const omoConv = (cwd, id) => { const d = join(process.env.OMO_CODING_AGENT_DIR, 'sessions', omoDirName(cwd)); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `2026-11-28T00-00-00-000Z_${id}.jsonl`), [JSON.stringify({ type: 'session', version: 3, id, cwd }), JSON.stringify({ type: 'message', timestamp: '2026-11-28T00:01:00Z', message: { role: 'user', content: [{ type: 'text', text: 'omo 요청' }] } })].join('\n') + '\n') }
omoConv(OMO_CWD, OMO)
const fresh = () => { _clearResumeHolds(); _clearInflight(); clearContextCache(); for (const k of ['AGENT_CMD', 'WHOSUP_RESUME_AUTO_OMO', 'WHOSUP_RESUME_CMD_OMO']) delete process.env[k]; return openDb(':memory:') }

test('claude: cwd 없이 부르면 예전 문자열과 바이트 단위로 같다(agent_cmd=cct)', () => {
  assert.equal(resumeCommand({ agent_cmd: 'cct' }, 'claude', SID), `cct --resume ${SID}`)
  assert.equal(resumeCommand({ agent_cmd: 'claude' }, 'claude', SID), `claude --resume ${SID}`)
})

test('cd 접두: 작은따옴표·공백·한글 경로를 셸 글자 그대로 감싼다', () => {
  assert.equal(shQuote("a'b c"), `'a'\\''b c'`)
  assert.equal(resumeCommand({ agent_cmd: 'cct' }, 'claude', SID, '/Users/me/내 폴더'), `cd -- '/Users/me/내 폴더' && cct --resume ${SID}`)
  assert.equal(resumeCommand({ agent_cmd: 'cct', 'resume_cmd:omo': 'omo --session {id}' }, 'omo', OMO, OMO_CWD), `cd -- '/Users/me/한글 폴더/it'\\''s' && omo --session ${OMO}`)
})

test('거절: UUID 가 아닌 id, 줄바꿈·NUL 이 든 폴더, 폴더 없는 omo, 모르는 provider', () => {
  const cfg = { agent_cmd: 'cct', 'resume_cmd:omo': 'omo --session {id}' }
  assert.equal(resumeCommand(cfg, 'claude', 'x; rm -rf ~'), null)
  assert.equal(resumeCommand(cfg, 'claude', SID, '/a\nb'), null)
  assert.equal(resumeCommand(cfg, 'claude', SID, '/a\0b'), null)
  assert.equal(resumeCommand(cfg, 'omo', OMO), null, 'omo 는 대화 기록 폴더에서만 연다')
  assert.equal(resumeCommand(cfg, 'codex', SID, '/a'), null)
})

test('resume_cmd:omo 설정: 한 줄 200자 이하, {id} 정확히 한 번', () => {
  const db = fresh()
  assert.equal(getSettings(db)['resume_cmd:omo'], 'omo --session {id}')
  assert.equal(getSettings(db).reboot_resume, 'dry', '오너 결정: 기본 dry')
  assert.equal(getSettings(db).reboot_resume_unattended, 'off')
  assert.equal(getSettings(db)['resume_auto:omo'], 'off')
  assert.equal(setSettings(db, { 'resume_cmd:omo': 'omo --session {id} {id}' }).ok, false)
  assert.equal(setSettings(db, { 'resume_cmd:omo': 'omo --session' }).ok, false)
  assert.equal(setSettings(db, { 'resume_cmd:omo': 'omo --session {id}\r' }).ok, false)
  assert.equal(setSettings(db, { 'resume_cmd:omo': `omo ${'x'.repeat(200)} {id}` }).ok, false)
  assert.equal(setSettings(db, { reboot_resume: 'maybe' }).ok, false)
  assert.equal(setSettings(db, { 'resume_cmd:omo': 'omo -s {id}', reboot_resume: 'on' }).ok, true)
  assert.equal(getSettings(db)['resume_cmd:omo'], 'omo -s {id}')
  db.close()
})

const add = (db, ref, status, provider, sid, over = {}) => Number(db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, unreachable, archived, first_seen, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-11-12T00:00:00Z', '2026-11-12T00:00:00Z')`).run(over.runtime || 'herdr', ref, sid, '/w', provider, status, over.unreachable ?? 0, 0).lastInsertRowid)

test('omo 게이트: 꺼져 있으면 대상은 gated — 이어서 열기는 사람이 확인한 요청만, 대화가 없는 omo 칸에 claude 명령을 넣지 않는다', async () => {
  const db = fresh()
  const a = add(db, 'side/w1:p1', 'shell', 'omo', OMO)
  const t = resumeFor([], db.prepare('SELECT * FROM session WHERE id = ?').get(a), getSettings(db))
  assert.deepEqual([t.sid, t.provider, t.conv_cwd, t.gated, t.prompt], [OMO, 'omo', OMO_CWD, true, 'omo 요청'])
  const r = await resumeSession(db, a, undefined, { raise: false })
  assert.deepEqual([r.ok, r.code], [false, 'gated'])
  _clearInflight()
  const b = add(db, 'side/w1:p2', 'shell', 'omo', null)
  const r2 = await resumeSession(db, b, undefined, { raise: false })
  assert.deepEqual([r2.ok, r2.code], [false, 'not_resumable'], '이어 열 omo 대화가 없으면 agent_cmd(cct)를 넣지 않는다')
  db.close()
})

test('omo 게이트: 데스크 켜기는 꺼져 있으면 omo 를 열지 않고, 켜면 대화 폴더로 cd 한 뒤 omo --session 을 넣는다', async () => {
  const fakeRt = () => { const calls = []; return { calls, startSession: async (session) => ({ session, client: 'started', window: 'opened' }), runInShells: async (session, commands) => { calls.push(commands); return { ran: commands.map((c) => c.id), failed: [] } } } }
  let db = fresh()
  add(db, 'side/w1:p1', 'idle', 'omo', OMO, { unreachable: 2 })
  let rt = fakeRt()
  await startHerdrDesk(db, 'side', { rt })
  assert.equal(rt.calls.flat().length, 0, '게이트 꺼짐: 넣을 명령 없음')
  db.close()
  db = fresh()
  setSettings(db, { 'resume_auto:omo': 'on' })
  add(db, 'side/w1:p1', 'idle', 'omo', OMO, { unreachable: 2 })
  rt = fakeRt()
  await startHerdrDesk(db, 'side', { rt })
  assert.deepEqual(rt.calls[0].map((c) => c.command), [`cd -- '/Users/me/한글 폴더/it'\\''s' && omo --session ${OMO}`])
  db.close()
})
