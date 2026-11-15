/**
 * Web clip — Host half.
 *
 * Clips a web page by URL: fetches it server-side (avoiding CORS), stores only
 * a short summary in the clip record, and keeps the full page as an HTML file
 * served back on demand. Exposes:
 * - an HTTP resource route `/clips` (list / read / clip / delete / html) for the panel,
 * - agent tools `clip_webpage`, `clip_list`, `clip_read`.
 */
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

export const inject = ['webServer', 'tools']

const ROUTE = '/clips'
const DOMAIN = 'webclip'
const SUMMARY_LEN = 240
const FETCH_TIMEOUT_MS = 20000
const USER_AGENT = 'Mozilla/5.0 (compatible; dsh-webclip/1.0)'

// ---- storage -------------------------------------------------------------

function dataDir() {
  const base = process.env.DSH_HOME
    ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.dsh')
  return join(base, 'storages', DOMAIN)
}

function createStore() {
  const dir = dataDir()
  const file = join(dir, 'clips.json')
  let chain = Promise.resolve()

  async function readAll() {
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'))
      return Array.isArray(parsed.clips) ? parsed : { version: 1, clips: [] }
    } catch (error) {
      if (error && error.code === 'ENOENT') return { version: 1, clips: [] }
      throw error
    }
  }

  async function writeAll(data) {
    await mkdir(dir, { recursive: true })
    await writeFile(file, JSON.stringify(data, null, 2), 'utf8')
  }

  function run(task) {
    const next = chain.then(task, task)
    chain = next.catch(() => {})
    return next
  }

  return {
    list: () => run(async () => (await readAll()).clips),
    get: (id) => run(async () => (await readAll()).clips.find((c) => c.id === id)),
    add: (clip) => run(async () => {
      const data = await readAll()
      data.clips = [clip, ...data.clips.filter((c) => c.id !== clip.id)]
      await writeAll(data)
      return clip
    }),
    remove: (id) => run(async () => {
      const data = await readAll()
      const before = data.clips.length
      data.clips = data.clips.filter((c) => c.id !== id)
      if (data.clips.length !== before) {
        await writeAll(data)
        await unlink(join(dir, id + '.html')).catch(() => {})
      }
      return data.clips.length !== before
    }),
    writeHtml: (id, html) => run(async () => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, id + '.html'), html, 'utf8')
    }),
    readHtml: (id) => run(async () => {
      try { return await readFile(join(dir, id + '.html'), 'utf8') }
      catch (error) { if (error && error.code === 'ENOENT') return undefined; throw error }
    }),
  }
}

// ---- extraction ----------------------------------------------------------

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&rsquo;/gi, '’')
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
}

function stripTags(html) {
  return decodeEntities(String(html ?? ''))
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<template[\s\S]*?<\/template>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function metaContent(html, key) {
  const re = /<meta[^>]+>/gi
  let match
  while ((match = re.exec(html)) !== null) {
    const attr = /(?:name|property)=["']([^"']+)["']/i.exec(match[0])
    const content = /content=["']([^"']*)["']/i.exec(match[0])
    if (attr && content && attr[1].toLowerCase() === key) return decodeEntities(content[1])
  }
  return ''
}

function extractTitle(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  if (title) {
    const text = stripTags(title[1])
    if (text) return text
  }
  const og = metaContent(html, 'og:title')
  if (og) return og
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)
  return h1 ? stripTags(h1[1]) : ''
}

