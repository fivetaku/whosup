// 세션 창의 겉(여닫기·대화 스크롤·이름과 역할): 실제 창 코드를 하네스 DOM 에서 돌린다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { page, state, copyOf } from '../test-support/popup-ui.mjs'

const EN = copyOf('en')

// D-firstrun: 첫 실행 안내는 모달이다. 떠 있는 동안 창이 열리면 안내가 창의 절반을 덮었다(QA DX-5, 게이트 노트 8).
test('첫 실행 안내가 떠 있는 동안에는 세션 창을 열지 않고 까닭을 알린다 — 안내가 닫히면 연다', () => {
  const ui = page('en')
  const guide = ui.document.body.appendChild(Object.assign(new (ui.p.el.constructor)('div'), { id: 'firstrun' }))
  assert.equal(ui.openPop(8), undefined)
  assert.equal(ui.pops.has(8), false)
  assert.deepEqual(ui.toasts, [EN.guideOpen])
  guide.hidden = true
  assert.ok(ui.openPop(8))
  assert.equal(ui.pops.has(8), true)
})

// QA DX-2: 위로 굴려 읽는 동안 새 말이 오면 대화가 맨 위(가장 오래된 말)로 뛰었다. WebKit 은 내용을 통째로 바꾼 상자의
// scrollTop 을 0 으로 돌린다(실측 3180 → 0) — 하네스의 대화 상자가 그대로 흉낸다.
const META = { turnMs: null, promptAt: null, agents: 0, launched: [], finished: [], add: 0, del: 0 }
const turn = (i) => [{ role: 'user', text: `question ${i}` }, { role: 'assistant', text: `answer ${i}` }]
async function chat(ui, d) { await setImmediate(); ui.reads.filter((r) => r.url.startsWith('/api/term/chat?') && !r.done).forEach((r) => { r.done = true; r.resolve({ ok: true, chat: true, meta: META, id: 7, ...d }) }); for (let i = 0; i < 4; i++) await setImmediate() }
test('위로 굴려 읽는 동안 새 말이 와도 읽던 자리를 지키고, 바닥에 붙어 있으면 따라간다', async () => {
  const ui = page('en'), box = ui.p.el.querySelector('.popchat')
  const paint = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'innerHTML')
  Object.defineProperty(box, 'innerHTML', { get: paint.get, set(v) { paint.set.call(this, v); this.scrollTop = 0; this.scrollHeight += 400 } })
  box.scrollHeight = 4000
  await chat(ui, { reset: true, messages: [1, 2, 3].flatMap(turn), offset: 6 })
  assert.equal(box.scrollTop, box.scrollHeight, '처음에는 마지막 말에')
  ui.p.stick = false; box.scrollTop = 3180            // 사람이 위로 굴렸다(popupInit 의 scroll 듣기가 stick 을 끈다)
  ui.expire(1000); await chat(ui, { reset: false, messages: turn(4), offset: 8 })
  assert.equal(ui.p.msgs.length, 8)
  assert.equal(box.scrollTop, 3180, '읽던 자리 그대로')
  ui.p.stick = true
  ui.expire(1000); await chat(ui, { reset: false, messages: turn(5), offset: 10 })
  assert.equal(box.scrollTop, box.scrollHeight, '바닥에 붙어 있으면 새 말을 따라간다')
})

// 자동 모드와 화면 읽기 프로그램은 창의 단추를 이름으로 찾는다. 좋은 창(두 창을 나란히 열거나 휴대폰)은 보내기 글자(.sl)를 숨겨
// 보내기·중지 단추의 이름이 비었다(QA DX-8).
test('보내기·중지 단추는 글자가 숨는 좁은 창에서도 이름(aria-label)이 있고, 바뀔 때 함께 바뀐다', async () => {
  const ui = page('en'), send = () => ui.p.el.querySelector('[data-pop-send]')
  assert.equal(send().getAttribute('aria-label'), EN.send, '처음 그린 단추')
  await ui.load(state('idle', null))
  assert.equal(send().getAttribute('aria-label'), EN.send)
  await ui.load(state('working', null))
  assert.equal(send().dataset.stop, '1')
  assert.equal(send().getAttribute('aria-label'), EN.stop)
})

