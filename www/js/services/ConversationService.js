import Api, { ApiError } from './ApiService.js';
import Auth from './AuthService.js';
import Storage from './StorageService.js';
import Moderation from './ModerationService.js';
import Notifications from './NotificationService.js';
import I18n from './I18nService.js';

const LOCALES = { it: 'it-IT', fr: 'fr-FR', en: 'en-GB' };
const DEFAULT_AVATAR = 'assets/img/owner-avatar.webp';
const UNREAD_CHANGED = 'zafrimo:unread-changed';
const LOCAL_CONSULT_KEY = 'consultations_local';   // consultations créées avec l'ancien paiement simulé (étape « consultations »)
const POLL_LIST_MS = 20000;   // liste des conversations + compteur de messages non lus
const POLL_CHAT_MS = 4000;    // nouveaux messages pendant qu'un chat est ouvert
const UPLOAD_TIMEOUT_MS = 60000;
const MAX_API_PAGES = 5;

// CONNECTÉ À L'API : GET /conversations · GET /conversations/{id} · POST /conversations
//   · GET|POST /conversations/{id}/messages · POST /conversations/{id}/read
//
// Pas de WebSocket côté serveur pour l'instant : les nouveaux messages arrivent par interrogation régulière
// (toutes les 4 s dans un chat ouvert, toutes les 20 s ailleurs). Les pages n'ont rien à changer :
// elles continuent d'écouter onMessage() comme avant.
//
// Une conversation n'est créée sur le serveur qu'au PREMIER message envoyé : tant que rien n'est écrit,
// l'écran de chat travaille sur un « brouillon » local (id "draft-...").
class ConversationService {
    constructor() {
        this.listeners = new Map();   // id de conversation -> abonnés (onMessage)
        this.chatTimers = new Map();  // id de conversation -> minuteur d'actualisation
        this.convs = [];              // conversations du serveur
        this.drafts = new Map();      // brouillons (aucun message envoyé)
        this.aliases = new Map();     // id de brouillon -> vrai id, une fois la conversation créée
        this.userId = null;
        this.started = false;
        this.baselineDone = false;    // 1er chargement fait : seuls les messages suivants créent une notification
        this.refreshing = null;
    }

    // ───────── Conversion API -> modèle de l'application ─────────
    fromApiMessage(m, userId) {
        const message = {
            id: m.id,
            sender: m.sender_id === userId ? 'me' : 'other',
            text: m.body || '',
            sentAt: Date.parse(m.created_at),
            // Le serveur ne connaît que « reçu » et « lu » : un seul ✓ tant que l'autre n'a pas lu
            status: m.read_at ? 'read' : 'sent'
        };
        if (m.kind === 'audio') {
            message.type = 'audio';
            message.audio = m.audio_url;
            message.durationMs = m.audio_duration_ms || 0;
        }
        return message;
    }

    fromApiConv(a, userId) {
        const o = a.other_user || {};
        const last = a.last_message ? this.fromApiMessage(a.last_message, userId) : null;
        return {
            id: a.id,
            type: a.type,
            status: a.status,
            other: {
                id: o.id,
                name: o.display_name || 'Utente',
                photo: o.photo_url || DEFAULT_AVATAR,
                online: o.availability_status === 'available'
            },
            listingId: a.listing_id,
            listingTitle: a.listing_title || '',
            messages: last ? [last] : [],   // aperçu ; l'historique complet est chargé à l'ouverture (load)
            loaded: false,
            unread: a.unread_count || 0,
            expiresAt: a.expires_at ? Date.parse(a.expires_at) : null
        };
    }

    // ───────── Chargement ─────────
    // Démarre l'actualisation automatique (appelé dès qu'on a besoin du compteur de non-lus)
    ensureStarted() {
        if (this.started || !Auth.isLogged()) return;
        this.started = true;
        this.refresh().catch(() => {});
        this.listTimer = setInterval(() => {
            if (!document.hidden && Auth.isLogged()) this.refresh().catch(() => {});
        }, POLL_LIST_MS);
    }

    reset() {
        this.convs = [];
        this.drafts.clear();
        this.aliases.clear();
        this.baselineDone = false;
        this.userId = null;
    }

