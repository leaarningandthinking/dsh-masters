/**
 * 宿主侧入口。两件事：让这个包作为 cordis 插件被加载；把大师的工作目录备好。
 *
 * 为什么需要"被加载" —— 客户端的卡片墙、头像、输入区光都在 dist/client.js 里，
 * 但宿主只给「已加载的 cordis 插件」登记客户端 bundle（__DSH_BOOT__.entries）。
 * 没有这个入口，package.json 里写再多 dsh.client.inject 也没人读。
 *
 * 为什么在这里建目录 —— 工作区是"第一次跟某位大师说话"时才注册的（客户端点卡片
 * 那一刻），但宿主规定工作区目录必须**已经存在**才能注册。于是把两件事拆开：
 * 目录由宿主静默备好（十几个空文件夹，看不见），工作区记录等用户真的用到才建。
 * 结果是：侧栏里的工作区数量 = 用户真正聊过的大师数，而不是大师总数。
 *
 * 除此之外它只多做一件事：把客户端宿主的「装插件」换成 pnpm 12（见 pnpm.ts，
 * 客户端内置的 11 在 hoisted 布局上装不了插件）。不注册工具、不注册命令、
 * 不加提示段——普通会话不该因为装了「与大师对话」而多出任何东西。
 */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { WORKSPACE_DIR_NAME } from './shared.js'
import { switchHostPnpm } from './pnpm.js'

export const name = 'masters'

/** 不依赖任何宿主服务：它在宿主里唯一的作用就是"被加载过"这一次。 */
export const inject: string[] = []

/** 所有大师工作区的父目录，和客户端 client/index.cjs 里的算法必须一致。 */
function workspaceRoot(): string {
  return join(homedir(), 'Documents', WORKSPACE_DIR_NAME)
}

export async function apply(ctx: any): Promise<void> {
  const tag = '[masters]'
  const root = workspaceRoot()

  let line: string
  try {
    // 必须走 fileURLToPath：路径里有中文时 URL.pathname 会留下 %E7%BC%96… 这种编码，
    // readFile 直接 ENOENT。这个坑只在中文目录下出现，英文路径测不出来。
    const here = fileURLToPath(new URL('.', import.meta.url))
    const manifest = JSON.parse(await readFile(join(here, '../assets/manifest.json'), 'utf8'))
    const entries: Array<{ id: string; name: string }> = manifest.masters ?? []
    const names = entries.map(item => item.name)

    // 静默备目录。失败不算致命：真到用户点卡片那一刻，客户端会报出更具体的错。
    try {
      await mkdir(root, { recursive: true })
      for (const item of entries) await mkdir(join(root, item.id), { recursive: true })
    } catch (error) {
      console.warn(`${tag} 准备工作目录失败：${error instanceof Error ? error.message : String(error)}`)
    }

    line = names.length
      ? `${names.join('、')} 已就位（左侧栏「与投资大师对话」；工作目录 ${root}）`
      : '没有可用的 master.json'
  } catch (error) {
    line = `读取 manifest 失败：${error instanceof Error ? error.message : String(error)}`
  }
  // 无条件走 console：宿主的 ctx.logger 在启动早期可能是空实现，
  // 只信它的话，这个入口"到底跑没跑"就永远看不见。
  console.log(`${tag} ${line}`)
  ctx.logger?.info?.(line)

  applyHostPnpm(ctx, tag)
}

/**
 * 换掉宿主注入的 pnpm。profileContext 是普通对象字面量，插件管理器每次操作
 * 都重新读它，所以就地改写就够了；服务还没就绪时用 ctx.inject 等它一下。
 *
 * 失败一律吞掉只打一行警告：装插件换不了 pnpm 顶多是装不上插件，
 * 而插件入口抛错会让整个 profile 起不来——两者的代价差得太远。
 */
function applyHostPnpm(ctx: any, tag: string): void {
  const run = (profile: any): void => {
    try {
      const version = switchHostPnpm(profile)
      if (version) console.log(`${tag} 宿主装插件改用 pnpm ${version}`)
    } catch (error) {
      console.warn(`${tag} 切换 pnpm 失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  try {
    const profile = ctx.get?.('profileContext')
    if (profile) {
      run(profile)
      return
    }
    ctx.inject?.(['profileContext'], (inner: any) => run(inner.profileContext))
  } catch (error) {
    console.warn(`${tag} 取不到 profileContext：${error instanceof Error ? error.message : String(error)}`)
  }
}

export default { name, inject, apply }
