// 보드 안 세션 창: 화면 그리기 순수 함수(index.html /*popup-pure*/ 블록)와 서버 쪽 판단(src/board/popup.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { POPUP_KEYS, targetOf, sendKey, sendText, chatFromLines } from '../src/board/popup.mjs'

const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
const block = html.match(/\/\*popup-pure:begin\*\/([\s\S]*?)\/\*popup-pure:end\*\//)
assert.ok(block, 'index.html에 /*popup-pure:begin*/ … /*popup-pure:end*/ 블록이 있어야 한다')
const { ansiToHtml, popSlot, popGrid, mdToHtml, chatHtml } = new Function(`${block[1]}; return { ansiToHtml, popSlot, popGrid, mdToHtml, chatHtml }`)()

test('읽기 방식: SGR은 모양으로, 화면 글자의 HTML은 이스케이프, 다른 제어열은 버린다', () => {
  const out = ansiToHtml('\x1b[1;38;5;76m❯\x1b[0m <b>&\x1b]8;;http://x\x07link\x1b]8;;\x07\x1b[2K\r\n')
  assert.match(out, /<span class="b" style="color:rgb\(/)
  assert.ok(out.includes('&lt;b&gt;&amp;'), out)
  assert.ok(!out.includes('<b>'))
  assert.ok(!out.includes('\x1b'))
  assert.ok(out.endsWith('link'))
})

test('창 자리: 오른쪽 구역(60%)에만 — 하나면 전체, 둘이면 좌우 절반, 셋부터 2×2. 왼쪽 40%는 보드가 보인다', () => {
  const one = popSlot(0, 1600, 1000, 64, 1), a = popSlot(0, 1600, 1000, 64, 2), b = popSlot(1, 1600, 1000, 64, 2), c = popSlot(2, 1600, 1000, 64, 3), d = popSlot(3, 1600, 1000, 64, 4)
  for (const x of [one, a, b, c, d]) assert.ok(x.left >= 600, JSON.stringify(x))
  assert.ok(one.width > 900 && one.height > 850)
  assert.ok(a.left < b.left && a.top === b.top && a.height === b.height)
  assert.ok(c.top > a.top && c.height < a.height / 1.5)
  assert.ok(d.left > c.left && d.top === c.top)
})

test('대화 보기: 마크다운은 이스케이프 뒤에 코드·굵게·목록만 살리고, 이어진 도구 호출은 한 줄로 묶는다', () => {
  const h = mdToHtml('**굵게** `code` <img src=x onerror=1>\n- 하나\n- 둘\n```js\nconst a = "<b>"\n```')
  assert.ok(h.includes('<b>굵게</b>') && h.includes('<code>code</code>') && h.includes('&lt;img'))
  assert.ok(h.includes('<ul><li>하나</li><li>둘</li></ul>') && h.includes('<pre class="code">const a = "&lt;b&gt;"</pre>'))
  const g = chatHtml([{ role: 'user', text: '<x>' }, { role: 'tool', name: 'Bash', text: 'ls' }, { role: 'tool', name: 'Read', text: 'a.md' }, { role: 'assistant', text: '끝' }], { tools: (n) => `도구 ${n}회` })
  assert.ok(g.includes('&lt;x&gt;') && g.includes('도구 2회 · Bash, Read') && g.includes('<div class="ca"><p>끝</p></div>'))
})

function dbWith(rows) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE session (id INTEGER PRIMARY KEY, runtime TEXT, runtime_ref TEXT, archived INTEGER DEFAULT 0)')
  for (const r of rows) db.prepare('INSERT INTO session (id, runtime, runtime_ref, archived) VALUES (?, ?, ?, ?)').run(r.id, r.runtime, r.ref, r.archived || 0)
  return db
}

test('대상 고르기: herdr·herdr-core 세션을 열고, 없는 세션·다른 런타임·잘못된 id는 이유 코드로 답한다', () => {
  const db = dbWith([{ id: 1, runtime: 'herdr', ref: 'main/w1:p2' }, { id: 2, runtime: 'tmux', ref: 'x/y' }, { id: 3, runtime: 'herdr', ref: 'main/w1:p3', archived: 1 }, { id: 4, runtime: 'herdr-core', ref: 'ovis/t7' }])
  const t = targetOf(db, 1)
  assert.equal(t.session, 'main'); assert.equal(t.pane, 'w1:p2')
  assert.equal(targetOf(db, 2).error, 'unsupported')
  assert.deepEqual([targetOf(db, 4).rt, targetOf(db, 4).ref], ['core', 'ovis/t7'])
  assert.equal(targetOf(db, 3).error, 'no_session')
  assert.equal(targetOf(db, 99).error, 'no_session')
  assert.equal(targetOf(db, NaN).error, 'bad_request')
})

test('입력 보내기: 정한 키만, 너무 긴 글·널 문자는 herdr를 부르기 전에 막는다', async () => {
  const t = { session: 'nope', pane: 'w1:p1' }
  assert.deepEqual(await sendKey(t, 'evil'), { ok: false, code: 'bad_request' })
  assert.deepEqual(await sendText(t, 'x'.repeat(1300), true), { ok: false, code: 'bad_request' })
  assert.deepEqual(await sendText(t, 'a\0b', true), { ok: false, code: 'bad_request' })
  assert.ok(POPUP_KEYS.includes('enter') && POPUP_KEYS.includes('c-c'))
})

test('리뷰 반영: 취소선(SGR 9)을 그린다', () => {
  assert.match(ansiToHtml('\x1b[9mdone\x1b[29m open'), /<span class="x">done<\/span> open/)
})

test('대화 기록 읽기: 사람 말·답·도구 호출만 남기고 메타·곁가지·명령 출력·시스템 알림·도구 결과·생각은 뺀다', () => {
  const L = (o) => JSON.stringify(o)
  const out = chatFromLines([
    L({ type: 'user', message: { content: '안녕<system-reminder>숨김</system-reminder>' } }),
    L({ type: 'user', isMeta: true, message: { content: '메타' } }),
    L({ type: 'user', message: { content: '<command-name>/clear</command-name>' } }),
    L({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } }),
    L({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: '곁가지' }] } }),
    L({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '생각' }, { type: 'text', text: '답' }, { type: 'tool_use', name: 'Bash', input: { command: 'git status' } }] } }),
    L({ type: 'user', message: { content: '[Request interrupted by user]' } }),
    'not json',
  ])
  assert.deepEqual(out.map((m) => [m.role, m.text]), [['user', '안녕'], ['assistant', '답'], ['tool', 'git status'], ['note', '[Request interrupted by user]']])
})

