/* Ekran, sunucudan gelen tek bir `state` nesnesinden çizilir. İstemci kural bilmez. */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* gizli sekme */ } },
};

const ROLES = {
  vampir: ['Vampir', 'Her gece diğer vampirlerle birlikte bir ev seçersin. Gündüz belli etme.'],
  koylu: ['Köylü', 'Gücün yok ama oyun var. Vampirleri bul, köyü ikna et.'],
  doktor: ['Doktor', 'Her gece birini vampirlerden korursun. Kendini de koruyabilirsin, ama aynı kişiyi üst üste koruyamazsın.'],
  gozcu: ['Gözcü', 'Her gece bir kişinin vampir olup olmadığını öğrenirsin. Kendini erken açık etme.'],
  soytari: ['Soytarı', 'Köye kendini kovdurursan tek başına kazanırsın. Vampirlerin seni ısırması işine yaramaz.'],
};
const NIGHT_ASK = {
  vampir: 'Kimin evine gireceksin?',
  koylu: 'Sence vampir kim? Tahminin oyun sonunda sayılacak.',
  soytari: 'Sence vampir kim? Tahminin oyun sonunda sayılacak.',
  doktor: 'Bu gece kimi koruyacaksın?',
  gozcu: 'Kimin vampir olup olmadığını öğreneceksin?',
};
const PACES = [
  ['Hızlı', { introSeconds: 60, nightSeconds: 25, daySeconds: 90, voteSeconds: 30 }],
  ['Normal', { introSeconds: 120, nightSeconds: 40, daySeconds: 180, voteSeconds: 45 }],
  ['Uzun', { introSeconds: 180, nightSeconds: 60, daySeconds: 300, voteSeconds: 60 }],
];
const TIMES = {
  introSeconds: [0, 30, 60, 90, 120, 180, 300, 420, 600, 900],
  daySeconds: [30, 60, 90, 120, 180, 240, 300, 420, 600, 900],
  voteSeconds: [15, 30, 45, 60, 90, 120, 180],
  nightSeconds: [15, 25, 40, 60, 90, 120],
};
const COUNTS = { vampires: 6, doktor: 3, gozcu: 3, soytari: 2 };
const ROOFS = ['#d9573f', '#e0913a', '#c14a66', '#4f8f86', '#8a6fc0'];

const route = location.pathname.match(/^\/(o|masa)\/([A-Za-zİı]{4})\/?$/);
const isTable = route?.[1] === 'masa';
let urlCode = route ? cleanCode(route[2]) : '';

let seat = JSON.parse(store.get('yer') || 'null'); // { code, token }
let state = null;
let offset = 0;
let busy = false;
let seenRole = false;
let setupOpen = false; // muhtar ayar ekranında mı
let voicePref = store.get('ses'); // 'acik' | 'kapali' | null (otomatik)
let lastSay = 0;
let lastPhase = null;
let lastTick = null;
let wakeLock = null;
let justUnlocked = false;
let rulesInFlight = 0; // sunucuya giden ama henüz onaylanmayan ayar sayısı

const socket = io({ transports: ['websocket', 'polling'] });

// ---------- sunucu ----------

function send(event, data = {}) {
  return new Promise((done) => {
    socket.timeout(6000).emit(event, data, (err, r) => {
      const res = err ? { error: 'Sunucuya ulaşılamadı. İnterneti kontrol et.' } : r;
      if (res.error) toast(res.error);
      done(res);
    });
  });
}

socket.on('connect', async () => {
  if (isTable) {
    const r = await send('watch', { code: urlCode });
    if (r.error) goHome();
  } else if (seat && (!urlCode || urlCode === seat.code)) {
    const r = await send('resume', seat);
    if (r.lost) {
      const code = seat.code;
      setSeat(null);
      goHome();
      if (r.open) urlCode = code; // köy duruyor, yeniden girebilir
      toast(r.open ? 'Uzun süre bağlı kalmadığın için listeden düştün. Yeniden gir.' : 'O köy artık yok.');
      render();
    }
  } else render();
});
socket.on('disconnect', () => { if (state) toast('Bağlantı koptu, yeniden bağlanılıyor.'); });

