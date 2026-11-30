// 보드 안 세션 창(팝업): 세션을 누르면 보드 위에 그 세션의 화면이 떠서, 거기서 바로 읽고 입력한다.
// herdr가 터미널(PTY·스크롤백·에이전트 상태)을 그대로 갖고 있고, 여기서는 화면을 가져다 보여 주고 글자를 보내기만 한다.
//
// 화면을 가져오는 방법 두 가지 — 둘 다 시험해 고른다(env-lab 30-analysis/agent-desk/whosup-popup/).
//  · mirror(기본): `herdr pane read --source visible --format ansi`를 화면이 몇백 ms마다 다시 묻는다. 다른 창에 영향이 없다.
//  · live: `herdr terminal attach <terminal_id>`를 PTY 안에서 띄우고 그 바이트를 SSE로 흘린다(오비스와 같은 길).
//    attach는 붙는 쪽 크기로 그 터미널을 다시 맞춘다(2026-11-16 실측: 40줄 → 30줄로 남음). 그래서 붙기 전에 그 세션이
//    herdr 배치에서 차지하는 크기(pane layout rect)를 읽어 그 크기로 붙는다 — 사람이 보는 창의 크기를 바꾸지 않게.
// 입력은 어느 쪽이든 `herdr pane send-text` + `send-keys`로 보낸다(브라우저 터미널의 한글 조합 입력 문제를 피한다).
//
// herdr 런타임 세션과 herdr-core(Ovis·Herdr 앱) 세션을 연다. 코어 세션은 그 세션을 가진 코어의 화면 읽기·보내기(붙여넣고
// Enter 한 번)·키를 쓰고, 터미널 탭은 코어 attach(core.attachCommand)로 붙는다. 같은 안전장치를 거치고, 코어에도 막힌 프로그램에
// 치지 말고(force:false) 상태가 그대로일 때만 치라고(if) 한다. 칩(모델·effort 등)은 Claude Code 세션이면 코어에서도 명령으로 되고,
// 첨부는 창이 파일 경로를 글 끝에 붙여 한 번에 보낸다. 코어 세션에서 안 되는 것(Enter 없는 글, 이미지 따로 붙여넣기,
// 화면 지문 없는 일반 키)은 unsupported로 답한다. 그 밖의 런타임도 unsupported.
import { execFile, execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { stripVTControlCharacters } from 'node:util'
import { homedir, tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { questionOf } from './context.mjs'
import { capsOf, chatSourceOf, providerOf, transcriptOf } from './providers/index.mjs'
import * as claude from './providers/claude.mjs'
import { isWindows } from '../platform.mjs'
import * as herdr from '../runtime/herdr.mjs'
import * as core from '../runtime/core.mjs'
import { readRange } from '../runtime/sessions.mjs'
// Claude 기록 읽기는 providers/claude.mjs 로 옮겼다. 예전처럼 이 모듈에서도 부를 수 있게 이름을 그대로 내보낸다.
export { BUILTIN_COMMANDS, chatFromLines, effortFromLines, metaFromLines, modelFromLines } from './providers/claude.mjs'

export const POPUP_KEYS = ['enter', 'esc', 'tab', 'up', 'down', 'left', 'right', 'backspace', 'c-c', 'c-d', 'shift-tab', '1', '2', '3', '4']
// 보드 POST 본문 한도(BODY_MAX 4096바이트)에 한글(3바이트)로도 들어가는 길이.
export const MAX_TEXT = 1200
export const MAX_LIVE = 8
const live = new Set()

const run = (args, session, timeout = 5000) => new Promise((resolve, reject) => {
  const [file, argv] = herdr.herdrCommand(args, session)
  execFile(file, argv, { encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out)))
})
const json = async (args, session) => JSON.parse(await run(args, session)).result

// 세션 줄 → { session, pane } (herdr 런타임만). 없거나 다른 런타임이면 이유 코드를 돌려준다.
export function targetOf(db, id) {
  if (!Number.isInteger(id)) return { error: 'bad_request' }
  let row = db.prepare('SELECT * FROM session WHERE id = ?').get(id)
  // 코어 주소는 끝난 터미널에서 새 터미널로 다시 쓰인다. 서버가 보관된 줄을 같은 자리의 새 줄로 바꿔 끼우면 오래된 창의 입력이
  // 그 새 터미널로 간다. 창이 no_session 을 받고 스스로 따라가게 한다(popFollow — 상태를 새로 읽은 뒤에야 입력을 받는다).
  if (row?.archived && row.runtime === core.name) return { error: 'no_session' }
  // /clear·재시작으로 대화 id가 바뀌면 그 세션 줄은 보관되고 같은 자리(runtime_ref)에 새 줄이 생긴다 — 창은 새 줄을 따라간다.
  if (row?.archived) row = db.prepare('SELECT * FROM session WHERE runtime_ref = ? AND runtime = ? AND archived = 0 ORDER BY id DESC LIMIT 1').get(row.runtime_ref, row.runtime) || row
  if (!row || row.archived) return { error: 'no_session' }
  if (row.runtime === core.name) { try { core.splitRef(row.runtime_ref) } catch { return { error: 'no_session' } } return { rt: 'core', ref: row.runtime_ref, row } }
  if (row.runtime !== herdr.name) return { error: 'unsupported' }
  try { return { ...herdr.splitRef(row.runtime_ref), row } } catch { return { error: 'no_session' } }
}
const isCore = (t) => t.rt === 'core'
const lockOf = (t) => (isCore(t) ? `core:${t.ref}` : `${t.session}/${t.pane}`)
// 코어 터미널 주소는 앞 터미널이 끝나면 새 터미널에 다시 쓰인다. 판 세션이 기억한 터미널(created_ms)이 지금도 그 주소에 살아 있을 때만
// 그 터미널이다(core.mjs live()와 같은 규칙 — 둘 다 문자열로 비교한다. 판에는 String(created_ms)로 적힌다).
const incarnationOf = (row) => { try { return JSON.parse(row?.fields_json || '{}').incarnation ?? null } catch { return null } }
async function coreLive(t) {
  const p = await core.popupTerminal(t.ref)
  const want = incarnationOf(t.row)
  return p.t?.state === 'live' && want != null && String(p.t.created_ms) === String(want) ? p : null
}
const sameAgent = (p, row) => (row?.provider_session ? p.sid === row.provider_session : p.session.provider === row?.provider)
const coreRead = async (t) => (await core.popupCall(t.ref, 'terminal.read', { lines: 0 }, { timeoutMs: 3000 })).text || ''

export async function readScreen(t) {
  if (isCore(t)) {
    // 끝났거나 같은 주소에 다른 터미널이 들어왔으면 그 화면을 보여 주지 않는다(창은 no_session 으로 새 세션을 따라가거나 닫힌다).
    const gone = () => Object.assign(new Error('terminal not found'), { code: 'no_session' })
    let p
    try { p = await coreLive(t) } catch (err) { throw err.code === 'terminal_not_found' ? gone() : err }
    if (!p) throw gone()
    let text
    try { text = await coreRead(t) } catch (err) { throw err.code === 'terminal_not_found' ? gone() : err }
    return { ok: true, text, gen: hash(text) }
  }
  const text = await run(['pane', 'read', t.pane, '--source', 'visible', '--format', 'ansi'], t.session, 3000)
  // gen: 이 화면의 지문. 창은 화면을 보며 누른 키에 이 값을 붙여 보낸다 — 화면이 바뀌었으면 키가 가지 않는다(sendKey).
  return { ok: true, text, gen: hash(text) }
}

// Cached board rows are not authority for input. Read both live sources on every write.
async function liveTarget(t) {
  if (isCore(t)) {
    try {
      const p = await coreLive(t)
      if (!p) return { status: 'unknown', identity: null, provider: null }
      const s = p.session
      // 대화 id는 Claude만 알려 준다. 판이 대화 id를 기억한 세션은 그 id로, 그 밖(OMO 등)은 같은 프로그램인지로 같은 세션인지 본다.
      // 에이전트가 끝나 셸만 남았으면 그대로 셸로 답한다(no_agent).
      if (s.provider && !sameAgent(p, t.row)) return { status: 'unknown', identity: null, provider: null }
      const identity = JSON.stringify([p.core, p.address, String(p.t.created_ms), s.provider_session, t.row?.id ?? null, t.row?.provider_session ?? null])
      return { status: s.status, identity, provider: s.provider, raw: p.t.status?.state ?? null, incarnation: s.provider_session ? identity : null }
    } catch { return { status: 'unknown', identity: null, provider: null } }
  }
  try {
    const [p, a] = await Promise.all([json(['pane', 'get', t.pane], t.session), json(['agent', 'list'], t.session)])
    if (p?.pane?.pane_id !== t.pane || !Array.isArray(a?.agents)) return { status: 'unknown', identity: null, provider: null }
    const agents = a.agents.filter((x) => x.pane_id === t.pane)
    if (agents.length > 1) return { status: 'unknown', identity: null, provider: null }
    const s = herdr.toSession(t.session, p.pane, agents[0])
    const identity = JSON.stringify([t.session, t.pane, p.pane.terminal_id ?? null, s.provider_session, t.row?.id ?? null, t.row?.provider_session ?? null])
    return { status: s.status, identity, provider: s.provider, incarnation: p.pane.terminal_id && s.provider_session ? identity : null }
  } catch { return { status: 'unknown', identity: null, provider: null } }
}

export async function inputGate(t, control = false) {
  const state = await liveTarget(t)
  const code = state.status === 'blocked' ? 'prompt_blocked' : state.status === 'shell' ? 'no_agent'
    : state.status === 'unknown' ? 'state_unknown' : control && state.status === 'working' ? 'working' : null
  return { ...state, ok: !code, code }
}

const fail = (code) => { throw Object.assign(new Error(code), { code }) }
const guardedCodes = new Set(['prompt_blocked', 'no_agent', 'state_unknown', 'working', 'prompt_changed', 'not_found', 'not_asking', 'bad_choice', 'no_session'])
// 코어가 치지 않고 거절한 까늭 → 창의 거절 코드. 그 밖의 오류(시간 초과 등)는 들어갔는지 모르므로 그대로 던져 pane_error 가 되고, 다시 보내지 않는다.
const CORE_REFUSED = { blocked: 'prompt_blocked', status_mismatch: 'prompt_changed', finished: 'no_session', not_found: 'no_session' }
// 코어 보내기는 사람이 앱에서 치는 중이면 그 글을 기다린다(최대 60초, draft_wait). 친 뒤에는 더 시작했는지 몇 초 본다(실측 약 5초).
const CORE_WRITE_MS = 75_000
// 코어에 마지막으로 치는 한 번. submit = 붙여넣고 Enter(코어 terminal.send 하나), 그 밖은 이름의 키 하나(terminal.keys).
// raw = 마지막 확인 때 코어가 알린 상태. idle·working 이면 코어가 치기 직전에 그 상태인지 다시 본다(if).
async function coreWrite(t, verb, value, raw = null) {
  try {
    if (verb === 'submit') {
      // done(턴을 끝내고 입력을 기다린다)은 코어가 if 로 받지 않는다 — 조건 없이 보내되 막힌 프로그램에는 코어가 치지 않는다(force:false).
    if (!['idle', 'working', 'done'].includes(raw)) fail('state_unknown')
      return await core.popupCall(t.ref, 'terminal.send', { text: value, force: false, ...(raw === 'done' ? {} : { if: raw }) }, { timeoutMs: CORE_WRITE_MS })
    }
    return await core.popupCall(t.ref, 'terminal.keys', { keys: [value] }, { timeoutMs: CORE_WRITE_MS })
  } catch (err) {
    if (CORE_REFUSED[err.kind]) fail(CORE_REFUSED[err.kind])
    throw err
  }
}
// Only a complete, trailing ordinary input frame establishes that text above it is
// history. A bare cursor, a quoted frame, or anything after the frame that could
// be a dialog remains uncertain and is inspected as before.
function activeDialogText(scr, status) {
  if (!['idle', 'done', 'working'].includes(status)) return scr
  const lines = scr.split('\n').map((l) => l.trim()).filter(Boolean)
  const i = lines.findLastIndex((l) => /^❯(?:\s|$)/.test(l) && !/^❯\s*\d+\./.test(l))
  if (i < 1 || !/^[─━▔]{3}/.test(lines[i - 1]) || !/^[─━▔]{3,}$/.test(lines[i + 1] || '')) return scr
  let fence = null
  for (const line of lines.slice(0, i)) {
    const marker = line.match(/^(```|~~~)/)?.[1]
    if (marker && (!fence || marker === fence)) fence = fence ? null : marker
  }
  if (fence) return scr
  const footer = lines.slice(i + 2)
  // 맨 아래 줄은 Claude의 모드·단축키 안내여야 한다(명령·파일 고르기 목록이 열리면 이 줄을 덮는다). 뒤에는
  // " · ← 2 agents" 같은 덧붙임이 올 수 있다. 그 위 줄은 사용자가 설정한 상태줄(statusLine) 출력이다 — 내용을 미리 알 수
  // 없으므로, 선택지·확인 문구·고르기 목록처럼 보이는 줄이 하나라도 있으면 예전처럼 의심한다(실측 2026-11-26).
  // 좁은 화면(휴대폰 42열)에서는 모드 줄이 꺾여 끝에 한두 줄이 더 온다(QA R-05) — 그 줄도 같은 의심 검사를 거친다.
  const mode = footer.findLastIndex(footerMode)
  if (mode < 0 || footer.length - 1 - mode > 2 || footer.some((l) => !footerMode(l) && footerDialogish(l))) return scr
  return ''
}
const footerMode = (l) => /^\? for shortcuts(?:$|\s)/.test(l)
  || /^(?:⏵⏵ |⏸ )?(?:bypass permissions|auto mode|manual mode|accept edits|plan mode) on(?:$|\s)/.test(l)
const footerDialogish = (l) => /^❯|^\d+[.)]\s|^[/@]\S|Enter to (?:select|confirm)|Esc to cancel|Do you want|Would you like|trust this folder|\(y\/n\)/i.test(l)
// A minimal prompt-only screen is also unambiguous (e.g. a freshly cleared pane).
// Idle alone is not evidence of an input: onboarding selectors can report idle.
const bareInput = (scr) => !/^❯\s*\d+\./.test(scr.trim()) && /^❯(?:[ \t]+[^\n]*)?$/.test(scr.trim())
// Serialize all writes to a pane. herdr has no atomic compare-and-send primitive:
// a terminal can still change after the final read, so never infer a new confirmation.
async function writeInput(t, verb, value, matches = null) {
  const escape = verb === 'send-keys' && ['esc', 'ctrl+c'].includes(value)
  let raw = null
  if (escape && isCore(t)) {
    let p
    try { p = await coreLive(t) } catch { fail('state_unknown') }
    if (!p || !sameAgent(p, t.row)) fail('state_unknown')
  } else if (escape) {
    let p
    try { p = await json(['pane', 'get', t.pane], t.session) } catch { fail('state_unknown') }
    if (p?.pane?.pane_id !== t.pane) fail('state_unknown')
  } else {
    const gate = await inputGate(t, t.control === true)
    if (!gate.ok) fail(gate.code)
    if (t.identity && t.identity !== gate.identity) fail('prompt_changed')
    const scr = await screen(t)
    // 화면으로 입력창을 가리는 규칙은 Claude 화면 모양이다. 상태를 스스로 알리는 다른 에이전트(OMO 등)의 코어 세션은 그 보고를 따른다:
    // 질문·승인 창이 뜨면 blocked 로 알리고, 코어는 치기 직전에도 blocked·if 를 다시 본다(force:false).
    const active = isCore(t) && gate.provider !== 'claude' && gate.raw ? '' : activeDialogText(scr, gate.status)
    if ((!scr.trim() || active) && !bareInput(scr) && !(t.control && matches)) fail('prompt_blocked')
    if (questionOf(active)?.kind === 'approval' || /Enter to select|Do you want to|Would you like to proceed|trust this folder/i.test(active)) fail('prompt_blocked')
    if (!t.control && pickerOpen(active)) fail('prompt_blocked')
    if (matches && !matches(scr)) fail('prompt_changed')
    const latest = await inputGate(t, t.control === true)
    if (!latest.ok) fail(latest.code)
    if (latest.identity !== gate.identity) fail('prompt_changed')
    if (isCore(t) && latest.raw !== gate.raw) fail('prompt_changed')
    if (active !== scr && latest.status !== gate.status) fail('prompt_changed')
    raw = latest.raw ?? null
  }
  if (isCore(t)) await coreWrite(t, verb, value, raw)
  else await run(['pane', verb, t.pane, value], t.session)
}

// 그 세션이 herdr 배치에서 차지하는 크기와 terminal_id.
export async function geometryOf(t) {
  if (isCore(t)) fail('unsupported')
  const [layout, pane] = await Promise.all([json(['pane', 'layout', '--pane', t.pane], t.session), json(['pane', 'get', t.pane], t.session)])
  const rect = layout?.layout?.panes?.find((p) => p.pane_id === t.pane)?.rect
  const terminal = pane?.pane?.terminal_id
  if (!rect || !terminal) throw Object.assign(new Error('pane geometry unavailable'), { code: 'no_session' })
  return { rows: rect.height, cols: rect.width, terminal }
}

// 보내기: 글은 붙여넣기(bracketed paste)로 넣는다 — 여러 줄이 한 메시지로 들어가고, 이미지 경로는 [Image #N] 첨부가 된다(2026-11-17 실측).
// '/'로 시작하는 한 줄은 명령이므로 그대로 친다. images: 첨부 폴더(attachDir) 안의 이미지 경로만 — 하나씩 따로 붙여넣는다.
const PASTE = (s) => `\x1b[200~${s}\x1b[201~`
export async function sendText(t, text, enter, images = []) {
  if (typeof text !== 'string' || text.length > MAX_TEXT || /\0|\x1b/.test(text)) return { ok: false, code: 'bad_request' }
  if (!Array.isArray(images) || images.length > 8 || images.some((p) => typeof p !== 'string' || !p.startsWith(attachDir() + sep) || p.includes('..') || /[\0\x1b\n]/.test(p))) return { ok: false, code: 'bad_request' }
  const command = /^\/[^\s/]/.test(text) && !text.includes('\n')
  if (isCore(t)) {
    // 코어는 붙여넣고 Enter 를 한 요청으로만 한다. 글만 넣어 두기·이미지 따로 붙여넣기는 코어가 지켜 주는 길이 없어 하지 않는다.
    // 첨부는 창이 파일 경로를 글에 붙여 보낸다(에이전트가 그 파일을 읽는다).
    if (images.length || !text.trim() || enter !== true) return { ok: false, code: 'unsupported' }
    return locked(lockOf(t), async () => {
      const gate = await inputGate(t)
      if (!gate.ok) return { ok: false, code: gate.code }
      t = { ...t, identity: gate.identity }
      await writeInput(t, 'submit', text)
      return { ok: true }
    })
  }
  return locked(lockOf(t), async () => {
  const gate = await inputGate(t)
  if (!gate.ok) return { ok: false, code: gate.code }
  t = { ...t, identity: gate.identity }
  if (text) await writeInput(t, 'send-text', command ? text : PASTE(text))
  for (const p of images) { await new Promise((r) => setTimeout(r, 250)); await writeInput(t, 'send-text', PASTE(p)) }
  // 붙여넣기는 화면이 받아 그리는 데 시간이 걸린다 — 곧바로 Enter를 보내면 Enter가 먼저 처리돼 글이 입력창에 남을 수 있다.
  if (enter) { await new Promise((r) => setTimeout(r, images.length || text.length > 200 ? 450 : command ? 120 : 250)); await writeInput(t, 'send-keys', 'enter') }
  return { ok: true }
  })
}
// gen: 창이 화면을 보며 누른 키에 붙인 그 화면의 지문(readScreen 의 gen). 질문·확인 창이 떠 있는 동안(앱 세션은 늘)
// 일반 키는 사람이 본 화면이 지금도 그대로일 때만 보낸다. 화면을 읽고 누르는 사이에 바뀜 수는 있다(herdr 는 읽기와 누르기를 한
// 번에 하지 못하고, herdr-core 는 앱에서 사람이 치는 동안 키를 잠시 붙잡아 둔다) — 그 틈을 줄일 뿐 없애지는 못한다.
const GEN = /^[a-f0-9]{64}$/
export async function sendKey(t, key, gen = null) {
  if (!POPUP_KEYS.includes(key) || (gen != null && !GEN.test(gen))) return { ok: false, code: 'bad_request' }
  const escape = ['esc', 'c-c'].includes(key)
  // terminal.keys 는 전달할 때 화면을 확인하지 않는다: 앱 세션의 일반 키는 화면에 묶여야만 보낸다.
  if (isCore(t) && !escape && !gen) return { ok: false, code: 'unsupported' }
  return locked(lockOf(t), async () => {
    const name = { 'c-c': 'ctrl+c', 'c-d': 'ctrl+d', 'shift-tab': 'shift+tab' }[key] || key
    const verb = /^[1-4]$/.test(key) ? 'send-text' : 'send-keys'
    if (!escape && gen) {
      const before = await liveTarget(t)
      if (isCore(t) || before.status === 'blocked') { await boundKey(t, verb, name, gen, before); return { ok: true } }
    }
    await writeInput(t, verb, name)
    return { ok: true }
  })
}
async function boundKey(t, verb, name, gen, before) {
  if (before.status === 'unknown' || !before.identity) fail('state_unknown')
  if (before.status === 'shell') fail('no_agent')
  if (hash((await readScreen(t)).text) !== gen) fail('prompt_changed')
  const after = await liveTarget(t)
  if (after.identity !== before.identity || after.status !== before.status) fail('prompt_changed')
  if (isCore(t)) await coreWrite(t, 'send-keys', name)
  else await run(['pane', verb, t.pane, name], t.session)
}

// PTY 하나를 열어 attach를 띄우는 작은 파이썬 도우미(의존성 없음). 부모(whosup)가 끊으면 stdin이 닫혀 함께 끝난다.
// stdin 은 프레임이다: 종류 1바이트 + 길이 4바이트(빅엔디언) + 내용. d = 터미널에 칠 바이트, r = 크기(행·열 각 2바이트).
// PTY 크기를 바꾸면 커널이 attach 에 SIGWINCH 를 보내고, attach 는 그 크기를 터미널에 알린다.
const PTY_PY = `
import os,pty,sys,select,struct,fcntl,termios,signal
rows,cols=int(sys.argv[1]),int(sys.argv[2]);cmd=sys.argv[3:]
# 자식이 exec 하면 닫히는 관(os.pipe 는 exec 때 닫힌다). 부모는 이것이 닫힌 뒤에야 받은 키를 넘긴다.
ready_r,ready_w=os.pipe()
pid,fd=pty.fork()
if pid==0:
    # attach 를 띄우기 전에 PTY 크기를 정하고 입력을 raw 로 둔다: attach 가 스스로 raw 로 바꾸기 전에 쓴 키도
    # 그대로 간다(Enter 가 줄바꿈으로, Ctrl+C 가 신호로 바뀌지 않게). 부모가 fork 뒤에 바꾸면 attach 가 자기 설정을 마친 뒤에
    # 덮어쓸 수 있다. 출력 처리는 그대로 둔다.
    try:
        fcntl.ioctl(0,termios.TIOCSWINSZ,struct.pack("HHHH",rows,cols,0,0))
        a=termios.tcgetattr(0)
        a[0]&=~(termios.ICRNL|termios.INLCR|termios.IGNCR|termios.IXON|termios.ISTRIP|termios.BRKINT)
        a[3]&=~(termios.ICANON|termios.ECHO|termios.ISIG|termios.IEXTEN)
        a[6][termios.VMIN]=1;a[6][termios.VTIME]=0
        termios.tcsetattr(0,termios.TCSANOW,a)
        os.execvp(cmd[0],cmd)
    finally:
        os._exit(127)
os.close(ready_w)
os.read(ready_r,1)
os.close(ready_r)
def size(r,c): fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack("HHHH",r,c,0,0))
out=sys.stdout.buffer
buf=b""
try:
    while True:
        r,_,_=select.select([fd,0],[],[],1.0)
        if 0 in r:
            b=os.read(0,65536)
            if not b: break
            buf+=b
            while len(buf)>=5:
                n=struct.unpack(">I",buf[1:5])[0]
                if len(buf)<5+n: break
                kind,body,buf=buf[0:1],buf[5:5+n],buf[5+n:]
                if kind==b"d":
                    while body: body=body[os.write(fd,body):]
                elif kind==b"r" and n==4: size(*struct.unpack(">HH",body))
        if fd in r:
            b=os.read(fd,65536)
            if not b: break
            out.write(b);out.flush()
except OSError: pass
finally:
    try: os.kill(pid,signal.SIGTERM)
    except OSError: pass
    # PTY 를 닫고 attach 가 끝날 때까지 기다린다(1초, 그 뒤 SIGKILL). 흐름을 넘길 때 옛 attach 가 남아 새 attach 를 막지 않게.
    # 닫지 않으면 읽는 이 없는 PTY 에 출력이 남아 attach 가 끝나는 자리(tty 닫기)에서 멈춘다(macOS 실측: 상태 E 로 2초).
    try: os.close(fd)
    except OSError: pass
    for _ in range(20):
        try:
            if os.waitpid(pid,os.WNOHANG)[0]: break
        except OSError: break
        select.select([],[],[],0.05)
    else:
        try: os.kill(pid,signal.SIGKILL); os.waitpid(pid,0)
        except OSError: pass
`
const frame = (kind, body) => { const head = Buffer.alloc(5); head.write(kind, 0, 'latin1'); head.writeUInt32BE(body.length, 1); return Buffer.concat([head, body]) }
const sizeFrame = (rows, cols) => { const b = Buffer.alloc(4); b.writeUInt16BE(rows, 0); b.writeUInt16BE(cols, 2); return frame('r', b) }
// 터미널 탭이 붙을 대상과 크기. attach 는 붙을 때와 칠 때 그 터미널을 자기 크기로 바꾼다(마지막으로 활동한 뷰어가 크기를
// 정한다 — 격리 코어 실측 2026-11-27, Ovis·Paseo 도 같은 규칙). 그래서 보기만 하는 동안은 그 터미널의 지금 크기를 따라가고(앱 창을
// 건드리지 않는다), 사람이 치기 시작하면 창이 자기 크기를 가져간다(termResize). 앱에서 다시 작업하면 앱이 크기를 되찾는다.
async function attachPlan(t) {
  if (isCore(t)) {
    const p = await coreLive(t)
    if (!p) throw Object.assign(new Error('terminal not found'), { code: 'no_session' })
    const c = core.attachCommand(t.ref)
    return { rows: p.t.rows, cols: p.t.cols, file: c.file, argv: c.argv, env: c.env }
  }
  const g = await geometryOf(t)
  // herdr 는 터미널 하나에 attach 하나만 받는다(두 번째는 "already has an attached client"). 보드 밖의 attach 나 사라진 휴대폰이
  // 남긴 attach 가 붙어 있어도 새로 연 화면이 붙게 넘겨받는다(--takeover). herdr 0.9.3 실측: 옵션은 terminal_id 뒤에만 받는다 —
  // 앞에 두면 "unknown option: <terminal_id>"로 끝난다.
  const [file, argv] = herdr.herdrCommand(['terminal', 'attach', g.terminal, '--takeover'], t.session)
  return { rows: g.rows, cols: g.cols, file, argv, env: {} }
}
const sizeNow = async (t) => {
  if (!isCore(t)) { const g = await geometryOf(t); return [g.rows, g.cols] }
  const p = await coreLive(t)
  if (!p) throw Object.assign(new Error('terminal not found'), { code: 'no_session' })
  return [p.t.rows, p.t.cols]
}
const FOLLOW_MS = 1000
// 열린 흐름에 보내는 ping 간격. 쓰지 않는 연결은 상대가 사라져도(휴대폰이 TCP 를 닫지 못하고 끊김) 알 길이 없다.
const PING_MS = 15_000
const STOP_MS = Number(process.env.WHOSUP_TEST_STOP_MS) || 2000   // 흐름을 끝낼 때 도우미(그 안의 attach 까지)가 끝나기를 기다리는 한도. 넘으면 SIGKILL.
// 도우미를 SIGKILL 하면 파이썬의 정리(attach 끄기)가 돌지 않아, SIGTERM 을 무시하는 attach 가 고아로 남는다(공개 CI 느린 macOS 실측).
// 그래서 도우미의 자식(attach — pty.fork 로 새 세션이라 프로세스 그룹으로는 닿지 않는다)을 먼저 SIGKILL 한 뒤 도우미를 죽인다.
function killHelper(child) {
  try { for (const pid of execFileSync('pgrep', ['-P', String(child.pid)], { encoding: 'utf8', timeout: 1000, killSignal: 'SIGKILL' }).split(/\s+/).filter(Boolean)) { try { process.kill(Number(pid), 'SIGKILL') } catch {} } } catch {}
  try { child.kill('SIGKILL') } catch {}
}
const RESTORE_MS = 500   // 크기를 되돌린 뒤 터미널이 다시 그린 출력을 기다리는 한도
const streams = new Map()   // 흐름 id → { child, rowId, t, rows, cols, bytes, res, open, claimed, home, stop }
const within = (p, ms) => new Promise((resolve) => { const timer = setTimeout(() => resolve(false), ms); p.then(() => { clearTimeout(timer); resolve(true) }) })

// onClose(bytes): 흐름이 끝날 때 한 번, 그동안 터미널에 넘긴 바이트 수(기록용 — 내용은 남기지 않는다).
export async function streamLive(t, req, res, { onClose = (/** @type {number} */ _bytes) => {}, pingMs = PING_MS } = {}) {
  if (isWindows()) return { ok: false, code: 'unsupported' }
  if (live.size >= MAX_LIVE) return { ok: false, code: 'busy' }
  // 자리를 await 앞에서 잡는다(동시에 온 요청이 상한을 넘지 않게). 끊김도 await 앞에서 듣는다 — 크기를 읽는 사이에 브라우저가
  // 끊으면 close가 이미 지나가 버려, 뒤에 단 리스너로는 띄운 attach를 영영 끄지 못한다(리뷰 2026-11-16, Node 26 실측).
  const slot = {}
  live.add(slot)
  let gone = false
  const onGone = () => { gone = true }
  req.on('close', onGone)
  let g
  try { g = await attachPlan(t) } catch (err) { live.delete(slot); req.off('close', onGone); throw err }
  // 같은 터미널에 이미 붙은 흐름(다른 화면이나 사라진 휴대폰)이 있으면 먼저 끝내고(그 창은 reason "taken" 을 받는다) 그 attach 가
  // 끝나기를 기다린 뒤에 붙는다 — herdr 는 터미널 하나에 attach 하나만 받는다. 기다리는 사이 새로 붙은 흐름도 끝낸다(마지막
  // 확인과 아래 등록 사이에는 await 가 없다). 앱 세션(hc attach)은 여러 화면이 함께 붙을 수 있어 그대로 둔다.
  if (!isCore(t)) for (let old; (old = [...streams.values()].filter((s) => lockOf(s.t) === lockOf(t))).length;) await Promise.all(old.map((s) => s.stop('taken')))
  if (gone || req.destroyed || res.destroyed) { live.delete(slot); return { ok: true, streaming: false } }
  const child = spawn('python3', ['-c', PTY_PY, String(g.rows), String(g.cols), g.file, ...g.argv], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ...g.env } })
  live.delete(slot); live.add(child)
  const exited = new Promise((resolve) => { child.once('exit', resolve); child.once('error', resolve) })
  // 흐름 id: 창이 친 바이트(termInput)를 이 흐름에만 보내게 한다. 그 세션 줄에 묶인다.
  const id = randomBytes(12).toString('hex')
  const s = { child, rowId: t.row.id, t, rows: g.rows, cols: g.cols, bytes: 0, res, open: true, claimed: false, home: null, stop: null }
  streams.set(id, s)
  child.stdin.on('error', () => {})   // 도우미가 먼저 끝나면 쓰기가 EPIPE 로 실패한다 — 흐름은 exit 로 닫힌다
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
  res.write(`event: size\ndata: ${JSON.stringify({ rows: g.rows, cols: g.cols, stream: id })}\n\n`)
  const writable = () => !res.destroyed && !res.writableEnded
  child.stdout.on('data', (b) => { if (writable()) res.write(`data: ${b.toString('base64')}\n\n`) })
  let following = null
  const follow = setInterval(() => { following ||= keepSize(s).catch(() => {}).finally(() => { following = null }) }, FOLLOW_MS)
  // 살아 있는지 본다: 응답이 끊겼거나, 앞 ping 뒤로 한 번도 비우지 못한 채 쌓이기만 하면(받는 쪽이 사라짐) 끝낸다.
  let stalled = false
  res.on('drain', () => { stalled = false })
  const ping = setInterval(() => {
    if (!writable() || (res.writableNeedDrain && stalled)) return s.stop()
    stalled = res.writableNeedDrain
    try { res.write(': ping\n\n') } catch { s.stop() }
  }, pingMs)
  // 흐름 끝(창이 떠남·attach 가 끝남·다른 화면이 넘겨받음 등 어느 길이든 한 번): 창에 end 를 쓰고, 도우미의 입력을 닫아
  // attach 를 끝내고 그것이 끝나기를 기다린다(STOP_MS, 넘으면 SIGKILL). python3가 없거나 띄우지 못해도(error) 여기로 온다.
  let stopping = null
  s.stop = (reason = null) => (stopping ||= (async () => {
    clearInterval(follow); clearInterval(ping); s.open = false
    if (streams.get(id) === s) { streams.delete(id); onClose(s.bytes) }
    // 넘겨받은 화면은 자기 크기로 붙는다 — 그때는 되돌리지 않는다.
    if (s.claimed && reason !== 'taken' && child.exitCode === null && child.signalCode === null) await restoreSize(s)
    if (writable()) { try { res.write(`event: end\ndata: ${JSON.stringify(reason ? { reason } : {})}\n\n`); res.end() } catch {} }
    try { child.stdin.end() } catch {}
    if (!(await within(exited, STOP_MS))) killHelper(child)
    live.delete(child)
  })())
  const end = () => { s.stop() }
  child.on('error', end)
  child.on('exit', end)
  req.off('close', onGone)
  req.on('close', end); res.on('close', end)
  return { ok: true, streaming: true }
}
// 그 터미널의 지금 크기로 PTY 를 맞추고, 바뀌었으면 창에도 알린다.
async function keepSize(s) {
  const [rows, cols] = await sizeNow(s.t)
  if (!s.open || s.claimed || (rows === s.rows && cols === s.cols)) return
  s.rows = rows; s.cols = cols
  s.child.stdin.write(sizeFrame(rows, cols))
  s.res.write(`event: size\ndata: ${JSON.stringify({ rows, cols })}\n\n`)
}
// 크기를 가져갔던 흐름이 끝날 때: attach 는 떠난 뒤에도 마지막 크기를 터미널에 남긴다(QA 실측: 휴대폰을 닫은 뒤에도 36x42 — 그 폭에서는
// 질문 끝줄이 꺾여 입력 필요를 놓친다). 끝내기 전에 원래 크기(herdr 는 배치 크기, 앱 세션은 가져가기 전 크기)를 한 번 보내고,
// 터미널이 다시 그린 출력이 오면(최대 RESTORE_MS) 끝낸다.
async function restoreSize(s) {
  try {
    const [rows, cols] = isCore(s.t) ? s.home : await sizeNow(s.t)
    if (rows === s.rows && cols === s.cols) return
    const redrawn = new Promise((resolve) => s.child.stdout.once('data', resolve))
    s.child.stdin.write(sizeFrame(rows, cols))
    await within(redrawn, RESTORE_MS)
  } catch {}
}
const streamOf = (t, stream) => { const s = typeof stream === 'string' && /^[a-f0-9]{24}$/.test(stream) ? streams.get(stream) : null; return s && s.rowId === t.row.id && s.open ? s : null }
// 창이 터미널 크기를 가져간다(사람이 치기 시작했거나 창 크기가 바뀜). 이후에는 그 터미널 크기를 따라가지 않는다.
export function termResize(t, stream, rows, cols) {
  const ok = (n, max) => Number.isInteger(n) && n >= 2 && n <= max
  if (typeof stream !== 'string' || !/^[a-f0-9]{24}$/.test(stream) || !ok(rows, 500) || !ok(cols, 1000)) return { ok: false, code: 'bad_request' }
  const s = streamOf(t, stream)
  if (!s) return { ok: false, code: 'no_stream' }
  if (!s.claimed) s.home = [s.rows, s.cols]
  s.claimed = true; s.rows = rows; s.cols = cols
  s.child.stdin.write(sizeFrame(rows, cols))
  return { ok: true }
}
export const MAX_INPUT = 1000   // 창은 500자씩 나눠 보낸다(본문 한도 BODY_MAX 4096바이트 안에 든다)
// 터미널 탭에서 친 바이트를 그대로 넘긴다. 사람이 화면을 보며 치는 실제 터미널이라 질문·확인 창 검사를 하지 않는다(채팅 입력창과 다르다).
// 그 세션 줄의 흐름에만 들어간다.
// 방향키만 든 조각(herdr 세션): herdr attach 는 프로그램이 켠 커서 모드(DECCKM — less·vim 등)를 창에 알리지 않는다. 그래서 창은
// 늘 CSI(ESC [ A)를 보내는데, 그 모드의 프로그램은 SS3(ESC O A)만 받는다(데스크톱 QA D6). herdr pane send-keys 는 그 pane 의 모드대로
// 바꿔 넣는다(herdr 0.9.3 실측: up → 모드 꺼짐 1b5b41, 켜짐 1b4f41) — 그리로 보낸다. 수식키가 붙은 방향키(ESC [1;2A)는 두 모드에서
// 같은 바이트라, 글자가 섞인 조각은 뒤바뀜 없이 그대로 attach 로 넘긴다. 창은 조각을 하나씩 보내고 답을 기다린다(popTermFlush).
const ARROWS = /^(?:\x1b[[O][ABCD])+$/
const ARROW_KEY = { A: 'up', B: 'down', C: 'right', D: 'left' }
export async function termInput(t, stream, data) {
  if (typeof stream !== 'string' || !/^[a-f0-9]{24}$/.test(stream) || typeof data !== 'string' || !data || data.length > MAX_INPUT) return { ok: false, code: 'bad_request' }
  const s = streamOf(t, stream)
  if (!s) return { ok: false, code: 'no_stream' }
  const body = Buffer.from(data, 'utf8')
  if (!isCore(t) && ARROWS.test(data)) {
    try { await run(['pane', 'send-keys', t.pane, ...[...data.matchAll(/\x1b[[O]([ABCD])/g)].map((m) => ARROW_KEY[m[1]])], t.session) } catch { return { ok: false, code: 'pane_error' } }
    s.bytes += body.length
    return { ok: true }
  }
  s.bytes += body.length
  s.child.stdin.write(frame('d', body))
  return { ok: true }
}
export const liveCount = () => live.size
// 보드를 끌 때(bin/whosup.mjs 의 SIGTERM·SIGINT): 열린 흐름을 창을 닫을 때와 같은 길(s.stop)로 끝낸다 — 크기를 가져간 터미널은 원래
// 크기로 되돌리고, 도우미가 STOP_MS 안에 끝나지 않으면 SIGKILL. 도우미에 SIGTERM 을 바로 보내면 파이썬이 정리(attach 끄기) 없이 죽어
// SIGTERM 을 무시하는 attach 가 ppid 1 로 남고, 크기도 창 크기로 남았다(격리 rig 실측: 클라이언트 없는 herdr 데스크 30x80).
export async function stopAllLive() { await Promise.all([...streams.values()].map((s) => s.stop())) }

// ── 대화 보기: 에이전트가 디스크에 남긴 대화 기록을 읽어 채팅 말풍선으로 ─────────────
// 오비스도 채팅 화면을 이렇게 만든다(기록을 읽고, 화면 읽기는 선택지·승인 같은 지금 상태에만 쓴다).
// 기록을 말풍선·칩으로 바꾸는 일은 에이전트 어댑터(providers/)가 한다. 대화 기능이 꺼진 에이전트·기록이 없는 세션은 chat:false로 답하고 화면은 터미널 탭을 쓴다.
export const CHAT_TAIL_BYTES = 1_500_000
export const CHAT_STEP_BYTES = 2_000_000
export const CHAT_KEEP = 80
// after: 지난번에 읽은 끝 위치(바이트). 없거나 파일이 줄었으면 끝에서 CHAT_TAIL_BYTES만 다시 읽는다(reset:true).
export function readChat(row, after) {
  const ad = providerOf(row)
  const { file, why } = ad?.caps.chat ? chatSourceOf(row) : {}
  // why: 대화를 읽지 않는 까닭(어댑터가 아는 경우만 — 창의 대화 탭이 그 한 줄을 보인다)
  if (!file) return { ok: true, chat: false, ...(why ? { reason: why } : {}) }
  const size = statSync(file).size
  const fresh = !Number.isInteger(after) || after < 0 || after > size
  // 처음 읽기: 끝 1.5MB에 말풍선이 없으면(큰 줄 하나 안에서 시작 등) 6MB·24MB로 넓혀 다시 본다.
  if (fresh) for (const tail of [CHAT_TAIL_BYTES, 6_000_000, 24_000_000]) {
    const r = readChatRange(ad, file, Math.max(0, size - tail), size, true)
    if (r.messages.length || size - tail <= 0) return r
  }
  return readChatRange(ad, file, after, Math.min(size, after + CHAT_STEP_BYTES), false)
}
function readChatRange(ad, file, from, to, fresh) {
  let text = readRange(file, from, to)
  if (fresh && from > 0) text = text.slice(text.indexOf('\n') + 1)          // 잘린 첫 줄은 버린다
  const cut = text.lastIndexOf('\n')                                          // 아직 쓰는 중인 마지막 줄은 다음에 읽는다
  // 한 줄이 이어 읽기 한도(2MB)보다 크면 줄 끝이 안 보여 영영 멈춘다 — 그 조각은 건너뛴다(다음 조각의 앞부분은 깨진 줄이라 버려진다).
  if (cut < 0) return { ok: true, chat: true, reset: fresh, messages: [], offset: !fresh && to - from >= CHAT_STEP_BYTES ? to : (fresh ? from : from) }
  const done = text.slice(0, cut + 1)
  const offset = to - Buffer.byteLength(text.slice(cut + 1))
  const lines = done.split('\n')
  let messages = ad.chatFromLines(lines)
  if (fresh) messages = messages.slice(-CHAT_KEEP)
  if (!ad.caps.stats) return { ok: true, chat: true, reset: fresh, messages, offset }
  const meta = ad.metaFromLines(lines); delete meta.skills
  return { ok: true, chat: true, reset: fresh, messages, offset, meta }
}

// ── 첨부: 브라우저가 올린 파일을 임시 폴더에 두고 그 절대 경로를 돌려준다. 화면은 그 경로를 메시지에 넣어 보낸다
// (Claude Code는 메시지 속 파일 경로를 읽고, 이미지 경로는 이미지로 붙인다). 세션 폴더(작업 저장소)에는 쓰지 않는다.
export const UPLOAD_MAX = 20 * 1024 * 1024
// 사용자마다 따로(리눅스의 공용 /tmp에서 다른 사용자가 같은 이름을 먼저 만들어 가로채지 못하게). 내 것인지·링크가 아닌지 확인한다.
export const attachDir = () => join(tmpdir(), `whosup-attach-${typeof process.getuid === 'function' ? process.getuid() : 'u'}`)
export const ATTACH_KEEP_MS = 7 * 24 * 3600 * 1000
function ownDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = lstatSync(dir)
  if (!st.isDirectory() || st.isSymbolicLink() || (typeof process.getuid === 'function' && st.uid !== process.getuid())) throw Object.assign(new Error('attach dir not owned'), { code: 'attach_dir' })
  chmodSync(dir, 0o700)
}
let sweptAt = 0
function sweepAttach() {
  if (Date.now() - sweptAt < 3600000) return
  sweptAt = Date.now()
  try { for (const d of readdirSync(attachDir())) { const p = join(attachDir(), d); try { if (Date.now() - statSync(p).mtimeMs > ATTACH_KEEP_MS) rmSync(p, { recursive: true, force: true }) } catch {} } } catch {}
}
export const safeName = (n) => String(n || 'file').normalize('NFC').replace(/[\/\\\0\r\n]/g, '_').replace(/^\.+/, '_').slice(-120) || 'file'
export function saveUpload(name, buf) {
  ownDir(attachDir()); sweepAttach()
  const dir = join(attachDir(), new Date().toISOString().slice(0, 10))
  ownDir(dir)
  const path = join(dir, `${randomBytes(4).toString('hex')}-${safeName(name)}`)
  writeFileSync(path, buf, { mode: 0o600 })
  return path
}
// 동시에 받는 본문은 4개까지(첨부·음성 합쳐) — 큰 본문이 한꺼번에 메모리에 쌓이지 않게.
let receiving = 0
export const RECEIVE_MAX = 4
export function readUpload(req, max = UPLOAD_MAX) {
  if (receiving >= RECEIVE_MAX) return Promise.reject(Object.assign(new Error('busy'), { code: 'busy' }))
  receiving++
  return readUpload0(req, max).finally(() => { receiving-- })
}
function readUpload0(req, max) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > max) return reject(Object.assign(new Error('too large'), { code: 'body_too_large' }))
    const chunks = []; let size = 0, over = false
    req.on('data', (c) => { if (over) return; size += c.length; if (size <= max) { chunks.push(c); return } over = true; chunks.length = 0; req.pause(); reject(Object.assign(new Error('too large'), { code: 'body_too_large' })) })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

// ── @파일: 세션 폴더 안의 파일 이름 찾기. git 저장소면 git이 아는 파일(무시 목록 제외), 아니면 얕게 훑는다.
export const FILES_MAX = 30
const fileCache = new Map()   // cwd → { at, list }
function listFiles(cwd) {
  const hit = fileCache.get(cwd)
  if (hit && Date.now() - hit.at < 15000) return Promise.resolve(hit.list)
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', timeout: 4000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => {
      let list
      if (!err) list = out.split('\n').filter(Boolean).slice(0, 50000)
      else {
        list = []
        const walk = (dir, rel, depth) => {
          if (depth > 4 || list.length > 5000) return
          let ents = []; try { ents = readdirSync(dir, { withFileTypes: true }) } catch { return }
          for (const e of ents) {
            if (e.name.startsWith('.') || e.name === 'node_modules') continue
            const r = rel ? `${rel}/${e.name}` : e.name
            if (e.isDirectory()) walk(join(dir, e.name), r, depth + 1); else list.push(r)
          }
        }
        walk(cwd, '', 0)
      }
      fileCache.set(cwd, { at: Date.now(), list })
      resolve(list)
    })
  })
}
// 순위: 파일 이름이 검색어로 시작 > 파일 이름에 포함 > 경로에 포함 > 글자가 차례로 들어 있음. 같으면 짧은 경로 먼저.
export function rankFiles(list, q) {
  const s = String(q || '').toLowerCase()
  if (!s) return list.slice(0, FILES_MAX)
  const scored = []
  for (const f of list) {
    const lf = f.toLowerCase(), base = lf.slice(lf.lastIndexOf('/') + 1)
    let score = base.startsWith(s) ? 0 : base.includes(s) ? 1 : lf.includes(s) ? 2 : -1
    if (score < 0) { let i = 0; for (const ch of lf) if (ch === s[i]) i++; if (i === s.length) score = 3 }
    if (score >= 0) scored.push([score, f.length, f])
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, FILES_MAX).map((x) => x[2])
}
export async function findFiles(row, q) {
  if (!row.cwd || !existsSync(row.cwd)) return { ok: true, files: [] }
  return { ok: true, cwd: row.cwd, files: rankFiles(await listFiles(row.cwd), q) }
}

// ── 음성 입력: 브라우저가 녹음한 소리를 이 컴퓨터의 whisper로 글자로 바꾼다(소리는 밖으로 나가지 않는다).
// mlx_whisper(애플 실리콘) > whisper(openai-whisper) 순서로 찾는다. 둘 다 없으면 화면이 브라우저 음성 인식으로 넘어간다.
// 보드가 로그인 항목(launchd)으로 뜨면 PATH가 짧으므로 흔한 설치 위치도 함께 본다. WHOSUP_STT_BIN으로 직접 지정할 수 있다.
export const STT_MAX = 25 * 1024 * 1024
export const STT_TIMEOUT_MS = 90000
let sttBusy = false, sttFound
const STT_DIRS = () => [...String(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin'),
  ...(() => { try { return readdirSync(join(homedir(), 'Library', 'Python')).map((v) => join(homedir(), 'Library', 'Python', v, 'bin')) } catch { return [] } })()].filter(Boolean)
export function sttEngine() {
  if (sttFound !== undefined) return sttFound
  const own = process.env.WHOSUP_STT_BIN
  if (own && existsSync(own)) return (sttFound = { kind: /mlx/.test(own) ? 'mlx' : 'whisper', bin: own })
  for (const [kind, name] of [['mlx', 'mlx_whisper'], ['whisper', 'whisper']]) for (const d of STT_DIRS()) { const p = join(d, name); if (existsSync(p)) return (sttFound = { kind, bin: p }) }
  return (sttFound = null)
}
export const sttModel = (kind) => process.env.WHOSUP_STT_MODEL || (kind === 'mlx' ? 'mlx-community/whisper-large-v3-turbo' : 'turbo')
export const sttLang = (l) => (/^[a-z]{2}$/.test(String(l || '')) ? l : null)
// 미리 띄운 변환기(mlx): 모델을 읽어 둔 파이썬 프로세스가 요청 하나를 바꾸고 끝난다. 요청마다 mlx_whisper 를 새로 띄우면
// 파이썬 기동·모델 읽기에 2.3~4.9초가 들었고, 녹음을 시작할 때 띄워 둔 프로세스는 3초 말을 0.45초에 바꿨다(2026-11-28 M1 Ultra 실측).
// 한 프로세스가 둘째 요청을 바꾸면 다른 앱이 GPU 를 쓰는 동안 Metal 'Internal Error (00000206)' 로 죽었다(4번 중 3번) — 그래서 한 번만 쓴다.
// temperature=0 은 명령(mlx_whisper CLI)과 같다(기본값의 온도 되풀이·best_of 묶음 디코딩도 같은 오류를 냈다).
// 말이 끝나자마자 녹음이 멈추면 마지막 음절을 잃기 쉬워 0.5초 무음을 붙여 바꾼다. 표준 출력에는 응답 줄만, 라이브러리가 찍는 글은 표준 오류로.
const STT_WORKER_PY = `import json, os, sys
out = os.fdopen(os.dup(1), 'w'); os.dup2(2, 1); sys.stdout = sys.stderr
import mlx.core as mx
from mlx_whisper.audio import SAMPLE_RATE, load_audio
from mlx_whisper.transcribe import ModelHolder, transcribe
model = sys.argv[1]
ModelHolder.get_model(model, mx.float16)
out.write(json.dumps({'ready': True}) + '\\n'); out.flush()
q = json.loads(sys.stdin.readline())
try:
    audio = mx.concatenate([load_audio(q['file']), mx.zeros(SAMPLE_RATE // 2, dtype=mx.float32)])
    r = transcribe(audio, path_or_hf_repo=model, language=q.get('lang'), condition_on_previous_text=False, temperature=0)
    a = {'ok': True, 'text': str(r['text'])}
except Exception as e:
    a = {'ok': False, 'error': str(e)[:200]}
out.write(json.dumps(a, ensure_ascii=False) + '\\n'); out.flush()
`
// 띄워 두고 쓰지 않은 변환기는 5분 뒤 내린다(모델이 메모리를 1.6GB 남짓 쓴다).
export const STT_IDLE_MS = 5 * 60 * 1000
// mlx_whisper 는 설치된 파이썬의 스크립트다: 첫 줄(#!)이 그 파이썬이다. 파이썬이 아니면 미리 띄우지 않고 명령만 쓴다.
export function sttPython(/** @type {string} */ bin) {
  let head = ''
  try { head = readFileSync(bin, 'utf8').slice(0, 300).split('\n')[0] } catch { return null }
  const m = head.match(/^#!\s*(\S+)(?:\s+(\S+))?/)
  if (!m) return null
  if (/(^|\/)python[\d.]*$/.test(m[1])) return [m[1]]
  return /(^|\/)env$/.test(m[1]) && /^python[\d.]*$/.test(m[2] || '') ? [m[1], m[2]] : null
}
// 첫 줄 {ready:true} 다음에 요청 한 줄({file,lang})을 받아 답 한 줄({ok,text|error})을 쓰고 끝나는 프로세스.
// 준비 전에 온 요청은 준비되면 보낸다. 답 전에 죽거나(Metal 오류 등) 시간을 넘기면 실패로 돌려준다.
export function sttWorker(/** @type {string} */ cmd, /** @type {string[]} */ args, /** @type {NodeJS.ProcessEnv} */ env) {
  const child = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'ignore'] })
  let dead = false, used = false
  /** @type {(m: any) => void} */ let answer = () => {}
  /** @type {(err: Error) => void} */ let fail = () => {}
  /** @type {() => void} */ let up = () => {}
  /** @type {(err: Error) => void} */ let down = () => {}
  const ready = new Promise((resolve, reject) => { up = () => resolve(undefined); down = reject })
  ready.catch(() => {})
  /** @type {NodeJS.Timeout | undefined} */ let idle
  const end = (/** @type {Error} */ err) => {
    if (dead) return
    dead = true; clearTimeout(idle); down(err); fail(err)
    try { child.kill('SIGKILL') } catch {}
  }
  idle = setTimeout(() => end(new Error('stt_idle')), STT_IDLE_MS); idle.unref()
  child.on('error', end); child.on('exit', () => end(new Error('stt_worker_exited'))); child.stdin.on('error', end)
  createInterface({ input: child.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line) } catch { return }
    if (m?.ready === true) up(); else answer(m)
  })
  return {
    fresh: () => !dead && !used,
    close: () => end(new Error('stt_closed')),
    /** @returns {Promise<string>} */
    run(/** @type {string} */ file, /** @type {string | null} */ lang, /** @type {number} */ timeoutMs) {
      if (dead || used) return Promise.reject(new Error('stt_worker_used'))
      used = true; clearTimeout(idle)
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => end(new Error('stt_timeout')), timeoutMs)
        fail = (err) => { clearTimeout(timer); reject(err) }
        answer = (m) => {
          clearTimeout(timer); fail = () => {}
          if (m?.ok === true) resolve(String(m.text ?? '')); else reject(new Error(String(m?.error || 'stt_failed')))
        }
        ready.then(() => { if (!dead) child.stdin.write(`${JSON.stringify({ file, lang })}\n`) }, () => {})
      })
    },
  }
}
/** @type {ReturnType<typeof sttWorker> | null} */
let sttLive = null
const sttEnv = () => ({ ...process.env, PATH: [...new Set([...STT_DIRS()])].join(':') })   // ffmpeg를 찾게
function sttWorkerOf(/** @type {{ kind: string, bin: string }} */ eng) {
  if (eng.kind !== 'mlx') return null
  if (sttLive?.fresh()) return sttLive
  const py = sttPython(eng.bin)
  return (sttLive = py ? sttWorker(py[0], [...py.slice(1), '-c', STT_WORKER_PY, sttModel('mlx')], sttEnv()) : null)
}
// 녹음을 시작할 때(GET /api/stt) 미리 띄워 둔다 — 말하는 동안 모델을 읽는다.
export function sttWarm() { const eng = sttEngine(); if (eng) sttWorkerOf(eng) }
// 한도(timeoutMs)는 녹음 하나에 한 번이다: 변환기가 쓴 시간을 빼고 남은 만큼만 명령에 준다. 변환기가 답 없이 한도를 다 쓰면 명령으로 다시
// 하지 않는다 — 명령에 다시 한도를 주면 녹음 하나가 두 배(180초)를 기다렸다(재검토 RG-6).
export async function transcribe(buf, ext, lang, timeoutMs = STT_TIMEOUT_MS) {
  const eng = sttEngine()
  if (!eng) return { ok: false, code: 'no_stt' }
  if (sttBusy) return { ok: false, code: 'busy' }
  sttBusy = true
  const dir = join(tmpdir(), `whosup-stt-${randomBytes(4).toString('hex')}`)
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, `in.${/^[a-z0-9]{2,5}$/.test(ext) ? ext : 'webm'}`)
    writeFileSync(file, buf, { mode: 0o600 })
    const l = sttLang(lang)
    const started = Date.now()
    const live = sttWorkerOf(eng)
    if (live) {
      try { return { ok: true, text: (await live.run(file, l, timeoutMs)).replace(/\s+/g, ' ').trim(), engine: eng.kind } }
      catch (err) { live.close(); if (err.message === 'stt_timeout') throw err }   // 변환기가 답 없이 죽었으면 이번에는 명령으로 바꾼다
    }
    const left = timeoutMs - (Date.now() - started)
    if (left <= 0) throw new Error('stt_timeout')
    const args = eng.kind === 'mlx'
      ? [file, '--model', sttModel('mlx'), '-f', 'txt', '-o', dir, '--output-name', 'out', '--condition-on-previous-text', 'False', ...(l ? ['--language', l] : [])]
      : [file, '--model', sttModel('whisper'), '--output_format', 'txt', '--output_dir', dir, ...(l ? ['--language', l] : [])]
    const env = sttEnv()
    await new Promise(/** @param {(value?: void) => void} resolve */ (resolve, reject) => execFile(eng.bin, args, { timeout: left, killSignal: 'SIGKILL', env, maxBuffer: 8 * 1024 * 1024 }, (err) => (err ? reject(err) : resolve())))
    const out = readdirSync(dir).find((f) => f.endsWith('.txt'))
    const text = out ? readFileSync(join(dir, out), 'utf8').replace(/\s+/g, ' ').trim() : ''
    return { ok: true, text, engine: eng.kind }
  } catch (err) { return { ok: false, code: 'stt_failed', message: String(err.message).slice(0, 200) } }
  finally { sttBusy = false; try { rmSync(dir, { recursive: true, force: true }) } catch {} }
}

// ── 세션 설정(모델·effort·울트라코드·권한 모드): Claude Code 화면을 사람처럼 조작한다 ─────────────
// 전역 기본값을 바꾸지 않는 길만 쓴다(2026-11-17 실측): /model·/effort는 인자 없이 고르기 화면을 열고 화살표로 옮긴 뒤 's'(이 세션만).
// 인자를 붙인 '/effort high'·고르기 화면의 숫자·Enter는 ~/.claude/settings.json 기본값을 바꾸므로 절대 보내지 않는다.
// 울트라코드는 '/effort ultracode on|off'가 늘 이 세션만이다. 권한 모드는 shift+tab 순환으로 목표가 화면에 보일 때까지.
// 한 세션에는 한 번에 한 조작만(잠금). 키를 몰아 보내면 일부가 사라지므로 사이를 둔다. 일하는 중(working)에는 하지 않는다.
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))
// 고정 대기 대신 화면이 바뀔 때까지 짧게 다시 읽는다(한 번 읽기 ~10ms). 바뀌면 TUI가 다음 키를 받을 틈(SETTLE)만 두고 돌아간다.
// A timeout is not a match. Recheck after settling, too.
const SETTLE = 120
async function waitScreen(t, pred, max = 3000) {
  const end = Date.now() + Math.min(max, t.waitMs ?? max); let scr = ''
  for (;;) {
    scr = await screen(t)
    if (pred(scr)) { await sleepMs(SETTLE); scr = await screen(t); return { matched: pred(scr), screen: scr } }
    if (Date.now() >= end) return { matched: false, screen: scr }
    await sleepMs(70)
  }
}
async function matchedScreen(t, pred, max = 3000) {
  const r = await waitScreen(t, pred, max)
  if (!r.matched) fail('not_found')
  return r.screen
}
const promptHas = (cmd) => (scr) => { const l = scr.split('\n').reverse().find((x) => /^\s*❯(\s|$)/.test(x) && !/^\s*❯\s*\d+\./.test(x)); return !!l && l.replace(/^\s*❯\s?/, '').trim() === cmd }
const plain = (s) => stripVTControlCharacters(String(s)).replace(/\r/g, '').split('\n').map((l) => l.trimEnd()).join('\n')
const locks = new Map()
async function locked(key, fn) {
  if (locks.get(key)) return { ok: false, code: 'busy' }
  locks.set(key, true)
  try { return await fn() } catch (err) {
    if (guardedCodes.has(err.code)) return { ok: false, code: err.code }
    throw err
  } finally { locks.delete(key) }
}
async function screen(t) { return dropRightRule(plain(isCore(t) ? await coreRead(t) : await run(['pane', 'read', t.pane, '--source', 'visible'], t.session, 3000))) }
// 화면 오른쪽에 세로선이 서 있는 경우(Claude Code 가 오른쪽 자리를 나눌 때): 줄 끝을 보는 판정(질문 탭 줄·안내 줄·입력창)이
// 그 선 때문에 어긋나지 않게, 같은 표시 열에 여러 줄 서 있는 끝의 │ 를 판정용 화면에서만 지운다(실측 2026-11-27: 200열 화면의 111열).
// 보여 주는 화면과 키에 붙는 화면 지문(readScreen)은 원래 그대로다.
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}]/u
const cells = (s) => { let n = 0; for (const ch of s) n += WIDE.test(ch) ? 2 : 1; return n }
export function dropRightRule(text) {
  const lines = text.split('\n'), count = new Map()
  for (const l of lines) if (/\s│$/.test(l)) { const w = cells(l); count.set(w, (count.get(w) || 0) + 1) }
  const [col, n] = [...count].sort((a, b) => b[1] - a[1])[0] || []
  if (!n || n < 3) return text
  return lines.map((l) => (/\s│$/.test(l) && cells(l) === col ? l.slice(0, -1).trimEnd() : l)).join('\n')
}
const key = (t, k, matches = null) => writeInput(t, 'send-keys', k, matches)
const text = (t, s, matches = null) => writeInput(t, 'send-text', s, matches)

const hash = (s) => createHash('sha256').update(s).digest('hex')
// 답 단추: 그 에이전트가 질문을 읽을 수 있을 때(caps.ask)만. 화면 지문(screen_gen)과 질문 열쇠(question_key)는 에이전트와 상관없이 여기서 붙인다.
function askOf(scr, state) {
  if (state.status !== 'blocked' || !state.incarnation || !capsOf(state).ask) return null
  const q = providerOf(state).askFromScreen(scr)
  return q && { ...q, question_key: hash(`${state.incarnation}\n${q.kind}\n${q.question}`), screen_gen: hash(scr) }
}

async function promptNow(t) {
  const before = await liveTarget(t)
  const scr = await screen(t)
  const after = await liveTarget(t)
  if (before.identity !== after.identity || before.status !== after.status) return { state: after, scr, ask: null }
  return { state: after, scr, ask: askOf(scr, after) }
}

const press = (t, k) => (isCore(t) ? coreWrite(t, 'send-keys', k) : run(['pane', 'send-keys', t.pane, k], t.session))
export async function answer(t, body) {
  return locked(lockOf(t), async () => {
    if ((body.cancel === true) === Number.isInteger(body.choice)) return { ok: false, code: 'bad_choice' }
    const current = await promptNow(t)
    if (current.state.status !== 'blocked') return { ok: false, code: 'not_asking' }
    if (!current.ask || current.ask.question_key !== body.question_key || current.ask.screen_gen !== body.screen_gen) return { ok: false, code: 'prompt_changed' }
    if (body.cancel !== true && !current.ask.options.some((o) => o.number === body.choice)) return { ok: false, code: 'bad_choice' }
    // Final fresh check under the same pane lock, immediately before the single requested key.
    const fresh = await promptNow(t)
    if (!fresh.ask || fresh.ask.question_key !== body.question_key || fresh.ask.screen_gen !== body.screen_gen) return { ok: false, code: 'prompt_changed' }
    await press(t, body.cancel === true ? 'esc' : String(body.choice))
    if (body.cancel === true) return { ok: true, confirmed: false }
    // 숫자 하나가 고르고 바로 제출하는 에이전트(OMO 질문 창)는 여기서 끝난다 — 더 누를 키가 없다.
    if (providerOf(fresh.state)?.answerBy === 'number') return { ok: true, confirmed: true }
    const after = await promptNow(t)
    // A changed screen could be the next question or an approval. Never auto-confirm it.
    if (!after.ask || after.ask.question_key !== body.question_key || after.ask.screen_gen !== body.screen_gen
      || !new RegExp(`^\\s*❯\\s*${body.choice}\\.\\s`, 'm').test(after.scr)) return { ok: true, confirmed: false }
    const last = await promptNow(t)
    if (!last.ask || last.ask.question_key !== body.question_key || last.ask.screen_gen !== body.screen_gen) return { ok: true, confirmed: false }
    await press(t, 'enter')
    return { ok: true, confirmed: true }
  })
}

export const MODES = { bypass: /bypass permissions on/, auto: /auto mode on/, manual: /manual mode on/, acceptEdits: /accept edits on/, plan: /plan mode on/ }
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
// 화면에서 지금 상태 읽기: 권한 모드(맨 아래 줄), effort·울트라코드(입력창 윗테두리), 모델(대화 기록의 마지막 모델·'Set model to').
// 대화 본문에 같은 낱말이 있어도 속지 않게 화면 아래쪽(입력창 테두리부터)만 본다. 모드는 맨 아래 몇 줄, effort·울트라코드는 테두리 줄(▔ 또는 ─로 시작).
export function parseScreen(scr) {
  const lines = scr.split('\n').filter((l) => l.trim())
  const tail = lines.slice(-4)
  let mode = null
  for (const [k, re] of Object.entries(MODES)) if (tail.some((l) => re.test(l))) { mode = k; break }
  const borders = lines.slice(-12).filter((l) => /^\s*[▔─━]{3}/.test(l))
  let effort = null, ultracode = false
  for (const b of borders) {
    const eff = b.match(/\b(low|medium|high|xhigh|max)\b\s*·\s*(?:ultracode|\/effort)/); if (eff) effort = eff[1]
    if (/·\s*ultracode\s*·|[─▔]\s*ultracode\s*[─▔]/.test(b)) ultracode = true
  }
  return { mode, effort, ultracode }
}
// 고르기 화면이 아직 열려 있는가(실패 뒤 정리용).
const PICKER = /Enter to confirm · s for this session|Enter to set as default|s to use this session only|Switch model\?|Esc to cancel/
export const pickerOpen = (scr) => PICKER.test(scr.split('\n').slice(-16).join('\n'))
export function modelLabel(id) {
  if (!id) return null
  const s = String(id).replace(/^claude-ocx-[a-z0-9]+--/, '').replace(/\[1m\]$/, '')
  const m = s.match(/^claude-([a-z]+)-(\d+)-(\d+)/i)
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : s
}
export async function readState(t, row) {
  const { scr, state, ask } = await promptNow(t)
  const status = state.status
  let model = null, fromLog = {}
  const ad = providerOf(row), file = ad?.caps.model ? transcriptOf(row) : null
  if (file) { const size = statSync(file).size; const lines = readRange(file, Math.max(0, size - 1_500_000), size).split('\n'); model = ad.modelFromLines(lines); fromLog = ad.effortFromLines(lines) }
  const sc = parseScreen(scr)
  // 화면에 보이면 화면이 정본, 안 보이면 대화 기록의 마지막 변경. 울트라코드는 화면 표식이 없으면 기록의 마지막 값.
  return { ok: true, mode: sc.mode, effort: sc.effort || fromLog.effort || null, ultracode: sc.ultracode || (fromLog.ultracode ?? false), model, modelLabel: modelLabel(model), status, claude: state.provider === 'claude', agent_caps: { ...capsOf(state) }, ask,
    ...(isCore(t) ? { can_submit: ['idle', 'working', 'done'].includes(state.raw) } : {}) }
}

async function setMode(t, target) {
  if (!MODES[target]) return { ok: false, code: 'bad_request' }
  let previousScreen = await screen(t)
  const start = parseScreen(previousScreen).mode
  if (!start) return { ok: false, code: 'not_found' }
  if (start === target) return { ok: true, mode: start }
  // 한 바퀴(최대 6번) 돌며 찾는다. 순환에 없는 모드(예: 권한 우회 없이 시작한 세션의 bypass)면 처음 모드로 되돌려 놓는다 —
  // 더 느슨한 모드로 남지 않게.
  let prev = start
  for (let i = 0; i < 6; i++) {
    await key(t, 'shift+tab', (sc) => sc === previousScreen)
    previousScreen = await matchedScreen(t, (sc) => parseScreen(sc).mode !== prev, 1500)
    const cur = parseScreen(previousScreen).mode
    prev = cur
    if (cur === target) return { ok: true, mode: cur }
    if (cur === start) return { ok: false, code: 'not_reached' }
  }
  for (let i = 0; i < 6; i++) { const sc = await screen(t); const m0 = parseScreen(sc).mode; if (m0 === start) break; await key(t, 'shift+tab', (fresh) => fresh === sc); await matchedScreen(t, (fresh) => parseScreen(fresh).mode !== m0, 1500) }
  return { ok: false, code: parseScreen(await screen(t)).mode === start ? 'not_reached' : 'mode_lost' }
}
// 명령 한 줄 치기. herdr 는 글을 치고 입력창에 그대로 보인 뒤 Enter. 앱(herdr-core)은 붙여넣고 Enter 를 코어 한 요청(terminal.send)으로
// 한다 — 코어가 치기 직전에 상태(if)를 다시 보고, 그 앞에서 화면이 처음 본 그대로인지 확인한다(2026-11-27 실측: 앱의 Claude 에 '/model' 을
// 이렇게 보내면 고르기 화면이 열리고, 열려 있는 동안 코어는 idle 로 알린다). 고르기 화면 안의 키는 아래처럼 한 키씩, 화면에 묶어 보낸다.
async function runCommand(t, cmd) {
  if (isCore(t)) return writeInput(t, 'submit', cmd, (sc) => sc === t.initialScreen)
  await text(t, cmd, (sc) => sc === t.initialScreen); await matchedScreen(t, promptHas(cmd), 1500); await key(t, 'enter', promptHas(cmd))
}
async function setUltracode(t, on) {
  const cmd = `/effort ultracode ${on ? 'on' : 'off'}`
  await runCommand(t, cmd)
  const st = parseScreen(await matchedScreen(t, (sc) => parseScreen(sc).ultracode === on, 3000))
  return st.ultracode === on ? { ok: true, ultracode: on } : { ok: false, code: 'not_applied' }
}
async function openPicker(t, cmd) {
  await runCommand(t, cmd)
  return matchedScreen(t, (sc) => pickerOpen(sc) || /Select model/.test(sc), 3000)
}
async function setEffort(t, target) {
  const want = EFFORTS.indexOf(target); if (want < 0) return { ok: false, code: 'bad_request' }
  let scr = await openPicker(t, '/effort')
  const cur = () => {
    const lines = scr.split('\n'), i = lines.findIndex((l) => l.includes('▲')), lab = lines.slice(i + 1).find((l) => /low\s+medium/.test(l))
    if (i < 0 || !lab) return -1
    const col = lines[i].indexOf('▲'), pos = EFFORTS.map((e) => lab.indexOf(e))
    let best = -1, d = 1e9; pos.forEach((p, k) => { const c = p + Math.floor(EFFORTS[k].length / 2); if (p >= 0 && Math.abs(c - col) < d) { d = Math.abs(c - col); best = k } })
    return best
  }
  let at = cur()
  if (at < 0) return { ok: false, code: 'not_found' }
  for (let n = 0; n < 6 && at !== want; n++) { const was = at; await key(t, at < want ? 'right' : 'left', (sc) => sc === scr); scr = await matchedScreen(t, (sc) => { scr = sc; return cur() !== was }, 1500); at = cur() }
  if (at !== want) return { ok: false, code: 'not_reached' }
  await text(t, 's', (sc) => sc === scr)
  // 확인: 테두리 표시가 목표이거나, 방금 나온 결과 줄이 'Set effort level to <목표>'.
  const applied = (sc) => !pickerOpen(sc) && (parseScreen(sc).effort === target || new RegExp(`Set effort level to ${target}\\b`).test(sc))
  const after = await matchedScreen(t, applied, 3000)
  return parseScreen(after).effort === target || new RegExp(`Set effort level to ${target}\\b`).test(after) ? { ok: true, effort: target } : { ok: false, code: 'not_applied' }
}
async function setModel(t, target) {
  const want = String(target || '').toLowerCase(); if (!/^[a-z0-9 .-]{2,30}$/.test(want)) return { ok: false, code: 'bad_request' }
  let scr = await openPicker(t, '/model')
  // 고르기 화면의 번호 줄. 번호 없는 줄(▸ More models — Claude Code 2.1.332 실측)은 고를 수 없다: 끝까지 훑으며 내려가면 강조가 그 줄로
  // 가서 번호가 사라지고 's' 도 먹지 않는다. 그래서 목표 줄의 번호를 먼저 찾고 그 번호로 곧장 간다. 숫자·Enter는 누르지 않는다(전역 기본값 저장).
  const rows = () => { const i = scr.lastIndexOf('Select model'); return i < 0 ? [] : [...scr.slice(i).matchAll(/^\s*(❯\s*)?(\d+)\.\s+([^\n✔]+?)\s*(✔)?\s{2,}/gm)].map((m) => ({ n: Number(m[2]), name: m[3].trim().toLowerCase(), on: Boolean(m[1]) })) }
  const at = () => rows().find((r) => r.on)?.n ?? null
  const goal = rows().find((r) => r.name.startsWith(want))
  if (!goal || at() === null) return { ok: false, code: goal ? 'not_found' : 'not_reached' }
  for (let n = 0; n < 9 && at() !== goal.n; n++) {
    const was = at(); await key(t, was < goal.n ? 'down' : 'up', (sc) => sc === scr)
    scr = await matchedScreen(t, (sc) => { scr = sc; const x = at(); return x !== null && x !== was }, 1500)
  }
  if (at() !== goal.n) return { ok: false, code: 'not_reached' }
  await text(t, 's', (sc) => sc === scr)
  // 대화가 길면 "Switch model?"(캐시가 다시 읽힌다) 확인이 한 번 더 뜬다. 강조된 줄이 'Yes, switch'일 때만 Enter — 이 Enter는 기본값 저장이 아니다(실측).
  let after = await matchedScreen(t, (sc) => /Switch model\?|for this session only/.test(sc), 3000)
  if (/Switch model\?/.test(after)) {
    if (!/❯\s*1\.\s*Yes, switch/.test(after)) return { ok: false, code: 'not_applied' }
    const confirmation = after
    await key(t, 'enter', (sc) => sc === confirmation); after = await matchedScreen(t, (sc) => /for this session only/.test(sc), 4000)
  }
  const ok = /for this session only/.test(after)
  return ok ? { ok: true, model: goal.name } : { ok: false, code: 'not_applied' }
}
export async function control(t, row, kind, value, { waitMs = 3000 } = {}) {
  if (!capsOf(row).control) return { ok: false, code: 'unsupported' }
  return locked(lockOf(t), async () => {
    const gate = await inputGate(t, true)
    if (!gate.ok) return { ok: false, code: gate.code }
    if (!capsOf(gate).control) return { ok: false, code: 'unsupported' }
    t = { ...t, identity: gate.identity, control: true, waitMs }
    const scr = await screen(t)
    t.initialScreen = scr
    if ((!scr.trim() || activeDialogText(scr, gate.status)) && !bareInput(scr)) return { ok: false, code: 'prompt_blocked' }
    // 입력창에 사람이 쓰다 만 글이 있으면 건드리지 않는다(명령이 그 글 뒤에 붙는다).
    const prompt = scr.split('\n').reverse().find((l) => /^❯\s/.test(l) || /^❯$/.test(l.trim()))
    // 새 Claude 세션의 입력창에는 흐린 안내 문구(Try "how do I log an error?")가 떠 있다. 글자만 읽으면 쓰다 만 글과 같아 보여
    // 설정이 늘 draft 로 거절됐다(2026-11-27 실측, Claude Code 2.1.332). 그 꼴 하나만 빈 입력으로 본다.
    const typed = prompt ? prompt.replace(/^❯\s?/, '').trim() : ''
    if (typed && !/^Try "[^"\n]+"$/.test(typed)) return { ok: false, code: 'draft' }
    if (!['mode', 'ultracode', 'effort', 'model'].includes(kind)) return { ok: false, code: 'bad_request' }
    let r
    try {
      if (kind === 'mode') r = await setMode(t, value)
      else if (kind === 'ultracode') r = await setUltracode(t, value === true || value === 'on')
      else if (kind === 'effort') r = await setEffort(t, value)
      else r = await setModel(t, value)
    } catch (err) { r = { ok: false, code: guardedCodes.has(err.code) ? err.code : 'pane_error', message: String(err.message).slice(0, 200) } }
    // 고르다 실패하면 열어 둔 고르기 화면을 닫는다(Esc = 취소, 아무것도 저장하지 않는다). 열린 채 두면 다음 글이 그 화면으로 간다.
    if (!r.ok && (kind === 'model' || kind === 'effort')) {
      try { const sc = await screen(t); if (pickerOpen(sc) || /Select model/.test(sc)) await key(t, 'esc') } catch {}
    }
    return { ...r, state: await readState(t, row) }
  })
}

// ── '/' 목록: 그 에이전트의 어댑터가 만든다(이름 = '/' 뒤에 넣을 글). 에이전트를 모르는 칸(셸·확인 전)은 지금까지처럼 Claude 목록에서 스킬만 뺀 것을 받는다.
export function listCommands(row) {
  const ad = providerOf(row)
  return { ok: true, commands: ad?.caps.commands ? ad.listCommands(row, transcriptOf(row)) : claude.listCommands(row, null) }
}
