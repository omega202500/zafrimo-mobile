import Api from './ApiService.js';
import { optimizeImage } from '../core/ImageUrl.js';
import Storage from './StorageService.js';
import Moderation from './ModerationService.js';
import Notifications from './NotificationService.js';
import I18n from './I18nService.js';
import Prefs from './ChatPrefs.js';

const LOCALES = { it: 'it-IT', fr: 'fr-FR', en: 'en-GB' };
const POLL_CHAT_MS = 4000;    // chat ouvert : vérification des nouveaux messages (repli si pas de WebSocket)
const POLL_LIST_MS = 20000;   // liste des conversations / compteur de non lus
const DATA_URL_AUDIO = /^data:audio\/[a-z0-9.+-]+(?:;[^,]*)?;base64,/i;

const toMs = (iso) => (iso ? new Date(iso).getTime() : Date.now());

// CONNECTÉ À L'API : GET /conversations · GET /conversations/{id} · POST /conversations
//                    GET|POST /conversations/{id}/messages · POST /conversations/{id}/read
// Temps réel : handleIncoming() est appelé par le WebSocket (SocketService) ; sans WebSocket,
// un rafraîchissement régulier prend le relais.
class ConversationService {
    constructor() {
        this.convs = [];            // conversations en mémoire (références partagées avec les pages)
        this.listeners = new Map(); // convId -> Set(callback)
        this.alias = new Map();     // ancien id (brouillon) -> id réel
        this.pollChat = null;
        this.pollList = null;
        this.loadedOnce = false;
        this.loading = null;
        Storage.remove('conversations_custom');   // anciennes données de démonstration
        Storage.remove('conversations_seeded');
        window.addEventListener('zafrimo:logout', () => this.reset());

        // Temps réel (WebSocket) : messages reçus et coches « lu » instantanés
        this.realtime = false;
        this.tick = 0;
        window.addEventListener('zafrimo:ws-status', (e) => { this.realtime = !!e.detail.connected; });
        window.addEventListener('zafrimo:ws-event', (e) => {
            const { event, data } = e.detail || {};
            if (event === 'message.sent' && data && data.message) this.handleIncoming(data.message);
            if (event === 'messages.read' && data) this.handleRead(data.conversation_id, data.message_ids);
        });

        // Pas d'alerte (bannière/son) pour un message de la conversation que l'utilisateur est en train de lire
        Notifications.addSuppressor(item => item.event === 'message.received' && this.isWatchingLink(item.link));
    }

    // '/chat/12' ou '/consultation/12' : cette conversation est-elle ouverte à l'écran ?
    isWatchingLink(link) {
        const m = String(link || '').match(/^\/(?:chat|consultation)\/(\d+)$/);
        const conv = m && this.getById(m[1]);
        return !!(conv && this.listeners.get(conv.id)?.size);
    }

    // ---------- Utilitaires internes ----------
    meId() {
        const u = Storage.get('user');
        return u ? Number(u.id) : null;
    }

    isLogged() { return !!Storage.get('token'); }

    reset() {
        this.convs = [];
        this.listeners.clear();
        this.alias.clear();
        this.loadedOnce = false;
        this.stopTimers();
        window.dispatchEvent(new CustomEvent('zafrimo:unread-changed'));
    }

    mapMessage(m, readIds = new Set()) {
        const mine = Number(m.sender_id) === this.meId();
        const isAudio = m.kind === 'audio';
        return {
            id: m.id,
            sender: mine ? 'me' : 'other',
            text: isAudio ? '' : (m.body || ''),
            ...(isAudio && { type: 'audio', audio: m.audio_url, durationMs: m.audio_duration_ms || 0 }),
            sentAt: toMs(m.created_at),
            ...(m.reply_to && { reply: {
                id: m.reply_to.id,
                mine: Number(m.reply_to.sender_id) === this.meId(),
                text: m.reply_to.kind === 'audio' ? '🎤' : m.reply_to.body
            } }),
            ...(mine && { status: (m.read_at || readIds.has(m.id)) ? 'read' : 'sent' })
        };
    }

    mapConv(c) {
        const o = c.other_user;
        const last = c.last_message ? this.mapMessage(c.last_message) : null;
        return {
            id: c.id,
            type: c.type,
            other: o ? {
                id: o.id,
                name: o.display_name,
                photo: o.photo_url ? optimizeImage(o.photo_url, 120) : undefined,
                online: o.availability_status === 'available'
            } : null,
            listingId: c.listing_id || null,
            listingTitle: c.listing_title || '',
            messages: last ? [last] : [],
            unread: c.unread_count || 0,
            expiresAt: c.expires_at ? toMs(c.expires_at) : null,
            lastAt: c.last_message_at ? toMs(c.last_message_at) : (last ? last.sentAt : 0),
            loaded: false,
            draft: false
        };
    }

