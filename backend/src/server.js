'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const { pool, init } = require('./db');
const calc = require('./calc');
const { wrap, auth, allow, getSettings, scopeOf, canAccess } = require('./middleware');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
  next();
});
app.use(session({
  store: new PgSession({ pool, tableName: 'user_sessions', createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || 'change-this-session-secret-before-production',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true', maxAge: 8 * 60 * 60 * 1000 }
}));

const ROLE_LABEL = { admin: 'Administrador', director: 'Direcção', secretary: 'Secretaria', teacher: 'Professor' };
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const normGender = g => (/^f/i.test(g || '') ? 'F' : /^m/i.test(g || '') ? 'M' : null);
const clean = v => (typeof v === 'string' ? v.trim() : v);

/* ---------------------------- autenticação ---------------------------- */
const fails = new Map(); // limitação simples de tentativas de login
const failKey = (req, user) => `${req.ip}|${String(user).toLowerCase()}`;
function tooMany(key) {
  const f = fails.get(key);
  if (!f) return false;
  if (Date.now() - f.first > 15 * 60 * 1000) { fails.delete(key); return false; }
  return f.n >= 8;
}

app.get('/api/health', wrap(async (req, res) => { await pool.query('SELECT 1'); res.json({ status: 'ok', database: 'connected' }); }));

app.get('/api/public', wrap(async (req, res) => {
  const s = await getSettings();
  res.json({ school_name: s.school_name, emblem: s.emblem || null });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return bad(res, 'Informe o utilizador e a palavra-passe.');
  const key = failKey(req, email);
  if (tooMany(key)) return bad(res, 'Demasiadas tentativas. Aguarde 15 minutos e tente novamente.', 429);
  const u = (await pool.query('SELECT id,name,email,password_hash,role,active,must_change FROM users WHERE lower(email)=lower($1)', [email])).rows[0];
  if (!u || !u.active || !(await bcrypt.compare(password, u.password_hash))) {
    const f = fails.get(key) || { n: 0, first: Date.now() };
    f.n++; fails.set(key, f);
    return bad(res, 'Credenciais inválidas.', 401);
  }
  fails.delete(key);
  req.session.regenerate(err => {
    if (err) return bad(res, 'Não foi possível iniciar sessão.', 500);
    req.session.user = { id: u.id, name: u.name, email: u.email, role: u.role, must_change: u.must_change };
    res.json({ user: req.session.user });
  });
}));

app.post('/api/auth/logout', (req, res) => req.session.destroy(() => { res.clearCookie('connect.sid'); res.json({ ok: true }); }));
app.get('/api/auth/me', (req, res) => res.json({ user: req.session.user || null }));

app.post('/api/auth/change-password', wrap(async (req, res) => {
  const me = req.session.user;
  if (!me) return bad(res, 'Faça login.', 401);
  const { current, password } = req.body || {};
  if (!password || password.length < 8) return bad(res, 'A nova palavra-passe deve ter pelo menos 8 caracteres.');
  const u = (await pool.query('SELECT password_hash FROM users WHERE id=$1', [me.id])).rows[0];
  if (!u || !(await bcrypt.compare(current || '', u.password_hash))) return bad(res, 'A palavra-passe actual está incorrecta.', 401);
  if (current === password) return bad(res, 'A nova palavra-passe deve ser diferente da actual.');
  await pool.query('UPDATE users SET password_hash=$1, must_change=FALSE WHERE id=$2', [await bcrypt.hash(password, 12), me.id]);
  req.session.user.must_change = false;
  res.json({ user: req.session.user });
}));

/* ----------------------------- definições ----------------------------- */
app.get('/api/settings', auth, wrap(async (req, res) => res.json(await getSettings())));

app.put('/api/settings', allow('admin'), wrap(async (req, res) => {
  const b = req.body || {};
  const text = ['country_line', 'province_line', 'office_line', 'school_name', 'director_name', 'director_title', 'academic_year'];
  for (const k of text) if (!clean(b[k])) return bad(res, 'Preencha todos os campos do cabeçalho da escola.');
  if (!/^\d{4}\/\d{4}$/.test(clean(b.academic_year))) return bad(res, 'O ano lectivo deve ter o formato 2026/2027.');
  const pass = Number(b.pass_mark), neg = Number(b.max_negatives);
  if (!(pass > 0 && pass <= 20) || !Number.isInteger(neg) || neg < 0 || neg > 20) return bad(res, 'Nota mínima ou número de negativas inválido.');
  let emblem;
  if (b.emblem === undefined) emblem = (await getSettings()).emblem;
  else if (!b.emblem) emblem = null;
  else if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.emblem) && b.emblem.length < 900000) emblem = b.emblem;
  else return bad(res, 'Imagem do brasão inválida (use PNG, JPG ou WEBP até 600 KB).');
  const r = await pool.query(
    `UPDATE school_settings SET country_line=$1,province_line=$2,office_line=$3,school_name=$4,director_name=$5,director_title=$6,
       academic_year=$7,pass_mark=$8,max_negatives=$9,t1_open=$10,t2_open=$11,t3_open=$12,rec_open=$13,emblem=$14 WHERE id=1 RETURNING *`,
    [...text.map(k => clean(b[k])), pass, neg, !!b.t1_open, !!b.t2_open, !!b.t3_open, !!b.rec_open, emblem]);
  res.json(r.rows[0]);
}));

