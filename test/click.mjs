/**
 * 点击卡片的回归测试。
 *
 * 这里模拟的是 Cordis 最要命的那条规矩：没在 inject 里点名的服务，
 * 读属性会**直接抛错**，不是返回 undefined。上一版就是栽在这上面——
 * 界面上一切正常，一点卡片就红条报 "cannot get property without inject"。
 *
 * 所以这个 ctx 是带陷阱的：除了 get，任何属性读都抛。
 *
 * 2026-12-02 起点卡片的流程多了一步：先把会话的工作目录准备好（首次才注册工作区），
 * 再 startSession 进去。身份不再靠传参，而是靠这个目录——所以"建哪个目录"
 * 就是这里最该钉住的东西。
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
// $host 不是可注入的服务名，写进 inject 会让整包停在 pending（白屏过一次）
check('没有把 remote.$host 写进 inject',
  !loaded?.plugin?.inject?.includes('remote.$host'),
  '它是 gateway 属性不是服务，注入会让客户端白屏')

/**
 * 带陷阱的 ctx。workspaces / remote 走 get 取，其余属性读一律抛错
 * ——正是宿主真实行为。
 */
function makeCtx(options = {}) {
  const {
    home = '/Users/tester',
    presetIds = ['standard', 'master'],
    existing = [],
    presetResult,
    withWorkspaces = true,
    withUi = true,
  } = options

  const sessions = []
  const creates = []
  const items = existing.map(item => ({ ...item }))

  const renames = []
  const ui = { startSession: (...args) => { sessions.push(args); return Promise.resolve() } }
  const workspaces = withWorkspaces ? {
    list: { getSnapshot: () => ({ items }) },
    create: input => {
      creates.push(input)
      // 真实宿主不认 title（README: "no production caller"），只会拿目录末段当标题
      const workspace = { workspaceId: `ws-${items.length + 1}`, path: input.path, title: 'buffett' }
      items.push(workspace)
      return Promise.resolve(workspace)
    },
    rename: (workspaceId, title) => {
      renames.push([workspaceId, title])
      const hit = items.find(item => item.workspaceId === workspaceId)
      if (hit) hit.title = title
      return Promise.resolve()
    },
  } : undefined

  const remote = {
    agentPresets: {
      // 默认给 typert 的 Result 包装；presetResult 可换成裸对象测兼容
      list: () => Promise.resolve(presetResult ?? { ok: true, value: { presets: presetIds.map(id => ({ id })) } }),
    },
    $host: { home },
  }

  const ctx = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'get') {
        return name => {
          if (name === 'uiWorkspace') return withUi ? ui : undefined
          if (name === 'workspaces') return workspaces
          if (name === 'remote') return remote
          return undefined
        }
      }
      if (prop === 'then') return undefined
      throw new Error(`cannot get property "${String(prop)}" without inject`)
    },
  })
  return { ctx, sessions, creates, items, renames }
}

const openMaster = loaded.plugin.openMaster
check('openMaster 已导出', typeof openMaster === 'function')

/* ── 第一次点某位大师：建工作区，再开会话 ── */
console.log('\n第一次点巴菲特')
const first = makeCtx()
const firstFailure = await openMaster(first.ctx, 'buffett')
check('不抛错、返回 null', firstFailure === null, firstFailure)
check('建了 1 个工作区', first.creates.length === 1, `建了 ${first.creates.length} 个`)
check('目录是 ~/Documents/大师对话/buffett',
  first.creates[0]?.path === '/Users/tester/Documents/大师对话/buffett',
  first.creates[0]?.path)
check('create 只传 path（title 会被宿主丢弃）',
  first.creates[0]?.title === undefined, JSON.stringify(first.creates[0]))
check('建完改名为「大师-巴菲特」（侧栏排在一起）',
  first.renames[0]?.[1] === '大师-巴菲特', JSON.stringify(first.renames))
check('进了新的工作区（不再是 undefined）',
  first.sessions[0]?.[0] === 'ws-1', JSON.stringify(first.sessions[0]?.[0]))
check('用的是唯一那个 master preset',
  first.sessions[0]?.[1]?.agentPreset === 'master', JSON.stringify(first.sessions[0]?.[1]))

/* ── 再点同一位：复用，不再建 ── */
console.log('\n再点一次巴菲特')
const again = makeCtx({ existing: [{ workspaceId: 'ws-buffett', path: '/Users/tester/Documents/大师对话/buffett' }] })
const againFailure = await openMaster(again.ctx, 'buffett')
check('不抛错', againFailure === null, againFailure)
check('没有重复建工作区', again.creates.length === 0, `建了 ${again.creates.length} 个`)
check('复用了已有工作区', again.sessions[0]?.[0] === 'ws-buffett', JSON.stringify(again.sessions[0]?.[0]))

