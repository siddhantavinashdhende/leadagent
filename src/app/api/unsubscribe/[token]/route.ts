import { verifySignedValue } from '@/lib/secret';
import { unsubscribe } from '@/lib/unsubscribe';

// RFC 8058 one-click unsubscribe: mail providers POST here directly from the inbox UI.
export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const email = verifySignedValue(decodeURIComponent(token));
  if (!email) return new Response('Invalid link', { status: 400 });
  unsubscribe(email);
  return new Response('Unsubscribed', { status: 200, headers: { 'content-type': 'text/plain' } });
}

export async function GET(request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  return Response.redirect(new URL(`/unsubscribe/${token}`, request.url), 303);
}
