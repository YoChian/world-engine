# 球面与地壳

## 几何

球体半径 6,371,008.8 m。经纬度用度，地心坐标用单位向量，X 轴穿过零度经线上的赤道，Y 轴穿过东经 90° 的赤道，Z 轴指北。每个种子在单位球上均匀随机投点，松弛两轮。每轮从最后一个点做立体投影，使用 Delaunator 剖分其余点，将凸包与投影点封闭，统一三角形朝向。与 [Red Blob Games 的球面剖分实验](https://www.redblobgames.com/x/1842-delaunay-voronoi-sphere/)采用相同的几何关系。每条有向边保存左侧三角形与对面三角形索引。

Voronoi 顶点来自外接圆心方向，单元中心用边界弧的向量面积积分更新。三角形立体角用 van Oosterom 和 Strackee 的公式，参见 [SciPy 的球面面积计算](https://github.com/scipy/scipy/blob/main/scipy/spatial/_spherical_voronoi.py)。边长和两侧单元的公共边界长度均用大圆弧长。球面的 xy 只用于显示。空间查询先在球面相邻三角形之间行走，再求射线与内接三角形的重心坐标。局部窗口用球心投影，大圆映成直线，越靠近窗口边缘长度失真越大。

## 板块运动

参考 [GPlates 的运动学说明](https://gplates.github.io/GPlates/pygplates/dev/sample-code/pygplates_calculate_velocities_of_plate_boundaries.html)、[Tectonics.js 的局部和全局地壳变换](https://github.com/davidson16807/tectonics.js/blob/master/noncompiled/models/lithosphere/Lithosphere.js)、[PlaTec 对冲突与俯冲的划分](https://github.com/Mindwerks/plate-tectonics/blob/main/src/lithosphere.cpp) 及 [Procedural Tectonic Planets](https://doi.org/10.1111/cgf.13614)。代码独立实现，不引入这些项目的运行时。

1. 在扰动后的球面用带偏置的角距离构造初始板块掩膜，每块保存到竞争边界的有符号距离。大陆性、初始古老地形、海盆起伏和岩性是有共同种子的连续场。初始陆壳比例包含陆架，依据真实球面面积取分位值。
2. 每块指定欧拉极和速度。每次从当前点反向旋转到初始板块坐标，重采样地壳。重叠时综合掩膜深度和浮力选择暴露一侧。张开后大陆边缘逐渐减薄，由新洋壳填补。洋壳热沉降借用 [Parsons 与 Sclater 1977](https://topex.ucsd.edu/geodynamics/parsons_sclater77.pdf) 的年轻平方根、老年渐近关系。洋壳年龄取初始年龄加时间或按张开间隙的相对位置估算。
3. 对共享边的相对速度做法向、切向分解，按公共弧长平滑相邻同一对板块的法向。大陆碰撞双侧增厚。俯冲侧弯沉，上盘形成有偏移的火山弧。发散处根据陆壳比例区分陆内裂谷与洋脊。走滑只给小的抬升分量。用带物理宽度的核对边界线积分，令抬升随已积累地形趋于饱和。
4. 厚度变化和侵蚀历史从前一时刻同一板块插值。沉积体积随旋转向前转移，落到另一板块的部分单列回收。岩石卸载采用 42% 的局部补偿。地壳受热、增厚、弯曲、俯冲和补偿都是外部地质作用，地表收支另算。

## 可检验范围

`tests/sphere.test.ts` 检查闭合、面积、极区投影、射线定位和经纬接缝、4/6/8 阶方向分量。`tests/plates.test.ts` 包括静止、整体同转、相对运动、人工单段俯冲带、新生洋壳和沉积体积。速度与板块数由用户控制。欧拉极在实验中固定，初始板块不会自发分裂成新编号。热历史、厚度和火山活动属于简化的过程模型，未求解地幔流变、真实断层或全球地壳质量平衡。
