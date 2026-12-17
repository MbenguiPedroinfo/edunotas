'use strict';
/* ====================================================================
   EduNotas — interface web
   ==================================================================== */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

let me = null, settings = null;
let classes = [], subjects = [], students = [], assignments = [], users = [];
let gradeState = null, lastReport = null, pendingEmblem;

const ROLE = { admin: 'Administrador', director: 'Direcção', secretary: 'Secretaria', teacher: 'Professor' };
const PERIOD = { 1: '1.º Trimestre', 2: '2.º Trimestre', 3: '3.º Trimestre', annual: 'Final do Ano Lectivo', final: 'Final do Ano Lectivo' };
const ROMAN = { 1: 'I', 2: 'II', 3: 'III' };
const PAGE_TITLE = { dashboard: 'Painel inicial', students: 'Alunos', classes: 'Turmas', subjects: 'Disciplinas', grades: 'Lançamento de notas', reports: 'Pautas e relatórios', users: 'Utilizadores', settings: 'Definições da escola' };

/* ------------------------------ utilidades ------------------------------ */
async function api(url, opts = {}) {
  const r = await fetch('/api' + url, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
  let d = {};
  try { d = await r.json(); } catch { /* sem corpo */ }
  if (!r.ok) {
    if (d.code === 'must_change') openPw(true);
    const e = new Error(d.error || 'Ocorreu um erro.'); e.status = r.status; throw e;
  }
  return d;
}
const post = (url, body) => api(url, { method: 'POST', body: JSON.stringify(body) });
const put = (url, body) => api(url, { method: 'PUT', body: JSON.stringify(body) });
const del = url => api(url, { method: 'DELETE' });

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3600); }
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = v => (v === null || v === undefined ? '' : String(Math.round(Number(v) * 100) / 100));
const fmtD = v => (v === null || v === undefined ? '—' : fmt(v));
const pct = v => (v === null || v === undefined ? '—' : v.toFixed(1).replace(/\.0$/, '') + '%');
const modal = id => bootstrap.Modal.getOrCreateInstance($('#' + id));
const emblemSrc = () => (settings && settings.emblem) || '/img/insignia.png';
const isRole = (...r) => me && r.includes(me.role);

function opts(el, items, label, placeholder = 'Seleccione...') {
  const cur = el.value;
  el.innerHTML = `<option value="">${placeholder}</option>` + items.map(x => `<option value="${x.id}">${esc(typeof label === 'function' ? label(x) : x[label || 'name'])}</option>`).join('');
  if ([...el.options].some(o => o.value === cur)) el.value = cur;
}
function fillForm(form, obj) {
  [...form.elements].forEach(el => {
    if (!el.name) return;
    const v = obj[el.name];
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
  });
}
const formData = form => {
  const o = {};
  [...form.elements].forEach(el => { if (el.name) o[el.name] = el.type === 'checkbox' ? el.checked : el.value; });
  return o;
};

/* ------------------------------ arranque / login ------------------------------ */
async function boot() {
  try {
    const p = await api('/public');
    $('#loginSchool').textContent = p.school_name;
    if (p.emblem) $('#loginEmblem').src = p.emblem;
    const r = await api('/auth/me');
    if (r.user) { me = r.user; await enterApp(); }
  } catch (e) { console.warn(e); }
}

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#loginError').textContent = '';
  const f = new FormData(e.target);
  try {
    me = (await post('/auth/login', { email: f.get('email'), password: f.get('password') })).user;
    await enterApp();
  } catch (err) { $('#loginError').textContent = err.message; }
});

async function enterApp() {
  $('#loginView').classList.add('d-none');
  $('#appView').classList.remove('d-none');
  $('#sideName').textContent = me.name; $('#topName').textContent = me.name;
  $('#welcomeName').textContent = me.name.split(' ')[0];
  $('#sideRole').textContent = ROLE[me.role];
  $$('[data-roles]').forEach(el => el.classList.toggle('d-none', !el.dataset.roles.split(',').includes(me.role)));
  if (me.must_change) { openPw(true); return; }
  await loadAll();
  go('dashboard');
}

async function loadAll() {
  [settings, classes, subjects, students, assignments] = await Promise.all([
    api('/settings'), api('/classes'), api('/subjects'), api('/students'), api('/assignments')]);
  applyBranding(); renderBase();
}

function applyBranding() {
  $('#brandEmblem').src = emblemSrc();
  $('#brandSchool').textContent = settings.school_name;
  $('#topSchool').textContent = `${settings.school_name} · ${settings.academic_year}`;
  $('#dashYear').textContent = `Ano lectivo ${settings.academic_year} — acompanhe o aproveitamento num só lugar.`;
}

