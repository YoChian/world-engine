# World Engine · 行星地貌生成器

**[当前阶段总结](docs/status.md)**　·　2026-12-30　·　1.0.1 候选版。生成器可离线使用，汇合口对照暂停在第 59/72 组。

用一个种子生成一颗虚构行星，推进板块运动、气候、汇流与侵蚀，沿海岸或河道逐层进入局部地形。计算在本机进行。地图、求解代码、示例和界面已装在一个文件里。

**[打开生成器](index.html)**　·　[真实流域对照](alsea.html)　·　[独立区域实验](region.html)　·　[命令行与代码接口](docs/cli.md)　·　[模块与验收](docs/world-design.md)　·　[验证结果与边界](docs/validation.md)

![种子 2026 的星球，右侧可查看选点并逐层进入地形](docs/media/globe.png)

## 第一次打开

解压后直接用现代桌面浏览器打开 `index.html`。日常使用无需服务器、登录、Node.js 或联网。页面在后台线程计算，三维显示优先使用 WebGL 2，也有 CPU 绘制路径。保留另外两个 HTML 文件在同一目录，便于从帮助页打开独立实验。

1. 先用默认种子 2026。拖动星球，点「板块」并打开板块运动和边界，再切换到抬升、降水、径流、剥蚀等图层，观察山带和河谷的关系。
2. 点击右侧「干流」，或直接点击地图。虚线框是下一级覆盖区域。进入大区、区域、局部，再到地块。每层可换选点，顶部的层级路径可以返回。滚轮或双指缩放只改变视野。
3. 在子层切换到「三维」，拖动旋转，右键或 Shift 加拖动平移。调整高程夸张，关闭水面查看河床。垂直夸张不影响读数和导出。
4. 点击左上角的世界名称，修改种子、大陆格局、板块数量、海平面、温湿和侵蚀参数。更换世界或关闭页面前，可在右上角「导出」保存配方，之后用「导入」逐层复算。
5. 需要现成案例时，打开「示例」。手机窄屏也可以从帮助页进入。试试「临海雪山」「河口平原」「大河弯道」和「河岸剖面」。完整的六个配方见 [examples](examples/)。

若沿干流一路进入地块后满屏都是水，请看右侧的水深和断面流量。默认世界有些河段宽过整个地块。返回「局部」，点「河岸」再进入地块，就能同时看到水陆两侧。留在河心时也可以切换到三维，关闭水面查看河床。

![临海雪山，三维显示的垂直夸张可调](docs/media/range.png)

## 比较河流

选「示例 → 河口平原」，按「对比」固定参照，再推进几步。粉点代表同一节点的主要下游改变。点击上方的「详情」，可以筛选只越过流量显示门槛的支流、改变方向的河段和入海终点偏移的节点，按流量定位并保存[两期对比数据](docs/changes.md)。相隔两步以上时，点「逐步检查」查看换向次数和折返点。河口示例可以固定第 16 步，把时间轴拖到 6 万年，再查看中间 32 步的变化。

想知道水从哪里来，选中一条河，点「追踪水系」。地图高亮各处的来水贡献。「纵剖面」可沿主干看高程和流量，并回到选中的测点。多流向下，同一片坡面可能同时给不同河流供水。[汇水区和主干定义](docs/drainage.md)解释了面积与流量的口径。

| 两期主支变化 | 加权汇水区 |
| --- | --- |
| [![橙色为旧线、青色为新线、粉点为换向位置](docs/media/comparison.png)](docs/changes.md) | [![沿河追踪上游贡献和下游路径](docs/media/watershed.png)](docs/drainage.md) |

## 尺度和时间

| 层级 | 覆盖范围 | 标准档名义点距 | 单步时间 | 最长演化 |
| --- | --- | ---: | ---: | ---: |
| 星球 | 半径 6,371 km | 124.76 km | 200 万年 | 6,000 万年 |
| 大区 | 1,200 × 900 km | 6.25 km | 12,500 年 | 80 万年 |
| 区域 | 120 × 90 km | 625 m | 1,250 年 | 8 万年 |
| 局部 | 12 × 9 km | 62.5 m | 100 年 | 6,400 年 |
| 地块 | 1,200 × 900 m | 6.25 m | 8 年 | 512 年 |

星球默认从第 12 步展示，子层默认从第 16 步展示。标准档用 32,768 个球面节点，每个子层预算为 27,648 个点。精细档地块名义点距约 4.06 m。真实点距随河道加密和边界补点变化，输出像素大小与求解间距是两个量。

每一级有自己的局部时间轴。子图从选中时刻的父图接收地形、气候、河道、上游水量和泥沙，在固定外部条件下独立演化。改变父层日期会重建后续层级。**局地演化不回写行星**。跨层保留主要约束，重叠窗口的微地形可以不同，不能直接拼成无缝的全球米级 DEM。