socket.on('state', (s) => {
  offset = s.now - Date.now();
  const before = state;
  // Hızlı dokunuşlarda eski ayarla gelen yanıt ekrandakini geri almasın.
  if (rulesInFlight > 1 && before) s.settings = before.settings;
  state = s;
  if (s.phase === 'reveal' && before?.phase !== 'reveal') seenRole = false;
  const step = s.phase + (s.runoff ? '2' : '');
  if (step !== lastPhase) {
    // Herkeste aynı titreşim: rol belli etmez.
    if (lastPhase) navigator.vibrate?.(s.phase === 'over' ? [80, 60, 80, 60, 200] : 120);
    window.scrollTo(0, 0);
    closeCard();
  }
  if (s.say.id !== lastSay) {
    // Sayfa yenilenince eski cümleyi baştan okuma.
    if (lastSay && s.say.text && voiceOn()) Narrator.say(s.say.parts, s.phase);
    lastSay = s.say.id || lastSay;
  }
  // Bir sonraki köy aynı ayarlarla açılsın.
  if (isHost() && s.phase === 'lobby') store.set('ayar', JSON.stringify(s.settings));
  lastPhase = step;
  if (voiceOn()) Narrator.prepare(s.players.map((p) => p.name));
  keepAwake();
  render();
});

socket.on('gone', (msg) => {
  setSeat(null);
  toast(msg);
  goHome();
});

function setSeat(s) {
  seat = s;
  store.set('yer', s && JSON.stringify(s));
}
function goHome() {
  setupOpen = false;
  state = null;
  lastPhase = null;
  urlCode = '';
  history.replaceState(null, '', '/');
  document.body.classList.remove('masa');
  closeCard();
  render();
}

// ---------- küçük işler ----------

function cleanCode(s) {
  return String(s).toLocaleUpperCase('tr').replace(/[^A-Z]/g, '').slice(0, 4);
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('goster');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('goster'), 3200);
}
/** Masa ekranı varsa o konuşur, yoksa muhtarın telefonu. İsteyen elle değiştirir. */
function voiceOn() {
  if (!state) return false;
  if (isTable) return voicePref !== 'kapali';
  if (voicePref) return voicePref === 'acik';
  return isHost() && !state.tables;
}
async function keepAwake() {
  if (wakeLock || document.hidden || !navigator.wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* izin yok */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return closeCard();
  if (state) keepAwake();
  if (!socket.connected) socket.connect();
});
const isHost = () => !!state?.me && state.me.id === state.hostId;
const player = (id) => state.players.find((p) => p.id === id);
const nameOf = (id) => esc(player(id)?.name ?? 'Ayrılan biri');

// ---------- çizim ----------

const HOUSES = [
  '<path class="cati" d="M4 44 50 10l46 34z"/><path class="cati" d="M70 10h11v22H70z"/><path class="duvar" d="M12 43h76v45H12z"/><path class="cam" d="M21 53h17v17H21zM62 53h17v17H62z"/><path class="kapi" d="M43 60h14v28H43z"/>',
  '<path class="cati" d="M4 40 22 16h56l18 24z"/><path class="duvar" d="M11 39h78v49H11z"/><path class="cam" d="M20 48h14v20H20zM43 48h14v20H43z"/><path class="kapi" d="M66 58h14v30H66z"/>',
  '<path class="cati" d="M10 34 50 2l40 32z"/><path class="duvar" d="M17 33h66v55H17z"/><path class="cam" d="M41 38h18v14H41zM25 60h15v15H25z"/><path class="kapi" d="M56 62h15v26H56z"/>',
];
const TREES = [
  '<path class="agac" d="M50 6c13 14 15 56 0 72-15-16-13-58 0-72zM47 70h6v18h-6zM76 34c9 10 10 36 0 46-10-10-9-36 0-46zM74 76h4v12h-4z"/>',
  '<path class="agac" d="M30 30c10 11 12 40 0 50-12-10-10-39 0-50zM28 76h4v12h-4zM66 52a17 17 0 1 0 .1 0zM63 80h6v8h-6z"/>',
];
const drawing = (inner, i) => `<svg viewBox="0 0 100 88" aria-hidden="true" style="--roof:${ROOFS[i % ROOFS.length]}">${inner}</svg>`;

/** opts(p) -> { act, cls, sub, mark, label } */
function village(opts = () => ({})) {
  const ps = state.players;
  const cols = !isTable && ps.length > 12 ? 4 : 3;
  const cells = ps.map((p, i) => {
    const o = opts(p) || {};
    const cls = ['ev', p.alive ? '' : 'olu', p.connected ? '' : 'uzak', o.cls || ''].join(' ');
    const inner = `${drawing(HOUSES[(i * 2 + (i >> 2)) % 3], i)}<span class="ad">${o.mark ? '<i class="nokta"></i>' : ''}<span><span class="isim">${esc(p.name)}</span>${o.sub ? `<span class="alt-yazi">${o.sub}</span>` : ''}</span></span>`;
    return o.act
      ? `<button id="ev-${p.id}" class="${cls}" data-do="${o.act}" data-id="${p.id}" aria-pressed="${/secili/.test(o.cls || '')}">${inner}</button>`
      : `<div id="ev-${p.id}" class="${cls}">${inner}</div>`;
  });
  for (let i = ps.length; i % cols || i < cols; i++) cells.push(`<div class="ev agacli">${drawing(TREES[i % 2], 0)}<span class="ad"></span></div>`);
  return `<div class="village ${cols === 4 ? 'kalabalik' : ''}">${cells.join('')}</div>`;
}

