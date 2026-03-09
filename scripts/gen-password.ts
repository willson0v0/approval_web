import bcrypt from 'bcrypt';

const password = process.argv[2];
if (!password) {
  console.error('Usage: ts-node scripts/gen-password.ts <password>');
  process.exit(1);
}

const SALT_ROUNDS = 12;
bcrypt.hash(password, SALT_ROUNDS).then((hash) => {
  console.log('\nPassword hash:');
  console.log(hash);
  console.log('\nAdd to config.json:');
  console.log(JSON.stringify({ username: 'admin', passwordHash: hash }, null, 2));
}).catch(console.error);
