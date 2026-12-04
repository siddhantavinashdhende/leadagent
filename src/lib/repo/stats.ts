import { all, get } from '../db';
import { nowIso, startOfZonedDayIso } from '../util';
import { getState } from './settings';

export interface DashboardStats {
  leads: number;
  newToday: number;
  qualified: number;
  readyToSend: number;
  queued: number;
  contacted: number;
  replied: number;
  bounced: number;
  unsubscribed: number;
  sentToday: number;
  sentTotal: number;
  crawlQueue: number;
  analysisQueue: number;
}

export function dashboardStats(timeZone: string): DashboardStats {
  const today = startOfZonedDayIso(timeZone);
  const leadAgg = get<Record<string, number>>(
    `SELECT COUNT(*) AS leads,
            SUM(l.created_at >= ?) AS newToday,
            SUM(l.status IN ('qualified','contacted','replied')) AS qualified,
            SUM(l.status = 'qualified' AND l.next_step IS NULL AND ct.email IS NOT NULL) AS readyToSend,
            SUM(l.next_step IS NOT NULL) AS queued,
            SUM(l.status IN ('contacted','replied','bounced','unsubscribed')) AS contacted,
            SUM(l.status = 'replied') AS replied,
            SUM(l.status = 'bounced') AS bounced,
            SUM(l.status = 'unsubscribed') AS unsubscribed,
            SUM(l.status = 'pending') AS analysisQueue
     FROM leads l LEFT JOIN contacts ct ON ct.id = l.primary_contact_id`,
    today,
  ) ?? {};
  const sent = get<{ total: number; today: number }>(
    "SELECT COUNT(*) AS total, SUM(sent_at >= ?) AS today FROM messages WHERE status = 'sent'",
    today,
  );
  const crawl = get<{ n: number }>("SELECT COUNT(*) AS n FROM companies WHERE status IN ('resolve','crawl')");
  const n = (k: string) => Number(leadAgg[k] ?? 0);
  return {
    leads: n('leads'),
    newToday: n('newToday'),
    qualified: n('qualified'),
    readyToSend: n('readyToSend'),
    queued: n('queued'),
    contacted: n('contacted'),
    replied: n('replied'),
    bounced: n('bounced'),
    unsubscribed: n('unsubscribed'),
    analysisQueue: n('analysisQueue'),
    sentToday: Number(sent?.today ?? 0),
    sentTotal: Number(sent?.total ?? 0),
    crawlQueue: Number(crawl?.n ?? 0),
  };
}

export interface DailyCount {
  day: string;
  leads: number;
  sent: number;
}

/** Leads found and emails sent per day for the last `days` days (UTC dates). */
export function dailyCounts(days = 14): DailyCount[] {
  const since = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);
  const leads = all<{ day: string; n: number }>(
    'SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM leads WHERE created_at >= ? GROUP BY day',
    since,
  );
  const sent = all<{ day: string; n: number }>(
    "SELECT substr(sent_at, 1, 10) AS day, COUNT(*) AS n FROM messages WHERE status = 'sent' AND sent_at >= ? GROUP BY day",
    since,
  );
  const out: DailyCount[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
    out.push({
      day,
      leads: leads.find((r) => r.day === day)?.n ?? 0,
      sent: sent.find((r) => r.day === day)?.n ?? 0,
    });
  }
  return out;
}

export function outboxSummary(): { due: number; blocked: string | null } {
  const due =
    get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM leads WHERE next_step IS NOT NULL AND next_send_at <= ? AND status IN ('qualified','contacted')",
      nowIso(),
    )?.n ?? 0;
  return { due, blocked: getState<string | null>('outbox_blocked', null) };
}
