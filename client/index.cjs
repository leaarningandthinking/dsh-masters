/* 与投资大师对话 · 客户端
 *
 * 只做两件事：
 *   1. 左侧栏一块「与投资大师对话」——卡片墙，点一张卡开一段对话；
 *   2. 会话皮肤——当这段对话是某位大师的 preset 时，标题旁挂他的头像，
 *      输入区下沿走一条他的颜色。
 *
 * 不做什么：不接管聊天正文、不自建输入框、不读别人的 DOM。
 * 对话本身完全跑在宿主的会话里（日志、分支、压缩、工具都是宿主的）。
 *
 * 依赖只有 react（宿主在 factory(require) 里给）。
 */
var import_react = require('react')
var MANIFEST = require('../assets/manifest.json')

var PANEL_ID = 'masters'

var h = import_react.createElement
var useState = import_react.useState
var useMemo = import_react.useMemo

var MASTERS = (MANIFEST && MANIFEST.masters) || []
var BY_ID = {}
for (var index = 0; index < MASTERS.length; index += 1) BY_ID[MASTERS[index].id] = MASTERS[index]

var PRESET_PREFIX = 'master-'

/* ── 色彩令牌 ──────────────────────────────────────────────────────────────
   结构色吃宿主的 --dsw-alias-*（它们在深色下另有取值，自动跟随）；
   "这一个人的颜色"由 master.json 给，深浅两套都在 manifest 里。 */

function themeCss() {
  var blocks = []
  for (var i = 0; i < MASTERS.length; i += 1) {
    var t = MASTERS[i].theme
    blocks.push(
      '.ms-scope[data-master="' + MASTERS[i].id + '"]{'
      + '--ms-accent:' + t.accent + ';--ms-soft:' + t.soft + ';--ms-wash:' + t.wash + ';'
      + '--ms-surface:' + t.surface + ';--ms-ink:' + t.ink + '}',
      'body[data-ds-dark-theme] .ms-scope[data-master="' + MASTERS[i].id + '"]{'
      + '--ms-accent:' + t.darkAccent + ';--ms-soft:' + t.darkSoft + ';--ms-wash:' + t.darkWash + '}',
    )
  }
  return blocks.join('\n')
}

