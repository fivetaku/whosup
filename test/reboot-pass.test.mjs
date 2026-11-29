// 재부팅 복구 패스와 묶음(rebootResumePass·runBatch): 가상 시계와 가짜 터미널로 부팅당 1회, 새 셸 대기, 거절 재시도, 버려진 입력 1회 재입력,
// 홈 폴더 신뢰 확인만 자동 응답, 성공 판정, 화면 변화(in_use), 포트, 재시작 뒤 이어 가지 않음, on 모드 카운트다운을 본다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'whosup-rpass-'))
process.env.CLAUDE_PROJECTS_DIR = join(root, 'projects')
process.env.OMO_CODING_AGENT_DIR = join(root, 'omo')
mkdirSync(process.env.CLAUDE_PROJECTS_DIR, { recursive: true })
for (const k of ['AGENT_CMD', 'WHOSUP_RESUME_AUTO_OMO', 'WHOSUP_REBOOT_RESUME', 'WHOSUP_REBOOT_RESUME_UNATTENDED']) delete process.env[k]
const { openDb, getMeta, setMeta } = await import('../src/db.mjs')
const { setSettings } = await import('../src/settings.mjs')
const R = await import('../src/board/reboot.mjs')
const { _setBootAt } = await import('../src/runtime/sessions.mjs')
const { clearContextCache } = await import('../src/board/context.mjs')

const BOOT = Date.parse('2026-11-28T00:58:29Z')
const OLD_BOOT = Date.parse('2026-11-20T00:00:00Z')
const PRE_OK = '2026-11-28T00:58:00.000Z'
const HOME = '/Users/me'
const id = (n) => `0000000${n}-0000-4000-8000-000000000000`
_setBootAt(BOOT)
R._setTiming({ shellMs: 30000, stepMs: 500, retryMaxMs: 60000, sendWindowMs: 300000, verdictMs: 90000, pollMs: 3000, portMs: 20000, echoMs: 3000, countdownMs: 20000 })

const resolversFor = (conv) => {
  const mk = () => ({ exists: (s) => Boolean(conv[s]), convInfo: (s) => (conv[s] ? { mtime: BOOT - 3600000, hasConversation: true } : null), convCwd: (s) => conv[s] ?? null,
    liveHolders: async () => 'free', lastPrompt: () => null, leftovers: () => [] })
  return { claude: mk(), omo: mk() }
}
let n = 0
function row(db, { ref = `ovis/t${++n}`, sid, pre = 'idle' }) {
  const fields = { lastStatus: 'shell', incarnation: '17950000', sidSeen: sid, sidSeenAt: PRE_OK }
  const rid = Number(db.prepare(`INSERT INTO session (runtime, runtime_ref, provider_session, cwd, provider, status, fields_json, first_seen, updated_at)
    VALUES ('herdr-core', ?, ?, '/w', 'claude', 'shell', ?, 'x', 'x')`).run(ref, sid, JSON.stringify(fields)).lastInsertRowid)
  db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-28T00:57:30Z', 'lastStatus', '\"running\"', ?)").run(rid, JSON.stringify(pre))
  db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, '2026-11-28T01:00:37Z', 'lastStatus', ?, '\"shell\"')").run(rid, JSON.stringify(pre))
  return rid
}

// ── 가짜 터미널 ──
const PROMPT = 'me@mac ~ %'
const TRUST = (cursorYes) => ['Accessing workspace:', '', ' /Users/me', '', ' Quick safety check: Is this a project you created or one you trust?', ' This is your home folder, so Yes lasts for this session only.', '',
  `${cursorYes ? '  ' : ' ❯'} 1. No, exit`, `${cursorYes ? ' ❯' : '  '} 2. Yes, I trust this folder`, '', ' Enter to confirm · Esc to cancel'].join('\n')
