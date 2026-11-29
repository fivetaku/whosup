// 세션을 누르면 열 웹 주소(웹 터미널) — 화면(index.html)의 /*weburl*/ 덩어리를 그대로 읽어 시험한다.
// 이 기능에는 시험이 하나도 없었다. 주소 만들기·데스크별 주소 고르기·누름 방식 판정·읽기 전용 동작을 여기서 고정한다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
// 덩어리는 표식 한 쌍 사이의 글이다. 표식이 하나씩이고 순서가 맞아야 화면이 쓰는 그 코드를 시험하는 것이다.
const block = (name) => {
  const [a, b] = [`/*${name}*/`, `/*/${name}*/`]
  assert.equal(html.split(a).length, 2, `${a} 하나`); assert.equal(html.split(b).length, 2, `${b} 하나`)
  assert.ok(html.indexOf(a) < html.indexOf(b))
  return html.slice(html.indexOf(a), html.indexOf(b))
}
const chunk = block('weburl')
const { validOpenUrl, openUrlTemplateFor, buildOpenUrl, openUrlOf, clickModeOf, clickPlanOf } =
  new Function(`${chunk}; return { validOpenUrl, openUrlTemplateFor, buildOpenUrl, openUrlOf, clickModeOf, clickPlanOf }`)()
// 탭 열기: 화면의 openTab을 가짜 창으로 돌린다
const tabs = (window) => new Function('window', `${block('webtab')}; return { openTab, openedTabs }`)(window)
const store = (o) => (k) => (k in o ? o[k] : null)
const WEB = ['focus', 'close', 'resume', 'new', 'toggle', 'web']
const herdrCard = (desk, pane) => ({ runtime: 'herdr', ref: `${desk}/${pane}`, desk, desk_label: desk, pane, caps: WEB })
const coreCard = (space, label, t) => ({ runtime: 'herdr-core', ref: `default/${t}`, desk: `core:${space}`, desk_label: label, pane: t, caps: WEB })
const OVIS = 'http://127.0.0.1:7317/?pane={pane}'

test('주소 꼴: http(s)로 시작하고 {pane}이 들어가야 한다', () => {
  assert.equal(validOpenUrl(OVIS), true)
  assert.equal(validOpenUrl('https://term.example.com/{session}/{pane}'), true)
  for (const bad of ['', null, undefined, 'http://127.0.0.1:7317/', 'ftp://x/{pane}', 'javascript:alert(1)//{pane}', 'http://a b/{pane}']) assert.equal(validOpenUrl(bad), false, String(bad))
  // 꼴은 맞아 보여도 주소로 읽히지 않는 것(포트에 글자, 호스트 없음, 깨진 호스트)
  for (const bad of ['http://127.0.0.1:731x/?pane={pane}', 'http:///?pane={pane}', 'http://[bad]/{pane}']) assert.equal(validOpenUrl(bad), false, bad)
  assert.equal(validOpenUrl('http://{session}.term.example.com/{pane}'), true)
  assert.equal(buildOpenUrl(herdrCard('a b', 'w1:p3'), 'http://{session}.term.example.com/{pane}'), '')   // 자리를 채운 결과가 주소가 아니면 열지 않는다
})

test('주소 만들기: {pane}·{session}을 채우고 herdr pane id의 특수 문자를 인코딩한다', () => {
  assert.equal(buildOpenUrl(herdrCard('alpha', 'w1:p3'), OVIS), 'http://127.0.0.1:7317/?pane=w1%3Ap3')
  assert.equal(buildOpenUrl(herdrCard('beta', 'w2:p1'), 'https://t.example.com/{session}?pane={pane}&s={session}'), 'https://t.example.com/beta?pane=w2%3Ap1&s=beta')
  // herdr pane id에 '/'가 들어 있어도 전체가 herdr pane id다
  assert.equal(buildOpenUrl(herdrCard('alpha', 'w1/p3'), OVIS), 'http://127.0.0.1:7317/?pane=w1%2Fp3')
  // Herdr 앱 세션: {session}은 공간 이름, {pane}은 터미널 주소
  assert.equal(buildOpenUrl(coreCard('spA', 'my project', 't4'), 'http://h/{session}/{pane}'), 'http://h/my%20project/t4')
  // 주소로 열 수 없는 세션(caps에 web 없음)·틀린 주소·세션 없음 → ''
  assert.equal(buildOpenUrl({ ...herdrCard('alpha', 'w1:p3'), caps: ['focus'] }, OVIS), '')
  assert.equal(buildOpenUrl(herdrCard('alpha', 'w1:p3'), 'http://127.0.0.1:7317/'), '')
  assert.equal(buildOpenUrl(null, OVIS), '')
})

