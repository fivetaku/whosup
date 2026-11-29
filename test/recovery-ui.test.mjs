// 보드 화면의 재부팅 복구 띠(rbView·rebootHtml·rbTagHtml): 모드별 첫 화면, 원격 읽기 전용, 카운트다운, 진행·끝남, 짝 칸, omo 칸.
// 브라우저 없이 index.html 의 함수만 떼어 돌린다(기존 *-ui.test.mjs 방식).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { html } from '../test-support/settings-panel.mjs'
import { openDb } from '../src/db.mjs'
import { getSettings, setSettings } from '../src/settings.mjs'
import { settingsPanel } from '../test-support/settings-panel.mjs'

const slice = (first, next) => { const a = html.indexOf(first); assert.ok(a > 0, `화면에 ${first} 가 없다`); return html.slice(a, html.indexOf(next, a + first.length)) }
const src = [slice('/* 재부팅 복구. 서버', 'let rbDrawn = null'), slice('function rbTagHtml(', 'async function rbRun(')].join('\n')
function load(lang = 'ko') {
  const I18N = { ko: { codes: {} }, en: { codes: {} } }
  const T = { locale: 'ko-KR' }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
  const clip = (s, n) => String(s ?? '').slice(0, n)
  return new Function('I18N', 'lang', 'T', 'esc', 'clip', `${src}; return { rbView, rebootHtml, rbTagHtml, RBS, I18N }`)(I18N, lang, T, esc, clip)
}
const BOOT_AT = '2026-11-28T00:58:29.000Z'
const item = (id, over = {}) => ({ id, ref: `ovis/t${id}`, pane: `t${id}`, desk: 'core:', desk_label: 'herdr-core', label: `t${id}`, provider: 'claude', sid: `s${id}`, sid_source: 'pid', class: 'A', reason: null, reasons: [], dup_of: null,
  pre_status: 'idle', state: 'pending', result: null, fail: null, batch: null, kept: false, ...over })
const board = (items, over = {}) => ({ now: BOOT_AT, recovery: { mode: 'dry', boot_at: BOOT_AT, detected_at: BOOT_AT, phase: 'idle', items, ...over } })
const sample = () => [item(1), item(2), item(3, { class: 'B', reason: 'pre_error', reasons: ['pre_error'], pre_status: 'error' }), item(4, { class: 'C', reason: 'shell_before_boot', reasons: ['shell_before_boot'] })]

test('dry 첫 화면: 확정·확인 필요·원래 셸 수와 [모두 이어서 열기 · N] [고르기] [나중에]', () => {
  const { rbView, rebootHtml } = load()
  const x = rebootHtml(rbView(board(sample())))
  assert.match(x.html, /재부팅 전에 돌던 세션 3개가 꺼졌습니다/)
  assert.match(x.html, /바로 이어 열 수 있음 2/); assert.match(x.html, /확인 필요 1/); assert.match(x.html, /원래 셸이던 칸 1개는 그대로 둡니다/)
  assert.match(x.html, /data-rb-all>모두 이어서 열기 · 2</); assert.match(x.html, /data-rb-pick>고르기</); assert.match(x.html, /data-rb-dismiss>나중에</)
})

test('원격 읽기 전용: 띠는 숨기지 않고 부팅 시각·분류 수를 보이되 단추는 aria-disabled 로 끈다', () => {
  const { rbView, rebootHtml } = load()
  const x = rebootHtml(rbView(board(sample())), true)
  assert.match(x.html, /재부팅 감지/)
  assert.doesNotMatch(x.html, /data-rb-(all|pick|dismiss)/)
  assert.match(x.html, /aria-disabled="true"/)
  assert.match(x.html, /읽기 전용 화면/)
})