    // Recharge la liste des conversations (dernier message + non lus)
    refresh() {
        if (!this.refreshing) {
            this.refreshing = this.doRefresh().finally(() => { this.refreshing = null; });
        }
        return this.refreshing;
    }

    async doRefresh() {
        const user = Auth.user();
        if (!user || !Auth.isLogged()) {
            this.reset();
            window.dispatchEvent(new CustomEvent(UNREAD_CHANGED));
            return;
        }
        if (this.userId !== user.id) {
            this.reset();
            this.userId = user.id;
        }

        const fresh = [];
        for (let page = 1; page <= MAX_API_PAGES; page++) {
            const res = await Api.get(`/conversations?per_page=100&page=${page}`);
            fresh.push(...res.data.map(a => this.fromApiConv(a, user.id)));
            if (page >= res.last_page) break;
        }

        const byId = new Map(this.convs.map(c => [String(c.id), c]));
        const merged = fresh.map(f => {
            const known = byId.get(String(f.id));
            if (!known) {
                this.notifyIfNew(f, 0);
                return f;
            }
            const previousUnread = known.unread;
            // On met à jour l'objet existant : une page ouverte garde ainsi la même référence
            known.type = f.type;
            known.status = f.status;
            known.other = f.other;
            known.listingTitle = f.listingTitle;
            known.expiresAt = f.expiresAt;
            known.unread = this.isWatched(known.id) ? 0 : f.unread;
            const last = f.messages[0];
            if (last && !known.messages.some(m => String(m.id) === String(last.id))) known.messages.push(last);
            this.notifyIfNew(known, previousUnread);
            return known;
        });
        // Les conversations créées à l'instant (pas encore dans la liste du serveur) sont conservées
        const freshIds = new Set(merged.map(c => String(c.id)));
        this.convs = [...merged, ...this.convs.filter(c => !freshIds.has(String(c.id)) && c.messages.length > 0 && c.justCreated)];
        this.baselineDone = true;
        window.dispatchEvent(new CustomEvent(UNREAD_CHANGED));
    }

    // Bannière « nouveau message » quand le chat n'est pas ouvert (jamais au tout premier chargement)
    notifyIfNew(conv, previousUnread) {
        if (!this.baselineDone || conv.unread <= previousUnread || this.isWatched(conv.id)) return;
        const last = conv.messages[conv.messages.length - 1];
        if (!last || last.sender !== 'other') return;
        Notifications.add({
            event: 'message.received',
            params: { name: conv.other ? conv.other.name : '' },
            link: '/chat/' + conv.id,
            uid: 'msg:' + last.id
        });
    }

    isWatched(convId) {
        const set = this.listeners.get(convId);
        return !!set && set.size > 0;
    }

    // Charge l'historique d'une conversation (à appeler dans onEnter d'un écran de chat)
    async load(id) {
        let conv = this.getById(id);

        // Ouverture directe (lien, notification) : la conversation n'est pas encore dans la liste
        if (!conv && /^\d+$/.test(String(id))) {
            const user = Auth.user();
            try {
                const res = await Api.get('/conversations/' + id);
                conv = this.fromApiConv(res.conversation, user.id);
                this.convs.unshift(conv);
            } catch (err) {
                if (err instanceof ApiError && (err.status === 403 || err.status === 404)) return null;
                throw err;
            }
        }
        if (!conv || conv.draft || conv.local) return conv;

        const user = Auth.user();
        const res = await Api.get(`/conversations/${conv.id}/messages?limit=50`);
        conv.messages = res.messages.map(m => this.fromApiMessage(m, user.id));
        conv.loaded = true;
        conv.hasMore = !!res.has_more;
        this.applyReadReceipts(conv, res.read_message_ids);
        return conv;
    }

    // ───────── Lecture synchrone ─────────
    getAll() {
        this.ensureStarted();
        return [...this.convs, ...this.localConsultations()];
    }