function harness(spec = {}) {
  const clock = { now: BOOT + 60000 }
  const typed = [], keys = [], terms = new Map()
  const closed = new Set(spec.closedPorts || [])
  const term = (ref) => {
    if (!terms.has(ref)) terms.set(ref, { mode: 'shell', readyAt: 0, sid: null, rejects: 0, drops: 0, trustYes: false, extra: '', ...(spec.terms?.[ref] || {}) })
    return terms.get(ref)
  }
  const ops = {
    look: async (ref) => {
      const t = term(ref)
      if (clock.now < t.readyAt) return { t: { pid: null, reason: 'stopped_by_restart', created_ms: 17950000 }, shell: false, sid: null, direct: false }
      const tt = { pid: 6000, reason: null, created_ms: 17950000, state: 'live' }
      if (t.mode === 'shell') return { t: tt, shell: true, sid: null, direct: false }
      if (t.mode === 'trust') return { t: tt, shell: false, sid: null, direct: false }
      return { t: tt, shell: false, sid: t.sid, direct: true }
    },
    screen: async (ref) => { const t = term(ref); if (clock.now < t.readyAt) return ''; return t.mode === 'trust' ? TRUST(t.trustYes) : t.mode === 'agent' ? 'Claude Code ✻' : `${PROMPT}${t.extra}` },
    type: async (ref, text) => {
      const t = term(ref)
      if (t.rejects > 0) { t.rejects--; throw Object.assign(new Error(`herdr-core terminal.send: ${ref} is lost, waiting for its new shell`), { kind: 'unavailable' }) }
      typed.push([ref, text])
      if (t.drops > 0) { t.drops--; return {} }   // 조용히 버려진 입력
      const sid = (/--resume (\S+)/.exec(text) || [])[1] || null
      if (t.onType === 'trust') { t.mode = 'trust'; t.sid = sid } else { t.mode = 'agent'; t.sid = sid }
      return {}
    },
    keys: async (ref, k) => { const t = term(ref); keys.push([ref, k]); if (k === 'down') t.trustYes = true; if (k === 'enter' && t.mode === 'trust' && t.trustYes) t.mode = 'agent' },
    portOpen: async (p) => !closed.has(p),
    holders: async (prov, sid) => spec.held?.[sid] || 'free',
    sleep: async (ms) => { clock.now += ms; await new Promise((r) => setImmediate(r)) },
    now: () => clock.now,
    home: HOME,
  }
  R._reset(); R._setOps(ops)
  return { clock, typed, keys, terms, ops }
}
async function planned(db, conv, h) {
  setMeta(db, 'reboot_resume:boot', String(OLD_BOOT))
  setMeta(db, 'collect_ok_at:herdr-core', '2026-11-28T01:00:40.000Z')
  setMeta(db, 'reboot_resume:pre_ok', JSON.stringify({ boot: BOOT, at: PRE_OK }))
  const r = await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now, resolvers: resolversFor(conv) })
  assert.equal(r.why, 'planned')
  return r.plan
}
const items = (db) => new Map(R.currentPlan(db).items.map((x) => [x.id, x]))
const fresh = () => { clearContextCache(); return openDb(':memory:') }

test('부팅당 1회: 처음 배포는 그 부팅을 건너뛰고, 부팅 뒤 첫 정상 수집 전에는 기다리며, 계획은 한 번만 세운다. off 면 아무것도 하지 않는다', async () => {
  const db = fresh(); const h = harness()
  row(db, { sid: id(1) })
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'armed')
  assert.equal(getMeta(db, 'reboot_resume:boot'), String(BOOT))
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'no_plan', '같은 부팅: 계획하지 않는다')
  setMeta(db, 'reboot_resume:boot', String(OLD_BOOT))
  setMeta(db, 'collect_ok_at:herdr-core', '2026-11-28T00:50:00.000Z')
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'waiting_collect')
  await planned(db, { [id(1)]: '/w' }, h)
  assert.notEqual((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now, resolvers: resolversFor({}) })).why, 'planned', '두 번째는 다시 계획하지 않는다')
  assert.equal(h.typed.length, 0, 'dry: 사람이 누르기 전에는 아무것도 넣지 않는다')
  setSettings(db, { reboot_resume: 'off' })
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'off')
  db.close()
})

test('묶음: 새 셸이 준비될 때까지(pid·셸·화면 두 번 같음) 기다렸다 한 번 넣고, 해석기가 같은 대화를 답하면 resumed', async () => {
  const db = fresh(); const h = harness({ terms: { 'ovis/t100': { readyAt: BOOT + 60000 + 6500 } } })
  const a = row(db, { ref: 'ovis/t100', sid: id(1) })
  const p = await planned(db, { [id(1)]: '/w/a' }, h)
  const r = R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'banner_all', boot: BOOT })
  assert.deepEqual([r.ok, r.queued, r.refused], [true, 1, []])
  await R._waitIdle()
  assert.deepEqual(h.typed, [['ovis/t100', `cd -- '/w/a' && claude --resume ${id(1)}`]], '셸 준비 전에는 보내지 않고, 준비 뒤 한 번만')
  const x = items(db).get(a)
  assert.deepEqual([x.state, x.result], ['ok', 'resumed'])
  assert.equal(getMeta(db, 'reboot_resume:state'), 'done')
  const last = JSON.parse(getMeta(db, 'reboot_resume:last'))
  assert.deepEqual(last.results.map((y) => [y.id, y.state, y.result]), [[a, 'ok', 'resumed']])
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM event WHERE field = 'autoResume'").get().n, 1)
  db.close()
})

