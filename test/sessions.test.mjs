// 해석기(src/runtime/sessions.mjs): 터미널의 프로세스 → 대화 id. procStart(UTC) 대조, PID 재사용, 하위 claude, omo holder, 세 값 liveHolders.
// 실제 ~/.claude·~/.omo 를 읽지 않게 임시 폴더를 잡고, ps 는 가짜로 바꿔 끼운다(마지막 시험만 진짜 ps 로 이 프로세스의 시작 시각을 읽는다).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const posix = { skip: process.platform === 'win32' ? '프로세스 시작 시각(ps)·연 파일(lsof)로 대화를 확정하는 해석기는 macOS·리눅스 전용이다(윈도우에서 startTimes·openFiles·fileHolders 는 null, bootAtMs 도 null 이라 재부팅 복구가 돌지 않는다)' : false }
const dir = mkdtempSync(join(tmpdir(), 'wsess-'))
process.env.CLAUDE_PROJECTS_DIR = join(dir, 'claude', 'projects')
process.env.OMO_CODING_AGENT_DIR = join(dir, 'omo')
mkdirSync(process.env.CLAUDE_PROJECTS_DIR, { recursive: true })
mkdirSync(join(dir, 'claude', 'sessions'), { recursive: true })
const S = await import('../src/runtime/sessions.mjs')

const SID = '11111111-1111-4111-8111-111111111111'
const SID2 = '22222222-2222-4222-8222-222222222222'
const OMO = '01a21541-0000-7000-8000-000000000001'
const OMO2 = '01a21541-0000-7000-8000-000000000002'
const BOOT = Date.UTC(2026, 10, 28, 0, 58, 29)
const PREV_BOOT = Date.UTC(2026, 10, 20, 3, 0, 0)
// 가짜 ps: pid → UTC lstart 글자. 없는 pid 는 줄을 내지 않는다. fail=true 면 ps 를 돌리지 못한 것.
let procs = new Map(); let psFail = false; let psCalls = 0
S._setPsExec(async (pids) => { psCalls++; if (psFail) return null; return pids.filter((p) => procs.has(p)).map((p) => `${p} ${procs.get(p)}`).join('\n') })
S._setBootAt(BOOT)
const reset = () => { procs = new Map(); psFail = false; S._setPsExec(async (pids) => { psCalls++; if (psFail) return null; return pids.filter((p) => procs.has(p)).map((p) => `${p} ${procs.get(p)}`).join('\n') }); S._resetOmoCache() }
const pidFile = (pid, o) => writeFileSync(join(dir, 'claude', 'sessions', `${pid}.json`), JSON.stringify({ pid, ...o }))
const rmPid = (pid) => rmSync(join(dir, 'claude', 'sessions', `${pid}.json`), { force: true })

test('lstart 읽기: 공백 수와 무관하게 UTC 로 읽는다', () => {
  assert.equal(S.parseLstart('Sat Nov 28 15:07:03 2026'), Date.UTC(2026, 10, 28, 15, 7, 3))
  assert.equal(S.parseLstart('Sun Nov  8 01:02:03 2026'), Date.UTC(2026, 10, 8, 1, 2, 3))
  assert.equal(S.parseLstart('garbage'), null)
})

test('claude: procStart(UTC)가 ps 의 UTC 시작 시각과 같으면 확정(direct). 로컬 시각 글자는 늘 어긋난다', posix, async () => {
  reset()
  procs.set(50394, 'Sat Nov 28 15:07:03 2026')
  pidFile(50394, { sessionId: SID, procStart: 'Sat Nov 28 15:07:03 2026', kind: 'interactive', version: '2.1.332' })
  assert.deepEqual(await S.claude.resolve({ pids: [50394] }), { sid: SID, direct: true, version: '2.1.332' })
  reset()
  procs.set(50394, 'Sat Nov 28 15:07:03 2026')
  pidFile(50394, { sessionId: SID, procStart: 'Sun Nov 29 00:07:03 2026', kind: 'interactive' })   // KST 로 적힌 값(어긋남)
  assert.equal(await S.claude.resolve({ pids: [50394] }), null)
  rmPid(50394)
})

