// 재부팅 복구: 부팅 뒤 "재부팅 직전에 에이전트가 떠 있었는데 지금은 셸만 남은 칸"을 골라, 그 대화를 이어 여는 명령을 한 번만 넣는다.
//
//   planRebootResume  판정(입력을 받아 표를 낸다 — 아무것도 넣지 않는다). class A 확정 · B 확인 필요 · C 대상 아님.
//   rebootResumePass  수집마다 부른다. 부팅당 한 번 계획을 세워 meta 에 두고, on 모드면 보는 사람이 있을 때 카운트다운 뒤 확정분을 연다.
//   runBatch          고른 칸을 차례로 연다(새 셸 대기 → 화면 비교 → 한 번 넣기). 판정은 마지막 주입 뒤 90초 창에서 모아서 본다.
//
// 모드(설정 reboot_resume): off = 아무것도 하지 않는다 · dry(기본) = 띠만 띄우고 사람이 누를 때만 연다 · on = 보는 사람이 있을 때만 20초 카운트다운
// (보는 사람이 없어도 돌리려면 reboot_resume_unattended=on). 실측 근거는 env-lab/30-analysis/agent-desk/reboot-resume/PLAN.md·MULTI-CLI.md.
//
// meta 열쇠: reboot_resume:boot(계획을 세운·건너뛰기로 한 부팅 ms) · reboot_resume:pre_ok({boot, at} 부팅 전 마지막 정상 수집)
//            reboot_resume:plan(표와 칸마다의 진행) · reboot_resume:state(planned | in_progress | done) · reboot_resume:last(마지막 묶음 결과)
// 실행 중 상태(대기열·타이머)는 이 프로세스 안에만 있다. 후즈업이 다시 뜨면(KeepAlive) 넣던 묶음은 이어 가지 않고 남은 칸을 '중단됨'으로 둔다.
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { setTimeout as sleepMs } from 'node:timers/promises'
import { getMeta, setMeta } from '../db.mjs'
import { getSettings } from '../settings.mjs'
import { osNotify } from '../notify.mjs'
import { readonly } from './request-policy.mjs'
import * as core from '../runtime/core.mjs'
import { ID_RE, RESOLVERS, bootAtMs } from '../runtime/sessions.mjs'
import { isTrustScreen, lastPrompt, resumeCommand, resumeTarget, autoResumeOn, freshCommand } from './context.mjs'

const K = { boot: 'reboot_resume:boot', preOk: 'reboot_resume:pre_ok', plan: 'reboot_resume:plan', state: 'reboot_resume:state', last: 'reboot_resume:last' }
export const META_KEYS = K
const readJson = (db, key) => { try { return JSON.parse(getMeta(db, key) || 'null') } catch { return null } }
const writeJson = (db, key, v) => setMeta(db, key, JSON.stringify(v))
const iso = (ms) => new Date(ms).toISOString()
const LIVE_STATES = ['queued', 'waiting_port', 'waiting_shell', 'resuming']
// 이 실패는 사람이 그 칸을 보고 정해야 한다 — '실패 N개 다시'(origin retry)로 한꺼번에 다시 넣지 않는다(고르기에서 칸마다).
export const NEEDS_CHECK = ['in_use', 'trust_prompt', 'other_conversation']
export const PORTS = { claude: [3456, 10100], omo: [10201] }
// 시간 한도(시험이 줄인다). shellMs = 새 셸을 기다리는 한도(실측 6~7초 + 여유) · retryMaxMs = 거절된 입력을 다시 보내는 간격의 최대(1·2·4…60초)
// sendWindowMs = 거절 재시도를 이어 가는 전체 시간 · verdictMs = 마지막 주입 뒤 판정 창(90초) · portMs = 프록시 포트를 기다리는 한도(5분)
// echoMs = 보낸 뒤 화면에 명령 줄이 보이기를 기다리는 시간(3초, 안 보이고 빈 프롬프트 그대로면 버려진 것으로 보고 한 번만 다시 넣는다)
export const TIMING = { shellMs: 120000, stepMs: 500, retryMaxMs: 60000, sendWindowMs: 300000, verdictMs: 90000, pollMs: 3000, portMs: 300000, echoMs: 3000, countdownMs: 20000, viewerMs: 15000 }
export const _setTiming = (o) => Object.assign(TIMING, o)

// ── 부팅 전 마지막 정상 수집 ──
// 첫 수집이 meta collect_ok_at:herdr-core 를 덮어쓰므로 보드가 뜰 때(첫 수집 전에) 읽어 둔다. 그 값이 이번 부팅보다 앞일 때만 적는다 —
// 같은 부팅 안에서 후즈업만 다시 뜬 경우에는 이미 부팅 뒤 값이라 건드리지 않는다.
export function capturePreBoot(db, boot = bootAtMs()) {
  if (boot == null) return null
  const at = getMeta(db, 'collect_ok_at:herdr-core') || getMeta(db, 'collect_ok_at')
  if (at && Date.parse(at) < boot) { writeJson(db, K.preOk, { boot, at }); return at }
  return null
}
// 이 부팅은 돌지 않는다고 적는다(처음 배포할 때·모드를 바꿀 때). 이미 이 부팅의 계획이 있으면 그대로 둔다.
export function armBoot(db, boot = bootAtMs()) {
  if (boot == null) return
  if (Number(getMeta(db, K.boot)) === boot) return
  setMeta(db, K.boot, String(boot))
}
// 설정에서 모드(reboot_resume·reboot_resume_unattended)를 바꿨다: 이 부팅은 자동으로 돌지 않는다. 계획이 아직 없으면 이 부팅을 건너뛰고(armBoot),
// 이미 이 부팅의 계획이 있으면 자동 실행을 막고(auto_blocked) 카운트다운을 멈춘다 — 사람이 누르는 길만 남는다.
export function modeChanged(db, { boot = bootAtMs(), now = Date.now() } = {}) {
  if (boot == null) return
  armBoot(db, boot)
  const plan = readJson(db, K.plan)
  if (!plan || Date.parse(plan.boot_at) !== boot) return
  plan.auto_blocked = plan.auto_blocked || iso(now)
  if (plan.phase === 'countdown') { plan.phase = 'paused'; plan.auto_at = null }
  save(db, plan)
}

