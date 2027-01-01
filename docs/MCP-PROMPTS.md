# MCP prompts and responses — the contract

The connector at `/mcp` is only as strict as the text the model reads, so the
prompt and response contract is written down here and **enforced by tests**
(`tests/mcp-prompts.test.ts`, `tests/markdown-gfm.test.ts`).

## 1. Prompt rules

1. **English only.** Every server instruction, tool title, tool description and
   input-field description is written in clear, strict English. A prompt the
   model has to translate before it can follow it is a prompt that gets
   misinterpreted, so the audit test fails on any Uzbek Latin or Cyrillic text
   in a prompt.
2. **One job per description.** A description states what the tool returns or
   changes, which arguments matter, and what the server rejects. It never
   repeats the schema field by field.
3. **The instructions come first.** `initialize` returns the server
   instructions; they name the confirmation rule, the intake rule, the
   repair-details rule, the repeat-repair rule, the several-matches rule and the
   Markdown rule. `get_app_context` repeats the same domain reference as data
   (statuses, fields, transitions, permissions).

## 2. Confirmation before any mutating action

Every tool that changes data opens its description with its class and demands
the user's confirmation:

- `Mutating — requires the user's explicit confirmation before you call this
tool: …` — the description then says _what_ has to be read back to the user
  (which record, which fields, old value → new value).
- `Destructive … — enforced in two steps` — the tool has a `confirm` argument.
  `confirm=false` returns a preview of everything that would be removed and
  deletes nothing; `confirm=true` performs the deletion. The preview response
  sets `confirmation_required: true`, so the model cannot mistake it for a
  successful delete.

The server enforces the destructive half of this rule itself; the model is
responsible for the confirmation step on every other mutating tool. Read-only
tools start with `Read-only` and never mention confirmation.

## 3. Response contract: JSON plus GitHub Flavored Markdown

Every tool returns the same payload twice:

| Part         | Where                                     | Purpose                                                                                                                                                                                  |
| ------------ | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSON payload | `content[0].text` and `structuredContent` | The complete, machine-readable record. `structuredContent` is described by the tool's `outputSchema`.                                                                                    |
| `markdown`   | a property of the payload                 | The same data as GitHub Flavored Markdown, ready to be shown to the user without re-typing. Lists and details are tables; mutating answers are a titled `**Field**`/`**Value**` summary. |

`outputSchema` is published on every tool and always contains the optional keys
`ok`, `markdown` and `error`, so a client can rely on them. The core tools
document their payload as well: `list_devices` / `search_devices` describe
`devices[]`, `total`, `count` and `has_more`; `get_device` and
`find_device_by_code` describe the device fields; the mutating device tools
describe the returned `device`; `get_summary`, `get_my_profile`,
`get_app_context` and `next_device_ai` describe their counters and records.

### Table rules (why the layout never breaks)

A GFM table breaks as soon as one cell contains a raw `|` or a line break. All
tables the server emits are therefore built by `lib/server/mcp/markdown.ts`:

- every row is padded or cut to the header width, so a ragged row cannot shift
  the columns;
- `|` is escaped as `\|`, and a literal `\|` in the data stays a literal `\|`;
- line breaks, tabs and repeated spaces collapse to one space — a cell can
  never grow vertically;
- empty values render as `—`, which keeps the column boundaries visible;
- long values are truncated with an ellipsis, so one wide cell cannot stretch
  the table (the JSON payload keeps the full value);
- tables are separated from the surrounding text by a blank line, which GFM
  requires.

The web renderer (`lib/markdown.ts`) understands the same tables and wraps each
one in `.md-table-wrap`, a horizontally scrolling container: a wide table
scrolls instead of stretching the page. Task lists (`- [x]`) are supported too.

## 4. Tool matrix