const btn = (act, text, attrs = '') => `<button class="btn" data-do="${act}" ${attrs}>${text}</button>`;
const alt = (act, text, attrs = '') => `<button class="btn alt" data-do="${act}" ${attrs}>${text}</button>`;
const clock = () => (state.deadline ? '<div class="clock" data-live role="timer" aria-label="Kalan süre"></div>' : '');

function bar() {
  const showCard = state.me?.role && !['reveal', 'over'].includes(state.phase);
  return `<div class="bar">
    <span class="code">${isTable ? 'Vampir Köylü' : state.code}</span><span class="grow"></span>
    <button class="chip" data-do="voice" aria-pressed="${voiceOn()}">${!voiceOn() ? 'Ses kapalı' : Narrator.unlocked ? 'Ses açık' : 'Sesi başlat'}</button>
    ${showCard ? `<button class="chip tut" data-hold aria-label="Rol kartın, görmek için basılı tut">${state.me.alive ? 'Kartım' : 'Roller'}</button>` : ''}
  </div>`;
}
function head(title, text, big) {
  return `${bar()}<div class="phase"><div><h2>${title}</h2>${text ? `<p class="${big ? 'duyuru' : ''}">${text}</p>` : ''}</div>${clock()}</div>`;
}
/** Muhtara: kopan oyuncular ve evreyi geçme. */
function hostTools(label) {
  if (!isHost()) return '';
  const away = state.players.filter((p) => p.alive && !p.connected);
  return away.map((p) => `<div class="uyari"><span>${esc(p.name)} bağlı değil.</span><button data-do="kick" data-id="${p.id}">Oyundan çıkar</button></div>`).join('') +
    (label ? alt('next', label) : '');
}
const waiting = () => `${state.acted.done} / ${state.acted.total} kişi hazır`;

