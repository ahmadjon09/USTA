import { Suspense } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import ServiceApp from '@/components/service-app';
import { withRepository } from '@/lib/server/repository';
import { authenticatedUser } from '@/lib/server/auth';
import { bootstrap } from '@/lib/server/bootstrap';
export const dynamic = 'force-dynamic';
export default async function HomePage() {
  const request = new Request('http://internal/', { headers: await headers() });
  const data = await withRepository(async (repo) => {
    const user = await authenticatedUser(request, repo, true);
    if (!user) return null;
    return bootstrap(repo, user);
  });
  if (!data) redirect('/login');
  return (
    <Suspense fallback={<div className="skeleton-shell">Yuklanmoqda…</div>}>
      <ServiceApp initialData={data} />
    </Suspense>
  );
}
