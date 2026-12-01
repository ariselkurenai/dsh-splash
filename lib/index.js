// ============================================================================
// dsh-splash —— 服务端 Cordis 插件
// ----------------------------------------------------------------------------
// 职责：
//   ① 桌面端（Electron）：向 `webserver/index-inject` 推一条**内联 script 行**
//      （吞掉 onerror，路由不在就静默失败，绝不阻断宿主启动 —— 吸取
//      dsh-whale-widget issue #154 的教训）；
//   ② Web 端：`webServer.tapIndex()` 在 </body> 前插入 splash.js 的 script 标签；
//   ③ 路由 `/dsh-splash/splash.js`：按 mtime 缓存读取浏览器端动画代码，
//      并把真实的版本信息（dsh / 本插件 / node）模板注入进去。
//
// 两条注入通道并存、各自去重；全部 disposers 挂在 root.effect 上，插件被
// 卸载/停用时自动清理，宿主永远不因我们起不来。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require_ = createRequire(import.meta.url)

// Package root: lib/index.js -> package root（link: 安装时可重定位）
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const ROUTE_PATH = '/dsh-splash/splash.js'

// 桌面端结构化注入行：内联 loader，自己建 <script src>，onerror 静默吞掉
const SPLASH_ROW_TEXT =
  '(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;' +
  'var s=document.createElement("script");s.src="' + ROUTE_PATH + '";' +
  's.onerror=function(){};d.appendChild(s)}catch(e){}})()'

// ── 浏览器端代码：按 mtime 缓存，改完硬刷新即生效（无需重启 DSH） ──────────
const SPLASH_FILE = path.join(PACKAGE_ROOT, 'lib', 'splash.js')
let splashCache = null // { text, mtimeMs }
function loadSplashJs() {
  try {
    const st = fs.statSync(SPLASH_FILE)
    if (splashCache && splashCache.mtimeMs === st.mtimeMs) return splashCache.text
    const text = fs.readFileSync(SPLASH_FILE, 'utf8')
    splashCache = { text, mtimeMs: st.mtimeMs }
    return text
  } catch (err) {
    return splashCache ? splashCache.text : ''
  }
}

// ── 真实版本信息 ────────────────────────────────────────────────────────────
let pkgCache = null
function ownVersion() {
  try {
    if (!pkgCache) pkgCache = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'))
    return pkgCache.version || ''
  } catch (err) { return '' }
}

function readPkgVersion(file, expectedName) {
  try {
    const pj = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (pj && pj.version && (!expectedName || pj.name === expectedName)) return pj.version
  } catch (err) {}
  return ''
}

function dshVersion() {
  // ① 直接 resolve（pnpm 依赖图可达时最快）
  try { return readPkgVersion(require_.resolve('@deepseek-ai/dsh/package.json'), '@deepseek-ai/dsh') } catch (err) {}
  // ② 宿主进程入口：argv[1] 通常是 <主安装目录>/node_modules/@deepseek-ai/dsh/lib/bin.js
  try {
    const entry = process.argv[1] || ''
    if (/[\\/]node_modules[\\/]@deepseek-ai[\\/]dsh[\\/]/.test(entry)) {
      const v = readPkgVersion(path.resolve(path.dirname(entry), '..', 'package.json'), '@deepseek-ai/dsh')
      if (v) return v
    }
  } catch (err) {}
  // ③ 服务器工作目录（run-web.ps1 在主安装目录启动）
  try {
    const v = readPkgVersion(path.join(process.cwd(), 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), '@deepseek-ai/dsh')
    if (v) return v
  } catch (err) {}
  // ④ 扫 $DSH_HOME/profiles/*/node_modules/@deepseek-ai/dsh/package.json
  try {
    const home = process.env.DSH_HOME
    if (home) {
      for (const prof of fs.readdirSync(path.join(home, 'profiles'))) {
        const v = readPkgVersion(path.join(home, 'profiles', prof, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), '@deepseek-ai/dsh')
        if (v) return v
      }
    }
  } catch (err) {}
  return ''
}

export default {
  name: 'dsh-splash',
  apply(root) {
    const disposers = []
    root.effect(() => () => { for (const d of disposers) { try { d() } catch (err) {} } })

    // ① 桌面端唯一通道：结构化注入行。必须在 apply() 第一时间注册 ——
    //    桌面端的注入表是宿主启动时一次性收集的，订阅晚了就永远进不了表。
    disposers.push(root.on('webserver/index-inject', (table) => {
      try {
        if (!Array.isArray(table)) return
        for (const row of table) {
          if (!row) continue
          if (row.kind === 'script-src' && row.src === ROUTE_PATH) return // 旧格式 → 不重复
          if (row.kind === 'script' && typeof row.text === 'string'
            && row.text.indexOf(ROUTE_PATH) >= 0) return
        }
        table.push({ kind: 'script', placement: 'body', text: SPLASH_ROW_TEXT })
      } catch (err) {}
    }))

    // ② Web 端：等 webServer 就绪后注册路由 + tapIndex
    root.inject(['webServer'], (ctx) => {
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTE_PATH,
        handler: (req, res) => {
          const info = {
            plugin: ownVersion(),
            dsh: dshVersion() || null,
            node: process.version,
          }
          // 用函数替换，避免 JSON 里出现 "$" 时被 replace 当特殊序列
          const js = loadSplashJs().replace('__DSH_SPLASH_INFO__', () => JSON.stringify(info))
          res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          res.end(js)
        },
      }))

      disposers.push(ctx.webServer.tapIndex((html) => {
        if (html.indexOf(ROUTE_PATH) !== -1) return html
        const tag = '<script src="' + ROUTE_PATH + '"></script>'
        if (html.indexOf('</body>') !== -1) return html.replace('</body>', tag + '</body>')
        return html + tag
      }))
    })
  },
}