test('on 모드 카운트다운: "N초 뒤 확정된 M개를 이어서 엽니다" [지금 열기] [고르기] [취소]. 판정 9로 내려가면 카운트다운 대신 안내', () => {
  const { rbView, rebootHtml } = load()
  const auto = new Date(Date.now() + 20000).toISOString()
  const x = rebootHtml(rbView(board(sample(), { mode: 'on', phase: 'countdown', auto_at: auto })))
  assert.match(x.html, /(19|20)초 뒤 확정된 2개를 이어서 엽니다/)
  assert.match(x.html, /data-rb-now>지금 열기</); assert.match(x.html, /data-rb-pause>취소</)
  const d = rebootHtml(rbView(board(sample(), { mode: 'on', downgraded: true })))
  assert.match(d.html, /자동으로 열지 않습니다/)
})

test('진행 중: 진행 막대·셸 준비 대기(자동 재시도)·[남은 것 멈추기]. 끝남: 열림·실패 수, 홈 폴더 확인 응답 수, [실패 N개 다시]', () => {
  const { rbView, rebootHtml } = load()
  const run = rebootHtml(rbView(board([item(1, { state: 'ok', batch: 'b1' }), item(2, { state: 'waiting_shell', batch: 'b1' }), item(5, { state: 'queued', batch: 'b1' })], { phase: 'running', batch: { id: 'b1', total: 3 } })))
  assert.match(run.html, /이어서 여는 중 1 \/ 3/); assert.match(run.html, /셸 준비 대기\(자동 재시도\) 1/); assert.match(run.html, /data-rb-stop/); assert.match(run.html, /class="rbar"/)
  const done = rebootHtml(rbView(board([item(1, { state: 'ok', batch: 'b1' }), item(2, { state: 'failed', fail: 'port', batch: 'b1' })], { phase: 'done', trust_answered: 1, batch: { id: 'b1', total: 2, origin: 'countdown', started_at: BOOT_AT } })))
  assert.match(done.html, /1개 열림 · 1개 실패/); assert.match(done.html, /홈 폴더 확인에 응답함 1/); assert.match(done.html, /data-rb-retry>실패 1개 다시</)
  assert.match(done.html, /보드를 연 뒤 자동으로 열었습니다/)
  const intr = rebootHtml(rbView(board([item(1, { state: 'cancelled' })], { interrupted: true, phase: 'done' })))
  assert.match(intr.html, /중단됨 · 남은 1개 이어서 열기/)
})

test('짝 칸: 같은 대화의 짝이 열렸으면(양방향) 남은 일로 세지 않고, 카드 꼬리표도 붙이지 않는다', () => {
  const { rbView, rbTagHtml } = load()
  const v = rbView(board([item(1, { state: 'ok', sid: 'same' }), item(2, { class: 'B', reason: 'duplicate', reasons: ['duplicate'], dup_of: 1, sid: 'same' }), item(3, { class: 'B', reason: 'folder_guess', reasons: ['folder_guess'] })]))
  assert.deepEqual(v.pendB.map((x) => x.id), [3])
  assert.equal(rbTagHtml({ id: 2 }, v), '')
  assert.match(rbTagHtml({ id: 3 }, v), /확인 필요/)
  const v2 = rbView(board([item(1, { sid: 'same', state: 'pending', class: 'B', reasons: ['duplicate'], dup_of: 2 }), item(2, { sid: 'same', state: 'resuming' })], { phase: 'running' }))
  assert.equal(v2.twinUp(v2.byId.get(1)), true, '짝이 여는 중이면 이 칸은 막힌다')
})

test('모드 off 거나 남은 일이 없으면 띠를 그리지 않는다', () => {
  const { rbView } = load()
  assert.equal(rbView(board(sample(), { mode: 'off' })), null)
  assert.equal(rbView(board([item(4, { class: 'C' })])), null)
})

