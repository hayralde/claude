// ================= State =================
let TOKEN = localStorage.getItem('pcm_token') || null;
let USER = null; // null = visitante (leitura pública, visão supervisor)
let CURRENT_AREA = localStorage.getItem('pcm_area') || 'ELETRICA';
let TASKS = [];
let META = { projectStart: null, projectFinish: null, sectorOrder: [] };
let TEAM = [];
let socket = null;

let statusFilter = 'todas';
let dateFilter = 'todas';
let collapsedState = {};
let sCurveChart = null;
let marcosShowTasks = false;
const MARCOS_PALETTE = ['mb-purple','mb-blue','mb-teal','mb-orange','mb-yellow','mb-red','mb-green','mb-gray'];


const AREA_LABELS = {
  ELETRICA: 'Elétrica',
  MECANICA: 'Mecânica',
  TGM: 'TGM',
};

// ================= API helper =================
async function api(path, opts = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
  if (TOKEN) headers['Authorization'] = 'Bearer ' + TOKEN;

  let url = path;
  const method = (opts.method || 'GET').toUpperCase();
  if (method === 'GET') {
    const sep = path.includes('?') ? '&' : '?';
    if (!/[?&]area=/.test(path)) url = path + sep + 'area=' + encodeURIComponent(CURRENT_AREA);
  }

  const res = await fetch(url, Object.assign({}, opts, { headers }));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('Erro ' + res.status));
  return data;
}

// ================= Login (optional modal) =================
const loginModal = document.getElementById('loginModalOverlay');
document.getElementById('loginOpenBtn').addEventListener('click', () => {
  document.getElementById('loginError').classList.add('hidden');
  document.getElementById('loginUsername').value = '';
  document.getElementById('loginPassword').value = '';
  loginModal.classList.remove('hidden');
  document.getElementById('loginUsername').focus();
});
document.getElementById('loginCancelBtn').addEventListener('click', () => loginModal.classList.add('hidden'));
loginModal.addEventListener('click', (e) => { if (e.target === loginModal) loginModal.classList.add('hidden'); });
document.getElementById('loginBtn').addEventListener('click', doLogin);
document.getElementById('loginPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
document.getElementById('loginUsername').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });

async function doLogin() {
  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errEl = document.getElementById('loginError');
  errEl.classList.add('hidden');
  try {
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    TOKEN = data.token;
    USER = data.user;
    localStorage.setItem('pcm_token', TOKEN);
    loginModal.classList.add('hidden');
    applyUserUI();
    await reloadData();
    renderAll();
  } catch (e) {
    errEl.textContent = e.message || 'Usuário ou senha inválidos.';
    errEl.classList.remove('hidden');
  }
}

document.getElementById('logoutBtn').addEventListener('click', () => {
  localStorage.removeItem('pcm_token');
  TOKEN = null;
  USER = null;
  applyUserUI();
  reloadData().then(renderAll);
});

function applyUserUI() {
  const nameEl = document.getElementById('userName');
  const roleEl = document.getElementById('userRole');
  const loginBtn = document.getElementById('loginOpenBtn');
  const logoutBtn = document.getElementById('logoutBtn');
  const adminControls = document.getElementById('adminControls');

  if (USER) {
    nameEl.textContent = USER.nome;
    roleEl.textContent = USER.role;
    loginBtn.classList.add('hidden');
    logoutBtn.classList.remove('hidden');
    adminControls.classList.toggle('hidden', USER.role !== 'admin');
  } else {
    nameEl.textContent = 'Visitante';
    roleEl.textContent = 'leitura';
    loginBtn.classList.remove('hidden');
    logoutBtn.classList.add('hidden');
    adminControls.classList.add('hidden');
  }
  setupTabsForRole();
}

// ================= Area switcher =================
document.querySelectorAll('#areaSwitcher .area-btn').forEach(btn => {
  btn.addEventListener('click', async () => {
    const area = btn.getAttribute('data-area');
    if (area === CURRENT_AREA) return;
    CURRENT_AREA = area;
    localStorage.setItem('pcm_area', CURRENT_AREA);
    document.querySelectorAll('#areaSwitcher .area-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-area') === CURRENT_AREA);
    });
    document.getElementById('headerSub').textContent = AREA_LABELS[CURRENT_AREA] || CURRENT_AREA;
    collapsedState = {};
    dateFilter = 'todas';
    document.getElementById('dateChips').innerHTML = '';
    if (sCurveChart) { sCurveChart.destroy(); sCurveChart = null; }
    await reloadData();
    renderAll();
  });
});

function syncAreaSwitcher() {
  document.querySelectorAll('#areaSwitcher .area-btn').forEach(b => {
    b.classList.toggle('active', b.getAttribute('data-area') === CURRENT_AREA);
  });
  document.getElementById('headerSub').textContent = AREA_LABELS[CURRENT_AREA] || CURRENT_AREA;
}

