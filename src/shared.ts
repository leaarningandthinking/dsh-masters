/**
 * 「这一轮是谁」只在一处判断，三处消费。
 *
 * 为什么用 cwd 而不是别的：宿主里「身份」可以从三个地方读——
 * 会话日志（异步）、preset id（静态，等于把人数变成下拉行数）、工作目录（同步）。
 * 工作目录是唯一同时满足「同步可得」「随会话持久化」「重放可复现」的信号，
 * 而且宿主自己的 skill provider 就是按 cwd 选 skill 的（SkillLookupOptions.cwd），
 * 说明「一个目录 = 一类人格」本来就是宿主承认的模型。
 *
 * 于是三层的判据完全一致，不存在"人设说是巴菲特、语料搜成鹿鼎公"这种错位：
 *   persona.ts  组装系统提示时读 session.header.cwd
 *   skills.ts   provider.list({ cwd }) 里读同一个 cwd
 *   corpus.ts   工具执行时读同一个 cwd
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/** 工作区根目录名，落在 ~/Documents/<这个>/<master id>。 */
export const WORKSPACE_DIR_NAME = '大师对话'

/**
 * host 侧运行时注册表（assets/masters.json，由 scripts/gen.mjs 生成）。
 *
 * 三个插件都要这份列表，所以放在 patch 里会写三遍；改成读一个文件。
 * 里面的路径是**相对包根**的（dist 是构建产物，不能写死构建机的路径），
 * 这里按 registry 的位置反推包根再解析成绝对路径。
 */
export interface Registry {
  workspaceRoot: string
  masters: MasterConfig[]
}

export function loadRegistry(registryPath: unknown, tag: string): Registry | null {
  if (typeof registryPath !== 'string' || registryPath === '') {
    console.warn(`${tag} config.registry 没给，找不到大师列表`)
    return null
  }
  try {
    const raw = JSON.parse(readFileSync(registryPath, 'utf8'))
    // registry 在 <包根>/assets/ 下，所以包根是它的上两级。
    const pkgRoot = dirname(dirname(registryPath))
    const list: MasterConfig[] = (raw?.masters ?? []).map((item: MasterConfig) => ({
      ...item,
      corpusDir: typeof item.corpusDir === 'string' ? resolve(pkgRoot, item.corpusDir) : undefined,
      skillDir: typeof item.skillDir === 'string' ? resolve(pkgRoot, item.skillDir) : undefined,
    }))
    return {
      workspaceRoot: typeof raw?.workspaceRoot === 'string' ? raw.workspaceRoot : `Documents/${WORKSPACE_DIR_NAME}`,
      masters: list,
    }
  } catch (error) {
    console.warn(`${tag} 读不到 registry（${registryPath}）：${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

/** 一位大师在 host 侧的静态配置（由 scripts/gen.mjs 写进 cordis.patch.yml）。 */
export interface MasterConfig {
  id: string
  name: string
  /** 常驻人设前缀，生成时已渲染成文。 */
  prefix?: string
  /** 语料目录（绝对路径）。 */
  corpusDir?: string
  /** 语料是什么东西，写进工具描述。 */
  corpusLabel?: string
  /** 相对 corpusDir：别人写的解读，不能当"他说过"。 */
  secondaryFiles?: string[]
  /**
   * 相对 corpusDir：原文里要**优先**取用的那一批（同一句有中英两版时用中文版）。
   * 只影响排序，不影响能不能被搜到——英文原信仍是可核查的那一份。
   */
  corpusPrefer?: string[]
  /** skill 目录（含 SKILL.md）。 */
  skillDir?: string
}

/**
 * 从一个绝对路径里取末段。手写而不是用 node:path 的 basename，
 * 是因为这个模块也会被打进客户端 bundle（浏览器里没有 node:path），
 * 而两端拿到的都是同一台机器的路径，分隔符判断可以就地做掉。
 */
export function lastSegment(path: unknown): string {
  if (typeof path !== 'string') return ''
  const trimmed = path.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return cut === -1 ? trimmed : trimmed.slice(cut + 1)
}

/**
 * cwd → 大师。只认末段，不校验父目录名：
 * 用户完全可能把「巴菲特」的工作区挪到别处（工作区是可移动的），
 * 只要末段仍是那位大师的 id 就还算他。认错的条件是"恰好有个同名目录
 * 又在「大师」模式下开会话"，代价只是聊错人，不是数据错乱。
 */
export function masterOfCwd<T extends { id: string }>(
  cwd: unknown,
  masters: readonly T[],
): T | null {
  const id = lastSegment(cwd)
  if (id === '') return null
  return masters.find(item => item.id === id) ?? null
}

/**
 * 会话对象 → cwd。
 *
 * 三条路都试，是因为 agent 的具体实现（ReactLoopAgent）不在类型契约里：
 * `session.header.cwd` 是 SessionHeader 的公开字段，最稳；另外两条是
 * 万一将来换了实现还能兜住。取到就用，取不到返回 undefined，
 * 调用方一律当"认不出是谁"处理，绝不抛错——认错人是小事，
 * 让整轮组装失败是大事。
 */
export function cwdOf(context: unknown): string | undefined {
  const agent = (context as { agent?: Record<string, any> } | undefined)?.agent
  if (!agent) return undefined
  const candidates = [
    agent.session?.header?.cwd,
    agent.session?.cwd,
    agent.cwd,
  ]
  for (const item of candidates) {
    if (typeof item === 'string' && item !== '') return item
  }
  return undefined
}
