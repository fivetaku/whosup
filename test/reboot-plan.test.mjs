// 재부팅 복구 판정(planRebootResume): :memory: DB 와 가짜 해석기로 class A·B·C 와 이유를 하나씩 본다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const posix = { skip: process.platform === 'win32' ? '프로세스 시작 시각(ps)·연 파일(lsof)로 대화를 확정하는 해석기는 macOS·리눅스 전용이다(윈도우에서 startTimes·openFiles·fileHolders 는 null, bootAtMs 도 null 이라 재부팅 복구가 돌지 않는다)' : false }
const root = mkdtempSync(join(tmpdir(), 'whosup-rplan-'))
process.env.CLAUDE_PROJECTS_DIR = join(root, 'projects')
process.env.OMO_CODING_AGENT_DIR = join(root, 'omo')
mkdirSync(process.env.CLAUDE_PROJECTS_DIR, { recursive: true })
for (const k of ['AGENT_CMD', 'WHOSUP_RESUME_AUTO_OMO', 'WHOSUP_REBOOT_RESUME']) delete process.env[k]
const { openDb } = await import('../src/db.mjs')
const { getSettings, setSettings } = await import('../src/settings.mjs')
const { planRebootResume } = await import('../src/board/reboot.mjs')
const { clearContextCache } = await import('../src/board/context.mjs')

const BOOT = Date.parse('2026-11-28T00:58:29Z')
const PRE_OK = '2026-11-28T00:58:00.000Z'
const id = (n) => `0000000${n}-0000-4000-8000-000000000000`
const OMO = (n) => `01a2154${n}-0000-7000-8000-000000000000`
// 가짜 해석기: conv = id → { cwd, mtime, has }, held = id → 'held'|'free'|'unknown'
function fakeResolvers({ conv = {}, held = {}, leftovers = [] } = {}) {
  const mk = () => ({
    exists: (sid) => Boolean(conv[sid]),
    convInfo: (sid) => (conv[sid] ? { mtime: conv[sid].mtime ?? BOOT - 3600000, hasConversation: conv[sid].has !== false } : null),
    convCwd: (sid) => conv[sid]?.cwd ?? null,
    liveHolders: async (sid) => held[sid] || 'free',
    lastPrompt: (sid) => (conv[sid] ? { at: '2026-11-28T00:50:00Z', text: `요청 ${sid.slice(0, 8)}` } : null),
    leftovers: () => leftovers,
  })
  return { claude: mk(), omo: mk() }
}
let n = 0
// 행 하나와 그 lastStatus 이벤트들. pre = 부팅 전 마지막 상태, post = 부팅 뒤 이벤트들.
function row(db, { ref = `ovis/t${++n}`, provider = 'claude', sid = null, seen = 'fresh', pre = 'idle', post = ['shell'], cwd = '/w', label = null } = {}) {
  const fields = { lastStatus: 'shell', incarnation: '17950000', ...(sid && seen ? { sidSeen: sid, sidSeenAt: seen === 'fresh' ? PRE_OK : '2026-11-27T00:00:00.000Z' } : {}) }
  const rid = Number(db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, fields_json, pane_label, first_seen, updated_at)
    VALUES ('herdr-core', ?, ?, ?, ?, 'shell', ?, ?, '2026-11-20T00:00:00Z', '2026-11-28T01:00:00Z')`).run(ref, sid, cwd, provider, JSON.stringify(fields), label).lastInsertRowid)
  const ev = db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, ?, 'lastStatus', ?, ?)")
  if (pre) { ev.run(rid, '2026-11-28T00:40:00Z', '"shell"', '"running"'); ev.run(rid, '2026-11-28T00:57:30Z', '"running"', JSON.stringify(pre)) }
  for (const p of post) ev.run(rid, '2026-11-28T01:00:37Z', JSON.stringify(pre), JSON.stringify(p))
  return rid
}
const plan = (db, resolvers, opts = {}) => planRebootResume(db, { bootAt: BOOT, now: BOOT + 600000, preBootCollectOkAt: PRE_OK, resolvers, ...opts })
const byId = (p) => new Map(p.items.map((x) => [x.id, x]))
const fresh = () => { clearContextCache(); return openDb(':memory:') }

test('A: 부팅 전 idle·running, 대화 id 를 부팅 직전에 확인, 기록 있음, 쥔 프로세스 없음 → 확정. 명령은 대화 폴더로 cd 한 뒤 agent_cmd --resume', async () => {
  const db = fresh()
  const a = row(db, { sid: id(1), pre: 'idle' }); const b = row(db, { sid: id(2), pre: 'running' })
  const p = await plan(db, fakeResolvers({ conv: { [id(1)]: { cwd: '/w/one' }, [id(2)]: { cwd: "/w/it's" } } }))
  const m = byId(p)
  assert.deepEqual([m.get(a).class, m.get(a).sid_source, m.get(a).cmd], ['A', 'pid', `cd -- '/w/one' && claude --resume ${id(1)}`])
  assert.equal(m.get(b).cmd, `cd -- '/w/it'\\''s' && claude --resume ${id(2)}`)
  assert.equal(m.get(a).conv_last_prompt, `요청 ${id(1).slice(0, 8)}`)
  assert.equal(p.downgraded, false)
  db.close()
})

