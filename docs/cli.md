# 离线生成与二次开发

[world-engine.mjs](../world-engine.mjs) 同时提供命令行和 Node ES 模块接口。只带走这一个文件即可，无须安装 npm 包。使用 Node 22.18 或更高的稳定版。也可直接双击 [index.html](../index.html) 操作，网页不需要 Node。

## 批量生成

在新目录中生成一颗星球，沿干流进入四层，或按已保存配方重建。每行是单独一条命令。

```powershell
node world-engine.mjs --out output/globe --seed 2026 --step 12
node world-engine.mjs --out output/bank --at river --at river --at river --at bank --formats all --width 1024
node world-engine.mjs --out output/ice --quality quick --at=-75,-89.5,16 --layer height
node world-engine.mjs --out output/replay --recipe examples/bank.world.json --formats tiff,rivers,glb
node world-engine.mjs --out output/delta --recipe examples/estuary.world.json --compare-step 8 --formats recipe
node world-engine.mjs --out output/estuary --recipe examples/estuary.world.json --seek 48 --compare-step 16 --history-from 16 --density 4 --formats all --width 2048
```

最后一行重建「河口平原」样例。星球保持 2,400 万年，大区保持第 16 步，区域从第 16 步推进到第 48 步。导出第 48 步的地形、相对第 16 步的两期差异和中间 32 个区间的逐步记录。原配方文件保持不变。

运行 `node world-engine.mjs --help` 查看所有图层。使用源码时可把 `node world-engine.mjs` 换成 `npm run generate --`。命令按给定顺序计算所有上游窗口，导出最后一层。路径只在本机读取与写入。输出目录已存在时直接退出。任务正常完成后写入 `manifest.json`，包括生成器版本、参数、投影、网格、模型统计和其他文件的长度与 SHA-256。如果没有清单，应视为未完成。

| 参数 | 含义 |
| --- | --- |
| `--seed`、`--pattern`、`--quality` | 0 至 2147483647 的整数、多大陆 continents、群岛 islands 或超大陆 supercontinent，精度 quick、standard 或 fine。更多参数可在页面设置后导出配方。 |
| `--step` | 星球步数 0 至 30，每步 200 万年，默认 12。 |
| `--recipe` | 使用保存的世界和各层时间。不能同时指定上两行的初始参数。 |
| `--at` | 经纬度按东经、北纬为正，第三项是可选的子层步数 0 至 64，默认 16。西经请用 `--at=-24,45`。也可写 peak、river、mouth、bank 定位到求解地形最高节点、干流、出海口或河岸。无目标会报错。可重复以逐层细化，层数共计不超过四层。 |
| `--seek` | 调整最终输出层的时间，星球为 0 至 30，子窗口为 0 至 64。先读取配方及所有选点，再用此值替换最后一层的步数。上级位置和时刻保持不变。 |
| `--width` | 栅格宽度默认为 2048，范围 64 至 4096，须为 4 的倍数。高度按全球 2∶1 或窗口 4∶3 自动确定。 |
| `--formats` | 默认地表贴图 texture、浮点高程 tiff、河网 rivers 和三维模型 glb，另有 16 位高度图 png16、水深 depth、水体分类 mask、原始网格 fields。all 保存全部，recipe 只保存配方与清单。见[格式与单位](exports.md)。 |
| `--layer`、`--flat-shading` | 选择地表贴图与三维顶点的色彩主题，默认 natural。后者关闭纹理地形阴影。贴图始终不含标注、矢量线和河面覆盖，浏览器另提供叠加整图与视角截图。 |
| `--density` | 河网提取流量门槛的乘数，0.25、1、4、12 分别为精细、丰富、适中、稀疏。命令行和代码默认 1，页面默认 4。比较结果时须同档。 |
| `--compare-step` | 额外写出最后一层的[河网变化 JSON](changes.md)。参照步数在全球取 0 至 30，子窗口取 0 至 64。其它层的时间和选点保持不变。 |
| `--history-from` | 在最后一层对参照步和当前步之间的所有时刻做[逐步检查](changes.md)。至少相隔两步，始终从早到晚分析。可以与 --compare-step 一起使用。 |

