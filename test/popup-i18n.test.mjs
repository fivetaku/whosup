// 화면 문구 표(I18N·POP_T·POP_GUARD_T·POP_DRAFT_T): 같은 객체 안에 같은 키가 두 번 있으면 앞의 값은 소리 없이 버려진다(게이트 리뷰 노트 3).
// 그리고 한국어와 영어가 같은 키를 갖는다 — 한쪽에만 있는 문구는 다른 언어 화면에서 undefined 로 나온다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { COPY } from '../test-support/popup-ui.mjs'

const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
const sourceOf = (name) => html.match(new RegExp(`^const ${name} = (\\{[\\s\\S]*?\\n\\})\\n`, 'm'))[1]
const TABLES = { I18N: new Function(`return ${sourceOf('I18N')}`)(), ...COPY }

// 객체 리터럴의 키를 소스 그대로 읽는다(값이 객체 리터럴이면 그 안도). 값의 나머지(함수·템플릿·식)는 괄호 짝만 맞춰 건너뛴다.
function keysOf(src) {
  let i = 0
  const ws = () => { for (;;) {
    if (/\s/.test(src[i])) i++
    else if (src.startsWith('//', i)) i = src.indexOf('\n', i)
    else if (src.startsWith('/*', i)) i = src.indexOf('*/', i) + 2
    else return
  } }
  const quoted = () => { const q = src[i++]; let s = ''; while (src[i] !== q) { if (src[i] === '\\') i++; s += src[i++] } i++; return s }
  const template = () => { i++; while (src[i] !== '`') { if (src[i] === '\\') i += 2; else if (src.startsWith('${', i)) { i += 2; skip(); i++ } else i++ } i++ }
  // 짝이 맞지 않은 닫는 괄호 또는 맨 바깥의 쉼표에서 멈춘다.
  const skip = () => { let depth = 0; for (;;) {
    ws(); const c = src[i]
    if (c === "'" || c === '"') quoted()
    else if (c === '`') template()
    else if ('([{'.includes(c)) { depth++; i++ }
    else if (')]}'.includes(c)) { if (depth === 0) return; depth--; i++ }
    else if (c === ',' && depth === 0) return
    else i++
  } }
  const object = (path) => {
    const seen = [], dups = [], nested = {}
    i++
    for (;;) {
      ws(); if (src[i] === '}') { i++; return { seen, dups, nested } }
      const key = src[i] === "'" || src[i] === '"' ? quoted() : src.slice(i, i = i + src.slice(i).match(/^[\w$]+/)[0].length)
      ws(); assert.equal(src[i], ':', `${path}.${key}: 키 다음에 ':'`); i++; ws()
      if (seen.includes(key)) dups.push(`${path}.${key}`)
      seen.push(key)
      if (src[i] === '{') { const o = object(`${path}.${key}`); nested[key] = o; dups.push(...o.dups) } else skip()
      ws(); if (src[i] === ',') i++
    }
  }
  return object
}

for (const name of Object.keys(TABLES)) {
  test(`${name}: 같은 객체 안에 같은 키가 두 번 없다`, () => {
    const src = sourceOf(name), parsed = keysOf(src)(name)
    // 읽은 키가 실제로 만들어진 객체의 키와 같아야 이 읽기를 믿을 수 있다(중복은 하나로 친다).
    const same = (o, value, path) => {
      assert.deepEqual([...new Set(o.seen)].sort(), Object.keys(value).sort(), path)
      for (const [k, n] of Object.entries(o.nested)) same(n, value[k], `${path}.${k}`)
    }
    same(parsed, TABLES[name], name)
    assert.deepEqual(parsed.dups, [])
  })
}

for (const [name, table] of Object.entries(TABLES)) {
  test(`${name}: 한국어와 영어가 같은 키를 갖는다`, () => {
    const shape = (v) => v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])])) : typeof v
    assert.deepEqual(Object.keys(table).sort(), ['en', 'ko'])
    assert.deepEqual(shape(table.ko), shape(table.en))
  })
}
