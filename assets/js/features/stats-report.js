// Un seul instantané pour le texte, la carte PNG et le tableur. Les exports
// ne s'appuient ni sur le DOM ni sur une nouvelle requête à la campagne.
import { plural } from '../shared/html.js';

const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const fmt = value => value == null || !Number.isFinite(value) ? '—' : decimal.format(value);
const mvpLabel = mvp => mvp.chosen ? 'MVP du MJ' : 'MVP d’impact';
const mvpName = mvp => mvp.chosen ? mvp.name : `${mvp.name} · ${fmt(mvp.score)} pts`;
const familyTotal = (rows, key) => rows.reduce((sum, row) => sum + row.families[key].rolls, 0);

// CSV français, cellules textuelles protégées y compris en présence d'espaces,
// de séparateurs, de guillemets ou d'une formule saisie comme nom de personnage.
function csvCell(value) {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value).replace('.', ',') : '';
  const text = String(value).replace(/[\r\n\t]/g, ' ');
  return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
}

export function reportCsv({ rows, scopeLabel, mvp }) {
  const columns = ['Périmètre', 'Personnage', 'Jets au d20', 'Attaques', 'Autres sorts (d20)', 'Compétences et caractéristiques',
    'Sauvegardes', 'Sauvegardes réussies', 'Dés naturels connus', 'Moyenne naturelle', 'Résultats connus', 'Moyenne finale',
    'Critiques', 'Échecs critiques', 'Touches', 'Dégâts infligés', 'K.O. infligés', 'Dégâts subis', 'Chutes à 0 PV',
    'Soins effectifs', 'Sorts lancés', 'PM dépensés', 'Attaques évitées',
    'Plus gros coup', 'Impact', 'Score provisoire', 'MVP'];
  const records = rows.map(({ id, name, actionAverages:a, combat:c, families:f, impact, impactEligible }) => [
    scopeLabel, name, a.rolls, f.attacks.rolls, f.spells.rolls, f.skills.rolls, f.saves.rolls, f.saves.passed,
    a.trackedRolls, a.naturalAvg, a.resultTrackedRolls, a.resultAvg, a.crits, a.fumbles, c.hits,
    c.dmgDealt, c.kosDealt, c.dmgTaken, c.kosTaken, c.heal, c.spellsCast, c.pmSpent, c.attacksAvoided,
    c.biggestHit || null, impact, impact == null ? null : impactEligible ? 'Non' : 'Oui',
    mvp?.ids?.includes(id) ? (mvp.chosen ? 'Choix du MJ' : 'Automatique') : null,
  ]);
  return '\uFEFF' + [columns, ...records].map(row => row.map(csvCell).join(';')).join('\r\n');
}

export function reportText({ scopeLabel, aggregate, mvp, awards, rows }) {
  const { combat:c, actionAverages:a, hitRate } = aggregate;
  const lines = [
    `Statistiques — ${scopeLabel}`,
    `${plural(c.attacks, 'attaque')}${hitRate == null ? '' : ` · ${fmt(hitRate)} % de touche`} · ${fmt(c.dmgDealt)} dégâts · ${c.kosDealt} K.O. · ${fmt(c.heal)} PV soignés · ${plural(c.spellsCast, 'sort')}`,
    `${plural(a.rolls, 'jet')} au d20 : ${familyTotal(rows, 'attacks')} en attaque · ${familyTotal(rows, 'spells')} autres sorts · ${familyTotal(rows, 'skills')} en compétence ou caractéristique · ${a.saveRolls || 0} en sauvegarde`,
  ];
  if (a.trackedRolls) lines.push(`Dé naturel : ${fmt(a.naturalAvg)} de moyenne sur ${plural(a.trackedRolls, 'jet')}`);
  if (a.resultTrackedRolls) lines.push(`Résultat final : ${fmt(a.resultAvg)} de moyenne sur ${plural(a.resultTrackedRolls, 'jet')}`);
  if (mvp) lines.push('', `${mvpLabel(mvp)} : ${mvpName(mvp)}`);
  if (awards.length) lines.push('', 'Distinctions', ...awards.map(item => '• ' + item));
  lines.push('', 'Par personnage');
  for (const { name, combat, actionAverages, impact, impactEligible } of rows) {
    const details = [plural(actionAverages.rolls, 'jet')];
    if (combat.attacks) details.push(`${combat.hits}/${combat.attacks} en attaque`);
    if (combat.dmgDealt) details.push(`${fmt(combat.dmgDealt)} dégâts`);
    if (combat.heal) details.push(`${fmt(combat.heal)} PV soignés`);
    if (combat.spellsCast) details.push(plural(combat.spellsCast, 'sort'));
    if (impact != null) details.push(`${fmt(impact)} pts d’impact${impactEligible ? '' : ' (provisoire)'}`);
    if (actionAverages.saveRolls) details.push(`${actionAverages.passed}/${actionAverages.saveRolls} en sauvegarde`);
    lines.push(`• ${name} : ${details.join(' · ')}`);
  }
  return lines.join('\n');
}