/* ------------------------------ navegação ------------------------------ */
function go(page) {
  const item = $(`.nav-item[data-page="${page}"]`);
  if (item && item.dataset.roles && !item.dataset.roles.split(',').includes(me.role)) page = 'dashboard';
  $$('.page').forEach(p => p.classList.add('d-none'));
  $('#page-' + page).classList.remove('d-none');
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  $('#pageTitle').textContent = PAGE_TITLE[page];
  $('#sidebar').classList.remove('open');
  if (page === 'dashboard') loadDashboard();
  if (page === 'users') loadUsers();
  if (page === 'settings') fillSettings();
  if (page === 'reports') refreshReportControls();
  if (page === 'grades') refreshGradeSubjects();
}
$$('.nav-item').forEach(b => b.onclick = () => go(b.dataset.page));
$('#menuToggle').onclick = () => $('#sidebar').classList.toggle('open');
$('#logoutBtn').onclick = async () => { await api('/auth/logout', { method: 'POST' }); location.reload(); };

/* ------------------------------ listas base ------------------------------ */
const classLabel = c => c.name;
function renderBase() {
  renderStudents();
  const canEditClasses = isRole('admin');
  $('#classesTable').innerHTML = classes.map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.year_level)}</td><td>${esc(c.section || '—')}</td><td>${esc(c.course || '—')}</td><td>${esc(c.option_name || '—')}</td><td>${c.students}</td>
    ${canEditClasses ? `<td class="act-col"><button class="btn btn-xs btn-outline-primary" data-edit-class="${c.id}">Editar</button> <button class="btn btn-xs btn-outline-danger" data-del-class="${c.id}">Eliminar</button></td>` : '<td></td>'}</tr>`).join('') || '<tr><td colspan="7" class="muted">Sem turmas registadas.</td></tr>';
  $('#subjectsTable').innerHTML = subjects.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.code || '—')}</td><td class="act-col"><button class="btn btn-xs btn-outline-primary" data-edit-subject="${s.id}">Editar</button> <button class="btn btn-xs btn-outline-danger" data-del-subject="${s.id}">Eliminar</button></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Sem disciplinas registadas.</td></tr>';
  ['gradeClass', 'reportClass', 'studentClass', 'assignClass', 'importClass'].forEach(id => { const el = $('#' + id); if (el) opts(el, classes, classLabel); });
  opts($('#studentFilterClass'), classes, classLabel, 'Todas as turmas');
  opts($('#assignSubject'), subjects, 'name');
  refreshGradeSubjects(); refreshReportControls();
}

/* subjects visíveis para uma turma: professor só vê as suas atribuições */
function subjectsForClass(classId) {
  if (!isRole('teacher')) return subjects;
  const ids = new Set(assignments.filter(a => String(a.class_id) === String(classId)).map(a => a.subject_id));
  return subjects.filter(s => ids.has(s.id));
}
function refreshGradeSubjects() { opts($('#gradeSubject'), subjectsForClass($('#gradeClass').value), 'name'); }
$('#gradeClass').onchange = refreshGradeSubjects;

/* ------------------------------ alunos ------------------------------ */
function renderStudents() {
  const cid = $('#studentFilterClass').value, q = $('#studentSearch').value.trim().toLowerCase();
  const canEdit = isRole('admin', 'secretary');
  const list = students.filter(s => (!cid || String(s.class_id) === cid) && (!q || s.full_name.toLowerCase().includes(q) || s.student_number.toLowerCase().includes(q)));
  $('#studentsTable').innerHTML = list.map(s => `<tr><td>${esc(s.student_number)}</td><td><b>${esc(s.full_name)}</b></td><td>${esc(s.gender || '—')}</td><td>${esc(s.class_name || '—')}</td>
    ${canEdit ? `<td class="act-col"><button class="btn btn-xs btn-outline-primary" data-edit-student="${s.id}">Editar</button> <button class="btn btn-xs btn-outline-danger" data-del-student="${s.id}">Eliminar</button></td>` : ''}</tr>`).join('')
    || `<tr><td colspan="5" class="muted">Sem alunos para mostrar.</td></tr>`;
}
$('#studentFilterClass').onchange = renderStudents; $('#studentSearch').oninput = renderStudents;

$('#newStudentBtn').onclick = () => {
  $('#studentModalTitle').textContent = 'Novo aluno'; const f = $('#studentForm'); f.reset(); f.id.value = '';
  f.class_id.value = $('#studentFilterClass').value; modal('studentModal').show();
};
$('#importBtn').onclick = () => { $('#importForm').reset(); $('#importClass').value = $('#studentFilterClass').value; modal('importModal').show(); };
$('#studentForm').onsubmit = async e => {
  e.preventDefault(); const b = formData(e.target), id = b.id;
  try { id ? await put('/students/' + id, b) : await post('/students', b); modal('studentModal').hide(); await refreshStudents(); toast('Aluno guardado.'); }
  catch (err) { toast(err.message); }
};
$('#importForm').onsubmit = async e => {
  e.preventDefault();
  try { const r = await post('/students/import', formData(e.target)); modal('importModal').hide(); await refreshStudents(); toast(`${r.created} aluno(s) importado(s)${r.skipped ? `, ${r.skipped} ignorado(s) (repetidos ou vazios)` : ''}.`); }
  catch (err) { toast(err.message); }
};
async function refreshStudents() { [students, classes] = await Promise.all([api('/students'), api('/classes')]); renderBase(); }

/* ------------------------------ turmas e disciplinas ------------------------------ */
$('#newClassBtn').onclick = () => { $('#classModalTitle').textContent = 'Nova turma'; $('#classForm').reset(); $('#classForm').id.value = ''; modal('classModal').show(); };
$('#classForm').onsubmit = async e => {
  e.preventDefault(); const b = formData(e.target);
  try { b.id ? await put('/classes/' + b.id, b) : await post('/classes', b); modal('classModal').hide(); classes = await api('/classes'); renderBase(); toast('Turma guardada.'); }
  catch (err) { toast(err.message); }
};
$('#newSubjectBtn').onclick = () => { $('#subjectModalTitle').textContent = 'Nova disciplina'; $('#subjectForm').reset(); $('#subjectForm').id.value = ''; modal('subjectModal').show(); };
$('#subjectForm').onsubmit = async e => {
  e.preventDefault(); const b = formData(e.target);
  try { b.id ? await put('/subjects/' + b.id, b) : await post('/subjects', b); modal('subjectModal').hide(); subjects = await api('/subjects'); renderBase(); toast('Disciplina guardada.'); }
  catch (err) { toast(err.message); }
};

/* delegação de cliques para editar/eliminar */
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  try {
    if (t.dataset.editStudent) { const s = students.find(x => x.id == t.dataset.editStudent); $('#studentModalTitle').textContent = 'Editar aluno'; fillForm($('#studentForm'), s); modal('studentModal').show(); }
    if (t.dataset.delStudent && confirm('Eliminar este aluno e todas as suas notas? Esta acção não pode ser desfeita.')) { await del('/students/' + t.dataset.delStudent); await refreshStudents(); toast('Aluno eliminado.'); }
    if (t.dataset.editClass) { $('#classModalTitle').textContent = 'Editar turma'; fillForm($('#classForm'), classes.find(x => x.id == t.dataset.editClass)); modal('classModal').show(); }
    if (t.dataset.delClass && confirm('Eliminar esta turma?')) { await del('/classes/' + t.dataset.delClass); classes = await api('/classes'); renderBase(); toast('Turma eliminada.'); }
    if (t.dataset.editSubject) { $('#subjectModalTitle').textContent = 'Editar disciplina'; fillForm($('#subjectForm'), subjects.find(x => x.id == t.dataset.editSubject)); modal('subjectModal').show(); }
    if (t.dataset.delSubject && confirm('Eliminar esta disciplina?')) { await del('/subjects/' + t.dataset.delSubject); subjects = await api('/subjects'); renderBase(); toast('Disciplina eliminada.'); }
    if (t.dataset.editUser) openUser(users.find(x => x.id == t.dataset.editUser));
    if (t.dataset.delAssign) { await del('/assignments/' + t.dataset.delAssign); await loadUsers(); toast('Atribuição removida.'); }
  } catch (err) { toast(err.message); }
});

/* ------------------------------ painel / aproveitamento ------------------------------ */
$('#dashPeriod').onchange = loadDashboard;
function bars(el, items, labelOf, subOf) {
  el.innerHTML = items.map(i => `<div class="bar-row"><div class="lbl"><b>${esc(labelOf(i))}</b><small>${esc(subOf(i))}</small></div>
    <div class="bar-track" title="${pct(i.pass_rate)}"><div class="bar-fill" style="width:${i.pass_rate || 0}%"></div></div><b>${pct(i.pass_rate)}</b></div>`).join('')
    || '<p class="muted mb-0">Ainda não há notas lançadas neste período.</p>';
}
async function loadDashboard() {
  try {
    const period = $('#dashPeriod').value;
    const [d, a] = await Promise.all([api('/dashboard'), api('/analytics?period=' + period)]);
    $('#statStudents').textContent = d.students; $('#statClasses').textContent = d.classes;
    const o = a.overall;
    $('#statPass').textContent = pct(o.pass_rate);
    $('#statPassSub').textContent = o.evaluated ? `${o.tally.approved.mf} de ${o.evaluated} alunos avaliados aprovados` : 'Sem alunos avaliados neste período';
    const top = a.top_students[0];
    $('#statBest').textContent = top ? top.full_name : '—';
    $('#statBestSub').textContent = top ? `${top.class_name} · média ${fmt(top.average)}${isRole('teacher') ? ' (nas suas disciplinas)' : ''}` : 'Sem dados no período';
    bars($('#barsClass'), a.by_class, c => c.name, c => `${c.approved} aprovados · ${c.failed} reprovados · média ${fmtD(c.average)}`);
    bars($('#barsSubject'), a.by_subject, s => s.name, s => `${s.evaluated} avaliações · média ${fmtD(s.average)}`);
    $('#honorList').innerHTML = a.top_students.map((s, i) => `<div class="honor-item"><span class="medal">${i + 1}</span><div><b>${esc(s.full_name)}</b><small>${esc(s.class_name)}</small></div><span class="avg">${fmt(s.average)}</span></div>`).join('')
      || '<p class="muted mb-0">Sem dados no período.</p>';
  } catch (e) { toast(e.message); }
}

/* ------------------------------ lançamento de notas ------------------------------ */
const mtOf = (a, b, c) => Math.round(((+a || 0) + (+b || 0) + (+c || 0)) / 3 * 100) / 100;
const mark = (v, pass) => (v === null || v === '' || v === undefined ? '' : v < pass ? 'neg' : 'pos');
const statusBadge = (v, pass) => (v === null ? '<span class="pending">—</span>' : v >= pass ? '<span class="passed">Positivo</span>' : '<span class="failed">Negativo</span>');

$('#loadGradeStudents').onclick = () => loadGradeStudents();
async function loadGradeStudents() {
  const c = $('#gradeClass').value, s = $('#gradeSubject').value, t = $('#gradeTrimester').value;
  if (!c || !s) return toast('Seleccione turma e disciplina.');
  try {
    const d = await api(`/grades?class_id=${c}&subject_id=${s}&trimester=${t}`);
    gradeState = { class_id: +c, subject_id: +s, period: t, rows: d.rows, locked: d.locked, pass: d.pass_mark };
    renderGradeTable();
  } catch (e) { toast(e.message); }
}

function renderGradeTable() {
  const g = gradeState, pass = g.pass, rec = g.period === 'rec', dis = g.locked ? 'disabled' : '';
  $('#gradeLocked').classList.toggle('d-none', !g.locked);
  $('#gradeNote').innerHTML = rec
    ? 'O recurso aplica-se apenas a alunos com <b>MFD abaixo de ' + pass + '</b>. Um recurso igual ou superior a ' + pass + ' aprova o aluno na disciplina.'
    : 'Notas de 0 a 20. MT = (MAC + NPP + NPT) ÷ 3. Uma nota em branco conta como 0 no cálculo. Use <b>Enter</b> para passar ao aluno seguinte.';
  if (rec) {
    $('#gradesHead').innerHTML = '<tr><th>Nº</th><th>Aluno</th><th>MT 1</th><th>MT 2</th><th>MT 3</th><th>MFD</th><th>REC</th><th>Situação</th></tr>';
    $('#gradesTable').innerHTML = g.rows.map((r, i) => `<tr data-sid="${r.student_id}"><td>${i + 1}</td><td><b>${esc(r.full_name)}</b><small>${esc(r.student_number)}</small></td>
      <td>${fmtD(r.mt1)}</td><td>${fmtD(r.mt2)}</td><td>${fmtD(r.mt3)}</td><td><b>${fmtD(r.mfd)}</b></td>
      <td>${r.eligible ? `<input class="grade-input" type="number" min="0" max="20" step="0.01" data-k="rec" data-orig="${r.rec ?? ''}" value="${r.rec ?? ''}" ${dis}>` : '—'}</td>
      <td class="status">${r.mfd === null ? '<span class="pending">Pendente</span>' : !r.eligible ? '<span class="passed">Aprovado</span>' : r.rec === null ? '<span class="pending">Em recurso</span>' : r.rec >= pass ? '<span class="passed">Aprovado (rec.)</span>' : '<span class="failed">Reprovado</span>'}</td></tr>`).join('')
      || '<tr><td colspan="8">Não existem alunos nesta turma.</td></tr>';
  } else {
    $('#gradesHead').innerHTML = '<tr><th>Nº</th><th>Aluno</th><th>MAC</th><th>NPP</th><th>NPT</th><th>MT</th><th>Situação</th></tr>';
    $('#gradesTable').innerHTML = g.rows.map((r, i) => `<tr data-sid="${r.student_id}"><td>${i + 1}</td><td><b>${esc(r.full_name)}</b><small>${esc(r.student_number)}</small></td>
      ${['mac', 'npp', 'npt'].map(k => `<td><input class="grade-input" type="number" min="0" max="20" step="0.01" inputmode="decimal" data-k="${k}" data-orig="${r[k] ?? ''}" value="${r[k] ?? ''}" placeholder="0–20" ${dis}></td>`).join('')}
      <td class="mt"><b>${fmtD(r.mt)}</b></td><td class="status">${statusBadge(r.mt, pass)}</td></tr>`).join('')
      || '<tr><td colspan="7">Não existem alunos nesta turma.</td></tr>';
  }
  $('#saveBar').classList.toggle('d-none', g.locked || !g.rows.length);
  updateDirty();
}

$('#gradesTable').addEventListener('input', e => {
  const inp = e.target.closest('.grade-input'); if (!inp || !gradeState) return;
  inp.classList.toggle('dirty', inp.value !== inp.dataset.orig);
  if (gradeState.period !== 'rec') {
    const tr = inp.closest('tr'), v = [...tr.querySelectorAll('.grade-input')].map(x => x.value);
    const bad = v.some(x => x !== '' && (+x < 0 || +x > 20));
    inp.style.borderColor = bad ? '#b42318' : '';
    if (v.every(x => x === '')) { tr.querySelector('.mt').innerHTML = '<b>—</b>'; tr.querySelector('.status').innerHTML = statusBadge(null); }
    else { const m = mtOf(...v); tr.querySelector('.mt').innerHTML = `<b>${fmt(m)}</b>`; tr.querySelector('.status').innerHTML = statusBadge(m, gradeState.pass); }
  }
  updateDirty();
});
/* Enter / setas movem-se na mesma coluna */
$('#gradesTable').addEventListener('keydown', e => {
  const inp = e.target.closest('.grade-input'); if (!inp) return;
  const dir = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (!dir) return;
  e.preventDefault();
  const col = $$(`#gradesTable .grade-input[data-k="${inp.dataset.k}"]`), i = col.indexOf(inp);
  const next = col[i + dir]; if (next) { next.focus(); next.select(); }
});
function updateDirty() {
  const n = $$('#gradesTable .grade-input.dirty').length;
  $('#dirtyInfo').textContent = n ? `${n} campo(s) por guardar.` : 'Sem alterações por guardar.';
  $('#dirtyInfo').style.color = n ? '#b45309' : '';
}
window.addEventListener('beforeunload', e => { if ($$('#gradesTable .grade-input.dirty').length) { e.preventDefault(); e.returnValue = ''; } });