/* ------------------------ utilizadores e atribuições ------------------------ */
app.get('/api/users', allow('admin'), wrap(async (req, res) =>
  res.json((await pool.query('SELECT id,name,email,role,active,must_change,created_at FROM users ORDER BY name')).rows)));

app.post('/api/users', allow('admin'), wrap(async (req, res) => {
  const { name, email, password, role } = req.body || {};
  if (!clean(name) || !clean(email) || !password || password.length < 8 || !ROLE_LABEL[role])
    return bad(res, 'Preencha todos os campos. A palavra-passe deve ter pelo menos 8 caracteres.');
  const r = await pool.query('INSERT INTO users(name,email,password_hash,role,must_change) VALUES($1,$2,$3,$4,TRUE) RETURNING id,name,email,role,active,must_change',
    [clean(name), clean(email).toLowerCase(), await bcrypt.hash(password, 12), role]);
  res.status(201).json(r.rows[0]);
}));

app.put('/api/users/:id', allow('admin'), wrap(async (req, res) => {
  const id = Number(req.params.id), { name, email, role, active, password } = req.body || {};
  const cur = (await pool.query('SELECT * FROM users WHERE id=$1', [id])).rows[0];
  if (!cur) return bad(res, 'Utilizador não encontrado.', 404);
  if (!clean(name) || !clean(email) || !ROLE_LABEL[role]) return bad(res, 'Dados inválidos.');
  if (password && password.length < 8) return bad(res, 'A palavra-passe deve ter pelo menos 8 caracteres.');
  const willBeAdmin = role === 'admin' && active !== false;
  if (cur.role === 'admin' && cur.active && !willBeAdmin) {
    if (id === req.session.user.id) return bad(res, 'Não pode desactivar nem alterar o seu próprio perfil de administrador.');
    const others = await pool.query("SELECT 1 FROM users WHERE role='admin' AND active AND id<>$1", [id]);
    if (!others.rowCount) return bad(res, 'Tem de existir pelo menos um administrador activo.');
  }
  const r = await pool.query(
    `UPDATE users SET name=$1,email=$2,role=$3,active=$4,
       password_hash=COALESCE($5,password_hash), must_change=CASE WHEN $5 IS NULL THEN must_change ELSE TRUE END
     WHERE id=$6 RETURNING id,name,email,role,active,must_change`,
    [clean(name), clean(email).toLowerCase(), role, active !== false, password ? await bcrypt.hash(password, 12) : null, id]);
  res.json(r.rows[0]);
}));

