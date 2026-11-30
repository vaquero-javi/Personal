// Servidor del Amigo Invisible: API JSON + tiempo real (Server-Sent Events) + archivos estáticos.
// Sin dependencias externas. Los datos se guardan en data/partidas.json.

import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { randomBytes, randomInt } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'partidas.json');
const PUBLIC_DIR = path.join(ROOT, 'public');

const MAX_PLAYERS = 60;
const MAX_NAME = 40;
const MAX_MESSAGE = 1000;
const MAX_MESSAGES_PER_GAME = 5000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// ---------- Persistencia ----------

let games = {};
if (existsSync(DATA_FILE)) {
  try {
    games = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
  } catch (err) {
    console.error('No se pudo leer el archivo de datos:', err.message);
  }
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      const tmp = DATA_FILE + '.tmp';
      await writeFile(tmp, JSON.stringify(games));
      await rename(tmp, DATA_FILE);
    } catch (err) {
      console.error('No se pudieron guardar los datos:', err.message);
    }
  }, 150);
}

// ---------- Utilidades ----------

const newId = () => randomBytes(6).toString('hex');
const newToken = () => randomBytes(24).toString('base64url');

function newCode() {
  for (;;) {
    let code = '';
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    if (!games[code]) return code;
  }
}

function cleanName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- Sorteo ----------

// Asigna a cada participante otro distinto, respetando las restricciones.
// Devuelve { santaId: gifteeId } o null si no hay combinación posible.
function draw(players, exclusions) {
  const ids = players.map((p) => p.id);
  const allowed = new Map(
    ids.map((id) => [id, ids.filter((o) => o !== id && !(exclusions[id] || []).includes(o))])
  );
  if ([...allowed.values()].some((list) => list.length === 0)) return null;

  // Primero los más restringidos: el backtracking encuentra solución mucho antes.
  const order = shuffle(ids).sort((a, b) => allowed.get(a).length - allowed.get(b).length);
  const taken = new Set();
  const result = {};
  let steps = 0;

  function place(i) {
    if (i === order.length) return true;
    if (++steps > 500_000) return false;
    const santa = order[i];
    for (const giftee of shuffle(allowed.get(santa))) {
      if (taken.has(giftee)) continue;
      taken.add(giftee);
      result[santa] = giftee;
      if (place(i + 1)) return true;
      taken.delete(giftee);
      delete result[santa];
    }
    return false;
  }

  return place(0) ? result : null;
}

// ---------- Vista que recibe cada jugador ----------

function publicPlayer(game, p) {
  return { id: p.id, firstName: p.firstName, lastName: p.lastName, isHost: p.id === game.hostId };
}

function countExclusions(game) {
  return Object.values(game.exclusions).reduce((n, list) => n + list.length, 0);
}

function santaOf(game, playerId) {
  return Object.keys(game.assignments).find((s) => game.assignments[s] === playerId) || null;
}

function viewFor(game, me) {
  const isHost = me.id === game.hostId;
  const view = {
    code: game.code,
    status: game.status,
    me: publicPlayer(game, me),
    players: game.players.map((p) => publicPlayer(game, p)),
    exclusionCount: countExclusions(game),
  };
  // Las restricciones concretas solo las ve quien organiza.
  if (isHost) view.exclusions = game.exclusions;

  if (game.status === 'started') {
    const giftee = game.players.find((p) => p.id === game.assignments[me.id]);
    const mySanta = santaOf(game, me.id);
    view.giftee = giftee ? publicPlayer(game, giftee) : null;
    // Nunca se envía la identidad de quien te regala: solo si el mensaje es tuyo o no.
    view.threads = {
      giftee: game.messages
        .filter((m) => m.santaId === me.id)
        .map((m) => ({ id: m.id, mine: m.from === 'santa', text: m.text, at: m.at })),
      santa: mySanta
        ? game.messages
            .filter((m) => m.santaId === mySanta)
            .map((m) => ({ id: m.id, mine: m.from === 'giftee', text: m.text, at: m.at }))
        : [],
    };
  }
  return view;
}

// ---------- Tiempo real ----------

const streams = new Map(); // code -> Set<{ res, playerId }>

function notify(code, playerIds = null) {
  const set = streams.get(code);
  if (!set) return;
  for (const client of set) {
    if (!playerIds || playerIds.includes(client.playerId)) {
      client.res.write('event: update\ndata: {}\n\n');
    }
  }
}

setInterval(() => {
  for (const set of streams.values()) for (const c of set) c.res.write(': ping\n\n');
}, 25_000).unref();

// ---------- HTTP ----------

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(new HttpError(413, 'Petición demasiado grande'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'JSON no válido'));
      }
    });
    req.on('error', reject);
  });
}

function getGame(code) {
  const game = games[String(code).toUpperCase()];
  if (!game) throw new HttpError(404, 'No existe ninguna partida con ese código');
  return game;
}

function auth(game, req, url) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : url.searchParams.get('token');
  const me = token && game.players.find((p) => p.token === token);
  if (!me) throw new HttpError(403, 'Ya no formas parte de esta partida');
  return me;
}

function requireHost(game, me) {
  if (me.id !== game.hostId) throw new HttpError(403, 'Solo quien organiza puede hacer esto');
}

function requireLobby(game) {
  if (game.status !== 'lobby') throw new HttpError(409, 'El sorteo ya se ha hecho');
}

function readNames(body) {
  const firstName = cleanName(body.firstName);
  const lastName = cleanName(body.lastName);
  if (!firstName || !lastName) throw new HttpError(400, 'Escribe tu nombre y tu apellido');
  return { firstName, lastName };
}

