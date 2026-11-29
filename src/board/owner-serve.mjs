import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { inTailnet } from './tailnet.mjs'

export const ownerServeWanted = (env = process.env) => ['WHOSUP_OWNER_SERVE_PORT', 'WHOSUP_OWNER_SERVE_ORIGIN', 'WHOSUP_OWNER_SERVE_KEY'].some((k) => env[k] !== undefined)

export function ownerServeConfig(env, info, boardPort) {
  const { WHOSUP_OWNER_SERVE_PORT: port, WHOSUP_OWNER_SERVE_ORIGIN: origin, WHOSUP_OWNER_SERVE_KEY: key } = env
  if (!/^[1-9]\d{0,4}$/.test(port || '') || +port > 65535 || +port === boardPort || !/^(?:[0-9a-f]{2}){32,}$/i.test(key || '')) return null
  let url
  try { url = new URL(origin) } catch { return null }
  if (url.protocol !== 'https:' || url.origin !== origin || !/^(?:[a-z0-9-]+\.){2,}ts\.net$/.test(url.hostname) || url.hostname !== info?.dns) return null
  return { port: +port, origin, host: url.host, dns: url.hostname, prefix: Buffer.from('/' + key) }
}

const loopback = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'

// This wrapper is ONLY installed on its own 127.0.0.1 listener. Never infer its
// provenance on the ordinary board listener, even if every header is present.
export function createOwnerServeListener(config, lookup, dispatch) {
  return createServer(async (req, res) => {
    const deny = () => { res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end('{"error":"access denied"}') }
    const raw = req.url || ''
    const n = config.prefix.length
    const supplied = Buffer.from(raw.slice(0, n))
    if (!loopback(req.socket.localAddress) || !loopback(req.socket.remoteAddress)
      || raw[n] !== '/' || supplied.length !== n || !timingSafeEqual(config.prefix, supplied)) return deny()
    req.url = raw.slice(n)
    const h = req.headers, distinct = req.headersDistinct
    if (['host', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for', 'origin', 'sec-fetch-site', 'tailscale-user-login'].some((k) => distinct[k]?.length > 1)
      || h.forwarded !== undefined || h['tailscale-funnel-request'] !== undefined
      || h.host !== config.host || h['x-forwarded-host'] !== config.host || h['x-forwarded-proto'] !== 'https'
      || typeof h['x-forwarded-for'] !== 'string' || !isIP(h['x-forwarded-for']) || !inTailnet(h['x-forwarded-for'])
      || (h.origin !== undefined || req.method !== 'GET') && h.origin !== config.origin
      || h['sec-fetch-site'] !== undefined && !['same-origin', 'none'].includes(String(h['sec-fetch-site']))) return deny()
    // Re-read identity instead of granting writes indefinitely on a startup
    // snapshot. Tailnet disconnect, retag, logout and account changes revoke it.
    let info
    try { info = await lookup() } catch { return deny() }
    if (info?.dns !== config.dns) return deny()
    const owner = Boolean(info.ownerLogin && h['tailscale-user-login'] === info.ownerLogin)
    return dispatch(req, res, owner)
  })
}