app.get('/api/assignments', auth, wrap(async (req, res) => {
  const me = req.session.user;
  const r = await pool.query(
    `SELECT ta.id,ta.teacher_id,ta.class_id,ta.subject_id,u.name teacher_name,c.name class_name,s.name subject_name
       FROM teacher_assignments ta JOIN users u ON u.id=ta.teacher_id JOIN classes c ON c.id=ta.class_id JOIN subjects s ON s.id=ta.subject_id
      ${me.role === 'teacher' ? 'WHERE ta.teacher_id=$1' : ''} ORDER BY u.name,c.name,s.name`, me.role === 'teacher' ? [me.id] : []);
  res.json(r.rows);
}));
app.post('/api/assignments', allow('admin'), wrap(async (req, res) => {
  const { teacher_id, class_id, subject_id } = req.body || {};
  if (!teacher_id || !class_id || !subject_id) return bad(res, 'Seleccione professor, turma e disciplina.');
  const t = await pool.query("SELECT 1 FROM users WHERE id=$1 AND role='teacher'", [teacher_id]);
  if (!t.rowCount) return bad(res, 'O utilizador seleccionado não é professor.');
  await pool.query('INSERT INTO teacher_assignments(teacher_id,class_id,subject_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [teacher_id, class_id, subject_id]);
  res.status(201).json({ ok: true });
}));
app.delete('/api/assignments/:id', allow('admin'), wrap(async (req, res) => {
  await pool.query('DELETE FROM teacher_assignments WHERE id=$1', [req.params.id]); res.json({ ok: true });
}));

/* --------------------------- turmas e disciplinas --------------------------- */
const className = b => clean(b.name) || [clean(b.year_level), clean(b.course), clean(b.section)].filter(Boolean).join(' ');

app.get('/api/classes', auth, wrap(async (req, res) => {
  const me = req.session.user;
  const r = await pool.query(
    `SELECT c.*,(SELECT count(*) FROM students s WHERE s.class_id=c.id)::int students FROM classes c
      ${me.role === 'teacher' ? 'WHERE c.id IN (SELECT class_id FROM teacher_assignments WHERE teacher_id=$1)' : ''} ORDER BY c.name`, me.role === 'teacher' ? [me.id] : []);
  res.json(r.rows);
}));
app.post('/api/classes', allow('admin'), wrap(async (req, res) => {
  const b = req.body || {};
  if (!clean(b.year_level)) return bad(res, 'Indique a classe (ex.: 11.ª).');
  const r = await pool.query('INSERT INTO classes(name,year_level,course,option_name,section) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [className(b), clean(b.year_level), clean(b.course) || null, clean(b.option_name) || null, clean(b.section) || null]);
  res.status(201).json(r.rows[0]);
}));
app.put('/api/classes/:id', allow('admin'), wrap(async (req, res) => {
  const b = req.body || {};
  if (!clean(b.year_level)) return bad(res, 'Indique a classe (ex.: 11.ª).');
  const r = await pool.query('UPDATE classes SET name=$1,year_level=$2,course=$3,option_name=$4,section=$5 WHERE id=$6 RETURNING *',
    [className(b), clean(b.year_level), clean(b.course) || null, clean(b.option_name) || null, clean(b.section) || null, req.params.id]);
  r.rowCount ? res.json(r.rows[0]) : bad(res, 'Turma não encontrada.', 404);
}));
app.delete('/api/classes/:id', allow('admin'), wrap(async (req, res) => {
  const n = await pool.query('SELECT count(*)::int n FROM students WHERE class_id=$1', [req.params.id]);
  if (n.rows[0].n) return bad(res, 'Esta turma tem alunos. Mude-os de turma antes de a eliminar.', 409);
  await pool.query('DELETE FROM classes WHERE id=$1', [req.params.id]); res.json({ ok: true });
}));

app.get('/api/subjects', auth, wrap(async (req, res) => {
  const me = req.session.user;
  const r = await pool.query(`SELECT * FROM subjects ${me.role === 'teacher' ? 'WHERE id IN (SELECT subject_id FROM teacher_assignments WHERE teacher_id=$1)' : ''} ORDER BY name`, me.role === 'teacher' ? [me.id] : []);
  res.json(r.rows);
}));
app.post('/api/subjects', allow('admin'), wrap(async (req, res) => {
  if (!clean((req.body || {}).name)) return bad(res, 'Indique o nome da disciplina.');
  const { name, code } = req.body;
  res.status(201).json((await pool.query('INSERT INTO subjects(name,code) VALUES($1,$2) RETURNING *', [clean(name), clean(code) || null])).rows[0]);
}));
app.put('/api/subjects/:id', allow('admin'), wrap(async (req, res) => {
  const { name, code } = req.body || {};
  if (!clean(name)) return bad(res, 'Indique o nome da disciplina.');
  const r = await pool.query('UPDATE subjects SET name=$1,code=$2 WHERE id=$3 RETURNING *', [clean(name), clean(code) || null, req.params.id]);
  r.rowCount ? res.json(r.rows[0]) : bad(res, 'Disciplina não encontrada.', 404);
}));
app.delete('/api/subjects/:id', allow('admin'), wrap(async (req, res) => {
  const n = await pool.query('SELECT count(*)::int n FROM grades WHERE subject_id=$1', [req.params.id]);
  if (n.rows[0].n) return bad(res, 'Esta disciplina já tem notas lançadas e não pode ser eliminada.', 409);
  await pool.query('DELETE FROM subjects WHERE id=$1', [req.params.id]); res.json({ ok: true });
}));

/* -------------------------------- alunos -------------------------------- */
async function nextNumber(client, year) {
  const y = String(year || new Date().getFullYear()).slice(0, 4);
  const n = (await client.query("SELECT COALESCE(MAX(NULLIF(regexp_replace(student_number,'^.*-',''),'')::int),0)+1 n FROM students WHERE student_number ~ $1", [`^${y}-[0-9]+$`])).rows[0].n;
  return `${y}-${String(n).padStart(4, '0')}`;
}

app.get('/api/students', auth, wrap(async (req, res) => {
  const me = req.session.user, a = [], where = [];
  if (me.role === 'teacher') { a.push(me.id); where.push(`s.class_id IN (SELECT class_id FROM teacher_assignments WHERE teacher_id=$${a.length})`); }
  if (req.query.class_id) { a.push(Number(req.query.class_id)); where.push(`s.class_id=$${a.length}`); }
  const r = await pool.query(`SELECT s.id,s.full_name,s.student_number,s.class_id,s.gender,c.name class_name FROM students s LEFT JOIN classes c ON c.id=s.class_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.full_name`, a);
  res.json(r.rows);
}));
app.post('/api/students', allow('admin', 'secretary'), wrap(async (req, res) => {
  const b = req.body || {};
  if (!clean(b.full_name)) return bad(res, 'Indique o nome completo do aluno.');
  const number = clean(b.student_number) || await nextNumber(pool, (await getSettings()).academic_year);
  const r = await pool.query('INSERT INTO students(full_name,student_number,class_id,gender) VALUES($1,$2,$3,$4) RETURNING *', [clean(b.full_name), number, b.class_id || null, normGender(b.gender)]);
  res.status(201).json(r.rows[0]);
}));
app.put('/api/students/:id', allow('admin', 'secretary'), wrap(async (req, res) => {
  const b = req.body || {};
  if (!clean(b.full_name) || !clean(b.student_number)) return bad(res, 'Indique o nome e o número de processo.');
  const r = await pool.query('UPDATE students SET full_name=$1,student_number=$2,class_id=$3,gender=$4 WHERE id=$5 RETURNING *', [clean(b.full_name), clean(b.student_number), b.class_id || null, normGender(b.gender), req.params.id]);
  r.rowCount ? res.json(r.rows[0]) : bad(res, 'Aluno não encontrado.', 404);
}));
app.delete('/api/students/:id', allow('admin', 'secretary'), wrap(async (req, res) => {
  await pool.query('DELETE FROM students WHERE id=$1', [req.params.id]); res.json({ ok: true });
}));
/** Importar lista: uma linha por aluno, "Nome completo" ou "Nome completo;M|F". */
app.post('/api/students/import', allow('admin', 'secretary'), wrap(async (req, res) => {
  const { class_id, text } = req.body || {};
  if (!class_id || !clean(text)) return bad(res, 'Seleccione a turma e cole a lista de alunos.');
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 500);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const year = (await getSettings()).academic_year;
    const existing = new Set((await client.query('SELECT lower(full_name) n FROM students WHERE class_id=$1', [class_id])).rows.map(x => x.n));
    let created = 0, skipped = 0;
    for (const line of lines) {
      const [name, g] = line.split(/[;\t]/).map(x => x.trim());
      if (!name || existing.has(name.toLowerCase())) { skipped++; continue; }
      await client.query('INSERT INTO students(full_name,student_number,class_id,gender) VALUES($1,$2,$3,$4)', [name, await nextNumber(client, year), class_id, normGender(g)]);
      existing.add(name.toLowerCase()); created++;
    }
    await client.query('COMMIT');
    res.json({ created, skipped });
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}));

/* --------------------------------- notas --------------------------------- */
const isOpen = (settings, key, user) => user.role === 'admin' || settings[key];
const parseScore = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 20) throw Object.assign(new Error('As notas devem estar entre 0 e 20.'), { status: 400 });
  return Math.round(n * 100) / 100;
};

