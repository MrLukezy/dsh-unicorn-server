/**
 * dsh-unicorn-server —— 独角兽（unicorn）本地游戏服可视化管理插件的宿主部分。
 *
 * 职责：
 *  - 进程控制：启动 / 停止 / 重启（Windows 下 java.exe + deploy 目录）
 *  - 编译：调用 mvn 全量编译，并在编译后校验 deploy/lib 里的 jar 是否真的是新产物
 *    （踩过坑：系统时钟回退时 antrun 的 copy 会按时间戳跳过，编了但没生效）
 *  - 日志：读尾、按级别/关键字过滤、列出日志文件
 *  - 文件：白名单内的配置/启动脚本读取与保存（保存前自动备份）
 *  - HTTP：给右侧面板用的一组接口，前缀 /unicorn-server/api
 *  - 工具：注册 unicorn_server，模型可以直接查状态、看日志、重启
 *
 * 所有可变路径都放在 Config 里，改 cordis.patch.yml 即可适配别的机器。
 */

import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/* --------------------------------------------------------------- 默认配置 */

const DEFAULTS = {
  enabled: true,
  /** 关掉后只允许查看（状态/日志/读文件），所有会改变服务器的动作直接拒绝 */
  allowControl: true,
  projectRoot: 'C:\\Lukezy\\ForkProject\\gameserver',
  deployDir: 'C:\\Lukezy\\ForkProject\\gameserver\\trunk\\deploy\\game',
  pomPath: 'C:\\Lukezy\\ForkProject\\gameserver\\trunk\\pom.xml',
  javaExe: 'C:\\Program Files\\Eclipse Adoptium\\jdk-11.0.28.6-hotspot\\bin\\java.exe',
  javaHome: 'C:\\Program Files\\Eclipse Adoptium\\jdk-11.0.28.6-hotspot',
  mvnCmd: 'C:\\ProgramData\\chocolatey\\lib\\maven\\apache-maven-3.9.12\\bin\\mvn.cmd',
  mainClass: 'com.elex.billion.icefire.game.GameMain',
  mainJarName: 'icefire-game-0.0.1-SNAPSHOT.jar',
  /** 启动参数：类路径用 Windows 分隔符 */
  classPath: 'conf;lib/*',
  /** 传给 jvm 的额外参数 */
  jvmArgs: ['-Dfile.encoding=UTF-8', '-Ddoomsday-console=true'],
  /** 认为服务已就绪的端口 */
  ports: [20009, 8001, 1041],
  logDir: 'C:\\Lukezy\\ForkProject\\gameserver\\trunk\\deploy\\game\\log',
  logFile: 'gameserver.log',
  /** 启动后等待端口就绪的上限 */
  startTimeoutMs: 420000,
  /** 编译上限 */
  buildTimeoutMs: 900000,
  /** 面板一次最多取多少行日志 */
  maxLogLines: 3000,
  /** 可编辑文件白名单（相对 projectRoot） */
  editableFiles: [
    'trunk/deploy/game/conf/game.properties',
    'trunk/deploy/game/serverInfo.txt',
    'trunk/deploy/game/conf/serverInfo.txt',
    'build.bat',
    'run.bat',
    'build_and_run.bat',
  ],
}

const ROUTE_PREFIX = '/unicorn-server/api'
const TOOL_NAME_CANDIDATES = ['unicorn_server', 'dsh_unicorn_server']

/* ----------------------------------------------------------------- 小工具 */

function psQuote(text) {
  return String(text ?? '').replace(/'/gu, "''")
}

/** 跑一段 PowerShell 并拿回 stdout；超时就杀掉 */
function runPowerShell(script, timeoutMs = 20000) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        resolve({ ok: !error, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), error })
      },
    )
  })
}

/** 文件指纹（大小 + 修改时间），用于判断源码是否比 jar 新 */
function fileStamp(file) {
  try {
    const stat = fs.statSync(file)
    return { exists: true, size: stat.size, mtimeMs: stat.mtimeMs, mtime: new Date(stat.mtimeMs).toISOString() }
  } catch {
    return { exists: false, size: 0, mtimeMs: 0, mtime: '' }
  }
}

function sha256File(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  } catch {
    return ''
  }
}

