import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MAX_TEXT } from '../src/board/popup.mjs'

const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
const block = html.match(/\/\*popup-pure:begin\*\/([\s\S]*?)\/\*popup-pure:end\*\//)
assert.ok(block)
const { popDraftSize, POP_MAX_TEXT } = new Function(`${block[1]}; return { popDraftSize, POP_MAX_TEXT }`)()

test('the browser length limit agrees with the server contract', () => {
  assert.equal(POP_MAX_TEXT, MAX_TEXT)
})
for (const [name, text, atts, size] of [
  ['empty', '', [], 0],
  ['boundary', 'a'.repeat(1200), [], 1200],
  ['UTF-16 server units', '😀'.repeat(601), [], 1202],
  ['preserve whitespace', ' '.repeat(1201), [], 1201],
  ['file path', 'hello', [{ name: 'a.txt', path: '/a.txt' }], 12],
  ['image sent separately', 'hello', [{ name: 'a.png', path: '/a.png' }], 5],
]) {
  test(`draft size counts ${name}`, () => {
    assert.equal(popDraftSize(text, atts), size)
  })
}
