// 수집기의 sidSeenAt: 해석기가 그 수집에서 살아 있는 프로세스로 직접 확인한 때만 새로 적고, 셸로 돌아가도 이어 쓴다.
// 실행 인자에서만 읽은 id(direct:false)는 화면에 보이지만 이 시각을 바꾸지 않는다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../src/db.mjs'
import { collectOnce } from '../src/collector.mjs'

const SID = '11111111-1111-4111-8111-111111111111'
const SID2 = '22222222-2222-4222-8222-222222222222'
const fakeRt = (list) => ({ name: 'herdr-core', FIELDS: ['lastStatus'], TRACKS_GONE: true, AGENT_CHANGE_IS_NEW: true, listSessions: () => list() })
const sess = (over) => ({ runtime: 'herdr-core', runtime_ref: 'ovis/t1', provider_session: null, cwd: '/w', project: 'w', title: 'w', pane_label: null, provider: null, status: 'shell', archived: false, sidDirect: false,
  fields: { lastStatus: 'shell', requiresAttention: false, incarnation: '1' }, ...over })
const fields = (db) => JSON.parse(db.prepare('SELECT fields_json FROM session').get().fields_json)

test('sidSeenAt: 직접 확인 → 적음, 셸로 돌아감 → 이어 씀, 실행 인자만 → 바꾸지 않음, 다른 대화 → 이어 쓰지 않음', () => {
  const db = openDb(':memory:')
  let cur = sess({ provider: 'claude', provider_session: SID, status: 'idle', sidDirect: true, fields: { lastStatus: 'idle', incarnation: '1' } })
  const rt = fakeRt(() => [cur])
  collectOnce(db, rt, { now: new Date('2026-11-28T00:00:00Z') })
  assert.deepEqual([fields(db).sidSeenAt, fields(db).sidSeen], ['2026-11-28T00:00:00.000Z', SID])
  cur = sess({ provider: null, status: 'shell' })
  collectOnce(db, rt, { now: new Date('2026-11-28T01:00:00Z') })
  assert.equal(fields(db).sidSeenAt, '2026-11-28T00:00:00.000Z', '셸이 된 뒤에도 마지막 확인 시각을 남긴다')
  assert.equal(db.prepare('SELECT provider_session FROM session').get().provider_session, SID)
  cur = sess({ provider: 'claude', provider_session: SID, status: 'idle', sidDirect: false, fields: { lastStatus: 'idle', incarnation: '1' } })
  collectOnce(db, rt, { now: new Date('2026-11-28T02:00:00Z') })
  assert.equal(fields(db).sidSeenAt, '2026-11-28T00:00:00.000Z', '실행 인자에서 읽은 같은 id 는 확인 시각을 새로 적지 않는다')
  cur = sess({ runtime_ref: 'ovis/t1', provider: 'claude', provider_session: SID2, status: 'idle', sidDirect: false, fields: { lastStatus: 'idle', incarnation: '1' } })
  collectOnce(db, rt, { now: new Date('2026-11-28T03:00:00Z') })
  const live = db.prepare("SELECT fields_json FROM session WHERE archived = 0").get()
  assert.equal(JSON.parse(live.fields_json).sidSeenAt, undefined, '다른 대화의 행에는 이전 대화의 확인 시각이 붙지 않는다')
  db.close()
})

test('sidWhy(codex 데몬 모드 등 대화 id 를 못 정한 까닭): 셸로 돌아가도(재부팅 뒤) 남기고, 에이전트가 다시 떠 id 를 정하면 지운다', () => {
  const db = openDb(':memory:')
  let cur = sess({ provider: 'codex', status: 'idle', fields: { lastStatus: 'idle', incarnation: '1', sidWhy: 'daemon' } })
  const rt = fakeRt(() => [cur])
  collectOnce(db, rt, { now: new Date('2026-11-28T00:00:00Z') })
  assert.equal(fields(db).sidWhy, 'daemon')
  cur = sess({ provider: null, status: 'shell' })
  collectOnce(db, rt, { now: new Date('2026-11-28T01:00:00Z') })
  assert.equal(fields(db).sidWhy, 'daemon', '셸이 된 뒤에도 남는다')
  cur = sess({ provider: 'codex', provider_session: SID, status: 'idle', sidDirect: true, fields: { lastStatus: 'idle', incarnation: '1' } })
  collectOnce(db, rt, { now: new Date('2026-11-28T02:00:00Z') })
  assert.equal(fields(db).sidWhy, undefined)
  db.close()
})