var CSS = themeCss() + `

.ms-root{
  height:100%;overflow:auto;box-sizing:border-box;padding:24px 28px 64px;
  font-family:inherit;font-size:14px;line-height:1.62;text-align:left;
  color:var(--dsw-alias-label-primary,#14161A);
  background:var(--dsw-alias-bg-base,transparent);
  -webkit-font-smoothing:antialiased;
}
.ms-shell{max-width:1000px;margin:0 auto}
.ms-shell *{box-sizing:border-box}

.ms-head{margin:0 0 20px}
.ms-head h1{margin:0 0 6px;font-size:17px;font-weight:500;letter-spacing:.01em}
.ms-head p{margin:0;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8A9199)}

.ms-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(268px,1fr));gap:14px}

.ms-card{
  position:relative;display:block;width:100%;text-align:left;cursor:pointer;
  padding:16px 16px 14px;border-radius:12px;
  border:1px solid var(--dsw-alias-border-l,#E4E8ED);
  background:var(--dsw-alias-bg-layer-1,#fff);
  color:inherit;font:inherit;
  transition:transform .14s ease, box-shadow .14s ease, border-color .14s ease;
}
.ms-card:hover{transform:translateY(-2px);box-shadow:0 10px 24px -18px rgba(16,24,40,.55)}
.ms-card:focus-visible{outline:2px solid var(--ms-accent);outline-offset:2px}
.ms-card::after{
  content:"";position:absolute;left:16px;right:16px;bottom:0;height:2px;border-radius:2px 2px 0 0;
  background:var(--ms-accent);opacity:.32;transition:opacity .14s ease;
}
.ms-card:hover::after{opacity:.85}

.ms-row{display:flex;align-items:flex-start;gap:12px}
.ms-ava{
  flex:0 0 auto;width:46px;height:46px;border-radius:12px;
  display:flex;align-items:center;justify-content:center;
  font-size:22px;line-height:1;font-weight:500;
  color:var(--ms-accent);background:var(--ms-soft);
  border:1px solid transparent;overflow:hidden;
}
.ms-ava img,.ms-badge-ava img{width:100%;height:100%;object-fit:cover;display:block;border-radius:inherit}
.ms-card:hover .ms-ava{border-color:var(--ms-accent)}
.ms-name{font-size:15px;font-weight:500;margin:0 0 2px;color:var(--dsw-alias-label-primary,#14161A)}
.ms-title{font-size:12px;color:var(--ms-accent);margin:0;letter-spacing:.02em}
.ms-quote{
  margin:12px 0 0;font-size:12.5px;line-height:1.66;
  color:var(--dsw-alias-label-secondary,#4A5057);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;
}
.ms-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.ms-tag{
  font-size:11.5px;padding:2px 8px;border-radius:999px;
  color:var(--dsw-alias-label-tertiary,#8A9199);
  background:var(--dsw-alias-bg-layer-2,rgba(20,22,26,.05));
}
.ms-foot{
  margin-top:14px;padding-top:12px;border-top:1px dashed var(--dsw-alias-border-l,#E4E8ED);
  display:flex;align-items:center;justify-content:space-between;gap:10px;
  font-size:12px;color:var(--dsw-alias-label-tertiary,#8A9199);
}
.ms-go{color:var(--ms-accent);font-size:12.5px}
.ms-err{
  margin-top:12px;padding:10px 12px;border-radius:8px;font-size:12.5px;
  color:#A03A2F;background:rgba(214,96,80,.10);border:1px solid rgba(214,96,80,.22);
}
body[data-ds-dark-theme] .ms-err{color:#F09C90;background:rgba(214,96,80,.16)}
.ms-empty{padding:40px 0;text-align:center;color:var(--dsw-alias-label-tertiary,#8A9199);font-size:13px}

.ms-note{
  margin-top:22px;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-tertiary,#8A9199);
  border-left:2px solid var(--dsw-alias-border-l,#E4E8ED);padding-left:12px;
}

/* 会话皮肤：标题旁的身份签 */
.ms-badge{display:inline-flex;align-items:center;gap:6px;margin-left:8px;vertical-align:middle}
.ms-badge-ava{
  width:20px;height:20px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;
  font-size:11px;line-height:1;color:var(--ms-accent);background:var(--ms-soft);overflow:hidden;
}
.ms-badge-name{font-size:12px;color:var(--ms-accent);letter-spacing:.02em}

/* 输入区下沿那一条：不占位、不加高，只做提示 */
.ms-composer-line{
  height:2px;margin:0 auto;width:min(720px,calc(100% - 48px));
  border-radius:2px;
  background:linear-gradient(90deg,transparent 0%,var(--ms-accent) 18%,var(--ms-accent) 82%,transparent 100%);
  opacity:.30;pointer-events:none;
}
`

function applyStyle() {
  var id = 'dsh-masters-style'
  if (document.getElementById(id)) return
  var node = document.createElement('style')
  node.id = id
  node.textContent = CSS
  document.head.appendChild(node)
}

/* ── 读当前会话的大师 ──────────────────────────────────────────────────────
   会话记录的 preset 由宿主提供（session.projections 的 agentPreset）。
   拿不到就返回 null —— 皮肤安静地不渲染，绝不让插槽抛异常：
   插槽崩掉会把整条会话头变成空白，代价远大于少一个头像。 */

