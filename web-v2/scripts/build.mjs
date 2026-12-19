import { build } from 'vite'
import { assertSyntheticSandbox, rejectDotenv } from '../../security-v2/development/isolation.ts'
import { serve } from './serve.mjs'

assertSyntheticSandbox(process.env)
rejectDotenv(process.cwd())
await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  build: {
    assetsInlineLimit: 0,
    rolldownOptions: {
      onLog(level, log, report) {
        // The entire preview is a browser bundle. No React Server Component boundary exists.
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.message.includes('use client')) return
        report(level, log)
      },
    },
  },
})
if (process.argv[2] === 'test') {
  const server = await serve('dist', 3012)
  try {
    await import('../tests/preview.mjs')
  } finally {
    server.close()
  }
}
