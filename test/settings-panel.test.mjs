// I-11 설정은 서버 키 표에서 파생되고, 라벨이 빠진 키는 테스트가 잡는다. 값의 출처도 거짓 없이.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { html, i18n as I18N, settingsPanel } from '../test-support/settings-panel.mjs'
import { openDb } from '../src/db.mjs'
import { SETTINGS, setSettings, settingSources } from '../src/settings.mjs'

test('모든 숫자 설정 키에 ko·en 라벨이 있다', () => {
  for (const lang of ['ko', 'en']) for (const k of Object.keys(SETTINGS)) assert.ok(I18N[lang].setItems[k], `${lang}.setItems.${k} 없음`)
})

const URL = 'http://127.0.0.1:7317/?pane={pane}'
const fixture = () => ({
  settings: { click_target: 'terminal', core_target: 'app', core_app: '', front_app: 'Ghostty', agent_cmd: 'claude', seen_snooze_min: 30, os_notify: 0 },
  ranges: { seen_snooze_min: { min: 1, max: 1440, def: 30 }, gone_misses: { min: 1, max: 20, def: 3 }, os_notify: { min: 0, max: 1, def: 0 } },
  origins: { front_app: { source: 'auto', reason: 'installed' }, agent_cmd: { source: 'default' } },
  autoconf: { summary: { os: 'darwin', desktop: true, herdr: { sessions: ['main'] }, herdr_app: { installed: false }, ovis_app: { installed: true, running: false },
    ovis: [{ confirmed: true, session: 'main', url: URL }], options: { terminal_apps: [{ name: 'Ghostty', showing: false, opens_new: true }], agents: ['codex'] } }, client_defaults: { 'whosup-open-url:main': URL } },
})

