const { spawn } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs/promises')

function startBackupScheduler({ intervalMs = 24 * 60 * 60 * 1000, run, stateFile, clock = Date.now } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.BACKUP_ENABLED === 'false') return () => {}
  const root = path.join(__dirname, '..')
  const marker = stateFile || path.join(process.env.DOCUMENT_DATA_DIR || path.join(root, 'data'), 'backup-status.json')
  let running = false
  let stopped = false
  const execute = run || (() => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'backup.cjs')], { cwd: root, env: process.env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    // Do not log pg_dump connection strings or credentials.
    child.stderr.resume()
    child.on('error', reject)
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('Backup gagal; periksa konfigurasi pg_dump dan database.')))
  }))
  async function tick() {
    if (running || stopped) return
    running = true
    try {
      const previous = await fs.readFile(marker, 'utf8').then(JSON.parse).catch(() => ({}))
      if (clock() - (previous.lastSuccess || 0) < intervalMs) return
      await execute()
      await fs.mkdir(path.dirname(marker), { recursive: true })
      await fs.writeFile(marker, JSON.stringify({ lastSuccess: clock() }))
    } catch (error) { console.error('Backup berkala belum berhasil:', error.message) }
    finally { running = false }
  }
  const timer = setInterval(() => void tick(), Math.min(intervalMs, 60 * 60 * 1000))
  timer.unref()
  void tick()
  return () => { stopped = true; clearInterval(timer) }
}
module.exports = { startBackupScheduler }
