/**
 * 一个 preset，人设按会话算。
 *
 * 背景：一位大师一个 preset，模式下拉就多一行。宿主没有「隐藏 preset」的开关
 * （agent-preset 的 Config 只有 id/name/description/order/plugins，前端下拉
 * 只过滤 broken），所以收敛成一个模式，只能把「身份」从 preset 配置挪到渲染期。
 *
 * 三件套让它成立：
 *   1. systemPrompt.variable(name, provider) —— provider 每次组装提示词都重算；
 *   2. 组装时 context 是 { agent, scope: agent }，agent 每会话一个实例，
 *      所以 provider 天然知道「这是哪一场对话」；
 *   3. scoped section 会遮蔽同名全局 section —— 于是能顶掉部署级 persona，
 *      不必让 dsh-persona 再往里塞一段通用前缀。
 *
 * 身份从**会话的工作目录**读（见 shared.ts 的取舍说明）：
 * 卡片点开的是 ~/Documents/大师对话/<id>，cwd 末段就是那位大师的 id。
 * 这样不需要客户端与宿主之间传任何运行时状态，也就没有竞态。
 */

import { cwdOf, loadRegistry, masterOfCwd } from './shared.js'

/** 与 dsh-persona 抢同一个段名，用来遮蔽部署级的通用 persona。 */
const PERSONA_PREFIX_SECTION = 'deployment:persona-prefix'

export const name = 'master-persona'

/** 只读 systemPrompt：变量和 section 都注册在它的作用域里。 */
export const inject = ['systemPrompt']

/**
 * 认不出是谁时的人设。
 *
 * 必须给一段**不冒充任何人**的正文：用户手上有「新建会话 + 选大师模式」这条
 * 不用卡片的入口，那种会话的 cwd 是当前工作区，不是任何大师的目录。
 * 这时如果静默回落成第一位，就会出现"我明明没选人，它却自称巴菲特"——
 * 比答不出话更糟。所以宁可让模型先问一句。
 */
const UNSPECIFIED = [
  '这次会话还没有指明是哪一位投资大师。',
  '',
  '不要自称任何投资大师，不要模仿任何人的口吻，也不要调用 master_search —— 它现在没有可搜的语料。',
  '先问用户想跟谁聊。如果他不知道有什么人，就告诉他：左栏「与投资大师对话」，',
  '点哪位大师的卡片，开出来的会话才是那位本人。',
].join('\n')

export function apply(ctx: any, config: { registry?: string }): void {
  const tag = '[masters:persona]'
  const registry = loadRegistry(config?.registry, tag)
  const masters = registry?.masters ?? []
  if (masters.length === 0) {
    console.warn(`${tag} 没有读到 masters 注册表，人设段不会注册`)
    return
  }

  /** 每场会话只打一行，便于对照"这个会话分到了谁"；不按会话累积，避免长跑时涨内存。 */
  const announced = new Set<string>()

  ctx.effect(() => ctx.systemPrompt.variable('master_persona', (context: any) => {
    const cwd = cwdOf(context)
    const who = masterOfCwd(cwd, masters)
    if (who === null) {
      const key = String(context?.agent?.id ?? 'unknown')
      if (!announced.has(key)) {
        announced.add(key)
        console.log(`${tag} 会话 ${key} 的 cwd 认不出大师（${cwd ?? '无 cwd'}），给「未选定」人设`)
      }
      return UNSPECIFIED
    }
    if (!announced.has(who.id)) {
      announced.add(who.id)
      console.log(`${tag} ${who.name} 已就位（按 cwd 认人：${cwd}）`)
    }
    // 正文绝不能是 undefined —— interpolate 会读 text.indexOf 直接抛错，
    // 那会让整轮组装失败（docs 第 16 节的教训）。
    return who.prefix ?? UNSPECIFIED
  }))

  ctx.effect(() => ctx.systemPrompt.section({
    name: PERSONA_PREFIX_SECTION,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    // 正文交给变量：渲染时才求值，所以同一段文字在不同会话里是不同的人。
    text: '{{master_persona}}',
  }))

  console.log(`${tag} 已就位（${masters.map(item => item.name).join('、')}，按工作目录分配）`)
}

export default { name, inject, apply }
