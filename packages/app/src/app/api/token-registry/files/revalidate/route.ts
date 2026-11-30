import { invalidateByTag } from '@vercel/functions';
import { revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';

import { REGISTRY_CACHE_TAG } from '@/app/src/token-registry/registryFiles';

// The token-lists job calls this after each upload. The API drops its cached registry files, and
// the CDN drops the selection and search responses built from them.
export async function POST(request: NextRequest) {
  const secret = process.env.TOKEN_REGISTRY_REVALIDATE_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // The files expire at once, so the CDN's background refresh of a stale response reads the new
  // files instead of the cached old ones.
  revalidateTag(REGISTRY_CACHE_TAG, { expire: 0 });
  await invalidateByTag(REGISTRY_CACHE_TAG);
  return NextResponse.json({ revalidated: true });
}
