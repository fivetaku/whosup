// codex: SessionStart 훅(scripts/codex-session-hook.mjs)이 적는 칸 기록 + 그 칸에서 살아 있는 codex(--no-daemon) 프로세스로 대화 id 를 확정한다.
// 공용 데몬 모드·기록 없음은 확정하지 않고, 재부팅 판정은 그 폴더의 codex 대화가 하나뿐일 때만 '확인 필요'로 추정한다.
// 실제 ~/.codex·~/.local/state 를 건드리지 않게 CODEX_HOME·WHOSUP_AGENT_SESSIONS_DIR 을 임시 폴더로 잡고, ps·lsof 는 가짜로 바꿔 끼운다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const posix = { skip: process.platform === 'win32' ? '프로세스 시작 시각(ps)·연 파일(lsof)로 대화를 확정하는 해석기는 macOS·리눅스 전용이다(윈도우에서 startTimes·openFiles·fileHolders 는 null, bootAtMs 도 null 이라 재부팅 복구가 돌지 않는다)' : false }
const posixHook = { skip: process.platform === 'win32' ? 'codex 훅 시험은 /bin/sh·/bin/ps·node 심볼릭 링크를 쓴다 — 훅 기록을 쓰는 해석기(ps 시작 시각 대조)가 macOS·리눅스 전용이다' : false }
const dir = mkdtempSync(join(tmpdir(), 'wcodex-'))
process.env.CODEX_HOME = join(dir, 'codex')
process.env.WHOSUP_AGENT_SESSIONS_DIR = join(dir, 'agent-sessions')
process.env.CLAUDE_PROJECTS_DIR = join(dir, 'claude', 'projects')
process.env.OMO_CODING_AGENT_DIR = join(dir, 'omo')
mkdirSync(join(process.env.CODEX_HOME, 'thread-writer-locks'), { recursive: true })
for (const k of ['AGENT_CMD', 'WHOSUP_RESUME_AUTO_CODEX', 'WHOSUP_RESUME_CMD_CODEX', 'WHOSUP_REBOOT_RESUME']) delete process.env[k]
const S = await import('../src/runtime/sessions.mjs')
const { resumeCommand, freshCommand } = await import('../src/board/context.mjs')
const { openDb } = await import('../src/db.mjs')
const { getSettings } = await import('../src/settings.mjs')
const { planRebootResume } = await import('../src/board/reboot.mjs')
const { loadSqlite } = await import('../src/sqlite.mjs')
const HOOK = fileURLToPath(new URL('../scripts/codex-session-hook.mjs', import.meta.url))

