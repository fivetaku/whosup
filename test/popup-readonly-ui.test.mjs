import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { page, state, ask } from '../test-support/popup-ui.mjs'

const policies = [{ remote: true }, { readonly: true }, { readonly: true, remote: true, owner_work: true }]
for (const policy of policies) {
  const mode = Object.keys(policy).join('+')
  test(`${mode}: board card opens an observational popup without native side effects`, async () => {
    const ui = page('en', false, policy)
    await ui.openCard(8)
    assert.ok(ui.pops.has(8))
    assert.deepEqual(ui.sent, [])
    assert.ok(ui.reads.some((r) => r.url === '/api/term/chat?id=8'))
    assert.ok(ui.reads.some((r) => r.url === '/api/term/state?id=8'))
  })
  for (const status of ['idle', 'working', 'blocked']) {
    test(`${mode}/${status}: displayed controls and delegated clicks cannot write`, async () => {
      const ui = page('en', false, policy)
      await ui.load(state(status, status === 'blocked' ? ask : null))
      const el = ui.p.el
      assert.equal(el.querySelector('textarea').disabled, true)
      for (const selector of ['[data-pop-send]', '.popkeys [data-tk]', '[data-ctl]', '[data-pop-mic]', '[data-pop-attach]', '[data-pop-file]', '[data-pop-next]', '[data-pop-answer]', '[data-pop-cancel]', '[data-pop-native]']) {
        for (const button of el.querySelectorAll(selector)) {
          assert.equal(button.disabled, true, selector)
          await ui.click(button)
        }
      }
      el.querySelector('textarea').value = 'do not deliver'
      await ui.enter()
      el.querySelector('textarea').value = ''
      await ui.enter()
      assert.deepEqual(ui.sent, [])
      assert.equal(ui.reads.some((r) => r.url.includes('/stream')), false)
    })
  }
  test(`${mode}: keyboard, selection, paste, drop and voice never start denied requests`, async () => {
    const ui = page('en', false, policy)
    await ui.load(state('idle', null))
    await ui.input('@secret')
    await ui.event('keyup', { key: 'ArrowLeft' })
    await ui.event('keydown', { key: '“', code: 'BracketLeft', altKey: true })
    const files = [{ name: 'secret.txt', type: 'text/plain' }]
    await ui.event('paste', { clipboardData: { files } })
    await ui.event('drop', { dataTransfer: { files } })
    await ui.event('change', { target: Object.assign(ui.p.el.querySelector('[data-pop-file]'), { files }) })
    assert.deepEqual(ui.sent, [])
    assert.deepEqual(ui.reads.filter((r) => !/\/api\/term\/(chat|state|screen|commands)\?/.test(r.url)), [])
  })
  test(`${mode}: terminal mirror and chat remain available`, async () => {
    const ui = page('en', false, policy)
    const live = ui.p.el.querySelector('[data-pop-mode]')
    if (live) await ui.click(live)
    await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]'))
    assert.ok(ui.reads.some((r) => r.url === '/api/term/screen?id=7'))
    await ui.click(ui.p.el.querySelector('[data-pop-tab="chat"]'))
    assert.equal(ui.p.tab, 'chat')
    assert.deepEqual(ui.sent, [])
  })
  test(`${mode}: command catalog is readable without selectable input actions`, async () => {
    const ui = page('en', false, policy)
    await ui.load(state('blocked', ask))
    const action = ui.click(ui.p.el.querySelector('[data-pop-commands]'))
    ui.reads.at(-1).resolve({ ok: true, commands: [{ name: 'help', desc: 'Show help' }] })
    await action
    assert.match(ui.p.el.querySelector('.popask pre').textContent, /\/help/)
    assert.match(ui.p.el.querySelector('.popask pre').textContent, /Which fruit/)
    assert.equal(ui.p.el.querySelectorAll('[data-ac]').length, 0)
    assert.deepEqual(ui.sent, [])
  })
  for (const lang of ['ko', 'en']) {
    test(`${mode}/${lang}: readonly explanation is distinct from a permission-screen handoff`, async () => {
      const ui = page(lang, false, policy)
      await ui.load(state('blocked', null))
      const box = ui.p.el.querySelector('.popask')
      assert.match(box.querySelector('.cap').textContent, lang === 'ko' ? /보기 전용|읽기 전용/ : /read.only/i)
      assert.equal(box.querySelectorAll('[data-pop-native]').filter((b) => !b.disabled).length, 0)
    })
  }
}
test('policy refresh closes the interactive terminal and falls back to screen reads', async () => {
  const ui = page('en', false, {}, 'herdr', { xterm: true })
  await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]')); await setImmediate()
  const stream = ui.p.es, term = ui.p.xt
  assert.ok(stream && term && ui.p.el.classList.contains('xt'))
  const reads = ui.reads.length
  ui.board.remote = true
  ui.popupSync()
  assert.equal(stream.closed, true); assert.equal(term.disposed, true)
  assert.equal(ui.p.mode, 'mirror'); assert.equal(ui.p.xt, null); assert.equal(ui.p.el.classList.contains('xt'), false)
  assert.ok(ui.reads.slice(reads).some((r) => r.url === '/api/term/screen?id=7'))
  assert.equal(ui.reads.slice(reads).some((r) => r.url.includes('/stream')), false)
  assert.deepEqual(ui.sent, [])
})
test('policy refresh revokes stale menu and answer selection', async () => {
  const ui = page()
  await ui.load(state('idle', null))
  await ui.click(ui.p.el.querySelector('[data-ctl="model"]'))
  const pick = ui.p.el.querySelector('[data-ctl-pick]')
  await ui.load(state('blocked', ask))
  const answer = ui.p.el.querySelector('[data-pop-answer="1"]')
  ui.board.remote = true
  ui.popupSync()
  await ui.click(pick)
  await ui.click(answer)
  assert.deepEqual(ui.sent, [])
})

