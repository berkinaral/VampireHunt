import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { allLines } from '../src/narration';
import { BLANK, Game, Role, autoVampires } from '../src/game';

function setup(roles: Role[], patch = {}) {
  let t = 1_000_000;
  const g = new Game('TEST', () => t, () => 0);
  const ps = roles.map((_, i) => g.addPlayer(`P${i}`));
  const host = ps[0].id;
  g.updateSettings(host, { introSeconds: 0, revote: false, ...patch });
  g.start(host);
  ps.forEach((p, i) => { p.role = roles[i]; });
  const wait = (s: number) => { t += s * 1000; g.tick(); };
  const act = (i: number, target: number | string) => {
    g.select(ps[i].id, typeof target === 'number' ? ps[target].id : target);
    g.confirm(ps[i].id);
  };
  const toNight = () => ps.forEach((p) => g.ready(p.id));
  const toVote = () => { g.next(host); g.next(host); assert.equal(g.phase, 'vote'); };
  return { g, ps, host, wait, act, toNight, toVote };
}

const V = 'vampir', K = 'koylu', D = 'doktor', G = 'gozcu', S = 'soytari';

test('4 kişiden az başlamaz, aynı ad alınmaz', () => {
  const g = new Game('TEST');
  const a = g.addPlayer('Işık');
  assert.throws(() => g.addPlayer('ışık'), /zaten/);
  assert.throws(() => g.addPlayer('   '), /Adını/);
  assert.throws(() => g.start(a.id), /en az 4/);
});

test('gece: vampir ısırır, herkes onaylayınca erken biter ama en az süre dolar', () => {
  const { g, ps, wait, act, toNight } = setup([V, K, D, G, K]);
  toNight();
  assert.equal(g.phase, 'night');
  act(0, 1); act(1, 0); act(2, 2); act(3, 0); act(4, 0);
  assert.equal(g.phase, 'night');
  wait(5); assert.equal(g.phase, 'night');
  wait(6); assert.equal(g.phase, 'dawn');
  assert.equal(ps[1].alive, false);
  assert.match(ps[3].notes[0], /P0 VAMPİR/);
});

test('doktor kurtarır, aynı kişiyi üst üste koruyamaz', () => {
  const { g, ps, wait, act, toNight, toVote } = setup([V, K, D, K, K, K]);
  toNight();
  act(0, 1); act(2, 1);
  wait(60);
  assert.equal(g.phase, 'dawn');
  assert.ok(ps[1].alive);
  toVote();
  for (const i of [0, 1, 2, 3, 4, 5]) act(i, BLANK);
  assert.equal(g.phase, 'verdict');
  g.next(ps[0].id);
  assert.throws(() => act(2, 1), /üst üste/);
});

test('oylama: eşitlikte kimse gitmez, tek başına en çok alan gider', () => {
  const { g, ps, act, toNight, toVote, wait } = setup([V, K, K, K, K], { calmFirstNight: true });
  toNight(); act(0, 1); wait(60);
  assert.equal(ps.filter((p) => p.alive).length, 5, 'ilk gece sakin');
  toVote();
  act(0, 1); act(1, 0); act(2, 0); act(3, 1); act(4, BLANK);
  assert.equal(g.phase, 'verdict');
  assert.ok(ps[0].alive && ps[1].alive);
  g.next(ps[0].id); wait(60); toVote();
  for (const i of [1, 2, 3, 4]) act(i, 0);
  act(0, 1);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'koy');
});

test('vampirler sayıca eşitlenince kazanır; soytarı kovulursa kazanır', () => {
  const a = setup([V, K, K, K]);
  a.toNight(); a.act(0, 1); a.wait(60); a.toVote();
  a.act(0, 2); a.act(2, 3); a.act(3, 2);
  assert.equal(a.g.winner, 'vampir');

  const b = setup([V, K, K, K, S]);
  b.toNight(); b.wait(60); b.toVote();
  for (const i of [0, 1, 2, 3]) b.act(i, 4);
  b.act(4, BLANK);
  assert.equal(b.g.winner, 'soytari');
});

test('+30 saniye gerçekten süre ekler; yarıdan fazlası hazırsa oylama başlar', () => {
  const { g, ps, host, wait, toNight } = setup([V, K, K, K, K], { daySeconds: 90 });
  toNight(); wait(60); g.next(host);
  assert.equal(g.phase, 'day');
  g.extend(host);
  wait(100); assert.equal(g.phase, 'day');
  g.ready(ps[1].id); g.ready(ps[2].id); assert.equal(g.phase, 'day');
  g.ready(ps[3].id); assert.equal(g.phase, 'vote');
});

