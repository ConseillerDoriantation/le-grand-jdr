import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reactiveHits, shieldLoss, shieldRecovery } from '../assets/js/features/vtt/vtt-action-effects.js';

const read = url => readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
const vtt = read(new URL('../assets/js/features/vtt/vtt.js', import.meta.url));
const vttChat = read(new URL('../assets/js/features/vtt/vtt-chat.js', import.meta.url));

test('les logs de combat sont estampillés du round courant', () => {
  // Point central : tout log publié porte le round de combat du moment (0 hors combat).
  assert.match(vttChat, /const _logRound = VS\.session\?\.combat\?\.round \?\? 0;/);
  assert.match(vttChat, /round: _logRound,/);
});

test('bouclier réactif : annulable sur TOUT coup du round courant, pas seulement le dernier', () => {
  const m = {type:'attack', defenderTokenId:'t', dmgTotal:12, round:4};
  const hits = [{...m,id:'a'},{...m,id:'b'},{...m,id:'passé',round:3},{...m,id:'autre',defenderTokenId:'u'}];
  assert.deepEqual([...reactiveHits(hits,{active:true,round:4})],['a','b','autre']);
  const free = hits.map(x=>({...x,round:0}));
  assert.deepEqual([...reactiveHits(free,{active:false})],['passé','autre']);
  assert.deepEqual([...reactiveHits(hits.map(x=>({...x,round:undefined})),{})],['passé','autre']);
  assert.match(vttChat,/const eligible = reactiveHits\(messages,VS.session\?\.combat\)/);
  assert.match(vttChat,/const offer = shields.get\(m.id\)/);
});

test('bouclier réactif : reste déclenchable par le contrôleur du token (joueur), pas que le MJ', () => {
  assert.match(vttChat, /STATE\.isAdmin \|\| _canControlToken\(dtok\)/);
  assert.match(vtt, /if \(!STATE\.isAdmin && !_canControlToken\(dtok\)\)/);
});

test('garde-fou autoritaire : un coup d’un round précédent ne peut pas être annulé', () => {
  const m = {id:'m',type:'attack',defenderTokenId:'t',dmgTotal:12,round:4,hitEpoch:11};
  const combat = {active:true,round:4,turnEpoch:11};
  assert.equal(reactiveHits([m],combat).size,1);
  for (const change of [{round:3},{hitEpoch:9},{actionUndone:true},{simulated:true},{_optimistic:true},
    {shieldCancelled:true},{dmgApplied:0},{isHeal:true}]) {
    assert.equal(reactiveHits([{...m,...change}],combat).size,0);
  }
  assert.match(vtt,/!reactiveHits\(\[message\],VS.session\?\.combat\).has\(logId\)/);
});

test('un changement de round rafraîchit le chat (boutons périmés retirés)', () => {
  assert.match(vtt, /if \(previousRound !== \(VS\.session\?\.combat\?\.round \?\? 0\)\) _rebuildChatLog\(\);/);
  assert.match(vtt, /_rebuildChatLog,?\n\} from '\.\/vtt-chat\.js';/);
});

test('bouclier réactif : déclenchement = réaction consommée (pastille ⚡), non bloquant', () => {
  const handler = vtt.slice(vtt.indexOf('async function _vttShieldCancelAttack'), vtt.indexOf('const _undoInFlight'));
  assert.match(handler,/VS.session\?\.combat\?\.active && \(!current.reactionThisTurn \|\| cooldowns\)/);
  assert.match(handler,/reactionThisTurn:true/);
  assert.match(handler,/runTransaction\(db/);
  assert.match(handler,/tx.update\(pawn, _stampTurn\(current, flags\)\)/);
  assert.match(handler,/tx.update\(sheet,/);
  assert.match(handler,/tx.update\(log,/);
  assert.doesNotMatch(handler,/updateDoc\(/);
});

test('bouclier : seule la perte effective peut être rendue ; plafonner avant le coût PV', () => {
  const hit = {type:'attack',defenderTokenId:'a',dmgTotal:13,dmgApplied:2,newHp:0};
  assert.deepEqual(shieldRecovery(hit,0,24),{hp:2,restored:2});
  assert.deepEqual(shieldRecovery(hit,23,24,3),{hp:21,restored:1});
  assert.deepEqual(shieldRecovery(hit,24,24),{hp:24,restored:0});
  assert.equal(shieldLoss({...hit,dmgApplied:0}),0);
  assert.equal(shieldLoss({...hit,dmgApplied:null,undo:{tokens:{a:{hp:3}}}}),3);
  assert.equal(shieldLoss({...hit,dmgApplied:null}),13);
});
