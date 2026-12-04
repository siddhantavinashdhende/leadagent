import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

/** Loads .env files for the background agent with the same precedence Next.js uses. */
export function loadEnvFiles(dir = process.cwd()): void {
  const mode = process.env.NODE_ENV === 'production' ? 'production' : 'development';
  for (const name of [`.env.${mode}.local`, '.env.local', `.env.${mode}`, '.env']) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    const parsed = parseEnv(fs.readFileSync(file, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined && value !== undefined) process.env[key] = value;
    }
  }
}