| `get_app_context` | read | Application context (domain, statuses, permissions) | Not required — the tool only reads data. |
| `get_my_profile` | read | My profile | Not required — the tool only reads data. |
| `list_devices` | read | List devices | Not required — the tool only reads data. |
| `search_devices` | read | Search devices | Not required — the tool only reads data. |
| `get_device` | read | Device details | Not required — the tool only reads data. |
| `next_device_ai` | read | Next device without an AI suggestion | Not required — the tool only reads data. |
| `find_device_by_code` | read | Find a device by code (QR or order number) | Not required — the tool only reads data. |
| `get_summary` | read | Dashboard summary | Not required — the tool only reads data. |
| `get_statistics` | read | Administrator statistics | Not required — the tool only reads data. |
| `list_recent_activity` | read | Recent activity | Not required — the tool only reads data. |
| `phone_suggestions` | read | Phone suggestions | Not required — the tool only reads data. |
| `export_devices` | read | Export devices (paged) | Not required — the tool only reads data. |
| `list_organizations` | read | Organizations | Not required — the tool only reads data. |
| `get_organization_directory` | read | District and institution directory | Not required — the tool only reads data. |
| `list_spare_parts` | read | Spare parts | Not required — the tool only reads data. |
| `get_device_contract` | read | Device contract | Not required — the tool only reads data. |
| `create_device` | write | Accept a new device (intake) | Explicit confirmation of the exact change, before the call. |
| `update_device` | write | Edit a device | Explicit confirmation of the exact change, before the call. |
| `set_device_status` | write | Change the device status | Explicit confirmation of the exact change, before the call. |
| `record_repair_entry` | write | Add a repair entry (repeat repair) | Explicit confirmation of the exact change, before the call. |
| `attach_device_images` | write | Attach photos to a device | Explicit confirmation of the exact change, before the call. |
| `archive_device` | write | Archive a device | Explicit confirmation of the exact change, before the call. |
| `unarchive_device` | write | Unarchive a device | Explicit confirmation of the exact change, before the call. |
| `delete_device` | destructive | Delete a device (two-step confirmation) | Two-step: `confirm=false` preview, then `confirm=true` after the user agrees. |
| `update_device_ai` | write | Save the AI suggestion (draft) | Explicit confirmation of the exact change, before the call. |
| `approve_ai_suggestion` | write | Approve the AI suggestion (admin) | Explicit confirmation of the exact change, before the call. |
| `reject_ai_suggestion` | write | Reject the AI suggestion (admin) | Explicit confirmation of the exact change, before the call. |
| `update_organization` | write | Edit an organization | Explicit confirmation of the exact change, before the call. |
| `remember_spare_parts` | write | Remember spare parts | Explicit confirmation of the exact change, before the call. |
| `update_spare_part` | write | Spare part: stock and price (admin) | Explicit confirmation of the exact change, before the call. |
| `delete_spare_part` | destructive | Delete a spare part (admin, two-step confirmation) | Two-step: `confirm=false` preview, then `confirm=true` after the user agrees. |
| `list_workers` | read | Staff accounts (admin) | Not required — the tool only reads data. |
| `create_worker` | write | Create a staff account (admin) | Explicit confirmation of the exact change, before the call. |
| `set_worker_active` | write | Enable or disable a staff account (admin) | Explicit confirmation of the exact change, before the call. |
| `reset_worker_password` | write | Reset a staff password (admin) | Explicit confirmation of the exact change, before the call. |
| `delete_worker` | destructive | Delete a staff account (admin, two-step confirmation) | Two-step: `confirm=false` preview, then `confirm=true` after the user agrees. |
| `get_workspace_settings` | read | Workshop settings | Not required — the tool only reads data. |
| `update_workspace_settings` | write | Update the workshop settings (admin) | Explicit confirmation of the exact change, before the call. |
| `update_my_profile` | write | Update my profile | Explicit confirmation of the exact change, before the call. |
| `change_my_password` | write | Change my password | Explicit confirmation of the exact change, before the call. |
| `disconnect_mcp` | destructive | Disconnect the MCP connection | Two-step: `confirm=false` preview, then `confirm=true` after the user agrees. |
| `set_device_contract` | write | Set the contract flag (admin) | Explicit confirmation of the exact change, before the call. |
| `list_topic_districts` | read | District feed: districts (admin) | Not required — the tool only reads data. |
| `list_topic_organizations` | read | District feed: organizations (admin) | Not required — the tool only reads data. |
| `list_topic_messages` | read | District feed: messages (admin) | Not required — the tool only reads data. |
| `mark_topic_read` | write | Mark district-feed items as read (admin) | Explicit confirmation of the exact change, before the call. |
| `list_audit_log` | read | Audit log (admin) | Not required — the tool only reads data. |

## 5. Changing a prompt

1. Edit the text in `lib/server/mcp/server.ts` (or `context.ts` for the domain
   reference) — keep it in English.
2. If the tool changes data, its description must start with `Mutating` or
   `Destructive` and contain the words `user's explicit confirmation`.
3. If the tool returns rows or a record, add a `markdown` field built with the
   helpers from `lib/server/mcp/markdown.ts`.
4. Run `npx vitest run tests/mcp-prompts.test.ts tests/markdown-gfm.test.ts`.
