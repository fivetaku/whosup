// 세션 창 터미널 탭: 실제 터미널(xterm)에 붙고, 친 바이트·가상 키·마이크 글을 그 흐름으로 보낸다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
import { page, state, deferred, copyOf } from '../test-support/popup-ui.mjs'

const KO = copyOf('ko')

const STREAM = 'a1b2c3d4e5f6a1b2c3d4e5f6'
async function openTerm(policy = {}, hooks = {}) {
  const ui = page('ko', false, policy, 'herdr-core', { xterm: true, ...hooks })
  await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]')); await setImmediate()
  const es = ui.reads.find((r) => r.url === '/api/term/stream?id=7')?.es
  const box = ui.p.el.querySelector('.popxterm'); if (box) box.clientWidth = 838   // 데스크톱 보드의 세션 창 폭
  return { ui, es }
}
const typed = (ui) => ui.sent.filter(([path]) => path === '/api/term/input').map(([, body]) => body.data)
const flush = async () => { for (let i = 0; i < 4; i++) await setImmediate() }

test('터미널 탭: 입력창 대신 터미널을 띄우고, 붙으면 바로 창 크기를 가져온다(원래 크기 알림은 그 뒤로 따르지 않는다)', async () => {
  const { ui, es } = await openTerm()
  assert.ok(es, 'stream opened')
  assert.equal(ui.p.mode, 'xterm')
  es.emit('size', { rows: 120, cols: 200, stream: STREAM }); await flush()
  assert.deepEqual([ui.p.xt.rows, ui.p.xt.cols, ui.p.xt.options.fontSize, ui.p.stream], [30, 90, 14, STREAM])
  assert.deepEqual(ui.sent.map(([path, b]) => [path, b.id, b.stream, b.rows, b.cols]), [['/api/term/resize', 7, STREAM, 30, 90]])
  es.emit('size', { rows: 120, cols: 200 })
  assert.deepEqual([ui.p.xt.rows, ui.p.xt.cols], [30, 90])
  es.onmessage({ data: Buffer.from('hi\r\n').toString('base64') })
  assert.deepEqual([...ui.p.xt.written[0]], [...Buffer.from('hi\r\n')])
})

test('친 바이트는 그 흐름으로 그대로 간다 — 붙기 전(흐름 id 없음)에는 보내지 않는다', async () => {
  const { ui, es } = await openTerm()
  ui.p.xt.type('x'); await flush()
  assert.deepEqual(typed(ui), [])
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  ui.p.xt.type('안'); ui.p.xt.type('녕\r'); await flush()
  assert.deepEqual(ui.sent.filter(([p]) => p === '/api/term/input').map(([, b]) => [b.id, b.stream, b.data]), [[7, STREAM, '안녕\r']])
})

test('크기 알림이 끝나기 전에 친 글은 기다렸다가 보낸다 — 따로 가는 두 요청의 순서가 서버에서 바뀌지 않게', async () => {
  const { ui, es } = await openTerm()
  const held = deferred(); ui.replies.push(held.promise)               // 크기 알림의 답이 아직 오지 않음
  es.emit('size', { rows: 120, cols: 200, stream: STREAM })
  await ui.p.xt.type('a'); ui.p.xt.reply('\x1b[?1;2c'); await flush()
  assert.deepEqual(ui.sent.map(([path, b]) => [path, b.rows ?? b.data]), [['/api/term/resize', 30]])
  held.resolve({ ok: true, data: { ok: true } }); await flush()
  assert.deepEqual(ui.sent.map(([path, b]) => [path, b.rows ?? b.data]), [['/api/term/resize', 30], ['/api/term/input', 'a\x1b[?1;2c']])
})

// RG-1: 크기 알림(POST /api/term/resize)이 네트워크 오류로 거절되면 보내기가 그 거절을 기다리다 마이크로태스크로 끝없이 돌았다(탭이 멈춤).
// p.stream 을 읽는 횟수를 세어 막는다: 끝없이 도는 코드도 cap 번째에서 멈춰 테스트가 바로 실패한다.
const capStream = (p, cap = 2000) => { let v = p.stream, reads = 0; Object.defineProperty(p, 'stream', { configurable: true, get() { return ++reads > cap ? null : v }, set(x) { v = x } }); return () => reads }
const netFail = { then: (_, reject) => reject(new TypeError('Failed to fetch')) }
test('크기 알림이 실패해도 탭이 멈추지 않고 친 글을 보낸다 — 안내를 띄우고 다음 맞춤에서 크기를 다시 알린다', async () => {
  const { ui, es } = await openTerm()
  const reads = capStream(ui.p)
  es.emit('size', { rows: 120, cols: 200, stream: STREAM }); await flush()      // 붙을 때 크기 알림은 간다
  ui.replies.push(netFail)                                                      // 창 크기가 바뀜 때의 크기 알림이 실패한다
  ui.p.fit.proposeDimensions = () => ({ cols: 70, rows: 20 })
  for (const fn of ui.resizes) fn(); ui.expire(150); await flush()
  await ui.p.xt.type('a'); await flush()
  assert.ok(reads() < 200, `p.stream read ${reads()} times`)
  assert.deepEqual(ui.sent.map(([path, b]) => [path, b.rows ?? b.data]), [['/api/term/resize', 30], ['/api/term/resize', 20], ['/api/term/input', 'a']])
  assert.ok(ui.p.el.querySelector('.popnote').classList.contains('on'), 'a short note says the size was not sent')
  for (const fn of ui.resizes) fn(); ui.expire(150); await flush()             // 다음 맞춤: 같은 크기라도 다시 알린다
  assert.deepEqual(ui.sent.at(-1).slice(0, 1).concat(ui.sent.at(-1)[1].rows), ['/api/term/resize', 20])
})
test('붙을 때 크기 알림이 실패해도 xterm 의 자동 응답이 쌓인 채로 탭이 멈추지 않는다 — 쌓인 글은 보내고 다음 맞춤에서 다시 알린다', async () => {
  const { ui, es } = await openTerm()
  const reads = capStream(ui.p)
  const held = deferred(); ui.replies.push(held.promise)
  es.emit('size', { rows: 120, cols: 200, stream: STREAM })
  ui.p.xt.reply('\x1b[?1;2c'); ui.p.xt.reply('\x1b]11;rgb:1515/1717/1b1b\x1b\\'); await flush()   // 크기 알림의 답을 기다리는 동안 쌓인 자동 응답
  held.reject(new TypeError('Failed to fetch')); await flush()
  assert.ok(reads() < 200, `p.stream read ${reads()} times`)
  assert.deepEqual(ui.sent.map(([path, b]) => [path, b.rows ?? b.data]), [['/api/term/resize', 30], ['/api/term/input', '\x1b[?1;2c\x1b]11;rgb:1515/1717/1b1b\x1b\\']])
  assert.ok(ui.p.el.querySelector('.popnote').classList.contains('on'))
  for (const fn of ui.resizes) fn(); ui.expire(150); await flush()
  assert.deepEqual(ui.sent.map(([path, b]) => [path, b.rows ?? b.data]).at(-1), ['/api/term/resize', 30])
})

