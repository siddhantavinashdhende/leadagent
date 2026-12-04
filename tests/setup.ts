// Shared test environment: isolated database, no real DNS/MX lookups.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-agent-test-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.UPLOAD_DIR = path.join(dir, 'uploads');
process.env.EMAIL_MX_CHECK = 'off';
process.env.AUTH_SECRET = 'test-secret-test-secret-test-secret';
process.env.ANTHROPIC_API_KEY = '';
process.env.AI_ENABLED = 'false';
export const tmpDir = dir;
