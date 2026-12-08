// EXPERIMENTAL (account sync). Calls Orca's own runtime client from its app.asar — an undocumented internal API that may
// change in any Orca release. Nothing from Orca is copied here: the client is loaded from the installed app at run time.
// Помощник переноса аккаунтов: вызывает методы рантайма Orca ЭТОГО компьютера её же клиентом (из app.asar).
// Запуск: ELECTRON_RUN_AS_NODE=1 <Orca.exe|orca-ide> orca-account-rpc.cjs <resources-dir> <метод> [json]
// Разрешены только методы ниже. В выводе нет почт и содержимого файлов входа: только id, пути папок и признаки.
'use strict'
const path = require('path')

const ALLOWED = new Set([
  'status.get',
  'accounts.list',
  'accounts.beginClaudeSignIn',
  'accounts.finishClaudeSignIn',
  'accounts.cancelClaudeSignIn',
  'accounts.addCodexFromHome'
])

/** Убираем почты (и всё похожее на них) из любого ответа. */
function scrub(v) {
  if (typeof v === 'string') return v.includes('@') ? '<hidden>' : v
  if (Array.isArray(v)) return v.map(scrub)
  if (v && typeof v === 'object') {
    const out = {}
    for (const [k, x] of Object.entries(v)) out[k] = /email|subject|token|secret|credential/i.test(k) && typeof x === 'string' ? '<hidden>' : scrub(x)
    return out
  }
  return v
}

function brief(method, r) {
  if (method === 'status.get') return { appVersion: r.appVersion, hostPlatform: r.hostPlatform }
  if (method === 'accounts.beginClaudeSignIn') return { accountId: r.accountId, configDir: r.configDir, runtime: r.runtime ?? 'host', wslDistro: r.wslDistro ?? null }
  const claude = r.claude ?? r
  const codex = r.codex
  const ids = (p) => (p && Array.isArray(p.accounts) ? p.accounts.map((a) => ({ id: a.id, organizationName: a.organizationName ?? null, home: a.managedAuthPath ?? a.managedHomePath ?? null })) : undefined)
  return scrub({ claude: ids(claude), activeClaude: claude?.activeAccountId ?? null, codex: ids(codex), activeCodex: codex?.activeAccountId ?? null })
}

async function main() {
  const [res, method, json] = process.argv.slice(2)
  if (!ALLOWED.has(method)) throw Object.assign(new Error(`method not allowed: ${method}`), { code: 'refused' })
  const { RuntimeClient } = require(path.join(res, 'app.asar', 'out', 'cli', 'runtime', 'client.js'))
  const params = json ? JSON.parse(json) : undefined
  // `public:<name>` — a folder inside this computer's public folder (%PUBLIC%), where the plugin put the files over SSH.
  if (params && typeof params.sourceHome === 'string' && params.sourceHome.startsWith('public:')) {
    const name = params.sourceHome.slice(7)
    if (!/^[\w.-]+$/.test(name)) throw Object.assign(new Error('bad folder name'), { code: 'refused' })
    params.sourceHome = path.join(process.env.PUBLIC || require('os').tmpdir(), name)
  }
  const r = await new RuntimeClient().call(method, params, { timeoutMs: 120000 })
  console.log(JSON.stringify({ ok: true, result: brief(method, r.result ?? {}) }))
}

main().catch((e) => {
  console.log(JSON.stringify({ ok: false, code: e.code || 'error', message: String(e.message || e).replace(/\S+@\S+/g, '<hidden>').slice(0, 400) }))
  process.exitCode = 1
})
