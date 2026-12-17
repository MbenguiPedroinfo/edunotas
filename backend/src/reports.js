'use strict';
const express = require('express');
const { pool } = require('./db');
const calc = require('./calc');
const { wrap, auth, allow, getSettings, scopeOf, canAccess } = require('./middleware');

const router = express.Router();
const PERIODS = ['1', '2', '3', 'annual', 'final'];
const T = [1, 2, 3];

const classInfo = async id => (await pool.query('SELECT id,name,year_level,section,course,option_name FROM classes WHERE id=$1', [id])).rows[0];

async function loadGrades(studentIds) {
  if (!studentIds.length) return { grades: new Map(), recs: new Map() };
  const g = (await pool.query('SELECT student_id,subject_id,trimester,mac,npp,npt FROM grades WHERE student_id=ANY($1)', [studentIds])).rows;
  const r = (await pool.query('SELECT student_id,subject_id,score FROM recursos WHERE student_id=ANY($1)', [studentIds])).rows;
  return {
    grades: new Map(g.map(x => [`${x.student_id}:${x.subject_id}:${x.trimester}`, x])),
    recs: new Map(r.map(x => [`${x.student_id}:${x.subject_id}`, Number(x.score)]))
  };
}

/* ------------------------------------------------------------------ */
/*  Mini-pauta de uma disciplina (1.º, 2.º, 3.º trimestre ou anual)     */
/* ------------------------------------------------------------------ */
async function buildMiniPauta(classId, subjectId, period, settings) {
  const pass = Number(settings.pass_mark);
  const students = (await pool.query('SELECT id,full_name,student_number,gender FROM students WHERE class_id=$1 ORDER BY full_name', [classId])).rows;
  const { grades, recs } = await loadGrades(students.map(s => s.id));

  const rows = students.map((s, i) => {
    const t = {};
    for (const n of T) {
      const g = grades.get(`${s.id}:${subjectId}:${n}`);
      t[n] = { mac: g ? calc.num(g.mac) : null, npp: g ? calc.num(g.npp) : null, npt: g ? calc.num(g.npt) : null, mt: calc.mt(g) };
    }
    const m = calc.mfd(t[1].mt, t[2].mt, t[3].mt);
    const rec = recs.has(`${s.id}:${subjectId}`) ? recs.get(`${s.id}:${subjectId}`) : null;
    const fstatus = calc.finalStatus(m, rec, pass);
    let status, value;
    if (period === 'annual') {
      value = calc.effectiveFinal(m, rec, pass);
      status = fstatus === 'pending' ? 'none' : calc.isApproved(fstatus) ? 'approved' : 'failed';
    } else {
      value = t[period].mt;
      status = value === null ? 'none' : value >= pass ? 'approved' : 'failed';
    }
    return { n: i + 1, student_id: s.id, full_name: s.full_name, student_number: s.student_number, gender: s.gender, t, mfd: m, rec, final_status: fstatus, value, status };
  });

  const tally = calc.tally(rows, r => r.status);
  const evaluated = tally.approved.mf + tally.failed.mf;
  const vals = rows.filter(r => r.value !== null).map(r => r.value);
  const top = calc.best(rows, r => r.value);
  return {
    period, pass_mark: pass, rows,
    summary: {
      tally, evaluated, total: rows.length,
      pass_rate: evaluated ? Math.round((tally.approved.mf / evaluated) * 1000) / 10 : null,
      average: vals.length ? calc.r2(vals.reduce((a, b) => a + b, 0) / vals.length) : null
    },
    best: { value: top.value, students: top.students.map(s => ({ student_id: s.student_id, full_name: s.full_name })) }
  };
}

