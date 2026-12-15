import test from 'node:test';
import assert from 'node:assert/strict';
import {
  videoFile, clipLink, clipSize, fitClipCover, checkClipDuration, clipSource, releaseClip, prepareClip,
} from '../assets/js/shared/achievement-video.js';

test('animation : reconnaissance par type ou extension, durée finie et bornée', () => {
  assert.ok(videoFile({ name:'vie.MP4' }));
  assert.ok(videoFile({ type:'video/webm' }));
  assert.ok(!videoFile({ type:'image/webp', name:'portrait.webp' }));
  for (const duration of [4, 9.99, 10, 10.02]) assert.doesNotThrow(() => checkClipDuration(duration));
  for (const duration of [NaN, Infinity, -1, 0, 10.3, 300]) assert.throws(() => checkClipDuration(duration));
});

test('la compression respecte les deux orientations, sans étirement ni suréchantillonnage', () => {
  assert.deepEqual(clipSize(1920,1080,960),[960,540]);
  assert.deepEqual(clipSize(1080,1920,960),[540,960]);
  assert.deepEqual(clipSize(700,300,960),[700,300]);
  assert.deepEqual(clipSize(263,351,960),[264,352]);
});

test('lien direct sûr : conserve les paramètres, résout le lien GitHub et refuse les sources arbitraires', () => {
  assert.equal(clipLink(' https://example.org/a.webm?v=2 '),'https://example.org/a.webm?v=2');
  assert.equal(clipLink('https://github.com/jdr/media/blob/main/mon film.mp4?raw=true'),
    'https://raw.githubusercontent.com/jdr/media/main/mon%20film.mp4');
  for (const raw of ['http://example.org/a','data:text/html;base64,QQ==','https://a:b@example.org','javascript:alert(0)','blob:invalid',null]) {
    assert.equal(clipLink(raw),'');
    assert.equal(clipSource(raw),'');
  }
  assert.equal(clipSource('data:video/mp4;base64,???'),'');
  assert.equal(clipSource('data:video/mp4;base64,' + 'A'.repeat(960000)),'');
});

test('un lecteur local libère ses ressources et détruit son URL quand il quitte l’écran', async () => {
  const src = clipSource('data:video/mp4;base64,SGVsbG8=');
  assert.match(src,/^blob:/);
  const local = await fetch(src);
  assert.equal(local.headers.get('content-type'),'video/mp4');
  assert.equal(await local.text(),'Hello');
  const log = [];
  releaseClip({ getAttribute: () => src, pause: () => log.push('pause'),
    removeAttribute: key => log.push(key), load: () => log.push('load') });
  assert.deepEqual(log,['pause','src','load']);
  await assert.rejects(() => fetch(src));
});

test('la couverture d’origine est intacte si possible, sinon seule sa copie est allégée', async () => {
  const video = 'v'.repeat(780000);
  const image = 'data:image/jpeg;base64,' + 'x'.repeat(500000);
  assert.equal(await fitClipCover(image, 'https://exemple.org/video.mp4', assert.fail), image);
  const calls = [];
  const cover = await fitClipCover(image, video, (src, { maxW }) => {
    assert.equal(src, image);
    calls.push(maxW);
    return maxW > 820 ? image : 'couverture optimisée';
  });
  assert.equal(cover, 'couverture optimisée');
  assert.deepEqual(calls, [1080,820]);
  await assert.rejects(fitClipCover(image,video,()=>image), /Image trop lourde/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(fitClipCover(image, video, assert.fail, controller.signal), { name:'AbortError' });
});

test('refuse avant le décodage un fichier trop lourd ou une adresse non prise en charge', async () => {
  await assert.rejects(prepareClip({size:49*1024*1024},{}),/48 Mo/);
  await assert.rejects(prepareClip('file:///film.mp4',{}),/HTTPS/);
});
