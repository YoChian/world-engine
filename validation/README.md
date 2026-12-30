# Alsea River 流域验证数据

美国俄勒冈州，USGS 14306500，Alsea River near Tidewater。数据获取日期为 2026-12-30。输入已裁切并存入版本库，离线复算无需 Python 或网络。[逐个文件的 URL 与原始文件 SHA-256](data/sources.json) 用于核对来源。原站可能修订数据。

| 数据 | 来源和处理 |
| --- | --- |
| 地形 | [USGS 3DEP](https://www.usgs.gov/faqs/what-types-elevation-datasets-are-available-what-formats-do-they-come-and-where-can-i-download) 的 n45w124，1 角秒产品，双线性投影至 50 m。没有按参考河道刻槽。 |
| 降水 | [PRISM Group, Oregon State University](https://prism.oregonstate.edu/data/)，https://prism.oregonstate.edu ，访问于 2026-12-30。1991–2020 年逐年降水总量，约 4 km 网格，双线性重采样至 500 m。插值没有提高观测分辨率。详见[使用说明](https://prism.oregonstate.edu/terms/)。 |
| 流量 | [USGS 测站 14306500](https://waterdata.usgs.gov/monitoring-location/USGS-14306500/)，参数 00060、统计量 00003。10,958 个自然日完整，含 16 个经批准的估算日，按 0.028316846592 将 ft³/s 转为 m³/s。以自然年和 PRISM 对齐，按实际天数累计体积。 |
| 参考河网 | [USGS NLDI](https://waterdata.usgs.gov/blog/nldi-intro) 的 NHDPlusV2 上游支流和干流查询，取 200 km 导航范围。核对拓扑连通性与主干编号，将末段截到测站在中心线的最近点。贴线距离 60.2 m，移除下游 4,024.19 m。共 205 段。它是制图参考，未逐段实地核查。 |
| 参考边界 | [NLDI 完整分辨率流域](https://api.water.usgs.gov/docs/nldi/basin/) 约 859.97 km²。点位切分接口返回 502，按整段汇水单元取边界，可能包含测站下游部分。计算重合度使用这个多边形。水量换算使用测站公布的 334 平方英里，约 865.06 km²。 |

## 数据格式

EPSG 32610，范围 48 × 42 km，西北角 UTM 坐标为 (422000, 4932000)。局部 x 向东，y 向南，以米计。栅格逐行存储，左上角像元的中心位于半个网格分辨率处。

- `height.bin` 是 960 × 840 个小端有符号 16 位分米值。
- `rain.bin` 是 30 层 96 × 84 个小端无符号 16 位毫米值，按年份升序排列。
- `alsea.json` 包含边界、河网、测站及年值。河线与边界按整米取整，河段从上游至下游排列坐标。年降水标量按参考边界内的降水像元中心平均，模拟使用空间栅格。

## 从源数据重新导入

在仓库根目录执行以下 PowerShell 命令。需要 Python 3.11 和 curl。下载缓存位于 Git 忽略的 `.preview/alsea`，已存在的非空文件会复用。重新获取上游文件时，保留现有缓存并先将缓存目录改名。

```powershell
python -m venv .preview/alsea-env
.preview/alsea-env/Scripts/python.exe -m pip install -r validation/requirements.txt
.preview/alsea-env/Scripts/python.exe validation/prepare.py
```

导入检查栅格缺失、单位范围、河网连通性、测站位置和逐日完整性。数据只用于研究地貌生成模型，不能作为水文预报。
