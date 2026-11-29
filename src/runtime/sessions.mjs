// 터미널에서 도는 에이전트 프로세스 → 그 대화 id(provider별 해석기). 답을 정하지 못하면 null — 추측하지 않는다.
//
// 규칙은 Ovis(MIT License, © 2026 devswha)의 server/claude-store.ts:767-848(Claude pid 기록의 procStart 대조)과
// server/omo.ts:249-280(omo holder 파일)을 Node 로 다시 짠 것이다. 코드를 옮겨 오지 않았고 규칙만 따랐다.
//
// 해석기 하나 = provider 하나: { resolve(ctx), exists(id), liveHolders(id), convCwd(id), lastPrompt(id) }
//   resolve(ctx)  → { sid, direct, version? } | null. direct = 그 순간 살아 있는 프로세스의 기록을 시작 시각까지 맞춰 확인했다.
//                   (실행 인자에서 읽었거나 옛 모양 기록이라 확인하지 못했으면 direct:false — 판에 보이기는 하지만 재부팅 자동 재개의 근거가 못 된다)
//   liveHolders   → 'held'(살아 있는 프로세스가 그 대화를 쥐고 있다) | 'free'(없다) | 'unknown'(기록을 읽지 못했거나 모양이 다르다 — 부르는 쪽은 건너뛴다)
//   ctx = { pids:[fg, pid, …자손 6단(가까운 순)], cwd, argv, fgArgv, session(코어 이름 = HC_SESSION), terminal(주소 = HC_TERMINAL_ID) }
//   resolve 가 답을 못 하면 null 또는 { sid:null, why } (why 는 판에 남겨 재부팅 복구의 '확인 필요' 이유로 쓴다 — codex 'daemon'·'no_record')
// 프로세스 시작 시각은 `TZ=UTC LC_ALL=C ps -o pid=,lstart=`로 읽는다. Claude 의 procStart 는 UTC 글자다 — 로컬 시각으로 읽으면 늘 어긋난다
// (실측 pid 50394: KST "Sun Nov 29 00:07:03" / UTC "Sat Nov 28 15:07:03").
import { execFile, execFileSync } from 'node:child_process'
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWindows } from '../platform.mjs'
import { loadSqlite } from '../sqlite.mjs'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const ID_RE = { claude: UUID, omo: UUID, grok: UUID, agy: UUID, codex: UUID }

// ── 격리 손잡이(시험·격리 실행) ──
export const claudeProjectsDir = () => process.env.CLAUDE_PROJECTS_DIR || join(homedir(), '.claude', 'projects')
export const claudeSessionsDir = () => join(dirname(claudeProjectsDir()), 'sessions')
// omo 의 기록 폴더: OMO_CODING_AGENT_DIR → SENPI_CODING_AGENT_DIR → PI_CODING_AGENT_DIR → ~/.omo/agent (그 아래 sessions/)
export const omoAgentDir = () => process.env.OMO_CODING_AGENT_DIR || process.env.SENPI_CODING_AGENT_DIR || process.env.PI_CODING_AGENT_DIR || join(homedir(), '.omo', 'agent')
export const omoSessionsDir = () => join(omoAgentDir(), 'sessions')
// grok 의 집: GROK_HOME → ~/.grok (그 아래 active_sessions.json·sessions/<URL 인코딩 cwd>/<id>/)
export const grokHome = () => process.env.GROK_HOME || join(homedir(), '.grok')
// agy(Antigravity CLI)의 폴더: AGY_CLI_DIR → ~/.gemini/antigravity-cli (presence/<id>.lock·conversations/<id>.db·conversation_summaries.db)
export const agyDir = () => process.env.AGY_CLI_DIR || join(homedir(), '.gemini', 'antigravity-cli')
// codex 의 집: CODEX_HOME → ~/.codex (state_<n>.sqlite 의 threads·thread-writer-locks/<id>.lock)
export const codexHome = () => process.env.CODEX_HOME || join(homedir(), '.codex')
// 칸 ↔ 대화 기록(scripts/codex-session-hook.mjs 가 쓴다): WHOSUP_AGENT_SESSIONS_DIR → ~/.local/state/whosup-agent-sessions
export const agentSessionsDir = () => process.env.WHOSUP_AGENT_SESSIONS_DIR || join(homedir(), '.local', 'state', 'whosup-agent-sessions')

// ── 프로세스 시작 시각 ──
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 }
// "Sat Nov 28 15:07:03 2026"(공백 수가 달라도 된다)를 UTC 로 읽은 ms. 모양이 다르면 null.
export function parseLstart(s) {
  const m = /^\s*[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})\s*$/.exec(String(s || ''))
  if (!m || !(m[1] in MON)) return null
  return Date.UTC(Number(m[6]), MON[m[1]], Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]))
}
// ps 실행기(시험이 바꿔 끼운다): (pids) → Promise<문자열 | null>. null = ps 를 돌리지 못했다.
// macOS ps 는 `-p a,b` 처럼 pid 를 여럿 주면 부하가 클 때 12~16초 걸린다(2026-11-29 맥스튜디오 실측, 프로세스 1,600개·부하 30:
// `-p 하나` 0.00초, `-ax` 전체 목록 0.04초). 그래서 전체 목록을 한 번 읽고 부르는 쪽이 필요한 pid 만 고른다.
const runPs = (_pids) => new Promise((resolve) => execFile('/bin/ps', ['-axo', 'pid=,lstart='],
  { encoding: 'utf8', timeout: 3000, maxBuffer: 16 * 1024 * 1024, killSignal: 'SIGKILL', env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } },
  // 없는 pid 가 섞이면 ps 는 1로 끝나지만 있는 pid 의 줄은 그대로 낸다. 실행 자체가 실패했을 때(ENOENT·시간 초과)만 null.
  (err, out) => resolve(err && typeof err.code !== 'number' ? null : String(out || ''))))
