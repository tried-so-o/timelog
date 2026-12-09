// ── Timelog main.js ──────────────────────────────────────────────────────────
// All interactions via data-action event delegation (CSP-safe, no inline JS)

const { invoke } = window.__TAURI__ ? window.__TAURI__.tauri : { invoke: null };
const isTauri = !!invoke;

// ── Storage ──────────────────────────────────────────────────────────────────
let entries = [];
let settings = {};
let nextId = Date.now();

async function loadEntries() {
  if (isTauri) {
    try {
      const raw = await invoke('read_data');
      entries = JSON.parse(raw || '[]');
    } catch (e) { entries = []; }
  } else {
    try { entries = JSON.parse(localStorage.getItem('tl-entries') || '[]'); } catch(e) { entries = []; }
  }
}

async function saveEntries() {
  if (isTauri) {
    try { await invoke('write_data', { data: JSON.stringify(entries) }); } catch(e) { console.error('save fail', e); }
  } else {
    localStorage.setItem('tl-entries', JSON.stringify(entries));
  }
}

async function loadSettings() {
  if (isTauri) {
    try {
      const raw = await invoke('read_settings');
      settings = JSON.parse(raw || '{}');
    } catch(e) { settings = {}; }
  } else {
    try { settings = JSON.parse(localStorage.getItem('tl-settings') || '{}'); } catch(e) { settings = {}; }
  }
  if (settings.api_key) {
    const inp = document.getElementById('settings-api-key');
    if (inp) inp.value = settings.api_key;
  }
}

