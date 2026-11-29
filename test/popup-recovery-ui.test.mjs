import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { page, state, deferred } from '../test-support/popup-ui.mjs'

const file = (name) => ({ name, path: `/tmp/${name}`, thumb: '' })
async function draft() {
  const ui = page()
  await ui.load(state('idle', null))
  ui.p.el.querySelector('textarea').value = 'original'
  ui.p.atts = [file('original.txt')]
  return ui
}

for (const outcome of ['rejected', 'unknown', 'delivered']) {
  test(`retarget keeps original-target recovery and newer edits after ${outcome} send`, async () => {
    const ui = await draft(), reply = deferred()
    ui.replies.push(reply.promise)
    const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    ui.p.el.querySelector('textarea').value = 'newer original-target edit'
    ui.p.atts.push(file('newer.txt'))
    ui.popRekey(ui.p, 8)
    assert.equal(ui.p.el.querySelector('textarea').value, '')
    assert.deepEqual(ui.p.atts, [])
    const pending = ui.p.el.querySelector('[data-pop-recovery]')
    assert.ok(pending)
    assert.match(pending.textContent, /7/)
    ui.p.el.querySelector('textarea').value = 'session eight'
    ui.p.atts = [file('eight.txt')]
    if (outcome === 'unknown') reply.reject(new TypeError('offline'))
    else reply.resolve({ ok: outcome === 'delivered', data: { ok: outcome === 'delivered', code: 'prompt_blocked' } })
    await action
    const saved = ui.p.el.querySelector('[data-pop-recovery-text]')
    assert.ok(saved)
    assert.match(saved.textContent, /newer original-target edit/)
    assert.match(saved.textContent, /\/tmp\/newer.txt/)
    if (outcome !== 'delivered') {
      assert.match(saved.textContent, /original\n/)
      assert.match(saved.textContent, /\/tmp\/original.txt/)
    } else assert.doesNotMatch(saved.textContent, /\/tmp\/original.txt/)
    assert.equal(ui.p.el.querySelector('textarea').value, 'session eight')
    assert.deepEqual(ui.p.atts, [file('eight.txt')])
    assert.equal(ui.sent.length, 1)
    await ui.click(ui.p.el.querySelector('[data-pop-recovery-drop]'))
    assert.equal(ui.p.el.querySelector('[data-pop-recovery-text]'), null)
    assert.equal(ui.sent.length, 1)
  })
}

test('already failed draft is removed from the composer on automatic retarget', async () => {
  const ui = await draft()
  ui.replies.push({ ok: false, data: { code: 'prompt_blocked' } })
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ;(await refresh).resolve(state('idle', null)); await action
  ui.popRekey(ui.p, 8)
  assert.equal(ui.p.el.querySelector('textarea').value, '')
  assert.deepEqual(ui.p.atts, [])
  assert.match(ui.p.el.querySelector('[data-pop-recovery-text]').textContent, /original/)
  assert.equal(ui.sent.length, 1)
})

for (const stage of ['post', 'post-body']) {
  test(`${stage} deadline releases busy and preserves the draft without replay`, async () => {
    const ui = await draft(), pending = deferred()
    if (stage === 'post') ui.replies.push(pending.promise)
    if (stage === 'post-body') ui.bodies.push(pending.promise)
    const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    // One event-loop checkpoint drains promises; only the injected timer expires requests.
    await setImmediate()
    ui.expire(10000)
    await setImmediate()
    assert.equal(ui.p.sending, false)
    assert.equal(ui.p.inputBusy, null)
    assert.equal(ui.p.el.querySelector('textarea').value, 'original')
    assert.deepEqual(ui.p.atts, [file('original.txt')])
    assert.equal(ui.sent.length, 1)
    assert.ok(ui.signals.some((signal) => signal.aborted))
    assert.match(ui.toasts.at(-1), /could not be confirmed|uncertain/i)
    await action
  })
}