// ================= Boot =================
async function tryRestoreSession() {
  if (!TOKEN) return;
  try {
    const data = await api('/api/me');
    USER = data.user;
  } catch (e) {
    localStorage.removeItem('pcm_token');
    TOKEN = null;
    USER = null;
  }
}

async function boot() {
  syncAreaSwitcher();
  applyUserUI();
  await reloadData();
  setupSocket();
  renderAll();
}

async function reloadData() {
  await loadMeta();
  await loadTasks();
  await loadTeam();
}

function setupTabsForRole() {
  const tabbar = document.getElementById('tabbar');
  const all = ['tarefas', 'gantt', 'marcos', 'scurve', 'equipe'];
  let visible = all;
  if (!USER) {
    visible = ['gantt', 'marcos', 'scurve', 'equipe'];
  } else if (USER.role === 'operador') {
    visible = ['tarefas'];
  } else if (USER.role === 'supervisor') {
    visible = ['tarefas', 'gantt', 'marcos', 'scurve', 'equipe'];
  }

  tabbar.querySelectorAll('.tab-btn').forEach(btn => {
    const t = btn.getAttribute('data-tab');
    btn.style.display = visible.includes(t) ? '' : 'none';
  });

  const active = document.querySelector('.tab-btn.active');
  const activeTab = active && visible.includes(active.getAttribute('data-tab'))
    ? active.getAttribute('data-tab')
    : visible[0];
  activateTab(activeTab);
}

function activateTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab));
  if (tab === 'gantt') renderGantt();
  if (tab === 'marcos') renderMarcos();
  if (tab === 'scurve') {
    renderSCurve();
    // garante que o canvas preencha a área alta após a aba ficar visível
    if (sCurveChart) setTimeout(() => { try { sCurveChart.resize(); } catch (_) {} }, 40);
  }
  if (tab === 'equipe') renderEquipe();
  if (tab === 'tarefas') renderTarefas();
}

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => activateTab(btn.getAttribute('data-tab')));
});

// ================= Data loading =================
async function loadMeta() {
  const data = await api('/api/meta');
  META = data;
  applyAreaConfigUI();
}

function applyAreaConfigUI() {
  const cfg = META && META.config;
  const sub = document.getElementById('headerSub');
  if (sub) {
    sub.textContent = (cfg && cfg.label) || (AREA_LABELS[CURRENT_AREA] || CURRENT_AREA);
  }
  const help = document.getElementById('areaHelpText');
  if (help) {
    help.textContent = (cfg && cfg.helpText) || '';
    help.style.display = (cfg && cfg.helpText) ? '' : 'none';
  }
  const hoursTitle = document.getElementById('hoursChartTitle');
  if (hoursTitle && cfg) hoursTitle.textContent = cfg.hoursChartTitle || 'Horas por Responsável';
  const hoursSub = document.getElementById('hoursChartSub');
  if (hoursSub && cfg) hoursSub.textContent = cfg.hoursChartSub || 'Planejado vs. Executado';
}
async function loadTasks() {
  const data = await api('/api/tasks');
  TASKS = data.tasks || [];
  if (Object.keys(collapsedState).length === 0 && META.sectorOrder) {
    META.sectorOrder.forEach(s => { collapsedState[s] = true; });
  }
}
async function loadTeam() {
  const data = await api('/api/team');
  TEAM = data.team || [];
}

// ================= Socket.io (real-time) =================
function setupSocket() {
  if (socket) return;
  socket = io();
  socket.on('task-updated', (task) => {
    if (task.area && task.area !== CURRENT_AREA) return;
    const idx = TASKS.findIndex(t => t.id === task.id);
    if (idx >= 0) TASKS[idx] = task;
    else TASKS.push(task);
    renderAll();
  });
  socket.on('progress-reset', async (payload) => {
    if (payload && payload.area && payload.area !== CURRENT_AREA) return;
    await reloadData();
    renderAll();
  });
  socket.on('cronograma-importado', async (payload) => {
    if (payload && payload.area && payload.area !== CURRENT_AREA) return;
    collapsedState = {};
    if (sCurveChart) { sCurveChart.destroy(); sCurveChart = null; }
    await reloadData();
    renderAll();
  });
}

function renderAll() {
  const activeTab = document.querySelector('.tab-btn.active');
  if (!activeTab) return;
  activateTab(activeTab.getAttribute('data-tab'));
}

// ================= Helpers =================
function dayKey(iso) { return iso.slice(0, 10); }
function fmtDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

