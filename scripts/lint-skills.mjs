/**
 * skill 体积护栏。
 *
 * 为什么要有这个脚本：SKILL.md 单份曾经到 49 KB（≈11k tokens），而且每隔一次
 * 加内容就再涨一点——没有人会在写内容的时候顺手量字节。所以把"该不该瘦"
 * 从审美问题变成构建期的硬失败：超了就必须做决策，而不是默默变胖。
 *
 * 六条规则，每条对应一个真实踩过的坑：
 *   1. 主文件 ≤ 34 KB —— 超过就是"每轮重发一份没读过的东西"。
 *   2. 主文件引用的 playbook 文件必须存在 —— 防改名断链（模型会读到 null）。
 *   3. playbook 下的每个文件必须被主文件提到 —— 防孤儿分片（写了没人读）。
 *   4. playbook 不得落在 references/ 下 —— 那里是 master_search 的地盘，
 *      放进去会让检索结果混进"提炼"条目，削弱"这句是他说的"。
 *   5. 每个 `### 模型` 必须有 `**一句话**` —— 防拆证据时把判据一起搬走，
 *      留下一个只有引文没有结论的空壳。
 *   6. `文件:L行号` 锚点必须指向 corpusDir 下真实存在的行 —— 防引用漂移
 *      （语料换了版本、行号错位，引出去就是当场露馅）。
 *   7. description ≤ 300 字符 —— 它是 skill 目录里那一行，**每轮都在**。
 *   8. 人设前缀 ≤ 3100 字节 —— 同上，而且它比 description 更贵。
 *
 * 7、8 看着像审美问题，其实是上一轮 A1/A2 的成果固化：不加闸门，
 * 下次加第六位大师、或者给某位补几句语气说明，就会悄悄涨回去。
 *
 * 用法：node scripts/lint-skills.mjs [--quiet]
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MAX_MAIN_BYTES = 34 * 1024
const MAX_DESCRIPTION_CHARS = 300
const MAX_PREFIX_BYTES = 3100
const QUIET = process.argv.includes('--quiet')

const problems = []
const rows = []

function fail(master, message) {
  problems.push(`${master}: ${message}`)
}

/** 按二级标题切章，用于报告"哪一章最胖"。 */
function sections(text) {
  const parts = text.split(/\n(?=## )/)
  return parts
    .map(part => ({ head: part.split('\n', 1)[0].replace(/^## /, '').slice(0, 28), bytes: Buffer.byteLength(part) }))
    .sort((a, b) => b.bytes - a.bytes)
}

function bytes(text) {
  return Buffer.byteLength(text)
}

/**
 * 从 frontmatter 里取 description。只认 `key: |` 块标量和单行两种写法，
 * 和 src/skills.ts 的 parseSkill 保持同一口径（那边是给宿主用的，不能共用代码）。
 */
function descriptionOf(text) {
  if (!text.startsWith('---\n')) return ''
  const end = text.indexOf('\n---', 3)
  if (end === -1) return ''
  const head = text.slice(4, end).split('\n')
  for (let index = 0; index < head.length; index += 1) {
    const match = /^description:\s*(.*)$/.exec(head[index])
    if (match === null) continue
    if (match[1].trim() !== '|' && match[1].trim() !== '|-') return match[1].trim()
    const collected = []
    for (let next = index + 1; next < head.length; next += 1) {
      if (head[next].trim() === '') { collected.push(''); continue }
      if (!head[next].startsWith(' ')) break
      collected.push(head[next].trim())
    }
    return collected.join('\n').trim()
  }
  return ''
}

/** 语料行数缓存：巴菲特那份 12 MB，算一次就够。 */
const lineCounts = new Map()
async function lineCount(file) {
  if (lineCounts.has(file)) return lineCounts.get(file)
  let count = 0
  try {
    const text = await readFile(file, 'utf8')
    count = text.split('\n').length
  } catch {
    count = -1
  }
  lineCounts.set(file, count)
  return count
}

/** 在 corpusDir 里按文件名找文件（语料是多层目录，锚点只写文件名）。 */
async function findInCorpus(corpusDir, fileName) {
  const stack = [corpusDir]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name === fileName) return full
    }
  }
  return null
}

const registry = JSON.parse(await readFile(join(ROOT, 'assets/masters.json'), 'utf8'))

for (const master of registry.masters) {
  const skillDir = resolve(ROOT, master.skillDir)
  const corpusDir = master.corpusDir ? resolve(ROOT, master.corpusDir) : null
  const mainFile = join(skillDir, 'SKILL.md')

  let text
  try {
    text = await readFile(mainFile, 'utf8')
  } catch {
    fail(master.name, 'SKILL.md 读不到')
    continue
  }

  const size = bytes(text)
  const top = sections(text).slice(0, 3)
  const description = descriptionOf(text)
  const prefix = master.prefix ?? ''
  rows.push({
    name: master.name,
    size,
    tokens: Math.round(size / 442) / 10,
    descChars: [...description].length,
    descBytes: bytes(description),
    prefixBytes: bytes(prefix),
    top,
  })

  // 1. 体积
  if (size > MAX_MAIN_BYTES) {
    fail(master.name, `主文件 ${size} 字节，超上限 ${MAX_MAIN_BYTES}（最胖三章：${
      top.map(item => `${item.head} ${item.bytes}`).join(' / ')}）`)
  }

  // 7. description 长度（每轮都在，而且超了宿主也会截）
  const descChars = [...description].length
  if (descChars > MAX_DESCRIPTION_CHARS) {
    fail(master.name, `description ${descChars} 字符，超上限 ${MAX_DESCRIPTION_CHARS}`)
  }

  // 8. 人设前缀（由 scripts/gen.mjs 从 master.json 的 persona 渲染）
  if (bytes(prefix) > MAX_PREFIX_BYTES) {
    fail(master.name, `人设前缀 ${bytes(prefix)} 字节，超上限 ${MAX_PREFIX_BYTES}`)
  }

  // 2/3. playbook 双向一致
  const referenced = new Set(
    [...text.matchAll(/playbook\/([\w.\-]+\.md)/g)].map(match => match[1]),
  )
  const playbookDir = join(skillDir, 'playbook')
  const onDisk = existsSync(playbookDir)
    ? (await readdir(playbookDir)).filter(name => name.endsWith('.md'))
    : []

  for (const name of referenced) {
    if (!existsSync(join(playbookDir, name))) fail(master.name, `主文件引用了不存在的 playbook/${name}`)
  }
  for (const name of onDisk) {
    if (!referenced.has(name)) fail(master.name, `playbook/${name} 没有被主文件提到（孤儿分片）`)
  }

  // 4. playbook 不得落在 references 下
  if (existsSync(join(corpusDir ?? '', 'playbook'))) {
    fail(master.name, 'playbook 落在 references/ 里了，会污染 master_search 的 tier 判定')
  }

  // 5. 每个模型必须有「一句话」
  const modelHeads = [...text.matchAll(/^###\s*模型[\s\d:：].*$/gm)].length
  const oneLiners = (text.match(/\*\*一句话\*\*/g) || []).length
  if (modelHeads > 0 && oneLiners < modelHeads) {
    fail(master.name, `${modelHeads} 个模型但只有 ${oneLiners} 个「一句话」`)
  }

  // 6. 锚点校验
  if (corpusDir) {
    const anchors = [...text.matchAll(/([\w][\w.\-]*\.(?:txt|md)):L(\d+)/g)]
    for (const [, fileName, lineNo] of anchors) {
      const found = await findInCorpus(corpusDir, fileName)
      if (found === null) {
        fail(master.name, `锚点指向不存在的语料文件 ${fileName}`)
        continue
      }
      const total = await lineCount(found)
      if (total >= 0 && Number(lineNo) > total) {
        fail(master.name, `锚点 ${fileName}:L${lineNo} 超出文件行数 ${total}`)
      }
    }
  }
}

if (!QUIET) {
  console.log('\nskill 体积（字节 / ≈tokens）')
  for (const row of rows) {
    const pct = Math.round((row.size / MAX_MAIN_BYTES) * 100)
    console.log(`  ${row.name.padEnd(4, '　')} ${String(row.size).padStart(6)} / ${String(row.tokens).padStart(5)}k  ${String(pct).padStart(3)}%  ${row.top.map(item => `${item.head}=${item.bytes}`).join('  ')}`)
  }
  const total = rows.reduce((sum, row) => sum + row.size, 0)
  console.log(`  合计 ${total} 字节 / ${Math.round(total / 442) / 10}k tokens`)

  // 这一栏才是"聊得越久越贵"的部分：每轮都要重发一遍。
  console.log('\n每轮固定开销（人设前缀 + skill description，不含工具 schema）')
  for (const row of rows) {
    const fixed = Math.round((row.prefixBytes + row.descBytes) / 4.42)
    console.log(`  ${row.name.padEnd(4, '　')} prefix ${String(row.prefixBytes).padStart(4)}B  desc ${String(row.descChars).padStart(3)} 字符/${String(row.descBytes).padStart(4)}B  ≈${String(fixed).padStart(3)} tokens/轮`)
  }
}

if (problems.length > 0) {
  console.error('\n✗ skill 护栏未通过：')
  for (const item of problems) console.error(`  · ${item}`)
  process.exit(1)
}

if (!QUIET) console.log('\n✓ skill 护栏通过')
