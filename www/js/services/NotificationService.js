import Storage from './StorageService.js';
import Api from './ApiService.js';
import I18n from './I18nService.js';

// Types de notifications (cahier 8.3). "category" = la clé du réglage dans NotificationPrefsService.
export const EVENTS = {
    'message.received':  { category: 'messages',      icon: 'fa-solid fa-comment-dots' },
    'stars.granted':     { category: 'stars',         icon: 'fa-solid fa-star' },
    'stars.removed':     { category: 'stars',         icon: 'fa-regular fa-star' },
    'listing.validated': { category: 'listings',      icon: 'fa-solid fa-circle-check' },
    'listing.rejected':  { category: 'listings',      icon: 'fa-solid fa-triangle-exclamation' },
    'report.handled':    { category: 'listings',      icon: 'fa-solid fa-shield-halved' },
    'consultation.paid': { category: 'consultations', icon: 'fa-solid fa-briefcase' },
    'payment.confirmed': { category: 'consultations', icon: 'fa-solid fa-credit-card' },
    'consultation.ending': { category: 'consultations', icon: 'fa-solid fa-hourglass-half' }
};

// Icône par défaut (Font Awesome)
const DEFAULT_ICON = 'fa-solid fa-bell';

const POLL_MS = 20000;
export const UNREAD_EVENT = 'zafrimo:unread-changed';
export const NEW_EVENT = 'zafrimo:notification';

const toMs = (iso) => (iso ? new Date(iso).getTime() : Date.now());

// Centre de notifications CONNECTÉ À L'API : GET /notifications · POST /notifications/{id}/read
//   POST /notifications/read-all · POST /notifications/read-link
// Une notification = { id, uid, event, params, link, createdAt, read, title, body }.
// Le serveur fournit l'événement et ses paramètres ; le texte est traduit à l'affichage.
// Plus aucune notification d'exemple : tout vient de la base de données.
class NotificationService {
    constructor() {
        this.items = [];
        this.unread = 0;
        this.loaded = false;
        this.loading = null;
        this.timer = null;
        this.suppressors = [];   // fonctions qui évitent d'alerter pour ce que l'utilisateur est déjà en train de lire
        this.audio = null;

        // Nettoyage des anciennes notifications de démonstration gardées sur le téléphone
        try {
            Object.keys(localStorage)
                .filter(k => k.startsWith('notifications:') || k.startsWith('notif_seeded:'))
                .forEach(k => localStorage.removeItem(k));
        } catch (e) { /* stockage indisponible */ }

        window.addEventListener('zafrimo:logout', () => this.reset());
        window.addEventListener('zafrimo:login', () => this.refresh().catch(() => {}));

        // Temps réel : une notification vient d'être créée côté serveur -> on la charge tout de suite (bannière + son)
        window.addEventListener('zafrimo:ws-event', (e) => {
            if (e.detail && e.detail.event === 'notification.created') this.refresh().catch(() => {});
        });
    }

    isLogged() { return !!Storage.get('token'); }

    emit() {
        window.dispatchEvent(new CustomEvent(UNREAD_EVENT));
    }

    // Rafraîchissement régulier (appelé une fois au démarrage de l'application)
    start() {
        if (this.timer) return;
        if (this.isLogged()) this.refresh().catch(() => {});
        this.timer = setInterval(() => {
            if (document.hidden) return; // application en arrière-plan : pas de requête inutile
            if (this.isLogged()) this.refresh().catch(() => {});
        }, POLL_MS);
    }

    reset() {
        this.items = [];
        this.unread = 0;
        this.loaded = false;
        this.emit();
    }

    // Ne pas alerter pour une notification déjà visible à l'écran (ex. message de la conversation ouverte)
    addSuppressor(fn) { this.suppressors.push(fn); }

    mapApi(n) {
        return {
            id: n.id,
            uid: 'srv:' + n.id,
            photo: n.params?.photo || '', // adresse complète (non tronquée)
            event: n.event,
            params: this.cleanParams(Array.isArray(n.params) ? {} : n.params),
            link: this.safeLink(n.link),
            createdAt: toMs(n.created_at),
            read: !!n.read,
            title: n.title || '',
            body: n.body || ''
        };
    }

    async refresh() {
        if (!this.isLogged()) { this.reset(); return; }
        if (this.loading) return this.loading;

        this.loading = (async () => {
            const res = await Api.get('/notifications?per_page=50');
            const incoming = (res.data || []).map(n => this.mapApi(n));
            const known = new Map(this.items.map(i => [i.uid, i.createdAt]));

            // Nouvelles (ou mises à jour) non lues depuis le dernier passage : bannière et son
            const fresh = this.loaded
                ? incoming.filter(i => !i.read && (!known.has(i.uid) || i.createdAt > known.get(i.uid)))
                : [];

            // On garde les alertes locales (reçues d'un push) qui ne sont pas encore connues du serveur
            const local = this.items.filter(i => !String(i.uid).startsWith('srv:'));
            this.items = [...local, ...incoming];
            this.unread = typeof res.unread_count === 'number' ? res.unread_count : incoming.filter(i => !i.read).length;
            this.loaded = true;
            this.emit();

            fresh.forEach(item => {
                if (this.suppressors.some(fn => { try { return fn(item); } catch (e) { return false; } })) {
                    this.markRead(item.id);
                } else {
                    window.dispatchEvent(new CustomEvent(NEW_EVENT, { detail: { item } }));
                }
            });
        })();

        try { await this.loading; } finally { this.loading = null; }
    }

