const { test } = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const { once } = require('node:events')
const { createAuthRouter, requireAuth } = require('../modules/auth.cjs')

test('session revocation, malformed cookie, token suffix and login throttling', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'security_test'
  process.env.AUTH_ADMIN_PASSWORD = 'OnlyForTests#2026'
  const app = express()
  app.use(express.json())
  app.use('/auth', createAuthRouter())
  app.get('/private', requireAuth(), (_req, res) => res.json({ ok: true }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  const login = password => fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'security_test', password }) })
  try {
    const response = await login('OnlyForTests#2026')
    assert.equal(response.status, 200)
    const { token } = await response.json()
    const headers = { Authorization: `Bearer ${token}` }
    assert.equal((await fetch(`${base}/private`, { headers })).status, 200)
    assert.equal((await fetch(`${base}/private`, { headers: { Cookie: 'luma_session=%broken' } })).status, 401)
    assert.equal((await fetch(`${base}/private`, { headers: { Authorization: `Bearer ${token}.extra` } })).status, 401)
    assert.equal((await fetch(`${base}/auth/logout`, { method: 'POST', headers })).status, 204)
    assert.equal((await fetch(`${base}/private`, { headers })).status, 401)
    const next = await (await login('OnlyForTests#2026')).json()
    assert.notEqual(next.token, token)
    for (let i = 0; i < 10; i++) assert.equal((await login('wrong')).status, 401)
    const blocked = await login('wrong')
    assert.equal(blocked.status, 429)
    assert.ok(Number(blocked.headers.get('retry-after')) > 0)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
