import Storage from './StorageService.js';
import { API_URL, WS } from '../config.js';

// Client WebSocket (protocole Pusher, utilisé par Laravel Reverb), sans bibliothèque externe.
// Il écoute le canal privé de l'utilisateur et transmet les événements aux autres services
// par des événements « zafrimo:ws-event » ; si la connexion tombe, l'application retombe
// d'elle-même sur le rafraîchissement régulier (voir ConversationService / NotificationService).
const PING_EVERY_MS = 25000;

class SocketService {
    constructor() {
        this.ws = null;
        this.connected = false;
        this.retry = 0;
        this.retryTimer = null;
        this.pingTimer = null;
        this.channel = null;
        this.manualClose = false;
        this.started = false;

        window.addEventListener('zafrimo:login', () => this.connect());
        window.addEventListener('zafrimo:logout', () => this.disconnect());
        window.addEventListener('online', () => this.connect());
        document.addEventListener('resume', () => this.connect(), false); // retour dans l'app (Cordova)
        document.addEventListener('visibilitychange', () => { if (!document.hidden) this.connect(); });
    }

    enabled() { return !!(WS && WS.enabled && WS.host && WS.key); }
    isConnected() { return this.connected; }

    // Appelé une fois au démarrage de l'application
    start() {
        if (this.started) return;
        this.started = true;
        this.connect();
    }

    url() {
        const scheme = WS.tls ? 'wss' : 'ws';
        const port = WS.port ? ':' + WS.port : '';
        return `${scheme}://${WS.host}${port}/app/${WS.key}?protocol=7&client=zafrimo&version=1.0&flash=false`;
    }

    emitStatus() {
        window.dispatchEvent(new CustomEvent('zafrimo:ws-status', { detail: { connected: this.connected } }));
    }

    connect() {
        if (!this.enabled() || !Storage.get('token')) return;
        if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;

        clearTimeout(this.retryTimer);
        this.manualClose = false;
        try {
            this.ws = new WebSocket(this.url());
        } catch (e) {
            this.scheduleRetry();
            return;
        }

        this.ws.onmessage = (e) => this.onMessage(e);
        this.ws.onclose = () => this.onClose();
        this.ws.onerror = () => { /* onclose suit : on réessaie là */ };
    }

    disconnect() {
        this.manualClose = true;
        clearTimeout(this.retryTimer);
        clearInterval(this.pingTimer);
        this.channel = null;
        if (this.ws) { try { this.ws.close(); } catch (e) { /* déjà fermé */ } }
        this.ws = null;
        if (this.connected) { this.connected = false; this.emitStatus(); }
    }

    send(event, data) {
        if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ event, data }));
    }

    onMessage(e) {
        let msg;
        try { msg = JSON.parse(e.data); } catch (err) { return; }
        const data = typeof msg.data === 'string' ? safeParse(msg.data) : msg.data;

        switch (msg.event) {
            case 'pusher:connection_established':
                this.subscribe((data && data.socket_id) || '');
                break;
            case 'pusher:ping':
                this.send('pusher:pong', {});
                break;
            case 'pusher_internal:subscription_succeeded':
                this.connected = true;
                this.retry = 0;
                clearInterval(this.pingTimer);
                this.pingTimer = setInterval(() => this.send('pusher:ping', {}), PING_EVERY_MS);
                this.emitStatus();
                break;
            case 'pusher:error':
                break;
            default:
                if (msg.channel && String(msg.event).indexOf('pusher') !== 0) {
                    window.dispatchEvent(new CustomEvent('zafrimo:ws-event', { detail: { event: msg.event, data } }));
                }
        }
    }

    // Abonnement au canal privé « user.{id} » : le serveur doit d'abord signer la demande
    async subscribe(socketId) {
        const user = Storage.get('user');
        const token = Storage.get('token');
        if (!user || !token || !socketId) return;

        this.channel = 'private-user.' + user.id;
        try {
            const res = await fetch(API_URL + '/broadcasting/auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + token },
                body: JSON.stringify({ socket_id: socketId, channel_name: this.channel })
            });
            if (!res.ok) throw new Error('auth ' + res.status);
            const body = await res.json();
            this.send('pusher:subscribe', { auth: body.auth, channel: this.channel });
        } catch (err) {
            // Autorisation refusée ou réseau coupé : on referme, la reconnexion réessaiera
            if (this.ws) { try { this.ws.close(); } catch (e) { /* déjà fermé */ } }
        }
    }

    onClose() {
        clearInterval(this.pingTimer);
        this.ws = null;
        if (this.connected) { this.connected = false; this.emitStatus(); }
        if (!this.manualClose) this.scheduleRetry();
    }

    // Reconnexion automatique : 1 s, 2 s, 4 s… jusqu'à 30 s
    scheduleRetry() {
        clearTimeout(this.retryTimer);
        const delay = Math.min(30000, 1000 * Math.pow(2, this.retry));
        this.retry = Math.min(this.retry + 1, 5);
        this.retryTimer = setTimeout(() => this.connect(), delay);
    }
}

function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }

export default new SocketService();