let psExec = runPs
export const _setPsExec = (fn) => { psExec = fn || runPs; startCache.clear() }
// 살아 있는 pid 의 시작 시각은 그 프로세스가 사는 동안 바뀌지 않으므로 수집 간격(3초)보다 넉넉히 둔다 — claude 칸마다 수집마다 ps 를 띄우지 않게.
// pid 가 그 사이 재사용돼도 시작 시각 대조(procStart)가 어긋나 그 기록을 확정하지 않을 뿐이다(30초 뒤 다시 읽는다). 없는 pid 는 짧게 둔다.
const START_TTL_MS = 30000
const MISS_TTL_MS = 3000
const startCache = new Map()   // pid → { at, ms(null = 그 프로세스가 없다) }
// pid 들의 시작 시각(UTC ms). 돌려주는 Map 에 없는 pid = 프로세스가 없다. ps 를 돌리지 못했으면 null(모른다).
export async function startTimes(pids, now = Date.now()) {
  const want = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))]
  const out = new Map()
  const miss = []
  for (const p of want) { const hit = startCache.get(p); if (hit && now - hit.at < (hit.ms != null ? START_TTL_MS : MISS_TTL_MS)) { if (hit.ms != null) out.set(p, hit.ms) } else miss.push(p) }
  if (!miss.length) return out
  if (isWindows()) return null
  const text = await psExec(miss)
  if (text == null) return null
  const got = new Map()
  for (const line of text.split('\n')) { const m = /^\s*(\d+)\s+(.+)$/.exec(line); if (m) got.set(Number(m[1]), parseLstart(m[2])) }
  for (const p of miss) { const ms = got.get(p) ?? null; startCache.set(p, { at: now, ms }); if (ms != null) out.set(p, ms) }
  if (startCache.size > 4000) startCache.clear()
  return out
}
// pid 들의 실행 인자(ps args, 공백으로 이은 한 줄). 돌려주는 Map 에 없는 pid = 프로세스가 없다. ps 를 돌리지 못했으면 null.
// codex 는 훅을 띄운 프로세스가 칸의 TUI 인지(공용 데몬 app-server·`codex exec` 가 아닌지) 이것으로 가린다. 시험이 실행기를 바꿔 끼운다.
const runPsArgs = (_pids) => new Promise((resolve) => execFile('/bin/ps', ['-axww', '-o', 'pid=,args='],
  { encoding: 'utf8', timeout: 3000, maxBuffer: 16 * 1024 * 1024, killSignal: 'SIGKILL', env: { ...process.env, LC_ALL: 'C' } },
  (err, out) => resolve(err && typeof err.code !== 'number' ? null : String(out || ''))))
let psArgsExec = runPsArgs
export const _setPsArgsExec = (fn) => { psArgsExec = fn || runPsArgs }
export async function procArgs(pids) {
  const want = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))]
  if (!want.length) return new Map()
  if (isWindows()) return null
  const text = await psArgsExec(want)
  if (text == null) return null
  const out = new Map()
  for (const line of text.split('\n')) { const m = /^\s*(\d+)\s+(.*)$/.exec(line); if (m && want.includes(Number(m[1]))) out.set(Number(m[1]), m[2].trim()) }
  return out
}
export async function startOf(pid) { const m = await startTimes([pid]); return m ? (m.get(pid) ?? null) : undefined }

// ── 프로세스가 연 파일(lsof) ──
// grok(보조)·agy 는 살아 있는 프로세스가 연 파일로 대화 id 를 안다. lsof 는 수집마다 칸마다 띄우지 않게 짧게 기억한다.
// 실행기(시험이 바꿔 끼운다): (args) → Promise<문자열 | null>. 찾은 것이 없으면 lsof 는 1로 끝난다(빈 글자) — 실행 자체가 실패했을 때만 null.
const LSOF_BIN = () => ['/usr/sbin/lsof', '/usr/bin/lsof'].find((p) => existsSync(p)) || 'lsof'
const runLsof = (args) => new Promise((resolve) => execFile(LSOF_BIN(), args, { encoding: 'utf8', timeout: 4000, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 },
  (err, out) => resolve(err && typeof err.code !== 'number' ? null : String(out || ''))))
let lsofExec = runLsof
const lsofCache = new Map()   // 열쇠 → { at, val }
const LSOF_TTL_MS = 8000
export const _setLsofExec = (fn) => { lsofExec = fn || runLsof; lsofCache.clear() }
// -F 출력(p<pid> / n<이름> 줄)을 [{ pid, name }] 로.
function parseLsofF(text) {
  const out = []
  let pid = null
  for (const line of String(text).split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && Number.isInteger(pid)) out.push({ pid, name: line.slice(1) })
  }
  return out
}
// pid 들이 연 파일: [{ pid, name }] | null(lsof 를 돌리지 못했다).
export async function openFiles(pids, now = Date.now()) {
  const want = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))].sort((a, b) => a - b)
  if (!want.length) return []
  if (isWindows()) return null
  const key = `p:${want.join(',')}`
  const hit = lsofCache.get(key)
  if (hit && now - hit.at < LSOF_TTL_MS) return hit.val
  const text = await lsofExec(['-nPbw', '-a', '-p', want.join(','), '-Fpn'])
  const val = text == null ? null : parseLsofF(text)
  if (lsofCache.size > 500) lsofCache.clear()
  lsofCache.set(key, { at: now, val })
  return val
}
// 그 파일을 지금 연 프로세스들의 pid: number[] | null(lsof 를 돌리지 못했다). 기억하지 않는다(재부팅 복구가 넣기 직전에 다시 묻는다).
export async function fileHolders(path) {
  if (isWindows()) return null
  const text = await lsofExec(['-nPbw', '-Fp', '--', path])
  if (text == null) return null
  return [...new Set(String(text).split('\n').filter((l) => /^p\d+$/.test(l)).map((l) => Number(l.slice(1))))]
}

