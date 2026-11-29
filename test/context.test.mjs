import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { extractQuestion, extractLastSay, looksFailed, lastPromptIn, lastAssistantIn, summarizeAnswer, contextTextFor } from '../src/board/context.mjs'
const screens = JSON.parse(readFileSync(new URL('./pane_screens.json', import.meta.url), 'utf8'))
test('permission box → "cmd — 승인할까요?", question paragraph joined', () => {
  assert.equal(extractQuestion(screens.permission), 'npm run build — 승인할까요?')
  assert.equal(extractQuestion(screens.question), '파일 3개를 덮어쓰게 됩니다. 기존 index.html은 백업이 없는데 그대로 진행할까요?')
  assert.match(extractQuestion(screens.trust), /신뢰할까요/)
})
test('last say + failure signal', () => {
  assert.match(extractLastSay(screens.done), /테스트 24건/)
  assert.equal(looksFailed(screens.failed), true)
  assert.equal(looksFailed(screens.done), false)
})
test('last user prompt from jsonl', () => {
  const lines = [{ type: 'user', timestamp: 't1', message: { content: 'a' } }, { type: 'user', isMeta: true, message: { content: 'm' } }, { type: 'user', timestamp: 't2', message: { content: [{ type: 'text', text: ' b ' }] } }].map((o) => JSON.stringify(o)).join('\n')
  assert.deepEqual(lastPromptIn(lines), { at: 't2', text: 'b' })
})

test('후즈업 답변 요약은 메타·코드·제목을 건너뛰고 의미 있는 글을 160자까지 잇는다', () => {
  const answer = '```js\nconst x = 1\n```\n⏱ 예상 5분\n## 결과\n- **테스트** 24건 통과했습니다. 다음 단계입니다.'
  assert.equal(summarizeAnswer(answer), '테스트 24건 통과했습니다. 다음 단계입니다.')
  assert.equal(summarizeAnswer('```js\\nconst x = 1\\n```'), '')
})

// 첫 문장만 고르면 '네, 끝났습니다.'·'전체 테스트 결과가 나왔습니다.'처럼 무엇인지가 빠진 카드가 됐다(운영 보드 실측 2026-11-29).
test('카드 요약: 앞의 맞장구는 건너뛰고, 첫 문장이 내용 없이 짧아도 다음 문장까지 이어 160자 안에 담는다', () => {
  assert.equal(summarizeAnswer('네, 끝났습니다. 맥에서 VM을 새로 만들고 여러 대에 명령을 돌리는 것까지 확인했습니다.'), '맥에서 VM을 새로 만들고 여러 대에 명령을 돌리는 것까지 확인했습니다.')
  assert.match(summarizeAnswer('전체 테스트 결과가 나왔습니다. 1114개 모두 통과했고 tsc 오류는 0입니다.'), /1114개 모두 통과/)
  assert.equal(summarizeAnswer('빌드 실패. 원인은 타입 오류입니다.'), '빌드 실패. 원인은 타입 오류입니다.')
  assert.equal(summarizeAnswer('네, 끝났습니다.'), '네, 끝났습니다.')
  assert.equal(summarizeAnswer('## 결과\n- 테스트 24건 통과\n- 빌드 OK'), '테스트 24건 통과 · 빌드 OK')
  const long = summarizeAnswer('가'.repeat(100) + '입니다. ' + '나'.repeat(100) + '입니다.')
  assert.ok(Array.from(long).length <= 160, String(Array.from(long).length)); assert.ok(long.endsWith('…'))
})

test('transcript assistant fallback과 상태별 문맥 선택', () => {
  const lines = [
    JSON.stringify({ type: 'assistant', timestamp: 't1', message: { content: [{ type: 'text', text: '첫 답변' }] } }),
    JSON.stringify({ type: 'assistant', timestamp: 't2', message: { content: [{ type: 'text', text: `## 완료\n검증을 마쳤습니다.` }] } }),
  ].join('\n')
  assert.deepEqual(lastAssistantIn(lines), { at: 't2', text: '## 완료\n검증을 마쳤습니다.' })
  assert.equal(contextTextFor('working', { last_say: '오래된 답', last_prompt: '새 작업을 진행해 줘' }), '새 작업을 진행해 줘')
  assert.equal(contextTextFor('done', { transcript_last_answer: '## 완료\n검증을 마쳤습니다.' }), '검증을 마쳤습니다.')
  assert.equal(contextTextFor('done', { last_say: '```js\nconst x = 1\n```', last_prompt: '빌드해 줘' }), '빌드해 줘')
  assert.equal(contextTextFor('blocked', { question: '승인할까요?', last_say: '다른 답' }), '승인할까요?')
})
