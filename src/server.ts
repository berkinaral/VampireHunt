import { createServer } from 'http';
import { networkInterfaces } from 'os';
import path from 'path';
import express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import QRCode from 'qrcode';
import { Server, Socket } from 'socket.io';
import { Game, GameError } from './game';

const ROOT = path.join(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;

// Karışan harfler (I, O, Q, W, X) ve rakamlar yok: kodu sesli söylemek kolay olsun.
const LETTERS = 'ABCDEFGHJKLMNPRSTUVYZ';
const MAX_ROOMS = 2000;
const EMPTY_ROOM_MS = 30 * 60_000;

const rooms = new Map<string, Game>();

const app = express();
app.set('trust proxy', 1);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        connectSrc: ["'self'", 'ws:', 'wss:'],
        // Evde yerel ağdan http ile oynanabilsin.
        upgradeInsecureRequests: null,
      },
    },
    crossOriginOpenerPolicy: false,
    originAgentCluster: false,
  }),
);
app.use(compression());
app.get('/health', (_req, res) => { res.json({ status: 'healthy', rooms: rooms.size }); });
app.get('/morphdom.js', (_req, res) => res.sendFile(path.join(ROOT, 'node_modules/morphdom/dist/morphdom-umd.min.js')));

app.get('/qr/:code.svg', async (req, res) => {
  const code = req.params.code.toUpperCase();
  if (!rooms.has(code)) return void res.sendStatus(404);
  let host = req.get('host') ?? '';
  // Bilgisayarda localhost ile açıldıysa telefonlar için yerel ağ adresini ver.
  if (/^(localhost|127\.)/.test(host)) host = `${lanAddress() ?? 'localhost'}:${PORT}`;
  const svg = await QRCode.toString(`${req.protocol}://${host}/o/${code}`, {
    type: 'svg', margin: 1, color: { dark: '#1b1838', light: '#ffffff' },
  });
  res.type('svg').set('Cache-Control', 'no-store').send(svg);
});

// Kayıtların adı içeriğine bağlıdır, tarayıcı bir daha sormasın.
app.use('/ses', (req, res, next) => {
  if (req.path.endsWith('.mp3')) res.set('Cache-Control', 'public, max-age=31536000, immutable');
  next();
}, express.static(path.join(PUBLIC, 'ses'), { cacheControl: false, fallthrough: false }));
app.use(express.static(PUBLIC));
app.get(['/o/:code', '/masa/:code'], (_req, res) => res.sendFile(path.join(PUBLIC, 'index.html')));
app.use((_req, res) => res.redirect('/'));

const http = createServer(app);
const io = new Server(http, { maxHttpBufferSize: 10_000, pingInterval: 10_000, pingTimeout: 8_000 });

interface Seat { game: Game; playerId: string | null } // playerId yoksa masa ekranı
const seats = new Map<string, Seat>(); // socket.id -> yer

function broadcast(game: Game): void {
  for (const [sid, seat] of seats) {
    if (seat.game === game) io.to(sid).emit('state', game.viewFor(seat.playerId));
  }
}

function sit(socket: Socket, game: Game, playerId: string | null): void {
  stand(socket);
  if (playerId) {
    // Aynı oyuncu başka sekmede açıksa eskisi kapanır.
    for (const [sid, seat] of seats) {
      if (seat.game === game && seat.playerId === playerId) {
        seats.delete(sid);
        io.to(sid).emit('gone', 'Oyun başka bir sekmede açıldı.');
      }
    }
    game.setConnected(playerId, true);
  } else {
    game.tables++;
  }
  seats.set(socket.id, { game, playerId });
  broadcast(game);
}

function stand(socket: Socket): void {
  const seat = seats.get(socket.id);
  if (!seat) return;
  seats.delete(socket.id);
  if (seat.playerId) seat.game.setConnected(seat.playerId, false);
  else seat.game.tables--;
  broadcast(seat.game);
}

function newCode(): string {
  for (;;) {
    const code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
    if (!rooms.has(code)) return code;
  }
}

function room(code: unknown): Game {
  const game = rooms.get(String(code ?? '').toUpperCase());
  if (!game) throw new GameError('Bu kodla bir köy yok. Kodu kontrol et.');
  return game;
}

type Ack = (r: Record<string, unknown>) => void;