test('거절 재시도: "waiting for its new shell"(unavailable)은 1·2…초 뒤 다시 보내 성공한다. 셸이 끝내 준비되지 않으면 보내지 않고 not_ready', async () => {
  const db = fresh(); const h = harness({ terms: { 'ovis/t1': { rejects: 2 }, 'ovis/t2': { readyAt: Infinity } } })
  const a = row(db, { ref: 'ovis/t1', sid: id(1) }); const b = row(db, { ref: 'ovis/t2', sid: id(2) })
  const p = await planned(db, { [id(1)]: '/w', [id(2)]: '/w' }, h)
  R.runBatch(db, [a, b], { boot_at: p.boot_at, boot: BOOT })
  await R._waitIdle()
  const m = items(db)
  assert.deepEqual([m.get(a).state, m.get(a).result, m.get(a).attempts], ['ok', 'resumed', 3])
  assert.deepEqual([m.get(b).state, m.get(b).fail], ['failed', 'not_ready'])
  assert.equal(h.typed.filter(([ref]) => ref === 'ovis/t2').length, 0)
  db.close()
})

test('버려진 입력: 보낸 뒤 화면이 빈 프롬프트 그대로고 명령 줄이 없으면 한 번만 다시 넣는다(retyped)', async () => {
  const db = fresh(); const h = harness({ terms: { 'ovis/t1': { drops: 1 } } })
  const a = row(db, { ref: 'ovis/t1', sid: id(1) })
  const p = await planned(db, { [id(1)]: '/w' }, h)
  R.runBatch(db, [a], { boot_at: p.boot_at, boot: BOOT }); await R._waitIdle()
  assert.equal(h.typed.length, 2)
  const x = items(db).get(a)
  assert.deepEqual([x.state, x.result, x.retyped], ['ok', 'retyped', true])
  db.close()
})

test('신뢰 확인: 대화 폴더가 홈이고 화면이 홈 폴더 확인일 때만 down → 커서 확인 → enter. 다른 폴더의 확인은 사람에게 넘긴다(trust_prompt)', async () => {
  const db = fresh(); const h = harness({ terms: { 'ovis/t1': { onType: 'trust' }, 'ovis/t2': { onType: 'trust' } } })
  const a = row(db, { ref: 'ovis/t1', sid: id(1) }); const b = row(db, { ref: 'ovis/t2', sid: id(2) })
  const p = await planned(db, { [id(1)]: HOME, [id(2)]: '/w/elsewhere' }, h)
  R.runBatch(db, [a, b], { boot_at: p.boot_at, boot: BOOT }); await R._waitIdle()
  assert.deepEqual(h.keys, [['ovis/t1', 'down'], ['ovis/t1', 'enter']])
  const m = items(db)
  assert.deepEqual([m.get(a).state, m.get(a).result], ['ok', 'resumed'])
  assert.deepEqual([m.get(b).state, m.get(b).fail], ['failed', 'trust_prompt'])
  assert.equal(R.currentPlan(db).trust_answered, 1)
  db.close()
})

