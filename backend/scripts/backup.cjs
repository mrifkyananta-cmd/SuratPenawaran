// Periodic backup + retention for the document system.
//   node scripts/backup.cjs            -> database dump (pg_dump) + copy of uploads/
// Schedule it (e.g. Windows Task Scheduler, daily). Old backups are removed after BACKUP_KEEP_DAYS (default 30).
// Library documents themselves are protected by their own retention date (LibraryDocument.retainUntil).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') })
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const backendDir = path.join(__dirname, '..')
const backupRoot = process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : path.join(backendDir, 'backups')
const keepDays = Number(process.env.BACKUP_KEEP_DAYS || 30)
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const target = path.join(backupRoot, `backup_${stamp}`)

function main() {
  if (!Number.isInteger(keepDays) || keepDays < 1) throw new Error('BACKUP_KEEP_DAYS harus bilangan bulat positif.')
  fs.mkdirSync(target, { recursive: true })

  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) throw new Error('DATABASE_URL belum dikonfigurasi.')
  const parsedUrl = new URL(databaseUrl)
  parsedUrl.searchParams.delete('schema')
  const cleanUrl = parsedUrl.href
  const dumpFile = path.join(target, 'database.dump')
  let pgDump = process.env.PG_DUMP_PATH || 'pg_dump'
  if (!process.env.PG_DUMP_PATH && process.platform === 'win32') {
    const installed = path.join(process.env.ProgramFiles || 'C:/Program Files', 'PostgreSQL')
    if (fs.existsSync(installed)) {
      const versions = fs.readdirSync(installed).sort((a, b) => Number(b) - Number(a))
      const found = versions.map(version => path.join(installed, version, 'bin', 'pg_dump.exe')).find(candidate => fs.existsSync(candidate))
      if (found) pgDump = found
    }
  }
  const dump = spawnSync(pgDump, ['--format=custom', `--file=${dumpFile}`, cleanUrl], { stdio: 'inherit' })
  if (dump.status !== 0) throw new Error('pg_dump gagal. Pastikan pg_dump terpasang atau atur PG_DUMP_PATH.')

  const uploads = path.join(backendDir, 'uploads')
  if (fs.existsSync(uploads)) fs.cpSync(uploads, path.join(target, 'uploads'), { recursive: true })
  const dataDir = process.env.DOCUMENT_DATA_DIR || path.join(backendDir, 'data')
  if (fs.existsSync(dataDir)) fs.cpSync(dataDir, path.join(target, 'data'), { recursive: true })
  fs.writeFileSync(path.join(target, 'complete.json'), JSON.stringify({ completedAt: new Date().toISOString() }))
  console.log(`Backup selesai: ${target}`)

  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000
  for (const entry of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !/^backup_[\dTZ.-]+$/.test(entry.name)) continue
    const full = path.resolve(backupRoot, entry.name)
    if (path.dirname(full) !== path.resolve(backupRoot) || full === target) continue
    if (!fs.existsSync(path.join(full, 'complete.json'))) continue
    if (fs.statSync(full).mtimeMs < cutoff) {
      fs.rmSync(full, { recursive: true, force: true })
      console.log(`Backup lama dihapus: ${entry.name}`)
    }
  }
}

try {
  main()
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