// ── 판정 ────────────────────────────────────────────────────────────
const statusOf = (v) => { try { return JSON.parse(v) } catch { return null } }
const tnum = (ref) => Number(String(ref).split('/').pop().replace(/\D/g, '')) || 0
const fieldsOf = (row) => { try { return JSON.parse(row.fields_json || '{}') } catch { return {} } }
const PRE_TARGET = new Set(['running', 'idle', 'error'])
// 해석기가 대화 id 를 확인한 근거(판의 '출처' 표시): claude pid 기록 · omo holder · grok active_sessions · agy 가 연 presence lock · codex SessionStart 훅 기록
const SID_SOURCE = { claude: 'pid', omo: 'holder', grok: 'active', agy: 'lock', codex: 'hook' }
const DAY = 86400000
// 남은 omo holder 로 그 칸의 재부팅 전 id 를 추정한다: 그 칸이 셸에서 에이전트로 바뀐 때(이벤트)와 holder 의 프로세스 시작 시각이 15초 안이고
// 폴더가 같은 것. 하나로 정해질 때만 쓴다(그래도 추정이라 확인 필요).
function holderGuess(db, row, bootIso, resolvers) {
  const leftovers = resolvers.omo.leftovers ? resolvers.omo.leftovers({ cwd: row.cwd || null }) : []
  if (!leftovers.length) return null
  const ev = db.prepare("SELECT at FROM event WHERE session_id = ? AND field = 'lastStatus' AND at < ? AND (before IS NULL OR before = '\"shell\"' OR before = 'null') AND after != '\"shell\"' ORDER BY at DESC, id DESC LIMIT 1").get(row.id, bootIso)
  const near = ev ? leftovers.filter((h) => Math.abs(h.processStartedAtMs - Date.parse(ev.at)) <= 15000) : []
  const pick = near.length ? near : leftovers.length === 1 ? leftovers : []
  return new Set(pick.map((h) => h.id)).size === 1 ? pick[0].id : null
}

// 부팅 뒤 이벤트로 "누가 이 칸에서 에이전트를 돌렸다"를 본다: 에이전트 상태(running·idle·error, 런타임 글자 working·blocked·done 포함)가 보였거나
// 셸도 에이전트도 아닌 상태(unknown)가 UNKNOWN_USED_MS 넘게 이어졌을 때. 부팅 직후 수집 초기의 셸→unknown→셸 깜빡임(S0 실측 0.3~0.5초)은 아니다.
const AGENT_STATES = new Set(['running', 'idle', 'error', 'working', 'blocked', 'done'])
const UNKNOWN_USED_MS = 30000
function usedAfterBoot(events, now) {
  for (let i = 0; i < events.length; i++) {
    const st = statusOf(events[i].after)
    if (AGENT_STATES.has(st)) return true
    if (st === 'shell') continue
    const until = i + 1 < events.length ? Date.parse(events[i + 1].at) : now
    if (!(until - Date.parse(events[i].at) < UNKNOWN_USED_MS)) return true
  }
  return false
}

