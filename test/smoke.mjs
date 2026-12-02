/**
 * 冒烟测试：只验证"生成的东西是自洽的"和"语料真的搜得到"。
 * 不测 UI —— 皮肤得在客户端里看，这里测不了。
 */
import { readFile, access } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { searchCorpus, yearOf } from '../dist/corpus.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0

function check(name, condition, detail) {
  if (condition) {
    console.log(`  ✓ ${name}`)
  } else {
    failed += 1
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const manifest = JSON.parse(await readFile(join(ROOT, 'assets/manifest.json'), 'utf8'))
const patch = await readFile(join(ROOT, 'cordis.patch.yml'), 'utf8')

console.log('\n生成物一致性')

check('manifest 有大师', manifest.masters.length > 0)

// 一个 preset 承载所有大师：patch 里只有一条声明，跟卡片数量无关。
// 这条断言把"每位大师一个 preset"的老路钉死——那正是下拉行数爆炸的根源。
const runtime = JSON.parse(await readFile(join(ROOT, 'assets/masters.json'), 'utf8'))
check(
  'patch 里只有 1 条 preset',
  (patch.match(/- id: preset-master$/gm) || []).length === 1,
  `实际 ${(patch.match(/- id: preset-master$/gm) || []).length} 条`,
)
check('卡片数与注册表一致', manifest.masters.length === runtime.masters.length,
  `manifest ${manifest.masters.length} / registry ${runtime.masters.length}`)

// 头像是构建时内联的 data URI：客户端跑在宿主的 web 里，读不到插件的相对路径。
// 只写文件名不内联，卡片上就是一张裂图——这条断言专门拦"构建成功但视觉坏掉"。
console.log('\n每位大师都有头像')
for (const master of manifest.masters) {
  const avatar = master.theme?.avatar ?? ''
  check(`${master.id} 头像是内联 PNG`, avatar.startsWith('data:image/png;base64,'), avatar.slice(0, 40))
  check(`${master.id} 保留字标兜底`, typeof master.theme?.glyph === 'string' && master.theme.glyph.length > 0)
}
const avatarSizes = manifest.masters.map(item => (item.theme?.avatar ?? '').length)
check('头像体积没失控（单张 base64 < 80KB）', avatarSizes.every(size => size < 80000), avatarSizes.join(','))

for (const master of manifest.masters) {
  const entry = runtime.masters.find(item => item.id === master.id)
  check(`${master.name} 在注册表里`, entry !== undefined)
  check(`${master.name} 有人设前缀`, typeof entry?.prefix === 'string' && entry.prefix.length > 200,
    `${entry?.prefix?.length ?? 0} 字符`)
  check(
    `${master.name} 色彩齐全`,
    Boolean(master.theme && master.theme.accent && master.theme.darkAccent && master.theme.wash && master.theme.darkWash),
  )
  check(`${master.name} 有开场白`, typeof master.opening === 'string' && master.opening.length > 4)
  check(`${master.name} 有建议提问`, Array.isArray(master.suggestions) && master.suggestions.length >= 2)

  const skill = await readFile(join(ROOT, 'masters', master.id, `${master.id}/SKILL.md`), 'utf8').catch(() => null)
  check(`${master.name} 的 SKILL.md 可读`, typeof skill === 'string' && skill.length > 500)
}

console.log('\n身份不串味')
// 静态 skill 目录会让系统提示一次列出所有大师的 skill，模型就会挑错人。
check('没有用 skill-filesystem 静态挂目录', !patch.includes('dsh-skill-filesystem'))
check('没有用 dsh-persona 的静态 prefix', !patch.includes('@deepseek-ai/dsh-persona'))
const corpusDirs = runtime.masters.map(item => item.corpusDir)
check('没有人共享语料目录', new Set(corpusDirs).size === runtime.masters.length, corpusDirs.join(' / '))
const skillDirs = runtime.masters.map(item => item.skillDir)
check('没有人共享 skill 目录', new Set(skillDirs).size === runtime.masters.length, skillDirs.join(' / '))
// 人设里必须写着自己的名字，否则就是串了别人的 prefix
check('每个人设都自报姓名', runtime.masters.every(item => item.prefix.includes(item.name)))

console.log('\n语料检索')

const cases = [
  { id: 'ludinggong', query: '乌龟流', expect: '乌龟流' },
  { id: 'ludinggong', query: '分红 胆小鬼', expect: '胆小鬼' },
  { id: 'sanhuyi', query: '摆正位置', expect: '摆正位置' },
  { id: 'sanhuyi', query: '「明白钱」', expect: '明白钱' },
  { id: 'buffett', query: '护城河', expect: '护城河' },
  { id: 'buffett', query: 'circle of competence', expect: 'circle of competence' },
]

for (const item of cases) {
  const dir = join(ROOT, 'masters', item.id, `${item.id}/references`)
  const meta = JSON.parse(await readFile(join(ROOT, 'masters', item.id, 'master.json'), 'utf8'))
  const hits = await searchCorpus(dir, item.query, 4, meta.corpusSecondary ?? [])
  check(`「${item.query}」搜得到`, hits.length > 0, '零命中')
  if (hits.length > 0) {
    check(`「${item.query}」命中原文`, hits.some(hit => hit.snippet.includes(item.expect)),
      hits[0]?.snippet.slice(0, 40))
    check(`「${item.query}」带层级`, hits.every(hit => hit.tier === '原话' || hit.tier === '提炼'))
    check(`「${item.query}」带出处`, Boolean(hits[0].file && hits[0].line > 0))
    console.log(`      首条：${hits[0].snippet.slice(0, 48)}…  —— ${hits[0].file}:${hits[0].line}`)
  }
}

console.log('\n中文译本优先')

// 巴菲特的语料是中英双版。定下的规矩是"说话用中文译本"，翻译成代码就是排序偏好：
// 同一句话有中英两条时中文排前面；但英文原信必须还搜得出来——它是可核查的底稿。
const buffettRefs = join(ROOT, 'masters/buffett/buffett/references')
const buffettMeta = JSON.parse(await readFile(join(ROOT, 'masters/buffett/master.json'), 'utf8'))
check('巴菲特配了 corpusPrefer', Array.isArray(buffettMeta.corpusPrefer) && buffettMeta.corpusPrefer.length > 0)
check(
  '人设里写了"只用中文译本"这条',
  runtime.masters.find(item => item.id === 'buffett')?.prefix.includes('中文译本') === true,
)
const zhFirst = await searchCorpus(
  buffettRefs, 'GEICO', 4,
  buffettMeta.corpusSecondary ?? [], buffettMeta.corpusPrefer ?? [],
)
check('同一查询下中文译本排在前面', zhFirst[0]?.file.includes('letters-zh') === true, zhFirst[0]?.file)
const enKept = await searchCorpus(buffettRefs, 'widening the moat', 6, [], buffettMeta.corpusPrefer ?? [])
check(
  '英文原信没被排掉（仍可核对）',
  enKept.some(hit => hit.file.includes('-en.clean')),
  enKept.map(hit => hit.file).join(' | '),
)

console.log('\n二手解读不冒充原话')
const buffettDir = join(ROOT, 'masters/buffett/buffett/references')
const hagstrom = 'sources/raw/buffett-way-hagstrom.clean.txt'
const graded = await searchCorpus(buffettDir, 'Buffett Way', 8, [hagstrom])
check(
  'Hagstrom 的书被降级为「提炼」',
  graded.filter(hit => hit.file === hagstrom).every(hit => hit.tier === '提炼'),
  graded.filter(hit => hit.file === hagstrom).map(hit => hit.tier).join(','),
)
const ungraded = await searchCorpus(buffettDir, 'Buffett Way', 8, [])
check(
  '不配 secondaryFiles 时同一文件会误判为原话',
  ungraded.filter(hit => hit.file === hagstrom).some(hit => hit.tier === '原话'),
)

console.log('\n空查询与去重')
const empty = await searchCorpus(join(ROOT, 'masters/sanhuyi/sanhuyi/references'), '   ', 4)
check('空查询返回空', empty.length === 0)
const dup = await searchCorpus(join(ROOT, 'masters/sanhuyi/sanhuyi/references'), '投资', 8)
check('重复句子被去重', new Set(dup.map(hit => hit.snippet.slice(0, 40))).size === dup.length)

console.log('\n年份抽取（引用出处里的那一行字）')
// 区间是最容易错的一处：不先拦，"1957-2021" 会被读成 1957 年 20 月。
check('年份区间', yearOf('1957-2021 年的致股东信', '年份未标') === '1957-2021',
  yearOf('1957-2021 年的致股东信', '年份未标'))
check('中文破折号区间', yearOf('1994–2023 年的公开语料', '年份未标') === '1994-2023',
  yearOf('1994–2023 年的公开语料', '年份未标'))
check('「到」也算区间', yearOf('1957 到 2021 年', '年份未标') === '1957-2021',
  yearOf('1957 到 2021 年', '年份未标'))
check('单独一年去掉「年」', yearOf('2015年致股东信', '年份未标') === '2015',
  yearOf('2015年致股东信', '年份未标'))
check('年月日', yearOf('2015-09-18 的访谈', '年份未标') === '2015-09-18',
  yearOf('2015-09-18 的访谈', '年份未标'))
check('点分年月', yearOf('2015.9 月', '年份未标') === '2015-09',
  yearOf('2015.9 月', '年份未标'))
check('没有年份用 fallback', yearOf('这句话没有年份', '年份未标') === '年份未标',
  yearOf('这句话没有年份', '年份未标'))

if (failed > 0) {
  console.error(`\n✗ ${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 全部通过')