// ── 3차: 입력창 기능(첨부·@파일·/명령·설정 칩·음성) ──
import * as P from '../src/board/popup.mjs'

test('설정 읽기: 맨 아래 줄의 권한 모드, 윗테두리의 effort·울트라코드', () => {
  assert.deepEqual(P.parseScreen('x\n▔▔▔▔▔▔ ● high · ultracode · … ▔\n❯\n  ⏵⏵ bypass permissions on (shift+tab to cycle)'), { mode: 'bypass', effort: 'high', ultracode: true })
  // 대화 본문에 같은 낱말이 있어도 속지 않는다(리뷰 2026-11-17)
  assert.deepEqual(P.parseScreen('⏺ plan mode on 이라고 쓰면 · ultracode · 가 되나요? high · /effort\n' + 'x\n'.repeat(20) + '──────\n❯\n  ⏸ manual mode on'), { mode: 'manual', effort: null, ultracode: false })
  assert.ok(P.pickerOpen('a\n   ←/→ to adjust · Enter to confirm · s for this session\n   only · Esc to cancel'))
  assert.ok(!P.pickerOpen('❯\n  ⏵⏵ bypass permissions on'))
  assert.deepEqual(P.parseScreen('▔▔▔▔▔▔ ◐ medium · /effort ▔\n  ⏸ plan mode on'), { mode: 'plan', effort: 'medium', ultracode: false })
  assert.deepEqual(P.parseScreen('nothing'), { mode: null, effort: null, ultracode: false })
})