test('B: pre_error · stale_sid · omo_gated · holder_guess, C: shell_before_boot · no_conversation · out_of_scope · alive · holder_unknown', async () => {
  const db = fresh()
  const err = row(db, { sid: id(1), pre: 'error' })
  const stale = row(db, { sid: id(2), seen: 'stale' })
  const omo = row(db, { provider: 'omo', sid: OMO(1) })
  const guess = row(db, { provider: 'omo', sid: null, cwd: '/w/omo' })
  const shellBefore = row(db, { sid: id(3), pre: 'shell' })
  const noConv = row(db, { sid: id(4) })
  const codex = row(db, { provider: 'codex', sid: id(5) })
  const held = row(db, { sid: id(6) })
  const unk = row(db, { sid: id(7) })
  const r = fakeResolvers({ conv: { [id(1)]: { cwd: '/w' }, [id(2)]: { cwd: '/w' }, [OMO(1)]: { cwd: '/w/o' }, [OMO(2)]: { cwd: '/w/omo' }, [id(3)]: { cwd: '/w' }, [id(6)]: { cwd: '/w' }, [id(7)]: { cwd: '/w' } },
    held: { [id(6)]: 'held', [id(7)]: 'unknown' }, leftovers: [{ id: OMO(2), processStartedAtMs: Date.parse('2026-11-28T00:40:01Z'), cwd: '/w/omo' }] })
  const m = byId(await plan(db, r))
  const cr = (rid) => [m.get(rid).class, m.get(rid).reason]
  assert.deepEqual(cr(err), ['B', 'pre_error'])
  assert.deepEqual(cr(stale), ['B', 'stale_sid'])
  assert.deepEqual(cr(omo), ['B', 'omo_gated'])
  assert.equal(m.get(omo).cmd, `cd -- '/w/o' && omo --session ${OMO(1)}`)
  assert.deepEqual([...cr(guess), m.get(guess).sid, m.get(guess).sid_source], ['B', 'holder_guess', OMO(2), 'holder'])
  assert.deepEqual(cr(shellBefore), ['C', 'shell_before_boot'])
  assert.deepEqual(cr(noConv), ['C', 'no_conversation'])
  assert.deepEqual(cr(codex), ['C', 'out_of_scope'])
  assert.deepEqual(cr(held), ['C', 'alive'], '이미 살아 있는 대화는 열지 않는다')
  assert.deepEqual(cr(unk), ['C', 'holder_unknown'], '쥔 쪽을 알 수 없으면 열지 않는다(fail-closed)')
  db.close()
})

test('omo 게이트를 켜면 omo 칸도 확정(A)', async () => {
  const db = fresh()
  setSettings(db, { 'resume_auto:omo': 'on' })
  const o = row(db, { provider: 'omo', sid: OMO(1) })
  const m = byId(await plan(db, fakeResolvers({ conv: { [OMO(1)]: { cwd: '/w/o' } } }), { cfg: getSettings(db) }))
  assert.equal(m.get(o).class, 'A')
  db.close()
})

