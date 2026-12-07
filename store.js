// JSON file store.
//
// Two scopes:
//   shared  (data/)            — Chart of Accounts + remembered description->account mappings.
//                                Every company workspace uses the same ones.
//   per-workspace (data/ws/<id>/) — class list, customers, invoice numbering, invoice register.
//                                One company = one workspace; switching swaps all of these.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, 'data');
const WS_DIR = join(DATA_DIR, 'ws');

// ---- shared files ----
const ACCOUNTS_FILE = join(DATA_DIR, 'accounts.json');
const MAPPINGS_FILE = join(DATA_DIR, 'mappings.json');
const WORKSPACES_FILE = join(DATA_DIR, 'workspaces.json');

// ---- per-workspace file names ----
const WS_FILES = {
  classes: 'classes.json',
  customers: 'customers.json',
  invoice: 'invoice.json',
  invoiceLog: 'invoice-log.json',
};

function ensureDirFor(file) {
  const d = dirname(file);
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
}

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch { return fallback; }
}
function writeJson(file, data) {
  ensureDirFor(file);
  writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

// ---------------------------------------------------------------- workspaces

const DEFAULT_WS_NAME = 'Công ty 1';

/**
 * Read the workspace index, creating it on first run. The pre-workspace layout kept
 * classes/customers/invoice files directly in data/; those are COPIED (not moved) into
 * the first workspace, so the old files stay put as a backup.
 */
function readIndex() {
  const idx = readJson(WORKSPACES_FILE, null);
  if (idx && Array.isArray(idx.list) && idx.list.length) return idx;

  const id = 'ws1';
  for (const name of Object.values(WS_FILES)) {
    const legacy = join(DATA_DIR, name);
    const target = join(WS_DIR, id, name);
    if (existsSync(legacy) && !existsSync(target)) {
      ensureDirFor(target);
      copyFileSync(legacy, target);
    }
  }
  const fresh = { active: id, list: [{ id, name: DEFAULT_WS_NAME }] };
  writeJson(WORKSPACES_FILE, fresh);
  return fresh;
}

function writeIndex(idx) { writeJson(WORKSPACES_FILE, idx); }

export function getWorkspaces() {
  const idx = readIndex();
  return { active: idx.active, list: idx.list };
}

export function getActiveWorkspace() {
  const idx = readIndex();
  return idx.list.find(w => w.id === idx.active) || idx.list[0];
}

/** Switch the active company. Unknown ids are ignored so a stale client can't blank the state. */
export function setActiveWorkspace(id) {
  const idx = readIndex();
  if (!idx.list.some(w => w.id === id)) return getWorkspaces();
  idx.active = id;
  writeIndex(idx);
  return getWorkspaces();
}

/** Add a company and make it active. Its class list starts empty — it has to be loaded. */
export function createWorkspace(name) {
  const idx = readIndex();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Thiếu tên công ty');
  if (idx.list.some(w => w.name.toLowerCase() === clean.toLowerCase()))
    throw new Error(`Đã có công ty tên "${clean}"`);

  // ids are sequential and independent of the name, so a rename never moves files
  let n = idx.list.length + 1;
  while (idx.list.some(w => w.id === 'ws' + n)) n++;
  const id = 'ws' + n;

  idx.list.push({ id, name: clean });
  idx.active = id;
  writeIndex(idx);
  mkdirSync(join(WS_DIR, id), { recursive: true });
  return getWorkspaces();
}

export function renameWorkspace(id, name) {
  const idx = readIndex();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Thiếu tên công ty');
  const ws = idx.list.find(w => w.id === id);
  if (!ws) throw new Error('Không tìm thấy công ty');
  if (idx.list.some(w => w.id !== id && w.name.toLowerCase() === clean.toLowerCase()))
    throw new Error(`Đã có công ty tên "${clean}"`);
  ws.name = clean;
  writeIndex(idx);
  return getWorkspaces();
}

// path of a per-workspace file for the company that is active right now
function wsFile(key) {
  const idx = readIndex();
  return join(WS_DIR, idx.active, WS_FILES[key]);
}

// ---------------------------------------------------------------- shared data

export function getAccounts() { return readJson(ACCOUNTS_FILE, []); }
export function saveAccounts(accounts) { writeJson(ACCOUNTS_FILE, accounts); }

// mappings: { "<normalized description>": { account, label } }
export function getMappings() { return readJson(MAPPINGS_FILE, {}); }
export function saveMapping(description, account) {
  const key = String(description || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!key || !account) return;
  const m = getMappings();
  m[key] = { account, label: description };
  writeJson(MAPPINGS_FILE, m);
}
export function deleteMapping(description) {
  const key = String(description || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = getMappings();
  if (m[key]) { delete m[key]; writeJson(MAPPINGS_FILE, m); }
}

// flatten stored mappings to { key: accountPath } for the resolver
export function mappingLookup() {
  const m = getMappings();
  const out = {};
  for (const k of Object.keys(m)) out[k] = m[k].account;
  return out;
}

// ---------------------------------------------------- per-workspace data

export function getClasses() { return readJson(wsFile('classes'), []); }
export function saveClasses(classes) { writeJson(wsFile('classes'), classes); }

export function getInvoiceNext() { return readJson(wsFile('invoice'), { next: '' }).next || ''; }
export function saveInvoiceNext(next) { writeJson(wsFile('invoice'), { next: String(next || '') }); }

export function getCustomers() { return readJson(wsFile('customers'), []); }
export function saveCustomers(list) { writeJson(wsFile('customers'), list); }

// Invoice register (Data tab): [{invNo, billNo, date, container, total}], upsert by invNo.
export function getInvoiceLog() { return readJson(wsFile('invoiceLog'), []); }
export function appendInvoiceLog(entries) {
  const byNo = new Map(getInvoiceLog().map(e => [String(e.invNo), e]));
  for (const e of (entries || [])) if (e && e.invNo) byNo.set(String(e.invNo), e);
  const merged = [...byNo.values()];
  writeJson(wsFile('invoiceLog'), merged);
  return merged;
}