function presetOfSession(snapshot) {
  if (!snapshot) return null
  try {
    var projections = snapshot.projections
    if (projections && typeof projections.faceOf === 'function') {
      var face = projections.faceOf('agentPreset')
      if (face && typeof face.getSnapshot === 'function') {
        var value = face.getSnapshot()
        if (typeof value === 'string' && value.length > 0) return value
      }
    }
  } catch (error) {
    /* 投影还没就绪是正常情况 */
  }
  if (typeof snapshot.agentPreset === 'string') return snapshot.agentPreset
  return null
}

function useMaster(props) {
  var snapshot = null
  try {
    var useSession = props && props.useSession
    if (typeof useSession === 'function') {
      // selector 返回整个快照：会话级状态变化本来就要重渲染这个徽标
      snapshot = useSession(function (value) { return value })
    }
  } catch (error) {
    snapshot = null
  }
  var preset = presetOfSession(snapshot)
  if (!preset || preset.indexOf(PRESET_PREFIX) !== 0) return null
  return BY_ID[preset.slice(PRESET_PREFIX.length)] || null
}

/* ── 会话皮肤 ∶ 标题旁的身份签 ─────────────────────────────────────────── */

function Lineage(props) {
  var master = useMaster(props)
  var fallback = props && props.fallback !== undefined ? props.fallback : null
  if (!master) return fallback
  return h('span', { className: 'ms-scope ms-badge', 'data-master': master.id },
    h('span', { className: 'ms-badge-ava' }, master.theme.avatar
      ? h('img', { src: master.theme.avatar, alt: '' })
      : master.theme.glyph),
    h('span', { className: 'ms-badge-name' }, master.name),
  )
}

/* ── 会话皮肤 ∶ 输入区下沿 ─────────────────────────────────────────────── */

function ComposerLine(props) {
  var master = useMaster(props)
  if (!master) return null
  return h('div', { className: 'ms-scope', 'data-master': master.id },
    h('div', { className: 'ms-composer-line' }),
  )
}

/* ── 卡片墙 ─────────────────────────────────────────────────────────────── */

/* ── 卡片 → 大师工作区 → 新会话 ─────────────────────────────────────────── */

/**
 * 所有大师共用一个 preset（下拉里只有「大师」一行），谁是"这一轮的大师"
 * 由会话的工作目录决定：每张卡片对应 ~/Documents/大师对话/<id>。
 *
 * 工作区**懒创建**：只有第一次真的跟某位大师说话时才注册。这样侧栏里的
 * 工作区数量 = 用户真正聊过的大师数，而不是大师总数——十几位大师也不会
 * 让侧栏多出十几项。目录本身由宿主侧入口在启动时静默备好（工作区要求
 * 目录已存在才能注册），用户看不见。
 */
var WORKSPACE_ROOT = (MANIFEST && MANIFEST.workspaceRoot) || 'Documents/大师对话'

/** 宿主 home。拿不到就返回 null —— 没它拼不出工作区路径。 */
function hostHome(ctx) {
  try {
    // 经 ctx.get 拿实例再读属性：$host 不是可注入的服务名（见 inject 处的说明）。
    var remote = typeof ctx.get === 'function' ? ctx.get('remote') : (ctx && ctx.remote)
    var facts = remote && remote.$host
    var home = facts && facts.home
    return typeof home === 'string' && home !== '' ? home : null
  } catch (error) {
    return null
  }
}

function joinPath(base, name) {
  return String(base).replace(/[\\/]+$/, '') + '/' + name
}

/** 这位大师的工作区目录，和 src/index.ts 里的算法一致。 */
function masterDir(home, id) {
  return joinPath(joinPath(home, WORKSPACE_ROOT), id)
}

/**
 * 确认这一版装的是"一个 preset 承载所有大师"。
 *
 * 拿不到名册（旧宿主）或名册里没有 master，都说明运行中的还是旧代码——
 * 这时点卡片只会进一个不存在的模式，不如直接告诉用户重启。
 */
