// 미리 띄운 음성 변환기: 요청 하나만 바꾸고 끝나며, 답 없이 죽거나 시간을 넘기면 실패로 돌려준다(그러면 transcribe 가 명령으로 다시 한다).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { sttPython, sttWorker, transcribe } from '../src/board/popup.mjs'

const fake = fileURLToPath(new URL('../test-support/fake-stt-worker.mjs', import.meta.url))
const start = (mode = '') => sttWorker(process.execPath, [fake], { ...process.env, FAKE_STT: mode })

// transcribe 용 가짜 mlx_whisper: 첫 줄이 `#!/usr/bin/env python3` 이고, PATH 앞의 가짜 python3 가 `-c` 로 뜨면 미리 띄운 변환기
// (fake-stt-worker.mjs, FAKE_STT 로 역할을 고른다), 그 스크립트를 실행하면 명령(CLI)이 된다 — 인자를 cli.jsonl 에 적고 -o 폴더에 out.txt 를 쓴다.
const stt = mkdtempSync(join(tmpdir(), 'whosup-stt-transcribe-'))
const cliLog = join(stt, 'cli.jsonl')
writeFileSync(join(stt, 'python3'), `#!${process.execPath}
const { appendFileSync, writeFileSync } = require('node:fs')
const a = process.argv.slice(2)
if (a[0] === '-c') import(${JSON.stringify(pathToFileURL(fake).href)})
else { appendFileSync(${JSON.stringify(cliLog)}, JSON.stringify(a.slice(1)) + '\\n'); writeFileSync(require('node:path').join(a[a.indexOf('-o') + 1], 'out.txt'), ' cli  heard \\n') }
`, { mode: 0o755 })
writeFileSync(join(stt, 'mlx_whisper'), '#!/usr/bin/env python3\n', { mode: 0o755 })
const previous = { WHOSUP_STT_BIN: process.env.WHOSUP_STT_BIN, PATH: process.env.PATH, FAKE_STT: process.env.FAKE_STT }
Object.assign(process.env, { WHOSUP_STT_BIN: join(stt, 'mlx_whisper'), PATH: `${stt}:${process.env.PATH}` })
after(() => {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
  rmSync(stt, { recursive: true, force: true })
})
const cliCalls = () => (existsSync(cliLog) ? readFileSync(cliLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

test('transcribe: 미리 띄운 변환기가 답 없이 죽으면 이번 녹음은 명령(mlx_whisper)으로 바꾼다', { skip: process.platform === 'win32' }, async () => {
  process.env.FAKE_STT = 'crash'
  const r = await transcribe(Buffer.from('synthetic audio'), 'webm', 'ko')
  assert.deepEqual(r, { ok: true, text: 'cli heard', engine: 'mlx' })
  const calls = cliCalls()
  assert.equal(calls.length, 1)
  assert.match(calls[0][0], /in\.webm$/)
  assert.deepEqual(calls[0].slice(1, 3), ['--model', 'mlx-community/whisper-large-v3-turbo'])
  assert.deepEqual(calls[0].slice(-2), ['--language', 'ko'])
})

// 재검토 RG-6: 답하지 않는 변환기가 한도를 다 쓴 뒤 명령이 다시 한도를 다 쓰면 녹음 하나가 두 배(180초)를 기다렸다.
// 한도는 녹음 하나에 한 번이다(한도는 인자로 주어 실제 90초를 기다리지 않는다).
test('transcribe: 변환기가 답하지 않으면 한 번의 한도 안에서 끝낸다 — 한도를 다 쓴 뒤 명령으로 다시 하지 않는다', { skip: process.platform === 'win32', timeout: 5000 }, async () => {
  process.env.FAKE_STT = 'slow'
  const before = cliCalls().length
  const r = await transcribe(Buffer.from('synthetic audio'), 'webm', null, 200)
  assert.deepEqual([r.ok, r.code, r.message], [false, 'stt_failed', 'stt_timeout'])
  assert.equal(cliCalls().length, before)
})

test('요청 하나를 바꾸고 나면 다시 쓰지 않는다 — 다음 요청은 새 프로세스가 맡는다', async () => {
  const w = start()
  assert.equal(w.fresh(), true)
  const text = await w.run('/tmp/a.m4a', 'ko', 5000)
  assert.match(text, /^ heard \/tmp\/a\.m4a ko \d+$/)
  assert.equal(w.fresh(), false)
  await assert.rejects(w.run('/tmp/b.m4a', 'ko', 5000), /stt_worker_used/)
})

test('답 없이 죽으면(Metal 오류처럼) 실패로 돌려준다', async () => {
  await assert.rejects(start('crash').run('/tmp/a.m4a', null, 5000), /stt_worker_exited/)
})

test('준비되지 않은 채 시간을 넘기면 프로세스를 내리고 실패로 돌려준다', async () => {
  const w = start('slow')
  await assert.rejects(w.run('/tmp/a.m4a', 'ko', 200), /stt_timeout/)
  assert.equal(w.fresh(), false)
})

test('mlx_whisper 첫 줄(#!)에서 파이썬만 고른다', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'whosup-stt-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bin = (head) => { const p = join(dir, `b${Math.random()}`); writeFileSync(p, `${head}\nimport sys\n`); return p }
  assert.deepEqual(sttPython(bin('#!/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12')), ['/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12'])
  assert.deepEqual(sttPython(bin('#!/usr/bin/env python3')), ['/usr/bin/env', 'python3'])
  assert.equal(sttPython(bin('#!/usr/bin/env node')), null)
  assert.equal(sttPython(bin('#!/bin/sh')), null)
  assert.equal(sttPython(join(dir, 'absent')), null)
})