// RG-4: 붙을 때 아직 잴 수 없으면(글자 칸 측정 전) 크기를 못 가져간 채 남았다 — 창 크기가 바뀌지 않으면 다시 재지 않았다.
test('붙을 때 아직 터미널 칸을 잴 수 없으면 잠시 뒤 다시 재서 창 크기를 가져간다', async () => {
  const { ui, es } = await openTerm()
  const fit = ui.p.fit; let ready = false
  fit.proposeDimensions = () => (ready ? { cols: 90, rows: 30 } : undefined)
  es.emit('size', { rows: 120, cols: 200, stream: STREAM }); await flush()
  assert.deepEqual(ui.sent, [])
  ready = true; ui.expire(150); await flush()
  assert.deepEqual(ui.sent.map(([path, b]) => [path, b.rows, b.cols]), [['/api/term/resize', 30, 90]])
  assert.deepEqual([ui.p.xt.rows, ui.p.xt.cols], [30, 90])
})

test('글자 크기는 창 폭에서 고른다 — 80칸이 들어가게 줄이되 10px 아래로는 줄이지 않고 넓은 창은 14px 까지, 창 크기가 바뀌면 다시 고른다', async () => {
  for (const [w, want] of [[392, 10], [600, 11.5], [838, 14], [1600, 14]]) {
    const { ui, es } = await openTerm()
    ui.p.el.querySelector('.popxterm').clientWidth = w
    es.emit('size', { rows: 120, cols: 200, stream: STREAM }); await flush()
    assert.equal(ui.p.xt.options.fontSize, want, `${w}px`)
  }
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 120, cols: 200, stream: STREAM }); await flush()
  ui.p.el.querySelector('.popxterm').clientWidth = 420                  // 창을 좁힘(휴대폰 회전·창 끌기)
  for (const fn of ui.resizes) fn()
  for (const [id, t] of [...ui.timers]) if (t.ms === 150) { ui.timers.delete(id); t.fn() }
  await ui.p.claiming
  assert.equal(ui.p.xt.options.fontSize, 10)
})

test('크기를 먼저 알리고 그다음 친 것을 보낸다 — xterm 의 자동 응답(화면 정보·마우스 보고)도 그대로 간다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 120, cols: 200, stream: STREAM })
  ui.p.xt.reply('\x1b[?1;2c'); ui.p.xt.reply('\x1b[<0;63;27M'); await ui.p.xt.type('a'); await flush()
  assert.deepEqual(ui.sent.map(([path, b]) => [path, b.rows ?? b.data]), [['/api/term/resize', 30], ['/api/term/input', '\x1b[?1;2c\x1b[<0;63;27Ma']])
})

test('키 이벤트 없이 글만 오는 입력(소프트 키보드·받아쓰기)의 줄바꿈은 Enter 로 한 번만 보낸다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 120, cols: 200, stream: STREAM }); await flush()
  ui.sent.length = 0
  const xt = ui.p.xt
  await xt.fire('beforeinput', { inputType: 'insertText', data: '가' }); xt.reply('가'); await flush()   // 글은 다음 input 이벤트에서 xterm 이 보낸다
  assert.deepEqual(typed(ui), ['가'])
  ui.sent.length = 0
  const lb = await xt.fire('beforeinput', { inputType: 'insertLineBreak', timeStamp: 1000 }); await flush()
  assert.equal(lb.prevented, true)
  assert.deepEqual(typed(ui), ['\r'])
  ui.sent.length = 0
  await xt.fire('keydown', { key: 'Enter', timeStamp: 2000 }, () => xt.reply('\r'))           // 실제 Enter 키: xterm 이 keydown 에서 보낸다
  const after = await xt.fire('beforeinput', { inputType: 'insertLineBreak', timeStamp: 2010 }); await flush()
  assert.equal(after.prevented, false)
  assert.deepEqual(typed(ui), ['\r'])
})

test('맞춘 터미널이 상자를 넘치지 않는다 — 여백은 .xterm 에만 둔다(fit 은 부모의 안쪽 여백을 빼지 않는다)', () => {
  const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
  const rule = (sel) => { const m = html.match(new RegExp(`(?:^|\\})${sel.replace(/\./g, '\\.')}\\{([^}]*)\\}`, 'm')); assert.ok(m, sel); return m[1] }
  const pad = (decl) => { const m = /(?:^|;)padding:([^;]+)/.exec(decl); if (!m) return [0, 0]; const [v, h = v] = m[1].trim().split(/\s+/).map(parseFloat); return [v, h] }
  // FitAddon.proposeDimensions: 부모(.popxterm)의 계산된 폭·높이에서 .xterm 의 여백만 빼고 칸 수를 정한다.
  // 부모에 여백이 있으면 그 두 배만큼 넘친다(격리 실측: 가로 11px·세로 24px).
  const [pv, ph] = pad(rule('.popxterm'))
  assert.deepEqual({ overflowX: 2 * ph, overflowY: 2 * pv }, { overflowX: 0, overflowY: 0 })
  assert.notDeepEqual(pad(rule('.popxterm .xterm')), [0, 0])
  assert.doesNotMatch(rule('.popxterm'), /overflow:hidden/)   // 창이 그려지기 전(원래 크기)에는 밀어 볼 수 있어야 한다
})

test('가상 키 줄: Esc·방향키·Enter, 고정 키 Ctrl+C·Shift+Tab·Alt+Enter', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  const key = (k) => ui.click(ui.p.el.querySelector(`.popkeys [data-tk="${k}"]`))
  await key('esc'); await key('up'); await key('enter'); await flush()
  await key('ctrl'); assert.ok(ui.p.el.querySelector('.popkeys [data-tk="ctrl"]').classList.contains('on'))
  ui.p.xt.type('c'); await flush()
  assert.equal(ui.p.el.querySelector('.popkeys [data-tk="ctrl"]').classList.contains('on'), false)
  await key('shift'); await key('tab'); await key('alt'); await key('enter'); await key('ctrl'); await key('left'); await flush()
  ui.p.xt.modes.applicationCursorKeysMode = true; await key('down'); await flush()
  assert.deepEqual(typed(ui).join(''), '\x1b\x1b[A\r\x03\x1b[Z\x1b\r\x1b[1;5D\x1bOB')
})

test('키보드 키는 마이크처럼 16px 그림이고 무엇인지 읽어 준다(aria-label)', async () => {
  const { ui } = await openTerm()
  const kbd = ui.p.el.querySelector('.popkeys [data-tk="kbd"]')
  assert.ok(kbd.querySelector('svg'), 'icon is an svg (sized by .popkeys svg)')
  assert.equal(kbd.textContent.trim(), '')
  const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
  assert.match(html, /\.popkeys svg\{width:16px;height:16px\}/)
  for (const k of ['kbd', 'mic']) assert.match(ui.p.el.innerHTML, new RegExp(`<button data-tk="${k}"[^>]* aria-label="[^"]+"`))
})

test('대화 기록이 없는 세션: 대화 탭을 다시 눌러도 안내와 함께 터미널로 돌아온다 — 대화 읽기가 잠긴 채 남지 않는다', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true })
  await ui.load(state('idle', null))
  const chats = () => ui.reads.filter((r) => r.url.startsWith('/api/term/chat?id=7'))
  const note = () => ui.p.el.querySelector('.popnote').classList.contains('on')
  chats()[0].resolve({ ok: true, chat: false }); await flush()
  assert.deepEqual([ui.p.tab, Boolean(ui.p.xt), note()], ['term', true, false])   // 처음 열 때는 안내로 터미널을 가리지 않는다
  await ui.click(ui.p.el.querySelector('[data-pop-tab="chat"]'))
  assert.equal(chats().length, 2, 'clicking the chat tab asks again')
  chats()[1].resolve({ ok: true, chat: false }); await flush()
  assert.deepEqual([ui.p.tab, Boolean(ui.p.xt), note()], ['term', true, true])
})