test('화면 비교: 기준 화면 뒤에 사람이 명령을 쳤으면(in_use) 넣지 않는다. 포트가 닫히면 그 provider 칸만 port, 쥔 프로세스가 생기면 held', async () => {
  const db = fresh(); const h = harness({ closedPorts: [] })
  const a = row(db, { ref: 'ovis/t1', sid: id(1) }); const b = row(db, { ref: 'ovis/t2', sid: id(2) })
  const p = await planned(db, { [id(1)]: '/w', [id(2)]: '/w' }, h)
  await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now }); await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })
  assert.equal(items(db).get(a).screen0, PROMPT, '수집 두 번에 걸쳐 같은 화면이면 기준으로 삼는다')
  h.terms.get('ovis/t1').extra = '\nls\nfile-a file-b\nme@mac ~ %'
  const held = harness({}); Object.assign(h.ops, { holders: async (prov, sid) => (sid === id(2) ? 'held' : 'free') }); R._setOps(h.ops); void held
  R.runBatch(db, [a, b], { boot_at: p.boot_at, boot: BOOT }); await R._waitIdle()
  const m = items(db)
  assert.deepEqual([m.get(a).state, m.get(a).fail], ['failed', 'in_use'])
  assert.deepEqual([m.get(b).state, m.get(b).fail], ['failed', 'held'])
  assert.equal(h.typed.length, 0)
  db.close()
  const db2 = fresh(); const h2 = harness({ closedPorts: [10100] })
  const c = row(db2, { ref: 'ovis/t3', sid: id(3) })
  const p2 = await planned(db2, { [id(3)]: '/w' }, h2)
  R.runBatch(db2, [c], { boot_at: p2.boot_at, boot: BOOT }); await R._waitIdle()
  assert.deepEqual([items(db2).get(c).state, items(db2).get(c).fail], ['failed', 'port'])
  db2.close()
})

test('거절 규칙: 다른 부팅의 boot_at 은 stale_boot, 대상 아님·이미 열림은 not_target, 같은 대화의 짝은 duplicate', async () => {
  const db = fresh(); const h = harness()
  const a = row(db, { ref: 'ovis/t1', sid: id(1) }); const twin = row(db, { ref: 'ovis/t5', sid: id(1) })
  const c = row(db, { ref: 'ovis/t2', sid: id(2), pre: 'shell' })
  const p = await planned(db, { [id(1)]: '/w', [id(2)]: '/w' }, h)
  assert.deepEqual(R.runBatch(db, [a], { boot_at: '2026-11-01T00:00:00.000Z', boot: BOOT }), { ok: false, code: 'stale_boot', status: 409 })
  const r = R.runBatch(db, [a, twin, c, 999], { boot_at: p.boot_at, boot: BOOT })
  assert.deepEqual([r.queued, r.refused], [1, [{ id: twin, code: 'duplicate' }, { id: c, code: 'not_target' }, { id: 999, code: 'not_target' }]])
  await R._waitIdle()
  assert.deepEqual(R.runBatch(db, [a, twin], { boot_at: p.boot_at, boot: BOOT }).refused, [{ id: a, code: 'not_target' }, { id: twin, code: 'duplicate' }], '열린 뒤에도 짝은 열지 않는다')
  assert.equal(h.typed.length, 1, '같은 대화가 두 칸에 열리지 않는다')
  db.close()
})

test('재시작: 넣던 묶음(in_progress)이 있으면 이어 가지 않고 남은 칸을 중단됨(cancelled)으로 둔다', async () => {
  const db = fresh(); const h = harness()
  const a = row(db, { ref: 'ovis/t1', sid: id(1) })
  await planned(db, { [id(1)]: '/w' }, h)
  const plan = R.currentPlan(db); plan.items[0].state = 'queued'; setMeta(db, 'reboot_resume:plan', JSON.stringify(plan)); setMeta(db, 'reboot_resume:state', 'in_progress')
  harness()   // 새 프로세스
  await R.rebootResumePass(db, { boot: BOOT, now: BOOT + 70000 })
  const p = R.currentPlan(db)
  assert.deepEqual([p.items[0].state, p.interrupted, getMeta(db, 'reboot_resume:state')], ['cancelled', true, 'done'])
  assert.ok(a)
  db.close()
})