test('중복: 같은 대화가 두 칸이면 칸 기록(pid) 쪽만 확정, 폴더 추정 칸은 duplicate. 둘 다 칸 기록이면 터미널 번호가 작은 칸', async () => {
  const db = fresh()
  // 폴더 추정 후보: 대화 id 를 모르는 claude 칸의 폴더에 같은 대화 기록이 있다
  const cwd = '/w/dup'
  const dir = join(process.env.CLAUDE_PROJECTS_DIR, cwd.replace(/[^A-Za-z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const f = join(dir, `${id(1)}.jsonl`); writeFileSync(f, JSON.stringify({ type: 'user', cwd, message: { content: 'x' } }) + '\n'); utimesSync(f, new Date(BOOT - 7200000), new Date(BOOT - 7200000))
  const folder = row(db, { ref: 'ovis/t3', sid: null, cwd })
  const pane = row(db, { ref: 'ovis/t9', sid: id(1) })
  const p1 = row(db, { ref: 'ovis/t20', sid: id(2) }); const p2 = row(db, { ref: 'ovis/t12', sid: id(2) })
  const m = byId(await plan(db, fakeResolvers({ conv: { [id(1)]: { cwd }, [id(2)]: { cwd: '/w' } } })))
  assert.deepEqual([m.get(pane).class, m.get(pane).sid_source], ['A', 'pid'])
  assert.deepEqual([m.get(folder).class, m.get(folder).reason, m.get(folder).dup_of, m.get(folder).reasons], ['B', 'duplicate', pane, ['duplicate', 'folder_guess']])
  assert.deepEqual([m.get(p2).class, m.get(p1).class, m.get(p1).dup_of], ['A', 'B', p2])
  db.close()
})

test('이미 살아 있음: 다른 칸에서 그 대화가 돌고 있으면(DB 의 비-셸 행) 대상 아님', async () => {
  const db = fresh()
  const r = row(db, { sid: id(1) })
  db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, first_seen, updated_at) VALUES ('herdr-core', 'ovis/t99', ?, '/w', 'claude', 'working', 'x', 'x')`).run(id(1))
  const m = byId(await plan(db, fakeResolvers({ conv: { [id(1)]: { cwd: '/w' } } })))
  assert.deepEqual([m.get(r).class, m.get(r).reason], ['C', 'alive'])
  db.close()
})

test('부팅 뒤에 에이전트를 돌린 칸·부팅 전 기록이 없는 칸은 표에 넣지 않는다. 기록이 부팅 뒤 수정됐거나 30일 넘으면 no_conversation', async () => {
  const db = fresh()
  const used = row(db, { sid: id(1), post: ['shell', 'running', 'shell'] })
  const newer = row(db, { sid: id(2), pre: null, post: [] })
  const late = row(db, { sid: id(3) }); const old = row(db, { sid: id(4) })
  const p = await plan(db, fakeResolvers({ conv: { [id(1)]: { cwd: '/w' }, [id(2)]: { cwd: '/w' }, [id(3)]: { cwd: '/w', mtime: BOOT + 60000 }, [id(4)]: { cwd: '/w', mtime: BOOT - 40 * 86400000 } } }))
  const m = byId(p)
  assert.equal(m.has(used), false); assert.equal(m.has(newer), false)
  assert.deepEqual([m.get(late).reason, m.get(old).reason], ['no_conversation', 'no_conversation'])
  db.close()
})

test('판정 9: 부팅 전 마지막 정상 수집이 부팅 시각보다 2분 넘게 앞서거나 모르면 downgraded', async () => {
  const db = fresh()
  row(db, { sid: id(1) })
  const r = fakeResolvers({ conv: { [id(1)]: { cwd: '/w' } } })
  assert.equal((await plan(db, r, { preBootCollectOkAt: '2026-11-28T00:50:00.000Z' })).downgraded, true)
  // 수집이 부팅 2시간 전에 끊겼다(마지막 상태 이벤트도 그 전): 이벤트 ≤ 정상 수집이라도 부팅과의 공백으로 잡는다
  const db2 = fresh()
  const rid = Number(db2.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, fields_json, first_seen, updated_at)
    VALUES ('herdr-core', 'ovis/t90', ?, '/w', 'claude', 'shell', ?, 'x', 'x')`).run(id(2), JSON.stringify({ sidSeen: id(2), sidSeenAt: '2026-11-27T22:58:00.000Z' })).lastInsertRowid)
  db2.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-27T22:50:00Z', 'lastStatus', '\"shell\"', '\"idle\"')").run(rid)
  db2.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-28T01:00:37Z', 'lastStatus', '\"idle\"', '\"shell\"')").run(rid)
  const gap = await plan(db2, fakeResolvers({ conv: { [id(2)]: { cwd: '/w' } } }), { preBootCollectOkAt: '2026-11-27T22:58:00.000Z' })
  assert.equal(gap.downgraded, true)
  db2.close()
  assert.equal((await plan(db, r, { preBootCollectOkAt: null })).downgraded, true)
  assert.equal((await plan(db, r)).downgraded, false)
  db.close()
})