async function toggleTask(id, done) {
  if (!USER) {
    alert('Faça login para marcar atividades.');
    renderTarefas();
    return;
  }
  try {
    await api('/api/tasks/' + id + '?area=' + encodeURIComponent(CURRENT_AREA), {
      method: 'PATCH',
      body: JSON.stringify({ done, area: CURRENT_AREA }),
    });
    const idx = TASKS.findIndex(t => t.id === id);
    if (idx >= 0) TASKS[idx].done = done;
    renderAll();
  } catch (e) {
    alert('Erro ao atualizar atividade: ' + e.message);
    renderTarefas();
  }
}

// ================= TAB: Tarefas =================
document.querySelectorAll('#statusChips .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    statusFilter = chip.getAttribute('data-status');
    document.querySelectorAll('#statusChips .chip').forEach(c => c.classList.toggle('active', c === chip));
    renderTarefas();
  });
});

function renderTarefas() {
  const listEl = document.getElementById('tarefasList');
  const subEl = document.getElementById('tarefasSub');
  const titleEl = document.getElementById('tarefasTitle');
  if (!listEl) return;

  let tasks = TASKS.slice();
  if (USER && USER.role === 'operador') {
    titleEl.textContent = 'Minhas Atividades';
    subEl.textContent = 'Atividades atribuídas a você (' + USER.nome + ') · ' + (AREA_LABELS[CURRENT_AREA] || CURRENT_AREA);
  } else {
    titleEl.textContent = 'Atividades';
    subEl.textContent = 'Todas as atividades · ' + (AREA_LABELS[CURRENT_AREA] || CURRENT_AREA);
  }

  const canToggle = !!(USER && (USER.role === 'operador' || USER.role === 'admin' || USER.role === 'supervisor'));

  const dateChipsEl = document.getElementById('dateChips');
  const uniqueDays = [...new Set(tasks.map(t => dayKey(t.inicio)))].sort();
  if (dateChipsEl.childElementCount === 0 || dateChipsEl.dataset.count != uniqueDays.length) {
    dateChipsEl.innerHTML = '';
    dateChipsEl.dataset.count = uniqueDays.length;
    const allChip = document.createElement('button');
    allChip.className = 'chip' + (dateFilter === 'todas' ? ' active' : '');
    allChip.textContent = 'Todas as datas';
    allChip.dataset.date = 'todas';
    dateChipsEl.appendChild(allChip);
    uniqueDays.forEach(d => {
      const c = document.createElement('button');
      c.className = 'chip' + (dateFilter === d ? ' active' : '');
      c.dataset.date = d;
      c.textContent = new Date(d + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
      dateChipsEl.appendChild(c);
    });
    dateChipsEl.querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => {
        dateFilter = chip.dataset.date;
        dateChipsEl.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === chip));
        renderTarefas();
      });
    });
  }

  if (statusFilter === 'pendentes') tasks = tasks.filter(t => !t.done);
  if (statusFilter === 'concluidas') tasks = tasks.filter(t => t.done);
  if (dateFilter !== 'todas') tasks = tasks.filter(t => dayKey(t.inicio) === dateFilter);

  listEl.innerHTML = tasks.map(t => `
    <div class="tarefa-row">
      <input type="checkbox" class="task-check" data-id="${t.id}" ${t.done ? 'checked' : ''} ${canToggle ? '' : 'disabled'}>
      <div>
        <div class="tf-name">${t.nome}</div>
        <div class="tf-sector">${t.setor}${(!USER || USER.role !== 'operador') ? ' &middot; ' + t.tecnico + (t.tecnico_tipo === 'EQUIPE' ? ' <span class="badge-equipe">EQUIPE</span>' : '') : ''}</div>
      </div>
      <div class="tf-hours">${t.horas}h</div>
      <div class="tf-date">${fmtDate(t.inicio)} ${new Date(t.inicio).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</div>
    </div>
  `).join('') || '<div style="padding:20px; color:var(--text-dim); text-align:center;">Nenhuma atividade encontrada para este filtro.</div>';

  listEl.querySelectorAll('.task-check').forEach(cb => {
    cb.addEventListener('change', (e) => {
      toggleTask(parseInt(e.target.dataset.id, 10), e.target.checked);
    });
  });
}

// ================= TAB: Gantt =================
document.getElementById('toggleAllGanttBtn')?.addEventListener('click', () => {
  const anyExpanded = Object.values(collapsedState).some(v => !v);
  (META.sectorOrder || []).forEach(s => { collapsedState[s] = anyExpanded; });
  document.getElementById('toggleAllGanttBtn').textContent = anyExpanded ? 'Expandir Todos' : 'Recolher Todos';
  renderGantt();
});

