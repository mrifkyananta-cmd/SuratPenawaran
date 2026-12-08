const { PrismaClient } = require('../generated/prisma');
const prisma = new PrismaClient();
prisma.user.findMany().then(users => {
  console.log('SUCCESS: Users in DB count =', users.length);
  process.exit(0);
}).catch(err => {
  console.error('ERROR querying user table:', err);
  process.exit(1);
});