test('claude: PID 재사용(시작 시각 다름)·파일 없음·ps 실패 → null. 실행 인자의 --resume 은 확정이 아닌 답(direct:false)', async () => {
  reset()
  procs.set(50400, 'Sat Nov 28 18:00:00 2026')                                               // 지금 그 pid 의 프로세스는 다른 시각에 떴다
  pidFile(50400, { sessionId: SID, procStart: 'Sat Nov 28 15:00:00 2026', kind: 'interactive' })
  assert.equal(await S.claude.resolve({ pids: [50400] }), null)
  assert.equal(await S.claude.resolve({ pids: [50499] }), null, '기록 파일 없음')
  psFail = true
  procs.set(50400, 'Sat Nov 28 15:00:00 2026')
  assert.equal(await S.claude.resolve({ pids: [50400] }), null, 'ps 를 못 돌리면 확정하지 않는다')
  assert.deepEqual(await S.claude.resolve({ pids: [50499], fgArgv: ['claude', '--resume', SID2] }), { sid: SID2, direct: false })
  rmPid(50400)
})

test('claude: 하위 claude(kind≠interactive)는 건너뛰고, 래퍼(teamclaude node) 밑의 대화형 claude 를 잡는다', posix, async () => {
  reset()
  // 목록 순서 = fg(teamclaude node, 기록 없음) → 셸 → 자식 claude -p(작업자) → 손자 대화형 claude
  procs.set(61003, 'Sat Nov 28 10:00:01 2026'); procs.set(61004, 'Sat Nov 28 10:00:02 2026')
  pidFile(61003, { sessionId: SID2, procStart: 'Sat Nov 28 10:00:01 2026', kind: 'sdk-cli' })
  pidFile(61004, { sessionId: SID, procStart: 'Sat Nov 28 10:00:02 2026', kind: 'interactive' })
  assert.deepEqual((await S.claude.resolve({ pids: [61001, 61002, 61003, 61004] })).sid, SID)
  rmPid(61003); rmPid(61004)
})

test('claude: procStart 가 없는 옛 모양 기록은 보여 주기만 한다(direct:false)', async () => {
  reset()
  pidFile(70001, { sessionId: SID, cwd: '/work' })
  assert.deepEqual(await S.claude.resolve({ pids: [70001] }), { sid: SID, direct: false, version: null })
  rmPid(70001)
})

test('claude liveHolders: held(살아 있고 시작 시각 같음) · free(죽음·재사용) · unknown(procStart 없음·ps 실패)', posix, async () => {
  reset()
  assert.equal(await S.claude.liveHolders(SID), 'free', '기록 없음')
  pidFile(52001, { sessionId: SID, procStart: 'Sat Nov 28 10:00:00 2026', kind: 'interactive' })
  assert.equal(await S.claude.liveHolders(SID), 'free', '그 pid 의 프로세스 없음(남은 기록)')
  procs.set(52001, 'Sat Nov 28 11:11:11 2026')
  S._setPsExec(async (pids) => pids.filter((p) => procs.has(p)).map((p) => `${p} ${procs.get(p)}`).join('\n'))
  assert.equal(await S.claude.liveHolders(SID), 'free', 'PID 재사용')
  procs.set(52001, 'Sat Nov 28 10:00:00 2026'); S._setPsExec(async (pids) => pids.filter((p) => procs.has(p)).map((p) => `${p} ${procs.get(p)}`).join('\n'))
  assert.equal(await S.claude.liveHolders(SID), 'held')
  S._setPsExec(async () => null)
  assert.equal(await S.claude.liveHolders(SID), 'unknown', 'ps 실패')
  rmPid(52001)
  pidFile(52002, { sessionId: SID })
  assert.equal(await S.claude.liveHolders(SID), 'unknown', '기대 필드(procStart) 없음')
  rmPid(52002)
  assert.equal(await S.claude.liveHolders('not-a-uuid'), 'unknown')
})

test('claude convCwd·convInfo: 대화 기록 줄의 cwd 와 대화 줄 유무', () => {
  const p = join(process.env.CLAUDE_PROJECTS_DIR, '-work-a')
  mkdirSync(p, { recursive: true })
  writeFileSync(join(p, `${SID}.jsonl`), [JSON.stringify({ type: 'summary' }), JSON.stringify({ type: 'user', cwd: '/work/a', message: { content: 'hi' } })].join('\n') + '\n')
  assert.equal(S.claude.convCwd(SID), '/work/a')
  assert.equal(S.claude.convInfo(SID).hasConversation, true)
  assert.equal(S.claude.exists(SID2), false)
})

