// agy 해석기(src/runtime/sessions.mjs agy): 살아 있는 agy 프로세스가 lsof 로 연 presence/<id>.lock 이 확정 근거다. 파일이 남아 있는 것만으로는
// 근거가 아니다(실측: 프로세스 없이 남은 lock 150개). 대화 폴더는 conversation_summaries.db 의 workspace_uris. 재개 명령(--settings 따옴표)·판정까지.
// 실제 ~/.gemini 를 읽지 않게 AGY_CLI_DIR 을 임시 폴더로 잡고, lsof 는 가짜로 바꿔 끼운다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const posix = { skip: process.platform === 'win32' ? '프로세스 시작 시각(ps)·연 파일(lsof)로 대화를 확정하는 해석기는 macOS·리눅스 전용이다(윈도우에서 startTimes·openFiles·fileHolders 는 null, bootAtMs 도 null 이라 재부팅 복구가 돌지 않는다)' : false }
const posixUrl = { skip: process.platform === 'win32' ? '대화 폴더 file:// URI 가 POSIX 경로다(윈도우 fileURLToPath 는 드라이브 없는 경로를 거절) — agy 해석기·재부팅 복구는 macOS·리눅스 전용이다' : false }
const dir = mkdtempSync(join(tmpdir(), 'wagy-'))
process.env.AGY_CLI_DIR = join(dir, 'agy')
process.env.CLAUDE_PROJECTS_DIR = join(dir, 'claude', 'projects')
process.env.OMO_CODING_AGENT_DIR = join(dir, 'omo')
for (const d of ['presence', 'conversations']) mkdirSync(join(process.env.AGY_CLI_DIR, d), { recursive: true })
for (const k of ['AGENT_CMD', 'WHOSUP_RESUME_AUTO_AGY', 'WHOSUP_RESUME_CMD_AGY', 'WHOSUP_REBOOT_RESUME']) delete process.env[k]
const S = await import('../src/runtime/sessions.mjs')
const { resumeCommand, freshCommand, agyTrustPaths } = await import('../src/board/context.mjs')
const { openDb } = await import('../src/db.mjs')
const { getSettings } = await import('../src/settings.mjs')
const { planRebootResume } = await import('../src/board/reboot.mjs')
const { loadSqlite } = await import('../src/sqlite.mjs')