function renderGantt() {
  const ganttLeft = document.getElementById('ganttLeft');
  const ganttTrackArea = document.getElementById('ganttTrackArea');
  const ganttScale = document.getElementById('ganttScale');
  if (!ganttLeft) return;

  if (!META.projectStart || !META.projectFinish) {
    ganttLeft.innerHTML = '<div style="padding:20px;color:var(--text-dim);">Sem cronograma nesta área.</div>';
    ganttTrackArea.innerHTML = '';
    ganttScale.innerHTML = '';
    return;
  }

  const PROJECT_START = new Date(META.projectStart);
  const PROJECT_FINISH = new Date(META.projectFinish);
  const TOTAL_MS = PROJECT_FINISH - PROJECT_START;
  if (TOTAL_MS <= 0) return;

  ganttScale.innerHTML = '';
  let cur = new Date(PROJECT_START); cur.setHours(0, 0, 0, 0);
  while (cur <= PROJECT_FINISH) {
    const left = ((cur - PROJECT_START) / TOTAL_MS) * 100;
    if (left >= 0) {
      const tick = document.createElement('div');
      tick.className = 'tick';
      tick.style.left = left + '%';
      tick.textContent = cur.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
      ganttScale.appendChild(tick);
    }
    cur = new Date(cur.getTime() + 24 * 3600 * 1000);
  }

  const tasksBySector = {};
  (META.sectorOrder || []).forEach(s => { tasksBySector[s] = []; });
  TASKS.forEach(t => {
    if (!tasksBySector[t.setor]) tasksBySector[t.setor] = [];
    tasksBySector[t.setor].push(t);
  });

  const orderedSectors = [...(META.sectorOrder || [])];
  Object.keys(tasksBySector).forEach(s => {
    if (!orderedSectors.includes(s)) orderedSectors.push(s);
  });

  ganttLeft.innerHTML = '';
  ganttTrackArea.innerHTML = '';

  orderedSectors.forEach(sector => {
    const tasks = tasksBySector[sector];
    if (!tasks || tasks.length === 0) return;
    const sStart = tasks.reduce((m, t) => Math.min(m, new Date(t.inicio)), Infinity);
    const sFinish = tasks.reduce((m, t) => Math.max(m, new Date(t.fim)), -Infinity);
    const doneCount = tasks.filter(t => t.done).length;

    if (collapsedState[sector] === undefined) collapsedState[sector] = true;

    const secLeft = document.createElement('div');
    secLeft.className = 'row-left sector-row' + (collapsedState[sector] ? ' collapsed' : '');
    secLeft.innerHTML = `<span class="chev">&#9660;</span><span class="task-name">${sector}</span><span class="sector-count">${doneCount}/${tasks.length}</span>`;
    secLeft.onclick = () => { collapsedState[sector] = !collapsedState[sector]; renderGantt(); };
    ganttLeft.appendChild(secLeft);

    const secTrack = document.createElement('div');
    secTrack.className = 'gantt-row-track';
    const secBar = document.createElement('div');
    secBar.className = 'bar sector-bar';
    secBar.style.left = (((sStart - PROJECT_START) / TOTAL_MS) * 100) + '%';
    secBar.style.width = Math.max((((sFinish - sStart) / TOTAL_MS) * 100), 0.3) + '%';
    secTrack.appendChild(secBar);
    ganttTrackArea.appendChild(secTrack);

    if (collapsedState[sector]) return;

    tasks.forEach(t => {
      const rowLeft = document.createElement('div');
      rowLeft.className = 'row-left';
      rowLeft.innerHTML = `<span class="task-name" title="${t.nome}">${t.nome}</span><span class="task-tech">${t.tecnico}${t.tecnico_tipo === 'EQUIPE' ? ' ·EQ' : ''}</span>`;
      ganttLeft.appendChild(rowLeft);

      const track = document.createElement('div');
      track.className = 'gantt-row-track';
      const bar = document.createElement('div');
      bar.className = 'bar ' + (t.done ? 'status-done' : 'status-pending');
      bar.style.left = (((new Date(t.inicio) - PROJECT_START) / TOTAL_MS) * 100) + '%';
      bar.style.width = Math.max((((new Date(t.fim) - new Date(t.inicio)) / TOTAL_MS) * 100), 0.15) + '%';
      bar.title = t.nome + ' (' + t.tecnico + ', ' + t.horas + 'h)';
      track.appendChild(bar);
      ganttTrackArea.appendChild(track);
    });
  });

  if (!ganttLeft.children.length) {
    ganttLeft.innerHTML = '<div style="padding:20px;color:var(--text-dim);">Sem atividades nesta área.</div>';
  }
}


// ================= TAB: Marcos (Linha do Tempo) =================
document.getElementById('marcosToggleTasksBtn')?.addEventListener('click', () => {
  marcosShowTasks = !marcosShowTasks;
  const btn = document.getElementById('marcosToggleTasksBtn');
  if (btn) btn.textContent = marcosShowTasks ? 'Ocultar Atividades' : 'Mostrar Atividades';
  renderMarcos();
});

function marcosPct(date, start, totalMs) {
  const t = new Date(date).getTime() - start.getTime();
  return Math.max(0, Math.min(100, (t / totalMs) * 100));
}

