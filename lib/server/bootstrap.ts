import 'server-only';
import type { Repository } from './repository';
import type { Bootstrap, User } from '@/lib/types';
import { cachedSummary } from './cache';
import { isDemo } from './env';

/** Initial signed-in render only. /api/bootstrap does not reload the reference lists. */
export async function initializeApp(repo: Repository, user: User) {
  const [data, catalog, organizationDirectory] = await Promise.all([
    bootstrap(repo, user),
    repo.equipmentCatalog(),
    repo.organizationDirectory(user.workspaceId),
  ]);
  return { data, catalog, organizationDirectory };
}

export async function bootstrap(repo: Repository, user: User): Promise<Bootstrap> {
  const workspace = await repo.getWorkspace(user.workspaceId);
  const [equipment, summary, organizations, spareParts, workers, activity] = await Promise.all([
    repo.listEquipment(user.workspaceId, { limit: 8 }),
    cachedSummary(user.workspaceId, workspace.dataVersion, () => repo.summary(user.workspaceId)),
    repo.organizations(user.workspaceId),
    // One request carries everything the intake suggestions need. Like the
    // organization list, it is cached in the browser and filtered locally.
    repo.spareParts(user.workspaceId),
    user.role === 'admin' ? repo.workers(user.workspaceId) : Promise.resolve([]),
    repo.activity(user.workspaceId),
  ]);
  return {
    user,
    workspace,
    equipment,
    summary,
    organizations,
    spareParts,
    workers,
    activity,
    demo: isDemo(),
  };
}
