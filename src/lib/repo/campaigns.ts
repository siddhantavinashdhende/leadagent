import { all, get, run, transaction } from '../db';
import type { Campaign, CampaignInput, CampaignStep, StepInput } from '../types';
import { nowIso, randomId } from '../util';

interface CampaignRow extends Omit<Campaign, 'active' | 'auto_send' | 'allow_role_emails' | 'allow_guessed_emails' | 'attach_deck'> {
  active: number;
  auto_send: number;
  allow_role_emails: number;
  allow_guessed_emails: number;
  attach_deck: number;
}

function toCampaign(r: CampaignRow): Campaign {
  return {
    ...r,
    active: r.active === 1,
    auto_send: r.auto_send === 1,
    allow_role_emails: r.allow_role_emails === 1,
    allow_guessed_emails: r.allow_guessed_emails === 1,
    attach_deck: r.attach_deck === 1,
  };
}

export function listCampaigns(): Campaign[] {
  return all<CampaignRow>('SELECT * FROM campaigns ORDER BY active DESC, name COLLATE NOCASE').map(toCampaign);
}

export function getCampaign(id: number): Campaign | undefined {
  const row = get<CampaignRow>('SELECT * FROM campaigns WHERE id = ?', id);
  return row ? toCampaign(row) : undefined;
}

export function getCampaignByDeckId(publicId: string): Campaign | undefined {
  const row = get<CampaignRow>('SELECT * FROM campaigns WHERE deck_public_id = ?', publicId);
  return row ? toCampaign(row) : undefined;
}

export function getSteps(campaignId: number): CampaignStep[] {
  return all<CampaignStep>('SELECT * FROM campaign_steps WHERE campaign_id = ? ORDER BY step_order', campaignId);
}

export function getStep(campaignId: number, stepOrder: number): CampaignStep | undefined {
  return get<CampaignStep>('SELECT * FROM campaign_steps WHERE campaign_id = ? AND step_order = ?', campaignId, stepOrder);
}

function writeSteps(campaignId: number, steps: StepInput[]) {
  run('DELETE FROM campaign_steps WHERE campaign_id = ?', campaignId);
  steps.forEach((s, i) => {
    run(
      'INSERT INTO campaign_steps (campaign_id, step_order, delay_days, subject, body) VALUES (?, ?, ?, ?, ?)',
      campaignId,
      i + 1,
      i === 0 ? 0 : s.delay_days,
      s.subject,
      s.body,
    );
  });
}

export function createCampaign(input: CampaignInput, steps: StepInput[]): number {
  return transaction(() => {
    const r = run(
      `INSERT INTO campaigns (name, active, auto_send, daily_limit, min_score, allow_role_emails, allow_guessed_emails,
         deck_url, attach_deck, calendar_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.name,
      input.active,
      input.auto_send,
      input.daily_limit,
      input.min_score,
      input.allow_role_emails,
      input.allow_guessed_emails,
      input.deck_url,
      input.attach_deck,
      input.calendar_url,
    );
    writeSteps(r.lastInsertRowid, steps);
    return r.lastInsertRowid;
  });
}

export function updateCampaign(id: number, input: CampaignInput, steps: StepInput[]): void {
  transaction(() => {
    run(
      `UPDATE campaigns SET name = ?, active = ?, auto_send = ?, daily_limit = ?, min_score = ?, allow_role_emails = ?,
         allow_guessed_emails = ?, deck_url = ?, attach_deck = ?, calendar_url = ?, updated_at = ?
       WHERE id = ?`,
      input.name,
      input.active,
      input.auto_send,
      input.daily_limit,
      input.min_score,
      input.allow_role_emails,
      input.allow_guessed_emails,
      input.deck_url,
      input.attach_deck,
      input.calendar_url,
      nowIso(),
      id,
    );
    writeSteps(id, steps);
    // Leads waiting on a step that no longer exists finish their sequence.
    run(
      `UPDATE leads SET next_step = NULL, next_send_at = NULL, updated_at = ?
       WHERE campaign_id = ? AND next_step IS NOT NULL AND next_step > ?`,
      nowIso(),
      id,
      steps.length,
    );
  });
}

export function setCampaignDeck(id: number, file: string | null, originalName: string | null): void {
  const existing = getCampaign(id);
  const publicId = file ? existing?.deck_public_id || randomId(12) : null;
  run(
    'UPDATE campaigns SET deck_file = ?, deck_file_name = ?, deck_public_id = ?, updated_at = ? WHERE id = ?',
    file,
    originalName,
    publicId,
    nowIso(),
    id,
  );
}

export function deleteCampaign(id: number): void {
  transaction(() => {
    run('UPDATE leads SET next_step = NULL, next_send_at = NULL WHERE campaign_id = ?', id);
    run('DELETE FROM campaigns WHERE id = ?', id);
  });
}

export interface CampaignCounts {
  campaign_id: number;
  sent: number;
  queued: number;
  replied: number;
}

export function campaignCounts(): Map<number, CampaignCounts> {
  const sent = all<{ campaign_id: number; sent: number }>(
    "SELECT campaign_id, COUNT(*) AS sent FROM messages WHERE status = 'sent' AND campaign_id IS NOT NULL GROUP BY campaign_id",
  );
  const leads = all<{ campaign_id: number; queued: number; replied: number }>(
    `SELECT campaign_id, SUM(next_step IS NOT NULL) AS queued, SUM(status = 'replied') AS replied
     FROM leads WHERE campaign_id IS NOT NULL GROUP BY campaign_id`,
  );
  const map = new Map<number, CampaignCounts>();
  for (const s of sent) map.set(s.campaign_id, { campaign_id: s.campaign_id, sent: s.sent, queued: 0, replied: 0 });
  for (const l of leads) {
    const cur = map.get(l.campaign_id) ?? { campaign_id: l.campaign_id, sent: 0, queued: 0, replied: 0 };
    cur.queued = l.queued;
    cur.replied = l.replied;
    map.set(l.campaign_id, cur);
  }
  return map;
}