$('#saveAllBtn').onclick = async () => {
  const g = gradeState; if (!g) return;
  const rows = [...$$('#gradesTable tr[data-sid]')].map(tr => {
    const o = { student_id: +tr.dataset.sid };
    tr.querySelectorAll('.grade-input').forEach(i => { o[i.dataset.k === 'rec' ? 'score' : i.dataset.k] = i.value === '' ? null : +i.value; });
    return o;
  });
  const invalid = rows.some(r => Object.entries(r).some(([k, v]) => k !== 'student_id' && v !== null && (v < 0 || v > 20)));
  if (invalid) return toast('Existem notas fora do intervalo 0–20.');
  const btn = $('#saveAllBtn'); btn.disabled = true;
  try {
    if (g.period === 'rec') {
      const r = await post('/recurso/bulk', { class_id: g.class_id, subject_id: g.subject_id, rows: rows.filter(r => 'score' in r) });
      toast(`Recurso guardado (${r.saved} alteração/ões).`);
    } else {
      const r = await post('/grades/bulk', { class_id: g.class_id, subject_id: g.subject_id, trimester: +g.period, rows });
      toast(`Notas guardadas: ${r.saved} actualizada(s)${r.cleared ? `, ${r.cleared} limpa(s)` : ''}, ${r.unchanged} sem alterações.`);
    }
    await loadGradeStudents();
  } catch (e) { toast(e.message); } finally { btn.disabled = false; }
};