// db 에서 읽고 해석기에 묻기만 한다(아무것도 쓰지 않는다). 돌려주는 것: { boot_at, detected_at, pre_boot_ok_at, downgraded, items[] }
export async function planRebootResume(db, /** @type {{ bootAt: number, now?: number, cfg?: any, preBootCollectOkAt?: string | null, resolvers?: any, liveSids?: Set<string> }} */ { bootAt, now = Date.now(), cfg = getSettings(db), preBootCollectOkAt = null, resolvers = RESOLVERS, liveSids = null }) {
  const bootIso = iso(bootAt)
  const rows = db.prepare("SELECT * FROM session WHERE runtime = 'herdr-core' AND archived = 0 AND unreachable = 0 AND status = 'shell' AND (provider IS NOT NULL OR provider_session IS NOT NULL) ORDER BY id").all()
  // 다른 칸에서 지금 그 대화가 돌고 있다: 지금 수집되는 행(unreachable 0)만 센다. 연결이 끊긴 옛 행(unreachable 2·다른 런타임)은 마지막 상태가 남아 있을 뿐이다
  // — 실제 프로세스가 쥐고 있는지는 아래 liveHolders(pid 기록·시작 시각)가 본다.
  const alive = liveSids || new Set(db.prepare("SELECT provider_session FROM session WHERE archived = 0 AND unreachable = 0 AND status IN ('working','blocked','done','idle') AND provider_session IS NOT NULL").all().map((r) => r.provider_session))
  const preQ = db.prepare("SELECT at, after FROM event WHERE session_id = ? AND field = 'lastStatus' AND at < ? ORDER BY at DESC, id DESC LIMIT 1")
  const postQ = db.prepare("SELECT at, after FROM event WHERE session_id = ? AND field = 'lastStatus' AND at >= ? ORDER BY at, id")
  const preOkMs = preBootCollectOkAt ? Date.parse(preBootCollectOkAt) : null
  const items = []
  for (const row of rows) {
    const pre = preQ.get(row.id, bootIso)
    if (!pre) continue                                   // 부팅 전 기록이 없다(부팅 뒤에 생긴 칸)
    const preStatus = statusOf(pre.after)
    // 부팅 뒤 누가 이 칸에서 에이전트를 돌렸다: 재부팅 복구의 일이 아니다.
    if (usedAfterBoot(postQ.all(row.id, bootIso), now)) continue
    const f = fieldsOf(row)
    const provider = row.provider || null
    const it = { id: row.id, ref: row.runtime_ref, pane: row.runtime_ref.split('/').pop(), desk: core.deskOf(row), desk_label: core.deskLabelOf(row), label: row.pane_label || row.title || row.project,
      provider, sid: null, sid_source: null, class: 'C', reason: null, reasons: [], dup_of: null, pre_status: preStatus, pre_at: pre.at, conv_cwd: null, conv_last_prompt: null, conv_last_at: null,
      cmd: null, incarnation: f.incarnation ?? null, cli_version: f.cliVersion ?? null, state: 'pending', result: null, fail: null, attempts: 0, batch: null, manual: false, kept: false }
    items.push(it)
    const C = (reason) => { it.class = 'C'; it.reason = reason; it.reasons = [reason] }
    if (!PRE_TARGET.has(preStatus)) { C(preStatus === 'shell' ? 'shell_before_boot' : 'unknown_before_boot'); continue }
    const r = resolvers[provider]
    if (!r) { C('out_of_scope'); continue }
    const reasons = []
    // 대화 id 와 그 출처: 해석기가 부팅 전 마지막 정상 수집 무렵에 직접 확인한 값(pid/holder)이 아니면 확인 필요다.
    let sid = ID_RE[provider].test(row.provider_session || '') ? row.provider_session : null
    let source = null
    if (sid) {
      const fresh = f.sidSeen === sid && f.sidSeenAt && preOkMs != null && Date.parse(f.sidSeenAt) >= preOkMs - 60000
      // 직전에 해석기가 확인한 값이 아니면(예전 값 이어 쓰기·codex 실행 인자의 resume id 등) 근거를 내세우지 않고 '예전 값'으로 둔다.
      source = fresh ? (SID_SOURCE[provider] || 'pid') : 'seen'
      if (!fresh) reasons.push('stale_sid')
    } else if (provider === 'claude') {
      const t = resumeTarget({ ...row, provider_session: null }, { exclude: alive, cmd: 'claude' })
      if (t?.from === 'folder') { sid = t.sid; source = 'folder'; reasons.push('folder_guess') }
    } else if (provider === 'omo') {
      const g = holderGuess(db, row, bootIso, resolvers)
      if (g) { sid = g; source = 'holder'; reasons.push('holder_guess') }
    } else if (provider === 'codex') {
      // 칸 기록(훅)으로 확정하지 못한 codex 칸(공용 데몬 모드·훅 없음): 그 폴더의 codex 대화가 하나뿐일 때만 그것으로 추정한다(확인 필요).
      const why = f.sidWhy === 'daemon' ? 'codex_daemon' : 'codex_no_record'
      const ids = r.folderSessions ? r.folderSessions(row.cwd || null, { before: bootAt + 1000, since: now - 30 * DAY }) : null
      const cands = (ids || []).filter((x) => !alive.has(x))
      if (cands.length === 1) { sid = cands[0]; source = 'folder'; reasons.push(why, 'folder_guess') } else { it.sid = null; C(why); continue }
    }
    it.sid = sid; it.sid_source = source
    if (!sid) { C('no_conversation'); continue }
    // 대화 기록: 있고, 대화 줄이 있고, 마지막 수정이 부팅 전이고 30일 안.
    const info = r.convInfo ? r.convInfo(sid) : null
    if (!r.exists(sid) || !info?.hasConversation || info.mtime >= bootAt + 1000 || now - info.mtime > 30 * DAY) { C('no_conversation'); continue }
    it.conv_cwd = r.convCwd(sid) || (r.paneCwd && row.cwd ? row.cwd : null)   // agy: 대화 기록에 폴더가 없으면 그때 칸의 폴더
    if (!it.conv_cwd) { C('no_conversation'); continue }
    const lp = r.lastPrompt ? r.lastPrompt(sid) : provider === 'claude' ? lastPrompt(sid, now) : null
    it.conv_last_prompt = lp?.text ?? null
    it.conv_last_at = lp?.at ?? new Date(info.mtime).toISOString()
    it.cmd = resumeCommand(cfg, provider, sid, it.conv_cwd)
    if (!it.cmd) { C('no_conversation'); continue }
    // 이미 살아 있는 대화(다른 칸·다른 프로그램이 쥐고 있다)는 열지 않는다. 쥔 쪽을 알 수 없으면(기록을 읽지 못함) 열지 않는다.
    const held = await r.liveHolders(sid)
    if (alive.has(sid) || held === 'held') { C('alive'); continue }
    if (held !== 'free') { C('holder_unknown'); continue }
    if (preStatus === 'error') reasons.push('pre_error')
    if (!autoResumeOn(cfg, provider)) reasons.push(provider === 'omo' ? 'omo_gated' : 'auto_off')
    it.reasons = reasons
    it.class = reasons.length ? 'B' : 'A'
    it.reason = reasons[0] || null
  }
  // 같은 대화를 가리키는 칸이 여럿이면 하나만 연다: 칸 기록(pid/holder 로 확인한 값)이 폴더 추정보다 먼저, 그다음 터미널 번호가 작은 칸.
  const rank = (x) => (x.sid_source === 'folder' || x.reasons.includes('holder_guess') ? 1 : 0) * 1e9 + tnum(x.ref)
  const bySid = new Map()
  for (const x of items) if (x.class !== 'C' && x.sid) { if (!bySid.has(x.sid)) bySid.set(x.sid, []); bySid.get(x.sid).push(x) }
  for (const group of bySid.values()) {
    if (group.length < 2) continue
    group.sort((a, b) => rank(a) - rank(b))
    for (const x of group.slice(1)) { x.class = 'B'; x.dup_of = group[0].id; if (!x.reasons.includes('duplicate')) x.reasons.unshift('duplicate'); x.reason = 'duplicate' }
  }
  // 판정 9: 부팅 전 마지막 정상 수집이 부팅 시각보다 2분 넘게 앞서거나 모른다 — 수집 공백 동안 사람이 끝낸 세션을 놓쳤을 수 있다.
  // (명세의 '마지막 상태 이벤트보다'는 쓸 수 없다: 이벤트와 collect_ok_at 은 같은 수집에서 함께 적혀 늘 이벤트 ≤ 정상 수집이다.)
  const downgraded = preOkMs == null || bootAt - preOkMs > 120000
  return { boot_at: bootIso, detected_at: iso(now), pre_boot_ok_at: preBootCollectOkAt || null, downgraded, items }
}

// ── 실행 수단(운영: herdr-core 런타임) ─────────────────────────────
const portOpen = (port, timeoutMs = 1000) => new Promise((resolve) => {
  const sock = createConnection({ host: '127.0.0.1', port })
  const done = (ok) => { sock.destroy(); resolve(ok) }
  sock.setTimeout(timeoutMs, () => done(false)); sock.once('connect', () => done(true)); sock.once('error', () => done(false))
})
export function coreOps() {
  return {
    // 지금 그 터미널(terminal.get)과, 해석기가 그 순간 답한 대화 id({ sid, direct })
    look: async (ref) => { const r = await core.popupTerminal(ref); return { t: r.t, sid: r.sid, direct: Boolean(r.session?.sidDirect), shell: core.isShell(r.t) } },
    screen: (ref) => core.readScreen(ref, 30),
    // 이어서 열기와 같은 길(그 앱의 서버 또는 코어 소켓). 넣기 직전에 런타임이 다시 같은 터미널이고 셸인지 본다.
    type: (ref, text, incarnation) => core.focus(ref, { run: text, raise: false, incarnation }),
    keys: (ref, key) => core.popupCall(ref, 'terminal.keys', { keys: [key] }, { timeoutMs: 3000 }),
    portOpen,
    holders: (provider, sid) => (RESOLVERS[provider] ? RESOLVERS[provider].liveHolders(sid) : Promise.resolve('unknown')),
    sleep: (ms) => sleepMs(ms),
    now: () => Date.now(),
    home: homedir(),
  }
}

// ── 관리자: 계획·묶음·카운트다운 ───────────────────────────────────
// 같은 프로세스 안에서 하나. hooks = { hold(sid, id), release(sid), heldByOther(sid, id), changed() } — 보드 서버의 이어서 열기 잡아 두기와 같은 표를 쓴다.
/** @type {{ hold: (sid: string, id: number) => void, release: (sid: string) => void, heldByOther: (sid: string, id: number) => boolean, changed: () => void }} */
let hooks = { hold: () => {}, release: () => {}, heldByOther: () => false, changed: () => {} }
export const setHooks = (h) => { hooks = { ...hooks, ...h } }
let ops = null
const opsNow = () => (ops ||= coreOps())
export const _setOps = (o) => { ops = o }
let worker = null          // 돌고 있는 묶음(약속)
let queue = []             // 넣을 차례인 칸 id
let stopRest = false
/** @type {() => boolean} */
let viewer = () => false
export const setViewer = (fn) => { viewer = fn }
export const viewerPresent = () => Boolean(viewer())
let restored = false       // 이 프로세스에서 이 부팅의 계획을 한 번 읽어 정리했는가(중단된 묶음 처리)
export const _waitIdle = async () => { while (worker) await worker }
export const _reset = () => { worker = null; queue = []; stopRest = false; restored = false; ops = null; viewer = () => false }

