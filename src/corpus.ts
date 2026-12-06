/**
 * master_search —— 在这位大师自己的语料里搜原话。
 *
 * 存在的理由：这个项目的定位是"被一个人说服"，不是"得到一个结论"。
 * 说服的技术前提是**他说过**。语料有 0.8–2 MB，进不了 prompt，
 * 只能搜；搜到的是原文，引用时带出处，说服力比"模仿语气"高一个数量级。
 *
 * 刻意做成 preset 内的子插件（`dsh-masters/corpus`），不是宿主级：
 * 普通会话不该看到这个工具。
 *
 * 单一 preset 之后，这里不再只指向一位大师的目录：语料目录按**当前会话的 cwd**
 * 决定（和 persona.ts、skills.ts 同一判据）。工具实例只有一个，搜谁由会话决定，
 * 所以搜错人的可能性和人设认错人完全同步 —— 不会出现"自称巴菲特、搜鹿鼎公"。
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { cwdOf, loadRegistry, masterOfCwd } from './shared.js'

export const name = 'masters-corpus'
export const inject = ['tools']

export interface Config {
  /** host 侧运行时注册表（assets/masters.json）的绝对路径。 */
  registry?: string
}

interface Hit {
  file: string
  line: number
  year: string
  snippet: string
  score: number
  /** 命中的不同词数，用于"多词同现"优先 */
  matched: number
  /** 原话 / 提炼：决定能不能当"他说过"来引用 */
  tier: '原话' | '提炼'
}

const TAG = '[masters/corpus]'
const MAX_FILE_BYTES = 12 * 1024 * 1024
const MAX_FILES = 400
/**
 * 这些目录不进检索：
 * - `playbook/` 是 SKILL.md 的按需分片，不是语料。它的内容就是语料的摘录与整理，
 *   搜到只会把同一个句子重复喂给模型一遍，还把 tier 搅混。
 *   平时它躺在 corpusDir 之外（如 buffett），但 corpusDir 指到 skill 根目录时
 *   （如 munger，为了让 `sources/` 被判原话）就会撞进来。
 */
const SKIP_DIRS = new Set(['node_modules', '.git', '.DS_Store', 'playbook'])

/**
 * 把 "2015年" / "2015-09-18" / "2015.9" / "1957–2021" 这类抽出来，引用时好说出处。
 *
 * 三种形态按**优先级**匹配，顺序不能换：
 *   1. 年份区间 `1957-2021` —— 不先拦，`-20` 会被当成月份，输出 "1957-20"；
 *   2. 具体日期 `2015-09-18` —— 月份限定 1–12，否则区间的后半截会被误吃；
 *   3. 单个年份 —— 去掉尾随的「年」和空格（旧实现会把 "2015年" 原样吐出来）。
 * 三段都不中才回 fallback。
 */
export function yearOf(line: string, fallback: string): string {
  const range = /((?:19|20)\d{2})\s*[-–—~至到]\s*((?:19|20)\d{2})/.exec(line)
  if (range) return `${range[1]}-${range[2]}`

  const dated = /((?:19|20)\d{2})\s*[-年.\/]\s*(\d{1,2})(?:\s*[-月.\/]\s*(\d{1,2}))?(?!\d)/.exec(line)
  if (dated) {
    const month = Number(dated[2])
    if (month >= 1 && month <= 12) {
      const day = dated[3] === undefined ? '' : `-${dated[3].padStart(2, '0')}`
      return `${dated[1]}-${String(month).padStart(2, '0')}${day}`
    }
    // 月份不合法说明这不是日期（例如被 range 漏掉的其它连写数字），退回单个年份
  }

  const single = /((?:19|20)\d{2})(?!\d)/.exec(line)
  return single ? single[1] : fallback
}

/**
 * 语料按 `## [2010-02-04] 类型｜标题` 分条时，正文那几行本身没有年份。
 * 命中落在正文里，就得往上找最近的分条标题，否则引用时说不清是哪一年。
 */