// R-06: http 테일넷 주소(보안 컨텍스트가 아님)에는 navigator.mediaDevices 가 없다. 권한 탓으로 안내하지 않고 https 까닭을 말한다.
test('마이크를 열 수 없는 주소: 키 줄·입력줄 마이크는 흐리고, 누르면 https 까닭을 알리며, Space 누르기는 녹음을 시작하지 않는다', async () => {
  const { ui } = await openTerm({}, { secure: false, navigator: {} })
  const mic = ui.p.el.querySelector('.popkeys [data-tk="mic"]')
  assert.ok(mic.classList.contains('off')); assert.ok(ui.p.el.querySelector('[data-pop-mic]').classList.contains('off'))
  assert.equal(mic.getAttribute('title'), KO.micHttps)
  assert.equal(ui.p.el.querySelector('.popin textarea').placeholder, KO.phTermNoMic)
  await ui.click(mic); await ui.click(ui.p.el.querySelector('[data-pop-mic]')); await flush()
  assert.deepEqual(ui.toasts, [KO.micHttps, KO.micHttps])
  await ui.event('keydown', { code: 'Space', key: ' ' }); await flush()
  assert.equal(ui.p.spaceHold, undefined)
  assert.equal(ui.reads.filter((r) => r.url === '/api/stt').length, 0, 'never asks the server to transcribe')
})

// R-07: http 주소·휴대폰은 클립보드를 읽지 못한다(navigator.clipboard 없음·권한 거부). Cmd+V 안내 대신 붙여 넣을 칸을 띄운다.
test('클립보드를 읽지 못하는 화면: Paste 키는 붙여 넣을 칸을 띄우고, 보내면 그 글을 줄바꿈 그대로 터미널에 붙인다', async () => {
  const { ui, es } = await openTerm()   // 기본 navigator 에는 clipboard 가 없다
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  await ui.click(ui.p.el.querySelector('.popkeys [data-tk="paste"]'))
  const box = ui.p.el.querySelector('.poppaste')
  assert.ok(box && !box.hidden, 'paste sheet opens'); assert.deepEqual(ui.toasts, [])
  box.querySelector('textarea').value = 'ls -la\necho hi'
  await ui.click(box.querySelector('[data-paste="send"]')); await flush()
  assert.equal(box.hidden, true)
  assert.deepEqual(ui.p.xt.pasted, ['ls -la\necho hi']); assert.deepEqual(typed(ui), ['ls -la\necho hi'])
  // 클립보드 권한이 거부돼도 같은 칸을 띄운다. 닫으면 아무것도 보내지 않는다.
  const denied = (await openTerm({}, { navigator: { mediaDevices: { getUserMedia() {} }, clipboard: { readText: () => Promise.reject(new Error('denied')) } } })).ui
  await denied.click(denied.p.el.querySelector('.popkeys [data-tk="paste"]')); await flush()
  const sheet = denied.p.el.querySelector('.poppaste')
  assert.equal(sheet.hidden, false); assert.deepEqual(denied.toasts, [])
  sheet.querySelector('textarea').value = 'x'
  await denied.click(sheet.querySelector('[data-paste="cancel"]')); await flush()
  assert.deepEqual([sheet.hidden, denied.p.xt.pasted], [true, []])
})

// PH-11: 붙여 넣을 칸은 터미널 높이를 가져간다(390x844 에서 79px). 열고 닫을 때 다시 맞춰 크기를 알린다.
test('붙여 넣을 칸을 열고 닫으면 터미널을 그 높이에 다시 맞춰 크기를 알린다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 120, cols: 200, stream: STREAM }); await flush()
  const rows = () => ui.sent.filter(([path]) => path === '/api/term/resize').map(([, b]) => b.rows)
  ui.p.fit.proposeDimensions = () => ({ cols: 90, rows: 25 })                   // 칸이 터미널 상자에서 다섯 줄을 가져갔다
  await ui.click(ui.p.el.querySelector('.popkeys [data-tk="paste"]')); ui.expire(150); await flush()
  assert.equal(ui.p.el.querySelector('.poppaste').hidden, false)
  assert.deepEqual([rows(), ui.p.xt.rows], [[30, 25], 25])
  ui.p.fit.proposeDimensions = () => ({ cols: 90, rows: 30 })
  await ui.click(ui.p.el.querySelector('[data-paste="cancel"]')); ui.expire(150); await flush()
  assert.deepEqual([rows(), ui.p.xt.rows], [[30, 25, 30], 30])
})

test('마이크로 받아 적은 글은 Enter 없이 터미널 입력줄에 붙여 넣는다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  ui.recInsert(ui.p, '  안녕하세요 ', false); await flush()
  assert.deepEqual(ui.p.xt.pasted, ['안녕하세요'])
  assert.deepEqual(typed(ui), ['안녕하세요'])
  ui.recInsert(ui.p, '보내기까지', true); await flush()
  assert.deepEqual(typed(ui).slice(1), ['보내기까지\r'])
})

test('금방 끊긴 흐름(붙지 못함)은 화면 읽기로 돌아가고, 탭을 바꾸면 터미널을 닫는다', async () => {
  const { ui, es } = await openTerm()
  const term = ui.p.xt
  es.listeners.end[0]()
  assert.equal(ui.p.mode, 'mirror'); assert.equal(term.disposed, true)
  assert.ok(ui.reads.some((r) => r.url === '/api/term/screen?id=7'))
  const again = await openTerm()
  const t2 = again.ui.p.xt
  await again.ui.click(again.ui.p.el.querySelector('[data-pop-tab="chat"]'))
  assert.equal(t2.disposed, true); assert.equal(again.es.closed, true)
})

test('보기 전용·원격 연결에서는 터미널에 붙지 않고 화면 읽기만 한다', async () => {
  for (const policy of [{ readonly: true }, { remote: true }]) {
    const { ui, es } = await openTerm(policy)
    assert.equal(es, undefined)
    assert.equal(ui.p.mode, 'mirror')
    assert.ok(ui.reads.some((r) => r.url === '/api/term/screen?id=7'))
  }
})

// 원격 소유자: 터미널 탭은 로컬과 같다 — 실제 터미널에 붙고, 키 줄이 있고, 친 바이트는 그 흐름으로 간다.
test('원격 소유자 터미널 탭: 로컬처럼 xterm 에 붙고 키 줄과 친 바이트를 쓴다', async () => {
  const { ui, es } = await openTerm({ remote: true, owner_work: true })
  assert.ok(es, 'stream opened')
  assert.equal(ui.p.mode, 'xterm'); assert.ok(ui.p.el.classList.contains('xt'))
  assert.ok(ui.p.el.querySelector('.popkeys [data-tk="enter"]'))
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  ui.p.xt.type('y\r'); await flush()
  assert.deepEqual(typed(ui), ['y\r'])
})