const C1 = '01a22331-0c39-74b1-b35a-979059e20cdb'
const C2 = '01a2232f-9f64-7fb0-bd2f-f8980a3e4f94'
const C3 = '01a2232f-3ccb-7ae0-9433-474deb08512b'
const START = 'Sat Nov 28 17:25:40 2026'   // ps lstart(UTC) of the codex TUI
const START_MS = Date.parse('2026-11-28T17:25:40Z')
let procs = new Map(); let lsof = new Map(); let argsOf = new Map()
const reset = () => {
  procs = new Map(); lsof = new Map(); argsOf = new Map()
  S._setPsExec(async (pids) => pids.filter((p) => procs.has(p)).map((p) => `${p} ${procs.get(p)}`).join('\n'))
  // ps args: 따로 정하지 않은 살아 있는 pid 는 `codex --no-daemon`(칸의 대화형 TUI)
  S._setPsArgsExec(async (pids) => pids.filter((p) => procs.has(p)).map((p) => `${p} ${argsOf.get(p) || 'codex --no-daemon'}`).join('\n'))
  S._setLsofExec(async (args) => { const f = args[args.length - 1]; return [...lsof].filter(([, ns]) => ns.includes(f)).map(([p]) => `p${p}`).join('\n') })
  S._resetCodexCache()
}
const record = (session, terminal, o) => { const d = join(process.env.WHOSUP_AGENT_SESSIONS_DIR, 'codex', session); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${terminal}.json`), typeof o === 'string' ? o : JSON.stringify(o)) }
const ctx = (o) => ({ pids: [91000, 91295], session: 'e2e-codex2', terminal: 't1', fgArgv: ['codex', '--no-daemon'], ...o })

// threads 색인(진짜 sqlite, codex 0.172 의 열 일부)
const { DatabaseSync } = await loadSqlite()
const tdb = new DatabaseSync(join(process.env.CODEX_HOME, 'state_5.sqlite'))
tdb.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, source TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, has_user_event INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, first_user_message TEXT NOT NULL DEFAULT '', thread_source TEXT)")
// 실제 codex 0.172 처럼 has_user_event 는 늘 0 이고, 요청이 있으면 first_user_message 가 채워진다. source: cli(--no-daemon TUI)·vscode(app-server 경유 TUI)·exec·{"subagent":…}
function thread(id, cwd, { updated, prompt = 'Reply with exactly: PONG-E', archived = 0, title = prompt, file = true, source = 'cli', threadSource = 'user' } = {}) {
  const f = join(process.env.CODEX_HOME, 'sessions', `rollout-${id}.jsonl`)
  if (file) { mkdirSync(join(process.env.CODEX_HOME, 'sessions'), { recursive: true }); writeFileSync(f, '{}\n'); utimesSync(f, new Date(updated), new Date(updated)) }
  tdb.prepare('INSERT OR REPLACE INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, f, Math.floor(updated / 1000) - 60, Math.floor(updated / 1000), source, cwd, title, 0, archived, prompt, threadSource)
}

test('codex: 칸 기록 + 그 칸의 살아 있는 codex(기록 시각이 시작 뒤) → 확정(direct)', posix, async () => {
  reset()
  thread(C1, '/w', { updated: START_MS + 60000 }); thread(C2, '/w', { updated: START_MS + 60000 })
  procs.set(91295, START)
  record('e2e-codex2', 't1', { session_id: C1, cwd: '/w', at: new Date(START_MS + 5000).toISOString(), ppid: 91295 })
  assert.deepEqual(await S.codex.resolve(ctx()), { sid: C1, direct: true })
})

test('codex: 시작 시각 불일치(기록이 그 프로세스보다 먼저 = 앞선 codex 의 기록·pid 재사용)·죽은 pid·칸 밖 ppid(데몬) → 확정하지 않는다', async () => {
  reset()
  procs.set(91295, START)
  record('e2e-codex2', 't1', { session_id: C1, at: new Date(START_MS - 60000).toISOString(), ppid: 91295 })
  assert.deepEqual(await S.codex.resolve(ctx()), { sid: null, direct: false, why: 'no_record' })
  reset()
  record('e2e-codex2', 't1', { session_id: C1, at: new Date(START_MS + 5000).toISOString(), ppid: 91295 })   // 프로세스가 없다
  assert.equal((await S.codex.resolve(ctx())).sid, null)
  reset()
  procs.set(57017, START)
  record('e2e-codex2', 't1', { session_id: C1, at: new Date(START_MS + 5000).toISOString(), ppid: 57017 })   // 공용 데몬이 띄운 훅
  assert.deepEqual(await S.codex.resolve(ctx({ fgArgv: ['codex'] })), { sid: null, direct: false, why: 'daemon' })
  assert.deepEqual(await S.codex.resolve(ctx({ terminal: 't9' })), { sid: null, direct: false, why: 'no_record' }, '다른 칸의 기록은 읽지 않는다')
  assert.deepEqual(await S.codex.resolve(ctx({ session: '../x' })), { sid: null, direct: false, why: 'no_record' }, '이상한 코어 이름은 경로로 쓰지 않는다')
})

test('codex: 래퍼 밑의 하위 codex(자손)도 잡고, 기록이 없으면 fg 의 `codex … resume <id>` 를 확인 필요로', posix, async () => {
  reset()
  procs.set(91301, START)
  record('e2e-codex2', 't2', { session_id: C2, at: new Date(START_MS + 1000).toISOString(), ppid: 91301 })
  assert.deepEqual(await S.codex.resolve({ pids: [91300, 91301], session: 'e2e-codex2', terminal: 't2', fgArgv: ['node', '/opt/codex/bin/codex.js', '--no-daemon'] }), { sid: C2, direct: true })
  reset()
  assert.deepEqual(await S.codex.resolve(ctx({ terminal: 't3', fgArgv: ['codex', '--no-daemon', 'resume', C3] })), { sid: C3, direct: false })
  assert.equal(S.codexResumeId(['codex', 'resume', 'nope']), null)
  record('e2e-codex2', 't4', '{broken')
  assert.equal((await S.codex.resolve(ctx({ terminal: 't4' }))).sid, null, '깨진 기록')
})

test('codex: 공용 데몬(app-server)이 첫 칸 TUI 의 자식으로 남아 칸의 자손에 들어도, 그 데몬이 띄운 훅 기록은 확정하지 않는다(why daemon)', posix, async () => {
  reset()
  thread(C1, '/w', { updated: START_MS + 60000, source: 'vscode' })
  procs.set(57014, START); procs.set(57017, START)
  argsOf.set(57014, 'codex'); argsOf.set(57017, '/Users/me/.codex/packages/app-server-daemon/releases/0.172.0-aarch64-apple-darwin/bin/codex app-server --listen unix:// --analytics-default-enabled --managed-daemon')
  record('e2e-codex2', 't1', { session_id: C1, at: new Date(START_MS + 5000).toISOString(), ppid: 57017 })
  assert.deepEqual(await S.codex.resolve(ctx({ pids: [56719, 57014, 57017], fgArgv: ['codex'] })), { sid: null, direct: false, why: 'daemon' })
  assert.deepEqual(await S.codex.resolve(ctx({ pids: [56719, 57014, 57017], fgArgv: ['codex', '--no-daemon'] })), { sid: null, direct: false, why: 'daemon' }, '실행 인자가 아니라 훅을 띄운 프로세스로 가린다')
})

test('codex: 칸 안에서 돌린 `codex exec`(자손)가 덮어쓴 기록, exec·하위 에이전트 대화 id 는 확정하지 않는다. 대화 행이 아직 없으면 id 만(확정 아님)', posix, async () => {
  const X = '01a22382-0000-7000-8000-00000000000e', SUB = '01a22382-0000-7000-8000-00000000005b', SUB2 = '01a22382-0000-7000-8000-00000000005c', NEW = '01a22382-0000-7000-8000-0000000000aa'
  reset()
  thread(X, '/w', { updated: START_MS + 60000, source: 'exec' })
  thread(SUB, '/w', { updated: START_MS + 60000, source: '{"subagent":{"thread_spawn":{"parent_thread_id":"' + C1 + '"}}}', threadSource: null })
  thread(SUB2, '/w', { updated: START_MS + 60000, source: 'vscode', threadSource: 'subagent' })
  procs.set(91295, START); procs.set(41830, START)
  argsOf.set(41830, 'codex exec --skip-git-repo-check Reply with exactly: PONG-X')
  record('e2e-codex2', 't1', { session_id: X, at: new Date(START_MS + 5000).toISOString(), ppid: 41830 })
  assert.equal((await S.codex.resolve(ctx({ pids: [91000, 91295, 41800, 41830] }))).direct, false, 'exec 프로세스가 띄운 훅')
  assert.equal(S.codexArgsKind(['codex', 'e', 'hi']), 'exec')
  for (const id of [X, SUB, SUB2]) {
    record('e2e-codex2', 't1', { session_id: id, at: new Date(START_MS + 5000).toISOString(), ppid: 91295 })
    assert.equal((await S.codex.resolve(ctx())).direct, false, id)
  }
  record('e2e-codex2', 't1', { session_id: NEW, at: new Date(START_MS + 5000).toISOString(), ppid: 91295 })
  assert.deepEqual(await S.codex.resolve(ctx()), { sid: NEW, direct: false }, '첫 요청 전(대화 행 없음)')
  S._setPsArgsExec(async () => null)
  record('e2e-codex2', 't1', { session_id: C1, at: new Date(START_MS + 5000).toISOString(), ppid: 91295 })
  assert.equal((await S.codex.resolve(ctx())).direct, false, 'ps 를 읽지 못하면 확정하지 않는다')
})

test('codex 대화 있음·폴더 추정: has_user_event=0 이어도 요청 글이 있으면 대화. exec·하위 에이전트·요청 없는 대화는 빼고 vscode(데몬 경유 TUI)는 넣는다', () => {
  reset()
  const at = Date.parse('2026-11-20T00:00:00Z')
  const id = (n) => `01a22390-0000-7000-8000-${String(n).padStart(12, '0')}`
  thread(id(1), '/w/mix', { updated: at })
  thread(id(2), '/w/mix', { updated: at, source: 'exec' })
  thread(id(3), '/w/mix', { updated: at, source: '{"subagent":{"other":"guardian"}}', threadSource: null })
  thread(id(4), '/w/mix', { updated: at, source: 'vscode', threadSource: 'subagent' })
  thread(id(5), '/w/mix', { updated: at, prompt: '' })
  thread(id(6), '/private/w/mix', { updated: at, source: 'vscode' })
  thread(id(7), '/w/mix', { updated: at, archived: 1 })
  assert.equal(S.codex.convInfo(id(1)).hasConversation, true)
  assert.equal(S.codex.convInfo(id(2)).hasConversation, false, 'exec')
  assert.equal(S.codex.convInfo(id(3)).hasConversation, false, '하위 에이전트')
  assert.equal(S.codex.convInfo(id(5)).hasConversation, false, '요청 없음')
  assert.deepEqual(S.codex.folderSessions('/w/mix', { before: at + 1000, since: at - 86400000 }).sort(), [id(1), id(6)])
})

test('codex liveHolders: thread-writer lock 을 연 프로세스가 있으면 held, lock 파일만 남았으면 free, lock 없으면 free', posix, async () => {
  reset()
  const lock = join(process.env.CODEX_HOME, 'thread-writer-locks', `${C1}.lock`)
  assert.equal(await S.codex.liveHolders(C1), 'free')
  writeFileSync(lock, '')
  assert.equal(await S.codex.liveHolders(C1), 'free')
  lsof.set(91295, [lock])
  assert.equal(await S.codex.liveHolders(C1), 'held')
  S._setLsofExec(async () => null)
  assert.equal(await S.codex.liveHolders(C1), 'unknown')
})

test('codex 대화 기록: threads 의 rollout·cwd·요청 여부·제목, 파일이 없으면 없음', () => {
  reset()
  thread(C1, '/private/tmp/resume-e2e/codex2/proj', { updated: Date.parse('2026-11-28T17:26:30Z') })
  assert.equal(S.codex.exists(C1), true)
  assert.equal(S.codex.convCwd(C1), '/private/tmp/resume-e2e/codex2/proj')
  assert.equal(S.codex.convInfo(C1).hasConversation, true)
  assert.deepEqual(S.codex.lastPrompt(C1), { at: '2026-11-28T17:26:30.000Z', text: 'Reply with exactly: PONG-E' })
  const GONE = '01a22391-0000-7000-8000-000000000001'
  thread(GONE, '/w', { updated: Date.parse('2026-11-28T17:26:30Z'), file: false })
  assert.equal(S.codex.exists(GONE), false)
})

test('codex 재개 명령: 대화 폴더로 cd 한 뒤 codex --no-daemon resume <id>(전역 플래그는 resume 앞). 따옴표 경로', () => {
  const cfg = { agent_cmd: 'cct', 'resume_cmd:codex': 'codex --no-daemon resume {id}' }
  assert.equal(resumeCommand(cfg, 'codex', C1, "/Users/me/한글 폴더/it's"), `cd -- '/Users/me/한글 폴더/it'\\''s' && codex --no-daemon resume ${C1}`)
  assert.equal(resumeCommand(cfg, 'codex', C1, null), null)
  assert.equal(freshCommand(cfg, 'codex', '/w'), `cd -- '/w' && codex --no-daemon`)
  const db = openDb(':memory:')
  assert.deepEqual([getSettings(db)['resume_auto:codex'], getSettings(db)['resume_cmd:codex']], ['on', 'codex --no-daemon resume {id}'])
  db.close()
})

