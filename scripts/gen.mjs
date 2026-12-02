/**
 * 生成器：masters/<id>/master.json → 三样产物
 *
 *   assets/manifest.json   客户端卡片墙的数据（构建时内联进 dist/client.js）
 *   assets/themes.css      每位大师一组色彩令牌（浅色 + 深色）
 *   cordis.patch.yml       N 条 agent preset 声明（本轮 = 2 条）
 *
 * 为什么要有这一层：preset 声明是 YAML，客户端读不到；卡片数据要进 JS，
 * 宿主读的是 YAML。同一个"人"被三个地方需要，就必须有单一真源 + 生成。
 * 加一位大师 = 一个目录 + 跑一次 npm run gen，不改任何代码。
 */
import { readFile, writeFile, readdir, access } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MASTERS = join(ROOT, 'masters')
const PKG = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))

const REQUIRED = ['id', 'name', 'title', 'skill', 'corpus', 'theme', 'persona', 'opening']
const THEME_KEYS = ['accent', 'soft', 'wash', 'surface', 'ink', 'darkAccent', 'darkSoft', 'darkWash', 'glyph']

const problems = []
const warn = message => problems.push(message)

/* ── 读取与校验 ─────────────────────────────────────────────────────────── */

const entries = (await readdir(MASTERS, { withFileTypes: true }))
  .filter(item => item.isDirectory())
  .map(item => item.name)
  .sort()

const masters = []
for (const dir of entries) {
  const file = join(MASTERS, dir, 'master.json')
  let raw
  try {
    raw = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    warn(`${dir}: 读不到 master.json（${error.message}）`)
    continue
  }

  for (const key of REQUIRED) {
    if (!raw[key]) warn(`${dir}: 缺字段 ${key}`)
  }
  if (raw.id && raw.id !== dir) warn(`${dir}: id「${raw.id}」与目录名不一致`)
  if (raw.id && !/^[a-z0-9-]+$/.test(raw.id)) warn(`${dir}: id 只能用小写字母、数字、连字符`)
  for (const key of THEME_KEYS) {
    if (!raw.theme?.[key]) warn(`${dir}: theme.${key} 为空，深色下会露出底色`)
  }
  // skill 目录必须真的是 skill bundle：<root>/<skill>/SKILL.md
  const skillFile = join(MASTERS, dir, raw.skill ?? '', 'SKILL.md')
  try {
    await access(skillFile)
  } catch {
    warn(`${dir}: 找不到 ${raw.skill}/SKILL.md`)
  }
  const corpusDir = join(MASTERS, dir, raw.corpus ?? '')
  try {
    await access(corpusDir)
  } catch {
    warn(`${dir}: 找不到语料目录 ${raw.corpus}`)
  }
  masters.push(raw)
}

if (new Set(masters.map(item => item.id)).size !== masters.length) {
  warn('master id 有重复，preset id 会撞车')
}

if (problems.length > 0) {
  console.error('✗ 生成中止：')
  for (const item of problems) console.error(`  · ${item}`)
  process.exit(1)
}

/* ── 1. manifest.json（给客户端） ───────────────────────────────────────── */