function marcosDayList(projectStart, projectFinish) {
  const days = [];
  let cur = new Date(projectStart);
  cur.setHours(0, 0, 0, 0);
  const end = new Date(projectFinish);
  end.setHours(23, 59, 59, 999);
  while (cur <= end) {
    days.push(new Date(cur));
    cur = new Date(cur.getTime() + 24 * 3600 * 1000);
  }
  if (days.length === 0) days.push(new Date(projectStart));
  return days;
}

function renderMarcos() {
  const body = document.getElementById('marcosBody');
  const scale = document.getElementById('marcosScale');
  const titleBand = document.getElementById('marcosTitleBand');
  const footer = document.getElementById('marcosFooterBar');
  const legend = document.getElementById('marcosLegend');
  const sub = document.getElementById('marcosSub');
  if (!body || !scale) return;

  if (!META.projectStart || !META.projectFinish || !TASKS.length) {
    body.innerHTML = '<div class="marcos-empty">Sem cronograma nesta área. Importe um JSON ou selecione outra área.</div>';
    scale.innerHTML = '';
    if (titleBand) titleBand.textContent = (AREA_LABELS[CURRENT_AREA] || CURRENT_AREA);
    if (footer) footer.innerHTML = '';
    if (legend) legend.innerHTML = '';
    return;
  }

  const PROJECT_START = new Date(META.projectStart);
  const PROJECT_FINISH = new Date(META.projectFinish);
  const TOTAL_MS = Math.max(PROJECT_FINISH - PROJECT_START, 1);
  const days = marcosDayList(PROJECT_START, PROJECT_FINISH);
  const nDays = days.length;

  if (sub) {
    sub.textContent = (AREA_LABELS[CURRENT_AREA] || CURRENT_AREA)
      + ' · ' + days[0].toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
      + ' → ' + days[days.length - 1].toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
      + ' · ' + TASKS.length + ' atividades';
  }

  if (titleBand) {
    titleBand.textContent = 'Habilitação / Parada — ' + (AREA_LABELS[CURRENT_AREA] || CURRENT_AREA);
  }

  // Day scale
  scale.style.setProperty('--marcos-days', nDays);
  scale.innerHTML = days.map(d => {
    const label = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    const wd = d.toLocaleDateString('pt-BR', { weekday: 'short' });
    return `<div class="marcos-day" style="flex:1 0 ${Math.max(120, Math.floor(900 / nDays))}px">
      <div class="day-label">${label}</div>
      <div class="day-sub">${wd}</div>
    </div>`;
  }).join('');

  // Group by sector
  const tasksBySector = {};
  (META.sectorOrder || []).forEach(s => { tasksBySector[s] = []; });
  TASKS.forEach(t => {
    if (!tasksBySector[t.setor]) tasksBySector[t.setor] = [];
    tasksBySector[t.setor].push(t);
  });
  const orderedSectors = [...(META.sectorOrder || [])];
  Object.keys(tasksBySector).forEach(s => {
    if (!orderedSectors.includes(s) && tasksBySector[s].length) orderedSectors.push(s);
  });
  const activeSectors = orderedSectors.filter(s => tasksBySector[s] && tasksBySector[s].length);

  // Find "critical" sector = most total hours
  let critSector = null;
  let critHours = -1;
  activeSectors.forEach(s => {
    const h = tasksBySector[s].reduce((a, t) => a + Number(t.horas), 0);
    if (h > critHours) { critHours = h; critSector = s; }
  });

  const minWidth = Math.max(900, nDays * 120);
  body.style.minWidth = minWidth + 'px';
  body.style.setProperty('--marcos-days', nDays);
  scale.style.minWidth = minWidth + 'px';

  let html = '';

  // Start milestone
  const startPct = marcosPct(PROJECT_START, PROJECT_START, TOTAL_MS);
  html += `<div class="marcos-ms-wrap" style="left:${startPct}%">
    <div class="marcos-milestone"></div>
    <div class="marcos-ms-caption">Início da Parada</div>
  </div>`;

  activeSectors.forEach((sector, idx) => {
    const tasks = tasksBySector[sector].slice().sort((a, b) => new Date(a.inicio) - new Date(b.inicio));
    const sStart = tasks.reduce((m, t) => Math.min(m, new Date(t.inicio).getTime()), Infinity);
    const sFinish = tasks.reduce((m, t) => Math.max(m, new Date(t.fim).getTime()), -Infinity);
    const hours = tasks.reduce((a, t) => a + Number(t.horas), 0);
    const doneCount = tasks.filter(t => t.done).length;
    const allDone = doneCount === tasks.length;
    const left = marcosPct(sStart, PROJECT_START, TOTAL_MS);
    const right = marcosPct(sFinish, PROJECT_START, TOTAL_MS);
    const width = Math.max(right - left, 0.8);

    let colorClass = MARCOS_PALETTE[idx % MARCOS_PALETTE.length];
    if (sector === critSector) colorClass = 'mb-red';

    const label = sector.length > 42 ? sector.slice(0, 40) + '…' : sector;
    html += `<div class="marcos-lane" title="${sector}: ${doneCount}/${tasks.length} · ${hours.toFixed(1)}h">
      <div class="marcos-bar ${colorClass} ${allDone ? 'done' : 'pending'}"
           style="left:${left}%; width:${width}%;"
           title="${sector}\\n${new Date(sStart).toLocaleString('pt-BR')} → ${new Date(sFinish).toLocaleString('pt-BR')}\\n${hours.toFixed(1)}h · ${doneCount}/${tasks.length} concluídas">
        <span>${label}</span>
        <span class="bar-hours">${hours.toFixed(hours % 1 ? 1 : 0)} h</span>
      </div>
    </div>`;

    if (marcosShowTasks) {
      tasks.forEach(t => {
        const tl = marcosPct(t.inicio, PROJECT_START, TOTAL_MS);
        const tr = marcosPct(t.fim, PROJECT_START, TOTAL_MS);
        const tw = Math.max(tr - tl, 0.4);
        const tLabel = (t.tag || t.nome || '').slice(0, 28);
        html += `<div class="marcos-lane task-lane">
          <div class="marcos-bar ${colorClass} ${t.done ? 'done' : 'pending'}"
               style="left:${tl}%; width:${tw}%; opacity:${t.done ? 0.95 : 0.75};"
               title="${t.nome}\\n${t.tecnico} · ${t.horas}h">
            <span>${tLabel}</span>
            <span class="bar-hours">${t.horas}h</span>
          </div>
        </div>`;
      });
    }
  });

  // End milestone
  const endPct = marcosPct(PROJECT_FINISH, PROJECT_START, TOTAL_MS);
  html += `<div class="marcos-ms-wrap end" style="left:${endPct}%">
    <div class="marcos-milestone end-ms"></div>
    <div class="marcos-ms-caption">Retorno / Fim</div>
  </div>`;

  body.innerHTML = html;

  // Footer overall bar
  const totalH = TASKS.reduce((s, t) => s + Number(t.horas), 0);
  const doneH = TASKS.filter(t => t.done).reduce((s, t) => s + Number(t.horas), 0);
  const pct = totalH > 0 ? (doneH / totalH * 100) : 0;
  if (footer) {
    footer.style.minWidth = minWidth + 'px';
    footer.innerHTML = `Cronograma Geral da Parada<span class="total-h">${doneH.toFixed(0)} / ${totalH.toFixed(0)} h · ${pct.toFixed(0)}%</span>`;
  }

  // Legend
  if (legend) {
    legend.innerHTML = `
      <div class="lg-item"><span class="lg-diamond"></span> Milestone (início / fim)</div>
      <div class="lg-item"><span class="lg-swatch mb-red" style="background:#c03030"></span> Setor crítico (mais horas)</div>
      <div class="lg-item"><span class="lg-swatch mb-purple" style="background:#4a3cb0"></span> Setores / atividades</div>
      <div class="lg-item"><span class="lg-swatch" style="background:#33c481;outline:2px solid #33c481"></span> Concluído</div>
      <div class="lg-item"><span class="lg-swatch" style="background:linear-gradient(180deg,#5bc48a,#2f9e62)"></span> Cronograma geral</div>
      <div class="lg-item" style="color:var(--text-dim)">Clique em "Mostrar Atividades" para expandir cada setor</div>
    `;
  }
}