// ── S0(11-28 09:58 KST 부팅, 운영 사본 /tmp/rr-s0) 에서 나온 결함 ──
// 실제 칸의 이벤트 시각·행 모양·대화 기록 구조를 그대로 옮겼다(내용은 빼고 크기·순서만).
function evAt(db, rid, list) {
  const ev = db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, ?, 'lastStatus', ?, ?)")
  for (const [at, before, after] of list) ev.run(rid, at, JSON.stringify(before), JSON.stringify(after))
}

test('S0-1: 부팅 직후 수집 초기의 셸→unknown→셸 깜빡임(1초 안)은 부팅 뒤 에이전트를 돌린 것이 아니다(t1v·t10·t11·t16·t1r·t3f·t28)', async () => {
  const db = fresh()
  // ovis/t1v: 00:57:30 idle → 01:00:35.874 shell → 01:00:37.281 unknown → 01:00:37.622 shell
  const blip = row(db, { ref: 'ovis/t1v', sid: id(1), post: [] })
  evAt(db, blip, [['2026-11-28T01:00:35.874Z', 'idle', 'shell'], ['2026-11-28T01:00:37.281Z', 'shell', 'unknown'], ['2026-11-28T01:00:37.622Z', 'unknown', 'shell']])
  // 실제 에이전트 상태가 부팅 뒤에 보였다(running·idle·error 어느 것이든): 표에 넣지 않는다
  const ran = row(db, { ref: 'ovis/t40', sid: id(2), post: [] })
  evAt(db, ran, [['2026-11-28T01:00:35.874Z', 'idle', 'shell'], ['2026-11-28T01:02:00.000Z', 'shell', 'idle'], ['2026-11-28T01:05:00.000Z', 'idle', 'shell']])
  const err = row(db, { ref: 'ovis/t41', sid: id(3), post: [] })
  evAt(db, err, [['2026-11-28T01:00:35.874Z', 'idle', 'shell'], ['2026-11-28T01:02:00.000Z', 'shell', 'error'], ['2026-11-28T01:02:01.000Z', 'error', 'shell']])
  // unknown 이 오래(분 단위) 이어졌다 = 누가 그 칸에서 무언가를 돌렸다: 넣지 않는다
  const long = row(db, { ref: 'ovis/t42', sid: id(4), post: [] })
  evAt(db, long, [['2026-11-28T01:00:35.874Z', 'idle', 'shell'], ['2026-11-28T01:01:00.000Z', 'shell', 'unknown'], ['2026-11-28T01:04:00.000Z', 'unknown', 'shell']])
  const m = byId(await plan(db, fakeResolvers({ conv: { [id(1)]: { cwd: '/w' }, [id(2)]: { cwd: '/w' }, [id(3)]: { cwd: '/w' }, [id(4)]: { cwd: '/w' } } })))
  assert.deepEqual([m.get(blip)?.class, m.get(blip)?.sid], ['A', id(1)], '깜빡임만 있는 칸은 그대로 판정한다')
  assert.equal(m.has(ran), false); assert.equal(m.has(err), false); assert.equal(m.has(long), false)
  db.close()
})