const screens = {
  home() {
    const saved = esc(store.get('ad') || '');
    return `
    <div class="kapak"><div class="ay"></div><h1>Vampir<br>Köylü</h1>${coverVillage()}</div>
    ${urlCode
      ? `<p><b>${urlCode}</b> köyüne davetlisin. Adını yaz, içeri gir.</p>`
      : '<p>Aynı masada oynanır, anlatıcılığı telefon yapar. Herkes kendi telefonundan girer, kimse oyunun dışında kalmaz.</p>'}
    <div class="field"><label for="ad">Adın</label><input id="ad" maxlength="14" autocomplete="nickname" enterkeyhint="done" value="${saved}" placeholder="Örneğin Zeynep"></div>
    ${urlCode
      ? `${btn('join', 'Köye gir')}<button class="link" data-do="other">Başka bir köye gir ya da yeni köy kur</button>`
      : `${btn('create', 'Yeni köy kur')}
        <div class="field"><label for="kod">Arkadaşın köy kurduysa</label><div class="kod-giris">
          <input id="kod" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" placeholder="4 harfli kod">
          <button class="btn alt" data-do="join">Köye gir</button></div></div>`}
    ${howTo()}`;
  },

  /** Köyü kuranın ilk gördüğü ekran. Lobiden de dönülebilir. */
  setup() {
    const s = state.settings;
    return `<div><h2>Oyunu kur</h2><p style="margin-top:.5rem">Kuralları sen belirle. Oyun başlayana kadar değiştirebilirsin.</p></div>
    <div class="ayar"><h3>Kim kaç kişi olsun?</h3>
      ${stepper('vampires', 'Vampir', s.vampires ? '' : 'Kişi sayısına göre ayarlanır')}
      ${stepper('doktor', 'Doktor', 'Her gece birini korur')}
      ${stepper('gozcu', 'Gözcü', 'Her gece birinin vampir olup olmadığını öğrenir')}
      ${stepper('soytari', 'Soytarı', 'Kovulursa tek başına kazanır')}
      <div class="satir"><span>Köylü</span><b>Geri kalan herkes</b></div>
      <p class="not">Bu rollerle en az <b>${state.needed} kişi</b> gerekir.</p></div>
    <div class="ayar"><h3>Süreler</h3>
      <div class="tempo">${PACES.map(([name, t], i) => `<button data-do="pace" data-v="${i}" aria-pressed="${Object.keys(t).every((k) => t[k] === s[k])}">${name}</button>`).join('')}</div>
      ${stepper('introSeconds', 'İlk tartışma', 'Vampirler uyanmadan önce')}
      ${stepper('daySeconds', 'Tartışma', 'Her sabah')}
      ${stepper('voteSeconds', 'Oylama', '')}
      ${stepper('nightSeconds', 'Gece', '')}</div>
    <div class="ayar"><h3>Kurallar</h3>
      ${toggle('revealRoles', 'Ölenin rolü açıklansın', s.revealRoles ? 'Herkes ölenin ne olduğunu öğrenir' : 'Roller oyun sonuna kadar sır kalır')}
      ${toggle('revote', 'Eşitlikte tekrar oylansın', s.revote ? 'Eşit kalanlar arasında bir kez daha oy verilir' : 'Eşitlikte kimse kovulmaz')}
      ${toggle('openVotes', 'Oylar açık olsun', s.openVotes ? 'Kimin kime oy verdiği sonuçla birlikte görünür' : 'Yalnızca oy sayıları görünür, kim kime verdi oyun sonunda açılır')}
      ${toggle('calmFirstNight', 'İlk gece kimse ölmesin', 'Kimse oyuna başlamadan elenmez')}</div>
    <div class="dock">${btn('setupDone', state.players.length > 1 ? 'Tamam, köye dön' : 'Tamam, arkadaşlarını çağır')}</div>`;
  },

  lobby() {
    if (setupOpen && isHost()) return screens.setup();
    const n = state.players.length;
    const need = state.needed - n;
    const host = isHost();
    const url = `${location.host}/o/${state.code}`;
    if (isTable) {
      return `${bar()}<div class="davet"><img src="/qr/${state.code}.svg" alt="Köye giriş QR kodu"><div>
        <p class="duyuru">Kamerayla okut, adını yaz, köye gir.</p><div class="buyuk-kod">${state.code}</div><p>${esc(url)}</p></div></div>${village()}`;
    }
    return `${bar()}
    <div class="davet"><img src="/qr/${state.code}.svg" alt="Köye giriş QR kodu"><div>
      <p>Arkadaşların okutsun ya da bu kodu yazsın</p><div class="buyuk-kod">${state.code}</div>
      <button class="link" data-do="share">Linki gönder</button></div></div>
    <h3>Köyde ${n} kişi var</h3>
    ${village((p) => ({
      act: host && p.id !== state.me.id ? 'kick' : '',
      sub: !p.connected ? 'bağlı değil' : p.id === state.hostId ? 'muhtar' : '',
    }))}
    <div><h3>Bu oyunun kuralları</h3>${rulesSummary(n)}</div>
    ${host ? `${alt('setup', 'Kuralları değiştir')}
      <p class="soft">Büyük ekran için bir tablet, bilgisayar ya da televizyonda aç:<br><b>${esc(location.host)}/masa/${state.code}</b></p>` : ''}
    ${howTo()}<button class="link" data-do="leave">Köyden ayrıl</button>
    <div class="dock">${host ? btn('start', need > 0 ? `${need} kişi daha gerek` : 'Oyunu başlat', need > 0 ? 'disabled' : '') : '<p>Muhtarın başlatması bekleniyor</p>'}</div>`;
  },

  reveal() {
    if (isTable) return `${head('Roller dağıtıldı', state.say.text, true)}<p class="duyuru">${waiting()}</p>${village((p) => ({ sub: p.acted ? 'hazır' : '' }))}`;
    return `${head('Rolün hazır', 'Telefonu kendine çevir. Kart yalnızca basılı tutarken açık kalır.')}
    <button class="kart" data-hold><span class="gotik" style="font-size:2.5rem">Basılı tut</span><span>Rolünü görmek için</span></button>
    <div class="dock">${state.me.ready ? `<p>${waiting()}</p>` : btn('ready', 'Rolümü gördüm', seenRole ? '' : 'disabled')}${hostTools(state.me.ready ? 'Beklemeden başlat' : '')}</div>`;
  },

  night() {
    const title = `${state.round}. gece`;
    if (isTable) return `${head(title, state.say.text, true)}<p class="duyuru">${waiting()}</p>${village()}`;
    const me = state.me;
    if (!me.alive) return ghost(title);
    const mates = Object.fromEntries(me.mates.map((m) => [m.id, m.pick]));
    const picks = Object.values(mates);
    // Onaydan sonra herkeste iki satır yazar; gözcününki uzaktan farklı görünmez.
    const done = me.role === 'gozcu' && me.notes.length ? me.notes[me.notes.length - 1] : 'Seçimin alındı.';
    return `${head(title, NIGHT_ASK[me.role])}
    ${village((p) => ({
      act: p.alive && !me.confirmed ? 'select' : '',
      cls: me.pick === p.id ? 'secili' : '',
      mark: p.id in mates,
      sub: p.id === me.id ? 'sen' : p.id === me.lastProtected ? 'dün korudun' : picks.includes(p.id) ? 'ortağın seçti' : '',
    }))}
    <div class="dock">${me.confirmed ? `<p><b>${esc(done)}</b><br>${waiting()}</p>` : btn('confirm', me.pick ? `${nameOf(me.pick)}, onayla` : 'Bir eve dokun', me.pick ? '' : 'disabled')}${me.confirmed ? hostTools('') : ''}</div>`;
  },

  dawn() {
    return `${head('Sabah oldu', state.say.text, true)}${village((p) => ({ cls: p.id === state.spotlight ? 'odak' : '', sub: roleTag(p) }))}
    ${isTable ? '' : `<div class="dock">${isHost() ? btn('next', 'Tartışmaya geç') : '<p>Birazdan tartışma başlıyor</p>'}</div>`}`;
  },

  day() {
    const need = Math.floor(state.acted.total / 2) + 1;
    const intro = state.round === 0; // ilk geceden önceki tartışma
    const title = intro ? 'Gün batmadan' : 'Köy meydanı';
    const text = intro ? 'Vampirler henüz uyanmadı. Konuşun, birbirinizi tartın.' : 'Konuşun, sorun, savunun. Kim vampir?';
    const v = village((p) => ({ sub: p.acted ? 'hazır' : roleTag(p) }));
    if (isTable) return `${head(title, text, true)}${v}`;
    const me = state.me;
    return `${head(title, text)}${v}
    <div class="dock"><p>${intro ? 'Gece' : 'Oylama'} için ${state.acted.done} / ${need} kişi hazır</p>
      ${me.alive ? (me.ready ? alt('ready', 'Vazgeç, biraz daha konuşalım') : btn('ready', intro ? 'Geceye geç' : 'Oylamaya geç')) : '<p>Hayaletsin, sus ve izle.</p>'}
      ${isHost() ? `<div class="pair">${alt('extend', '30 saniye ekle')}${alt('next', 'Konuşmayı bitir')}</div>${hostTools('')}` : ''}</div>`;
  },

  vote() {
    const me = state.me;
    const second = state.runoff;
    const title = second ? 'İkinci oylama' : 'Oylama';
    const can = (p) => !second || second.includes(p.id);
    if (isTable || !me.alive) {
      return `${head(title, isTable ? state.say.text : 'Hayaletler oy veremez.', isTable)}${village((p) => ({ cls: second && can(p) ? 'odak' : '', sub: p.acted ? 'oy verdi' : roleTag(p) }))}
        ${isTable ? '' : `<div class="dock"><p>${state.acted.done} / ${state.acted.total} kişi oy verdi</p>${hostTools('Oylamayı bitir')}</div>`}`;
    }
    return `${head(title, (second ? `Oylar eşit çıktı: ${second.map(nameOf).join(', ')}. ` : '') + 'Kim köyden kovulsun? ' + (state.settings.openVotes ? 'Oylar sonuçla birlikte açılacak.' : 'Oyunu kimse görmeyecek.'))}
    ${village((p) => ({
      act: p.alive && p.id !== me.id && !me.confirmed && can(p) ? 'select' : '',
      cls: me.pick === p.id ? 'secili' : second && can(p) ? 'odak' : '',
      sub: p.acted ? 'oy verdi' : p.id === me.id ? 'sen' : roleTag(p),
    }))}
    <div class="dock">${me.confirmed
      ? `<p><b>Oyun: ${me.pick === 'bos' ? 'boş' : nameOf(me.pick)}</b><br>${state.acted.done} / ${state.acted.total} kişi oy verdi</p>${hostTools('Oylamayı bitir')}`
      : `<div class="pair">${alt('select', me.pick === 'bos' ? 'Boş oy seçildi' : 'Boş oy', 'data-id="bos"')}${btn('confirm', me.pick ? 'Oyu ver' : 'Bir eve dokun', me.pick ? '' : 'disabled')}</div>`}</div>`;
  },

  verdict() {
    return `${head('Karar', state.say.text, true)}
    ${village((p) => ({ cls: p.id === state.spotlight ? 'odak' : '', sub: tally(p.id) || roleTag(p) }))}
    ${isTable ? '' : `${state.settings.openVotes ? `<h3>Kim kime oy verdi</h3>${ballots(state.votes)}${state.firstVotes ? `<h3>İlk oylama (eşitlik)</h3>${ballots(state.firstVotes)}` : ''}` : '<p>Oylar kapalı. Kimin kime oy verdiği oyun sonunda açılır.</p>'}<div class="dock">${isHost() ? btn('next', 'Geceye geç') : '<p>Birazdan gece oluyor</p>'}</div>`}`;
  },

  over() {
    const title = { koy: 'Köylüler kazandı', vampir: 'Vampirler kazandı', soytari: 'Soytarı kazandı' }[state.winner];
    const nose = state.bestNose;
    return `${head(title, state.say.text, true)}
    ${nose ? `<p>Köyün en iyi burnu <b>${nameOf(nose.id)}</b>: ${nose.guesses} tahminin ${nose.hits} tanesinde vampiri buldu.</p>` : ''}
    ${village((p) => ({ sub: ROLES[p.role][0] }))}
    ${isTable ? '' : `<div><h3>Gecelerin özeti</h3>${state.history.map(roundLog).join('')}</div>
    <button class="link" data-do="leave">Köyden ayrıl</button>
    <div class="dock">${isHost() ? btn('again', 'Aynı köyle yeni el') : '<p>Yeni eli muhtar başlatır</p>'}</div>`}`;
  },
};

