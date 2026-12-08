const { spawnSync, spawn } = require('node:child_process')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
require('../backend/node_modules/dotenv').config({ path: path.join(root, 'backend/.env'), quiet: true })
const { PrismaClient } = require('../backend/generated/prisma')
async function main() {
  const url = new URL(process.env.DATABASE_URL)
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error('Runner UAT memerlukan database lokal.')
  const db = new PrismaClient()
  const name = 'surat_proposal_audit_test'
  if (!(await db.$queryRawUnsafe('SELECT datname FROM pg_database WHERE datname = $1', name)).length) {
    await db.$executeRawUnsafe('CREATE DATABASE "surat_proposal_audit_test"')
  }
  await db.$disconnect()
  url.pathname = '/' + name
  const env = { ...process.env, BACKUP_ENABLED: 'false', BILLING_TEST_DATABASE_URL: url.href }
  if (process.argv.includes('--backup')) {
    const run = spawnSync(process.execPath, ['scripts/backup.cjs'], { cwd: path.join(root, 'backend'), env: { ...env, DATABASE_URL: url.href, BACKUP_DIR: path.join(root, 'tmp/audit-backups'), PG_DUMP_PATH: 'C:/Program Files/PostgreSQL/17/bin/pg_dump.exe' }, stdio: 'inherit' })
    process.exit(run.status || 0)
  }
  const migrate = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { cwd: path.join(root, 'backend'), env: { ...env, DATABASE_URL: url.href }, stdio: 'inherit' })
  if (migrate.status) process.exit(migrate.status)
  if (process.argv.includes('--integration')) {
    const run = spawnSync(process.execPath, ['tests/billing.integration.cjs'], { cwd: path.join(root, 'backend'), env, stdio: 'inherit' })
    process.exit(run.status || 0)
  }
  const { randomBytes } = require('node:crypto')
  const randomSecret = () => randomBytes(32).toString('base64url')
  const demo = process.argv.includes('--serve')
  if (demo && ['E2E_PASSWORD', 'E2E_STAFF_PASSWORD', 'E2E_PAYMENT_TOKEN'].some(key => !process.env[key])) {
    throw new Error('Mode demo membutuhkan E2E_PASSWORD, E2E_STAFF_PASSWORD, dan E2E_PAYMENT_TOKEN dari lingkungan UAT.')
  }
  const suffix = randomBytes(6).toString('hex')
  const uat = {
    E2E_USERNAME: process.env.E2E_USERNAME || (demo ? 'uat-admin' : 'uat-admin-' + suffix),
    E2E_PASSWORD: process.env.E2E_PASSWORD || randomSecret(),
    E2E_STAFF_USERNAME: process.env.E2E_STAFF_USERNAME || (demo ? 'uat-staff' : 'uat-staff-' + suffix),
    E2E_STAFF_PASSWORD: process.env.E2E_STAFF_PASSWORD || randomSecret(),
    E2E_PAYMENT_TOKEN: process.env.E2E_PAYMENT_TOKEN || randomSecret(),
  }
  const backend = spawn(process.execPath, ['server.cjs'], { cwd: path.join(root, 'backend'), env: { ...env, DATABASE_URL: url.href, DOCUMENT_DATA_DIR: path.join(root, 'tmp/e2e-document-data'), CORS_ORIGINS: 'http://127.0.0.1:4473', PORT: '3304', AUTH_SECRET: randomSecret(), AUTH_ADMIN_USERNAME: uat.E2E_USERNAME, AUTH_ADMIN_PASSWORD: uat.E2E_PASSWORD, AUTH_STAFF_USERNAME: uat.E2E_STAFF_USERNAME, AUTH_STAFF_PASSWORD: uat.E2E_STAFF_PASSWORD, PAYMENT_VERIFICATION_TOKEN: uat.E2E_PAYMENT_TOKEN }, stdio: 'inherit' })
  process.on('exit', () => backend.kill())
  for (let i = 0; i < 60; i++) {
    if (await fetch('http://localhost:3304/api/health').then(r => r.ok).catch(() => false)) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  const testEnv = { ...env, ...uat, TEST_ADMIN_USERNAME: uat.E2E_USERNAME, TEST_ADMIN_PASSWORD: uat.E2E_PASSWORD, E2E_MANAGED_SERVER: '1', E2E_WEB_PORT: '4473', E2E_API_BASE_URL: 'http://localhost:3304', VITE_API_BASE_URL: 'http://localhost:3304' }
  const frontend = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '4473', '--strictPort'], { cwd: root, env: testEnv, stdio: 'inherit' })
  process.on('exit', () => frontend.kill())
  for (let i = 0; i < 60; i++) {
    if (await fetch('http://127.0.0.1:4473').then(r => r.ok).catch(() => false)) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  if (process.argv.includes('--serve')) {
    console.log('Demo UAT: http://127.0.0.1:4473 — database surat_proposal_audit_test. Ctrl+C untuk berhenti.')
    return
  }
  const test = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--project=chromium', '--workers=1', '--reporter=line,./scripts/audit-reporter.cjs', ...process.argv.slice(2)], { cwd: root, env: testEnv, stdio: 'inherit' })
  test.on('exit', code => { backend.kill(); frontend.kill(); process.exit(code || 0) })
}
main().catch(e => { console.error(e.message); process.exit(1) })