// ── 훅 스크립트 ──
const runHook = (input, env = {}) => spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', timeout: 10000, env: { PATH: process.env.PATH, HOME: dir, WHOSUP_AGENT_SESSIONS_DIR: join(dir, 'hookout'), ...env } })
const hookIn = (o = {}) => JSON.stringify({ session_id: C1, transcript_path: '/x/rollout.jsonl', cwd: '/private/tmp/p', hook_event_name: 'SessionStart', model: 'm', permission_mode: 'default', source: 'startup', ...o })

test('훅: HC_* 가 없으면 아무것도 쓰지 않고 0 으로 끝난다(출력 없음)', () => {
  const r = runHook(hookIn())
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''])
  assert.equal(existsSync(join(dir, 'hookout')), false)
  const bad = runHook(hookIn(), { HC_SESSION: '../evil', HC_TERMINAL_ID: 't1' })
  assert.deepEqual([bad.status, bad.stdout], [0, ''])
  assert.equal(existsSync(join(dir, 'hookout')), false, '경로를 벗어나는 코어 이름은 쓰지 않는다')
})

test('훅: 칸 기록을 원자적으로 쓴다(임시 파일이 남지 않는다) — session_id·cwd·transcript_path·source·at·ppid', () => {
  const r = runHook(hookIn(), { HC_SESSION: 'e2e-codex2', HC_TERMINAL_ID: 't1', HC_TERMINAL_SOCKET: '/tmp/sock' })
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''])
  const d = join(dir, 'hookout', 'codex', 'e2e-codex2')
  assert.deepEqual(readdirSync(d), ['t1.json'])
  const o = JSON.parse(readFileSync(join(d, 't1.json'), 'utf8'))
  assert.deepEqual([o.session_id, o.cwd, o.transcript_path, o.source, o.event], [C1, '/private/tmp/p', '/x/rollout.jsonl', 'startup', 'SessionStart'])
  assert.equal(o.ppid, process.pid, '훅을 띄운 프로세스(여기서는 시험 프로세스)')
  assert.ok(Math.abs(Date.parse(o.at) - Date.now()) < 10000)
  // 같은 칸에서 /new·resume 으로 다시 불리면 덮어쓴다
  runHook(hookIn({ session_id: C2, source: 'resume' }), { HC_SESSION: 'e2e-codex2', HC_TERMINAL_ID: 't1' })
  assert.equal(JSON.parse(readFileSync(join(d, 't1.json'), 'utf8')).session_id, C2)
  assert.deepEqual(readdirSync(d), ['t1.json'])
})

