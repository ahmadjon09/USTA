'use client';
import { useEffect, useState } from 'react';
import type { PublicEquipment } from '@/lib/types';
import { api } from '@/lib/client/api';
import { PublicStatusView } from '@/components/public-status-view';

export default function PublicStatus({
  initialEquipment,
  token,
}: {
  initialEquipment: PublicEquipment;
  token: string;
}) {
  const [equipment, setEquipment] = useState(initialEquipment);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine)
        api<PublicEquipment>('/api/public/' + token, { signal: controller.signal })
          .then(setEquipment)
          .catch(() => {});
    }, 60000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [token]);
  return <PublicStatusView equipment={equipment} token={token} />;
}