// ================= TAB: Curva S =================
function buildHourBuckets() {
  const PROJECT_START = new Date(META.projectStart);
  const PROJECT_FINISH = new Date(META.projectFinish);
  const buckets = [];
  let cur = new Date(PROJECT_START); cur.setMinutes(0, 0, 0);
  const stepMs = 3 * 3600 * 1000;
  const end = new Date(PROJECT_FINISH.getTime() + stepMs);
  while (cur <= end) { buckets.push(new Date(cur)); cur = new Date(cur.getTime() + stepMs); }
  return buckets;
}

function renderSCurve() {
  const canvas = document.getElementById('sCurveChart');
  if (!canvas) return;

  if (!META.projectStart || !META.projectFinish || TASKS.length === 0) {
    document.getElementById('plannedNowReadout').textContent = '0.0%';
    document.getElementById('realNowReadout').textContent = '0.0%';
    if (sCurveChart) { sCurveChart.destroy(); sCurveChart = null; }
    return;
  }

  const buckets = buildHourBuckets();
  const totalHours = TASKS.reduce((s, t) => s + Number(t.horas), 0);

  const planned = buckets.map(d => {
    const h = TASKS.filter(t => new Date(t.fim) <= d).reduce((s, t) => s + Number(t.horas), 0);
    return totalHours > 0 ? +(h / totalHours * 100).toFixed(2) : 0;
  });
  const real = buckets.map(d => {
    const h = TASKS.filter(t => t.done && new Date(t.fim) <= d).reduce((s, t) => s + Number(t.horas), 0);
    return totalHours > 0 ? +(h / totalHours * 100).toFixed(2) : 0;
  });
  const labels = buckets.map(d => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));

  const now = new Date();
  const doneHours = TASKS.filter(t => t.done).reduce((s, t) => s + Number(t.horas), 0);
  const realNow = totalHours > 0 ? (doneHours / totalHours * 100) : 0;
  const plannedNow = totalHours > 0 ? (TASKS.filter(t => new Date(t.fim) <= now).reduce((s, t) => s + Number(t.horas), 0) / totalHours * 100) : 0;
  document.getElementById('plannedNowReadout').textContent = plannedNow.toFixed(1) + '%';
  document.getElementById('realNowReadout').textContent = realNow.toFixed(1) + '%';

  if (sCurveChart) {
    sCurveChart.data.labels = labels;
    sCurveChart.data.datasets[0].data = planned;
    sCurveChart.data.datasets[1].data = real;
    sCurveChart.update();
    return;
  }
  sCurveChart = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'Planejado (%)', data: planned, borderColor: '#F0A430', backgroundColor: 'rgba(240,164,48,0.08)', borderWidth: 2, pointRadius: 2, pointHoverRadius: 5, borderWidth: 2.5, fill: true, tension: 0.25 },
        { label: 'Real (%)', data: real, borderColor: '#33C481', backgroundColor: 'rgba(51,196,129,0.12)', borderWidth: 2.5, pointRadius: 2, pointHoverRadius: 5, fill: true, tension: 0.25 },
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 12, right: 16, bottom: 8, left: 4 } },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#121821',
          titleFont: { family: 'IBM Plex Mono', size: 11 },
          bodyFont: { family: 'IBM Plex Mono', size: 12 },
          borderColor: '#232C36',
          borderWidth: 1,
          padding: 10,
          callbacks: {
            label: (ctx) => ' ' + ctx.dataset.label + ': ' + Number(ctx.parsed.y).toFixed(1) + '%'
          }
        }
      },
      scales: {
        x: {
          grid: { color: '#1A222B' },
          ticks: {
            color: '#8494A3',
            font: { family: 'IBM Plex Mono', size: 11 },
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 12,
            padding: 6
          }
        },
        y: {
          min: 0,
          max: 100,
          grid: { color: '#1A222B' },
          ticks: {
            color: '#8494A3',
            font: { family: 'IBM Plex Mono', size: 11 },
            stepSize: 10,
            padding: 8,
            callback: v => v + '%'
          }
        }
      }
    }
  });
}