/* ------------------------------------------------------------------ */
/*  Pauta geral da turma (todas as disciplinas)                         */
/* ------------------------------------------------------------------ */
async function buildGeneral(classId, period, settings, subjectFilter = null) {
  const pass = Number(settings.pass_mark), maxNeg = Number(settings.max_negatives);
  const students = (await pool.query('SELECT id,full_name,student_number,gender FROM students WHERE class_id=$1 ORDER BY full_name', [classId])).rows;
  let subjects = (await pool.query(
    `SELECT id,name,code FROM subjects WHERE id IN (
       SELECT subject_id FROM teacher_assignments WHERE class_id=$1
       UNION SELECT g.subject_id FROM grades g JOIN students st ON st.id=g.student_id WHERE st.class_id=$1)
     ORDER BY name`, [classId])).rows;
  if (subjectFilter) subjects = subjects.filter(s => subjectFilter.includes(s.id));
  const { grades, recs } = await loadGrades(students.map(s => s.id));

  const cell = (st, sub) => {
    if (period === 'final') {
      const m = [1, 2, 3].map(n => calc.mt(grades.get(`${st.id}:${sub.id}:${n}`)));
      const f = calc.mfd(m[0], m[1], m[2]);
      const rec = recs.has(`${st.id}:${sub.id}`) ? recs.get(`${st.id}:${sub.id}`) : null;
      const eff = calc.effectiveFinal(f, rec, pass);
      return { value: eff, via_rec: f !== null && eff !== f };
    }
    return { value: calc.mt(grades.get(`${st.id}:${sub.id}:${period}`)), via_rec: false };
  };

  const rows = students.map(st => {
    const marks = {};
    let sum = 0, count = 0, neg = 0;
    for (const sub of subjects) {
      const c = cell(st, sub);
      marks[sub.id] = c;
      if (c.value !== null) { sum += c.value; count++; if (c.value < pass) neg++; }
    }
    const complete = subjects.length > 0 && count === subjects.length;
    let status = 'none', average = null;
    if (period === 'final') {
      if (complete) { average = calc.r2(sum / count); status = neg > maxNeg ? 'failed' : 'approved'; }
    } else if (count) {
      average = calc.r2(sum / count); status = neg > maxNeg ? 'failed' : 'approved';
    }
    return { student_id: st.id, full_name: st.full_name, student_number: st.student_number, gender: st.gender, marks, average, negatives: neg, evaluated_subjects: count, status };
  });

  // classificação (empates partilham o lugar: 1.º, 2.º, 2.º, 4.º)
  const ranked = rows.filter(r => r.average !== null).sort((a, b) => b.average - a.average);
  ranked.forEach((r, i) => { r.rank = i && r.average === ranked[i - 1].average ? ranked[i - 1].rank : i + 1; });
  rows.forEach(r => { if (r.rank === undefined) r.rank = null; });

  const subjectStats = subjects.map(sub => {
    const vs = rows.map(r => r.marks[sub.id].value).filter(v => v !== null);
    const ok = vs.filter(v => v >= pass).length;
    return { subject_id: sub.id, evaluated: vs.length, approved: ok, failed: vs.length - ok,
      pass_rate: vs.length ? Math.round(ok / vs.length * 1000) / 10 : null,
      average: vs.length ? calc.r2(vs.reduce((a, b) => a + b, 0) / vs.length) : null };
  });

  const tally = calc.tally(rows, r => r.status);
  const evaluated = tally.approved.mf + tally.failed.mf;
  const top = calc.best(rows, r => r.average);
  return {
    period, pass_mark: pass, max_negatives: maxNeg, subjects, rows, subject_stats: subjectStats,
    summary: { tally, evaluated, total: rows.length, pass_rate: evaluated ? Math.round(tally.approved.mf / evaluated * 1000) / 10 : null },
    best: { value: top.value, students: top.students.map(s => ({ student_id: s.student_id, full_name: s.full_name })) },
    honor_roll: ranked.filter(r => r.rank <= 3).map(r => ({ rank: r.rank, full_name: r.full_name, average: r.average }))
  };
}

/* ------------------------------ rotas ------------------------------ */
router.get('/report/mini-pauta', auth, wrap(async (req, res) => {
  const classId = Number(req.query.class_id), subjectId = Number(req.query.subject_id), period = String(req.query.period || req.query.trimester || '');
  if (!classId || !subjectId || !PERIODS.includes(period)) return res.status(400).json({ error: 'Seleccione turma, disciplina e período.' });
  const scope = await scopeOf(req.session.user);
  if (!canAccess(scope, classId, subjectId)) return res.status(403).json({ error: 'Não está autorizado a consultar esta pauta.' });
  const settings = await getSettings();
  const [cls, sub, teachers, data] = await Promise.all([
    classInfo(classId),
    pool.query('SELECT id,name FROM subjects WHERE id=$1', [subjectId]).then(r => r.rows[0]),
    pool.query('SELECT u.name FROM teacher_assignments ta JOIN users u ON u.id=ta.teacher_id WHERE ta.class_id=$1 AND ta.subject_id=$2 ORDER BY u.name', [classId, subjectId]).then(r => r.rows.map(x => x.name)),
    buildMiniPauta(classId, subjectId, period === 'final' ? 'annual' : period, settings)
  ]);
  if (!cls || !sub) return res.status(404).json({ error: 'Turma ou disciplina não encontrada.' });
  res.json({ class: cls, subject: sub, teachers, ...data });
}));