test('데스크별 주소: herdr 데스크는 자기 주소가 먼저, 없으면 기본 주소 (데스크마다 웹 터미널 포트가 다른 경우)', () => {
  const get = store({ 'whosup-open-url': OVIS, 'whosup-open-url:beta': 'http://127.0.0.1:7400/?pane={pane}' })
  assert.equal(openUrlOf(herdrCard('alpha', 'w1:p3'), get), 'http://127.0.0.1:7317/?pane=w1%3Ap3')
  assert.equal(openUrlOf(herdrCard('beta', 'w1:p2'), get), 'http://127.0.0.1:7400/?pane=w1%3Ap2')
  // 기본 주소 없이 데스크별 주소만 있어도 그 데스크는 열린다. 주소가 없는 데스크는 열지 않는다(터미널 이동만)
  const only = store({ 'whosup-open-url:beta': 'http://127.0.0.1:7400/?pane={pane}' })
  assert.equal(openUrlOf(herdrCard('beta', 'w1:p2'), only), 'http://127.0.0.1:7400/?pane=w1%3Ap2')
  assert.equal(openUrlOf(herdrCard('alpha', 'w1:p3'), only), '')
  // 데스크에 적어 둔 주소의 꼴이 틀렸으면 그 데스크는 웹으로 열지 않는다 — 기본 주소(다른 데스크의 웹 터미널)로 넘어가지 않는다
  const broken = store({ 'whosup-open-url': OVIS, 'whosup-open-url:beta': 'not a url' })
  assert.equal(openUrlOf(herdrCard('beta', 'w1:p2'), broken), '')
  assert.equal(openUrlOf(herdrCard('alpha', 'w1:p3'), broken), 'http://127.0.0.1:7317/?pane=w1%3Ap3')   // 다른 데스크는 그대로
  assert.equal(openUrlOf(herdrCard('beta', 'w1:p2'), store({ 'whosup-open-url': OVIS, 'whosup-open-url:beta': '' })), 'http://127.0.0.1:7317/?pane=w1%3Ap2')   // 비워 둔 데스크는 기본 주소
})

test('Herdr 앱 데스크: 그 데스크에 적은 주소가 있을 때만 웹으로 연다. 기본 주소(herdr용)는 쓰지 않는다', () => {
  const get = store({ 'whosup-open-url': OVIS, 'whosup-open-url:core:spB': 'http://10.0.0.5:9000/t/{pane}' })
  assert.equal(openUrlOf(coreCard('spA', 'my project', 't4'), get), '')                     // → Herdr 앱 이동
  assert.equal(openUrlOf(coreCard('spB', 'other', 't7'), get), 'http://10.0.0.5:9000/t/t7')
  assert.equal(openUrlTemplateFor(coreCard('spA', 'my project', 't4'), get), '')
})

test('웹 주소를 꺼 두었으면 주소가 있어도 열지 않는다', () => {
  const get = store({ 'whosup-open-url': OVIS, 'whosup-open-url-on': 'off' })
  assert.equal(openUrlOf(herdrCard('alpha', 'w1:p3'), get), '')
})

test('새 보드의 herdr 누름 방식은 유효한 herdr 주소와 웹 선택이 있을 때만 web이다', () => {
  const mode = (values) => { const o = { 'whosup-core-target': 'app', 'whosup-web-available': 'on', ...values }; return clickModeOf(store(o), Object.keys(o)) }
  assert.equal(mode({}), 'terminal'); assert.equal(mode({ 'whosup-open-url': OVIS }), 'terminal')
  assert.equal(mode({ 'whosup-open-url': OVIS, 'whosup-open-url-on': 'on', 'whosup-raise': 'on' }), 'terminal')
  const web = { 'whosup-open-url:main': OVIS, 'whosup-open-url-on': 'on', 'whosup-raise': 'off' }
  assert.equal(mode(web), 'web'); assert.equal(mode({ ...web, 'whosup-web-available': 'off' }), 'terminal')
  assert.equal(mode({ ...web, 'whosup-open-url-on': 'off' }), 'terminal'); assert.equal(mode({ ...web, 'whosup-open-url:main': 'broken' }), 'terminal')
  assert.equal(mode({ 'whosup-open-url:core:spB': OVIS, 'whosup-raise': 'off' }), 'terminal')
})

