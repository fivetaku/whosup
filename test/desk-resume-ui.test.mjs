// 보드 화면: 설정 "데스크를 켤 때 대화 이어 열기"(desk_resume)와, ask일 때 켜기를 누르면 이번 한 번 묻는 것.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { html, i18n, settingsPanel } from '../test-support/settings-panel.mjs'
import { openDb } from '../src/db.mjs'
import { getSettings, setSettings } from '../src/settings.mjs'
const fnSrc = () => {
  const at = html.indexOf('function deskStartBody(')
  assert.ok(at > 0, '화면에 deskStartBody가 없다')
  return html.slice(at, html.indexOf('\n}', at) + 2)
}

test('켜기 요청: 설정이 ask면 물어서 resume을 싣고(확인=이어서, 취소=새로), on·off면 묻지 않고 서버 설정에 맡긴다', () => {
  const deskStartBody = new Function(`${fnSrc()}; return deskStartBody`)()
  let asked = 0
  const yes = () => { asked++; return true }, no = () => { asked++; return false }
  assert.deepEqual(deskStartBody('side', 'ask', yes), { session: 'side', on: true, resume: true })
  assert.deepEqual(deskStartBody('side', 'ask', no), { session: 'side', on: true, resume: false })
  assert.equal(asked, 2)
  assert.deepEqual(deskStartBody('side', 'on', yes), { session: 'side', on: true })
  assert.deepEqual(deskStartBody('side', 'off', yes), { session: 'side', on: true })
  assert.equal(asked, 2, 'on·off에서는 묻지 않는다')
})

test('켜기 버튼이 deskStartBody로 요청을 만든다', () => {
  assert.match(html, /const body = deskStartBody\(desk, board\?\.settings\?\.desk_resume, \(\) => confirm\(T\.deskResumeQ\(label\)\)\)/)
  assert.match(html, /post\('\/api\/desk', body\)/)
})

test('세 재개 프리셋은 새 세션 탭에서 고를 수 있고 저장 후에도 선택이 남는다', async () => {
  const db = openDb(':memory:')
  try {
    for (const [initial, value] of [['off', 'on'], ['on', 'ask'], ['ask', 'off']]) {
      setSettings(db, { desk_resume: initial })
      const data = () => ({ settings: getSettings(db) })
      const ui = settingsPanel(data(), { onSave: (patch) => setSettings(db, patch) })
      ui.tab('session')
      assert.deepEqual(ui.controls('desk_resume').map((b) => [b.value, b.disabled]), [['on', false], ['ask', false], ['off', false]])
      await ui.pick('desk_resume', value)
      ui.tab('connect'); ui.tab('session')
      assert.equal(ui.controls('desk_resume').find((b) => b.selected).value, value)
      await ui.save()
      assert.deepEqual(ui.posts, [{ path: '/api/settings', settings: { desk_resume: value } }])
      const reopened = settingsPanel(data()); reopened.tab('session')
      assert.equal(reopened.controls('desk_resume').find((b) => b.selected).value, value)
    }
  } finally { db.close() }
  for (const lang of ['ko', 'en']) {
    for (const k of ['deskResumeLabel', 'deskResumeHint', 'deskResumeOn', 'deskResumeAsk', 'deskResumeOff']) assert.equal(typeof i18n[lang][k], 'string', `${lang}.${k}`)
    assert.equal(typeof i18n[lang].deskResumeQ, 'function', `${lang}.deskResumeQ`)
  }
})
