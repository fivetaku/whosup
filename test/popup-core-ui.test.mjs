import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { deferred, page, state, ask, copyOf } from '../test-support/popup-ui.mjs'

const KO = copyOf('ko')

for (const policy of [{}, { remote: true }, { readonly: true }]) {
  test(`앱 카드는 네이티브 열기 없이 보드 안에서 관찰한다: ${JSON.stringify(policy)}`, async () => {
    const ui = page('ko', false, policy, 'herdr-core')
    await ui.openCard(8)
    assert.equal(ui.pops.get(8)?.mode, 'mirror')
    await ui.load(state('idle', null))
    assert.equal(ui.p.el.querySelector('[data-pop-mode]'), null, '실시간 보기 단추는 없다 — 터미널 탭이 실제 터미널이다')
    assert.equal(ui.p.el.querySelector('.ctls').hidden, false, '설정 칩 자리는 앱 세션에도 있다')
    assert.equal(ui.p.el.querySelector('[data-pop-attach]').hidden, false, '첨부 단추는 앱 세션에도 보인다')
    await ui.click(ui.p.el.querySelector('[data-pop-tab="term"]'))
    assert.ok(ui.reads.some(r => r.url === '/api/term/screen?id=7'))
    assert.deepEqual(ui.sent, [])
  })
}

test('앱 세션 첨부는 이미지까지 경로를 글에 붙여 한 번에 보낸다(따로 붙여넣는 이미지는 없다)', async () => {
  const ui = page('ko', false, {}, 'herdr-core')
  await ui.load({ ...state('idle', null), can_submit: true })
  ui.p.atts = [{ name: 'shot.png', path: '/tmp/whosup-attach-1/2026-11-27/ab-shot.png' }, { name: 'log.txt', path: '/tmp/whosup-attach-1/2026-11-27/cd-log.txt' }]
  await ui.input('이거 봐줘')
  await ui.enter()
  assert.deepEqual(ui.sent.filter(([path]) => path === '/api/term/send').map(([, body]) => [body.text, body.images]),
    [['이거 봐줘\n/tmp/whosup-attach-1/2026-11-27/ab-shot.png\n/tmp/whosup-attach-1/2026-11-27/cd-log.txt', []]])
})

test('질문은 명시적으로 앱에서 열 때만 네이티브로 넘긴다', async () => {
  const ui = page('ko', false, {}, 'herdr-core')
  await ui.load(state('blocked', null))
  const ask = ui.p.el.querySelector('.popask')
  assert.equal(ask.querySelector('[data-pop-answer]'), null)
  assert.deepEqual(ui.sent, [])
  await ui.click(ask.querySelector('[data-pop-native]'))
  assert.deepEqual(ui.sent.map(([path, body]) => [path, body.id, body.web]), [['/api/open', 7, false]])
})

test('앱 세션의 일반 질문은 창 안 답 단추로 답한다(글을 치는 선택지는 단추로 내지 않는다)', async () => {
  const ui = page('ko', false, {}, 'herdr-core')
  const withInput = { ...ask, options: [...ask.options, { number: 3, label: 'Type something.', input: true }] }
  await ui.load(state('blocked', withInput))
  const box = ui.p.el.querySelector('.popask')
  assert.deepEqual(box.querySelectorAll('[data-pop-answer]').map((b) => b.dataset.popAnswer), ['1', '2'])
  await ui.click(box.querySelector('[data-pop-answer="2"]'))
  assert.deepEqual(ui.sent.map(([path, body]) => [path, body.choice, body.question_key, body.screen_gen]), [['/api/term/answer', 2, 'q1', 's1']])
})

test('터미널에서 답하기: 터미널 탭이 실제 터미널로 열리고 입력창은 감춘다', async () => {
  const ui = page('ko', false, {}, 'herdr-core', { xterm: true })
  await ui.load(state('blocked', null))
  await ui.click(ui.p.el.querySelector('.popask [data-pop-termanswer]')); await setImmediate()
  assert.equal(ui.p.tab, 'term'); assert.equal(ui.p.mode, 'xterm')
  assert.ok(ui.p.el.classList.contains('xt'))
  assert.ok(ui.reads.some((r) => r.url === '/api/term/stream?id=7'))
  assert.equal(ui.reads.some((r) => r.url === '/api/term/screen?id=7'), false)
})

test('앱 세션 창에 Claude 설정 칩(모델·Effort·권한 모드·울트라코드)이 보이고, 누르면 /api/term/control 로 간다', async () => {
  const ui = page('ko', false, {}, 'herdr-core')
  await ui.load({ ...state('idle', null), claude: true, can_submit: true, mode: 'auto', effort: 'high', modelLabel: 'Opus 5.5' })
  const kinds = ui.p.el.querySelectorAll('[data-ctl]').map((b) => b.dataset.ctl)
  assert.deepEqual(kinds, ['model', 'effort', 'mode', 'ultra'])
  await ui.click(ui.p.el.querySelector('[data-ctl="ultra"]'))
  assert.deepEqual(ui.sent.filter(([path]) => path === '/api/term/control').map(([, b]) => [b.kind, b.value]), [['ultracode', 'on']])
})

