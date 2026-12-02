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
  /**
   * 头像：master.json 里只写文件名，构建时内联成 data URI。
   * 客户端跑在宿主的 web 里，读不到插件的相对路径；内联是软链、复制、pnpm store
   * 三种安装方式下都成立的唯一做法。图片自带浅色底，深浅两套主题都不用换。
   */
  if (raw.theme?.avatar) {
    try {
      const bytes = await readFile(join(MASTERS, dir, raw.theme.avatar))
      const ext = raw.theme.avatar.split('.').pop().toLowerCase().replace(/^jpe?g$/, 'jpeg')
      raw.theme = { ...raw.theme, avatar: `data:image/${ext};base64,${bytes.toString('base64')}` }
    } catch (error) {
      warn(`${dir}: 读不到头像 ${raw.theme.avatar}（${error.message}）`)
    }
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
  /**
   * 大师工作区的父目录（相对宿主 home）。客户端用它 + ctx.remote.$host.home
   * 拼出绝对路径，第一次点某位大师时按需注册工作区。
   * 只写相对部分：dist 是构建时产出的，写死构建机的绝对路径，换台机器就错。
   */
  workspaceRoot: 'Documents/大师对话',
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
    ...p.cite === undefined ? [] : [`· ${p.cite}`],
    '· 搜索结果标「原话」的是你自己写过的，可以说「我当年说过」；标「提炼」的是别人对你的概括，只能说「大意是」。',
    '· 搜不到就直说「这个我没公开谈过」。编一个"他会怎么说"比说不知道更糟。',
  ].join('\n')
}

/**
 * 从本包解析某个子路径，写成宿主能求值的 !!js 表达式。
 *
 * 不能写死绝对路径：不同安装方式（软链 / 复制 / pnpm store）落点不同。
 * baseUrl + createRequire 是官方 preset 自己的写法，跟着它走。
 */
const pkgPathExpr = (...segments) =>
  `!!js process.getBuiltinModule('node:path').join(`
  + `process.getBuiltinModule('node:path').dirname(`
  + `process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('${PKG.name}/package.json')`
  + `)${segments.map(item => `, '${item}'`).join('')})`

const indent = (text, pad) => text.split('\n').map(line => (line.trim() === '' ? '' : pad + line)).join('\n')

/**
 * host 侧运行时注册表：人设、语料、skill 的实际位置。
 *
 * 为什么不写进 cordis.patch.yml：三个插件（persona / skills / corpus）都要这份列表，
 * 写三遍就是三份 900 字的缩进 YAML，改一处漏两处的概率不低。这里存一份，
 * 插件按 registry 路径读。
 *
 * 路径一律**相对包根**：dist 是构建产物，写死构建机的绝对路径，装到别处就全错。
 * 插件从 registry 的绝对路径反推包根（registry 在 assets/ 下，上一级就是包根）。
 */
const runtime = {
  generatedAt: new Date().toISOString(),
  /** 大师工作区父目录（相对宿主 home）。客户端与宿主入口都从这里取。 */
  workspaceRoot: 'Documents/大师对话',
  masters: masters.map(item => ({
    id: item.id,
    name: item.name,
    prefix: personaPrefix(item),
    corpusDir: `masters/${item.id}/${item.corpus}`,
    skillDir: `masters/${item.id}/${item.skill}`,
    ...item.corpusLabel === undefined ? {} : { corpusLabel: item.corpusLabel },
    ...item.corpusSecondary?.length ? { secondaryFiles: item.corpusSecondary } : {},
    // 中英双版时优先取中文译本那几条（只调排序，见 src/corpus.ts）。
    ...item.corpusPrefer?.length ? { corpusPrefer: item.corpusPrefer } : {},
  })),
}
await writeFile(join(ROOT, 'assets/masters.json'), `${JSON.stringify(runtime, null, 2)}\n`)

/**
 * 一个 preset 承载所有大师。
 *
 * 曾经是"一位大师一个 preset"，代价是模式下拉里每加一位就多一行——十几位之后
 * 那列表没法看，而且宿主没有隐藏 preset 的开关。所以把身份从 preset 配置挪到
 * 渲染期：preset 只声明"这里有三位大师"，具体是谁由会话的工作目录决定
 * （~/Documents/大师对话/<id>）。
 *
 * 三个 dsh-masters/* 插件各管一层，判据完全相同：
 *   persona  人设前缀
 *   skills   只投放这位大师那一个 skill
 *   corpus   master_search 只搜这位大师的语料
 */