function looksLikeHtml(text) {
  return /<title[\s>]/i.test(text) || /<[a-z][\s\S]*>/i.test(text)
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function prepareHtml(html, baseUrl) {
  const referrer = '<meta name="referrer" content="no-referrer">'
  const script = '<script>'
    + '(function(){function f(){'
    + 'var a=document.querySelectorAll("img[data-src]");'
    + 'for(var i=0;i<a.length;i++){var s=a[i].getAttribute("data-src");if(s)a[i].setAttribute("src",s);}'
    + 'var c=document.getElementById("js_content");if(c){c.style.visibility="visible";c.style.opacity="1";}'
    + '}'
    + 'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",f);else f();})();'
    + '</script>'
  const injections = referrer + script
  // Strip any existing referrer policy so ours is authoritative: WeChat sets
  // strict-origin-when-cross-origin, which would otherwise block mmbiz.qpic.cn images.
  html = html.replace(/<meta\b[^>]*name\s*=\s*["']referrer["'][^>]*>/gi, '')
  if (/^https?:\/\//i.test(baseUrl)) {
    const baseTag = '<base href="' + baseUrl.replace(/"/g, '&quot;') + '">'
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + baseTag + injections)
    return baseTag + injections + html
  }
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + injections)
  return injections + html
}

function buildClip(url, body) {
  const html = looksLikeHtml(body) ? body : ''
  const title = html ? extractTitle(html) : ''
  const text = html ? stripTags(html) : String(body ?? '').replace(/\s+/g, ' ').trim()
  const savedAt = Date.now()
  const id = 'clip-' + savedAt.toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  const summary = text.length > SUMMARY_LEN ? text.slice(0, SUMMARY_LEN) + '…' : text
  return { id, url, title: title || url, summary, savedAt }
}

async function fetchBody(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,text/plain,*/*' },
    })
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText)
    return { url: res.url || url, body: await res.text() }
  } finally {
    clearTimeout(timer)
  }
}

async function doClip(url, store) {
  const { url: finalUrl, body } = await fetchBody(url)
  const clip = buildClip(finalUrl, body)
  const html = looksLikeHtml(body)
    ? prepareHtml(body, finalUrl)
    : '<!doctype html><meta charset="utf-8"><pre>' + escapeHtml(body) + '</pre>'
  await store.add(clip)
  await store.writeHtml(clip.id, html)
  return clip
}

// ---- HTTP route ----------------------------------------------------------

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function errorResponse(status, code) {
  return jsonResponse({ ok: false, error: code }, status)
}

function injectBackButton(html) {
  const script = '<script>'
    + '(function(){var b=document.createElement("a");b.textContent="\u2190 \u8fd4\u56de";'
    + 'b.style.cssText="position:fixed;top:12px;left:12px;z-index:2147483647;padding:6px 14px;border-radius:8px;background:rgba(0,0,0,.65);color:#fff;font:13px/1.4 system-ui,sans-serif;text-decoration:none;cursor:pointer";'
    + 'b.onclick=function(){if(history.length>1){history.back()}else{location.href="/"}};'
    + 'document.documentElement.appendChild(b);})();'
    + '</script>'
  return html + script
}

function openExternal(url) {
  try {
    if (process.platform === 'win32') {
      spawn('rundll32', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore', detached: true }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref()
    } else {
      spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref()
    }
    return true
  } catch {
    return false
  }
}

async function handleRoute(request, store, ctx) {
  const params = new URL(request.url).searchParams
  const action = params.get('action') ?? 'list'
  try {
    switch (action) {
      case 'list':
        return jsonResponse(await store.list())
      case 'read': {
        const id = params.get('id')
        const clip = id ? await store.get(id) : undefined
        return clip ? jsonResponse(clip) : errorResponse(404, 'clip_not_found')
      }
      case 'delete': {
        const id = params.get('id')
        const ok = id ? await store.remove(id) : false
        return jsonResponse({ ok })
      }
      case 'clip': {
        const url = (params.get('url') ?? '').trim()
        if (!/^https?:\/\//i.test(url)) return errorResponse(400, 'url_required')
        return jsonResponse(await doClip(url, store))
      }
      case 'html': {
        const id = params.get('id')
        const clip = id ? await store.get(id) : undefined
        if (!clip) return errorResponse(404, 'clip_not_found')
        const html = await store.readHtml(id)
        if (html == null) return errorResponse(404, 'html_not_found')
        return new Response(injectBackButton(html), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
      }
      case 'open': {
        const id = params.get('id')
        const clip = id ? await store.get(id) : undefined
        if (!clip) return errorResponse(404, 'clip_not_found')
        let origin
        try {
          origin = ctx.webServer.getOrigin()
        } catch {
          origin = new URL(request.url).origin
        }
        const url = origin + '/clips?action=html&id=' + encodeURIComponent(id)
        return jsonResponse({ ok: openExternal(url), url })
      }
      default:
        return errorResponse(400, 'unknown_action')
    }
  } catch (error) {
    return errorResponse(500, error && error.message ? error.message : 'clip_failed')
  }
}

// ---- agent tools ---------------------------------------------------------

function textBlocks(text) { return [{ type: 'text', text }] }

function clipHeader(value) {
  return value ? `# ${value.title}\n\n来源：${value.url}` : 'No clip.'
}

function renderList(value) {
  const clips = Array.isArray(value) ? value : ((value && value.clips) || [])
  if (!clips.length) return textBlocks('No clips yet.')
  const lines = clips.map((c, i) =>
    `${i + 1}. [${c.id}] ${c.title || c.url} — ${c.url} (${new Date(c.savedAt).toISOString()})`)
  return textBlocks(`共 ${clips.length} 条剪藏：\n` + lines.join('\n'))
}

const clipWebpageTool = (store) => ({
  name: 'clip_webpage',
  description: '剪藏一个网页：抓取页面并保存标题、简介与完整 HTML（可打开原文查看全文）。返回剪藏简介。',
  parameters: {
    type: 'object',
    properties: { url: { type: 'string', description: '要剪藏的完整 http(s) URL。' } },
    required: ['url'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', additionalProperties: true },
    render: (args, value) => textBlocks(value ? `${clipHeader(value)}\n\n${value.summary}` : 'No clip.'),
  },
  async execute(args) {
    const url = typeof (args && args.url) === 'string' ? args.url.trim() : ''
    if (!/^https?:\/\//i.test(url)) throw new Error('url 必须是 http(s) 链接')
    return doClip(url, store)
  },
})

const clipListTool = (store) => ({
  name: 'clip_list',
  description: '列出已保存的网页剪藏（id、标题、来源 URL、简介、剪藏时间）。',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  output: { schema: { type: 'array', items: { type: 'object' } }, render: (args, value) => renderList(value) },
  async execute() {
    return (await store.list()).map(({ id, title, url, summary, savedAt }) => ({ id, title, url, summary, savedAt }))
  },
})

const clipReadTool = (store) => ({
  name: 'clip_read',
  description: '读取一条剪藏。默认返回简介；传 full=true 时从保存的 HTML 抽取全文。先用 clip_list 获取 id。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: '剪藏 id，来自 clip_list。' },
      full: { type: 'boolean', description: '是否返回全文（默认 false 只返回简介）。' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', additionalProperties: true },
    render: (args, value) => {
      if (!value) return textBlocks('No clip.')
      const full = args && args.full === true
      const body = full ? (value.fullText || value.summary || '') : (value.summary || '')
      return textBlocks(`${clipHeader(value)}\n\n${body}`)
    },
  },
  async execute(args) {
    const id = typeof (args && args.id) === 'string' ? args.id : ''
    if (!id) throw new Error('id 不能为空')
    const clip = await store.get(id)
    if (!clip) throw new Error('未找到该剪藏：' + id)
    if (args && args.full === true) {
      const html = await store.readHtml(id)
      return { ...clip, fullText: html ? stripTags(html) : '' }
    }
    return clip
  },
})

// ---- entry ---------------------------------------------------------------

export function apply(ctx) {
  const store = createStore()
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: ROUTE, resource: (request) => handleRoute(request, store, ctx),
  }), 'webclip: /clips route')
  ctx.effect(() => ctx.tools.register(clipWebpageTool(store)), 'webclip: tool clip_webpage')
  ctx.effect(() => ctx.tools.register(clipListTool(store)), 'webclip: tool clip_list')
  ctx.effect(() => ctx.tools.register(clipReadTool(store)), 'webclip: tool clip_read')
}