/** 递归找最新改动的 java 源码（只扫 trunk 下、跳过 target） */
function newestSource(projectRoot) {
  let newest = { file: '', mtimeMs: 0 }
  const stack = [path.join(projectRoot, 'trunk')]
  let guard = 0
  while (stack.length > 0 && guard < 20000) {
    guard += 1
    const dir = stack.pop()
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'target' || entry.name === 'node_modules' || entry.name === '.git') continue
        stack.push(full)
        continue
      }
      if (!entry.name.endsWith('.java')) continue
      try {
        const stat = fs.statSync(full)
        if (stat.mtimeMs > newest.mtimeMs) newest = { file: full, mtimeMs: stat.mtimeMs }
      } catch {
        /* 忽略读不到的文件 */
      }
    }
  }
  return newest
}

/* ----------------------------------------------------------------- 运行时 */

let job = null
let logCache = { file: '', size: -1, mtimeMs: -1, lines: [] }
/** 浏览器侧的回执：客户端模块有没有真的加载并跑完 apply，只有这里能证明 */
let hello = null
/** 接口命中统计：面板有没有真的挂上并开始轮询，看这里 */
let hits = { state: 0, logs: 0, status: 0, lastStateAt: 0 }

function createRuntime(config, logger) {
  const jarPath = () => path.join(config.deployDir, 'lib', config.mainJarName)
  const targetJarPath = () => path.join(config.projectRoot, 'trunk', 'icefire-game', 'target', config.mainJarName)
  const logPath = (name) => path.join(config.logDir, name || config.logFile)
  const daemonLogPath = () => path.join(config.logDir, 'daemon.out.log')

  /** 找正在跑的游戏服进程（命令行里带 mainClass 的 java.exe） */
  async function findProcess() {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      `$p = Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*${psQuote(config.mainClass)}*' } | Select-Object -First 1`,
      'if ($p) {',
      '  $o = [ordered]@{ pid = [int]$p.ProcessId; startedAt = 0; cmd = [string]$p.CommandLine }',
      '  try { $o.startedAt = [DateTimeOffset]$p.CreationDate | ForEach-Object { $_.ToUnixTimeMilliseconds() } } catch {}',
      '  $o | ConvertTo-Json -Compress',
      '} else { "null" }',
    ].join('\n')
    const result = await runPowerShell(script)
    const text = result.stdout.trim()
    if (!text || text === 'null') return null
    try {
      const parsed = JSON.parse(text)
      if (!parsed || !parsed.pid) return null
      return { pid: parsed.pid, startedAt: Number(parsed.startedAt) || 0, cmd: parsed.cmd || '' }
    } catch {
      return null
    }
  }

  /** 哪些端口已经在监听 */
  async function listenPorts() {
    const list = config.ports.join(',')
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      `Get-NetTCPConnection -State Listen | Where-Object { ${list
        .split(',')
        .map((port) => `$_.LocalPort -eq ${Number(port)}`)
        .join(' -or ')} } | Select-Object -ExpandProperty LocalPort`,
    ].join('\n')
    const result = await runPowerShell(script)
    return result.stdout
      .split(/\r?\n/u)
      .map((line) => Number(line.trim()))
      .filter((port) => Number.isFinite(port) && port > 0)
  }

  async function status() {
    const [proc, ports] = await Promise.all([findProcess(), listenPorts()])
    const jar = fileStamp(jarPath())
    const targetJar = fileStamp(targetJarPath())
    const newest = newestSource(config.projectRoot)
    const log = fileStamp(logPath())
    const deploySynced = jar.exists && targetJar.exists ? sha256File(jarPath()) === sha256File(targetJarPath()) : null
    return {
      ok: true,
      running: proc !== null,
      pid: proc?.pid ?? 0,
      startedAt: proc?.startedAt ?? 0,
      uptimeMs: proc?.startedAt ? Date.now() - proc.startedAt : 0,
      ports: config.ports.map((port) => ({ port, listening: ports.includes(Number(port)) })),
      jar: { ...jar, file: jarPath(), name: config.mainJarName },
      targetJar: { ...targetJar, file: targetJarPath() },
      deploySynced,
      newestSource: { ...newest, file: newest.file ? path.relative(config.projectRoot, newest.file) : '' },
      /** 源码比 jar 新 → 建议先编译 */
      needsBuild: newest.mtimeMs > 0 && (!jar.exists || newest.mtimeMs > jar.mtimeMs),
      log: { ...log, file: logPath() },
      job,
      /** 客户端最近一次回执；null 表示浏览器侧从未加载过本插件 */
      hello,
      /** 面板轮询痕迹：lastStateAt 有值说明面板正文确实挂上了 */
      hits,
      config: {
        projectRoot: config.projectRoot,
        deployDir: config.deployDir,
        allowControl: config.allowControl !== false,
        logFile: config.logFile,
      },
    }
  }

  /** 读日志尾；level / keyword 在服务端过滤，行号按整文件算 */
  function readLog({ file, lines = 300, level = '', keyword = '' } = {}) {
    const target = logPath(file)
    const stat = (() => {
      try {
        return fs.statSync(target)
      } catch {
        return null
      }
    })()
    if (stat === null) return { ok: false, error: `日志文件不存在：${target}`, lines: [] }

    // 3.5MB 级别的文件直接整读，行号才是准的；再大就只读尾部 8MB
    const limitBytes = 8 * 1024 * 1024
    let buffer
    if (logCache.file === target && logCache.size === stat.size && logCache.mtimeMs === stat.mtimeMs) {
      buffer = logCache.lines
    } else {
      const start = Math.max(0, stat.size - limitBytes)
      const length = stat.size - start
      const fd = fs.openSync(target, 'r')
      const raw = Buffer.alloc(length)
      try {
        fs.readSync(fd, raw, 0, length, start)
      } finally {
        fs.closeSync(fd)
      }
      const text = raw.toString('utf8')
      buffer = text.split(/\r?\n/u)
      logCache = { file: target, size: stat.size, mtimeMs: stat.mtimeMs, lines: buffer }
    }

    const total = buffer.length
    const levelNeedle = String(level || '').toUpperCase()
    const keywordNeedle = String(keyword || '').trim().toLowerCase()
    const picked = []
    for (let i = total - 1; i >= 0 && picked.length < Math.min(lines, config.maxLogLines); i -= 1) {
      const line = buffer[i]
      if (!line) continue
      if (levelNeedle && !line.toUpperCase().includes(`|${levelNeedle}|`)) continue
      if (keywordNeedle && !line.toLowerCase().includes(keywordNeedle)) continue
      picked.push({ no: i + 1, text: line })
    }
    picked.reverse()
    return {
      ok: true,
      file: path.basename(target),
      totalLines: total,
      size: stat.size,
      mtime: new Date(stat.mtimeMs).toISOString(),
      lines: picked,
    }
  }

  function listLogFiles() {
    try {
      return fs
        .readdirSync(config.logDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.log'))
        .map((entry) => {
          const stat = fs.statSync(path.join(config.logDir, entry.name))
          return { name: entry.name, size: stat.size, mtimeMs: stat.mtimeMs }
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
    } catch {
      return []
    }
  }

  /** 白名单校验：只允许配置里列出的文件 */
  function resolveEditable(relPath) {
    const normalized = String(relPath || '').replace(/\\/gu, '/').replace(/^\/+/u, '')
    const entry = (config.editableFiles || []).find((item) => item.replace(/\\/gu, '/') === normalized)
    if (!entry) return null
    return path.join(config.projectRoot, entry)
  }

  function listEditableFiles() {
    return (config.editableFiles || []).map((relPath) => {
      const full = path.join(config.projectRoot, relPath)
      const stat = fileStamp(full)
      return { path: relPath.replace(/\\/gu, '/'), exists: stat.exists, size: stat.size, mtimeMs: stat.mtimeMs }
    })
  }

  function readEditable(relPath) {
    const full = resolveEditable(relPath)
    if (full === null) return { ok: false, error: `不在可编辑白名单里：${relPath}` }
    try {
      return { ok: true, path: relPath.replace(/\\/gu, '/'), content: fs.readFileSync(full, 'utf8'), ...fileStamp(full) }
    } catch (error) {
      return { ok: false, error: `读取失败：${error instanceof Error ? error.message : String(error)}` }
    }
  }

  /** 保存并留备份；备份最多保留 10 份 */
  function saveEditable(relPath, content) {
    const full = resolveEditable(relPath)
    if (full === null) return { ok: false, error: `不在可编辑白名单里：${relPath}` }
    try {
      const dir = path.dirname(full)
      const base = path.basename(full)
      if (fs.existsSync(full)) {
        const stamp = new Date().toISOString().replace(/[-:T]/gu, '').slice(0, 14)
        fs.copyFileSync(full, path.join(dir, `${base}.bak-${stamp}`))
        const backups = fs
          .readdirSync(dir)
          .filter((name) => name.startsWith(`${base}.bak-`))
          .sort()
        for (const old of backups.slice(0, Math.max(0, backups.length - 10))) {
          try {
            fs.unlinkSync(path.join(dir, old))
          } catch {
            /* 备份清理失败不影响保存 */
          }
        }
      }
      fs.writeFileSync(full, String(content ?? ''), 'utf8')
      return { ok: true, path: relPath.replace(/\\/gu, '/'), ...fileStamp(full) }
    } catch (error) {
      return { ok: false, error: `保存失败：${error instanceof Error ? error.message : String(error)}` }
    }
  }

  function setJob(next) {
    job = next
  }

  function pushJobOutput(line) {
    if (job === null) return
    job.output.push(line)
    if (job.output.length > 400) job.output.splice(0, job.output.length - 400)
    job.updatedAt = Date.now()
  }

  /** 编译：mvn install -DskipTests，然后把 target 的 jar 同步到 deploy/lib */
  function buildJar() {
    return new Promise((resolve) => {
      const startedAt = Date.now()
      const child = spawn(
        'cmd.exe',
        ['/c', config.mvnCmd, 'install', '-DskipTests', '-f', config.pomPath],
        {
          cwd: config.projectRoot,
          windowsHide: true,
          env: { ...process.env, JAVA_HOME: config.javaHome },
        },
      )
      const pump = (chunk, tag) => {
        for (const line of String(chunk).split(/\r?\n/u)) {
          const text = line.trimEnd()
          if (!text) continue
          pushJobOutput(tag ? `[${tag}] ${text}` : text)
        }
      }
      child.stdout.on('data', (chunk) => pump(chunk, ''))
      child.stderr.on('data', (chunk) => pump(chunk, 'err'))
      const timer = setTimeout(() => {
        pushJobOutput(`编译超时（${config.buildTimeoutMs}ms），已终止`)
        try {
          child.kill()
        } catch {
          /* ignore */
        }
      }, config.buildTimeoutMs)
      child.on('error', (error) => {
        clearTimeout(timer)
        resolve({ ok: false, error: String(error?.message ?? error), ms: Date.now() - startedAt })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code !== 0) {
          resolve({ ok: false, error: `mvn 退出码 ${code}`, ms: Date.now() - startedAt })
          return
        }
        // 编译成功后校验部署产物：antrun 的 copy 在时钟回退时会按时间戳跳过
        const sync = syncDeployJar()
        resolve({ ok: sync.ok, sync, ms: Date.now() - startedAt, error: sync.ok ? '' : sync.error })
      })
    })
  }

  /**
   * 把 target 里的 jar 同步到 deploy/lib。
   * maven-antrun 的 copy 默认 overwrite=false，只在“源比目标新”时才拷，
   * 系统时钟回退过以后这一步会静默跳过，所以这里用 sha256 比对后强制覆盖。
   */
  function syncDeployJar() {
    const source = targetJarPath()
    const dest = jarPath()
    if (!fs.existsSync(source)) return { ok: false, error: `编译产物不存在：${source}` }
    const sourceHash = sha256File(source)
    const destHash = fs.existsSync(dest) ? sha256File(dest) : ''
    if (sourceHash === destHash) return { ok: true, copied: false, hash: sourceHash }
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(source, dest)
      return { ok: true, copied: true, hash: sourceHash }
    } catch (error) {
      return { ok: false, error: `同步 jar 失败：${error instanceof Error ? error.message : String(error)}` }
    }
  }

  /** 启动：直接 spawn java，输出重定向到 log/daemon.out.log */
  async function startServer() {
    const existing = await findProcess()
    if (existing !== null) return { ok: true, already: true, pid: existing.pid }

    if (!fs.existsSync(config.javaExe)) return { ok: false, error: `java 不存在：${config.javaExe}` }
    if (!fs.existsSync(path.join(config.deployDir, 'conf'))) {
      return { ok: false, error: `deploy 目录不完整：${config.deployDir}` }
    }

    const outPath = daemonLogPath()
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.appendFileSync(outPath, `\n===== ${new Date().toISOString()} 启动 =====\n`, 'utf8')
    const out = fs.openSync(outPath, 'a')

    const args = ['-cp', config.classPath, ...(config.jvmArgs || []), config.mainClass]
    const child = spawn(config.javaExe, args, {
      cwd: config.deployDir,
      detached: true,
      stdio: ['ignore', out, out],
      windowsHide: true,
    })
    child.unref()
    try {
      fs.closeSync(out)
    } catch {
      /* ignore */
    }

    const deadline = Date.now() + config.startTimeoutMs
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 3000))
      const ports = await listenPorts()
      if (ports.length === config.ports.length) {
        const proc = await findProcess()
        return { ok: true, pid: proc?.pid ?? child.pid ?? 0, readyMs: config.startTimeoutMs - (deadline - Date.now()) }
      }
      const alive = await findProcess()
      if (alive === null) {
        const tail = readLog({ lines: 40 })
        return { ok: false, error: '进程启动后已退出，见 daemon.out.log / gameserver.log', tail: tail.lines }
      }
    }
    const proc = await findProcess()
    return { ok: false, error: `等待端口就绪超时（${config.ports.join('/')}），进程是否已起来：${proc ? proc.pid : '否'}` }
  }

  /** 停止：整棵进程树杀掉（java 可能派生了子进程） */
  async function stopServer() {
    const proc = await findProcess()
    if (proc === null) return { ok: true, already: true }
    const result = await runPowerShell(`taskkill /PID ${proc.pid} /T /F | Out-Null; "done"`, 30000)
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 800))
      if ((await findProcess()) === null) {
        // 等端口释放，避免下一次启动抢不到端口
        for (let i = 0; i < 10; i += 1) {
          const ports = await listenPorts()
          if (ports.length === 0) break
          await new Promise((resolve) => setTimeout(resolve, 500))
        }
        return { ok: true, pid: proc.pid }
      }
    }
    return { ok: false, error: `进程 ${proc.pid} 未在 20 秒内退出`, stderr: result.stderr }
  }

  /** 起一个长任务：编译 / 重启 / 编译并重启 */
  async function runJob(kind, runner) {
    if (job !== null && job.phase === 'running') {
      return { ok: false, error: `已有任务在跑：${job.kind}` }
    }
    job = {
      id: `${Date.now()}`,
      kind,
      phase: 'running',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      output: [],
      result: null,
    }
    // 后台跑，接口立刻返回，面板轮询 /job 看进度
    void (async () => {
      try {
        const result = await runner()
        job.phase = result.ok ? 'done' : 'failed'
        job.result = result
        job.finishedAt = Date.now()
        pushJobOutput(result.ok ? '完成' : `失败：${result.error ?? '未知错误'}`)
      } catch (error) {
        job.phase = 'failed'
        job.result = { ok: false, error: String(error?.message ?? error) }
        job.finishedAt = Date.now()
        pushJobOutput(`异常：${String(error?.message ?? error)}`)
      }
      logger.info?.(`[unicorn-server] 任务 ${kind} -> ${job.phase}`)
    })()
    return { ok: true, job: { id: job.id, kind: job.kind, phase: job.phase } }
  }

  return {
    status,
    readLog,
    listLogFiles,
    listEditableFiles,
    readEditable,
    saveEditable,
    startServer,
    stopServer,
    buildJar,
    syncDeployJar,
    runJob,
    getJob: () => job,
    /** 记录一次接口命中，用来判断面板是否真的挂上了 */
    bump: (route) => {
      if (route === '/state') {
        hits.state += 1
        hits.lastStateAt = Date.now()
      } else if (route === '/logs') hits.logs += 1
      else if (route === '/status') hits.status += 1
    },
    markHello: (info) => {
      hello = { ...info, at: Date.now() }
      return { ok: true }
    },
    findProcess,
    listenPorts,
  }
}