// L'image partageable reste autonome : aucune photo externe sur le canvas.
export function reportPng({ aggregate, awards, scopeLabel, mvp, groups, rows }) {
  const canvas = document.createElement('canvas');
  const { combat:c, actionAverages:a, hitRate } = aggregate;
  const W = 1200, H = 642 + (mvp ? 80 : 0) + (groups.length ? 40 + 46 * groups.length : 0);
  canvas.width = W * 2;
  canvas.height = H * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const ink = '#f0f4f8', muted = '#a1b3c5', accent = '#62dbc4', rule = '#304252';
  const line = y => { ctx.fillStyle = rule; ctx.fillRect(56, y, W - 112, 2); };
  function text(value, x, y, width, size = 22, color = ink, bold = false) {
    ctx.fillStyle = color;
    ctx.font = `${bold ? '700' : '500'} ${size}px Inter, Arial, sans-serif`;
    let str = String(value).replace(/\s+/g, ' ');
    if (ctx.measureText(str).width > width) {
      // Même les pseudos sans espace restent dans la colonne prévue.
      const chars = Array.from(str.slice(0, 180));
      do { chars.pop(); str = chars.join('') + '…'; } while (chars.length && ctx.measureText(str).width > width);
    }
    ctx.fillText(str, x, y);
  }
  ctx.fillStyle = '#0c1622';
  ctx.fillRect(0, 0, W, H);
  text('GRIMORIUM    /    STATISTIQUES', 56, 64, 680, 19, accent, true);
  text(new Date().toLocaleDateString('fr-FR', { dateStyle:'long' }), 870, 64, 280, 20, muted);
  text(scopeLabel[0].toLocaleUpperCase('fr-FR') + scopeLabel.slice(1), 56, 127, 1088, 39, ink, true);
  line(165);
  const metrics = [
    ['Dégâts infligés', c.dmgDealt], ['K.O. infligés', c.kosDealt], ['Soins effectifs', c.heal],
    ['Sorts lancés', c.spellsCast], ['Jets au d20', a.rolls],
  ];
  metrics.forEach(([label, value], i) => {
    text(fmt(value), 56 + i * 220, 241, 210, 45, ink, true);
    text(label, 56 + i * 220, 281, 210, 21, muted);
  });
  line(320);
  let y = 373;
  if (mvp) {
    text(mvpLabel(mvp), 56, y, 206, 22, '#ebc37d', true);
    text(mvpName(mvp), 276, y, 865, 25, ink, true);
    line(y + 28);
    y += 80;
  }
  text('Les jets', 56, y, 390, 25, accent, true);
  const figures = [
    ['Attaques réussies', hitRate == null ? '—' : `${c.hits}/${c.attacks} · ${fmt(hitRate)} %`],
    ['Compétences & carac.', fmt(familyTotal(rows, 'skills'))],
    ['Sauvegardes réussies', a.saveRolls ? `${a.passed}/${a.saveRolls}` : '—'],
    ['Moyenne naturelle', fmt(a.naturalAvg)],
    ['Moyenne finale', fmt(a.resultAvg)],
  ];
  figures.forEach(([label, value], i) => {
    text(label, 56, y + 44 + 36 * i, 260, 20, muted);
    text(value, 322, y + 44 + 36 * i, 204, 21, ink, true);
  });
  const featured = awards.length ? awards : rows.map(row => `${row.name} · ${plural(row.actionAverages.rolls, 'jet')}`);
  text(awards.length ? 'Distinctions' : 'Personnages', 540, y, 600, 25, accent, true);
  featured.slice(0, 5).forEach((item, i) => text(item, 540, y + 44 + i * 36, 600, 20));
  y += 222;
  if (groups.length) {
    line(y);
    y += 41;
    for (const group of groups) {
      text(group.label, 56, y, 350, 21, accent, true);
      text(`${plural(group.count, 'séance')}   /   ${fmt(group.combat.dmgDealt)} dégâts   /   ${fmt(group.combat.heal)} PV soignés   /   ${plural(group.actionAverages.rolls, 'jet')}`, 430, y, 715, 20);
      y += 46;
    }
  }
  text(`${plural(rows.length, 'personnage')}    ·    ${a.trackedRolls}/${a.rolls} dés naturels connus    ·    ${a.resultTrackedRolls}/${a.rolls} résultats connus`, 56, H - 29, W - 112, 18, muted);
  // Le bilan ne contient que du texte et des aplats. Générer son URL ici
  // conserve le geste utilisateur, sans attendre la file d'inactivité de toBlob.
  const png = canvas.toDataURL('image/png');
  if (png === 'data:,') throw new Error('Image vide');
  return png;
}

export function downloadReport(data, extension) {
  const link = document.createElement('a');
  const objectUrl = data instanceof Blob;
  link.href = objectUrl ? URL.createObjectURL(data) : data;
  link.download = `grimorium-stats-${Date.now()}.${extension}`;
  link.click();
  if (objectUrl) setTimeout(() => URL.revokeObjectURL(link.href), 1500);
}
