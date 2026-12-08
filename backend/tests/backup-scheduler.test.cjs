const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { startBackupScheduler } = require('../modules/backup-scheduler.cjs')
test('scheduled backup persists success and prevents overlapping runs', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'backup-scheduler-'))
  const stateFile = path.join(directory, 'state.json')
  let calls = 0
  let release
  let now = 1000000
  const run = () => { calls++; return new Promise(resolve => { release = resolve }) }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  let stop = startBackupScheduler({ stateFile, intervalMs: 25, run, clock: () => now })
  try {
    for (let i = 0; i < 50 && !release; i++) await wait(10)
    assert.equal(calls, 1)
    await wait(60)
    assert.equal(calls, 1)
    release()
    for (let i = 0; i < 50; i++) { if (await fs.readFile(stateFile, 'utf8').catch(() => '')) break; await wait(10) }
    stop()
    stop = startBackupScheduler({ stateFile, intervalMs: 25, run, clock: () => now })
    await wait(60)
    assert.equal(calls, 1)
    now += 30
    for (let i = 0; i < 50 && calls < 2; i++) await wait(10)
    assert.equal(calls, 2)
    release()
    stop()
    await wait(30)
  } finally {
    stop()
    if (release) release()
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {})
  }
})