test('로컬 터미널 탭은 그대로 xterm 과 키 줄을 쓴다', async () => {
  const { ui, es } = await openTerm()
  assert.ok(es, 'stream opened')
  assert.equal(ui.p.mode, 'xterm'); assert.ok(ui.p.el.classList.contains('xt'))
  assert.deepEqual(ui.p.el.querySelectorAll('.popkeys [data-tk]').map((b) => b.dataset.tk), ['esc', 'tab', 'ctrl', 'up', 'shift', 'kbd', 'mic', 'alt', 'paste', 'left', 'down', 'right', 'enter'])
})

test('휴대폰(터치): 터미널 탭 입력줄에서 조합한 한글을 터미널에 붙여 넣고 Enter 를 친다 — ⌨ 는 입력줄을 연다', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true, touch: true })
  await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]')); await setImmediate()
  ui.reads.find((r) => r.url === '/api/term/stream?id=7').es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  const ta = ui.p.el.querySelector('.popin textarea')
  await ui.click(ui.p.el.querySelector('[data-tk="kbd"]'))
  assert.equal(ui.document.activeElement, ta)
  await ui.input('한글 입력'); await ui.enter(); await flush()
  assert.deepEqual(ui.p.xt.pasted, ['한글 입력'])
  assert.equal(typed(ui).join(''), '한글 입력\r')
  assert.equal(ui.sent.some(([path]) => path === '/api/term/send'), false)
  assert.equal(ta.value, '')
  await ui.enter(); await flush()                                  // 빈 줄은 Enter 만
  assert.equal(typed(ui).join(''), '한글 입력\r\r')
})

// PH-3: 휴대폰은 입력줄로만 글자를 친다. 고정 키를 켜고 보낸 한 글자는 키 조합이어야 한다 — 괄호 붙여넣기를 켠 프로그램에 붙여 넣기로 가면 조합이 되지 않았다.
test('휴대폰 입력줄: 고정 Ctrl·Alt·Shift 를 켜고 보낸 한 글자는 붙여 넣기가 아니라 키 조합으로 간다(Enter 없이) — 괄호 붙여넣기를 켠 프로그램에도', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true, touch: true })
  await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]')); await setImmediate()
  ui.reads.find((r) => r.url === '/api/term/stream?id=7').es.emit('size', { rows: 24, cols: 80, stream: STREAM }); await flush()
  ui.p.xt.modes.bracketedPasteMode = true
  const chord = async (k, ch) => { ui.sent.length = 0; await ui.click(ui.p.el.querySelector(`.popkeys [data-tk="${k}"]`)); await ui.input(ch); await ui.enter(); await flush(); return typed(ui).join('') }
  assert.equal(await chord('ctrl', 'c'), '\x03')
  assert.equal(ui.p.el.querySelector('.popkeys [data-tk="ctrl"]').classList.contains('on'), false)
  assert.equal(await chord('shift', 'a'), 'A')
  assert.equal(await chord('alt', 'x'), '\x1bx')
  assert.deepEqual(ui.p.xt.pasted, [])
  ui.sent.length = 0; await ui.input('ls'); await ui.enter(); await flush()     // 고정 키 없이 보낸 줄은 그대로 붙여 넣기 + Enter
  assert.equal(typed(ui).join(''), '\x1b[200~ls\x1b[201~\r')
})

// PH-9: 터미널 줄을 보내고 입력줄이 비면 보내기 단추도 '글 있음'(주황)에서 돌아온다.
test('휴대폰 입력줄: 터미널 줄을 보내 입력줄이 비면 보내기 단추도 빈 상태로 돌아온다', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true, touch: true })
  await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]')); await setImmediate()
  ui.reads.find((r) => r.url === '/api/term/stream?id=7').es.emit('size', { rows: 24, cols: 80, stream: STREAM }); await flush()
  const box = ui.p.el.querySelector('.popin .box')
  await ui.input('ls')
  assert.equal(box.classList.contains('has'), true)
  await ui.enter(); await flush()
  assert.equal(typed(ui).join(''), 'ls\r')
  assert.equal(box.classList.contains('has'), false)
})

// PH-5: 휴대폰에서 터미널 탭을 열자마자 입력줄에 포커스가 가 키보드가 올라왔다. 데스크톱은 그대로 터미널에 포커스.
test('휴대폰(터치)에서 터미널 탭을 열면 키보드를 띄우지 않는다(입력줄·터미널에 포커스를 주지 않는다) — 데스크톱은 터미널에 바로 친다', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true, touch: true })
  await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]')); await flush()
  assert.ok(ui.p.xt, 'terminal attached')
  const at = (u) => { const a = u.document.activeElement; return a === u.p.el ? 'popup' : a === u.p.xt.textarea ? 'xterm' : a === u.p.el.querySelector('.popin textarea') ? 'line' : String(a?.tag) }
  assert.equal(at(ui), 'popup')
  const desk = await openTerm(); await flush()
  assert.equal(at(desk.ui), 'xterm')
})

// PH-8: 터미널에 붙기 전(흐름 id 없음)에 입력줄로 보낸 글은 보내지 않지만, 말없이 지우지도 않는다.
test('휴대폰 입력줄: 터미널에 붙기 전에 보낸 글은 보내지 않고 입력줄에 남겨 안내한다 — 붙은 뒤 다시 보내면 간다', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true, touch: true })
  await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]')); await setImmediate()
  const ta = ui.p.el.querySelector('.popin textarea')
  await ui.input('echo early'); await ui.enter(); await flush()
  assert.deepEqual([typed(ui), ta.value, ui.p.el.querySelector('.popnote').classList.contains('on')], [[], 'echo early', true])
  ui.reads.find((r) => r.url === '/api/term/stream?id=7').es.emit('size', { rows: 24, cols: 80, stream: STREAM }); await flush()
  await ui.enter(); await flush()
  assert.deepEqual([typed(ui).join(''), ta.value], ['echo early\r', ''])
})

test('http 주소(보안 문맥 아님)에서는 마이크를 브라우저가 막는다 — 권한 안내 대신 https 주소를 알려 주고, 붙여넣기는 붙여 넣을 칸으로 받는다', async () => {
  const secure = 'https://desk.fixture.ts.net:14795'
  const { ui } = await openTerm({ secure_origin: secure }, { secure: false, navigator: {} })
  await ui.click(ui.p.el.querySelector('[data-tk="mic"]'))
  assert.equal(ui.toasts.length, 1)
  assert.equal(ui.toasts[0], KO.insecure(secure))
  assert.equal(ui.p.rec, undefined)
  await ui.click(ui.p.el.querySelector('[data-tk="paste"]'))
  assert.equal(ui.p.el.querySelector('.poppaste').hidden, false)
})

