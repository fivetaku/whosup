// 테일스케일로 보드 열기(WHOSUP_TAILSCALE=1): 받을 주소·이름·출발지 판단(src/board/tailnet.mjs)과 서버 문(host·origin).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inTailnet, peerOwnedBy, tailnetHostOk, tailnetOriginOk, tailnetPeerOk, tailnetWanted } from '../src/board/tailnet.mjs'
import { sameOrigin, setTailnet } from '../src/board/server.mjs'
import { directOwner, readOnlyCode } from '../src/board/request-policy.mjs'

const info = { ip4: '100.101.102.103', ips: ['100.101.102.103', 'fd7a:115c:a1e0::ab12:cd34'], names: ['board-host.tailnet-example.ts.net', 'board-host'], dns: 'board-host.tailnet-example.ts.net' }
const req = (host, remote, origin, localPort = 4899) => ({ headers: { host, ...(origin ? { origin } : {}) }, socket: { remoteAddress: remote, localPort } })

test('켜기: WHOSUP_TAILSCALE 가 1·on·true 일 때만, 기본은 꺼짐', () => {
  assert.equal(tailnetWanted({}), false); assert.equal(tailnetWanted({ WHOSUP_TAILSCALE: '0' }), false)
  for (const v of ['1', 'on', 'TRUE', 'yes']) assert.equal(tailnetWanted({ WHOSUP_TAILSCALE: v }), true)
})
test('출발지: 테일넷(100.64/10·fd7a:115c:a1e0::/48)과 이 기기 안만 받고, LAN·공인 주소는 거절', () => {
  for (const a of ['100.64.0.1', '100.110.20.30', '::ffff:100.88.1.2', 'fd7a:115c:a1e0::1']) assert.ok(inTailnet(a), a)
  for (const a of ['100.63.255.255', '100.128.0.1', '192.168.0.10', '10.0.0.2', '8.8.8.8', 'fe80::1']) assert.ok(!inTailnet(a), a)
  assert.ok(tailnetPeerOk(req('x', '127.0.0.1'))); assert.ok(!tailnetPeerOk(req('x', '192.168.0.10')))
})
test('Host: 이 기기의 테일넷 주소·MagicDNS 이름만, 다른 이름은 거절', () => {
  for (const h of ['100.101.102.103:4899', 'board-host:4899', 'board-host.tailnet-example.ts.net', '[fd7a:115c:a1e0::ab12:cd34]:4899']) assert.ok(tailnetHostOk(info, h), h)
  for (const h of ['evil.com', '100.101.102.104:4899', 'board-host.evil.com', '']) assert.ok(!tailnetHostOk(info, h), h)
  assert.equal(tailnetHostOk(null, '100.101.102.103:4899'), false)
})
test('Origin: 같은 포트의 테일넷 http, Serve 의 https://<이름>, 다른 곳은 거절. 끄면(null) 예전처럼 127.0.0.1·localhost 만', () => {
  assert.ok(tailnetOriginOk(info, 'http://100.101.102.103:4899', 4899)); assert.ok(tailnetOriginOk(info, 'https://board-host.tailnet-example.ts.net', 4899))
  assert.ok(!tailnetOriginOk(info, 'http://100.101.102.103:4900', 4899)); assert.ok(!tailnetOriginOk(info, 'https://evil.com', 4899)); assert.ok(!tailnetOriginOk(info, 'http://board-host.evil.com:4899', 4899))
  setTailnet(null)
  assert.ok(sameOrigin(req('127.0.0.1:4899', '127.0.0.1', 'http://127.0.0.1:4899'))); assert.ok(!sameOrigin(req('x', '100.1.1.1', 'http://100.101.102.103:4899')))
  setTailnet(info)
  assert.ok(sameOrigin(req('x', '100.1.1.1', 'http://100.101.102.103:4899'))); assert.ok(!sameOrigin(req('x', '100.1.1.1', 'http://evil.com:4899')))
  setTailnet(null)
})

