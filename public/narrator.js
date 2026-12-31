/* Anlatıcı: hazır ses kayıtlarını art arda çalar, evre geçişinde çan çalar. */
const Narrator = (() => {
  let ctx = null;
  let book = null; // { cumle: {metin: dosya}, ad: {küçük harfli ad: dosya} }
  let playing = [];
  let turn = 0;
  const clips = new Map(); // dosya -> Promise<AudioBuffer|null>

  /** Tarayıcılar sesi ancak bir dokunuştan sonra açar. */
  function unlock() {
    if (ctx) {
      if (ctx.state !== 'running') ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    // iPhone sessiz moddayken de duyulsun.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    ctx = new AC();
    ctx.resume();
  }

  const loadBook = () => (book ??= fetch('/ses/liste.json').then((r) => r.json()).catch(() => { book = null; return { cumle: {}, ad: {} }; }));

  function clip(file) {
    if (!file) return Promise.resolve(null);
    if (!clips.has(file)) {
      clips.set(file, fetch(`/ses/${file}`)
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then((b) => new Promise((ok, no) => ctx.decodeAudioData(b, ok, no)))
        .catch(() => { clips.delete(file); return null; }));
    }
    return clips.get(file);
  }
  const nameFile = (b, ad) => b.ad[ad.trim().toLocaleLowerCase('tr')];

  /** Konuşacak cihaz kayıtları önceden indirir, evre değişince beklenmez. */
  async function prepare(names = []) {
    if (!ctx) return;
    const b = await loadBook();
    names.forEach((n) => clip(nameFile(b, n)));
    for (const f of Object.values(b.cumle)) await clip(f);
  }

  function bell(phase, at) {
    const base = { night: 98, dawn: 392, day: 440, vote: 196, verdict: 147, over: 262 }[phase] || 220;
    [1, 2.76, 5.4].forEach((ratio, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = base * ratio;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.22 / (i * 2 + 1), at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 2.2 / (i + 1));
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 2.3);
    });
  }

  function stop() {
    turn++;
    playing.forEach((s) => { try { s.stop(); } catch { /* zaten bitti */ } });
    playing = [];
  }

  /** parts: [{t, ad?}]. Kaydı olmayan ad(lar) yerine bir kez "ekranda görüyorsunuz" der. */
  async function say(parts, phase) {
    if (!ctx) return;
    stop();
    const mine = turn;
    if (ctx.state !== 'running') await ctx.resume();
    if (phase) bell(phase, ctx.currentTime);
    const asked = ctx.currentTime;
    const b = await loadBook();
    const names = parts.filter((p) => p.ad);
    const known = names.every((p) => nameFile(b, p.ad));
    const queue = [];
    for (const p of parts) {
      if (!p.ad) queue.push([b.cumle[p.t], 0.35]);
      else if (known) queue.push([nameFile(b, p.ad), 0.22]);
      else if (p === names[0]) queue.push([b.cumle[names.length > 1 ? 'Adlarını ekranda görüyorsunuz.' : 'Adını ekranda görüyorsunuz.'], 0.3]);
    }
    const buffers = await Promise.all(queue.map(([f]) => clip(f)));
    if (mine !== turn) return; // bu arada yeni bir şey söylendi
    let at = Math.max(ctx.currentTime + 0.05, asked + (phase ? 0.8 : 0));
    buffers.forEach((buf, i) => {
      if (!buf) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(at);
      playing.push(src);
      at += buf.duration + (queue[i + 1]?.[1] ?? 0);
    });
    return at - asked;
  }

  return { unlock, say, stop, prepare, get unlocked() { return !!ctx; } };
})();
