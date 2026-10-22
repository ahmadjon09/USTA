import Link from 'next/link';
import { Brand } from '@/components/ui/primitives';
export default function NotFound() {
  return (
    <div className="error-page">
      <Brand />
      <h1>Bu sahifa topilmadi.</h1>
      <p>QR kodni tekshiring yoki ish maydoningizga qayting.</p>
      <Link href="/" className="button button-primary">
        Ish maydoniga qaytish
      </Link>
    </div>
  );
}
