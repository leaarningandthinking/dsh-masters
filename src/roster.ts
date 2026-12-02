/**
 * 身份预约簿。
 *
 * 原型要的是「一个 preset 服务所有大师」，但 preset 是静态的，客户端的
 * startSession 只能传一个 preset id，没有地方塞「这次是巴菲特」。
 *
 * 所以走 host 服务：客户端点卡片时先调 `pick('buffett')`，把选择记在预约簿上；
 * preset 里的 persona 插件在第一次组装提示词时调 `claim(sessionId)` 领走它。
 * 领过就落进 bindings，之后每轮读同一个值——人设不会中途换人。
 *
 * 为什么不用会话标题之类的现成字段：标题会被首条消息改掉，第二轮就认错人。
 *
 * 为什么不 import @deepseek-ai/dsh-typert-protocol 用 @Remote 装饰器：
 * 插件是按软链装进 profile 的（node_modules/dsh-masters -> 本仓库），
 * 模块解析会从本仓库往上找，找不到宿主的 @deepseek-ai 包，整条 entry 直接
 * failed to import。所以这里只用 ctx.provide 注册服务，remote 标记手写
 * （格式取自 typert 的 mark()：{ version: 1, methods: [{ method, invocation }] }）。
 *
 * 竞态边界：pick 是 RPC，claim 发生在用户按下发送之后（中间隔着打字时间），
 * 正常路径远够。极端情况下 claim 先到，回落第一位大师，日志里写明白。
 */

/** typert 的 remote 方法描述符键，与 @deepseek-ai/dsh-typert-protocol 一致。 */
const REMOTE_METHODS = '@deepseek-ai/dsh-typert-protocol/remote-methods'

export interface Roster {
  pick(id: string): { ok: boolean }
  claim(sessionId: string): string | null
}

class MasterRoster implements Roster {
  readonly ctx: any

  /** 等着被下一个会话领走的大师 id。 */
  private pending: string | null = null

  /** 已绑定：sessionId → masterId。会话活多久就该留多久。 */
  private readonly bindings = new Map<string, string>()

  constructor(ctx: any) {
    this.ctx = ctx
    // enumerable 必须是 true：gateway 的 "source-mode discovery" 是遍历实例上
    // 可见字段找 typertRemote 的，defineProperty 默认不可枚举，那样服务就等于没注册。
    Object.defineProperty(this, 'typertRemote', {
      configurable: true,
      enumerable: true,
      value: Object.freeze({ service: this, serviceKey: 'mastersRoster', namespace: 'mastersRoster' }),
    })
  }

  /** 客户端点卡片时调用：下一个创建的会话归这位大师。 */
  pick(id: string): { ok: boolean } {
    this.pending = typeof id === 'string' && id !== '' ? id : null
    console.log(`[masters] 预约：${this.pending ?? '(清空)'}`)
    return { ok: true }
  }

  /** persona 插件每轮组装时调用；首次领走后固定下来。 */
  claim(sessionId: string): string | null {
    const bound = this.bindings.get(sessionId)
    if (bound !== undefined) return bound
    if (this.pending === null) return null
    const picked = this.pending
    this.pending = null
    this.bindings.set(sessionId, picked)
    console.log(`[masters] 会话 ${sessionId} 认领 ${picked}`)
    return picked
  }
}

// 手写 remote 标记：只标 pick（claim 是 host 内部调用，不上线）。
Object.defineProperty(MasterRoster.prototype, REMOTE_METHODS, {
  configurable: true,
  value: Object.freeze({
    version: 1,
    methods: Object.freeze([Object.freeze({ method: 'pick', invocation: Object.freeze({ kind: 'direct' }) })]),
  }),
})

export function createRoster(ctx: any): Roster {
  const service = new MasterRoster(ctx)
  ctx.provide('mastersRoster', service)
  return service
}