export const currentPlan = (db) => readJson(db, K.plan)
const save = (db, plan) => { writeJson(db, K.plan, plan); hooks.changed() }
const findItem = (plan, id) => plan?.items?.find((x) => x.id === id) || null
const twinOf = (plan, x) => plan.items.filter((y) => y !== x && y.sid && y.sid === x.sid && y.class !== 'C')

// 보드에 싣는 요약(GET /api/board 의 recovery). 계획이 없거나 이번 부팅 것이 아니면 null.
export function recoveryView(db, { boot = bootAtMs(), now = Date.now() } = {}) {
  const plan = readJson(db, K.plan)
  if (!plan || boot == null || Date.parse(plan.boot_at) !== boot) return null
  const cfg = getSettings(db)
  return { mode: cfg.reboot_resume, unattended: cfg.reboot_resume_unattended === 'on', boot_at: plan.boot_at, detected_at: plan.detected_at, pre_boot_ok_at: plan.pre_boot_ok_at,
    state: getMeta(db, K.state) || 'planned', phase: plan.phase || 'idle', downgraded: Boolean(plan.downgraded), auto_at: plan.auto_at || null,
    countdown_s: plan.phase === 'countdown' && plan.auto_at ? Math.max(0, Math.ceil((Date.parse(plan.auto_at) - now) / 1000)) : null,
    interrupted: Boolean(plan.interrupted), batch: plan.batch || null, dismissed: Boolean(plan.dismissed), trust_answered: plan.trust_answered || 0,
    auto_ran_at: plan.auto_ran_at || null, items: plan.items }
}

// 수집마다 부른다(bin/whosup.mjs). 실패해도 보드는 돈다 — 부르는 쪽이 try/catch 로 감싼다.
export async function rebootResumePass(db, { boot = bootAtMs(), now = Date.now(), resolvers = RESOLVERS } = {}) {
  // 읽기 전용 보드는 어떤 칸에도 넣지 않는다(무인 실행 키가 켜져 있어도). 계획도 세우지 않는다 — meta 를 쓰지 않게.
  if (readonly()) return { ran: false, why: 'read_only' }
  const cfg = getSettings(db)
  if (cfg.reboot_resume === 'off' || boot == null) return { ran: false, why: 'off' }
  const armed = getMeta(db, K.boot)
  // 처음 배포: 이 부팅은 돌지 않는다.
  if (armed == null) { setMeta(db, K.boot, String(boot)); return { ran: false, why: 'armed' } }
  if (Number(armed) === boot) return tickPlan(db, cfg, boot, now)
  // 새 부팅: 부팅 뒤 herdr-core 수집이 한 번 성공한 다음에 계획을 세운다(그 전에는 셸로 바뀐 칸이 아직 판에 없다).
  const okAt = getMeta(db, 'collect_ok_at:herdr-core')
  if (!okAt || Date.parse(okAt) < boot) return { ran: false, why: 'waiting_collect' }
  // 코어가 터미널을 다 되살리기 전에 계획하면 그 칸들이 빠진 채 굳는다(계획은 부팅당 한 번). 부팅 전부터 있던 열린 칸이 모두 부팅 뒤
  // 수집에서 한 번씩 보였을 때 세운다 — 다만 부팅 뒤 첫 정상 수집에서 2분이 지나면 기다리지 않는다.
  const firstKey = `reboot_resume:first_ok`
  let first = readJson(db, firstKey)
  if (!first || !sameBootMs(first.boot, boot)) { first = { boot, at: okAt }; writeJson(db, firstKey, first) }
  // 조회 실패(unreachable=1 — 아직 닿지 않는 코어의 칸)도 아직 안 보인 칸으로 센다. 꺼진 데스크(2)는 기다리지 않는다.
  const unseen = db.prepare("SELECT COUNT(*) AS n FROM session WHERE runtime = 'herdr-core' AND archived = 0 AND unreachable != 2 AND updated_at < ?").get(iso(boot)).n
  if (unseen > 0 && now - Date.parse(first.at) < 120000) return { ran: false, why: 'waiting_restore' }
  const pre = readJson(db, K.preOk)
  const plan = await planRebootResume(db, { bootAt: boot, now, cfg, preBootCollectOkAt: pre && sameBootMs(pre.boot, boot) ? pre.at : null, resolvers })
  plan.phase = 'idle'
  plan.mode_at_plan = cfg.reboot_resume   // 자동 실행은 계획을 세운 그때 on 이었을 때만(뒤에 on 으로 바꾼 부팅은 사람이 누를 때만)
  setMeta(db, K.boot, String(boot))
  setMeta(db, K.state, 'planned')
  save(db, plan)
  restored = true
  return { ran: true, why: 'planned', plan }
}
// 기준 화면: 넣기 직전 화면과 비교해 사람이 그 셸을 쓰기 시작했는지 본다. 막 되살아난 셸은 프롬프트를 그리는 중일 수 있어서, 수집 두 번에 걸쳐
// 같은 화면일 때만 기준으로 삼는다(시계가 든 프롬프트처럼 늘 바뀌는 화면이면 기준 없이 둔다 — 비교하지 않는다). 계획 뒤 10분까지만 읽는다.
async function captureBaselines(db, plan, now) {
  if (now - Date.parse(plan.detected_at) > 600000 || worker) return
  const todo = plan.items.filter((x) => x.class !== 'C' && x.state === 'pending' && x.screen0 == null && !x.screen_fixed)
  if (!todo.length) return
  let touched = false
  for (const x of todo) {
    let sc = null
    try { sc = norm(await opsNow().screen(x.ref)) } catch { continue }
    if (!sc) continue
    if (x.screen_cand === sc) { x.screen0 = sc; x.prompt0 = lastLine(sc); x.screen_fixed = true; delete x.screen_cand } else x.screen_cand = sc
    touched = true
  }
  if (touched) { const cur = readJson(db, K.plan); if (cur && cur.boot_at === plan.boot_at && !worker) { for (const x of todo) { const y = findItem(cur, x.id); if (y && y.state === 'pending') Object.assign(y, { screen0: x.screen0 ?? null, prompt0: x.prompt0 ?? null, screen_cand: x.screen_cand, screen_fixed: x.screen_fixed }) } writeJson(db, K.plan, cur) } }
}
// 사람이 그 셸을 쓰기 시작했다고 볼 화면 변화: 줄이 둘 넘게 늘었다(명령을 쳐서 출력과 새 프롬프트가 생겼다) 또는 프롬프트 줄 뒤에 글을 치고 있다.
// 시계가 든 프롬프트처럼 같은 줄이 바뀌기만 한 것은 쓰는 중으로 보지 않는다.
export function inUse(base, now) {
  if (!base) return false
  const a = base.split('\n'), b = now.split('\n')
  if (b.length - a.length >= 2) return true
  const pa = a[a.length - 1] || '', pb = b[b.length - 1] || ''
  return pb.length > pa.length && pb.startsWith(pa) && pb.slice(pa.length).trim().length > 0
}
// 기준 화면과 상관없이: 처음 본 빈 프롬프트 줄(prompt0) 뒤에 지금 글을 치고 있다. 다시 하기·고르기로 기준 화면을 새로 잡을 때도 이것은 늘 본다.
export function typingAt(prompt0, now) {
  if (!prompt0) return false
  const pb = lastLine(now)
  return pb.length > prompt0.length && pb.startsWith(prompt0) && pb.slice(prompt0.length).trim().length > 0
}
// 계획 뒤(첫 주입 전) 그 칸에서 에이전트가 돈 적이 있다 = 사람이 그 칸을 썼다(끝내고 셸로 돌아왔어도). 재개하지 않는다.
// 우리가 넣은 뒤의 상태 변화는 우리 것이라 세지 않는다(first_sent_at 앞까지만 본다).
function usedAfterPlan(db, plan, x) {
  return Boolean(db.prepare("SELECT 1 FROM event WHERE session_id = ? AND field = 'lastStatus' AND at >= ? AND at < ? AND after NOT IN ('\"shell\"', 'null') LIMIT 1")
    .get(x.id, plan.detected_at || plan.boot_at, x.first_sent_at || '9999'))
}
const sameBootMs = (a, b) => Math.abs(Number(a) - Number(b)) <= 2000

