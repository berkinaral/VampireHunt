import { randomUUID } from 'crypto';
import * as say from './narration';

/**
 * Oyunun tamamı burada: kurallar, evreler, süreler ve kimin neyi görebileceği.
 * Ağ ve zamanlayıcı bilmez. Saat `now`, rastgelelik `rng` olarak dışarıdan verilir,
 * bu sayede testlerde bütün oyun anında oynatılabilir.
 */

export type Phase = 'lobby' | 'reveal' | 'night' | 'dawn' | 'day' | 'vote' | 'verdict' | 'over';
export type Role = 'vampir' | 'koylu' | 'doktor' | 'gozcu' | 'soytari';
export type Winner = 'vampir' | 'koy' | 'soytari';

export interface Settings {
  vampires: number; // 0 = otomatik
  doktor: number;
  gozcu: number;
  soytari: number;
  introSeconds: number; // ilk geceden önceki tartışma, 0 = yok
  nightSeconds: number;
  daySeconds: number;
  voteSeconds: number;
  revealRoles: boolean; // ölenin rolü açıklansın mı
  calmFirstNight: boolean; // ilk gece kimse ölmesin
  revote: boolean; // eşitlikte, eşit kalanlar arasında bir kez daha oylansın mı
  openVotes: boolean; // kimin kime oy verdiği oyun sürerken görünsün mü
}

interface Player {
  id: string;
  token: string;
  name: string;
  alive: boolean;
  connected: boolean;
  offlineSince: number;
  role: Role;
  pick: string | null; // gece seçimi veya gündüz oyu
  confirmed: boolean;
  ready: boolean; // reveal: rolünü gördü, day: oylamaya hazır
  lastProtected: string | null;
  notes: string[]; // gözcünün öğrendikleri
  guesses: number; // vampir olmayanların tahminleri
  hits: number; // isabet edenler
}

interface Vote { voter: string; target: string | null }

interface RoundLog {
  round: number;
  bitten: string | null;
  protected: string[];
  checked: string[];
  died: string | null;
  firstVotes: Vote[] | null; // eşitlik çıkıp yeniden oylandıysa ilk oylar
  votes: Vote[];
  hanged: string | null;
}

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 20;
export const BLANK = 'bos';

/** Muhtarın değiştirebildiği sayılar: [en az, en çok]. */
const LIMITS = {
  vampires: [0, 6], doktor: [0, 3], gozcu: [0, 3], soytari: [0, 2],
  introSeconds: [0, 900], nightSeconds: [15, 120], daySeconds: [30, 900], voteSeconds: [15, 180],
} as const;
const REVEAL_SECONDS = 60;
const DAWN_SECONDS = 16;
const VERDICT_SECONDS = 18;
/** Herkes hemen seçse bile gece bundan kısa sürmez; hız ipucu olmasın. */
const MIN_NIGHT_SECONDS = 10;
const HOST_GRACE_MS = 30_000;
const LOBBY_GRACE_MS = 120_000;

export class GameError extends Error {}

export function autoVampires(n: number): number {
  return n <= 6 ? 1 : n <= 11 ? 2 : n <= 15 ? 3 : 4;
}

export class Game {
  phase: Phase = 'lobby';
  round = 0;
  deadline = 0;
  players: Player[] = [];
  hostId = '';
  settings: Settings = {
    vampires: 0,
    doktor: 1,
    gozcu: 1,
    soytari: 0,
    introSeconds: 120,
    nightSeconds: 40,
    daySeconds: 180,
    voteSeconds: 45,
    revealRoles: true,
    calmFirstNight: false,
    revote: true,
    openVotes: true,
  };
  winner: Winner | null = null;
  tables = 0; // bağlı masa ekranı sayısı
  touchedAt: number;

  private phaseStart = 0;
  private narration = { id: 0, ...say.silence() };
  private spotlight: string | null = null; // şafakta/kararda öne çıkan oyuncu
  private log: RoundLog[] = [];
  private runoff: string[] | null = null; // ikinci oylamanın adayları