test('on 모드: 보는 사람이 있으면 20초 카운트다운 뒤 확정분(A)만 연다. 보는 사람이 없으면 시작하지 않고, 재시작하면 멈춘 채 복원한다', async () => {
  const db = fresh(); const h = harness()
  setSettings(db, { reboot_resume: 'on' })
  const a = row(db, { ref: 'ovis/t1', sid: id(1) }); const b = row(db, { ref: 'ovis/t2', sid: id(2), pre: 'error' })
  await planned(db, { [id(1)]: '/w', [id(2)]: '/w' }, h)
  R.setViewer(() => false)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'idle', '읽기 전용 관찰자만 있을 때(보는 사람 없음) 카운트다운 시작 0')
  R.setViewer(() => true)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'countdown')
  assert.equal(R.recoveryView(db, { boot: BOOT, now: h.clock.now }).countdown_s, 20)
  // 재시작 → 멈춘 채(paused) 복원, 저절로 실행하지 않는다
  harness(); R.setViewer(() => true)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now + 30000 })).why, 'paused')
  assert.equal(R.currentPlan(db).phase, 'paused')
  const p = R.currentPlan(db); p.phase = 'idle'; setMeta(db, 'reboot_resume:plan', JSON.stringify(p))
  const h2 = harness(); R.setViewer(() => true)
  await R.rebootResumePass(db, { boot: BOOT, now: h2.clock.now })               // 진행 중 처리(restored)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h2.clock.now })).why, 'countdown')
  const r = await R.rebootResumePass(db, { boot: BOOT, now: h2.clock.now + 21000 })
  assert.equal(r.why, 'auto')
  await R._waitIdle()
  assert.deepEqual(h2.typed.map(([ref]) => ref), ['ovis/t1'], '확인 필요(pre_error) 칸은 자동으로 열지 않는다')
  assert.equal(items(db).get(b).state, 'pending')
  assert.ok(a)
  // 무인 실행 키가 켜져 있으면 보는 사람이 없어도 돈다(별도 키)
  db.close()
})

test('무인 실행(reboot_resume_unattended=on)이면 보는 사람이 없어도 카운트다운을 시작한다', async () => {
  const db = fresh(); const h = harness()
  setSettings(db, { reboot_resume: 'on', reboot_resume_unattended: 'on' })
  row(db, { ref: 'ovis/t1', sid: id(1) })
  await planned(db, { [id(1)]: '/w' }, h)
  R.setViewer(() => false)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'countdown')
  db.close()
})

test('판정 9로 내려간 부팅은 on 이어도 카운트다운 없이 기다린다', async () => {
  const db = fresh(); const h = harness()
  setSettings(db, { reboot_resume: 'on' })
  row(db, { ref: 'ovis/t1', sid: id(1) })
  setMeta(db, 'reboot_resume:boot', String(OLD_BOOT)); setMeta(db, 'collect_ok_at:herdr-core', '2026-11-28T01:00:40.000Z')
  const r = await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now, resolvers: resolversFor({ [id(1)]: '/w' }) })   // pre_ok 없음
  assert.equal(r.plan.downgraded, true)
  R.setViewer(() => true)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'dry')
  db.close()
})

test('inUse: 시계가 든 프롬프트처럼 같은 줄만 바뀐 것은 쓰는 중이 아니다', () => {
  assert.equal(R.inUse('me ~ % ', 'me ~ % '), false)
  assert.equal(R.inUse('[10:00:01] %', '[10:00:09] %'), false)
  assert.equal(R.inUse('me ~ %', 'me ~ % git sta'), true)
  assert.equal(R.inUse('me ~ %', 'me ~ % ls\na b\nme ~ %'), true)
  assert.equal(R.inUse(null, 'anything'), false)
})

test('코어가 터미널을 다 되살리기 전(부팅 전부터 열린 칸이 부팅 뒤 아직 안 보임)에는 계획을 미루고, 첫 정상 수집에서 2분이 지나면 세운다', async () => {
  const db = fresh(); const h = harness()
  row(db, { ref: 'ovis/t1', sid: id(1) })
  db.prepare(`INSERT INTO session (runtime, runtime_ref, provider, status, first_seen, updated_at) VALUES ('herdr-core', 'ovis/t9', 'claude', 'idle', 'x', '2026-11-28T00:50:00.000Z')`).run()
  setMeta(db, 'reboot_resume:boot', String(OLD_BOOT)); setMeta(db, 'collect_ok_at:herdr-core', '2026-11-28T01:00:40.000Z')
  const r = resolversFor({ [id(1)]: '/w' })
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: Date.parse('2026-11-28T01:00:41Z'), resolvers: r })).why, 'waiting_restore')
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: Date.parse('2026-11-28T01:03:00Z'), resolvers: r })).why, 'planned')
  assert.ok(h)
  db.close()
})

