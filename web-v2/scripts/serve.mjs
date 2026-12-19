import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, extname } from 'node:path'
import { once } from 'node:events'

// Only the built document and hashed assets are ever available to the host browser.
export async function serve(dir, port) {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.jpg': 'image/jpeg',
    '.woff2': 'font/woff2',
  }
  const files = new Map()
  for (const file of [
    'index.html',
    ...(await readdir(join(dir, 'assets'))).map((name) => 'assets/' + name),
  ]) {
    const type = types[extname(file)]
    if (type) files.set('/' + file, { type, body: await readFile(join(dir, file)) })
  }
  const server = createServer((req, res) => {
    const asset = files.get(req.url === '/' ? '/index.html' : req.url)
    if (
      !asset ||
      !['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host) ||
      !['GET', 'HEAD'].includes(req.method)
    ) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'Content-Type': asset.type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
    })
    res.end(asset.body)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  console.log('Life · Fictional preview · http://127.0.0.1:' + port)
  return server
}