test('엔진·탭·출처는 감지한 값으로 렌더링되고 입력한 초안만 저장된다', async () => {
  const ui = settingsPanel(fixture())
  assert.deepEqual([...ui.html.matchAll(/data-settings-tab="([^"]+)"/g)].map((m) => m[1]), ['connect', 'session', 'alerts', 'advanced'])
  assert.deepEqual(ui.controls('click_target').map((b) => b.value), ['terminal', 'web'])
  assert.equal(ui.controls('core_app').find((b) => b.value === 'herdr').disabled, true)
  await ui.pick('core_app', 'herdr'); assert.equal(ui.draft.values.core_app, '')
  assert.equal(ui.controls('core_app').find((b) => b.value === 'ovis').disabled, false, 'installed even when stopped')
  assert.equal(ui.controls('front_app').find((b) => b.value === 'iTerm').disabled, true)
  assert.match(ui.html, /data-origin="front_app"/)
  await ui.pick('click_target', 'web'); assert.ok(ui.controls('front_app').length)
  await ui.pick('core_app', 'ovis'); await ui.pick('core_target', 'terminal'); assert.deepEqual(ui.controls('core_app'), [])
  await ui.pick('core_target', 'app'); assert.equal(ui.controls('core_app').find((b) => b.selected).value, 'ovis')
  ui.tab('session'); assert.deepEqual(ui.controls('agent_cmd').map((b) => b.value), ['codex', 'custom'])
  assert.doesNotMatch(ui.html, /data-origin="agent_cmd"/)
  await ui.pick('agent_cmd', 'custom'); ui.type('agent_cmd', 'cct')
  ui.tab('advanced'); assert.match(ui.html, /id="set-seen_snooze_min"/); assert.doesNotMatch(ui.html, /id="set-gone_misses"|data-panel-pick="win_shell"/)
  ui.type('seen_snooze_min', '12'); ui.url('open_url:main', 'https://test.example/{pane}')
  ui.tab('session'); assert.match(ui.html, /data-panel-input="agent_cmd" value="cct"/)
  await ui.save(); assert.deepEqual(ui.posts, [{ path: '/api/settings', settings: { agent_cmd: 'cct', click_target: 'web', core_app: 'ovis', seen_snooze_min: 12, 'open_url:main': 'https://test.example/{pane}' } }])
})

test('윈도우의 창과 셸은 다른 설정이다. 미설치 셸·Ovis는 고를 수 없다', async () => {
  const data = fixture(), s = data.autoconf.summary
  s.os = 'win32'; s.ovis = []; s.options.terminal_apps = [{ name: 'default', opens_new: true }]; s.options.win_shells = ['powershell']
  const ui = settingsPanel(data)
  assert.deepEqual(ui.controls('front_app').map((b) => b.value), ['Windows Terminal', 'default', '', 'off', 'custom'])
  assert.ok(ui.controls('front_app')[0].disabled); await ui.pick('front_app', 'default'); await ui.pick('click_target', 'web')
  assert.equal(ui.draft.values.click_target, 'terminal'); ui.tab('advanced')
  assert.equal(ui.controls('win_shell').find((b) => b.value === 'pwsh').disabled, true); await ui.pick('win_shell', 'powershell')
  await ui.save(); assert.deepEqual(ui.posts[0].settings, { front_app: 'default', win_shell: 'powershell' })
})

test('공유 URL 초기화는 감지 주소로 돌아간다. 잘못된 주소와 코어 전용 주소는 herdr 웹을 켜지 못한다', async () => {
  const data = fixture(); data.settings['open_url:main'] = 'https://old.test/{pane}'
  const ui = settingsPanel(data); await ui.pick('click_target', 'web'); ui.tab('advanced')
  ui.url('open_url:main', 'not a URL'); await ui.save(); assert.equal(ui.posts.length, 0); assert.ok(ui.error.textContent)
  ui.url('open_url:main', ''); await ui.save(); assert.deepEqual(ui.posts[0].settings, { click_target: 'web', 'open_url:main': null })
  const onlyCore = fixture(); onlyCore.autoconf.summary.ovis = [{ confirmed: true }]; onlyCore.autoconf.client_defaults = { 'whosup-open-url:core:spA': URL }
  const u = settingsPanel(onlyCore); assert.equal(u.controls('click_target').find((b) => b.value === 'web').disabled, true)
  await u.pick('click_target', 'web'); await u.save(); assert.deepEqual(u.posts[0].settings, {})
})

test('브라우저 전용 값은 서버 거절 시 그대로이고, 성공한 뒤에만 저장된다', async () => {
  let ok = false
  const ui = settingsPanel(fixture(), { saved: { 'whosup-open-url-on': 'off', 'whosup-raise': 'on' }, onSave: () => ({ ok, errors: ['rejected'] }) })
  await ui.pick('click_target', 'web'); ui.tab('advanced'); ui.url('open_url', 'https://local.test/{pane}'); await ui.save()
  assert.deepEqual(ui.posts[0].settings, {}); assert.equal(ui.error.textContent, 'rejected'); assert.equal(ui.local['whosup-open-url'], undefined); assert.equal(ui.local['whosup-open-url-on'], 'off')
  ok = true; await ui.save(); assert.equal(ui.local['whosup-open-url'], 'https://local.test/{pane}'); assert.equal(ui.local['whosup-raise'], 'off')
})

test('브라우저 웹을 해제하면 공유 터미널을 바꾸지 않고 로컬 주소도 더 이상 클릭에 쓰지 않는다', async () => {
  const saved = { 'whosup-open-url-on': 'on', 'whosup-raise': 'off', 'whosup-open-url:main': 'https://local.test/{pane}' }
  const ui = settingsPanel(fixture(), { saved })
  const target = () => ui.controls('click_target').find((b) => b.selected).value
  assert.equal(target(), 'web')
  ui.tab('advanced'); ui.scope(false); ui.tab('connect'); assert.equal(target(), 'terminal')
  ui.tab('advanced'); ui.scope(true); ui.tab('connect'); assert.equal(target(), 'web')
  ui.tab('advanced'); ui.scope(false); await ui.save()
  assert.deepEqual(ui.posts[0].settings, {})
  assert.equal(ui.local['whosup-open-url-on'], undefined); assert.equal(ui.local['whosup-raise'], undefined)
  assert.equal(ui.effective('whosup-open-url:main'), URL)
  const reopened = settingsPanel(fixture(), { saved: ui.local }); reopened.tab('advanced')
  assert.equal(reopened.draft.localOnly, false); reopened.scope(true)
  assert.equal(reopened.draft.urls.local['open_url:main'], saved['whosup-open-url:main'])
})

test('범위를 몇 번 바꾸어도 명시한 공유 모드·주소와 브라우저 주소만 각 저장소로 보낸다', async () => {
  const data = fixture(), ui = settingsPanel(data, { saved: { 'whosup-open-url-on': 'off', 'whosup-raise': 'on' } })
  ui.tab('advanced'); ui.url('open_url', 'https://mine.test/{pane}'); ui.scope(false)
  ui.url('open_url:main', 'https://shared.test/{pane}'); ui.tab('connect')
  await ui.pick('click_target', 'web'); ui.tab('advanced'); ui.scope(true); ui.tab('connect')
  assert.equal(ui.controls('click_target').find((b) => b.selected).value, 'terminal')
  await ui.save()
  assert.deepEqual(ui.posts[0].settings, { click_target: 'web', 'open_url:main': 'https://shared.test/{pane}' })
  assert.equal(ui.local['whosup-open-url'], 'https://mine.test/{pane}'); assert.equal(ui.local['whosup-open-url-on'], 'off')
  assert.equal(ui.local['whosup-open-url:main'], undefined)
})

test('윈도우 Ovis 후보를 임의로 묶지 않는다. 수동 연결은 한 실행 중인 데스크의 주소만 쓴다', async () => {
  const data = fixture(), s = data.autoconf.summary
  s.os = 'win32'; s.herdr.sessions = ['main', 'side']; s.ovis = [
    { port: 7317, confirmed: false, session: null, manual_url: URL, boot_id: 'signed-bridge' },
    { port: 7318, confirmed: false, session: null },
  ]
  data.autoconf.client_defaults = {}
  const ui = settingsPanel(data, { desks: [['core:x', 'Core'], ['stopped', 'Stopped']] })
  const web = () => ui.controls('click_target').find((b) => b.value === 'web')
  assert.deepEqual([...ui.html.matchAll(/data-ovis-port="([^"]+)"/g)].map((x) => x[1]), ['7317'])
  assert.deepEqual([...ui.html.matchAll(/<option value="([^"]*)"/g)].map((x) => x[1]), ['', 'main', 'side'])
  assert.equal(web().disabled, true)
  for (const [port, desk] of [[7318, 'main'], [7317, 'core:x'], [7317, 'stopped']]) ui.associate(port, desk)
  assert.equal(web().disabled, true); assert.equal(ui.draft.urls.shared.open_url, '')
  ui.associate(7317, 'main'); ui.associate(7317, 'side'); assert.equal(web().disabled, false)
  assert.equal(ui.draft.urls.shared['open_url:main'], '')
  await ui.pick('click_target', 'web'); await ui.save()
  assert.deepEqual(ui.posts[0].settings, { 'open_url:side': URL, click_target: 'web' })
  const local = settingsPanel(data); local.tab('advanced'); local.scope(true); local.tab('connect')
  local.associate(7317, 'main'); await local.pick('click_target', 'web'); await local.save()
  assert.deepEqual(local.posts[0].settings, {}); assert.equal(local.local['whosup-open-url:main'], URL)
  assert.equal(local.local['whosup-open-url-on'], 'on')
})

// R-20: 알림을 지원하지 않는 화면(휴대폰 브라우저·http 테일넷 주소)은 켬을 막고 까닭을 적는다 — 말없이 꺼짐으로 돌아가지 않는다.
test('브라우저 알림을 쓸 수 없는 화면: 켬 단추를 막고 까닭을 적으며, 종 단추로 켜도 까닭을 알린다', async () => {
  const ui = settingsPanel(fixture(), { lang: 'ko' }); ui.tab('alerts')
  assert.equal(ui.controls('browser_notify').find((b) => b.value === 'on').disabled, true)
  assert.ok(I18N.ko.nUnsupported && ui.html.includes(I18N.ko.nUnsupported), 'reason shown')
  // 막힌 켬 단추에 '찾지 못함'(앱이 없을 때의 표시)을 붙이지 않는다 — 까닭은 위 안내가 말한다
  assert.doesNotMatch(ui.html, new RegExp(`data-panel-pick="browser_notify" data-value="on"[^>]*>[^<]*<small>${I18N.ko.panel.missing}</small>`))
  const start = html.indexOf('async function setNotify('), fn = html.slice(start, html.indexOf('\n}\n', start) + 2)
  const notifyCan = html.match(/^function notifyCan\(\).*$/m)?.[0] ?? ''
  for (const window of [{}, { Notification: class {}, isSecureContext: false }]) {
    const toasts = [], store = {}
    const setNotify = new Function('window', 'T', 'toast', 'localStorage', 'applyChrome', `${notifyCan}\n${fn}\nreturn setNotify`)(window, I18N.ko, (s, bad) => toasts.push([s, bad]), { setItem: (k, v) => { store[k] = v } }, () => {})
    await setNotify('on')
    assert.deepEqual(toasts, [[I18N.ko.nUnsupported, true]])
    assert.notEqual(store['whosup-notify'], 'on')
  }
})

test('settingSources: 저장값·환경변수·기본값 출처를 구분한다', () => {
  const db = openDb(':memory:')
  process.env.WHOSUP_RENOTIFY_MIN = '20'
  try {
    setSettings(db, { seen_snooze_min: 10 })
    const src = settingSources(db)
    assert.equal(src.seen_snooze_min, 'saved')
    assert.equal(src.renotify_min, 'env')
    assert.equal(src.renotify_max, 'default')
  } finally { delete process.env.WHOSUP_RENOTIFY_MIN }
})
