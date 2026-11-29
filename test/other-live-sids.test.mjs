// 2026-11-29 운영: 꺼진 herdr 데스크의 옛 행(unreachable=2)이 같은 대화 id 를 쥐고 있어 Ovis 칸 t1r·t3f 가 자기 대화를 못 열고
// 폴더 추정으로 넘어갔다. 끊긴 행은 '다른 칸에서 살아 있음'으로 세지 않는다.
import test from 'node:test'
import assert from 'node:assert/strict'
import { otherLiveSids } from '../src/board/board.mjs'

test('otherLiveSids: 끊긴 데스크의 옛 행(unreachable=2)은 살아 있는 대화로 세지 않는다', () => {
  const rows = [
    { id: 80, status: 'done', archived: 0, unreachable: 2, provider_session: 'd4e9a6e3-6197-4fe5-8a59-7b90a7528740' },
    { id: 82, status: 'idle', archived: 0, unreachable: 2, provider_session: '5028751b-6c8e-446b-bb25-eaf413d110df' },
    { id: 90, status: 'idle', archived: 0, unreachable: 1, provider_session: 'aaaaaaaa-0000-4000-8000-000000000001' },
    { id: 91, status: 'working', archived: 0, unreachable: 0, provider_session: 'aaaaaaaa-0000-4000-8000-000000000002' },
    { id: 132, status: 'shell', archived: 0, unreachable: 0, provider_session: 'd4e9a6e3-6197-4fe5-8a59-7b90a7528740' },
  ]
  const live = otherLiveSids(rows, 132)
  assert.equal(live.has('d4e9a6e3-6197-4fe5-8a59-7b90a7528740'), false)
  assert.equal(live.has('5028751b-6c8e-446b-bb25-eaf413d110df'), false)
  assert.equal(live.has('aaaaaaaa-0000-4000-8000-000000000001'), true)   // 잠깐 안 닿는 칸(1)은 아직 살아 있을 수 있다
  assert.equal(live.has('aaaaaaaa-0000-4000-8000-000000000002'), true)
})
