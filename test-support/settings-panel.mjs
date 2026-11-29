import { readFileSync } from 'node:fs'

export const html = readFileSync(new URL('../src/board/index.html', import.meta.url), 'utf8')
const block = (name) => html.split(`/*${name}*/`)[1].split(`/*/${name}*/`)[0]
const functions = (first, next) => html.slice(html.indexOf(first), html.indexOf(next, html.indexOf(first) + first.length))
export const i18n = new Function(`${html.match(/const I18N = \{[\s\S]*?\n\}\n/)[0]}; return I18N`)()

export function settingsPanel(data, { lang = 'en', saved = {}, desks = [], onSave = () => ({ ok: true }) } = {}) {
  const local = { ...saved }, posts = []
  const storage = { getItem: (k) => local[k] ?? null, setItem: (k, v) => { local[k] = v }, removeItem: (k) => { delete local[k] } }
  const save = { disabled: false }, error = { textContent: '' }, field = { scrollTop: 0, focus() {}, classList: { toggle() {} } }
  const document = { getElementById: (id) => id === 'seterr' ? error : field }
  const peek = { innerHTML: '', classList: { add() {} }, contains: () => true, querySelector: () => save, querySelectorAll: () => [] }
  const env = { data, lang, T: i18n[lang], peek, document, localStorage: storage, desks, keys: Object.keys(local), window: {}, board: null, notifyOn: () => false,
    can: () => true, applyChrome() {}, refresh() {}, closePeek() {}, reloadClientDefaults() {}, toast() {},
    post: async (path, { settings }) => { posts.push({ path, settings }); const reply = onSave(settings); return { ok: reply.ok, data: reply } } }
  const panel = new Function(...Object.keys(env), `
    ${html.match(/const esc = [^\n]+/)[0]}
    ${block('weburl')}\n${block('origin')}\n${block('settings-panel')}
    ${functions('function langSegHtml(', '// 알림 띠를 내릴 때인가:')}
    ${functions('function setClickMode(', 'const clickPlan = (c)')}
    ${functions('function renderSettings()', 'async function showSettings()')}
    ${functions('function changePanelAssociation(', 'async function startOvis(')}
    const settingsDraft = panelDraft(data, desks, (k) => localStorage.getItem(k), keys)
    renderSettings(); return { settingsDraft, settingsTab, panelPick, panelField, saveSettings, changePanelScope, changePanelAssociation, storedOf }
  `)(...Object.values(env))
  const controls = (key) => [...peek.innerHTML.matchAll(/<button[^>]* data-panel-pick="([^"]+)" data-value="([^"]*)"([^>]*)>/g)]
    .filter(([, k]) => k === key).map(([, , value, a]) => ({ value, disabled: /\bdisabled\b/.test(a), selected: a.includes('aria-pressed="true"') }))
  return { get html() { return peek.innerHTML }, draft: panel.settingsDraft, local, posts, error, controls, tab: panel.settingsTab,
    pick: async (k, v) => { const c = controls(k).find((x) => x.value === v); if (!c) throw new Error(`No ${k}=${v} control on this tab`); await panel.panelPick({ dataset: { panelPick: k, value: v }, disabled: c.disabled }) },
    type: (key, value) => panel.panelField({ target: { dataset: { panelInput: key }, value } }),
    url: (key, value) => panel.panelField({ target: { dataset: { panelUrl: key }, value } }),
    scope: panel.changePanelScope, associate: panel.changePanelAssociation,
    effective: (key) => panel.storedOf(storage.getItem, data.autoconf?.client_defaults || {}, key),
    save: panel.saveSettings }
}