  constructor(
    readonly code: string,
    private now: () => number = Date.now,
    private rng: () => number = Math.random,
  ) {
    this.touchedAt = now();
  }

  // ---------- oyuncular ----------

  addPlayer(rawName: unknown): Player {
    if (this.phase !== 'lobby') throw new GameError('Oyun başlamış. Bu el bitince katılabilirsin.');
    if (this.players.length >= MAX_PLAYERS) throw new GameError(`Köy dolu. En fazla ${MAX_PLAYERS} kişi oynayabilir.`);
    const name = String(rawName ?? '').replace(/\s+/g, ' ').trim().slice(0, 14);
    if (!name) throw new GameError('Adını yaz.');
    const key = name.toLocaleLowerCase('tr');
    if (this.players.some((p) => p.name.toLocaleLowerCase('tr') === key)) {
      throw new GameError(`Köyde zaten bir ${name} var. Başka bir ad yaz.`);
    }
    const p: Player = {
      id: randomUUID().slice(0, 8), token: randomUUID(), name,
      connected: true, offlineSince: 0, ...freshRoundState(),
    };
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    return p;
  }

  byToken(token: unknown): Player | undefined {
    return this.players.find((p) => p.token === token);
  }

  setConnected(id: string, on: boolean): void {
    const p = this.find(id);
    if (!p) return;
    p.connected = on;
    p.offlineSince = on ? 0 : this.now();
  }

  /** Lobide listeden siler; oyun sırasında oyuncu köyü terk etmiş sayılır. */
  remove(id: string): void {
    const p = this.find(id);
    if (!p) return;
    if (this.phase === 'lobby' || this.phase === 'over') {
      this.players = this.players.filter((x) => x !== p);
    } else {
      p.connected = false;
      p.offlineSince = this.now();
      if (p.alive) {
        p.alive = false;
        this.spotlight = p.id;
        if (this.runoff) this.runoff = this.runoff.filter((x) => x !== id);
        for (const q of this.players) if (q.pick === id) { q.pick = null; q.confirmed = false; }
        if (!this.finishIfWon()) this.advanceIfDone();
      }
    }
    if (this.hostId === id) this.pickNewHost();
  }

  kick(by: string, id: string): void {
    this.requireHost(by);
    if (by === id) throw new GameError('Kendini çıkaramazsın, köyden ayrılabilirsin.');
    this.remove(id);
  }

  // ---------- kurulum ----------

