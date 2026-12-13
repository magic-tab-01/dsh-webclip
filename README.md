# @magic_01/webclip

DeepSeek Harness（DSH）左侧栏的网页剪藏插件：把网址粘进面板就能保存标题、简介和一份完整 HTML 快照，之后随时「打开原文」翻看，也可以让 Agent 用 `clip_read` 读全文。

[![npm](https://img.shields.io/npm/v/@magic_01/webclip?label=npm)](https://www.npmjs.com/package/@magic_01/webclip)
[![license](https://img.shields.io/npm/l/@magic_01/webclip)](https://www.npmjs.com/package/@magic_01/webclip)

## 快速上手

1. 左侧栏点 **剪藏**，在输入框粘贴一个 `http(s)` 网址。
2. 回车或点 **剪藏** —— 抓取在 Host 端完成，几秒后卡片出现在列表顶部。
3. 点卡片上的 **打开原文**，在系统浏览器里看整页快照（左上角有悬浮的「← 返回」）。
4. 回到会话里说「读一下我刚剪的那篇」，Agent 用 `clip_list` / `clip_read` 取内容。

## 功能

### 剪藏面板

- 左侧栏「剪藏」入口 + 剪藏面板，桌面版、网页版通用，中英文界面随 DSH 语言切换。
- 输入框粘贴 `http(s)` 网址，回车或点「剪藏」；抓取在 Host 端完成，不受浏览器 CORS 限制。
- 列表卡片显示标题、来源 URL、剪藏时间（本地时间格式）和简介；简介过长时卡片内可滚动。
- 每张卡两个操作：「打开原文」「删除」。「打开原文」打开的是本地快照，不是原站的实时页面。

### 每条剪藏记录什么

- **标题**：`<title>` → `og:title` → 第一个 `<h1>` → URL 兜底。
- **来源 URL**：跟随重定向后的最终地址，不是粘贴进去的那个。
- **简介**：整页文本压成一行，截断到 240 字，超长补 `…`。
- **剪藏时间**：毫秒时间戳，列表里按本地时间显示。
- **完整 HTML 快照**：单独存一个文件，见「数据」。

### 快照做了哪些处理

- 注入 `<base href>`，让相对路径的图片、样式、链接按原站地址解析。
- 去掉原站的 referrer 策略并统一设为 `no-referrer`（微信公众号会把 `mmbiz.qpic.cn` 的图片挡掉）。
- 把懒加载的 `img[data-src]` 补成 `src`，并把微信 `#js_content` 恢复可见。
- 非 HTML 响应（纯文本等）按 `<pre>` 原样保存。
- 渲染快照时在页面末尾追加「← 返回」悬浮按钮：有浏览历史就 `history.back()`，否则回 `/`。

### Agent 工具

| 工具 | 参数 | 返回 |
| --- | --- | --- |
| `clip_webpage` | `url` | 抓取并保存一条剪藏，返回记录（id、标题、URL、简介、时间） |
| `clip_list` | — | 全部剪藏的数组（新的在前），文本渲染为 `共 n 条剪藏：…` |
| `clip_read` | `id`、`full?` | 默认返回记录；`full: true` 时多带一个 `fullText`（快照去标签后的全文） |

三个工具和面板共用同一份数据。`clip_webpage` 只接受 `http(s)` 链接；抓取失败（非 2xx、超时、DNS 错误）会直接抛错。

### 抓取细节

- 20 秒超时（`AbortController`），非 2xx 报 `HTTP <状态码>`。
- UA 为 `Mozilla/5.0 (compatible; dsh-webclip/1.0)`，`Accept: text/html,text/plain,*/*`，跟随重定向。
- 只发一次 GET，不带 Cookie / 登录态，也不执行页面 JS。

## 安装

从 npm：

```sh
dsh plugin --profile <profile> add @magic_01/webclip
```

`<profile>` 换成你的 profile 名（桌面版通常是 `desktop`，网页版通常是 `web`）。也可以在插件页 **添加插件** 里搜索包名安装。

本地开发时直接装目录：

```sh
dsh plugin --profile desktop add E:\work\deepseek\webclip
```

装好后左侧栏会出现「剪藏」。只改客户端半边（面板界面）也要刷新页面或重启一次应用才会生效。

## 数据

- 列表：`$DSH_HOME/storages/webclip/clips.json`（默认 `~/.dsh/storages/webclip/clips.json`）。
- 快照：同目录下 `<id>.html`，每条剪藏一个文件。
- 结构：

  ```json
  {
    "version": 1,
    "clips": [
      {
        "id": "clip-m9x1k2-a3f9z",
        "url": "https://example.com/post",
        "title": "文章标题",
        "summary": "整页文本的前 240 字…",
        "savedAt": 1796123456789
      }
    ]
  }
  ```

- 删除剪藏时一并删掉对应快照；卸载插件不会删除这份数据。
- 所有读写走同一条串行队列，面板和 Agent 同时操作也不会写坏文件。

## 服务端路由

面板通过 `/clips?action=...` 与 Host 通信，其他插件也可以复用：

| action | 参数 | 说明 |
| --- | --- | --- |
| `list` | — | 返回全部剪藏（新的在前） |
| `read` | `id` | 返回单条剪藏记录 |
| `clip` | `url` | 抓取并保存，返回新记录 |
| `delete` | `id` | 删除记录与快照，返回 `{ ok }` |
| `html` | `id` | 返回快照 HTML（`text/html`，可直接当网页查看） |
| `open` | `id` | 用系统浏览器打开该快照，返回 `{ ok, url }` |

除 `html` 外都返回 JSON；出错时是 `{ "ok": false, "error": "…" }`：参数不合法 `400`（`url_required` / `unknown_action`），找不到 `404`（`clip_not_found` / `html_not_found`），抓取或读写异常 `500`（`error` 为异常消息）。

## 桌面版与网页版

「打开原文」是 Host 端调系统浏览器（Windows `rundll32`、macOS `open`、Linux `xdg-open`），打开的是 `origin + /clips?action=html&id=…`：

- 需要 DSH 服务在线，外部浏览器里的快照页才打得开（快照文件本身一直在磁盘上）。
- 网页版同理：spawn 发生在 Host 上，所以 Host 得是一台有桌面会话的机器；远程 / 容器里跑 Host 时常常唤不起来，这时可以在当前标签页打开 `/clips?action=html&id=…`（`open` 请求本身失败时，面板会自动退回当前标签页）。

## 已知限制

- 只在服务端抓首屏：登录墙、需要 JS 渲染或滚动加载的页面拿到的内容可能不完整，要登录的站点只会存下登录页。
- 不做正文抽取（没有 Readability 一类的清洗）：简介可能混入导航、版权、推荐位，`clip_read` 的全文也是整页去标签，快照就是整页 HTML。
- 快照里的图片、样式仍是远程引用，原站删图、防盗链或离线时显示不出来。
- 简介固定截断到 240 字；没有全文搜索、分类、标签、批量导出。
- 同一 URL 重复剪藏会生成多条独立记录，不会更新覆盖旧记录。
- 删除不可撤销，也没有二次确认和回收站。
- 面板只注册在 Web 端（浏览器界面），不提供独立的非 Web 界面；插件内也没有阅读页，看快照要靠系统浏览器。

## License

MIT
