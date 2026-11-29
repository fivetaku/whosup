// Claude Code 어댑터: 대화 기록(jsonl) 줄 → 말풍선·칩, 막힌 화면 → 질문, '/' 목록, 모델·effort.
// 기록이 어디 있는지는 runtime/sessions.mjs 해석기가(providers/index.mjs transcriptOf), 대화 이어 열기는 context.mjs resumeCommand가 맡는다.
import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { questionOf } from '../context.mjs'
import { readRange } from '../../runtime/sessions.mjs'

export const caps = Object.freeze({ chat: true, stats: true, ask: true, commands: true, model: true, control: true })

// ── 대화: 말풍선 ──
const TAG_ONLY = /^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|bash-input|bash-stdout|bash-stderr|task-notification)\b/
const clipText = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const cleanUser = (s) => String(s).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
function toolSummary(name, input = {}) {
  const v = input.command ?? input.description ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query ?? input.prompt ?? input.skill ?? ''
  return clipText(String(v).replace(/\s+/g, ' ').trim(), 160)
}
// jsonl 줄들 → 말풍선 목록. 메타·곁가지(sidechain)·명령 출력·도구 결과·생각은 뺀다.
export function chatFromLines(lines) {
  const out = []
  for (const line of lines) {
    if (!line.trim()) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    if (e.isMeta || e.isSidechain || (e.type !== 'user' && e.type !== 'assistant')) continue
    const at = e.timestamp || null, c = e.message?.content
    if (e.isCompactSummary) { out.push({ role: 'note', text: 'Conversation compacted', at, compact: true }); continue }
    if (e.type === 'user') {
      if (typeof c === 'string') { if (!TAG_ONLY.test(c)) { const t = cleanUser(c); if (t) out.push({ role: t.startsWith('[Request interrupted') ? 'note' : 'user', text: clipText(t, 6000), at }) } continue }
      if (Array.isArray(c)) for (const b of c) if (b?.type === 'text' && !TAG_ONLY.test(b.text || '')) { const t = cleanUser(b.text || ''); if (t) out.push({ role: t.startsWith('[Request interrupted') ? 'note' : 'user', text: clipText(t, 6000), at }) }
      continue
    }
    if (!Array.isArray(c)) continue
    for (const b of c) {
      if (b?.type === 'text' && b.text?.trim()) out.push({ role: 'assistant', text: clipText(b.text.trim(), 12000), at })
      else if (b?.type === 'tool_use') out.push({ role: 'tool', name: String(b.name || 'tool'), text: toolSummary(b.name, b.input), at })
    }
  }
  return out
}

// ── 질문: 답 단추를 띄울 일반 질문 ──
// 여러 질문 묶음의 위쪽 탭 줄: "←  ☐ 범위  ☐ 고지  ✔ Submit  →" (Claude Code 실측 2026-11-27). 권한·확인 창에는 이 줄이 없다.
const TAB_BAR = /^\s*←\s.*[☐☒✔✓].*→\s*$/gm
// 막힌 화면에서 일반 질문 선택 창 하나를 찾는다 → { question, kind, options } | null. 권한·승인 창은 null(터미널 키로만 답한다).
export function askFromScreen(scr) {
  // Only the ordinary question selector is actionable. A generic numbered dialog is not.
  const singles = [...scr.matchAll(/^\s*☐\s+\S[^\n]*$/gm)], bars = [...scr.matchAll(TAB_BAR)]
  const headers = [...singles, ...bars]
  // 끝줄은 좁은 화면(휴대폰 42열)에서 두세 줄로 꺾인다(QA R-05: "… · Esc to" / " cancel").
  const footers = [...scr.matchAll(/^Enter to select[^\n]*(?:\n[^\n]*){0,2}?Esc\s+to\s+cancel\s*$/gm)]
  const end = footers.length === 1 ? footers[0].index + footers[0][0].length : -1
  if (headers.length !== 1 || footers.length !== 1 || headers[0].index >= footers[0].index || scr.slice(end).trim()) return null
  // 선택 창 자체(머리부터 끝줄까지)만 본다. 그 위 대화 기록은 어떤 낱말이든 인용할 수 있다
  // (실측 2026-11-26: 훅 시간 초과 안내의 "to allow more time" 때문에 실제 일반 질문이 ask:null이 됐다).
  const dialog = scr.slice(headers[0].index, end)
  const body = scr.slice(headers[0].index + headers[0][0].length, footers[0].index)
  let q
  if (bars.length) {
    // 묶음의 질문은 탭 줄 아래 │ 로 시작하는 줄들이다(길면 화면 폭에서 잘려 물음표로 끝나지 않는다). 내용에
    // 어떤 낱말이 있든 탭 줄이 있으면 일반 질문이다. 권한 상자의 제목 문구가 보이면만 물러선다.
    if (/Bash command|Edit file|Write file|Do you want to (?:proceed|make this edit|allow)|trust this folder/i.test(dialog)) return null
    const lines = []
    for (const l of body.split('\n')) {
      const m = l.match(/^\s*│\s?(.*)$/)
      if (m) lines.push(m[1].trim())
      else if (lines.length && l.trim()) break
    }
    const text = lines.join(' ').trim()
    if (!text) return null
    q = { text, kind: 'question' }
  } else {
    if (/permission|trust|approve|approval|allow|proceed|execute|Bash command|Edit file|Write file|plan mode|implement.{0,20}plan|승인|허용|신뢰|계획/i.test(dialog)) return null
    q = questionOf(dialog)
    if (q?.kind !== 'question' || !/[?？]$/.test(q.text)) return null
    if (!body.includes(q.text)) return null
  }
  // input: 고르면 글을 치는 칸이 열리는 선택지(창의 답 단추로는 내지 않는다 — 터미널 탭이나 앱에서).
  const options = [...dialog.matchAll(/^\s*(?:❯\s*)?(\d+)\.\s+(.+)$/gm)].map((m) => ({ number: Number(m[1]), label: m[2].trim(), ...(/^Type something\.?$/i.test(m[2].trim()) ? { input: true } : {}) }))
  if (options.length < 2 || options.length > 9 || options.some((o, i) => o.number !== i + 1)) return null
  const selected = [...dialog.matchAll(/^\s*❯\s*(\d+)\.\s+\S/gm)]
  if (selected.length !== 1 || !options.some((o) => o.number === Number(selected[0][1]))) return null
  return { question: q.text, kind: q.kind, options }
}