async function tickPlan(db, cfg, boot, now) {
  let plan = readJson(db, K.plan)
  if (!plan || Date.parse(plan.boot_at) !== boot) return { ran: false, why: 'no_plan' }
  await captureBaselines(db, plan, now)
  plan = readJson(db, K.plan)
  // 이 프로세스가 처음 본 계획: 전에 넣던 묶음이 있으면(후즈업이 다시 떴다) 이어 가지 않는다. 카운트다운은 멈춘 채로 둔다.
  if (!restored) {
    restored = true
    let touched = false
    if (getMeta(db, K.state) === 'in_progress' || plan.items.some((x) => LIVE_STATES.includes(x.state))) {
      for (const x of plan.items) if (LIVE_STATES.includes(x.state)) { x.state = 'cancelled'; touched = true }
      plan.interrupted = true; plan.phase = 'done'; setMeta(db, K.state, 'done'); touched = true
    }
    if (plan.phase === 'countdown') { plan.phase = 'paused'; plan.auto_at = null; touched = true }
    if (touched) save(db, plan)
  }
  // 계획 뒤 사람이 쓴 칸은 대상 밖(C)으로 내린다(띠·고르기에서 빠지고 묶음도 받지 않는다).
  let used = false
  for (const x of plan.items) {
    if (x.class === 'C' || x.kept || x.state === 'ok' || LIVE_STATES.includes(x.state) || !usedAfterPlan(db, plan, x)) continue
    Object.assign(x, { class: 'C', reason: 'used_after_plan', reasons: ['used_after_plan'] }); used = true
  }
  if (used) save(db, plan)
  if (worker) return { ran: false, why: 'running' }
  // on 모드: 보는 사람이 있을 때만(또는 무인 실행이 켜져 있으면) 20초 카운트다운 뒤 확정분(A)을 연다. 판정 9로 내려간 부팅은 dry 처럼 기다린다.
  // 자동 실행은 계획을 세울 때 이미 on 이었고(mode_at_plan) 그 뒤 모드를 바꾸지 않았을 때(auto_blocked 없음)만.
  if (cfg.reboot_resume !== 'on' || plan.mode_at_plan !== 'on' || plan.auto_blocked || plan.downgraded || plan.auto_ran_at || plan.dismissed) return { ran: false, why: 'dry' }
  const pendA = plan.items.filter((x) => x.class === 'A' && x.state === 'pending' && !x.kept)
  const watching = viewer() || cfg.reboot_resume_unattended === 'on'
  if (plan.phase === 'idle' && pendA.length && watching) { plan.phase = 'countdown'; plan.auto_at = iso(now + TIMING.countdownMs); save(db, plan); return { ran: false, why: 'countdown' } }
  if (plan.phase === 'countdown') {
    if (!watching) { plan.phase = 'idle'; plan.auto_at = null; save(db, plan); return { ran: false, why: 'no_viewer' } }
    if (now >= Date.parse(plan.auto_at)) {
      plan.phase = 'idle'; plan.auto_at = null; plan.auto_ran_at = iso(now); plan.auto_origin = viewer() ? 'countdown' : 'unattended'; save(db, plan)
      const r = runBatch(db, pendA.map((x) => x.id), { boot_at: plan.boot_at, origin: plan.auto_origin, boot, now })
      return { ran: true, why: 'auto', result: r }
    }
  }
  return { ran: false, why: plan.phase }
}

