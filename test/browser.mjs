// Gerçek tarayıcılarla uçtan uca oyun: node test/browser.mjs  (sunucu 3111'de açılır)
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const PORT = 3111, URL = `http://localhost:${PORT}`, SHOTS = process.env.SHOTS;
const NAMES = ['Zeynep', 'Mehmet Ali', 'Işık', 'Çağrı', 'Elif', 'Burak', 'Gülşah'];
const server = spawn('node', ['dist/src/server.js'], { env: { ...process.env, PORT }, stdio: 'inherit' });
await new Promise((r) => setTimeout(r, 1200));
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const errors = [];
const watch = (p, n) => {
  p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && errors.push(`${n}: ${m.text()}`));
  p.on('dialog', (d) => d.accept());
};
const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(1300); await p.screenshot({ path: `${SHOTS}/${n}.png` }); } };
const phase = (p, x) => p.waitForFunction((x) => document.body.dataset.phase === x, x, { timeout: 30000 });

try {
  const pages = [];
  let code;
  for (const n of NAMES) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const p = await ctx.newPage();
    watch(p, n);
    await p.goto(code ? `${URL}/o/${code}` : URL);
    if (!code) await shot(p, '01-ana');
    if (pages.length === 1) await shot(p, '02-davet');
    await p.fill('#ad', n);
    await p.click(code ? '[data-do=join]' : '[data-do=create]');
    await phase(p, 'lobby');
    if (!code) {
      // Kuran kişi önce kuralları belirler
      const step = (k, dir) => p.click(`[data-do=step][data-id=${k}][aria-label*=${dir}]`);
      await p.getByText('Oyunu kur').waitFor();
      await shot(p, '03a-kur');
      await step('soytari', 'artır');
      await p.getByText('en az 5 kişi').or(p.getByText('en az 4 kişi')).waitFor();
      await step('vampires', 'artır'); await step('vampires', 'artır');
      await p.getByText('5 kişi', { exact: true }).waitFor();
      await p.click('[data-do=pace][data-v="0"]');
      await p.locator('[data-do=pace][data-v="0"][aria-pressed=true]').waitFor();
      await p.click('[data-v=openVotes]');
      await p.locator('[data-v=openVotes][aria-checked=false]').waitFor();
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/03a-kur-tam.png`, fullPage: true });
      await p.click('[data-do=setupDone]');
    }
    code ??= (await p.textContent('.buyuk-kod')).trim();
    pages.push(p);
  }
  const [host] = pages;
  const table = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  watch(table, 'masa');
  await table.goto(`${URL}/masa/${code}`);
  await phase(table, 'lobby');
  await shot(table, '10-masa-lobi');
  await shot(host, '03-lobi');
  await pages[2].getByText('2 vampir, 1 doktor, 1 gözcü, 1 soytarı, 2 köylü').waitFor();
  if (SHOTS) await host.screenshot({ path: `${SHOTS}/03b-lobi-tam.png`, fullPage: true });
  await host.click('[data-do=start]');
  await phase(host, 'reveal');
  await shot(host, '04-rol');

  const roles = {};
  for (const [i, p] of pages.entries()) {
    await phase(p, 'reveal');
    assert.equal(await p.isDisabled('[data-do=ready]'), true, 'karta bakmadan geçilmez');
    const box = await p.locator('.kart').boundingBox();
    await p.mouse.move(box.x + 50, box.y + 50);
    await p.mouse.down();
    roles[i] = await p.textContent('#card .rol');
    assert.ok(await p.isVisible('#card'));
    if (roles[i] === 'Vampir') await shot(p, '05-kart');
    await p.mouse.up();
    assert.ok(!(await p.isVisible('#card')));
    await p.click('[data-do=ready]');
  }
  console.log(roles);
  const by = (r) => Object.keys(roles).filter((i) => roles[i] === r).map(Number);
  const vamps = by('Vampir'), villager = by('Köylü')[0], seer = by('Gözcü')[0], doc = by('Doktor')[0];
  assert.equal(vamps.length, 2);
  const tap = (i, target) => pages[i].locator('button.ev', { hasText: NAMES[target] }).click();

  await phase(host, 'day');
  await host.getByText('Vampirler henüz uyanmadı').waitFor();
  await shot(host, '05b-ilk-tartisma');
  await host.click('[data-do=next]');
  await phase(host, 'night');
  // Ekran yenilense de oyuncu yerine döner
  await pages[villager].reload();
  await phase(pages[villager], 'night');

  await tap(vamps[0], villager);
  await pages[vamps[1]].getByText('ortağın seçti').waitFor();
  await shot(pages[vamps[1]], '06-gece-vampir');
  await shot(pages[villager], '06-gece-koylu');
  await shot(table, '11-masa-gece');
  for (const i of pages.keys()) {
    const t = vamps.includes(i) ? villager : i === seer ? vamps[0] : i === doc ? doc : vamps[1];
    await tap(i, t);
    await pages[i].locator('[data-do=confirm]:not([disabled])').click();
    if (i === seer) { await pages[i].locator('.dock').getByText('VAMPİR').waitFor(); await shot(pages[i], '07-gozcu'); }
  }
  await phase(host, 'dawn');
  await shot(host, '08-safak');
  await shot(table, '12-masa-safak');
  await shot(pages[villager], '08-olu');
  await host.click('[data-do=next]');
  await phase(host, 'day');
  await shot(host, '09-gunduz');
  await host.click('[data-do=extend]');
  await host.click('[data-do=next]');
  await phase(host, 'vote');
  const alive = [...pages.keys()].filter((i) => i !== villager);
  // İlk tur 3-3 eşit, sonra yalnızca iki aday arasında ikinci oylama
  for (const i of alive) {
    const [a, b] = [vamps[0], seer];
    const others = alive.filter((x) => x !== a && x !== b);
    await tap(i, i === a ? b : i === b ? a : others.indexOf(i) % 2 ? a : b);
    await pages[i].locator('[data-do=confirm]:not([disabled])').click();
  }
  if (await pages[alive[0]].locator('h2', { hasText: 'İkinci oylama' }).waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    console.log('ikinci oylama denendi');
    assert.equal(await pages[doc].locator('button.ev').count(), 2);
    await shot(table, '13a-masa-ikinci');
  } else throw new Error('ikinci oylama açılmadı');
  for (const i of alive) {
    await tap(i, i === vamps[0] ? seer : vamps[0]);
    if (i === alive[1]) await shot(pages[i], '09-oy');
    await pages[i].locator('[data-do=confirm]:not([disabled])').click();
  }
  await phase(host, 'verdict');
  await shot(host, '09-karar');
  await shot(table, '13-masa-karar');
  const boss = pages.find((_, i) => i === 0);
  await boss.click('[data-do=next]');
  await phase(host, 'night');
  if (!roles[villager]) throw new Error('rol yok');
  await pages[vamps[1]].evaluate(() => { document.querySelector('.chip').focus(); });
  // Son vampir köyden ayrılır → köy kazanır
  await pages[vamps[1]].evaluate(() => actions.leave());
  const rest = pages.find((_, i) => i !== vamps[1]);
  await phase(rest, 'over');
  await shot(rest, '14-son');
  if (SHOTS) await rest.screenshot({ path: `${SHOTS}/14-son-tam.png`, fullPage: true });
  await shot(table, '15-masa-son');
  const newHost = pages.find((_, i) => i !== vamps[1]);
  for (const p of pages) if (await p.locator('[data-do=again]').count()) { await p.click('[data-do=again]'); break; }
  await phase(newHost, 'lobby');
  assert.deepEqual(errors, []);
  console.log('tarayıcı testi geçti');
} finally {
  console.log(errors);
  await browser.close();
  server.kill();
}
