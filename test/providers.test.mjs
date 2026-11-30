import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_CAPS, capsOf, providerOf, transcriptOf } from '../src/board/providers/index.mjs'
import * as claude from '../src/board/providers/claude.mjs'
import * as omo from '../src/board/providers/omo.mjs'
import * as codex from '../src/board/providers/codex.mjs'

const FLAGS = ['chat', 'stats', 'ask', 'commands', 'model', 'control']
const all = (on) => Object.fromEntries(FLAGS.map((k) => [k, on]))

test('providerOf maps each known provider to its adapter', () => {
  assert.equal(providerOf({ provider: 'claude' }), claude)
  assert.equal(providerOf({ provider: 'omo' }), omo)
  assert.equal(providerOf({ provider: 'codex' }), codex)
})

test('Claude has every flag; OMO has chat, stats, ask, commands and model; Codex has commands and model (chat and stats only on a confirmed row)', () => {
  assert.deepEqual({ ...capsOf({ provider: 'claude' }) }, all(true))
  assert.deepEqual({ ...capsOf({ provider: 'omo' }) }, { ...all(true), control: false })
  assert.deepEqual({ ...capsOf({ provider: 'codex' }) }, { ...all(false), commands: true, model: true })
  for (const fn of ['chatFromLines', 'metaFromLines', 'askFromScreen', 'listCommands', 'modelFromLines', 'effortFromLines']) assert.equal(typeof claude[fn], 'function', fn)
})

test('an unknown provider, a shell row or no row gets every flag off without throwing', () => {
  for (const row of [{ provider: 'gemini' }, { provider: 'toString' }, { provider: '__proto__' }, { provider: null }, {}, null, undefined]) {
    assert.equal(providerOf(row), null)
    assert.deepEqual({ ...capsOf(row) }, all(false))
    assert.equal(transcriptOf(row), null)
  }
  assert.ok(Object.isFrozen(NO_CAPS))
})

test('transcriptOf finds the Claude log through the sessions resolver', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'whosup-providers-'))
  const before = process.env.CLAUDE_PROJECTS_DIR
  process.env.CLAUDE_PROJECTS_DIR = join(root, 'projects')
  t.after(() => { if (before === undefined) delete process.env.CLAUDE_PROJECTS_DIR; else process.env.CLAUDE_PROJECTS_DIR = before })
  const sid = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d'
  mkdirSync(join(root, 'projects', '-work'), { recursive: true })
  const file = join(root, 'projects', '-work', `${sid}.jsonl`)
  writeFileSync(file, '')
  assert.equal(transcriptOf({ provider: 'claude', provider_session: sid }), file)
  assert.equal(transcriptOf({ provider: 'claude', provider_session: null }), null)
})