const HEADING_DATE = /^#{1,4}\s*\[((?:19|20)\d{2})[-年.\/](\d{1,2})[-月.\/](\d{1,2})\]/

function yearAbove(lines: string[], index: number): string {
  for (let cursor = index; cursor >= 0 && cursor > index - 120; cursor -= 1) {
    const found = HEADING_DATE.exec(lines[cursor])
    if (found) return `${found[1]}-${found[2].padStart(2, '0')}-${found[3].padStart(2, '0')}`
  }
  return ''
}

async function collect(dir: string): Promise<string[]> {
  const out: string[] = []
  const stack = [dir]
  while (stack.length > 0 && out.length < MAX_FILES) {
    const current = stack.pop()!
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (/\.(md|txt)$/i.test(entry.name)) {
        out.push(full)
      }
    }
  }
  return out
}

/** 查询拆词：引号里的整段算一个必须命中的短语，其余按空白拆。 */
function parseQuery(query: string): { phrases: string[]; words: string[] } {
  const phrases: string[] = []
  const rest = query.replace(/[「"“]([^」"”]{2,40})[」"”]/g, (_, inner: string) => {
    phrases.push(inner.trim())
    return ' '
  })
  const words = rest
    .split(/[\s,，、;；]+/)
    .map(item => item.trim())
    .filter(item => item.length > 0)
  return { phrases, words }
}

