/**
 * 宿主侧入口。只有一件事要做：让这个包作为 cordis 插件被加载。
 *
 * 为什么需要它 —— 客户端的卡片墙、头像、输入区光都在 dist/client.js 里，
 * 但宿主只给「已加载的 cordis 插件」登记客户端 bundle（__DSH_BOOT__.entries）。
 * 没有这个入口，package.json 里写再多 dsh.client.inject 也没人读。
 *
 * 所以它刻意保持空：不注册工具、不注册命令、不加钩子。
 * 普通会话不该因为装了「与大师对话」而多出任何东西 ——
 * 所有人设、语料、工具都关在各自 preset 的层里。
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRoster } from './roster.js'

export const name = 'masters'

/** 不依赖任何宿主服务：它在宿主里唯一的作用就是"被加载过"这一次。 */
export const inject: string[] = []

export async function apply(ctx: any): Promise<void> {
  const tag = '[masters]'

  // 身份预约簿：客户端点卡片时写，preset 里的人设插件首轮读。
  // 注册在全局，是因为 preset 是隔离作用域、写在里面的服务客户端够不着；
  // 而一个空服务对普通会话没有任何影响（不注册工具、不加提示段）。
  if (ctx.get?.('mastersRoster') === undefined) {
    createRoster(ctx)
  }

  let line: string
  try {
    // 必须走 fileURLToPath：路径里有中文时 URL.pathname 会留下 %E7%BC%96… 这种编码，
    // readFile 直接 ENOENT。这个坑只在中文目录下出现，英文路径测不出来。
    const here = fileURLToPath(new URL('.', import.meta.url))
    const manifest = JSON.parse(await readFile(join(here, '../assets/manifest.json'), 'utf8'))
    const names = (manifest.masters ?? []).map((item: { name: string }) => item.name)
    line = names.length ? `${names.join('、')} 已就位（左侧栏「与投资大师对话」）` : '没有可用的 master.json'
  } catch (error) {
    line = `读取 manifest 失败：${error instanceof Error ? error.message : String(error)}`
  }
  // 无条件走 console：宿主的 ctx.logger 在启动早期可能是空实现，
  // 只信它的话，这个入口"到底跑没跑"就永远看不见。
  console.log(`${tag} ${line}`)
  ctx.logger?.info?.(line)
}

export default { name, inject, apply }
