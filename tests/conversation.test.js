import test from 'node:test';
import assert from 'node:assert/strict';

const data = new Map();
globalThis.localStorage = {
  getItem: key => data.has(key) ? data.get(key) : null,
  setItem: (key, value) => data.set(key, String(value)),
  removeItem: key => data.delete(key),
  clear: () => data.clear()
};
globalThis.CustomEvent = class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } };
globalThis.window = { dispatchEvent() {} };
globalThis.document = { hidden: false };
globalThis.setInterval = () => 0; // pas de minuteurs d'actualisation dans les tests

// Faux serveur : on enregistre les appels et on répond selon la route
const BASE = 'https://zafrimo-api.onrender.com/api';
let calls = [];
let blockedByServer = false;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const apiMsg = (id, sender, over = {}) => ({ id, conversation_id: 55, sender_id: sender, kind: 'text', body: 'Ciao', audio_url: null, audio_duration_ms: null, created_at: '2026-11-20T10:00:00Z', read_at: null, ...over });
globalThis.fetch = async (url, opts) => {
  const path = url.replace(BASE, '');
  calls.push({ method: opts.method, path, body: opts.body });
  if (path === '/conversations' && opts.method === 'POST') return json(201, { conversation_id: 55 });
  if (path === '/conversations/55/messages' && opts.method === 'POST') {
    if (blockedByServer) return json(403, { message: 'x', code: 'blocked' });
    if (opts.body instanceof FormData) return json(201, { message: apiMsg(101, 1, { kind: 'audio', body: '', audio_url: 'https://api/storage/messages/v.webm', audio_duration_ms: 1200 }) });
    return json(201, { message: apiMsg(100, 1, { body: JSON.parse(opts.body).body }) });
  }
  if (path === '/conversations/55/read') return json(200, { updated: 1 });
  if (path.startsWith('/conversations/55/messages?after_id=')) return json(200, { messages: [apiMsg(120, 2, { body: 'Salve' })], read_message_ids: [100], has_more: false });
  if (path.startsWith('/conversations/55/messages?')) return json(200, { messages: [apiMsg(100, 1), apiMsg(101, 2, { body: 'Risposta' })], read_message_ids: [100], has_more: false });
  if (path.startsWith('/conversations?')) return json(200, { data: [{ id: 55, type: 'direct', status: 'open', listing_id: null, listing_title: null, expires_at: null, other_user: { id: 2, display_name: 'Anna', photo_url: null, availability_status: 'available' }, last_message: apiMsg(101, 2, { body: 'Risposta' }), unread_count: 3 }], current_page: 1, last_page: 1 });
  return json(404, {});
};

const [{ default: Conversations }, { default: Moderation }, { default: Storage }] = await Promise.all([
  import('../www/js/services/ConversationService.js'),
  import('../www/js/services/ModerationService.js'),
  import('../www/js/services/StorageService.js')
]);

function login() {
  localStorage.clear();
  calls = [];
  blockedByServer = false;
  Storage.set('token', '1|abc');
  Storage.set('user', { id: 1, email: 'guest@example.com', name: 'Guest' });
  Conversations.reset();
}

test('ouvrir un chat crée un brouillon sans appeler le serveur', () => {
  login();
  const conv = Conversations.openFromOwner({ id: 2, name: 'Anna' }, { id: 1, email: 'guest@example.com' });
  assert.match(String(conv.id), /^draft-/);
  assert.equal(conv.draft, true);
  assert.equal(calls.length, 0);
  assert.equal(Conversations.list({ id: 1 }).length, 0); // un brouillon vide n'apparaît pas dans la liste
});

test('on ne peut pas s\'écrire à soi-même', () => {
  login();
  assert.equal(Conversations.openFromOwner({ id: 1, name: 'Moi' }, { id: 1, email: 'guest@example.com' }), null);
});

