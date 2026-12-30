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
const worker = await bundle('src/worker.ts')
const main = await bundle('src/app.ts', { WORKER_JS: JSON.stringify(worker) })
const credits = await Promise.all(
  ['delaunator', 'robust-predicates'].map(
    async (pkg) => pkg + '\n' + (await read('node_modules/' + pkg + '/LICENSE')),
  ),
)
const css = await read('src/style.css')
const html = (await read('src/index.html'))
  .replace('/*STYLE*/', () => css)
  .replace('/*SCRIPT*/', () => main.replace(/<\/script/gi, '<\\/script'))
  .replace('<!--CREDITS-->', () => '<!--\n' + credits.join('\n') + '\n-->')
await writeFile('index.html', html)
console.log('Offline index.html built, ' + Math.round(Buffer.byteLength(html) / 1024) + ' KiB')
