import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isCharacterGrantedToUid } from '../assets/js/features/vtt/vtt-token-control.js';

// Le module principal dépend du navigateur et du SDK Firebase. Tester le
// véritable éditeur avec seulement les événements et les écritures simulés.
const src = readFileSync(new URL('../assets/js/features/vtt/vtt-mini-fiche.js', import.meta.url), 'utf8');
function open(uid = 'lea') {
  const c = {id:'a', uid:'lea', controlDelegates:['sam'], exp:1240, niveau:5};
  const VS = {characters:{a:c}, tokens:{}, miniCharId:'a'};
  const saved = [], messages = [];
  const ctx = {
    VS, STATE:{isAdmin:uid === 'mj',user:{uid}}, isCharacterGrantedToUid, prepareLevelGain:()=>()=>{},
    updateInCol(col,id,patch) { saved.push([col,id,{...patch}]); },
    showNotif(msg,type) { messages.push(type); },
    document:{createElement() {
      const events = {};
      return {
        dataset:{}, isConnected:true, focus(){}, select(){}, setAttribute(){},
        addEventListener(event,fn) { events[event] = fn; },
        press(key) { events.keydown({key,stopPropagation(){},preventDefault(){}}); },
        blur() { events.blur(); },
        replaceWith() { this.isConnected = false; },
      };
    }},
  };
  const editor = runInNewContext(
    src.slice(src.indexOf('function _msCharacterGrantedToUid'),src.indexOf('function _msAvailableCharacters')) +
    src.slice(src.indexOf('async function _saveMiniProgress'),src.indexOf('function _vttMsAddXp')) +
    '\n_vttMsEditProgress', ctx);
  const edit = field => editor({dataset:{field},replaceWith(){},focus(){}});
  return {c,VS,saved,messages,edit};
}

test('Mini-fiche : un clic sur le niveau corrige seulement ce champ, pour le MJ, le propriétaire et le délégué', () => {
  for (const user of ['mj','lea','sam']) {
    const {saved,edit} = open(user);
    const input = edit('niveau');
    input.value = '8';
    assert.deepEqual(saved,[]);
    input.press('Enter');
    input.blur();
    assert.deepEqual(saved,[['characters','a',{niveau:8}]]);
  }
  assert.equal(open('autre').edit('exp'),undefined);
  assert.equal(open('autre').edit('niveau'),undefined);
});

test('Mini-fiche : la sortie valide les espaces des milliers, Échap et une saisie hors limites n’écrivent rien', () => {
  const {saved,edit} = open();
  for (const [field,value] of [['niveau','0'],['niveau','21'],['exp','-5'],['exp','1e3'],['exp',''],['exp','1240']]) {
    const input = edit(field);
    input.value = value;
    input.blur();
  }
  const cancel = edit('exp');
  cancel.value = '300';
  cancel.press('Escape');
  assert.deepEqual(saved,[]);
  const xp = edit('exp');
  xp.value = '12 300';
  xp.blur();
  assert.deepEqual(saved,[['characters','a',{exp:12300}]]);
});

test('Mini-fiche : la fin de saisie respecte une correction distante, une révocation ou un changement de personnage', () => {
  for (const change of ['remote','revoke','switch']) {
    const {c,VS,edit,saved,messages} = open('sam');
    const xp = edit('exp');
    xp.value = '500';
    if (change === 'remote') c.exp = 2000;
    if (change === 'revoke') c.controlDelegates = [];
    if (change === 'switch') VS.miniCharId = 'b';
    xp.blur();
    assert.deepEqual(saved,[]);
    if (change === 'remote') assert.deepEqual(messages,['warning']);
  }
});