app.get('/api/grades', auth, wrap(async (req, res) => {
  const classId = Number(req.query.class_id), subjectId = Number(req.query.subject_id), period = String(req.query.trimester || req.query.period);
  if (!classId || !subjectId || !['1', '2', '3', 'rec'].includes(period)) return bad(res, 'Seleccione turma, disciplina e trimestre.');
  const me = req.session.user, scope = await scopeOf(me);
  if (!canAccess(scope, classId, subjectId)) return bad(res, 'Não está autorizado a consultar esta turma/disciplina.', 403);
  const settings = await getSettings(), pass = Number(settings.pass_mark);
  const students = (await pool.query('SELECT id,full_name,student_number,gender FROM students WHERE class_id=$1 ORDER BY full_name', [classId])).rows;
  const g = (await pool.query('SELECT student_id,trimester,mac,npp,npt FROM grades WHERE subject_id=$1 AND student_id=ANY($2)', [subjectId, students.map(s => s.id)])).rows;
  const byKey = new Map(g.map(x => [`${x.student_id}:${x.trimester}`, x]));
  if (period === 'rec') {
    const recs = new Map((await pool.query('SELECT student_id,score FROM recursos WHERE subject_id=$1 AND student_id=ANY($2)', [subjectId, students.map(s => s.id)])).rows.map(x => [x.student_id, Number(x.score)]));
    return res.json({ locked: !isOpen(settings, 'rec_open', me), pass_mark: pass, rows: students.map(s => {
      const m = [1, 2, 3].map(n => calc.mt(byKey.get(`${s.id}:${n}`)));
      const f = calc.mfd(m[0], m[1], m[2]);
      return { student_id: s.id, full_name: s.full_name, student_number: s.student_number, mt1: m[0], mt2: m[1], mt3: m[2], mfd: f, eligible: f !== null && f < pass, rec: recs.has(s.id) ? recs.get(s.id) : null };
    }) });
  }
  res.json({ locked: !isOpen(settings, `t${period}_open`, me), pass_mark: pass, rows: students.map(s => {
    const x = byKey.get(`${s.id}:${period}`);
    return { student_id: s.id, full_name: s.full_name, student_number: s.student_number, gender: s.gender,
      mac: x ? calc.num(x.mac) : null, npp: x ? calc.num(x.npp) : null, npt: x ? calc.num(x.npt) : null, mt: calc.mt(x), has_record: !!x };
  }) });
}));