test('브라우저 부팅 때 이전 both 플래그를 terminal로 저장한다. URL은 남고 실제로도 탭이 열리지 않는다', () => {
  const values = { 'whosup-open-url-on': 'on', 'whosup-raise': 'on', 'whosup-open-url:alpha': OVIS }
  const storage = { ...values }; Object.defineProperties(storage, {
    getItem: { value: (k) => storage[k] ?? null }, setItem: { value: (k, v) => { storage[k] = v } },
  })
  const glue = html.slice(html.indexOf('let srvDefaults = {}'), html.indexOf('const clickPlan = (c) =>'))
  const boot = () => new Function('localStorage', `${chunk}\n${glue}\nsrvDefaults = {'whosup-core-target':'app','whosup-web-available':'on'}; return { mode: clickMode(), plan: clickPlanOf({runtime:'herdr',desk:'alpha',ref:'alpha/p1',caps:['web']},lsGet,lsKeys()) }`)(storage)
  for (let i = 0; i < 2; i++) {
    const { mode, plan } = boot(); assert.equal(mode, 'terminal'); assert.equal(plan.url, ''); assert.equal(plan.raise, true)
    assert.deepEqual({ ...storage }, { ...values, 'whosup-open-url-on': 'off', 'whosup-open-url-app': 'off' })
  }
})

test('한 번의 클릭이 할 일: 설정이 보여 주는 방식과 실제 요청(창 올리기)이 같은 판정을 쓴다', () => {
  const plan = (c, o) => clickPlanOf(c, store(o), Object.keys(o))
  const A = herdrCard('alpha', 'w1:p3'), CORE = coreCard('spA', 'my project', 't4')
  const url = 'http://127.0.0.1:7317/?pane=w1%3Ap3'
  assert.deepEqual(plan(A, {}), { url: '', raise: true })                                                   // 터미널 창
  assert.deepEqual(plan(A, { 'whosup-open-url': OVIS }), { url, raise: true })                              // 둘 다
  assert.deepEqual(plan(A, { 'whosup-open-url': OVIS, 'whosup-raise': 'off' }), { url, raise: false })      // 웹 터미널만
  // 설정이 '터미널 창'으로 보이는 저장 상태에서는 창을 올린다(예전 값 whosup-raise=off가 남아 있어도)
  assert.deepEqual(plan(A, { 'whosup-raise': 'off' }), { url: '', raise: true })
  assert.deepEqual(plan(A, { 'whosup-open-url': OVIS, 'whosup-open-url-on': 'off', 'whosup-raise': 'off' }), { url: '', raise: true })
  // 웹 터미널만 고른 브라우저에서 주소가 없는 Herdr 앱 세션: 설정 안내대로 Herdr 앱으로 간다(창을 올린다)
  assert.deepEqual(plan(CORE, { 'whosup-open-url': OVIS, 'whosup-raise': 'off' }), { url: '', raise: true })
  assert.deepEqual(plan(CORE, { 'whosup-open-url:core:spA': 'http://h/{pane}', 'whosup-raise': 'off' }), { url: 'http://h/t4', raise: false })
  // 화면은 이 계획대로 요청한다: 세션 클릭은 plan.raise를 싣고, 요청에 적은 값이 기본값을 이긴다
  // 열쇠는 이 브라우저 저장값 + 서버 기본값(client_defaults). 브라우저 저장값이 먼저다(lsGet).
  assert.match(html, /const clickPlan = \(c\) => clickPlanOf\(c, lsGet, lsKeys\(\)\)/)
  const glue = html.slice(html.indexOf('let srvDefaults = {}'), html.indexOf('const clickPlan = (c) =>'))
  const storage = { a: 'mine' }
  Object.defineProperty(storage, 'getItem', { value: (k) => storage[k] ?? null })
  const read = new Function('localStorage', 'snapshot', `${chunk}\n${glue}
    srvDefaults = { a: 'fallback', b: 'fallback', old: 'old' }; boardClickDefaults = snapshot
    return [lsKeys().sort(), ['a', 'b', 'c'].map(lsGet)]`)
  assert.deepEqual(read(storage, null), [['a', 'b', 'old'], ['mine', 'fallback', null]])
  assert.deepEqual(read(storage, { a: 'board', b: 'board' }), [['a', 'b'], ['mine', 'board', null]])
  assert.match(html, /JSON\.stringify\(\{ raise: raiseOn\(\), \.\.\.body \}\)/)
})

