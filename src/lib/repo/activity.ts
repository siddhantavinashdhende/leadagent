import { all, run } from '../db';

export type ActivityKind = 'discovery' | 'crawl' | 'analysis' | 'email' | 'inbox' | 'system';
export type ActivityLevel = 'info' | 'success' | 'warn' | 'error';

export interface ActivityRow {
  id: number;
  created_at: string;
  level: ActivityLevel;
  kind: ActivityKind;
  message: string;
  profile_id: number | null;
  lead_id: number | null;
}

export function logActivity(
  kind: ActivityKind,
  message: string,
  opts: { level?: ActivityLevel; profileId?: number | null; leadId?: number | null } = {},
): void {
  const level = opts.level ?? 'info';
  try {
    run(
      'INSERT INTO activity (level, kind, message, profile_id, lead_id) VALUES (?, ?, ?, ?, ?)',
      level,
      kind,
      message.slice(0, 2000),
      opts.profileId ?? null,
      opts.leadId ?? null,
    );
  } catch (err) {
    console.error('[activity] failed to write log', err);
  }
  if (process.env.LEAD_AGENT_WORKER === '1') {
    const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${kind}: ${message}`;
    if (level === 'error') console.error(line);
    else console.log(line);
  }
}

export function recentActivity(limit = 50, kind?: string, level?: string): ActivityRow[] {
  return all<ActivityRow>(
    `SELECT * FROM activity
     WHERE (? IS NULL OR kind = ?) AND (? IS NULL OR level = ?)
     ORDER BY id DESC LIMIT ?`,
    kind ?? null,
    kind ?? null,
    level ?? null,
    level ?? null,
    limit,
  );
}

export function pruneActivity(keep = 5000): void {
  run('DELETE FROM activity WHERE id <= (SELECT id FROM activity ORDER BY id DESC LIMIT 1 OFFSET ?)', keep);
}