test('bağlantısı kopan oyuncu ölmez, geri dönebilir; muhtarlık devredilir', () => {
  const { g, ps, wait, toNight } = setup([V, K, K, K, K]);
  toNight();
  g.setConnected(ps[0].id, false);
  wait(31);
  assert.ok(ps[0].alive);
  assert.equal(g.hostId, ps[1].id);
  assert.equal(g.byToken(ps[0].token), ps[0]);
  g.kick(ps[1].id, ps[0].id);
  assert.equal(g.winner, 'koy');
  assert.match(g.viewFor(null).say.text, /Son giden: P0/);
});

test('gizli bilgi sızmaz', () => {
  const { g, ps, act, toNight } = setup([V, V, D, G, K, K, K], { revealRoles: false });
  toNight();
  g.select(ps[0].id, ps[4].id);
  const roleWords = /"role":"(vampir|doktor|gozcu)"/;
  const villager = g.viewFor(ps[5].id);
  assert.doesNotMatch(JSON.stringify(villager), roleWords);
  assert.deepEqual(villager.me!.mates, []);
  assert.ok(villager.players.every((p) => !p.acted), 'gece kimin seçtiği görünmez');
  assert.doesNotMatch(JSON.stringify(g.viewFor(null)), roleWords);
  assert.deepEqual(g.viewFor(ps[1].id).me!.mates, [{ id: ps[0].id, pick: ps[4].id }]);
  for (const p of ps) assert.doesNotMatch(JSON.stringify(g.viewFor(p.id)), new RegExp(ps.filter((q) => q !== p).map((q) => q.token).join('|')));
  act(3, 0);
  assert.equal(g.viewFor(ps[3].id).me!.notes.length, 1);
  assert.equal(g.viewFor(ps[4].id).me!.notes.length, 0);
});

test('vampir vampiri ısıramaz, ölü oynayamaz, muhtar olmayan yönetemez', () => {
  const { g, ps, act, wait, toNight } = setup([V, V, K, K, K, K, K]);
  toNight();
  assert.throws(() => act(0, 1), /da vampir/);
  assert.throws(() => act(2, 2), /Kendini/);
  assert.throws(() => g.next(ps[2].id), /muhtar/);
  act(0, 2); act(1, 2); wait(60);
  assert.throws(() => g.ready(ps[2].id), /hayalet/);
  assert.ok(g.viewFor(ps[2].id).me!.ghost);
});

test('ayarlar: sayılar sınırda kalır, sığmayan rollerle oyun başlamaz', () => {
  const g = new Game('TEST');
  const [a] = Array.from({ length: 6 }, (_, i) => g.addPlayer(`P${i}`));
  g.updateSettings(a.id, { vampires: 99, daySeconds: 1, doktor: 1.5, voteSeconds: 'x' } as any);
  assert.deepEqual([g.settings.vampires, g.settings.daySeconds, g.settings.doktor, g.settings.voteSeconds], [6, 30, 1, 45]);
  g.updateSettings(a.id, { vampires: 3 });
  assert.equal(g.playersNeeded(), 7);
  assert.throws(() => g.start(a.id), /en az 7/);
  g.updateSettings(a.id, { vampires: 1, doktor: 3, gozcu: 2, soytari: 2 });
  assert.equal(g.playersNeeded(), 8);
});

test('birden çok doktor ve gözcü ayrı ayrı çalışır', () => {
  const { g, ps, wait, act, toNight } = setup([V, D, D, G, G, K, K]);
  toNight();
  act(0, 5); act(1, 1); act(2, 5); act(3, 0); act(4, 6);
  wait(60);
  assert.ok(ps[5].alive);
  assert.match(ps[3].notes[0], /P0 VAMPİR/);
  assert.match(ps[4].notes[0], /P6 vampir değil/);
});

test('kapalı oylamada kimin oy verdiği gitmez, rol gizliyse açıklanmaz', () => {
  const { g, ps, wait, act, toNight, toVote } = setup([V, K, K, K, K, K], { openVotes: false, revealRoles: false, calmFirstNight: true });
  toNight(); wait(60); toVote();
  act(0, 1); for (const i of [2, 3, 4, 5]) act(i, 1); act(1, 0);
  const v = g.viewFor(ps[2].id);
  assert.equal(v.phase, 'verdict');
  assert.ok(v.votes!.every((x) => x.voter === null));
  assert.equal(v.votes!.filter((x) => x.target === ps[1].id).length, 5);
  assert.equal(v.players[1].role, null);
  assert.match(v.say.text, /bir sır/);
});

test('ilk tartışma: geceden önce gelir, oylama yapılmadan geceye geçilir', () => {
  const { g, ps, host, wait, toNight } = setup([V, K, K, K, K], { introSeconds: 60 });
  toNight();
  assert.equal(g.phase, 'day');
  assert.equal(g.round, 0);
  g.extend(host);
  wait(80); assert.equal(g.phase, 'day');
  for (const i of [1, 2, 3]) g.ready(ps[i].id);
  assert.equal(g.phase, 'night');
  assert.equal(g.round, 1);
  assert.equal(ps.filter((p) => p.alive).length, 5);
});