// ── 검토 지적 회귀(2026-11-29) ──
test('판정 창(90초) 중에 합친 칸도 판정 뒤 이어서 넣는다 — queued 로 굳지 않고 대화 hold 도 풀린다', async () => {
  const db = fresh()
  const h = harness({ terms: { 'ovis/t501': { onType: 'trust' } } })
  const a = row(db, { ref: 'ovis/t501', sid: id(1) }); const b = row(db, { ref: 'ovis/t502', sid: id(2) })
  const p = await planned(db, { [id(1)]: '/w/a', [id(2)]: '/w/b' }, h)
  const released = []
  R.setHooks({ release: (sid) => released.push(sid) })
  const orig = h.ops.sleep
  let merged = null
  h.ops.sleep = async (ms) => { if (ms === 3000 && !merged && R.currentPlan(db).items.find((x) => x.id === a).state === 'resuming') merged = R.runBatch(db, [b], { boot_at: p.boot_at, origin: 'pick', boot: BOOT }); return orig(ms) }
  R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'pick', boot: BOOT })
  await R._waitIdle()
  assert.equal(merged?.queued, 1)
  const m = items(db)
  assert.deepEqual([m.get(a).state, m.get(a).fail], ['failed', 'trust_prompt'])
  assert.deepEqual([m.get(b).state, m.get(b).result], ['ok', 'resumed'])
  assert.deepEqual(h.typed.map(([ref]) => ref), ['ovis/t501', 'ovis/t502'])
  assert.ok(released.includes(id(2)), 'b 의 대화 hold 를 푼다')
  R.setHooks({ release: () => {} })
  db.close()
})

test('남은 것 멈추기 뒤 다른 칸을 고르면 새 칸은 넣고, 멈춘 칸은 되살리지 않는다', async () => {
  const db = fresh(); const h = harness({ terms: { 'ovis/t1': { readyAt: BOOT + 60000 + 5000 } } })
  const a = row(db, { ref: 'ovis/t1', sid: id(1) }); const b = row(db, { ref: 'ovis/t2', sid: id(2) })
  const p = await planned(db, { [id(1)]: '/w', [id(2)]: '/w' }, h)
  R.runBatch(db, [a], { boot_at: p.boot_at, boot: BOOT })
  await new Promise((r) => setImmediate(r))
  assert.equal(R.cancelRest(db).cancelled, 1)
  R.runBatch(db, [b], { boot_at: p.boot_at, origin: 'pick', boot: BOOT })
  await R._waitIdle()
  const m = items(db)
  assert.equal(m.get(a).state, 'cancelled')
  assert.equal(m.get(b).state, 'ok')
  assert.deepEqual(h.typed.map(([ref]) => ref), ['ovis/t2'])
  db.close()
})

test('모드 바꾸기: dry 로 계획한 부팅에서 on 으로 바꾸면 그 부팅은 자동으로 열지 않는다(카운트다운 없음, 누르면 연다)', async () => {
  const db = fresh(); const h = harness()
  const a = row(db, { sid: id(3) })
  const p = await planned(db, { [id(3)]: '/w/c' }, h)
  setSettings(db, { reboot_resume: 'on' }); R.modeChanged(db, { boot: BOOT })
  R.setViewer(() => true)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'dry')
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now + 21000 })).why, 'dry')
  await R._waitIdle()
  assert.equal(h.typed.length, 0)
  // 환경 변수로 on 이 된 채 다시 떠도(armBoot·modeChanged 없음) 계획 때 모드가 dry 면 자동으로 열지 않는다
  const p2 = R.currentPlan(db); delete p2.auto_blocked; setMeta(db, 'reboot_resume:plan', JSON.stringify(p2))
  harness(); R.setViewer(() => true)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'dry')
  assert.equal(R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'banner_all', boot: BOOT }).queued, 1, '사람이 누르는 길은 남는다')
  await R._waitIdle()
  db.close()
})

test('모드 바꾸기: on 카운트다운 중 off 로 껐다가 나중에 on 으로 켜도 곧바로 넣지 않는다', async () => {
  const db = fresh(); const h = harness()
  row(db, { sid: id(4) })
  setSettings(db, { reboot_resume: 'on' })
  await planned(db, { [id(4)]: '/w/d' }, h)
  R.setViewer(() => true)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'countdown')
  setSettings(db, { reboot_resume: 'off' }); R.modeChanged(db, { boot: BOOT })
  assert.equal(R.currentPlan(db).phase, 'paused', 'off 로 갈 때 카운트다운을 멈춘다')
  h.clock.now += 3600000
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'off')
  setSettings(db, { reboot_resume: 'on' }); R.modeChanged(db, { boot: BOOT })
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'dry')
  await R._waitIdle()
  assert.equal(h.typed.length, 0)
  db.close()
})

