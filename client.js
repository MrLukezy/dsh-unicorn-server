/**
 * dsh-unicorn-server —— 浏览器半部。
 *
 * 三块 UI：
 *  1. 右侧 Sidebar 的 tab「独角兽本地服」：状态 + 编译/重启 + 日志 + 配置
 *  2. 左侧栏图标（sidebar.panellist）：点击 → 宿主选中同名 main 页签 → 打开右侧面板
 *  3. 对话里的 @ 选服与 chip（配合宿主的 unicorn_server 工具）
 *
 * 视觉走 macOS 那一路：留白优先、发丝级边框、单一强调色、克制的过渡动画。
 * 所有数据来自宿主侧 /unicorn-server/api/*，这里不直接碰进程和文件。
 */

window.__ModuleLoader__.load({
  id: 'dsh-unicorn-server',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useMemo, useCallback } = React

    const PLUGIN_ID = 'dsh-unicorn-server'
    const KIND = 'unicorn-server'
    const TAB_ID = 'dsh-unicorn-server'
    /** 左侧栏条目 id，同时作为 main 页签的 key，两者必须一致点击才会生效 */
    const RAIL_ID = 'unicorn-server'
    const API = '/unicorn-server/api'
    const SERVER_ID = 'unicorn-local'
    const SERVER_NAME = '独角兽本地服'

    /* ------------------------------------------------------------------ 请求 */

    async function api(pathname, options) {
      const response = await fetch(API + pathname, {
        ...options,
        headers: { 'content-type': 'application/json', ...(options && options.headers) },
      })
      const text = await response.text()
      let payload
      try {
        payload = text === '' ? {} : JSON.parse(text)
      } catch {
        throw new Error(`非 JSON 响应（HTTP ${response.status}）：${pathname}`)
      }
      if (!response.ok || payload.ok === false) throw new Error(payload.error ?? `HTTP ${response.status}（${pathname}）`)
      return payload
    }

    const post = (pathname, body) =>
      api(pathname, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })
    const put = (pathname, body) => api(pathname, { method: 'PUT', body: JSON.stringify(body) })

    /* ------------------------------------------------------------------ 格式化 */

    function formatUptime(ms) {
      if (!ms || ms <= 0) return '—'
      const total = Math.floor(ms / 1000)
      const day = Math.floor(total / 86400)
      const hour = Math.floor((total % 86400) / 3600)
      const minute = Math.floor((total % 3600) / 60)
      if (day > 0) return `${day} 天 ${hour} 小时`
      if (hour > 0) return `${hour} 小时 ${minute} 分`
      return `${minute} 分`
    }

    function formatSize(bytes) {
      if (!bytes || bytes <= 0) return '0 B'
      if (bytes < 1024) return `${bytes} B`
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
      return `${(bytes / 1024 / 1024).toFixed(1)} MB`
    }

    function formatTime(iso) {
      if (!iso) return '—'
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return '—'
      const pad = (n) => String(n).padStart(2, '0')
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    function levelOf(text) {
      const match = /\|(ERROR|WARN|INFO|DEBUG|TRACE)\|/u.exec(text)
      return match ? match[1] : ''
    }

    /* ------------------------------------------------------------------ 图标 */

    /** 图标：HFSY 生成的彩色独角兽，内联成 data URI，不依赖额外的资源路由 */
    const ICON_URI = 'data:image/png;base64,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'

    function UnicornGlyph(props) {
      const size = props?.size ?? 18
      return h('img', {
        src: ICON_URI,
        alt: '',
        'aria-hidden': true,
        draggable: false,
        className: 'us-glyph',
        style: { width: `${size}px`, height: `${size}px`, borderRadius: `${Math.round(size * 0.24)}px` },
      })
    }

    /* ------------------------------------------------------------------ 样式 */

    const CSS = `
.us-root{
  --us-accent:#0a84ff; --us-accent-press:#0070e0;
  --us-green:#34c759; --us-amber:#ff9f0a; --us-red:#ff3b30;
  --us-hair:var(--dsw-alias-border-l2,rgba(127,127,127,.16));
  --us-fill:var(--dsw-alias-bg-l1,rgba(127,127,127,.06));
  --us-fill-strong:var(--dsw-alias-bg-l2,rgba(127,127,127,.11));
  --us-text:var(--dsw-alias-label-primary,#15171a);
  --us-text-2:var(--dsw-alias-text-secondary,#8a8f98);
  --us-radius:14px; --us-ease:cubic-bezier(.32,.72,.24,1);
  display:flex; flex-direction:column; height:100%; min-height:0;
  background:var(--dsw-alias-bg-base,#fff); color:var(--us-text);
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable Text","Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif;
  font-size:13.5px; line-height:1.5; -webkit-font-smoothing:antialiased;
}
.us-root *{box-sizing:border-box}
.us-glyph{display:block; flex:none}

/* 顶部 */
.us-head{
  display:flex; align-items:center; gap:10px; padding:14px 16px 12px; flex:none;
  border-bottom:1px solid var(--us-hair);
  background:color-mix(in srgb, var(--dsw-alias-bg-base,#fff) 76%, transparent);
  backdrop-filter:saturate(180%) blur(20px);
}
.us-head-id{display:flex; flex-direction:column; gap:2px; min-width:0}
.us-head-name{font-size:14.5px; font-weight:600; letter-spacing:-.01em; display:flex; align-items:center; gap:7px}
.us-head-sub{font-size:11.5px; color:var(--us-text-2); font-variant-numeric:tabular-nums}
.us-dot{width:8px; height:8px; border-radius:50%; flex:none; background:#c7c7cc; transition:background .25s var(--us-ease), box-shadow .25s var(--us-ease)}
.us-dot.on{background:var(--us-green); box-shadow:0 0 0 3.5px rgba(52,199,89,.16)}
.us-dot.warn{background:var(--us-amber); box-shadow:0 0 0 3.5px rgba(255,159,10,.16)}
.us-dot.run{background:var(--us-accent); animation:us-pulse 1.6s var(--us-ease) infinite}
@keyframes us-pulse{0%,100%{box-shadow:0 0 0 2.5px rgba(10,132,255,.18)}50%{box-shadow:0 0 0 5px rgba(10,132,255,.06)}}

/* 按钮 */
.us-actions{display:flex; gap:8px; padding:12px 16px 4px; flex:none}
.us-btn{
  appearance:none; display:inline-flex; align-items:center; justify-content:center; gap:6px;
  height:32px; padding:0 14px; border-radius:9px; border:1px solid var(--us-hair);
  background:var(--us-fill); color:var(--us-text); font:inherit; font-size:12.5px; font-weight:500;
  cursor:pointer; white-space:nowrap; user-select:none;
  transition:background .18s var(--us-ease), transform .12s var(--us-ease), box-shadow .18s var(--us-ease), opacity .18s;
}
.us-btn:hover:not(:disabled){background:var(--us-fill-strong)}
.us-btn:active:not(:disabled){transform:scale(.97)}
.us-btn:disabled{opacity:.4; cursor:default}
.us-btn.primary{
  background:linear-gradient(180deg,#2b93ff,var(--us-accent)); border-color:transparent; color:#fff;
  box-shadow:0 1px 2px rgba(10,132,255,.32), inset 0 1px 0 rgba(255,255,255,.22);
}
.us-btn.primary:hover:not(:disabled){background:linear-gradient(180deg,#3d9dff,var(--us-accent-press))}
.us-btn.quiet{background:transparent; border-color:transparent; color:var(--us-text-2)}
.us-btn.quiet:hover:not(:disabled){background:var(--us-fill); color:var(--us-text)}
.us-btn.danger{background:transparent; border-color:transparent; color:var(--us-red)}
.us-btn.danger:hover:not(:disabled){background:rgba(255,59,48,.1)}
.us-btn.sm{height:26px; padding:0 10px; font-size:12px; border-radius:8px}

/* 状态卡 */
.us-hero{margin:10px 16px 0; padding:14px; border-radius:var(--us-radius); border:1px solid var(--us-hair); background:var(--us-fill); flex:none; animation:us-in .32s var(--us-ease) both}
.us-hero-top{display:flex; align-items:flex-start; gap:10px}
.us-hero-status{font-size:16px; font-weight:600; letter-spacing:-.015em; display:flex; align-items:center; gap:8px}
.us-hero-line{font-size:12px; color:var(--us-text-2); margin-top:3px; font-variant-numeric:tabular-nums}
.us-ports{display:flex; flex-wrap:wrap; gap:6px; margin-top:12px}
.us-port{display:inline-flex; align-items:center; gap:6px; height:24px; padding:0 9px; border-radius:999px; background:var(--dsw-alias-bg-base,#fff); border:1px solid var(--us-hair); font-size:11.5px; color:var(--us-text-2); font-variant-numeric:tabular-nums}
.us-port.on{color:var(--us-text); border-color:rgba(52,199,89,.32)}
.us-port-dot{width:5px; height:5px; border-radius:50%; background:#c7c7cc}
.us-port.on .us-port-dot{background:var(--us-green)}
.us-hint{display:flex; align-items:center; gap:7px; margin-top:11px; font-size:12px; line-height:1.5; color:#c08a1e}
.us-hint .us-dot{margin-top:5px}
.us-disclose{appearance:none; display:inline-flex; align-items:center; gap:5px; margin-top:11px; padding:0; border:0; background:transparent; color:var(--us-text-2); font:inherit; font-size:12px; cursor:pointer}
.us-disclose:hover{color:var(--us-text)}
.us-chev{transition:transform .24s var(--us-ease)}
.us-chev.open{transform:rotate(90deg)}
.us-detail{display:grid; grid-template-rows:0fr; transition:grid-template-rows .28s var(--us-ease); overflow:hidden}
.us-detail.open{grid-template-rows:1fr}
.us-detail > div{min-height:0; overflow:hidden}
.us-detail-inner{display:flex; flex-direction:column; gap:6px; padding-top:10px; margin-top:10px; border-top:1px solid var(--us-hair); font-size:12px; color:var(--us-text-2)}
.us-row{display:flex; gap:10px; justify-content:space-between}
.us-row b{font-weight:500; color:var(--us-text); font-variant-numeric:tabular-nums}

/* 任务条 */
.us-job{margin:10px 16px 0; padding:11px 13px; border-radius:12px; border:1px solid rgba(10,132,255,.24); background:rgba(10,132,255,.06); flex:none; animation:us-in .3s var(--us-ease) both}
.us-job-head{display:flex; align-items:center; gap:8px; font-size:12.5px; font-weight:500}
.us-job-log{margin-top:7px; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:11px; line-height:1.65; color:var(--us-text-2); white-space:pre-wrap; word-break:break-all}
.us-job.failed{border-color:rgba(255,59,48,.28); background:rgba(255,59,48,.06)}

/* 分段控件 */
.us-seg{display:inline-flex; padding:2px; gap:2px; border-radius:9px; background:var(--us-fill); border:1px solid var(--us-hair)}
.us-seg-btn{appearance:none; height:26px; padding:0 12px; border:0; border-radius:7px; background:transparent; color:var(--us-text-2); font:inherit; font-size:12px; font-weight:500; cursor:pointer; transition:background .2s var(--us-ease), color .2s var(--us-ease), box-shadow .2s var(--us-ease)}
.us-seg-btn.on{background:var(--dsw-alias-bg-base,#fff); color:var(--us-text); box-shadow:0 1px 2px rgba(0,0,0,.09)}

/* 主体 */
.us-body{flex:1; min-height:0; display:flex; flex-direction:column; padding-top:12px}
.us-pane{flex:1; min-height:0; display:flex; flex-direction:column; animation:us-in .3s var(--us-ease) both}
.us-toolbar{display:flex; align-items:center; gap:8px; padding:0 16px 10px; flex-wrap:wrap; flex:none}
.us-search{
  flex:1; min-width:120px; height:30px; padding:0 11px; border-radius:9px; border:1px solid var(--us-hair);
  background:var(--us-fill); color:inherit; font:inherit; font-size:12.5px; outline:none;
  transition:border-color .2s var(--us-ease), background .2s var(--us-ease), box-shadow .2s var(--us-ease);
}
.us-search::placeholder{color:var(--us-text-2)}
.us-search:focus{border-color:rgba(10,132,255,.5); background:var(--dsw-alias-bg-base,#fff); box-shadow:0 0 0 3px rgba(10,132,255,.12)}
.us-select{
  height:30px; padding:0 8px; border-radius:9px; border:1px solid var(--us-hair); background:var(--us-fill);
  color:inherit; font:inherit; font-size:12px; outline:none; max-width:130px;
  transition:border-color .2s var(--us-ease), box-shadow .2s var(--us-ease);
}
.us-select:focus{border-color:rgba(10,132,255,.5); box-shadow:0 0 0 3px rgba(10,132,255,.12)}
.us-select.mini{height:24px; font-size:11.5px; padding:0 4px; border-color:transparent; background:transparent; color:var(--us-text-2)}
.us-icon-btn{
  appearance:none; display:inline-flex; align-items:center; justify-content:center; flex:none;
  width:30px; height:30px; border-radius:9px; border:1px solid var(--us-hair); background:var(--us-fill);
  color:var(--us-text-2); cursor:pointer; transition:background .18s var(--us-ease), color .18s var(--us-ease), transform .12s var(--us-ease);
}
.us-icon-btn:hover:not(:disabled){background:var(--us-fill-strong); color:var(--us-text)}
.us-icon-btn:active:not(:disabled){transform:scale(.94)}
.us-icon-btn:disabled{opacity:.45; cursor:default}
.us-icon-btn.busy svg{animation:us-spin 1s linear infinite}
@keyframes us-spin{to{transform:rotate(360deg)}}

/* 开关 */
.us-switch{display:inline-flex; align-items:center; gap:7px; font-size:12px; color:var(--us-text-2); cursor:pointer; user-select:none}
.us-switch input{position:absolute; opacity:0; width:0; height:0}
.us-switch-track{width:34px; height:20px; border-radius:999px; background:#d1d1d6; position:relative; transition:background .24s var(--us-ease); flex:none}
.us-switch-track::after{content:''; position:absolute; top:2px; left:2px; width:16px; height:16px; border-radius:50%; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.22); transition:transform .24s var(--us-ease)}
.us-switch input:checked + .us-switch-track{background:var(--us-green)}
.us-switch input:checked + .us-switch-track::after{transform:translateX(14px)}

/* 日志 */
.us-logs{
  flex:1; min-height:0; overflow:auto; padding:2px 8px 10px;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:11.5px; line-height:1.75;
  overscroll-behavior:contain; scrollbar-width:thin;
}
.us-logs::-webkit-scrollbar{width:8px}
.us-logs::-webkit-scrollbar-thumb{background:rgba(127,127,127,.28); border-radius:8px}
.us-line{display:flex; gap:10px; padding:1px 8px; border-radius:6px; white-space:pre-wrap; word-break:break-all; cursor:text; transition:background .12s linear}
.us-line:hover{background:var(--us-fill)}
.us-line.sel{background:rgba(10,132,255,.13)}
.us-line-no{flex:none; min-width:42px; text-align:right; color:var(--us-text-2); opacity:.7; user-select:none; font-variant-numeric:tabular-nums}
.us-line-text{flex:1}
.us-line.error .us-line-text{color:#d24b3f}
.us-line.warn .us-line-text{color:#c68f1f}
.us-empty{padding:36px 16px; text-align:center; color:var(--us-text-2); font-size:12.5px}
.us-empty-glyph{opacity:.35; margin:0 auto 10px}

/* 底栏 */
.us-foot{display:flex; align-items:center; gap:8px; padding:9px 16px 12px; border-top:1px solid var(--us-hair); flex:none; font-size:11.5px; color:var(--us-text-2)}
.us-foot-actions{margin-left:auto; display:flex; gap:6px}

/* 配置 */
.us-config{flex:1; min-height:0; display:flex; flex-direction:column; gap:10px; padding:0 16px 12px}
.us-config-bar{display:flex; align-items:center; gap:8px; flex:none}
.us-textarea{
  flex:1; min-height:0; width:100%; padding:11px 12px; border-radius:12px; border:1px solid var(--us-hair);
  background:var(--us-fill); color:inherit; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:12px; line-height:1.7; resize:none; outline:none;
  transition:border-color .2s var(--us-ease), box-shadow .2s var(--us-ease);
}
.us-textarea:focus{border-color:rgba(10,132,255,.5); box-shadow:0 0 0 3px rgba(10,132,255,.12)}
.us-note{font-size:11.5px; color:var(--us-text-2)}
.us-note.warn{color:#c08a1e}

/* 浮层提示 */
.us-toast{
  position:absolute; left:50%; bottom:18px; transform:translateX(-50%);
  padding:9px 14px; border-radius:10px; background:rgba(28,28,30,.92); color:#fff; font-size:12.5px;
  box-shadow:0 6px 24px rgba(0,0,0,.22); backdrop-filter:blur(12px); white-space:nowrap; pointer-events:none;
  z-index:20; animation:us-toast .28s var(--us-ease) both;
}
@keyframes us-toast{from{opacity:0; transform:translate(-50%,10px)} to{opacity:1; transform:translate(-50%,0)}}
.us-rel{position:relative; display:flex; flex-direction:column; height:100%; min-height:0}

/* 左侧栏 & 主区域页 */
.us-rail{display:flex; align-items:center; justify-content:center; width:100%; height:34px; border:0; border-radius:9px; background:transparent; cursor:pointer; transition:background .2s var(--us-ease), transform .12s var(--us-ease)}
.us-rail:hover{background:var(--us-fill-strong)}
.us-rail:active{transform:scale(.94)}
.us-page{display:flex; align-items:center; justify-content:center; height:100%; padding:40px 24px; animation:us-in .32s var(--us-ease) both}
.us-page-card{display:flex; flex-direction:column; align-items:center; gap:12px; max-width:340px; padding:30px 28px; border-radius:18px; border:1px solid var(--us-hair); background:var(--us-fill); text-align:center}
.us-page-title{font-size:16px; font-weight:600; letter-spacing:-.015em}
.us-page-text{font-size:13px; color:var(--us-text-2)}
.us-page-hint{font-size:11.5px; line-height:1.7; color:var(--us-text-2); max-width:260px}
.us-page-full{display:flex; flex-direction:column; height:100%; min-height:0}
.us-page-warn{padding:9px 16px; font-size:12px; color:#c08a1e; background:rgba(255,159,10,.1); border-bottom:1px solid rgba(255,159,10,.3); flex:none}

/* 对话 chip */
.us-chip-ref{display:inline-flex; align-items:center; gap:5px; padding:1px 8px 1px 6px; border-radius:999px; background:rgba(10,132,255,.12); color:inherit; cursor:pointer; font-size:.95em}

@keyframes us-in{from{opacity:0; transform:translateY(5px)} to{opacity:1; transform:none}}
@media (prefers-reduced-motion: reduce){
  .us-root *{animation:none !important; transition:none !important}
}
`.trim()

    /* ------------------------------------------------------------------ 基础件 */

    function Segmented({ value, options, onChange, ariaLabel }) {
      return h(
        'div',
        { className: 'us-seg', role: 'tablist', 'aria-label': ariaLabel },
        options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              role: 'tab',
              'aria-selected': value === option.value,
              className: `us-seg-btn${value === option.value ? ' on' : ''}`,
              onClick: () => onChange(option.value),
            },
            option.label,
          ),
        ),
      )
    }

    function Switch({ checked, onChange, label }) {
      return h(
        'label',
        { className: 'us-switch' },
        h('input', { type: 'checkbox', checked, onChange: (event) => onChange(event.target.checked) }),
        h('span', { className: 'us-switch-track' }),
        h('span', null, label),
      )
    }

    function Chevron({ open }) {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 12, height: 12, className: `us-chev${open ? ' open' : ''}`, 'aria-hidden': true },
        h('path', { d: 'M6 3.5 10.5 8 6 12.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    /* ------------------------------------------------------------------ 状态卡 */

    function StatusCard({ status, onSync, syncDisabled }) {
      const [open, setOpen] = useState(false)
      if (!status) {
        return h('section', { className: 'us-hero' }, h('div', { className: 'us-hero-line' }, '正在读取状态…'))
      }

      const running = status.running === true
      const warn = status.needsBuild || status.deploySynced === false
      const dotClass = running ? 'us-dot on' : 'us-dot'

      return h(
        'section',
        { className: 'us-hero' },
        h(
          'div',
          { className: 'us-hero-top' },
          h(
            'div',
            { style: { minWidth: 0, flex: 1 } },
            h('div', { className: 'us-hero-status' }, h('span', { className: dotClass }), running ? '运行中' : '已停止'),
            h(
              'div',
              { className: 'us-hero-line' },
              running ? `已运行 ${formatUptime(status.uptimeMs)}` : '进程未启动',
            ),
          ),
        ),
        h(
          'div',
          { className: 'us-ports' },
          status.ports.map((item) =>
            h(
              'span',
              { key: item.port, className: `us-port${item.listening ? ' on' : ''}` },
              h('span', { className: 'us-port-dot' }),
              item.port,
            ),
          ),
        ),
        warn
          ? h(
              'div',
              { className: 'us-hint' },
              h('span', { className: 'us-dot warn' }),
              h(
                'span',
                { style: { flex: 1 } },
                status.needsBuild
                  ? `源码比 jar 新，建议先编译${status.newestSource?.file ? `（${String(status.newestSource.file).split(/[\\/]/u).pop()}）` : ''}`
                  : '部署目录的 jar 与编译产物不一致',
              ),
              status.deploySynced === false && onSync
                ? h('button', { className: 'us-btn sm', disabled: syncDisabled, onClick: onSync }, '同步 jar')
                : null,
            )
          : null,
        h(
          'button',
          { className: 'us-disclose', onClick: () => setOpen((value) => !value), 'aria-expanded': open },
          h(Chevron, { open }),
          open ? '收起详情' : '详情',
        ),
        h(
          'div',
          { className: `us-detail${open ? ' open' : ''}` },
          h(
            'div',
            null,
            h(
              'div',
              { className: 'us-detail-inner' },
              h('div', { className: 'us-row' }, h('span', null, 'jar 修改时间'), h('b', null, formatTime(status.jar.mtime))),
              h('div', { className: 'us-row' }, h('span', null, 'jar 体积'), h('b', null, formatSize(status.jar.size))),
              h(
                'div',
                { className: 'us-row' },
                h('span', null, '部署同步'),
                h('b', null, status.deploySynced === null ? '未编译' : status.deploySynced ? '一致' : '不一致'),
              ),
              h('div', { className: 'us-row' }, h('span', null, '日志文件'), h('b', null, formatSize(status.log.size))),
              status.newestSource?.file
                ? h('div', { className: 'us-row' }, h('span', null, '最新源码'), h('b', { style: { fontWeight: 400 } }, status.newestSource.file))
                : null,
            ),
          ),
        ),
      )
    }

    function JobBar({ job }) {
      if (!job) return null
      const output = Array.isArray(job.output) ? job.output.slice(-4) : []
      const label = job.phase === 'running' ? '进行中' : job.phase === 'done' ? '已完成' : '失败'
      return h(
        'section',
        { className: `us-job${job.phase === 'failed' ? ' failed' : ''}` },
        h(
          'div',
          { className: 'us-job-head' },
          h('span', { className: `us-dot${job.phase === 'running' ? ' run' : job.phase === 'failed' ? '' : ' on'}` }),
          h('span', null, `${job.kind} · ${label}`),
        ),
        output.length > 0 ? h('div', { className: 'us-job-log' }, output.join('\n')) : null,
      )
    }

    /* ------------------------------------------------------------------ 日志 */

    function LogPanel({ toast }) {
      const [logs, setLogs] = useState({ lines: [], totalLines: 0, file: '' })
      const [files, setFiles] = useState([])
      const [file, setFile] = useState('')
      const [level, setLevel] = useState('')
      const [keyword, setKeyword] = useState('')
      const [linesCount, setLinesCount] = useState(300)
      const [auto, setAuto] = useState(true)
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      const [selected, setSelected] = useState(() => new Set())
      const scrollRef = useRef(null)
      const stickRef = useRef(true)

      const load = useCallback(
        async (quiet) => {
          if (!quiet) setLoading(true)
          try {
            const query = new URLSearchParams({ file: file || 'gameserver.log', lines: String(linesCount) })
            if (level) query.set('level', level)
            if (keyword.trim()) query.set('q', keyword.trim())
            const payload = await api(`/logs?${query.toString()}`)
            setLogs({ lines: payload.lines ?? [], totalLines: payload.totalLines ?? 0, file: payload.file ?? '' })
            setError('')
          } catch (err) {
            setError(String(err && err.message ? err.message : err))
          } finally {
            if (!quiet) setLoading(false)
          }
        },
        [file, level, keyword, linesCount],
      )

      useEffect(() => {
        let alive = true
        api('/state')
          .then((payload) => {
            if (!alive) return
            const list = payload.logs ?? []
            setFiles(list)
            setFile((current) => current || (list[0] ? list[0].name : ''))
          })
          .catch(() => undefined)
        return () => {
          alive = false
        }
      }, [])

      useEffect(() => {
        void load(false)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [file, level, linesCount])

      useEffect(() => {
        if (!auto) return undefined
        const timer = setInterval(() => void load(true), 2500)
        return () => clearInterval(timer)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [auto, file, level, keyword, linesCount])

      useEffect(() => {
        const box = scrollRef.current
        if (!box || !stickRef.current) return
        box.scrollTop = box.scrollHeight
      }, [logs])

      const toggleLine = (no) => {
        setSelected((prev) => {
          const next = new Set(prev)
          if (next.has(no)) next.delete(no)
          else next.add(no)
          return next
        })
      }

      const selectedText = () => logs.lines.filter((line) => selected.has(line.no)).map((line) => line.text).join('\n')

      const copy = async (text, message) => {
        if (!text) {
          toast('没有可复制的内容')
          return
        }
        let ok = false
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text)
            ok = true
          }
        } catch {
          ok = false
        }
        if (!ok) {
          try {
            const area = document.createElement('textarea')
            area.value = text
            area.style.position = 'fixed'
            area.style.opacity = '0'
            document.body.append(area)
            area.select()
            ok = document.execCommand('copy')
            area.remove()
          } catch {
            ok = false
          }
        }
        toast(ok ? message : '复制失败，请手动选中复制')
      }

      /** 报错贴进对话：复制到剪贴板并提示粘贴（输入框草稿由用户掌控，插件不篡改） */
      const pasteIntoChat = async () => {
        const picked = selectedText()
        const errors = logs.lines.filter((line) => levelOf(line.text) === 'ERROR').map((line) => line.text)
        const body = picked || errors.slice(-40).join('\n')
        if (!body) {
          toast('没有选中行，也没有 ERROR 行')
          return
        }
        await copy(`以下是独角兽本地服的报错日志（${logs.file}）：\n${body}\n`, '已复制到剪贴板，去输入框 Ctrl+V 贴进对话')
      }

      const lineClass = (text) => {
        const value = levelOf(text)
        if (value === 'ERROR') return 'us-line error'
        if (value === 'WARN') return 'us-line warn'
        return 'us-line'
      }

      return h(
        'div',
        { className: 'us-pane' },
        h(
          'div',
          { className: 'us-toolbar' },
          h('input', {
            className: 'us-search',
            placeholder: '搜索关键字，回车',
            value: keyword,
            onChange: (event) => setKeyword(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') void load(false)
            },
          }),
          h(
            'button',
            {
              className: `us-icon-btn${loading ? ' busy' : ''}`,
              title: '刷新',
              'aria-label': '刷新',
              disabled: loading,
              onClick: () => void load(false),
            },
            h(
              'svg',
              { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true },
              h('path', {
                d: 'M13 8a5 5 0 1 1-1.6-3.7M13 3.2V7h-3.8',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.6,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
              }),
            ),
          ),
        ),
        h(
          'div',
          { className: 'us-toolbar' },
          h(
            'select',
            {
              className: 'us-select',
              value: file,
              onChange: (event) => setFile(event.target.value),
              title: '日志文件',
              style: { flex: 1, maxWidth: 'none', minWidth: 0 },
            },
            (files.length > 0 ? files : [{ name: 'gameserver.log' }]).map((item) =>
              h('option', { key: item.name, value: item.name }, item.name),
            ),
          ),
          h(Segmented, {
            value: level,
            ariaLabel: '日志级别',
            onChange: setLevel,
            options: [
              { value: '', label: '全部' },
              { value: 'ERROR', label: '错误' },
              { value: 'WARN', label: '警告' },
            ],
          }),
          h(Switch, { checked: auto, onChange: setAuto, label: '自动' }),
        ),
        h(
          'div',
          {
            className: 'us-logs',
            ref: scrollRef,
            onScroll: (event) => {
              const box = event.currentTarget
              stickRef.current = box.scrollTop + box.clientHeight >= box.scrollHeight - 24
            },
          },
          error
            ? h('div', { className: 'us-empty' }, error)
            : logs.lines.length === 0
              ? h(
                  'div',
                  { className: 'us-empty' },
                  h('div', { className: 'us-empty-glyph' }, h(UnicornGlyph, { size: 34 })),
                  loading ? '读取中…' : '没有匹配的日志行',
                )
              : null,
          logs.lines.map((line) =>
            h(
              'div',
              {
                key: line.no,
                className: `${lineClass(line.text)}${selected.has(line.no) ? ' sel' : ''}`,
                onClick: () => toggleLine(line.no),
              },
              h('span', { className: 'us-line-no' }, line.no),
              h('span', { className: 'us-line-text' }, line.text),
            ),
          ),
        ),
        h(
          'div',
          { className: 'us-foot' },
          h(
            'select',
            {
              className: 'us-select mini',
              value: String(linesCount),
              onChange: (event) => setLinesCount(Number(event.target.value)),
              title: '取多少行',
            },
            [300, 1000, 3000].map((value) => h('option', { key: value, value: String(value) }, `${value} 行`)),
          ),
          h('span', null, `${logs.file || '—'} · 共 ${logs.totalLines} 行${selected.size > 0 ? ` · 已选 ${selected.size}` : ''}`),
          h(
            'div',
            { className: 'us-foot-actions' },
            h('button', { className: 'us-btn sm quiet', onClick: () => void copy(selectedText(), `已复制 ${selected.size} 行`) }, '复制'),
            h('button', { className: 'us-btn sm primary', onClick: () => void pasteIntoChat() }, '贴进对话'),
          ),
        ),
      )
    }

    /* ------------------------------------------------------------------ 配置 */

    function ConfigPanel({ toast }) {
      const [files, setFiles] = useState([])
      const [current, setCurrent] = useState('')
      const [content, setContent] = useState('')
      const [dirty, setDirty] = useState(false)
      const [status, setStatus] = useState('')
      const [saving, setSaving] = useState(false)

      useEffect(() => {
        let alive = true
        api('/files')
          .then((payload) => {
            if (!alive) return
            const list = payload.files ?? []
            setFiles(list)
            const first = list.find((item) => item.exists) ?? list[0]
            if (first) setCurrent(first.path)
          })
          .catch((error) => setStatus(String(error?.message ?? error)))
        return () => {
          alive = false
        }
      }, [])

      const reload = useCallback(
        (target) => {
          if (!target) return
          api(`/file?path=${encodeURIComponent(target)}`)
            .then((payload) => {
              setContent(payload.content ?? '')
              setDirty(false)
              setStatus('')
            })
            .catch((error) => setStatus(String(error?.message ?? error)))
        },
        [],
      )

      useEffect(() => {
        reload(current)
      }, [current, reload])

      const save = async () => {
        if (!current) return
        setSaving(true)
        try {
          await put('/file', { path: current, content })
          setDirty(false)
          setStatus('已保存，旧内容已备份')
          toast('已保存，重启后生效')
        } catch (error) {
          setStatus(String(error?.message ?? error))
        } finally {
          setSaving(false)
        }
      }

      return h(
        'div',
        { className: 'us-pane' },
        h(
          'div',
          { className: 'us-config' },
          h(
            'div',
            { className: 'us-config-bar' },
            h(
              'select',
              { className: 'us-select', value: current, onChange: (event) => setCurrent(event.target.value), style: { flex: 1, maxWidth: 'none' } },
              files.map((item) => h('option', { key: item.path, value: item.path }, `${item.path}${item.exists ? '' : '（不存在）'}`)),
            ),
            h('button', { className: 'us-btn sm quiet', onClick: () => reload(current), disabled: !current }, '重新载入'),
            h('button', { className: 'us-btn sm primary', onClick: () => void save(), disabled: saving || !dirty }, saving ? '保存中' : '保存'),
          ),
          h('textarea', {
            className: 'us-textarea',
            value: content,
            spellCheck: false,
            onChange: (event) => {
              setContent(event.target.value)
              setDirty(true)
            },
          }),
          h(
            'div',
            { className: `us-note${dirty ? ' warn' : ''}` },
            status || (dirty ? '有未保存的修改' : '白名单：启动脚本 + deploy/game/conf 下的配置'),
          ),
        ),
      )
    }

    /* ------------------------------------------------------------------ 主面板 */

    function UnicornPanel() {
      const [state, setState] = useState(null)
      const [job, setJob] = useState(null)
      const [busy, setBusy] = useState('')
      const [tab, setTab] = useState('logs')
      const [toastText, setToastText] = useState('')
      const toastTimer = useRef(0)

      const toast = useCallback((text) => {
        setToastText(text)
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToastText(''), 2600)
      }, [])

      const refresh = useCallback(async () => {
        try {
          const payload = await api('/state')
          setState(payload.status)
          setJob(payload.status?.job ?? null)
        } catch {
          /* 单次失败不清空面板 */
        }
      }, [])

      useEffect(() => {
        void refresh()
        const timer = setInterval(() => void refresh(), 4000)
        return () => {
          clearInterval(timer)
          if (toastTimer.current) clearTimeout(toastTimer.current)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])

      useEffect(() => {
        if (!job || job.phase !== 'running') return undefined
        const timer = setInterval(() => void refresh(), 1500)
        return () => clearInterval(timer)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [job])

      const control = async (kind, label) => {
        setBusy(kind)
        try {
          const payload = await post(`/${kind}`)
          if (payload.job) setJob(payload.job)
          toast(`${label}已开始`)
          await refresh()
        } catch (error) {
          toast(`${label}失败：${String(error?.message ?? error)}`)
        } finally {
          setBusy('')
        }
      }

      const running = state?.running === true
      const disabled = busy !== ''
      const jobRunning = job?.phase === 'running'

      return h(
        'div',
        { className: 'us-rel us-root' },
        h(
          'header',
          { className: 'us-head' },
          h(UnicornGlyph, { size: 26 }),
          h(
            'div',
            { className: 'us-head-id' },
            h('div', { className: 'us-head-name' }, SERVER_NAME),
            h(
              'div',
              { className: 'us-head-sub' },
              state ? (running ? `PID ${state.pid} · jar ${formatTime(state.jar.mtime)}` : `jar ${formatTime(state.jar.mtime)}`) : '正在读取…',
            ),
          ),
        ),
        h(
          'div',
          { className: 'us-actions' },
          h(
            'button',
            { className: 'us-btn primary', disabled: disabled || jobRunning, onClick: () => void control('build-restart', '编译并重启') },
            busy === 'build-restart' || jobRunning ? '执行中…' : '编译并重启',
          ),
          h('button', { className: 'us-btn', disabled: disabled || jobRunning, onClick: () => void control('build', '编译') }, busy === 'build' ? '编译中…' : '编译'),
          h('button', { className: 'us-btn', disabled: disabled || jobRunning, onClick: () => void control('restart', '重启') }, busy === 'restart' ? '重启中…' : '重启'),
          h(
            'button',
            { className: 'us-btn danger', disabled: disabled || !running, onClick: () => void control('stop', '停止'), style: { marginLeft: 'auto' } },
            '停止',
          ),
        ),
        h(StatusCard, { status: state, onSync: () => void control('sync-jar', '同步 jar'), syncDisabled: disabled }),
        h(JobBar, { job }),
        h(
          'div',
          { className: 'us-actions', style: { paddingTop: 14 } },
          h(Segmented, {
            value: tab,
            ariaLabel: '面板页签',
            onChange: setTab,
            options: [
              { value: 'logs', label: '日志' },
              { value: 'config', label: '配置' },
            ],
          }),
        ),
        h('div', { className: 'us-body' }, tab === 'logs' ? h(LogPanel, { toast, key: 'logs' }) : h(ConfigPanel, { toast, key: 'config' })),
        toastText ? h('div', { className: 'us-toast' }, toastText) : null,
      )
    }

    /* ------------------------------------------------------------------ @ 选服 */

    let rootCtx = null

    /**
     * 打开右侧 Sidebar 的「独角兽本地服」tab。
     * 返回 { ok, error }，让调用方（左侧栏页面）知道要不要退回到内嵌显示。
     */
    function openPanel() {
      try {
        const right = rootCtx && typeof rootCtx.get === 'function' ? rootCtx.get('sidebarRight') : rootCtx?.sidebarRight
        if (!right) return { ok: false, error: '没有 sidebarRight 服务' }
        if (typeof right.openTab !== 'function') return { ok: false, error: 'sidebarRight.openTab 不是函数' }
        right.openTab(KIND)
        return { ok: true, error: '' }
      } catch (error) {
        return { ok: false, error: String(error && error.message ? error.message : error) }
      }
    }

    function ServerChip({ node, raw }) {
      const data = node?.data ?? {}
      const label = data.label || data.ref || raw || SERVER_NAME
      return h(
        'span',
        { className: 'us-chip-ref', title: SERVER_NAME, onClick: () => openPanel() },
        h(UnicornGlyph, { size: 14 }),
        h('span', null, String(label).replace(/^@/u, '')),
      )
    }

    function buildServerSource() {
      return {
        trigger: '@',
        name: 'unicorn',
        showGroupTitle: false,
        candidates(session, { query, quoted } = {}) {
          if (quoted === true) return []
          const needle = String(query ?? '').trim().toLowerCase()
          const row = {
            name: SERVER_NAME,
            description: '本地游戏服 · 状态 / 日志 / 重启',
            section: '本地服',
            value: JSON.stringify({ kind: 'unicorn-server', id: SERVER_ID }),
            keywords: `${SERVER_NAME} unicorn 独角兽 本地服 服务器`,
          }
          if (needle !== '' && !row.keywords.toLowerCase().includes(needle)) return []
          return [row]
        },
        onPick({ candidate } = {}) {
          let value
          try {
            value = JSON.parse(candidate?.value ?? '')
          } catch {
            value = undefined
          }
          if (!value || value.kind !== 'unicorn-server') return undefined
          return {
            insert: {
              source: 'unicorn',
              ref: `@${value.id}`,
              label: SERVER_NAME,
              appearance: 'unicorn-server',
              clipboardText: `@${SERVER_NAME}`,
            },
          }
        },
        codec: {
          clipboardText: (ref) => String(ref ?? ''),
          serialize: () => Promise.resolve(`<unicorn-server id="${SERVER_ID}" name="${SERVER_NAME}"/>`),
        },
      }
    }

    /* ------------------------------------------------------------------ 入口 */

    /** 左侧栏图标：面板列表里的那一个（点击由宿主选中同名 main 页签） */
    function SidebarEntry() {
      return h(
        'button',
        { className: 'us-rail', title: SERVER_NAME, 'aria-label': SERVER_NAME },
        h(UnicornGlyph, { size: 18 }),
      )
    }

    /**
     * 左侧栏点击后落到这里（main 页签正文）。
     * 真正要看的界面在右侧 Sidebar，所以挂载时先把右侧 tab 顶开；
     * 顶不开就把面板直接铺在主区域，点了总有反应。
     */
    function RailPage() {
      const [opened, setOpened] = useState(null)
      const [message, setMessage] = useState('')

      const attempt = useCallback(() => {
        const result = openPanel()
        setOpened(result.ok)
        setMessage(result.ok ? '' : result.error)
      }, [])

      useEffect(() => {
        attempt()
      }, [attempt])

      if (opened === true) {
        return h(
          'div',
          { className: 'us-root us-page' },
          h(
            'div',
            { className: 'us-page-card' },
            h(UnicornGlyph, { size: 52 }),
            h('div', { className: 'us-page-title' }, SERVER_NAME),
            h('div', { className: 'us-page-text' }, '面板已在右侧栏打开'),
            h('button', { className: 'us-btn primary', onClick: attempt }, '再打开一次'),
            h('div', { className: 'us-page-hint' }, '右侧没出现就点上面的按钮重试；也可以在输入框用 @ 本地服 直接让模型操作。'),
          ),
        )
      }

      return h(
        'div',
        { className: 'us-page-full' },
        message ? h('div', { className: 'us-page-warn' }, `右侧面板没能打开：${message}（已改为主区域显示）`) : null,
        h(UnicornPanel),
      )
    }

    /**
     * 回执：宿主据此判断浏览器侧到底有没有加载本插件。
     * 没有回执 = 客户端模块没进 boot 清单或 import 失败；有回执带 error = apply 里抛了。
     */
    function beacon(payload) {
      try {
        void fetch(`${API}/hello`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ version: '0.1.0', ...payload }),
        }).catch(() => undefined)
      } catch {
        /* 回执失败不影响插件 */
      }
    }

    function apply(ctx) {
      rootCtx = ctx
      const registered = []
      let failure = ''

      const step = (label, run) => {
        try {
          run()
          registered.push(label)
        } catch (error) {
          failure = `${label}: ${String(error && error.message ? error.message : error)}`
        }
      }

      step('styles', () => {
        ctx.effect(() => {
          if (document.querySelector(`style[data-plugin="${PLUGIN_ID}"]`)) return undefined
          const style = document.createElement('style')
          style.dataset.plugin = PLUGIN_ID
          style.textContent = CSS
          document.head.append(style)
          return () => {
            style.remove()
          }
        }, 'dsh-unicorn-server: styles')
      })

      // 右侧 Sidebar 的 tab 类型 + 正文
      step('tab-kind', () => {
        if (typeof ctx.inject !== 'function') throw new Error('ctx.inject 不可用')
        ctx.inject(['sidebarRightTabs'], (tabCtx) => {
          const tabs = typeof tabCtx.get === 'function' ? tabCtx.get('sidebarRightTabs') : tabCtx.sidebarRightTabs
          if (!tabs || typeof tabs.register !== 'function') return
          tabCtx.effect(
            () => tabs.register({ id: TAB_ID, kind: KIND, title: () => SERVER_NAME }),
            'dsh-unicorn-server: tab kind',
          )
        })
      })

      step('pane-body', () => {
        ctx.slots.inject('sidebar.right.pane.tab', () =>
          ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, UnicornPanel),
        )
      })

      // 左侧栏入口：图标列在面板列表里，点击后由宿主选中同名 main 页签
      step('sidebar-rail', () => {
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: RAIL_ID, order: 26, label: SERVER_NAME }, SidebarEntry),
        )
      })

      // 左侧栏点击后落到这里：先把右侧面板顶开，顶不开就把面板铺在这里
      step('main-page', () => {
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: RAIL_ID }, RailPage))
      })

      // 对话里的 @ 本地服
      step('at-source', () => {
        if (typeof ctx.inject !== 'function') throw new Error('ctx.inject 不可用')
        ctx.inject(['inputTriggers'], (triggerCtx) => {
          const service = typeof triggerCtx.get === 'function' ? triggerCtx.get('inputTriggers') : triggerCtx.inputTriggers
          if (!service || typeof service.registerSource !== 'function') return
          triggerCtx.effect(() => service.registerSource(buildServerSource()), 'dsh-unicorn-server: @ source')
        })
      })

      step('chip', () => {
        ctx.slots.inject('conversation.user.text.node', () =>
          ctx.slots.register({ name: 'conversation.user.text.node', key: 'unicorn-server', priority: 100 }, ServerChip),
        )
      })

      beacon({ slots: registered, error: failure })
    }

    return {
      name: 'unicorn-server',
      inject: ['slots'],
      apply,
      __components: { UnicornPanel, LogPanel, ConfigPanel, StatusCard, JobBar, SidebarEntry, RailPage, ServerChip },
    }
  },
})