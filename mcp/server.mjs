#!/usr/bin/env node
// Glidepath MCP server: the app's agent tools (js/agent-tools.js) over stdio,
// for terminal agents such as omp or Claude Code. No dependencies; Node 22+.
//
// It reads a Glidepath backup (the JSON the app's Backup button saves) and
// answers from it. The file is re-read whenever it changes, so clicking Backup
// again is how the agent sees new data. Nothing is sent anywhere: the only
// output is what the agent asks for, written to stdout.
//
// Which file:
//   --data <path> or GLIDEPATH_DATA=<path>, else the newest
//   ~/Downloads/glidepath-backup*.json (or the older expense-budget-backup*.json).
//
// Try it without an agent:
//   node mcp/server.mjs --list
//   node mcp/server.mjs --call summarize_spending '{"groupBy":"month"}'

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { agentTools, mcpResult, AGENT_INSTRUCTIONS } from '../js/agent-tools.js';
import { settingsWithDefaults, categorySettingsWithDefaults } from '../js/defaults.js';

const VERSION = '0.2.0';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const BACKUP_NAME = /^(glidepath-backup|expense-budget-backup).*\.json$/i;

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const explicitPath = flag('--data') || process.env.GLIDEPATH_DATA || null;

// ---- Data -------------------------------------------------------------------

function findBackup() {
  if (explicitPath) return resolve(explicitPath.replace(/^~(?=$|\/)/, homedir()));
  const dir = join(homedir(), 'Downloads');
  let best = null;
  let names = [];
  try { names = readdirSync(dir); } catch { return null; }
  for (const name of names) {
    if (!BACKUP_NAME.test(name)) continue;
    const path = join(dir, name);
    try {
      const { mtimeMs } = statSync(path);
      if (!best || mtimeMs > best.mtimeMs) best = { path, mtimeMs };
    } catch { /* vanished: skip */ }
  }
  return best && best.path;
}

let cache = { path: null, mtimeMs: 0, state: null };

// The state the tools read, in the shape the app keeps in memory.
function loadState() {
  const path = findBackup();
  const empty = (note) => ({ transactions: [], catSettings: categorySettingsWithDefaults({}), settings: settingsWithDefaults({}), source: { kind: 'backup', file: path, note } });
  if (!path) {
    return empty('No backup found. In Glidepath click Backup (it saves glidepath-backup.json to Downloads), or start this server with --data <file>.');
  }
  let mtimeMs;
  try { mtimeMs = statSync(path).mtimeMs; } catch { return empty(`Backup file not found: ${path}`); }
  if (cache.path === path && cache.mtimeMs === mtimeMs) return cache.state;

  let obj;
  try {
    obj = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    return empty(`Could not read ${path}: ${e.message}`);
  }
  if (!obj || !Array.isArray(obj.transactions)) return empty(`${path} is not a Glidepath backup (no transactions list).`);
  const state = {
    transactions: obj.transactions.filter((t) => t && typeof t.amount === 'number'),
    catSettings: categorySettingsWithDefaults(obj.categorySettings),
    settings: settingsWithDefaults(obj.settings),
    source: {
      kind: 'backup',
      file: path,
      exportedAt: obj.exportedAt || null,
      note: 'A snapshot from the app\'s Backup button. Click Backup in Glidepath again to refresh it.',
    },
  };
  cache = { path, mtimeMs, state };
  return state;
}

const tools = agentTools(loadState);
const byName = new Map(tools.map((t) => [t.name, t]));

function listTools() {
  return tools.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }));
}

async function callTool(name, input) {
  const tool = byName.get(name);
  if (!tool) return null;
  try {
    return mcpResult(await tool.execute(input || {}));
  } catch (e) {
    log(`tool ${name} failed: ${e && e.stack || e}`);
    return mcpResult({ error: `Glidepath could not answer: ${e && e.message || e}` });
  }
}

// ---- JSON-RPC over stdio ----------------------------------------------------

function log(msg) { process.stderr.write(`[glidepath-mcp] ${msg}\n`); }
function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
function reply(id, result) { send({ jsonrpc: '2.0', id, result }); }
function fail(id, code, message) { send({ jsonrpc: '2.0', id, error: { code, message } }); }

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  switch (method) {
    case 'initialize': {
      const asked = params && params.protocolVersion;
      return reply(id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'glidepath', title: 'Glidepath', version: VERSION },
        instructions: AGENT_INSTRUCTIONS,
      });
    }
    case 'ping': return reply(id, {});
    case 'tools/list': return reply(id, { tools: listTools() });
    case 'tools/call': {
      const res = await callTool(params && params.name, params && params.arguments);
      if (!res) return fail(id, -32602, `Unknown tool: ${params && params.name}`);
      return reply(id, res);
    }
    case 'resources/list': return reply(id, { resources: [] });
    case 'resources/templates/list': return reply(id, { resourceTemplates: [] });
    case 'prompts/list': return reply(id, { prompts: [] });
    default:
      if (isRequest) fail(id, -32601, `Method not found: ${method}`);
      // Notifications (initialized, cancelled, ...) need no answer.
  }
}

function serve() {
  const pending = new Set();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return fail(null, -32700, 'Parse error');
    }
    const batch = Array.isArray(msg) ? msg : [msg];
    for (const m of batch) {
      const p = handle(m).catch((e) => {
        log(`error handling ${m && m.method}: ${e && e.stack || e}`);
        if (m && m.id != null) fail(m.id, -32603, String(e && e.message || e));
      });
      pending.add(p);
      p.finally(() => pending.delete(p));
    }
  });
  // Answer what is already asked before leaving.
  rl.on('close', () => Promise.allSettled([...pending]).then(() => process.exit(0)));
  const path = findBackup();
  log(path ? `serving ${path}` : 'no backup found yet; tools will say how to make one');
}

// ---- CLI --------------------------------------------------------------------

if (args.includes('--list')) {
  for (const t of listTools()) console.log(`${t.name}\n  ${t.description}\n`);
  const path = findBackup();
  console.log(path ? `Data: ${path}` : 'Data: no backup found (see --help).');
} else if (flag('--call')) {
  const name = flag('--call');
  const rawInput = args[args.indexOf('--call') + 2];
  let input = {};
  if (rawInput && !rawInput.startsWith('--')) {
    try { input = JSON.parse(rawInput); } catch { console.error('The tool input must be JSON, e.g. \'{"groupBy":"month"}\''); process.exit(2); }
  }
  const res = await callTool(name, input);
  if (!res) { console.error(`Unknown tool "${name}". Try --list.`); process.exit(2); }
  const out = JSON.parse(res.content[0].text);
  console.log(JSON.stringify(out, null, 2));
  if (out && out.markdownTable) console.log('\n' + out.markdownTable);
  process.exitCode = res.isError ? 1 : 0; // not exit(): a piped stdout must flush first
} else if (args.includes('--help') || args.includes('-h')) {
  console.log(`Glidepath MCP server ${VERSION}: your budget data for AI agents, over stdio.

  node mcp/server.mjs [--data <backup.json>]   serve MCP on stdin/stdout
  node mcp/server.mjs --list                    list the tools and the data file
  node mcp/server.mjs --call <tool> ['<json>']  call one tool and print the result

Data: --data or GLIDEPATH_DATA, else the newest ~/Downloads/glidepath-backup*.json.`);
} else {
  serve();
}