    list(user) {
        if (!user) return [];
        return this.getAll()
            .filter(c => c.messages && c.messages.length > 0)
            .sort((a, b) => {
                const lastA = a.messages[a.messages.length - 1]?.sentAt || 0;
                const lastB = b.messages[b.messages.length - 1]?.sentAt || 0;
                return lastB - lastA;
            });
    }

    getById(id) {
        const key = String(this.aliases.get(String(id)) ?? id);
        return this.drafts.get(key) || this.getAll().find(c => String(c.id) === key) || null;
    }

    // Conversation existante avec ce propriétaire pour cette annonce
    findByOwnerAndListing(ownerId, listingId) {
        return this.convs.find(c =>
            c.type === 'direct' &&
            String(c.other.id) === String(ownerId) &&
            (listingId ? String(c.listingId) === String(listingId) : !c.listingId)
        );
    }

    // Conversation existante avec ce propriétaire (sans annonce)
    findByOwner(ownerId) {
        return this.findByOwnerAndListing(ownerId, null);
    }

    // ───────── Ouverture d'une conversation ─────────
    // Brouillon : n'existe que dans l'application jusqu'au premier message
    openDraft({ owner, listingId = null, listingTitle = '' }) {
        const id = `draft-${owner.id}-${listingId || 0}`;
        if (this.drafts.has(id)) return this.drafts.get(id);

        const draft = {
            id,
            draft: true,
            type: 'direct',
            status: 'open',
            other: { id: owner.id, name: owner.name, photo: owner.photo || DEFAULT_AVATAR, online: owner.online },
            listingId,
            listingTitle,
            messages: [],
            loaded: true,
            unread: 0,
            expiresAt: null
        };
        this.drafts.set(id, draft);
        return draft;
    }

    // Ouvre une conversation depuis une annonce
    openFromListing(listing, user) {
        if (!user || !listing || !listing.owner) return null;
        // Interdit de s'écrire à soi-même
        if ((listing.ownerEmail && listing.ownerEmail === user.email) || String(listing.owner.id) === String(user.id)) return null;

        return this.findByOwnerAndListing(listing.owner.id, listing.id)
            || this.openDraft({ owner: listing.owner, listingId: listing.id, listingTitle: listing.title });
    }

    // Ouvre une conversation depuis un profil (sans annonce)
    openFromOwner(owner, user) {
        if (!user || !owner) return null;
        if ((owner.ownerEmail && owner.ownerEmail === user.email) || String(owner.id) === String(user.id)) return null;

        return this.findByOwner(owner.id) || this.openDraft({ owner });
    }

    // Crée la conversation sur le serveur au premier message
    async promoteDraft(conv) {
        const res = await Api.post('/conversations', { owner_id: conv.other.id, listing_id: conv.listingId || null });
        const realId = res.conversation_id;
        const draftId = conv.id;

        this.drafts.delete(draftId);
        this.aliases.set(String(draftId), realId);

        // Les abonnés du brouillon suivent la vraie conversation
        if (this.listeners.has(draftId)) {
            this.listeners.set(realId, this.listeners.get(draftId));
            this.listeners.delete(draftId);
        }

        conv.id = realId;
        conv.draft = false;
        conv.justCreated = true;
        // La conversation existait peut-être déjà côté serveur (écrite depuis un autre appareil)
        this.convs = this.convs.filter(c => String(c.id) !== String(realId));
        this.convs.unshift(conv);
        this.ensureChatPolling(realId);
    }

    // Conversation de consultation (après paiement). TODO étape « consultations » : créée par le serveur.
    openConsultation({ consultant, user, durationHours }) {
        if (!user || !consultant) return null;

        const conv = {
            id: 'consult-' + Date.now(),
            local: true,
            forUser: user.id,
            type: 'consultation',
            other: { id: consultant.id, name: consultant.name, photo: consultant.photo, online: consultant.online },
            listingId: null,
            listingTitle: '',
            messages: [],
            unread: 0,
            expiresAt: Date.now() + durationHours * 60 * 60 * 1000
        };
        Storage.set(LOCAL_CONSULT_KEY, [conv, ...(Storage.get(LOCAL_CONSULT_KEY) || [])]);
        return conv;
    }

