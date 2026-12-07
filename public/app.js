let bills = [];       // current working set
let accounts = [];    // [{name, path}] from account list
let mappings = {};     // normalized desc -> {account, label}
let classes = [];     // [{name, path}] from class list
let customers = [];   // [{display, billName, address}] from customer list
let invoiceLog = [];  // saved invoice register (Data tab)
let workspaces = { active: '', list: [] }; // companies; class list is per company

const $ = (id) => document.getElementById(id);
const dz = $('dropzone'), fileInput = $('fileInput');

// ---- init ----
let activeModule = 1; // sub-tab within Bill Import: 1 = chi tiết, 2 = bill chưa có class
let invActiveTab = 'all'; // sub-tab within Invoice Export: 'all' | 'missing'
loadAccounts();
initTabs();
initSubtabs();
initInvSubtabs();

function initInvSubtabs() {
  document.querySelectorAll('.inv-subtab').forEach(btn => btn.addEventListener('click', () => {
    invActiveTab = btn.dataset.inv;
    renderInvoiceExport();
  }));
}

function initSubtabs() {
  document.querySelectorAll('.subtab').forEach(btn => btn.addEventListener('click', () => {
    activeModule = Number(btn.dataset.module);
    applyModuleView();
  }));
}

// show/hide the three modules based on the active sub-tab (only when there are bills)
function applyModuleView() {
  const has = bills.length > 0;
  $('moduleBar').hidden = !has;
  $('results').hidden = !(has && activeModule === 1);      // Bill Expense
  $('billService').hidden = !(has && activeModule === 2);  // Bill Service
  $('missingClass').hidden = !(has && activeModule === 3); // Bill chưa có class
  document.querySelectorAll('.subtab').forEach(b => b.classList.toggle('active', Number(b.dataset.module) === activeModule));
  if (has) updatePreview();
}

// top navigation between tool branches (Bill Import / Invoice Export)
function initTabs() {
  const tabs = document.querySelectorAll('.tab');
  tabs.forEach(tab => tab.addEventListener('click', () => {
    tabs.forEach(t => t.classList.toggle('active', t === tab));
    const view = tab.dataset.view;
    document.querySelectorAll('.view').forEach(v => { v.hidden = (v.id !== 'view-' + view); });
    if (view === 'invoice-export') renderInvoiceExport();
  }));
}

$('browseBtn').addEventListener('click', () => fileInput.click());
dz.addEventListener('click', (e) => { if (e.target === dz || e.target.closest('.dz-inner')) fileInput.click(); });
fileInput.addEventListener('change', () => { if (fileInput.files.length) uploadBills(fileInput.files); fileInput.value = ''; });

$('acctBtn').addEventListener('click', () => $('acctInput').click());
$('acctInput').addEventListener('change', () => { if ($('acctInput').files.length) uploadAccounts($('acctInput').files[0]); $('acctInput').value = ''; });

$('wsSelect').addEventListener('change', () => switchWorkspace($('wsSelect').value));
$('wsAddBtn').addEventListener('click', addWorkspace);
$('wsRenameBtn').addEventListener('click', renameWorkspace);

$('classBtn').addEventListener('click', () => $('classInput').click());
$('classInput').addEventListener('change', () => { if ($('classInput').files.length) uploadClasses($('classInput').files[0]); $('classInput').value = ''; });

