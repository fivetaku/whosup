#!/usr/bin/env node
// All state and calls belong to a test-owned directory. Never invoke real herdr.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
if (args[0] !== '--session' || !/^whosuptest-guard-\d+$/.test(args[1]) || !process.env.POPUP_GUARD_FIXTURES) {
  throw new Error('fake popup herdr requires an isolated fixture session')
}
const dir = join(process.env.POPUP_GUARD_FIXTURES, args[1])
const stateFile = join(dir, 'state.json')
const state = JSON.parse(readFileSync(stateFile, 'utf8'))
const cmd = args.slice(2)
appendFileSync(join(dir, 'calls.jsonl'), JSON.stringify(cmd) + '\n')
const pane = {
  pane_id: 'w1:p1', cwd: dir,
  terminal_id: state.terminal ?? 'terminal-1',
  agent_session: { value: state.incarnation ?? 'conversation-1' },
  ...(state.status === 'shell' ? {} : { agent: state.agent ?? 'claude', agent_status: state.status }),
}
const reply = (result) => console.log(JSON.stringify({ result }))
const lookup = (cmd[0] === 'pane' && ['get', 'list'].includes(cmd[1])) || (cmd[0] === 'agent' && cmd[1] === 'list')
if (lookup && (state.failLookup === 'all' || state.failLookup === cmd[0])) {
  process.stderr.write('fixture lookup failed\n')
  process.exitCode = 1
} else if (cmd[0] === 'pane' && cmd[1] === 'get') reply({ pane })
else if (cmd[0] === 'pane' && cmd[1] === 'list') reply({ panes: [pane] })
else if (cmd[0] === 'pane' && cmd[1] === 'layout') reply({ layout: { panes: [{ pane_id: pane.pane_id, rect: { width: state.cols ?? 120, height: state.rows ?? 40 } }] } })
else if (cmd[0] === 'terminal' && cmd[1] === 'attach') {
  // Fake attach inside the board's PTY helper: logs its PTY size at start, on every resize and at exit to attach.jsonl,
  // and prints SIZE:<rows>x<cols> so a test can follow it on the stream.
  const note = (kind) => {
    const size = [process.stdout.rows, process.stdout.columns]
    appendFileSync(join(dir, 'attach.jsonl'), JSON.stringify({ pid: process.pid, kind, size }) + '\n')
    if (kind !== 'exit') process.stdout.write(`SIZE:${size[0]}x${size[1]}\r\n`)
  }
  note('start')
  process.stdout.on('resize', () => note('resize'))
  // Ends on a signal or when the helper closes the PTY (and never lingers after a test run).
  const quit = () => { note('exit'); process.exit(0) }
  process.on('SIGTERM', quit).on('SIGHUP', quit)
  process.stdin.on('end', quit).on('error', quit).on('data', (b) => process.stdout.write(`IN:${b.toString('hex')}\r\n`)).resume()
}
else if (cmd[0] === 'agent' && cmd[1] === 'list') reply({ agents: state.status === 'shell' ? [] : [pane] })
else if (cmd[0] === 'pane' && cmd[1] === 'read') {
  if (state.failScreen) { process.stderr.write('fixture screen read failed\n'); process.exitCode = 1 }
  else console.log(state.screen ?? (state.lastText ? `\u276f ${state.lastText}` : '\u276f '))
} else if (cmd[0] === 'pane' && ['send-text', 'send-keys'].includes(cmd[1])) {
  if (cmd[1] === 'send-text') {
    state.lastText = cmd[3]
    if (state.afterTextStatus) state.status = state.afterTextStatus
  }
  if (state.afterWriteScreen !== undefined) state.screen = state.afterWriteScreen
  if (state.afterWriteIncarnation) state.incarnation = state.afterWriteIncarnation
  // Finish the chip's post-Enter screen wait without a fixed test sleep.
  if (cmd[1] === 'send-keys' && cmd[3] === 'enter' && state.lastText === '/effort ultracode on') {
    state.screen = '\u2500\u2500\u2500 high \u00b7 ultracode \u00b7 \u2500\u2500\u2500\n\u276f '
  }
  writeFileSync(stateFile, JSON.stringify(state))
  reply({})
} else {
  throw new Error(`unhandled fake herdr command: ${JSON.stringify(cmd)}`)
}