const roleTag = (p) => (!p.alive && p.role ? ROLES[p.role][0] : '');
function tally(id) {
  const n = (state.votes || []).filter((v) => v.target === id).length;
  return n ? `${n} oy` : '';
}
const ballots = (votes) => `<ul class="oylar">${(votes || []).map((v) => `<li><span>${nameOf(v.voter)}</span><b>${v.target ? nameOf(v.target) : 'boş'}</b></li>`).join('')}</ul>`;
function roundLog(r) {
  const bits = [];
  if (!r.bitten) bits.push('Vampirler kimseyi ısırmadı.');
  else if (r.protected.includes(r.bitten)) bits.push(`Vampirler <b>${nameOf(r.bitten)}</b> evine girdi ama doktor oradaydı.`);
  else bits.push(`Vampirler <b>${nameOf(r.bitten)}</b> evine girdi.`);
  const guarded = r.protected.filter((id) => id !== r.bitten);
  if (guarded.length) bits.push(`Doktorun koruduğu: ${guarded.map(nameOf).join(', ')}.`);
  if (r.checked.length) bits.push(`Gözcünün baktığı: ${r.checked.map(nameOf).join(', ')}.`);
  if (r.votes.length) bits.push(r.hanged ? `Gündüz kovulan: <b>${nameOf(r.hanged)}</b>.` : 'Gündüz kimse kovulmadı.');
  if (r.firstVotes) bits.push('Oylar eşit çıktığı için ikinci kez oylandı.');
  return `<div class="gece"><b>${r.round}. gece</b><p>${bits.join(' ')}</p>${r.votes.length ? `<details><summary>Oyları göster</summary>${r.firstVotes ? `<b>İlk oylama</b>${ballots(r.firstVotes)}<b>İkinci oylama</b>` : ''}${ballots(r.votes)}</details>` : ''}</div>`;
}
function ghost(title) {
  return `${head(title, 'Artık hayaletsin. Rolleri görmek için üstteki Roller düğmesine basılı tut, ama kimseye belli etme.')}${village((p) => ({ sub: roleTag(p) }))}
  <div class="dock"><p>${waiting()}</p>${hostTools('')}</div>`;
}
function toggle(key, label, hint) {
  return `<button class="satir" role="switch" aria-checked="${state.settings[key]}" data-do="toggle" data-v="${key}"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><span class="salter"></span></button>`;
}
function clockText(sec) {
  if (!sec) return 'Yok';
  if (sec < 60) return `${sec} sn`;
  return sec % 60 ? `${Math.floor(sec / 60)} dk ${sec % 60} sn` : `${sec / 60} dk`;
}
function stepper(key, label, hint) {
  const v = state.settings[key];
  const list = TIMES[key] || Array.from({ length: COUNTS[key] + 1 }, (_, i) => i);
  const down = list.filter((x) => x < v).pop();
  const up = list.find((x) => x > v);
  const text = TIMES[key] ? clockText(v) : key === 'vampires' && !v ? 'Otomatik' : v || 'Yok';
  const b = (to, sign, say) => `<button data-do="step" data-id="${key}" data-v="${to}" ${to === undefined ? 'disabled' : ''} aria-label="${label}: ${say}">${sign}</button>`;
  return `<div class="satir"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><span class="adim">${b(down, '−', 'azalt')}<span aria-live="polite">${text}</span>${b(up, '+', 'artır')}</span></div>`;
}
/** Lobide herkes hangi kurallarla oynanacağını görsün. */
function rulesSummary(n) {
  const s = state.settings;
  const v = state.vampires;
  const rest = n - v - s.doktor - s.gozcu - s.soytari;
  const who = [[v, 'vampir'], [s.doktor, 'doktor'], [s.gozcu, 'gözcü'], [s.soytari, 'soytarı'], [rest, 'köylü']]
    .filter(([c]) => c > 0).map(([c, name]) => `${c} ${name}`).join(', ');
  return `<ul class="oylar">
    <li><span>Roller</span><b>${n < state.needed ? `en az ${state.needed} kişi gerek` : who}</b></li>
    <li><span>İlk tartışma</span><b>${s.introSeconds ? clockText(s.introSeconds) : 'yok'}</b></li>
    <li><span>Tartışma</span><b>${clockText(s.daySeconds)}</b></li>
    <li><span>Oylama</span><b>${clockText(s.voteSeconds)}</b></li>
    <li><span>Gece</span><b>en çok ${clockText(s.nightSeconds)}</b></li>
    <li><span>Ölenin rolü</span><b>${s.revealRoles ? 'açıklanır' : 'gizli kalır'}</b></li>
    <li><span>Eşitlikte</span><b>${s.revote ? 'tekrar oylanır' : 'kimse kovulmaz'}</b></li>
    <li><span>Oylar</span><b>${s.openVotes ? 'açık' : 'kapalı'}</b></li>
    ${s.calmFirstNight ? '<li><span>İlk gece</span><b>kimse ölmez</b></li>' : ''}</ul>`;
}
function coverVillage() {
  return `<div class="village" aria-hidden="true">${[0, 't', 1].map((k, i) => `<div class="ev">${drawing(k === 't' ? TREES[0] : HOUSES[k], i)}<span class="ad" style="min-height:1rem"></span></div>`).join('')}</div>`;
}
function howTo() {
  return `<details id="nasil"><summary>Nasıl oynanır?</summary><div>
    <ol><li>Herkes gizlice bir rol alır. Az sayıda kişi vampir, gerisi köylüdür.</li>
    <li>İlk gece gelmeden önce kısa bir tartışma olur. Kimse ölmez, oy verilmez.</li>
    <li>Gece herkes telefonundan bir ev seçer. Köylüler de seçim yapar, böylece kimin ekrana dokunduğu bir şey anlatmaz.</li>
    <li>Sabah kimin öldüğü açıklanır. Yüz yüze tartışırsınız.</li>
    <li>Herkes oy verir, en çok oyu alan köyden kovulur. Eşitlikte ne olacağını köyü kuran seçer.</li>
    <li>Bütün vampirler giderse köy kazanır. Vampirler kalanların yarısına ulaşırsa vampirler kazanır.</li></ol>
    <dl>${Object.values(ROLES).map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl></div></details>`;
}