    // ----- Lecture (depuis la mémoire, remplie par refresh()) -----
    all() {
        return [...this.items].sort((a, b) => b.createdAt - a.createdAt);
    }

    unreadCount() {
        return this.unread;
    }

    category(item) {
        return (EVENTS[item.event] || {}).category || 'listings';
    }

    // ----- Alerte locale (ex. push reçu l'application ouverte) : n'est pas enregistrée ici -----
    // uid : identifiant unique pour éviter les doublons. silent : true = pas de bannière.
    add({ event, params = {}, link = '', uid = null, silent = false }) {
        if (!EVENTS[event]) return null;
        if (uid && this.items.some(n => n.uid === uid)) return null;

        const item = {
            id: 'n' + Date.now() + Math.random().toString(36).slice(2, 6),
            uid,
            event,
            params: this.cleanParams(params),
            link: this.safeLink(link),
            createdAt: Date.now(),
            read: false,
            title: '',
            body: ''
        };
        this.items = [item, ...this.items];
        this.unread += 1;
        this.emit();

        if (!silent) window.dispatchEvent(new CustomEvent(NEW_EVENT, { detail: { item } }));
        return item;
    }

    // Les paramètres peuvent venir du serveur : on ne garde que du texte court et des nombres
    cleanParams(params) {
        return Object.fromEntries(
            Object.entries(params || {})
                .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
                .map(([k, v]) => [k, String(v).slice(0, 80)])
        );
    }

    // Seuls les chemins internes de l'app sont acceptés
    safeLink(link) {
        return typeof link === 'string' && /^\/[\w\-\/%.@]*$/.test(link) ? link : '';
    }

    // ----- Marquer comme lu (mémoire tout de suite, puis serveur) -----
    update(predicate) {
        let changed = 0;
        this.items.forEach(n => {
            if (!n.read && predicate(n)) { n.read = true; changed++; }
        });
        if (changed) {
            this.unread = Math.max(0, this.unread - changed);
            this.emit();
        }
        return changed;
    }

    serverId(id) { return /^\d+$/.test(String(id)) ? String(id) : null; }

    markRead(id) {
        const done = this.update(n => String(n.id) === String(id));
        const sid = this.serverId(id);
        if (done && sid && this.isLogged()) Api.post('/notifications/' + sid + '/read').catch(() => {});
    }

    markAllRead() {
        this.items.forEach(n => { n.read = true; });
        this.unread = 0;
        this.emit();
        if (this.isLogged()) Api.post('/notifications/read-all').catch(() => {});
    }

    markReadByLink(link) {
        if (!link) return;
        const done = this.update(n => n.link === link);
        if (done && this.isLogged()) Api.post('/notifications/read-link', { link }).catch(() => {});
    }

    markReadByUid(uid) {
        if (!uid) return;
        const item = this.items.find(n => n.uid === uid);
        if (item) this.markRead(item.id);
    }

    // ----- Affichage -----
    // Renvoie { icon, title, text } : icon = classes Font Awesome (constantes), title/text traduits (à échapper avec escapeHtml).
    describe(item) {
        const meta = EVENTS[item.event] || { icon: DEFAULT_ICON };
        const fill = (text) => text.replace(/\{(\w+)\}/g, (m, name) =>
            item.params && item.params[name] !== undefined ? item.params[name] : '');
        const tr = (suffix, fallback) => {
            const key = 'notif.' + item.event + '.' + suffix;
            const t = I18n.t(key);
            return t && t !== key ? fill(t) : fallback;
        };
        return {
            icon: meta.icon,
            title: tr('title', item.title || ''),
            text: tr('text', item.body || '')
        };
    }

    timeAgo(timestamp) {
        const minutes = Math.floor(Math.max(0, Date.now() - timestamp) / 60000);
        if (minutes < 1) return I18n.t('notif.time.now');
        if (minutes < 60) return I18n.t('notif.time.minutes').replace('{n}', String(minutes));
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return I18n.t('notif.time.hours').replace('{n}', String(hours));
        const days = Math.floor(hours / 24);
        if (days === 1) return I18n.t('notif.time.yesterday');
        return I18n.t('notif.time.days').replace('{n}', String(days));
    }

    // ----- Son de notification (volume de 0 à 1) -----
    playSound(volume = 1) {
        try {
            if (!this.audio) {
                this.audio = new Audio('audio/notify.wav');
                this.audio.preload = 'auto';
            }
            const sound = this.audio.cloneNode();
            sound.volume = Math.max(0, Math.min(1, volume));
            const p = sound.play();
            if (p && p.catch) p.catch(() => {}); // navigateur sans interaction préalable : on ignore
        } catch (e) { /* pas de son disponible */ }
    }
}

export default new NotificationService();
