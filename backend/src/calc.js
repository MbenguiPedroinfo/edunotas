'use strict';
/**
 * Regras de cálculo das pautas (iguais ao modelo de mini-pauta da escola).
 *
 *  MT  (média trimestral)  = (MAC + NPP + NPT) / 3        -> 2 casas decimais
 *       • nota em branco conta como 0 (como no modelo: 9, —, 11 => 6.67)
 *       • sem nenhum registo => aluno "não avaliado" nesse trimestre (MT = null)
 *  MFD (média final)       = média dos 3 MT, arredondada às unidades
 *       • só existe quando os 3 trimestres têm registo (senão "pendente")
 *  REC (recurso)           = nota do exame de recurso (opcional)
 *  Situação da disciplina  = Aprovado se MFD >= nota mínima, ou REC >= nota mínima.
 */
const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
const z = v => (num(v) === null ? 0 : num(v));

function mt(g) {
  if (!g) return null;
  return r2((z(g.mac) + z(g.npp) + z(g.npt)) / 3);
}

function mfd(m1, m2, m3) {
  if ([m1, m2, m3].some(v => v === null || v === undefined)) return null;
  return Math.round(r2((Number(m1) + Number(m2) + Number(m3)) / 3));
}

/** Situação de uma disciplina no fim do ano. */
function finalStatus(mfdValue, rec, pass = 10) {
  if (mfdValue === null || mfdValue === undefined) return 'pending';
  if (mfdValue >= pass) return 'approved';
  if (rec !== null && rec !== undefined && Number(rec) >= pass) return 'approved_rec';
  return 'failed';
}
const isApproved = s => s === 'approved' || s === 'approved_rec';

/** Média final efectiva usada nas contas gerais (o recurso positivo vale a nota mínima). */
function effectiveFinal(mfdValue, rec, pass = 10) {
  if (mfdValue === null || mfdValue === undefined) return null;
  if (mfdValue < pass && rec !== null && rec !== undefined && Number(rec) >= pass) return pass;
  return mfdValue;
}

/** Contagem por género para o quadro-resumo (MF = masculino+feminino, F = feminino). */
function emptyTally() { return { approved: { mf: 0, f: 0 }, failed: { mf: 0, f: 0 }, notEvaluated: { mf: 0, f: 0 }, total: { mf: 0, f: 0 } }; }
function tally(rows, statusOf) {
  const t = emptyTally();
  for (const r of rows) {
    const s = statusOf(r); // 'approved' | 'failed' | 'none'
    const key = s === 'approved' ? 'approved' : s === 'failed' ? 'failed' : 'notEvaluated';
    const fem = /^f/i.test(r.gender || '');
    t[key].mf++; t.total.mf++;
    if (fem) { t[key].f++; t.total.f++; }
  }
  return t;
}

/** Melhor(es) aluno(s): maior valor; empates devolvem todos. */
function best(rows, valueOf) {
  let top = null, out = [];
  for (const r of rows) {
    const v = valueOf(r);
    if (v === null || v === undefined) continue;
    if (top === null || v > top) { top = v; out = [r]; } else if (v === top) out.push(r);
  }
  return { value: top, students: out };
}

module.exports = { r2, num, mt, mfd, finalStatus, isApproved, effectiveFinal, tally, best };