test('휴대폰 키보드가 올라와 눈에 보이는 영역(visualViewport)이 줄거나 밀리면 창도 그 높이·자리로 맞춘다 — 키 줄이 키보드 밑에 깔리지 않게', () => {
  const vv = { width: 390, height: 844, offsetTop: 0, scale: 1, listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) } }
  const ui = page('ko', false, {}, 'herdr', { viewport: { innerWidth: 390, innerHeight: 844, visualViewport: vv } })
  const pl = ui.document.getElementById('pops'), px = (v) => Number.parseInt(v || '0', 10)
  const bottom = () => px(pl.style.top) + px(ui.p.el.style.top) + px(ui.p.el.style.height)
  assert.ok(bottom() <= 844, `키보드 없음: 창 아래 끝 ${bottom()}`)
  // 키보드가 올라와 보이는 높이가 508로 준다(레이아웃 뷰포트 innerHeight 는 그대로 844)
  vv.height = 508; for (const fn of vv.listeners.resize || []) fn()
  assert.ok(bottom() <= 508, `키보드 위: 창 아래 끝 ${bottom()} > 508`)
  // iOS 는 입력란을 보이려고 보이는 영역을 아래로 민다(offsetTop): 창 묶음도 그 자리로 따라간다
  vv.offsetTop = 120; for (const fn of vv.listeners.scroll || []) fn()
  assert.equal(pl.style.top, '120px')
  assert.ok(px(ui.p.el.style.top) >= 0 && bottom() <= 120 + 508, `밀린 뒤: 창 아래 끝 ${bottom()}`)
  // 손가락으로 확대한 동안(scale≠1)은 키보드가 아니다: 레이아웃 뷰포트 그대로
  Object.assign(vv, { scale: 2, offsetTop: 300, height: 422 }); for (const fn of vv.listeners.resize || []) fn()
  assert.equal(pl.style.top, '0px')
})

// RG-5: 키보드 판정(보이는 높이가 같은 폭의 가장 큰 높이보다 120px 넘게 줄면)은 폭이 바뀔 때 가장 큰 높이를 지웠다 —
// 키보드를 연 채 돌리면 줄어든 높이를 가장 큰 높이로 적어 키보드를 알아보지 못했다. 끌어 옮긴 창은 키보드가 올라오면 옮긴 자리를 잃었다.
const kbPage = (w, h) => {
  const vv = { width: w, height: h, offsetTop: 0, scale: 1, listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) } }, de = { clientWidth: w }
  const ui = page('ko', false, {}, 'herdr', { touch: true, viewport: { innerWidth: w, innerHeight: h, visualViewport: vv }, documentElement: de })
  const view = (cw, vh) => { de.clientWidth = cw; vv.width = cw; vv.height = vh; for (const fn of vv.listeners.resize || []) fn() }
  // 입력줄에 포커스(상태를 읽어야 입력란이 켜진다 — 꺼진 입력란은 포커스를 받지 않는다)
  const type = async (p = ui.p) => { if (p === ui.p) await ui.load(state('idle', null)); const ta = p.el.querySelector('.popin textarea'); ta.focus(); assert.ok(ui.document.activeElement === ta, 'the input line has focus') }
  return { ui, view, type, kb: () => ui.document.body.classList.contains('pop-kb') }
}
test('휴대폰 키보드: 키보드를 연 채 돌려도(세로·가로를 한 번 본 뒤) 키보드로 알아보고 입력 중인 창이 보이는 곳을 다 쓴다', async () => {
  const { ui, view, type, kb } = kbPage(390, 844)
  view(844, 390); view(390, 844)                                   // 세로·가로를 키보드 없이 한 번씩 봤다
  await type()
  view(390, 500); assert.equal(kb(), true, '세로 키보드')
  view(844, 190); assert.equal(kb(), true, '키보드를 연 채 가로로')
  assert.deepEqual([ui.p.el.style.left, ui.p.el.style.top, ui.p.el.style.width, ui.p.el.style.height], ['0px', '0px', '844px', '190px'])
  view(390, 500); assert.equal(kb(), true, '키보드를 연 채 다시 세로로')
  view(390, 844); assert.equal(kb(), false)
})
test('끌어 옮긴 창도 키보드가 올라오면 보이는 곳을 다 쓰고, 내려가면 옮긴 자리로 돌아간다(태블릿처럼 창이 보드를 덮지 않는 폭)', async () => {
  const { ui, view, type, kb } = kbPage(1366, 1024)
  await type()
  const s = ui.p.el.style; ui.p.moved = true; Object.assign(s, { left: '300px', top: '200px', width: '600px', height: '500px' })
  view(1366, 620)
  assert.deepEqual([kb(), s.left, s.top, s.width, s.height], [true, '0px', '0px', '1366px', '620px'])
  view(1366, 1024)
  assert.deepEqual([kb(), ui.p.moved, s.left, s.top, s.width, s.height], [false, true, '300px', '200px', '600px', '500px'])
})

// RG-2: 17ee441 의 키보드 모드(popLayout typing)에 행동 기록 시험이 없었다.
test('키보드 모드: 입력 중인 창만 보이는 곳을 다 쓰고 다른 창은 자기 자리에 남으며, 키보드가 내려가면 둘 다 제자리로 돌아간다', async () => {
  const { ui, view, type, kb } = kbPage(1366, 1024)
  const p8 = ui.openPop(8), rect = (p) => [p.el.style.left, p.el.style.top, p.el.style.width, p.el.style.height]
  const before7 = rect(ui.p), before8 = rect(p8)
  assert.notDeepEqual(before7, before8)
  await type()
  view(1366, 600)
  assert.deepEqual([kb(), ui.p.el.classList.contains('kb'), p8.el.classList.contains('kb')], [true, true, false])
  assert.deepEqual(rect(ui.p), ['0px', '0px', '1366px', '600px'])
  assert.notDeepEqual(rect(p8), ['0px', '0px', '1366px', '600px'])
  assert.ok(Number.parseInt(p8.el.style.top, 10) + Number.parseInt(p8.el.style.height, 10) <= 600, 'the other popup stays inside the visible area')
  view(1366, 1024)
  assert.deepEqual([kb(), ui.p.el.classList.contains('kb'), rect(ui.p), rect(p8)], [false, false, before7, before8])
})
test('키보드 모드는 터치 기기에서 창 안에 포커스가 있을 때만 켜진다 — 데스크톱 창 높이가 줄거나 포커스가 창 밖이면 아니다', async () => {
  const { ui, view, type, kb } = kbPage(1366, 1024)
  ui.document.activeElement = null
  view(1366, 600); assert.equal(kb(), false, 'focus outside every popup')
  view(1366, 1024)
  const vv = { width: 1366, height: 1024, offsetTop: 0, scale: 1, listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) } }
  const desk = page('ko', false, {}, 'herdr', { viewport: { innerWidth: 1366, innerHeight: 1024, visualViewport: vv }, documentElement: { clientWidth: 1366 } })
  await desk.load(state('idle', null)); desk.p.el.querySelector('.popin textarea').focus(); assert.ok(desk.document.activeElement === desk.p.el.querySelector('.popin textarea'))
  vv.height = 600; for (const fn of vv.listeners.resize || []) fn()
  assert.equal(desk.document.body.classList.contains('pop-kb'), false)
  await type(); view(1366, 600); assert.equal(kb(), true)
})

test('세로 스크롤 막대가 무리를 차지하면 창은 그 막대를 뺀 폭(clientWidth) 안에 놓인다 — 오른쪽 테두리·크기 조절 손잡이가 잘리지 않게', () => {
  const vv = { width: 373, height: 844, offsetTop: 0, scale: 1, addEventListener() {} }
  const ui = page('ko', false, {}, 'herdr', { viewport: { innerWidth: 390, innerHeight: 844, visualViewport: vv }, documentElement: { clientWidth: 373 } })
  const px = (v) => Number.parseInt(v || '0', 10), s = ui.p.el.style
  assert.ok(px(s.left) >= 0 && px(s.left) + px(s.width) <= 373, `창 ${s.left}+${s.width} > 373`)
})