  updateSettings(by: string, patch: Partial<Settings>): void {
    this.requireHost(by);
    this.requirePhase('lobby');
    const s = this.settings;
    for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
      const v = patch?.[k];
      if (Number.isInteger(v)) s[k] = Math.max(LIMITS[k][0], Math.min(LIMITS[k][1], v!));
    }
    for (const k of ['revealRoles', 'calmFirstNight', 'revote', 'openVotes'] as const) {
      if (typeof patch?.[k] === 'boolean') s[k] = patch[k]!;
    }
  }

  vampireCount(n = this.players.length): number {
    return this.settings.vampires || autoVampires(n);
  }

  /** Seçilen rollerin sığdığı ve vampirlerin azınlıkta kaldığı en küçük köy. */
  playersNeeded(): number {
    const s = this.settings;
    let n = MIN_PLAYERS;
    for (;; n++) {
      const v = this.vampireCount(n);
      if (v * 2 < n && v + s.doktor + s.gozcu + s.soytari <= n) return n;
    }
  }

  start(by: string): void {
    this.requireHost(by);
    this.requirePhase('lobby');
    const needed = this.playersNeeded();
    if (this.players.length < needed) throw new GameError(`Bu ayarlarla en az ${needed} kişi gerek.`);
    const away = this.players.filter((p) => !p.connected).map((p) => p.name);
    if (away.length) throw new GameError(`Bağlı olmayan var: ${away.join(', ')}. Bekle ya da evine dokunup çıkar.`);

    const roles: Role[] = Array(this.vampireCount()).fill('vampir');
    for (const r of ['doktor', 'gozcu', 'soytari'] as const) {
      for (let i = 0; i < this.settings[r]; i++) roles.push(r);
    }
    while (roles.length < this.players.length) roles.push('koylu');
    this.shuffle(roles);
    this.players.forEach((p, i) => Object.assign(p, freshRoundState(), { role: roles[i] }));

    this.round = 0;
    this.log = [];
    this.runoff = null;
    this.spotlight = null;
    this.winner = null;
    this.enter('reveal', REVEAL_SECONDS, say.reveal());
  }

  playAgain(by: string): void {
    this.requireHost(by);
    this.requirePhase('over');
    this.players = this.players.filter((p) => p.connected);
    for (const p of this.players) Object.assign(p, freshRoundState());
    this.winner = null;
    this.round = 0;
    this.enter('lobby', 0, say.silence());
  }

  // ---------- oyuncu hareketleri ----------

  /** reveal: "rolümü gördüm", day: "oylamaya geçelim" (geri alınabilir) */
  ready(id: string): void {
    const p = this.requireAlive(id);
    if (this.phase === 'reveal') p.ready = true;
    else if (this.phase === 'day') p.ready = !p.ready;
    else throw new GameError('Şu an buna gerek yok.');
    this.advanceIfDone();
  }

  /** Dokunulan ev. Onaylanana kadar değişebilir, vampirler birbirininkini canlı görür. */
  select(id: string, targetId: unknown): void {
    const p = this.requireAlive(id);
    if (this.phase !== 'night' && this.phase !== 'vote') throw new GameError('Şu an seçim yapılmıyor.');
    if (p.confirmed) throw new GameError('Seçimini zaten onayladın.');
    if (targetId === BLANK && this.phase === 'vote') { p.pick = BLANK; return; }

    const t = this.find(String(targetId));
    if (!t || !t.alive) throw new GameError('Bu kişi seçilemez.');
    if (this.phase === 'vote') {
      if (t === p) throw new GameError('Kendine oy veremezsin.');
      if (this.runoff && !this.runoff.includes(t.id)) throw new GameError('Yalnızca eşit kalanlara oy verebilirsin.');
    } else if (p.role === 'doktor') {
      if (t.id === p.lastProtected) throw new GameError('Aynı kişiyi üst üste iki gece koruyamazsın.');
    } else if (t === p) {
      throw new GameError('Kendini seçemezsin.');
    } else if (p.role === 'vampir' && t.role === 'vampir') {
      throw new GameError('O da vampir. Başkasını seç.');
    }
    p.pick = t.id;
  }

  confirm(id: string): void {
    const p = this.requireAlive(id);
    if (this.phase !== 'night' && this.phase !== 'vote') throw new GameError('Şu an seçim yapılmıyor.');
    if (p.confirmed) return;
    if (!p.pick) throw new GameError('Önce bir eve dokun.');
    p.confirmed = true;
    if (this.phase === 'night' && p.role === 'gozcu') this.look(p);
    this.advanceIfDone();
  }

  extend(by: string): void {
    this.requireHost(by);
    this.requirePhase('day');
    this.deadline = Math.min(this.deadline + 30_000, this.now() + 15 * 60_000);
  }

  /** Muhtar beklemeden sonraki evreye geçirir. */
  next(by: string, step?: number): void {
    this.requireHost(by);
    // Çift dokunuşta iki evre birden atlanmasın.
    if (step !== undefined && step !== this.narration.id) return;
    this.advance();
  }

  // ---------- zaman ----------

  /** Her saniye çağrılır. Bir şey değiştiyse true döner. */
  tick(): boolean {
    const now = this.now();
    let changed = false;
    const host = this.find(this.hostId);
    if (host && !host.connected && now - host.offlineSince > HOST_GRACE_MS) changed = this.pickNewHost();
    if (this.phase === 'lobby') {
      const gone = this.players.filter((p) => !p.connected && now - p.offlineSince > LOBBY_GRACE_MS);
      for (const p of gone) { this.remove(p.id); changed = true; }
    }
    if (this.deadline && now >= this.deadline) {
      this.advance();
      changed = true;
    }
    return changed;
  }

  private advanceIfDone(): void {
    const alive = this.alive();
    if (this.phase === 'reveal') {
      if (this.players.filter((p) => p.alive && p.connected).every((p) => p.ready)) this.advance();
    } else if (this.phase === 'day') {
      if (alive.filter((p) => p.ready).length > alive.length / 2) this.advance();
    } else if (this.phase === 'vote') {
      if (alive.every((p) => p.confirmed)) this.advance();
    } else if (this.phase === 'night' && alive.every((p) => p.confirmed)) {
      // Gece hemen bitmez: en az süre dolsun, gözcü de sonucunu okuyabilsin.
      const earliest = Math.max(this.phaseStart + MIN_NIGHT_SECONDS * 1000, this.now() + 4000);
      this.deadline = Math.min(this.deadline, earliest);
    }
  }

  private advance(): void {
    switch (this.phase) {
      case 'reveal':
        if (!this.settings.introSeconds) return this.beginNight();
        // Henüz gece olmadı (round 0): bu tartışma oylamaya değil geceye bağlanır.
        this.clearPicks();
        return this.enter('day', this.settings.introSeconds, say.intro());
      case 'verdict':
        return this.beginNight();
      case 'night':
        return this.endNight();
      case 'dawn':
        for (const p of this.players) p.ready = false;
        return this.enter('day', this.settings.daySeconds, say.day(this.rng));
      case 'day':
        if (this.round === 0) return this.beginNight();
        this.clearPicks();
        return this.enter('vote', this.settings.voteSeconds, say.vote(this.rng));
      case 'vote':
        return this.endVote();
    }
  }

  private beginNight(): void {
    this.round++;
    this.spotlight = null;
    this.runoff = null;
    this.clearPicks();
    this.log.push({ round: this.round, bitten: null, protected: [], checked: [], died: null, firstVotes: null, votes: [], hanged: null });
    this.enter('night', this.settings.nightSeconds, say.night(this.round, this.rng));
  }

  private endNight(): void {
    const log = this.log[this.log.length - 1];
    const alive = this.alive();

    // Süre dolduysa onaylanmamış seçimler de geçerli.
    const bites = alive.filter((p) => p.role === 'vampir' && p.pick).map((p) => p.pick!);
    for (const p of alive) {
      if (p.role === 'doktor') {
        p.lastProtected = p.pick;
        if (p.pick) log.protected.push(p.pick);
      }
      if (p.role === 'gozcu' && p.pick) {
        if (!p.confirmed) this.look(p);
        log.checked.push(p.pick);
      }
      if (p.role === 'koylu' || p.role === 'soytari') this.scoreGuess(p, p.pick);
    }

    const calm = this.settings.calmFirstNight && this.round === 1;
    log.bitten = calm ? null : this.mostPicked(bites, true);
    const saved = log.bitten !== null && log.protected.includes(log.bitten);
    const victim = saved ? undefined : this.find(log.bitten);
    if (victim) {
      victim.alive = false;
      log.died = victim.id;
    }
    this.spotlight = victim?.id ?? null;
    if (this.finishIfWon()) return;
    this.enter('dawn', DAWN_SECONDS, victim
      ? say.death(victim.name, this.settings.revealRoles ? victim.role : null, this.rng)
      : say.quietNight(calm, this.rng));
  }

  private endVote(): void {
    const log = this.log[this.log.length - 1];
    const alive = this.alive();
    // Onaylanmamış oy sayılmaz, boş oya döner.
    log.votes = alive.map((p) => ({
      voter: p.id,
      target: p.confirmed && p.pick !== BLANK ? p.pick : null,
    }));
    // İkinci oylamada adaylar kısıtlı, tahmin sayılmaz.
    if (!this.runoff) {
      for (const v of log.votes) {
        const p = this.find(v.voter)!;
        if (p.role !== 'vampir') this.scoreGuess(p, v.target);
      }
    }
    // En çok oyu tek başına alan asılır. Boş oylar da bir aday gibi yarışır.
    const cast = log.votes.map((v) => v.target ?? BLANK);
    const tied = this.leaders(cast).filter((id) => id !== BLANK);
    if (tied.length > 1 && this.settings.revote && !this.runoff) {
      log.firstVotes = log.votes;
      log.votes = [];
      this.runoff = tied;
      this.clearPicks();
      return this.enter('vote', this.settings.voteSeconds, say.runoff(tied.map((id) => this.find(id)!.name)));
    }
    const top = this.mostPicked(cast, false);
    const hanged = this.find(top);
    if (hanged) {
      hanged.alive = false;
      log.hanged = hanged.id;
    }
    this.spotlight = hanged?.id ?? null;
    if (hanged?.role === 'soytari') return this.finish('soytari');
    if (this.finishIfWon()) return;
    this.enter('verdict', VERDICT_SECONDS, hanged
      ? say.hanged(hanged.name, this.settings.revealRoles ? hanged.role : null)
      : say.nobodyHanged(top === BLANK));
  }

  private finishIfWon(): boolean {
    const alive = this.alive();
    const v = alive.filter((p) => p.role === 'vampir').length;
    if (v === 0) this.finish('koy');
    else if (v >= alive.length - v) this.finish('vampir');
    else return false;
    return true;
  }

  private finish(winner: Winner): void {
    this.winner = winner;
    const last = this.find(this.spotlight);
    this.enter('over', 0, say.over(winner, last?.alive === false ? last.name : null));
  }

  // ---------- görünüm: sızıntı burada engellenir ----------

  /** `id` boşsa masa ekranı: yalnızca herkesin bilebileceği şeyler. */
  viewFor(id: string | null) {
    const me = id ? this.find(id) : undefined;
    const over = this.phase === 'over';
    const log = this.log[this.log.length - 1];
    const inGame = this.phase !== 'lobby';
    const showActed = this.phase === 'vote' || this.phase === 'reveal' || this.phase === 'day';
    const alive = this.alive();
    const n = this.players.length;

    return {
      code: this.code,
      phase: this.phase,
      round: this.round,
      now: this.now(),
      deadline: this.deadline,
      hostId: this.hostId,
      settings: this.settings,
      tables: this.tables,
      needed: this.playersNeeded(),
      vampires: this.vampireCount(Math.max(n, MIN_PLAYERS)),
      say: this.narration,
      spotlight: this.phase === 'dawn' || this.phase === 'verdict' || over ? this.spotlight : null,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        alive: p.alive,
        connected: p.connected,
        role: inGame && (over || (!p.alive && this.settings.revealRoles)) ? p.role : null,
        // Gece kimin seçtiği söylenmez, yalnızca toplam sayı gider.
        acted: showActed && p.alive && (this.phase === 'vote' ? p.confirmed : p.ready),
      })),
      acted: {
        done: alive.filter((p) => (this.phase === 'night' || this.phase === 'vote' ? p.confirmed : p.ready)).length,
        total: alive.length,
      },
      votes: this.phase !== 'verdict' ? null
        : this.settings.openVotes ? log.votes
        // Kapalı oylamada yalnızca sayılar: oy veren gizli, sıra da ipucu vermez.
        : log.votes.map((v) => ({ voter: null, target: v.target })).sort((a, b) => String(a.target).localeCompare(String(b.target))),
      runoff: this.phase === 'vote' ? this.runoff : null,
      firstVotes: this.phase === 'verdict' && this.settings.openVotes ? log.firstVotes : null,
      winner: this.winner,
      history: over ? this.log : null,
      bestNose: over ? this.bestNose() : null,
      me: me && {
        id: me.id,
        alive: me.alive,
        role: inGame ? me.role : null,
        pick: me.pick,
        confirmed: me.confirmed,
        ready: me.ready,
        notes: me.notes,
        lastProtected: me.role === 'doktor' ? me.lastProtected : null,
        mates: inGame && me.role === 'vampir'
          ? this.players.filter((p) => p !== me && p.role === 'vampir').map((p) => ({
              id: p.id,
              pick: this.phase === 'night' && me.alive && p.alive ? p.pick : null,
            }))
          : [],
        // Ölenler oyunu izler: bütün rolleri görür.
        ghost: inGame && !over && !me.alive ? this.players.map((p) => ({ id: p.id, role: p.role })) : null,
      },
    };
  }

  // ---------- yardımcılar ----------

  private find(id: string | null) { return this.players.find((p) => p.id === id); }
  private alive() { return this.players.filter((p) => p.alive); }

  private enter(phase: Phase, seconds: number, spoken: say.Narration): void {
    this.phase = phase;
    this.phaseStart = this.now();
    this.deadline = seconds ? this.phaseStart + seconds * 1000 : 0;
    this.narration = { id: this.narration.id + 1, ...spoken };
  }

  private clearPicks(): void {
    for (const p of this.players) { p.pick = null; p.confirmed = false; p.ready = false; }
  }

  private look(seer: Player): void {
    const t = this.find(seer.pick)!;
    seer.notes.push(`${this.round}. gece: ${t.name} ${t.role === 'vampir' ? 'VAMPİR' : 'vampir değil'}.`);
  }

  private scoreGuess(p: Player, target: string | null): void {
    const t = this.find(target);
    if (!t) return;
    p.guesses++;
    if (t.role === 'vampir') p.hits++;
  }

  private bestNose() {
    const best = this.players
      .filter((p) => p.role !== 'vampir' && p.hits > 0)
      .sort((a, b) => b.hits - a.hits || a.guesses - b.guesses)[0];
    return best ? { id: best.id, hits: best.hits, guesses: best.guesses } : null;
  }

  /** En çok geçen kimlik. Eşitlikte: tieRandom ise kura, değilse kimse. */
  private mostPicked(ids: string[], tieRandom: boolean): string | null {
    const top = this.leaders(ids);
    if (top.length === 1) return top[0];
    return top.length && tieRandom ? top[Math.floor(this.rng() * top.length)] : null;
  }

  private leaders(ids: string[]): string[] {
    const count = new Map<string, number>();
    for (const i of ids) count.set(i, (count.get(i) ?? 0) + 1);
    const max = Math.max(0, ...count.values());
    return [...count].filter(([, c]) => c === max).map(([i]) => i);
  }

  private shuffle<T>(a: T[]): void {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
  }

  private pickNewHost(): boolean {
    const next = this.players.find((p) => p.connected && p.id !== this.hostId);
    if (next) this.hostId = next.id;
    else if (!this.find(this.hostId)) this.hostId = this.players[0]?.id ?? '';
    return !!next;
  }

  private requireHost(id: string): void {
    if (id !== this.hostId) throw new GameError('Bunu yalnızca muhtar yapabilir.');
  }
  private requirePhase(p: Phase): void {
    if (this.phase !== p) throw new GameError('Bu şu an yapılamaz.');
  }
  private requireAlive(id: string): Player {
    const p = this.find(id);
    if (!p?.alive) throw new GameError('Artık hayaletsin, yalnızca izleyebilirsin.');
    return p;
  }
}

function freshRoundState() {
  return {
    alive: true, role: 'koylu' as Role, pick: null, confirmed: false, ready: false,
    lastProtected: null, notes: [] as string[], guesses: 0, hits: 0,
  };
}

export type View = ReturnType<Game['viewFor']>;
