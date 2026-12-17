'use strict';
const { pool } = require('./db');

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Exige sessão iniciada (e bloqueia tudo enquanto a palavra-passe provisória não for trocada). */
const auth = (req, res, next) => {
  const u = req.session.user;
  if (!u) return res.status(401).json({ error: 'Faça login para continuar.' });
  if (u.must_change) return res.status(403).json({ error: 'Defina uma nova palavra-passe para continuar.', code: 'must_change' });
  next();
};

/** Exige um dos perfis indicados. Perfis: admin, director, secretary, teacher. */
const allow = (...roles) => (req, res, next) => {
  const u = req.session.user;
  if (!u) return res.status(401).json({ error: 'Faça login para continuar.' });
  if (u.must_change) return res.status(403).json({ error: 'Defina uma nova palavra-passe para continuar.', code: 'must_change' });
  if (!roles.includes(u.role)) return res.status(403).json({ error: 'Não tem privilégios para esta operação.' });
  next();
};

async function getSettings() {
  return (await pool.query('SELECT * FROM school_settings WHERE id=1')).rows[0];
}

/** Professor: pares (turma, disciplina) que lhe foram atribuídos. Outros perfis: null (sem restrição). */
async function scopeOf(user) {
  if (user.role !== 'teacher') return null;
  return (await pool.query('SELECT class_id,subject_id FROM teacher_assignments WHERE teacher_id=$1', [user.id])).rows;
}
const canAccess = (scope, classId, subjectId) =>
  scope === null || scope.some(p => p.class_id === Number(classId) && p.subject_id === Number(subjectId));

module.exports = { wrap, auth, allow, getSettings, scopeOf, canAccess };