function renderCard() {
  const me = state?.me;
  let html = '';
  if (me?.role) {
    const [name, text] = ROLES[me.role];
    const mates = me.mates.map((m) => nameOf(m.id));
    html = me.ghost
      ? `<h2>Roller</h2><ul>${me.ghost.map((g) => `<li>${nameOf(g.id)}: ${ROLES[g.role][0]}</li>`).join('')}</ul>`
      : `<p>Rolün</p><div class="gotik rol">${name}</div><p>${text}</p>
        ${me.role === 'vampir' ? `<p><b>${mates.length ? `Diğer vampir: ${mates.join(', ')}` : 'Tek vampir sensin.'}</b></p>` : ''}
        ${me.notes.length ? `<ul>${me.notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  }
  $('#card').innerHTML = html;
}

function render() {
  const phase = state ? state.phase : 'home';
  document.body.dataset.phase = phase;
  if (state?.winner) document.body.dataset.win = state.winner;
  else delete document.body.dataset.win;
  document.body.classList.toggle('masa', isTable && !!state);
  if (!state && (isTable || (seat && (!urlCode || urlCode === seat.code))) && !render.waited) {
    // Köye dönülürken ana sayfa bir an görünüp kaybolmasın.
    $('#app').innerHTML = '<p>Köye bağlanılıyor…</p>';
    return;
  }
  const next = document.createElement('main');
  next.id = 'app';
  next.innerHTML = screens[phase]();
  morphdom($('#app'), next, {
    onBeforeElUpdated(from, to) {
      if (from.hasAttribute('data-live') && to.hasAttribute('data-live')) return false;
      if (from.tagName === 'INPUT' && from.id === to.id) return false;
      if (from.tagName === 'DETAILS' && from.open) to.open = true;
      return !from.isEqualNode(to);
    },
  });
  if (!document.body.classList.contains('acik')) renderCard();
  tick();
}

function tick() {
  const el = $('.clock');
  if (!el || !state?.deadline) return;
  const left = Math.max(0, Math.ceil((state.deadline - Date.now() - offset) / 1000));
  const text = left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : String(left);
  if (el.textContent !== text) el.textContent = text;
  const last = left <= 10 && (state.phase === 'vote' || state.phase === 'day');
  el.classList.toggle('son', last);
  if (left === 10 && lastTick !== state.deadline && last) {
    lastTick = state.deadline;
    navigator.vibrate?.(60);
    if (voiceOn()) Narrator.say([{ t: 'On saniye kaldı.' }]);
  }
}
setInterval(tick, 250);

// ---------- dokunuşlar ----------

async function enter(event, data) {
  const name = $('#ad').value.trim();
  if (!name) { $('#ad').focus(); return toast('Önce adını yaz.'); }
  store.set('ad', name);
  const r = await send(event, { name, ...data });
  if (r.error) return;
  setSeat({ code: r.code, token: r.token });
  urlCode = r.code;
  history.replaceState(null, '', `/o/${r.code}`);
}

function setRule(patch) {
  Object.assign(state.settings, patch);
  render();
  rulesInFlight++;
  send('settings', patch).then(() => { rulesInFlight--; if (state) render(); });
}

const actions = {
  create() {
    setupOpen = true;
    let settings = null;
    try { settings = JSON.parse(store.get('ayar')); } catch { /* bozuk kayıt */ }
    return enter('create', { settings });
  },
  setup() { setupOpen = true; render(); window.scrollTo(0, 0); },
  setupDone() { setupOpen = false; render(); window.scrollTo(0, 0); },
  join() {
    const code = urlCode || cleanCode($('#kod').value);
    if (code.length !== 4) { $('#kod').focus(); return toast('4 harfli köy kodunu yaz.'); }
    return enter('join', { code });
  },
  other: goHome,
  leave() {
    const playing = state.me?.alive && !['lobby', 'over'].includes(state.phase);
    if (!confirm(playing ? 'Ayrılırsan bu elde ölmüş sayılırsın. Köyden ayrılalım mı?' : 'Köyden ayrılalım mı?')) return;
    setSeat(null);
    send('leave');
    goHome();
  },
  kick(d) { if (confirm(`${player(d.id)?.name} köyden çıkarılsın mı?`)) return send('kick', { target: d.id }); },
  share: async () => {
    const url = `${location.origin}/o/${state.code}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Vampir Köylü', text: 'Köye gel:', url });
      else { await navigator.clipboard.writeText(url); toast('Link kopyalandı.'); }
    } catch (e) {
      if (e.name !== 'AbortError') toast(url);
    }
  },
  voice() {
    // Tarayıcı sesi bu dokunuşla açtıysa kapatma, başlat.
    const on = justUnlocked || !voiceOn();
    voicePref = on ? 'acik' : 'kapali';
    store.set('ses', voicePref);
    if (!on) Narrator.stop();
    else {
      Narrator.say(state.say.text ? state.say.parts : [{ t: 'Merhaba. Bu akşam köyün anlatıcısı benim.' }]);
    }
    render();
  },
  step: (d) => setRule({ [d.id]: Number(d.v) }),
  pace: (d) => setRule(PACES[d.v][1]),
  toggle: (d) => setRule({ [d.v]: !state.settings[d.v] }),
  select(d) {
    // Sunucu uzakta olabilir: dokunuş hemen görünsün, sunucu reddederse geri alınır.
    const before = state.me.pick;
    state.me.pick = d.id;
    render();
    send('select', { target: d.id }).then((r) => {
      if (r.error && state?.me?.pick === d.id) { state.me.pick = before; render(); }
    });
  },
  next: () => send('next', { step: state.say.id }),
};
for (const e of ['start', 'again', 'ready', 'confirm', 'extend']) actions[e] = () => send(e);

document.addEventListener('click', async (e) => {
  justUnlocked = !Narrator.unlocked;
  Narrator.unlock();
  if (justUnlocked && state) render();
  const b = e.target.closest('[data-do]');
  if (!b || b.disabled || busy) return;
  busy = true;
  try { await actions[b.dataset.do](b.dataset); } finally { busy = false; }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'kod' || (e.target.id === 'ad' && urlCode)) actions.join();
});

function openCard() {
  document.body.classList.add('acik');
}
function closeCard() {
  if (!document.body.classList.contains('acik')) return;
  document.body.classList.remove('acik');
  if (state?.phase === 'reveal') seenRole = true;
  if (state) render();
}
document.addEventListener('pointerdown', (e) => { if (e.target.closest('[data-hold]')) openCard(); });
for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, closeCard);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-hold]')) e.preventDefault(); });
document.addEventListener('keydown', (e) => {
  if ((e.key === ' ' || e.key === 'Enter') && e.target.closest?.('[data-hold]')) { e.preventDefault(); openCard(); }
});
document.addEventListener('keyup', closeCard);

setTimeout(() => { render.waited = true; if (!state) render(); }, 5000);
render();