批量处理局部地形时，可从清单读取 [connections.warnings](exports.md)。单独河槽缺失、实际主支断开、入口未到达目标、河口隔离会分别记录并在终端提示。文件均写完后命令仍正常返回，便于保留问题现场。

## 接入应用

也可从 [TypeScript 入口](../src/api.ts) 使用相同接口。下面的例子保存地形并提取流域数据。

```js
import { writeFile } from 'node:fs/promises'
import {
  simulate, recipe, worldDefaults, drainage, statistics, Files,
} from './world-engine.mjs'

const r = recipe({ ...worldDefaults, seed: 918, quality: 'quick' }, 8)
const p = simulate(r)
const stats = statistics(p)
const basin = drainage(p, stats.mouth)
console.log('模型内汇水面积 km²', basin.area / 1e6)
const output = new Files(p, r, { width: 1024 })
const file = await output.encode('tiff')
await writeFile('elevation.tif', file.contents, { flag: 'wx' })
```

`simulate` 从头计算。做时间控制时，用 `new Atlas()` 保留祖先和检查点，完整遍历 `for (const progress of atlas.select(r)) { ... }` 后再读取 `atlas.model`。配方变换可用 `enter(r, {lon, lat}, step)`、`seek(r, step)` 和 `back(r, level)`。这些函数返回派生配方。模型对象和数组由会话持有，再次计算前应保存需要长期保留的数据。导出时使用对应的配方与模型。地表过程使用 `state.z`，显示及几何导出使用 `model.channel?.bed ?? model.state.z`。水量内部为 m³/年，统计项 qMax 为 m³/s。

用程序打包全部文件时，调用 `await terrainArchive(new Files(p, r, { width: 1024 }))`。结果为 ZIP Blob。第二个可选参数是进度函数 `(index, total) => {}`，从 1 开始。导出期间应保留同一模型和时刻。

## 跨环境复算

使用 `node world-engine.mjs --version` 或页面右上角的帮助查看当前版本。配方里的 `version` 是格式版本，`engineVersion` 是写出配方的生成器版本。已有的第 1 版格式仍可重建。导入时发现生成器版本不同或未知，页面和命令行都会提醒，保存的结果将采用当前版本。使用模块时，可以用 `const { recipe, warning } = openRecipe(JSON.parse(text))` 检查兼容性，再将 recipe 交给 `simulate`。直接用 `decode` 只检查格式和参数并将版本更新为本地值。

如需还原旧地形，在有 Git 历史的仓库里运行 `git tag --list` 查看已有版本。找到相应的发行标签后，用 `git archive --format=zip --output=../atlas-copy.zip v1.0.0` 导出独立副本，解压后在副本中载入原配方。按需替换命令中的标签和输出文件名，保留工作区。早期阶段标签可能共用一个开发版本号，这时仍需保留当时的页面或提交号。

[ECMAScript 的数学函数](https://tc39.es/ecma262/2026/multipage/numbers-and-dates.html#sec-properties-of-the-math-object)允许一些近似实现。曾在 Node 24 与 Chrome 159 实测同一份四级配方出现 28,126 与 28,124 个节点。差异从球面数值末位开始，进入离散分支后改变了子网格。

物理求解、球面投影、细化与栅格导出采用固定版本的 [@pocketrts/determinism](https://github.com/baijunjie/pocketrts/tree/main/packages/determinism) 数学内核。仅导入纯函数，不修改全局 Math。种子相关的大角度在[数值模块](../src/planet/math.ts)中先用分段常数约化。程序包已含运行时代码和许可。地区实验保留原来的数值算子。

`npm run browser` 在断网浏览器中保存配方，再调用单文件模块复算。比较配方、浮点高程、河网、三维模型与原始场的字节，PNG 比较头、描述和解压后的扫描行。压缩器版本可能改变 PNG 文件字节。浏览器相机、文字、显卡和截图不参加数值一致性测试。已测试的组合不能保证未来所有运行环境或不同生成器版本完全一致。长期使用时应保留生成器版本、配方和关键数值产物。