test('탭 열기: 데스크마다 이름 붙인 탭 하나. 누를 때마다 그 주소로 보낸다(같은 주소여도). 막히면 그렇다고 돌려준다', () => {
  // 가짜 브라우저: 이름이 같은 탭이 살아 있으면 그 탭을 그 주소로 보내고 돌려준다(브라우저의 이름 붙인 창 규칙)
  const named = new Map()
  const opens = []
  const browser = { open: (url, name) => {
    opens.push([url, name])
    let w = named.get(name)
    if (!w || w.closed) { w = { closed: false, focused: 0, href: null, focus() { this.focused += 1 } }; named.set(name, w) }
    w.href = url
    return w
  } }
  const { openTab } = tabs(browser)
  const a = openTab('alpha', 'http://h/?pane=t1')
  assert.deepEqual([a.ok, a.fresh, a.win.href, a.win.focused], [true, true, 'http://h/?pane=t1', 1])
  assert.deepEqual(opens[0], ['http://h/?pane=t1', 'whosup-alpha'])
  // 그 탭 안에서 다른 세션으로 옮겨 간 뒤 같은 세션을 다시 누른다: 같은 탭을 그 주소로 다시 보낸다(건너뛰지 않는다)
  a.win.href = 'http://h/?pane=t2'
  const b = openTab('alpha', 'http://h/?pane=t1')
  assert.deepEqual([b.ok, b.fresh, b.win === a.win, b.win.href, b.win.focused, opens.length], [true, false, true, 'http://h/?pane=t1', 2, 2])
  openTab('alpha', 'http://h/?pane=t1')                                                                     // 탭이 이미 그 주소에 있어 보여도 다시 보낸다
  assert.equal(opens.length, 3)
  // 다른 데스크는 다른 탭, 닫은 탭은 새로 연 것으로 센다
  const c = openTab('beta', 'http://h2/?pane=t1')
  assert.deepEqual([c.fresh, c.win === a.win, opens[3][1]], [true, false, 'whosup-beta'])
  a.win.closed = true
  assert.equal(openTab('alpha', 'http://h/?pane=t3').fresh, true)
  // 브라우저가 막았다
  const blocked = tabs({ open: () => null })
  assert.deepEqual(blocked.openTab('alpha', 'http://h/?pane=t1'), { ok: false })
  const throws = tabs({ open: () => { throw new Error('blocked') } })
  assert.deepEqual(throws.openTab('alpha', 'http://h/?pane=t1'), { ok: false })
})

const openCardSource = html.slice(html.indexOf('async function openCard(id) {'), html.indexOf('async function doAct('))
test('읽기 전용·원격·초기 로딩에서는 외부 탭이나 서버 창을 열지 않는다', async () => {
  const guards = ['can', 'denied'].map((k) => html.split('\n').find((line) => line.startsWith(`const ${k} = `))).join('\n')
  for (const board of [null, { readonly: true }, { readonly: false, remote: true }]) {
    const events = []
    const env = { board, POP_RUNTIMES: new Set(['herdr', 'herdr-core']), T: { loading: 'loading', codes: { read_only: 'read_only' } }, toast: (...args) => events.push(args), popupOn: () => false, cardById: () => ({ runtime: 'core' }),
      clickPlan: () => assert.fail('planned external click'), holdTab: () => assert.fail('reserved tab'), openTab: () => assert.fail('opened tab'),
      post: () => assert.fail('posted request'), openPop: () => assert.fail('unexpected viewer') }
    await new Function(...Object.keys(env), `${guards}\n${openCardSource}; return openCard`)(...Object.values(env))(7)
    assert.deepEqual(events, [[board ? 'read_only' : 'loading', true]])
  }
})