test('카드: omo·grok 칸은 provider 꼬리표와 "<provider> 이어서 열기"만(대화가 없으면 단추 없음 — 에이전트 시작으로 cct 를 넣지 않는다), 게이트가 꺼져 있으면 확인 뒤 manual 로 보낸다', () => {
  assert.match(html, /omoCell \? `<span class="tag">\$\{esc\(c\.provider\)\}<\/span>` : ''/)
  assert.match(html, /const omoCell = AGENT_PV\.includes\(c\.provider\)/)
  assert.match(html, /c\.caps\.includes\('resume'\) && \(!omoCell \|\| c\.resume\)/)
  assert.match(html, /c\.resume\?\.gated \? ` data-manual="1" data-pv="\$\{esc\(c\.resume\.provider \|\| ''\)\}"` : ''/)
  assert.match(html, /if \(rs\.dataset\.manual && !confirm\(rs\.dataset\.pv && rs\.dataset\.pv !== 'omo' && T\.gatedQ \? T\.gatedQ\(rs\.dataset\.pv\) : T\.omoGatedQ\)\) return/)
  const resumeLabelKey = new Function(`${slice('// 해석기가 있는 claude 밖 provider', '// 새 세션의 폴더 고르기')}; return resumeLabelKey`)()
  assert.equal(resumeLabelKey({ provider: 'omo', resume: { sid: 'x' } }, false), 'omoResume')
  assert.equal(resumeLabelKey({ provider: 'grok', resume: { sid: 'x' } }, false), 'grokResume')
  assert.equal(resumeLabelKey({ provider: 'claude', resume: null }, false), 'agentStart')
  const pvLabel = new Function(`${slice('// 해석기가 있는 claude 밖 provider', '// 빈 세션·닫힌 세션의 단추 이름')}; return pvLabel`)()
  assert.deepEqual(['claude', 'omo', 'grok', 'agy', 'codex', 'gemini', null].map(pvLabel), ['C', 'omo', 'grok', 'agy', 'codex', '—', '—'])
  for (const p of ['omo', 'grok', 'agy', 'codex']) assert.ok(html.includes(`${p}Resume: '${p} 이어서 열기'`), p)
})

test('오독 제거: 띠가 떠 있는 동안 복구 대기 칸은 보관 후보로 세지 않고, 조용 문구를 재부팅 안내로 바꾸며, 확인 필요 카드는 띠 안 그 줄로 보낸다', () => {
  assert.match(html, /const stale = cards\.filter\(\(c\) => c\.stale && !rbWait\(c\)\)\.length/)
  assert.match(html, /rbv && rbv\.phase !== 'done'(?: && can\(\))? \? esc\(RT\(\)\.quiet\)/)
  assert.match(html, /data-rb-focus="\$\{c\.id\}"/)
  assert.match(html, /html\.rb-on \.hero \.r\{display:none\}/, '오늘 추이 칸을 접는다')
})

test('ko·en 문구 키가 같다', () => {
  const { RBS } = load()
  const keys = (o) => Object.keys(o).sort()
  assert.deepEqual(keys(RBS.ko), keys(RBS.en))
  for (const k of ['why', 'fail', 'st', 'tag', 'result', 'src']) assert.deepEqual(keys(RBS.ko[k]), keys(RBS.en[k]), k)
})

test('설정: 재부팅 복구(끄기·띠만·자동)를 세션 탭에서 고르고 저장한다(자동은 확인을 받는다)', async () => {
  const db = openDb(':memory:')
  try {
    const ui = settingsPanel({ settings: getSettings(db) }, { onSave: (patch) => setSettings(db, patch) })
    ui.tab('session')
    assert.deepEqual(ui.controls('reboot_resume').map((b) => [b.value, b.selected]), [['off', false], ['dry', true], ['on', false]])
    globalThis.confirm = () => true
    await ui.pick('reboot_resume', 'on')
    await ui.save()
    assert.deepEqual(ui.posts, [{ path: '/api/settings', settings: { reboot_resume: 'on' } }])
    assert.equal(getSettings(db).reboot_resume, 'on')
  } finally { db.close(); delete globalThis.confirm }
})