['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
dz.addEventListener('drop', e => {
  const files = [...e.dataTransfer.files].filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
  if (files.length) uploadBills(files);
});

$('clearBtn').addEventListener('click', () => { bills = []; render(); });
$('genExpenseBtn').addEventListener('click', () => downloadIIF('expense'));
$('genServiceBtn').addEventListener('click', () => downloadIIF('service'));
$('por').addEventListener('input', () => { updateClsHint(); render(); renderInvoiceExport(); });
$('apAccount').addEventListener('input', updatePreview);
$('itemAccount').addEventListener('input', updatePreview);
['invStart', 'arAccount', 'incomeAccount'].forEach(id => {
  const el = $(id); if (el) el.addEventListener('input', renderInvoiceExport);
});
$('genInvoiceBtn').addEventListener('click', downloadInvoice);
$('printInvoiceBtn').addEventListener('click', printInvoices);
$('downloadInvZipBtn').addEventListener('click', downloadInvoiceZip);
$('refreshInvBtn').addEventListener('click', refreshInvoiceBatch);
$('custTemplateBtn').addEventListener('click', () => { window.location = '/api/customer-template'; });
$('custBtn').addEventListener('click', () => $('custInput').click());
$('custInput').addEventListener('change', () => { if ($('custInput').files.length) uploadCustomers($('custInput').files[0]); $('custInput').value = ''; });

// import zone inside Invoice Export
const invDz = $('invDropzone'), invFileInput = $('invFileInput');
$('invBrowseBtn').addEventListener('click', () => invFileInput.click());
invDz.addEventListener('click', (e) => { if (e.target === invDz || e.target.closest('.dz-inner')) invFileInput.click(); });
invFileInput.addEventListener('change', () => { if (invFileInput.files.length) uploadInvoiceBills(invFileInput.files); invFileInput.value = ''; });
['dragenter', 'dragover'].forEach(ev => invDz.addEventListener(ev, e => { e.preventDefault(); invDz.classList.add('drag'); }));
['dragleave', 'drop'].forEach(ev => invDz.addEventListener(ev, e => { e.preventDefault(); invDz.classList.remove('drag'); }));
invDz.addEventListener('drop', e => {
  const files = [...e.dataTransfer.files].filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
  if (files.length) uploadInvoiceBills(files);
});

function updateClsHint() {
  const por = $('por').value.trim();
  $('clsHint').textContent = (por ? por : 'POR') + ':<container>';
}

// Parent class for a bill: explicit override (set via Module 3, may be "" for "Không")
// wins; otherwise default to the session POR. So POR bills -> Bill Expense; only when you
// explicitly pick CSM Service / "Không" does the bill move to Bill Service.
function effectiveParent(b) {
  return (b.parentClass !== undefined && b.parentClass !== null) ? b.parentClass : $('por').value.trim();
}
// class the bill gets by default, from the parent class + container
function derivedClass(b) {
  return [effectiveParent(b), b.container].filter(Boolean).join(':');
}
// classOverride (typed in the Class column) wins — '' means "no class"; undefined = auto
function billClass(b) {
  if (b.classOverride !== undefined && b.classOverride !== null) return String(b.classOverride).trim();
  return derivedClass(b);
}
function classIsOverridden(b) { return b.classOverride !== undefined && b.classOverride !== null; }

// item mode: bill recorded by ITEM (not account) when parent is "CSM Service" or blank
const ITEMS = ['Custom Clearance', 'Freight Cost', 'Warehousing fee'];
function isItemMode(parent) { const p = String(parent || '').trim(); return p === '' || /^csm service$/i.test(p); }
function billIsItemMode(b) { return isItemMode(effectiveParent(b)); }
const expandedBills = new Set(); // bills expanded in Module 2

// Accounts added by hand that still belong to the CBP total: Prepaid Duty, and NTE52
// (used in place of Sect 122 duty). Keep in sync with parser.js.
const CBP_EXTRA_NAMES = ['prepaidduty', 'nte52'];
// spaces dropped as well, so "NTE 52" / "NTE-52" match "NTE52"
function normAcctName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function isCbpExtraAccount(account) {
  const leaf = normAcctName(String(account || '').split(':').pop());
  return !!leaf && CBP_EXTRA_NAMES.includes(leaf);
}

// collapse CBP split groups back into one line (item mode doesn't split)
function collapseSplits(lineItems) {
  const out = [], seen = new Set();
  // Prepaid Duty / NTE52 amounts are already inside splitTotal — skip them here.
  const hasSplit = (lineItems || []).some(li => li.splitId);
  for (const li of lineItems || []) {
    if (hasSplit && !li.splitId && isCbpExtraAccount(li.account)) continue;
    if (li.splitId) {
      if (seen.has(li.splitId)) continue;
      seen.add(li.splitId);
      out.push({ description: li.splitDesc || String(li.description || '').replace(/\s*→.*$/, ''), amount: li.splitTotal != null ? li.splitTotal : li.amount, qty: li.splitQty, rate: li.splitRate });
    } else out.push(li);
  }
  return out;
}

function setStatus(msg, isErr) {
  const s = $('statusBar');
  s.hidden = false; s.textContent = msg;
  s.className = 'status' + (isErr ? ' err' : '');
}

// ---- accounts ----
async function loadAccounts() {
  try {
    const r = await fetch('/api/accounts');
    const d = await r.json();
    accounts = d.accounts || [];
    mappings = d.mappings || {};
    classes = d.classes || [];
    customers = d.customers || [];
    invoiceLog = d.invoiceLog || [];
    workspaces = d.workspaces || workspaces;
    if (d.invoiceNext && $('invStart')) $('invStart').value = d.invoiceNext;
    renderWorkspaces();
    renderAcctStatus();
    renderClassStatus();
    renderCustStatus();
    renderParentOptions();
    renderDatalist();
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------- companies
// One workspace per company. Chart of Accounts + mappings are shared across all of
// them; class list, customers, invoice numbering and register are per company.

function renderWorkspaces() {
  const sel = $('wsSelect'); if (!sel) return;
  sel.innerHTML = '';
  for (const w of workspaces.list) {
    const o = document.createElement('option');
    o.value = w.id; o.textContent = w.name;
    sel.appendChild(o);
  }
  sel.value = workspaces.active;
  const n = workspaces.list.length;
  $('wsHint').textContent = classes.length
    ? `${classes.length} class riêng của công ty này · Chart of Accounts dùng chung (${n} công ty)`
    : `Công ty này chưa nạp class list · Chart of Accounts dùng chung (${n} công ty)`;
}

// Apply the per-company slice of state returned by a switch/create call.
function applyWorkspaceState(d) {
  workspaces = d.workspaces || workspaces;
  classes = d.classes || [];
  customers = d.customers || [];
  invoiceLog = d.invoiceLog || [];
  if ($('invStart')) $('invStart').value = d.invoiceNext || '';
  renderWorkspaces();
  renderClassStatus();
  renderCustStatus();
  renderParentOptions();
  render();              // bills stay loaded — only their class checks change
  renderInvoiceExport();
}

async function switchWorkspace(id) {
  try {
    const r = await fetch('/api/workspaces/active', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Không đổi được công ty');
    applyWorkspaceState(d);
    const name = (workspaces.list.find(w => w.id === workspaces.active) || {}).name || '';
    setStatus(`Đang làm việc với công ty: ${name}.`, false);
  } catch (e) {
    setStatus(String(e.message || e), true);
    renderWorkspaces(); // put the dropdown back on the company that is really active
  }
}

// Inline name box in the company bar. Deliberately not window.prompt(), which blocks
// the page behind a modal dialog.
function wsAskName({ title, initial, okLabel, onOk }) {
  const bar = $('wsBar');
  if (bar.querySelector('.ws-ask')) return;
  const inner = bar.querySelector('.ws-inner');
  const prev = [...inner.children].map(el => [el, el.hidden]);
  prev.forEach(([el]) => { el.hidden = true; });

  const ask = document.createElement('span'); ask.className = 'ws-ask';
  const lbl = document.createElement('span'); lbl.className = 'ws-label'; lbl.textContent = title;
  const inp = document.createElement('input'); inp.className = 'ws-input'; inp.value = initial || '';
  inp.placeholder = 'Tên công ty';
  const ok = document.createElement('button'); ok.className = 'btn tiny primary'; ok.textContent = okLabel;
  const cancel = document.createElement('button'); cancel.className = 'btn tiny'; cancel.textContent = 'Hủy';
  ask.append(lbl, inp, ok, cancel);
  inner.appendChild(ask);
  inp.focus(); inp.select();

  const close = () => { ask.remove(); prev.forEach(([el, hid]) => { el.hidden = hid; }); };
  const submit = async () => {
    const v = inp.value.trim();
    if (!v) { inp.focus(); return; }
    ok.disabled = true;
    try { await onOk(v); close(); }
    catch (e) { ok.disabled = false; setStatus(String(e.message || e), true); }
  };
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', close);
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
}

function addWorkspace() {
  wsAskName({ title: 'Tên công ty mới:', initial: '', okLabel: 'Tạo', onOk: async (name) => {
    const r = await fetch('/api/workspaces', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Không tạo được công ty');
    applyWorkspaceState(d);
    setStatus(`Đã tạo công ty "${name}" và chuyển sang. Hãy nạp Class List cho công ty này (mục 1b).`, false);
  }});
}

function renameWorkspace() {
  const cur = workspaces.list.find(w => w.id === workspaces.active);
  if (!cur) return;
  wsAskName({ title: 'Đổi tên thành:', initial: cur.name, okLabel: 'Lưu', onOk: async (name) => {
    const r = await fetch('/api/workspaces', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: cur.id, name }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Không đổi được tên');
    workspaces = d.workspaces;
    renderWorkspaces();
    setStatus(`Đã đổi tên công ty thành "${name}".`, false);
  }});
}

function renderAcctStatus() {
  const el = $('acctStatus');
  if (accounts.length) el.innerHTML = `Đã nạp <strong>${accounts.length}</strong> account. Đã nhớ <strong>${Object.keys(mappings).length}</strong> mapping.`;
  else el.textContent = 'Chưa nạp account list — hãy nạp file Chart of Accounts để map account.';
}

function renderClassStatus() {
  const el = $('classStatus');
  if (classes.length) el.innerHTML = `Đã nạp <strong>${classes.length}</strong> class để đối chiếu.`;
  else el.textContent = 'Chưa nạp class list — sẽ không kiểm tra được class nào chưa tạo.';
}

const normClass = s => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

async function uploadClasses(file) {
  const fd = new FormData(); fd.append('file', file);
  setStatus('Đang đọc class list...', false);
  try {
    const r = await fetch('/api/classes', { method: 'POST', body: fd });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Lỗi đọc class list');
    classes = d.classes;
    renderClassStatus();
    renderParentOptions();
    renderWorkspaces();
    setStatus(`Đã nạp ${d.count} class.`, false);
    updatePreview(); renderMissingClass();
  } catch (e) { setStatus(String(e.message || e), true); }
}

function classKnownSet() { return new Set(classes.map(c => normClass(c.path))); }
function classExists(cls) { return classKnownSet().has(normClass(cls)); }

// parent-class suggestions: "CSM Service", "Không" (= no parent), + parents from the class list
function renderParentOptions() {
  const dl = $('parentClassList'); if (!dl) return;
  const parents = new Set(['CSM Service', 'Không']);
  for (const c of classes) {
    const segs = c.path.split(':');
    if (segs.length > 1) parents.add(segs.slice(0, -1).join(':'));
  }
  dl.innerHTML = '';
  [...parents].forEach(p => { const o = document.createElement('option'); o.value = p; dl.appendChild(o); });
  renderClassOptions();
}

// full class paths, for autocomplete in the Class column of Bill Expense
function renderClassOptions() {
  const dl = $('classList'); if (!dl) return;
  dl.innerHTML = '';
  for (const c of classes) { const o = document.createElement('option'); o.value = c.path; dl.appendChild(o); }
}

// interpret the Class-cha field: "Không" (or blank) means no parent -> just the container
function parseParentInput(v) { return /^không$/i.test(String(v).trim()) ? '' : String(v).trim(); }

// bills whose resulting class isn't in the loaded class list (or all bills if no list yet)
function missingClassBills() {
  const known = classKnownSet();
  return bills.filter(b => {
    const cls = billClass(b);
    if (!classes.length) return true;      // can't verify → surface for assignment
    return !known.has(normClass(cls));
  });
}

// ---- Module 3: bills chưa có class (assign parent class) ----
function renderMissingClass() {
  const list = bills.length ? missingClassBills() : [];
  $('missCount').textContent = list.length;
  const tbody = $('missingTable').querySelector('tbody');
  tbody.innerHTML = '';
  const hasList = classes.length > 0;
  if (!list.length) {
    $('missingHint').innerHTML = hasList
      ? `✓ Tất cả ${bills.length} bill đều có class hợp lệ trong QuickBooks.`
      : 'Chưa nạp Class List để đối chiếu.';
  } else {
    $('missingHint').innerHTML = hasList
      ? `⚠ <strong>${list.length}</strong>/${bills.length} bill có class <strong>chưa tạo</strong>. Gán Class cha đúng (POR / CSM Service / <em>Không</em>). "Không" hoặc CSM Service → bill sang <strong>Bill Service</strong>.`
      : `Nạp Class List để đối chiếu. Đang hiển thị ${list.length} bill để gán Class cha.`;
  }
  for (const b of list) tbody.appendChild(missingRow(b));
  applyModuleView();
}

function missingRow(b) {
  const tr = document.createElement('tr');
  const td = (txt) => { const c = document.createElement('td'); c.textContent = txt || ''; return c; };
  tr.appendChild(td(b.invoiceNumber));
  tr.appendChild(td(b.vendor));
  tr.appendChild(td(b.date));
  tr.appendChild(td(b.container));

  // Class cha input (suggestions: POR.., CSM Service, Không). "Không"/blank = no parent = just container.
  const tdParent = document.createElement('td');
  const inp = document.createElement('input');
  inp.className = 'parent-input';
  inp.setAttribute('list', 'parentClassList');
  inp.placeholder = '(để trống / Không = chỉ số cont)';
  inp.value = (b.parentClass !== undefined && b.parentClass !== null) ? b.parentClass : '';
  tdParent.appendChild(inp);
  tr.appendChild(tdParent);

  // resulting class + status + routing hint
  const tdResult = document.createElement('td');
  const paint = () => {
    const cls = billClass(b);
    const ok = classes.length ? classExists(cls) : null;
    tdResult.className = 'result-cell ' + (ok === null ? '' : ok ? 'ok' : 'bad');
    tdResult.innerHTML = `<span class="rc-name">${escapeHtml(cls || '(trống)')}</span>`
      + (classIsOverridden(b) ? '<span class="rc-badge">✎ sửa tay ở Bill Expense</span>' : '')
      + (ok === null ? '' : `<span class="rc-badge">${ok ? '✓ đã có' : '⚠ chưa tạo'}</span>`)
      + `<span class="rc-mode">→ ${billIsItemMode(b) ? 'Bill Service' : 'Bill Expense'}</span>`;
  };
  paint();
  tr.appendChild(tdResult);

  inp.addEventListener('input', () => { b.parentClass = parseParentInput(inp.value); paint(); updatePreview(); });
  inp.addEventListener('change', () => { b.parentClass = parseParentInput(inp.value); render(); });
  return tr;
}

function renderDatalist() {
  const dl = $('acctList');
  if (!dl) return;
  dl.innerHTML = '';
  for (const a of accounts) {
    const opt = document.createElement('option');
    opt.value = a.path;
    dl.appendChild(opt);
  }
}

// Searchable combobox: type to filter, click to pick. Reliable dropdown + autocomplete.
function createAccountCombo(current, onSelect) {
  const wrap = document.createElement('div'); wrap.className = 'combo';
  const input = document.createElement('input'); input.className = 'li-acc combo-input';
  input.placeholder = '— gõ để tìm / chọn account —';
  input.value = current || '';
  const list = document.createElement('div'); list.className = 'combo-list'; list.hidden = true;
  wrap.appendChild(input); wrap.appendChild(list);

  const known = new Set(accounts.map(a => a.path));
  let activeIdx = -1, visible = [];

  const relLabel = (path) => path.split(':').slice(1).join(' : ') || path;

  function build(query) {
    const q = (query || '').toLowerCase().trim();
    list.innerHTML = ''; visible = []; activeIdx = -1;
    let lastGroup = null;
    for (const a of accounts) {
      if (q && !a.path.toLowerCase().includes(q)) continue;
      const rel = a.path.split(':').slice(1);
      const group = rel.length > 1 ? rel[0] : '— Nhóm cha —';
      if (group !== lastGroup) {
        const g = document.createElement('div'); g.className = 'combo-group'; g.textContent = group;
        list.appendChild(g); lastGroup = group;
      }
      const opt = document.createElement('div'); opt.className = 'combo-opt';
      opt.textContent = rel.length > 1 ? rel.slice(1).join(' : ') : (rel[0] || a.name);
      opt.title = a.path;
      opt.addEventListener('mousedown', (e) => { e.preventDefault(); pick(a.path); });
      list.appendChild(opt);
      visible.push({ el: opt, path: a.path });
    }
    if (!visible.length) {
      const none = document.createElement('div'); none.className = 'combo-none';
      none.textContent = accounts.length ? 'Không có account khớp' : 'Chưa nạp account list';
      list.appendChild(none);
    }
  }

  function pick(path) {
    input.value = path;
    input.classList.toggle('unmapped', path && !known.has(path));
    list.hidden = true;
    onSelect(path);
  }
  function open() { build(''); list.hidden = false; }
  function highlight(i) {
    visible.forEach((v, k) => v.el.classList.toggle('active', k === i));
    if (visible[i]) visible[i].el.scrollIntoView({ block: 'nearest' });
  }

  input.classList.toggle('unmapped', current && !known.has(current));
  input.addEventListener('focus', open);
  input.addEventListener('input', () => { build(input.value); list.hidden = false; });
  input.addEventListener('blur', () => { setTimeout(() => { list.hidden = true; }, 150); });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(activeIdx + 1, visible.length - 1); highlight(activeIdx); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(activeIdx - 1, 0); highlight(activeIdx); }
    else if (e.key === 'Enter') { if (visible[activeIdx]) { e.preventDefault(); pick(visible[activeIdx].path); } }
    else if (e.key === 'Escape') { list.hidden = true; }
  });
  return wrap;
}

async function uploadAccounts(file) {
  const fd = new FormData();
  fd.append('file', file);
  setStatus('Đang đọc account list...', false);
  try {
    const r = await fetch('/api/accounts', { method: 'POST', body: fd });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Lỗi đọc account list');
    accounts = d.accounts;
    renderAcctStatus(); renderDatalist();
    setStatus(`Đã nạp ${d.count} account trong nhánh Merchandise Clearing Fee.`, false);
  } catch (e) { setStatus(String(e.message || e), true); }
}

// ---- bills ----
async function uploadBills(fileList) {
  const fd = new FormData();
  [...fileList].forEach(f => fd.append('files', f));
  setStatus(`Đang đọc ${fileList.length} file...`, false);
  try {
    const r = await fetch('/api/parse', { method: 'POST', body: fd });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Lỗi khi đọc file');
    if (data.accounts) { accounts = data.accounts; renderDatalist(); }
    bills.push(...data.bills);
    const needReview = data.bills.reduce((n, b) => n + ((b.lineItems || []).filter(li => li.matchType === 'suggested' || li.matchType === 'none').length ? 1 : 0), 0);
    let msg = `Đã thêm ${data.bills.length} bill.`;
    if (!data.hasAccounts) msg += ' (Chưa nạp account list — account = mô tả gốc.)';
    else if (needReview) msg += ` ${needReview} bill có dòng cần chọn account.`;
    setStatus(msg, false);
    render();
  } catch (e) { setStatus(String(e.message || e), true); }
}

// Import bills directly in the Invoice Export view — mark them as service (CSM Service) so they become invoices.
async function uploadInvoiceBills(fileList) {
  const fd = new FormData();
  [...fileList].forEach(f => fd.append('files', f));
  setStatus(`Đang đọc ${fileList.length} file...`, false);
  try {
    const r = await fetch('/api/parse', { method: 'POST', body: fd });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Lỗi khi đọc file');
    if (data.accounts) { accounts = data.accounts; renderDatalist(); }
    for (const b of data.bills) b.parentClass = 'CSM Service'; // default -> service/invoice
    bills.push(...data.bills);
    setStatus(`Đã thêm ${data.bills.length} bill service → invoice.`, false);
    render();
    renderInvoiceExport();
  } catch (e) { setStatus(String(e.message || e), true); }
}

// For each CBP split group in a bill: target total vs current sum entered.
// Hand-added Prepaid Duty / NTE52 lines count toward the same total — with one CBP
// group on the bill (the normal case) their amounts go into that group's sum.
function computeSplitStatus(bill) {
  const m = new Map();
  for (const li of (bill.lineItems || [])) {
    if (!li.splitId) continue;
    if (!m.has(li.splitId)) m.set(li.splitId, { target: Number(li.splitTotal) || 0, sum: 0, extra: 0 });
    m.get(li.splitId).sum += Number(li.amount) || 0;
  }
  if (m.size === 1) {
    const g = [...m.values()][0];
    for (const li of (bill.lineItems || [])) {
      if (li.splitId || !isCbpExtraAccount(li.account)) continue;
      const v = Number(li.amount) || 0;
      g.extra += v; g.sum += v;
    }
  }
  for (const [, v] of m) {
    v.extra = Math.round((v.extra || 0) * 100) / 100;
    v.sum = Math.round(v.sum * 100) / 100;
    v.target = Math.round(v.target * 100) / 100;
    v.diff = Math.round((v.sum - v.target) * 100) / 100;
    v.ok = Math.abs(v.diff) < 0.005;
  }
  return m;
}

function splitProblems() {
  const bad = [];
  bills.forEach((b, i) => {
    if (billIsItemMode(b)) return; // item mode dùng tổng CBP, không cần tách/khớp 3 dòng
    for (const [, s] of computeSplitStatus(b)) if (!s.ok) bad.push(b.filename || ('Bill ' + (i + 1)));
  });
  return [...new Set(bad)];
}

function render() {
  if (!bills.length) { $('previewCard').hidden = true; applyModuleView(); return; }
  // Module 1 (Bill Expense): only account-mode bills (parent = POR).
  const tbody = $('billsTable').querySelector('tbody');
  tbody.innerHTML = '';
  let nExpense = 0;
  bills.forEach((b, i) => {
    if (billIsItemMode(b)) return;
    nExpense++;
    for (const tr of rowsFor(b, i)) tbody.appendChild(tr);
  });
  $('count').textContent = nExpense;
  renderBillService(); // Module 2
  renderMissingClass(); // Module 3 (also calls applyModuleView -> updatePreview)
}

// ---- Module 2: Bill Service (item-based) ----
function renderBillService() {
  const list = bills.filter(b => billIsItemMode(b));
  $('svcCount').textContent = list.length;
  const tbody = $('serviceTable').querySelector('tbody');
  tbody.innerHTML = '';
  for (const b of list) {
    const lines = collapseSplits(b.lineItems).filter(li => li.amount != null && !isNaN(li.amount));
    const rows = lines.length ? lines : [null];
    const R = rows.length;
    rows.forEach((li, k) => {
      const tr = document.createElement('tr');
      if (k === 0) {
        tr.appendChild(editableCell(b.invoiceNumber, v => { b.invoiceNumber = v; updatePreview(); }, R));
        tr.appendChild(editableCell(b.vendor, v => { b.vendor = v; updatePreview(); }, R));
        tr.appendChild(editableCell(b.date, v => { b.date = v; updatePreview(); }, R));
        tr.appendChild(editableCell(b.container, v => { b.container = v; updatePreview(); renderMissingClass(); }, R));
        // item selector — one item for the whole bill
        const tdItem = document.createElement('td'); if (R > 1) tdItem.rowSpan = R;
        const sel = document.createElement('select'); sel.className = 'item-select';
        const ph = document.createElement('option'); ph.value = ''; ph.textContent = '— chọn item —'; sel.appendChild(ph);
        for (const it of ITEMS) { const o = document.createElement('option'); o.value = it; o.textContent = it; sel.appendChild(o); }
        sel.value = b.item || '';
        if (!b.item) tdItem.classList.add('need-item');
        sel.addEventListener('change', () => { b.item = sel.value; renderBillService(); renderInvoiceExport(); updatePreview(); });
        tdItem.appendChild(sel); tr.appendChild(tdItem);
      }
      const detail = document.createElement('td'); detail.textContent = li ? (li.description || '') : '(không có dòng)';
      const qty = document.createElement('td'); qty.className = 'num'; qty.textContent = li && li.qty != null ? li.qty : '';
      const rate = document.createElement('td'); rate.className = 'num'; rate.textContent = li && li.rate != null ? Number(li.rate).toFixed(2) : '';
      const amt = document.createElement('td'); amt.className = 'num'; amt.textContent = li ? Number(li.amount).toFixed(2) : '';
      tr.appendChild(detail); tr.appendChild(qty); tr.appendChild(rate); tr.appendChild(amt);
      tbody.appendChild(tr);
    });
  }
  applyModuleView();
}

function editableCell(value, onInput, rowSpan) {
  const td = document.createElement('td');
  td.className = 'cell';
  if (rowSpan > 1) td.rowSpan = rowSpan;
  const div = document.createElement('div');
  div.className = 'editable';
  div.contentEditable = 'true';
  div.textContent = value ?? '';
  div.addEventListener('input', () => onInput(div.textContent.trim()));
  td.appendChild(div);
  return td;
}

const BADGE = {
  mapping:  { t: 'đã nhớ',    c: 'ok' },
  exact:    { t: 'khớp',      c: 'ok' },
  suggested:{ t: 'gợi ý',     c: 'warn' },
  none:     { t: 'cần chọn',  c: 'err' },
};

// Build all <tr> for one bill. Each line item is its own table row, so the Account
// and Amount columns always line up; bill-level cells span rows via rowspan.
function rowsFor(b, i) {
  if (!b.lineItems) b.lineItems = [];
  const hasIssue = (b.warnings && b.warnings.length) || b.error;

  const banners = new Map(); // splitId -> banner element
  const refreshBanners = () => {
    const st = computeSplitStatus(b);
    for (const [id, el] of banners) {
      const s = st.get(id); if (!s) continue;
      const msg = el.querySelector('.split-msg');
      el.classList.toggle('ok', s.ok); el.classList.toggle('bad', !s.ok);
      msg.innerHTML = `Tách CBP — tổng cần: <b>${s.target.toFixed(2)}</b> · đang nhập: <b>${s.sum.toFixed(2)}</b>`
        + (s.extra ? ` <i>(gồm ${s.extra.toFixed(2)} từ Prepaid Duty / NTE52)</i>` : '')
        + ' · ' + (s.ok ? 'khớp ✓' : `còn lệch <b>${(-s.diff).toFixed(2)}</b>`);
    }
  };

  // visual rows: a banner row before each CBP group, a row per line item, a final "add" row
  const vrows = [];
  let prevSplit = null;
  b.lineItems.forEach((li, k) => {
    if (li.splitId && li.splitId !== prevSplit) vrows.push({ type: 'banner', id: li.splitId });
    prevSplit = li.splitId || null;
    vrows.push({ type: 'line', li, k });
  });
  vrows.push({ type: 'add' });
  const R = vrows.length;

  const trs = [];
  vrows.forEach((vr, idx) => {
    const tr = document.createElement('tr');
    if (hasIssue) tr.classList.add('warn');
    if (vr.type === 'line' && vr.li.splitId) tr.classList.add('tr-split');

    // bill-level cells (left) — only on the first visual row, spanning all rows
    if (idx === 0) {
      const tdFile = document.createElement('td');
      if (R > 1) tdFile.rowSpan = R;
      tdFile.innerHTML = `<div>${escapeHtml(b.filename || '')}</div>`;
      if (b.error) tdFile.innerHTML += `<div class="err-badge">${escapeHtml(b.error)}</div>`;
      (b.warnings || []).forEach(w => tdFile.innerHTML += `<div class="warn-badge">${escapeHtml(w)}</div>`);
      tr.appendChild(tdFile);
      tr.appendChild(editableCell(b.vendor, v => { b.vendor = v; updatePreview(); }, R));
      tr.appendChild(editableCell(b.invoiceNumber, v => { b.invoiceNumber = v; updatePreview(); }, R));
      tr.appendChild(editableCell(b.date, v => { b.date = v; updatePreview(); }, R));
    }

    // middle cells
    if (vr.type === 'banner') {
      const td = document.createElement('td'); td.colSpan = 2; td.className = 'banner-cell';
      const el = document.createElement('div'); el.className = 'split-banner';
      const msg = document.createElement('span'); msg.className = 'split-msg';
      el.appendChild(msg);
      const attach = document.createElement('button'); attach.className = 'btn tiny'; attach.textContent = '📎 Đọc chỉ số từ file';
      const fin = document.createElement('input'); fin.type = 'file'; fin.accept = 'application/pdf'; fin.hidden = true;
      attach.addEventListener('click', () => fin.click());
      fin.addEventListener('change', () => { if (fin.files[0]) readCbpAttachment(b, vr.id, fin.files[0], refreshBanners); fin.value = ''; });
      el.appendChild(attach); el.appendChild(fin);
      td.appendChild(el);
      banners.set(vr.id, el);
      tr.appendChild(td);
    } else if (vr.type === 'line') {
      const li = vr.li, k = vr.k;
      // account cell: description + combo (+ per-line delete)
      const tdAcc = document.createElement('td');
      const descRow = document.createElement('div'); descRow.className = 'li-desc';
      descRow.textContent = li.description || '';
      const mt = BADGE[li.matchType];
      if (mt) { const bd = document.createElement('span'); bd.className = 'mt-badge ' + mt.c; bd.textContent = mt.t; descRow.appendChild(bd); }
      const accRow = document.createElement('div'); accRow.className = 'li-row';
      const acc = createAccountCombo(li.account, (val) => {
        li.account = val; li.matchType = 'mapping';
        rememberMapping(li.description, li.account);
        updateBadge(descRow, 'mapping');
        refreshBanners(); // picking Prepaid Duty / NTE52 changes the CBP total
        updatePreview();
      });
      const del = document.createElement('button'); del.className = 'del'; del.textContent = '×'; del.title = 'Xóa dòng';
      del.addEventListener('click', () => { b.lineItems.splice(k, 1); render(); });
      accRow.appendChild(acc); accRow.appendChild(del);
      tdAcc.appendChild(descRow); tdAcc.appendChild(accRow);
      tr.appendChild(tdAcc);
      // amount cell
      const tdAmt = document.createElement('td'); tdAmt.className = 'num amt-cell';
      const amt = document.createElement('input'); amt.className = 'li-amt'; amt.value = li.amount ?? '';
      amt.setAttribute('inputmode', 'decimal');
      amt.addEventListener('input', () => {
        li.amount = parseFloat(amt.value.replace(/,/g, '')) || 0;
        refreshBanners(); // a Prepaid Duty / NTE52 line feeds the CBP total too
        updatePreview();
      });
      tdAmt.appendChild(amt);
      tr.appendChild(tdAmt);
    } else { // add-line row
      const td = document.createElement('td'); td.colSpan = 2; td.className = 'add-cell';
      const add = document.createElement('button'); add.className = 'link addli'; add.textContent = '+ thêm dòng';
      add.addEventListener('click', () => { b.lineItems.push({ description: '', account: '', amount: 0, matchType: 'none' }); render(); });
      td.appendChild(add); tr.appendChild(td);
    }

    // bill-level cells (right) — only on the first visual row
    if (idx === 0) {
      tr.appendChild(classCell(b, R));
      tr.appendChild(editableCell(b.container, v => { b.container = v; updatePreview(); renderMissingClass(); }, R));
      const tdDel = document.createElement('td'); if (R > 1) tdDel.rowSpan = R;
      const rm = document.createElement('button'); rm.className = 'del'; rm.textContent = '🗑'; rm.title = 'Xóa bill này';
      rm.addEventListener('click', () => { bills.splice(i, 1); render(); });
      tdDel.appendChild(rm); tr.appendChild(tdDel);
    }
    trs.push(tr);
  });
  refreshBanners();
  return trs;
}

// Bill-level Class cell: prefilled with <parent>:<container>, editable. Once edited the typed
// value sticks (it stops following POR/Container); the ↺ button puts it back on auto.
function classCell(b, rowSpan) {
  const td = document.createElement('td');
  td.className = 'cls-cell';
  if (rowSpan > 1) td.rowSpan = rowSpan;

  const row = document.createElement('div'); row.className = 'cls-row';
  const inp = document.createElement('input');
  inp.className = 'cls-input';
  inp.setAttribute('list', 'classList');
  inp.placeholder = derivedClass(b) || '(không class)';
  inp.value = billClass(b);
  const reset = document.createElement('button');
  reset.className = 'del cls-reset'; reset.textContent = '↺';
  reset.title = 'Về mặc định (POR:Container)';
  const badge = document.createElement('div'); badge.className = 'cls-badge';
  row.appendChild(inp); row.appendChild(reset);
  td.appendChild(row); td.appendChild(badge);

  const paint = () => {
    const cur = billClass(b);
    const known = classes.length ? classExists(cur) : null;
    const over = classIsOverridden(b);
    inp.classList.toggle('overridden', over);
    reset.hidden = !over;
    badge.className = 'cls-badge ' + (!cur ? 'bad' : known === null ? '' : known ? 'ok' : 'bad');
    badge.textContent = !cur ? '⚠ không có class'
      : known === null ? (over ? 'đã sửa tay' : '')
      : known ? '✓ đã có' : '⚠ chưa tạo';
  };

  const apply = (v) => {
    // typing the default back in returns the bill to auto-follow mode
    if (v === derivedClass(b)) delete b.classOverride;
    else b.classOverride = v;
  };

  inp.addEventListener('input', () => { apply(inp.value.trim()); paint(); updatePreview(); });
  inp.addEventListener('change', () => { apply(inp.value.trim()); render(); });
  reset.addEventListener('click', () => { delete b.classOverride; render(); });

  paint();
  return td;
}

// full path of an account by its leaf name, from the loaded Chart of Accounts
function accountPathByName(name) {
  const want = normAcctName(name);
  const hit = accounts.find(a => normAcctName(a.name) === want);
  return hit ? hit.path : 'Merchandise Clearing Fee:' + name;
}

/**
 * Write the figures read off a 7501 into one CBP split group.
 * `map` is { <account leaf name>: amount|null }. A figure the form doesn't carry is
 * skipped; one that has no sub-line yet (NTE52, Prepaid Duty) gets one appended to the
 * group. A duty sub-line the form didn't report and that is still 0 is dropped — that
 * is how a Sect 122 line disappears on an entry where NTE52 took its place.
 */
function fillSplitGroup(b, splitId, map) {
  const group = b.lineItems.filter(li => li.splitId === splitId);
  if (!group.length) return;
  const ref = group[0];

  for (const li of group) if (map[li.splitLabel] != null) li.amount = map[li.splitLabel];

  // append a sub-line for a figure the group has no row for, right after the group
  const have = new Set(group.map(li => li.splitLabel));
  const extra = Object.entries(map)
    .filter(([label, v]) => v != null && !have.has(label))
    .map(([label, v]) => ({
      description: `${ref.splitDesc || ''} → ${label}`.trim(),
      account: accountPathByName(label),
      amount: v,
      matchType: 'exact',
      splitId, splitTotal: ref.splitTotal, splitLabel: label,
      splitDesc: ref.splitDesc, splitQty: ref.splitQty, splitRate: ref.splitRate,
    }));
  if (extra.length) {
    let last = 0;
    b.lineItems.forEach((li, k) => { if (li.splitId === splitId) last = k; });
    b.lineItems.splice(last + 1, 0, ...extra);
  }

  // drop an unreported, still-empty duty sub-line (Sect 122 vs NTE52 are alternatives)
  const optional = ['Sect 122', 'NTE52', 'Prepaid Duty'];
  b.lineItems = b.lineItems.filter(li => !(
    li.splitId === splitId && optional.includes(li.splitLabel)
    && map[li.splitLabel] == null && !Number(li.amount)
  ));

  sortSplitGroup(b, splitId);
}

// Sub-line order inside a CBP group = the order the figures appear on the 7501:
// the tariff duty line (NTE 52 / Sect 122) first, then AD/CVD, then fees 499 and 501.
const CBP_ORDER = ['NTE52', 'Sect 122', 'Prepaid Duty', 'Merchandise Processing Fee', 'Harbor Maintenance Fee'];

function sortSplitGroup(b, splitId) {
  const idx = [];
  b.lineItems.forEach((li, k) => { if (li.splitId === splitId) idx.push(k); });
  if (idx.length < 2) return;
  const rank = li => { const i = CBP_ORDER.indexOf(li.splitLabel); return i < 0 ? CBP_ORDER.length : i; };
  const sorted = idx.map(k => b.lineItems[k])
    .map((li, i) => ({ li, i }))                                   // keep it stable
    .sort((a, z) => (rank(a.li) - rank(z.li)) || (a.i - z.i))
    .map(x => x.li);
  idx.forEach((k, n) => { b.lineItems[k] = sorted[n]; });
}

// Read an attached 7501 and auto-fill the CBP sub-lines (Sect 122 / NTE52 / Prepaid Duty / MPF / HMF).
async function readCbpAttachment(b, splitId, file, refresh) {
  const fd = new FormData(); fd.append('file', file);
  setStatus('Đang đọc file chỉ số CBP...', false);
  try {
    const r = await fetch('/api/cbp', { method: 'POST', body: fd });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Lỗi đọc file');

    // check container in 7501 matches this bill's container BEFORE filling
    const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const billC = norm(b.container), fileC = norm(d.container);
    if (billC && d.container && billC !== fileC) {
      const ok = confirm(`⚠ Container trên 7501 là "${d.container}" KHÁC container của bill "${b.container}".\n\n`
        + `Có thể bạn đính nhầm file. Vẫn dùng file này để điền số?`);
      if (!ok) { setStatus(`Đã hủy — container 7501 (${d.container}) không khớp bill (${b.container}).`, true); return; }
    } else if (!d.container) {
      const ok = confirm('Không đọc được số container trong file 7501 để đối chiếu.\n\nVẫn dùng file này?');
      if (!ok) { setStatus('Đã hủy — không đối chiếu được container từ 7501.', true); return; }
    } else if (!billC) {
      // bill chưa có container -> lấy luôn từ 7501
      b.container = d.container;
    }

    // 7501 figure -> account name. Sect 122 / MPF / HMF already exist as sub-lines;
    // NTE52 and Prepaid Duty (fee code AD) only get a sub-line when the file has them.
    const map = {
      'Sect 122': d.sect122,
      'NTE52': d.nte52,
      'Prepaid Duty': d.prepaidDuty,
      'Merchandise Processing Fee': d.mpf,
      'Harbor Maintenance Fee': d.hmf,
    };
    fillSplitGroup(b, splitId, map);
    render();

    const found = Object.entries(map).filter(([, v]) => v != null).map(([k]) => k);
    const cInfo = d.container ? ` · container ${d.container}${billC === fileC ? ' (khớp ✓)' : ''}` : '';
    if (found.length) setStatus(`Đã đọc ${found.length} chỉ số (${found.join(', ')})${cInfo}. Kiểm tra lại tổng CBP.`, false);
    else setStatus('Không đọc được chỉ số nào từ file — nhập tay, hoặc gửi mình 1 file mẫu để chỉnh parser.', true);
  } catch (e) { setStatus(String(e.message || e), true); }
}

function updateBadge(descRow, type) {
  const old = descRow.querySelector('.mt-badge');
  if (old) old.remove();
  const mt = BADGE[type];
  if (mt) { const bd = document.createElement('span'); bd.className = 'mt-badge ' + mt.c; bd.textContent = mt.t; descRow.appendChild(bd); }
}

async function rememberMapping(description, account) {
  if (!description || !account) return;
  try {
    const r = await fetch('/api/mappings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description, account }),
    });
    const d = await r.json();
    if (r.ok) { mappings = d.mappings; renderAcctStatus(); }
  } catch { /* ignore */ }
}

// Add N days to a MM/DD/YYYY date -> MM/DD/YYYY.
function addDays(mdy, days) {
  const m = String(mdy || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return '';
  const d = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  d.setDate(d.getDate() + days);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
}

// Build one module's IIF text client-side (mirrors server generateIIF).
function buildIIF(mode) {
  const ap = $('apAccount').value.trim() || 'Accounts Payable';
  const itemAcct = $('itemAccount').value.trim() || 'Logistic Clearance';
  const round2 = n => Math.round(n * 100) / 100;
  const selected = bills.filter(b => billIsItemMode(b) === (mode === 'service'));
  const out = [];
  out.push(['!TRNS','TRNSID','TRNSTYPE','DATE','ACCNT','NAME','CLASS','AMOUNT','DOCNUM','MEMO','CLEAR','TOPRINT','ADDR5','DUEDATE','TERMS'].join('\t'));
  if (mode === 'service')
    out.push(['!SPL','SPLID','TRNSTYPE','DATE','ACCNT','NAME','CLASS','AMOUNT','DOCNUM','MEMO','CLEAR','QNTY','PRICE','INVITEM','REIMBEXP','SERVICEDATE'].join('\t'));
  else
    out.push(['!SPL','SPLID','TRNSTYPE','DATE','ACCNT','NAME','CLASS','AMOUNT','DOCNUM','MEMO','CLEAR','QNTY','REIMBEXP','SERVICEDATE','OTHER2'].join('\t'));
  out.push('!ENDTRNS');
  for (const b of selected) {
    const cls = billClass(b);
    const lines = mode === 'service'
      ? collapseSplits(b.lineItems).filter(li => li.amount != null && !isNaN(li.amount))
      : (b.lineItems || []).filter(li => li.account && li.amount != null && !isNaN(li.amount));
    if (!lines.length) continue;
    const total = round2(lines.reduce((s, l) => s + Number(l.amount), 0));
    const due = addDays(b.date || '', 10);
    out.push(['TRNS','','BILL', b.date||'', ap, b.vendor||'', cls, (-total).toFixed(2), b.invoiceNumber||'', '', 'N', 'N', '', due, ''].join('\t'));
    for (const li of lines) {
      if (mode === 'service') {
        const q = li.qty != null ? String(li.qty) : '';
        const p = li.rate != null ? Number(li.rate).toFixed(2) : '';
        out.push(['SPL','','BILL', b.date||'', itemAcct, '', cls, Number(li.amount).toFixed(2), '', li.description||'', 'N', q, p, b.item||'', 'NOTHING', '0/0/0'].join('\t'));
      } else {
        out.push(['SPL','','BILL', b.date||'', li.account, '', cls, Number(li.amount).toFixed(2), '', '', 'N', '', 'NOTHING', '0/0/0', ''].join('\t'));
      }
    }
    out.push('ENDTRNS');
  }
  return out.join('\n');
}

// Preview reflects the active module (Bill Expense on 1, Bill Service on 2, hidden on 3).
function updatePreview() {
  if (!bills.length || activeModule === 3) { $('previewCard').hidden = true; return; }
  const mode = activeModule === 2 ? 'service' : 'expense';
  $('previewLabel').textContent = mode === 'service' ? 'Bill Service' : 'Bill Expense';
  $('previewCard').hidden = false;
  $('iifPreview').textContent = buildIIF(mode);
}

// Validate the bills of one mode (expense = account bills, service = item bills).
function validateForIIF(mode) {
  const errors = [], warnings = [];
  const known = new Set(accounts.map(a => a.path));
  const selected = bills.filter(b => billIsItemMode(b) === (mode === 'service'));
  if (!selected.length) errors.push(mode === 'service' ? 'Không có bill Service nào.' : 'Không có bill Expense nào.');
  selected.forEach((b, i) => {
    const tag = b.filename || ('Bill ' + (i + 1));
    if (!b.vendor || !b.vendor.trim()) errors.push(`${tag}: thiếu Vendor.`);
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(b.date || '')) errors.push(`${tag}: Ngày "${b.date || ''}" không đúng dạng MM/DD/YYYY.`);
    if (mode === 'service') {
      const its = (b.lineItems || []).filter(li => li.amount != null && !isNaN(li.amount));
      if (!its.length) errors.push(`${tag}: không có dòng nào.`);
      if (its.length && !b.item) errors.push(`${tag}: chưa chọn Item (mở Module 2 để chọn).`);
    } else {
      const items = (b.lineItems || []).filter(li => li.account && li.amount != null && !isNaN(li.amount));
      if (!items.length) errors.push(`${tag}: không có dòng chi phí hợp lệ.`);
      (b.lineItems || []).forEach(li => {
        if (li.amount && !li.account) errors.push(`${tag}: dòng "${li.description || ''}" có số tiền nhưng chưa chọn account.`);
        if (li.account && known.size && !known.has(li.account))
          warnings.push(`${tag}: account "${li.account}" chưa có trong Chart of Accounts — QuickBooks sẽ tự tạo khi import.`);
      });
      for (const [, s] of computeSplitStatus(b)) if (!s.ok) errors.push(`${tag}: tổng 3 dòng tách CBP chưa khớp số gốc.`);
    }
    const cls = billClass(b);
    if (!cls) warnings.push(`${tag}: không có class (cột Class đang để trống).`);
    else if (classes.length && !classExists(cls))
      warnings.push(`${tag}: class "${cls}" chưa tạo trong QuickBooks (sẽ tự tạo khi import).`);
  });
  return { errors, warnings };
}

async function downloadIIF(mode) {
  const { errors, warnings } = validateForIIF(mode);
  if (errors.length) {
    setStatus('Chưa xuất được — cần sửa: ' + errors.join(' | '), true);
    return;
  }
  if (warnings.length) {
    if (!confirm('Có một số lưu ý (vẫn xuất được):\n\n- ' + warnings.join('\n- ') + '\n\nTiếp tục tải file?')) return;
  }
  try {
    const r = await fetch('/api/iif', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bills, apAccount: $('apAccount').value.trim(), itemAccount: $('itemAccount').value.trim(), por: $('por').value.trim(), mode }),
    });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || 'Lỗi tạo IIF'); }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const fname = 'bills-' + mode + '.iif';
    const a = document.createElement('a');
    a.href = url; a.download = fname; a.click();
    URL.revokeObjectURL(url);
    setStatus(`Đã tải ${fname}. Mở QuickBooks → File → Utilities → Import → IIF Files để nhập.`, false);
  } catch (e) { setStatus(String(e.message || e), true); }
}

