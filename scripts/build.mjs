import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
async function bundle(entry, define = {}) {
  const { outputFiles } = await build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    write: false,
    charset: 'utf8',
    target: 'es2022',
    format: 'iife',
    define,
  })
  return outputFiles[0].text
}
const read = (p) => readFile(p, 'utf8')
const credits = await Promise.all(
  ['delaunator', 'robust-predicates'].map(
    async (pkg) => pkg + '\n' + (await read('node_modules/' + pkg + '/LICENSE')),
  ),
)
async function offline(dir, destination) {
  const worker = await bundle(dir + '/worker.ts')
  const main = await bundle(dir + '/app.ts', { WORKER_JS: JSON.stringify(worker) })
  const css = await read(dir + '/style.css')
  const html = (await read(dir + '/index.html'))
    .replace('/*STYLE*/', () => css)
    .replace('/*SCRIPT*/', () => main.replace(/<\/script/gi, '<\\/script'))
    .replace('<!--CREDITS-->', () => '<!--\n' + credits.join('\n') + '\n-->')
  if (
    !html.includes(css) ||
    !credits.every((text) => html.includes(text)) ||
    !html.includes('new Worker(')
  )
    throw Error('Missing inline assets in ' + destination)
  await writeFile(destination, html)
  console.log('Offline ' + destination + ' built, ' + Math.round(Buffer.byteLength(html) / 1024) + ' KiB')
}
await offline('src', 'region.html')
await offline('src/atlas', 'index.html')