test('복원 대기: 아직 닿지 않는 코어의 칸(unreachable=1)도 기다린다. 꺼진 데스크(unreachable=2)는 기다리지 않는다', async () => {
  const db = fresh(); const h = harness()
  const a = row(db, { sid: id(5) }); const b = row(db, { sid: id(6) })
  db.prepare("UPDATE session SET updated_at = '2026-11-28T01:00:40.000Z' WHERE id = ?").run(a)
  db.prepare("UPDATE session SET updated_at = '2026-11-27T23:00:00.000Z', unreachable = 1 WHERE id = ?").run(b)
  setMeta(db, 'reboot_resume:boot', String(OLD_BOOT)); setMeta(db, 'collect_ok_at:herdr-core', '2026-11-28T01:00:40.000Z')
  setMeta(db, 'reboot_resume:pre_ok', JSON.stringify({ boot: BOOT, at: PRE_OK }))
  const r = resolversFor({ [id(5)]: '/w', [id(6)]: '/w' })
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: Date.parse('2026-11-28T01:00:41Z'), resolvers: r })).why, 'waiting_restore')
  db.prepare("UPDATE session SET updated_at = '2026-11-28T01:01:00.000Z', unreachable = 0 WHERE id = ?").run(b)
  const done = await R.rebootResumePass(db, { boot: BOOT, now: Date.parse('2026-11-28T01:01:01Z'), resolvers: r })
  assert.equal(done.why, 'planned')
  assert.deepEqual(done.plan.items.map((x) => x.id).sort(), [a, b].sort())
  const db2 = fresh(); harness()
  const c = row(db2, { sid: id(7) }); const d = row(db2, { sid: id(8) })
  db2.prepare("UPDATE session SET updated_at = '2026-11-28T01:00:40.000Z' WHERE id = ?").run(c)
  db2.prepare("UPDATE session SET updated_at = '2026-11-27T23:00:00.000Z', unreachable = 2 WHERE id = ?").run(d)
  setMeta(db2, 'reboot_resume:boot', String(OLD_BOOT)); setMeta(db2, 'collect_ok_at:herdr-core', '2026-11-28T01:00:40.000Z')
  assert.equal((await R.rebootResumePass(db2, { boot: BOOT, now: Date.parse('2026-11-28T01:00:41Z'), resolvers: r })).why, 'planned')
  db.close(); db2.close()
})

test('사람이 치던 칸: in_use 로 실패한 칸은 실패 다시 하기(retry)로 넣지 않고, 칸마다 고르기로 다시 넣어도 프롬프트 뒤 치던 글이 있으면 넣지 않는다', async () => {
  const db = fresh(); const h = harness()
  const a = row(db, { ref: 'ovis/t1', sid: id(1) })
  const p = await planned(db, { [id(1)]: '/w' }, h)
  await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now }); await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })
  assert.equal(items(db).get(a).prompt0, PROMPT)
  h.terms.get('ovis/t1').extra = ' make deploy'
  R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'banner_all', boot: BOOT }); await R._waitIdle()
  assert.deepEqual([items(db).get(a).state, items(db).get(a).fail], ['failed', 'in_use'])
  assert.deepEqual(R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'retry', boot: BOOT }).refused, [{ id: a, code: 'needs_check' }])
  R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'pick', boot: BOOT }); await R._waitIdle()
  assert.deepEqual([items(db).get(a).state, items(db).get(a).fail], ['failed', 'in_use'], '기준 화면을 새로 잡아도 치던 글 뒤에 명령을 붙이지 않는다')
  assert.equal(h.typed.length, 0)
  h.terms.get('ovis/t1').extra = ''
  R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'pick', boot: BOOT }); await R._waitIdle()
  assert.equal(items(db).get(a).state, 'ok', '사람이 지우고 다시 고르면 연다')
  db.close()
})

test('넣은 적 있는 칸(timeout)을 실패 다시 하기로 넣으면 우리 때문에 바뀐 화면을 새 기준으로 삼는다', async () => {
  const db = fresh(); const h = harness()
  const a = row(db, { ref: 'ovis/t1', sid: id(1) })
  const p = await planned(db, { [id(1)]: '/w' }, h)
  await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now }); await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })
  // 첫 시도: 명령이 셸에 찍히고 실행됐지만 에이전트가 뜨지 않았다(timeout)
  const t = h.terms.get('ovis/t1')
  const type0 = h.ops.type
  h.ops.type = async (ref, text) => { h.typed.push([ref, text]); t.extra = `\n${PROMPT} ${text}\nerror: proxy\n${PROMPT}`; t.mode = 'shell' }
  R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'banner_all', boot: BOOT }); await R._waitIdle()
  assert.deepEqual([items(db).get(a).state, items(db).get(a).fail], ['failed', 'timeout'])
  h.ops.type = type0
  R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'retry', boot: BOOT }); await R._waitIdle()
  assert.equal(items(db).get(a).state, 'ok')
  db.close()
})