test('eşitlikte ikinci oylama yalnızca eşit kalanlar arasında, bir kez yapılır', () => {
  const { g, ps, host, wait, act, toNight, toVote } = setup([V, K, K, K, K, K], { revote: true, calmFirstNight: true });
  toNight(); wait(60); toVote();
  const step = g.viewFor(null).say.id;
  act(0, 1); act(2, 1); act(1, 2); act(3, 2); act(4, BLANK); act(5, 3);
  assert.equal(g.phase, 'vote');
  assert.deepEqual(g.viewFor(null).runoff!.sort(), [ps[1].id, ps[2].id].sort());
  assert.match(g.viewFor(null).say.text, /P1, P2/);
  g.next(host, step); // eski ekrandan gelen ikinci dokunuş
  assert.equal(g.phase, 'vote');
  assert.throws(() => g.select(ps[0].id, ps[3].id), /eşit kalanlara/);
  act(0, 1); act(2, 1); act(1, 2); act(3, 2); act(4, BLANK); act(5, BLANK);
  assert.equal(g.phase, 'verdict', 'ikinci eşitlikte üçüncü oylama olmaz');
  assert.ok(ps.every((p) => p.alive));
  assert.equal(g.viewFor(null).firstVotes!.length, 6);
  g.next(host); wait(60); // 2. gece: kimse seçmedi
  toVote();
  act(0, 1); act(2, 1); act(1, 2); act(3, 2); act(4, BLANK); act(5, BLANK);
  assert.equal(g.viewFor(null).runoff!.length, 2);
  act(0, 2); act(1, 2); act(3, 2); act(4, 2); act(5, 2); act(2, 1);
  assert.equal(ps[2].alive, false);
});

test('bir kişi boş oylarla eşitse yeniden oylanmaz', () => {
  const { g, ps, wait, act, toNight, toVote } = setup([V, K, K, K], { revote: true, calmFirstNight: true });
  toNight(); wait(60); toVote();
  act(0, 1); act(2, 1); act(1, BLANK); act(3, BLANK);
  assert.equal(g.phase, 'verdict');
  assert.ok(ps[1].alive);
});

test('her anlatım cümlesinin ses kaydı var', () => {
  const dir = path.join(__dirname, '..', '..', 'public', 'ses');
  const book = JSON.parse(readFileSync(path.join(dir, 'liste.json'), 'utf8'));
  for (const line of [...allLines(), 'On saniye kaldı.', 'Merhaba. Bu akşam köyün anlatıcısı benim.']) {
    assert.ok(book.cumle[line], `kaydı yok: ${line} (scripts/ses.py çalıştır)`);
  }
  for (const f of [...Object.values(book.cumle), ...Object.values(book.ad)]) assert.ok(existsSync(path.join(dir, f as string)), String(f));
  assert.ok(book.ad['ışık'] && book.ad['ayşe'] && book.ad['mehmet ali']);
});

test('2000 rastgele oyun hatasız biter', () => {
  const wins: Record<string, number> = {};
  for (let n = 0; n < 2000; n++) {
    let t = 0;
    const g = new Game('TEST', () => t);
    const ps = [g.addPlayer('P0')];
    g.updateSettings(ps[0].id, { soytari: n % 3, vampires: n % 5, doktor: n % 4, gozcu: (n >> 2) % 4, calmFirstNight: n % 3 === 0, introSeconds: n % 2 ? 60 : 0, revote: n % 5 < 3 });
    const count = Math.max(g.playersNeeded(), 4 + (n % 17));
    while (ps.length < count) ps.push(g.addPlayer(`P${ps.length}`));
    g.start(ps[0].id);
    for (const r of ['doktor', 'gozcu', 'soytari'] as const) assert.equal(ps.filter((p) => p.role === r).length, g.settings[r]);
    assert.ok(ps.filter((p) => p.role === 'vampir').length < count / 2);
    for (let step = 0; g.phase !== 'over'; step++) {
      assert.ok(step < 500, 'oyun bitmiyor');
      for (const p of ps) {
        if (Math.random() < 0.1) continue;
        // Çoğunlukla yaşayanlardan, arada bir ölülerden de seç (reddedilmeli).
        const pool = Math.random() < 0.9 ? ps.filter((q) => q.alive) : ps;
        const target = pool[Math.floor(Math.random() * pool.length)].id;
        try { g.select(p.id, target); g.confirm(p.id); } catch { /* geçersiz seçim */ }
        g.viewFor(p.id);
      }
      t += 400_000;
      g.tick();
    }
    wins[g.winner!] = (wins[g.winner!] ?? 0) + 1;
    g.playAgain(ps[0].id);
    assert.equal(g.phase, 'lobby');
  }
  assert.ok(wins.koy && wins.vampir && wins.soytari);
  assert.deepEqual([4, 7, 12, 16].map(autoVampires), [1, 2, 3, 4]);
});