// ── 묶음 ────────────────────────────────────────────────────────────
// ids 를 넣을 차례에 올린다. 서버가 칸마다 다시 판정해 넣지 않는 것은 refused[{ id, code }] 로 돌려준다:
//   not_target(계획에 없거나 대상 아님·이미 열림) · duplicate(같은 대화의 짝이 이미 열렸거나 같이 골랐다) · held_by_other(다른 칸에서 이어 여는 중) · stale_boot
// 진행 중인 묶음이 있으면 거기에 합친다. fresh = '새로 시작'(대화를 잇지 않고 에이전트만 띄운다).
export function runBatch(db, ids, /** @type {{ boot_at?: string, origin?: string, fresh?: boolean, boot?: number, now?: number, manual?: boolean }} */ { boot_at, origin = 'pick', fresh = false, boot = bootAtMs(), now = Date.now(), manual = false } = {}) {
  if (readonly()) return { ok: false, code: 'read_only', status: 403 }
  const plan = readJson(db, K.plan)
  if (!plan || boot == null || Date.parse(plan.boot_at) !== boot || plan.boot_at !== boot_at) return { ok: false, code: 'stale_boot', status: 409 }
  const refused = []
  const take = []
  const want = [...new Set((Array.isArray(ids) ? ids : []).filter(Number.isInteger))]
  for (const id of want) {
    const x = findItem(plan, id)
    if (!x || x.class === 'C' || x.state === 'ok' || LIVE_STATES.includes(x.state) || x.kept) { refused.push({ id, code: 'not_target' }); continue }
    const twins = twinOf(plan, x)
    if (twins.some((y) => y.state === 'ok' || LIVE_STATES.includes(y.state) || take.includes(y))) { refused.push({ id, code: 'duplicate' }); continue }
    if (x.sid && hooks.heldByOther(x.sid, x.id)) { refused.push({ id, code: 'held_by_other' }); continue }
    if (origin === 'retry' && x.state === 'failed' && NEEDS_CHECK.includes(x.fail)) { refused.push({ id, code: 'needs_check' }); continue }
    if (usedAfterPlan(db, plan, x)) { Object.assign(x, { class: 'C', reason: 'used_after_plan', reasons: ['used_after_plan'] }); refused.push({ id, code: 'not_target' }); continue }
    take.push(x)
  }
  if (take.length) {
    const batchId = plan.batch && worker ? plan.batch.id : `b${now}`
    if (!plan.batch || !worker) plan.batch = { id: batchId, total: 0, started_at: iso(now), done_at: null, origin }
    plan.batch.total += take.length
    plan.batch.done_at = null
    for (const x of take) {
      Object.assign(x, { state: 'queued', result: null, fail: null, batch: batchId, fresh: Boolean(fresh), manual: manual || origin === 'pick' || origin === 'card' })
      // 기준 화면을 새로 잡는 때: 사람이 그 칸 하나를 보고 누른 것(card, 또는 칸 하나만 고른 pick)이거나, 우리가 이미 한 번 넣어 화면이 우리 때문에 바뀐 칸.
      // 그 밖(모두 열기·여럿 고르기·실패 다시 하기 중 아직 넣은 적 없는 칸)은 계획 때 기준 화면을 그대로 쓴다. 어느 쪽이든 프롬프트 뒤 치던 글(typingAt)은 늘 본다.
      if (origin === 'card' || (origin === 'pick' && want.length === 1) || x.first_sent_at) x.screen0 = null
      if (x.sid) hooks.hold(x.sid, x.id)
      queue.push(x.id)
    }
    plan.phase = 'running'
    plan.dismissed = false
    save(db, plan)
    // 새로 고른 칸은 앞서 누른 '남은 것 멈추기'에 묶이지 않는다(멈춘 칸은 이미 cancelled 로 적혀 있어 다시 넣지 않는다).
    stopRest = false
    if (!worker) startWorker(db)
  }
  return { ok: true, queued: take.length, refused, batch: plan.batch }
}
function startWorker(db) {
  worker = work(db).catch((err) => { try { const p = readJson(db, K.plan); if (p) { p.error = String(err?.message || err).slice(0, 200); for (const x of p.items) if (LIVE_STATES.includes(x.state)) { x.state = 'failed'; x.fail = 'error' } p.phase = 'done'; save(db, p) } setMeta(db, K.state, 'done') } catch {} })
    // 묶음이 끝나는 바로 그 사이에 합친 칸이 있으면 새로 돌린다(대기열에 남은 채 'queued' 로 굳지 않게).
    .finally(() => { worker = null; if (queue.length && !stopRest) startWorker(db) })
}
// 아직 넣지 않은 칸을 멈춘다(이미 넣은 칸은 그대로 판정까지 간다).
export function cancelRest(db) {
  if (readonly()) return { ok: false, code: 'read_only', status: 403 }
  const plan = readJson(db, K.plan)
  if (!plan) return { ok: true, cancelled: 0 }
  let n = 0
  for (const x of plan.items) if (x.state === 'queued' || ((x.state === 'waiting_shell' || x.state === 'waiting_port') && !x.sent_at)) { x.state = 'cancelled'; n++; if (x.sid) hooks.release(x.sid) }
  queue = []
  stopRest = true
  if (plan.phase === 'countdown') { plan.phase = 'idle'; plan.auto_at = null; plan.auto_ran_at = plan.auto_ran_at || iso(Date.now()) }
  save(db, plan)
  return { ok: true, cancelled: n }
}
export function setKept(db, id, on) {
  const plan = readJson(db, K.plan); const x = findItem(plan, id)
  if (!x || x.class === 'C' || LIVE_STATES.includes(x.state) || x.state === 'ok') return { ok: false, code: 'not_target' }
  x.kept = Boolean(on); x.state = on ? 'kept' : 'pending'
  save(db, plan); return { ok: true, kept: x.kept }
}
export function setDismissed(db, on) {
  const plan = readJson(db, K.plan); if (!plan) return { ok: false, code: 'no_plan' }
  plan.dismissed = Boolean(on)
  if (on && plan.phase === 'countdown') { plan.phase = 'paused'; plan.auto_at = null }
  save(db, plan); return { ok: true, dismissed: plan.dismissed }
}
// on 모드: 지금 열기(카운트다운을 기다리지 않는다) · 멈추기(카운트다운을 멈추고 dry 처럼 기다린다)
export function runNow(db, /** @type {{ boot_at?: string, boot?: number, now?: number }} */ { boot_at, boot = bootAtMs(), now = Date.now() } = {}) {
  if (readonly()) return { ok: false, code: 'read_only', status: 403 }
  const plan = readJson(db, K.plan); if (!plan) return { ok: false, code: 'no_plan', status: 409 }
  const ids = plan.items.filter((x) => x.class === 'A' && x.state === 'pending' && !x.kept).map((x) => x.id)
  if (plan.phase === 'countdown') { plan.phase = 'idle'; plan.auto_at = null; plan.auto_ran_at = iso(now); save(db, plan) }
  return runBatch(db, ids, { boot_at, origin: 'now', boot, now })
}
export function pause(db) {
  const plan = readJson(db, K.plan); if (!plan) return { ok: false, code: 'no_plan' }
  if (plan.phase === 'countdown' || plan.phase === 'idle') { plan.phase = 'paused'; plan.auto_at = null; save(db, plan) }
  return { ok: true, phase: plan.phase }
}
// 이 대화를 묶음이 쥐고 있거나 같은 대화가 다른 칸에서 이미 열렸으면 /api/resume 가 거절할 까닭(없으면 null).
// 계획에서 대상 아님(C)인 칸은 막지 않는다 — 카드의 이어서 열기는 사람이 직접 누른 것이다(사람이 끝낸 세션을 손으로 여는 길).
export function resumeGuard(db, row, sid, { boot = bootAtMs() } = {}) {
  const plan = readJson(db, K.plan)
  if (!plan || boot == null || Date.parse(plan.boot_at) !== boot) return null
  const x = findItem(plan, row.id)
  if (x && LIVE_STATES.includes(x.state)) return { ok: false, code: 'busy', message: 'reboot recovery is opening that session right now' }
  // 이어 열려는 대화: 지금 다시 계산한 값, 없으면 계획이 이 칸에 적어 둔 대화
  const want = sid || x?.sid || null
  if (want) {
    const other = plan.items.find((y) => y.id !== row.id && y.sid === want && (LIVE_STATES.includes(y.state) || y.state === 'ok'))
    if (other) return { ok: false, code: 'duplicate', message: `the same conversation is ${other.state === 'ok' ? 'already open' : 'being opened'} in ${other.pane}` }
  }
  return null
}
// 카드의 이어서 열기·묶음 밖에서 연 칸: 계획의 그 칸을 '열림(손으로)'으로 적는다 — 묶음이 그 칸과 짝 칸을 다시 넣지 않게.
export function noteManualResume(db, rowId) {
  const plan = readJson(db, K.plan); const x = findItem(plan, rowId)
  if (!x || LIVE_STATES.includes(x.state) || x.state === 'ok') return
  Object.assign(x, { state: 'ok', result: 'manual', manual: true }); save(db, plan)
}

