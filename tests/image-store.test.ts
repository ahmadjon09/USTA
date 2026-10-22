import { describe, it, expect } from 'vitest';
import { placeholderUrl, r2Key, readUploadImage, storeImage } from '@/lib/server/image-store';
import type { Upload } from '@/lib/types';

// Node has no Cloudflare bindings, so these tests cover exactly the path a
// deployment without R2 and without IMGBB_API_KEY takes: the D1 row itself.
const jpeg = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]);

describe('image storage', () => {
  it('keeps the bytes in D1 when no R2 binding or imgbb key exists', async () => {
    const stored = await storeImage({
      id: 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee',
      workspaceId: 'ffffffff-1111-4111-8111-ffffffffffff',
      bytes: jpeg,
      mime: 'image/jpeg',
      kind: 'equipment',
    });
    expect(stored).toMatchObject({
      storage: 'd1',
      path: '/api/images/eeeeeeee-1111-4111-8111-eeeeeeeeeeee',
      url: placeholderUrl('eeeeeeee-1111-4111-8111-eeeeeeeeeeee'),
    });
    const upload: Upload = {
      id: 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee',
      workspaceId: 'ffffffff-1111-4111-8111-ffffffffffff',
      ownerId: 'ffffffff-1111-4111-8111-ffffffffffff',
      kind: 'equipment',
      mime: 'image/jpeg',
      size: jpeg.length,
      url: stored.url,
      path: stored.path,
      data: stored.data,
      storage: stored.storage,
    };
    const read = await readUploadImage(upload);
    expect(read?.mime).toBe('image/jpeg');
    expect(Array.from(read!.bytes)).toEqual(Array.from(jpeg));
  });

  it('derives a deterministic R2 key and never fetches a placeholder URL', async () => {
    expect(r2Key('ws-1', 'img-2')).toBe('uploads/ws-1/img-2');
    const upload: Upload = {
      id: 'img-2',
      workspaceId: 'ws-1',
      ownerId: 'u',
      kind: 'equipment',
      mime: 'image/jpeg',
      size: 12,
      url: placeholderUrl('img-2'),
      path: '/api/images/img-2',
      storage: 'r2',
    };
    // No bucket in this process: reading must fail cleanly, not hit the network.
    expect(await readUploadImage(upload)).toBeNull();
  });
});