function addPlayer(game, names) {
  const player = { id: newId(), token: newToken(), ...names, joinedAt: Date.now() };
  game.players.push(player);
  return player;
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // sin "api"
  const method = req.method;

  // POST /api/games  → crear partida
  if (parts.length === 1 && parts[0] === 'games' && method === 'POST') {
    const names = readNames(await readBody(req));
    const code = newCode();
    const game = {
      code,
      createdAt: Date.now(),
      status: 'lobby',
      hostId: null,
      players: [],
      exclusions: {},
      assignments: {},
      messages: [],
    };
    const host = addPlayer(game, names);
    game.hostId = host.id;
    games[code] = game;
    save();
    return send(res, 201, { code, token: host.token });
  }

  if (parts[0] !== 'games' || !parts[1]) throw new HttpError(404, 'Ruta no encontrada');
  const game = getGame(parts[1]);
  const action = parts[2];

  // POST /api/games/:code/join  → unirse
  if (action === 'join' && method === 'POST') {
    requireLobby(game);
    if (game.players.length >= MAX_PLAYERS) throw new HttpError(409, 'La partida está completa');
    const player = addPlayer(game, readNames(await readBody(req)));
    save();
    notify(game.code);
    return send(res, 201, { code: game.code, token: player.token });
  }

  // GET /api/games/:code/events  → tiempo real
  if (action === 'events' && method === 'GET') {
    const me = auth(game, req, url);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const client = { res, playerId: me.id };
    if (!streams.has(game.code)) streams.set(game.code, new Set());
    streams.get(game.code).add(client);
    req.on('close', () => streams.get(game.code)?.delete(client));
    return;
  }

  const me = auth(game, req, url);

  // GET /api/games/:code  → estado
  if (!action && method === 'GET') return send(res, 200, viewFor(game, me));

  // PUT /api/games/:code/exclusions  → restricciones { exclusions: { id: [ids] } }
  if (action === 'exclusions' && method === 'PUT') {
    requireHost(game, me);
    requireLobby(game);
    const body = await readBody(req);
    const ids = new Set(game.players.map((p) => p.id));
    const next = {};
    for (const [santa, list] of Object.entries(body.exclusions || {})) {
      if (!ids.has(santa) || !Array.isArray(list)) continue;
      const clean = [...new Set(list)].filter((id) => ids.has(id) && id !== santa);
      if (clean.length) next[santa] = clean;
    }
    game.exclusions = next;
    save();
    notify(game.code);
    return send(res, 200, viewFor(game, me));
  }

  // DELETE /api/games/:code/players/:id  → expulsar o salir
  if (action === 'players' && parts[3] && method === 'DELETE') {
    requireLobby(game);
    const targetId = parts[3] === 'me' ? me.id : parts[3];
    if (targetId !== me.id) requireHost(game, me);
    if (targetId === game.hostId) throw new HttpError(409, 'Quien organiza no puede salir de su propia partida');
    const before = game.players.length;
    game.players = game.players.filter((p) => p.id !== targetId);
    if (game.players.length === before) throw new HttpError(404, 'Ese participante no existe');
    delete game.exclusions[targetId];
    for (const santa of Object.keys(game.exclusions)) {
      game.exclusions[santa] = game.exclusions[santa].filter((id) => id !== targetId);
      if (!game.exclusions[santa].length) delete game.exclusions[santa];
    }
    save();
    notify(game.code);
    return send(res, 200, { ok: true });
  }

  // POST /api/games/:code/start  → sorteo
  if (action === 'start' && method === 'POST') {
    requireHost(game, me);
    requireLobby(game);
    if (game.players.length < 3) throw new HttpError(409, 'Hacen falta al menos 3 participantes');
    const result = draw(game.players, game.exclusions);
    if (!result) {
      throw new HttpError(409, 'Con estas restricciones no hay ningún reparto posible. Quita alguna y vuelve a probar.');
    }
    game.assignments = result;
    game.status = 'started';
    game.startedAt = Date.now();
    save();
    notify(game.code);
    return send(res, 200, viewFor(game, me));
  }

  // POST /api/games/:code/messages  → { thread: 'giftee' | 'santa', text }
  if (action === 'messages' && method === 'POST') {
    if (game.status !== 'started') throw new HttpError(409, 'El chat se abre después del sorteo');
    const body = await readBody(req);
    const text = String(body.text ?? '').trim().slice(0, MAX_MESSAGE);
    if (!text) throw new HttpError(400, 'El mensaje está vacío');
    if (game.messages.length >= MAX_MESSAGES_PER_GAME) throw new HttpError(409, 'Esta partida ha llegado al límite de mensajes');

    let santaId, from, recipient;
    if (body.thread === 'giftee') {
      santaId = me.id;
      from = 'santa';
      recipient = game.assignments[me.id];
    } else if (body.thread === 'santa') {
      santaId = santaOf(game, me.id);
      from = 'giftee';
      recipient = santaId;
    } else throw new HttpError(400, 'Conversación no válida');
    if (!santaId || !recipient) throw new HttpError(409, 'Esta conversación no existe');

    game.messages.push({ id: newId(), santaId, from, text, at: Date.now() });
    save();
    notify(game.code, [me.id, recipient]);
    return send(res, 201, viewFor(game, me));
  }

  throw new HttpError(404, 'Ruta no encontrada');
}

// ---------- Archivos estáticos ----------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else await serveStatic(req, res, url);
  } catch (err) {
    if (err instanceof HttpError) send(res, err.status, { error: err.message });
    else {
      console.error(err);
      send(res, 500, { error: 'Error inesperado del servidor' });
    }
  }
});

server.listen(PORT, () => {
  console.log(`Amigo invisible en http://localhost:${PORT}`);
});
