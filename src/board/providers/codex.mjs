// Codex 어댑터: rollout 기록(~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl) 줄 → 말풍선·칩.
// 대화 기록은 runtime/sessions.mjs codex 해석기가 그 칸의 대화를 살아 있는 프로세스로 확정한 행에서만 읽는다(transcript).
// 확정하지 못한 행(훅 기록 없음·공용 데몬·확인 필요·파일 없음)은 대화·칩이 꺼지고 창이 대화 탭에 까닭 한 줄을 보인다 — 폴더로 짐작하지 않는다.
// SessionStart 훅을 설치하지 않은 칸이 여기에 든다(D-codex: ~/.codex/hooks.json 은 오너 설정이라 건드리지 않는다. docs/codex-session-hook.md).
import { codex as resolver } from '../../runtime/sessions.mjs'

// chat·stats 는 확정된 행에서만 켜진다(capsFor). '/' 목록(내장 명령)은 대화 기록과 상관없이 늘 켜진다. 모델·추론 수준은 보여만 준다(model —
// 확정하지 못한 행은 읽을 기록이 없어 값이 없고 창도 칩을 안 보인다). 바꾸기(control)는 없다.
// 답 단추(ask)도 없다: 기본 모드의 Codex(0.172)에는 사람에게 묻는 도구(request_user_input)가 없다(rig 22 실측: NO_QUESTION_TOOL).
// 막히는 화면은 승인 창("Would you like to run the following command?")뿐이고, 그건 Claude 권한 창처럼 터미널 키로만 답한다.
export const caps = Object.freeze({ chat: true, stats: true, ask: false, commands: true, model: true, control: false })
const OFF = Object.freeze({ ...caps, chat: false, stats: false })

const fieldsOf = (row) => { try { return JSON.parse(row?.fields_json || '{}') || {} } catch { return {} } }
// 그 행의 대화 기록: { file } | { file: null, why }.
// why = 'daemon'(--no-daemon 없이 떴다) | 'no_record'(SessionStart 훅 기록이 없다) | 'unconfirmed'(대화 id 가 확인 필요 — 실행 인자에서 읽었거나 첫 요청 전)
//     | 'no_file'(확정했지만 rollout 파일이 없다)
// 확정 = 수집기가 해석기의 direct 답으로 적은 sidSeen 이 지금 대화 id 와 같다(collector.mjs).
export function transcript(row) {
  const sid = row?.provider_session, f = fieldsOf(row)
  if (!sid) return { file: null, why: f.sidWhy === 'daemon' ? 'daemon' : 'no_record' }
  if (f.sidSeen !== sid) return { file: null, why: 'unconfirmed' }
  const file = resolver.convInfo(sid)?.file ?? null
  return file ? { file } : { file: null, why: 'no_file' }
}
export const capsFor = (row) => (transcript(row).file ? caps : OFF)