/** Guarda de uma só vez as notas de uma turma/disciplina/trimestre. */
app.post('/api/grades/bulk', allow('admin', 'teacher'), wrap(async (req, res) => {
  const { class_id, subject_id, trimester, rows } = req.body || {};
  const me = req.session.user, t = Number(trimester);
  if (!class_id || !subject_id || ![1, 2, 3].includes(t) || !Array.isArray(rows)) return bad(res, 'Pedido inválido.');
  if (!canAccess(await scopeOf(me), class_id, subject_id)) return bad(res, 'Não está autorizado a lançar notas nesta turma/disciplina.', 403);
  if (!isOpen(await getSettings(), `t${t}_open`, me)) return bad(res, `O ${t}.º trimestre está fechado para lançamento. Contacte a administração.`, 423);
  const valid = new Set((await pool.query('SELECT id FROM students WHERE class_id=$1', [class_id])).rows.map(x => x.id));
  const parsed = rows.map(r => {
    if (!valid.has(Number(r.student_id))) throw Object.assign(new Error('Aluno não pertence a esta turma.'), { status: 400 });
    return { student_id: Number(r.student_id), mac: parseScore(r.mac), npp: parseScore(r.npp), npt: parseScore(r.npt) };
  });
  const client = await pool.connect();
  const out = { saved: 0, cleared: 0, unchanged: 0 };
  try {
    await client.query('BEGIN');
    for (const r of parsed) {
      const old = (await client.query('SELECT * FROM grades WHERE student_id=$1 AND subject_id=$2 AND trimester=$3', [r.student_id, subject_id, t])).rows[0];
      const allNull = r.mac === null && r.npp === null && r.npt === null;
      if (allNull) {
        if (old) {
          await client.query('DELETE FROM grades WHERE id=$1', [old.id]);
          await client.query('INSERT INTO grade_audit(grade_id,student_id,subject_id,trimester,old_values,new_values,changed_by) VALUES($1,$2,$3,$4,$5,NULL,$6)', [old.id, r.student_id, subject_id, t, old, me.id]);
          out.cleared++;
        }
        continue;
      }
      if (old && ['mac', 'npp', 'npt'].every(k => calc.num(old[k]) === r[k])) { out.unchanged++; continue; }
      const nw = (await client.query(
        `INSERT INTO grades(student_id,subject_id,trimester,mac,npp,npt,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT(student_id,subject_id,trimester) DO UPDATE SET mac=EXCLUDED.mac,npp=EXCLUDED.npp,npt=EXCLUDED.npt,updated_by=EXCLUDED.updated_by,updated_at=NOW() RETURNING *`,
        [r.student_id, subject_id, t, r.mac, r.npp, r.npt, me.id])).rows[0];
      await client.query('INSERT INTO grade_audit(grade_id,student_id,subject_id,trimester,old_values,new_values,changed_by) VALUES($1,$2,$3,$4,$5,$6,$7)', [nw.id, r.student_id, subject_id, t, old || null, nw, me.id]);
      out.saved++;
    }
    await client.query('COMMIT');
    res.json(out);
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}));

/** Notas de recurso (apenas para alunos com MFD abaixo da nota mínima). */
app.post('/api/recurso/bulk', allow('admin', 'teacher'), wrap(async (req, res) => {
  const { class_id, subject_id, rows } = req.body || {};
  const me = req.session.user;
  if (!class_id || !subject_id || !Array.isArray(rows)) return bad(res, 'Pedido inválido.');
  if (!canAccess(await scopeOf(me), class_id, subject_id)) return bad(res, 'Não está autorizado a lançar notas nesta turma/disciplina.', 403);
  const settings = await getSettings(), pass = Number(settings.pass_mark);
  if (!isOpen(settings, 'rec_open', me)) return bad(res, 'O lançamento de notas de recurso está fechado.', 423);
  const students = (await pool.query('SELECT id FROM students WHERE class_id=$1', [class_id])).rows.map(x => x.id);
  const g = (await pool.query('SELECT student_id,trimester,mac,npp,npt FROM grades WHERE subject_id=$1 AND student_id=ANY($2)', [subject_id, students])).rows;
  const byKey = new Map(g.map(x => [`${x.student_id}:${x.trimester}`, x]));
  const client = await pool.connect();
  let saved = 0;
  try {
    await client.query('BEGIN');
    for (const r of rows) {
      const sid = Number(r.student_id);
      if (!students.includes(sid)) throw Object.assign(new Error('Aluno não pertence a esta turma.'), { status: 400 });
      const score = parseScore(r.score);
      const m = [1, 2, 3].map(n => calc.mt(byKey.get(`${sid}:${n}`)));
      const f = calc.mfd(m[0], m[1], m[2]);
      if (score !== null && !(f !== null && f < pass)) throw Object.assign(new Error('Só pode lançar recurso a alunos com média final abaixo da nota mínima.'), { status: 400 });
      const old = (await client.query('SELECT * FROM recursos WHERE student_id=$1 AND subject_id=$2', [sid, subject_id])).rows[0];
      if (score === null) { if (old) { await client.query('DELETE FROM recursos WHERE id=$1', [old.id]); saved++; } continue; }
      if (old && Number(old.score) === score) continue;
      const nw = (await client.query(`INSERT INTO recursos(student_id,subject_id,score,updated_by) VALUES($1,$2,$3,$4)
        ON CONFLICT(student_id,subject_id) DO UPDATE SET score=EXCLUDED.score,updated_by=EXCLUDED.updated_by,updated_at=NOW() RETURNING *`, [sid, subject_id, score, me.id])).rows[0];
      await client.query('INSERT INTO grade_audit(grade_id,student_id,subject_id,trimester,old_values,new_values,changed_by) VALUES($1,$2,$3,4,$4,$5,$6)', [nw.id, sid, subject_id, old || null, nw, me.id]);
      saved++;
    }
    await client.query('COMMIT');
    res.json({ saved });
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}));

app.get('/api/dashboard', auth, wrap(async (req, res) => {
  const me = req.session.user, scoped = me.role === 'teacher';
  const q = scoped
    ? await Promise.all([
        pool.query('SELECT count(*)::int n FROM students WHERE class_id IN (SELECT class_id FROM teacher_assignments WHERE teacher_id=$1)', [me.id]),
        pool.query('SELECT count(DISTINCT class_id)::int n FROM teacher_assignments WHERE teacher_id=$1', [me.id]),
        pool.query('SELECT count(DISTINCT subject_id)::int n FROM teacher_assignments WHERE teacher_id=$1', [me.id])])
    : await Promise.all([pool.query('SELECT count(*)::int n FROM students'), pool.query('SELECT count(*)::int n FROM classes'), pool.query('SELECT count(*)::int n FROM subjects')]);
  res.json({ students: q[0].rows[0].n, classes: q[1].rows[0].n, subjects: q[2].rows[0].n });
}));

app.use('/api', require('./reports'));
app.use('/api', (req, res) => bad(res, 'Recurso não encontrado.', 404));

const staticDir = [path.join(__dirname, '../frontend'), path.join(__dirname, '../../frontend')].find(p => fs.existsSync(p));
app.use(express.static(staticDir));

app.use((err, req, res, next) => {
  if (err.code === '23505') return bad(res, 'Este registo já existe (nome, utilizador ou número de processo repetido).', 409);
  if (err.code === '23503') return bad(res, 'Referência inválida: o registo associado não existe.', 400);
  if (err.status) return bad(res, err.message, err.status);
  console.error(err);
  bad(res, 'Erro interno do servidor.', 500);
});

const port = process.env.PORT || 3000;
init().then(() => app.listen(port, () => console.log(`EduNotas disponível na porta ${port}`)))
  .catch(e => { console.error('Falha ao iniciar:', e); process.exit(1); });
