import { test } from 'node:test'
import assert from 'node:assert/strict'
import { page, state, deferred } from '../test-support/popup-ui.mjs'

const attachment = () => ({ name: 'notes.txt', path: '/tmp/notes.txt', thumb: '' })
async function draft(lang = 'en') {
  const ui = page(lang); await ui.load(state('idle', null))
  ui.p.el.querySelector('textarea').value = 'original draft'
  ui.p.atts = [attachment()]
  return ui
}

for (const outcome of ['network', 'prompt_blocked', 'bad_request', 'body_too_large']) {
  test(`${outcome}: failed send keeps text and attachments without replay`, async () => {
    const ui = await draft(), reply = deferred(); ui.replies.push(reply.promise)
    const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    await ui.enter()
    if (outcome === 'network') reply.reject(new TypeError('offline'))
    else reply.resolve({ ok: false, data: { code: outcome } })
    ;(await refresh).resolve(state('idle', null)); await action
    assert.equal(ui.p.el.querySelector('textarea').value, 'original draft')
    assert.deepEqual(ui.p.atts, [attachment()])
    assert.equal(ui.sent.length, 1)
    assert.equal(ui.p.sending, false)
    assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, false)
    if (outcome === 'body_too_large') assert.match(ui.toasts.at(-1), /reduce.*text.*attachments/i)
  })
}
test('failure retains newer text and attachments added while the request is pending', async () => {
  const ui = await draft(), reply = deferred(); ui.replies.push(reply.promise)
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ui.p.el.querySelector('textarea').value = 'newer edit'
  ui.p.atts.push({ name: 'new.txt', path: '/tmp/new.txt', thumb: '' })
  reply.reject(new TypeError('offline'))
  ;(await refresh).resolve(state('idle', null)); await action
  assert.equal(ui.p.el.querySelector('textarea').value, 'original draft\nnewer edit')
  assert.deepEqual(ui.p.atts.map((a) => a.name), ['notes.txt', 'new.txt'])
})
test('network exception releases control busy and permits a later explicit control', async () => {
  const ui = await draft(), reply = deferred(); ui.replies.push(reply.promise)
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-ctl="ultra"]'))
  reply.reject(new TypeError('offline'))
  ;(await refresh).resolve(state('idle', null)); await action
  assert.equal(ui.p.ctlBusy, null)
  assert.equal(ui.p.el.querySelector('[data-ctl="ultra"]').disabled, false)
  assert.equal(ui.p.el.querySelector('textarea').value, 'original draft')
  assert.equal(ui.sent.length, 1)
})
test('an old rejected send does not overwrite a retargeted pane draft', async () => {
  const ui = await draft(), reply = deferred(); ui.replies.push(reply.promise)
  const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ui.popRekey(ui.p, 8)
  ui.p.el.querySelector('textarea').value = 'pane eight'
  ui.p.atts = [{ name: 'eight.txt', path: '/tmp/eight.txt', thumb: '' }]
  reply.reject(new TypeError('offline')); await action
  assert.equal(ui.p.el.querySelector('textarea').value, 'pane eight')
  assert.equal(ui.p.atts[0].name, 'eight.txt')
  assert.equal(ui.sent.length, 1)
})
for (const lang of ['ko', 'en']) {
  test(`${lang}: input keeps over-limit text, counts it and refuses before transport`, async () => {
    const ui = await draft(lang)
    ui.p.atts = []
    await ui.input('가'.repeat(1201))
    assert.equal(ui.p.el.querySelector('textarea').value.length, 1201)
    const count = ui.p.el.querySelector('[data-pop-count]')
    assert.ok(count); assert.match(count.textContent, /1201.*1200/)
    assert.equal(count.hidden, false)
    const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    assert.equal(ui.sent.length, 0)
    await action
    assert.match(ui.toasts.at(-1), lang === 'ko' ? /줄|초과/ : /shorten|limit/i)
  })
  test(`${lang}: transport feedback tells the user to check before retrying`, async () => {
    const ui = await draft(lang), reply = deferred(); ui.replies.push(reply.promise)
    const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    reply.reject(new TypeError('offline'))
    ;(await refresh).resolve(state('idle', null)); await action
    assert.match(ui.toasts.at(-1), lang === 'ko' ? /연결.*확인|터미널.*확인/ : /connection.*check|check.*terminal/i)
  })
}
test('attachment paths count toward the limit before any network request', async () => {
  const ui = await draft()
  ui.p.el.querySelector('textarea').value = 'a'.repeat(1195)
  const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  assert.equal(ui.sent.length, 0)
  await action
  assert.equal(ui.p.el.querySelector('textarea').value.length, 1195)
  assert.deepEqual(ui.p.atts, [attachment()])
})
test('successful send still clears the submitted draft', async () => {
  const ui = await draft()
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ;(await refresh).resolve(state('idle', null)); await action
  assert.equal(ui.p.el.querySelector('textarea').value, '')
  assert.deepEqual(ui.p.atts, [])
  assert.equal(ui.sent.length, 1)
})
test('success keeps newer edits visible even with close-on-send enabled', async () => {
  const ui = page('en', true); await ui.load(state('idle', null))
  ui.p.el.querySelector('textarea').value = 'submitted'
  const reply = deferred(); ui.replies.push(reply.promise)
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ui.p.el.querySelector('textarea').value = 'new draft'
  ui.p.atts = [attachment()]
  reply.resolve({ ok: true, data: { ok: true } })
  ;(await refresh).resolve(state('idle', null)); await action
  assert.notEqual(ui.p.closed, true)
  assert.equal(ui.p.el.querySelector('textarea').value, 'new draft')
  assert.deepEqual(ui.p.atts, [attachment()])
  assert.equal(ui.sent.length, 1)
})
