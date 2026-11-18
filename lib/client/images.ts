import { api } from './api';
import { optimizeImage } from './image-prepare';

export { optimizeImage, validateImageFile } from './image-prepare';

export async function uploadImage(file: Blob, kind: 'equipment' | 'receipt' | 'avatar') {
  const optimized = await optimizeImage(file, kind === 'avatar' ? 512 : 1600);
  const form = new FormData();
  form.set('image', optimized, `${kind}.jpg`);
  form.set('kind', kind);
  return api<{ id: string; url: string }>('/api/uploads', { method: 'POST', body: form });
}