// ── 모델·effort ──
// 대화 기록에서 effort·울트라코드의 마지막 변경(local-command-stdout)을 읽는다. 화면 표시는 다음 턴에 사라질 수 있어서.
export function effortFromLines(lines) {
  let effort = null, ultracode = null
  for (let line of lines) {
    if (!/effort|Ultracode/i.test(line) || !line.includes('local-command-stdout')) continue
    let c; try { const o = JSON.parse(line); if (o.type !== 'user') continue; c = o.message?.content } catch { continue }
    if (typeof c !== 'string' || !c.startsWith('<local-command-stdout>')) continue   // 요청 사본(api-request-blob) 등은 지난 값이 섞여 있어 뺀다
    line = c
    const e = line.match(/Set effort level to (low|medium|high|xhigh|max)|with (low|medium|high|xhigh|max) effort|Effort stays (low|medium|high|xhigh|max)/)
    if (e) effort = e[1] || e[2] || e[3]
    const u = line.match(/Ultracode (on|off)/); if (u) ultracode = u[1] === 'on'
  }
  return { effort, ultracode }
}
export function modelFromLines(lines) {
  let model = null
  for (const line of lines) {
    if (!line.includes('"assistant"') && !line.includes('Set model to')) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    if (e.type === 'assistant' && e.message?.model && e.message.model !== '<synthetic>') model = e.message.model
    const c = e.type === 'user' && typeof e.message?.content === 'string' && e.message.content.startsWith('<local-command-stdout>') ? e.message.content.replace(/<\/?local-command-stdout>/g, '') : ''
    const m = c.match(/Set model to\s+(?:\x1b\[[0-9;]*m)?([^\x1b\n(]+?)(?:\x1b\[[0-9;]*m)?\s*(?:\(|for this session|with|$)/)
    if (m) model = m[1].replace(/`/g, '').trim()
  }
  return model
}

// ── 칩: 대화 기록에서 작업 시간·하위 에이전트·편집량 ───────────────────────────────
// 화면은 조각마다 받은 값을 쌓는다(처음 읽기 reset이면 새로). 하위 에이전트 = Task·Agent·Workflow 도구, 백그라운드로 띄운 것은
// task-notification이 올 때까지 '실행 중'. 편집량 = Edit·Write 결과의 structuredPatch 줄(+/-), 새로 쓴 파일은 내용 줄 수를 더함.
const AGENT_TOOLS = new Set(['Task', 'Agent', 'Workflow'])
export function metaFromLines(lines) {
  const m = { turnMs: null, turnAt: null, promptAt: null, agents: 0, launched: [], finished: [], add: 0, del: 0, skills: null }
  for (const line of lines) {
    if (!line.trim()) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    if (e.isSidechain) continue
    // 완료 알림은 어느 항목에든 실려 올 수 있다(사용자 말·대기열·첨부) — 줄 글자에서 직접 찾는다.
    if (line.includes('task-notification')) for (const x of line.matchAll(/<task-id>([^<\\]+)<\\?\/task-id>[\s\S]*?<status>(completed|failed|killed|stopped|cancelled)/g)) m.finished.push(x[1])
    if (e.type === 'system' && e.subtype === 'turn_duration') { m.turnMs = e.durationMs ?? null; m.turnAt = e.timestamp || null; continue }
    if (e.type === 'attachment' && e.attachment?.type === 'skill_listing') { m.skills = { names: e.attachment.names || [], content: e.attachment.content || '' }; continue }
    const c = e.message?.content
    if (e.type === 'assistant' && Array.isArray(c)) for (const b of c) if (b?.type === 'tool_use' && AGENT_TOOLS.has(b.name)) m.agents++
    if (e.type !== 'user') continue
    if (typeof c === 'string' && !e.isMeta) {
      if (!/^\s*</.test(c) && !e.isCompactSummary) m.promptAt = e.timestamp || m.promptAt
    }
    const r = e.toolUseResult
    if (r && typeof r === 'object') {
      const lid = r.agentId || r.taskId || r.runId || r.task_id
      if (lid && (r.isAsync === true || /launched|started|running/.test(String(r.status || '')))) m.launched.push(String(lid))
      if (Array.isArray(r.structuredPatch)) {
        for (const h of r.structuredPatch) for (const l of h.lines || []) { if (l.startsWith('+')) m.add++; else if (l.startsWith('-')) m.del++ }
        if (r.type === 'create' && !r.structuredPatch.length && typeof r.content === 'string') m.add += r.content.split('\n').length
      }
    }
  }
  return m
}
// /명령 목록(file = 이 세션의 대화 기록, 없으면 null): 자주 쓰는 내장 명령 + 사용자·프로젝트 명령(.claude/commands) + 이 세션이 아는 스킬(대화 기록의 skill_listing).
// /model·/effort(인자 없이 고르기 화면, 인자 있으면 전역 기본값 저장)·/exit·/resume·/rewind는 넣지 않는다 — 칩과 보드로 한다.
export const BUILTIN_COMMANDS = [
  ['compact', 'Compact the conversation to free context'], ['clear', 'Start a new conversation (clears history)'], ['context', 'Show context usage'],
  ['usage', 'Show plan usage limits'], ['plan', 'Enter plan mode'], ['init', 'Create a CLAUDE.md for this project'], ['review', 'Review a pull request'],
  ['memory', 'Edit memory files'], ['agents', 'Manage agents'], ['mcp', 'Manage MCP servers'], ['doctor', 'Check the installation'],
]
const mdCommands = (dir) => { try { return readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => [f.slice(0, -3), '']) } catch { return [] } }
export function listCommands(row, file) {
  const seen = new Set(), out = []
  const add = (name, desc, kind) => { if (!name || seen.has(name)) return; seen.add(name); out.push({ name, desc: String(desc || '').replace(/\s+/g, ' ').slice(0, 140), kind }) }
  for (const [n, d] of BUILTIN_COMMANDS) add(n, d, 'builtin')
  for (const [n] of mdCommands(join(homedir(), '.claude', 'commands'))) add(n, '', 'command')
  if (row.cwd) for (const [n] of mdCommands(join(row.cwd, '.claude', 'commands'))) add(n, '', 'command')
  let skills = null
  if (file) {
    // 스킬 목록은 대화 처음(isInitial)과 /compact 뒤에 다시 적힌다 — 끝에서 찾고, 없으면 앞에서 찾는다.
    const size = statSync(file).size
    skills = metaFromLines(readRange(file, Math.max(0, size - 4_000_000), size).split('\n')).skills
    if (!skills && size > 4_000_000) skills = metaFromLines(readRange(file, 0, Math.min(size, 4_000_000)).split('\n')).skills
  }
  // 이름은 names 배열이 정본(플러그인 스킬 'plugin:skill'의 콜론 때문에 본문 파싱은 잘린다). 설명은 본문의 "- 이름: 설명" 줄에서.
  const content = String(skills?.content || '')
  for (const n of skills?.names || []) {
    const i = content.indexOf(`- ${n}:`)
    add(n, i >= 0 ? content.slice(i + n.length + 3, content.indexOf('\n', i) > 0 ? content.indexOf('\n', i) : undefined).trim() : '', 'skill')
  }
  return out
}