function hasMasterPreset(ctx) {
  return new Promise(function (resolve) {
    var remote = typeof ctx.get === 'function' ? ctx.get('remote') : null
    if (!remote || !remote.agentPresets || typeof remote.agentPresets.list !== 'function') {
      resolve(false)
      return
    }
    Promise.resolve(remote.agentPresets.list()).then(function (result) {
      // typert 的 Remote 调用回的是 Result 包装：{ ok: true, value } 或 { ok: false, error }。
      // 直接读 result.presets 会永远是空 —— 这个坑踩过一次，两种形态都认一下。
      var payload = result && result.ok === true ? result.value : result
      var presets = (payload && payload.presets) || []
      resolve(presets.some(function (item) { return item && item.id === 'master' }))
    }, function () {
      resolve(false)
    })
  })
}

function openMaster(ctx, id) {
  var master = BY_ID[id] || null
  return new Promise(function (resolve) {
    try {
      // 不能直接读 ctx.uiWorkspace —— Cordis 的反射层会抛
      // `cannot get property "uiWorkspace" without inject`。ctx.get 是官方给的
      // "绕过 inject 要求"的读取通道，取不到就返回 undefined。
      var api = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : null
      if (!api || typeof api.startSession !== 'function') {
        resolve('宿主没有暴露工作区接口（uiWorkspace），请在桌面客户端里打开这个面板')
        return
      }
      var workspaces = typeof ctx.get === 'function' ? ctx.get('workspaces') : null
      if (!workspaces || typeof workspaces.create !== 'function' || !workspaces.list) {
        resolve('宿主没有暴露工作区服务（workspaces），无法为大师准备目录')
        return
      }

      hasMasterPreset(ctx).then(function (ok) {
        if (!ok) {
          resolve('「大师」模式还没生效。请完全退出客户端（Cmd+Q）重启一次再试。')
          return
        }
        var home = hostHome(ctx)
        if (!home) {
          resolve('读不到宿主的 home 目录，无法定位大师工作区')
          return
        }
        var dir = masterDir(home, id)

        // 已经聊过这位大师：复用它，别再建一个同名工作区。
        var items = []
        try {
          items = (workspaces.list.getSnapshot() || {}).items || []
        } catch (error) {
          items = []
        }
        var existing = null
        for (var index = 0; index < items.length; index += 1) {
          if (items[index] && items[index].path === dir) {
            existing = items[index]
            break
          }
        }

        var ready
        if (existing) {
          // 早先建的工作区标题可能还是目录末段（create 的 title 参数不生效那阵子建的）。
          // 名字只在"还是 id"时才改，用户自己改过的标题不碰。
          if (master && existing.title === id && typeof workspaces.rename === 'function') {
            try {
              Promise.resolve(workspaces.rename(existing.workspaceId, '大师-' + master.name)).catch(function () {})
            } catch (error) {
              /* 忽略：标题只是好看 */
            }
          }
          ready = Promise.resolve(existing.workspaceId)
        } else {
          // create 在宿主侧是"已有就复用"，所以连点两次也不会建出两个。
          // 注意只传 path：宿主 README 明说 `create(path, title?)` 的 title
          // "no production caller"（gateway 的按名创建分支已删），传了也不生效，
          // 默认标题会取目录末段（也就是 id）。所以标题在创建后单独 rename。
          ready = Promise.resolve(workspaces.create({ path: dir })).then(function (workspace) {
            var workspaceId = workspace && workspace.workspaceId
            if (workspaceId && master && typeof workspaces.rename === 'function') {
              // 改名失败不影响开会话：宁可侧栏显示 buffett，也不让用户点不动。
              try {
                Promise.resolve(workspaces.rename(workspaceId, '大师-' + master.name)).catch(function () {})
              } catch (error) {
                /* 忽略：标题只是好看，不是功能 */
              }
            }
            return workspaceId
          })
        }

        ready.then(function (workspaceId) {
          if (!workspaceId) {
            resolve('没能准备好大师工作区：' + dir)
            return
          }
          // 会话创建后无法换 preset（宿主为日志可重放而设计），所以卡片永远是"新对话"。
          var pending = api.startSession(workspaceId, { agentPreset: 'master' })
          if (pending && typeof pending.catch === 'function') {
            pending.catch(function (error) {
              console.warn('[masters] 开会话失败：', error && error.message ? error.message : error)
            })
          }
          resolve(null)
        }, function (error) {
          var reason = (error && error.message) || String(error)
          // 最常见的失败是目录不在了（用户手动删过）。给出能自己解决的说法。
          if (reason.indexOf('not a directory') !== -1 || reason.indexOf('ENOENT') !== -1) {
            resolve('找不到大师工作目录 ' + dir + '，重启客户端会自动重建。')
            return
          }
          resolve('准备大师工作区失败：' + reason)
        })
      }, function (error) {
        resolve((error && error.message) || String(error))
      })
    } catch (error) {
      resolve((error && error.message) || String(error))
    }
  })
}

