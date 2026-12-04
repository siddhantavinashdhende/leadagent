import os from 'node:os';
import { config } from '../env';
import { logActivity, pruneActivity } from '../repo/activity';
import { dueProfiles } from '../repo/profiles';
import { getSettings, getState, setState } from '../repo/settings';
import { errorMessage, sleep } from '../util';
import { processAnalysisQueue } from './analyze';
import { processCrawlQueue, processResolveQueue } from './crawl';
import { runDueDiscovery } from './discover';
import { checkInbox } from './inbox';
import { processOutbox } from './outreach';
import { processPeopleQueue } from './people';

// The always-on loop: discover → research → score → send → watch the inbox.

export interface Heartbeat {
  at: string;
  pid: number;
  host: string;
  status: 'running' | 'paused' | 'waiting-for-lock' | 'stopped';
  startedAt: string;
}

const instance = `${os.hostname()}:${process.pid}`;

function acquireLock(): boolean {
  const lock = getState<{ owner: string; at: string } | null>('worker_lock', null);
  const stale = !lock || Date.now() - new Date(lock.at).getTime() > 90_000;
  if (lock && lock.owner !== instance && !stale) return false;
  setState('worker_lock', { owner: instance, at: new Date().toISOString() });
  return true;
}

async function step(name: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    logActivity('system', `${name} step failed: ${errorMessage(err)}`, { level: 'error' });
  }
}

export async function runAgent(signal: AbortSignal): Promise<void> {
  const startedAt = new Date().toISOString();
  const beat = (status: Heartbeat['status']) =>
    setState('worker_heartbeat', { at: new Date().toISOString(), pid: process.pid, host: os.hostname(), status, startedAt } satisfies Heartbeat);

  // Heartbeat on a timer so long steps (crawling, AI calls) never make the agent look offline.
  let status: Heartbeat['status'] = 'running';
  const timer = setInterval(() => {
    try {
      beat(status);
      if (status !== 'waiting-for-lock') acquireLock();
    } catch {
      /* database busy; next beat will retry */
    }
  }, 15_000);
  timer.unref();

  let discovery: Promise<void> | null = null;
  let inbox: Promise<void> | null = null;
  let lastInbox = 0;
  let lastPrune = 0;
  let announcedLockWait = false;

  logActivity('system', `Agent started (pid ${process.pid}).`);
  while (!signal.aborted) {
    if (!acquireLock()) {
      status = 'waiting-for-lock';
      beat(status);
      if (!announcedLockWait) {
        logActivity('system', 'Another agent process is already running; this one is standing by.', { level: 'warn' });
        announcedLockWait = true;
      }
      await sleep(15_000);
      continue;
    }
    const settings = getSettings();
    if (settings.agent_paused) {
      status = 'paused';
      beat(status);
      await sleep(5_000);
      continue;
    }
    status = 'running';
    beat(status);

    // Discovery and inbox checks can take minutes, so they run in the background.
    if (!discovery) {
      const due = dueProfiles();
      if (due.length) {
        discovery = step('Discovery', () => runDueDiscovery(due)).finally(() => {
          discovery = null;
        });
      }
    }
    if (!inbox && config.imapConfigured() && Date.now() - lastInbox > 5 * 60_000) {
      lastInbox = Date.now();
      inbox = step('Inbox', checkInbox).finally(() => {
        inbox = null;
      });
    }

    await step('Website lookup', () => processResolveQueue(2));
    await step('Website research', () => processCrawlQueue(4));
    await step('Lead scoring', () => processAnalysisQueue(4));
    await step('People search', () => processPeopleQueue(2));
    await step('Outbox', processOutbox);

    if (Date.now() - lastPrune > 3600_000) {
      lastPrune = Date.now();
      pruneActivity();
    }
    await sleep(config.agentTickMs());
  }
  clearInterval(timer);
  await Promise.allSettled([discovery, inbox].filter(Boolean) as Promise<void>[]);
  beat('stopped');
  setState('worker_lock', null);
  logActivity('system', 'Agent stopped.');
}
