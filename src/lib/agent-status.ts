import type { Heartbeat } from './agent/runner';
import { getSettings, getState } from './repo/settings';

export type AgentState = 'running' | 'paused' | 'standby' | 'offline';

export function agentStatus(): { state: AgentState; heartbeat: Heartbeat | null; label: string } {
  const hb = getState<Heartbeat | null>('worker_heartbeat', null);
  const paused = getSettings().agent_paused;
  const fresh = hb && hb.status !== 'stopped' && Date.now() - new Date(hb.at).getTime() < 60_000;
  if (!fresh) return { state: 'offline', heartbeat: hb, label: paused ? 'Offline (paused)' : 'Offline' };
  if (hb.status === 'paused' || paused) return { state: 'paused', heartbeat: hb, label: 'Paused' };
  if (hb.status === 'waiting-for-lock') return { state: 'standby', heartbeat: hb, label: 'Standby' };
  return { state: 'running', heartbeat: hb, label: 'Running' };
}