async function saveSettings() {
  if (isTauri) {
    try { await invoke('write_settings', { data: JSON.stringify(settings) }); } catch(e) { console.error('settings save fail', e); }
  } else {
    localStorage.setItem('tl-settings', JSON.stringify(settings));
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function pad(n){ return String(n).padStart(2,'0'); }
function fmtSecs(s){
  const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sec = s%60;
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}
function fmtMins(mins){
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins/60), m = mins%60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
function todayStr(){
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}
function parseDate(s){ return new Date(s + 'T00:00:00'); }
function fmtDate(s){ return parseDate(s).toLocaleDateString('en-AU',{weekday:'short',day:'numeric',month:'short'}); }
function weekStart(offset=0){
  const d = new Date();
  d.setDate(d.getDate() - d.getDay() + 1 + offset*7);
  d.setHours(0,0,0,0);
  return d;
}
function dateStr(d){ return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; }
function fmtTime(date){
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function escHtml(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

const PROJECT_COLORS = {};
const COLOR_POOL = [
  ['var(--teal-light)','var(--teal-dark)'],
  ['var(--purple-light)','var(--purple)'],
  ['var(--amber-light)','var(--amber)'],
  ['var(--blue-light)','var(--blue)'],
  ['var(--red-light)','var(--red)'],
  ['var(--gray-light)','var(--gray)'],
];
let colorIdx = 0;
function projectColor(p){
  if (!PROJECT_COLORS[p]) PROJECT_COLORS[p] = COLOR_POOL[(colorIdx++) % COLOR_POOL.length];
  return PROJECT_COLORS[p];
}

// ── Timer state ──────────────────────────────────────────────────────────────
let timerInterval = null;
let timerStart = null;
let timerRunning = false;
let timerElapsed = 0;
let timerStartTime = null; // actual clock time when started

function toggleTimer(){
  if (!timerRunning) startTimer(); else stopTimer();
}

function startTimer(){
  timerStart = Date.now() - timerElapsed * 1000;
  timerStartTime = new Date();
  timerRunning = true;
  timerInterval = setInterval(() => {
    timerElapsed = Math.floor((Date.now() - timerStart) / 1000);
    document.getElementById('timer-display').textContent = fmtSecs(timerElapsed);
    document.getElementById('timer-display').classList.add('running');
    renderSummary();
  }, 1000);
  document.getElementById('timer-main-btn').innerHTML = '<i class="ti ti-player-stop"></i> Stop';
  document.getElementById('timer-cancel').style.display = '';
  const proj = document.getElementById('timer-project').value.trim() || 'task';
  document.getElementById('timer-label').textContent = `Tracking: ${proj}`;
}

function stopTimer(){
  clearInterval(timerInterval);
  timerRunning = false;
  const mins = Math.round(timerElapsed / 60) || 1;
  const proj = document.getElementById('timer-project').value.trim();
  const endTime = new Date();
  const entry = {
    id: nextId++,
    title: proj || 'Untimed task',
    project: proj || 'General',
    minutes: mins,
    date: todayStr(),
    ts: Date.now(),
    source: 'timer',
    startTime: timerStartTime ? fmtTime(timerStartTime) : null,
    endTime: fmtTime(endTime)
  };
  entries.unshift(entry);
  saveEntries();
  resetTimer();
  switchTab('today');
  renderToday();
}

function cancelTimer(){
  clearInterval(timerInterval);
  timerRunning = false;
  resetTimer();
}

function resetTimer(){
  timerElapsed = 0;
  timerStart = null;
  timerStartTime = null;
  document.getElementById('timer-display').textContent = '00:00:00';
  document.getElementById('timer-display').classList.remove('running');
  document.getElementById('timer-label').textContent = 'Ready to track';
  document.getElementById('timer-main-btn').innerHTML = '<i class="ti ti-player-play"></i> Start';
  document.getElementById('timer-cancel').style.display = 'none';
  renderSummary();
}

// ── Summary bar ──────────────────────────────────────────────────────────────
function renderSummary(){
  const bar = document.getElementById('summary-bar');
  const today = todayStr();
  const todayEntries = entries.filter(e => e.date === today);
  let totalMins = todayEntries.reduce((s,e) => s + (e.minutes||0), 0);
  if (timerRunning) totalMins += Math.floor(timerElapsed / 60);

  if (totalMins === 0 && !timerRunning) { bar.innerHTML = ''; return; }

  const byProj = {};
  todayEntries.forEach(e => {
    const p = e.project || 'General';
    byProj[p] = (byProj[p]||0) + e.minutes;
  });
  if (timerRunning) {
    const p = document.getElementById('timer-project').value.trim() || 'General';
    byProj[p] = (byProj[p]||0) + Math.floor(timerElapsed / 60);
  }

  let chips = '';
  Object.entries(byProj).sort((a,b) => b[1]-a[1]).forEach(([p,m]) => {
    const [bg,fg] = projectColor(p);
    chips += `<span class="proj-chip" style="background:${bg};color:${fg};">${escHtml(p)} ${fmtMins(m)}</span> `;
  });

  bar.innerHTML = `<div class="summary-bar">${timerRunning ? '<span class="summary-pulse"></span>' : ''}<span class="total">${fmtMins(totalMins)}</span> today ${chips}</div>`;
}

// ── AI natural language parsing ──────────────────────────────────────────────
async function parseAndLog(){
  const input = document.getElementById('log-input');
  const text = input.value.trim();
  if (!text) return;

  const apiKey = settings.api_key || '';
  if (!apiKey) {
    const pr = document.getElementById('parse-result');
    pr.style.display = 'block';
    pr.innerHTML = '<div class="ai-parse" style="color:var(--red);">No API key set. Go to Settings (⚙) and add your Anthropic key.</div>';
    return;
  }

  const icon = document.getElementById('log-send-icon');
  icon.className = 'ti ti-loader spin';
  const pr = document.getElementById('parse-result');
  pr.style.display = 'block';
  pr.innerHTML = '<div class="ai-parse">Parsing…</div>';

  const today = todayStr();
  const body = JSON.stringify({
    model: 'claude-sonnet-4-6',
    max_tokens: 1000,
    system: `You extract time log entries from natural language. Today is ${today}. Return ONLY a JSON array. Each entry: { "title": string, "project": string, "minutes": number, "date": "YYYY-MM-DD" }. Rules: Parse durations like "2h", "30 mins", "1.5h". If no project, infer or use "General". If no date, use today. Split multi-line entries. If no duration given, estimate reasonably. JSON array only, no markdown.`,
    messages: [{ role:'user', content: text }]
  });

  try {
    let data;
    if (isTauri) {
      const raw = await invoke('claude_api', { apiKey, body });
      data = JSON.parse(raw);
    } else {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type':'application/json', 'x-api-key': apiKey, 'anthropic-version':'2023-06-01', 'anthropic-dangerous-direct-browser-access':'true' },
        body
      });
      data = await resp.json();
    }
    const rawText = (data.content||[]).filter(b => b.type==='text').map(b => b.text).join('');
    const clean = rawText.replace(/```json|```/g,'').trim();
    let parsed = JSON.parse(clean);
    if (!Array.isArray(parsed) || !parsed.length) throw new Error('parse failed');

    parsed.forEach(e => {
      entries.unshift({ id:nextId++, title:e.title, project:e.project||'General', minutes:Math.round(e.minutes)||30, date:e.date||today, ts:Date.now(), source:'ai' });
    });
    saveEntries();
    renderSummary();

    const total = parsed.reduce((s,e) => s+e.minutes, 0);
    pr.innerHTML = `<div class="ai-parse"><strong>${parsed.length} entr${parsed.length===1?'y':'ies'} logged</strong> — ${fmtMins(total)} total<br>${parsed.map(e => `<span style="color:var(--text3)">·</span> ${fmtMins(e.minutes)} ${escHtml(e.title)}${e.project ? ' <span style="color:var(--text3)">['+escHtml(e.project)+']</span>' : ''}`).join('<br>')}</div>`;
    input.value = '';
  } catch(err) {
    pr.innerHTML = `<div class="ai-parse" style="color:var(--red);">Failed: ${escHtml(err.message || 'Could not parse — check your API key or try rephrasing.')}</div>`;
  }
  icon.className = 'ti ti-send';
}

// ── Today view ───────────────────────────────────────────────────────────────
const collapsedDays = new Set();

function renderToday(){
  const list = document.getElementById('today-list');
  if (!entries.length) {
    list.innerHTML = '<div class="empty"><i class="ti ti-clock" style="font-size:22px;display:block;margin:0 auto 6px;"></i>Nothing logged yet</div>';
    return;
  }

  const byDay = {};
  entries.forEach(e => { if(!byDay[e.date]) byDay[e.date]=[]; byDay[e.date].push(e); });
  const sortedDates = Object.keys(byDay).sort((a,b) => b.localeCompare(a));
  const today = todayStr();

  let html = '';
  sortedDates.forEach(date => {
    const dayEs = byDay[date];
    const isToday = date === today;
    const collapsed = isToday ? collapsedDays.has(date) : !collapsedDays.has(date);
    const dayTotal = dayEs.reduce((s,e) => s + e.minutes, 0);
    const label = isToday ? 'TODAY' : fmtDate(date).toUpperCase();

    html += `<div class="day-header" data-action="toggle-day" data-date="${date}">
      <i class="ti ti-chevron-down day-chevron${collapsed ? ' collapsed' : ''}"></i>
      <span class="section-label" style="margin:0;">${label}</span>
      <span style="font-size:11px;color:var(--text2);margin-left:4px;">${fmtMins(dayTotal)}</span>
    </div>`;
    html += `<div class="day-entries${collapsed ? ' collapsed' : ''}">`;
    dayEs.forEach(e => {
      const [bg,fg] = projectColor(e.project||'General');
      const hasNotes = e.notes && e.notes.trim().length > 0;
      html += `<div class="entry" data-action="edit-entry" data-id="${e.id}">
        <div class="entry-body">
          <div class="entry-title">${escHtml(e.title)}${hasNotes ? ' <i class="ti ti-notes" style="font-size:11px;color:var(--teal);vertical-align:-1px;" title="Has notes"></i>' : ''}</div>
          <div class="entry-meta">
            <span class="badge sheet-project" style="background:${bg};color:${fg};">${escHtml(e.project||'General')}</span>
            ${e.startTime ? `<span>${e.startTime}${e.endTime ? '–'+e.endTime : ''}</span>` : ''}
            <span style="color:var(--text3);">${e.source==='timer'?'<i class="ti ti-clock" style="font-size:10px;vertical-align:-1px;"></i> timer':'<i class="ti ti-sparkles" style="font-size:10px;vertical-align:-1px;"></i> ai'}</span>
          </div>
        </div>
        <div class="entry-dur">${fmtMins(e.minutes)}</div>
      </div>`;
    });
    html += '</div>';
  });
  list.innerHTML = html;
}

// ── Edit modal ───────────────────────────────────────────────────────────────
let editingId = null;

function openEdit(id){
  const e = entries.find(x => x.id === id);
  if (!e) return;
  editingId = id;
  document.getElementById('edit-title').value = e.title || '';
  document.getElementById('edit-project').value = e.project || '';
  document.getElementById('edit-date').value = e.date || todayStr();
  document.getElementById('edit-notes').value = e.notes || '';
  document.getElementById('edit-start').value = e.startTime || '';
  document.getElementById('edit-end').value = e.endTime || '';
  document.getElementById('edit-duration').value = e.minutes || '';
  document.getElementById('edit-modal').style.display = 'flex';
  calcDurHint();
}

function calcDurHint(){
  const s = document.getElementById('edit-start').value;
  const e = document.getElementById('edit-end').value;
  const hint = document.getElementById('dur-hint');
  if (s && e) {
    const [sh,sm] = s.split(':').map(Number);
    const [eh,em] = e.split(':').map(Number);
    let diff = (eh*60+em) - (sh*60+sm);
    if (diff < 0) diff += 24*60;
    document.getElementById('edit-duration').value = diff;
    hint.textContent = `${fmtMins(diff)} (auto-calculated from times)`;
  } else {
    hint.textContent = 'Set start & end to auto-calculate, or type minutes directly.';
  }
}

function saveEdit(){
  const e = entries.find(x => x.id === editingId);
  if (!e) return;
  e.title = document.getElementById('edit-title').value.trim() || e.title;
  e.project = document.getElementById('edit-project').value.trim() || e.project;
  e.date = document.getElementById('edit-date').value || e.date;
  e.notes = document.getElementById('edit-notes').value.trim();
  e.startTime = document.getElementById('edit-start').value || e.startTime;
  e.endTime = document.getElementById('edit-end').value || e.endTime;
  const dur = parseInt(document.getElementById('edit-duration').value);
  if (dur > 0) e.minutes = dur;
  saveEntries();
  document.getElementById('edit-modal').style.display = 'none';
  renderToday();
  renderSummary();
}

function deleteEntry(id){
  entries = entries.filter(e => e.id !== id);
  saveEntries();
  renderToday();
  renderSummary();
}

// ── Timesheet ────────────────────────────────────────────────────────────────
let weekOffset = 0;

function renderSheet(){
  const ws = weekStart(weekOffset);
  const we = new Date(ws); we.setDate(we.getDate()+6);
  document.getElementById('week-label').textContent = `${ws.toLocaleDateString('en-AU',{day:'numeric',month:'short'})} – ${we.toLocaleDateString('en-AU',{day:'numeric',month:'short',year:'numeric'})}`;

  const days = Array.from({length:7},(_,i) => { const d=new Date(ws); d.setDate(d.getDate()+i); return dateStr(d); });
  const weekEntries = entries.filter(e => e.date >= days[0] && e.date <= days[6]);

  if (!weekEntries.length) {
    document.getElementById('sheet-content').innerHTML = '<div class="empty">No entries this week</div>';
    return;
  }

  const byProject = {};
  weekEntries.forEach(e => {
    const p = e.project||'General';
    if (!byProject[p]) byProject[p] = { total:0, days:{} };
    byProject[p].total += e.minutes;
    byProject[p].days[e.date] = (byProject[p].days[e.date]||0) + e.minutes;
  });

  const dayHeaders = days.map(d => parseDate(d).toLocaleDateString('en-AU',{weekday:'short',day:'numeric'}));
  let html = `<table class="sheet-table"><thead><tr><th>Project</th>${dayHeaders.map(d => `<th>${d}</th>`).join('')}<th style="text-align:right;">Total</th></tr></thead><tbody>`;

  let grandTotal = 0;
  const dayTotals = days.map(() => 0);

  Object.entries(byProject).sort((a,b) => b[1].total-a[1].total).forEach(([proj,data]) => {
    const [bg,fg] = projectColor(proj);
    html += `<tr><td><span class="badge sheet-project" style="background:${bg};color:${fg};">${escHtml(proj)}</span></td>`;
    days.forEach((d,i) => {
      const mins = data.days[d]||0;
      dayTotals[i] += mins;
      html += `<td style="color:${mins?'var(--text)':'var(--text3)'};">${mins?fmtMins(mins):'—'}</td>`;
    });
    grandTotal += data.total;
    html += `<td style="text-align:right;font-weight:500;">${fmtMins(data.total)}</td></tr>`;
  });

  html += `<tr class="total-row"><td>Total</td>`;
  dayTotals.forEach(m => { html += `<td>${m?fmtMins(m):'—'}</td>`; });
  html += `<td style="text-align:right;">${fmtMins(grandTotal)}</td></tr></tbody></table>`;
  document.getElementById('sheet-content').innerHTML = html;
}

// ── CSV Export ────────────────────────────────────────────────────────────────
async function exportCSV(){
  const ws = weekStart(weekOffset);
  const days = Array.from({length:7},(_,i) => { const d=new Date(ws); d.setDate(d.getDate()+i); return dateStr(d); });
  const weekEntries = entries.filter(e => e.date >= days[0] && e.date <= days[6]);

  let csv = 'Date,Project,Description,Minutes,Hours,Start,End,Notes\n';
  weekEntries.sort((a,b) => a.date.localeCompare(b.date)).forEach(e => {
    const h = (e.minutes/60).toFixed(2);
    csv += `${e.date},"${(e.project||'General').replace(/"/g,'""')}","${(e.title||'').replace(/"/g,'""')}",${e.minutes},${h},${e.startTime||''},${e.endTime||''},"${(e.notes||'').replace(/"/g,'""')}"\n`;
  });

  if (isTauri) {
    try {
      const { save } = window.__TAURI__.dialog;
      const path = await save({ defaultPath: `timelog-week-${days[0]}.csv`, filters: [{ name:'CSV', extensions:['csv'] }] });
      if (path) {
        await invoke('save_csv', { path, content: csv });
      }
    } catch(e) { console.error('export fail', e); }
  } else {
    const blob = new Blob([csv], {type:'text/csv'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `timelog-week-${days[0]}.csv`; a.click();
    URL.revokeObjectURL(url);
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// ── VAULT (credential storage) ───────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
let vaultUnlocked = false;
let vaultItems = [];
let vaultEditId = null;
let vaultMasterPw = '';

function renderVault(){
  const content = document.getElementById('vault-content');

  if (!vaultUnlocked) {
    content.innerHTML = `
      <div class="vault-lock">
        <i class="ti ti-lock"></i>
        <p>Enter your master password to unlock the vault</p>
        <div class="vault-pw-row">
          <input class="fld" id="vault-master-pw" type="password" placeholder="Master password" />
          <button class="btn-save" data-action="vault-unlock" style="width:auto;padding:7px 14px;">Unlock</button>
        </div>
        <div class="settings-hint" style="margin-top:8px;" id="vault-lock-hint">First time? Choose a master password. It encrypts your vault file.</div>
      </div>`;
    setTimeout(() => {
      const inp = document.getElementById('vault-master-pw');
      if (inp) inp.focus();
    }, 50);
    return;
  }

  let html = `<div class="vault-toolbar">
    <button class="primary" data-action="vault-add"><i class="ti ti-plus"></i> Add</button>
    <button data-action="vault-lock-btn"><i class="ti ti-lock"></i> Lock</button>
    <span class="vault-count">${vaultItems.length} credential${vaultItems.length !== 1 ? 's' : ''}</span>
  </div>`;

  if (vaultItems.length > 3) {
    html += `<input class="vault-search" id="vault-search" placeholder="Search credentials..." data-action="vault-search-input" />`;
  }

  html += '<div id="vault-list">';
  html += renderVaultList(vaultItems);
  html += '</div>';

  content.innerHTML = html;
}

function renderVaultList(items){
  if (!items.length) {
    return '<div class="empty"><i class="ti ti-lock" style="font-size:22px;display:block;margin:0 auto 6px;"></i>No credentials saved yet</div>';
  }

  let html = '';
  items.forEach(item => {
    html += `<div class="vault-item">
      <div class="vault-item-body" data-action="vault-edit" data-id="${item.id}">
        <div class="vault-item-label">${escHtml(item.label)}</div>
        <div class="vault-item-user">${escHtml(item.username)}</div>
        ${item.url ? `<div class="vault-item-url">${escHtml(item.url)}</div>` : ''}
      </div>
      <div class="vault-item-actions">
        <button data-action="vault-copy-user" data-id="${item.id}" title="Copy username"><i class="ti ti-user"></i></button>
        <button data-action="vault-copy-pw" data-id="${item.id}" title="Copy password"><i class="ti ti-key"></i></button>
      </div>
    </div>`;
  });
  return html;
}

async function unlockVault(){
  const pwInput = document.getElementById('vault-master-pw');
  const pw = pwInput ? pwInput.value : '';
  if (!pw) return;

  vaultMasterPw = pw;
  const hint = document.getElementById('vault-lock-hint');

  if (isTauri) {
    try {
      const exists = await invoke('vault_exists');
      if (exists) {
        const raw = await invoke('read_vault', { masterPassword: pw });
        vaultItems = JSON.parse(raw || '[]');
      } else {
        vaultItems = [];
        await invoke('write_vault', { masterPassword: pw, data: '[]' });
      }
      vaultUnlocked = true;
      renderVault();
    } catch(e) {
      if (hint) {
        hint.textContent = 'Wrong password or vault corrupted. Try again.';
        hint.style.color = 'var(--red)';
      }
      pwInput.value = '';
      pwInput.focus();
    }
  } else {
    // localStorage fallback (not encrypted)
    try {
      vaultItems = JSON.parse(localStorage.getItem('tl-vault') || '[]');
      vaultUnlocked = true;
      renderVault();
    } catch(e) { vaultItems = []; vaultUnlocked = true; renderVault(); }
  }
}

async function saveVault(){
  if (isTauri) {
    try { await invoke('write_vault', { masterPassword: vaultMasterPw, data: JSON.stringify(vaultItems) }); } catch(e) { console.error('vault save fail', e); }
  } else {
    localStorage.setItem('tl-vault', JSON.stringify(vaultItems));
  }
}

function lockVault(){
  vaultUnlocked = false;
  vaultItems = [];
  vaultMasterPw = '';
  renderVault();
}

function openVaultModal(id){
  vaultEditId = id;
  const item = id ? vaultItems.find(x => x.id === id) : null;
  document.getElementById('vault-modal-title').textContent = item ? 'Edit credential' : 'Add credential';
  document.getElementById('vault-label').value = item ? item.label : '';
  document.getElementById('vault-url').value = item ? (item.url||'') : '';
  document.getElementById('vault-username').value = item ? item.username : '';
  document.getElementById('vault-password').value = item ? item.password : '';
  document.getElementById('vault-password').type = 'text';
  document.getElementById('vault-pw-eye').className = 'ti ti-eye-off';
  document.getElementById('vault-notes').value = item ? (item.notes||'') : '';
  document.getElementById('vault-delete-btn').style.display = item ? '' : 'none';
  document.getElementById('vault-modal').style.display = 'flex';
}

function saveVaultItem(){
  const label = document.getElementById('vault-label').value.trim();
  const username = document.getElementById('vault-username').value.trim();
  const password = document.getElementById('vault-password').value;
  if (!label) return;

  if (vaultEditId) {
    const item = vaultItems.find(x => x.id === vaultEditId);
    if (item) {
      item.label = label;
      item.url = document.getElementById('vault-url').value.trim();
      item.username = username;
      item.password = password;
      item.notes = document.getElementById('vault-notes').value.trim();
      item.updated = Date.now();
    }
  } else {
    vaultItems.push({
      id: Date.now(),
      label,
      url: document.getElementById('vault-url').value.trim(),
      username,
      password,
      notes: document.getElementById('vault-notes').value.trim(),
      created: Date.now(),
      updated: Date.now()
    });
  }

  saveVault();
  document.getElementById('vault-modal').style.display = 'none';
  renderVault();
}

function deleteVaultItem(){
  if (!vaultEditId) return;
  vaultItems = vaultItems.filter(x => x.id !== vaultEditId);
  saveVault();
  document.getElementById('vault-modal').style.display = 'none';
  renderVault();
}

function copyToClipboard(text, label){
  navigator.clipboard.writeText(text).then(() => {
    showToast(`${label} copied!`);
  }).catch(() => {
    // Fallback
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(`${label} copied!`);
  });
}

function showToast(msg){
  const toast = document.getElementById('copied-toast');
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 1500);
}

function filterVault(){
  const q = (document.getElementById('vault-search')?.value || '').toLowerCase();
  const filtered = q ? vaultItems.filter(item =>
    item.label.toLowerCase().includes(q) ||
    item.username.toLowerCase().includes(q) ||
    (item.url||'').toLowerCase().includes(q)
  ) : vaultItems;
  document.getElementById('vault-list').innerHTML = renderVaultList(filtered);
}

// ══════════════════════════════════════════════════════════════════════════════
// ── AGENT (Gmail-connected AI assistant) ─────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
let agentMessages = []; // {role:'user'|'assistant'|'system', content:string}
let agentBusy = false;
let gmailConnected = false;

async function checkGmailStatus(){
  const statusEl = document.getElementById('gmail-status');
  const connectBtn = document.getElementById('gmail-connect-btn');
  const disconnectBtn = document.getElementById('gmail-disconnect-btn');
  if (!statusEl) return;

  if (isTauri) {
    try {
      gmailConnected = await invoke('gmail_is_connected');
    } catch(e) { gmailConnected = false; }
  }

  if (gmailConnected) {
    statusEl.innerHTML = '<span style="color:var(--teal);">✓ Connected to Gmail</span>';
    if (connectBtn) connectBtn.textContent = 'Reconnect';
    if (disconnectBtn) disconnectBtn.style.display = '';
  } else {
    statusEl.innerHTML = 'Not connected';
    if (connectBtn) connectBtn.textContent = 'Connect Gmail';
    if (disconnectBtn) disconnectBtn.style.display = 'none';
  }

  // Load saved Google creds
  if (settings.gmail_client_id) {
    const inp = document.getElementById('gmail-client-id');
    if (inp) inp.value = settings.gmail_client_id;
  }
  if (settings.gmail_client_secret) {
    const inp = document.getElementById('gmail-client-secret');
    if (inp) inp.value = settings.gmail_client_secret;
  }
}

async function connectGmail(){
  const clientId = document.getElementById('gmail-client-id').value.trim();
  const clientSecret = document.getElementById('gmail-client-secret').value.trim();
  if (!clientId || !clientSecret) {
    showToast('Enter Google Client ID and Secret first');
    return;
  }

  // Save creds
  settings.gmail_client_id = clientId;
  settings.gmail_client_secret = clientSecret;
  await saveSettings();

  if (!isTauri) {
    showToast('Gmail connection requires the desktop app');
    return;
  }

  try {
    // Get auth URL and open in browser
    const authUrl = await invoke('gmail_auth_url', { clientId });

    // Start listener FIRST (it blocks until callback received)
    const listenerPromise = invoke('gmail_start_auth_listener', { clientId, clientSecret });

    // Open browser for user to log in
    const { open } = window.__TAURI__.shell;
    await open(authUrl);

    document.getElementById('gmail-status').innerHTML = '<span style="color:var(--amber);">Waiting for Google sign-in...</span>';

    // Wait for the callback
    await listenerPromise;

    gmailConnected = true;
    checkGmailStatus();
    showToast('Gmail connected!');
  } catch(e) {
    document.getElementById('gmail-status').innerHTML = `<span style="color:var(--red);">Failed: ${escHtml(e)}</span>`;
  }
}

async function disconnectGmail(){
  if (isTauri) {
    try { await invoke('gmail_disconnect'); } catch(e) {}
  }
  gmailConnected = false;
  checkGmailStatus();
  showToast('Gmail disconnected');
}

function renderAgent(){
  const statusEl = document.getElementById('agent-status');
  if (!gmailConnected) {
    statusEl.innerHTML = '<div class="agent-msg system">Gmail not connected. Go to ⚙ Settings to connect.</div>';
  } else {
    statusEl.innerHTML = '<div class="agent-msg system" style="background:var(--teal-light);color:var(--teal);">Gmail connected — ask me anything about your emails</div>';
  }

  const chat = document.getElementById('agent-chat');
  if (!agentMessages.length) {
    chat.innerHTML = '';
    return;
  }

  let html = '';
  agentMessages.forEach(m => {
    html += `<div class="agent-msg ${m.role}">${escHtml(m.content)}</div>`;
  });
  chat.innerHTML = html;
  chat.scrollTop = chat.scrollHeight;
}

async function fetchGmailContext(query){
  if (!gmailConnected || !isTauri) return null;

  const clientId = settings.gmail_client_id || '';
  const clientSecret = settings.gmail_client_secret || '';
  if (!clientId || !clientSecret) return null;

  try {
    const raw = await invoke('gmail_list', {
      clientId, clientSecret,
      query: query || 'in:inbox is:unread',
      maxResults: 10
    });
    const messages = JSON.parse(raw || '[]');

    // Extract headers from each message
    const summaries = messages.map(msg => {
      const headers = msg.payload?.headers || [];
      const get = (name) => (headers.find(h => h.name?.toLowerCase() === name.toLowerCase()) || {}).value || '';
      return {
        id: msg.id,
        from: get('From'),
        to: get('To'),
        subject: get('Subject'),
        date: get('Date'),
        snippet: msg.snippet || ''
      };
    });

    return summaries;
  } catch(e) {
    console.error('Gmail fetch error:', e);
    return null;
  }
}

async function readEmailBody(messageId){
  if (!gmailConnected || !isTauri) return null;
  const clientId = settings.gmail_client_id || '';
  const clientSecret = settings.gmail_client_secret || '';

  try {
    const raw = await invoke('gmail_read', { clientId, clientSecret, messageId });
    const msg = JSON.parse(raw);

    // Decode body from base64
    let body = '';
    const payload = msg.payload || {};

    function extractText(part) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        // base64url decode
        const decoded = atob(part.body.data.replace(/-/g, '+').replace(/_/g, '/'));
        body += decoded;
      }
      if (part.parts) part.parts.forEach(extractText);
    }

    extractText(payload);
    return body || msg.snippet || '';
  } catch(e) {
    return null;
  }
}

async function agentSend(){
  const input = document.getElementById('agent-input');
  const text = input.value.trim();
  if (!text || agentBusy) return;

  const apiKey = settings.api_key || '';
  if (!apiKey) {
    agentMessages.push({role:'system', content:'No Anthropic API key set. Go to ⚙ Settings.'});
    renderAgent();
    return;
  }

  agentMessages.push({role:'user', content: text});
  input.value = '';
  renderAgent();

  agentBusy = true;
  const icon = document.getElementById('agent-send-icon');
  icon.className = 'ti ti-loader spin';

  // Build context
  let systemPrompt = `You are a helpful assistant embedded in a time tracking desktop app called Timelog. Today is ${todayStr()}. The user is ${settings.user_name || 'the user'}.

You can help with:
- Summarising and searching emails
- Drafting email replies
- Creating weekly updates from time logs
- General questions and tasks

Be concise and direct. Format responses as plain text.`;

  // Gather email context if Gmail connected
  let emailContext = '';
  if (gmailConnected) {
    // Determine search query from user message
    let gmailQuery = 'in:inbox';
    const lowerText = text.toLowerCase();
    if (lowerText.includes('unread')) gmailQuery = 'in:inbox is:unread';
    else if (lowerText.includes('sent')) gmailQuery = 'in:sent';
    else if (lowerText.includes('starred') || lowerText.includes('important')) gmailQuery = 'is:starred';
    else if (lowerText.includes('from ')) {
      const match = text.match(/from\s+(\S+)/i);
      if (match) gmailQuery = `from:${match[1]}`;
    }
    else if (lowerText.includes('about ') || lowerText.includes('regarding ')) {
      const match = text.match(/(?:about|regarding)\s+(.+?)(?:\?|$)/i);
      if (match) gmailQuery = match[1].trim();
    }

    const emails = await fetchGmailContext(gmailQuery);
    if (emails && emails.length) {
      emailContext = '\n\nRECENT EMAILS:\n' + emails.map((e, i) =>
        `[${i+1}] ID:${e.id} | From: ${e.from} | Subject: ${e.subject} | Date: ${e.date}\n    Preview: ${e.snippet}`
      ).join('\n');

      // If the user seems to want to read a specific email, fetch its body
      if (lowerText.includes('read') || lowerText.includes('show me') || lowerText.includes('open') || lowerText.includes('full')) {
        // Try to read the first email's full body
        if (emails[0]) {
          const body = await readEmailBody(emails[0].id);
          if (body) {
            emailContext += `\n\nFULL EMAIL [1] BODY:\n${body.substring(0, 3000)}`;
          }
        }
      }
    }
  }

  // Add time log context
  const todayEntries = entries.filter(e => e.date === todayStr());
  let timeContext = '';
  if (todayEntries.length) {
    timeContext = '\n\nTODAY\'S TIME LOGS:\n' + todayEntries.map(e =>
      `- ${fmtMins(e.minutes)} | ${e.project || 'General'} | ${e.title}${e.notes ? ' | Notes: ' + e.notes : ''}`
    ).join('\n');
  }

  // For weekly update, add week entries
  if (lowerText.includes('week')) {
    const ws = weekStart(0);
    const days = Array.from({length:7},(_,i) => { const d=new Date(ws); d.setDate(d.getDate()+i); return dateStr(d); });
    const weekEntries = entries.filter(e => e.date >= days[0] && e.date <= days[6]);
    if (weekEntries.length) {
      timeContext += '\n\nTHIS WEEK\'S TIME LOGS:\n' + weekEntries.map(e =>
        `- ${e.date} | ${fmtMins(e.minutes)} | ${e.project || 'General'} | ${e.title}`
      ).join('\n');
    }
  }

  systemPrompt += emailContext + timeContext;

  // Build messages for Claude
  const claudeMessages = agentMessages
    .filter(m => m.role !== 'system')
    .map(m => ({role: m.role, content: m.content}));

  const body = JSON.stringify({
    model: 'claude-sonnet-4-6',
    max_tokens: 2000,
    system: systemPrompt,
    messages: claudeMessages
  });

  try {
    let data;
    if (isTauri) {
      const raw = await invoke('claude_api', { apiKey, body });
      data = JSON.parse(raw);
    } else {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type':'application/json', 'x-api-key': apiKey, 'anthropic-version':'2023-06-01', 'anthropic-dangerous-direct-browser-access':'true' },
        body
      });
      data = await resp.json();
    }

    const reply = (data.content||[]).filter(b => b.type==='text').map(b => b.text).join('');
    agentMessages.push({role:'assistant', content: reply || 'No response.'});
  } catch(err) {
    agentMessages.push({role:'system', content: `Error: ${err.message || 'Failed to get response'}`});
  }

  agentBusy = false;
  icon.className = 'ti ti-send';
  renderAgent();
}

// ── Tab switching ────────────────────────────────────────────────────────────
function switchTab(name){
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  const tabBtn = document.querySelector(`.tab[data-tab="${name}"]`);
  if (tabBtn) tabBtn.classList.add('active');
  const view = document.getElementById('view-'+name);
  if (view) view.classList.add('active');
  if (name === 'today') renderToday();
  if (name === 'sheet') renderSheet();
  if (name === 'vault') renderVault();
  if (name === 'agent') renderAgent();
  if (name === 'settings') checkGmailStatus();
}

// ── Event delegation ─────────────────────────────────────────────────────────
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  switch(action){
    case 'tab': switchTab(btn.dataset.tab); break;
    case 'toggle-timer': toggleTimer(); break;
    case 'cancel-timer': cancelTimer(); break;
    case 'parse-log': parseAndLog(); break;
    case 'week-prev': weekOffset--; renderSheet(); break;
    case 'week-next': weekOffset++; renderSheet(); break;
    case 'export': exportCSV(); break;
    case 'toggle-day': {
      const date = btn.dataset.date;
      if (collapsedDays.has(date)) collapsedDays.delete(date); else collapsedDays.add(date);
      renderToday();
      break;
    }
    case 'edit-entry': {
      const id = Number(btn.dataset.id);
      if (id) openEdit(id);
      break;
    }
    case 'modal-save': saveEdit(); break;
    case 'modal-cancel': document.getElementById('edit-modal').style.display = 'none'; break;
    case 'modal-delete': { deleteEntry(editingId); document.getElementById('edit-modal').style.display = 'none'; break; }
    case 'save-key': {
      settings.api_key = document.getElementById('settings-api-key').value.trim();
      saveSettings();
      showToast('API key saved!');
      break;
    }
    // Vault actions
    case 'vault-unlock': unlockVault(); break;
    case 'vault-lock-btn': lockVault(); break;
    case 'vault-add': openVaultModal(null); break;
    case 'vault-edit': openVaultModal(Number(btn.dataset.id)); break;
    case 'vault-modal-save': saveVaultItem(); break;
    case 'vault-modal-cancel': document.getElementById('vault-modal').style.display = 'none'; break;
    case 'vault-modal-delete': deleteVaultItem(); break;
    case 'vault-copy-user': {
      const item = vaultItems.find(x => x.id === Number(btn.dataset.id));
      if (item) copyToClipboard(item.username, 'Username');
      break;
    }
    case 'vault-copy-pw': {
      const item = vaultItems.find(x => x.id === Number(btn.dataset.id));
      if (item) copyToClipboard(item.password, 'Password');
      break;
    }
    // Agent actions
    case 'agent-send': agentSend(); break;
    case 'agent-preset': {
      document.getElementById('agent-input').value = btn.dataset.prompt;
      agentSend();
      break;
    }
    case 'gmail-connect': connectGmail(); break;
    case 'gmail-disconnect': disconnectGmail(); break;
    case 'save-gmail-creds': {
      settings.gmail_client_id = document.getElementById('gmail-client-id').value.trim();
      settings.gmail_client_secret = document.getElementById('gmail-client-secret').value.trim();
      saveSettings();
      showToast('Google credentials saved!');
      break;
    }
    case 'toggle-vault-pw': {
      const pwField = document.getElementById('vault-password');
      const eye = document.getElementById('vault-pw-eye');
      if (pwField.type === 'text') { pwField.type = 'password'; eye.className = 'ti ti-eye'; }
      else { pwField.type = 'text'; eye.className = 'ti ti-eye-off'; }
      break;
    }
  }
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.metaKey) {
    const logInput = document.getElementById('log-input');
    const agentInput = document.getElementById('agent-input');
    if (document.activeElement === logInput) {
      e.preventDefault();
      parseAndLog();
    } else if (document.activeElement === agentInput) {
      e.preventDefault();
      agentSend();
    }
  }
  if (e.key === 'Escape') {
    document.getElementById('edit-modal').style.display = 'none';
    document.getElementById('vault-modal').style.display = 'none';
  }
  // Enter to unlock vault
  if (e.key === 'Enter') {
    const vaultPw = document.getElementById('vault-master-pw');
    if (document.activeElement === vaultPw) {
      e.preventDefault();
      unlockVault();
    }
  }
});

// Auto-calc duration when start/end change
document.getElementById('edit-start').addEventListener('change', calcDurHint);
document.getElementById('edit-end').addEventListener('change', calcDurHint);

// Vault search input
document.addEventListener('input', (e) => {
  if (e.target.id === 'vault-search') filterVault();
});

// ── Init ─────────────────────────────────────────────────────────────────────
(async () => {
  await loadSettings();
  await loadEntries();
  renderToday();
  renderSummary();
  checkGmailStatus();
})();
