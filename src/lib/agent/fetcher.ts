import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import robotsParser from 'robots-parser';
import { config } from '../env';
import { getSettings } from '../repo/settings';
import { sleep } from '../util';

// HTTP access for the agent: blocks private-network targets (SSRF), enforces
// size/time limits, respects robots.txt and spaces out requests per host.

const blockList = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  blockList.addSubnet(addr, prefix, 'ipv4');
}
for (const [addr, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) {
  blockList.addSubnet(addr, prefix, 'ipv6');
}

export function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return blockList.check(address, 'ipv4');
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return blockList.check(mapped[1], 'ipv4');
    return blockList.check(address, 'ipv6');
  }
  return false;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

function guardedLookup(hostname: string, options: dns.LookupOptions, callback: LookupCallback) {
  dns.lookup(hostname, { all: true, family: options?.family ?? 0 }, (err, addresses) => {
    if (err) return callback(err, '');
    if (!config.allowPrivateNetwork()) {
      const bad = addresses.find((a) => isPrivateAddress(a.address));
      if (bad) {
        const e: NodeJS.ErrnoException = new Error(`Blocked request to private address ${bad.address} (${hostname})`);
        e.code = 'EPRIVATE';
        return callback(e, '');
      }
    }
    if (options?.all) return callback(null, addresses);
    const first = addresses[0];
    if (!first) return callback(Object.assign(new Error(`No address for ${hostname}`), { code: 'ENOTFOUND' }), '');
    callback(null, first.address, first.family);
  });
}

const dispatcher = new Agent({
  connect: { lookup: guardedLookup as unknown as net.LookupFunction, timeout: 10_000 },
  headersTimeout: 15_000,
  bodyTimeout: 20_000,
} as ConstructorParameters<typeof Agent>[0]);

export function userAgent(): string {
  const s = getSettings();
  if (s.crawler_user_agent) return s.crawler_user_agent;
  const contact = s.sender_website || (s.sender_email ? `mailto:${s.sender_email}` : '');
  return `LeadAgentBot/1.0${contact ? ` (+${contact})` : ''}`;
}

export class FetchError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface FetchResult {
  url: string;
  status: number;
  contentType: string;
  text: string;
  headers: Headers;
}

export interface FetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Accept any status instead of throwing on >= 400. */
  allowErrorStatus?: boolean;
}

function assertSafeUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchError(`Invalid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchError(`Unsupported protocol in ${raw}`);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!config.allowPrivateNetwork()) {
    if (net.isIP(host) && isPrivateAddress(host)) throw new FetchError(`Blocked private address ${host}`);
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
      throw new FetchError(`Blocked local host ${host}`);
    }
  }
  if (url.username || url.password) throw new FetchError('URLs with credentials are not allowed');
  return url;
}

async function readLimited(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      chunks.push(value.subarray(0, value.byteLength - (total - maxBytes)));
      break;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function decode(bytes: Uint8Array, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase();
  try {
    return new TextDecoder(charset && charset !== 'utf8' ? charset : 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** Fetch with SSRF protection, manual redirect validation, timeouts and a body size cap. */
export async function safeFetch(rawUrl: string, opts: FetchOptions = {}): Promise<FetchResult> {
  const maxRedirects = opts.maxRedirects ?? 5;
  let current = assertSafeUrl(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
    try {
      const res = await undiciFetch(current, {
        method: opts.method ?? 'GET',
        headers: {
          'user-agent': userAgent(),
          accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5',
          'accept-language': 'en;q=0.9,*;q=0.5',
          ...opts.headers,
        },
        body: opts.body,
        redirect: 'manual',
        signal: controller.signal,
        dispatcher,
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel();
        current = assertSafeUrl(new URL(res.headers.get('location')!, current).toString());
        continue;
      }
      const contentType = res.headers.get('content-type') ?? '';
      const bytes = await readLimited(res.body as ReadableStream<Uint8Array> | null, opts.maxBytes ?? 2_000_000);
      const text = decode(bytes, contentType);
      if (res.status >= 400 && !opts.allowErrorStatus) {
        throw new FetchError(`HTTP ${res.status} for ${current.toString()}`, res.status);
      }
      return { url: current.toString(), status: res.status, contentType, text, headers: res.headers as unknown as Headers };
    } catch (err) {
      if (err instanceof FetchError) throw err;
      const name = (err as Error)?.name;
      if (name === 'AbortError') throw new FetchError(`Timed out fetching ${current.toString()}`);
      const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
      throw new FetchError(`${cause?.code ?? name ?? 'Error'}: ${cause?.message ?? (err as Error)?.message ?? err}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new FetchError(`Too many redirects for ${rawUrl}`);
}

// ------------------------------------------------------------ politeness

const lastHit = new Map<string, number>();

/** Waits until at least `minIntervalMs` has passed since the previous request to `key`. */
export async function throttle(key: string, minIntervalMs: number): Promise<void> {
  for (;;) {
    const last = lastHit.get(key) ?? 0;
    const wait = last + minIntervalMs - Date.now();
    if (wait <= 0) break;
    await sleep(wait);
  }
  lastHit.set(key, Date.now());
}

interface RobotsEntry {
  robots: ReturnType<typeof robotsParser> | null;
  disallowAll: boolean;
  fetchedAt: number;
}

const robotsCache = new Map<string, RobotsEntry>();
const ROBOTS_TTL = 6 * 3600_000;

async function robotsFor(origin: string): Promise<RobotsEntry> {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < ROBOTS_TTL) return cached;
  let entry: RobotsEntry;
  try {
    const res = await safeFetch(`${origin}/robots.txt`, { maxBytes: 500_000, timeoutMs: 8_000, allowErrorStatus: true });
    if (res.status >= 500) entry = { robots: null, disallowAll: true, fetchedAt: Date.now() };
    else if (res.status >= 400) entry = { robots: null, disallowAll: false, fetchedAt: Date.now() };
    else entry = { robots: robotsParser(`${origin}/robots.txt`, res.text), disallowAll: false, fetchedAt: Date.now() };
  } catch {
    entry = { robots: null, disallowAll: false, fetchedAt: Date.now() };
  }
  robotsCache.set(origin, entry);
  return entry;
}

export async function robotsAllows(url: string): Promise<{ allowed: boolean; crawlDelayMs: number }> {
  const origin = new URL(url).origin;
  const entry = await robotsFor(origin);
  if (entry.disallowAll) return { allowed: false, crawlDelayMs: 0 };
  if (!entry.robots) return { allowed: true, crawlDelayMs: 0 };
  const ua = userAgent();
  const allowed = entry.robots.isAllowed(url, ua) ?? true;
  const delay = entry.robots.getCrawlDelay(ua);
  return { allowed, crawlDelayMs: delay ? Math.min(delay, 10) * 1000 : 0 };
}

/** Polite page fetch for crawling company websites: robots.txt + per-host spacing. */
export async function politeFetch(url: string, opts: FetchOptions = {}): Promise<FetchResult | null> {
  const { allowed, crawlDelayMs } = await robotsAllows(url);
  if (!allowed) return null;
  await throttle(`host:${new URL(url).host}`, Math.max(1_000, crawlDelayMs));
  return safeFetch(url, opts);
}
