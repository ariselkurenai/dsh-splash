# dsh-splash

DSH Web 启动动画插件。启动时显示「张力汇聚」动画，播放完成后等待点击或按任意键进入应用。
<img width="1260" height="712" alt="image" src="https://github.com/user-attachments/assets/dc304a89-65ff-4ef7-99b6-be55aa802565" />

## 功能

- 原生 Canvas 2D，零第三方依赖
- Worker + OffscreenCanvas 绘制，不支持时自动回退主线程
- 每个浏览器会话只播放一次
- 支持 `?splash=force` 强制重播
- 支持 `prefers-reduced-motion`
- 加载失败时自动移除，不阻塞 DSH 启动

## 兼容性

- DSH `0.2.2-rc.2` 及以上 `0.2.x`
- Node.js 版本以所用 DSH 版本的要求为准

## 安装

```powershell
dsh plugin --profile web add github:ariselkurenai/dsh-splash
```

本地开发：

```powershell
dsh plugin --profile web add link:D:\dsh\local-plugins
```

## 卸载

```powershell
dsh plugin --profile web remove dsh-splash
```

## 使用

- 正常打开 DSH Web 即可观看。
- 强制重播：访问 `http://localhost:3080/?splash=force`。
- 跳过动画：点击画面或按任意键。

## 文件结构

```text
.
├── package.json
├── cordis.patch.yml
├── lib/
│   ├── index.js
│   └── splash.js
├── README.md
└── LICENSE
```

## License

MIT
