import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Equipment,
  OrganizationDirectory,
  RepairLog,
  Summary,
  User,
  Workspace,
} from '@/lib/types';
import type { Repository } from '@/lib/server/repository';
import { buildWorkspaceAiSetup, WORKSPACE_AI_FUNCTIONS } from '@/lib/workspace-ai';
import { executeWorkspaceAiTool } from '@/lib/server/workspace-ai';
import { analyzeBreakdowns } from '@/lib/workspace-analytics';
import { normalizeSearch } from '@/lib/search-normalize';

const directory: OrganizationDirectory = {
  districts: [
    { id: 'namangan-shahri', name: 'Namangan shahri' },
    { id: 'chust-tumani', name: 'Chust tumani' },
  ],
  institutions: [
    { id: 'n1', districtId: 'namangan-shahri', name: '1-son poliklinika' },
    { id: 'c1', districtId: 'chust-tumani', name: 'Chust tibbiyot birlashmasi' },
  ],
  saved: [],
};
const user = { id: 'admin', workspaceId: 'workspace-a', role: 'admin' } as User;
const summary = {
  total: 7,
  repairing: 2,
  ready: 1,
  unrepaired: 0,
  returned: 4,
  thisMonth: 5,
  weekReceived: 3,
  weekReturned: 1,
  daily: [],
} as Summary;
const equipment = [
  {
    id: '1',
    name: 'Mindray UZI',
    serialNumber: 'SN-1',
    ownerName: 'Bemor',
    phone: '+998901234567',
    shortId: 'ABC123',
    publicToken: 'token-1',
    accessories: [],
    issue: 'Ekran ishlamayapti',
    kind: 'other',
    status: 'repairing',
    organizationDistrictId: 'namangan-shahri',
    organizationName: '1-son poliklinika',
    createdByName: 'Ahmadjon',
    createdAt: '2026-11-25T08:00:00.000Z',
    orderNumber: '000012',
    version: 3,
    repairNote: '',
    photos: [],
    receipts: [],
  },
  {
    id: '2',
    name: 'EKG apparati',
    issue: 'Ekran qora',
    kind: 'other',
    status: 'returned',
    organizationDistrictId: 'namangan-shahri',
    organizationName: '1-son poliklinika',
    createdByName: 'Ahmadjon',
    createdAt: '2026-11-25T09:00:00.000Z',
    orderNumber: '000011',
    version: 1,
    repairNote: '',
    photos: [],
    receipts: [],
  },
  {
    id: '3',
    name: 'Printer',
    issue: 'Qog‘oz tiqilib qoldi',
    kind: 'printer',
    status: 'ready',
    organizationDistrictId: 'chust-tumani',
    organizationName: 'Chust tibbiyot birlashmasi',
    createdByName: 'Dilshod',
    createdAt: '2026-11-24T09:00:00.000Z',
    orderNumber: '000010',
    version: 2,
    repairNote: '',
    photos: [],
    receipts: [],
  },
] as unknown as Equipment[];
const logs = [
  {
    id: 'l1',
    actorName: 'Ahmadjon',
    action: 'created',
    toStatus: 'repairing',
    equipmentName: 'Mindray UZI',
    orderNumber: '000012',
    createdAt: '2026-11-25T08:00:00.000Z',
  },
  {
    id: 'l2',
    actorName: 'Dilshod',
    action: 'status_changed',
    toStatus: 'returned',
    equipmentName: 'EKG apparati',
    orderNumber: '000011',
    createdAt: '2026-11-25T10:00:00.000Z',
  },
] as RepairLog[];

function makeRepository(enabled = true) {
  return {
    getWorkspace: vi.fn(
      async () => ({ voiceAssistantEnabled: enabled, requireHandoverPhoto: false }) as Workspace,
    ),
    organizationDirectory: vi.fn(async () => directory),
    organizations: vi.fn(async () => [
      {
        id: 'org-1',
        name: '1-son poliklinika',
        districtId: 'namangan-shahri',
        equipmentCount: 2,
      },
    ]),
    findByCode: vi.fn(
      async (_workspaceId: string, code: string) =>
        equipment.find((item) => item.orderNumber === code) ?? null,
    ),
    createEquipment: vi.fn(async () => equipment[0]),
    updateEquipment: vi.fn(async (_user: User, _id: string, input: Record<string, unknown>) => ({
      ...equipment[0],
      ...input,
      id: '1',
      orderNumber: '000012',
    })),
    summary: vi.fn(async () => summary),
    activity: vi.fn(async () => logs),
    listEquipment: vi.fn(
      async (_workspaceId: string, query: { search?: string; limit?: number } = {}) => {
        const needleValue = normalizeSearch(query.search ?? '');
        const items = needleValue
          ? equipment.filter((item) =>
              normalizeSearch(`${item.name} ${item.issue} ${item.orderNumber}`).includes(
                needleValue,
              ),
            )
          : equipment;
        return {
          items: items.slice(0, query.limit ?? 100),
          total: items.length,
          page: 1,
          pageSize: query.limit ?? 100,
        };
      },
    ),
  } as unknown as Repository;
}