for (const stage of ['headers', 'body']) {
  test(`hanging state ${stage} settles by deadline and revokes stale input permission`, async () => {
    const ui = await draft()
    if (stage === 'headers') ui.stateHeaders.push(deferred().promise)
    let settled = false
    const poll = ui.popStatePoll(ui.p).then(() => { settled = true })
    ui.expire(10000)
    await setImmediate()
    assert.equal(settled, true)
    assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
    assert.equal(ui.p.el.querySelector('textarea').value, 'original')
    assert.deepEqual(ui.p.atts, [file('original.txt')])
    assert.equal(ui.sent.length, 0)
    await poll
  })
}

test('a rejected send restores immediately while its state refresh is still pending', async () => {
  const ui = await draft()
  ui.replies.push({ ok: false, data: { code: 'prompt_blocked' } })
  const refresh = ui.nextState(), action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  await refresh
  await setImmediate()
  assert.equal(ui.p.sending, false)
  assert.equal(ui.p.el.querySelector('textarea').value, 'original')
  assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
  await action
})

test('retargeted hanging send keeps a selectable original draft after its deadline and late success', async () => {
  const ui = await draft(), reply = deferred()
  ui.replies.push(reply.promise)
  const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ui.popRekey(ui.p, 8)
  ui.expire(10000)
  await setImmediate()
  assert.match(ui.p.el.querySelector('[data-pop-recovery-text]').textContent, /original\n\/tmp\/original.txt/)
  assert.match(ui.p.el.querySelector('[data-pop-recovery]').textContent, /7.*uncertain/i)
  await action
  reply.resolve({ ok: true, data: { ok: true } })
  await setImmediate()
  assert.match(ui.p.el.querySelector('[data-pop-recovery-text]').textContent, /original/)
  assert.equal(ui.p.el.querySelector('textarea').value, '')
  assert.equal(ui.sent.length, 1)
})

for (const expired of [false, true]) {
  test(`retargeted audit failure preserves newer recovery and target draft${expired ? ' after timeout' : ''}`, async () => {
    const ui = await draft(), reply = deferred()
    ui.replies.push(reply.promise)
    const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    ui.p.el.querySelector('textarea').value = 'newer edit'
    ui.popRekey(ui.p, 8)
    ui.p.el.querySelector('textarea').value = 'target draft'
    if (expired) {
      ui.expire(10000)
      await setImmediate()
      assert.equal(ui.p.el.querySelector('[data-pop-send]').disabled, true)
    }
    reply.resolve({ ok: true, data: { ok: true, audit: { ok: false, code: 'audit_failed' } } })
    await action

    assert.equal(ui.toasts.length, 1)
    assert.match(ui.toasts[0], /delivery.*accepted.*log.*could not be saved/i)
    assert.doesNotMatch(ui.toasts[0], /original|newer edit|target draft|\/tmp\//)
    const saved = ui.p.el.querySelector('[data-pop-recovery-text]')
    assert.ok(saved)
    assert.match(saved.textContent, /newer edit/)
    if (expired) {
      assert.match(saved.textContent, /original\n/)
      assert.match(ui.p.el.querySelector('[data-pop-recovery]').textContent, /7.*uncertain/i)
    } else assert.doesNotMatch(saved.textContent, /original/)
    assert.equal(ui.p.el.querySelector('textarea').value, 'target draft')
    assert.equal(ui.sent.length, 1)
    assert.match(ui.sent[0][1].request_id, /^[a-f0-9]{32}$/)
  })
}

test('late success after retarget releases the confirmed draft when there are no newer edits', async () => {
  const ui = await draft(), reply = deferred()
  ui.replies.push(reply.promise)
  const action = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ui.popRekey(ui.p, 8)
  reply.resolve({ ok: true, data: { ok: true } })
  await action
  assert.equal(ui.p.el.querySelector('[data-pop-recovery-text]'), null)
  assert.equal(ui.p.el.querySelectorAll('[data-pop-recovery]').length, 0)
  assert.equal(ui.p.el.querySelector('textarea').value, '')
  assert.equal(ui.sent.length, 1)
})
