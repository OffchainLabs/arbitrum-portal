const secretHeader = 'x-bridge-indexer-secret';
const token = /^[A-Za-z0-9_-]{32,256}$/;

export class IndexerUpstreamError extends Error {
  constructor() {
    super('Indexer unavailable');
  }
}

// Used only by Next.js route handlers and their server-side Apollo transport.
export async function fetchBridgeIndexer(base: string, path: string, init?: RequestInit) {
  if (typeof process === 'undefined' || process.release?.name !== 'node') {
    throw new IndexerUpstreamError();
  }

  const configured = new URL(base);
  if (configured.username || configured.password || configured.search || configured.hash) {
    throw new IndexerUpstreamError();
  }
  const target = new URL(base + path);
  if (target.origin !== configured.origin) throw new IndexerUpstreamError();
  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    throw new IndexerUpstreamError();
  }

  const headers = new Headers(init?.headers);
  headers.delete(secretHeader);
  const rawSecrets = process.env.BRIDGE_INDEXER_SECRETS_BY_ORIGIN;
  if (rawSecrets !== undefined) {
    let secrets: unknown;
    try {
      secrets = JSON.parse(rawSecrets);
    } catch {
      throw new IndexerUpstreamError();
    }
    if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets)) {
      throw new IndexerUpstreamError();
    }
    const secret = Object.hasOwn(secrets, target.origin)
      ? (secrets as Record<string, unknown>)[target.origin]
      : undefined;
    if (secret !== undefined) {
      if (target.protocol !== 'https:' || typeof secret !== 'string' || !token.test(secret)) {
        throw new IndexerUpstreamError();
      }
      headers.set(secretHeader, secret);
    }
  }

  let response: Response;
  try {
    response = await fetch(target.href, {
      ...init,
      headers,
      redirect: headers.has(secretHeader) ? 'error' : init?.redirect,
      cache: 'no-store',
    });
  } catch {
    throw new IndexerUpstreamError();
  }
  if (
    response.status === 401 &&
    (headers.has(secretHeader) || response.headers.get('www-authenticate') === 'BridgeIndexer')
  ) {
    throw new IndexerUpstreamError();
  }
  return response;
}
