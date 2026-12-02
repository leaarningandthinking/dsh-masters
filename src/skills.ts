/**
 * 按工作目录提供 skill —— 一个 preset 挂 N 位大师的 skill，但每场会话只看得见自己那份。
 *
 * 为什么不是把十几个 skill 目录都塞进 dsh-skill-filesystem 的 customSkillDirs：
 * 那样系统提示里会同时列出十几份 skill 的 name + description，模型会挑错，
 * 而且每份 description 都要占 token（这几份 SKILL.md 单是头部就有 1–2 KB）。
 *
 * 宿主本来就留了口子：SkillProvider.list(options) 收 `cwd`
 * （注释原话 "cwd selects workspace-sensitive skills"），所以「一个目录 = 一套 skill」
 * 是官方承认的模型，不是我们发明的。这样 identity 的三层判据统一到 cwd 一个信号上。
 */

import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { loadRegistry, masterOfCwd, type MasterConfig } from './shared.js'

export const name = 'masters-skills'

/** skills 用来注册 provider；没有它就没法把 skill 挂进目录。 */
export const inject = ['skills']

const TAG = '[masters/skills]'
const PROVIDER = 'masters'

interface Parsed {
  name: string
  description: string
  body: string
}

/**
 * 解析 SKILL.md 的 YAML 头。只认 name 和 description 两个键——
 * 这两个是 skill 目录真正需要的；其余字段（我们自己的标签、来源注释）留着没用。
 * 顺手支持 `description: |` 这种块标量，因为这几份 skill 都是这么写的。
 */
export function parseSkill(text: string): Parsed | null {
  const normalized = text.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return null
  const headEnd = normalized.indexOf('\n---', 3)
  if (headEnd === -1) return null

  const head = normalized.slice(4, headEnd).split('\n')
  const bodyStart = normalized.indexOf('\n', headEnd + 1)
  const body = bodyStart === -1 ? '' : normalized.slice(bodyStart + 1)

  let name = ''
  let description = ''
  for (let index = 0; index < head.length; index += 1) {
    const line = head[index]
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (!match) continue
    const [, key, raw] = match
    if (key === 'name') {
      name = raw.trim().replace(/^['"]|['"]$/g, '')
      continue
    }
    if (key !== 'description') continue
    if (raw.trim() === '|' || raw.trim() === '|-') {
      // 块标量：后续所有比 key 缩进更深的行都属于它。
      const keyIndent = line.length - line.trimStart().length
      const collected: string[] = []
      let padding = Number.POSITIVE_INFINITY
      for (let next = index + 1; next < head.length; next += 1) {
        const item = head[next]
        if (item.trim() === '') {
          collected.push('')
          continue
        }
        const indent = item.length - item.trimStart().length
        if (indent <= keyIndent) break
        padding = Math.min(padding, indent)
        collected.push(item)
      }
      const dedented = collected.map(item => (item.trim() === '' ? '' : item.slice(Number.isFinite(padding) ? padding : 0)))
      description = dedented.join('\n').trim()
    } else {
      description = raw.trim().replace(/^['"]|['"]$/g, '')
    }
  }

  if (name === '') return null
  return { name, description, body }
}

interface CacheEntry {
  mtimeMs: number
  size: number
  parsed: Parsed
}

export function apply(ctx: any, config: { registry?: string }): void {
  const registry = loadRegistry(config?.registry, TAG)
  const masters = registry?.masters ?? []
  if (masters.length === 0) {
    console.warn(`${TAG} 没有读到 masters 注册表，skill provider 不会注册`)
    return
  }

  const cache = new Map<string, CacheEntry>()

  /** 读并解析某位大师的 SKILL.md；文件不见了返回 null（不抛，缺 skill 不影响对话）。 */
  async function load(master: MasterConfig): Promise<Parsed | null> {
    if (!master.skillDir) return null
    const file = join(master.skillDir, 'SKILL.md')
    let info
    try {
      info = await stat(file)
    } catch {
      return null
    }
    const hit = cache.get(file)
    if (hit !== undefined && hit.mtimeMs === info.mtimeMs && hit.size === info.size) return hit.parsed
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch {
      return null
    }
    const parsed = parseSkill(text)
    if (parsed === null) {
      console.warn(`${TAG} ${master.name} 的 SKILL.md 缺 name，跳过`)
      return null
    }
    cache.set(file, { mtimeMs: info.mtimeMs, size: info.size, parsed })
    return parsed
  }

  ctx.effect(() => ctx.skills.registerProvider(() => ({
    name: PROVIDER,

    /**
     * 只回当前 cwd 那一位的 skill。没有 cwd 或认不出时回空数组而不是报错：
     * 认不出只说明"这场会话没选定大师"，不该让 skill 目录整体失灵。
     */
    async list(options: { cwd?: string; signal?: AbortSignal }) {
      const who = masterOfCwd(options?.cwd, masters)
      if (who === null) return []
      options?.signal?.throwIfAborted()
      const parsed = await load(who)
      if (parsed === null) return []
      const file = join(who.skillDir as string, 'SKILL.md')
      return [{
        name: parsed.name,
        description: parsed.description,
        invocation: { modelInvocable: true, userInvocable: true },
        source: 'custom' as const,
        provider: PROVIDER,
        rank: 0,
        // locator 是不透明的句柄，原样还给 get()；这里存路径就够。
        locator: { path: file, directory: who.skillDir as string },
        path: file,
      }]
    },

    async get(candidate: any, options: { signal?: AbortSignal }) {
      const locator = candidate?.locator as { path?: string; directory?: string } | undefined
      if (!locator?.path) return undefined
      options?.signal?.throwIfAborted()
      let text: string
      try {
        text = await readFile(locator.path, 'utf8')
      } catch {
        return undefined
      }
      const parsed = parseSkill(text)
      if (parsed === null) return undefined
      return {
        name: parsed.name,
        description: parsed.description,
        // body 已去掉 frontmatter：模型读 skill 时不需要再看一遍元数据。
        content: parsed.body,
        invocation: { modelInvocable: true, userInvocable: true },
        source: 'custom' as const,
        provider: PROVIDER,
        // 让 references/ 里的相对路径能被读到。
        resourceBase: { kind: 'directory' as const, path: locator.directory as string },
        path: locator.path,
      }
    },
  })))

  console.log(`${TAG} skill provider 已注册（${masters.length} 位大师，按工作目录投放）`)
}

export default { name, inject, apply }
