import { test } from 'node:test'
import assert from 'node:assert/strict'
import { page, state, deferred, copyOf } from '../test-support/popup-ui.mjs'

const audit = { ok: false, code: 'audit_failed' }
const accepted = { ok: true, data: { ok: true, audit } }
const warnings = {
  ko: /전달.*접수.*기록.*저장.*못/,
  en: /delivery.*accepted.*log.*could not be saved/i,
}

// Each row exercises a delegated gesture, not another copy of the input handler.
for (const lang of ['ko', 'en']) {
  for (const scenario of [
    { name: 'send and close', selector: '[data-pop-send]', text: 'private draft', close: true },
    { name: 'empty Enter', selector: '[data-pop-send]' },
    { name: 'stop', selector: '[data-pop-send]', status: 'working' },
    { name: 'answer', selector: '[data-pop-answer="1"]', status: 'blocked' },
    { name: 'cancel', selector: '[data-pop-cancel]', status: 'blocked' },
    { name: 'control', selector: '[data-ctl="ultra"]' },
  ]) {
    test(`${lang}: ${scenario.name} reports accepted input with unsaved audit once`, async () => {
      const ui = page(lang, scenario.close)
      await ui.load(state(scenario.status || 'idle'))
      if (scenario.text) {
        await ui.input(scenario.text)
        ui.p.atts = [{ name: 'private.txt', path: '/tmp/private.txt', thumb: '' }]
      }
      ui.replies.push(accepted)

      const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector(scenario.selector))
      ;(await refresh).resolve(state('idle', null)); await action

      assert.equal(ui.sent.length, 1)
      assert.match(ui.sent[0][1].request_id, /^[a-f0-9]{32}$/)
      assert.equal(ui.toasts.length, 1, 'closing must not overwrite the global warning')
      assert.match(ui.toasts[0], warnings[lang])
      assert.doesNotMatch(ui.toasts[0], /private|\/tmp\//)
      if (scenario.text) {
        assert.equal(ui.p.el.querySelector('.popin textarea').value, '')
        assert.deepEqual(ui.p.atts, [])
        assert.equal(ui.p.closed, true)
      }
    })
  }
}

test('audit failure on a refusal remains a rejection with its draft kept', async () => {
  const ui = page(); await ui.load(state('idle', null)); await ui.input('keep this')
  ui.replies.push({ ok: false, data: { ok: false, code: 'prompt_blocked', audit } })

  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ;(await refresh).resolve(state()); await action

  assert.equal(ui.sent.length, 1)
  assert.equal(ui.p.el.querySelector('textarea').value, 'keep this')
  assert.equal(ui.toasts.at(-1), copyOf('en').blockedHint)
  assert.equal(ui.toasts.some((text) => warnings.en.test(text)), false)
})

for (const change of ['close', 'retarget', 'remote', 'readonly']) {
  test(`pending accepted input reports audit failure after ${change} only to a writable local view`, async () => {
    const ui = page(); await ui.load(state('idle', null)); await ui.input('private pending')
    const reply = deferred(); ui.replies.push(reply.promise)
    const refresh = ['remote', 'readonly'].includes(change) ? ui.nextState() : null

    const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    if (change === 'close') await ui.click(ui.p.el.querySelector('[data-pop-close]'))
    else if (change === 'retarget') ui.popRekey(ui.p, 8)
    else ui.board[change] = true
    reply.resolve(accepted)
    if (refresh) (await refresh).resolve(state('idle', null))
    await action

    assert.equal(ui.sent.length, 1)
    if (refresh) assert.deepEqual(ui.toasts, [])
    else {
      assert.equal(ui.toasts.length, 1)
      assert.match(ui.toasts[0], warnings.en)
      assert.doesNotMatch(ui.toasts[0], /private/)
    }
  })
}
