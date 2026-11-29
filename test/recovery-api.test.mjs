// 재부팅 복구 API(/api/recovery/*, /api/board 의 recovery, /api/resume 거절 규칙). 실제 HTTP 처리기에 합성 연결을 넣는다(포트·테일넷 없음).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'whosup-recapi-'))
const env = { WHOSUP_STATE_DIR: root, HERDR_PLUGIN_CONFIG_DIR: join(root, 'config'), WHOSUP_READONLY: '0', WHOSUP_TAILSCALE: '0', WHOSUP_RUNTIMES: 'herdr',
  HERDR_BIN: join(root, 'no-herdr'), CLAUDE_PROJECTS_DIR: join(root, 'projects'), OMO_CODING_AGENT_DIR: join(root, 'omo') }
const previous = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]))
Object.assign(process.env, env)
after(() => { for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } rmSync(root, { recursive: true, force: true }) })
const { openDb, setMeta } = await import('../src/db.mjs')
const { createBoardServer, setTailnet, _clearInflight } = await import('../src/board/server.mjs')
const R = await import('../src/board/reboot.mjs')
const { _setBootAt } = await import('../src/runtime/sessions.mjs')

const BOOT = Date.parse('2026-11-28T00:58:29Z')
const BOOT_AT = new Date(BOOT).toISOString()
_setBootAt(BOOT)
const id = (n) => `0000000${n}-0000-4000-8000-000000000000`
const info = { ip4: '100.64.0.2', ips: ['100.64.0.2'], names: ['fixture.ts.net'], dns: 'fixture.ts.net' }
const local = { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1', localPort: 4899 }
const remote = { ...local, localAddress: '100.64.0.2', remoteAddress: '100.64.0.3' }
const item = (over) => ({ ref: `ovis/t${over.id}`, pane: `t${over.id}`, desk: 'core:', desk_label: 'herdr-core', label: `t${over.id}`, provider: 'claude', sid_source: 'pid', class: 'A', reason: null, reasons: [], dup_of: null,
  pre_status: 'idle', conv_cwd: '/w', conv_last_prompt: 'x', conv_last_at: null, cmd: `cd -- '/w' && claude --resume ${over.sid}`, incarnation: '1', state: 'pending', result: null, fail: null, attempts: 0, batch: null, manual: false, kept: false, screen0: 'secret-screen', ...over })

function fixture(t) {
  const db = openDb(':memory:')
  for (const n of [1, 2, 3, 4]) db.prepare(`INSERT INTO session (id, runtime, runtime_ref, provider, provider_session, status, cwd, first_seen, updated_at) VALUES (?, 'herdr-core', ?, 'claude', ?, 'shell', '/w', '', '')`).run(n, `ovis/t${n}`, id(n === 3 ? 1 : n))
  setMeta(db, 'reboot_resume:boot', String(BOOT))
  setMeta(db, 'reboot_resume:plan', JSON.stringify({ boot_at: BOOT_AT, detected_at: BOOT_AT, pre_boot_ok_at: null, downgraded: false, phase: 'idle',
    items: [item({ id: 1, sid: id(1) }), item({ id: 3, sid: id(1), class: 'B', reason: 'duplicate', reasons: ['duplicate'], dup_of: 1 }), item({ id: 2, sid: id(2), class: 'C', reason: 'shell_before_boot', reasons: ['shell_before_boot'], cmd: null }), item({ id: 4, sid: id(4) })] }))
  R._reset()
  // 묶음이 실제 런타임을 부르지 않게: 넣기는 기록만, 판정은 곧바로 열린 것으로
  const typed = []
  R._setOps({ look: async () => ({ t: { pid: 1, created_ms: 1 }, shell: typed.length === 0, sid: id(1), direct: true }), screen: async () => (typed.length ? 'Claude Code' : 'p %'), type: async (ref, text) => { typed.push([ref, text]) }, keys: async () => {},
    portOpen: async () => true, holders: async () => 'free', sleep: async () => { await new Promise((r) => setImmediate(r)) }, now: () => Date.now(), home: '/nowhere' })
  const server = createBoardServer(db)
  setTailnet(info)
  t.after(() => { server.emit('close'); db.close(); setTailnet(null); process.env.WHOSUP_READONLY = '0'; _clearInflight() })
  const request = (path, connection = local, init = {}, owner = undefined) => new Promise((resolve) => {
    const req = Readable.from(init.method === 'POST' ? [Buffer.from(JSON.stringify(init.body ?? {}))] : [])
    Object.assign(req, { url: path, method: init.method ?? 'GET', headers: { host: 'localhost:4899', origin: 'http://localhost:4899', 'content-type': 'application/json', ...init.headers }, socket: connection })
    const res = new EventEmitter()
    let status = 200
    Object.assign(res, { writeHead: (code) => { status = code; return res }, write: () => true, end: (body = '') => { res.emit('finish'); resolve({ status, json: (() => { try { return JSON.parse(String(body)) } catch { return null } })() }) } })
    if (owner === undefined) server.emit('request', req, res); else server.emit('request', req, res, owner)
  })
  return { db, request, typed }
}

test('GET /api/board: recovery 를 싣는다(기준 화면은 빼고). 원격 관찰자에게도 띠는 보이되 명령 줄·폴더는 뺀다', async (t) => {
  const f = fixture(t)
  const r = await f.request('/api/board')
  assert.equal(r.status, 200)
  assert.equal(r.json.recovery.boot_at, BOOT_AT)
  assert.equal(r.json.recovery.mode, 'dry')
  assert.equal(r.json.recovery.items.length, 4)
  assert.ok(!('screen0' in r.json.recovery.items[0]))
  assert.match(r.json.recovery.items[0].cmd, /claude --resume/)
  const o = await f.request('/api/board', remote)
  assert.equal(o.status, 200)
  assert.equal(o.json.recovery.items.length, 4, '원격 읽기 전용 보드도 띠(부팅 시각·분류)는 본다')
  assert.equal(o.json.recovery.items[0].cmd, null)
})

test('보는 사람: 로컬 보드와 소유자(owner_work)의 attn=1 은 세고, 원격 관찰자는 세지 않는다. 탭이 보이기만 한 view=1 은 세지 않는다', async (t) => {
  const f = fixture(t)
  await f.request('/api/board?view=1&attn=1', remote)
  assert.equal(R.viewerPresent(), false)
  await f.request('/api/board?view=1', local)
  assert.equal(R.viewerPresent(), false, '복원된 탭이 떠 있기만 한 것(view=1)은 보는 사람이 아니다')
  await f.request('/api/board?view=1&attn=1', remote, {}, true)
  assert.equal(R.viewerPresent(), true)
})

for (const path of ['/api/recovery/run', '/api/recovery/cancel', '/api/recovery/keep', '/api/recovery/dismiss', '/api/recovery/now', '/api/recovery/pause']) {
  test(`원격 관찰자 POST ${path} → 403, 읽기 전용 보드 → 403`, async (t) => {
    const f = fixture(t)
    const r = await f.request(path, remote, { method: 'POST', body: { ids: [1], boot_at: BOOT_AT, id: 1 } })
    assert.deepEqual([r.status, r.json.code], [403, 'remote_read_only'])
    process.env.WHOSUP_READONLY = '1'
    const ro = await f.request(path, local, { method: 'POST', body: { ids: [1], boot_at: BOOT_AT, id: 1 } })
    assert.deepEqual([ro.status, ro.json.code], [403, 'read_only'])
    assert.deepEqual(f.typed, [])
  })
}

test('POST /api/recovery/run: boot_at 이 이번 부팅과 다르면 409 stale_boot, 아니면 넣고 짝·대상 아님은 refused 로 돌려준다(소유자 원격도 같다)', async (t) => {
  const f = fixture(t)
  const stale = await f.request('/api/recovery/run', local, { method: 'POST', body: { ids: [1], boot_at: '2026-11-01T00:00:00.000Z' } })
  assert.deepEqual([stale.status, stale.json.code], [409, 'stale_boot'])
  const r = await f.request('/api/recovery/run', remote, { method: 'POST', body: { ids: [1, 3, 2], boot_at: BOOT_AT, origin: 'pick' } }, true)
  assert.equal(r.status, 200)
  assert.deepEqual([r.json.queued, r.json.refused], [1, [{ id: 3, code: 'duplicate' }, { id: 2, code: 'not_target' }]])
  await R._waitIdle()
  assert.deepEqual(f.typed.map(([ref]) => ref), ['ovis/t1'])
})

test('POST /api/resume: 대상 아님(C) 칸도 카드에서 손으로 열 수 있다(force 없이). 같은 대화가 다른 칸에서 이미 열렸으면 409 duplicate', async (t) => {
  const f = fixture(t)
  const c = await f.request('/api/resume', local, { method: 'POST', body: { id: 2 } })
  assert.notEqual(c.json?.code, 'not_target', '재부팅 전 셸이던 칸(shell_before_boot)에서도 카드의 이어서 열기·새로 시작이 막히지 않는다')
  _clearInflight()
  assert.equal(R.resumeGuard(f.db, { id: 2 }, null, { boot: BOOT }), null)
  _clearInflight()
  const p = R.currentPlan(f.db); p.items[0].state = 'ok'; setMeta(f.db, 'reboot_resume:plan', JSON.stringify(p))
  const d = await f.request('/api/resume', local, { method: 'POST', body: { id: 3 } })
  assert.deepEqual([d.status, d.json.code], [409, 'duplicate'])
})

test('keep·dismiss·pause: 셸로 두기와 되돌리기, 나중에, 카운트다운 멈추기', async (t) => {
  const f = fixture(t)
  assert.equal((await f.request('/api/recovery/keep', local, { method: 'POST', body: { id: 4, on: true } })).json.kept, true)
  assert.equal(R.currentPlan(f.db).items.find((x) => x.id === 4).state, 'kept')
  assert.equal((await f.request('/api/recovery/keep', local, { method: 'POST', body: { id: 4, on: false } })).json.kept, false)
  assert.equal((await f.request('/api/recovery/keep', local, { method: 'POST', body: { id: 2, on: true } })).status, 409, '대상 아님 칸은 고를 것이 없다')
  assert.equal((await f.request('/api/recovery/dismiss', local, { method: 'POST', body: { on: true } })).json.dismissed, true)
  assert.equal((await f.request('/api/recovery/pause', local, { method: 'POST', body: {} })).json.phase, 'paused')
})
