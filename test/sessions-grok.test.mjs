// grok 해석기(src/runtime/sessions.mjs grok): active_sessions.json 항목의 pid 가 그 칸의 프로세스이고 살아 있고 시작 시각(pid_start µs)이
// 맞을 때만 확정한다. 죽은 pid 항목이 남는다(실측 /tmp/resume-e2e/grok). 보조로 lsof 의 events.jsonl(확인 필요). 재개 명령·재부팅 판정까지.
// 실제 ~/.grok 을 읽지 않게 GROK_HOME 을 임시 폴더로 잡고, ps·lsof 는 가짜로 바꿔 끼운다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const posix = { skip: process.platform === 'win32' ? '프로세스 시작 시각(ps)·연 파일(lsof)로 대화를 확정하는 해석기는 macOS·리눅스 전용이다(윈도우에서 startTimes·openFiles·fileHolders 는 null, bootAtMs 도 null 이라 재부팅 복구가 돌지 않는다)' : false }
const dir = mkdtempSync(join(tmpdir(), 'wgrok-'))
process.env.GROK_HOME = join(dir, 'grok')
process.env.CLAUDE_PROJECTS_DIR = join(dir, 'claude', 'projects')
process.env.OMO_CODING_AGENT_DIR = join(dir, 'omo')
mkdirSync(join(process.env.GROK_HOME, 'sessions'), { recursive: true })
for (const k of ['AGENT_CMD', 'WHOSUP_RESUME_AUTO_GROK', 'WHOSUP_RESUME_CMD_GROK', 'WHOSUP_REBOOT_RESUME']) delete process.env[k]
const S = await import('../src/runtime/sessions.mjs')
const { resumeCommand, freshCommand } = await import('../src/board/context.mjs')
const { openDb } = await import('../src/db.mjs')
const { getSettings, setSettings } = await import('../src/settings.mjs')
const { planRebootResume } = await import('../src/board/reboot.mjs')

const G1 = '01a222aa-c592-7001-9733-8c42f7bf595e'
const G2 = '01a222b4-ec8f-7401-9e31-eed3071f106e'
const CWD = '/private/tmp/resume-e2e/grok/proj'
// pid_start(µs) 와 ps lstart(UTC, 초 단위로 잘림)
const START_US = 1795878498522005
const LSTART = new Date(Math.floor(START_US / 1000)).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) (.+) GMT$/, '$1 $3 $2 $5 $4')
let procs = new Map(); let lsofOut = ''; let lsofFail = false; let lsofCalls = []
const reset = () => {
  procs = new Map(); lsofOut = ''; lsofFail = false; lsofCalls = []
  S._setPsExec(async (pids) => pids.filter((p) => procs.has(p)).map((p) => `${p} ${procs.get(p)}`).join('\n'))
  S._setLsofExec(async (args) => { lsofCalls.push(args); return lsofFail ? null : lsofOut })
  S._resetGrokCache()
}
const active = (list) => writeFileSync(join(process.env.GROK_HOME, 'active_sessions.json'), JSON.stringify(list))
const entry = (o) => ({ session_id: G1, pid: 61259, pid_start: START_US, cwd: CWD, opened_at: '2026-11-28T15:08:19Z', ...o })
function conv(id, cwd, { chat = true, mtime = null } = {}) {
  const d = join(process.env.GROK_HOME, 'sessions', encodeURIComponent(cwd), id)
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'summary.json'), JSON.stringify({ info: { id, cwd }, last_active_at: '2026-11-28T14:59:27Z', generated_title: '제목' }))
  if (chat) writeFileSync(join(d, 'chat_history.jsonl'), [{ type: 'system', content: 'sys' }, { type: 'user', content: [{ type: 'text', text: 'ctx' }], synthetic_reason: 'x' },
    { type: 'user', content: [{ type: 'text', text: '<user_query>\nReply with exactly: PONG-1\n</user_query>' }], prompt_index: 0 }, { type: 'assistant', content: 'PONG-1' }].map((o) => JSON.stringify(o)).join('\n') + '\n')
  if (mtime != null && chat) utimesSync(join(d, 'chat_history.jsonl'), new Date(mtime), new Date(mtime))
  return d
}

