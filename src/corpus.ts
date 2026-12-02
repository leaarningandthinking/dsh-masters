/**
 * master_search —— 在这位大师自己的语料里搜原话。
 *
 * 存在的理由：这个项目的定位是"被一个人说服"，不是"得到一个结论"。
 * 说服的技术前提是**他说过**。语料有 0.8–2 MB，进不了 prompt，
 * 只能搜；搜到的是原文，引用时带出处，说服力比"模仿语气"高一个数量级。
 *
 * 刻意做成 preset 内的子插件（`dsh-masters/corpus`），不是宿主级：
 * 普通会话不该看到这个工具。每个 master 的 preset 各挂一份，只指向自己的目录。
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'

export const name = 'masters-corpus'
export const inject = ['tools']

export interface Config {
  /** master id，用于日志与错误信息 */
  masterId: string
  /** 展示名 */
  masterName?: string
  /** 语料目录（绝对路径，由 cordis.patch.yml 里的 !!js 解析） */
  corpusDir: string
  /** 语料是什么东西（股东信 / 论坛帖 / 访谈）。写进工具描述，避免模型找错地方 */
  corpusLabel?: string
  /** 相对 corpusDir 的路径：这些文件是别人写的解读，不能当"他说过" */
  secondaryFiles?: string[]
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
const SKIP_DIRS = new Set(['node_modules', '.git', '.DS_Store'])

/** 把 "2015年" / "2015-09-18" / "2015.9" 这类抽出来，引用时好说出处。 */
function yearOf(line: string, fallback: string): string {
  const match = line.match(/(19|20)\d{2}\s*[-年.\/]?\s*(\d{1,2})?/)
  if (match) {
    const [whole, , month] = match
    return month ? `${match[0].replace(/[.／/]/g, '-').replace('年', '-').replace('月', '')}` : whole
  }
  return fallback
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
): Promise<Hit[]> {
  const { phrases, words } = parseQuery(query)
  if (phrases.length === 0 && words.length === 0) return []

  const files = await collect(corpusDir)
  const secondary = new Set(secondaryFiles.map(item => item.replace(/\\/g, '/')))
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
        year: yearOf(body, '年份未标'),
        snippet: body.trim().slice(0, 220),
        score: scored.score,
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

  const dir = config?.corpusDir
  const who = config?.masterName ?? config?.masterId ?? '这位大师'
  const what = config?.corpusLabel ?? '公开语料（文章、专栏、实盘记录、论坛发言）'
  const secondary = config?.secondaryFiles ?? []
  if (!dir) {
    console.warn(`${TAG} 缺少 corpusDir，master_search 不可用`)
    return
  }

  const definition = {
    name: 'master_search',
    label: '搜他的原话',
    description:
      `在${who}的${what}里搜原话。`
      + `用户问到具体标的、具体观点，或者你要给出一个判断之前，先搜一次；`
      + `搜到就引用，并说清是哪一篇、哪一年。搜不到就回「这个他没公开谈过」，不要替他推演。`
      + `查询用短词或短语，不要整句；加引号的短语会按整段匹配。`
      + (what.includes('双语') ? `中英文语料各占一部分：中文词搜不到，就换英文关键词再搜一次。` : ''),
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
                tier: { type: 'string', description: '原话＝本人原文，可直接引用；提炼＝对他观点的二次概括，只能当大意' },
                snippet: { type: 'string', description: '原文片段' },
              },
            },
          },
        },
      },
      render: (_args: Record<string, unknown>, value: unknown) => {
        const data = value as { query: string; count: number; hits: Hit[] }
        if (!data || data.count === 0) {
          return [{ type: 'text' as const, text: `${who}的语料里没搜到「${data?.query ?? ''}」。可以说他没公开谈过，不要替他推演。` }]
        }
        const body = data.hits
          .map((hit, index) => `${index + 1}. ${hit.snippet}\n   —— ${hit.file} 第 ${hit.line} 行（${hit.tier}，${hit.year}）`)
          .join('\n')
        return [{
          type: 'text' as const,
          text: `「${data.query}」命中 ${data.count} 条：\n${body}\n\n`
            + '标「原话」的可以直接引用；标「提炼」的是对他观点的二次概括，引用时要说"大意是"，不要当原句。',
        }]
      },
    },
    timeoutMs: 20000,
    execute: async (args: Record<string, unknown>) => {
      const query = String(args?.query ?? '').trim()
      const limit = Math.min(12, Math.max(1, Number(args?.limit ?? 6)))
      if (query.length === 0) {
        return { query, count: 0, hits: [] }
      }
      const hits = await searchCorpus(dir, query, limit, secondary)
      return {
        query,
        count: hits.length,
        hits: hits.map(({ file, line, year, tier, snippet }) => ({ file, line, year, tier, snippet })),
      }
    },
  }

  try {
    ctx.effect(() => tools.register(definition))
    console.info(`${TAG} ${who}：master_search 已挂载（语料 ${dir}）`)
  } catch (error) {
    console.warn(`${TAG} 注册 master_search 失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

export default { name, inject, apply }