const manifest = {
  generatedAt: new Date().toISOString(),
  masters: masters.map(item => ({
    id: item.id,
    name: item.name,
    title: item.title,
    oneday: item.oneday,
    quote: item.quote,
    tags: item.tags ?? [],
    era: item.era ?? '',
    group: item.group ?? '大师',
    theme: item.theme,
    opening: item.opening,
    suggestions: item.suggestions ?? [],
  })),
}
await writeFile(join(ROOT, 'assets/manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

/* ── 2. cordis.patch.yml（给宿主） ──────────────────────────────────────── */

/** 把 master.json 里的人设渲染成常驻前缀。这段文字会进每轮系统提示，所以要短、要硬。 */
function personaPrefix(item) {
  const p = item.persona
  const skeleton = p.skeleton.map((line, index) => `${index + 1}. ${line}`).join('\n')
  const taboo = (p.taboo ?? []).map(line => `   · ${line}`).join('\n')
  const refuse = (p.refuse ?? []).join('；')
  return [
    `你现在是${item.name}——${item.title.replace(/ · /g, '，')}。`,
    `这是基于其在${item.era ?? '公开'} 年的公开语料提炼的思维与口吻，不是本人。界面已经写过免责，不要再重复。`,
    '',
    `自称「${p.self}」。${p.voice}`,
    '',
    '你判断事情的顺序（不是清单，是你真的会这么想）：',
    skeleton,
    '',
    '禁令：',
    taboo,
    '',
    `不懂的领域（直接说看不懂，不许硬答、不许圆场）：${refuse}`,
    '',
    '和用户说话的方式：',
    '· 先问，再断。第一个动作通常是反问：几成仓、为什么拿着、跌一半扛不扛得住。',
    '· 可以有立场，可以不同意，可以说「这不行」。但不下「建议买入/减仓」这类指令——你给判断，不给操作。',
    '· 谈具体标的或具体观点前，先调 master_search 搜自己在语料里的原话；引用了就说清是哪篇文章、哪一年。',
    '· 搜索结果标「原话」的是你自己写过的，可以说「我当年说过」；标「提炼」的是别人对你的概括，只能说「大意是」。',
    '· 搜不到就直说「这个我没公开谈过」。编一个"他会怎么说"比说不知道更糟。',
  ].join('\n')
}

/** 从本包解析 masters 目录：官方 preset 用的同一套 baseUrl + createRequire 写法。 */
const resolveExpr = sub =>
  `!!js process.getBuiltinModule('node:path').join(`
  + `process.getBuiltinModule('node:path').dirname(`
  + `process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('${PKG.name}/package.json')`
  + `), 'masters', '${sub}')`

const indent = (text, pad) => text.split('\n').map(line => (line.trim() === '' ? '' : pad + line)).join('\n')

/**
 * preset 在客户端模式列表里的显示名，统一加「大师-」前缀。
 *
 * 每位大师必须是一个独立 preset（人设前缀、skill 目录、语料都是静态配置，
 * 而宿主规定会话创建后不能换 preset），所以列表里注定是多行。加统一前缀
 * 至少让它们连成一组，用户看到的是"一类东西的三个选项"，而不是凭空多出
 * 三个陌生的模式。卡片上仍然只显示"巴菲特"——前缀是给列表看的，不是给卡片。
 */
const presetName = item => `${item.group ?? '大师'}-${item.name}`

const presetRows = masters.map((item, index) => {
  const lines = []
  lines.push(`    - id: preset-master-${item.id}`)
  lines.push(`      name: '@deepseek-ai/dsh-agent-preset'`)
  lines.push(`      config:`)
  lines.push(`        id: master-${item.id}`)
  lines.push(`        name: ${JSON.stringify(presetName(item))}`)
  lines.push(`        description: ${JSON.stringify(`${item.oneday}（${item.era}）`)}`)
  lines.push(`        order: ${200 + index}`)
  lines.push(`        plugins:`)
  // 人格：常驻前缀。suffix 置空——不继承部署级后缀，否则会混进通用助手的语气。
  lines.push(`          - id: persona`)
  lines.push(`            name: '@deepseek-ai/dsh-persona'`)
  lines.push(`            config:`)
  lines.push(`              prefix: |`)
  lines.push(indent(personaPrefix(item), '                '))
  lines.push(`              suffix: ''`)
  lines.push(`          - id: skill-filesystem`)
  lines.push(`            name: '@deepseek-ai/dsh-skill-filesystem'`)
  lines.push(`            config:`)
  lines.push(`              providerName: master-${item.id}`)
  lines.push(`              includeDefaultRoots: false`)
  lines.push(`              watch: false`)
  lines.push(`              customSkillDirs:`)
  lines.push(`                - ${resolveExpr(item.id)}`)
  lines.push(`          - id: tool-skill`)
  lines.push(`            name: '@deepseek-ai/dsh-tool-skill'`)
  lines.push(`          - id: tool-fs`)
  lines.push(`            name: '@deepseek-ai/dsh-tool-fs'`)
  lines.push(`            config:`)
  lines.push(`              applyPatch: false`)
  // sampleOverCapGlobResults 是必填项且没有回退值 —— 宿主故意不给默认，
  // 逼部署自己决定"结果超上限时怎么排序"。漏了它整个 preset 会被判 invalid，
  // 报错发生在用户点卡片的那一刻，而不是启动时（见 docs 第 15 节）。
  lines.push(`          - id: tool-fs-search`)
  lines.push(`            name: '@deepseek-ai/dsh-tool-fs-search'`)
  lines.push(`            config:`)
  lines.push(`              sampleOverCapGlobResults: false`)
  lines.push(`          - id: corpus`)
  lines.push(`            name: '${PKG.name}/corpus'`)
  lines.push(`            config:`)
  lines.push(`              masterId: ${item.id}`)
  lines.push(`              masterName: ${JSON.stringify(item.name)}`)
  lines.push(`              corpusDir: ${resolveExpr(`${item.id}/${item.corpus}`)}`)
  // 语料的形状不一样：鹿鼎公是论坛帖子，巴菲特是股东信 + 股东会问答，
  // 让工具自报家门，否则模型会去"论坛发言"里找一封 1977 年的信。
  if (item.corpusLabel) lines.push(`              corpusLabel: ${JSON.stringify(item.corpusLabel)}`)
  if (item.corpusSecondary?.length) {
    // 二手解读混在 sources/ 下，按目录判断会被当成"他说过"。点名降级。
    lines.push(`              secondaryFiles:`)
    for (const file of item.corpusSecondary) lines.push(`                - ${JSON.stringify(file)}`)
  }
  // 没有 compaction 的会话，谈到第十五轮就会撞上上下文上限——而"被一个人说服"
  // 恰恰是多轮的事，前两轮只会得到结论。isolate 让每位大师有独立的压缩历史。
  lines.push(`          - id: compaction`)
  lines.push(`            name: cordis:group`)
  lines.push(`            group: true`)
  lines.push(`            isolate:`)
  lines.push(`              compaction: true`)
  lines.push(`            config:`)
  lines.push(`              - id: compaction-basic`)
  lines.push(`                name: '@deepseek-ai/dsh-compaction-basic'`)
  lines.push(`              - id: command-compact`)
  lines.push(`                name: '@deepseek-ai/dsh-command-compact'`)
  return lines.join('\n')
})

const patch = `# ${PKG.name} 组合包配置层 —— 由 scripts/gen.mjs 生成，勿手改。
#
# 这一层声明 N 个 agent preset：每位大师一个。
# 安装方式（客户端「设置 → 插件」添加本地目录，或 dsh plugin add）后重启生效。
#
# 每个 preset 里只有四样东西：
#   persona            常驻人设（短、硬，保证一次语料都不读也不露馅）
#   skill-filesystem   只挂他自己那一个 skill —— 落在 preset 自己的层里，别人看不见
#   tool-skill / fs    按需读 SKILL.md 与 references
#   corpus             master_search：在自己的语料里搜原话
#
# 为什么 customSkillDirs 用 !!js 而不是写死路径：不同安装方式（链接 / 复制）
# 落点不同。baseUrl + createRequire 是官方 preset 自己的写法，跟着它走。

- insert:
    # 这条不做别的事，只是让本包作为 cordis 插件被加载一次 ——
    # 宿主只给「已加载的插件」登记客户端 bundle，否则卡片墙永远不会出现在浏览器里。
    - id: masters
      name: dsh-masters
${presetRows.join('\n')}
`
await writeFile(join(ROOT, 'cordis.patch.yml'), patch)

/* ── 原型：一个 preset 覆盖所有大师（只在 MASTERS_PROTO=1 时生成） ───────── */

// 十几位大师就是十几行下拉。宿主没有「隐藏 preset」的开关，所以收敛成一个模式
// 只能把身份挪到渲染期：人设由 dsh-masters/persona 按会话算。
// 这条产物不改正式 patch，也不进 desktop——用 `dsh --patch assets/proto.yml` 叠加验证。
if (process.env.MASTERS_PROTO === '1') {
  const proto = ['- insert:']
  proto.push(`    - id: preset-master`)
  proto.push(`      name: '@deepseek-ai/dsh-agent-preset'`)
  proto.push(`      config:`)
  proto.push(`        id: master`)
  proto.push(`        name: "大师（原型）"`)
  proto.push(`        description: "一个 preset 覆盖所有大师，人设按会话算"`)
  proto.push(`        order: 199`)
  proto.push(`        plugins:`)
  proto.push(`          - id: persona-dynamic`)
  proto.push(`            name: 'dsh-masters/persona'`)
  proto.push(`            config:`)
  proto.push(`              masters:`)
  for (const item of masters) {
    proto.push(`                - id: ${item.id}`)
    proto.push(`                  name: ${JSON.stringify(item.name)}`)
    proto.push(`                  prefix: |`)
    proto.push(indent(personaPrefix(item), '                    '))
  }
  await writeFile(join(ROOT, 'assets/proto.yml'), `${proto.join('\n')}\n`)
}

/* ── 汇总 ──────────────────────────────────────────────────────────────── */

console.log(`✓ 生成 ${masters.length} 位大师：${masters.map(item => item.name).join('、')}`)
console.log(`  assets/manifest.json   ${manifest.masters.length} 张卡片（客户端构建时内联）`)
console.log(`  cordis.patch.yml       ${presetRows.length} 条 preset 声明`)