    localConsultations() {
        const me = Auth.user();
        return me ? (Storage.get(LOCAL_CONSULT_KEY) || []).filter(c => String(c.forUser) === String(me.id)) : [];
    }

    persistLocal(conv) {
        const all = Storage.get(LOCAL_CONSULT_KEY) || [];
        const index = all.findIndex(c => String(c.id) === String(conv.id));
        if (index !== -1) {
            all[index] = conv;
            Storage.set(LOCAL_CONSULT_KEY, all);
        }
    }

    // ───────── Envoi ─────────
    dataUrlToBlob(dataUrl) {
        const [head, b64] = dataUrl.split(',');
        const mime = (head.match(/^data:(.*?)(?:;[^,]*)?;base64$/) || [])[1] || 'audio/webm';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: mime });
    }

    audioExtension(blob) {
        if (blob.type.includes('mp4')) return 'm4a';
        if (blob.type.includes('ogg')) return 'ogg';
        return 'webm';
    }

    // Envoie un message (texte ou vocal). Renvoie true si le serveur l'a accepté.
    async send(convId, text, audio = null) {
        const trimmed = String(text || '').trim();
        const audioData = audio && audio.src;
        if (!trimmed && !audioData) return false;
        if (trimmed.length > 1000) return false;
        if (audioData && (!/^data:audio\/[a-z0-9.+-]+(?:;[^,]*)?;base64,/i.test(audioData) || audioData.length > 7000000)) return false;

        const conv = this.getById(convId);
        if (!conv) return false;
        // Interdit d'écrire à un utilisateur bloqué
        if (Moderation.isBlocked(conv.other?.id)) return false;
        // Refuse l'envoi si la consultation est expirée
        if (conv.type === 'consultation' && this.isExpired(conv)) return false;

        if (conv.local) return this.sendLocal(conv, trimmed, audio);

        const user = Auth.user();
        try {
            if (conv.draft) await this.promoteDraft(conv);

            let res;
            if (audioData) {
                const blob = this.dataUrlToBlob(audioData);
                const form = new FormData();
                form.append('audio', blob, `voice.${this.audioExtension(blob)}`);
                form.append('audio_duration_ms', String(audio.durationMs || 0));
                res = await Api.post(`/conversations/${conv.id}/messages`, form, { timeout: UPLOAD_TIMEOUT_MS });
            } else {
                res = await Api.post(`/conversations/${conv.id}/messages`, { body: trimmed });
            }

            const message = this.fromApiMessage(res.message, user.id);
            conv.messages.push(message);
            this.notifyListeners(conv.id, message);
            return true;
        } catch (err) {
            // Réponse du serveur : consultation terminée, utilisateur bloqué... : on le sait pour la prochaine fois
            if (err instanceof ApiError && err.data && err.data.code === 'conversation-expired' && conv.expiresAt) conv.expiresAt = Date.now() - 1;
            return false;
        }
    }

    // Consultations créées avec l'ancien paiement simulé : message gardé sur l'appareil
    sendLocal(conv, text, audio) {
        const audioData = audio && audio.src;
        const message = {
            id: 'm' + Date.now(),
            sender: 'me',
            text,
            ...(audioData && { type: 'audio', audio: audioData, durationMs: audio.durationMs || 0 }),
            sentAt: Date.now(),
            status: 'sent'
        };
        conv.messages.push(message);
        this.persistLocal(conv);
        this.notifyListeners(conv.id, message);
        return true;
    }

    // ───────── Lecture / non lus ─────────
    // sent -> delivered -> read, jamais en arrière
    setStatus(convId, msgId, status) {
        const order = { sent: 1, delivered: 2, read: 3 };
        const conv = this.getById(convId);
        const msg = conv && conv.messages.find(m => String(m.id) === String(msgId));
        if (!msg || (order[msg.status] || 0) >= order[status]) return;
        msg.status = status;
        if (conv.local) this.persistLocal(conv);
        window.dispatchEvent(new CustomEvent('zafrimo:message-status', { detail: { convId: conv.id, msgId: msg.id, status } }));
    }

    // Applique les « lu » du serveur à mes messages (coches ✓✓)
    applyReadReceipts(conv, readIds) {
        if (!readIds || !readIds.length) return;
        const read = new Set(readIds.map(String));
        conv.messages.forEach(m => {
            if (m.sender === 'me' && m.status !== 'read' && read.has(String(m.id))) this.setStatus(conv.id, m.id, 'read');
        });
    }

    // Marque comme lus
    markRead(convId) {
        const conv = this.getById(convId);
        if (!conv) return;

        conv.unread = 0;

        // Ouvrir la conversation marque aussi ses notifications comme lues
        Notifications.markReadByLink('/chat/' + conv.id);
        Notifications.markReadByLink('/consultation/' + conv.id);
        window.dispatchEvent(new CustomEvent(UNREAD_CHANGED));

        if (!conv.draft && !conv.local) {
            Api.post(`/conversations/${conv.id}/read`).catch(() => {});
        }
    }

    // Nombre de messages non lus dans une conversation
    unreadCount(conv) {
        return conv ? (conv.unread || 0) : 0;
    }

    // Total de messages non lus pour l'utilisateur
    totalUnread() {
        this.ensureStarted();
        return this.convs.reduce((sum, conv) => sum + this.unreadCount(conv), 0);
    }

    // Vérifie si une consultation est expirée
    isExpired(conv) {
        if (!conv || conv.type !== 'consultation' || !conv.expiresAt) return false;
        return Date.now() > conv.expiresAt;
    }

    // Temps restant en millisecondes
    remainingMs(conv) {
        if (!conv || conv.type !== 'consultation' || !conv.expiresAt) return 0;
        return Math.max(0, conv.expiresAt - Date.now());
    }

    // Liste des consultations
    consultations() {
        return this.getAll().filter(c => c.type === 'consultation');
    }

    // ───────── Temps réel (par interrogation régulière) ─────────
    // S'abonner aux nouveaux messages d'une conversation ; renvoie la fonction de désinscription
    onMessage(convId, callback) {
        if (!this.listeners.has(convId)) {
            this.listeners.set(convId, new Set());
        }
        this.listeners.get(convId).add(callback);
        this.ensureChatPolling(convId);

        return () => {
            const realId = this.aliases.get(String(convId)) ?? convId; // un brouillon a pu devenir une vraie conversation
            const set = this.listeners.get(realId);
            if (set) {
                set.delete(callback);
                if (set.size === 0) {
                    this.listeners.delete(realId);
                    this.stopChatPolling(realId);
                }
            }
        };
    }

    ensureChatPolling(convId) {
        const conv = this.getById(convId);
        if (!conv || conv.draft || conv.local || this.chatTimers.has(convId)) return;
        this.chatTimers.set(convId, setInterval(() => this.pollChat(convId), POLL_CHAT_MS));
    }

    stopChatPolling(convId) {
        clearInterval(this.chatTimers.get(convId));
        this.chatTimers.delete(convId);
    }

    // Récupère les nouveaux messages de l'autre personne et les « lu » de mes messages
    async pollChat(convId) {
        if (document.hidden || !Auth.isLogged()) return;
        const conv = this.getById(convId);
        if (!conv || conv.draft || conv.local) return;

        const user = Auth.user();
        const lastId = Math.max(0, ...conv.messages.map(m => Number(m.id)).filter(Number.isFinite));
        let res;
        try {
            res = await Api.get(`/conversations/${conv.id}/messages?after_id=${lastId}`);
        } catch {
            return; // réseau coupé : on réessaie au prochain passage
        }

        const known = new Set(conv.messages.map(m => String(m.id)));
        res.messages.forEach(raw => {
            if (known.has(String(raw.id))) return;
            const message = this.fromApiMessage(raw, user.id);
            conv.messages.push(message);
            this.notifyListeners(conv.id, message);
        });
        this.applyReadReceipts(conv, res.read_message_ids);
    }

    notifyListeners(convId, message) {
        const set = this.listeners.get(convId);
        if (set) {
            set.forEach(callback => callback(message));
        }
        // Les compteurs (onglet Messages, icône) se mettent à jour en direct
        window.dispatchEvent(new CustomEvent(UNREAD_CHANGED));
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