// ================= Invoice Export =================
function incrementInvNo(s) {
  const m = String(s || '').match(/^(.*?)(\d+)(\D*)$/);
  if (!m) return s ? s + '1' : '1';
  return m[1] + String(Number(m[2]) + 1).padStart(m[2].length, '0') + m[3];
}
function custOptions() { return customers.map(c => c.display); }
function serviceBills() { return bills.filter(b => billIsItemMode(b)); }

function renderCustStatus() {
  const el = $('custStatus'); if (!el) return;
  el.innerHTML = customers.length
    ? `Đã nạp <strong>${customers.length}</strong> khách: ${customers.map(c => escapeHtml(c.display)).join(', ')}.`
    : 'Chưa nạp danh sách khách — tải template, điền, rồi nạp lại.';
}

async function uploadCustomers(file) {
  const fd = new FormData(); fd.append('file', file);
  setStatus('Đang đọc danh sách khách...', false);
  try {
    const r = await fetch('/api/customers', { method: 'POST', body: fd });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Lỗi đọc customer list');
    customers = d.customers;
    renderCustStatus(); renderInvoiceExport();
    setStatus(`Đã nạp ${d.count} khách.`, false);
  } catch (e) { setStatus(String(e.message || e), true); }
}

function renderInvoiceExport() {
  const all = serviceBills();
  const custs = custOptions();
  // assign sequential invoice numbers to ALL invoices (consistent across both sub-tabs)
  let no = $('invStart').value.trim();
  for (const b of all) {
    b.invNo = no || '';
    if (!b.invCustomer && custs.length === 1) b.invCustomer = custs[0];
    no = no ? incrementInvNo(no) : '';
  }
  const missing = all.filter(b => classes.length && !classExists(billClass(b)));
  $('invCount').textContent = all.length;
  $('invMissCount').textContent = missing.length;
  $('invDataCount').textContent = invoiceLog.length;
  document.querySelectorAll('.inv-subtab').forEach(x => x.classList.toggle('active', x.dataset.inv === invActiveTab));

  const isData = invActiveTab === 'data';
  if (!isData) {
    const list = invActiveTab === 'missing' ? missing : all;
    const tbody = $('invoiceTable').querySelector('tbody');
    tbody.innerHTML = '';
    for (const b of list) for (const tr of invoiceRows(b, custs)) tbody.appendChild(tr);
    if (!all.length) $('invHint').innerHTML = 'Chưa có Bill Service — import bill service ở trên, hoặc nhập bill (CSM Service / Không) bên Bill Import.';
    else if (invActiveTab === 'missing') $('invHint').innerHTML = missing.length
      ? `⚠ <strong>${missing.length}</strong> invoice có class <strong>chưa tồn tại</strong>. Sửa Class cha để khớp (hoặc để QB tự tạo khi import).`
      : (classes.length ? '✓ Mọi invoice đều có class hợp lệ.' : 'Chưa nạp Class List để đối chiếu.');
    else $('invHint').innerHTML = `${all.length} invoice · số bắt đầu <strong>${$('invStart').value.trim() || '(chưa nhập)'}</strong>, tự tăng. Class cha mặc định lấy theo Bill Import (sửa được).`;
  } else {
    renderInvData();
  }

  const hasAny = all.length || invoiceLog.length;
  $('invBar').hidden = !hasAny;
  $('invResults').hidden = isData || !all.length;
  $('invData').hidden = !isData;
  updateInvoicePreview();
}

