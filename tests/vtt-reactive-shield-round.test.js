import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = url => readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
const vtt = read(new URL('../assets/js/features/vtt/vtt.js', import.meta.url));
const vttChat = read(new URL('../assets/js/features/vtt/vtt-chat.js', import.meta.url));

test('les logs de combat sont estampillés du round courant', () => {
  // Point central : tout log publié porte le round de combat du moment (0 hors combat).
  assert.match(vttChat, /const _logRound = VS\.session\?\.combat\?\.round \?\? 0;/);
  assert.match(vttChat, /round: _logRound,/);
});

test('bouclier réactif : annulable sur TOUT coup du round courant, pas seulement le dernier', () => {
  // Le repli « dernier coup » reste pour hors combat / anciens logs sans round.
  assert.match(vttChat, /const _combatRound = VS\.session\?\.combat\?\.round \?\? 0;/);
  assert.match(vttChat, /_shieldEligibleLog = \(m\) =>/);
  assert.match(vttChat, /m\.round === _combatRound/);
  assert.match(vttChat, /: _lastHitLogId\[m\.defenderTokenId\] === m\.id;/);
  // La condition d'affichage du bouton utilise bien l'éligibilité par round.
  assert.match(vttChat, /&& _shieldEligibleLog\(m\)\)/);
});

test('bouclier réactif : reste déclenchable par le contrôleur du token (joueur), pas que le MJ', () => {
  assert.match(vttChat, /STATE\.isAdmin \|\| _canControlToken\(dtok\)/);
  assert.match(vtt, /if \(!STATE\.isAdmin && !_canControlToken\(dtok\)\)/);
});

test('garde-fou autoritaire : un coup d’un round précédent ne peut pas être annulé', () => {
  // Même si un bouton périmé restait affiché, l'annulation est refusée hors round courant.
  assert.match(vtt, /if \(_round > 0 && Number\.isFinite\(m\.round\) && m\.round !== _round\)/);
});

test('un changement de round rafraîchit le chat (boutons périmés retirés)', () => {
  assert.match(vtt, /if \(previousRound !== \(VS\.session\?\.combat\?\.round \?\? 0\)\) _rebuildChatLog\(\);/);
  assert.match(vtt, /_rebuildChatLog,?\n\} from '\.\/vtt-chat\.js';/);
});

test('bouclier réactif : déclenchement = réaction consommée (pastille ⚡), non bloquant', () => {
  // La réaction du porteur est marquée comme utilisée ce round (cohérent avec
  // _markActionUsed), seulement en combat actif et une seule fois.
  assert.match(vtt, /if \(VS\.session\?\.combat\?\.active && !dtok\.reactionThisTurn\) \{/);
  assert.match(vtt, /const rp = _stampTurn\(dtok, \{ reactionThisTurn: true \}\);/);
  assert.match(vtt, /updateDoc\(_tokRef\(dtok\.id\), rp\)\.catch\(\(\) => \{\}\);/);
});
