import { api } from './api';
export async function optimizeImage(
  file: Blob,
  maxDimension = 1600,
  quality = 0.78,
): Promise<Blob> {
  if (file.size > 20 * 1024 * 1024) throw new Error('Rasm 20 MB dan oshmasin');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    if (image.width * image.height > 50000000) throw new Error('Rasm o‘lchami juda katta');
    const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Rasmni tayyorlab bo‘lmadi');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Rasmni tayyorlab bo‘lmadi'))),
        'image/jpeg',
        quality,
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function uploadImage(file: Blob, kind: 'equipment' | 'receipt' | 'avatar') {
  const optimized = await optimizeImage(file, kind === 'avatar' ? 512 : 1600);
  const form = new FormData();
  form.set('image', optimized, `${kind}.jpg`);
  form.set('kind', kind);
  return api<{ id: string; url: string }>('/api/uploads', { method: 'POST', body: form });
}