function Card(props) {
  var master = props.master
  var onOpen = props.onOpen
  return h('button', {
    type: 'button',
    className: 'ms-card ms-scope',
    'data-master': master.id,
    onClick: function () { onOpen(master.id) },
    title: '开一段和' + master.name + '的新对话',
  },
    h('div', { className: 'ms-row' },
      h('div', { className: 'ms-ava' }, master.theme.avatar
        ? h('img', { src: master.theme.avatar, alt: master.name })
        : master.theme.glyph),
      h('div', { style: { minWidth: 0 } },
        h('p', { className: 'ms-name' }, master.name),
        h('p', { className: 'ms-title' }, master.title || ''),
      ),
    ),
    h('p', { className: 'ms-quote' }, master.quote || master.oneday || ''),
    master.tags && master.tags.length > 0
      ? h('div', { className: 'ms-tags' }, master.tags.map(function (tag) {
        return h('span', { className: 'ms-tag', key: tag }, tag)
      }))
      : null,
    h('div', { className: 'ms-foot' },
      h('span', null, master.era || ''),
      h('span', { className: 'ms-go' }, '开一段对话 →'),
    ),
  )
}

function Gallery(props) {
  var ctx = props.ctx
  var state = useState(null)
  var error = state[0]
  var setError = state[1]

  var onOpen = function (id) {
    // openMaster 现在是异步的（要先问一次 preset 名册，再决定走哪条路），
    // 但对外契约没变：成功 resolve(null)，失败 resolve(错误文案)。
    openMaster(ctx, id).then(setError, function (reason) {
      setError((reason && reason.message) || String(reason))
    })
  }

  var groups = useMemo(function () {
    var order = []
    var map = {}
    for (var i = 0; i < MASTERS.length; i += 1) {
      var group = MASTERS[i].group || '大师'
      if (!map[group]) { map[group] = []; order.push(group) }
      map[group].push(MASTERS[i])
    }
    return order.map(function (name) { return { name: name, items: map[name] } })
  }, [])

  if (MASTERS.length === 0) {
    return h('div', { className: 'ms-root' },
      h('div', { className: 'ms-shell' },
        h('div', { className: 'ms-empty' }, '还没有大师。在 masters/ 下加一个目录，跑一次 npm run gen。'),
      ),
    )
  }

  return h('div', { className: 'ms-root' },
    h('div', { className: 'ms-shell' },
      h('div', { className: 'ms-head' },
        h('h1', null, '与投资大师对话'),
        h('p', null, '选一位坐下来聊。每一位的思维方式、口吻、能查到的原话都是他自己的。'),
      ),
      error ? h('div', { className: 'ms-err' }, error) : null,
      h('div', { className: 'ms-grid' },
        MASTERS.map(function (master) {
          return h(Card, { key: master.id, master: master, onOpen: onOpen })
        }),
      ),
      h('div', { className: 'ms-note' },
        '点卡片会开一段新对话——已有的对话不能中途换人，这是宿主为了让历史可重放而定的规矩。',
        '他们的观点来自公开发言，不是本人，也不构成投资建议。',
      ),
    ),
  )
}