function request(name: string, args: Record<string, unknown> = {}) {
  return { callId: 'call-1', name, args };
}

afterEach(() => vi.restoreAllMocks());

describe('workshop AI setup', () => {
  it('exposes read-only analytics tools and the shared creator identity', () => {
    const setup = buildWorkspaceAiSetup('gemini-test-live', directory);
    expect(WORKSPACE_AI_FUNCTIONS.map((tool) => tool.name)).toEqual([
      'get_workspace_summary',
      'get_recent_activity',
      'get_today_intake',
      'get_breakdown_analysis',
      'get_equipment_search',
      'get_organizations',
      'get_organization_devices',
      'get_equipment_by_order',
      'update_equipment',
      'stage_equipment',
      'print_label',
    ]);
    expect(setup.setup.tools[1].functionDeclarations).toHaveLength(11);
    expect(setup.setup.tools[0]).toEqual({ googleSearch: {} });
    expect(setup.setup.systemInstruction.parts[0].text).toContain('Ahmadjon Maxmudov Maksudovich');
    expect(setup.setup.systemInstruction.parts[0].text).toContain(
      "Faqat tool'lardan kelgan ma’lumotga asoslaning",
    );
    expect(setup.setup.systemInstruction.parts[0].text).toContain(
      'Bir gapni yoki tool natijasini ikki marta takrorlamang',
    );
    expect(setup.setup.systemInstruction.parts[0].text).toContain(
      'Imlo va tinish belgilariga e’tibor bering',
    );
    expect(setup.setup.systemInstruction.parts[0].text).toContain('T.T.B., S.V.P., O.P.P.');
  });
});

describe('breakdown analysis', () => {
  it('groups failures by district, organization, device and spoken problem', () => {
    const analysis = analyzeBreakdowns(equipment, directory);
    expect(analysis.total).toBe(3);
    expect(analysis.topDistricts[0]).toMatchObject({ name: 'Namangan shahri', count: 2 });
    expect(analysis.topOrganizations[0]).toMatchObject({ name: '1-son poliklinika', count: 2 });
    expect(analysis.topIssues).toEqual([
      expect.objectContaining({ name: 'Ekran / displey', count: 2 }),
      expect.objectContaining({ name: 'Bosma / qog‘oz mexanizmi', count: 1 }),
    ]);
    expect(analysis.topKinds[0]).toMatchObject({ name: 'Boshqa qurilma', count: 2 });
  });
});

