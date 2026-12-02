/**
 * preset 声明校验。
 *
 * 为什么需要这个文件：宿主对 preset 里每个插件的 config 做 zod 校验，
 * 而**校验发生在用户点卡片的那一刻**，不是启动时。少一个必填键，界面一切正常，
 * 点下去才红条——线上第一次撞上的是 sampleOverCapGlobResults（见 docs 第 15 节）。
 *
 * 宿主的必填项没有统一的地方可查，但官方 preset 本身必须能跑，
 * 所以「官方给过 config 的插件，我们也必须给」是一条可靠的代理规则。
 * 基准 test/fixtures/host-presets.json 从 app.asar 里抽（命令见文件头）。
 *
 * 2026-12-02 起架构变了：所有大师共用一个 preset，身份由会话的工作目录决定。
 * 所以这里除了"配置是否合法"，还钉住两条不许回退的事：
 *   1. 不许再出现第二位大师的 preset（下拉里只能有一行）；
 *   2. 不许把 dsh-persona 的静态 prefix / skill-filesystem 的静态目录加回来
 *      ——那两个正是"身份写死在配置里"的老路。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OWN_PREFIX = 'dsh-masters/'

let pass = 0
const fails = []
const check = (label, ok, detail) => {
  if (ok) { pass += 1; console.log(`  ✓ ${label}`) }
  else { fails.push(label); console.log(`  ✗ ${label}${detail ? `  —— ${detail}` : ''}`) }
}

const host = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/host-presets.json'), 'utf8'))

/** 插件名 → 官方用过的 config 键集合；hasConfig 表示官方至少给过一次 config */
const contract = new Map()
for (const row of [...host.minimal, ...host.standard]) {
  const entry = contract.get(row.name) ?? { hasConfig: false, keys: new Set() }
  if (row.hasConfig) entry.hasConfig = true
  for (const key of row.keys) entry.keys.add(key)
  contract.set(row.name, entry)
}

/** 官方 preset 没用到、但插件 schema 里确实存在的键（依据各包 README）。 */
const KNOWN_EXTRA_KEYS = {}

/** 解析 patch 里 preset 下方的第一层插件；group 内部子项不参与（它们不是独立契约）。 */
const parsePresets = text => {
  const presets = []
  let current = null
  let plugin = null
  for (const line of text.split('\n')) {
    if (/^    - id: preset-master$/.test(line)) {
      current = { id: 'master', plugins: [] }
      presets.push(current)
      plugin = null
      continue
    }
    if (!current) continue
    if (/^    - id: /.test(line)) { current = null; plugin = null; continue }

    const pluginStart = line.match(/^ {10}- id: (\S+)$/)
    if (pluginStart) {
      plugin = { id: pluginStart[1], name: '', keys: [], hasConfig: false }
      current.plugins.push(plugin)
      continue
    }
    if (!plugin) continue

    const name = line.match(/^ {12}name: '?([^']+?)'?$/)
    if (name && !plugin.name) { plugin.name = name[1]; continue }
    if (/^ {12}config:$/.test(line)) { plugin.hasConfig = true; continue }
    if (/^ {12}(group|isolate|disabled):/.test(line)) { plugin.hasConfig = false; plugin.nonConfigBlock = true; continue }
    const key = line.match(/^ {14}([A-Za-z][\w]*):/)
    if (key && plugin.hasConfig) plugin.keys.push(key[1])
    // config 是数组（cordis:group）时，下面的 - id 缩进更深，不会被 pluginStart 命中
  }
  return presets
}

const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
const presets = parsePresets(patch)
const manifest = JSON.parse(readFileSync(join(ROOT, 'assets/manifest.json'), 'utf8'))
const runtime = JSON.parse(readFileSync(join(ROOT, 'assets/masters.json'), 'utf8'))

console.log('\n一个 preset，一条下拉')

check('恰好 1 个 preset', presets.length === 1, `实际 ${presets.length}`)
check('preset id 是 master', presets[0]?.id === 'master')
check('patch 里没有 master-<某人> 的遗留 preset',
  !/id: master-(?!\b)/.test(patch) && !/name: "大师-/.test(patch),
  '旧的「一位大师一个 preset」写法又回来了')
check('preset 显示名不带任何大师的名字',
  /name: "大师"/.test(patch) && !presets.some(p => /巴菲特|鹿鼎公|散户乙/.test(p.name ?? '')),
  '模式下拉里不该出现具体人名')