test('설정 칩은 공급자 이름이 아니라 상태의 기능 표시(agent_caps.control)로 보이고 감춰진다', async () => {
  const chipsFor = async (provider, control) => {
    const ui = page('ko', false, {}, 'herdr-core', { card: { provider } })
    const base = state('idle', null)   // claude:true 는 그대로 둔다 — 칩은 그 값이 아니라 기능 표시를 따른다
    await ui.load({ ...base, agent_caps: { ...base.agent_caps, control }, can_submit: true, mode: 'auto', effort: 'high', modelLabel: 'Opus 5.5' })
    return ui.p.el.querySelectorAll('[data-ctl]').map((b) => b.dataset.ctl)
  }
  assert.deepEqual(await chipsFor('omo', false), [], 'Claude 아닌 칸, 칩 표시 꺼짐: 칩 없음')
  assert.deepEqual(await chipsFor('claude', true), ['model', 'effort', 'mode', 'ultra'], 'Claude 칸, 칩 표시 켜짐: 칩 넷')
  assert.deepEqual(await chipsFor('claude', false), [], '이름이 claude 여도 표시가 꺼지면 감춘다')
  assert.deepEqual(await chipsFor('omo', true), ['model', 'effort', 'mode', 'ultra'], '이름이 omo 여도 표시가 켜지면 보인다')
})

test('설정 조작이 없는 세션(OMO·Codex)은 모델·추론 수준을 누를 수 없는 칩으로만 보이고, 눌러도 메뉴가 열리거나 무엇이 가지 않는다', async () => {
  for (const lang of ['ko', 'en']) {
    const T = copyOf(lang), ui = page(lang, false, {}, 'herdr-core', { card: { provider: 'codex' } })
    const base = state('idle', null)
    await ui.load({ ...base, claude: false, agent_caps: { ...base.agent_caps, ask: false, control: false }, can_submit: true, mode: 'auto', effort: 'xhigh', modelLabel: 'gpt-6.2-sol' })
    assert.deepEqual(ui.p.el.querySelectorAll('[data-ctl]'), [], lang)
    const chips = ui.p.el.querySelectorAll('.ctls [data-chip]')
    assert.deepEqual(chips.map((c) => [c.tag, c.dataset.chip, c.textContent, c.getAttribute('title'), c.getAttribute('aria-label')]),
      [['span', 'model', 'gpt-6.2-sol', T.ctlReadOnly, `${T.cModel}: gpt-6.2-sol`], ['span', 'effort', 'Xhigh', T.ctlReadOnly, `${T.cEffort}: Xhigh`]], lang)
    for (const c of chips) await ui.click(c)
    assert.equal(ui.p.el.querySelector('.menu'), null, `${lang}: no menu`)
    assert.deepEqual(ui.sent, [], `${lang}: nothing sent`)
    // 읽은 값이 없으면 칩도 없다(대화를 확정하지 못한 Codex 칸)
    await ui.load({ ...base, claude: false, agent_caps: { ...base.agent_caps, control: false }, can_submit: true, effort: null, modelLabel: null })
    assert.deepEqual(ui.p.el.querySelectorAll('.ctls [data-chip]'), [], lang)
  }
})

test('설정을 바꾸는 동안 창이 막힘 안내로 바뀌지 않고 칩이 남으며, 끝나면 돌려받은 상태를 바로 보여 준다', async () => {
  const ui = page('ko', false, {}, 'herdr-core')
  const before = { ...state('idle', null), claude: true, can_submit: true, mode: 'auto', effort: 'high', modelLabel: 'Opus 5.5', ultracode: false }
  await ui.load(before)
  const reply = deferred(); ui.replies.push(reply.promise)
  const clicking = ui.click(ui.p.el.querySelector('[data-ctl="ultra"]'))
  await setImmediate()
  assert.equal(ui.p.el.querySelector('.popask').hidden, true, '바꾸는 중에 막힘 안내를 띄우지 않는다')
  assert.deepEqual(ui.p.el.querySelectorAll('[data-ctl]').map((b) => b.dataset.ctl), ['model', 'effort', 'mode', 'ultra'], '칩이 사라지지 않는다')
  reply.resolve({ ok: true, data: { ok: true, ultracode: true, state: { ...before, ultracode: true } } })
  await clicking
  assert.ok(ui.p.el.querySelector('[data-ctl="ultra"]').classList.contains('on'), '다음 상태 읽기를 기다리지 않고 켜짐으로 보인다')
  assert.deepEqual(ui.toasts.filter((t) => [KO.guard, KO.ctlFail].includes(t)), [])
})

test('좁은 창의 설정 시트(모델 칩)에 "보내면 닫기"가 한 줄로 있다 — 누르면 켜짐·꺼짐이 바뀌고 저장된다(칩이 없는 세션은 입력줄 체크 그대로)', async () => {
  const ui = page('ko', false)
  await ui.load({ ...state('idle', null), claude: true, can_submit: true, mode: 'auto', effort: 'high', modelLabel: 'Opus 5.5' })
  const open = ui.p.el.querySelector('.ctls').appendChild(Object.assign(new (ui.p.el.constructor)('button'), { dataset: { ctlOpen: 'all' } }))
  await ui.click(open)
  const row = ui.p.el.querySelector('[data-pop-cos-row]')
  assert.ok(row, '시트에 보내면 닫기 줄')
  // 보내면 닫기는 이 브라우저의 설정이다: '이 세션에만 적용' 머리줄이 아니라 브라우저 설정 머리줄 아래에 둔다
  const items = row.parent.children, heads = items.slice(0, items.indexOf(row)).filter((x) => x.classList.contains('mh'))
  assert.equal(heads.at(-1)?.textContent, KO.cBrowser)
  assert.equal(row.querySelector('.vv').textContent, KO.off)
  await ui.click(row)
  assert.equal(ui.storage.get('whosup-popup-close-on-send'), 'on')
  assert.equal(row.querySelector('.vv').textContent, KO.on); assert.ok(row.querySelector('.vv').classList.contains('on'))
  await ui.click(row)
  assert.equal(ui.storage.get('whosup-popup-close-on-send'), 'off')
  assert.equal(row.querySelector('.vv').textContent, KO.off)
})