const presetPlugins = [
  // 人设：注册 {{master_persona}} 变量 + 抢占 deployment:persona-prefix 段。
  // 因此这里不再挂 @deepseek-ai/dsh-persona —— 静态 prefix 正是要摆脱的东西。
  `          - id: persona-dynamic
            name: '${PKG.name}/persona'
            config:
              registry: ${pkgPathExpr('assets', 'masters.json')}`,
  // skill：宿主本来就按 cwd 选 skill（SkillLookupOptions.cwd），这里顺着它做。
  // 不用 dsh-skill-filesystem 是因为它的 customSkillDirs 是静态配置，会一次列出所有大师的 skill。
  `          - id: skills
            name: '${PKG.name}/skills'
            config:
              registry: ${pkgPathExpr('assets', 'masters.json')}`,
  // 读 skill 全文、读书写文件：仍然要，skill 是渐进披露的。
  `          - id: tool-skill
            name: '@deepseek-ai/dsh-tool-skill'`,
  `          - id: tool-fs
            name: '@deepseek-ai/dsh-tool-fs'
            config:
              applyPatch: false`,
  // sampleOverCapGlobResults 是必填项且没有回退值 —— 宿主故意不给默认，
  // 逼部署自己决定"结果超上限时怎么排序"。漏了它整个 preset 会被判 invalid，
  // 报错发生在用户点卡片的那一刻，而不是启动时（见 docs 第 15 节）。
  `          - id: tool-fs-search
            name: '@deepseek-ai/dsh-tool-fs-search'
            config:
              sampleOverCapGlobResults: false`,
  `          - id: corpus
            name: '${PKG.name}/corpus'
            config:
              registry: ${pkgPathExpr('assets', 'masters.json')}`,
  // 没有 compaction 的会话，谈到第十五轮就会撞上上下文上限——而"被一个人说服"
  // 恰恰是多轮的事，前两轮只会得到结论。isolate 让压缩历史只属于这个 preset。
  `          - id: compaction
            name: cordis:group
            group: true
            isolate:
              compaction: true
            config:
              - id: compaction-basic
                name: '@deepseek-ai/dsh-compaction-basic'
              - id: command-compact
                name: '@deepseek-ai/dsh-command-compact'`,
].join('\n')

const patch = `# ${PKG.name} 组合包配置层 —— 由 scripts/gen.mjs 生成，勿手改。
#
# 只声明**一个** agent preset：所有大师共用它。
# 安装方式（客户端「设置 → 插件」添加本地目录，或 dsh plugin add）后重启生效。
#
# 谁是"这一轮的大师"不写在配置里，而由会话的工作目录决定：
# 卡片从 ~/Documents/大师对话/<id> 开新会话，cwd 末段就是那位大师。
# 于是加一位大师 = 加一个目录 + 重跑 npm run gen，模式下拉里永远只有一行。

- insert:
    # 这条不做别的事，只是让本包作为 cordis 插件被加载一次 ——
    # 宿主只给「已加载的插件」登记客户端 bundle，否则卡片墙永远不会出现在浏览器里。
    - id: masters
      name: dsh-masters
    - id: preset-master
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: master
        # 下拉里的一行。不带任何大师名字——它承载的是"和某位大师对话"这个模式本身。
        name: "大师"
        description: ${JSON.stringify(`和一位投资大师对话：${masters.map(item => item.name).join('、')}`)}
        order: 199
        plugins:
${presetPlugins}
`
await writeFile(join(ROOT, 'cordis.patch.yml'), patch)

/* ── 汇总 ──────────────────────────────────────────────────────────────── */

console.log(`✓ 生成 ${masters.length} 位大师：${masters.map(item => item.name).join('、')}`)
console.log(`  assets/manifest.json   ${manifest.masters.length} 张卡片（客户端构建时内联）`)
console.log(`  assets/masters.json    ${runtime.masters.length} 份人设/语料/skill 路径（host 侧读）`)
console.log(`  cordis.patch.yml       1 条 preset 声明（所有大师共用，按工作目录分配）`)