/* ------------------------------ pautas ------------------------------ */
function reportTypes() {
  const base = [['p1', 'Mini-pauta — 1.º Trimestre'], ['p2', 'Mini-pauta — 2.º Trimestre'], ['p3', 'Mini-pauta — 3.º Trimestre'], ['annual', 'Mini-pauta anual (1.º + 2.º + 3.º, MFD e REC)']];
  if (isRole('teacher')) return base;
  return [...base, ['g1', 'Pauta geral — 1.º Trimestre'], ['g2', 'Pauta geral — 2.º Trimestre'], ['g3', 'Pauta geral — 3.º Trimestre'], ['gfinal', 'Pauta geral — FINAL DO ANO']];
}
function refreshReportControls() {
  const sel = $('#reportType'), cur = sel.value;
  sel.innerHTML = reportTypes().map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  opts($('#reportSubject'), subjectsForClass($('#reportClass').value), 'name');
  $('#reportSubjectBox').classList.toggle('d-none', sel.value.startsWith('g'));
}
$('#reportClass').onchange = refreshReportControls; $('#reportType').onchange = refreshReportControls;

$('#generateReport').onclick = async () => {
  const c = $('#reportClass').value, s = $('#reportSubject').value, type = $('#reportType').value;
  const general = type.startsWith('g');
  if (!c || (!general && !s)) return toast(general ? 'Seleccione a turma.' : 'Seleccione turma e disciplina.');
  try {
    if (general) {
      const d = await api(`/report/general?class_id=${c}&period=${type.slice(1)}`);
      renderGeneral(d, type.slice(1));
    } else {
      const period = type === 'annual' ? 'annual' : type.slice(1);
      const d = await api(`/report/mini-pauta?class_id=${c}&subject_id=${s}&period=${period}`);
      renderMini(d, period);
    }
    $('#reportActions').classList.remove('d-none');
    $('#sheetWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { toast(e.message); }
};

/* ---- peças do cabeçalho oficial ---- */
function sheetTop() {
  const s = settings;
  return `<div class="sheet-top"><div class="sheet-sign">${esc(s.director_title)}<div class="line"></div>${esc(s.director_name)}</div>
    <div class="sheet-head"><img src="${emblemSrc()}" alt=""><div>${esc(s.country_line)}</div><div>${esc(s.province_line)}</div><div>${esc(s.office_line)}</div><b>${esc(s.school_name)}</b></div><div></div></div>`;
}
function infoLines(d, withTeacher) {
  const c = d.class, l = [];
  if (withTeacher) l.push(`PROFESSOR(A): <b>${esc(d.teachers.length ? d.teachers.join(' / ') : '—')}</b>`);
  if (c.course) l.push(`CURSO: <b>${esc(c.course)}</b>`);
  if (c.option_name) l.push(`OPÇÃO: <b>${esc(c.option_name)}</b>`);
  l.push(`CLASSE: <b>${esc(c.year_level)}</b>`);
  if (c.section) l.push(`TURMA: <b>${esc(c.section)}</b>`);
  return l.map(x => `<div>${x}</div>`).join('');
}
function summaryBox(t) {
  const row = (lbl, o, cls = '') => `<tr class="${cls}"><td>${lbl}</td><td class="n">${String(o.mf).padStart(2, '0')}</td><td class="n">${String(o.f).padStart(2, '0')}</td></tr>`;
  return `<table class="summary"><tr><th></th><th>MF</th><th>F</th></tr>${row('APROVADOS', t.approved)}${row('REPROVADOS', t.failed)}${row('NÃO AVALIADOS', t.notEvaluated)}${row('TOTAL', t.total, 'total')}</table>`;
}
const today = () => new Date().toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
function sheetFoot(d, extra = '') {
  const best = d.best.students.length
    ? `<div class="best-box">★ <b>Melhor aluno${d.best.students.length > 1 ? 's' : ''}:</b> ${d.best.students.map(s => esc(s.full_name)).join(' / ')} — <b>${fmt(d.best.value)}</b> valores</div>` : '';
  const s = d.summary;
  return `<div class="sheet-foot"><div>${best}<div class="sheet-sub mt-2"><b>Nível de aproveitamento:</b> ${pct(s.pass_rate)} (${s.tally.approved.mf} aprovados em ${s.evaluated} avaliados)${s.average !== undefined && s.average !== null ? ` · <b>Média da turma:</b> ${fmt(s.average)}` : ''}</div>${extra}</div>
    <div class="sheet-sub" style="text-align:right">Luanda, ${today()}</div></div>`;
}
const cellN = (v, pass, bold) => `<td class="${v === null || v === undefined ? '' : v < pass ? 'neg' : 'pos'}${bold ? ' mt' : ''}">${fmt(v)}</td>`;
const nr = i => String(i + 1).padStart(2, '0');
const OBS = { approved: 'Aprovado', approved_rec: 'Aprov. (Rec.)', failed: 'Reprovado', pending: 'Pendente' };

/* ---- mini-pauta (modelo oficial) ---- */
function renderMini(d, period) {
  const pass = d.pass_mark, annual = period === 'annual', ys = settings.academic_year;
  const bestIds = new Set(d.best.students.map(s => s.student_id));
  const periods = annual ? [1, 2, 3] : [+period];
  let head1 = `<tr><th rowspan="2">Nº</th><th rowspan="2">Nome Completo</th>${periods.map(p => `<th colspan="4">${ROMAN[p]} Trimestre</th>`).join('')}${annual ? '<th rowspan="2">MFD</th><th rowspan="2">REC</th><th rowspan="2">Obs.</th>' : ''}</tr>`;
  let head2 = `<tr>${periods.map(() => '<th>MAC</th><th>NPP</th><th>NPT</th><th>MT</th>').join('')}</tr>`;
  const body = d.rows.map((r, i) => {
    const isBest = bestIds.has(r.student_id) && r.value !== null;
    const blocks = periods.map(p => { const t = r.t[p]; return cellN(t.mac, pass) + cellN(t.npp, pass) + cellN(t.npt, pass) + cellN(t.mt, pass, true); }).join('');
    const tail = annual ? `${cellN(r.mfd, pass, true)}<td>${fmt(r.rec)}</td><td>${OBS[r.final_status]}</td>` : '';
    return `<tr class="${isBest ? 'best' : ''}"><td class="nr">${nr(i)}</td><td class="name">${isBest ? '★ ' : ''}${esc(r.full_name)}</td>${blocks}${tail}</tr>`;
  }).join('');
  const title = `MINI-PAUTA DE ${d.subject.name} - ${ys}${annual ? ' — FINAL DO ANO' : ` — ${PERIOD[period].toUpperCase()}`}`;
  $('#sheetWrap').innerHTML = `<div class="sheet">${sheetTop()}<div class="sheet-title">${esc(title)}</div>
    <div class="sheet-meta"><div class="sheet-info">${infoLines(d, true)}</div>${summaryBox(d.summary.tally)}</div>
    <table class="main"><thead>${head1}${head2}</thead><tbody>${body || '<tr><td colspan="8">Sem alunos nesta turma.</td></tr>'}</tbody></table>
    ${sheetFoot(d)}</div>`;
  // CSV
  const hdr = ['Nº', 'Nome Completo', ...periods.flatMap(p => ['MAC', 'NPP', 'NPT', 'MT'].map(x => `${ROMAN[p]}T ${x}`)), ...(annual ? ['MFD', 'REC', 'Obs.'] : [])];
  lastReport = { name: `mini-pauta_${d.subject.name}_${d.class.name}_${annual ? 'anual' : period + 'T'}`, title,
    rows: [hdr, ...d.rows.map((r, i) => [i + 1, r.full_name, ...periods.flatMap(p => ['mac', 'npp', 'npt', 'mt'].map(k => fmt(r.t[p][k]))), ...(annual ? [fmt(r.mfd), fmt(r.rec), OBS[r.final_status]] : [])])] };
}

/* ---- pauta geral (todas as disciplinas) ---- */
function renderGeneral(d, period) {
  const pass = d.pass_mark, ys = settings.academic_year, final = period === 'final';
  const bestIds = new Set(d.best.students.map(s => s.student_id));
  const head = `<tr><th>Nº</th><th>Nome Completo</th>${d.subjects.map(s => `<th class="sub" title="${esc(s.name)}">${esc(s.code || s.name)}</th>`).join('')}<th>${final ? 'Média final' : 'Média'}</th><th>Neg.</th><th>Obs.</th><th>Class.</th></tr>`;
  const obs = r => r.status === 'approved' ? 'Aprovado' : r.status === 'failed' ? 'Reprovado' : (final ? 'Pendente' : '—');
  const body = d.rows.map((r, i) => {
    const isBest = bestIds.has(r.student_id) && r.average !== null;
    const marks = d.subjects.map(s => { const m = r.marks[s.id]; return `<td class="${m.value === null ? '' : m.value < pass ? 'neg' : 'pos'}">${fmt(m.value)}${m.via_rec ? '*' : ''}</td>`; }).join('');
    return `<tr class="${isBest ? 'best' : ''}"><td class="nr">${nr(i)}</td><td class="name">${isBest ? '★ ' : ''}${esc(r.full_name)}</td>${marks}${cellN(r.average, pass, true)}<td>${r.evaluated_subjects ? r.negatives : ''}</td><td>${obs(r)}</td><td>${r.rank ? r.rank + '.º' : ''}</td></tr>`;
  }).join('');
  const statsRow = (lbl, fn) => `<tr class="stats"><td></td><td class="name">${lbl}</td>${d.subject_stats.map(s => `<td>${fn(s)}</td>`).join('')}<td colspan="4"></td></tr>`;
  const honor = d.honor_roll.length ? `<div class="sheet-sub mt-2"><b>Quadro de honra:</b> ${d.honor_roll.map(h => `${h.rank}.º ${esc(h.full_name)} (${fmt(h.average)})`).join(' · ')}</div>` : '';
  const legend = `<div class="legend">${final ? '* Aprovado em recurso. ' : ''}Neg. = disciplinas com nota inferior a ${pass}. ${final ? `Reprovado: mais de ${d.max_negatives} negativa(s).` : ''}</div>`;
  const title = `PAUTA GERAL — ${final ? 'FINAL DO ANO LECTIVO' : PERIOD[period].toUpperCase()} - ${ys}`;
  const dd = { ...d, summary: { ...d.summary, average: null } };
  $('#sheetWrap').innerHTML = `<div class="sheet">${sheetTop()}<div class="sheet-title">${esc(title)}</div>
    <div class="sheet-meta"><div class="sheet-info">${infoLines(d, false)}</div>${summaryBox(d.summary.tally)}</div>
    <table class="main"><thead>${head}</thead><tbody>${body || '<tr><td colspan="8">Sem alunos nesta turma.</td></tr>'}
    ${statsRow('Aproveitamento (%)', s => pct(s.pass_rate))}${statsRow('Média da disciplina', s => fmtD(s.average))}</tbody></table>
    ${sheetFoot(dd, honor + legend)}</div>`;
  const hdr = ['Nº', 'Nome Completo', ...d.subjects.map(s => s.name), 'Média', 'Negativas', 'Obs.', 'Classificação'];
  lastReport = { name: `pauta-geral_${d.class.name}_${period}`, title,
    rows: [hdr, ...d.rows.map((r, i) => [i + 1, r.full_name, ...d.subjects.map(s => fmt(r.marks[s.id].value)), fmt(r.average), r.negatives, obs(r), r.rank || ''])] };
}

$('#printBtn').onclick = () => {
  const old = document.title; if (lastReport) document.title = lastReport.name;
  window.onafterprint = () => { document.title = old; window.onafterprint = null; };
  window.print();
};
$('#csvBtn').onclick = () => {
  if (!lastReport) return;
  const csv = '\uFEFF' + lastReport.rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = lastReport.name.replace(/[^\w.-]+/g, '_') + '.csv'; a.click(); URL.revokeObjectURL(a.href);
};

/* ------------------------------ utilizadores ------------------------------ */
async function loadUsers() {
  try {
    [users, assignments] = await Promise.all([api('/users'), api('/assignments')]);
    $('#usersTable').innerHTML = users.map(u => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td>${ROLE[u.role]}</td>
      <td>${u.active ? '<span class="passed">Activo</span>' : '<span class="failed">Inactivo</span>'}${u.must_change ? ' <small class="muted">· aguarda 1.º acesso</small>' : ''}</td>
      <td class="act-col"><button class="btn btn-xs btn-outline-primary" data-edit-user="${u.id}">Editar</button></td></tr>`).join('');
    opts($('#assignTeacher'), users.filter(u => u.role === 'teacher' && u.active), 'name', 'Professor...');
    $('#assignmentsList').innerHTML = assignments.map(a => `<div class="assignment-line"><span><b>${esc(a.teacher_name)}</b> — ${esc(a.class_name)} / ${esc(a.subject_name)}</span><button class="btn btn-xs btn-outline-danger" data-del-assign="${a.id}">Remover</button></div>`).join('')
      || '<span class="muted">Sem atribuições. Atribua cada professor às turmas e disciplinas que lecciona.</span>';
  } catch (e) { toast(e.message); }
}
function openUser(u) {
  const f = $('#userForm'); f.reset();
  const edit = !!u;
  $('#userModalTitle').textContent = edit ? 'Editar utilizador' : 'Criar utilizador';
  if (edit) fillForm(f, u); else { f.id.value = ''; f.active.checked = true; }
  f.password.required = !edit;
  $('#userPwLabel').textContent = edit ? 'Repor palavra-passe (deixe em branco para manter)' : 'Palavra-passe provisória';
  $('#userActiveBox').classList.toggle('d-none', !edit);
  modal('userModal').show();
}
$('#newUserBtn').onclick = () => openUser(null);
$('#userForm').onsubmit = async e => {
  e.preventDefault(); const b = formData(e.target);
  try {
    if (b.id) { if (!b.password) delete b.password; await put('/users/' + b.id, b); } else await post('/users', b);
    modal('userModal').hide(); await loadUsers(); toast('Utilizador guardado.');
  } catch (err) { toast(err.message); }
};
$('#assignBtn').onclick = async () => {
  try { await post('/assignments', { teacher_id: +$('#assignTeacher').value, class_id: +$('#assignClass').value, subject_id: +$('#assignSubject').value }); await loadUsers(); toast('Atribuição guardada.'); }
  catch (e) { toast(e.message); }
};

/* ------------------------------ definições ------------------------------ */
function fillSettings() {
  fillForm($('#settingsForm'), settings); pendingEmblem = undefined;
  $('#emblemPreview').src = emblemSrc(); $('#emblemFile').value = '';
}
$('#emblemFile').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  if (f.size > 600 * 1024) { e.target.value = ''; return toast('Imagem demasiado grande (máx. 600 KB).'); }
  const r = new FileReader();
  r.onload = () => { pendingEmblem = r.result; $('#emblemPreview').src = r.result; };
  r.readAsDataURL(f);
};
$('#emblemReset').onclick = () => { pendingEmblem = null; $('#emblemFile').value = ''; $('#emblemPreview').src = '/img/insignia.png'; };
$('#settingsForm').onsubmit = async e => {
  e.preventDefault(); const b = formData(e.target);
  if (pendingEmblem !== undefined) b.emblem = pendingEmblem;
  try { settings = await put('/settings', b); applyBranding(); fillSettings(); toast('Definições guardadas.'); }
  catch (err) { toast(err.message); }
};

/* ------------------------------ palavra-passe ------------------------------ */
function openPw(forced) {
  $('#pwForm').reset();
  $('#pwForced').classList.toggle('d-none', !forced); $('#pwClose').classList.toggle('d-none', !!forced);
  $('#pwTitle').textContent = forced ? 'Defina a sua palavra-passe' : 'Alterar palavra-passe';
  $('#pwModal').dataset.forced = forced ? '1' : '';
  modal('pwModal').show();
}
$('#pwBtn').onclick = () => openPw(false);
$('#pwForm').onsubmit = async e => {
  e.preventDefault(); const b = formData(e.target);
  if (b.password !== b.password2) return toast('As palavras-passe não coincidem.');
  try {
    const wasForced = $('#pwModal').dataset.forced === '1';
    me = (await post('/auth/change-password', { current: b.current, password: b.password })).user;
    modal('pwModal').hide(); toast('Palavra-passe alterada com sucesso.');
    if (wasForced) { await loadAll(); go('dashboard'); }
  } catch (err) { toast(err.message); }
};

boot();