/* ── 侧栏图标 ─────────────────────────────────────────────────────────── */

function Glyph(props) {
  var size = props && typeof props.size === 'number' ? props.size : 16
  return h('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': 'true',
  },
    h('rect', { x: 2.2, y: 2.2, width: 5.2, height: 5.2, rx: 1.2 }),
    h('rect', { x: 8.6, y: 2.2, width: 5.2, height: 5.2, rx: 1.2 }),
    h('rect', { x: 2.2, y: 8.6, width: 5.2, height: 5.2, rx: 1.2 }),
    h('path', { d: 'M10.4 8.9v5.3M8.6 11.6h5.2' }),
  )
}

/* ── 插件入口 ─────────────────────────────────────────────────────────── */

var name = PANEL_ID
/* 客户端 runner 与 Cordis 都按这份声明做服务隔离：没点名的服务，
   读属性会直接抛 `cannot get property "x" without inject`（不是 undefined）。
   uiWorkspace 用来开新会话 —— 宿主内置的 sidebar / chat / conversation
   也都是这么声明的，跟着它们走。 */
// remote.* 必须点名：Cordis 的反射层对没 inject 的服务直接抛
// `cannot get property "remote.agentPresets" without inject`（抛在取值那一刻，
// try/catch 拦不住）。官方 dsh-client-ui-agent-preset 也这么写。
//
// 注意只点名 remote.agentPresets，**不要**点 remote.mastersRoster：
// 后者是我们原型里的 host 服务，宿主的 typert remote 只暴露由 generator 生成
// spec 的服务（typert.host.js / typert.remote-client.js），手写 marker 不在其列，
// 点它会让整包停在 pending（客户端直接 Failed to load plugins）。
// remote.agentPresets 是 typert 生成的服务名，可以点名注入。
// $host 不是服务、只是 gateway 挂在 remote 上的一个属性，**不能**写进 inject ——
// 写了整包会停在 `pending (waiting for service: remote.$host)` 白屏。
// 所以它只能经 ctx.get('remote') 取到实例后再读属性（反射层不参与）。
var inject = ['slots', 'uiWorkspace', 'remote', 'remote.agentPresets']

function apply(ctx) {
  applyStyle()

  ctx.slots.inject('main', function () {
    return ctx.slots.register({ name: 'main', key: PANEL_ID }, function () {
      return h(Gallery, { ctx: ctx })
    })
  })

  ctx.slots.inject('sidebar.panellist', function () {
    return ctx.slots.register(
      { name: 'sidebar.panellist', id: PANEL_ID, order: 34, label: function () { return '与投资大师对话' } },
      function (props) { return h(Glyph, { size: props && props.size }) },
    )
  })

  // 会话皮肤：注册不到就安静跳过（没有皮肤，对话照常）
  ctx.slots.inject('conversation.session.header.lineage', function () {
    return ctx.slots.register({ name: 'conversation.session.header.lineage' }, Lineage)
  })

  // list 型插槽必须带 id，否则注册直接抛错（single 型不用）
  ctx.slots.inject('conversation.composer.dock', function () {
    return ctx.slots.register({ name: 'conversation.composer.dock', id: PANEL_ID }, ComposerLine)
  })
}

var index_default = { name: name, inject: inject, apply: apply }

module.exports = index_default
module.exports.default = index_default
module.exports.name = name
module.exports.inject = inject
module.exports.apply = apply
module.exports.Gallery = Gallery
module.exports.openMaster = openMaster
module.exports.Card = Card
module.exports.Lineage = Lineage
module.exports.ComposerLine = ComposerLine
module.exports.MASTERS = MASTERS