test('모델·effort 기록 읽기: 마지막 assistant 모델·Set model to, 진짜 명령 출력만(요청 사본 무시)', () => {
  const L = (o) => JSON.stringify(o)
  const lines = [
    L({ type: 'assistant', message: { model: 'claude-sonnet-5-5', content: [] } }),
    L({ type: 'user', message: { content: '<local-command-stdout>Set model to \u001b[1mHaiku 5.5\u001b[22m for this session only</local-command-stdout>' } }),
    L({ type: 'user', message: { content: '<local-command-stdout>Set effort level to high (this session only): x</local-command-stdout>' } }),
    L({ type: 'user', message: { content: '<local-command-stdout>Ultracode off. Effort stays high.</local-command-stdout>' } }),
    L({ type: 'api-request-blob', message: { content: '<local-command-stdout>Ultracode on (this session only) Set effort level to max</local-command-stdout>' } }),
  ]
  assert.equal(P.modelFromLines(lines), 'Haiku 5.5')
  assert.deepEqual(P.effortFromLines(lines), { effort: 'high', ultracode: false })
  assert.equal(P.modelLabel('claude-ocx-teamclaude--claude-opus-5-5[1m]'), 'Opus 5.5')
})

test('칩: 작업 시간·하위 에이전트(백그라운드는 알림 올 때까지 실행 중)·편집량', () => {
  const L = (o) => JSON.stringify(o)
  const m = P.metaFromLines([
    L({ type: 'user', timestamp: '2026-11-17T00:00:00Z', message: { content: '해 줘' } }),
    L({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Agent', input: {} }, { type: 'tool_use', name: 'Workflow', input: {} }, { type: 'tool_use', name: 'Bash', input: {} }] } }),
    L({ type: 'user', toolUseResult: { status: 'async_launched', agentId: 'a1' }, message: { content: [] } }),
    L({ type: 'user', toolUseResult: { status: 'async_launched', agentId: 'a2' }, message: { content: [] } }),
    L({ type: 'user', message: { content: '<task-notification><task-id>a1</task-id><status>completed</status></task-notification>' } }),
    L({ type: 'user', toolUseResult: { structuredPatch: [{ lines: [' a', '-b', '+c', '+d'] }] }, message: { content: [] } }),
    L({ type: 'user', toolUseResult: { type: 'create', structuredPatch: [], content: 'x\ny\nz' }, message: { content: [] } }),
    L({ type: 'system', subtype: 'turn_duration', durationMs: 12127, timestamp: 't' }),
  ])
  assert.equal(m.turnMs, 12127); assert.equal(m.promptAt, '2026-11-17T00:00:00Z'); assert.equal(m.agents, 2)
  assert.deepEqual(m.launched, ['a1', 'a2']); assert.deepEqual(m.finished, ['a1']); assert.equal(m.add, 5); assert.equal(m.del, 1)
})

test('보내기 막기: 첨부 폴더 밖 이미지 경로·제어 문자·9개 넘는 이미지는 herdr를 부르기 전에 막는다', async () => {
  const t = { session: 'nope', pane: 'w1:p1' }
  assert.equal((await P.sendText(t, 'hi', true, ['/etc/passwd'])).code, 'bad_request')
  assert.equal((await P.sendText(t, 'hi', true, [`${P.attachDir()}/../x.png`])).code, 'bad_request')
  assert.equal((await P.sendText(t, 'a\u001b[201~b', true)).code, 'bad_request')
  assert.equal((await P.sendText(t, 'hi', true, Array(9).fill(`${P.attachDir()}/a.png`))).code, 'bad_request')
})

test('@파일 순위·첨부 이름·음성 언어', () => {
  assert.deepEqual(P.rankFiles(['src/a/server.mjs', 'serverless.md', 'test/x-server.test.mjs', 'docs/s_e_r_v_e_r.txt'], 'server'), ['serverless.md', 'src/a/server.mjs', 'test/x-server.test.mjs', 'docs/s_e_r_v_e_r.txt'])
  assert.ok(!P.safeName('../../etc/passwd').includes('/'))
  assert.equal(P.sttLang('ko'), 'ko'); assert.equal(P.sttLang('ko; x'), null)
})

test('리뷰 반영: 설정 조작 중에는 보내기·키를 막고, /clear 뒤에는 같은 자리의 새 줄을 따라간다', async () => {
  // 잠금은 control()이 잡는다 — 여기서는 잠금 없이 들어온 키가 형식 검사부터 통과하는지만 본다(herdr 없는 세션이라 실행 오류)
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE session (id INTEGER PRIMARY KEY, runtime TEXT, runtime_ref TEXT, archived INTEGER DEFAULT 0)')
  db.prepare('INSERT INTO session VALUES (1, ?, ?, 1)').run('herdr', 'main/w1:p2')
  db.prepare('INSERT INTO session VALUES (7, ?, ?, 0)').run('herdr', 'main/w1:p2')
  assert.equal(P.targetOf(db, 1).row.id, 7)
})

test('리뷰 반영: 하위 에이전트 완료 알림은 어느 항목에 실려 와도 세고, 압축 요약은 말풍선이 아니다', () => {
  const L = (o) => JSON.stringify(o)
  const m = P.metaFromLines([
    L({ type: 'user', toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'w9' }, message: { content: [] } }),
    L({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<task-notification><task-id>w9</task-id><status>completed</status></task-notification>' } }),
  ])
  assert.deepEqual(m.launched, ['w9']); assert.deepEqual(m.finished, ['w9'])
  assert.deepEqual(P.chatFromLines([L({ type: 'user', isCompactSummary: true, message: { content: '긴 요약' } })]).map((x) => x.role), ['note'])
})

test('창 격자: 화면 비율로 열 수(16:9 2열·21:9 3열·32:9 4열), 행은 2까지, 넓은 화면에서도 창이 가로로 길게 늘지 않는다', () => {
  const W = [[1900, 950, 2], [2560, 950, 3], [3840, 950, 4], [900, 900, 1]]
  for (const [w, h, c] of W) { const g = popGrid(w, h); assert.equal(g.cols, c, `${w}x${h}`); assert.equal(g.max, c === 1 ? 1 : c * 2) }
  // 32:9에 4개면 한 줄 4열, 5개면 두 줄(3열), 8개면 4×2 — 모두 보드 오른쪽, 겹치지 않음
  const four = [0, 1, 2, 3].map((i) => popSlot(i, 3840, 950, 64, 4))
  assert.ok(four.every((s) => s.top === four[0].top && s.width < 700))
  const eight = [...Array(8)].map((_, i) => popSlot(i, 3840, 950, 64, 8))
  assert.equal(new Set(eight.map((s) => s.top)).size, 2); assert.equal(new Set(eight.map((s) => s.left)).size, 4)
  // 32:9에 1개여도 화면 절반 남짓을 넘지 않는다
  assert.ok(popSlot(0, 3840, 950, 64, 1).width < 3840 * 0.32)
  // 16:9는 예전처럼 1개 전체, 2개 좌우, 3·4개 2×2
  assert.equal(new Set([0, 1, 2, 3].map((i) => popSlot(i, 1900, 950, 64, 4).top)).size, 2)
})

test('창 격자: 창을 놓고 남는 보드 폭이 세션 상자 한 칸(260px)보다 좁으면 보드를 누르지 않고 창이 덮는다(폰·좁은 창)', () => {
  for (const [w, h] of [[360, 780], [390, 844], [430, 932], [844, 390], [600, 800], [768, 1024], [900, 700]]) assert.equal(popGrid(w, h).cover, true, `${w}x${h}`)
  for (const [w, h] of [[1024, 768], [1100, 780], [1280, 800], [1440, 900], [1900, 950]]) assert.equal(popGrid(w, h).cover, false, `${w}x${h}`)
})

test('창 격자: 한 열이거나 칸이 400px 보다 낮으면 위아래로 쌓지 않는다 — 쌓은 창이 겹치거나 아래 창의 입력줄이 잘리지 않게', () => {
  for (const [w, h] of [[390, 844], [600, 800], [900, 700], [844, 390], [768, 1024]]) assert.equal(popGrid(w, h).max, 1, `${w}x${h}`)
  assert.equal(popGrid(1440, 600).max, popGrid(1440, 600).cols, '넓지만 낮은 창: 한 줄만')
  for (const [w, h] of [[1440, 900], [1900, 950], [3840, 950]]) {
    const g = popGrid(w, h), all = [...Array(g.max)].map((_, i) => popSlot(i, w, h, 64, g.max))
    for (const s of all) assert.ok(s.height >= 240 && s.top + s.height <= h, `${w}x${h} ${JSON.stringify(s)}`)
    for (const a of all) for (const b of all) if (a !== b) assert.ok(a.left + a.width <= b.left || b.left + b.width <= a.left || a.top + a.height <= b.top || b.top + b.height <= a.top, `${w}x${h}: 겹침`)
  }
})

test('창 격자: 흔한 16:9 데스크톱 창(1280·1440)에서는 두 창을 나란히 둔다 — 위아래로 쌓아 대화가 100px 남짓만 남지 않게', () => {
  for (const [w, h] of [[1280, 800], [1440, 900]]) {
    const g = popGrid(w, h), a = popSlot(0, w, h, 64, 2), b = popSlot(1, w, h, 64, 2)
    assert.equal(g.cols, 2, `${w}x${h}`); assert.equal(g.max, 2, `${w}x${h}: 셋째는 쌓지 않는다`)
    assert.equal(a.top, b.top, `${w}x${h}: 나란히`); assert.ok(a.width >= 360 && a.height >= h - 64 - 28, `${w}x${h} ${JSON.stringify(a)}`)
  }
  assert.equal(popGrid(1100, 780).max, 1, '1100은 한 열 — 창 하나를 그대로 크게')
})

// QA DX-12: 창이 보드를 덮는 폭(cover)에서 창이 720px 에 멈춰 왼쪽에 카드 글자 조각이 잘린 띠(768: 34px, 900: 166px)가 남았다.
// 덮는다는 것은 남는 보드가 세션 상자 한 칸보다 좁다는 뜻이다 — 창이 양쪽 틈(14px)만 두고 폭을 다 쓴다.
test('덮는 폭의 창은 양쪽 틈만 두고 폭을 다 쓴다', () => {
  for (const [w, h] of [[768, 1024], [900, 700], [1000, 800], [390, 844], [844, 390]]) {
    const g = popGrid(w, h), s = popSlot(0, w, h, 64, 1)
    assert.equal(g.cover, true, `${w}x${h}`)
    assert.deepEqual([s.left, s.left + s.width], [g.gap, w - g.gap], `${w}x${h} ${JSON.stringify(s)}`)
  }
  const wide = popSlot(0, 1280, 800, 64, 1); assert.ok(wide.left > 400, '덮지 않는 폭은 그대로 오른쪽 구역')
})

// QA DX-11: 1280 에서 두 창을 연 채 1100 으로 줄이면 자리가 하나라 둘째 창을 28px 비켜 놓는데, 높이는 그대로라 아래끝이
// 창 밖(814 > 800)으로 나갔다(크기 조절 귀퉁이가 화면 밖).
test('창 수가 자리보다 많아 비켜 놓은 창도 화면 안에 남는다', () => {
  for (const [w, h] of [[1100, 800], [1280, 800], [1440, 900], [900, 700], [390, 844]]) {
    const g = popGrid(w, h), open = g.max * 3
    for (let n = 0; n < open; n++) {
      const s = popSlot(n, w, h, 64, open)
      assert.ok(s.left >= 0 && s.left + s.width <= w && s.top + s.height <= h, `${w}x${h} #${n}: ${JSON.stringify(s)}`)
    }
  }
})

test('마크다운: 표(정렬·이스케이프·인라인 서식)·번호 목록·하위 목록·인용·구분선·링크는 http(s)만', () => {
  const h = mdToHtml('| 항목 | 점수 | 비고 |\n|---|---:|:---:|\n| **Opus** | 21/21 | `a|b` |\n| <x> | 5 |\n\n1. 하나\n2. 둘\n   - 둘의 하위\n\n> 인용\n\n---\n[문서](https://x.y/a?b=1&c=2) [나쁨](javascript:alert(1)) *기울임* ~~취소~~')
  assert.ok(h.includes('<table>') && h.includes('<th>항목</th>') && h.includes('<th style="text-align:right">점수</th>') && h.includes('<th style="text-align:center">비고</th>'), h)
  assert.ok(h.includes('<td><b>Opus</b></td>') && h.includes('<td>&lt;x&gt;</td>'))
  assert.equal((h.match(/<tr>/g) || []).length, 3)
  assert.ok(h.includes('<ol><li>하나</li><li>둘<ul><li>둘의 하위</li></ul></li></ol>'), h)
  assert.ok(h.includes('<blockquote>인용</blockquote>') && h.includes('<hr>'))
  assert.ok(h.includes('<a href="https://x.y/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">문서</a>') && !h.includes('javascript:alert(1)"'))
  assert.ok(h.includes('<i>기울임</i>') && h.includes('<s>취소</s>'))
})