test('훅: sh -c 로 띄워도 ppid 는 셸이 아니라 셸의 부모', posixHook, () => {
  const out = join(dir, 'hookout-sh')
  const r = spawnSync('/bin/sh', ['-c', `${JSON.stringify(process.execPath)} ${JSON.stringify(HOOK)}; true`], { input: hookIn(), encoding: 'utf8', timeout: 10000,
    env: { PATH: process.env.PATH, HOME: dir, WHOSUP_AGENT_SESSIONS_DIR: out, HC_SESSION: 's', HC_TERMINAL_ID: 't7' } })
  assert.equal(r.status, 0)
  assert.equal(JSON.parse(readFileSync(join(out, 'codex', 's', 't7.json'), 'utf8')).ppid, process.pid)
})

test('훅: 공용 데몬(app-server)·`codex exec` 가 띄운 훅은 적지 않고, 대화형 codex 가 띄우면 그 pid 를 ppid 로 적는다', posixHook, () => {
  // `codex` 라는 이름의 node(심볼릭 링크)가 훅을 자식으로 띄운다: 훅이 ps 로 읽는 부모 실행 인자가 `…/codex -e … -- <뒤 인자>` 가 된다.
  const bin = join(dir, 'fakebin'); mkdirSync(bin, { recursive: true })
  const fake = join(bin, 'codex'); if (!existsSync(fake)) symlinkSync(process.execPath, fake)
  const js = `const r=require("child_process").spawnSync(${JSON.stringify(process.execPath)},[${JSON.stringify(HOOK)}],{stdio:"inherit"});process.stdout.write(String(process.pid))`
  const run = (tail, out) => spawnSync(fake, ['-e', js, '--', ...tail], { input: hookIn(), encoding: 'utf8', timeout: 10000,
    env: { PATH: process.env.PATH, HOME: dir, WHOSUP_AGENT_SESSIONS_DIR: out, HC_SESSION: 's', HC_TERMINAL_ID: 't8' } })
  for (const tail of [['app-server', '--listen', 'unix://', '--managed-daemon'], ['exec', 'hi']]) {
    const out = join(dir, `hook-skip-${tail[0]}`)
    assert.equal(run(tail, out).status, 0)
    assert.equal(existsSync(out), false, tail.join(' '))
  }
  const out = join(dir, 'hook-tui')
  const r = run(['--no-daemon'], out)
  assert.equal(JSON.parse(readFileSync(join(out, 'codex', 's', 't8.json'), 'utf8')).ppid, Number(r.stdout))
})

