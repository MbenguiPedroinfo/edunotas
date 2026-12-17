const assert = require('assert');
const c = require('../src/calc');
// Valores retirados da mini-pauta modelo (imagem enviada)
assert.strictEqual(c.mt({ mac: 7, npp: 9, npt: 8 }), 8);              // Aida 1.º trim.
assert.strictEqual(c.mt({ mac: 8.25, npp: 5, npt: 5 }), 6.08);        // Aida 2.º trim.
assert.strictEqual(c.mt({ mac: 14, npp: 11, npt: 14 }), 13);          // Alfredo
assert.strictEqual(c.mt({ mac: 9, npp: null, npt: 11 }), 6.67);       // Isabel: branco = 0
assert.strictEqual(c.mt({ mac: 10.25, npp: 10, npt: 10 }), 10.08);    // Albertina
assert.strictEqual(c.mt(null), null);
assert.strictEqual(c.mfd(8, 6.08, 0), 5);                              // Aida MFD = 5
assert.strictEqual(c.mfd(8, 10.08, 0), 6);                             // Albertina MFD = 6
assert.strictEqual(c.mfd(8, 10, null), null);                          // pendente
assert.strictEqual(c.mfd(9.5, 9.5, 9.5), 10);                          // arredonda meio para cima
assert.strictEqual(c.finalStatus(9, 12), 'approved_rec');
assert.strictEqual(c.finalStatus(9, 8), 'failed');
assert.strictEqual(c.finalStatus(null, null), 'pending');
const t = c.tally([{ gender: 'F' }, { gender: 'M' }, { gender: 'Feminino' }], () => 'approved');
assert.deepStrictEqual(t.approved, { mf: 3, f: 2 });
const b = c.best([{ n: 'a', v: 10 }, { n: 'b', v: 14 }, { n: 'c', v: 14 }], r => r.v);
assert.strictEqual(b.students.length, 2);
console.log('calc.js: todos os testes passaram ✔');