    // Met à jour une conversation connue sans casser les références détenues par les pages
    mergeConv(existing, fresh) {
        existing.type = fresh.type;
        existing.other = fresh.other || existing.other;
        existing.listingId = fresh.listingId;
        existing.listingTitle = fresh.listingTitle;
        existing.unread = fresh.unread;
        existing.expiresAt = fresh.expiresAt;
        existing.lastAt = fresh.lastAt;
        if (!existing.loaded) existing.messages = fresh.messages;
        return existing;
    }

    // ---------- Lecture ----------
    async refresh() {
        if (!this.isLogged()) { this.reset(); return; }
        if (this.loading) return this.loading;
        this.loading = (async () => {
            const res = await Api.get('/conversations?per_page=100');
            const drafts = this.convs.filter(c => c.draft);
            const next = [];
            (res.data || []).forEach(raw => {
                const fresh = this.mapConv(raw);
                const known = this.convs.find(c => !c.draft && String(c.id) === String(fresh.id));
                next.push(known ? this.mergeConv(known, fresh) : fresh);
            });
            this.convs = [...drafts, ...next];
            this.loadedOnce = true;
            window.dispatchEvent(new CustomEvent('zafrimo:unread-changed'));
        })();
        try { await this.loading; } finally { this.loading = null; }
    }

    // Démarre le rafraîchissement régulier (appelé une fois par l'application)
    start() {
        if (this.pollList) return;
        if (this.isLogged()) this.refresh().catch(() => {});
        this.pollList = setInterval(() => {
            if (this.realtime && (++this.tick % 3) !== 0) return; // WebSocket actif : on vérifie 3 fois moins souvent
            if (document.hidden) return;
            if (this.isLogged()) this.refresh().catch(() => {});
        }, POLL_LIST_MS);
    }

    stopTimers() {
        if (this.pollList) { clearInterval(this.pollList); this.pollList = null; }
        if (this.pollChat) { clearInterval(this.pollChat); this.pollChat = null; }
    }

    getAll() { return this.convs; }

    list(user) {
        if (!user) return [];
        return this.convs
            .filter(c => !c.draft && c.messages && c.messages.length > 0)
            .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
    }

    getById(id) {
        const real = this.alias.get(String(id)) || id;
        return this.convs.find(c => String(c.id) === String(real)) || null;
    }

    // Ouvre une conversation avec tout son historique (null si introuvable)
    async load(id) {
        let conv = this.getById(id);
        if (conv && conv.draft) return conv;
        if (!this.isLogged()) return null;
        // Conversation déjà chargée : on l'affiche tout de suite, et on récupère les nouveaux messages en arrière-plan
        if (conv && conv.loaded) {
            this.fetchNew(conv).catch(() => {});
            return conv;
        }

        try {
            if (!conv) {
                const res = await Api.get(`/conversations/${id}`);
                conv = this.mapConv(res.conversation);
                this.convs.push(conv);
            }
            const res = await Api.get(`/conversations/${conv.id}/messages?limit=50`);
            const readIds = new Set(res.read_message_ids || []);
            conv.messages = (res.messages || []).map(m => this.mapMessage(m, readIds));
            conv.hasMore = !!res.has_more;
            conv.loaded = true;
            return conv;
        } catch (e) {
            if (e && (e.status === 403 || e.status === 404)) return null;
            throw e; // les erreurs réseau affichent l'écran « réessayer » du routeur
        }
    }

    // ---------- Ouverture (brouillon local tant que rien n'est envoyé) ----------
    findDirect(otherId, listingId) {
        return this.convs.find(c =>
            c.type === 'direct' && c.other && String(c.other.id) === String(otherId) &&
            String(c.listingId || '') === String(listingId || '')
        ) || null;
    }

    makeDraft(other, listingId, listingTitle) {
        const draft = {
            id: `draft-${other.id}-${listingId || 0}`,
            type: 'direct',
            other: { id: other.id, name: other.name, photo: other.photo, online: other.online },
            listingId: listingId || null,
            listingTitle: listingTitle || '',
            messages: [],
            unread: 0,
            expiresAt: null,
            lastAt: 0,
            loaded: true,
            draft: true
        };
        this.convs.unshift(draft);
        return draft;
    }