test('세션 누르기 요청(/api/open)에 "웹 터미널 탭을 실제로 열었는가"(web)를 싣는다: 전체 주소·데스크별 주소로 연 탭은 true, 주소가 없거나 탭이 막혔으면 false', async () => {
  // 화면의 openCard 를 그대로 읽어, 화면에 닿는 것(판·탭·알림·요청)만 가짜로 바꿔 돌린다
  const src = openCardSource
  const press = async (card, saved, { blocked = false, reply = { ok: true, data: { code: 'focused' } } } = {}) => {
    const sent = [], opened = [], toasts = []
    const env = {
      CLIENT_ID: 'tab-1', can: () => true, denied: () => {}, cardById: () => card, refresh: () => {}, msgOf: (d) => d.code, T: { going: 'going', popupBlocked: 'blocked' }, board: { readonly: false }, openedTabs: new Map(),
      toast: (t, bad) => toasts.push([t, Boolean(bad)]),
      clickPlan: (c) => clickPlanOf(c, store(saved), Object.keys(saved)),
      openTab: (desk, url) => { opened.push([desk, url]); return blocked ? { ok: false } : { ok: true, win: {}, fresh: true } },
      post: async (path, body) => { sent.push([path, body]); return reply },
    }
    await new Function(...Object.keys(env), `let clickN = 0; ${src}; return openCard`)(...Object.values(env))(7)
    assert.equal(sent.length, 1)
    assert.equal(sent[0][0], '/api/open')
    assert.equal(typeof sent[0][1].web, 'boolean')
    assert.ok(Number.isSafeInteger(sent[0][1].seq) && sent[0][1].seq > 0)
    return { body: sent[0][1], opened, toasts }
  }
  const alpha = herdrCard('alpha', 'w1:p3'), space = coreCard('sp1', 'notes', 't4')
  // 전체 주소(herdr 데스크용)로 탭을 열었다
  let r = await press(alpha, { 'whosup-open-url': OVIS })
  assert.deepEqual([r.body.id, r.body.web, r.body.raise, r.opened], [7, true, true, [['alpha', 'http://127.0.0.1:7317/?pane=w1%3Ap3']]])
  assert.equal(r.body.client, 'tab-1', '이 화면의 이름을 실어 서버가 클릭 순번을 브라우저마다 견주게 한다')
  // 이 브라우저에 저장한 데스크별 주소로 탭을 열었다(herdr 데스크·Herdr 앱 데스크). 웹 터미널만 고른 브라우저는 창을 올리지 않는다
  r = await press(alpha, { 'whosup-open-url:alpha': 'http://127.0.0.1:7318/?pane={pane}', 'whosup-raise': 'off' })
  assert.deepEqual([r.body.web, r.body.raise], [true, false])
  r = await press(space, { 'whosup-open-url:core:sp1': 'http://127.0.0.1:7319/?pane={pane}', 'whosup-raise': 'off' })
  assert.deepEqual([r.body.web, r.body.raise, r.opened], [true, false, [['core:sp1', 'http://127.0.0.1:7319/?pane=t4']]])
  // 열 주소가 없다(주소 없음·웹 주소 끔·그 데스크의 주소 꼴이 틀림): 탭을 열지 않았다고 싣는다
  for (const saved of [{}, { 'whosup-open-url': OVIS, 'whosup-open-url-on': 'off' }, { 'whosup-open-url': OVIS, 'whosup-open-url:alpha': 'nope' }]) {
    r = await press(alpha, saved)
    assert.deepEqual([r.body.web, r.body.raise, r.opened], [false, true, []], JSON.stringify(saved))
  }
  // Herdr 앱 데스크는 전체 주소(herdr용)로 열지 않는다: web 도 false
  r = await press(space, { 'whosup-open-url': OVIS })
  assert.deepEqual([r.body.web, r.opened], [false, []])
  // 브라우저가 탭을 막았다: 열지 못했다고 싣고, 화면에는 막혔다고 알린다
  r = await press(alpha, { 'whosup-open-url': OVIS }, { blocked: true })
  assert.deepEqual([r.body.web, r.toasts.at(-1)], [false, ['blocked', true]])
})
