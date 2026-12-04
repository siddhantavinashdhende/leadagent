import { all, get, run } from '../db';
import { countryFromTimeZone, isValidTimeZone, jsonParse, serverTimeZone } from '../util';

export interface AppSettings {
  sender_name: string;
  sender_email: string;
  sender_title: string;
  sender_company: string;
  sender_website: string;
  reply_to: string;
  postal_address: string;
  timezone: string;
  send_window_start: string;
  send_window_end: string;
  send_days: number[];
  global_daily_limit: number;
  min_gap_seconds: number;
  default_country: string;
  crawler_user_agent: string;
  footer_text: string;
  agent_paused: boolean;
}

export function defaultSettings(): AppSettings {
  const tz = serverTimeZone();
  return {
    sender_name: '',
    sender_email: '',
    sender_title: '',
    sender_company: '',
    sender_website: '',
    reply_to: '',
    postal_address: '',
    timezone: tz,
    send_window_start: '09:00',
    send_window_end: '18:00',
    send_days: [1, 2, 3, 4, 5],
    global_daily_limit: 40,
    min_gap_seconds: 120,
    default_country: countryFromTimeZone(tz),
    crawler_user_agent: '',
    footer_text:
      'You received this one-off note because your business details are publicly listed. If this is not relevant, reply "unsubscribe" or use the link below and we will not contact you again.',
    agent_paused: false,
  };
}

export function getSettings(): AppSettings {
  const defaults = defaultSettings();
  const rows = all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key NOT LIKE 'state:%'");
  const merged: Record<string, unknown> = { ...defaults };
  for (const row of rows) {
    if (row.key in defaults) merged[row.key] = jsonParse(row.value, (defaults as unknown as Record<string, unknown>)[row.key]);
  }
  const s = merged as unknown as AppSettings;
  if (!isValidTimeZone(s.timezone)) s.timezone = defaults.timezone;
  return s;
}

export function saveSettings(patch: Partial<AppSettings>): void {
  const defaults = defaultSettings();
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in defaults) || value === undefined) continue;
    run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value),
    );
  }
}

/** Internal runtime state shared between the agent and the web app (heartbeat, cursors…). */
export function getState<T>(key: string, fallback: T): T {
  const row = get<{ value: string }>('SELECT value FROM settings WHERE key = ?', `state:${key}`);
  return row ? jsonParse(row.value, fallback) : fallback;
}

export function setState(key: string, value: unknown): void {
  run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    `state:${key}`,
    JSON.stringify(value),
  );
}

export function senderReady(s: AppSettings): boolean {
  return Boolean(s.sender_email && s.sender_name && s.postal_address);
}
