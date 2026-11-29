// Run shipped popup handlers against the shared browser boundary fixture.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { page, state, ask, deferred, copyOf } from '../test-support/popup-ui.mjs'

const EN = copyOf('en')

// Transport identity is additional to the exact target/binding contract below.
function inputMessages(ui) {
  return ui.sent.map(([path, { request_id, ...body }]) => {
    assert.match(request_id, /^[a-f0-9]{32}$/)
    return [path, body]
  })
}

for (const status of ['blocked', 'shell', 'unknown', 'unexpected']) {
  test(`${status}: ordinary send, empty Enter, number/key and controls fail closed`, async () => {
    const ui = page(); await ui.load(state(status, status === 'blocked' ? ask : null))
    const el = ui.p.el, send = el.querySelector('[data-pop-send]'), ta = el.querySelector('textarea')
    assert.equal(send.disabled, true); assert.equal(ta.disabled, true)
    assert.equal(el.querySelector('[data-ctl="ultra"]').disabled, true)
    ta.value = 'do not send'; await ui.click(send); await ui.enter()
    ta.value = ''; await ui.click(send)
    await ui.click(el.querySelector('[data-ctl="ultra"]'))
    assert.deepEqual(ui.sent, [])
  })
}
test('a newly opened popup starts disabled before its first live state', async () => {
  const ui = page()
  assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
  await ui.click(ui.p.el.querySelector('[data-pop-send]'))
  assert.deepEqual(ui.sent, [])
})
for (const lang of ['ko', 'en']) {
  test(`${lang}: permission or ambiguous ask:null offers only a native-terminal handoff`, async () => {
    const ui = page(lang); await ui.load(state('blocked', null))
    const box = ui.p.el.querySelector('.popask')
    assert.equal(box.hidden, false)
    assert.equal(box.querySelectorAll('[data-pop-answer]').length, 0)
    assert.equal(box.querySelector('.cap').textContent, copyOf(lang).blockedHint)
    await ui.click(box.querySelector('[data-pop-native]'))
    assert.equal(ui.sent.length, 1)
    assert.equal(ui.sent[0][0], '/api/open')
    assert.equal(ui.sent[0][1].id, 7)
    assert.equal(ui.sent[0][1].raise, true)
    assert.equal(ui.sent[0][1].web, false)
  })
}
test('an explicit ordinary option click sends its exact pane and question binding', async () => {
  const ui = page(); await ui.load(state())
  const buttons = ui.p.el.querySelector('.popask').querySelectorAll('[data-pop-answer]')
  assert.deepEqual(buttons.map((b) => b.textContent), ['1. Apple', '2. Banana'])
  const refresh = ui.nextState()
  const action = ui.click(buttons[1])
  assert.deepEqual(inputMessages(ui), [['/api/term/answer', { id: 7, question_key: 'q1', screen_gen: 's1', choice: 2 }]])
  ;(await refresh).resolve(state('idle', null)); await action
})
test('409 refreshes the question without replaying the answer or accepting the old button', async () => {
  const ui = page(); await ui.load(state())
  const old = ui.p.el.querySelector('[data-pop-answer="2"]')
  ui.replies.push({ ok: false, data: { ok: false, code: 'prompt_changed' } })
  const refresh = ui.nextState()
  const action = ui.click(old)
  const fresh = { ...ask, question_key: 'q2', screen_gen: 's2' }
  ;(await refresh).resolve(state('blocked', fresh)); await action
  await ui.click(old)
  assert.equal(ui.sent.length, 1)
  assert.equal(ui.toasts.at(-1), EN.changed)
  const refreshed = ui.nextState(), next = ui.click(ui.p.el.querySelector('[data-pop-answer="1"]'))
  assert.deepEqual(inputMessages(ui)[1], ['/api/term/answer', { id: 7, question_key: 'q2', screen_gen: 's2', choice: 1 }])
  ;(await refreshed).resolve(state('idle', null)); await next
})
test('late state responses cannot restore an older rendered question', async () => {
  const ui = page(); await ui.load(state())
  const oldRead = ui.popStatePoll(ui.p), pending = ui.reads.at(-1)
  await ui.load(state('blocked', { ...ask, question_key: 'new', screen_gen: 'new-screen' }))
  pending.resolve(state()); await oldRead
  const button = ui.p.el.querySelector('[data-pop-answer="2"]'); assert.ok(button)
  const refresh = ui.nextState(), action = ui.click(button)
  assert.equal(ui.sent[0][1].question_key, 'new')
  ;(await refresh).resolve(state('idle', null)); await action
})
test('retarget clears state, ignores old replies and invalidates old buttons even after returning', async () => {
  const ui = page(); await ui.load(state())
  const old = ui.p.el.querySelector('[data-pop-answer="2"]')
  const pending = ui.popStatePoll(ui.p), read = ui.reads.at(-1)
  ui.popRekey(ui.p, 8)
  assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
  read.resolve(state('idle', null)); await pending
  assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
  await ui.click(old); assert.deepEqual(ui.sent, [])
  ui.popRekey(ui.p, 7); await ui.load(state()); await ui.click(old)
  assert.deepEqual(ui.sent, [])
})
test('explicit ordinary cancellation is bound to the question it was shown for', async () => {
  const ui = page(); await ui.load(state())
  const button = ui.p.el.querySelector('[data-pop-cancel]'); assert.ok(button)
  const refresh = ui.nextState(), cancel = ui.click(button)
  assert.deepEqual(inputMessages(ui)[0], ['/api/term/answer', { id: 7, question_key: 'q1', screen_gen: 's1', cancel: true }])
  ;(await refresh).resolve(state('blocked', null)); await cancel
  assert.equal(inputMessages(ui).length, 1)
})
test('a failed state read revokes the previously enabled ordinary input', async () => {
  const ui = page(); await ui.load(state('idle', null))
  assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, false)
  ui.failures.push(new TypeError('offline')); await ui.popStatePoll(ui.p)
  assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
  await ui.enter(); assert.deepEqual(ui.sent, [])
})
test('a late rejected answer cannot refresh or enable a retargeted pane', async () => {
  const ui = page(); await ui.load(state())
  const reply = deferred(); ui.replies.push(reply.promise)
  const action = ui.click(ui.p.el.querySelector('[data-pop-answer="1"]'))
  ui.popRekey(ui.p, 8)
  const readCount = ui.reads.length
  reply.resolve({ ok: false, data: { ok: false, code: 'prompt_changed' } }); await action
  assert.equal(ui.reads.length, readCount)
  assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
  assert.deepEqual(inputMessages(ui), [['/api/term/answer', { id: 7, question_key: 'q1', screen_gen: 's1', choice: 1 }]])
})
test('idle send submits the draft once and restores it after a guard rejection', async () => {
  const ui = page(); await ui.load(state('idle', null))
  const ta = ui.p.el.querySelector('textarea'); ta.value = 'keep my draft'
  ui.replies.push({ ok: false, data: { ok: false, code: 'prompt_blocked' } })
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  assert.deepEqual(inputMessages(ui), [['/api/term/send', { id: 7, text: 'keep my draft', images: [], enter: true }]])
  ;(await refresh).resolve(state()); await action
  assert.equal(ta.value, 'keep my draft')
  assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
  assert.equal(ui.sent.length, 1)
})

