import fs from 'node:fs';
import path from 'node:path';
import { config } from '@/lib/env';
import { getCampaignByDeckId } from '@/lib/repo/campaigns';

const TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.key': 'application/vnd.apple.keynote',
};

// Public, unguessable link to an uploaded pitch deck.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-f0-9]{16,64}$/.test(id)) return new Response('Not found', { status: 404 });
  const campaign = getCampaignByDeckId(id);
  if (!campaign?.deck_file) return new Response('Not found', { status: 404 });
  const file = path.resolve(config.uploadDir(), campaign.deck_file);
  if (!file.startsWith(path.resolve(config.uploadDir())) || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
  const ext = path.extname(file).toLowerCase();
  const name = (campaign.deck_file_name || `deck${ext}`).replace(/[^\w.\- ]+/g, '_');
  return new Response(fs.readFileSync(file), {
    headers: {
      'content-type': TYPES[ext] ?? 'application/octet-stream',
      'content-disposition': `${ext === '.pdf' ? 'inline' : 'attachment'}; filename="${name}"`,
      'cache-control': 'private, max-age=300',
      'x-robots-tag': 'noindex',
    },
  });
}
