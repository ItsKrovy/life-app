import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, cp, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mirrorDependencies, mirrorSource, sandboxCommand } from '../../security-v2/development/sandbox.ts'
import { serve } from './serve.mjs'

const mode = process.argv[2]
if (!['preview', 'test'].includes(mode)) throw new Error('Expected preview or test')
const root = join(import.meta.dirname, '..')
const dir = await mkdtemp(join(root, '.preview-'))
const mirror = join(dir, 'work')
const project = join(mirror, 'web-v2')
const state = join(dir, 'runtime')
try {
  await mkdir(state, { mode: 0o700 })
  await mkdir(project, { recursive: true })
  await Promise.all([
    mirrorDependencies(root, project),
    mirrorSource(root, project, ['src', 'index.html', 'tsconfig.json', 'package.json', 'scripts', 'tests']),
    mirrorSource(join(root, '..'), mirror, [
      'web/src/assets/steppe.jpg',
      'web/src/assets/life.svg',
      'web/src/assets/overview.css',
      'security-v2/development/isolation.ts',
      'security-v2/development/realtime-acceptance.ts',
    ]),
  ])
  const [cmd, args] = sandboxCommand(mirror, ['scripts/build.mjs', mode], {
    directory: '/work/web-v2',
    state,
    browserCache: mode === 'test' ? join(homedir(), '.cache/ms-playwright') : undefined,
  })
  const run = spawnSync(cmd, args, { env: {}, stdio: ['ignore', 'inherit', 'inherit'] })
  if (run.error) throw run.error
  if (run.status) process.exitCode = run.status
  else if (run.signal) throw new Error(run.signal)
  else if (mode === 'preview') await serve(join(project, 'dist'), 3012)
  else await cp(join(project, 'test-results'), join(root, 'test-results'), { recursive: true })
} finally {
  await rm(dir, { recursive: true })
}
