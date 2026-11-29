// 테일스케일로 보드 열기(선택, 기본 꺼짐). WHOSUP_TAILSCALE=1 이면 127.0.0.1 말고도 이 기기의 테일스케일 주소에서 보드를 연다.
// 신뢰 범위: 테일넷 주소(100.64.0.0/10 · fd7a:115c:a1e0::/48)에서 온 연결과, 이 기기 테일스케일 이름(MagicDNS)·주소로 부른 요청만 받는다.
// 그 밖의 주소(공유기 LAN·공인 IP)에는 열지 않는다(0.0.0.0에 묶지 않는다). Tailscale Serve(https://<이름>.ts.net)가 127.0.0.1로 넘겨 주는 요청도 받는다 —
// 보드 포트로 온 Serve 요청은 읽기 전용이고, 소유자 전용 Serve 리스너(owner-serve.mjs, WHOSUP_OWNER_SERVE_*)가 확인한 이 노드 소유자의
// 요청만 소유자로 본다. 전달 헤더는 쓰기 권한의 근거로 신뢰하지 않는다. 테일넷 주소로 직접 온 연결은 그 출발 주소(WireGuard 가 인증한다)를
// `tailscale whois` 로 물어, 이 노드 소유자의 태그 없는 기기면 소유자로 본다(request-policy.mjs directOwner).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

const MAC_APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
const CLI = ['tailscale', MAC_APP_CLI, '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', '/usr/bin/tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']

export const tailnetWanted = (env = process.env) => /^(1|on|true|yes)$/i.test(String(env.WHOSUP_TAILSCALE || '').trim())

const run = (bin, args) => new Promise((resolve) => {
  // Without TERM the macOS app bundle tries to start its GUI, even for `status --json`.
  const env = bin === MAC_APP_CLI && process.env.TERM === undefined ? { ...process.env, TERM: 'dumb' } : process.env
  try { execFile(bin, args, { env, timeout: 4000, maxBuffer: 4 << 20 }, (err, out) => resolve(err ? null : String(out))) } catch { resolve(null) }
})

// Resolve the node's owner, not the active operator, display name or first user
// in the tailnet. Lossy numeric IDs must never select a different account.
export function ownerLogin(status) {
  const self = status?.Self
  if (status?.BackendState !== 'Running' || !self || (self.Tags != null && !(Array.isArray(self.Tags) && !self.Tags.length))) return null
  const id = self.UserID
  const validId = (v) => typeof v === 'number' ? Number.isSafeInteger(v) && v > 0 : typeof v === 'string' && /^[1-9]\d*$/.test(v)
  if (!validId(id)) return null
  const users = status.User
  const user = users?.[String(id)], login = user?.LoginName
  if (!validId(user?.ID) || String(user.ID) !== String(id) || typeof login !== 'string' || !/^[\x21-\x2b\x2d-\x7e]+$/.test(login)) return null
  return Object.values(users).filter((u) => typeof u?.LoginName === 'string' && u.LoginName.toLowerCase() === login.toLowerCase()).length === 1 ? login : null
}

// 처음으로 JSON 을 돌려준 테일스케일 CLI 의 답. 어느 것도 답하지 못하면 null.
async function cliJson(args) {
  for (const bin of CLI) {
    if (bin.includes('/') || bin.includes('\\')) { if (!existsSync(bin)) continue }
    const out = await run(bin, args); if (!out) continue
    try { return JSON.parse(out) } catch { continue }
  }
  return null
}

// 이 기기의 테일스케일 주소·이름. 테일스케일이 없거나 꺼져 있으면 null.
export async function tailnetInfo() {
  const d = await cliJson(['status', '--json']); if (!d) return null
  const self = d.Self || {}, ips = (self.TailscaleIPs || []).filter(Boolean)
  if (!ips.length || d.BackendState && d.BackendState !== 'Running') return null
  const dns = String(self.DNSName || '').replace(/\.$/, '').toLowerCase()
  const names = [dns, dns.split('.')[0]].filter(Boolean)
  return { ip4: ips.find((x) => !x.includes(':')) || null, ips, names, dns, ownerLogin: ownerLogin(d) }
}

const plain = (a) => String(a || '').replace(/^::ffff:/i, '')
// 테일넷 주소의 노드와 그 노드의 사용자(`tailscale whois --json`). 모르는 주소·CLI 없음이면 null.
export const tailnetWhois = (addr) => cliJson(['whois', '--json', plain(addr)])
// whois 의 노드가 login 계정의 태그 없는 기기인가. 태그 노드는 사용자 기기가 아니고, 노드의 User 와 프로필 ID 가 어긋나면 믿지 않는다.
export function peerOwnedBy(whois, login) {
  const node = whois?.Node, user = whois?.UserProfile
  if (typeof login !== 'string' || !login || !node || !user || (node.Tags != null && !(Array.isArray(node.Tags) && !node.Tags.length))) return false
  const validId = (v) => Number.isSafeInteger(v) && v > 0
  return validId(node.User) && node.User === user.ID && user.LoginName === login
}
export function inTailnet(addr) {
  const a = plain(addr)
  const m = a.match(/^(\d+)\.(\d+)\.\d+\.\d+$/)
  if (m) return Number(m[1]) === 100 && Number(m[2]) >= 64 && Number(m[2]) <= 127
  return /^fd7a:115c:a1e0:/i.test(a)
}
const hostName = (h) => { const s = String(h || '').toLowerCase(); return s.startsWith('[') ? s.slice(0, s.indexOf(']') + 1) : s.replace(/:\d+$/, '') }

// 이 요청의 Host 가 테일넷 쪽으로 받을 이름인가(주소·MagicDNS 이름).
export function tailnetHostOk(info, host) {
  if (!info) return false
  const h = hostName(host)
  return info.names.includes(h) || info.ips.some((ip) => h === ip || h === `[${ip}]`)
}
// 연결이 받아도 되는 곳에서 왔는가: 테일넷 주소, 또는 이 기기 안(Serve 가 넘겨 준 요청).
export function tailnetPeerOk(req) {
  const r = plain(req.socket.remoteAddress)
  return inTailnet(r) || r === '127.0.0.1' || r === '::1'
}
// 변경 요청의 Origin: 같은 포트의 테일넷 주소·이름(http), 또는 Serve 의 https://<이름>(포트 무관).
export function tailnetOriginOk(info, origin, port) {
  if (!info || !origin) return false
  let u; try { u = new URL(origin) } catch { return false }
  const h = u.hostname.toLowerCase()
  if (u.protocol === 'https:') return info.names.includes(h)
  if (u.protocol !== 'http:' || Number(u.port || 80) !== Number(port)) return false
  return info.names.includes(h) || info.ips.some((ip) => h === ip || h === `[${ip}]`)
}