/* ── 老工作区的标题还是 id：顺手改对，用户改过的不碰 ── */
console.log('\n已有工作区标题自愈')
const legacy = makeCtx({ existing: [{ workspaceId: 'ws-old', path: '/Users/tester/Documents/大师对话/buffett', title: 'buffett' }] })
await openMaster(legacy.ctx, 'buffett')
check('标题还是 id 时改成「大师-巴菲特」',
  legacy.renames[0]?.[1] === '大师-巴菲特', JSON.stringify(legacy.renames))

const renamed = makeCtx({ existing: [{ workspaceId: 'ws-mine', path: '/Users/tester/Documents/大师对话/buffett', title: '我的巴菲特' }] })
await openMaster(renamed.ctx, 'buffett')
check('用户改过的标题不动', renamed.renames.length === 0, JSON.stringify(renamed.renames))

/* ── 点另一位：各建各的 ── */
console.log('\n再点鹿鼎公')
const other = makeCtx({ existing: [{ workspaceId: 'ws-buffett', path: '/Users/tester/Documents/大师对话/buffett' }] })
await openMaster(other.ctx, 'ludinggong')
check('为第二位建了自己的工作区', other.creates.length === 1, `建了 ${other.creates.length} 个`)
check('目录指向 ludinggong',
  other.creates[0]?.path === '/Users/tester/Documents/大师对话/ludinggong',
  other.creates[0]?.path)
check('两位大师用的是同一个 preset',
  other.sessions[0]?.[1]?.agentPreset === 'master', JSON.stringify(other.sessions[0]?.[1]))

/* ── preset 还没生效（改了 patch 没重启）：别建垃圾工作区 ── */
console.log('\n旧版还在跑（只有 master-<某人> 的 preset）')
const stale = makeCtx({ presetIds: ['standard', 'master-buffett'] })
const staleMessage = await openMaster(stale.ctx, 'buffett')
check('给出可读提示', typeof staleMessage === 'string' && staleMessage.includes('重启'), staleMessage)
check('没有建工作区（不给用户留垃圾）', stale.creates.length === 0)
check('也没有开会话', stale.sessions.length === 0)

/* ── 裸对象形态的名册也要认（typert 包装变了不该整个失效） ── */
console.log('\n名册不是 Result 包装时')
const raw = makeCtx({ presetResult: { presets: [{ id: 'master' }] } })
const rawFailure = await openMaster(raw.ctx, 'buffett')
check('照样认得出 master', rawFailure === null, rawFailure)
check('照样进了 master', raw.sessions[0]?.[1]?.agentPreset === 'master')

/* ── 宿主缺服务：说清楚缺什么，不要抛 ── */
console.log('\n宿主没给服务时')
const bare = new Proxy({}, {
  get(_t, prop) {
    if (prop === 'get') return () => undefined
    if (prop === 'then') return undefined
    throw new Error(`cannot get property "${String(prop)}" without inject`)
  },
})
const noUi = await openMaster(bare, 'buffett')
check('缺 uiWorkspace 时给出可读提示', typeof noUi === 'string' && noUi.includes('uiWorkspace'), noUi)

const noWorkspaces = makeCtx({ withWorkspaces: false })
const noWs = await openMaster(noWorkspaces.ctx, 'ludinggong')
check('缺 workspaces 时给出可读提示', typeof noWs === 'string' && noWs.includes('workspaces'), noWs)

// 注意传 null 而不是 undefined：解构默认值只对 undefined 生效，传 undefined 测不到"没有 home"
const noHome = makeCtx({ home: null })
const noHomeMessage = await openMaster(noHome.ctx, 'ludinggong')
check('读不到 home 时给出可读提示', typeof noHomeMessage === 'string' && noHomeMessage.includes('home'), noHomeMessage)
check('读不到 home 时不会瞎建工作区', noHome.creates.length === 0)

/* ── 目录被用户删掉：说人话，不要甩 ENOENT ── */
console.log('\n目录被删掉时')
const gone = makeCtx()
gone.ctx.get('workspaces').create = () => Promise.reject(new Error("cannot create a workspace at '/Users/tester/Documents/大师对话/buffett': path is not a directory"))
const goneMessage = await openMaster(gone.ctx, 'buffett')
check('不甩英文 ENOENT，说明重启会重建',
  typeof goneMessage === 'string' && goneMessage.includes('重启'), goneMessage)

/* ── 生成物对齐 ── */
console.log('\n与生成物对齐')
const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
const manifest = JSON.parse(readFileSync(join(ROOT, 'assets/manifest.json'), 'utf8'))
check('patch 里有 master preset', /^\s*id: master$/m.test(patch))
check('不再为每位大师生成 preset', !manifest.masters.some(item => patch.includes(`id: master-${item.id}`)))
check('manifest 给了 workspaceRoot', typeof manifest.workspaceRoot === 'string' && manifest.workspaceRoot.length > 0)

const root = manifest.workspaceRoot
check('客户端与宿主用的是同一个根目录名',
  root === 'Documents/大师对话', root)

console.log(`\n${failures.length === 0 ? '✓ 全部通过' : `✗ ${failures.length} 项失败`}  （${passed} 项）`)
if (failures.length) {
  console.log(failures.map(item => ` - ${item}`).join('\n'))
  process.exitCode = 1
}
