# 与大师对话 · DSH 插件

**一个 agent preset** 承载所有大师：点一张卡片，就开一段和他本人的对话——人设常驻系统提示、他自己的语料可以搜原话、会话标题旁挂他的头像与配色。

谁是"这一轮的大师"由**会话的工作目录**决定（`~/Documents/大师对话/<id>`），不写进配置。所以模式下拉里永远只有一行「大师」，加十位大师也只多十张卡片，不多十行模式。

现在六位：**巴菲特**（1957–2021 致股东信与股东会）、**超级鹿鼎公**（雪球 2014–2023）、**散户乙**（东方财富 2009–2020）、**墨菲**（技术分析，1986/1999 两本著作）、**芒格**（穷查理宝典，十一讲与年会谈话）、**大道无形我有型**（段永平，网易博客 2006–2018 与雪球问答 2020）。

## 为什么是 preset，不是面板

自建一个聊天面板当然更自由，但会同时丢掉会话分支、上下文压缩、工具审批、附件、历史检索——而这个项目真正值钱的部分恰恰是"上次那段对话还在"。

所以：

- **身份归工作目录**：会话在 `大师对话/<id>` 里跑，人设、skill、语料三层都按这个目录选，三层判据一致就不会串
- **对话归宿主**：一场对话就是一个普通会话，日志是唯一真相
- **外观归客户端**：只在插槽里画，不改别人的 DOM
- **我们只写生成器和皮肤**：加一位大师 = 一个目录 + 一条命令

工作区是**懒创建**的：第一次点某位大师的卡片时才建，所以侧栏里只有你真正聊过的那几位。

## 装

> ⚠️ **装完必须 `⌘Q` 退出客户端、再打开一次。**
> 插件要在启动时被宿主加载，左侧栏的「与投资大师对话」才会登记出来。
> 点红叉、`⌘W`、关窗口都**不算**退出——进程还活着，等于没重启，侧栏就是空的。
> 安装完成页会写一行「restart DSH to load it」，那不是在客套。
> 这一步是 DSH 插件的通用行为：只要插件带 host 入口，就必须重启加载（`restartReason: host-module`）。

### 从 GitHub 装（推荐）

仓库自带 `dist`，clone 下来就能用，不需要构建。

```bash
# 客户端：设置 → 插件 → 添加本地目录，选 clone 下来的文件夹，然后 ⌘Q 退出重开
git clone https://github.com/leaarningandthinking/dsh-masters ~/.dsh/plugins/dsh-masters
```

**命令行**：

```bash
dsh plugin --profile <profile> add github:leaarningandthinking/dsh-masters
```

### 从 npm 装

```bash
dsh plugin --profile <profile> add dsh-masters@0.5.0
```

包名 `dsh-masters`，已含 `dist` 与 `masters/` 语料。装完 `⌘Q` 退出客户端再打开，侧栏才会出现入口。

> 首次发布后 registry 里会留一个 `0.0.0-stage` 占位版本（npm 给新包建的容器，内容是空的），
> 所以**建议带上版本号**：不带版本的 `add dsh-masters` 一旦命中本地旧缓存，可能装到那个空占位。

> ⚠️ 从 npm / GitHub 装走到的是**同一条 pnpm 路径**，所以下面那段 pnpm 12 的问题
> 同样适用。区别是：本插件换 pnpm 的逻辑要等它自己跑起来才生效，装它自己这一次
> 还没生效，得手动把 pnpm 12 放到 PATH 前面：
>
> ```bash
> npm install --prefix ~/.local/share/dsh-pnpm12 pnpm@12
> PATH="$HOME/.local/share/dsh-pnpm12/node_modules/.bin:$PATH" \
>   dsh plugin --profile <profile> add dsh-masters
> ```
>
> 装好后重启客户端，之后的安装就由插件接管了。

