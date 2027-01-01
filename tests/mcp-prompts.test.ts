import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { readSchema } from './d1-harness';
import { createD1Shim } from './d1-shim';
import { createD1Repository } from '@/lib/server/d1-repository';
import { createMcpServer } from '@/lib/server/mcp/server';
import type { D1Database } from '@/lib/server/env';
import type { User } from '@/lib/types';

/**
 * Prompt audit for the MCP server.
 *
 * The connector is only as strict as its prompts, so the contract is asserted
 * here instead of being left to review:
 *
 * 1. every tool has a title and a description, written in English (no Uzbek
 *    Latin or Cyrillic text may reach the model);
 * 2. every tool that changes data demands the user's explicit confirmation in
 *    its description — the destructive ones additionally describe the two-step
 *    preview -> confirm protocol the server enforces;
 * 3. every tool publishes an output schema whose `markdown` property carries
 *    the payload as GitHub Flavored Markdown;
 * 4. the server instructions state the confirmation rule themselves;
 * 5. responses really do carry layout-safe GFM tables: within one table every
 *    row has the same number of unescaped pipes, so no row can shift a column.
 */

const WORKSPACE = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const ADMIN = 'b2b2b2b2-2222-4222-8222-b2b2b2b2b2b2';
const ORIGIN = 'https://xolt.uz';

/** Letters that only occur in Uzbek/Russian text, plus the Uzbek okina. */
const NON_ENGLISH = /[\u0400-\u04FF‘’]/;
const UZBEK_WORDS =
  /\b(qurilma|qabul|holat|tasdiq|topilmadi|kerak|so[‘’]rang|maydon|o[‘’]chir|arxiv|xodim|parol|ehtiyot|ta[‘’]mir|tashkilot|tuman)\b/i;

const unescapedPipes = (line: string) => (line.match(/(?<!\\)\|/g) ?? []).length;

interface ToolDefinition {
  name: string;
  title?: string;
  description?: string;
  annotations?: { readOnlyHint?: boolean };
  inputSchema?: { properties?: Record<string, { description?: string }> };
  outputSchema?: { properties?: Record<string, unknown> };
}

let shim: ReturnType<typeof createD1Shim>;
let db: D1Database;
let repo: ReturnType<typeof createD1Repository>;
let admin: User;

async function rpc(payload: unknown, actor?: User) {
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createMcpServer({
    repo,
    workspaceId: WORKSPACE,
    origin: ORIGIN,
    actor: actor ?? admin,
    scope: 'mcp:read mcp:write',
    clientId: 'mcp-test-client',
    clientName: 'ChatGPT',
  });
  await server.connect(transport);
  const response = await transport.handleRequest(
    new Request(ORIGIN + '/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(payload),
    }),
  );
  return JSON.parse(await response.text()) as {
    result?: {
      instructions?: string;
      tools?: ToolDefinition[];
      content?: { type: string; text?: string }[];
      structuredContent?: Record<string, unknown>;
    };
  };
}

let nextId = 1;
const callTool = async (name: string, args: Record<string, unknown> = {}, actor?: User) => {
  const response = await rpc(
    { jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } },
    actor,
  );
  const block = response.result?.content?.find((item) => item.type === 'text');
  return {
    payload: (block?.text ? JSON.parse(block.text) : {}) as Record<string, unknown>,
    structured: response.result?.structuredContent ?? null,
  };
};

beforeAll(async () => {
  shim = createD1Shim();
  db = shim.database;
  shim.apply(readSchema());
  const now = new Date().toISOString();
  for (const statement of [
    `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at) VALUES
      ('${WORKSPACE}','Beta servis','Toshkent',0,1,'${now}')`,
    `INSERT INTO workspace_counters(workspace_id,last_order) VALUES('${WORKSPACE}',0)`,
    `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at) VALUES
      ('${ADMIN}','${WORKSPACE}','Beta Admin','+998902220011','x','admin',1,'${now}','${now}')`,
  ])
    await db.prepare(statement).run();
  repo = createD1Repository(db);
  admin = (await repo.getUser(ADMIN))!;
});

