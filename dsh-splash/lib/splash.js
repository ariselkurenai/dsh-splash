/*!
 * dsh-splash — 「张力汇聚 · Tensile Convergence」浏览器端启动动画
 * ============================================================================
 * 三幕剧：游走（wander）→ 收紧（tighten）→ 绷断（snap）→ 满载就绪。
 * 混合 boids（航向惯性 + 粗网格邻域对齐）+ Perlin 场，原生 canvas，零依赖。
 *
 * v0.3.0 —— Worker + OffscreenCanvas 架构（抗主线程卡顿）：
 *   实测（__dshSplashPerf）表明：动画期间 1.9–3.1s 窗口内，dsh 应用启动的
 *   突发任务会霸占主线程 50–140ms，canvas 渲染跟着冻结。把引擎整体搬进
 *   Web Worker 的 OffscreenCanvas 后，绘制与合成独立于主线程，主线程再忙
 *   也不掉帧。引擎函数 dshSplashEngine 完全自包含，经 Function.toString()
 *   序列化为 Worker 源码 —— 主线程回退路径与 Worker 路径共用同一份引擎。
 *
 * 安全约定（fails open）：
 *   - Worker/OffscreenCanvas 不可用或握手失败（含 CSP 拦截 blob）→ 回退主线程；
 *   - 任何一步抛错 → 立即移除 overlay，绝不影响宿主应用；
 *   - 序列播完不自动结束，点击 / Esc / 任意键 → 进入应用（2 分钟纯保险兜底）；
 *   - prefers-reduced-motion → 不播放；每浏览器会话只播一次
 *     （?splash=force 强制重播；控制台 __dshSplashReplay() 重播）。
 *   - v0.3.1：序列播完进入待命态，点击/按键才结束（2 分钟纯保险兜底）。
 * ============================================================================
 */