// ── 대화: 말풍선 ──
// 사람이 쓴 말이 아닌 user 항목: codex 가 붙이는 문맥(AGENTS.md·환경·스킬·훅·하위 에이전트 알림)과 첨부 이미지의 감싸개.
const INJECTED = /^\s*(?:# AGENTS\.md instructions\b|<\/?(?:environment_context|user_instructions|subagent_notification|image|skill|hook_prompt|user_shell_command)\b)/
const ABORTED = /^\s*<turn_aborted\b/
const clipText = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const oneLine = (s) => clipText(String(s).replace(/\s+/g, ' ').trim(), 160)
function argsSummary(raw) {
  let a; try { a = JSON.parse(raw) } catch { return oneLine(raw || '') }
  if (!a || typeof a !== 'object') return ''
  return oneLine(a.command ?? a.cmd ?? a.description ?? a.path ?? a.query ?? a.prompt ?? a.message ?? a.reason ?? '')
}
const userTexts = (p) => (Array.isArray(p.content) ? p.content.filter((b) => b?.type === 'input_text' && typeof b.text === 'string').map((b) => b.text) : [])
// jsonl 줄들 → 말풍선 목록. 대화는 response_item 만 본다(event_msg 는 같은 말·명령 출력을 한 번 더 적는다).
// 개발자 지시·생각(reasoning)·도구 출력(*_output)은 뺀다. 도구 호출은 이름과 입력 한 줄만.
export function chatFromLines(lines) {
  const out = []
  for (const line of lines) {
    if (!line.trim()) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    const at = e.timestamp || null
    if (e.type === 'compacted') { out.push({ role: 'note', text: 'Conversation compacted', at, compact: true }); continue }
    if (e.type !== 'response_item' || !e.payload) continue
    const p = e.payload
    if (p.type === 'message' && p.role === 'user') {
      for (const t of userTexts(p)) {
        if (ABORTED.test(t)) { out.push({ role: 'note', text: '[Request interrupted by user]', at }); continue }
        if (INJECTED.test(t) || !t.trim()) continue
        out.push({ role: 'user', text: clipText(t.trim(), 6000), at })
      }
    } else if (p.type === 'message' && p.role === 'assistant' && Array.isArray(p.content)) {
      for (const b of p.content) if (b?.type === 'output_text' && b.text?.trim()) out.push({ role: 'assistant', text: clipText(b.text.trim(), 12000), at })
    } else if (p.type === 'custom_tool_call') out.push({ role: 'tool', name: String(p.name || 'tool'), text: oneLine(p.input || ''), at })
    else if (p.type === 'function_call') out.push({ role: 'tool', name: String(p.name || 'tool'), text: argsSummary(p.arguments), at })
    else if (p.type === 'web_search_call') out.push({ role: 'tool', name: 'web_search', text: oneLine(p.action?.query || ''), at })
  }
  return out
}

// ── '/' 목록 ──
// 자주 쓰는 Codex 내장 명령(설명은 Codex 0.172 '/' 목록의 글). Codex 0.172 는 ~/.codex/prompts 의 저장 프롬프트를 읽지 않는다 —
// '/prompts:<이름>' 은 '/' 목록에 없고(대신 /presets), 스킬은 '/' 가 아니라 '$<이름>' 으로 부른다(rig 23 실측). 그래서 그 둘은 넣지 않는다.
// 설정을 바꾸는 명령(/model·/fast·/permissions·/config…)과 세션을 끝내거나 지우는 명령(/exit·/resume·/delete·/archive)은 Claude 목록처럼 뺀다.
const BUILTIN_COMMANDS = [
  ['compact', 'summarize conversation to prevent hitting the context limit'], ['review', 'review my current changes and find issues'],
  ['diff', 'show git diff (including untracked files)'], ['status', 'show current session configuration and token usage'],
  ['init', 'create an AGENTS.md file with instructions for Codex'], ['plan', 'switch to Plan mode'], ['recap', 'summarize the current conversation now'],
  ['skills', 'use skills to improve how Codex performs specific tasks'], ['mcp', 'list MCP tools'], ['usage', 'view account usage or use a usage limit reset'],
  ['new', 'start a new chat during a conversation'],
]
export const listCommands = () => BUILTIN_COMMANDS.map(([name, desc]) => ({ name, desc, kind: 'builtin' }))

// ── 모델·추론 수준(보기만) ──
// 턴마다 적히는 turn_context 의 model·effort 중 마지막 것(/model 로 바꾸면 다음 턴부터 바뀐 값이 적힌다).
function lastTurnContext(lines, key) {
  let v = null
  for (const line of lines) {
    if (!line.includes('"turn_context"')) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    if (e.type === 'turn_context' && typeof e.payload?.[key] === 'string' && e.payload[key]) v = e.payload[key]
  }
  return v
}
export const modelFromLines = (lines) => lastTurnContext(lines, 'model')
export const effortFromLines = (lines) => ({ effort: lastTurnContext(lines, 'effort'), ultracode: null })

// ── 칩: 작업 시간·하위 에이전트·편집량 ──
// 작업 시간 = 마지막 task_complete 의 duration_ms. 하위 에이전트 = spawn_agent 호출 수(끝났는지는 기록으로 확정할 수 없어 '실행 중'은 세지 않는다).
// 편집량 = FileChange 의 unified_diff 줄(+/-). 스킬 목록은 없다.
export function metaFromLines(lines) {
  const m = { turnMs: null, turnAt: null, promptAt: null, agents: 0, launched: [], finished: [], add: 0, del: 0, skills: null }
  for (const line of lines) {
    if (!line.trim()) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    const p = e.payload
    if (!p || typeof p !== 'object') continue
    if (e.type === 'response_item' && p.type === 'message' && p.role === 'user') {
      if (userTexts(p).some((t) => t.trim() && !INJECTED.test(t) && !ABORTED.test(t))) m.promptAt = e.timestamp || m.promptAt
      continue
    }
    if (e.type !== 'event_msg') continue
    if (p.type === 'task_complete') { m.turnMs = Number.isFinite(p.duration_ms) ? p.duration_ms : null; m.turnAt = e.timestamp || null; continue }
    if (p.type !== 'item_completed') continue
    const it = p.item
    if (it?.type === 'CollabAgentToolCall' && it.tool === 'spawn_agent') m.agents++
    if (it?.type === 'FileChange' && it.changes && typeof it.changes === 'object') {
      for (const c of Object.values(it.changes)) for (const l of String(c?.unified_diff || '').split('\n')) {
        if (l.startsWith('+') && !l.startsWith('+++')) m.add++
        else if (l.startsWith('-') && !l.startsWith('---')) m.del++
      }
    }
  }
  return m
}