test('grok: 살아 있고 시작 시각이 맞는 pid 의 항목 → 확정(direct)', posix, async () => {
  reset()
  procs.set(61259, LSTART)
  active([entry()])
  assert.deepEqual(await S.grok.resolve({ pids: [61259] }), { sid: G1, direct: true })
})

test('grok: 시작 시각 불일치(pid 재사용)·죽은 pid 의 남은 항목 → 확정하지 않는다', async () => {
  reset()
  procs.set(61259, 'Sat Nov 28 18:00:00 2026')   // 그 pid 를 다른 프로세스가 물려받았다
  active([entry()])
  assert.equal(await S.grok.resolve({ pids: [61259] }), null)
  reset()
  active([entry({ pid: 89976 })])                // 죽은 pid 의 항목(실측: 항목이 남는다)
  assert.equal(await S.grok.resolve({ pids: [89976] }), null)
  reset()
  procs.set(61259, LSTART)
  active([entry()])
  assert.equal(await S.grok.resolve({ pids: [70000] }), null, '다른 칸의 grok 항목은 이 칸의 답이 아니다')
})

test('grok: 래퍼 밑의 하위 프로세스(자손)도 잡고, 가까운 프로세스가 먼저다', posix, async () => {
  reset()
  procs.set(61259, LSTART); procs.set(61300, LSTART)
  active([entry({ pid: 61300, session_id: G2 }), entry()])
  assert.deepEqual(await S.grok.resolve({ pids: [5000, 61259, 61300] }), { sid: G1, direct: true })
  assert.deepEqual(await S.grok.resolve({ pids: [5000, 61300] }), { sid: G2, direct: true })
})

test('grok: active_sessions 로 못 정하면 lsof 의 events.jsonl 로 보조(확인 필요 direct:false). 둘 이상이면 null', posix, async () => {
  reset()
  active([])
  const ev = (id) => `${process.env.GROK_HOME}/sessions/${encodeURIComponent(CWD)}/${id}/events.jsonl`
  lsofOut = `p61259\nf18\nn${ev(G1)}\nf19\nn/dev/null\n`
  assert.deepEqual(await S.grok.resolve({ pids: [61259] }), { sid: G1, direct: false })
  assert.deepEqual(lsofCalls[0].slice(0, 4), ['-nPbw', '-a', '-p', '61259'])
  reset()
  lsofOut = `p61259\nn${ev(G1)}\nn${ev(G2)}\n`
  assert.equal(await S.grok.resolve({ pids: [61259] }), null)
  reset()
  lsofFail = true
  assert.equal(await S.grok.resolve({ pids: [61259] }), null, 'lsof 를 못 돌리면 null')
})

test('grok liveHolders: held(살아 있고 시작 시각 같음) · free(항목 없음·죽음) · unknown(파일 모양이 다름)', posix, async () => {
  reset()
  rmSync(join(process.env.GROK_HOME, 'active_sessions.json'), { force: true })
  assert.equal(await S.grok.liveHolders(G1), 'free', '파일 없음')
  active([entry({ pid: 89976 })])
  assert.equal(await S.grok.liveHolders(G1), 'free', '죽은 pid 항목')
  procs.set(61259, LSTART); active([entry()])
  assert.equal(await S.grok.liveHolders(G1), 'held')
  writeFileSync(join(process.env.GROK_HOME, 'active_sessions.json'), '{not json')
  assert.equal(await S.grok.liveHolders(G1), 'unknown')
  assert.equal(await S.grok.liveHolders('nope'), 'unknown')
})

test('grok 대화 기록: summary.json 의 cwd, 대화 줄, 마지막 요청(user_query 를 벗긴 글)', () => {
  reset()
  conv(G1, CWD)
  assert.equal(S.grok.exists(G1), true)
  assert.equal(S.grok.convCwd(G1), CWD)
  assert.equal(S.grok.convInfo(G1).hasConversation, true)
  assert.deepEqual(S.grok.lastPrompt(G1), { at: '2026-11-28T14:59:27Z', text: 'Reply with exactly: PONG-1' })
  const empty = '01a222cc-0000-7000-8000-000000000001'
  conv(empty, '/w/empty', { chat: false })
  assert.equal(S.grok.convInfo(empty).hasConversation, false)
  assert.equal(S.grok.exists('01a222cc-0000-7000-8000-00000000dead'), false)
})