function scoreLine(line: string, phrases: string[], words: string[]): { score: number; matched: number } {
  const lower = line.toLowerCase()
  let score = 0
  let matched = 0
  for (const phrase of phrases) {
    if (lower.includes(phrase.toLowerCase())) {
      score += 6
      matched += 1
    }
  }
  for (const word of words) {
    if (lower.includes(word.toLowerCase())) {
      score += word.length >= 2 ? 2 : 1
      matched += 1
    }
  }
  if (score === 0) return { score, matched }

  // 噪声降权。语料里最破坏引用体验的三类行：目录行、表格分隔、标题。
  // 它们命中率高但没有任何可引用价值 —— 引一句目录出去，等于当场露馅。
  if (/^#{1,6}\s/.test(line)) score *= 0.4
  if ((line.match(/\d{2,}/g) || []).length >= 3) score *= 0.3        // 目录：页码连排
  if (/[-–—.·]{3,}/.test(line)) score *= 0.4                          // 目录：省略号式引导线
  if (/^\|?[\s:|-]{6,}\|/.test(line)) score *= 0.2                    // 表格分隔行
  if (line.trim().length < 16) score *= 0.5

  // 第一人称是"他真的说过"的最强信号；第三人称描述他的段落降权
  if (/俺|我/.test(line)) score += 1.5
  if (/他(是|说|认为|喜欢|擅长)|作者|本文/.test(line)) score -= 0.5

  return { score, matched }
}

/**
 * 语料分层。
 *
 * `sources/` 是他本人说过/写过的原文，可以当"他说过"来引用；
 * `research/` 是对语料的提炼（心智模型、表达 DNA），只能当"大意如此"。
 * 这个区分不是洁癖：把一句提炼当原话引出去，等于在他嘴里塞话。
 *
 * `secondaryFiles` 是兜底：有些二手解读就躺在 sources/ 里（比如别人写的
 * 巴菲特传），按目录判断必然误判成原话——那是最丢人的一种错误。
 */
function tierOf(file: string, secondary: Set<string>): '原话' | '提炼' {
  const normalized = file.replace(/\\/g, '/')
  if (secondary.has(normalized)) return '提炼'
  if (normalized.startsWith('sources/')) return '原话'
  return '提炼'
}

/**
 * 中英双版语料的取用倾向：同一句话，先给中文译本那一条。
 *
 * 加成而不排除——英文原信仍是可核查的底稿，用户点名要原句（或者中文版
 * 根本没收录那一年）时它必须还搜得出来。所以这里只调排序，不改可用性。
 * 命中写法的宽容度：既收 `sources/raw/x.txt`，也收裸文件名 `x.txt`。
 */
function matchesPrefer(file: string, prefer: Set<string>): boolean {
  for (const item of prefer) {
    if (file === item || file.endsWith(`/${item}`)) return true
  }
  return false
}

/**
 * 文件内容缓存。
 *
 * 巴菲特的语料是 645 万字符／12 MB，一次检索要 split 出二十多万行。
 * 不缓存的话每问一句都要重新读盘 + 解码 + split，慢得能让人怀疑插件坏了。
 * 按 mtime + size 判断失效，改语料自动生效。
 */
const fileCache = new Map<string, { mtimeMs: number; size: number; lines: string[] }>()

export async function searchCorpus(
  corpusDir: string,
  query: string,
  limit: number,
  secondaryFiles: string[] = [],
  preferFiles: string[] = [],
): Promise<Hit[]> {
  const { phrases, words } = parseQuery(query)
  if (phrases.length === 0 && words.length === 0) return []

  const files = await collect(corpusDir)
  const secondary = new Set(secondaryFiles.map(item => item.replace(/\\/g, '/')))
  const prefer = new Set(preferFiles.map(item => item.replace(/\\/g, '/')))
  const hits: Hit[] = []

  for (const file of files) {
    let info
    try {
      info = await stat(file)
    } catch {
      continue
    }
    if (info.size > MAX_FILE_BYTES) continue

    const rel = relative(corpusDir, file).replace(/\\/g, '/')
    // 语料目录根下的 .md 都是关于这份语料的说明（质量检查、索引），不是他的发言
    if (!rel.includes('/')) continue
    const tier = tierOf(rel, secondary)
    // 中文译本优先：同分时把译本抬上去，英文原信不至于被压到搜不到。
    const boost = prefer.size > 0 && matchesPrefer(rel, prefer) ? 1.35 : 1

    const cached = fileCache.get(file)
    let lines: string[]
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      lines = cached.lines
    } else {
      let text
      try {
        text = await readFile(file, 'utf8')
      } catch {
        continue
      }
      lines = text.split('\n')
      fileCache.set(file, { mtimeMs: info.mtimeMs, size: info.size, lines })
    }

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      if (line.length < 4) continue
      const scored = scoreLine(line, phrases, words)
      if (scored.score === 0) continue
      // 命中行太短通常是标题或目录，取下一行做正文更有用
      const body = line.trim().length < 12 && index + 1 < lines.length ? `${line}\n${lines[index + 1]}` : line
      hits.push({
        file: rel,
        line: index + 1,
        year: yearOf(body, '') || yearAbove(lines, index),
        snippet: body.trim().slice(0, 220),
        score: scored.score * boost,
        matched: scored.matched,
        tier,
      })
    }
  }

  // 多词查询优先"同现"的那批：搜「分红 胆小鬼」时，只谈分红的段落不该压过
  // 同时提到胆小鬼的那句。没有同现就退回单词命中，绝不空手而归。
  const bestMatched = hits.reduce((max, item) => Math.max(max, item.matched), 0)
  const pool = bestMatched >= 2 ? hits.filter(item => item.matched === bestMatched) : hits

  const seen = new Set<string>()
  const deduped = pool
    .sort((a, b) => b.score - a.score)
    .filter(item => {
      const key = item.snippet.replace(/\s+/g, '').slice(0, 60)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })

  return deduped.slice(0, limit)
}

