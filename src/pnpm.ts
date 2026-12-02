/**
 * 把宿主的「装插件」动作从客户端内置的 pnpm 11 换成 pnpm 12。
 *
 * 起因是一个具体报错：桌面 profile 的 pnpm-workspace.yaml 写着
 * `nodeLinker: hoisted`，而 pnpm 10/11 在这种布局上做 importPackage 必报
 * ERR_PNPM_EIO，于是客户端里点「安装」永远装不上，pnpm 自己也在日志里提示
 * 「Update available! 11.28.5 → 12.x」。
 *
 * 为什么不能靠配置解决：插件管理器读的是
 *   this.profile.packageManager ?? { command: this.pnpmCommand }
 * 也就是 profileContext 里那一项**优先于**它自己的 pnpmCommand 配置。
 * 而桌面客户端启动宿主时（dsh-desktop-host 的 main）把这一项填成了绝对值：
 *   { command: process.execPath, args: ['--expose-internals', '<安装包>/.../pnpm/bin/pnpm.mjs'] }
 * 命令是绝对的，PATH 上放什么版本的 pnpm 都不影响它；patch 层也够不着
 * （那是 Electron 主进程传进来的 argv，不是 cordis 配置）。
 *
 * 能改的只剩运行时的那个对象：profileContext 是普通对象字面量，插件管理器
 * 每次操作都重新读 profile.packageManager。所以这里直接改写它——不动安装包，
 * 客户端升级不会被覆盖，卸载本插件即恢复原状。
 *
 * 只在客户端（有注入）时才动手；纯命令行 profile 交给它自己的 pnpmCommand 与 PATH，
 * 免得抢走用户显式配置的选择权。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 宿主传给插件管理器的 pnpm 调用方式。 */
export interface PnpmInvocation {
  command: string
  args: string[]
  env?: Record<string, string>
}

export interface PreferredPnpm {
  invocation: PnpmInvocation
  version: string
  /** pnpm.mjs 的绝对路径，只用于日志。 */
  entry: string
}

/** 低于这个主版本就不换：pnpm 9/10/11 都可能踩 ERR_PNPM_EIO，11 是客户端内置的那个。 */
const MIN_MAJOR = 12

/**
 * 候选位置。环境变量排第一，是为了让用户在不动代码的前提下换版本
 * （比如以后客户端自己升到 13，或者想临时退回本机 pnpm）。
 */
function candidates(): string[] {
  const list: string[] = []
  const configured = process.env.DSH_PNPM_DIR
  if (configured) list.push(configured)
  // 默认落点：npm install --prefix ~/.local/share/dsh-pnpm12 pnpm@12
  list.push(join(homedir(), '.local/share/dsh-pnpm12/node_modules/pnpm'))
  return list
}

/** 读 package.json 判断主版本；读不到就当它不存在，绝不抛。 */
function versionOf(dir: string): string | undefined {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const version = String(pkg?.version ?? '')
    return /^\d+\.\d+\.\d+/.test(version) ? version : undefined
  } catch {
    return undefined
  }
}

/**
 * 找一个够新的 pnpm，并拼出和客户端一致的调用方式。
 *
 * 仍然用 `process.execPath + pnpm.mjs`，不直接执行 `bin/pnpm`：桌面宿主跑在
 * Electron 里，process.execPath 是 Electron 本体，只有带上 ELECTRON_RUN_AS_NODE
 * 才当 Node 用（漏了它会弹出一个新窗口）。pnpm 12 的 bin 目录里只剩 pnpm.mjs，
 * 连 .cjs 都没有了，所以这条路本来就是唯一可行的。
 */
export function preferredPnpm(previous?: PnpmInvocation): PreferredPnpm | undefined {
  for (const dir of candidates()) {
    const version = versionOf(dir)
    if (version === undefined || Number(version.split('.')[0]) < MIN_MAJOR) continue
    const entry = join(dir, 'bin/pnpm.mjs')
    if (!existsSync(entry)) continue

    // 原样保留宿主的 env：PATH 里有安装包自带的 node 启动器，
    // 生命周期脚本（node-gyp、prepare）靠它找 node。
    const env: Record<string, string> = { ...(previous?.env ?? {}) }
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'

    return {
      version,
      entry,
      invocation: { command: process.execPath, args: ['--expose-internals', entry], env },
    }
  }
  return undefined
}

/**
 * 就地改写 profileContext。返回换了之后的版本号（没换返回 undefined），
 * 调用方只拿它打一行日志——这里出任何问题都不该拦住插件本身启动。
 */
export function switchHostPnpm(profile: any): string | undefined {
  if (!profile || typeof profile !== 'object') return undefined
  // 没有注入项 = 不是桌面客户端启动的宿主，尊重它自己的 pnpmCommand / PATH。
  if (profile.packageManager === undefined) return undefined
  const preferred = preferredPnpm(profile.packageManager)
  if (!preferred) return undefined
  profile.packageManager = preferred.invocation
  return preferred.version
}
