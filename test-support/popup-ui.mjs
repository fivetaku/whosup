// Run the shipped popup and delegated DOM handlers, with only browser/HTTP boundaries simulated.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'

const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
const source = html.slice(html.indexOf('/*popup-pure:begin*/'), html.indexOf('/*/popup*/', html.indexOf('/*popup-pure:begin*/')))
const canSource = html.match(/^const can = .*$/m)[0]
const labelSource = html.match(/^const labelOf = .*$/m)[0]
const postSource = html.slice(html.indexOf('const post = async'), html.indexOf('// 읽기 전용 게이트'))
const openSource = html.slice(html.indexOf('async function openCard('), html.indexOf('async function doAct('))
// 창 문구 표(POP_T·POP_GUARD_T·POP_DRAFT_T)를 화면에서 그대로 읽는다. 시험은 어느 안내가 골라졌는지를 이 값과 견주고, 문구 자체는 고정하지 않는다.
const table = (name) => html.match(new RegExp(`^const ${name} = \\{[\\s\\S]*?\\n\\}\\n`, 'm'))[0]
export const COPY = new Function(`${html.match(/^const POP_MAX_TEXT = .*$/m)[0]}\n${table('POP_T')}${table('POP_GUARD_T')}${table('POP_DRAFT_T')}return { POP_T, POP_GUARD_T, POP_DRAFT_T }`)()
export const copyOf = (lang) => ({ ...COPY.POP_T[lang], ...COPY.POP_GUARD_T[lang], ...COPY.POP_DRAFT_T[lang] })
const CAPTURE = new WeakSet()   // capture 단계로 붙인 듣기
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
class Element {
  constructor(tag = 'div') {
    this.tag = tag; this.children = []; this.dataset = {}; this.style = { setProperty() {} }; this.listeners = {}
    this.value = ''; this.textContent = ''; this.disabled = false; this.hidden = false; this.attrs = {}
    this.classList = {
      contains: (c) => (this.className || '').split(' ').includes(c),
      add: (...cs) => { this.className = [...new Set((this.className || '').split(' ').concat(cs))].join(' ') },
      remove: (...cs) => { this.className = (this.className || '').split(' ').filter((c) => !cs.includes(c)).join(' ') },
      toggle: (c, on) => { const yes = on ?? !this.classList.contains(c); this.classList[yes ? 'add' : 'remove'](c); return yes },
    }
  }
  appendChild(el) { el.parent = this; this.children.push(el); return el }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null }
  contains(el) { return el === this || this.children.some((x) => x.contains(el)) }
  matches(sel) {
    if (sel.includes(',')) return sel.split(',').some((s) => this.matches(s))
    if (sel.startsWith('.')) return this.classList.contains(sel.slice(1))
    const a = sel.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/)
    if (a) return a[1].startsWith('data-') && Object.hasOwn(this.dataset, camel(a[1].slice(5))) && (a[2] === undefined || this.dataset[camel(a[1].slice(5))] === a[2])
    return this.tag === sel
  }
  closest(sel) {
    const parts = sel.split(/\s+/), last = parts.pop()
    return this.matches(last) && parts.every((s) => this.parent?.closest(s)) ? this : this.parent?.closest(sel) || null
  }
  querySelectorAll(sel) {
    const parts = sel.split(/\s+/), last = parts.pop(), result = []
    const walk = (el) => { for (const c of el.children) {
      if (c.matches(last) && parts.every((s) => c.parent?.closest(s))) result.push(c)
      walk(c)
    } }
    walk(this); return result
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
  set innerHTML(value) {
    for (const c of this.children) c.parent = null
    this.children = []; this.markup = value
    const stack = [this]
    for (const m of value.matchAll(/<\/?([a-z][\w-]*)\b([^>]*)>|([^<]+)/gi)) {
      if (m[3]) { stack.at(-1).textContent += m[3]; continue }
      if (m[0].startsWith('</')) { if (stack.length > 1) stack.pop(); continue }
      const el = new Element(m[1])
      for (const a of m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
        if (a[1].startsWith('data-')) el.dataset[camel(a[1].slice(5))] = a[2] || ''
        else if (a[1] === 'class') el.className = a[2]
        else if (a[1] === 'maxlength') el.maxLength = Number(a[2])
        else if (['disabled', 'hidden'].includes(a[1])) el[a[1]] = true
        else el.attrs[a[1]] = a[2] ?? ''
      }
      stack.at(-1).appendChild(el)
      if (!['input', 'br', 'hr', 'img', 'path', 'rect'].includes(el.tag) && !m[0].endsWith('/>')) stack.push(el)
    }
  }
  get innerHTML() { return this.markup || '' }
  getAttribute(name) { return this.attrs[name] ?? null }
  setAttribute(name, value) { this.attrs[name] = String(value) }
  removeAttribute(name) { delete this.attrs[name] }
  scrollIntoView() {}
  addEventListener(type, fn, capture) { (this.listeners[type] ||= []).push(fn); if (capture === true || capture?.capture) CAPTURE.add(fn) }
  focus() { let root = this; while (root.parent) root = root.parent; if (root.document && !this.disabled) root.document.activeElement = this }
  blur() { let root = this; while (root.parent) root = root.parent; if (root.document?.activeElement === this) root.document.activeElement = null }
  getBoundingClientRect() { return { left: 0, top: 0, width: 500, height: 600 } }
}
export const ask = { kind: 'question', question: 'Which fruit?', question_key: 'q1', screen_gen: 's1', options: [{ number: 1, label: 'Apple' }, { number: 2, label: 'Banana' }] }
export const state = (status = 'blocked', prompt = ask) => ({ ok: true, claude: true, agent_caps: { chat: true, stats: true, ask: true, commands: true, model: true, control: true }, status, ask: prompt })
export const deferred = () => { let resolve, reject; const promise = new Promise((r, j) => { resolve = r; reject = j }); return { promise, resolve, reject } }
// 가짜 xterm: 터미널 탭이 띄우는 화면. 친 바이트(onData)와 그린 바이트(write)를 기록한다.
// 입력란(.xterm 안의 textarea)에 온 브라우저 이벤트는 실제 순서대로 돈다(fire): 조상의 capture 듣기 → xterm 자신의 듣기(입력란에
// capture 로 붙어 keydown·paste 를 그 자리에서 onData 로) → 브라우저가 듣기 사이에 돌리는 마이크로태스크 → 입력란에 나중에 붙인 듣기
// → 조상의 bubble 듣기.
export class FakeTerm {
  constructor(o) {
    this.options = { ...o }; this.cols = o.cols; this.rows = o.rows; this.modes = { applicationCursorKeysMode: false, bracketedPasteMode: false }; this.written = []; this.pasted = []; this.unicode = {}; this.disposed = false
  }
  loadAddon() {} onData(fn) { this.data = fn } resize(cols, rows) { this.cols = cols; this.rows = rows }
  open(el) {
    this.el = el
    this.element = el.appendChild(Object.assign(new Element('div'), { className: 'xterm' }))
    this.textarea = this.element.appendChild(new Element('textarea'))
  }
  async fire(type, init = {}, own) {
    const ev = { type, target: this.textarea, timeStamp: 0, prevented: false, stopped: false, preventDefault() { this.prevented = true }, stopPropagation() { this.stopped = true }, ...init }
    const up = []; for (let el = this.textarea.parent; el; el = el.parent) up.push(el)
    for (const el of [...up].reverse()) { for (const fn of el.listeners[type] || []) if (CAPTURE.has(fn)) fn(ev); if (ev.stopped) return ev }
    own?.(ev)
    await null
    for (const fn of this.textarea.listeners[type] || []) fn(ev)
    for (const el of up) { if (ev.stopped) break; for (const fn of el.listeners[type] || []) if (!CAPTURE.has(fn)) fn(ev) }
    return ev
  }
  type(d) { return this.fire('keydown', { key: d }, () => this.data?.(d)) }   // 사람이 친 키: xterm 은 keydown 에서 바로 onData
  reply(d) { this.data?.(d) }                                            // xterm 이 스스로 하는 답(색 질의 응답 등)
  write(b, cb) { this.written.push(b); cb?.() }
  // 프로그램이 괄호 붙여넣기(DECSET 2004)를 켜면 xterm 은 붙여 넣은 글을 표시로 감싸 보낸다.
  paste(t) { this.pasted.push(t); this.data?.(this.modes.bracketedPasteMode ? `\x1b[200~${t}\x1b[201~` : t) }
  focus() { this.textarea.focus(); for (const fn of this.textarea.listeners.focus || []) fn({ target: this.textarea }) }   // 숨은 입력란에 포커스(붙인 focus 듣기도 돈다)
  blur() {} dispose() { this.disposed = true }
}
export function page(lang = 'en', closeOnSend = false, policy = {}, runtime = 'herdr', hooks = {}) {
  const body = new Element('body'), sent = [], wire = [], reads = [], toasts = [], replies = []
  const failures = [], timers = new Map(), signals = [], bodies = [], stateHeaders = [], resizes = [], observers = new Set()
  let timerId = 0
  let stateRequest
  const document = { body, documentElement: hooks.documentElement, readyState: 'loading', visibilityState: 'visible', createElement: (tag) => new Element(tag),
    addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: (id) => body.children.find((x) => x.id === id) }
  const board = { readonly: false, remote: false, ...policy }
  body.document = document
  const storage = new Map([['whosup-popup', 'on'], ...(closeOnSend ? [['whosup-popup-close-on-send', 'on']] : [])])
  const env = { document, lang, localStorage: { getItem: (key) => storage.get(key) ?? 'off', setItem: (key, value) => { storage.set(key, String(value)) } }, innerWidth: 1400, innerHeight: 900, matchMedia: (q) => ({ matches: Boolean(hooks.touch) && /coarse/.test(q) }), getComputedStyle: () => ({ display: '' }),
    setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id }, clearTimeout: (id) => timers.delete(id), setInterval() {}, addEventListener() {}, ResizeObserver: class { constructor(fn) { resizes.push(fn) } observe() { observers.add(this) } disconnect() { observers.delete(this) } },
    board, cardById: (id) => ({ id, runtime, ref: `test/${id}`, provider: 'claude', ...hooks.card }), stateOf: () => 'wait',
    render() {}, esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), clip: (s) => s,
    denied: () => toasts.push('read-only'), toast: (s) => toasts.push(s), msgOf: (d) => d?.code || 'failed',
    TextDecoder, EventSource: class { constructor(url) { this.listeners = {}; this.readyState = 1; reads.push({ url, es: this }) } addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) } emit(type, data) { for (const fn of this.listeners[type] || []) fn({ data: JSON.stringify(data) }) } close() { this.closed = true; this.readyState = 2 } },
    // 브라우저 능력: 기본은 보안 컨텍스트(마이크 있음). hooks.secure = false·hooks.navigator 로 http 테일넷 주소나 클립보드 없는 휴대폰을 흉낸다.
    isSecureContext: hooks.secure ?? true, navigator: hooks.navigator ?? { mediaDevices: { getUserMedia: () => new Promise(() => {}) } },
    ...(hooks.xterm ? { Terminal: FakeTerm, Unicode11Addon: undefined, FitAddon: { FitAddon: class { proposeDimensions() { return { cols: 90, rows: 30 } } } } } : {}),
    CLIENT_ID: 'test-client', clickN: 0, refresh() {}, freshBoard: () => hooks.freshBoard ? hooks.freshBoard(board) : true,
    raiseOn: () => false,
    ...hooks.viewport,   // 화면 크기(innerWidth·innerHeight)와 눈에 보이는 영역(visualViewport)
    fetch: async (url, options = {}) => {
      if (options.signal) signals.push(options.signal)
      if (options.method === 'POST') {
        const body = JSON.parse(options.body); wire.push(body)
        const { raise, ...payload } = body
        sent.push([url, raise ? { ...payload, raise } : payload])
        const reply = await (replies.shift() || { ok: true, data: { ok: true } })
        return { ok: reply.ok, json: () => bodies.length ? bodies.shift() : Promise.resolve(reply.data) }
      }
      const d = deferred(); reads.push({ url, ...d })
      if (url.includes('/state?') && failures.length) throw failures.shift()
      if (url.includes('/state?') && stateRequest) { stateRequest.resolve(d); stateRequest = null }
      if (url.includes('/state?') && stateHeaders.length) await stateHeaders.shift()
      return { ok: true, json: () => d.promise }
    },
  }
  const api = new Function(...Object.keys(env), `${canSource}\n${labelSource}\n${postSource}\n${openSource}\n${source}\nreturn { popupInit, openCard, openPop, popNext, pops, popStatePoll, popRekey, popupSync, recInsert }`)(...Object.values(env))
  api.popupInit(); api.openPop(7)
  const p = api.pops.get(7), pl = document.getElementById('pops')
  return { ...api, p, board, document, storage, sent, wire, reads, toasts, replies, failures, signals, bodies, timers, stateHeaders, resizes, observers,
    expire(ms) { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn() } },
    nextState() { stateRequest = deferred(); return stateRequest.promise },
    async load(d) { const n = reads.length; const run = api.popStatePoll(p); reads.slice(n).find((x) => x.url.includes('/state?')).resolve(d); await run },
    async click(el) { assert.ok(el, 'click target exists'); for (const fn of pl.listeners.click) await fn({ target: el }); await setImmediate() },
    async input(text) { const ta = p.el.querySelector('.popin textarea'); ta.value = ta.maxLength === undefined ? text : text.slice(0, ta.maxLength); for (const fn of pl.listeners.input) await fn({ target: ta }) },
    async enter() { const ta = p.el.querySelector('.popin textarea'); for (const fn of pl.listeners.keydown) await fn({ target: ta, key: 'Enter', preventDefault() {}, stopPropagation() {} }) },
    async event(type, data = {}) { for (const fn of pl.listeners[type] || []) await fn({ target: p.el.querySelector('.popin textarea'), preventDefault() {}, stopPropagation() {}, ...data }) },
    async settle() { await setImmediate() },
  }
}