console.log('\npreset 的能力面前提')

const only = presets[0] ?? { plugins: [] }
const ids = only.plugins.map(item => item.id)
check('挂了人设插件（persona-dynamic）', ids.includes('persona-dynamic'))
check('挂了 skill 插件（skills）', ids.includes('skills'))
check('挂了语料工具（corpus）', ids.includes('corpus'))
check('挂了 compaction', ids.includes('compaction'))
check('compaction 带 isolate（压缩历史不串台）',
  /id: compaction[\s\S]{0,200}isolate:\n {14}compaction: true/.test(patch))

// 时间上下文是故意不加的：给一个 2021 年语料的人注入"今天是 2026 年"，
// 他会当场出戏。这条断言把"刻意不加"钉住，免得以后有人"顺手补上"。
check('没有注入 time-context（人设需要活在自己的年代）',
  !ids.includes('time-context') && !patch.includes('dsh-time-context'))

// 这两条是架构红线：静态人设 / 静态 skill 目录 = 身份又写回配置里了。
check('没有 dsh-persona 的静态 prefix', !patch.includes('@deepseek-ai/dsh-persona'))
check('没有 skill-filesystem 的静态目录', !patch.includes('dsh-skill-filesystem'))

console.log('\nconfig 完备性（就是那根红条的那一类）')

for (const plugin of only.plugins) {
  if (!plugin.name || plugin.name.startsWith(OWN_PREFIX) || plugin.name === 'cordis:group') continue
  const info = contract.get(plugin.name)

  if (!info) {
    check(`${plugin.name} 是官方未使用的插件`, false, '需要人工确认它的必填项')
    continue
  }
  if (info.hasConfig && !plugin.hasConfig) {
    check(`${plugin.name} 带 config`, false, `官方要求 config，我们没给（必填键：${[...info.keys].join(', ') || '见文档'}）`)
    continue
  }
  const allowed = new Set([...info.keys, ...(KNOWN_EXTRA_KEYS[plugin.name] ?? [])])
  const unknown = plugin.keys.filter(key => !allowed.has(key))
  check(`${plugin.name} 配置键合法`, unknown.length === 0, `未核实的键：${unknown.join(', ')}`)
}

console.log('\n注册表（人设 / skill / 语料都从这里取）')

const masters = runtime.masters ?? []
check('masters.json 与卡片数一致', masters.length === manifest.masters.length,
  `${masters.length} vs ${manifest.masters.length}`)
check('每位都有常驻人设前缀', masters.every(item => typeof item.prefix === 'string' && item.prefix.length > 200),
  masters.map(item => `${item.id}:${item.prefix?.length ?? 0}`).join(' '))
check('每个人设都写明了自己的名字', masters.every(item => item.prefix.includes(item.name)),
  '人设里没出现 name，可能是串了别人的')

// 路径必须是相对包根的：dist 是构建产物，装到别的机器上绝对路径全错。
const relative = value => typeof value === 'string' && !value.startsWith('/') && !/^[A-Za-z]:/.test(value)
check('语料路径是相对包根（可移植）', masters.every(item => relative(item.corpusDir)),
  masters.map(item => item.corpusDir).join(' / '))
check('skill 路径是相对包根（可移植）', masters.every(item => relative(item.skillDir)))

const corpusDirs = masters.map(item => item.corpusDir)
const skillDirs = masters.map(item => item.skillDir)
check('每位大师的语料目录不同', new Set(corpusDirs).size === masters.length, corpusDirs.join(' / '))
check('每位大师的 skill 目录不同', new Set(skillDirs).size === masters.length, skillDirs.join(' / '))

console.log('\n工作区（身份的载体）')

check('manifest 声明了 workspaceRoot', typeof manifest.workspaceRoot === 'string' && manifest.workspaceRoot.length > 0,
  String(manifest.workspaceRoot))
check('workspaceRoot 是相对 home 的路径', relative(manifest.workspaceRoot), String(manifest.workspaceRoot))
check('masters.json 与 manifest 的 workspaceRoot 一致',
  runtime.workspaceRoot === manifest.workspaceRoot,
  `${runtime.workspaceRoot} vs ${manifest.workspaceRoot}`)

console.log()
if (fails.length) {
  console.log(`${fails.length} 项失败`)
  process.exit(1)
}
console.log(`${pass} 项通过`)
