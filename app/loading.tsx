import { LoaderCircle } from 'lucide-react';
import { Brand } from '@/components/ui/primitives';
export default function Loading() {
  return (
    <div className="skeleton-shell">
      <div className="skeleton-logo">
        <Brand />
        <LoaderCircle size={20} className="spin" />
      </div>
    </div>
  );
}
