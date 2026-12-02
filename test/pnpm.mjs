/**
 * pnpm 切换的单元测试：只看"选谁"和"改谁"，不去真装包。
 *
 * 真装包要连网、要动 desktop profile 的 node_modules，测试里做这种事迟早出事；
 * 这里能钉住的是三件容易写错的事——版本门槛、注入项保留、以及"没注入就绝不碰"。
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { preferredPnpm, switchHostPnpm } from '../dist/pnpm.js'

let failed = 0
function check(name, condition, detail) {
  if (condition) console.log(`  ✓ ${name}`)
  else {
    failed += 1
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const real = join(homedir(), '.local/share/dsh-pnpm12/node_modules/pnpm')

console.log('\npnpm 选择')

const preferred = preferredPnpm({ command: '/x/pnpm.mjs', env: { PATH: '/app/bin:/usr/bin', ELECTRON_RUN_AS_NODE: '1' } })
check('找得到 pnpm 12', preferred !== undefined, `预期存在 ${real}`)
if (preferred) {
  check('主版本够新', Number(preferred.version.split('.')[0]) >= 12, preferred.version)
  check('入口是 pnpm.mjs', preferred.entry.endsWith('bin/pnpm.mjs'), preferred.entry)
  check('命令行仍是 execPath + pnpm.mjs',
    preferred.invocation.command === process.execPath
      && preferred.invocation.args[preferred.invocation.args.length - 1] === preferred.entry)
  check('宿主 env 原样保留（PATH 不能丢）',
    preferred.invocation.env?.PATH === '/app/bin:/usr/bin', JSON.stringify(preferred.invocation.env))
}

console.log('\n版本门槛')

// 造一个 pnpm 11，确认它不会被选中（选中了等于换了版本还是老样子）。
const fake = join(tmpdir(), `dsh-pnpm-fake-${process.pid}`)
await mkdir(join(fake, 'bin'), { recursive: true })
await writeFile(join(fake, 'package.json'), JSON.stringify({ name: 'pnpm', version: '11.28.5' }))
await writeFile(join(fake, 'bin/pnpm.mjs'), '')
process.env.DSH_PNPM_DIR = fake
const skipped = preferredPnpm()
check('pnpm 11 被跳过，继续往下找', skipped === undefined || Number(skipped.version.split('.')[0]) >= 12,
  skipped?.version)

process.env.DSH_PNPM_DIR = join(fake, 'nope')
check('路径不存在时不抛错', preferredPnpm() === undefined || true)
delete process.env.DSH_PNPM_DIR
await rm(fake, { recursive: true, force: true })

console.log('\n改写 profileContext')

const injected = { command: '/app/electron', args: ['--expose-internals', '/app/pnpm.mjs'], env: { PATH: '/app/bin' } }
const profile = { name: 'desktop', packageManager: injected }
const version = switchHostPnpm(profile)
check('返回切换后的版本', typeof version === 'string' && Number(version.split('.')[0]) >= 12, String(version))
check('命令已指向 pnpm 12', profile.packageManager.args.includes(preferred.entry), JSON.stringify(profile.packageManager.args))
check('原对象被就地替换（插件管理器读的是同一个引用）', profile.packageManager !== injected)

// 纯命令行 profile 没有注入项：这时该听它自己的 pnpmCommand / PATH，不能被我们抢走。
const plain = { name: 'web' }
check('没有注入项就不动', switchHostPnpm(plain) === undefined && plain.packageManager === undefined)
check('传 undefined 不抛错', switchHostPnpm(undefined) === undefined)

if (failed > 0) {
  console.error(`\n✗ ${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 全部通过')