    openFromListing(listing, user) {
        if (!user || !listing || !listing.owner) return null;
        if (listing.ownerEmail && listing.ownerEmail === user.email) return null; // pas à soi-même
        return this.findDirect(listing.owner.id, listing.id)
            || this.makeDraft(listing.owner, listing.id, listing.title);
    }

    openFromOwner(owner, user) {
        if (!user || !owner) return null;
        if (owner.ownerEmail && owner.ownerEmail === user.email) return null;
        return this.findDirect(owner.id, null) || this.makeDraft(owner, null, '');
    }

    // La conversation de consultation est créée par le serveur après le paiement (module Consultations)
    openConsultation({ consultant, user }) {
        if (!user || !consultant) return null;
        return this.convs
            .filter(c => c.type === 'consultation' && c.other && String(c.other.id) === String(consultant.id))
            .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))[0] || null;
    }

    // ---------- Envoi ----------
    dataUrlToBlob(dataUrl) {
        const [head, b64] = dataUrl.split(',');
        const mime = (head.match(/^data:([^;,]+)/) || [])[1] || 'audio/mp4';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: mime });
    }

    // Un brouillon devient une vraie conversation au premier message
    async promoteDraft(conv) {
        const res = await Api.post('/conversations', {
            owner_id: conv.other.id,
            listing_id: conv.listingId || null
        });
        const draftId = conv.id;
        conv.id = res.conversation_id;
        conv.draft = false;
        this.alias.set(String(draftId), conv.id);
        // les écouteurs du brouillon suivent la conversation réelle
        const set = this.listeners.get(draftId);
        if (set) {
            this.listeners.delete(draftId);
            this.listeners.set(conv.id, set);
        }
        return conv;
    }

    async send(convId, text, audio = null) {
        const trimmed = String(text || '').trim();
        const audioData = audio && audio.src;
        if (!trimmed && !audioData) return false;
        if (trimmed.length > 1000) return false;
        if (audioData && (!DATA_URL_AUDIO.test(audioData) || audioData.length > 7000000)) return false;

        const conv = this.getById(convId);
        if (!conv) return false;
        if (Moderation.isBlocked(conv.other?.id)) return false;
        if (conv.type === 'consultation' && this.isExpired(conv)) return false;

        try {
            if (conv.draft) await this.promoteDraft(conv);

            let res;
            if (audioData) {
                const form = new FormData();
                form.append('audio', this.dataUrlToBlob(audioData), 'message.m4a');
                form.append('audio_duration_ms', String(Math.round(audio.durationMs || 0)));
                if (conv.replyTo) form.append('reply_to_id', String(conv.replyTo));
                res = await Api.post(`/conversations/${conv.id}/messages`, form);
            } else {
                res = await Api.post(`/conversations/${conv.id}/messages`, { body: trimmed, reply_to_id: conv.replyTo || null });
            }
            conv.replyTo = null;
            this.addMessage(conv, this.mapMessage(res.message));
            return true;
        } catch (e) {
            return false; // refus du serveur (bloqué, consultation terminée…) ou réseau : la page affiche l'erreur
        }
    }

    // ---------- Réception (WebSocket ou rafraîchissement) ----------
    addMessage(conv, msg) {
        if (conv.messages.some(m => String(m.id) === String(msg.id))) return false;
        conv.messages.push(msg);
        conv.lastAt = msg.sentAt;
        if (msg.sender === 'other') {
            if (this.listeners.get(conv.id)?.size) { if (!Prefs.get(conv.id).muted) Notifications.playSound(0.4); } // message reçu dans le chat ouvert : petit son
            else conv.unread = (conv.unread || 0) + 1;
        }
        this.notifyListeners(conv.id, msg);
        return true;
    }

    // Appelé par le WebSocket : message (format API) d'une conversation
    async handleIncoming(apiMessage) {
        const conv = this.getById(apiMessage.conversation_id);
        if (!conv) { await this.refresh().catch(() => {}); return; }
        this.addMessage(conv, this.mapMessage(apiMessage));
    }

    // Appelé par le WebSocket : mes messages ont été lus
    handleRead(convId, messageIds) {
        const conv = this.getById(convId);
        if (!conv) return;
        const ids = new Set((messageIds || []).map(String));
        conv.messages.forEach(m => {
            if (m.sender === 'me' && (ids.size === 0 || ids.has(String(m.id)))) this.setStatus(conv.id, m.id, 'read');
        });
    }

    // Récupère les messages arrivés depuis le dernier connu (et les coches « lu »)
    async fetchNew(conv) {
        const lastId = conv.messages.reduce((max, m) => (typeof m.id === 'number' && m.id > max ? m.id : max), 0);
        const res = await Api.get(`/conversations/${conv.id}/messages?after_id=${lastId}`);
        (res.messages || []).forEach(m => this.addMessage(conv, this.mapMessage(m)));
        const readIds = new Set(res.read_message_ids || []);
        conv.messages.forEach(m => { if (m.sender === 'me' && readIds.has(m.id)) this.setStatus(conv.id, m.id, 'read'); });
    }

    async pollWatched() {
        if (document.hidden) return; // application en arrière-plan : on économise la batterie et les données
        for (const convId of [...this.listeners.keys()]) {
            const conv = this.getById(convId);
            if (!conv || conv.draft || !conv.loaded) continue;
            try { await this.fetchNew(conv); } catch (e) { /* on réessaiera au prochain tour */ }
        }
    }

    // sent -> read (le serveur ne connaît que l'état « lu »)
    setStatus(convId, msgId, status) {
        const order = { sent: 1, delivered: 2, read: 3 };
        const conv = this.getById(convId);
        const msg = conv && conv.messages.find(m => m.id === msgId);
        if (!msg || (order[msg.status] || 0) >= order[status]) return;
        msg.status = status;
        window.dispatchEvent(new CustomEvent('zafrimo:message-status', { detail: { convId: conv.id, msgId, status } }));
    }

    markRead(convId) {
        const conv = this.getById(convId);
        if (!conv) return;
        const hadUnread = (conv.unread || 0) > 0;
        conv.unread = 0;
        if (!conv.draft && this.isLogged() && hadUnread) {
            Api.post(`/conversations/${conv.id}/read`).catch(() => {});
        }
        // Ouvrir la conversation marque aussi ses notifications comme lues
        Notifications.markReadByLink('/chat/' + conv.id);
        Notifications.markReadByLink('/consultation/' + conv.id);
        window.dispatchEvent(new CustomEvent('zafrimo:unread-changed'));
    }

    unreadCount(conv) { return conv ? (conv.unread || 0) : 0; }

    totalUnread() {
        if (!this.loadedOnce && this.isLogged() && !this.loading) this.refresh().catch(() => {});
        return this.convs.reduce((sum, c) => sum + (c.draft ? 0 : this.unreadCount(c)), 0);
    }

    // ---------- Consultations ----------
    isExpired(conv) {
        if (!conv || conv.type !== 'consultation' || !conv.expiresAt) return false;
        return Date.now() > conv.expiresAt;
    }

    remainingMs(conv) {
        if (!conv || conv.type !== 'consultation' || !conv.expiresAt) return 0;
        return Math.max(0, conv.expiresAt - Date.now());
    }

    consultations() {
        return this.convs.filter(c => c.type === 'consultation');
    }

    // ---------- Abonnements ----------
    onMessage(convId, callback) {
        if (!this.listeners.has(convId)) this.listeners.set(convId, new Set());
        this.listeners.get(convId).add(callback);
        if (!this.pollChat) {
            this.pollChat = setInterval(() => {
                if (this.realtime && (++this.tick % 8) !== 0) return; // WebSocket actif : simple filet de sécurité
                this.pollWatched();
            }, POLL_CHAT_MS);
        }

        return () => {
            const key = this.getById(convId)?.id ?? convId;
            const set = this.listeners.get(key);
            if (set) {
                set.delete(callback);
                if (set.size === 0) this.listeners.delete(key);
            }
            if (this.listeners.size === 0 && this.pollChat) {
                clearInterval(this.pollChat);
                this.pollChat = null;
            }
        };
    }

    notifyListeners(convId, message) {
        const set = this.listeners.get(convId);
        if (set) set.forEach(callback => callback(message));
        window.dispatchEvent(new CustomEvent('zafrimo:unread-changed'));
    }

    // Formatage selon la langue active.
    formatTime(timestamp) {
        const date = new Date(timestamp);
        const now = new Date();
        const locale = LOCALES[I18n.getCurrentLang()] || 'it-IT';

        if (date.toDateString() === now.toDateString()) {
            return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
        }

        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        if (date.toDateString() === yesterday.toDateString()) {
            return I18n.t('notif.time.yesterday');
        }

        return date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
    }
}

export default new ConversationService();