test('grok 재개 명령: 대화 폴더로 cd 한 뒤 grok --resume <id>. 따옴표·한글·공백 경로, cwd 없으면 null', () => {
  const cfg = { agent_cmd: 'cct', 'resume_cmd:grok': 'grok --resume {id}' }
  assert.equal(resumeCommand(cfg, 'grok', G1, CWD), `cd -- '${CWD}' && grok --resume ${G1}`)
  assert.equal(resumeCommand(cfg, 'grok', G1, "/Users/me/한글 폴더/it's $HOME"), `cd -- '/Users/me/한글 폴더/it'\\''s $HOME' && grok --resume ${G1}`)
  assert.equal(resumeCommand(cfg, 'grok', G1, null), null)
  assert.equal(resumeCommand(cfg, 'grok', 'not-a-uuid', CWD), null)
  assert.equal(freshCommand(cfg, 'grok', "/w/it's"), `cd -- '/w/it'\\''s' && grok`)
  const db = openDb(':memory:')
  assert.equal(getSettings(db)['resume_cmd:grok'], 'grok --resume {id}')
  assert.equal(getSettings(db)['resume_auto:grok'], 'on', '오너 결정(11-29): grok 은 자동 복구 대상')
  assert.equal(setSettings(db, { 'resume_cmd:grok': 'grok --resume' }).ok, false)
  db.close()
})

test('재부팅 판정: grok 칸(부팅 직전 active_sessions 로 확정)은 A, 명령은 대화 폴더로 cd 한 뒤 grok --resume. 살아 있으면 C(alive)', posix, async () => {
  reset()
  const BOOT = Date.parse('2026-11-29T01:00:00Z'), PRE_OK = '2026-11-29T00:59:30.000Z'
  conv(G2, '/tmp/g p', { mtime: BOOT - 3600000 })
  active([])
  const db = openDb(':memory:')
  const add = (ref, sid) => {
    const rid = Number(db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, fields_json, first_seen, updated_at)
      VALUES ('herdr-core', ?, ?, '/tmp/g p', 'grok', 'shell', ?, 'x', 'x')`).run(ref, sid, JSON.stringify({ sidSeen: sid, sidSeenAt: PRE_OK })).lastInsertRowid)
    db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-29T00:58:00Z', 'lastStatus', '\"shell\"', '\"idle\"')").run(rid)
    db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-29T01:01:00Z', 'lastStatus', '\"idle\"', '\"shell\"')").run(rid)
    return rid
  }
  const a = add('c/t1', G2)
  let p = await planRebootResume(db, { bootAt: BOOT, now: BOOT + 60000, preBootCollectOkAt: PRE_OK, cfg: getSettings(db) })
  let it = p.items.find((x) => x.id === a)
  assert.deepEqual([it.class, it.sid_source, it.cmd, it.conv_last_prompt], ['A', 'active', `cd -- '/tmp/g p' && grok --resume ${G2}`, 'Reply with exactly: PONG-1'])
  procs.set(81108, LSTART); active([entry({ session_id: G2, pid: 81108 })])
  p = await planRebootResume(db, { bootAt: BOOT, now: BOOT + 60000, preBootCollectOkAt: PRE_OK, cfg: getSettings(db) })
  it = p.items.find((x) => x.id === a)
  assert.deepEqual([it.class, it.reason], ['C', 'alive'])
  setSettings(db, { 'resume_auto:grok': 'off' }); active([])
  p = await planRebootResume(db, { bootAt: BOOT, now: BOOT + 60000, preBootCollectOkAt: PRE_OK, cfg: getSettings(db) })
  it = p.items.find((x) => x.id === a)
  assert.deepEqual([it.class, it.reason], ['B', 'auto_off'])
  db.close()
})