> ⚠️ 本机实测：客户端内置的 pnpm 11.28.5 在 `nodeLinker: hoisted` 下有回归 bug，
> 装任何包（连 `is-odd`）都报 `ERR_PNPM_EIO: [importPackage] No such file or directory`。
> pnpm 10.x 同样中招，**pnpm 12 已修复**。
>
> **本插件会把客户端装插件用的 pnpm 换成 12**（`src/pnpm.ts`）。它改的是宿主启动时
> 注入的 `profileContext.packageManager` —— 那一项优先于插件管理器自己的 `pnpmCommand`
> 配置，而且是绝对路径（客户端内置的 pnpm.mjs），patch 层改不动，只能在运行时换。
> 所以要先备一份 pnpm 12：
>
> ```bash
> npm install --prefix ~/.local/share/dsh-pnpm12 pnpm@12
> # 换个位置也行，用 DSH_PNPM_DIR 指过去
> ```
>
> 重启客户端后日志里会出现 `[masters] 宿主装插件改用 pnpm 12.25.1`。
> 只对**客户端界面里**的安装生效；命令行 `dsh plugin` 走的是 PATH 上的 pnpm：
>
> ```bash
> PATH="$HOME/.local/share/dsh-pnpm12/node_modules/.bin:$PATH" dsh plugin --profile <profile> add <pkg>
> ```

**命令行**（开发时用，指本地目录）：

```bash
npm install && npm run build
dsh plugin --profile <profile> add /path/to/与投资大师对话
```

`desktop` 这个 profile 由客户端独占，命令行会被拒绝。要手动装进 desktop，做三步（改完重启客户端）：

```bash
cd ~/.dsh/profiles/desktop
# 1) package.json：dependencies 加 "dsh-masters": "file:/Users/lvy/编程/与投资大师对话"
#    dsh.profile.bundles 末尾加 "dsh-masters"
# 2) 只用官方 pnpm 更新 lock（本机 pnpm 版本比客户端低，会要求清空 node_modules）
node "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.cjs" \
  install --lockfile-only --no-frozen-lockfile
# 3) 软链代替装包：改 dist 立即生效，不必重装
ln -sfn "/Users/lvy/编程/与投资大师对话" node_modules/dsh-masters
```

**验证通道**（不重启客户端也能看前端）：

```bash
dsh --profile masters-verify --port 3999 --no-open
```

`masters-verify` 是一个只含 `dsh-base + dsh-web-app + dsh-masters` 的迷你 profile，和 `huashan-verify` 一个路数。要重建就照 `~/.dsh/profiles/huashan-verify` 抄一份，把包名换成 `dsh-masters`。


## 用

点卡片 → 开一段新对话。三位一体的观感：

| 位置 | 是什么 |
|---|---|
| 卡片 | 印章式头像、一句话、代表语录、标签 |
| 会话标题旁 | 他的头像与名字（只在 preset 是 `master` 时出现） |
| 输入区下沿 | 一条他的颜色的细线 |

**已开始的对话不能中途换人**——宿主为"历史可重放"而设计，会话记录的是创建时的组合。所以卡片永远是"新对话"，界面上也这么写。

## 他会怎么回答

三件事写进了常驻人设：

1. **先问，再断**。第一个动作通常是反问：几成仓、为什么拿着、跌一半扛不扛得住。
2. **可以不同意，但不给操作**。有立场、有判断，不下"建议买入/减仓"这类指令。
3. **不懂就说看不懂**。超出能力圈必须先拒——这是"被说服"而不是"要结论"的产品前提。

谈具体观点前，他会先调 `master_search` 在自己的语料里搜原话：

- 搜到标「原话」的（`sources/` 下他自己写的）→ 可以直接引用，说清哪一篇、哪一年
- 搜到标「提炼」的（`research/` 下对他的概括）→ 只能说"大意是"
- 搜不到 → "这个我没公开谈过"，不替他推演

语料 0.8–12 MB，永远不进 prompt，只被搜（首次读盘后按 mtime + size 缓存在进程里，第二次搜索 20 ms 上下）。

