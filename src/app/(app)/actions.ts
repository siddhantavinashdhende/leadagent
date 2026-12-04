'use server';

import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/auth';
import { logActivity } from '@/lib/repo/activity';
import { getSettings, saveSettings } from '@/lib/repo/settings';

export async function toggleAgent(): Promise<void> {
  await requireAuth();
  const paused = !getSettings().agent_paused;
  saveSettings({ agent_paused: paused });
  logActivity('system', paused ? 'Agent paused from the dashboard.' : 'Agent resumed from the dashboard.');
  revalidatePath('/', 'layout');
}
