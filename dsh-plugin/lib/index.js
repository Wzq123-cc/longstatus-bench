import { readFileSync } from 'node:fs'

const name = 'longstatus-monitor'
const inject = ['webServer']

const WIDGET_JS = readFileSync(new URL('./widget.js', import.meta.url), 'utf8')
const LIVE_BASE = (process.env.LONGSTATUS_LIVE_URL || 'http://127.0.0.1:8765').replace(/\/+$/, '')
const WIDGET_PATH = '/dsh-longstatus/widget.js'
const STATE_PATH = '/dsh-longstatus/state'

function apply(ctx) {
  const disposers = []

  disposers.push(ctx.webServer.register({
    kind: 'exact',
    path: WIDGET_PATH,
    handler: (req, res) => {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      res.end(WIDGET_JS)
    },
  }))

  disposers.push(ctx.webServer.register({
    kind: 'exact',
    path: STATE_PATH,
    handler: async (req, res) => {
      try {
        const upstream = await fetch(`${LIVE_BASE}/api/state`, { cache: 'no-store' })
        const body = await upstream.text()
        res.writeHead(upstream.status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(body)
      } catch (err) {
        res.writeHead(503, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify({
          error: 'live backend unavailable',
          detail: String((err && err.message) || err),
          hint: 'start it with: py scripts/live_demo.py --port 8765',
        }))
      }
    },
  }))

  if (typeof ctx.webServer.tapIndex === 'function') {
    disposers.push(ctx.webServer.tapIndex((html) => {
      if (html.indexOf(WIDGET_PATH) !== -1) return html
      const tag = `<script defer src="${WIDGET_PATH}"></script>`
      if (html.indexOf('</body>') !== -1) return html.replace('</body>', tag + '</body>')
      return html + tag
    }))
  }

  if (typeof ctx.on === 'function') {
    disposers.push(ctx.on('webserver/index-inject', (table) => {
      table.push({
        kind: 'script',
        placement: 'head',
        text: "(function(){if(window.__dshLongStatusWidget)return;var s=document.createElement('script');s.defer=true;s.src='" + WIDGET_PATH + "';document.head.appendChild(s)})();",
      })
    }))
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      for (const dispose of disposers) {
        try {
          if (typeof dispose === 'function') dispose()
        } catch (err) {}
      }
    })
  }
}

export { name, inject, apply }
