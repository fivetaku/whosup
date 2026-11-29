import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { request } from 'node:http'
import { createServer } from 'node:net'

export const dns = 'desk.fixture.ts.net', host = dns + ':8443', origin = 'https://' + host
export const login = 'fixture-owner@github'
const close = (server) => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))

export async function ownerFixture(t, db, options = {}) {
  // Import after the caller has isolated HOME, runtime and state directories.
  const { startBoard } = await import('../src/board/server.mjs')
  const key = randomBytes(32).toString('hex')
  const status = { dns, names: [dns], ips: ['100.64.0.2'], ip4: '100.64.0.2', ownerLogin: login }
  const env = { WHOSUP_TAILSCALE: '0', WHOSUP_OWNER_SERVE_ORIGIN: origin, WHOSUP_OWNER_SERVE_KEY: key, WHOSUP_OWNER_SERVE_PORT: '' }
  const prev = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]))
  Object.assign(process.env, env)
  t.after(() => { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } })
  let board
  // Production rejects port zero. Ask the kernel for a free port; if another
  // process claims it during handover, retry only that explicit collision.
  for (let i = 0; i < 8; i++) {
    const slot = createServer()
    await new Promise((resolve, reject) => slot.once('error', reject).listen(0, '127.0.0.1', resolve))
    process.env.WHOSUP_OWNER_SERVE_PORT = String(slot.address().port)
    await close(slot)
    board = await startBoard(db, { port: 0, lookupTailnet: async () => status, ...options })
    if (board.ownerServeError !== 'EADDRINUSE') break
    await close(board)
  }
  assert.ok(board.ownerServePort, board.ownerServeError)
  t.after(() => close(board))
  const headers = { host, 'x-forwarded-host': host, 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.0.3', 'tailscale-user-login': login }
  const call = (path, opts = {}) => new Promise((resolve, reject) => {
    const h = { ...headers, ...(opts.body !== undefined && { origin, 'content-type': 'application/json' }), ...opts.headers }
    for (const k of Object.keys(h)) if (h[k] === undefined) delete h[k]
    const req = request({ hostname: '127.0.0.1', port: opts.direct ? board.address().port : board.ownerServePort,
      path: (opts.prefix ?? '/' + key) + path, method: opts.body === undefined ? 'GET' : 'POST', headers: h, agent: false, signal: AbortSignal.timeout(10000) }, (res) => {
      let text = ''
      res.setEncoding('utf8').on('data', (s) => { text += s }).on('error', reject).on('end', () => {
        assert.ok(!text.includes(key), 'the proxy capability is not returned')
        resolve({ status: res.statusCode, body: JSON.parse(text) })
      })
    })
    req.on('error', reject).end(opts.body === undefined ? undefined : JSON.stringify(opts.body))
  })
  return { call, status, key }
}
