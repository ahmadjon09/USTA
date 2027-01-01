import 'server-only';
import { EQUIPMENT_STATUSES, type User } from '@/lib/types';
import { equipmentSchema } from '@/lib/validation';
import { gfmDocument, gfmInline, gfmTable } from './markdown';
import { roleLabel } from '../service';

/**
 * Domain context for the AI, generated from the real schema/enums wherever
 * possible so it cannot go stale silently. Exposed both as the
 * `get_app_context` tool and the `usta://app-context` resource.
 *
 * The Markdown view is GitHub Flavored Markdown: the enumerations that a model
 * has to quote back (statuses, fields, transitions, permissions) are tables, so
 * a connector such as ChatGPT can render them without re-formatting. Every cell
 * goes through `gfmCell`, so a `|` or a line break in a label can never shift a
 * column and break the layout.
 */

export const STATUS_LABELS: Record<string, string> = {
  repairing: 'In repair',
  ready: 'Repaired — waiting for the owner',
  unrepaired: 'Could not be repaired — waiting for the owner',
  returned: 'Returned to the owner',
};

export const KIND_LABELS: Record<string, string> = {
  phone: 'Phone',
  laptop: 'Laptop',
  printer: 'Printer',
  monitor: 'Monitor',
  appliance: 'Home appliance',
  other: 'Other',
};

const FIELD_DESCRIPTIONS: Record<string, string> = {
  name: 'Device name or model (required, at least 2 characters)',
  serialNumber: 'Serial number (optional; leave empty when unknown)',
  ownerName: 'Owner name (optional; leave empty when unknown)',
  phone: 'Owner phone number in +998… format (required)',
  organizationName: 'Organization or institution name (optional)',
  organizationDistrictId: 'District id (optional; take it from get_organization_directory)',
  issue:
    'Fault description in GitHub Flavored Markdown (asked for on every new device; send "" when unknown)',
  photoId: 'Primary photo id',
  photoIds: 'Device photo ids (at most 10)',
  breakdownAt: 'Date the fault occurred (ISO 8601)',
  kind: 'Device kind: phone|laptop|printer|monitor|appliance|other',
  accessories: 'Accessories handed in with the device (cables, chargers, …)',
};

const ADMIN_ONLY = [
  'approve_ai_suggestion / reject_ai_suggestion (accept or discard an AI draft)',
  'create_worker / list_workers / set_worker_active / reset_worker_password / delete_worker',
  'update_workspace_settings',
  'get_statistics',
  'list_audit_log',
  'delete_spare_part / update_spare_part',
  'set_device_contract',
  'District-feed tools (topic*)',
];

const ALL_ROLES = [
  'Devices: list / search / read, intake (create_device), edit, status and repair entries',
  'Attach images (ChatGPT file parameters), archive / unarchive, delete (with confirmation)',
  'Organization and spare-part lists, export, dashboard summary, phone suggestions, QR lookup',
  'Own profile and password, disconnecting this MCP connection',
  'Writing an AI draft (update_device_ai); approving it is admin only',
];

const STATUS_TRANSITIONS: [string, string][] = [
  [
    'repairing → ready',
    'With repair details (set_device_status or record_repair_entry, outcome=repaired)',
  ],
  ['repairing → unrepaired', 'With the reason it could not be repaired (outcome=unrepaired)'],
  [
    'ready / unrepaired → returned',
    'Handing the device back (a handover photo is required when the workspace demands one)',
  ],
  [
    'returned → repairing',
    'The device comes back (record_repair_entry reopens it) — the previous history is kept',
  ],
  [
    'any active status → archive',
    'archive_device, and back with unarchive_device; an archived record cannot be edited',
  ],
];

const RULES: [string, string][] = [
  [
    'Ask, never invent',
    'Every field of a new device is requested from the user; missing values come back as a MISSING_FIELDS list.',
  ],
  [
    'Confirm before writing',
    'No mutating tool is called before the user has explicitly confirmed the exact change in the conversation.',
  ],
  [
    'Repair details',
    'Before a device is marked ready or unrepaired: what was fixed, which parts (name, quantity, price) or "no parts", and a note.',
  ],
  [
    'Several matches',
    'When more than one device matches, the list is shown and the user is asked to choose; never guess.',
  ],
  [
    'Deletion',
    'The affected records are previewed first; nothing is deleted without confirm=true.',
  ],
  [
    'Markdown',
    'Descriptions and notes are GitHub Flavored Markdown (tables, lists, code) and are rendered safely.',
  ],
  [
    'AI draft',
    'model_ai / description_ai are suggestions only; they become part of the record when an admin approves them.',
  ],
];

