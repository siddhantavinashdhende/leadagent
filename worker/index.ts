import { loadEnvFiles } from '../src/lib/load-env';

loadEnvFiles();
process.env.LEAD_AGENT_WORKER = '1';

const { runAgent } = await import('../src/lib/agent/runner');

const controller = new AbortController();
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (controller.signal.aborted) process.exit(1);
    console.log(`\nReceived ${sig}; finishing the current step…`);
    controller.abort();
  });
}

runAgent(controller.signal)
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Agent crashed:', err);
    process.exit(1);
  });