// ================= TAB: Equipe =================
function renderEquipe() {
  const cardsRow = document.getElementById('statusCardsRow');
  if (!cardsRow) return;

  const total = TASKS.length;
  const totalHours = TASKS.reduce((s, t) => s + Number(t.horas), 0);
  const doneTasks = TASKS.filter(t => t.done);
  const doneCount = doneTasks.length;
  const doneHours = doneTasks.reduce((s, t) => s + Number(t.horas), 0);
  const pendCount = total - doneCount;
  const pendHours = totalHours - doneHours;
  const pctHoras = totalHours > 0 ? (doneHours / totalHours * 100) : 0;
  const pctAtividades = total > 0 ? (doneCount / total * 100) : 0;

  cardsRow.innerHTML = `
    <div class="kpi">
      <div class="kpi-label">Concluídas</div>
      <div class="kpi-value green">${doneCount}</div>
      <div class="kpi-sub">${doneHours.toFixed(1)} h</div>
      <div class="mini-bar-track"><div class="mini-bar" style="background:var(--green); width:${pctAtividades.toFixed(1)}%;"></div></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Pendentes</div>
      <div class="kpi-value amber">${pendCount}</div>
      <div class="kpi-sub">${pendHours.toFixed(1)} h</div>
      <div class="mini-bar-track"><div class="mini-bar" style="background:var(--amber); width:${(100 - pctAtividades).toFixed(1)}%;"></div></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">% Horas</div>
      <div class="kpi-value" style="color:var(--blue);">${pctHoras.toFixed(1)}%</div>
      <div class="mini-bar-track" style="margin-top:9px;"><div class="mini-bar" style="background:var(--blue); width:${pctHoras.toFixed(1)}%;"></div></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">% Atividades</div>
      <div class="kpi-value" style="color:var(--purple);">${pctAtividades.toFixed(1)}%</div>
      <div class="mini-bar-track" style="margin-top:9px;"><div class="mini-bar" style="background:var(--purple); width:${pctAtividades.toFixed(1)}%;"></div></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Total Planejado</div>
      <div class="kpi-value">${total}</div>
      <div class="kpi-sub">${totalHours.toFixed(0)} h</div>
      <div class="mini-bar-track"><div class="mini-bar" style="background:var(--text-dim); width:100%;"></div></div>
    </div>
  `;

  const techBody = document.getElementById('techPanelBody');
  const rows = TEAM.slice().sort((a, b) => b.horas_planejadas - a.horas_planejadas);
  techBody.innerHTML = rows.length
    ? rows.map(d => {
      const planned = Number(d.horas_planejadas) || 0;
      const done = Number(d.horas_concluidas) || 0;
      const pct = planned > 0 ? (done / planned * 100) : 0;
      const color = pct >= 99.9 ? 'var(--green)' : 'var(--amber)';
      const isEquipe = d.tecnico_tipo === 'EQUIPE';
      const label = isEquipe
        ? `${d.tecnico} <span class="badge-equipe">EQUIPE</span>`
        : d.tecnico;
      return `
        <div style="display:flex; align-items:center; gap:14px; padding:6px 0; border-bottom:1px solid var(--border-soft); flex-wrap:wrap;">
          <div style="width:110px; font-family:var(--font-mono); font-size:12px;">${label}</div>
          <div style="flex:1; min-width:120px; height:14px; background:var(--panel-alt); border-radius:3px; overflow:hidden;">
            <div style="height:100%; width:${pct.toFixed(1)}%; background:${color};"></div>
          </div>
          <div style="width:140px; text-align:right; font-family:var(--font-mono); font-size:11px; color:var(--text-muted);">${done.toFixed(1)}h / ${planned.toFixed(1)}h</div>
          <div style="width:80px; text-align:right; font-family:var(--font-mono); font-size:11px; color:var(--text-dim);">${d.tarefas_concluidas}/${d.total_tarefas}</div>
          <div style="width:46px; text-align:right; font-family:var(--font-mono); font-size:13px; font-weight:600; color:${color};">${pct.toFixed(0)}%</div>
        </div>`;
    }).join('')
    : '<div style="padding:12px;color:var(--text-dim);">Nenhum responsável nesta área ainda.</div>';
}

