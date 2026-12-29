import { headers } from 'next/headers';
import { redirect, notFound } from 'next/navigation';
import { withRepository } from '@/lib/server/repository';
import { authenticatedUser } from '@/lib/server/auth';
import { rateLimit } from '@/lib/server/security';
import PublicStatus from './public-status';
export const dynamic = 'force-dynamic';
export async function generateMetadata() {
  return { title: 'Qurilma holati', robots: { index: false, follow: false } };
}
export default async function QRPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  if (!/^[a-zA-Z0-9_-]{32}$/.test(token)) notFound();
  const query = await searchParams;
  const request = new Request('http://internal/q/' + token, { headers: await headers() });
  await rateLimit(request, 'PUBLIC_LIMITER');
  const result = await withRepository(async (repo) => {
    const equipment = await repo.publicEquipment(token);
    if (!equipment) return null;
    const user = await authenticatedUser(request, repo, true);
    return { equipment, user };
  });
  if (!result) notFound();
  if (result.user?.workspaceId === result.equipment.workspaceId && query.public !== '1')
    redirect(
      result.equipment.archivedAt
        ? '/?view=archive&modal=archive-equipment&id=' + result.equipment.id
        : '/?modal=equipment&id=' + result.equipment.id,
    );
  const {
    id: _id,
    workspaceId: _workspaceId,
    archivedAt: _archivedAt,
    ...equipment
  } = result.equipment;
  return <PublicStatus initialEquipment={equipment} token={token} />;
}
