"""Anlatıcı kayıtlarını üretir: python3 scripts/ses.py MODEL_KLASÖRÜ WHISPER_KLASÖRÜ

Ses modeli: Supertonic 3 (sherpa-onnx paketi). Her kayıt konuşma tanımadan geçirilir,
yanlış okunan yeniden üretilir. Var olan kayıtlara dokunmaz; ses değişecekse public/ses silinir.
"""
import difflib, hashlib, json, os, re, subprocess, sys
import numpy as np, sherpa_onnx as so

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "ses")
SID = int(os.environ.get("SES", 6))
D, W = sys.argv[1] + "/", sys.argv[2] + "/turbo-"
tts = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(num_threads=2, supertonic=so.OfflineTtsSupertonicModelConfig(
    duration_predictor=D + "duration_predictor.int8.onnx", text_encoder=D + "text_encoder.int8.onnx",
    vector_estimator=D + "vector_estimator.int8.onnx", vocoder=D + "vocoder.int8.onnx",
    tts_json=D + "tts.json", unicode_indexer=D + "unicode_indexer.bin", voice_style=D + "voice.bin"))))
asr = so.OfflineRecognizer.from_whisper(encoder=W + "encoder.int8.onnx", decoder=W + "decoder.int8.onnx",
                                        tokens=W + "tokens.txt", language="tr", num_threads=2)
SR = tts.sample_rate

def low(s): return s.replace("I", "ı").replace("İ", "i").lower()
def plain(s): return " ".join(re.sub(r"[^\w ]", " ", low(s)).split())
def ratio(a, b): return difflib.SequenceMatcher(None, plain(a), plain(b)).ratio()

def speak(text, speed):
    g = so.GenerationConfig(); g.sid = SID; g.num_steps = 20; g.speed = speed; g.extra = {"lang": "tr"}
    x = np.array(tts.generate(text, g).samples, dtype=np.float32)
    loud = np.where(np.abs(x) > 0.003)[0]  # baştaki ve sondaki boşluğu at
    return x[max(0, loud[0] - int(.03 * SR)): loud[-1] + int(.15 * SR)]

def hear(x):
    x = np.concatenate([x, np.zeros(SR // 2, dtype=np.float32)])  # sessizlik olmazsa son heceyi duymuyor
    s = asr.create_stream(); s.accept_waveform(SR, x); asr.decode_stream(s); return s.result.text.strip()

def save(x, key):
    f = hashlib.sha1(f"{SID}|{key}".encode()).hexdigest()[:10] + ".mp3"
    x = x * min(6, .085 / np.sqrt(np.mean(x[np.abs(x) > .01] ** 2)))  # hepsi aynı yükseklikte
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", "-af",
                    "highpass=f=60,alimiter=limit=0.9:level=false,afade=t=in:d=0.01,areverse,afade=t=in:d=0.05,areverse",
                    "-ar", "44100", "-b:a", "64k", os.path.join(OUT, f)], input=x.astype(np.float32).tobytes(), check=True)
    return f

os.makedirs(OUT, exist_ok=True)
path = os.path.join(OUT, "liste.json")
book = json.load(open(path)) if os.path.exists(path) else {"cumle": {}, "ad": {}}
def write(): json.dump(book, open(path, "w"), ensure_ascii=False, indent=0, sort_keys=True)

lines = json.loads(subprocess.check_output(["node", "-p", "JSON.stringify(require('./dist/src/narration').allLines())"], cwd=ROOT))
book["cumle"] = {k: v for k, v in book["cumle"].items() if k in lines}
for t in lines:
    if t in book["cumle"]: continue
    best = (0, None, "")
    for _ in range(5):
        x = speak(t, .97); h = hear(x); r = ratio(t, h)
        if r > best[0]: best = (r, x, h)
        if r > .985: break
    book["cumle"][t] = save(best[1], t); write()
    print(f"{best[0]:.2f} {t}" + ("" if best[0] > .985 else f"   <-- {best[2]}"), flush=True)

names = list(dict.fromkeys(open(os.path.join(ROOT, "scripts", "adlar.txt")).read().replace("\n", " ").split()))
todo = [n.replace("_", " ") for n in names if low(n.replace("_", " ")) not in book["ad"]]
gap = np.zeros(int(.7 * SR), dtype=np.float32)
good, tries = {}, {}
for turn in range(4):
    again = []
    for i in range(0, len(todo), 10):
        batch = todo[i:i + 10]; xs = [speak(n + ".", .95) for n in batch]
        heard = [h for h in re.split(r"[.,!?\n]+", hear(np.concatenate([y for x in xs for y in (x, gap)]))) if h.strip()]
        for n, x in zip(batch, xs):
            r = max([ratio(n, h) for h in heard] or [0])
            if r > tries.get(n, (0,))[0]: tries[n] = (r, x)
            if r >= .8: book["ad"][low(n)] = save(x, n)
            else: again.append(n)
        write()
    print("tur", turn, "kalan", len(again), again[:60], flush=True)
    todo = again
# Tanıyıcının yazımı tutmasa da yakın okunanları al, gerçekten uzak olanları atla.
for n in todo:
    r, x = tries.get(n, (0, None))
    if r >= .6: book["ad"][low(n)] = save(x, n)
    else: print("atlandı", n, round(r, 2))
write()
kept = {*book["cumle"].values(), *book["ad"].values()}
for f in os.listdir(OUT):
    if f.endswith(".mp3") and f not in kept: os.remove(os.path.join(OUT, f))
print(len(book["cumle"]), "cümle", len(book["ad"]), "ad")
