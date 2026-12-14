import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sheetBreakdown } from '../assets/js/features/characters/breakdown.js';
import { LEGACY_CHARACTER_RULES, setCharacterRulesForTests } from '../assets/js/shared/character-rules.js';
import { calcCA, calcDeckMax, calcPVMax, calcPMMax, calcVitesse, getMod } from '../assets/js/shared/char-stats.js';

const c = {
  niveau:5, pvBase:35, pmBase:16,
  stats:{ force:14, constitution:12, sagesse:16, intelligence:14, dexterite:16, charisme:12 },
  equipement:{ Torse:{ nom:'Robe', ca:2, pmMaxBonus:2, upgrades:{ effectBonus:1 } } },
};
afterEach(() => setCharacterRulesForTests(null));

test('le détail des jauges reprend la progression et les améliorations de cette aventure', () => {
  const life = sheetBreakdown(c,'pv'), mana = sheetBreakdown(c,'pm');
  assert.equal(life.result,String(calcPVMax(c)));
  assert.equal(life.baseValue,35);
  assert.deepEqual(life.rows,[{ label:'CON +1 × 5 niveaux', value:'+5' }]);
  assert.equal(mana.result,String(calcPMMax(c)));
  assert.deepEqual(mana.rows,[{ label:'Robe',value:'+3' }]);
});

test('la vitesse fixe et le meilleur modificateur du deck ne sont pas ceux des anciennes règles', () => {
  assert.deepEqual(sheetBreakdown(c,'speed').rows,[{ label:'Vitesse de base',value:'6 m' }]);
  assert.equal(sheetBreakdown(c,'deck').result,'0 / ' + calcDeckMax(c));
  assert.match(sheetBreakdown(c,'deck').rows[1].label,/Sagesse/);
  setCharacterRulesForTests(LEGACY_CHARACTER_RULES);
  assert.equal(sheetBreakdown(c,'pv').rows[0].value,'+4');
  assert.equal(sheetBreakdown(c,'pm').rows[0].value,'+12');
  assert.equal(sheetBreakdown(c,'speed').result,calcVitesse(c)+' m');
  assert.equal(sheetBreakdown(c,'speed').rows[1].label,'Force');
});

test('une formule personnalisée ne montre que ses propres termes', () => {
  setCharacterRulesForTests({ formulas:{ speed:'5 + sagMod * 2', pv:'8 + level' } });
  assert.equal(sheetBreakdown(c,'speed').result,'11 m');
  assert.deepEqual(sheetBreakdown(c,'speed').rows,[{ label:'Mod. SAG',value:3 }]);
  assert.equal(sheetBreakdown(c,'pv').baseField,'');
});

test('le calcul de CA lit la pièce possédée même quand son instantané est ancien', () => {
  const changed = { ...c, inventaire:[{ nom:'Robe',ca:4 }] };
  const { rows, result } = sheetBreakdown(changed,'ca');
  assert.equal(result,String(calcCA(changed)));
  assert.equal(rows.find(r => r.label === 'Robe').value,'+4');
});

test('un score rend compte des points de niveau, bonus et malus réels', () => {
  const char = { ...c, statsBonus:{ force:1 }, statsLevelUps:{ force:2 }, equipement:{
    Tête:{ nom:'Couronne',statBonuses:{ fo:2 } }, Dos:{ nom:'Cape',statBonuses:{ fo:-1 } },
  } };
  const { rows, result } = sheetBreakdown(char,'force');
  assert.deepEqual(rows.map(r => r.value),[12,'+2','+2','-1',15]);
  assert.equal(Number(result),getMod(char,'force'));
});