router.get('/report/general', allow('admin', 'director', 'secretary'), wrap(async (req, res) => {
  const classId = Number(req.query.class_id), period = String(req.query.period || 'final');
  if (!classId || !['1', '2', '3', 'final'].includes(period)) return res.status(400).json({ error: 'Seleccione a turma e o período.' });
  const cls = await classInfo(classId);
  if (!cls) return res.status(404).json({ error: 'Turma não encontrada.' });
  res.json({ class: cls, ...(await buildGeneral(classId, period, await getSettings())) });
}));

/** Nível de aproveitamento por turma e por disciplina + melhores alunos. */
router.get('/analytics', auth, wrap(async (req, res) => {
  const period = String(req.query.period || 'final');
  if (!['1', '2', '3', 'final'].includes(period)) return res.status(400).json({ error: 'Período inválido.' });
  const settings = await getSettings();
  const scope = await scopeOf(req.session.user);
  const classes = (await pool.query('SELECT id,name,year_level,section FROM classes ORDER BY name')).rows
    .filter(c => scope === null || scope.some(p => p.class_id === c.id));

  const byClass = [], subjAgg = new Map(), top = [];
  const totals = calc.tally([], () => 'none');
  for (const c of classes) {
    const filter = scope === null ? null : scope.filter(p => p.class_id === c.id).map(p => p.subject_id);
    const g = await buildGeneral(c.id, period, settings, filter);
    if (!g.rows.length) continue;
    const avgs = g.rows.filter(r => r.average !== null).map(r => r.average);
    byClass.push({
      class_id: c.id, name: c.name, students: g.rows.length, evaluated: g.summary.evaluated,
      approved: g.summary.tally.approved.mf, failed: g.summary.tally.failed.mf, pass_rate: g.summary.pass_rate,
      average: avgs.length ? calc.r2(avgs.reduce((a, b) => a + b, 0) / avgs.length) : null,
      best: g.best.students.length ? { names: g.best.students.map(s => s.full_name), average: g.best.value } : null
    });
    for (const k of ['approved', 'failed', 'notEvaluated', 'total']) { totals[k].mf += g.summary.tally[k].mf; totals[k].f += g.summary.tally[k].f; }
    g.subjects.forEach(sub => {
      const st = g.subject_stats.find(x => x.subject_id === sub.id);
      const a = subjAgg.get(sub.id) || { subject_id: sub.id, name: sub.name, evaluated: 0, approved: 0, sum: 0 };
      a.evaluated += st.evaluated; a.approved += st.approved; a.sum += (st.average || 0) * st.evaluated;
      subjAgg.set(sub.id, a);
    });
    g.rows.filter(r => r.average !== null).forEach(r => top.push({ full_name: r.full_name, class_name: c.name, average: r.average }));
  }
  const evaluated = totals.approved.mf + totals.failed.mf;
  res.json({
    period, pass_mark: Number(settings.pass_mark), by_class: byClass,
    by_subject: [...subjAgg.values()].map(a => ({ subject_id: a.subject_id, name: a.name, evaluated: a.evaluated,
      pass_rate: a.evaluated ? Math.round(a.approved / a.evaluated * 1000) / 10 : null, average: a.evaluated ? calc.r2(a.sum / a.evaluated) : null }))
      .sort((a, b) => (b.pass_rate ?? -1) - (a.pass_rate ?? -1)),
    top_students: top.sort((a, b) => b.average - a.average).slice(0, 5),
    overall: { tally: totals, evaluated, pass_rate: evaluated ? Math.round(totals.approved.mf / evaluated * 1000) / 10 : null }
  });
}));

module.exports = router;