function schemaFieldRequired(key: string): boolean {
  try {
    const field = (equipmentSchema.shape as Record<string, { isOptional?: () => boolean }>)[key];
    return !(field?.isOptional?.() ?? false);
  } catch {
    return key === 'name' || key === 'phone';
  }
}

export function buildAppContext(actor: User) {
  const isAdmin = actor.role === 'admin';
  const role = actor.role;
  const fields = Object.keys(equipmentSchema.shape).map((key) => ({
    field: key,
    required: schemaFieldRequired(key),
    description: FIELD_DESCRIPTIONS[key] ?? key,
  }));
  const permissions = isAdmin ? [...ALL_ROLES, ...ADMIN_ONLY] : ALL_ROLES;
  const data = {
    app: 'Ustaxona — repair-workshop registry',
    markdown_format: 'GitHub Flavored Markdown (GFM); tables are layout-safe',
    user: {
      id: actor.id,
      full_name: actor.fullName,
      phone: actor.phone,
      role: roleLabel(actor.role),
      role_key: role,
      workspace_id: actor.workspaceId,
    },
    entities: {
      device: {
        fields,
        statuses: EQUIPMENT_STATUSES.map((status) => ({
          value: status,
          label: STATUS_LABELS[status] ?? status,
        })),
        kinds: Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label })),
        photos:
          'photos[] (equipment) and receipts[] (handover photos); photoId/photoUrl — the primary photo',
        archive:
          'archived_at: an archived device disappears from the normal list, is visible with archived=true and must be unarchived before it can be edited',
      },
      repair_entry:
        'One repair visit: fixed (what was fixed, Markdown), parts[] {name, quantity, price}, notes (Markdown), outcome in_progress|repaired|unrepaired. A repeat repair appends a new entry and keeps the old one.',
      organization: 'id, name, districtId; districts and institutions — get_organization_directory',
      spare_part:
        'id, name, usageCount, stockQuantity (null = stock is not tracked), price (in so’m, null = price unknown)',
      user: 'id, fullName, phone, role (admin|worker), active',
      contract: 'District-feed contract: issuedAt, note (admin only)',
    },
    status_transitions: STATUS_TRANSITIONS.map(([transition, rule]) => ({ transition, rule })),
    rules: RULES.map(([name, rule]) => ({ name, rule })),
    your_permissions: {
      role,
      can: permissions,
      admin_only: ADMIN_ONLY,
    },
  };

  const markdown = gfmDocument(
    `# Ustaxona MCP context — ${gfmInline(actor.fullName)} (${gfmInline(data.user.role)})`,
    [
      'Ustaxona is a repair-workshop registry. You act on behalf of the signed-in account above;',
      'every write is attributed to that account and audited.',
    ].join(' '),
    '## Device statuses',
    gfmTable(
      ['Value', 'Meaning'],
      data.entities.device.statuses.map((status) => [`\`${status.value}\``, status.label]),
    ),
    '## Device fields (generated from the schema)',
    gfmTable(
      ['Field', 'Required', 'Description'],
      fields.map((field) => [
        `\`${field.field}\``,
        field.required ? 'yes' : 'no',
        field.description,
      ]),
    ),
    '## Status transitions',
    gfmTable(['Transition', 'Rule'], STATUS_TRANSITIONS),
    '## Behaviour rules',
    gfmTable(['Rule', 'Detail'], RULES),
    `## Your permissions (${role})`,
    gfmTable(
      ['#', 'Permission'],
      permissions.map((entry, index) => [index + 1, entry]),
    ),
    '## Markdown',
    [
      'Descriptions and notes accept GitHub Flavored Markdown (headings, lists, `code`, **emphasis**,',
      'links and tables). Tool responses carry a `markdown` field with the same data as GFM —',
      'show it as is instead of retyping values. The full JSON version is in `get_app_context`.',
    ].join(' '),
  );

  return { data, markdown, text: markdown };
}
