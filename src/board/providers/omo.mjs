// OMO 어댑터: 대화 기록(jsonl) 줄 → 말풍선·칩. 기록 형식은 OMO(senpi) docs/session-format.md —
// 머리줄(type session) 뒤에 항목마다 { type, id, parentId, timestamp }, 대화는 type message 의 message.role(user·assistant·toolResult…).
// 기록이 어디 있는지는 runtime/sessions.mjs omo 해석기가(providers/index.mjs transcriptOf) 맡는다.
// 모델·생각 수준은 보여만 준다(model). 바꾸기(control)는 없다 — OMO 안에서(터미널 탭) 한다.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { omoAgentDir } from '../../runtime/sessions.mjs'

export const caps = Object.freeze({ chat: true, stats: true, ask: true, commands: true, model: true, control: false })

const parse = (line) => { if (!line.trim()) return null; try { return JSON.parse(line) } catch { return null } }   // 쓰다 만 끝줄·깨진 줄은 건너뛴다

// ── 대화: 말풍선(providers/claude.mjs 와 같은 모양) ──
const clipText = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const cleanUser = (s) => String(s).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
// 도구 한 줄 요약: eval 은 한 줄 요약(summary), task 는 task_summary, 나머지는 경로·명령 같은 대표 인자.
function toolSummary(a = {}) {
  const v = a.summary ?? a.task_summary ?? a.description ?? a.command ?? a.path ?? a.pattern ?? a.url ?? a.query ?? a.prompt ?? ''
  return clipText(String(v).replace(/\s+/g, ' ').trim(), 160)
}
// jsonl 줄들 → 말풍선 목록. 사람이 친 말(훅·확장이 넣은 입력 inputSource extension 은 뺀다)·답의 글·도구 호출만 남기고,
// 생각(thinking)·도구 결과(toolResult)·확장 메시지·셸 실행은 뺀다(보는 사람에게 내부 내용을 넘기지 않는다 — Claude 와 같다). 압축은 구분선 하나.
export function chatFromLines(lines) {
  const out = []
  for (const line of lines) {
    const e = parse(line)
    if (!e) continue
    const at = e.timestamp || null
    if (e.type === 'compaction') { out.push({ role: 'note', text: 'Conversation compacted', at, compact: true }); continue }
    if (e.type !== 'message') continue
    const msg = e.message, c = msg?.content
    if (msg?.role === 'compactionSummary') { out.push({ role: 'note', text: 'Conversation compacted', at, compact: true }); continue }
    if (msg?.role === 'user') {
      if (e.inputSource === 'extension') continue
      const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b?.type === 'text').map((b) => b.text || '') : []
      for (const s of texts) { const t = cleanUser(s); if (t) out.push({ role: 'user', text: clipText(t, 6000), at }) }
      continue
    }
    if (msg?.role !== 'assistant' || !Array.isArray(c)) continue
    for (const b of c) {
      if (b?.type === 'text' && b.text?.trim()) out.push({ role: 'assistant', text: clipText(b.text.trim(), 12000), at })
      else if (b?.type === 'toolCall') out.push({ role: 'tool', name: String(b.name || 'tool'), text: toolSummary(b.arguments), at })
    }
  }
  return out
}

