#!/usr/bin/env node
// codex SessionStart 훅: 이 codex 가 도는 herdr 칸(HC_SESSION·HC_TERMINAL_ID)과 지금 대화 id 를 짝지어 적는다.
// whosup 의 codex 해석기(src/runtime/sessions.mjs codex)가 이 기록과 그 칸에서 살아 있는 codex 프로세스로 대화 id 를 확정한다.
//
// 받는 것: stdin JSON { session_id, transcript_path, cwd, hook_event_name, source, … }, 환경 HC_SESSION·HC_TERMINAL_ID(·HC_TERMINAL_SOCKET).
// 적는 곳: $WHOSUP_AGENT_SESSIONS_DIR(기본 ~/.local/state/whosup-agent-sessions)/codex/<HC_SESSION>/<HC_TERMINAL_ID>.json
//          = { session_id, cwd, transcript_path, source, event, at, ppid, hook_ppid } — 임시 파일에 쓴 뒤 이름을 바꿔 원자적으로.
// ppid = 이 훅을 띄운 codex 프로세스(사이에 셸이 끼면 그 셸의 부모). hook_ppid = 이 프로세스의 바로 위.
//
// 공용 데몬(app-server)·`codex exec` 가 띄운 훅은 적지 않는다(그 칸의 대화가 아니다).
// 약속: 늘 빨리 0 으로 끝나고 stdout·stderr 에 아무것도 쓰지 않는다(훅 출력이 codex 동작을 바꾸지 않게). HC_* 가 없거나 이상하면 아무것도 하지 않는다.
import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SEG = /^[A-Za-z0-9._-]{1,128}$/
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const done = () => process.exit(0)
// 무슨 일이 있어도 3초 안에 끝낸다(stdin 이 닫히지 않는 경우 포함).
setTimeout(done, 3000).unref()

const okSeg = (v) => typeof v === 'string' && SEG.test(v) && v !== '.' && v !== '..'
const session = process.env.HC_SESSION
const terminal = process.env.HC_TERMINAL_ID
if (!okSeg(session) || !okSeg(terminal) || process.stdin.isTTY) done()

// pid 의 { ppid, args(실행 인자 한 줄) } | null
function psLine(pid) {
  try {
    const m = /^\s*(\d+)\s+(.*)$/.exec(execFileSync('/bin/ps', ['-ww', '-o', 'ppid=,args=', '-p', String(pid)], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).trim())
    return m ? { ppid: Number(m[1]), args: m[2].trim() } : null
  } catch { return null }
}
// 훅을 띄운 codex 의 { pid, args }: 바로 위가 셸(sh -c 로 띄운 경우)이면 그 위. args 는 읽지 못하면 null.
function agent() {
  const p = process.ppid
  const me = psLine(p)
  const first = me ? basename(me.args.split(/\s+/)[0] || '').replace(/^-/, '') : ''
  if (me && SHELLS.has(first) && me.ppid > 1) { const up = psLine(me.ppid); return { pid: me.ppid, args: up ? up.args : null } }
  return { pid: p, args: me ? me.args : null }
}
// 칸의 대화형 codex 가 아닌 것이 띄운 훅은 적지 않는다: 공용 데몬(app-server — HC_* 를 처음 띄운 칸에서 물려받아 다른 칸의 대화도 여기로 온다)과
// `codex exec`(칸 안에서 에이전트 도구가 돌린 비대화 실행). 읽지 못하면(ps 실패) 적고, 해석기가 다시 가린다.
function notPaneTui(args) {
  if (!args) return false
  const w = args.split(/\s+/)
  const i = w.slice(0, 3).findIndex((x) => /^codex(\.js|\.mjs)?$/.test(basename(x)))
  if (i < 0) return false
  const rest = w.slice(i + 1)
  return rest.includes('app-server') || rest.includes('--managed-daemon') || rest.includes('exec') || rest.includes('e')
}

function write(input) {
  let o
  try { o = JSON.parse(input) } catch { return }
  if (!o || typeof o !== 'object' || !UUID.test(o.session_id || '')) return
  const str = (v, n = 4096) => (typeof v === 'string' && !/[\0]/.test(v) ? v.slice(0, n) : null)
  const a = agent()
  if (notPaneTui(a.args)) return
  const rec = { session_id: o.session_id, cwd: str(o.cwd), transcript_path: str(o.transcript_path), source: str(o.source, 64), event: str(o.hook_event_name, 64),
    at: new Date().toISOString(), ppid: a.pid, hook_ppid: process.ppid }
  const root = process.env.WHOSUP_AGENT_SESSIONS_DIR || join(homedir(), '.local', 'state', 'whosup-agent-sessions')
  const dir = join(root, 'codex', session)
  const file = join(dir, `${terminal}.json`)
  const tmp = `${file}.${process.pid}.tmp`
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 })
    renameSync(tmp, file)
  } catch { try { rmSync(tmp, { force: true }) } catch {} }
}

const chunks = []
let size = 0
process.stdin.on('data', (c) => { size += c.length; if (size <= 1024 * 1024) chunks.push(c) })
process.stdin.on('end', () => { try { write(Buffer.concat(chunks).toString('utf8')) } catch {} done() })
process.stdin.on('error', done)