function renderInvData() {
  const tbody = $('invDataTable').querySelector('tbody');
  tbody.innerHTML = '';
  const money = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (const e of invoiceLog) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${escapeHtml(e.invNo || '')}</td><td>${escapeHtml(e.billNo || '')}</td>`
      + `<td>${escapeHtml(e.date || '')}</td><td>${escapeHtml(e.container || '')}</td>`
      + `<td class="num">${money(e.total)}</td>`;
    tbody.appendChild(tr);
  }
}

// One invoice = a group of rows (rowspan for invoice-level cells, one row per detail line).
function invoiceRows(b, custs) {
  const lines = collapseSplits(b.lineItems).filter(li => li.amount != null && !isNaN(li.amount));
  const rows = lines.length ? lines : [null];
  const R = rows.length;
  const trs = [];
  rows.forEach((li, k) => {
    const tr = document.createElement('tr');
    if (k === 0) {
      const span = td => { if (R > 1) td.rowSpan = R; return td; };
      // Số Bill (source bill invoice #) so you know which bill this invoice came from
      const tdBill = document.createElement('td'); span(tdBill); tdBill.className = 'inv-cell';
      tdBill.textContent = b.invoiceNumber || b.filename || ''; tr.appendChild(tdBill);
      // Invoice #
      const tdNo = document.createElement('td'); span(tdNo); tdNo.className = 'inv-cell';
      tdNo.textContent = b.invNo || '(đặt số bắt đầu)'; tr.appendChild(tdNo);
      // customer select
      const tdC = document.createElement('td'); span(tdC);
      const sel = document.createElement('select'); sel.className = 'item-select';
      sel.appendChild(new Option('— chọn khách —', ''));
      for (const c of custs) sel.appendChild(new Option(c, c));
      sel.value = b.invCustomer || '';
      if (!b.invCustomer) tdC.classList.add('need-item');
      sel.addEventListener('change', () => { b.invCustomer = sel.value; renderInvoiceExport(); });
      tdC.appendChild(sel); tr.appendChild(tdC);
      // Ngày, Container
      const td = t => { const c = document.createElement('td'); span(c); c.textContent = t || ''; return c; };
      tr.appendChild(td(b.date));
      tr.appendChild(td(b.container));
      // Class cha (dropdown, default from Bill Import) — has a "Không" option; syncs back to Bill Import
      const tdParent = document.createElement('td'); span(tdParent);
      const psel = document.createElement('select'); psel.className = 'item-select';
      const opts = new Set();
      for (const c of classes) { const segs = c.path.split(':'); if (segs.length > 1) opts.add(segs.slice(0, -1).join(':')); }
      opts.add('CSM Service');
      const por = $('por').value.trim(); if (por) opts.add(por);
      const cur = effectiveParent(b); // '' = Không
      if (cur && !opts.has(cur)) opts.add(cur);
      for (const o of opts) psel.appendChild(new Option(o, o));
      psel.appendChild(new Option('Không (chỉ số cont)', '__NONE__'));
      psel.value = cur === '' ? '__NONE__' : cur;
      psel.addEventListener('change', () => {
        const v = psel.value === '__NONE__' ? '' : psel.value;
        b.parentClass = v;
        // auto-fill customer: Không -> NP, CSM Service -> Cantho
        if (v === '') { const np = customers.find(c => /^NP/i.test(c.billName) || /np/i.test(c.display)); if (np) b.invCustomer = np.display; }
        else if (/^csm service$/i.test(v)) { const ct = customers.find(c => /cantho|caseamex/i.test(c.display + ' ' + c.billName)); if (ct) b.invCustomer = ct.display; }
        render(); renderInvoiceExport();
      });
      tdParent.appendChild(psel); tr.appendChild(tdParent);
      // Class (result + status)
      const tdCls = document.createElement('td'); span(tdCls);
      const cls = billClass(b);
      const ok = classes.length ? classExists(cls) : null;
      tdCls.className = 'result-cell ' + (ok === null ? '' : ok ? 'ok' : 'bad');
      tdCls.innerHTML = `<span class="rc-name">${escapeHtml(cls || '(trống)')}</span>`
        + (ok === null ? '' : `<span class="rc-badge">${ok ? '✓ đã có' : '⚠ chưa tạo'}</span>`);
      tr.appendChild(tdCls);
      // item select (one per invoice)
      const tdItem = document.createElement('td'); span(tdItem);
      const isel = document.createElement('select'); isel.className = 'item-select';
      isel.appendChild(new Option('— chọn item —', ''));
      for (const it of ITEMS) isel.appendChild(new Option(it, it));
      isel.value = b.item || '';
      if (!b.item) tdItem.classList.add('need-item');
      isel.addEventListener('change', () => { b.item = isel.value; render(); renderInvoiceExport(); });
      tdItem.appendChild(isel); tr.appendChild(tdItem);
    }
    // per-line: Memo (description), Qty, Rate, Amount
    const memo = document.createElement('td'); memo.textContent = li ? (li.description || '') : '(không có dòng)';
    const qty = document.createElement('td'); qty.className = 'num'; qty.textContent = li && li.qty != null ? li.qty : '';
    const rate = document.createElement('td'); rate.className = 'num'; rate.textContent = li && li.rate != null ? Number(li.rate).toFixed(2) : '';
    const amt = document.createElement('td'); amt.className = 'num'; amt.textContent = li ? Number(li.amount).toFixed(2) : '';
    tr.appendChild(memo); tr.appendChild(qty); tr.appendChild(rate); tr.appendChild(amt);
    trs.push(tr);
  });
  return trs;
}

function buildInvoiceIIF() {
  const ar = $('arAccount').value.trim() || 'Accounts Receivable';
  const income = $('incomeAccount').value.trim() || 'Logistic Clearance';
  const round2 = n => Math.round(n * 100) / 100;
  const out = [];
  out.push(['!TRNS','TRNSID','TRNSTYPE','DATE','ACCNT','NAME','CLASS','AMOUNT','DOCNUM','MEMO','CLEAR','TOPRINT','DUEDATE','TERMS'].join('\t'));
  out.push(['!SPL','SPLID','TRNSTYPE','DATE','ACCNT','NAME','CLASS','AMOUNT','DOCNUM','MEMO','CLEAR','QNTY','PRICE','INVITEM','TAXABLE'].join('\t'));
  out.push('!ENDTRNS');
  for (const b of serviceBills()) {
    const lines = collapseSplits(b.lineItems).filter(li => li.amount != null && !isNaN(li.amount));
    if (!lines.length) continue;
    const total = round2(lines.reduce((s, l) => s + Number(l.amount), 0));
    const cls = billClass(b);
    out.push(['TRNS','','INVOICE', b.date||'', ar, b.invCustomer||'', cls, total.toFixed(2), b.invNo||'', '', 'N', 'N', '', ''].join('\t'));
    for (const li of lines) {
      const q = li.qty != null ? String(li.qty) : '';
      const p = li.rate != null ? Number(li.rate).toFixed(2) : '';
      out.push(['SPL','','INVOICE', b.date||'', income, '', cls, (-Number(li.amount)).toFixed(2), '', li.description||'', 'N', q, p, b.item||'', 'N'].join('\t'));
    }
    out.push('ENDTRNS');
  }
  return out.join('\n');
}

function updateInvoicePreview() {
  if (!serviceBills().length) { $('invPreviewCard').hidden = true; return; }
  $('invPreviewCard').hidden = false;
  $('invPreview').textContent = buildInvoiceIIF();
}

async function downloadInvoice() {
  const list = serviceBills();
  if (!list.length) { setStatus('Không có Bill Service để xuất invoice.', true); return; }
  const errs = [];
  if (!$('invStart').value.trim()) errs.push('Chưa nhập số Invoice bắt đầu.');
  list.forEach((b, i) => {
    if (!b.invCustomer) errs.push(`Invoice ${b.invNo || (i + 1)}: chưa chọn khách hàng.`);
    if (!b.item) errs.push(`Invoice ${b.invNo || (i + 1)}: bill chưa chọn item (bên Bill Service).`);
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(b.date || '')) errs.push(`Invoice ${b.invNo || (i + 1)}: ngày không đúng dạng.`);
  });
  if (errs.length) { setStatus('Chưa xuất được: ' + errs.join(' | '), true); return; }
  try {
    const r = await fetch('/api/invoice-iif', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bills, arAccount: $('arAccount').value.trim(), incomeAccount: $('incomeAccount').value.trim(), por: $('por').value.trim() }),
    });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || 'Lỗi tạo Invoice IIF'); }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'invoices.iif'; a.click();
    URL.revokeObjectURL(url);
    const n = await saveInvoicesToData(); // lưu vào Data, KHÔNG tăng số invoice
    renderInvoiceExport();
    setStatus(`Đã tải invoices.iif · lưu ${n} invoice vào Data. Bấm "Làm mới" khi muốn sang lô mới (đổi số invoice).`, false);
  } catch (e) { setStatus(String(e.message || e), true); }
}

// Save the current invoices into the Data register (upsert by invNo). Returns count.
async function saveInvoicesToData() {
  const list = serviceBills();
  if (!list.length) return 0;
  const entries = list.map(b => ({
    invNo: b.invNo, billNo: b.invoiceNumber || b.filename || '', date: b.date, container: b.container,
    total: Math.round(collapseSplits(b.lineItems).filter(li => li.amount != null).reduce((s, l) => s + Number(l.amount), 0) * 100) / 100,
  }));
  try {
    const lr = await fetch('/api/invoice-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries }) });
    const ld = await lr.json(); if (lr.ok) invoiceLog = ld.log;
  } catch { /* ignore */ }
  return entries.length;
}

// "Làm mới": clear the current (invoiced) service bills from the screen and advance the
// invoice number for the next batch. The invoices stay saved in Data.
async function refreshInvoiceBatch() {
  const list = serviceBills();
  if (!list.length) { setStatus('Không có invoice để làm mới.', true); return; }
  await saveInvoicesToData(); // đảm bảo đã lưu vào Data
  let next = $('invStart').value.trim();
  for (let k = 0; k < list.length; k++) next = incrementInvNo(next);
  await fetch('/api/invoice-next', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ next }) }).catch(() => {});
  $('invStart').value = next;
  bills = bills.filter(b => !billIsItemMode(b)); // bỏ các invoice (bill service) đã làm
  invActiveTab = 'all';
  render();
  renderInvoiceExport();
  setStatus(`Đã làm mới — ẩn ${list.length} invoice (đã lưu ở Data). Số invoice kế tiếp: ${next}.`, false);
}

function invoicePrintErrors() {
  const list = serviceBills();
  const errs = [];
  if (!list.length) errs.push('Không có invoice.');
  if (!$('invStart').value.trim()) errs.push('Chưa nhập số Invoice bắt đầu.');
  list.forEach((b, i) => { if (!b.invCustomer) errs.push(`Invoice ${b.invNo || (i + 1)}: chưa chọn khách.`); });
  return errs;
}

let invPdfUrl = null;
// "In Invoice (PDF)" -> show a preview (all invoices in one PDF) in an iframe.
async function printInvoices() {
  const errs = invoicePrintErrors();
  if (errs.length) { setStatus('Chưa in được: ' + errs.join(' | '), true); return; }
  setStatus('Đang tạo bản xem trước PDF...', false);
  try {
    const r = await fetch('/api/invoice-preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bills, por: $('por').value.trim() }),
    });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || 'Lỗi tạo PDF'); }
    const blob = await r.blob();
    if (invPdfUrl) URL.revokeObjectURL(invPdfUrl);
    invPdfUrl = URL.createObjectURL(blob);
    $('invPdfFrame').src = invPdfUrl;
    $('invPdfPreviewCard').hidden = false;
    $('invPdfPreviewCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const n = await saveInvoicesToData();
    renderInvoiceExport();
    setStatus(`Đã tạo bản xem trước · lưu ${n} invoice vào Data. Bấm "Tải ZIP" để lấy file.`, false);
  } catch (e) { setStatus(String(e.message || e), true); }
}

// Download the ZIP (one PDF file per invoice).
async function downloadInvoiceZip() {
  const errs = invoicePrintErrors();
  if (errs.length) { setStatus('Chưa tải được: ' + errs.join(' | '), true); return; }
  try {
    const r = await fetch('/api/invoice-pdf', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bills, por: $('por').value.trim() }),
    });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || 'Lỗi tạo PDF'); }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'invoices-pdf.zip'; a.click();
    URL.revokeObjectURL(url);
    const n = await saveInvoicesToData();
    renderInvoiceExport();
    setStatus(`Đã tải invoices-pdf.zip — mỗi invoice 1 file · lưu ${n} invoice vào Data.`, false);
  } catch (e) { setStatus(String(e.message || e), true); }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