const A1 = '920f6afa-d764-4b8d-ba22-56ac09970358'
const A2 = '9070a3b0-ead5-4006-9520-4e1ab155f4e2'
const lock = (id) => join(process.env.AGY_CLI_DIR, 'presence', `${id}.lock`)
let lsof = new Map(); let lsofFail = false
const reset = () => {
  lsof = new Map(); lsofFail = false
  // 가짜 lsof: -p 목록이면 그 pid 들이 연 파일, `-- <파일>` 이면 그 파일을 연 pid 들.
  S._setLsofExec(async (args) => {
    if (lsofFail) return null
    if (args.includes('-p')) { const want = args[args.indexOf('-p') + 1].split(',').map(Number); return want.filter((p) => lsof.has(p)).map((p) => `p${p}\n${lsof.get(p).map((n) => `n${n}`).join('\n')}`).join('\n') }
    const f = args[args.length - 1]
    return [...lsof].filter(([, ns]) => ns.includes(f)).map(([p]) => `p${p}`).join('\n')
  })
  S._resetAgyCache()
}
// 요약 db(진짜 sqlite): 그 대화의 workspace_uris·단계 수
const { DatabaseSync } = await loadSqlite()
const sdb = new DatabaseSync(join(process.env.AGY_CLI_DIR, 'conversation_summaries.db'))
sdb.exec("CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, title text NOT NULL DEFAULT '', preview text NOT NULL DEFAULT '', step_count integer NOT NULL DEFAULT 0, last_modified_time datetime NOT NULL, workspace_uris text NOT NULL, last_user_input_time datetime NOT NULL)")
const summary = (id, uris, steps = 8, preview = 'Reply with exactly: PONG-1') => sdb.prepare('INSERT OR REPLACE INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, '', preview, steps, '2026-11-28 17:14:39.105782+00:00', JSON.stringify(uris), '2026-11-28 17:14:34.91933+00:00')
const convDb = (id, mtime = null) => { const f = join(process.env.AGY_CLI_DIR, 'conversations', `${id}.db`); writeFileSync(f, 'x'); if (mtime != null) utimesSync(f, new Date(mtime), new Date(mtime)) }

test('agy: 그 칸의 agy 프로세스가 연 presence lock → 확정(direct). 첫 요청 전(연 lock 없음) → null', posix, async () => {
  reset()
  writeFileSync(lock(A1), '')
  lsof.set(12618, [join(process.env.AGY_CLI_DIR, 'conversation_summaries.db'), lock(A1)])
  assert.deepEqual(await S.agy.resolve({ pids: [12618] }), { sid: A1, direct: true })
  reset()
  lsof.set(53169, [join(process.env.AGY_CLI_DIR, 'conversation_summaries.db')])
  assert.equal(await S.agy.resolve({ pids: [53169] }), null)
})

test('agy: 남은 lock 파일(프로세스 없음)은 근거가 아니다 — 파일이 있어도 연 프로세스가 없으면 null·free', posix, async () => {
  reset()
  writeFileSync(lock(A2), '')
  assert.equal(await S.agy.resolve({ pids: [22608] }), null)
  assert.equal(await S.agy.liveHolders(A2), 'free')
  lsof.set(47144, [lock(A2)])
  assert.equal(await S.agy.liveHolders(A2), 'held')
  lsofFail = true
  assert.equal(await S.agy.liveHolders(A2), 'unknown', 'lsof 를 못 돌리면 모른다')
  assert.equal(await S.agy.resolve({ pids: [47144] }), null)
  reset()
  assert.equal(await S.agy.liveHolders('01a20000-0000-7000-8000-00000000beef'), 'free', 'lock 파일 자체가 없음')
})

test('agy: 하위 프로세스(자손)가 연 lock 도 잡고, 한 프로세스가 lock 둘을 쥐면 정하지 않는다', posix, async () => {
  reset()
  lsof.set(9001, [lock(A1)])
  assert.deepEqual(await S.agy.resolve({ pids: [9000, 9001] }), { sid: A1, direct: true })
  reset()
  lsof.set(9001, [lock(A1), lock(A2)])
  assert.equal(await S.agy.resolve({ pids: [9000, 9001] }), null)
})

test('agy 대화 기록: workspace_uris 의 첫 file:// 폴더, 단계 수, 마지막 요청', posixUrl, () => {
  reset()
  summary(A1, ['file:///tmp/resume-e2e/agy/proj'])
  convDb(A1)
  assert.equal(S.agy.exists(A1), true)
  assert.equal(S.agy.convCwd(A1), '/tmp/resume-e2e/agy/proj')
  assert.equal(S.agy.convInfo(A1).hasConversation, true)
  assert.deepEqual(S.agy.lastPrompt(A1), { at: '2026-11-28T17:14:34.919Z', text: 'Reply with exactly: PONG-1' })
  summary(A2, ['file:///Users/me/%ED%95%9C%EA%B8%80%20%ED%8F%B4%EB%8D%94'], 0)
  convDb(A2)
  assert.equal(S.agy.convCwd(A2), '/Users/me/한글 폴더')
  assert.equal(S.agy.convInfo(A2).hasConversation, false, '단계 0 = 빈 대화')
  assert.equal(S.agy.exists('01a20000-0000-7000-8000-00000000beef'), false)
})

test('agy 재개 명령: 대화 폴더로 cd, --dangerously-skip-permissions, --settings 의 JSON 을 작은따옴표로(따옴표·공백·한글 경로)', () => {
  const cfg = { agent_cmd: 'cct', 'resume_cmd:agy': 'agy --conversation {id} --dangerously-skip-permissions' }
  assert.equal(resumeCommand(cfg, 'agy', A1, '/tmp/resume-e2e/agy/proj'),
    `cd -- '/tmp/resume-e2e/agy/proj' && agy --conversation ${A1} --dangerously-skip-permissions --settings '{"trustedWorkspaces":["/tmp/resume-e2e/agy/proj","/private/tmp/resume-e2e/agy/proj"]}'`)
  assert.deepEqual(agyTrustPaths('/private/tmp/x'), ['/private/tmp/x', '/tmp/x'])
  const odd = `/Users/me/한글 폴더/it's "q" $HOME`
  const cmd = resumeCommand(cfg, 'agy', A1, odd)
  // 셸이 실제로 읽는 인자를 확인한다: sh 로 풀어 마지막 인자(설정 JSON)를 되읽는다.
  // 재개 명령은 POSIX 셸 한 줄이다(재부팅 복구가 macOS·리눅스 전용) — 윈도우에는 /bin/sh 가 없어 풀어 보는 단계만 건너뛴다.
  if (process.platform !== 'win32') {
    const argv = JSON.parse(execFileSync('/bin/sh', ['-c', `${JSON.stringify(process.execPath)} -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- ${cmd.split(' && ')[1].replace(/^agy /, '')}`], { encoding: 'utf8' }))
    assert.equal(argv[1], A1)
    assert.deepEqual(JSON.parse(argv[argv.length - 1]), { trustedWorkspaces: [odd, `/private${odd}`] })
  }
  assert.equal(cmd.startsWith(`cd -- '/Users/me/한글 폴더/it'\\''s "q" $HOME' && `), true)
  assert.equal(resumeCommand(cfg, 'agy', A1, null), null)
  assert.equal(freshCommand(cfg, 'agy', '/w'), `cd -- '/w' && agy --dangerously-skip-permissions --settings '{"trustedWorkspaces":["/w","/private/w"]}'`)
  const db = openDb(':memory:')
  assert.deepEqual([getSettings(db)['resume_auto:agy'], getSettings(db)['resume_cmd:agy']], ['on', 'agy --conversation {id} --dangerously-skip-permissions'])
  db.close()
})

test('재부팅 판정: agy 칸은 A(출처 lock), 대화 폴더가 기록에 없으면 그때 칸의 폴더. 살아 있는 lock 이면 C(alive)', posix, async () => {
  reset()
  const BOOT = Date.parse('2026-11-29T01:00:00Z'), PRE_OK = '2026-11-29T00:59:30.000Z'
  const NOURI = '01a20000-0000-7000-8000-0000000000a3'
  summary(A1, ['file:///tmp/resume-e2e/agy/proj']); convDb(A1, BOOT - 3600000)
  summary(NOURI, []); convDb(NOURI, BOOT - 3600000)
  const db = openDb(':memory:')
  const add = (ref, sid, cwd) => {
    const rid = Number(db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, fields_json, first_seen, updated_at)
      VALUES ('herdr-core', ?, ?, ?, 'agy', 'shell', ?, 'x', 'x')`).run(ref, sid, cwd, JSON.stringify({ sidSeen: sid, sidSeenAt: PRE_OK })).lastInsertRowid)
    db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-29T00:58:00Z', 'lastStatus', '\"shell\"', '\"idle\"')").run(rid)
    db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-29T01:01:00Z', 'lastStatus', '\"idle\"', '\"shell\"')").run(rid)
    return rid
  }
  const a = add('c/t1', A1, '/elsewhere'), b = add('c/t2', NOURI, '/w/pane')
  const plan = async () => new Map((await planRebootResume(db, { bootAt: BOOT, now: BOOT + 60000, preBootCollectOkAt: PRE_OK, cfg: getSettings(db) })).items.map((x) => [x.id, x]))
  let m = await plan()
  assert.deepEqual([m.get(a).class, m.get(a).sid_source, m.get(a).conv_cwd], ['A', 'lock', '/tmp/resume-e2e/agy/proj'])
  assert.match(m.get(a).cmd, /^cd -- '\/tmp\/resume-e2e\/agy\/proj' && agy --conversation 920f6afa-[^ ]+ --dangerously-skip-permissions --settings '/)
  assert.deepEqual([m.get(b).class, m.get(b).conv_cwd], ['A', '/w/pane'])
  writeFileSync(lock(A1), ''); lsof.set(4242, [lock(A1)])
  m = await plan()
  assert.deepEqual([m.get(a).class, m.get(a).reason], ['C', 'alive'])
  db.close()
})