test('S0-2: 같은 대화 id 를 쥔 연결 끊긴 옛 행(다른 런타임 herdr, unreachable=2)·닫힌 행은 살아 있음으로 세지 않는다(t1r)', async () => {
  const db = fresh()
  const r = row(db, { ref: 'ovis/t1r', sid: id(1) })
  const r2 = row(db, { ref: 'ovis/t43', sid: id(2) })
  // 운영 사본 행 82: herdr side/w1:p1 · idle · archived 0 · unreachable 2 · updated 2026-11-21
  db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, unreachable, first_seen, updated_at) VALUES ('herdr', 'side/w1:p1', ?, '/w', 'claude', 'idle', 2, '2026-11-20T00:00:00Z', '2026-11-21T02:53:34.557Z')`).run(id(1))
  db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, archived, first_seen, updated_at) VALUES ('herdr-core', 'ovis/t1r#77', ?, '/w', 'claude', 'idle', 1, 'x', 'x')`).run(id(2))
  const m = byId(await plan(db, fakeResolvers({ conv: { [id(1)]: { cwd: '/w' }, [id(2)]: { cwd: '/w' } } })))
  assert.deepEqual([m.get(r).class, m.get(r).reason], ['A', null])
  assert.deepEqual([m.get(r2).class, m.get(r2).reason], ['A', null])
  db.close()
})

// t3f 의 대화 기록 모양: 앞 80,976바이트는 메타 줄(last-prompt·mode·…·attachment 9개·file-history-snapshot), 그다음 첫 user 줄,
// 끝 64KB 이상은 다시 메타 줄(attachment·system·ai-title·…)뿐. 운영 파일은 4,355,636바이트.
function t3fLike(file, { cwd = '/w/biz', tailMeta = 120000, middle = 0 } = {}) {
  const pad = (type, size) => { const base = JSON.stringify({ type, cwd, x: '' }); return JSON.stringify({ type, cwd, x: 'a'.repeat(Math.max(0, size - base.length - 1)) }) + '\n' }
  const head = [['last-prompt', 124], ['mode', 83], ['permission-mode', 115], ['session-owner', 187], ['atis-latch', 83],
    ['attachment', 2240], ['attachment', 8521], ['attachment', 5296], ['attachment', 2795], ['attachment', 15383], ['attachment', 7696], ['attachment', 3280], ['attachment', 669], ['attachment', 34268], ['file-history-snapshot', 236]]
  let out = head.map(([t, s]) => pad(t, s)).join('')
  out += JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: '일 시작' } }) + '\n'
  for (let left = middle; left > 0; left -= 200000) out += pad('api-request-blob', 200000)
  for (let left = tailMeta; left > 0; left -= 20000) out += pad('attachment', 20000)
  writeFileSync(file, out)
  return out
}

test('S0-3: 첫 대화 줄이 앞 64KB 밖(81KB)이고 끝 64KB 가 메타 줄뿐인 기록도 대화 있음(t3f)', async () => {
  const { RESOLVERS } = await import('../src/runtime/sessions.mjs')
  const { hasConversationLine } = await import('../src/board/context.mjs')
  const dir = join(process.env.CLAUDE_PROJECTS_DIR, '-w-biz'); mkdirSync(dir, { recursive: true })
  const sid = '5028751b-6c8e-4446-bb25-eaf413d110df'
  const f = join(dir, `${sid}.jsonl`)
  const text = t3fLike(f)
  assert.ok(text.indexOf('"type":"user"') > 65536, '첫 user 줄이 앞 64KB 밖에 있다')
  assert.equal(RESOLVERS.claude.convInfo(sid).hasConversation, true)
  assert.equal(hasConversationLine(f), true)
  // 메타 줄만 있는 기록은 여전히 대화 없음
  const sid2 = '5028751b-6c8e-4446-bb25-eaf413d110e0'
  const f2 = join(dir, `${sid2}.jsonl`)
  writeFileSync(f2, readFileSync(f, 'utf8').split('\n').filter((l) => !l.includes('"type":"user"')).join('\n'))
  assert.equal(RESOLVERS.claude.convInfo(sid2).hasConversation, false)
  assert.equal(hasConversationLine(f2), false)
  // 수십 MB 기록: 첫 대화 줄을 찾으면 멈춘다(앞부분만 읽는다)
  const sid3 = '5028751b-6c8e-4446-bb25-eaf413d110e1'
  t3fLike(join(dir, `${sid3}.jsonl`), { middle: 40e6 })
  const t0 = Date.now()
  assert.equal(RESOLVERS.claude.convInfo(sid3).hasConversation, true)
  assert.ok(Date.now() - t0 < 1000, `40MB 기록 판정이 빠르다(${Date.now() - t0}ms)`)
})