// ── 이번 부팅 시각 ──
// macOS: sysctl kern.boottime "{ sec = 1795827509, usec = … }", 리눅스: /proc/stat btime. 모르면 null(재부팅 복구가 돌지 않는다).
// WHOSUP_BOOT_AT_MS 로 정할 수 있다(격리 실행·시험).
let bootOverride = null
export const _setBootAt = (ms) => { bootOverride = ms ?? null }
let bootMemo = undefined
export function bootAtMs() {
  if (bootOverride != null) return bootOverride
  const env = Number(process.env.WHOSUP_BOOT_AT_MS)
  if (Number.isFinite(env) && env > 0) return env
  if (bootMemo !== undefined) return bootMemo
  bootMemo = null
  try {
    if (process.platform === 'darwin') {
      const m = /sec\s*=\s*(\d+)/.exec(execFileSync('/usr/sbin/sysctl', ['-n', 'kern.boottime'], { encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL' }))
      if (m) bootMemo = Number(m[1]) * 1000
    } else if (process.platform === 'linux') {
      const m = /^btime\s+(\d+)/m.exec(readFileSync('/proc/stat', 'utf8'))
      if (m) bootMemo = Number(m[1]) * 1000
    }
  } catch {}
  return bootMemo
}
// omo 가 적는 bootAtMs 는 초 단위로 반올림돼 있다: 2초 안이면 같은 부팅이다.
export const sameBoot = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 2000

// ── 파일 읽기 도우미 ──
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return undefined } }
const listDir = (p) => { try { return readdirSync(p) } catch { return [] } }
function headText(path, bytes) {
  const fd = openSync(path, 'r')
  try { const buf = Buffer.alloc(Math.min(bytes, fstatSync(fd).size)); readSync(fd, buf, 0, buf.length, 0); return buf.toString('utf8') } finally { closeSync(fd) }
}
function tailText(path, bytes) {
  const fd = openSync(path, 'r')
  try { const size = fstatSync(fd).size, len = Math.min(bytes, size), buf = Buffer.alloc(len); readSync(fd, buf, 0, len, size - len); return buf.toString('utf8') } finally { closeSync(fd) }
}
// 파일의 [from, to) 바이트. 보드 안 창과 에이전트 어댑터가 대화 기록을 조각으로 이어 읽을 때 쓴다.
export function readRange(path, from, to) {
  const fd = openSync(path, 'r')
  try { const buf = Buffer.alloc(Math.max(0, to - from)); readSync(fd, buf, 0, buf.length, from); return buf.toString('utf8') } finally { closeSync(fd) }
}
// 기록을 앞에서부터 줄 단위로 훑어 pred 를 만족하는 JSON 줄이 하나라도 있는가(찾으면 바로 멈춘다). 앞뒤 몇 KB 만 보면 첫 대화 줄이
// 큰 메타 줄(attachment·api-request) 뒤에 있는 기록을 '대화 없음'으로 잘못 본다(S0 t3f: 첫 user 줄 81KB, 끝 64KB 는 메타 줄뿐).
// 수십 MB 기록도 1MB 씩 읽어 메모리는 가장 긴 줄만큼만 쓰고, pre(글자 표식)를 통과한 줄만 JSON 으로 읽는다.
export function someJsonLine(path, pre, pred, chunk = 1 << 20) {
  const fd = openSync(path, 'r')
  const test = (b) => {
    if (b[0] !== 0x7b) return false   // '{'
    const l = b.toString('utf8')
    if (!pre.test(l)) return false
    try { return Boolean(pred(JSON.parse(l))) } catch { return false }
  }
  try {
    const buf = Buffer.alloc(chunk)
    let parts = [], pos = 0, n
    while ((n = readSync(fd, buf, 0, chunk, pos)) > 0) {
      pos += n
      const data = buf.subarray(0, n)
      let start = 0, nl
      while ((nl = data.indexOf(10, start)) !== -1) {
        const piece = data.subarray(start, nl)
        if (test(parts.length ? Buffer.concat([...parts, piece]) : piece)) return true
        parts = []; start = nl + 1
      }
      if (start < n) parts.push(Buffer.from(data.subarray(start)))
    }
    return parts.length ? test(Buffer.concat(parts)) : false
  } finally { closeSync(fd) }
}
const CLAUDE_CONV_RE = /"type":\s*"(user|assistant)"/
export const claudeHasConversation = (file) => someJsonLine(file, CLAUDE_CONV_RE, (o) => o.type === 'user' || o.type === 'assistant')
const jsonLines = (text) => text.split('\n').map((l) => { if (!l.startsWith('{')) return null; try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
const oneLine = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 200)
// 다른 프로그램의 sqlite 를 읽기 전용으로 한 번 묻는다: 행들 | null(파일이 없거나 열지·묻지 못했다). 열어 둔 채로 두지 않는다.
const sqlite = await loadSqlite().catch(() => null)
function sqliteAll(path, sql, params = []) {
  if (!sqlite || !existsSync(path)) return null
  let db = null
  try { db = new sqlite.DatabaseSync(path, { readOnly: true }); return db.prepare(sql).all(...params) } catch { return null } finally { try { db?.close() } catch {} }
}

// ── Claude Code ─────────────────────────────────────────────────────
// 프로세스마다 <config>/sessions/<pid>.json = { pid, sessionId, procStart(UTC 글자), kind, version, … }. 프로세스가 끝나면 지워진다.
// 실행 인자에서만 읽는 진짜 옵션: `--resume <id>`, `-r <id>`, `--session-id <id>`(또는 `=<id>`). 셸 한 줄(zsh -ic "…")은 따옴표 앞까지만.
const SHELLS = new Set(['zsh', 'bash', 'sh', 'fish', 'nu', 'dash', 'ksh', 'tcsh', 'csh', 'pwsh', 'powershell', 'cmd', 'elvish', 'xonsh'])
const SID_FLAGS = ['--resume', '-r', '--session-id']
function sidFromWords(words) {
  for (let i = 0; i < words.length; i++) {
    if (SID_FLAGS.includes(words[i]) && UUID.test(words[i + 1] || '')) return words[i + 1]
    const m = /^(?:--resume|--session-id)=(.+)$/.exec(words[i])
    if (m && UUID.test(m[1])) return m[1]
  }
  return null
}
export function sidFromArgv(argv = []) {
  if (!Array.isArray(argv)) return null
  const direct = sidFromWords(argv)
  if (direct) return direct
  const c = argv.findIndex((a, i) => i > 0 && /^-[a-z]*c$/.test(a))
  if (c < 0 || typeof argv[c + 1] !== 'string' || !SHELLS.has(basename(String(argv[0])).replace(/^-/, ''))) return null
  return sidFromWords(argv[c + 1].split(/['"\\`$]/)[0].trim().split(/\s+/))
}
const claudePidFile = (pid) => join(claudeSessionsDir(), `${pid}.json`)
// 대화 기록 파일 찾기(30초 기억 — 없음은 기억하지 않는다).
const claudeFileMemo = new Map()
function claudeFile(id) {
  if (!UUID.test(id || '')) return null
  const hit = claudeFileMemo.get(id)
  if (hit && Date.now() - hit.at < 30000 && existsSync(hit.file)) return hit.file
  const root = claudeProjectsDir()
  for (const d of listDir(root)) { const p = join(root, d, `${id}.jsonl`); if (existsSync(p)) { claudeFileMemo.set(id, { at: Date.now(), file: p }); return p } }
  return null
}
export const claude = {
  async resolve(ctx) {
    const pids = (ctx.pids || []).filter((p) => Number.isInteger(p) && p > 0)
    let starts = null, asked = false
    for (const pid of pids) {
      const o = readJson(claudePidFile(pid))
      if (!o || typeof o !== 'object' || !UUID.test(o.sessionId || '')) continue
      // 하위 claude(Bash 도구의 `claude -p`, 작업자)는 대화형이 아니다: 그 기록은 이 터미널의 대화가 아니다.
      if (o.kind != null && o.kind !== 'interactive') continue
      // procStart 가 없는 옛 모양 기록: 확인할 길이 없다 — 보여 주기만 하고 확정 근거로 쓰지 않는다(direct:false).
      if (o.procStart == null) return { sid: o.sessionId, direct: false, version: typeof o.version === 'string' ? o.version.slice(0, 40) : null }
      if (!asked) { starts = await startTimes(pids); asked = true }
      const want = parseLstart(o.procStart)
      // 시작 시각을 읽지 못했거나(ps 실패) 다르면(그 pid 를 다른 프로세스가 물려받았다) 이 기록은 쓰지 않는다.
      if (starts == null || want == null || starts.get(pid) !== want) continue
      return { sid: o.sessionId, direct: true, version: typeof o.version === 'string' ? o.version.slice(0, 40) : null }
    }
    const sid = sidFromArgv(ctx.fgArgv) || sidFromArgv(ctx.argv)
    return sid ? { sid, direct: false } : null
  },
  exists: (id) => Boolean(claudeFile(id)),
  file: claudeFile,
  async liveHolders(id) {
    if (!UUID.test(id || '')) return 'unknown'
    const recs = []
    for (const f of listDir(claudeSessionsDir())) {
      if (!/^\d+\.json$/.test(f)) continue
      const o = readJson(join(claudeSessionsDir(), f))
      if (o === undefined) continue   // 지워지는 중인 파일
      if (!o || o.sessionId !== id) continue
      if (o.procStart == null || !Number.isInteger(o.pid)) return 'unknown'
      recs.push(o)
    }
    if (!recs.length) return 'free'
    const starts = await startTimes(recs.map((o) => o.pid))
    if (starts == null) return 'unknown'
    return recs.some((o) => starts.get(o.pid) === parseLstart(o.procStart)) ? 'held' : 'free'
  },
  // 대화 기록 줄에 적힌 cwd(처음 나오는 값). 폴더 이름은 거꾸로 풀 수 없어 쓰지 않는다.
  convCwd(id) {
    const f = claudeFile(id); if (!f) return null
    try { for (const o of jsonLines(headText(f, 262144))) if (typeof o.cwd === 'string' && o.cwd.startsWith('/')) return o.cwd } catch {}
    return null
  },
  // 대화 줄(user·assistant)이 있는가, 마지막 수정 시각.
  convInfo(id) {
    const f = claudeFile(id); if (!f) return null
    try {
      return { file: f, mtime: statSync(f).mtimeMs, hasConversation: claudeHasConversation(f) }
    } catch { return null }
  },
}

// ── omo ─────────────────────────────────────────────────────────────
// 대화 기록: <sessions>/--<cwd 인코딩>--/<ISO>_<id>.jsonl, 첫 줄 { type:'session', id, cwd }.
// 살아 있는 프로세스: <sessions>/<폴더>/session-holders/<id>/<pid>.json = { pid, bootAtMs, processStartedAtMs, cwd }.
// /new 때 holder 가 새 id 로 옮겨 가므로 실행 인자보다 holder 가 먼저다. 재부팅으로 강제 종료되면 holder 가 남는다(그 bootAtMs 는 이전 부팅).
export const omoDirName = (cwd) => `--${String(cwd || '').replace(/^\/+/, '').replace(/\/+$/, '').replace(/\//g, '-')}--`
const HOLDER_TTL_MS = 30000
let holderScan = { at: 0, list: null }
export const _resetOmoCache = () => { holderScan = { at: 0, list: null }; omoFileMemo.clear() }
// 모든 holder 파일: [{ id, pid, file, dir }]. 30초 기억.
function allHolders(now = Date.now()) {
  if (holderScan.list && now - holderScan.at < HOLDER_TTL_MS) return holderScan.list
  const list = []
  const root = omoSessionsDir()
  for (const d of listDir(root)) {
    const hroot = join(root, d, 'session-holders')
    for (const id of listDir(hroot)) for (const f of listDir(join(hroot, id))) { const m = /^(\d+)\.json$/.exec(f); if (m) list.push({ id, pid: Number(m[1]), file: join(hroot, id, f), dir: d }) }
  }
  holderScan = { at: now, list }
  return list
}
function holdersIn(dir) {
  const list = []
  const hroot = join(omoSessionsDir(), dir, 'session-holders')
  for (const id of listDir(hroot)) for (const f of listDir(join(hroot, id))) { const m = /^(\d+)\.json$/.exec(f); if (m) list.push({ id, pid: Number(m[1]), file: join(hroot, id, f), dir }) }
  return list
}
const holderOk = (o) => o && Number.isFinite(o.bootAtMs) && Number.isFinite(o.processStartedAtMs) && Number.isInteger(o.pid)
const omoFileMemo = new Map()
function omoFile(id) {
  if (!UUID.test(id || '')) return null
  const hit = omoFileMemo.get(id)
  if (hit && Date.now() - hit.at < 30000 && existsSync(hit.file)) return hit.file
  const root = omoSessionsDir()
  for (const d of listDir(root)) for (const f of listDir(join(root, d))) if (f.endsWith(`_${id}.jsonl`)) { const p = join(root, d, f); omoFileMemo.set(id, { at: Date.now(), file: p }); return p }
  return null
}
const omoHeader = (id) => { const f = omoFile(id); if (!f) return null; try { const o = jsonLines(headText(f, 16384))[0]; return o?.type === 'session' ? o : null } catch { return null } }
export const omo = {
  async resolve(ctx) {
    const pids = (ctx.pids || []).filter((p) => Number.isInteger(p) && p > 0)
    if (!pids.length) return null
    const boot = bootAtMs()
    const want = new Set(pids)
    // 그 폴더의 holder 를 먼저 보고, 없으면 전체(30초 기억)를 본다.
    let cands = ctx.cwd ? holdersIn(omoDirName(ctx.cwd)).filter((h) => want.has(h.pid)) : []
    if (!cands.length) cands = allHolders().filter((h) => want.has(h.pid))
    if (!cands.length) return null
    const starts = await startTimes(cands.map((h) => h.pid))
    if (starts == null) return null
    const hits = []
    for (const h of cands) {
      const o = readJson(h.file)
      if (!holderOk(o) || o.pid !== h.pid || !UUID.test(h.id)) continue
      if (boot != null && !sameBoot(o.bootAtMs, boot)) continue          // 이전 부팅의 남은 holder
      const st = starts.get(h.pid)
      if (st == null || Math.abs(st - o.processStartedAtMs) > 1500) continue   // 그 pid 를 다른 프로세스가 물려받았다
      hits.push({ id: h.id, rank: pids.indexOf(h.pid) })
    }
    hits.sort((a, b) => a.rank - b.rank)
    // 한 프로세스가 두 대화를 쥔 것처럼 보이면(옮겨 가는 순간) 정하지 않는다.
    const top = hits.filter((h) => h.rank === hits[0]?.rank)
    if (!top.length || new Set(top.map((h) => h.id)).size > 1) return null
    return { sid: top[0].id, direct: true }
  },
  exists: (id) => Boolean(omoFile(id)),
  file: omoFile,
  async liveHolders(id) {
    if (!UUID.test(id || '')) return 'unknown'
    const root = omoSessionsDir()
    const recs = []
    for (const d of listDir(root)) {
      const hdir = join(root, d, 'session-holders', id)
      for (const f of listDir(hdir)) {
        if (!/^\d+\.json$/.test(f)) continue
        const o = readJson(join(hdir, f))
        if (o === undefined) continue
        if (!holderOk(o)) return 'unknown'
        recs.push(o)
      }
    }
    const boot = bootAtMs()
    const live = recs.filter((o) => boot == null || sameBoot(o.bootAtMs, boot))
    if (!live.length) return 'free'
    const starts = await startTimes(live.map((o) => o.pid))
    if (starts == null) return 'unknown'
    return live.some((o) => { const st = starts.get(o.pid); return st != null && Math.abs(st - o.processStartedAtMs) <= 1500 }) ? 'held' : 'free'
  },
  convCwd: (id) => { const h = omoHeader(id); return typeof h?.cwd === 'string' && h.cwd.startsWith('/') ? h.cwd : null },
  convInfo(id) {
    const f = omoFile(id); if (!f) return null
    try { return { file: f, mtime: statSync(f).mtimeMs, hasConversation: someJsonLine(f, /"type":\s*"message"/, (o) => o.type === 'message' && ['user', 'assistant'].includes(o.message?.role)) } } catch { return null }
  },
  lastPrompt(id) {
    const f = omoFile(id); if (!f) return null
    try {
      let last = null
      for (const o of jsonLines(tailText(f, 262144))) {
        if (o.type !== 'message' || o.message?.role !== 'user') continue
        const c = o.message.content
        const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join(' ') : ''
        if (oneLine(t)) last = { at: o.timestamp || null, text: oneLine(t) }
      }
      return last
    } catch { return null }
  },
  // 이전 부팅의 남은 holder(재부팅으로 강제 종료된 omo 의 흔적): [{ id, pid, cwd, processStartedAtMs, bootAtMs }]. cwd 를 주면 그 폴더 것만.
  leftovers({ cwd = null } = {}) {
    const boot = bootAtMs()
    const out = []
    for (const h of cwd ? holdersIn(omoDirName(cwd)) : allHolders(0)) {
      const o = readJson(h.file)
      if (!holderOk(o) || !UUID.test(h.id)) continue
      if (boot != null && sameBoot(o.bootAtMs, boot)) continue
      if (cwd && o.cwd !== cwd) continue
      out.push({ id: h.id, pid: o.pid, cwd: o.cwd || null, processStartedAtMs: o.processStartedAtMs, bootAtMs: o.bootAtMs })
    }
    return out
  },
}

// ── grok ────────────────────────────────────────────────────────────
// 살아 있는 프로세스: <grok>/active_sessions.json = [{ session_id, pid, pid_start(µs), cwd, opened_at }]. 프로세스가 죽어도 항목이 남으므로
// pid 가 그 칸의 프로세스(fg·자손)이고, 살아 있고, 시작 시각이 pid_start 와 맞을 때만 확정한다(실측 /tmp/resume-e2e/grok/evidence).
// 보조: 그 칸의 프로세스가 연 sessions/<URL 인코딩 cwd>/<id>/events.jsonl(lsof) — 확인 필요(direct:false)로만 쓴다.
// 대화 기록: sessions/<URL 인코딩 cwd>/<id>/summary.json(info.id·info.cwd)·chat_history.jsonl. 재개: 원래 대화 폴더로 cd 한 뒤 grok --resume <id>
// (처음 보는 폴더는 "Do you trust" 화면이 뜨는데, 대화 폴더는 이미 신뢰한 폴더다).
const grokActivePath = () => join(grokHome(), 'active_sessions.json')
// active_sessions 항목들: 배열 | null(파일 없음) | undefined(읽지 못했다·모양이 다르다)
function grokActive() {
  if (!existsSync(grokActivePath())) return null
  const o = readJson(grokActivePath())
  return Array.isArray(o) ? o.filter((e) => e && typeof e === 'object') : undefined
}
const grokEntryOk = (e) => UUID.test(e.session_id || '') && Number.isInteger(e.pid) && e.pid > 0 && Number.isFinite(e.pid_start)
// ps 의 시작 시각(초 단위로 잘림)과 pid_start(µs)가 같은 프로세스인가
const grokStartMatches = (st, e) => st != null && Math.abs(Math.floor(e.pid_start / 1000) - st) <= 1500
const grokDirMemo = new Map()
function grokDir(id) {
  if (!UUID.test(id || '')) return null
  const hit = grokDirMemo.get(id)
  if (hit && Date.now() - hit.at < 30000 && existsSync(hit.dir)) return hit.dir
  const root = join(grokHome(), 'sessions')
  for (const d of listDir(root)) { const p = join(root, d, id); if (existsSync(join(p, 'summary.json')) || existsSync(join(p, 'chat_history.jsonl'))) { grokDirMemo.set(id, { at: Date.now(), dir: p }); return p } }
  return null
}
export const _resetGrokCache = () => grokDirMemo.clear()
const grokSummary = (id) => { const d = grokDir(id); return d ? readJson(join(d, 'summary.json')) : undefined }
const GROK_EVENTS = /\/sessions\/[^/]+\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/events\.jsonl$/i
export const grok = {
  async resolve(ctx) {
    const pids = (ctx.pids || []).filter((p) => Number.isInteger(p) && p > 0)
    if (!pids.length) return null
    const entries = grokActive()
    const cands = (entries || []).filter((e) => grokEntryOk(e) && pids.includes(e.pid))
    if (cands.length) {
      const starts = await startTimes(cands.map((e) => e.pid))
      if (starts != null) {
        const hits = cands.filter((e) => grokStartMatches(starts.get(e.pid), e)).map((e) => ({ id: e.session_id, rank: pids.indexOf(e.pid) })).sort((a, b) => a.rank - b.rank)
        const top = hits.filter((h) => h.rank === hits[0]?.rank)
        if (top.length && new Set(top.map((h) => h.id)).size === 1) return { sid: top[0].id, direct: true }
        if (top.length) return null   // 한 프로세스가 두 대화로 보인다: 정하지 않는다
      }
    }
    // 보조: 그 칸의 프로세스가 연 events.jsonl(하나로 정해질 때만, 확인 필요)
    const open = await openFiles(pids)
    if (!open) return null
    const root = join(grokHome(), 'sessions')
    const hits = open.map((f) => ({ m: GROK_EVENTS.exec(f.name), f })).filter((x) => x.m && (x.f.name.startsWith(root + '/') || x.f.name.includes('/.grok/sessions/')))
      .map((x) => ({ id: x.m[1], rank: pids.indexOf(x.f.pid) })).sort((a, b) => a.rank - b.rank)
    const top = hits.filter((h) => h.rank === hits[0]?.rank)
    return top.length && new Set(top.map((h) => h.id)).size === 1 ? { sid: top[0].id, direct: false } : null
  },
  exists: (id) => Boolean(grokDir(id)),
  async liveHolders(id) {
    if (!UUID.test(id || '')) return 'unknown'
    const entries = grokActive()
    if (entries === undefined) return 'unknown'
    const recs = (entries || []).filter((e) => e.session_id === id)
    if (!recs.length) return 'free'
    if (!recs.every(grokEntryOk)) return 'unknown'
    const starts = await startTimes(recs.map((e) => e.pid))
    if (starts == null) return 'unknown'
    return recs.some((e) => grokStartMatches(starts.get(e.pid), e)) ? 'held' : 'free'
  },
  // summary.json 의 info.cwd, 없으면 폴더 이름(URL 인코딩이라 그대로 풀린다).
  convCwd(id) {
    const o = grokSummary(id)
    if (typeof o?.info?.cwd === 'string' && o.info.cwd.startsWith('/')) return o.info.cwd
    const d = grokDir(id); if (!d) return null
    try { const c = decodeURIComponent(basename(dirname(d))); return c.startsWith('/') ? c : null } catch { return null }
  },
  convInfo(id) {
    const d = grokDir(id); if (!d) return null
    const chat = join(d, 'chat_history.jsonl')
    try {
      if (!existsSync(chat)) { const st = statSync(join(d, 'summary.json')); return { file: join(d, 'summary.json'), mtime: st.mtimeMs, hasConversation: false } }
      return { file: chat, mtime: statSync(chat).mtimeMs, hasConversation: someJsonLine(chat, /"type":\s*"(user|assistant)"/, (o) => o.type === 'assistant' || (o.type === 'user' && o.prompt_index != null)) }
    } catch { return null }
  },
  lastPrompt(id) {
    const d = grokDir(id); if (!d) return null
    try {
      let last = null
      for (const o of jsonLines(tailText(join(d, 'chat_history.jsonl'), 262144))) {
        if (o.type !== 'user' || o.prompt_index == null) continue
        const c = o.content
        const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join(' ') : ''
        const text = oneLine(String(t).replace(/<\/?user_query>/g, ' '))
        if (text) last = { at: null, text }
      }
      if (last) { const o = grokSummary(id); last.at = typeof o?.last_active_at === 'string' ? o.last_active_at : null }
      return last
    } catch { return null }
  },
}

// ── agy (Antigravity CLI) ───────────────────────────────────────────
// 살아 있는 프로세스: agy 가 지금 연 presence/<id>.lock(lsof) — 이것이 확정 근거다. lock 파일은 프로세스가 없어도 남는다(실측 150개)
// 그래서 파일이 있다는 것만으로는 근거가 아니다. 첫 요청 전에는 연 lock 이 없다(대화 id 가 아직 없다). 파일 이름 = conversations/<id>.db = brain/<id>.
// 대화 폴더: conversation_summaries.db 의 workspace_uris(처음 연 폴더, file:// URI). 없으면 그때 칸의 폴더(paneCwd).
// 재개: 대화 폴더로 cd 한 뒤 agy --conversation <id> --dangerously-skip-permissions --settings '{"trustedWorkspaces":[…]}'
// (오너 alias ag/agd 가 --dangerously-skip-permissions 를 쓴다. --settings 는 저장되지 않고 그 실행에만 쓰인다 — 근거 /tmp/resume-e2e/agy/evidence).
const AGY_LOCK = /\/presence\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.lock$/i
const agySummaryMemo = new Map()
export const _resetAgyCache = () => agySummaryMemo.clear()
// conversation_summaries 의 그 대화 행(15초 기억): { workspace_uris, step_count, title, preview, last_user_input_time } | null
function agySummary(id) {
  if (!UUID.test(id || '')) return null
  const hit = agySummaryMemo.get(id)
  if (hit && Date.now() - hit.at < 15000) return hit.row
  const rows = sqliteAll(join(agyDir(), 'conversation_summaries.db'), 'SELECT workspace_uris, step_count, title, preview, last_user_input_time FROM conversation_summaries WHERE conversation_id = ?', [id])
  const row = rows?.[0] || null
  agySummaryMemo.set(id, { at: Date.now(), row })
  if (agySummaryMemo.size > 500) agySummaryMemo.clear()
  return row
}
const agyDb = (id) => join(agyDir(), 'conversations', `${id}.db`)
export const agy = {
  paneCwd: true,
  async resolve(ctx) {
    const pids = (ctx.pids || []).filter((p) => Number.isInteger(p) && p > 0)
    if (!pids.length) return null
    const open = await openFiles(pids)
    if (!open) return null
    const root = join(agyDir(), 'presence')
    const hits = open.map((f) => ({ m: AGY_LOCK.exec(f.name), f })).filter((x) => x.m && (x.f.name.startsWith(root + '/') || x.f.name.includes('/antigravity-cli/presence/')))
      .map((x) => ({ id: x.m[1], rank: pids.indexOf(x.f.pid) })).sort((a, b) => a.rank - b.rank)
    const top = hits.filter((h) => h.rank === hits[0]?.rank)
    // 한 프로세스가 lock 을 둘 이상 쥐었으면(옮겨 가는 순간) 정하지 않는다.
    return top.length && new Set(top.map((h) => h.id)).size === 1 ? { sid: top[0].id, direct: true } : null
  },
  exists: (id) => UUID.test(id || '') && existsSync(agyDb(id)),
  // 그 대화의 lock 을 지금 연 프로세스가 있는가(lsof). lock 파일이 없으면 아무도 쥐지 않았다.
  async liveHolders(id) {
    if (!UUID.test(id || '')) return 'unknown'
    const lock = join(agyDir(), 'presence', `${id}.lock`)
    if (!existsSync(lock)) return 'free'
    const pids = await fileHolders(lock)
    if (pids == null) return 'unknown'
    return pids.length ? 'held' : 'free'
  },
  convCwd(id) {
    const row = agySummary(id)
    try {
      const uris = JSON.parse(row?.workspace_uris || '[]')
      const u = Array.isArray(uris) ? uris.find((x) => typeof x === 'string' && x.startsWith('file://')) : null
      return u ? fileURLToPath(u) : null
    } catch { return null }
  },
  convInfo(id) {
    if (!agy.exists(id)) return null
    try {
      const f = agyDb(id)
      const mtime = Math.max(statSync(f).mtimeMs, existsSync(`${f}-wal`) ? statSync(`${f}-wal`).mtimeMs : 0)
      const row = agySummary(id)
      // 요약 행이 있으면 단계 수로, 없으면(요약 db 를 못 읽었다) 대화 db 가 비어 있지 않은지로 본다.
      return { file: f, mtime, hasConversation: row ? Number(row.step_count) > 0 : statSync(f).size > 0 }
    } catch { return null }
  },
  lastPrompt(id) {
    const row = agySummary(id)
    const text = oneLine(row?.title || row?.preview || '')
    if (!text) return null
    const at = row?.last_user_input_time ? new Date(String(row.last_user_input_time).replace(' ', 'T').replace(/(\.\d{3})\d*/, '$1')) : null
    return { at: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null, text }
  },
}

// ── codex ───────────────────────────────────────────────────────────
// 오너 방식(11-29): codex 는 `codex --no-daemon` 으로 띄우고(대화를 그 프로세스가 직접 돈다), ~/.codex/hooks.json 의 SessionStart 훅
// (scripts/codex-session-hook.mjs)이 칸(HC_SESSION/HC_TERMINAL_ID) ↔ 대화 id 를 <agentSessionsDir>/codex/<HC_SESSION>/<HC_TERMINAL_ID>.json 에 적는다.
// 확정: 그 칸의 기록이 있고, 기록의 ppid(훅을 띄운 codex)가 그 칸의 프로세스(fg·자손)이며 살아 있고, 기록 시각이 그 프로세스 시작 뒤다.
// 공용 데몬 모드(--no-daemon 없음)에서는 훅을 데몬이 띄워 ppid 가 칸 밖이다(HC_TERMINAL_ID 도 데몬을 처음 띄운 칸의 것) — 확정하지 않는다.
// 데몬이 처음 띄운 칸의 TUI 자식으로 남으면 ppid 가 그 칸의 자손이 되므로, ppid 의 실행 인자가 app-server 면 거부한다. `codex exec` 가 띄운 훅·
// exec·하위 에이전트 대화(threads.source)도 확정하지 않는다. 대화 있음은 first_user_message 로 본다(codex 0.172 는 has_user_event 를 늘 0 으로 둔다).
// 보조: fg 실행 인자가 `codex … resume <id>` 면 그 id(확인 필요 — /new 뒤에는 낡는다). 대화 기록·cwd·마지막 요청은 state_<n>.sqlite 의 threads.
// 근거 /tmp/resume-e2e/codex·codex2(훅 stdin·ppid·HC_* 실측).
const SAFE_SEG = /^[A-Za-z0-9._-]{1,128}$/
const okSeg = (v) => typeof v === 'string' && SAFE_SEG.test(v) && v !== '.' && v !== '..'
export const codexRecordPath = (session, terminal) => (okSeg(session) && okSeg(terminal) ? join(agentSessionsDir(), 'codex', session, `${terminal}.json`) : null)
const isCodexWord = (w) => /^codex(\.js|\.mjs)?$/.test(basename(String(w || '')))
// 실행 인자가 codex 인가(node 래퍼 `node …/codex.js` 포함)
export const codexArgv = (argv) => Array.isArray(argv) && argv.slice(0, 3).some(isCodexWord)
// `codex [전역 옵션] resume <id>` 의 id
export function codexResumeId(argv) {
  if (!codexArgv(argv)) return null
  const i = argv.indexOf('resume')
  return i > 0 && UUID.test(argv[i + 1] || '') ? argv[i + 1] : null
}
// codex 프로세스의 실행 인자(ps args 한 줄 또는 배열)가 무엇인가: 'daemon'(공용 데몬·app-server — 여러 칸의 대화를 돈다) | 'exec'(`codex exec`/`e` 비대화 실행)
// | 'tui'(칸의 대화형 codex) | null(codex 가 아니다). 단어 경계로만 본다: 따옴표로 묶인 요청 속 낱말이 걸리면 기록을 버릴 뿐이다(안전한 쪽).
export function codexArgsKind(args) {
  const w = Array.isArray(args) ? args.map(String) : String(args || '').trim().split(/\s+/)
  const i = w.slice(0, 3).findIndex(isCodexWord)
  if (i < 0) return null
  const rest = w.slice(i + 1)
  if (rest.includes('app-server') || rest.includes('--managed-daemon')) return 'daemon'
  if (rest.includes('exec') || rest.includes('e')) return 'exec'
  return 'tui'
}
// threads 색인 db: state_<가장 큰 n>.sqlite
function codexStateDb() {
  const n = listDir(codexHome()).map((f) => /^state_(\d+)\.sqlite$/.exec(f)).filter(Boolean).sort((a, b) => Number(b[1]) - Number(a[1]))[0]
  return n ? join(codexHome(), n[0]) : null
}
const codexThreadMemo = new Map()
export const _resetCodexCache = () => codexThreadMemo.clear()
// threads 의 그 대화 행(15초 기억) | null
function codexThread(id) {
  if (!UUID.test(id || '')) return null
  const hit = codexThreadMemo.get(id)
  if (hit && Date.now() - hit.at < 15000) return hit.row
  const db = codexStateDb()
  const row = (db && sqliteAll(db, 'SELECT * FROM threads WHERE id = ?', [id])?.[0]) || null
  codexThreadMemo.set(id, { at: Date.now(), row })
  if (codexThreadMemo.size > 500) codexThreadMemo.clear()
  return row
}
// 대화 기록 파일(rollout). 색인이 가리키는 파일이 지금도 있을 때만.
// 칸에서 사람이 이어 열 대화형 대화인가: source 가 cli(--no-daemon·제자리 TUI) 또는 vscode(app-server 를 거친 TUI·데스크톱)이고 하위 에이전트가 아니다.
// exec(비대화 실행)·하위 에이전트(source 가 {"subagent":…} 이거나 thread_source='subagent') 대화는 칸의 대화가 아니다.
const CODEX_UI_SOURCES = new Set(['cli', 'vscode'])
const codexInteractive = (r) => Boolean(r) && CODEX_UI_SOURCES.has(r.source) && r.thread_source !== 'subagent'
// 요청이 있는 대화인가: codex 0.172 는 has_user_event 를 채우지 않는다(운영 12196행 모두 0) — 첫 요청 글이 있는지로 본다.
const codexHasPrompt = (r) => Boolean(r) && (Number(r.has_user_event) === 1 || (typeof r.first_user_message === 'string' && r.first_user_message.trim() !== ''))
const codexRollout = (id) => { const r = codexThread(id); return r && typeof r.rollout_path === 'string' && existsSync(r.rollout_path) ? r.rollout_path : null }
// macOS 의 /tmp 같은 폴더는 /private 짝으로도 적힌다: 같은 폴더로 본다.
const cwdPair = (cwd) => [cwd, cwd.startsWith('/private/') ? cwd.slice('/private'.length) : `/private${cwd}`]
export const codex = {
  async resolve(ctx) {
    const pids = (ctx.pids || []).filter((p) => Number.isInteger(p) && p > 0)
    const file = codexRecordPath(ctx.session, ctx.terminal)
    const rec = file ? readJson(file) : undefined
    if (rec && typeof rec === 'object' && UUID.test(rec.session_id || '') && Number.isInteger(rec.ppid) && pids.includes(rec.ppid)) {
      const at = Date.parse(rec.at)
      const starts = Number.isFinite(at) ? await startTimes([rec.ppid]) : null
      const st = starts?.get(rec.ppid)
      // ps 의 시작 시각은 초 단위로 잘린다(st ≤ 실제 시작). 기록이 그 프로세스가 뜬 뒤에 쓰였어야 한다 — 앞선 codex 가 남긴 기록이 pid 재사용으로 맞아 보이지 않게.
      // 훅을 띄운 프로세스가 칸의 대화형 codex 여야 한다. 공용 데몬(app-server)은 처음 띄운 칸의 TUI 자식으로 남아 칸의 자손에 들고 HC_* 도 그 칸 것을
      // 물려받아, 다른 칸의 대화까지 이 칸 기록에 적는다. `codex exec`(에이전트 도구가 칸 안에서 돌린 것 포함)도 훅을 띄운다. 둘 다 확정하지 않는다.
      const kind = st != null && at >= st ? codexArgsKind((await procArgs([rec.ppid]))?.get(rec.ppid)) : null
      if (kind === 'tui') {
        const row = codexThread(rec.session_id)
        // 대화 행이 있으면 대화형(cli·vscode, 하위 에이전트 아님)이어야 한다. 아직 없으면(첫 요청 전) id 만 알리고 확정은 미룬다.
        if (row && codexInteractive(row)) return { sid: rec.session_id, direct: true }
        if (!row) return { sid: rec.session_id, direct: false }
      }
      if (kind === 'daemon') return { sid: null, direct: false, why: 'daemon' }
    }
    const fg = ctx.fgArgv
    const rid = codexResumeId(fg) || codexResumeId(ctx.argv)
    if (rid) return { sid: rid, direct: false }
    // 답을 못 했다: 왜 못 했는지 남긴다(재부팅 복구 표의 '확인 필요' 이유). 데몬 모드 = 칸의 codex 가 --no-daemon 없이 떴다.
    const why = codexArgv(fg) && !fg.includes('--no-daemon') ? 'daemon' : 'no_record'
    return { sid: null, direct: false, why }
  },
  exists: (id) => Boolean(codexRollout(id)),
  // 그 대화의 thread-writer lock 을 지금 연 프로세스가 있는가(--no-daemon codex 도, 공용 데몬도 이 lock 을 쥔다).
  async liveHolders(id) {
    if (!UUID.test(id || '')) return 'unknown'
    const lock = join(codexHome(), 'thread-writer-locks', `${id}.lock`)
    if (!existsSync(lock)) return 'free'
    const pids = await fileHolders(lock)
    if (pids == null) return 'unknown'
    return pids.length ? 'held' : 'free'
  },
  convCwd: (id) => { const r = codexThread(id); return typeof r?.cwd === 'string' && r.cwd.startsWith('/') ? r.cwd : null },
  convInfo(id) {
    const f = codexRollout(id); if (!f) return null
    try { const r = codexThread(id); return { file: f, mtime: statSync(f).mtimeMs, hasConversation: codexInteractive(r) && codexHasPrompt(r) } } catch { return null }
  },
  lastPrompt(id) {
    const r = codexThread(id)
    const text = oneLine(r?.title || r?.first_user_message || '')
    return text ? { at: Number.isFinite(Number(r.updated_at)) ? new Date(Number(r.updated_at) * 1000).toISOString() : null, text } : null
  },
  // 칸 기록으로 확정하지 못한 codex 칸의 추정: 그 폴더의 대화형 codex 대화(보관 안 됨·요청 있음·before 이전·30일 안) id 들. 읽지 못하면 null.
  folderSessions(cwd, { before, since }) {
    if (!cwd) return null
    const db = codexStateDb(); if (!db) return null
    const [a, b] = cwdPair(cwd)
    // 대화형(cli·vscode, 하위 에이전트 아님)·요청 있음만. exec 대화(운영 8421행)와 하위 에이전트 대화는 같은 폴더로 적혀 후보를 흐린다.
    const rows = sqliteAll(db, "SELECT * FROM threads WHERE cwd IN (?, ?) AND archived = 0 AND source IN ('cli', 'vscode') AND updated_at * 1000 < ? AND updated_at * 1000 >= ?", [a, b, before, since])
    return rows ? rows.filter((r) => codexInteractive(r) && codexHasPrompt(r)).map((r) => r.id).filter((x) => UUID.test(x)) : null
  },
}

export const RESOLVERS = { claude, omo, grok, agy, codex }
