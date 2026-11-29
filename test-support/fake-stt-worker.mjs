// 가짜 미리 띄운 변환기: 준비 줄을 쓰고 요청 한 줄을 받아 답 한 줄을 쓰고 끝난다(src/board/popup.mjs 의 STT_WORKER_PY 와 같은 약속).
// FAKE_STT=crash 면 요청을 받고 답 없이 죽는다(Metal 오류처럼), FAKE_STT=slow 면 준비 줄을 쓰지 않는다.
import { createInterface } from 'node:readline'

if (process.env.FAKE_STT !== 'slow') process.stdout.write(`${JSON.stringify({ ready: true })}\n`)
createInterface({ input: process.stdin }).once('line', (line) => {
  const q = JSON.parse(line)
  if (process.env.FAKE_STT === 'crash') process.exit(134)
  process.stdout.write(`${JSON.stringify({ ok: true, text: ` heard ${q.file} ${q.lang} ${process.pid}` })}\n`)
  process.exit(0)
})