test('창을 하나만 둘 수 있는 화면(폰·좁은 창)에서 다른 세션을 열면 막지 않고 열린 창을 그 세션으로 바꾼다', () => {
  const vv = { width: 900, height: 700, offsetTop: 0, scale: 1, addEventListener() {} }
  const ui = page('ko', false, {}, 'herdr', { viewport: { innerWidth: 900, innerHeight: 700, visualViewport: vv } })
  ui.openPop(8)
  assert.deepEqual([...ui.pops.keys()], [8])
  assert.deepEqual(ui.toasts, [])
})

// 게이트 검토 참고 1: 창을 바꿀 때 열린 창의 초안·첨부를 확인하지 않아, 보드 띠의 카드를 누르면 쓰던 글이 사라졌다. 다음(popNext)과 같이 막는다.
test('창을 하나만 둘 수 있는 화면에서 열린 창에 쓰던 글이 있으면 바꾸지 않고 마치라고 알린다', () => {
  const vv = { width: 900, height: 700, offsetTop: 0, scale: 1, addEventListener() {} }
  const ui = page('ko', false, {}, 'herdr', { viewport: { innerWidth: 900, innerHeight: 700, visualViewport: vv } })
  ui.p.el.querySelector('.popin textarea').value = '쓰던 글'
  ui.openPop(8)
  assert.deepEqual([...ui.pops.keys()], [7])
  assert.equal(ui.toasts.length, 1)
})

test('끌어 옮긴 창은 화면이 줄거나 돌아도 화면 밖에 남지 않는다 — 넓은 창에서는 화면 안으로 끌어오고, 창이 화면을 덮는 폭이면 자동 자리로 돌린다', () => {
  const vv = { width: 1440, height: 900, offsetTop: 0, scale: 1, listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) } }
  const de = { clientWidth: 1440 }
  const ui = page('ko', false, {}, 'herdr', { viewport: { innerWidth: 1440, innerHeight: 900, visualViewport: vv }, documentElement: de })
  const s = ui.p.el.style, px = (v) => Number.parseInt(v || '0', 10), relayout = () => { for (const fn of vv.listeners.resize || []) fn() }
  ui.p.moved = true; Object.assign(s, { left: '1000px', top: '500px', width: '420px', height: '380px' })
  de.clientWidth = 1100; vv.height = 700; relayout()
  assert.ok(px(s.left) + px(s.width) <= 1100 && px(s.top) + px(s.height) <= 700, `1100x700: ${s.left},${s.top} ${s.width}x${s.height}`)
  assert.equal(ui.p.moved, true, '넓은 창에서는 옮긴 자리를 지킨다(화면 안으로만)')
  de.clientWidth = 390; vv.height = 844; relayout()
  assert.equal(ui.p.moved, false, '폰 폭: 자동 자리로')
  assert.ok(px(s.left) >= 0 && px(s.left) + px(s.width) <= 390 && px(s.top) + px(s.height) <= 844, `390x844: ${s.left},${s.top} ${s.width}x${s.height}`)
})

test('끌어 옮긴 창만 남으면 보드를 좁혀 두지 않는다 — 비워 둔 오른쪽 자리가 없어진다', () => {
  const vv = { width: 1440, height: 900, offsetTop: 0, scale: 1, listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) } }
  const ui = page('ko', false, {}, 'herdr', { viewport: { innerWidth: 1440, innerHeight: 900, visualViewport: vv }, documentElement: { clientWidth: 1440 } })
  assert.equal(ui.document.body.classList.contains('has-pops'), true, '자동 자리의 창: 보드를 좁힌다')
  ui.p.moved = true; Object.assign(ui.p.el.style, { left: '200px', top: '120px' })
  for (const fn of vv.listeners.resize || []) fn()
  assert.equal(ui.document.body.classList.contains('has-pops'), false)
})

// M-07: 낮은 창(844x390)에서 '/' 명령 목록이 입력 상자 위로 열려 팝업 머리줄을 덮었다 — 머리줄과 입력 상자 사이 높이로 줄인다.
test('명령 목록은 머리줄 아래끝과 입력 상자 위끝 사이 높이로 열린다 — 넓은 창은 240px까지', async () => {
  for (const [head, top, want] of [[135, 240, '91px'], [60, 700, '240px']]) {
    const ui = page('ko')
    ui.p.el.querySelector('.pophead').getBoundingClientRect = () => ({ bottom: head })
    ui.p.el.querySelector('.popin .box').getBoundingClientRect = () => ({ top })
    await ui.input('/')
    ui.reads.find((r) => r.url === '/api/term/commands?id=7').resolve({ ok: true, commands: [{ name: 'help', desc: 'Show help' }, { name: 'model', desc: 'Pick a model' }] })
    await flush()
    const box = ui.p.el.querySelector('.ac')
    assert.deepEqual([box.hidden, box.style.maxHeight], [false, want])
  }
})

// M-11: 말줄임으로 잘리는 명령 목록 줄은 title 로 전체 글을 보인다(360px).
test('명령 목록 줄은 잘려도 title 에 명령과 설명 전체가 있다', async () => {
  const ui = page('ko')
  await ui.input('/')
  const desc = 'Review the pending changes on this branch and leave inline comments on every file that changed'
  ui.reads.find((r) => r.url === '/api/term/commands?id=7').resolve({ ok: true, commands: [{ name: 'review', desc }] })
  await flush()
  assert.match(ui.p.el.querySelector('.ac').innerHTML, new RegExp(`<div data-ac="0" class="on" title="/review — ${desc}">`))
})

// D10: 판 API 는 패인 라벨을 label 로 보낸다(pane_label 이 아니다). 창 머리줄·보냄 토스트도 판의 카드처럼 그 이름을 쓴다.
test('창 머리줄과 보내고 닫기 토스트는 폴더 이름이 아니라 패인 라벨을 쓴다', async () => {
  const ui = page('ko', true, {}, 'herdr', { card: { label: 'API 서버 정리', project: 'whosup' } })
  assert.equal(ui.p.el.querySelector('.pophead b').textContent, 'API 서버 정리')
  await ui.load(state('idle', null))
  await ui.input('hello'); await ui.enter(); await flush()
  assert.ok(ui.toasts.some((t) => t.includes('API 서버 정리')), ui.toasts.join(' | '))
  assert.ok(!ui.toasts.some((t) => t.includes('whosup')))
})

// D3: 보내는 동안 입력란이 잠겨 포커스가 창(.pop)에 있을 때 친 Enter 가 보드의 '다음 세션 열기'로 새어 다른 창이 열렸다.
// 보드 전역 키 처리기를 그대로 꺼내, 창 안의 키는 보드 단축키(Enter·숫자·N)로 가지 않는지 본다.
test('세션 창 안에서 친 Enter·숫자·N 은 보드 단축키가 아니다 — 창 밖에서는 그대로 다음 세션을 연다', () => {
  const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
  const start = html.indexOf("document.addEventListener('keydown', (e) => {"), src = html.slice(start, html.indexOf('\n})\n', start) + 3)
  let handler; const opened = []
  const document = { addEventListener: (t, fn) => { handler = fn }, getElementById: () => ({ hidden: true }), querySelector: () => null }
  new Function('document', 'isNextKey', 'peekOn', 'board', 'order', 'openCard', 'showNew', 'closePeek', 'closeFirstRun', 'popNext', src)(
    document, () => false, false, { next: { id: 9 } }, [{ id: 3 }], (id) => opened.push(id), () => opened.push('new'), () => {}, () => {}, () => {})
  const target = (inPop) => ({ closest: (sel) => (inPop && sel === '.pop' ? {} : null) })
  for (const key of ['Enter', '1', 'n']) handler({ key, target: target(true), preventDefault() {} })
  assert.deepEqual(opened, [])
  handler({ key: 'Enter', target: target(false), preventDefault() {} })
  assert.deepEqual(opened, [9])
})