test('계획 뒤 사람이 그 칸에서 에이전트를 돌리고 셸로 돌아왔으면 대상 밖(used_after_plan) — 모두 열기도 넣지 않는다', async () => {
  const db = fresh(); const h = harness()
  const a = row(db, { ref: 'ovis/t1', sid: id(1) })
  const p = await planned(db, { [id(1)]: '/w' }, h)
  const later = (min, before, after) => db.prepare("INSERT INTO event (session_id, at, field, before, after) VALUES (?, ?, 'lastStatus', ?, ?)").run(a, new Date(Date.parse(p.detected_at) + min * 60000).toISOString(), before, after)
  later(60, '"shell"', '"working"'); later(90, '"working"', '"shell"')
  assert.deepEqual(R.runBatch(db, [a], { boot_at: p.boot_at, origin: 'banner_all', boot: BOOT }).refused, [{ id: a, code: 'not_target' }])
  await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })
  assert.deepEqual([items(db).get(a).class, items(db).get(a).reason], ['C', 'used_after_plan'])
  assert.equal(h.typed.length, 0)
  db.close()
})

test('읽기 전용 보드(WHOSUP_READONLY=1)는 무인 실행이 켜져 있어도 어떤 칸에도 넣지 않는다', async (t) => {
  const db = fresh(); const h = harness()
  setSettings(db, { reboot_resume: 'on', reboot_resume_unattended: 'on' })
  const a = row(db, { ref: 'ovis/t1', sid: id(1) })
  const p = await planned(db, { [id(1)]: '/w' }, h)
  process.env.WHOSUP_READONLY = '1'
  t.after(() => { delete process.env.WHOSUP_READONLY })
  R.setViewer(() => false)
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now })).why, 'read_only')
  assert.equal((await R.rebootResumePass(db, { boot: BOOT, now: h.clock.now + 30000 })).why, 'read_only')
  assert.equal(R.runBatch(db, [a], { boot_at: p.boot_at, boot: BOOT }).code, 'read_only')
  assert.equal(R.runNow(db, { boot_at: p.boot_at, boot: BOOT }).code, 'read_only')
  await R._waitIdle()
  assert.equal(h.typed.length, 0)
  delete process.env.WHOSUP_READONLY
  db.close()
})

test('보낸 뒤 화면 읽기가 실패하면 다시 넣지 않는다(이중 주입 없음)', async () => {
  const db = fresh(); const h = harness()
  const a = row(db, { ref: 'ovis/t1', sid: id(1) })
  const p = await planned(db, { [id(1)]: '/w' }, h)
  const screen0 = h.ops.screen
  let failNext = false
  h.ops.screen = async (ref) => { if (failNext) { failNext = false; throw new Error('read failed') } return screen0(ref) }
  const type0 = h.ops.type
  h.ops.type = async (ref, text) => { await type0(ref, text); failNext = true }
  R.runBatch(db, [a], { boot_at: p.boot_at, boot: BOOT }); await R._waitIdle()
  assert.equal(h.typed.length, 1)
  assert.equal(items(db).get(a).state, 'ok')
  db.close()
})

test('포트를 기다리는 동안은 waiting_port(셸 준비 대기와 따로 보인다)', async () => {
  const db = fresh(); const h = harness({ closedPorts: [3456] })
  const a = row(db, { ref: 'ovis/t1', sid: id(1) })
  const p = await planned(db, { [id(1)]: '/w' }, h)
  const seen = new Set()
  const sleep0 = h.ops.sleep
  h.ops.sleep = async (ms) => { seen.add(items(db).get(a).state); return sleep0(ms) }
  R.runBatch(db, [a], { boot_at: p.boot_at, boot: BOOT }); await R._waitIdle()
  assert.ok(seen.has('waiting_port'))
  assert.ok(!seen.has('waiting_shell'))
  assert.deepEqual([items(db).get(a).state, items(db).get(a).fail], ['failed', 'port'])
  db.close()
})