afterAll(() => shim?.dispose());

describe('MCP prompt audit', () => {
  let tools: ToolDefinition[] = [];
  let instructions = '';

  beforeAll(async () => {
    const initialized = await rpc({
      jsonrpc: '2.0',
      id: nextId++,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'prompt-audit', version: '1.0.0' },
      },
    });
    instructions = initialized.result?.instructions ?? '';
    const listed = await rpc({ jsonrpc: '2.0', id: nextId++, method: 'tools/list', params: {} });
    tools = listed.result?.tools ?? [];
  });

  it('exposes the full tool set', () => {
    expect(tools.length).toBeGreaterThanOrEqual(40);
    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['get_app_context', 'create_device', 'delete_device']),
    );
  });

  it('writes every title, description and field description in English', () => {
    for (const tool of tools) {
      expect(tool.title, `${tool.name} title`).toBeTruthy();
      expect(tool.description, `${tool.name} description`).toBeTruthy();
      expect(tool.title, `${tool.name} title language`).not.toMatch(NON_ENGLISH);
      expect(tool.description, `${tool.name} description language`).not.toMatch(NON_ENGLISH);
      for (const [field, property] of Object.entries(tool.inputSchema?.properties ?? {})) {
        expect(property.description, `${tool.name}.${field} language`).not.toMatch(NON_ENGLISH);
      }
    }
    expect(instructions).not.toMatch(NON_ENGLISH);
    expect(instructions).not.toMatch(UZBEK_WORDS);
  });

  it('requires explicit user confirmation in the description of every mutating tool', () => {
    const mutating = tools.filter((tool) => tool.annotations?.readOnlyHint === false);
    expect(mutating.length).toBeGreaterThanOrEqual(20);
    for (const tool of mutating) {
      expect(tool.description, `${tool.name} must demand confirmation`).toMatch(/confirm/i);
      expect(tool.description, `${tool.name} must demand the user's confirmation`).toMatch(
        /user's explicit confirmation/i,
      );
      expect(tool.description, `${tool.name} must open with its mutation class`).toMatch(
        /^(Mutating|Destructive)\b/,
      );
    }
  });

  it('describes the two-step preview protocol on every destructive tool', () => {
    const destructive = tools.filter(
      (tool) => tool.annotations?.readOnlyHint === false && tool.name.startsWith('delete_'),
    );
    expect(destructive.map((tool) => tool.name)).toEqual([
      'delete_device',
      'delete_spare_part',
      'delete_worker',
    ]);
    for (const tool of destructive) {
      expect(tool.description).toMatch(/confirm=false/);
      expect(tool.description).toMatch(/confirm=true/);
      expect(tool.description).toMatch(/preview/i);
    }
  });

  it('keeps read tools free of any confirmation wording', () => {
    for (const tool of tools.filter((item) => item.annotations?.readOnlyHint !== false)) {
      expect(tool.description, `${tool.name} is read-only`).toMatch(/^Read-only/);
    }
  });

  it('publishes an output schema with a markdown property on every tool', () => {
    for (const tool of tools) {
      expect(tool.outputSchema, `${tool.name} outputSchema`).toBeTruthy();
      expect(tool.outputSchema?.properties?.markdown, `${tool.name} markdown output`).toBeTruthy();
    }
  });

  it('documents the payload fields of the core tools, not only the envelope', () => {
    const properties = (name: string) =>
      Object.keys(tools.find((tool) => tool.name === name)?.outputSchema?.properties ?? {});
    expect(properties('list_devices')).toEqual(
      expect.arrayContaining(['devices', 'total', 'count', 'has_more', 'markdown', 'ok', 'error']),
    );
    expect(properties('get_device')).toEqual(
      expect.arrayContaining(['id', 'order_number', 'name', 'repair_status', 'issue', 'markdown']),
    );
    expect(properties('create_device')).toContain('device');
    expect(properties('get_summary')).toEqual(
      expect.arrayContaining(['total', 'repairing', 'ready', 'daily']),
    );
    expect(properties('get_my_profile')).toEqual(
      expect.arrayContaining(['id', 'full_name', 'role', 'scopes']),
    );
  });

  it('states the confirmation rule in the server instructions', () => {
    expect(instructions).toMatch(/MUTATING TOOLS/);
    expect(instructions).toMatch(/explicit confirmation|explicitly agreed/i);
    expect(instructions).toMatch(/GitHub Flavored Markdown/);
    expect(instructions).toMatch(/confirm=false/);
  });
});