// ── 질문: 답 단추를 띄울 일반 질문(ask_user_question 창) ──
// 실측 화면(rig 22, omo-ai 5.1.79, test/fixtures/agent_screens.json):
//    Ask user · 30m
//    → Color    Submit
//    Which color do you prefer?
//    → 1. red
//      2. green
//      Type your own answer...
//    Submit (0/1 answered) - Enter advances
//    ↑↓ move  1-9 select  space select  enter next  tab next question  c comment  esc cancel
// 질문이 하나이고 하나만 고르는 창에 초점이 선택지에 있을 때는 숫자 키 하나가 고르고 곧바로 제출한다(senpi ask-user-question-keys
// handleOptionsKey) — 그래서 popup.mjs answer 는 숫자 하나만 보내고 Enter 를 붙이지 않는다(answerBy). 여러 질문 묶음(숫자는 다음 질문으로
// 넘어갈 뿐)·여러 개 고르기(숫자는 켜고 끌 뿐)·Submit 탭·직접 쓰기 칸에 초점이 있을 때는 null — 터미널 탭에서 답한다.
// 권한 창("Permission required: …" 아래 번호 없는 Allow once·Deny 목록)은 이 모양이 아니라 잡히지 않는다 — 터미널 키로만(Claude 와 같다).
export const answerBy = 'number'
const OPTION = /^\s*(?:→ )?(\d+)\. (.+?)(?: ✓)?$/
export function askFromScreen(scr) {
  const lines = scr.split('\n')
  const titles = lines.flatMap((l, i) => (/^\s*Ask user(?: · .*)?$/.test(l) ? [i] : []))
  if (titles.length !== 1) return null
  const top = titles[0]
  // 끝 안내 줄은 좁은 화면에서 꺾이므로 앞부분만 본다.
  const hint = lines.findIndex((l, i) => i > top && /^\s*↑↓ move {2}1-9 select\b/.test(l))
  if (hint < 0) return null
  const tabs = lines[top + 1]?.trim().split(/\s{2,}/) ?? []
  if (tabs.length !== 2 || !tabs[0].startsWith('→ ') || tabs[1] !== 'Submit') return null
  if (!/^\s*Submit \(\d+\/1 answered\) - Enter advances$/.test(lines[hint - 1] || '')) return null
  // 그 아래(입력창 테두리·상태줄)에 다른 선택지나 창이 있으면 어느 창이 살아 있는지 모른다.
  if (lines.slice(hint + 1).some((l) => OPTION.test(l) || /Ask user|Permission required/.test(l))) return null
  const body = lines.slice(top + 2, hint - 1)
  const first = body.findIndex((l) => OPTION.test(l))
  if (first < 1) return null
  const question = body.slice(0, first).map((l) => l.trim()).filter(Boolean).join(' ')
  // 선택지 아래 설명 줄(들여 쓴 줄)과 맨 끝 직접 쓰기 줄("Type your own answer...")은 단추가 아니다.
  const options = body.slice(first).flatMap((l) => { const m = l.match(OPTION); return m ? [{ number: Number(m[1]), label: m[2].trim() }] : [] })
  if (!question || options.length < 2 || options.length > 9 || options.some((o, i) => o.number !== i + 1)) return null
  return { question, kind: 'question', options }
}

// ── '/' 목록 ──
// 프롬프트 틀(<에이전트 폴더>/prompts/<이름>.md)은 /<이름>, 스킬(<에이전트 폴더>/skills·<세션 폴더>/.agents/skills 의 */SKILL.md)은
// /skill:<이름> 으로 넣는다 — OMO 입력란이 그렇게 알아듣는다(senpi interactive-mode 자동완성, rig 23 실측). 이름이 겹치면 먼저 것만.
// 폴더나 파일이 없으면 빈 목록이다(그 폴더를 만들지 않은 사람도 있다).
const MISSING = new Set(['ENOENT', 'ENOTDIR'])
const orMissing = (read, fallback) => { try { return read() } catch (err) { if (MISSING.has(err?.code)) return fallback; throw err } }
// 머리('---' 줄 사이)의 `열쇠: 값`. 값은 한 줄(따옴표는 벗긴다)이거나 >·| 뒤 들여 쓴 여러 줄.
function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)
  if (!m) return { fields: {}, body: text }
  const fields = {}, lines = m[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z][\w-]*):[ \t]*(.*)$/)
    if (!kv) continue
    let v = kv[2].trim()
    if (/^[>|][+-]?$/.test(v)) {
      const block = []
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || !lines[i + 1].trim())) block.push(lines[++i].trim())
      v = block.join(v[0] === '>' ? ' ' : '\n').trim()
    } else if (/^".*"$/.test(v)) { try { v = JSON.parse(v) } catch { v = v.slice(1, -1) } }   // YAML 만의 이스케이프는 글자 그대로 둔다
    else if (/^'.*'$/.test(v)) v = v.slice(1, -1).replace(/''/g, "'")
    fields[kv[1]] = v
  }
  return { fields, body: text.slice(m[0].length) }
}
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 140)
const sortedNames = (dir) => orMissing(() => readdirSync(dir), []).filter((f) => !f.startsWith('.')).sort()
// 프롬프트 틀: 설명은 머리의 description, 없으면 본문 첫 줄(OMO 와 같다).
const promptFiles = (dir) => sortedNames(dir).filter((f) => f.endsWith('.md')).flatMap((f) => {
  const text = orMissing(() => readFileSync(join(dir, f), 'utf8'), null)
  if (text == null) return []
  const { fields, body } = frontmatter(text)
  return [{ name: f.slice(0, -3), desc: oneLine(fields.description || body.split('\n').find((l) => l.trim())) }]
})
// 스킬: 이름은 머리의 name, 없으면 폴더 이름. 설명이 없는 스킬은 OMO 가 싣지 않으므로 뺀다.
const skillDirs = (dir) => sortedNames(dir).flatMap((d) => {
  const text = orMissing(() => readFileSync(join(dir, d, 'SKILL.md'), 'utf8'), null)
  if (text == null) return []
  const { fields } = frontmatter(text)
  return fields.description ? [{ name: fields.name || d, desc: oneLine(fields.description) }] : []
})
export function listCommands(row) {
  const seen = new Set(), out = []
  const add = (kind, prefix) => ({ name, desc }) => { const n = prefix + name; if (!seen.has(n)) { seen.add(n); out.push({ name: n, desc, kind }) } }
  promptFiles(join(omoAgentDir(), 'prompts')).forEach(add('prompt', ''))
  skillDirs(join(omoAgentDir(), 'skills')).forEach(add('skill', 'skill:'))
  if (row?.cwd) skillDirs(join(row.cwd, '.agents', 'skills')).forEach(add('skill', 'skill:'))
  return out
}