// QA DX-9: 닫기·녹음 취소는 ×, 화살표 키는 글자 모양, 마이크는 150자 도움말, 입력란은 바뀌는 자리 표시 글, 설정 칩은 값과 ▾ 로만 불렸다.
test('창의 단추·입력란은 기호·도움말·자리 표시 글이 아닌 이름을 갖는다', async () => {
  const ui = page('en'), q = (sel) => ui.p.el.querySelector(sel), name = (sel) => q(sel).getAttribute('aria-label')
  await ui.load({ ...state('idle', null), claude: true, can_submit: true, mode: 'auto', effort: 'high', modelLabel: 'Opus 5.5' })
  assert.equal(name('[data-pop-close]'), EN.close)
  assert.equal(name('[data-rec="cancel"]'), EN.recCancel)
  for (const k of ['up', 'down', 'left', 'right']) assert.equal(name(`.popkeys [data-tk="${k}"]`), EN.keyNames[k], k)
  for (const sel of ['[data-pop-mic]', '.popkeys [data-tk="mic"]']) {
    assert.equal(name(sel), EN.micName, sel)
    assert.equal(q(sel).getAttribute('title'), EN.micTip, `${sel}: 긴 설명은 도움말로 남는다`)
  }
  assert.equal(name('.popin textarea'), EN.phShort)
  assert.deepEqual(['model', 'effort', 'mode', 'ultra'].map((k) => name(`[data-ctl="${k}"]`)),
    [`${EN.cModel}: Opus 5.5`, `${EN.cEffort}: High`, `${EN.cMode}: ${EN.modes.auto}`, EN.cUltra])
  await ui.click(q('[data-pop-tab="term"]'))
  assert.equal(name('.popin textarea'), EN.phTermShort)
})

// QA DX-10: 창은 역할·이름이 없는 div 였고, 탭은 고른 상태가 class 뿐, 알림·상태 줄·창 안내는 라이브 영역이 아니었고,
// '/'·'@' 목록은 listbox·option 이 아니었다(입력란의 aria-activedescendant 도 없음). 키 줄은 묶음 이름이 없었다.
test('창·탭·알림·목록·키 줄이 역할과 상태를 드러낸다', async () => {
  const ui = page('en'), q = (sel) => ui.p.el.querySelector(sel), at = (sel, a) => q(sel).getAttribute(a)
  await ui.load({ ...state('idle', null), claude: true, can_submit: true, ultracode: false })
  assert.equal(ui.p.el.getAttribute('role'), 'dialog')
  assert.equal(ui.p.el.getAttribute('aria-label'), q('.pophead b').textContent)
  assert.equal(at('.seg', 'role'), 'tablist')
  const tabs = () => ui.p.el.querySelectorAll('[data-pop-tab]').map((b) => [b.getAttribute('role'), b.dataset.popTab, b.getAttribute('aria-selected')])
  assert.deepEqual(tabs(), [['tab', 'chat', 'true'], ['tab', 'term', 'false']])
  for (const sel of ['.popstatus', '.popnote']) assert.equal(at(sel, 'role'), 'status', sel)
  assert.deepEqual([at('.popkeys', 'role'), at('.popkeys', 'aria-label')], ['group', EN.keysLabel])
  assert.equal(at('[data-ctl="ultra"]', 'aria-pressed'), 'false')
  // '/' 목록: listbox 안의 option, 입력란이 고른 줄을 가리키고 화살표로 따라간다. 닫으면 가리키지 않는다.
  await ui.input('/r')
  ui.reads.find((r) => r.url === '/api/term/commands?id=7').resolve({ ok: true, commands: [{ name: 'review', desc: 'd' }, { name: 'resume', desc: 'd' }] })
  for (let i = 0; i < 4; i++) await setImmediate()
  const ac = q('.ac'), ta = q('.popin textarea'), opts = () => ac.querySelectorAll('[data-ac]')
  assert.equal(ac.hidden, false)
  assert.deepEqual([ac.getAttribute('role'), ac.getAttribute('aria-label')], ['listbox', EN.acLabel])
  assert.equal(ta.getAttribute('aria-controls'), ac.getAttribute('id'))
  assert.deepEqual(opts().map((o) => [o.getAttribute('role'), o.getAttribute('aria-selected')]), [['option', 'true'], ['option', 'false']])
  assert.equal(ta.getAttribute('aria-activedescendant'), opts()[0].getAttribute('id'))
  await ui.event('keydown', { key: 'ArrowDown' })
  assert.deepEqual(opts().map((o) => o.getAttribute('aria-selected')), ['false', 'true'])
  assert.equal(ta.getAttribute('aria-activedescendant'), opts()[1].getAttribute('id'))
  await ui.event('keydown', { key: 'Escape' })
  assert.equal(ac.hidden, true)
  assert.equal(ta.getAttribute('aria-activedescendant'), null)
  // 대화 기록이 없는 세션: 대화 탭이 그 사실을 설명으로 갖는다(도움말만이 아니다)
  await setImmediate(); ui.reads.filter((r) => r.url.startsWith('/api/term/chat?')).forEach((r) => r.resolve({ ok: true, chat: false }))
  for (let i = 0; i < 4; i++) await setImmediate()
  assert.equal(at('[data-pop-tab="chat"]', 'aria-description'), EN.noChat)
  assert.deepEqual(tabs().map((t) => t[2]), ['false', 'true'])
})
test('보드 알림(#toast)은 라이브 영역이다', () => {
  const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
  assert.ok(html.includes('<div class="toast" id="toast" role="status" aria-live="polite"></div>'))
})