/* ------------------------------------------------------------------- HTTP */

function sendJson(res, code, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 2 * 1024 * 1024) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function readJsonBody(req) {
  const text = await readBody(req)
  if (!text.trim()) return {}
  return JSON.parse(text)
}

/** 只接受同源请求：本地其它网页借不了道 */
function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

function createHandler(config, runtime, logger) {
  return async function handle(req, res) {
    try {
      if (!sameOrigin(req)) {
        sendJson(res, 403, { ok: false, error: '跨源请求被拒绝' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const route = url.pathname.startsWith(ROUTE_PREFIX) ? url.pathname.slice(ROUTE_PREFIX.length) || '/' : '/'
      const method = req.method ?? 'GET'
      const query = url.searchParams
      runtime.bump(route)

      if (method === 'GET' && route === '/state') {
        sendJson(res, 200, {
          ok: true,
          status: await runtime.status(),
          logs: runtime.listLogFiles(),
          files: runtime.listEditableFiles(),
        })
        return
      }

      if (method === 'GET' && route === '/status') {
        sendJson(res, 200, await runtime.status())
        return
      }

      if (method === 'GET' && route === '/job') {
        sendJson(res, 200, { ok: true, job: runtime.getJob() })
        return
      }

      // 浏览器侧插件加载回执：用来区分「客户端模块没加载」和「入口不显眼」
      if (method === 'POST' && route === '/hello') {
        const body = await readJsonBody(req)
        runtime.markHello({
          version: String(body.version ?? ''),
          slots: Array.isArray(body.slots) ? body.slots.slice(0, 20) : [],
          error: String(body.error ?? ''),
          ua: String(req.headers['user-agent'] ?? '').slice(0, 160),
        })
        logger.info?.(`[unicorn-server] 客户端回执：${body.version ?? ''} ${body.error ? `错误 ${body.error}` : '正常'}`)
        sendJson(res, 200, { ok: true })
        return
      }

      if (method === 'GET' && route === '/logs') {
        const payload = runtime.readLog({
          file: query.get('file') || config.logFile,
          lines: Number(query.get('lines') || 300),
          level: query.get('level') || '',
          keyword: query.get('q') || '',
        })
        sendJson(res, 200, payload)
        return
      }

      if (method === 'GET' && route === '/files') {
        sendJson(res, 200, { ok: true, files: runtime.listEditableFiles() })
        return
      }

      if (method === 'GET' && route === '/file') {
        sendJson(res, 200, runtime.readEditable(query.get('path') || ''))
        return
      }

      if (method === 'PUT' && route === '/file') {
        if (config.allowControl === false) throw new Error('插件配置里关闭了控制能力（allowControl: false）')
        const body = await readJsonBody(req)
        sendJson(res, 200, runtime.saveEditable(body.path, body.content))
        return
      }

      if (method === 'POST' && route === '/start') {
        if (config.allowControl === false) throw new Error('插件配置里关闭了控制能力（allowControl: false）')
        logger.info?.('[unicorn-server] 启动服务器')
        sendJson(res, 200, await runtime.startServer())
        return
      }

      if (method === 'POST' && route === '/stop') {
        if (config.allowControl === false) throw new Error('插件配置里关闭了控制能力（allowControl: false）')
        logger.info?.('[unicorn-server] 停止服务器')
        sendJson(res, 200, await runtime.stopServer())
        return
      }

      if (method === 'POST' && route === '/restart') {
        if (config.allowControl === false) throw new Error('插件配置里关闭了控制能力（allowControl: false）')
        const payload = await runtime.runJob('restart', async () => {
          const stopped = await runtime.stopServer()
          if (!stopped.ok) return stopped
          return runtime.startServer()
        })
        sendJson(res, 200, payload)
        return
      }

      if (method === 'POST' && route === '/build') {
        if (config.allowControl === false) throw new Error('插件配置里关闭了控制能力（allowControl: false）')
        const payload = await runtime.runJob('build', async () => runtime.buildJar())
        sendJson(res, 200, payload)
        return
      }

      if (method === 'POST' && route === '/build-restart') {
        if (config.allowControl === false) throw new Error('插件配置里关闭了控制能力（allowControl: false）')
        const payload = await runtime.runJob('build-restart', async () => {
          const built = await runtime.buildJar()
          if (!built.ok) return built
          const stopped = await runtime.stopServer()
          if (!stopped.ok) return stopped
          return runtime.startServer()
        })
        sendJson(res, 200, payload)
        return
      }

      if (method === 'POST' && route === '/sync-jar') {
        if (config.allowControl === false) throw new Error('插件配置里关闭了控制能力（allowControl: false）')
        sendJson(res, 200, runtime.syncDeployJar())
        return
      }

      sendJson(res, 404, { ok: false, error: `未知接口：${method} ${route}` })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.warn?.(`[unicorn-server] ${message}`)
      sendJson(res, 200, { ok: false, error: message })
    }
  }
}

/* -------------------------------------------------------------------- 工具 */

function formatUptime(ms) {
  if (!ms || ms <= 0) return '未知'
  const total = Math.floor(ms / 1000)
  const day = Math.floor(total / 86400)
  const hour = Math.floor((total % 86400) / 3600)
  const minute = Math.floor((total % 3600) / 60)
  return `${day > 0 ? `${day}d` : ''}${hour}h${minute}m`
}

function formatStatus(status) {
  if (status.running !== true) {
    return `独角兽本地服：未运行。jar 修改时间 ${status.jar.exists ? status.jar.mtime : '不存在'}` +
      (status.needsBuild ? '，且源码比 jar 新（需要编译）' : '')
  }
  const ports = status.ports.map((item) => `${item.port}${item.listening ? '✓' : '✗'}`).join(' ')
  return [
    `独角兽本地服：运行中 PID ${status.pid}，已运行 ${formatUptime(status.uptimeMs)}`,
    `端口 ${ports}`,
    `jar ${status.jar.mtime}${status.needsBuild ? '（源码比 jar 新，建议编译）' : ''}`,
    status.deploySynced === false ? '⚠ deploy/lib 的 jar 与 target 不一致，需要同步或重新编译' : '',
  ]
    .filter(Boolean)
    .join('\n')
}

function registerTools(toolCtx, config, runtime, logger) {
  const spec = {
    description:
      'Manage the local Unicorn (独角兽) game server on this machine. ' +
      'Actions: status = process/ports/jar freshness; logs = tail the server log with optional level and keyword filter; ' +
      'search = keyword search over the whole log; start/stop/restart = control the process (restart waits for ports to come up); ' +
      'build = run mvn install -DskipTests and sync the jar into deploy/lib; build_restart = build then restart; ' +
      'file_get/file_save = read or write one whitelisted config file (game.properties, serverInfo.txt, launcher .bat). ' +
      'When the user picks the server from the composer with "@", the message contains a token like ' +
      '<unicorn-server id="unicorn-local" name="独角兽本地服"/>. That token means this local server: act without asking which one. ' +
      'Long actions (build/restart/build_restart) return immediately with a job id; the panel shows progress, status shows the job.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['status', 'logs', 'search', 'start', 'stop', 'restart', 'build', 'build_restart', 'file_get', 'file_save'],
        description: 'Operation to perform.',
      },
      lines: {
        type: 'number',
        description: 'logs only: how many trailing lines to return after filtering (default 200, max 3000).',
      },
      level: {
        type: 'string',
        description: 'logs only: filter by log level, e.g. ERROR / WARN / INFO.',
      },
      keyword: {
        type: 'string',
        description: 'logs/search: case-insensitive keyword. For search this scans the whole retained log.',
      },
      file: {
        type: 'string',
        description: 'file_get/file_save: whitelisted path relative to the gameserver root, e.g. trunk/deploy/game/conf/game.properties.',
      },
      content: {
        type: 'string',
        description: 'file_save: full new file content.',
      },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? JSON.stringify(value, null, 2)) }],
    },
    async execute(args) {
      const action = String(args?.action ?? 'status')
      const control = config.allowControl !== false

      if (action === 'status') {
        const status = await runtime.status()
        return { ok: true, status, text: formatStatus(status) }
      }

      if (action === 'logs' || action === 'search') {
        const lines = action === 'search' ? Number(args?.lines || config.maxLogLines) : Number(args?.lines || 200)
        const payload = runtime.readLog({
          file: config.logFile,
          lines: Number.isFinite(lines) && lines > 0 ? Math.min(lines, config.maxLogLines) : 200,
          level: String(args?.level ?? ''),
          keyword: String(args?.keyword ?? ''),
        })
        if (payload.ok !== true) return { ok: false, text: payload.error ?? '读取日志失败' }
        if (payload.lines.length === 0) return { ok: true, count: 0, text: `没有匹配的日志行（文件 ${payload.file}，共 ${payload.totalLines} 行）` }
        const body = payload.lines.map((line) => `${line.no}: ${line.text}`).join('\n')
        return {
          ok: true,
          count: payload.lines.length,
          totalLines: payload.totalLines,
          file: payload.file,
          text: `${payload.file}（共 ${payload.totalLines} 行，返回 ${payload.lines.length} 行）\n${body}`,
        }
      }

      if (action === 'start' || action === 'stop' || action === 'restart') {
        if (!control) return { ok: false, text: '插件配置里关闭了控制能力（allowControl: false）' }
        if (action === 'start') {
          const result = await runtime.startServer()
          const status = await runtime.status()
          return { ok: result.ok === true, result, status, text: result.ok ? `已启动。\n${formatStatus(status)}` : `启动失败：${result.error}` }
        }
        if (action === 'stop') {
          const result = await runtime.stopServer()
          return { ok: result.ok === true, result, text: result.ok ? `已停止（PID ${result.pid ?? '已退出'}）` : `停止失败：${result.error}` }
        }
        const queued = await runtime.runJob('restart', async () => {
          const stopped = await runtime.stopServer()
          if (!stopped.ok) return stopped
          return runtime.startServer()
        })
        return { ok: queued.ok === true, job: queued.job, text: queued.ok ? `重启任务已开始（job ${queued.job.id}），用 status 查看进度` : queued.error }
      }

      if (action === 'build' || action === 'build_restart') {
        if (!control) return { ok: false, text: '插件配置里关闭了控制能力（allowControl: false）' }
        if (action === 'build') {
          const queued = await runtime.runJob('build', async () => runtime.buildJar())
          return { ok: queued.ok === true, job: queued.job, text: queued.ok ? `编译任务已开始（job ${queued.job.id}），用 status 查看进度` : queued.error }
        }
        const queued = await runtime.runJob('build-restart', async () => {
          const built = await runtime.buildJar()
          if (!built.ok) return built
          const stopped = await runtime.stopServer()
          if (!stopped.ok) return stopped
          return runtime.startServer()
        })
        return { ok: queued.ok === true, job: queued.job, text: queued.ok ? `编译并重启任务已开始（job ${queued.job.id}）` : queued.error }
      }

      if (action === 'file_get') {
        const payload = runtime.readEditable(String(args?.file ?? ''))
        if (payload.ok !== true) return { ok: false, text: payload.error ?? '读取失败' }
        return { ok: true, file: payload.path, text: `== ${payload.path} ==\n${payload.content}` }
      }

      if (action === 'file_save') {
        if (!control) return { ok: false, text: '插件配置里关闭了控制能力（allowControl: false）' }
        const payload = runtime.saveEditable(String(args?.file ?? ''), String(args?.content ?? ''))
        return { ok: payload.ok === true, result: payload, text: payload.ok ? `已保存 ${payload.path}（旧内容已备份）` : payload.error }
      }

      return { ok: false, text: `不支持的动作：${action}` }
    },
    timeoutMs: 120000,
  }

  for (const candidate of TOOL_NAME_CANDIDATES) {
    try {
      toolCtx.tools.register({ ...spec, name: candidate })
      logger.info?.(`[unicorn-server] 已注册工具 ${candidate}`)
      return candidate
    } catch (error) {
      const message = String(error?.message ?? error)
      if (/already registered/iu.test(message)) continue
      logger.warn?.(`[unicorn-server] 注册工具 ${candidate} 失败：${message}`)
      return ''
    }
  }
  return ''
}

/* -------------------------------------------------------------------- 入口 */

export function apply(ctx, rawConfig) {
  const config = { ...DEFAULTS, ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}) }
  const logger = ctx.logger ?? console
  if (config.enabled === false) {
    logger.info?.('[unicorn-server] 已在配置里禁用')
    return
  }

  const runtime = createRuntime(config, logger)

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          handler: (req, res) => void createHandler(config, runtime, logger)(req, res),
        }),
      'dsh-unicorn-server: api routes',
    )
  })

  ctx.inject(['tools'], (toolCtx) => {
    registerTools(toolCtx, config, runtime, logger)
  })

  ctx.effect(
    () => () => {
      logCache = { file: '', size: -1, mtimeMs: -1, lines: [] }
    },
    'dsh-unicorn-server: cache',
  )

  logger.info?.(`[unicorn-server] 宿主已加载：${config.deployDir}`)
}

export const __internals = { createRuntime, DEFAULTS, newestSource, fileStamp, sha256File }