const whoisOf = (login, node = {}) => ({ Node: { User: 17, Tags: null, ...node }, UserProfile: { ID: 17, LoginName: login } })
test('소유자 기기: whois 가 같은 로그인의 태그 없는 노드일 때만', () => {
  assert.equal(peerOwnedBy(whoisOf('me@github'), 'me@github'), true)
  assert.equal(peerOwnedBy(whoisOf('me@github', { Tags: [] }), 'me@github'), true)
  for (const [who, login] of [[whoisOf('other@example.com'), 'me@github'], [whoisOf('me@github', { Tags: ['tag:ci'] }), 'me@github'],
    [whoisOf('me@github', { User: 18 }), 'me@github'], [whoisOf('ME@github'), 'me@github'], [whoisOf('me@github', { User: '17' }), 'me@github'],
    [null, 'me@github'], [{ Node: { User: 17 } }, 'me@github'], [whoisOf('me@github'), null], [whoisOf(''), '']]) assert.equal(peerOwnedBy(who, login), false, JSON.stringify([who, login]))
})

test('테일넷 직접 연결: 이 노드 소유자의 기기만 소유자이고, 다른 사람·태그·오류·다른 리스너는 아니다. 답은 30초 안에서만 다시 쓴다', async (t) => {
  const book = { '100.88.1.2': whoisOf('me@github'), '100.77.3.4': whoisOf('friend@example.com'), '100.120.0.9': whoisOf('me@github', { Tags: ['tag:ci'] }) }
  const asked = []
  let owner = 'me@github'
  setTailnet(info, { lookup: async () => ({ ...info, ownerLogin: owner }), whois: async (ip) => { asked.push(ip); if (ip === '100.99.0.1') throw new Error('cli failed'); return book[ip] ?? null } })
  t.after(() => setTailnet(null))
  const conn = (remoteAddress, localAddress = '100.101.102.103') => ({ headers: {}, socket: { localAddress, remoteAddress } })
  assert.equal(await directOwner(conn('100.88.1.2')), true)
  assert.equal(await directOwner(conn('::ffff:100.88.1.2')), true)
  for (const ip of ['100.77.3.4', '100.120.0.9', '100.99.0.1', '100.100.1.1']) assert.equal(await directOwner(conn(ip)), false, ip)
  assert.equal(await directOwner(conn('100.88.1.2', '127.0.0.1')), false, 'not the tailnet listener')
  assert.equal(await directOwner(conn('192.168.0.10')), false, 'not a tailnet source')
  assert.deepEqual(asked, ['100.88.1.2', '100.77.3.4', '100.120.0.9', '100.99.0.1', '100.100.1.1'])
  // After the cache window the answer is read again: an account change on this node revokes the owner.
  owner = 'someone-else@github'
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 30_000)
  assert.equal(await directOwner(conn('100.88.1.2')), false)
  setTailnet(info)
  assert.equal(await directOwner(conn('100.88.1.2')), false, 'without an owner check nobody is the owner')
})

test('요청 정책: 원격 보기는 관찰만, 원격 소유자는 로컬처럼 쓰되 서버 화면에만 있는 두 길은 닫힌다', () => {
  const code = (method, path, ownerWork) => readOnlyCode({ method }, path, true, ownerWork)
  for (const [method, path] of [['POST', '/api/term/send'], ['POST', '/api/term/key'], ['POST', '/api/term/control'], ['POST', '/api/term/upload'], ['POST', '/api/stt'],
    ['GET', '/api/term/stream'], ['POST', '/api/term/input'], ['GET', '/api/term/files'], ['POST', '/api/settings'], ['POST', '/api/desk'], ['POST', '/api/close'], ['GET', '/api/folders']]) {
    assert.equal(code(method, path, false), 'remote_read_only', path)
    assert.equal(code(method, path, true), null, path)
  }
  for (const [method, path] of [['GET', '/api/warm'], ['POST', '/api/ovis/start']]) assert.equal(code(method, path, true), 'remote_read_only', path)
  assert.equal(code('GET', '/api/board', false), null)
})
