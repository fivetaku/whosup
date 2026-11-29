// '/' 명령 목록은 입력과 가장 가까운 것부터 보인다: 정확히 일치 > 단어 일치 > 앞부분 > 단어 시작 > 포함 > 부분열. 같은 등급은 목록 순서를 지킨다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { page, state } from '../test-support/popup-ui.mjs'

const flush = async () => { for (let i = 0; i < 4; i++) await setImmediate() }
const cmds = ['preview', 'review', 're', 'code-review', 'rev:x', 'abc', 'r-e-x'].map((name) => ({ name, desc: 'd' }))

async function typeCmd(text) {
  const ui = page('ko')
  await ui.input(text)
  ui.reads.find((r) => r.url === '/api/term/commands?id=7').resolve({ ok: true, commands: cmds })
  await flush()
  return ui.p.el.querySelector('.ac')
}

test('"/re" 는 정확히 일치·단어·앞부분·단어 시작·포함·부분열 순으로 보이고, 맞지 않는 명령은 뺀다', async () => {
  const box = await typeCmd('/re')
  assert.equal(box.hidden, false)
  const shown = [...box.innerHTML.matchAll(/data-ac="\d+" class="[^"]*" title="\/([^"]+) — /g)].map((m) => m[1])
  assert.deepEqual(shown, ['re', 'review', 'rev:x', 'code-review', 'preview', 'r-e-x'])
})

test('맞는 명령이 하나도 없으면 목록을 숨긴다', async () => {
  const box = await typeCmd('/zzz')
  assert.equal(box.hidden, true)
})
