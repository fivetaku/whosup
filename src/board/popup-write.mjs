import * as popup from './popup.mjs'
import { createHash } from 'node:crypto'

const refusedCodes = new Set(['prompt_blocked', 'no_agent', 'state_unknown', 'working', 'prompt_changed', 'not_found', 'not_asking', 'bad_choice', 'draft'])

/**
 * The popup operations validate their inputs before accepting them. Only their
 * accepted fields enter the audit payload; never copy the request or images.
 * @typedef {{ readonly id: number, readonly text?: string, readonly enter?: boolean,
 * readonly images?: string[], readonly key?: string, readonly choice?: number,
 * readonly cancel?: boolean, readonly question_key?: string, readonly screen_gen?: string,
 * readonly kind?: string, readonly value?: unknown, readonly request_id?: string }} Input
 */

// Process-local replay protection, isolated by database and the requested target.
// Keep pending entries until settlement and recent outcomes for five minutes.
// At capacity refuse NEW operations rather than evicting an unexpired receipt.
const RECENT_MS = 5 * 60 * 1000
const MAX_REQUESTS = 1024
/** @type {WeakMap<object, Map<string, { readonly fingerprint: string,
 * readonly result: ReturnType<typeof dispatchPopup>, expires: number }>>} */
const requests = new WeakMap()

/**
 * @param {ReturnType<typeof import('../db.mjs').openDb>} db
 * @param {'send' | 'key' | 'answer' | 'control'} operation
 * @param {Input} body
 */
export async function writePopup(db, operation, body) {
  // Older clients remain supported, but cannot get replay protection without an ID.
  if (body.request_id === undefined) return dispatchPopup(db, operation, body)
  if (!Number.isInteger(body.id) || typeof body.request_id !== 'string'
    || !/^[A-Za-z0-9_-]{16,128}$/.test(body.request_id)) {
    return { status: 400, body: { ok: false, code: 'bad_request' } }
  }
  let cache = requests.get(db)
  if (!cache) { cache = new Map(); requests.set(db, cache) }
  const now = Date.now()
  for (const [key, entry] of cache) if (entry.expires <= now) cache.delete(key)
  // The request ID belongs to a gesture, not its contents. Store only a digest,
  // never raw text/images. Changing operation or payload under that ID is a conflict.
  const fingerprint = createHash('sha256').update(JSON.stringify([
    operation, body.text, body.enter, body.images, body.key, body.choice,
    body.cancel, body.question_key, body.screen_gen, body.kind, body.value,
  ])).digest('hex')
  const key = JSON.stringify([body.id, body.request_id])
  const previous = cache.get(key)
  if (previous) {
    if (previous.fingerprint !== fingerprint) return { status: 409, body: { ok: false, code: 'request_conflict' } }
    return previous.result
  }
  if (cache.size >= MAX_REQUESTS) return { status: 429, body: { ok: false, code: 'request_window_full' } }
  const entry = {
    fingerprint, expires: Infinity,
    result: dispatchPopup(db, operation, body).finally(() => { entry.expires = Date.now() + RECENT_MS }),
  }
  // dispatchPopup reaches its first await before returning; this synchronous claim
  // happens before another HTTP handler can dispatch the same operation.
  cache.set(key, entry)
  return entry.result
}

/**
 * @param {ReturnType<typeof import('../db.mjs').openDb>} db
 * @param {'send' | 'key' | 'answer' | 'control'} operation
 * @param {Input} body
 */
async function dispatchPopup(db, operation, body) {
  const t = popup.targetOf(db, body.id)
  if (!('row' in t)) return { status: t.error === 'bad_request' ? 400 : 409, body: { ok: false, code: t.error } }
  let result
  let payload
  const kind = operation === 'send' ? 'text' : operation
  try {
    switch (operation) {
      case 'send':
        result = await popup.sendText(t, body.text ?? '', body.enter === true, body.images || [])
        if (result.ok) payload = { kind, text: (body.text ?? '').slice(0, 500) }
        break
      case 'key':
        result = await popup.sendKey(t, body.key, body.screen_gen ?? null)
        if (result.ok) payload = { kind, key: body.key }
        break
      case 'answer':
        result = await popup.answer(t, body)
        // answer accepts only a bound ordinary question, never client ask_kind.
        if (result.ok) payload = { kind, question_key: body.question_key, ask_kind: 'question', confirmed: result.confirmed,
          ...(body.cancel === true ? { key: 'esc' } : { choice: body.choice }) }
        break
      case 'control':
        result = await popup.control(t, t.row, String(body.kind || ''), body.value)
        if (result.ok) payload = { kind, control: body.kind }
        break
      default: {
        /** @type {never} */
        const unreachable = operation
        throw new TypeError(`Unknown popup operation: ${unreachable}`)
      }
    }
  } catch {
    // This HTTP boundary must not retain subprocess errors containing raw input
    // in a replay outcome. Dispatch may have partially succeeded; never resend.
    return { status: 409, body: { ok: false, code: 'pane_error' } }
  }
  const status = result.ok ? 200 : operation !== 'control' && ['bad_request', 'bad_choice'].includes(result.code) ? 400 : 409
  if (!result.ok && (refusedCodes.has(result.code) || (t.row.runtime === 'herdr-core' && ['unsupported', 'no_session'].includes(result.code)))) payload = { kind, code: result.code }
  if (payload) {
    try {
      db.prepare("INSERT INTO event (session_id, at, field, before, after, source) VALUES (?, ?, ?, NULL, ?, 'owner')")
        .run(t.row.id, new Date().toISOString(), result.ok ? 'owner_input' : 'owner_input_refused', JSON.stringify(payload))
    } catch (err) {
      // The terminal write already happened. Preserve its result so the client
      // cannot mistake an audit outage for a retryable input failure.
      process.emitWarning(err instanceof Error ? 'Owner input audit storage failed' : 'Owner input audit storage threw a non-Error', { code: 'owner_audit_failed' })
      return { status, body: { ...result, audit: { ok: false, code: 'audit_failed' } } }
    }
  }
  return { status, body: result }
}