io.on('connection', (socket) => {
  let budget = 40;
  const refill = setInterval(() => { budget = 40; }, 2000);

  /** Hataları tek yerde yakalar ve oyuncuya anlaşılır biçimde döner. */
  const on = (event: string, handler: (data: any) => Record<string, unknown> | void) => {
    socket.on(event, (data: unknown, ack?: unknown) => {
      const reply: Ack = typeof ack === 'function' ? (ack as Ack) : () => {};
      if (budget-- <= 0) return reply({ error: 'Biraz yavaş.' });
      try {
        reply({ ok: true, ...(handler(data && typeof data === 'object' ? data : {}) ?? {}) });
      } catch (e) {
        if (!(e instanceof GameError)) console.error(event, e);
        reply({ error: e instanceof GameError ? e.message : 'Bir şeyler ters gitti. Tekrar dene.' });
      }
    });
  };

  /** Yalnızca köydeki bir oyuncunun yapabileceği işler. */
  const onPlay = (event: string, handler: (game: Game, id: string, data: any) => void) =>
    on(event, (data) => {
      const seat = seats.get(socket.id);
      if (!seat?.playerId) throw new GameError('Bir köyde değilsin. Sayfayı yenile.');
      handler(seat.game, seat.playerId, data);
      seat.game.touchedAt = Date.now();
      broadcast(seat.game);
    });

  on('create', ({ name, settings }) => {
    if (rooms.size >= MAX_ROOMS) throw new GameError('Şu an çok fazla köy var. Biraz sonra dene.');
    const game = new Game(newCode());
    const p = game.addPlayer(name);
    if (settings && typeof settings === 'object') game.updateSettings(p.id, settings);
    rooms.set(game.code, game);
    sit(socket, game, p.id);
    return { code: game.code, token: p.token };
  });

  on('join', ({ code, name }) => {
    const game = room(code);
    const p = game.addPlayer(name);
    sit(socket, game, p.id);
    return { code: game.code, token: p.token };
  });

  on('resume', ({ code, token }) => {
    const game = rooms.get(String(code ?? ''));
    const p = game?.byToken(token);
    if (!game || !p) return { lost: true, open: game?.phase === 'lobby' };
    sit(socket, game, p.id);
    return {};
  });

  on('watch', ({ code }) => { sit(socket, room(code), null); });

  on('leave', () => {
    const seat = seats.get(socket.id);
    if (!seat) return;
    seats.delete(socket.id);
    if (seat.playerId) seat.game.remove(seat.playerId);
    else seat.game.tables--;
    if (!seat.game.players.length) rooms.delete(seat.game.code);
    broadcast(seat.game);
  });

  onPlay('settings', (g, id, d) => g.updateSettings(id, d));
  onPlay('start', (g, id) => g.start(id));
  onPlay('again', (g, id) => g.playAgain(id));
  onPlay('ready', (g, id) => g.ready(id));
  onPlay('select', (g, id, d) => g.select(id, d.target));
  onPlay('confirm', (g, id) => g.confirm(id));
  onPlay('extend', (g, id) => g.extend(id));
  onPlay('next', (g, id, d) => g.next(id, Number(d.step)));
  onPlay('kick', (g, id, d) => {
    g.kick(id, String(d.target));
    evictRemoved(g);
  });

  socket.on('disconnect', () => {
    clearInterval(refill);
    stand(socket);
  });
});

/** Oyundan silinen oyuncunun ekranını ana sayfaya döndürür. */
function evictRemoved(game: Game): void {
  for (const [sid, seat] of seats) {
    if (seat.game === game && seat.playerId && !game.players.some((p) => p.id === seat.playerId)) {
      seats.delete(sid);
      io.to(sid).emit('gone', 'Muhtar seni köyden çıkardı.');
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [code, game] of rooms) {
    try {
      if (game.tick()) broadcast(game);
    } catch (e) {
      console.error('tick', code, e);
    }
    if (game.players.some((p) => p.connected)) game.touchedAt = now;
    else if (!game.players.length || now - game.touchedAt > EMPTY_ROOM_MS) rooms.delete(code);
  }
}, 500);

function lanAddress(): string | undefined {
  return Object.values(networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
}

http.listen(PORT, () => {
  console.log(`Vampir Köylü hazır: http://localhost:${PORT}`);
  const lan = lanAddress();
  if (lan) console.log(`Aynı Wi-Fi'daki telefonlar için: http://${lan}:${PORT}`);
});