// ================= Import cronograma (admin) =================
document.getElementById('importBtn')?.addEventListener('click', () => {
  document.getElementById('importFileInput').click();
});
document.getElementById('importFileInput')?.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const json = JSON.parse(text);
    if (!json.area) {
      const use = confirm(
        'O JSON não tem o campo "area".\\nUsar a área atual (' + CURRENT_AREA + ')?'
      );
      if (!use) { e.target.value = ''; return; }
      json.area = CURRENT_AREA;
    }
    const data = await api('/api/import', { method: 'POST', body: JSON.stringify(json) });
    alert('Cronograma importado: ' + data.totalTarefas + ' atividades em ' + (AREA_LABELS[data.area] || data.area) + '.');
    if (data.area && data.area !== CURRENT_AREA) {
      CURRENT_AREA = data.area;
      localStorage.setItem('pcm_area', CURRENT_AREA);
      syncAreaSwitcher();
    }
    collapsedState = {};
    if (sCurveChart) { sCurveChart.destroy(); sCurveChart = null; }
    await reloadData();
    renderAll();
  } catch (err) {
    alert('Erro ao importar arquivo: ' + err.message);
  } finally {
    e.target.value = '';
  }
});

// ================= Reset (admin) — scoped to current area =================
const resetModal = document.getElementById('resetModalOverlay');
document.getElementById('resetBtn')?.addEventListener('click', () => {
  document.getElementById('resetPasswordInput').value = '';
  document.getElementById('resetErrorMsg').classList.add('hidden');
  document.getElementById('resetAreaLabel').textContent = AREA_LABELS[CURRENT_AREA] || CURRENT_AREA;
  resetModal.classList.remove('hidden');
  document.getElementById('resetPasswordInput').focus();
});
document.getElementById('resetCancelBtn').addEventListener('click', () => resetModal.classList.add('hidden'));
resetModal.addEventListener('click', (e) => { if (e.target === resetModal) resetModal.classList.add('hidden'); });
document.getElementById('resetConfirmBtn').addEventListener('click', async () => {
  const pw = document.getElementById('resetPasswordInput').value;
  try {
    await api('/api/reset?area=' + encodeURIComponent(CURRENT_AREA), {
      method: 'POST',
      body: JSON.stringify({ password: pw, area: CURRENT_AREA }),
    });
    resetModal.classList.add('hidden');
    await reloadData();
    renderAll();
  } catch (e) {
    document.getElementById('resetErrorMsg').textContent = e.message;
    document.getElementById('resetErrorMsg').classList.remove('hidden');
  }
});
document.getElementById('resetPasswordInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('resetConfirmBtn').click();
});

// ================= Init =================
(async function init() {
  await tryRestoreSession();
  await boot();
})();