// ── omo ──
const holder = (cwd, id, pid, o) => { const d = join(process.env.OMO_CODING_AGENT_DIR, 'sessions', S.omoDirName(cwd), 'session-holders', id); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${pid}.json`), JSON.stringify({ pid, cwd, ...o })) }
const omoConv = (cwd, id) => { const d = join(process.env.OMO_CODING_AGENT_DIR, 'sessions', S.omoDirName(cwd)); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `2026-11-28T00-00-00-000Z_${id}.jsonl`), [JSON.stringify({ type: 'session', version: 3, id, cwd }), JSON.stringify({ type: 'message', timestamp: '2026-11-28T00:01:00Z', message: { role: 'user', content: [{ type: 'text', text: '마지막 요청' }] } })].join('\n') + '\n') }

test('omo 폴더 이름: --<cwd 의 / 를 - 로>--', () => {
  assert.equal(S.omoDirName('/Users/me/Workspace_Builder'), '--Users-me-Workspace_Builder--')
  assert.equal(S.omoDirName('/Users/me'), '--Users-me--')
})

test('omo: 이번 부팅의 holder 이고 시작 시각이 맞으면 확정. 이전 부팅의 남은 holder·PID 재사용은 null', posix, async () => {
  reset()
  const start = Date.UTC(2026, 10, 28, 1, 0, 0)
  procs.set(81001, 'Sat Nov 28 01:00:00 2026')
  holder('/w/omo1', OMO, 81001, { bootAtMs: BOOT, processStartedAtMs: start })
  assert.deepEqual(await S.omo.resolve({ pids: [81001], cwd: '/w/omo1' }), { sid: OMO, direct: true })
  S._resetOmoCache()
  assert.deepEqual(await S.omo.resolve({ pids: [81001], cwd: '/elsewhere' }), { sid: OMO, direct: true }, '폴더가 달라도 전체를 훑어 찾는다')
  reset()
  procs.set(81002, 'Sat Nov 28 01:00:00 2026')
  holder('/w/omo2', OMO2, 81002, { bootAtMs: PREV_BOOT, processStartedAtMs: start })          // 이전 부팅
  assert.equal(await S.omo.resolve({ pids: [81002], cwd: '/w/omo2' }), null)
  reset()
  procs.set(81003, 'Sat Nov 28 05:00:00 2026')
  holder('/w/omo3', OMO2, 81003, { bootAtMs: BOOT, processStartedAtMs: start })               // 그 pid 를 다른 프로세스가 물려받음
  assert.equal(await S.omo.resolve({ pids: [81003], cwd: '/w/omo3' }), null)
})

test('omo liveHolders: 이전 부팅 holder 는 죽은 것(free), 필드 없음은 unknown, 살아 있으면 held', posix, async () => {
  reset()
  const id = '01a21541-0000-7000-8000-0000000000aa'
  holder('/w/lh', id, 82001, { bootAtMs: PREV_BOOT, processStartedAtMs: 1 })
  assert.equal(await S.omo.liveHolders(id), 'free')
  procs.set(82002, 'Sat Nov 28 02:00:00 2026')
  holder('/w/lh', id, 82002, { bootAtMs: BOOT, processStartedAtMs: Date.UTC(2026, 10, 28, 2, 0, 0) })
  assert.equal(await S.omo.liveHolders(id), 'held')
  holder('/w/lh', id, 82003, { bootAtMs: BOOT })                                               // processStartedAtMs 없음
  assert.equal(await S.omo.liveHolders(id), 'unknown')
})

test('omo 대화 기록: 헤더 cwd, 마지막 요청, 남은 holder 목록(이전 부팅만)', () => {
  reset()
  omoConv('/w/conv', OMO)
  assert.equal(S.omo.convCwd(OMO), '/w/conv')
  assert.equal(S.omo.exists(OMO), true)
  assert.equal(S.omo.lastPrompt(OMO).text, '마지막 요청')
  holder('/w/left', OMO, 83001, { bootAtMs: PREV_BOOT, processStartedAtMs: 1234000 })
  holder('/w/left', OMO2, 83002, { bootAtMs: BOOT, processStartedAtMs: 1234000 })
  assert.deepEqual(S.omo.leftovers({ cwd: '/w/left' }).map((h) => h.id), [OMO])
})

test('진짜 ps: 이 프로세스의 시작 시각을 UTC 로 읽는다(TZ 가 달라도 같은 값)', { skip: process.platform === 'win32' }, async () => {
  S._setPsExec(null)
  const ms = await S.startOf(process.pid)
  assert.ok(Number.isFinite(ms), 'ps 로 시작 시각을 읽었다')
  const expect = Date.now() - process.uptime() * 1000
  assert.ok(Math.abs(ms - expect) < 5000, `ps ${new Date(ms).toISOString()} ≈ ${new Date(expect).toISOString()}`)
  assert.equal(await S.startOf(999999), null, '없는 pid')
  reset()
})