// ── 한 칸씩 넣기 ────────────────────────────────────────────────────
const norm = (text) => String(text || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).filter(Boolean).join('\n')
const lastLine = (text) => norm(text).split('\n').pop() || ''
// 새 셸이 다시 시작될 때 코어가 그 사이 입력을 거절하는 답(실측: "t2 is lost, waiting for its new shell", kind unavailable)과 비슷한 것: 기다렸다 다시 보낸다.
export const retryable = (err) => err?.kind === 'unavailable' || /waiting for its new shell|unavailable|not at a shell prompt|is lost/i.test(String(err?.message || '')) || /unavailable|not_ready|lost/.test(String(err?.apiCode || ''))
const HOME_TRUST = /This is your home folder/i

async function work(db) {
  const o = opsNow()
  const portOk = new Map()   // provider → true/false(이 묶음에서 한 번만 기다린다)
  setMeta(db, K.state, 'in_progress')
  // 판정 창(90초) 동안 runBatch 가 합친 칸이 있으면 판정 뒤 이어서 넣는다(대기열을 다 비울 때까지).
  for (;;) {
    while (queue.length && !stopRest) await sendOne(db, o, queue.shift(), portOk)
    if (stopRest) { const p = readJson(db, K.plan); for (const y of p?.items || []) if (y.state === 'queued') { y.state = 'cancelled'; if (y.sid) hooks.release(y.sid) } if (p) save(db, p) }
    // 7) 판정: 마지막 주입 뒤 90초 창에서 모아서 본다.
    await verdict(db, o)
    if (!queue.length || stopRest) break
  }
  const plan = readJson(db, K.plan)
  if (plan) {
    plan.batch && (plan.batch.done_at = iso(o.now())); plan.phase = 'done'
    save(db, plan)
    const results = plan.items.filter((x) => x.batch === plan.batch?.id).map((x) => ({ id: x.id, pane: x.pane, sid: x.sid, state: x.state, result: x.result, fail: x.fail, retyped: Boolean(x.retyped) }))
    writeJson(db, K.last, { boot: plan.boot_at, at: iso(o.now()), origin: plan.batch?.origin || null, trust_answered: plan.trust_answered || 0, results })
    const ev = db.prepare("INSERT INTO event (session_id, at, field, before, after, source) VALUES (?, ?, 'autoResume', NULL, ?, 'reboot')")
    for (const r of results) { try { ev.run(r.id, iso(o.now()), JSON.stringify({ sid: r.sid, state: r.state, result: r.result, fail: r.fail, retyped: r.retyped, origin: plan.batch?.origin || null })) } catch {} }
    const failed = results.filter((r) => r.state === 'failed').length
    if (failed && getSettings(db).os_notify) { try { osNotify({ title: 'whosup', subtitle: `재부팅 복구 · 실패 ${failed}`, body: `${results.length - failed}개 열림, ${failed}개는 보드에서 다시 시도하세요` }) } catch {} }
  }
  setMeta(db, K.state, 'done')
}

async function sendOne(db, o, id, portOk) {
  let plan = readJson(db, K.plan); const x = findItem(plan, id)
  if (!x || x.state !== 'queued') return
  // '남은 것 멈추기'로 cancelled 가 된 칸은 다시 살리지 않는다(멈춘 뒤 다른 칸을 골라 stopRest 가 풀려도).
  const cancelled = () => { const y = findItem(readJson(db, K.plan), id); return !y || y.state === 'cancelled' }
  const update = (patch) => { plan = readJson(db, K.plan); const y = findItem(plan, id); if (!y || y.state === 'cancelled') return; Object.assign(y, patch); Object.assign(x, patch); save(db, plan) }
  const fail = (why) => { update({ state: 'failed', fail: why }); if (x.sid) hooks.release(x.sid) }
  // 1) 프록시 포트(claude 3456·10100, omo 10201) — 그 provider 칸만 실패로.
  const prov = x.provider || 'claude'
  if (!portOk.has(prov)) {
    const until = o.now() + TIMING.portMs
    let ok = false
    while (!stopRest && !cancelled()) { const all = await Promise.all((PORTS[prov] || []).map((p) => o.portOpen(p))); if (all.every(Boolean)) { ok = true; break } if (o.now() >= until) break; update({ state: 'waiting_port' }); await o.sleep(Math.min(5000, TIMING.stepMs * 4)) }
    if (!stopRest && !cancelled()) portOk.set(prov, ok)
  }
  if (stopRest || cancelled()) { update({ state: 'cancelled' }); if (x.sid) hooks.release(x.sid); return }
  if (!portOk.get(prov)) return fail('port')
  // 2) 지금 다른 프로세스가 그 대화를 쥐고 있지 않은가(다시 본다)
  if (x.sid && !x.fresh) { const held = await o.holders(prov, x.sid); if (held !== 'free') return fail('held') }
  // 3) 새 셸 대기: pid 가 있고 재시작 중(stopped_by_restart)이 아니며 앞 프로그램이 셸이고, 화면이 두 번 이어 같다. 시간을 넘기면 보내지 않는다.
  update({ state: 'waiting_shell' })
  const ready = await waitNewShell(o, x)
  if (cancelled()) return
  if (!ready || ready === 'gone') return fail('not_ready')
  // 4) 사람이 그 셸을 쓰기 시작했는가: 기준 화면 뒤 출력이 늘었거나, 프롬프트 뒤에 글을 치고 있으면 넣지 않는다. 계획 뒤 그 칸에서 에이전트가 돌았으면 넣지 않는다.
  const before = await o.screen(x.ref).then(norm, () => null)
  if (before == null) return fail('not_ready')
  if (inUse(x.screen0, before) || typingAt(x.prompt0, before)) return fail('in_use')
  if (usedAfterPlan(db, plan, x)) { update({ state: 'failed', fail: 'in_use', class: 'C', reason: 'used_after_plan', reasons: ['used_after_plan'] }); if (x.sid) hooks.release(x.sid); return }
  // 5) 한 번 넣기. 새 셸이 아직이라 거절되면 1·2·4…60초 간격으로 다시 보낸다(그동안 waiting_shell).
  const cfg = getSettings(db)
  const text = x.fresh ? freshCommand(cfg, prov, x.conv_cwd) : x.cmd
  if (!text) return fail('send_error')
  const sendUntil = o.now() + TIMING.sendWindowMs
  let wait = 1000, sent = false, lastErr = null
  while (!stopRest && !cancelled()) {
    update({ attempts: (x.attempts || 0) + 1 })
    try { await o.type(x.ref, text, x.incarnation); sent = true; break } catch (err) {
      lastErr = err
      if (!retryable(err) || o.now() + wait > sendUntil) break
      update({ state: 'waiting_shell' })
      await o.sleep(wait); wait = Math.min(wait * 2, TIMING.retryMaxMs)
    }
  }
  if (!sent) { if (cancelled()) return; return fail(lastErr && retryable(lastErr) ? 'not_ready' : 'send_error') }
  const at = iso(o.now())
  update({ state: 'resuming', sent_at: at, ...(x.first_sent_at ? {} : { first_sent_at: at }) })
  // 6) 보낸 입력이 조용히 버려졌는가(grok 실측: 새 셸 전 입력이 빈 응답과 함께 사라졌다): 3초 뒤 화면에 명령 줄이 없고 빈 프롬프트가 그대로면 한 번만 다시 넣는다.
  //    화면을 읽지 못했으면 다시 넣지 않는다(받아들여진 입력을 버려졌다고 잘못 보고 두 번 넣지 않게) — 판정으로 넘긴다.
  await o.sleep(TIMING.echoMs)
  const after = await o.screen(x.ref).then(norm, () => null)
  const marker = x.fresh ? text.slice(-20) : (x.sid || text).slice(0, 8)
  if (after != null && before && after === before && !after.includes(marker)) {
    try { await o.type(x.ref, text, x.incarnation); update({ retyped: true, attempts: (x.attempts || 0) + 1 }) } catch {}
  }
}

