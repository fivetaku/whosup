import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deferred, page, state } from '../test-support/popup-ui.mjs'

const next = { code: 'BracketRight', key: '‘', altKey: true }
const ready = state('idle', null)
const key = (ui, extra = {}) => ui.event('keydown', { ...next, ...extra })
const setup = (order = [7, 8], hooks = {}, close = false) => page('ko', close, { order }, 'herdr', hooks)

test('Option+physical ] skips only the empty source; opens the refreshed target and focuses its enabled input', async () => {
  let loads = 0
  const ui = setup([7, 8], { freshBoard(b) { if (++loads === 2) b.order = [7, 9]; return true } })
  await ui.load(ready)
  const targetState = ui.nextState()
  await key(ui)
  assert.deepEqual(ui.sent, [['/api/skip-next', { id: 7 }]])
  assert.equal(ui.p.closed, true)
  const target = ui.pops.get(9)
  assert.ok(target)
  assert.equal(ui.document.activeElement, target.el)
  const polled = ui.popStatePoll(target)
  ;(await targetState).resolve(ready)
  ui.reads.at(-1).resolve(ready); await polled
  assert.equal(ui.document.activeElement, target.el.querySelector('textarea'))
})

for (const close of [false, true]) {
  test(`confirmed send never skips or reopens a stale source (close-on-send=${close})`, async () => {
    const ui = setup(undefined, {}, close); await ui.load(ready)
    await ui.input('지시')
    const poll = ui.nextState(), send = ui.click(ui.p.el.querySelector('[data-pop-send]'))
    ;(await poll).resolve(ready); await send
    assert.equal(ui.pops.has(8), false, 'send alone must not open a successor')
    assert.equal(ui.pops.has(7), !close)
    if (close) await ui.popNext(); else await key(ui, { key: ']' })
    assert.deepEqual(ui.sent.map(([url]) => url), ['/api/term/send'])
    assert.deepEqual([...ui.pops.keys()], [8])
  })
}

test('repeat, IME, other modifiers, protected input and readonly never write or close', async () => {
  const ui = setup(); await ui.load(ready)
  for (const extra of [{ repeat: true }, { keyCode: 229 }, { isComposing: true }, { code: 'KeyM' }, { code: 'KeyN', key: 'Dead' }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) await key(ui, extra)
  await ui.event('compositionstart'); await key(ui); await ui.event('compositionend')
  for (const [k, v] of Object.entries({ atts: [{}], recovery: [{}], sending: {}, inputBusy: {}, ctlBusy: 'model', rec: {}, recStarting: true, recFinishing: true })) {
    ui.p[k] = v; await key(ui); delete ui.p[k]
  }
  await ui.input(' '); await key(ui); await ui.input('')
  ui.board.readonly = true; await key(ui); ui.board.readonly = false; ui.board.remote = true; await key(ui)
  assert.deepEqual(ui.sent, []); assert.deepEqual([...ui.pops.keys()], [7])
})

test('failed send restores the draft; a failed skip or board read retains the source', async () => {
  const ui = setup(); await ui.load(ready); await ui.input('draft')
  ui.replies.push({ ok: false, data: { code: 'prompt_changed' } })
  const poll = ui.nextState(), send = ui.click(ui.p.el.querySelector('[data-pop-send]'))
  ;(await poll).resolve(ready); await send
  await key(ui)
  assert.equal(ui.p.el.querySelector('textarea').value, 'draft')
  assert.deepEqual(ui.sent.map(([url]) => url), ['/api/term/send'])
  await ui.input(''); ui.replies.push({ ok: false, data: { code: 'read_only' } })
  await key(ui); assert.deepEqual([...ui.pops.keys()], [7])
  let loads = 0
  const other = setup([7, 8], { freshBoard: () => ++loads === 1 })
  await other.load(ready); await key(other)
  assert.equal(other.sent.length, 1); assert.deepEqual([...other.pops.keys()], [7])
})

test('last candidate stays open and does not extend the skip on repeated gestures', async () => {
  const ui = setup([7]); await ui.load(ready); await key(ui); await key(ui)
  assert.deepEqual(ui.sent, [['/api/skip-next', { id: 7 }]])
  assert.deepEqual([...ui.pops.keys()], [7])
})

test('other open popup and draft survive replacement at the window limit', async () => {
  const ui = setup([7, 8, 9]); await ui.load(ready)
  const other = ui.openPop(8), draft = other.el.querySelector('textarea')
  draft.value = 'keep'
  ui.p.el.querySelector('textarea').focus()
  await key(ui)
  assert.deepEqual([...ui.pops.keys()], [8, 9]); assert.equal(draft.value, 'keep')
})

test('board Next still moves when a redraw replaced the focused cell, but not when focus went into a text field', async () => {
  let swap
  const ui = setup([7, 8], { freshBoard: () => { swap(); return true } })
  await ui.load(ready)
  const cell = () => { const el = ui.document.createElement('div'); ui.document.body.appendChild(el); return el }
  cell().focus(); swap = () => cell().focus()
  await ui.popNext()
  assert.equal(ui.pops.has(8), true, 'a redraw alone must not cancel Next')
  assert.deepEqual(ui.sent, [])
  const other = setup([7, 8], { freshBoard: () => { swap(); return true } })
  await other.load(ready)
  const start = other.document.createElement('div'); other.document.body.appendChild(start); start.focus()
  swap = () => { const t = other.document.createElement('textarea'); other.document.body.appendChild(t); t.focus() }
  const before = [...other.pops.keys()]
  await other.popNext()
  assert.deepEqual([...other.pops.keys()], before, 'typing elsewhere cancels Next')
  assert.deepEqual(other.sent, [])
})

test('input started during refresh cancels navigation; a second gesture cannot race it', async () => {
  const entered = deferred(), reply = deferred()
  const ui = setup([7, 8], { freshBoard: () => { entered.resolve(); return reply.promise } })
  await ui.load(ready)
  const moving = key(ui); await entered.promise; await key(ui)
  await ui.input('late draft'); reply.resolve(true); await moving
  assert.deepEqual(ui.sent, []); assert.deepEqual([...ui.pops.keys()], [7])
})
