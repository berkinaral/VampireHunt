/* Anlatıcı: cümleleri Türkçe okur, evre geçişinde çan çalar. */
const Narrator = (() => {
  let ctx = null;
  let voice = null;
  let unlocked = false;
  const synth = window.speechSynthesis;

  function findVoice() {
    const tr = synth ? synth.getVoices().filter((v) => /^tr/i.test(v.lang)) : [];
    voice = tr.find((v) => v.localService) || tr[0] || null;
  }
  if (synth) {
    findVoice();
    synth.addEventListener?.('voiceschanged', findVoice);
  }

  /** Tarayıcılar sesi ancak bir dokunuştan sonra açar. */
  function unlock() {
    if (unlocked) return;
    unlocked = true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) ctx = new AC();
    ctx?.resume();
    if (synth) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      synth.speak(u);
    }
  }

  function bell(phase) {
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();
    const base = { night: 98, dawn: 392, day: 440, vote: 196, verdict: 147, over: 262 }[phase] || 220;
    [1, 2.76, 5.4].forEach((ratio, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      osc.frequency.value = base * ratio;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.28 / (i * 2 + 1), t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 2.2 / (i + 1));
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 2.3);
    });
  }

  function say(text, phase) {
    if (phase) bell(phase);
    if (!synth || !text) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'tr-TR';
    if (voice) u.voice = voice;
    u.rate = 0.95;
    u.pitch = 0.85;
    setTimeout(() => synth.speak(u), phase ? 700 : 50);
  }

  return {
    unlock,
    say,
    stop: () => synth?.cancel(),
    get unlocked() { return unlocked; },
    get hasTurkish() { return !!voice; },
  };
})();