async function waitNewShell(o, x) {
  const until = o.now() + TIMING.shellMs
  let prev = null
  while (o.now() < until && !stopRest) {
    let look = null
    try { look = await o.look(x.ref) } catch (err) { if (err?.code === 'terminal_not_found') return 'gone' }
    const t = look?.t
    if (t && x.incarnation != null && t.created_ms != null && String(t.created_ms) !== String(x.incarnation)) return 'gone'
    const okProc = t && Number.isInteger(t.pid) && t.reason !== 'stopped_by_restart' && t.state !== 'finished' && look.shell
    if (okProc) {
      const sc = norm(await o.screen(x.ref).catch(() => ''))
      if (sc && sc === prev) return true
      prev = sc
    } else prev = null
    await o.sleep(TIMING.stepMs)
  }
  return false
}

async function verdict(db, o) {
  const until = o.now() + TIMING.verdictMs
  const trusted = new Set()
  for (;;) {
    let plan = readJson(db, K.plan)
    const open = plan.items.filter((x) => x.state === 'resuming')
    if (!open.length) break
    for (const x of open) {
      let look = null
      try { look = await o.look(x.ref) } catch {}
      const patch = {}
      if (look && !look.shell) {
        if (x.fresh) Object.assign(patch, { state: 'ok', result: 'fresh' })
        else if (look.direct && look.sid === x.sid) Object.assign(patch, { state: 'ok', result: x.retyped ? 'retyped' : 'resumed' })
        else if (look.sid && look.sid !== x.sid && look.direct) Object.assign(patch, { state: 'failed', fail: 'other_conversation' })
        // 폴더 신뢰 확인에서 멈춘 칸: 홈 폴더 확인일 때만(그리고 대화 폴더가 정말 홈일 때만) Yes 로 넘긴다. 다른 폴더는 사람에게 넘긴다.
        if (!patch.state) {
          const sc = await o.screen(x.ref).catch(() => '')
          if (isTrustScreen(sc)) {
            if (HOME_TRUST.test(sc) && x.conv_cwd === o.home && !trusted.has(x.id)) {
              trusted.add(x.id)
              if (await answerHomeTrust(o, x)) { plan = readJson(db, K.plan); plan.trust_answered = (plan.trust_answered || 0) + 1; save(db, plan) }
            } else if (!HOME_TRUST.test(sc) || x.conv_cwd !== o.home) Object.assign(patch, { trust: true })
          }
        }
      }
      if (Object.keys(patch).length) { plan = readJson(db, K.plan); const y = findItem(plan, x.id); if (y) Object.assign(y, patch); save(db, plan); if (patch.state && x.sid) hooks.release(x.sid) }
    }
    if (o.now() >= until) break
    await o.sleep(TIMING.pollMs)
  }
  // 창이 끝났다: 셸이 아니면 열린 것으로(해석기가 아직 답하지 않으면 started_unverified), 셸 그대로면 timeout. 신뢰 확인에서 멈춘 칸은 trust_prompt.
  const plan = readJson(db, K.plan)
  for (const x of plan.items.filter((i) => i.state === 'resuming')) {
    let look = null
    try { look = await o.look(x.ref) } catch {}
    if (x.trust) Object.assign(x, { state: 'failed', fail: 'trust_prompt' })
    else if (look && !look.shell) Object.assign(x, { state: 'ok', result: x.fresh ? 'fresh' : look.sid === x.sid && look.direct ? 'resumed' : 'started_unverified' })
    else Object.assign(x, { state: 'failed', fail: 'timeout' })
    if (x.sid) hooks.release(x.sid)
  }
  save(db, plan)
}
// 화면: "Accessing workspace … This is your home folder …" 와 선택지(❯ 1. Yes … / 2. No, exit). 기본 커서는 No, exit 다.
// down 한 번 → 커서가 Yes 줄에 왔는지 화면으로 확인 → enter. 확인이 안 되면 아무것도 고르지 않는다.
async function answerHomeTrust(o, x) {
  const yesLine = (sc) => sc.split('\n').some((l) => /^[\s│]*[❯›>]\s*(\d+\.\s*)?Yes\b/.test(l))
  let sc = await o.screen(x.ref).catch(() => '')
  for (let i = 0; i < 2 && !yesLine(sc); i++) { await o.keys(x.ref, i === 0 ? 'down' : 'up').catch(() => {}); await o.sleep(300); sc = await o.screen(x.ref).catch(() => '') }
  if (!yesLine(sc)) return false
  await o.keys(x.ref, 'enter').catch(() => {})
  return true
}