test('훅: 잘못된 JSON·id 가 아닌 session_id·빈 입력이면 쓰지 않고 0', () => {
  for (const input of ['{not json', JSON.stringify({ session_id: 'nope' }), '', '[]']) {
    const r = runHook(input, { HC_SESSION: 'e2e', HC_TERMINAL_ID: 't1', WHOSUP_AGENT_SESSIONS_DIR: join(dir, 'hookbad') })
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''], input)
  }
  assert.equal(existsSync(join(dir, 'hookbad')), false)
})

// ── 판정 통합 ──
test('재부팅 판정: 훅으로 확정한 codex 칸은 A(출처 hook). 데몬 모드 칸은 폴더의 대화가 하나일 때만 B(codex_daemon·folder_guess), 둘 이상이면 C(codex_daemon)', posix, async () => {
  reset()
  const BOOT = Date.parse('2026-11-29T01:00:00Z'), PRE_OK = '2026-11-29T00:59:30.000Z'
  thread(C1, '/w/one', { updated: BOOT - 3600000 })
  thread(C2, '/private/tmp/solo', { updated: BOOT - 3600000 })
  thread(C3, '/w/many', { updated: BOOT - 3600000 }); thread('01a22300-0000-7000-8000-000000000009', '/w/many', { updated: BOOT - 7200000 })
  const db = openDb(':memory:')
  const add = (ref, sid, cwd, fields) => {
    const rid = Number(db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, fields_json, first_seen, updated_at)
      VALUES ('herdr-core', ?, ?, ?, 'codex', 'shell', ?, 'x', 'x')`).run(ref, sid, cwd, JSON.stringify(fields)).lastInsertRowid)
    db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-29T00:58:00Z', 'lastStatus', '\"shell\"', '\"idle\"')").run(rid)
    db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-29T01:01:00Z', 'lastStatus', '\"idle\"', '\"shell\"')").run(rid)
    return rid
  }
  const a = add('c/t1', C1, '/w/one', { sidSeen: C1, sidSeenAt: PRE_OK })
  const solo = add('c/t2', null, '/tmp/solo', { sidWhy: 'daemon' })
  const many = add('c/t3', null, '/w/many', { sidWhy: 'daemon' })
  const norec = add('c/t4', null, '/w/none', {})
  const m = new Map((await planRebootResume(db, { bootAt: BOOT, now: BOOT + 60000, preBootCollectOkAt: PRE_OK, cfg: getSettings(db) })).items.map((x) => [x.id, x]))
  assert.deepEqual([m.get(a).class, m.get(a).sid_source, m.get(a).cmd], ['A', 'hook', `cd -- '/w/one' && codex --no-daemon resume ${C1}`])
  assert.deepEqual([m.get(solo).class, m.get(solo).sid, m.get(solo).reasons, m.get(solo).cmd], ['B', C2, ['codex_daemon', 'folder_guess'], `cd -- '/private/tmp/solo' && codex --no-daemon resume ${C2}`])
  assert.deepEqual([m.get(many).class, m.get(many).reason], ['C', 'codex_daemon'])
  assert.deepEqual([m.get(norec).class, m.get(norec).reason], ['C', 'codex_no_record'])
  db.close()
})