// F2: 창마다 붙인 크기 감시(ResizeObserver 둘)와 창이 건 예약(알림 지우기·바쁨 표시·최대화 뒤 맞춤·보낸 뒤 대화 읽기)이 닫은 뒤에도 남아,
// 여닫을 때마다 감시와 닫힌 창을 잡은 콜백이 쌓였다. 닫는 애니메이션 뒤 창을 걷어 내는 예약만 남고, 그것도 닫힌 그 창만 걷는다.
const pending = (ui) => [...ui.timers.values()].map((t) => t.ms).sort((a, b) => a - b)
const closeBtn = (p) => p.el.querySelector('[data-pop-close]')
// 닫을 때 아직 오가던 상태 요청: 브라우저에서는 끝나며 제 시한 예약을 지운다. 끝난 뒤 닫힌 창은 다시 읽기를 예약하지 않는다.
const answerStates = async (ui) => { ui.reads.filter((r) => r.url.startsWith('/api/term/state?')).forEach((r) => r.resolve(state('idle', null))); for (let i = 0; i < 4; i++) await setImmediate() }
test('같은 창을 여닫기를 되풀이해도 크기 감시와 그 창의 예약이 닫을 때 함께 사라진다', async () => {
  const ui = page('en'), pl = ui.document.getElementById('pops')
  assert.equal(ui.observers.size, 2, '창 하나에 크기 감시 둘')
  await ui.load(state('idle', null))
  await chat(ui, { reset: true, messages: turn(1), offset: 2 })
  await ui.input('hi'); await ui.enter(); await ui.settle()
  await ui.event('dblclick', { target: ui.p.el.querySelector('.pophead') })
  await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]')); await ui.settle()
  const screen = async (text) => { await ui.settle(); ui.reads.filter((r) => r.url.startsWith('/api/term/screen?') && !r.done).forEach((r) => { r.done = true; r.resolve({ ok: true, text }) }); for (let i = 0; i < 4; i++) await setImmediate() }
  await screen('a'); ui.expire(350); await screen('b')
  assert.ok(ui.p.el.classList.contains('busy'), '바뀐 화면은 바쁨 표시')
  await ui.click(closeBtn(ui.p)); await answerStates(ui)
  assert.equal(ui.observers.size, 0, '닫으면 크기 감시를 끊는다')
  assert.deepEqual(pending(ui), [240], '남는 예약은 창을 걷어 내는 것 하나')
  ui.expire(240)
  assert.deepEqual(pl.children, [])
  for (let i = 0; i < 20; i++) {
    const p = ui.openPop(7)
    assert.equal(ui.observers.size, 2, `${i}: 연 창의 감시`)
    await ui.click(closeBtn(p)); await answerStates(ui)
    assert.equal(ui.observers.size, 0, `${i}: 닫으면 처음으로`)
    ui.expire(240)
    assert.deepEqual(pending(ui), [], `${i}: 남은 예약 없음`)
    assert.deepEqual(pl.children, [])
  }
})
test('닫히는 애니메이션 중에 같은 세션 창을 다시 열면 새 창은 걷히지 않고 감시도 살아 있다', async () => {
  const ui = page('en'), pl = ui.document.getElementById('pops'), old = ui.p
  await ui.click(closeBtn(old))
  const p = ui.openPop(7)
  assert.notEqual(p, old)
  assert.equal(ui.observers.size, 2)
  ui.expire(240)
  assert.deepEqual(pl.children, [p.el], '걷어 내는 예약은 닫힌 창만 걷는다')
  assert.equal(ui.pops.get(7), p)
  assert.equal(ui.observers.size, 2)
})
