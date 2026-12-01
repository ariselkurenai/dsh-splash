# dsh-splash

DSH Web 启动动画插件 —— **「张力汇聚 · Tensile Convergence」**。

以 `dsh`（harness = 挽具）为意象：散落的进程、profile、插件在一次启动中被收拢。三幕剧演绎：

1. **游走**（0–3.3s）—— 数百至上千根线束在 Perlin 噪声场中漫游（混合 boids：航向惯性 + 邻域对齐），等宽字体 boot log 逐字打出真实运行时信息（dsh 版本、端口）；
2. **收紧**（2.6s 起）—— 张力参数 ease-in 爬升，线束被不可见脊线收拢；
3. **绷断**（3.3s）—— 橙色色条扫掠，黑体 "DSH" 字标 clip 揭示，进度条充能至 `READY → localhost:3080`，织带内持续水平电流 = 满载稳态。

序列播完后**不自动结束**，停留在满载织带待命态：每 1.1s 一道电流脉冲从左向右扫过织带（扫过的线束增亮并被短暂拖速），底部提示呼吸脉动，**点击或按任意键才进入应用**。

## 特性

- **零外部依赖**：原生 Canvas 2D + 内联种子化 Perlin 噪声，不请求任何 CDN/字体，完全离线可用；
- **Worker + OffscreenCanvas**：整个引擎（物理 + 绘制）跑在 Web Worker 中，与主线程隔离 —— 实测消除了 dsh 应用启动期间主线程被霸占导致的 50–140ms 卡冻（0 次超 40ms 冻结帧）；不支持的环境（CSP 拦截 blob Worker 等）自动回退主线程，行为一致；
- **自适应密度**：帧耗时超标时自动收缩活跃线束数，帧况健康后恢复；
- **fails open**：任何一步出错（含桌面端路由缺失）立即移除 overlay，绝不阻断宿主启动；
- **无障碍**：`prefers-reduced-motion: reduce` 自动不播放；
- 每浏览器会话只播一次（`sessionStorage`），URL 加 `?splash=force` 可强制重播。

## 兼容的 DSH 版本

| 项 | 说明 |
|---|---|
| 开发验证版本 | `@deepseek-ai/dsh` **0.2.1-rc.2**（声明兼容 0.2.x） |
| 依赖的宿主 API | `webserver/index-inject` 事件、`webServer.register({ kind: 'exact' })`、`webServer.tapIndex()`、`root.inject(['webServer'])` |
| 不兼容 | 0.1.x（无上述 API），未做验证 |
| 运行环境 | Node ≥ 18（ESM）；浏览器需支持 ES2019+（Web Worker / OffscreenCanvas 可选，缺失时走主线程回退） |

## 安装

### 从 GitHub 安装

```powershell
dsh plugin --profile web add github:ariselkurenai/dsh-splash
```

### 本地源码安装

在 **DSH 主安装目录**（如 `D:\deepseek-harness`）执行，`link:` 指向本插件目录（源码改动即时生效，无需重启 DSH）：

```powershell
# PowerShell
$env:DSH_HOME = 'D:\dsh'          # 数据目录，按实际环境修改
cd D:\deepseek-harness            # 主安装目录，按实际环境修改

# 安装（web profile）
.\node_modules\.bin\dsh.cmd plugin --profile web add link:D:\dsh\local-plugins
```

`dsh.cmd` 不可用时用等价形式：

```powershell
node node_modules\@deepseek-ai\dsh\lib\bin.js plugin --profile web add link:D:\dsh\local-plugins
```

## 卸载

```powershell
$env:DSH_HOME = 'D:\dsh'
cd D:\deepseek-harness
node node_modules\@deepseek-ai\dsh\lib\bin.js plugin --profile web remove dsh-splash
```

## 使用