// 막힘 안내는 까닭을 말한다(QA R-10): 설정 칩 실패, 보드와 끊김, 원격 화면은 각자의 안내 — '원래 터미널에서 확인하세요' 한 문구로 뭉치지 않는다.
const guardCap = (ui) => ui.p.el.querySelector('.popask .cap').textContent
test('a failed settings chip names the settings change, not the generic native-terminal guard', async () => {
  const ui = page(); await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-ctl="model"]'))
  ui.replies.push({ ok: false, data: { ok: false, code: 'not_found' } })
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-ctl-pick]'))
  ;(await refresh).resolve(state('idle', null)); await action
  assert.deepEqual(inputMessages(ui).map(([path]) => path), ['/api/term/control'])
  assert.deepEqual(ui.toasts, [EN.ctlFail])
})
test('a lost board connection says so instead of the blocked-input guard', async () => {
  const ui = page(); await ui.load(state('idle', null))
  ui.failures.push(new TypeError('Failed to fetch')); await ui.popStatePoll(ui.p)
  assert.equal(guardCap(ui), EN.lost)
  await ui.load(state('unknown', null))
  assert.equal(guardCap(ui), EN.guard)
})
// QA AG-3: 앱 세션 Claude 의 권한 확인 창에서 막힌 입력이 'Only Claude Code sessions can be changed here'(설정 칩 문구)나
// '질문이나 상태가 바뀌었습니다'로 안내됐다. 거절 자체는 맞다 — 안내가 서버의 까닭을 말해야 한다.
test('an input refusal names its real reason: a waiting prompt, or input this path does not take — never the settings-chip text', async () => {
  const ui = page('en', false, {}, 'herdr-core'), idle = { ...state('idle', null), can_submit: true }
  const send = async (code, after) => {
    await ui.load(idle); ui.p.el.querySelector('textarea').value = 'hello'
    ui.replies.push({ ok: false, data: { ok: false, code } })
    const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    ;(await refresh).resolve(after); await action
    return ui.toasts.at(-1)
  }
  assert.equal(await send('prompt_blocked', state('blocked', null)), EN.blockedHint)
  assert.equal(await send('unsupported', idle), EN.unsupportedInput)
  // 설정 칩의 unsupported 는 여전히 설정 칩 문구다
  await ui.load(idle); await ui.click(ui.p.el.querySelector('[data-ctl="model"]'))
  ui.replies.push({ ok: false, data: { ok: false, code: 'unsupported' } })
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-ctl-pick]'))
  ;(await refresh).resolve(idle); await action
  assert.equal(ui.toasts.at(-1), EN.ctlCodes.unsupported)
})
test('a remote owner screen never sends the user to the native terminal of the server computer', async () => {
  const ui = page('en', false, { remote: true, owner_work: true }); await ui.load(state('unknown', null))
  assert.equal(guardCap(ui), EN.guardRemote)
  await ui.load(state('blocked', { ...ask, options: [{ number: 1, label: 'x', input: true }] }))
  assert.equal(guardCap(ui), EN.answer)
  ui.replies.push({ ok: false, data: { ok: false, code: 'weird' } })
  await ui.load(state('idle', null)); ui.p.el.querySelector('textarea').value = 'hi'
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ;(await refresh).resolve(state('idle', null)); await action
  assert.ok(ui.toasts.length > 0); for (const t of ui.toasts) assert.ok(![EN.guard, EN.blockedHint].includes(t), t)
})
