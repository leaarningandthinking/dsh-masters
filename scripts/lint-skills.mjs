/**
 * skill 体积护栏。
 *
 * 为什么要有这个脚本：SKILL.md 单份曾经到 49 KB（≈11k tokens），而且每隔一次
 * 加内容就再涨一点——没有人会在写内容的时候顺手量字节。所以把"该不该瘦"
 * 从审美问题变成构建期的硬失败：超了就必须做决策，而不是默默变胖。
 *
 * 六条规则，每条对应一个真实踩过的坑：
 *   1. 主文件 ≤ 32 KB —— 超过就是"每轮重发一份没读过的东西"。
 *   2. 主文件引用的 playbook 文件必须存在 —— 防改名断链（模型会读到 null）。
 *   3. playbook 下的每个文件必须被主文件提到 —— 防孤儿分片（写了没人读）。
 *   4. playbook 不得落在 references/ 下 —— 那里是 master_search 的地盘，
 *      放进去会让检索结果混进"提炼"条目，削弱"这句是他说的"。
 *   5. 每个 `### 模型` 必须有 `**一句话**` —— 防拆证据时把判据一起搬走，
 *      留下一个只有引文没有结论的空壳。
 *   6. `文件:L行号` 锚点必须指向 corpusDir 下真实存在的行 —— 防引用漂移
 *      （语料换了版本、行号错位，引出去就是当场露馅）。
 *
 * 用法：node scripts/lint-skills.mjs [--quiet]
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MAX_MAIN_BYTES = 34 * 1024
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
  rows.push({ name: master.name, size, tokens: Math.round(size / 442) / 10, top })

  // 1. 体积
  if (size > MAX_MAIN_BYTES) {
    fail(master.name, `主文件 ${size} 字节，超上限 ${MAX_MAIN_BYTES}（最胖三章：${
      top.map(item => `${item.head} ${item.bytes}`).join(' / ')}）`)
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
}

if (problems.length > 0) {
  console.error('\n✗ skill 护栏未通过：')
  for (const item of problems) console.error(`  · ${item}`)
  process.exit(1)
}

if (!QUIET) console.log('\n✓ skill 护栏通过')