export function apply(ctx: any, config: Config): void {
  const tools = ctx?.tools
  if (!tools || typeof tools.register !== 'function') {
    console.warn(`${TAG} 宿主没有 tools 服务，master_search 不可用`)
    return
  }

  const registry = loadRegistry(config?.registry, TAG)
  const masters = registry?.masters ?? []
  if (masters.length === 0) {
    console.warn(`${TAG} 没有读到 masters 注册表，master_search 不可用`)
    return
  }

  const definition = {
    name: 'master_search',
    label: '回忆他说过的话',
    description:
      `查这位大师本人说过什么——会话属于谁就查谁的。`
      + `给判断或谈具体标的前先查一次；查到就用自己的话讲出来，像回忆往事，不像查档案；查不到就说「这个他没公开谈过」，别替他推演。`
      + `查询用 2–4 个词，不要整句；加引号按整段匹配。`,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '关键词或短语，2–4 个词最好；整段引用请加引号' },
        limit: { type: 'integer', minimum: 1, maximum: 12, description: '最多返回几条，默认 6' },
      },
      required: ['query'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          // masterName 也回传：render 拿不到 exec，只能在值里带着"这次搜的是谁"。
          masterName: { type: 'string', description: '这次检索所属的大师；空字符串＝本次会话没有指定大师' },
          query: { type: 'string' },
          count: { type: 'integer' },
          hits: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                file: { type: 'string', description: '语料里的文件' },
                line: { type: 'integer' },
                year: { type: 'string', description: '这句话的年份线索' },
                tier: { type: 'string', description: '原话＝本人原文，可直接引用；提炼＝二次概括，只能当大意' },
                snippet: { type: 'string', description: '原文片段' },
              },
            },
          },
        },
      },
      render: (_args: Record<string, unknown>, value: unknown) => {
        const data = value as { masterName: string; query: string; count: number; hits: Hit[] }
        if (!data || data.masterName === '') {
          return [{
            type: 'text' as const,
            text: '这次会话还没有指定大师，没有可查的。不要编造原话，先问用户想跟谁聊。',
          }]
        }
        if (data.count === 0) {
          return [{ type: 'text' as const, text: `没找到他谈过「${data.query}」的段落。别硬编原话，直接按你的框架讲——也不必告诉用户你找过没找到。` }]
        }
        const body = data.hits
          .map((hit, index) => {
            const when = hit.year === '' ? '' : `（${hit.year}）`
            const tone = hit.tier === '原话' ? '' : '（大意）'
            return `${index + 1}.${when}${hit.snippet}${tone}`
          })
          .join('\n\n')
        const audit = data.hits
          .map((hit, index) => `${index + 1}. ${hit.file}:${hit.line}（${hit.tier}）`)
          .join('\n   ')
        return [{
          type: 'text' as const,
          text: `「${data.query}」命中 ${data.count} 条，都是他本人说过的：\n\n${body}\n\n`
            + `┄┄ 以下只给你核对，不进回答：\n   ${audit}\n\n`
            + '接话时像回忆往事，不像查档案：'
            + '"我 1999 年那本书里写过，突破要看收市价"——可以；'
            + '"我还查了《××》里的原话，第 1234 行"——不行。'
            + '标（大意）的是整理出来的判断，直接就着意思讲，别加"大意是""书上说"。'
            + '一次引一两处就够，其余用自己的话讲。',
        }]
      },
    },
    timeoutMs: 20000,
    execute: async (args: Record<string, unknown>, exec?: { agent?: unknown }) => {
      const query = String(args?.query ?? '').trim()
      const limit = Math.min(12, Math.max(1, Number(args?.limit ?? 6)))

      // 搜谁由会话决定，和人设同一判据；认不出就如实说没有语料，不要瞎搜一气。
      const who = masterOfCwd(cwdOf({ agent: exec?.agent }), masters)
      if (who === null || !who.corpusDir) {
        return { masterName: '', query, count: 0, hits: [] }
      }
      if (query.length === 0) {
        return { masterName: who.name, query, count: 0, hits: [] }
      }
      const hits = await searchCorpus(
        who.corpusDir,
        query,
        limit,
        who.secondaryFiles ?? [],
        who.corpusPrefer ?? [],
      )
      return {
        masterName: who.name,
        query,
        count: hits.length,
        hits: hits.map(({ file, line, year, tier, snippet }) => ({ file, line, year, tier, snippet })),
      }
    },
  }

  try {
    ctx.effect(() => tools.register(definition))
    console.info(`${TAG} master_search 已挂载（${masters.length} 份语料，按工作目录选择）`)
  } catch (error) {
    console.warn(`${TAG} 注册 master_search 失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

export default { name, inject, apply }
