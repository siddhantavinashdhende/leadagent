// Creates .env from .env.example with a random admin password and signing secret.
import crypto from 'node:crypto';
import fs from 'node:fs';

if (fs.existsSync('.env')) {
  console.log('.env already exists; leaving it unchanged.');
  process.exit(0);
}
const password = crypto.randomBytes(12).toString('base64url');
const text = fs
  .readFileSync('.env.example', 'utf8')
  .replace(/^ADMIN_PASSWORD=.*$/m, `ADMIN_PASSWORD=${password}`)
  .replace(/^AUTH_SECRET=.*$/m, `AUTH_SECRET=${crypto.randomBytes(32).toString('hex')}`);
fs.writeFileSync('.env', text, { mode: 0o600 });
console.log(`Created .env

  Admin password: ${password}

Next: add your SMTP mailbox (and optionally search, Google Places, AI) to .env,
then run "npm run dev" and open http://localhost:3000`);