describe('workshop AI tools', () => {
  it('is blocked when the workspace disables voice AI', async () => {
    await expect(
      executeWorkspaceAiTool(makeRepository(false), user, request('get_workspace_summary')),
    ).rejects.toMatchObject({ status: 403, code: 'VOICE_ASSISTANT_DISABLED' });
  });

  it('reports summary, today intake with names and recent actor actions', async () => {
    const repo = makeRepository();
    const stats = await executeWorkspaceAiTool(repo, user, request('get_workspace_summary'));
    expect(stats.result).toMatchObject({ jami: 7, tuzatilayotgan: 2, topshirildi: 4 });

    const intake = await executeWorkspaceAiTool(repo, user, request('get_today_intake'));
    expect(repo.listEquipment).toHaveBeenCalledWith(
      user.workspaceId,
      expect.objectContaining({ created: 'today' }),
    );
    expect(intake.result?.qurilmalar).toEqual([
      expect.objectContaining({ kimQabulQildi: 'Ahmadjon', qurilma: 'Mindray UZI' }),
      expect.any(Object),
      expect.any(Object),
    ]);

    const activity = await executeWorkspaceAiTool(
      repo,
      user,
      request('get_recent_activity', { limit: 1 }),
    );
    expect(activity.result?.harakatlar).toEqual([
      expect.objectContaining({ kim: 'Ahmadjon', nimaQildi: 'qurilmani qabul qildi' }),
    ]);
  });

  it('returns the aggregated breakdown and rejects empty searches', async () => {
    const repo = makeRepository();
    const breakdown = await executeWorkspaceAiTool(repo, user, request('get_breakdown_analysis'));
    expect(breakdown.result).toMatchObject({
      jami: 3,
      tumanlar: expect.arrayContaining([
        expect.objectContaining({ name: 'Namangan shahri', count: 2 }),
      ]),
      nosozlikTurlari: expect.arrayContaining([
        expect.objectContaining({ name: 'Ekran / displey', count: 2 }),
      ]),
    });

    const invalid = await executeWorkspaceAiTool(repo, user, request('get_equipment_search'));
    expect(invalid.ok).toBe(false);
  });

  it('lists organizations and lets the model search devices inside one', async () => {
    const repo = makeRepository();
    const organizations = await executeWorkspaceAiTool(
      repo,
      user,
      request('get_organizations', { query: 'poliklinika' }),
    );
    expect(organizations.result?.tashkilotlar).toEqual([
      expect.objectContaining({ name: '1-son poliklinika', qurilmaSoni: 2, manba: 'saved' }),
    ]);

    const devices = await executeWorkspaceAiTool(
      repo,
      user,
      request('get_organization_devices', {
        organization_name: '1-son poliklinika',
        query: 'EKG',
      }),
    );
    expect(devices.result).toMatchObject({
      tashkilot: '1-son poliklinika',
      soni: 1,
      qurilmalar: [expect.objectContaining({ buyurtma: '000011', qurilma: 'EKG apparati' })],
    });
  });

  it('opens an order by number and edits status/note with a version check', async () => {
    const repo = makeRepository();
    const opened = await executeWorkspaceAiTool(
      repo,
      user,
      request('get_equipment_by_order', { code: '000012' }),
    );
    expect(opened.result).toMatchObject({
      equipment_id: '1',
      buyurtma: '000012',
      version: 3,
      holat: 'repairing',
    });

    const updated = await executeWorkspaceAiTool(
      repo,
      user,
      request('update_equipment', {
        code: '000012',
        version: 3,
        status: 'ready',
        repair_note: 'Ekran almashtirildi',
      }),
    );
    expect(updated).toMatchObject({
      ok: true,
      result: expect.objectContaining({ saved: true, equipment_id: '1', holat: 'ready' }),
    });
    expect(repo.updateEquipment).toHaveBeenCalledWith(
      user,
      '1',
      expect.objectContaining({ version: 3, status: 'ready', repairNote: 'Ekran almashtirildi' }),
    );

    const stale = await executeWorkspaceAiTool(
      repo,
      user,
      request('update_equipment', { code: '000012', version: 1, status: 'ready' }),
    );
    expect(stale.ok).toBe(false);
  });

  it('refuses to hand over without the required photo', async () => {
    const repo = makeRepository();
    vi.mocked(repo.getWorkspace).mockResolvedValue({
      voiceAssistantEnabled: true,
      requireHandoverPhoto: true,
    } as Workspace);
    const result = await executeWorkspaceAiTool(
      repo,
      user,
      request('update_equipment', { code: '000012', version: 3, status: 'returned' }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('Topshirish rasmi majburiy');
    expect(result.result).toMatchObject({ equipment_id: '1', talab: 'topshirish_rasmi' });
    expect(repo.updateEquipment).not.toHaveBeenCalled();
  });

  it('finds equipment by name and exposes its id for opening', async () => {
    const repo = makeRepository();
    const result = await executeWorkspaceAiTool(
      repo,
      user,
      request('get_equipment_search', { query: 'Mindray UZI' }),
    );
    expect(result.result?.qurilmalar).toEqual([
      expect.objectContaining({ equipment_id: '1', qurilma: 'Mindray UZI' }),
    ]);
  });

  it('stages new equipment without saving and prints only after consent', async () => {
    const repo = makeRepository();
    const staged = await executeWorkspaceAiTool(
      repo,
      user,
      request('stage_equipment', {
        name: 'Mindray DP-10',
        phone: '901234567',
        organizationName: '1-son poliklinika',
        issue: 'Ekran ishlamayapti',
      }),
    );
    expect(staged).toMatchObject({
      ok: true,
      result: { requiresConfirmation: true, saved: false },
    });
    expect(staged.result?.draft).toMatchObject({
      name: 'Mindray DP-10',
      phone: '+998901234567',
    });
    expect(repo.createEquipment).not.toHaveBeenCalled();

    const denied = await executeWorkspaceAiTool(
      repo,
      user,
      request('print_label', { code: '000012', confirm: false }),
    );
    expect(denied.ok).toBe(false);

    const printed = await executeWorkspaceAiTool(
      repo,
      user,
      request('print_label', { code: '000012', confirm: true }),
    );
    expect(printed).toMatchObject({
      ok: true,
      result: {
        print: {
          orderNumber: '000012',
          shortId: 'ABC123',
          publicToken: 'token-1',
          phone: '+998 90 123 45 67',
        },
        saqlangan: false,
      },
    });

    const draftPrint = await executeWorkspaceAiTool(
      repo,
      user,
      request('print_label', { name: 'Yangi aparat', phone: '901111111', confirm: true }),
    );
    expect(draftPrint.result?.print).toMatchObject({ shortId: 'YANGI', name: 'Yangi aparat' });
  });
});