describe('MCP responses carry GitHub Flavored Markdown', () => {
  it('get_app_context returns the reference as GFM with well-formed tables', async () => {
    const { payload } = await callTool('get_app_context');
    const markdown = String(payload.markdown);
    expect(markdown).toContain('# Ustaxona MCP context');
    expect(markdown).toContain('| Value | Meaning |');
    expect(markdown).toContain('| Field | Required | Description |');
    // A table needs a blank line before it, or GFM folds it into the paragraph.
    expect(markdown).toMatch(/\n\n\| /);
    for (const table of markdown.split('\n\n').filter((block) => block.startsWith('|'))) {
      const widths = table.split('\n').map(unescapedPipes);
      expect(new Set(widths).size, `ragged table:\n${table}`).toBe(1);
    }
  });

  it('device lists repeat the page as a table whose rows keep the column count', async () => {
    const created = await callTool('create_device', {
      name: 'HP LaserJet Pro',
      phone: '+998902220012',
      issue: 'Paper jam with a **loud** click',
      serial_number: 'SN-GFM-1',
    });
    expect(created.payload.ok).toBe(true);
    expect(String(created.payload.markdown)).toContain('**Device accepted**');

    const { payload } = await callTool('list_devices', { limit: 10 });
    const markdown = String(payload.markdown);
    expect(markdown).toMatch(/^\| Order \| Device \| Status \|/m);
    const widths = markdown
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map(unescapedPipes);
    expect(widths.length).toBeGreaterThan(2);
    expect(new Set(widths).size).toBe(1);
    expect(markdown).toContain('| 000001 | HP LaserJet Pro | repairing |');
  });

  it('a device record renders as a GFM card with its repair history', async () => {
    const listed = await callTool('list_devices', { limit: 10 });
    const devices = listed.payload.devices as { id: string }[];
    const { payload } = await callTool('get_device', { id: devices[0].id });
    const markdown = String(payload.markdown);
    expect(markdown).toContain('**HP LaserJet Pro — order #');
    expect(markdown).toContain('| Field | Value |');
    expect(markdown).toContain('| Issue | Paper jam with a **loud** click |');
  });

  it('a mutating answer and a deletion preview both carry markdown', async () => {
    const archived = await callTool('archive_device', {
      id: ((await callTool('list_devices', { limit: 10 })).payload.devices as { id: string }[])[0]
        .id,
    });
    expect(String(archived.payload.markdown)).toContain('**Device archived**');

    const preview = await callTool('delete_device', {
      id: (archived.payload.device as { id: string }).id,
      confirm: false,
    });
    expect(preview.payload.confirmation_required).toBe(true);
    expect(String(preview.payload.markdown)).toContain('nothing has been deleted yet');
    expect(String(preview.payload.markdown)).toMatch(/\| Photos deleted \|/);

    const deleted = await callTool('delete_device', {
      id: (archived.payload.device as { id: string }).id,
      confirm: true,
    });
    expect(deleted.payload.deleted).toBe(true);
    expect(String(deleted.payload.markdown)).toContain('**Device deleted**');
  });

  it('returns structuredContent that mirrors the JSON payload', async () => {
    const { payload, structured } = await callTool('get_my_profile');
    expect(structured).toEqual(payload);
  });
});
