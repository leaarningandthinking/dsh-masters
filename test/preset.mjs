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

/**
 * 官方 preset 没用到、但插件 schema 里确实存在的键。
 * 依据是各包 README 的配置表，不是猜的：
 *   dsh-persona            suffix
 *   dsh-skill-filesystem   providerName / includeDefaultRoots / watch
 */
const KNOWN_EXTRA_KEYS = {
  '@deepseek-ai/dsh-persona': ['suffix'],
  '@deepseek-ai/dsh-skill-filesystem': ['providerName', 'includeDefaultRoots', 'watch'],
}

/** 只解析 preset 下面的第一层插件，group 内部的子项不参与（它们不是独立契约） */
const parsePresets = text => {
  const presets = []
  let current = null
  let plugin = null
  for (const line of text.split('\n')) {
    if (/^    - id: preset-master-/.test(line)) {
      current = { id: line.replace(/^    - id: /, '').trim(), plugins: [] }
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

console.log('\npreset 结构')
check('生成了 3 个 preset', presets.length === 3, `实际 ${presets.length}`)
check('每个 preset 都有插件', presets.every(p => p.plugins.length > 0))
check('每个 preset 都有 persona', presets.every(p => p.plugins.some(x => x.id === 'persona')))

console.log('\n每个 preset 的能力面前提')

// 长对话不压缩会在十几轮后撞上下文上限，而"被说服"本身就是多轮的事
check('每个 preset 都挂了 compaction',
  presets.every(p => p.plugins.some(x => x.id === 'compaction')))
check('compaction 带 isolate（各大师压缩历史不共享）',
  presets.every(p => new RegExp(`id: ${p.id}[\\s\\S]*?isolate:\\n {14}compaction: true`).test(patch)))

// 时间上下文是故意不加的：给一个 2021 年语料的人注入"今天是 2026 年"，
// 他会当场出戏。这条断言把"刻意不加"钉住，免得以后有人"顺手补上"。
check('没有注入 time-context（人设需要活在自己的年代）',
  presets.every(p => !p.plugins.some(x => x.name === '@deepseek-ai/dsh-time-context')))

console.log('\nconfig 完备性（就是这次红条的那一类）')

for (const preset of presets) {
  for (const plugin of preset.plugins) {
    if (!plugin.name || plugin.name.startsWith(OWN_PREFIX) || plugin.name === 'cordis:group') continue
    const info = contract.get(plugin.name)

    if (!info) {
      check(`${preset.id}: ${plugin.name} 是官方未使用的插件`, false, '需要人工确认它的必填项')
      continue
    }
    if (info.hasConfig && !plugin.hasConfig) {
      check(`${preset.id}: ${plugin.name} 带 config`, false, `官方要求 config，我们没给（必填键：${[...info.keys].join(', ') || '见文档'}）`)
      continue
    }
    const allowed = new Set([...info.keys, ...(KNOWN_EXTRA_KEYS[plugin.name] ?? [])])
    const unknown = plugin.keys.filter(key => !allowed.has(key))
    check(`${preset.id}: ${plugin.name} 配置键合法`, unknown.length === 0, `未核实的键：${unknown.join(', ')}`)
  }
}

console.log('\n插件清单一致')

const shape = presets.map(p => p.plugins.map(x => x.id).join(','))
check('三个 preset 的插件序列完全相同', new Set(shape).size === 1, shape.join(' | '))

const corpusDirs = presets.map(p => {
  const line = patch.slice(patch.indexOf(`id: ${p.id}`)).split('\n').find(l => l.includes('corpusDir:'))
  return line?.match(/resolve\('dsh-masters\/package\.json'\)\)?, 'masters', '([^']+)'/)?.[1] ?? ''
})
check('每位大师的语料目录不同', new Set(corpusDirs).size === presets.length, corpusDirs.join(' / '))
check('语料目录都指向自己的 id 前缀',
  presets.every((p, index) => corpusDirs[index].startsWith(p.id.replace('preset-master-', '') + '/')),
  corpusDirs.join(' / '))

console.log()
if (fails.length) {
  console.log(`${fails.length} 项失败`)
  process.exit(1)
}
console.log(`${pass} 项通过`)