test('le premier message crée la conversation puis envoie, et les statuts ne reculent jamais', async () => {
  login();
  const conv = Conversations.openFromOwner({ id: 2, name: 'Anna' }, { id: 1 });
  const draftId = conv.id;
  let received;
  Conversations.onMessage(conv.id, m => { received = m; });

  assert.equal(await Conversations.send(conv.id, 'Bonjour'), true);

  assert.deepEqual(calls.map(c => c.method + ' ' + c.path), ['POST /conversations', 'POST /conversations/55/messages']);
  assert.deepEqual(JSON.parse(calls[0].body), { owner_id: 2, listing_id: null });
  assert.equal(conv.id, 55);
  assert.equal(Conversations.getById(draftId).id, 55); // l'ancienne adresse du brouillon retrouve la conversation
  assert.equal(received.sender, 'me');
  assert.equal(received.status, 'sent');

  Conversations.setStatus(55, received.id, 'read');
  Conversations.setStatus(55, received.id, 'sent');
  assert.equal(Conversations.getById(55).messages[0].status, 'read');
  assert.equal(Conversations.list({ id: 1 }).length, 1);
});

test('refuse un message vers un utilisateur bloqué sans appeler le serveur', async () => {
  login();
  const conv = Conversations.openFromOwner({ id: 2, name: 'Anna' }, { id: 1 });
  Moderation.block({ id: 2, name: 'Anna' });
  assert.equal(await Conversations.send(conv.id, 'Bonjour'), false);
  assert.equal(calls.length, 0);
});

test('un refus du serveur (bloqué de l\'autre côté) renvoie false', async () => {
  login();
  blockedByServer = true;
  const conv = Conversations.openFromOwner({ id: 3, name: 'Luca' }, { id: 1 });
  assert.equal(await Conversations.send(conv.id, 'Bonjour'), false);
});

test('refuse un message dans une consultation expirée', async () => {
  login();
  const conv = Conversations.openConsultation({ consultant: { id: 9, name: 'Pro' }, user: { id: 1 }, durationHours: -1 });
  assert.equal(await Conversations.send(conv.id, 'Bonjour'), false);
});

test('la liste donne le dernier message et le total de messages non lus', async () => {
  login();
  await Conversations.refresh();
  const [conv] = Conversations.list({ id: 1 });
  assert.equal(conv.id, 55);
  assert.equal(conv.other.name, 'Anna');
  assert.equal(conv.other.online, true);
  assert.equal(conv.messages[0].text, 'Risposta');
  assert.equal(Conversations.unreadCount(conv), 3);
  assert.equal(Conversations.totalUnread(), 3);
});

test('ouvrir une conversation charge l\'historique, marque lu et applique les « lu » du serveur', async () => {
  login();
  await Conversations.refresh();
  const conv = await Conversations.load(55);
  assert.equal(conv.messages.length, 2);
  assert.equal(conv.messages[0].sender, 'me');
  assert.equal(conv.messages[0].status, 'read'); // le serveur dit que l'autre l'a lu
  assert.equal(conv.messages[1].sender, 'other');

  Conversations.markRead(55);
  assert.equal(conv.unread, 0);
  assert.equal(Conversations.totalUnread(), 0);
  assert.ok(calls.some(c => c.method === 'POST' && c.path === '/conversations/55/read'));
});

test('l\'actualisation d\'un chat ouvert ajoute seulement les nouveaux messages', async () => {
  login();
  await Conversations.refresh();
  const conv = await Conversations.load(55);
  const seen = [];
  const stop = Conversations.onMessage(55, m => seen.push(m));

  await Conversations.pollChat(55);
  await Conversations.pollChat(55); // 2e passage : aucun doublon
  stop();

  assert.equal(conv.messages.length, 3);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].text, 'Salve');
  assert.equal(calls.filter(c => c.path.includes('after_id=101')).length, 1);
});

test('envoie un message vocal en fichier et le conserve avec son adresse', async () => {
  login();
  await Conversations.refresh();
  const conv = await Conversations.load(55);
  assert.equal(await Conversations.send(55, '', { src: 'data:audio/webm;base64,YWJj', durationMs: 1200 }), true);

  const upload = calls.filter(c => c.path === '/conversations/55/messages' && c.method === 'POST').at(-1);
  assert.ok(upload.body instanceof FormData);
  assert.equal(upload.body.get('audio').name, 'voice.webm');
  assert.equal(upload.body.get('audio_duration_ms'), '1200');

  const message = conv.messages.at(-1);
  assert.equal(message.type, 'audio');
  assert.equal(message.durationMs, 1200);
  assert.equal(message.audio, 'https://api/storage/messages/v.webm');
});
