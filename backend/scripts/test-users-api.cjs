const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

async function testApi() {
  const adminUsername = process.env.AUTH_ADMIN_USERNAME || 'admin';
  const adminPassword = process.env.AUTH_ADMIN_PASSWORD;
  if (!adminPassword) throw new Error('AUTH_ADMIN_PASSWORD wajib diisi.');

  console.log('Logging in as:', adminUsername);
  const loginRes = await fetch('http://localhost:3001/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: adminUsername, password: adminPassword })
  });

  console.log('Login status:', loginRes.status);
  const loginData = await loginRes.json();
  if (!loginRes.ok) {
    console.error('Login failed:', loginData);
    process.exit(1);
  }

  const token = loginData.token;
  console.log('Got token. Role:', loginData.user.role);

  // Test GET /api/users
  console.log('Testing GET /api/users...');
  const getRes = await fetch('http://localhost:3001/api/users', {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  console.log('GET /api/users status:', getRes.status);
  const usersList = await getRes.json();
  console.log('Users list:', usersList);

  // Test POST /api/users
  console.log('Testing POST /api/users...');
  const testPassword = require("node:crypto").randomBytes(24).toString("base64url") + "aA1";
  const postRes = await fetch('http://localhost:3001/api/users', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      fullName: 'Test User API',
      username: 'testapi' + Math.floor(Math.random() * 1000),
      password: testPassword,
      confirmPassword: testPassword,
      role: 'USER'
    })
  });

  console.log('POST /api/users status:', postRes.status);
  const created = await postRes.json();
  console.log('POST response:', created);
}

testApi().catch(err => {
  console.error('Test error:', err);
});
