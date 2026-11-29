import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { html } from '../test-support/settings-panel.mjs'
import { openDb } from '../src/db.mjs'
import { setAutoValues } from '../src/settings.mjs'
import { createBoardServer } from '../src/board/server.mjs'

// Run the browser's refresh and click plan against a real board server. Only presentation and storage are substituted.
function openBoard(fetch) {
  const part = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + a.length))
  const localStorage = {}
  Object.defineProperty(localStorage, 'getItem', { value: (k) => localStorage[k] ?? null })
  return new Function('fetch', 'localStorage', `
    ${part('/*weburl*/', '/*/weburl*/')}
    ${part('let srvDefaults = {}', '// 판에 있는 데스크:')}
    const q = new URLSearchParams(), busy = false, acLoaded = true, applyPendingOff = (b) => b
    const document = { visibilityState: 'hidden', querySelector: () => null, body: { classList: { remove() {} } } }
    const plan = () => clickPlan({ runtime: 'herdr', desk: 'main', ref: 'main/p7', caps: ['web'] })
    const rendered = [], render = (b) => rendered.push({ mode: b.settings.click_target, url: plan().url })
    let lastClickTarget = null, acView = null
    ${part('async function reloadClientDefaults()', 'function envSummaryHtml(')}
    ${part('let refreshing = null', 'const post = async')}
    return { refresh, plan, rendered, reloadClientDefaults }
  `)(fetch, localStorage)
}

test('공유 URL만 바꿔도 열린 보드는 다음 렌더 전에 교체하며 늦은 이전 응답으로 되돌아가지 않는다', { timeout: 10000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'whosup-settings-sync-')), db = openDb(':memory:')
  const first = 'https://first.example/{pane}', next = 'https://next.example/session/{pane}'
  setAutoValues({ values: { 'open_url:main': first }, summary: { herdr: { sessions: ['main'] }, ovis: [{ confirmed: true, session: 'main', port: 7317, url: first }] } })
  const server = createBoardServer(db, { heartbeatPath: join(dir, 'heartbeat') })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(async () => { await new Promise((ok) => server.close(ok)); db.close(); setAutoValues(null); rmSync(dir, { recursive: true, force: true }) })
  const addr = `http://127.0.0.1:${server.address().port}`
  const save = async (settings) => assert.equal((await fetch(`${addr}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ settings }) })).status, 200)
  await save({ click_target: 'web' })
  const held = Promise.withResolvers(), release = Promise.withResolvers()
  const boardB = openBoard(async (path, init) => {
    const response = await fetch(addr + path, init)
    if (path === '/api/autoconf') { const body = await response.json(); held.resolve(); await release.promise; return Response.json(body) }
    return response
  })
  await boardB.refresh()
  assert.deepEqual(boardB.rendered.at(-1), { mode: 'web', url: 'https://first.example/p7' })
  const stale = boardB.reloadClientDefaults()
  await held.promise
  // B is already subscribed when A saves. Receiving that event drives the same refresh as the normal poll.
  const events = await fetch(`${addr}/api/events`, { signal: AbortSignal.timeout(4000) })
  const updated = (async () => {
    let buffer = ''
    for await (const bytes of events.body) {
      buffer += new TextDecoder().decode(bytes)
      if (/(?:^|\n)data: [^\n]+\n\n/.test(buffer)) { await boardB.refresh(); return }
    }
    assert.fail('settings change did not notify the open board')
  })()
  await save({ 'open_url:main': next })
  await updated
  assert.deepEqual(boardB.rendered.at(-1), { mode: 'web', url: 'https://next.example/session/p7' })
  release.resolve(); await stale
  assert.equal(boardB.plan().url, 'https://next.example/session/p7')
  await save({ 'open_url:main': null }); await boardB.refresh()
  assert.equal(boardB.plan().url, 'https://first.example/p7')
})