(function () {
  'use strict';

  var ROOT_ID = 'dsh-splash-root';
  var SEEN_KEY = 'dsh-splash-seen';
  var FORCE = /(?:^|[?&])splash=force(?:[&#]|$)/.test(window.location.search);
  var perfRef = null;   // 最近一次播放的帧诊断数据（__dshSplashPerf 读取）
  var modeRef = 'none'; // 'worker' | 'main' | 'none'

  // ── 时间轴（毫秒）───────────────────────────────────────────────────────
  var T = {
    frameIn: 180,
    logStart: 550,
    logGap: 440,
    tensionRamp: 2600,
    snap: 3300,
    subIn: 3720,
    progressEnd: 5150,
    hold: 850,        // 就绪后驻留
    fade: 450,        // 淡出时长
  };

  // ═══════════════════════════════════════════════════════════════════════
  // 引擎 —— 完全自包含（不引用任何闭包变量；会被 toString() 序列化进 Worker）
  // ═══════════════════════════════════════════════════════════════════════
  function dshSplashEngine(ctx, W, H, seed, dpr) {
    'use strict';
    var T = { frameIn: 180, logStart: 550, logGap: 440, tensionRamp: 2600, snap: 3300, subIn: 3720, progressEnd: 5150, hold: 850 };
    var PAPER = [247, 246, 242], INK = [22, 22, 29], BLUE = [77, 107, 254], ORANGE = [217, 119, 87];
    var SPINE = H / 2, BAND = H * 0.077;

    function lerp(a, b, t) { return a + t * (b - a); }
    function mulberry32(a) {
      return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        var t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    // 改良版 Perlin 3D（种子化置换表）
    function makeNoise(seed) {
      var rng = mulberry32(seed);
      var perm = new Array(256);
      for (var i = 0; i < 256; i++) perm[i] = i;
      for (i = 255; i > 0; i--) {
        var j = Math.floor(rng() * (i + 1));
        var t = perm[i]; perm[i] = perm[j]; perm[j] = t;
      }
      var p = new Uint8Array(512);
      for (i = 0; i < 512; i++) p[i] = perm[i & 255];
      function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
      function grad(h, x, y, z) {
        h &= 15;
        var u = h < 8 ? x : y;
        var v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
        return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
      }
      return function (x, y, z) {
        var X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
        x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
        var u = fade(x), v = fade(y), w = fade(z);
        var A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
        var B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
        return lerp(
          lerp(lerp(grad(p[AA], x, y, z), grad(p[BA], x - 1, y, z), u),
               lerp(grad(p[AB], x, y - 1, z), grad(p[BB], x - 1, y - 1, z), u), v),
          lerp(lerp(grad(p[AA + 1], x, y, z - 1), grad(p[BA + 1], x - 1, y, z - 1), u),
               lerp(grad(p[AB + 1], x, y - 1, z - 1), grad(p[BB + 1], x - 1, y - 1, z - 1), u), v),
          w);
      };
    }

    var rng = mulberry32(seed);
    var noise = makeNoise(seed);

    ctx.scale(dpr, dpr);
    ctx.fillStyle = 'rgb(' + PAPER.join(',') + ')';
    ctx.fillRect(0, 0, W, H);

    // ── 线束群 ──────────────────────────────────────────────────────────
    var ns = 0.005 * (1200 / Math.max(W, 600));       // 噪声尺度（特征波长 ~200px）
    var N = Math.max(400, Math.min(1800, Math.round(W * H / 1100)));
    var flowSpeed = 0.8;
    var bandMode = false;
    var strands = [];
    function gauss() { return (rng() + rng() + rng() + rng() - 2) * 0.87; }
    function respawn(s, band) {
      s.x = rng() * W;
      s.y = band ? SPINE + gauss() * 20 * (H / 675) : rng() * H;
      var r = rng();
      s.ci = r < 0.035 ? 2 : (r < 0.11 ? 1 : 0);      // 颜色桶：0 蓝 / 1 墨 / 2 橙
      var w = 0.6 + rng();
      s.wi = w < 0.95 ? 0 : (w < 1.3 ? 1 : 2);        // 线宽桶
      s.speed = 0.6 + rng() * 0.8;
      var ha = band ? 0 : rng() * Math.PI * 2;        // 航向：织带内水平，织外随机
      s.hx = Math.cos(ha); s.hy = Math.sin(ha);
    }
    for (var i0 = 0; i0 < N; i0++) { var s0 = {}; respawn(s0, false); strands.push(s0); }

    // ── 批渲染桶：按 (颜色×线宽×透明度档) 合并 draw call + 全部预计算 ──────
    var RGBS = [BLUE, INK, ORANGE];
    var WIDTHS = [0.8, 1.1, 1.5];
    var AB = 8;
    var STYLES = [];
    var buckets = [];
    for (var ci = 0; ci < 3; ci++) {
      STYLES[ci] = []; buckets[ci] = [];
      for (var wi = 0; wi < 3; wi++) {
        STYLES[ci][wi] = []; buckets[ci][wi] = [];
        for (var ab = 0; ab < AB; ab++) {
          STYLES[ci][wi][ab] = 'rgba(' + RGBS[ci][0] + ',' + RGBS[ci][1] + ',' + RGBS[ci][2] + ','
            + ((ab + 0.5) / AB).toFixed(3) + ')';
          buckets[ci][wi][ab] = [];
        }
      }
    }
    var FADE_NORMAL = 'rgba(' + PAPER.join(',') + ',' + (25 / 255).toFixed(4) + ')';
    var FADE_SNAP = 'rgba(' + PAPER.join(',') + ',' + (57 / 255).toFixed(4) + ')';

    // ── 邻域对齐（混合 boids）：粗网格平均航向 ────────────────────────────
    var CELL = 96, GW = Math.ceil(W / CELL) + 1, GH = Math.ceil(H / CELL) + 1;
    var cellVX = new Float32Array(GW * GH), cellVY = new Float32Array(GW * GH);
    var cellN = new Int32Array(GW * GH);
    var smVX = new Float32Array(GW * GH), smVY = new Float32Array(GW * GH);
    for (var gi = 0; gi < GW * GH; gi++) { smVX[gi] = 1; smVY[gi] = 0; }

    // ── 自适应密度 + 诊断 ────────────────────────────────────────────────
    var activeN = Math.max(400, (N * 0.45) | 0);   // 开局保守：避开应用启动冲击窗口
    var emaDt = 16.7, lastNow = 0, lastAdjust = 0;
    var perf = { frames: 0, sum: 0, max: 0, over40: 0, gaps: [] };

    var t0 = -1;
    var ended = false;
    var fired = {};

    function tensionAt(e) {
      var tau;
      if (e < T.tensionRamp) tau = lerp(0.10, 0.55, e / T.tensionRamp);
      else if (e < T.snap) {
        var p = (e - T.tensionRamp) / (T.snap - T.tensionRamp);
        tau = lerp(0.55, 1, p * p * p);
      } else tau = 1;
      return tau * 0.92; // 峰值张力
    }

    // 返回本 tick 触发的时间轴事件名数组（由调用方应用到 DOM）
    function step(now) {
      var events = null;
      if (t0 < 0) t0 = now;
      var e = now - t0;
      function once(key, t, fn) {
        if (!fired[key] && e >= t) {
          fired[key] = true;
          if (!events) events = [];
          events.push(key);
          if (fn) fn();
        }
      }
      once('brand', T.frameIn);
      for (var li = 0; li < 5; li++) once('log' + li, T.logStart + li * T.logGap);
      once('dim', T.tensionRamp);
      once('snap', T.snap, function () {
        bandMode = true;
        if (emaDt < 20) activeN = N; // 帧况良好：绷断时刻拉满密度
        for (var k2 = 0; k2 < N; k2++) respawn(strands[k2], true);
      });
      once('sub', T.subIn);
      once('ready', T.progressEnd);
      once('end', T.progressEnd + T.hold, function () { ended = true; });

      // 帧健康度 + 诊断
      var dt = now - lastNow;
      lastNow = now;
      if (dt > 0 && dt < 200) {
        emaDt = emaDt * 0.9 + dt * 0.1;
        perf.frames++; perf.sum += dt;
        if (dt > perf.max) perf.max = dt;
        if (dt > 40) {
          perf.over40++;
          if (perf.gaps.length < 24) perf.gaps.push({ at: Math.round(e), ms: Math.round(dt) });
        }
      }
      if (now - lastAdjust > 400) {
        var early = e < 2000;
        if (emaDt > 24 && activeN > 400) {
          activeN = Math.max(400, (activeN * (early ? 0.75 : 0.8)) | 0); lastAdjust = now;
        } else if (emaDt < 13 && activeN < N) {
          activeN = Math.min(N, (activeN * (early ? 1.2 : 1.3)) | 0); lastAdjust = now;
        }
      }

      // 纸色薄雾覆盖（拖尾持久度；绷断后短暂加浓以清理旧织物）
      ctx.fillStyle = (e > T.snap && e < T.snap + 480) ? FADE_SNAP : FADE_NORMAL;
      ctx.fillRect(0, 0, W, H);

      var tau = tensionAt(e);
      var ft = e * 0.001 * flowSpeed;
      var tau09 = tau * 0.9;
      var tauSp = flowSpeed * (1 + 0.9 * tau);
      var baseAl = 24 + (bandMode ? 16 : 0);
      var kAl = 70 * (0.35 + 0.65 * tau);

      // 待命态电流脉冲：能量波每隔 ~1.1s 从织带左端向右传播（时间函数式，零状态）
      var pulseXs = null;
      if (ended) {
        var firstP = T.progressEnd + T.hold + 600;
        if (e >= firstP) {
          var pSpeed = (W + 160) / 900;
          var kNow = Math.floor((e - firstP) / 1100);
          for (var pk = Math.max(0, kNow - 1); pk <= kNow; pk++) {
            var xp = (e - firstP - pk * 1100) * pSpeed - 80;
            if (xp > -200 && xp < W + 200) {
              if (!pulseXs) pulseXs = [];
              pulseXs.push(xp);
            }
          }
        }
      }

      // ① 物理步进（混合 boids）：只更新前 activeN 根，段落写入对应桶
      cellN.fill(0); cellVX.fill(0); cellVY.fill(0);
      var alignW = 0.35 + 0.3 * tau;
      var turnRate = 0.22;
      for (var c1 = 0; c1 < 3; c1++) for (var w1 = 0; w1 < 3; w1++) {
        var bs = buckets[c1][w1];
        for (var a1 = 0; a1 < AB; a1++) bs[a1].length = 0;
      }
      for (var k = 0; k < activeN; k++) {
        var s2 = strands[k];
        var px = s2.x, py = s2.y;
        var na = noise(px * ns, py * ns, ft) * 6.9;
        var corr = (SPINE - py) * 0.016;
        var gx = (px / CELL) | 0, gy = (py / CELL) | 0;
        if (gx < 0) gx = 0; else if (gx >= GW) gx = GW - 1;
        if (gy < 0) gy = 0; else if (gy >= GH) gy = GH - 1;
        var gidx = gy * GW + gx;
        var ax = smVX[gidx], ay = smVY[gidx];
        var alen = Math.sqrt(ax * ax + ay * ay);
        var fx = Math.cos(na), fy = Math.sin(na);
        var dx1, dy1;
        if (alen > 1e-4) {
          ax /= alen; ay /= alen;
          dx1 = fx + (ax - fx) * alignW;
          dy1 = fy + (ay - fy) * alignW;
        } else { dx1 = fx; dy1 = fy; }
        var vx = lerp(dx1, 1.05, tau09);
        var vy = lerp(dy1, corr, tau);
        var hx = s2.hx + (vx - s2.hx) * turnRate;
        var hy = s2.hy + (vy - s2.hy) * turnRate;
        var hl = Math.sqrt(hx * hx + hy * hy) || 1;
        hx /= hl; hy /= hl;
        s2.hx = hx; s2.hy = hy;
        cellVX[gidx] += hx; cellVY[gidx] += hy; cellN[gidx]++;
        var sp = s2.speed * tauSp;
        // 电流脉冲：扫过的线束被增亮 + 短暂加速（波前以 px 计算邻近度）
        var boost = 0;
        if (pulseXs) {
          for (var pi = 0; pi < pulseXs.length; pi++) {
            var pdx = px - pulseXs[pi];
            var pg = (pdx * pdx) / 26000;
            if (pg < 9) boost += Math.exp(-pg);
          }
          if (boost > 0.01) sp *= 1 + 0.9 * Math.min(boost, 1);
        }
        var x = px + hx * sp, y = py + hy * sp;
        var wrapped = false;
        if (x > W + 6 || x < -10) {
          x = x > W ? -5 : W + 5;
          y = bandMode ? SPINE + gauss() * 20 * (H / 675) : rng() * H;
          var ha2 = bandMode ? 0 : rng() * Math.PI * 2;
          s2.hx = Math.cos(ha2); s2.hy = Math.sin(ha2);
          wrapped = true;
        } else if (y < -8) { y = H + 6; wrapped = true; }
        else if (y > H + 8) { y = -6; wrapped = true; }
        s2.x = x; s2.y = y;
        if (wrapped) continue;
        var ddx = x - px, ddy = y - py;
        if (ddx * ddx + ddy * ddy > 1600) continue;
        var ab2 = ((baseAl + s2.speed * kAl) * AB / 256) | 0;
        if (boost > 0.05) { // 三档亮度波前，随脉冲扫过织带
          ab2 += (boost > 0.55 ? 3 : boost > 0.25 ? 2 : 1);
          if (ab2 >= AB) ab2 = AB - 1;
        }
        if (ab2 >= AB) ab2 = AB - 1;
        buckets[s2.ci][s2.wi][ab2].push(px, py, x, y);
      }

      // ①' 网格平均航向的时间平滑：转向波以有限速度在群体中传播
      for (gi = 0; gi < GW * GH; gi++) {
        var cn = cellN[gi];
        if (cn > 0) {
          var tx = cellVX[gi] / cn, ty = cellVY[gi] / cn;
          var nx2 = smVX[gi] + (tx - smVX[gi]) * 0.25;
          var ny2 = smVY[gi] + (ty - smVY[gi]) * 0.25;
          var nl = Math.sqrt(nx2 * nx2 + ny2 * ny2) || 1;
          smVX[gi] = nx2 / nl; smVY[gi] = ny2 / nl;
        }
      }

      // ② 批量描线：每个 (颜色×线宽×透明度) 桶一次 stroke
      for (var c2 = 0; c2 < 3; c2++) for (var w2 = 0; w2 < 3; w2++) {
        var byAb = buckets[c2][w2];
        for (var a2 = 0; a2 < AB; a2++) {
          var arr = byAb[a2];
          if (!arr.length) continue;
          ctx.strokeStyle = STYLES[c2][w2][a2];
          ctx.lineWidth = WIDTHS[w2];
          ctx.beginPath();
          for (var q = 0; q < arr.length; q += 4) {
            ctx.moveTo(arr[q], arr[q + 1]);
            ctx.lineTo(arr[q + 2], arr[q + 3]);
          }
          ctx.stroke();
        }
      }

      // 绷断后：织带边界的发丝线
      if (e >= T.snap) {
        var ra = Math.min(1, (e - T.snap) / 600);
        ctx.globalAlpha = 70 / 255 * ra;
        ctx.strokeStyle = 'rgb(' + INK.join(',') + ')';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, SPINE - BAND); ctx.lineTo(W, SPINE - BAND);
        ctx.moveTo(0, SPINE + BAND); ctx.lineTo(W, SPINE + BAND);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      return events;
    }

    return { step: step, perf: perf, isEnded: function () { return ended; } };
  }

  // ── 启动 ────────────────────────────────────────────────────────────────
  function boot() {
    if (document.getElementById(ROOT_ID)) return;
    try { if (!FORCE && sessionStorage.getItem(SEEN_KEY) === '1') return; } catch (e) {}
    try { sessionStorage.setItem(SEEN_KEY, '1'); } catch (e) {}
    var reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    if (reduce && !FORCE) return;

    var INFO = __DSH_SPLASH_INFO__; // 服务端模板替换；失败则本函数抛错 → 外层吞掉
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', function () { play(INFO); }, { once: true });
    } else {
      play(INFO);
    }
  }

  function play(INFO) {
    var W = Math.max(320, window.innerWidth);
    var H = Math.max(240, window.innerHeight);
    var seed = 100000 + Math.floor(Math.random() * 899999);
    var port = window.location.port || '3080';

    // ── DOM ──────────────────────────────────────────────────────────────
    var root = document.createElement('div');
    root.id = ROOT_ID;
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML =
      '<style>' + css() + '</style>' +
      '<canvas></canvas>' +
      '<div class="dspl-top"><span class="lt">deepseek-harness</span>' +
      '<span class="rt">SPLASH #' + seed + '</span></div>' +
      '<div class="dspl-vert">Generative Splash Sequence \u2014 Tensile Convergence</div>' +
      '<div class="dspl-center"><div class="dspl-wrap"><div class="dspl-bar-snap"></div>' +
      '<div class="dspl-wordmark">DSH<span class="dspl-dot"></span></div>' +
      '<div class="dspl-sub">Deepseek \u00b7 Harness \u2014 Node Launcher</div></div></div>' +
      '<div class="dspl-log"></div>' +
      '<div class="dspl-ready">Ready \u2192 localhost:' + port + '</div>' +
      '<div class="dspl-hint">\u70b9\u51fb\u4efb\u610f\u5904\u8fdb\u5165 \u00b7 CLICK TO ENTER</div>' +
      '<div class="dspl-progress"><i></i></div>';
    document.body.appendChild(root);

    var logBox = root.querySelector('.dspl-log');

    // ── 启动日志（含服务端注入的真实版本） ────────────────────────────────
    var dshV = (INFO && INFO.dsh) ? ('v' + INFO.dsh + ' ') : '';
    var lines = [
      '$ dsh web --port ' + port,
      '\u00b7 harness ' + dshV + '\u2014 node application launcher',
      '\u00b7 profile "web" ............ loaded',
      '\u00b7 plugins ................. mounted',
      '\u00b7 weave ................... tension nominal',
      '\u2713 ready \u2192 http://localhost:' + port,
    ];
    var logEls = [];
    for (var i = 0; i < lines.length; i++) {
      var el = document.createElement('div');
      el.className = 'dspl-ln' + (i === lines.length - 1 ? ' ok' : '');
      logBox.appendChild(el);
      logEls.push(el);
    }

    // ── canvas ───────────────────────────────────────────────────────────
    var canvas = root.querySelector('canvas');
    var dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    // ── 时间轴事件 → DOM ────────────────────────────────────────────────
    var finished = false;
    var destroyed = false;
    var timers = [];
    var failsafe = 0;
    var worker = null;
    var raf = 0;
    var eng = null;

    function typeLine(idx) {
      var el = logEls[idx], text = lines[idx];
      el.classList.add('on');
      var c = 0;
      var iv = setInterval(function () {
        el.textContent = text.slice(0, ++c);
        if (c >= text.length) clearInterval(iv);
      }, 18);
      timers.push(iv);
    }

    function applyEvent(name) {
      if (name === 'brand') root.classList.add('brand-in');
      else if (name === 'dim') root.classList.add('log-dim');
      else if (name === 'snap') { root.classList.add('snap'); typeLine(5); }
      else if (name === 'sub') root.classList.add('sub-in');
      else if (name === 'ready') root.classList.add('ready-in');
      // 序列播完 → 进入"待命"态：不自动结束，等用户点击/按键（armed 显示提示）
      else if (name === 'end') root.classList.add('armed');
      else if (name.indexOf('log') === 0) typeLine(+name.slice(3));
    }

    // ── 收尾 ─────────────────────────────────────────────────────────────
    function finish() {
      if (finished || destroyed) return;
      finished = true;
      cancelAnimationFrame(raf);
      root.classList.add('out'); // opacity 0 + pointer-events none；canvas 位图保留
      timers.push(setTimeout(destroy, T.fade));
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(raf);
      clearTimeout(failsafe);
      for (var i3 = 0; i3 < timers.length; i3++) { clearTimeout(timers[i3]); clearInterval(timers[i3]); }
      window.removeEventListener('keydown', onKey, true);
      if (worker) { try { worker.terminate(); } catch (e) {} worker = null; }
      if (root.parentNode) root.parentNode.removeChild(root);
    }

    function onKey(ev) { finish(); }
    root.addEventListener('click', finish);
    window.addEventListener('keydown', onKey, true);
    // 纯保险兜底：正常路径由用户点击/按键结束；2 分钟无操作才强制移除
    failsafe = setTimeout(destroy, 120000);

    // ── 路径 A：Worker + OffscreenCanvas（主线程被应用启动霸占也不掉帧） ──
    function startWorkerLoop() {
      var src =
        'var F=' + dshSplashEngine.toString() + ';\n' +
        'self.onmessage=function(ev){var d=ev.data;\n' +
        ' if(d.type==="ping"){self.postMessage({type:"pong"});return;}\n' +
        ' if(d.type==="start"){\n' +
        '  var ctx=d.canvas.getContext("2d",{alpha:false,desynchronized:true});\n' +
        '  var eng=F(ctx,d.W,d.H,d.seed,d.dpr);\n' +
        '  var lastP=0;\n' +
        '  setInterval(function(){\n' +
        '   var evs=eng.step(performance.now());\n' +
        '   if(evs&&evs.length)self.postMessage({type:"ev",events:evs});\n' +
        '   if(eng.perf.frames-lastP>60){lastP=eng.perf.frames;var p=eng.perf;' +
        'self.postMessage({type:"perf",stats:{frames:p.frames,' +
        'avgMs:p.frames?p.sum/p.frames:0,maxMs:p.max,over40:p.over40,gaps:p.gaps}});}\n' +
        '  },16);\n' +
        ' } else if(d.type==="stop"){close();}\n' +
        '};';
      var url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      worker = new Worker(url);
      var started = false;
      // 握手超时：CSP 拦截 blob worker / Worker 异步失败 → 回退主线程
      var hsTimer = setTimeout(function () { if (!started) fallbackToMain(); }, 1000);
      function fallbackToMain() {
        clearTimeout(hsTimer);
        try { worker.terminate(); } catch (e) {}
        worker = null;
        modeRef = 'main';
        startMainLoop();
      }
      worker.onmessage = function (ev) {
        var d = ev.data;
        if (d.type === 'pong' && !started) {
          started = true;
          clearTimeout(hsTimer);
          var off = canvas.transferControlToOffscreen();
          worker.postMessage({ type: 'start', canvas: off, W: W, H: H, seed: seed, dpr: dpr }, [off]);
          modeRef = 'worker';
        } else if (d.type === 'ev') {
          for (var i2 = 0; i2 < d.events.length; i2++) applyEvent(d.events[i2]);
        } else if (d.type === 'perf') {
          perfRef = d.stats;
        }
      };
      worker.onerror = function () { if (!started) fallbackToMain(); };
      worker.postMessage({ type: 'ping' });
    }

    // ── 路径 B：主线程回退（同一份引擎） ─────────────────────────────────
    function startMainLoop() {
      var g = canvas.getContext('2d', { alpha: false, desynchronized: true });
      eng = dshSplashEngine(g, W, H, seed, dpr);
      perfRef = eng.perf;
      (function loop(now) {
        if (destroyed || finished) return;
        var evs = eng.step(now);
        if (evs) for (var i4 = 0; i4 < evs.length; i4++) applyEvent(evs[i4]);
        raf = requestAnimationFrame(loop);
      })(performance.now());
    }

    var canWorker = false;
    try {
      canWorker = !!(window.Worker && window.OffscreenCanvas && window.Blob
        && window.URL && URL.createObjectURL && canvas.transferControlToOffscreen);
    } catch (e) {}
    if (canWorker) {
      try { startWorkerLoop(); } catch (e) { worker = null; modeRef = 'main'; startMainLoop(); }
    } else {
      modeRef = 'main';
      startMainLoop();
    }
  }

  // ── 样式（全部以 #dsh-splash-root 前缀隔离，不污染宿主） ─────────────────
  function css() {
    return [
      '#' + ROOT_ID + '{position:fixed;inset:0;z-index:2147483646;background:#f7f6f2;color:#16161d;',
      "font-family:'Cascadia Mono','Consolas','IBM Plex Mono',monospace;cursor:pointer;overflow:hidden;",
      'transition:opacity .45s cubic-bezier(.22,1,.36,1);}',
      '#' + ROOT_ID + '.out{opacity:0;pointer-events:none;}',
      '#' + ROOT_ID + ' canvas{position:absolute;inset:0;width:100%;height:100%;transform:translateZ(0);}',
      '#' + ROOT_ID + ' .dspl-top{position:absolute;top:26px;left:38px;right:38px;display:flex;',
      'justify-content:space-between;align-items:baseline;font-size:11px;letter-spacing:.18em;',
      'text-transform:uppercase;}',
      '#' + ROOT_ID + ' .dspl-top .lt,#' + ROOT_ID + ' .dspl-top .rt{opacity:0;transform:translateY(-6px);',
      'transition:opacity .5s cubic-bezier(.22,1,.36,1),transform .5s cubic-bezier(.22,1,.36,1);}',
      '#' + ROOT_ID + '.brand-in .dspl-top .lt,#' + ROOT_ID + '.brand-in .dspl-top .rt{opacity:1;transform:none;}',
      '#' + ROOT_ID + ' .dspl-top .rt{transition-delay:.12s;}',
      '#' + ROOT_ID + ' .dspl-vert{position:absolute;left:13px;top:50%;transform:translateY(-50%);',
      'writing-mode:vertical-rl;font-size:9px;letter-spacing:.34em;color:#a3a199;text-transform:uppercase;',
      'white-space:nowrap;opacity:0;transition:opacity .6s cubic-bezier(.22,1,.36,1) .25s;',
      'background:rgba(247,246,242,.78);padding:6px 1px;}',
      '#' + ROOT_ID + '.brand-in .dspl-vert{opacity:1;}',
      '#' + ROOT_ID + ' .dspl-center{position:absolute;inset:0;display:flex;align-items:center;',
      'justify-content:center;text-align:center;}',
      '#' + ROOT_ID + ' .dspl-wrap{position:relative;display:inline-block;}',
      '#' + ROOT_ID + ' .dspl-wordmark{font-family:\'Segoe UI\',\'PingFang SC\',\'Microsoft YaHei\',system-ui,sans-serif;',
      'font-weight:900;font-size:clamp(72px,16vw,200px);letter-spacing:-.045em;line-height:.9;}',
      '#' + ROOT_ID + ' .dspl-wordmark .dspl-dot{display:inline-block;width:.13em;height:.13em;',
      'background:#d97757;margin-left:.05em;}',
      '#' + ROOT_ID + ' .dspl-wordmark{clip-path:inset(-8% 100% -8% 0);',
      'transition:clip-path .65s cubic-bezier(.16,1,.3,1);}',
      '#' + ROOT_ID + '.snap .dspl-wordmark{clip-path:inset(-8% 0 -8% 0);}',
      '#' + ROOT_ID + ' .dspl-bar-snap{position:absolute;top:-6%;bottom:-6%;left:0;width:7px;',
      'background:#d97757;opacity:0;transform:translateX(-12px);}',
      '#' + ROOT_ID + '.snap .dspl-bar-snap{animation:dsplSweep .7s cubic-bezier(.16,1,.3,1) both;}',
      '@keyframes dsplSweep{0%{transform:translateX(-12px);opacity:1;}',
      '75%{opacity:1;}100%{transform:translateX(100vw);opacity:0;}}',
      '#' + ROOT_ID + ' .dspl-sub{font-size:11px;font-weight:500;letter-spacing:.42em;text-transform:uppercase;',
      'color:#6b6a63;margin-top:18px;text-indent:.42em;opacity:0;transform:translateY(10px);',
      'transition:opacity .55s cubic-bezier(.22,1,.36,1) .12s,transform .55s cubic-bezier(.22,1,.36,1) .12s;}',
      '#' + ROOT_ID + '.sub-in .dspl-sub{opacity:1;transform:none;}',
      '#' + ROOT_ID + ' .dspl-log{position:absolute;left:38px;bottom:40px;font-size:12.5px;line-height:1.9;',
      'white-space:pre;text-align:left;}',
      '#' + ROOT_ID + ' .dspl-ln{opacity:0;transition:opacity .3s ease;min-height:1.9em;}',
      '#' + ROOT_ID + ' .dspl-ln.on{opacity:1;}',
      '#' + ROOT_ID + '.log-dim .dspl-ln{color:#9a988f;transition:color .5s ease;}',
      '#' + ROOT_ID + '.log-dim .dspl-ln.ok{color:#4d6bfe;}',
      '#' + ROOT_ID + ' .dspl-ready{position:absolute;right:38px;bottom:40px;font-size:11px;font-weight:500;',
      'letter-spacing:.14em;text-transform:uppercase;color:#4d6bfe;border:1px solid #4d6bfe;',
      'padding:7px 13px;border-radius:3px;opacity:0;transform:translateY(8px) scale(.97);',
      'transition:opacity .45s cubic-bezier(.22,1,.36,1),transform .45s cubic-bezier(.22,1,.36,1);}',
      '#' + ROOT_ID + '.ready-in .dspl-ready{opacity:1;transform:none;}',
      // 待命提示：序列播完后出现，呼吸式脉动，引导点击进入
      '#' + ROOT_ID + ' .dspl-hint{position:absolute;bottom:44px;left:50%;transform:translateX(-50%);',
      'font-size:10px;font-weight:500;letter-spacing:.3em;text-transform:uppercase;color:#9a988f;',
      'white-space:nowrap;opacity:0;}',
      '#' + ROOT_ID + '.armed .dspl-hint{animation:dsplHint 2.4s ease-in-out infinite;}',
      '@keyframes dsplHint{0%{opacity:.25}50%{opacity:.85}100%{opacity:.25}}',
      '#' + ROOT_ID + ' .dspl-progress{position:absolute;left:0;right:0;bottom:0;height:4px;',
      'background:rgba(22,22,29,.08);}',
      // 进度条用 scaleX 过渡（合成器驱动，主线程卡顿也不冻结）
      '#' + ROOT_ID + ' .dspl-progress i{display:block;height:100%;width:100%;background:#4d6bfe;',
      'transform:scaleX(0);transform-origin:0 50%;}',
      '#' + ROOT_ID + '.snap .dspl-progress i{transform:scaleX(1);transition:transform 1850ms linear;}',
      '@media (max-width:600px){#' + ROOT_ID + ' .dspl-log{font-size:10px;left:18px;bottom:32px;}',
      '#' + ROOT_ID + ' .dspl-ready{right:18px;bottom:32px;font-size:9px;}',
      '#' + ROOT_ID + ' .dspl-top{left:18px;right:18px;}}',
      '@media (prefers-reduced-motion:reduce){#' + ROOT_ID + ' *{animation-duration:.01ms!important;',
      'transition-duration:.01ms!important;}}',
    ].join('');
  }

  // 控制台重播入口（验证 / 演示用）
  window.__dshSplashReplay = function () {
    try { sessionStorage.removeItem(SEEN_KEY); } catch (e) {}
    window.location.reload();
  };

  // 控制台诊断入口：返回最近一次播放的帧统计 + 渲染路径（worker/main）
  window.__dshSplashPerf = function () {
    var p = perfRef;
    var avg = 0;
    if (p) avg = (p.avgMs != null) ? p.avgMs : (p.frames ? p.sum / p.frames : 0);
    return {
      mode: modeRef,
      frames: p ? p.frames : 0,
      avgMs: +avg.toFixed(1),
      maxMs: +((p ? (p.maxMs != null ? p.maxMs : p.max) : 0) || 0).toFixed(1),
      over40: p ? p.over40 : 0,
      gaps: p && p.gaps ? p.gaps.slice() : [],
    };
  };

  // fails open：任何一步失败 → 移除 overlay，绝不影响宿主
  try { boot(); } catch (e) {
    try { var r = document.getElementById(ROOT_ID); if (r && r.parentNode) r.parentNode.removeChild(r); } catch (e2) {}
  }
})();
