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
const examples = await Promise.all(
  JSON.parse(await read('examples/catalog.json')).map(async (item) => {
    if (!/^[a-z]+$/.test(item.id)) throw Error('Invalid example id')
    const recipe = JSON.parse(await read('examples/' + item.id + '.world.json'))
    const png = await readFile('examples/preview/' + item.id + '.png')
    return { ...item, recipe, src: 'data:image/png;base64,' + png.toString('base64') }
  }),
)
const credits = await Promise.all(
  ['delaunator', 'robust-predicates'].map(
    async (pkg) => pkg + '\n' + (await read('node_modules/' + pkg + '/LICENSE')),
  ),
)
const allLicenses = [
  ...credits,
  '@pocketrts/determinism\n' + (await read('node_modules/@pocketrts/determinism/LICENSE')),
]
async function offline(dir, destination) {
  const licenses = dir === 'src/atlas' ? allLicenses : credits
  const worker = await bundle(dir + '/worker.ts')
  const main = await bundle(dir + '/app.ts', {
    WORKER_JS: JSON.stringify(worker),
    ...(dir === 'src/atlas' ? { SAMPLES: JSON.stringify(examples) } : {}),
  })
  const css = await read(dir + '/style.css')
  const html = (await read(dir + '/index.html'))
    .replace('/*STYLE*/', () => css)
    .replace('/*SCRIPT*/', () => main.replace(/<\/script/gi, '<\\/script'))
    .replace('<!--CREDITS-->', () => '<!--\n' + licenses.join('\n') + '\n-->')
  if (
    !html.includes(css) ||
    !licenses.every((text) => html.includes(text)) ||
    !html.includes('new Worker(')
  )
    throw Error('Missing inline assets in ' + destination)
  await writeFile(destination, html)
  console.log('Offline ' + destination + ' built, ' + Math.round(Buffer.byteLength(html) / 1024) + ' KiB')
}
await offline('src', 'region.html')
await offline('src/atlas', 'index.html')

const { outputFiles, metafile } = await build({
  entryPoints: ['scripts/generate.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  bundle: true,
  write: false,
  banner: { js: '/*!\n' + allLicenses.join('\n') + '\n*/' },
  charset: 'utf8',
  minify: true,
  metafile: true,
})
const command = outputFiles[0].text
if (!allLicenses.every((t) => command.includes(t))) throw Error('Missing runtime credits')
if (Object.values(metafile.outputs).some((o) => o.imports.some((i) => !i.path.startsWith('node:'))))
  throw Error('Unexpected external module')
await writeFile('world-engine.mjs', command)
console.log('Offline world-engine.mjs built, ' + Math.round(Buffer.byteLength(command) / 1024) + ' KiB')