// D4: 보내는 동안(앱 세션은 5초 안팎) '입력이 막혀 있습니다' 상자가 뜨고 설정 칩이 사라져 실패한 것처럼 보였다.
test('보내는 동안에는 막힘 안내를 띄우지 않고 설정 칩도 그대로 둔다(누를 수는 없다)', async () => {
  const ui = page('ko')
  await ui.load(state('idle', null))
  const ctls = () => ui.p.el.querySelectorAll('.ctls [data-ctl]')
  assert.equal(ctls().length, 4)
  const held = deferred(); ui.replies.push(held.promise)
  await ui.input('hello'); await ui.enter(); await flush()
  assert.ok(ui.p.inputBusy, 'still sending')
  assert.equal(ui.p.el.querySelector('.popask').hidden, true)
  assert.equal(ctls().length, 4)
  held.resolve({ ok: true, data: { ok: true } }); await flush()
})

test('터미널 탭에서 대화 탭으로 돌아오면 마지막 말이 보이게 끝으로 내린다(숨겼던 대화는 맨 위로 돌아와 있다)', async () => {
  const { ui } = await openTerm()
  const box = ui.p.el.querySelector('.popchat')
  box.scrollTop = 0; box.scrollHeight = 1058; box.clientHeight = 542
  await ui.click(ui.p.el.querySelector('[data-pop-tab="chat"]'))
  assert.equal(box.scrollTop, 1058)
})

test('⌨ 키는 터미널에 바이트를 보내지 않는다 — 크기는 붙을 때 이미 맞췄다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 40, cols: 120, stream: STREAM }); await flush()
  ui.sent.length = 0
  await ui.click(ui.p.el.querySelector('.popkeys [data-tk="kbd"]')); await flush()
  assert.deepEqual(ui.sent, [])
  assert.deepEqual([ui.p.claimed, ui.p.xt.cols], [true, 90])
})

// 다시 붙기(QA R-03): 연결이 흔들려 새 흐름이 붙으면 서버 터미널은 원래 크기로 돌아가 있다 — 이 화면이 가져간 크기를 새 흐름 id 로 다시 알린다.
// 그사이 친 글(409 no_stream)은 버리지 않고 새 흐름이 오면 보낸다. 안내는 '다시 연결 중'(원래 터미널에서 확인하라는 막힘 안내가 아니다).
const S2 = 'f00df00df00df00df00df00d'
const lane = (ui) => ui.sent.map(([path, b]) => [path, b.stream, b.rows ?? b.data])
test('연결이 흔들려 브라우저가 스스로 다시 붙으면 가져간 크기를 새 흐름에 다시 알리고, 그사이 친 글을 보낸다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 40, cols: 120, stream: STREAM })
  ui.p.xt.type('a'); await flush()
  ui.sent.length = 0
  es.readyState = 0; es.onerror()                                  // 끊김: EventSource 가 같은 주소로 다시 붙는 중
  ui.p.xt.type('b'); await flush()
  assert.deepEqual(lane(ui), [])
  es.readyState = 1; es.emit('size', { rows: 40, cols: 120, stream: S2 }); await flush()
  assert.deepEqual(lane(ui), [['/api/term/resize', S2, 30], ['/api/term/input', S2, 'b']])
  assert.deepEqual([ui.p.xt.rows, ui.p.xt.cols], [30, 90])
})

test('409 no_stream 으로 거절된 글은 남겨 두고 \'다시 연결 중\'을 보인 뒤, 새 흐름 id 가 오면 그 흐름으로 보낸다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 40, cols: 120, stream: STREAM })
  ui.p.xt.type('a'); await flush()
  ui.sent.length = 0
  ui.replies.push({ ok: false, data: { ok: false, code: 'no_stream' } })
  ui.p.xt.type('c'); await flush()
  assert.deepEqual(ui.toasts, [])
  assert.equal(ui.p.el.querySelector('.popnote').textContent, KO.reconnect)
  ui.p.xt.type('d'); await flush()
  assert.deepEqual(lane(ui), [['/api/term/input', STREAM, 'c']])
  es.emit('size', { rows: 40, cols: 120, stream: S2 }); await flush()
  assert.deepEqual(lane(ui).slice(1), [['/api/term/resize', S2, 30], ['/api/term/input', S2, 'cd']])
})

test('쓰다가 끊긴 흐름(end)에 다시 붙을 때도 가져간 크기를 새 흐름에 알리고 못 보낸 글을 잇는다', async (t) => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 40, cols: 120, stream: STREAM })
  ui.p.xt.type('a'); await flush()
  ui.sent.length = 0
  const now = Date.now(); t.mock.method(Date, 'now', () => now + 5000)
  ui.p.outq = 'q'
  es.listeners.end[0]({ data: '{}' }); await flush()
  const es2 = ui.reads.filter((r) => r.url === '/api/term/stream?id=7').at(-1).es
  assert.notEqual(es2, es)
  es2.emit('size', { rows: 40, cols: 120, stream: S2 }); await flush()
  assert.deepEqual(lane(ui), [['/api/term/resize', S2, 30], ['/api/term/input', S2, 'q']])
})

// 다른 화면이 같은 터미널을 가져가면(QA R-01) 서버는 옛 흐름을 reason "taken" 으로 끝낸다: 화면 읽기로 돌아가 까닭과 '가져오기'를 보이고, 스스로 다시 붙지 않는다.
test('다른 화면이 터미널을 가져가면 화면 읽기로 돌아가 안내와 가져오기를 보이고, 스스로 다시 붙지 않는다 — 가져오기를 누르면 다시 붙는다', async (t) => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 40, cols: 120, stream: STREAM })
  const now = Date.now(); t.mock.method(Date, 'now', () => now + 5000)   // 쓰다가 끊긴 흐름이어도(3초 뒤) 다시 붙지 않는다
  const streams = () => ui.reads.filter((r) => r.url === '/api/term/stream?id=7').length
  es.listeners.end[0]({ data: JSON.stringify({ reason: 'taken' }) }); await flush()
  assert.equal(ui.p.mode, 'mirror'); assert.equal(es.closed, true); assert.equal(streams(), 1)
  assert.ok(ui.reads.some((r) => r.url === '/api/term/screen?id=7'))
  const note = ui.p.el.querySelector('.popnote')
  assert.ok(note.classList.contains('on')); assert.equal(note.textContent.trim(), KO.taken)
  const back = note.querySelector('[data-pop-takeback]'); assert.ok(back, 'take-back action')
  await ui.click(back); await flush()
  assert.equal(streams(), 2); assert.equal(ui.p.mode, 'xterm')
  assert.ok(!note.classList.contains('act'))
})

