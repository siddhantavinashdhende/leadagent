import { agentStatus } from '@/lib/agent-status';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const status = agentStatus();
    return Response.json({ ok: true, agent: status.state, lastHeartbeat: status.heartbeat?.at ?? null });
  } catch (err) {
    return Response.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
