// OMO·Codex 의 '/' 목록: 고르면 그 에이전트가 알아듣는 글로 넣는다(rig 23 실측).
//   OMO   프롬프트 틀 ~/.omo/agent/prompts/<이름>.md → /<이름>, 스킬 ~/.omo/agent/skills/*/SKILL.md·<세션 폴더>/.agents/skills → /skill:<이름>
//   Codex 내장 명령만. Codex 0.172 는 ~/.codex/prompts 를 읽지 않아('/prompts:<이름>' 을 모른다) 그 파일은 넣지 않는다.
// 실제 폴더를 읽지 않게 OMO_CODING_AGENT_DIR·CODEX_HOME 을 임시 폴더로 잡는다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'whosup-cmds-'))
process.env.OMO_CODING_AGENT_DIR = join(root, 'omo')
process.env.CODEX_HOME = join(root, 'codex')
const omo = await import('../src/board/providers/omo.mjs')
const codex = await import('../src/board/providers/codex.mjs')
const { capsOf } = await import('../src/board/providers/index.mjs')
const popup = await import('../src/board/popup.mjs')

const put = (path, text) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text) }
const proj = join(root, 'proj')
put(join(root, 'omo/skills/alpha/SKILL.md'), '---\nname: alpha-skill\ndescription: "Use when \\"alpha\\" is asked"\n---\n\n# Alpha\n')
put(join(root, 'omo/skills/beta/SKILL.md'), '---\ndescription: >\n  folded\n  text\n---\nbody\n')
put(join(root, 'omo/skills/nodesc/SKILL.md'), '---\nname: nodesc\n---\nOMO does not load a skill without a description.\n')
put(join(root, 'omo/skills/empty/README.md'), 'no SKILL.md here\n')
put(join(root, 'omo/skills/loose.md'), '---\nname: loose\ndescription: not a skill folder\n---\n')
put(join(root, 'omo/prompts/review.md'), "---\ndescription: 'Review it'\nargument-hint: \"[pr]\"\n---\nReview $ARGUMENTS\n")
put(join(root, 'omo/prompts/plain.md'), '\nFirst body line\nsecond\n')
put(join(root, 'omo/prompts/notes.txt'), 'not a prompt\n')
put(join(proj, '.agents/skills/local/SKILL.md'), '---\nname: local\ndescription: Project skill\n---\n')
put(join(proj, '.agents/skills/beta-copy/SKILL.md'), '---\nname: beta\ndescription: same name as a global skill\n---\n')
put(join(root, 'codex/prompts/fix-it.md'), '---\ndescription: Fix the bug\n---\nFix $1\n')   // Codex 0.172 가 읽지 않는 옛 저장 프롬프트
put(join(root, 'codex/prompts/bare.md'), 'Just the body\n')

const OMO_LIST = [
  { name: 'plain', desc: 'First body line', kind: 'prompt' },
  { name: 'review', desc: 'Review it', kind: 'prompt' },
  { name: 'skill:alpha-skill', desc: 'Use when "alpha" is asked', kind: 'skill' },
  { name: 'skill:beta', desc: 'folded text', kind: 'skill' },
  { name: 'skill:local', desc: 'Project skill', kind: 'skill' },
]

test('OMO list: prompt templates as /<name>, skills (agent dir and the session folder) as /skill:<name>', () => {
  assert.equal(capsOf({ provider: 'omo' }).commands, true)
  assert.deepEqual(omo.listCommands({ provider: 'omo', cwd: proj }), OMO_LIST)
  assert.deepEqual(popup.listCommands({ provider: 'omo', cwd: proj }), { ok: true, commands: OMO_LIST })
})

test('Codex list: built-in commands Codex 0.172 knows, never ~/.codex/prompts files, whether or not the row has a confirmed transcript', () => {
  assert.equal(capsOf({ provider: 'codex' }).commands, true)
  const list = codex.listCommands({ provider: 'codex', cwd: proj })
  assert.deepEqual(list.map((c) => c.name), ['compact', 'review', 'diff', 'status', 'init', 'plan', 'recap', 'skills', 'mcp', 'usage', 'new'])
  assert.ok(list.every((c) => c.kind === 'builtin' && c.desc))
  assert.ok(!list.some((c) => /prompts|fix-it|bare|model|permissions|exit|resume|delete/.test(c.name)))
  assert.deepEqual(popup.listCommands({ provider: 'codex', cwd: proj }), { ok: true, commands: list })
})

test('OMO: missing prompt and skill folders give an empty list without an error', (t) => {
  const before = process.env.OMO_CODING_AGENT_DIR
  process.env.OMO_CODING_AGENT_DIR = join(root, 'nowhere-omo')
  t.after(() => { process.env.OMO_CODING_AGENT_DIR = before })
  assert.deepEqual(omo.listCommands({ provider: 'omo', cwd: join(root, 'no-proj') }), [])
  assert.deepEqual(omo.listCommands({ provider: 'omo', cwd: null }), [])
  assert.deepEqual(popup.listCommands({ provider: 'omo', cwd: null }), { ok: true, commands: [] })
})