test('remote owner: the popup offers the local input bar, and nothing asks the server computer to raise a window', async () => {
  const ui = page('en', false, { remote: true, owner_work: true })
  await ui.load(state('idle', null))
  const el = ui.p.el, ta = el.querySelector('textarea')
  assert.equal(ta.disabled, false)
  assert.ok(el.querySelector('[data-ctl="model"]'), 'model chip')
  assert.ok(el.querySelector('.popkeys [data-tk="enter"]'), 'key bar')
  for (const selector of ['[data-pop-mic]', '[data-pop-attach]', '[data-pop-next]', '[data-pop-send]']) assert.equal(el.querySelector(selector).disabled, false, selector)
  for (const text of ['/model', '!ls']) {
    ta.value = text; await ui.click(el.querySelector('[data-pop-send]'))
    await ui.load(state('idle', null))
  }
  assert.deepEqual(ui.sent.map(([url, body]) => [url, body.id, body.text]), [['/api/term/send', 7, '/model'], ['/api/term/send', 7, '!ls']])
  assert.ok(ui.wire.every((body) => body.raise === false), 'remote writes never ask for a raised window')
  await ui.load(state('blocked', null))
  assert.equal(el.querySelector('[data-pop-native]'), null, 'opening the original window raises it on the server computer')
  assert.ok(el.querySelector('[data-pop-termanswer]'), 'a blocked screen is answered from the terminal tab instead')
})

test('remote owner: chat fallback to terminal keeps the key bar of a local window', async () => {
  const ui = page('en', false, { remote: true, owner_work: true })
  const chat = ui.reads.find((r) => r.url === '/api/term/chat?id=7')
  chat.resolve({ ok: true, chat: false })
  await ui.settle()
  assert.equal(ui.p.tab, 'term')
  assert.ok(ui.reads.some((r) => r.url === '/api/term/screen?id=7'), 'the terminal mirror keeps polling after the fallback')
  await ui.load(state('idle', null))
  assert.equal(ui.p.tab, 'term')
  assert.ok(ui.p.el.querySelector('.popkeys [data-tk]'))
  assert.equal(ui.p.el.querySelector('textarea').disabled, false)
  await ui.input('short text')
  assert.match(ui.p.el.querySelector('[data-pop-count]').textContent, /^Text \+ file paths \d+ \/ 1200$/)
})

test('remote owner: an app session takes text only while its core can take input, with Next and the local controls', async () => {
  const ui = page('en', false, { remote: true, owner_work: true }, 'herdr-core')
  const el = ui.p.el, ta = el.querySelector('textarea')
  await ui.load({ ...state('idle', null), can_submit: false })
  assert.equal(ta.disabled, true)
  ta.value = 'hello'; await ui.click(el.querySelector('[data-pop-send]'))
  assert.deepEqual(ui.sent, [])
  await ui.load({ ...state('idle', null), can_submit: true })
  assert.equal(ta.disabled, false)
  assert.ok(el.querySelector('.popkeys [data-tk]'))
  assert.equal(el.querySelector('[data-pop-native]'), null)
  assert.equal(el.querySelector('[data-pop-next]').disabled, false)
  ta.value = 'hello'; await ui.click(el.querySelector('[data-pop-send]'))
  assert.deepEqual(ui.sent.map(([url, body]) => [url, body.id, body.text, body.enter, body.images]), [['/api/term/send', 7, 'hello', true, []]])
})

test('remote viewer without owner work cannot use Next', async () => {
  const ui = page('en', false, { remote: true })
  await ui.load(state('idle', null))
  assert.equal(ui.p.el.querySelector('[data-pop-next]').disabled, true)
})