## 保存和接入项目

浏览器中选择「导出 → 整套地形数据 · ZIP」。压缩包内含可导入的配方、地表贴图、32 位浮点高程与水深、8 位水体分类、16 位高度图、GeoJSON 河网、GLB 模型、原始网格及一份校验清单。需要整图标注、视角截图、纵剖面或时间对比时可单独保存。[文件格式、坐标和还原水面](docs/exports.md)

已打包的 [world-engine.mjs](world-engine.mjs) 支持 Node.js 22.18 及以上版本，无需安装项目依赖。下面两条命令分别生成一颗星球，以及在同一颗星球上沿河逐级放大的地块。目标目录须为新目录。

```sh
node world-engine.mjs --out output/globe --seed 2026 --step 12
node world-engine.mjs --out output/bank --at river --at river --at river --at bank --formats all --width 1024
```

另外可用 `--recipe examples/estuary.world.json` 复算河口，或从应用中导入 `Planet`、`Patch`、`Atlas`、`Files` 等接口。参见[用法和版本复现](docs/cli.md)。长期保留时请连同配方保存生成器版本。

## 原理和适用范围

| 过程 | 实现入口 | 设计与证据 |
| --- | --- | --- |
| 闭合球面、板块旋转、碰撞与张裂 | [planet](src/planet/) | [球面和构造试验](docs/planet.md) |
| 季节风、水汽、雨影与年均产流 | [climate.ts](src/planet/climate.ts) | [气候与水量](docs/climate.md) · [CAMELS 检验](docs/runoff.md) |
| 多流向、洼地、河槽、侵蚀和沉积 | [engine](src/engine/) | [沿海河网](docs/coast.md) · [角度检验](docs/orientation.md) |
| 跨尺度采样、边界通量与河道接续 | [nesting](src/nesting/) | [真实流域布点](docs/scale.md) · [窗口传递](docs/nesting.md) · [河口连通](docs/estuaries.md) |
| 河道断面、可视化与数据交换 | [cartography](src/cartography/) · [atlas](src/atlas/) · [export](src/export/) | [测站断面](docs/hydraulic.md) · [数据格式](docs/exports.md) |

这是面向虚构地理和地形资产创作的过程模型。板块欧拉极由参数给定，局地起伏含程序化细节，河宽水深为多年平均条件下的估计，河床重建不回写侵蚀收支。真实流域检验覆盖可观测的子问题，不能由此推断某次真实洪水、决口或河流改道的时间。

## 开发和复验

```sh
npm ci
npm run verify:all
npm run verify:reports
npm run browser
```

- `npm run build` 重建两个生成器页面和单文件模块。`npm run examples` 重新计算示例预览，之后执行构建把预览嵌入页面。Alsea 对照由 `npm run validate:alsea` 单独重建。
- `npm run verify:all` 检查类型、运行测试、构建并复算 Alsea。`npm run verify:reports` 交叉检查已有的专项试验记录。浏览器测试使用本机 Chrome，测试输出在 `.preview/`，可设置 `BROWSER_CHANNEL=msedge`。其他长试验、复验方式及结果见[验证索引](docs/validation.md)。
- 原来的独立区域模拟器保留在 [region.html](region.html)，另有[实验说明](docs/region.md)。真实地形和水文数据的来源、处理和使用条件见 [Alsea 数据](validation/README.md)、[径流数据](docs/runoff.md)与[断面数据](docs/hydraulic.md)。运行时依赖许可随离线文件内嵌。

## 保存与回溯

[GitHub 阶段快照](https://github.com/YoChian/world-engine/releases/tag/checkpoint%2Fconfluences-59)提供离线页面、命令行程序、源码、测试和复验数据。另附的 `estuary-v1.0.1.zip` 是第 48 步的[河口地形及变化记录](docs/validation.md)。解压样例后，在页面「导入」中选择以 `.world.json` 结尾的文件可以重建该地图。

需要提交历史时，使用以下命令克隆仓库、查看标签并单独导出旧版本。

```sh
git clone https://github.com/YoChian/world-engine.git world-engine-history
git -C world-engine-history log --oneline --decorate
git -C world-engine-history archive --format=zip --output=../world-engine-comparison.zip checkpoint/comparison
```

`checkpoint/confluences-59` 包含[汇合口的河床修正](docs/hydraulic.md)。`v1.0.0` 保留修正前的地形。早期独立区域实验有 `v0.1.0` 至 `v0.3.0`，中间的研究阶段使用 `checkpoint/*` 标签。上面最后一条命令演示如何取出其中一个检查点。