| 场景 | 操作 |
|---|---|
| 正常观看 | 打开 DSH Web UI，自动播放一次 |
| 重播 | 浏览器控制台执行 `__dshSplashReplay()`，或访问 `http://localhost:3080/?splash=force` |
| 跳过/进入 | 播放中任意时刻点击画面、按任意键（含 Esc）即淡出进入 |
| 帧诊断 | 播放结束后控制台执行 `__dshSplashPerf()`，返回 `{ mode, frames, avgMs, maxMs, over40, gaps }` |

## 参数说明

### 运行时参数（无需改代码）

| 参数 | 默认 | 说明 |
|---|---|---|
| URL `?splash=force` | 关 | 强制播放：跳过「每会话一次」与 reduced-motion 检查 |
| 结束方式 | 点击/按键 | 序列播完后进入待命态，不自动退出；2 分钟无操作为纯保险兜底（`destroy` 强制移除，正常交互不会触发） |
| `__dshSplashPerf()` | — | 帧统计；`mode` 为 `worker` / `main`（回退路径） |

### 源码可调常量（`lib/splash.js`）

**时间轴**（`T`，单位 ms）：

| 常量 | 默认 | 含义 |
|---|---|---|
| `frameIn` | 180 | 边框标签入场 |
| `logStart` / `logGap` | 550 / 440 | boot log 起始 / 每条间隔 |
| `tensionRamp` | 2600 | 张力收紧开始（游走 → 收紧） |
| `snap` | 3300 | 绷断时刻（字标揭示 + 织带降生） |
| `subIn` | 3720 | 副标题入场 |
| `progressEnd` | 5150 | READY + 进度条满 |
| `hold` | 850 | 就绪驻留（触发待命态；此后不再自动结束） |
| `fade` | 450 | 点击后淡出时长 |

**视觉与密度**：

| 常量 | 默认 | 说明 |
|---|---|---|
| `PAPER` / `INK` / `BLUE` / `ORANGE` | `[247,246,242]` / `[22,22,29]` / `[77,107,254]` / `[217,119,87]` | 纸 / 墨 / 主蓝 / 强调橙（RGB） |
| `N`（粒子数） | `clamp(round(W*H/1100), 400, 1800)` | 按视口面积自适应 |
| `flowSpeed` | 0.8 | 基础流速 |
| `CELL` | 96 | 邻域对齐网格边长（px） |
| `alignW` / `turnRate` | `0.35+0.3*tau` / `0.22` | 对齐力权重（随张力增强）/ 有限转向率 |
| `dpr` 上限 | 1.25 | 高分屏光栅开销控制 |
| 开局密度 | 45% | 前 2 秒避开应用启动冲击窗口，健康后自动恢复 |
| 自适应阈值 | `emaDt>24` 收缩 / `<13` 恢复 | 每 400ms 评估一次 |

**待命态电流脉冲**：

| 常量 | 默认 | 说明 |
|---|---|---|
| 首次脉冲 | `progressEnd + hold + 600` | 距序列结束约 600ms 后 |
| 间隔 | 1100 ms | 每道脉冲的时间间隔 |
| 渡越速度 | `(W+160)/900` | 约 900ms 扫过全屏 |

**其他**：

| 常量 | 默认 | 说明 |
|---|---|---|
| 打字速度 | 18 ms/字符 | boot log 逐字节奏 |
| `SEEN_KEY` | `dsh-splash-seen` | sessionStorage 键（每会话一次） |
| 保险兜底 | 120000 ms | 无操作强制移除（2 分钟） |

## 文件结构

```
.
├── package.json        # 插件声明（dsh.bundle.patch 挂载入口）
├── cordis.patch.yml    # bundle patch：插入 web profile 配置树
├── lib/
│   ├── index.js        # 服务端：路由 /dsh-splash/splash.js + Web/桌面双通道注入 + 真实版本探测
│   └── splash.js       # 浏览器端引擎（Worker 序列化 + 主线程回退共用同一份）
├── README.md
└── LICENSE
```

## License

MIT
