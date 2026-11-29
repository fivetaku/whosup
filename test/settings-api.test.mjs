import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBoardServer } from '../src/board/server.mjs'
import { openDb, setMeta } from '../src/db.mjs'
import { _setPlatform } from '../src/platform.mjs'
import { getSettings, savedOpenUrls, setAutoValues, setSettings, settingOrigins } from '../src/settings.mjs'

const side = 'https://side.example/?pane={pane}'
const main = 'https://main.example/{session}/{pane}'
const detected = (values = {}) => setAutoValues({ summary: { ovis: [{ confirmed: true, session: 'main' }] }, values })

test('웹 설정 API: 감지와 주소 둘 다 필요하고 실패한 패치는 어느 값도 저장하지 않는다', async (t) => {
  _setPlatform('linux')
  const db = openDb(':memory:')
  const srv = createBoardServer(db)
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok))
  t.after(async () => { await new Promise((ok) => srv.close(ok)); db.close(); setAutoValues(null); _setPlatform(null) })
  const api = `http://127.0.0.1:${srv.address().port}/api/settings`
  const post = (settings) => fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ settings }) })
  const get = async () => (await fetch(api)).json()
  const initial = (await get()).settings
  assert.deepEqual((await get()).ranges.click_target.choices, ['terminal', 'web'])
  const reject = async (patch) => {
    assert.equal((await post(patch)).status, 400)
    assert.deepEqual((await get()).settings, initial)
  }
  await reject({ click_target: 'both', core_target: 'terminal' })
  await reject({ click_target: 'web', 'open_url:side': side })
  detected()
  await reject({ click_target: 'web', 'open_url:core:space': side })
  for (const url of ['javascript:alert({pane})', 'http://host:bad/{pane}', 'https://host/']) {
    await reject({ 'open_url:side': side, 'open_url:main': url, core_app: 'ovis' })
  }
  await reject({ win_shell: 'cmd', core_app: 'ovis' })
  await reject({ core_app: 'other', win_shell: 'pwsh' })
  for (const key of ['gone_misses', 'stale_collect_sec', 'unreachable_ttl_h']) {
    assert.ok(!(key in (await get()).ranges))
    await reject({ [key]: 10, core_app: 'herdr' })
    setMeta(db, `setting.${key}`, 10)
    assert.equal((await get()).settings[key], 10)
    assert.equal((await post({ [key]: null })).status, 200)
    assert.equal((await get()).settings[key], initial[key])
  }
  const patch = { click_target: 'web', core_app: 'ovis', win_shell: 'pwsh', 'open_url:main': main, 'open_url:side': side }
  assert.equal((await post(patch)).status, 200)
  const view = await get()
  for (const [k, v] of Object.entries(patch)) assert.equal(view.settings[k], v)
  assert.equal(view.autoconf.client_defaults['whosup-open-url:side'], side)
  assert.equal(view.autoconf.client_defaults['whosup-open-url:main'], main)
  assert.equal((await post({ 'open_url:side': null })).status, 200)
  assert.equal((await post({ 'open_url:main': null, core_app: 'herdr' })).status, 400)
  assert.equal((await get()).settings.core_app, 'ovis')
  // 다른 항목 저장은 늦게 꺼진 Ovis 때문에 막히지 않는다.
  setAutoValues(null)
  assert.equal((await post({ win_shell: 'powershell' })).status, 200)
  detected({ 'open_url:main': side })
  assert.equal((await post({ 'open_url:main': null })).status, 200)
  assert.equal((await get()).autoconf.client_defaults['whosup-open-url:main'], side)
  assert.equal((await post({ open_url: main, win_shell: 'auto', core_app: null })).status, 200)
  assert.equal((await get()).autoconf.client_defaults['whosup-open-url'], main)
})

test('기존 DB와 환경의 both는 같은 우선순위로 terminal이 되고 앱·셸·주소는 재시작 뒤에도 남는다', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'whosup-settings-'))
  const file = join(dir, 'db')
  let db = openDb(file)
  const env = process.env.WHOSUP_CLICK_TARGET
  t.after(() => { db.close(); rmSync(dir, { force: true, recursive: true }); if (env === undefined) delete process.env.WHOSUP_CLICK_TARGET; else process.env.WHOSUP_CLICK_TARGET = env })
  process.env.WHOSUP_CLICK_TARGET = 'both'
  assert.equal(getSettings(db).click_target, 'terminal')
  assert.equal(settingOrigins(db).click_target.source, 'env')
  process.env.WHOSUP_CLICK_TARGET = 'web'
  setMeta(db, 'setting.click_target', 'both')
  assert.equal(getSettings(db).click_target, 'terminal')
  assert.equal(settingOrigins(db).click_target.source, 'panel')
  assert.equal(setSettings(db, { core_app: 'herdr', win_shell: 'powershell', 'open_url:core:test@space': main }).ok, true)
  db.close(); db = openDb(file)
  assert.equal(getSettings(db).core_app, 'herdr'); assert.equal(getSettings(db).win_shell, 'powershell')
  assert.deepEqual(savedOpenUrls(db), { 'open_url:core:test@space': main })
  db.exec("CREATE TRIGGER refuse_shell BEFORE UPDATE ON meta WHEN NEW.key = 'setting.win_shell' BEGIN SELECT RAISE(ABORT, 'failed write'); END")
  assert.throws(() => setSettings(db, { core_app: 'ovis', win_shell: 'auto' }), /failed write/)
  assert.equal(getSettings(db).core_app, 'herdr')
  assert.equal(setSettings(db, { core_app: '', win_shell: null }).ok, true)
  assert.equal(getSettings(db).core_app, ''); assert.equal(getSettings(db).win_shell, 'auto')
})