// ── 모델·생각 수준(보기만) ──
// 모델 = 마지막 model_change 의 modelId 나 답(assistant)의 model 중 나중 것, 생각 수준 = 마지막 thinking_level_change 나 답의 thinkingLevel.
// 창은 기록의 끝 1.5MB 를 5초마다 읽는다(popup.mjs readState) — 그 항목이 든 줄만 JSON 으로 푼다.
const lastOf = (lines, pick) => {
  let v = null
  for (const line of lines) {
    if (!line.includes('"model_change"') && !line.includes('"thinking_level_change"') && !line.includes('"assistant"')) continue
    const e = parse(line), got = e && pick(e)
    if (got) v = got
  }
  return v
}
const answer = (e) => (e.type === 'message' && e.message?.role === 'assistant' ? e.message : null)
export const modelFromLines = (lines) => lastOf(lines, (e) => (e.type === 'model_change' ? e.modelId : answer(e)?.model) || null)
export const effortFromLines = (lines) => ({ effort: lastOf(lines, (e) => (e.type === 'thinking_level_change' ? e.thinkingLevel : answer(e)?.thinkingLevel) || null), ultracode: null })

// ── 칩: 작업 시간·하위 에이전트·편집량 ──
// 작업 시간 = session-lifecycle 항목의 실행(runActive) 구간. since 는 실행이 아니라 지금 상태(running·waiting_human…)의 시작이라
// 실행 중 질문 대기로 바뀌면 다시 집힌다(실측 2026-11-29) — 시작은 실행의 첫 항목 since, 끝은 실행이 끝난 첫 항목의 시각(timestamp).
// promptAt 은 지금 실행의 시작(화면이 '작업 중 N초'를 센다). 이어 읽는 조각이 실행 도중에서 시작하면 그 조각의 첫 항목부터 잰다.
// 하위 에이전트 = task 도구 호출(묶음이면 묶은 수). 백그라운드로 띄운 것(결과 status running)은 깨움 알림의 senpi-task.completion 이 올 때까지 실행 중.
// 편집량 = 성공한 edit·write 결과의 details.patch(unified diff) 안 +/- 줄. apply_patch 결과에는 줄 수가 없어 세지 않는다.
const EDIT_TOOLS = new Set(['edit', 'write'])
function countPatch(m, patch) {
  let inHunk = false
  for (const l of patch.split('\n')) {
    if (l.startsWith('@@')) { inHunk = true; continue }
    if (!inHunk) continue
    if (l.startsWith('+')) m.add++
    else if (l.startsWith('-')) m.del++
  }
}
export function metaFromLines(lines) {
  const m = { turnMs: null, turnAt: null, promptAt: null, agents: 0, launched: [], finished: [], add: 0, del: 0, skills: null }
  let runSince = null
  for (const line of lines) {
    const e = parse(line)
    if (!e) continue
    if (e.type === 'custom' && e.customType === 'session-lifecycle') {
      const d = e.data || {}
      if (d.runActive === true) { if (!runSince) runSince = m.promptAt = d.since || e.timestamp }
      else if (d.runActive === false && runSince) {
        const end = e.timestamp, ms = Date.parse(end) - Date.parse(runSince)
        if (ms >= 0) { m.turnMs = ms; m.turnAt = end }
        runSince = null
      }
      continue
    }
    if (e.type === 'custom_message' && e.customType === 'omo-senpi:wake') {
      for (const p of e.details?.producerDetails || []) if (p?.customType === 'senpi-task.completion') for (const x of p.details || []) if (x?.task_id) m.finished.push(String(x.task_id))
      continue
    }
    if (e.type !== 'message') continue
    const msg = e.message
    if (msg?.role === 'assistant' && Array.isArray(msg.content)) {
      for (const b of msg.content) if (b?.type === 'toolCall' && b.name === 'task') m.agents += Array.isArray(b.arguments?.tasks) && b.arguments.tasks.length ? b.arguments.tasks.length : 1
      continue
    }
    if (msg?.role !== 'toolResult' || msg.isError) continue
    const d = msg.details
    if (msg.toolName === 'task' && d?.task_id && d.run_in_background === true && d.status === 'running') m.launched.push(String(d.task_id))
    else if (EDIT_TOOLS.has(msg.toolName) && typeof d?.patch === 'string') countPatch(m, d.patch)
  }
  return m
}
