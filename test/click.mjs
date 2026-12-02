/**
 * 点击卡片的回归测试。
 *
 * 这里模拟的是 Cordis 最要命的那条规矩：没在 inject 里点名的服务，
 * 读属性会**直接抛错**，不是返回 undefined。上一版就是栽在这上面——
 * 界面上一切正常，一点卡片就红条报 "cannot get property without inject"。
 *
 * 所以这个 ctx 是带陷阱的：除了 get，任何属性读都抛。
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const require_ = createRequire(import.meta.url)

let passed = 0
const failures = []
const check = (label, ok, detail) => {
  if (ok) {
    passed += 1
    console.log(`  ✓ ${label}`)
  } else {
    failures.push(label)
    console.log(`  ✗ ${label}${detail ? `  —— ${detail}` : ''}`)
  }
}

/* ── 假的 react：模块加载时只用到 createElement/useState/useMemo 的定义 ── */
const react = {
  createElement: (...args) => ({ args }),
  useState: value => [value, () => {}],
  useMemo: (fn) => fn(),
  useEffect: () => {},
  useCallback: fn => fn,
  Fragment: 'Fragment',
}

/* ── 装载客户端 bundle：它自己会调 window.__ModuleLoader__.load ── */
let loaded = null
globalThis.window = {
  __ModuleLoader__: {
    load: ({ id, factory }) => {
      loaded = { id, plugin: factory(name => {
        if (name === 'react') return react
        throw new Error(`意外的 require：${name}`)
      }) }
    },
  },
}
globalThis.document = { head: { appendChild() {} }, createElement: () => ({}) }

require_(join(ROOT, 'dist/client.js'))

console.log('\n插件声明')
check('bundle 用包名注册', loaded?.id === 'dsh-masters', loaded?.id)
check('声明了 slots', loaded?.plugin?.inject?.includes('slots'))
check('声明了 uiWorkspace', loaded?.plugin?.inject?.includes('uiWorkspace'), '少了它，点卡片就会抛 without inject')

/* ── 带陷阱的 ctx ── */
function makeCtx() {
  const calls = []
  const api = {
    startSession: (...args) => {
      calls.push(args)
      return Promise.resolve()
    },
  }
  const ctx = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'get') return name => (name === 'uiWorkspace' ? api : undefined)
      if (prop === 'then') return undefined
      throw new Error(`cannot get property "${String(prop)}" without inject`)
    },
  })
  return { ctx, calls }
}

console.log('\n点卡片')
const { ctx, calls } = makeCtx()
const openMaster = loaded.plugin.openMaster
check('openMaster 已导出', typeof openMaster === 'function')

let failure
try {
  failure = await openMaster(ctx, 'ludinggong')
} catch (error) {
  failure = `抛错：${error.message}`
}
check('不抛错、返回 null', failure === null, failure)
check('真的调了 startSession', calls.length === 1, `调用 ${calls.length} 次`)
check('preset 名与生成物一致', calls[0]?.[1]?.agentPreset === 'master-ludinggong', JSON.stringify(calls[0]?.[1]))
check('首参加 undefined（交给宿主选工作区）', calls[0]?.[0] === undefined)

console.log('\n宿主没给服务时')
const bare = new Proxy({}, {
  get(_t, prop) {
    if (prop === 'get') return () => undefined
    if (prop === 'then') return undefined
    throw new Error(`cannot get property "${String(prop)}" without inject`)
  },
})
const message = await openMaster(bare, 'buffett')
check('给出可读提示而不是抛错', typeof message === 'string' && message.includes('uiWorkspace'), message)

/* ── 原型装法：只注册一个 master，身份走预约簿 ── */
console.log('\n原型装法（一个 preset 覆盖所有大师）')
function makeProtoCtx() {
  const calls = []
  const picks = []
  const api = { startSession: (...args) => { calls.push(args); return Promise.resolve() } }
  const remote = {
    agentPresets: { list: () => Promise.resolve({ presets: [{ id: 'master' }, { id: 'master-buffett' }] }) },
    mastersRoster: { pick: id => { picks.push(id); return Promise.resolve({ ok: true }) } },
  }
  const ctx = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'get') return name => (name === 'uiWorkspace' ? api : name === 'remote' ? remote : undefined)
      if (prop === 'then') return undefined
      throw new Error(`cannot get property "${String(prop)}" without inject`)
    },
  })
  return { ctx, calls, picks }
}

const proto = makeProtoCtx()
const protoFailure = await openMaster(proto.ctx, 'buffett')
check('原型下不抛错', protoFailure === null, protoFailure)
check('原型下进的是同一个 master preset', proto.calls[0]?.[1]?.agentPreset === 'master', JSON.stringify(proto.calls[0]?.[1]))
check('原型下先预约了身份', proto.picks[0] === 'buffett', JSON.stringify(proto.picks))

/* ── 生成物里的 preset id 必须和客户端拼的一致 ── */
console.log('\n与生成物对齐')
const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
const manifest = JSON.parse(readFileSync(join(ROOT, 'assets/manifest.json'), 'utf8'))
for (const master of manifest.masters) {
  const presetId = `master-${master.id}`
  check(`preset ${presetId} 存在`, patch.includes(`id: ${presetId}`))
}

console.log(`\n${failures.length === 0 ? '✓ 全部通过' : `✗ ${failures.length} 项失败`}  （${passed} 项）`)
if (failures.length) {
  console.log(failures.map(item => ` - ${item}`).join('\n'))
  process.exitCode = 1
}
