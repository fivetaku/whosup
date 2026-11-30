// 에이전트별 어댑터: 보드 안 창이 대화·칩·질문·'/' 목록·모델을 에이전트마다 다르게 읽는다.
// 어댑터 = { caps, …기능 함수 }. caps(기능 표시)가 켜진 기능만 창이 쓴다:
//   chat     대화 기록 → 말풍선(chatFromLines)          stats  작업 시간·하위 에이전트·편집량 칩(metaFromLines)
//   ask      막힌 화면 → 답 단추를 띄울 질문(askFromScreen; answerBy 'number' = 숫자 하나가 제출, 없으면 숫자 뒤 Enter)  commands  '/' 목록(listCommands)
//   model    대화 기록의 모델·effort(modelFromLines·effortFromLines)
//   control  창의 설정 칩(모델·effort·권한 모드·울트라코드)으로 그 세션의 설정을 바꾼다(popup.mjs control — 지금은 Claude 화면 조작뿐)
// 판 카드(agent_caps, 에이전트를 모르는 칸은 없음)와 창 상태(/api/term/state agent_caps)에 실려 화면도 이 표시로 정한다.
// 대화 기록의 위치는 runtime/sessions.mjs 해석기(file), 대화 이어 열기는 context.mjs resumeCommand가 맡는다 — 여기서 다시 찾지 않는다.
// 해석기의 확정 여부에 따라 행마다 대화가 되고 안 되는 에이전트(codex)는 어댑터가 transcript(row) → { file } | { file: null, why }와
// capsFor(row)를 둔다. why 는 창의 대화 탭이 보이는 까닭(readChat reason)이다.
import { RESOLVERS } from '../../runtime/sessions.mjs'
import * as claude from './claude.mjs'
import * as omo from './omo.mjs'
import * as codex from './codex.mjs'

const ADAPTERS = { claude, omo, codex }
export const NO_CAPS = Object.freeze({ chat: false, stats: false, ask: false, commands: false, model: false, control: false })
// row: provider 를 가진 것(판의 세션 줄, 지금 도는 에이전트 상태). 모르는 에이전트·셸은 null.
export const providerOf = (row) => (typeof row?.provider === 'string' && Object.hasOwn(ADAPTERS, row.provider) ? ADAPTERS[row.provider] : null)
export const capsOf = (row) => { const ad = providerOf(row); return ad?.capsFor ? ad.capsFor(row) : ad?.caps ?? NO_CAPS }
// 그 세션의 대화 기록: { file, why? }. file 이 없으면 null(해석기가 아는 에이전트만 찾는다).
export function chatSourceOf(row) {
  const ad = providerOf(row)
  if (ad?.transcript) return ad.transcript(row)
  return { file: row?.provider_session ? RESOLVERS[row.provider]?.file?.(row.provider_session) ?? null : null }
}
export const transcriptOf = (row) => chatSourceOf(row).file
