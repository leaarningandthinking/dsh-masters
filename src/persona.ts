/**
 * 原型：一个 preset，人设按会话算。
 *
 * 背景：一位大师一个 preset，模式下拉里就会多一行，十几位大师 = 十几行。
 * 宿主没有「隐藏 preset」的开关（agent-preset 的 Config 只有 id/name/
 * description/order/plugins，前端下拉只过滤 broken），所以要收敛成一个模式，
 * 只能把「身份」从 preset 配置挪到渲染期。
 *
 * 可行的接口是三件套：
 *   1. systemPrompt.variable(name, provider) —— provider 每次组装提示词都重算；
 *   2. 组装时 context 是 { agent, scope: agent } —— agent 是每会话一个实例，
 *      所以 provider 天然能区分「这是哪一场对话」；
 *   3. scoped section 会遮蔽同名的全局 section —— 于是能顶掉部署级 persona。
 *
 * 本文件只验证第 1、3 点：同一个 preset 下的不同会话，人设是不是真的不同。
 * 身份从 hosts 侧的预约簿（mastersRoster）领，见 src/roster.ts。
 */

/** 与 dsh-persona 抢同一个段名，用来遮蔽部署级的通用 persona。 */
const PERSONA_PREFIX_SECTION = 'deployment:persona-prefix'

export const name = 'master-persona'

/** systemPrompt 用来注册变量与段；mastersRoster 用来领「这次是谁」。 */
export const inject = ['systemPrompt', 'mastersRoster']

interface Master {
  id: string
  name: string
  prefix: string
}

/** 从组装上下文里揪出「这一轮属于哪场会话」。 */
function sessionKey(context: any): string {
  return String(context?.agent?.session?.id ?? context?.agent?.id ?? 'unknown')
}

export function apply(ctx: any, config: { masters?: Master[] }): void {
  const tag = '[masters:persona]'
  const masters = Array.isArray(config?.masters) ? config.masters : []
  if (masters.length === 0) {
    console.warn(`${tag} 没有 masters 配置，人设段不会注册`)
    return
  }

  const seen = new Set<string>()

  ctx.effect(() => ctx.systemPrompt.variable('master_persona', (context: any) => {
    const key = sessionKey(context)
    // 优先用预约簿里认领到的身份；没认领到就回落到第一位，绝不抛错——
    // 人设段缺正文会让整轮组装失败（interpolate 读 undefined.text），
    // 那比"答错了人"严重得多。
    const claimed = ctx.mastersRoster?.claim?.(key) ?? null
    const who = masters.find(item => item.id === claimed) ?? masters[0]
    if (!seen.has(key)) {
      seen.add(key)
      console.log(`${tag} 会话 ${key} → ${who.name}${claimed === null ? '（未预约，回落第一位）' : ''}`)
    }
    return who.prefix
  }))

  ctx.effect(() => ctx.systemPrompt.section({
    name: PERSONA_PREFIX_SECTION,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    // 正文交给变量：渲染时才求值，所以同一段文字在不同会话里是不同的人。
    text: '{{master_persona}}',
  }))

  console.log(`${tag} 已就位（${masters.map(item => item.name).join('、')}，按会话分配）`)
}

export default { name, inject, apply }
