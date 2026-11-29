import { inTailnet, peerOwnedBy, tailnetHostOk, tailnetOriginOk, tailnetPeerOk } from './tailnet.mjs'

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/
let tailnet = null
// owner: { lookup, whois } — how the direct tailnet listener recognizes the node owner's own devices (directOwner).
// Without it (tests, or the listener off) a direct tailnet connection is never the owner.
let ownerCheck = null
const peers = new Map()   // peer address → { at, owner: Promise<boolean> }
export const setTailnet = (info, owner = null) => { tailnet = info || null; ownerCheck = owner; peers.clear() }
export const hostOk = (req) => LOCAL_HOST.test(req.headers.host || '') || (!!tailnet && tailnetHostOk(tailnet, req.headers.host) && tailnetPeerOk(req))
export const readonly = () => process.env.WHOSUP_READONLY === '1'

export function sameOrigin(req) {
  const origin = req.headers.origin
  const port = req.socket.localPort
  return !origin || origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}` || tailnetOriginOk(tailnet, origin, port)
}

const loopback = (address) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)
// Both endpoints must establish a local connection. The shared tailnet handler
// cannot acquire write authority from client-selected Host or Origin headers.
// Proxy metadata only removes authority; it never proves a trusted local caller.
export function remoteRequest(req) {
  return !loopback(req.socket.localAddress) || !loopback(req.socket.remoteAddress)
    || !LOCAL_HOST.test(req.headers.host || '')
    || Object.keys(req.headers).some((name) => name === 'forwarded' || name.startsWith('x-forwarded-') || name.startsWith('tailscale-'))
    || Boolean(req.headers.origin && tailnetOriginOk(tailnet, req.headers.origin, req.socket.localPort))
}

// A connection that arrived on this node's own tailnet address comes from the
// tailnet address WireGuard authenticated, never from a header. It is the owner
// only when `tailscale whois` names an untagged device of the login that owns
// this (untagged) node. Both answers are re-read at most every PEER_TTL_MS so
// logout, retagging or an account change revokes it; any error stays read-only.
const PEER_TTL_MS = 30_000
const plain = (a) => String(a || '').replace(/^::ffff:/i, '')
export function directOwner(req) {
  if (!tailnet || !ownerCheck) return Promise.resolve(false)
  const local = plain(req.socket.localAddress), peer = plain(req.socket.remoteAddress)
  if (!tailnet.ips.includes(local) || !inTailnet(peer)) return Promise.resolve(false)
  const now = Date.now()
  for (const [ip, hit] of peers) if (now - hit.at >= PEER_TTL_MS) peers.delete(ip)
  const hit = peers.get(peer)
  if (hit) return hit.owner
  const { lookup, whois } = ownerCheck
  const owner = Promise.all([lookup(), whois(peer)])
    .then(([info, who]) => Boolean(info?.ips?.includes(local)) && peerOwnedBy(who, info.ownerLogin))
    .catch(() => false)
  peers.set(peer, { at: now, owner })
  return owner
}

const popupReads = new Set(['/api/term/screen', '/api/term/state', '/api/term/chat', '/api/term/commands'])
const remoteReads = new Set(['/', '/api/health', '/api/events', '/api/board', '/api/autoconf', '/api/settings', ...popupReads])
const homeReads = new Set(['/api/folders', '/api/dirs'])
// A verified owner works like a local user. Only routes whose effect is on the
// server computer's own screen stay closed: warming a click (it prepares
// raising a terminal window) and launching the Ovis app. Raising itself is off
// for every remote request (server.mjs).
const ownerRefused = new Set(['/api/warm', '/api/ovis/start'])
// streamLive attaches a PTY and can resize the real terminal: it is not a read.
// New routes stay closed to remote viewers until their observation-only contract is established.
export function readOnlyCode(req, pathname, remote, ownerWork = false) {
  if (readonly() && (req.method !== 'GET' || pathname === '/api/warm'
    || homeReads.has(pathname)
    || (pathname.startsWith('/api/term/') && !popupReads.has(pathname)))) return 'read_only'
  if (remote && (ownerWork ? ownerRefused.has(pathname) : !(req.method === 'GET' && remoteReads.has(pathname)))) return 'remote_read_only'
  return null
}