// 원격 소유자가 터미널 탭에 있는데 터미널을 다른 화면에 넘겨 화면 읽기가 되면, 막힘 안내가 '터미널 탭에서 확인하세요'라고 지금 보고 있는 탭을 가리켰다(최종 화면 확인).
test('원격 화면이 터미널 탭에서 화면 읽기로 돌아가면 막힘 안내는 지금 보는 화면을 가리킨다 — 터미널 탭으로 가라고 하지 않는다', async () => {
  const { ui, es } = await openTerm({ remote: true, owner_work: true })
  es.emit('size', { rows: 40, cols: 120, stream: STREAM })
  es.listeners.end[0]({ data: JSON.stringify({ reason: 'taken' }) }); await flush()
  assert.equal(ui.p.tab, 'term'); assert.equal(ui.p.mode, 'mirror')
  const cap = ui.p.el.querySelector('.popask .cap').textContent
  assert.equal(cap, KO.guardRemoteTerm)
})

// 포커스가 보드로 빠지면 다음 키가 보드 단축키(숫자로 다른 세션 열기·N 새 세션)로 간다(QA D9): ⌨ 로 키보드를 닫아도, 입력란에서 Esc 를 눌러도,
// 포커스를 가진 창을 닫아도 포커스는 창(남은 맨 앞 창)에 남는다. 창 자체에서 친 키는 보드로 가지 않는다.
test('⌨ 로 터미널 키보드를 닫거나 입력란에서 Esc 를 눌러도 포커스가 창에 남고, 창에서 친 키는 보드 단축키로 가지 않는다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  ui.document.activeElement = ui.p.xt.textarea
  await ui.click(ui.p.el.querySelector('.popkeys [data-tk="kbd"]'))
  assert.equal(ui.document.activeElement, ui.p.el)
  const ta = ui.p.el.querySelector('.popin textarea'); ui.document.activeElement = ta
  await ui.event('keydown', { key: 'Escape' })
  assert.equal(ui.document.activeElement, ui.p.el)
  const pl = ui.document.getElementById('pops'), ev = { target: ui.p.el, key: '2', stopped: false, stopPropagation() { this.stopped = true } }
  for (const fn of pl.listeners.keydown) fn(ev)
  assert.equal(ev.stopped, true)
})
test('포커스를 가진 창을 닫으면 맨 앞에 남은 창이 포커스를 받는다', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true })
  await ui.load(state('idle', null))
  const p8 = ui.openPop(8)
  ui.document.activeElement = p8.el.querySelector('[data-pop-close]')
  await ui.click(p8.el.querySelector('[data-pop-close]'))
  assert.equal(ui.document.activeElement, ui.p.el)
})

// 터미널 탭(xterm)에는 입력줄이 숨어 '다음' 단추가 없었다 — 셸·Codex 세션에 닿으면 마우스로 더 넘길 수 없었다(QA D12). 머리줄에 둔다.
test('터미널 탭에서도 머리줄의 다음 단추로 다음 세션으로 넘긴다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  const next = ui.p.el.querySelector('.pophead [data-pop-next]')
  assert.ok(next, 'next in the header'); assert.equal(next.disabled, false)
  ui.board.order = [7]
  await ui.click(next); await flush()
  assert.ok(ui.sent.some(([path]) => path === '/api/skip-next'))
})

// 마우스 보고(QA D15·D7): xterm 이 스스로 만든 마우스·포커스 보고는 고정 키를 붙이지도 써 버리지도 않고, 단추 없이 움직이기만 한 보고는 보내지 않는다.
test('고정 Ctrl·Alt 는 마우스 보고에 붙지도 쓰이지도 않고 다음 키에 붙는다 — 단추 없는 이동 보고는 보내지 않는다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  await ui.click(ui.p.el.querySelector('.popkeys [data-tk="ctrl"]'))
  ui.p.xt.reply('\x1b[<0;5;5M\x1b[<0;5;5m'); ui.p.xt.reply('\x1b[<64;5;5M'); ui.p.xt.reply('\x1b[I')
  ui.p.xt.type('c'); await flush()
  assert.deepEqual(typed(ui).join(''), '\x1b[<0;5;5M\x1b[<0;5;5m\x1b[<64;5;5M\x1b[I\x03')
  ui.sent.length = 0
  await ui.click(ui.p.el.querySelector('.popkeys [data-tk="alt"]'))
  ui.p.xt.reply('\x1b[<0;6;6M'); ui.p.xt.type('b'); await flush()
  assert.deepEqual(typed(ui).join(''), '\x1b[<0;6;6M\x1bb')
  ui.sent.length = 0
  ui.p.xt.reply('\x1b[<35;10;3M\x1b[<35;11;3M'); ui.p.xt.reply('\x1b[MC!!'); await flush()   // 단추 없는 이동(SGR 35, X10 은 32+35)
  assert.deepEqual(typed(ui), [])
  ui.p.xt.reply('\x1b[<32;12;3M'); await flush()                                            // 단추 0 을 누른 채 끌기는 간다
  assert.deepEqual(typed(ui), ['\x1b[<32;12;3M'])
})
test('고정 Ctrl 은 붙여 넣은 여러 글자에 쓰이지 않고 다음 한 글자에 붙는다', async () => {
  const { ui, es } = await openTerm()
  es.emit('size', { rows: 24, cols: 80, stream: STREAM })
  await ui.click(ui.p.el.querySelector('.popkeys [data-tk="ctrl"]'))
  ui.p.xt.paste('ab'); ui.p.xt.type('c'); await flush()
  assert.deepEqual(typed(ui).join(''), 'ab\x03')
})
test('마우스 추적 중에도 Option(맥)·Shift 끌기로 글자를 고를 수 있게 터미널을 만든다', async () => {
  const { ui } = await openTerm()
  assert.equal(ui.p.xt.options.macOptionClickForcesSelection, true)
})

// 대화가 새 답을 따라간다(QA D5·D8): 바닥에 붙어 있음은 사람이 굴렸을 때만 바뀐다 — 보내는 사이 안내 상자·칩이 대화 높이를 줄여도,
// 열고 나서 상자 크기가 바뀌어도 바닥에 남는다. 사람이 위로 올려 둔 대화는 따라 내려가지 않는다.
test('대화는 바닥에 붙어 있는 동안 상자가 줄어도 새 답을 따라 내려가고, 사람이 위로 올리면 멈춘다', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true })
  await ui.load(state('idle', null))
  const box = ui.p.el.querySelector('.popchat'), chats = () => ui.reads.filter((r) => r.url.startsWith('/api/term/chat?id=7'))
  const reply = async (text, height) => { box.scrollHeight = height; chats().at(-1).resolve({ ok: true, messages: [{ role: 'assistant', text }], offset: height }); await flush(); ui.expire(1000); await flush() }
  box.clientHeight = 460
  await reply('first', 1000)
  assert.equal(box.scrollTop, 1000)
  box.clientHeight = 377                                           // 보내는 사이 안내 상자·칩이 대화 높이를 줄였다(scrollTop 은 그대로)
  for (const fn of ui.resizes) fn()                                // 상자 크기 변화: 바닥에 다시 붙인다
  box.scrollTop = 540
  await reply('second', 1100)
  assert.equal(box.scrollTop, 1100)
  box.scrollTop = 540; for (const fn of ui.resizes) fn()
  assert.equal(box.scrollTop, 1100, 'a resize keeps a stuck chat at the bottom')
  const pl = ui.document.getElementById('pops')
  for (const fn of pl.listeners.wheel) fn({ target: box })
  box.scrollTop = 100; for (const fn of pl.listeners.scroll) fn({ target: box })   // 사람이 위로 올렸다
  await reply('third', 1200)
  assert.equal(box.scrollTop, 100)
})