test('S0-4: 재개 명령은 settings.agent_cmd 를 따른다(운영 launchd 는 .env 의 AGENT_CMD=cct 를 읽는다)', async () => {
  const db = fresh()
  const a = row(db, { sid: id(1) })
  const r = fakeResolvers({ conv: { [id(1)]: { cwd: '/w/one' } } })
  process.env.AGENT_CMD = 'cct'
  try {
    assert.equal(byId(await plan(db, r, { cfg: getSettings(db) })).get(a).cmd, `cd -- '/w/one' && cct --resume ${id(1)}`, '환경변수(.env)의 AGENT_CMD')
  } finally { delete process.env.AGENT_CMD }
  setSettings(db, { agent_cmd: 'cco' })
  assert.equal(byId(await plan(db, r, { cfg: getSettings(db) })).get(a).cmd, `cd -- '/w/one' && cco --resume ${id(1)}`, '설정 화면의 agent_cmd')
  db.close()
})

test('S0-5: 새 수집기가 부팅 전 수집에서 sidSeenAt 을 채우면 부팅 뒤 판정이 확정(A, 출처 pid)이 된다 — 해석기(pid 기록·시작 시각) → core 세션 → 수집기 → 판정', posix, async () => {
  const { RESOLVERS, _setPsExec } = await import('../src/runtime/sessions.mjs')
  const core = await import('../src/runtime/core.mjs')
  const { collectOnce } = await import('../src/collector.mjs')
  const sessions = join(root, 'sessions'); mkdirSync(sessions, { recursive: true })
  const sid = id(8), pid = 424242
  writeFileSync(join(sessions, `${pid}.json`), JSON.stringify({ pid, sessionId: sid, kind: 'interactive', procStart: 'Sat Nov 28 00:40:01 2026', version: '2.2.0' }))
  _setPsExec(async () => `${pid} Sat Nov 28 00:40:01 2026\n`)
  try {
    const found = await RESOLVERS.claude.resolve({ pids: [pid] })
    assert.deepEqual([found.sid, found.direct], [sid, true])
    const t = { address: 't50', state: 'live', cwd: '/w', status: { state: 'idle', app: 'claude' }, labels: {}, created_ms: 1 }
    const s = core.toSession(t, { sid: found })
    assert.equal(s.sidDirect, true)
    const db = fresh()
    let cur = { ...s, runtime: 'herdr-core', runtime_ref: 'ovis/t50', fields: { ...s.fields, incarnation: '1' } }
    const rt = { name: 'herdr-core', FIELDS: ['lastStatus'], TRACKS_GONE: true, AGENT_CHANGE_IS_NEW: true, listSessions: () => [cur] }
    const working = { ...cur, status: 'working', fields: { ...cur.fields, lastStatus: 'running' } }
    const idle = cur
    cur = working; collectOnce(db, rt, { now: new Date('2026-11-28T00:40:02Z') })
    cur = idle; collectOnce(db, rt, { now: new Date('2026-11-28T00:57:30Z') })
    collectOnce(db, rt, { now: new Date(PRE_OK) })
    const f = JSON.parse(db.prepare('SELECT fields_json FROM session').get().fields_json)
    assert.deepEqual([f.sidSeen, f.sidSeenAt], [sid, PRE_OK])
    // 부팅 뒤: 셸만 남았다
    cur = { ...cur, provider: null, provider_session: null, sidDirect: false, status: 'shell', fields: { ...cur.fields, lastStatus: 'shell' } }
    collectOnce(db, rt, { now: new Date('2026-11-28T01:00:35.874Z') })
    const cwd = join(root, 'w-s5'); const dir = join(process.env.CLAUDE_PROJECTS_DIR, cwd.replace(/[^A-Za-z0-9]/g, '-')); mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${sid}.jsonl`), JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'x' } }) + '\n')
    utimesSync(join(dir, `${sid}.jsonl`), new Date(BOOT - 600000), new Date(BOOT - 600000))
    rmSync(join(sessions, `${pid}.json`))   // 재부팅으로 프로세스가 사라졌다
    const p = await planRebootResume(db, { bootAt: BOOT, now: BOOT + 300000, preBootCollectOkAt: PRE_OK })
    const it = p.items.find((x) => x.ref === 'ovis/t50')
    assert.deepEqual([it.class, it.sid, it.sid_source, it.reasons], ['A', sid, 'pid', []])
    db.close()
  } finally { _setPsExec(null) }
})
