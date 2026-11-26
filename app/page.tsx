import { Suspense } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import ServiceApp from '@/components/service-app';
import { OrganizationDirectoryProvider } from '@/components/organization-directory-provider';
import { VoiceAssistantProvider } from '@/components/voice-assistant-provider';
import { withRepository } from '@/lib/server/repository';
import { authenticatedUser } from '@/lib/server/auth';
import { initializeApp } from '@/lib/server/bootstrap';
export const dynamic = 'force-dynamic';
export default async function HomePage() {
  const request = new Request('http://internal/', { headers: await headers() });
  const initial = await withRepository(async (repo) => {
    const user = await authenticatedUser(request, repo, true);
    if (!user) return null;
    return initializeApp(repo, user);
  });
  if (!initial) redirect('/login');
  return (
    <Suspense fallback={<div className="skeleton-shell">Yuklanmoqda…</div>}>
      <OrganizationDirectoryProvider
        key={initial.data.workspace.id}
        initial={initial.organizationDirectory}
      >
        <VoiceAssistantProvider>
          <ServiceApp initialData={initial.data} equipmentCatalog={initial.catalog} />
        </VoiceAssistantProvider>
      </OrganizationDirectoryProvider>
    </Suspense>
  );
}