## 加一位大师

```
masters/<id>/
  master.json          身份、色彩、卡片文案、人设骨架、开场白、建议提问
  <id>/SKILL.md        技能正文（references/ 放在旁边，按需读）
```

```bash
npm run gen     # 生成 assets/manifest.json、assets/masters.json 与 cordis.patch.yml
npm run build
```

`assets/masters.json` 是 host 侧的运行时注册表（人设、语料、skill 的路径）。

语料多语种时可以在 `master.json` 里加 `corpusPrefer`（相对 `references/` 的路径列表），
命中这批文件的检索结果排前面——用来做到"同一句话优先给中文译本，英文原信留着核对"。
巴菲特就是这么配的，配上之后人设里也要写清引用规则（见 `persona.cite`）。
里面的路径一律相对包根——dist 是构建产物，写死绝对路径换台机器就全错。

`cordis.patch.yml` 是生成物，手改会被覆盖。`master.json` 里 `persona.skeleton` 请用第二人称写（"你判断事情的顺序"），用第三人称会让模型跟着用第三人称转述自己。

还有两个可选字段，专门对付"语料长得不像一个人的发言"：

| 字段 | 作用 |
|---|---|
| `corpusLabel` | 告诉模型这份语料是什么。鹿鼎公是论坛帖，巴菲特是股东信 + 股东会问答——不写清楚，模型会去"论坛发言"里找一封 1977 年的信 |
| `corpusSecondary` | 混在 `sources/` 里、但其实是**别人写的**解读（如 Hagstrom《巴菲特之路》），点名降级为「提炼」。不点名就会被当原话引出去 |

## 目录

```
masters/            每位大师一个目录（master.json + skill bundle）
scripts/gen.mjs     master.json → manifest.json + masters.json + cordis.patch.yml
src/shared.ts       「这一轮是谁」的唯一判据（cwd → 大师），三个插件共用
src/persona.ts      人设：每轮组装时按 cwd 取 {{master_persona}}
src/skills.ts       skill：provider.list({cwd}) 只投放这位大师那一份
src/corpus.ts       master_search：按 cwd 只搜这位大师的语料（原话/提炼分层）
src/index.ts        宿主入口：备好大师工作目录（工作区要求目录已存在）
client/index.cjs    卡片墙 + 会话皮肤 + 点卡片时懒建工作区
assets/masters.json 生成物，host 侧运行时注册表
dist/               构建产物（index/persona/skills/corpus 给宿主，client.js 给浏览器）
```

## 当前状态（M2 · 一个模式，三位大师）

已验证：

- 模式下拉只有一行「大师」；点不同卡片进同一个 preset，人设、skill、语料各自按工作目录切分
- 两场会话的人设分别注入「你现在是巴菲特」「你现在是超级鹿鼎公」，且各只列出自己的 skill（三份 SKILL.md 的特征句交叉检索，互相 0 次）
- 工作区懒创建：点过两位就只有两个，第三位点下去才出现第三个，标题「大师-散户乙」
- `master_search` 在真实语料上可检索，带出处、分层、目录行降噪；巴菲特 12 MB 语料首次 98 ms、命中后 20 ms
- `npm test`：smoke（含语料检索）+ click 34 项 + preset 25 项全过

已知遗留：`master-buffett` 这类旧 preset 已移除，之前建的大师会话打开会没有人设，删掉即可。
- 客户端 bundle 已登记为 `__DSH_BOOT__.entries` 的一项（这一步曾整个缺失，见 docs §12）

**未验证**（需要在客户端里看一眼）：

- 卡片点击能否开出会话（`uiWorkspace.startSession` 的 preset 参数）
- 会话标题旁的头像是否渲染（依赖 `conversation.session.header.lineage` 的 props 形状）
- preset 内的 skill 是否只在自己那一层（用 `cordis_inspect_query` 查）
- 深色模式下卡片与会话皮肤

## 许可

MIT
