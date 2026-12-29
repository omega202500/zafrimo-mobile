import Notifications from './NotificationService.js';
import Storage from './StorageService.js';
import Auth from './AuthService.js';
import Api from './ApiService.js';

const TOKEN_KEY = 'fcm_token';
const PROMPT_KEY = 'push_prompt';

// Notifications push FCM via cordova-plugin-firebasex (cahier 8.3 et 13).
// Contrat avec le serveur : message FCM contenant "event", "link", "uid" et "params" (texte JSON).
// TODO API : POST /me/devices { token, platform } · DELETE /me/devices/:token à la déconnexion
class PushService {
    constructor() {
        this.app = null;
        this.started = false;
    }

    available() {
        return !!(window.cordova && window.FirebasePlugin);
    }

    init(app) {
        this.app = app;
        if (!this.available() || this.started) return;
        this.started = true;

        const fb = window.FirebasePlugin;
        fb.onMessageReceived((message) => this.handleMessage(message), (err) => console.warn('push:', err));
        fb.onTokenRefresh((token) => this.saveToken(token), (err) => console.warn('push token:', err));

        // Enregistre l'appareil (demande l'autorisation sur Android 13+) au démarrage et après connexion
        const sync = () => { if (Auth.isLogged()) this.register(); };
        window.addEventListener('zafrimo:login', () => setTimeout(sync, 500));
        sync();
    }

    hasPermission() {
        return new Promise(resolve => {
            if (!this.available()) return resolve(false);
            window.FirebasePlugin.hasPermission(ok => resolve(!!ok), () => resolve(false));
        });
    }

    // Faut-il proposer d'activer les notifications ? (jamais dans le navigateur)
    async shouldAskPermission() {
        if (!this.available() || Storage.get(PROMPT_KEY) === 'dismissed') return false;
        return !(await this.hasPermission());
    }

    dismissPrompt() {
        Storage.set(PROMPT_KEY, 'dismissed');
    }

    // Demande l'autorisation (iOS et Android 13+) puis enregistre le jeton
    async register() {
        if (!this.available()) return false;
        const fb = window.FirebasePlugin;

        const granted = await new Promise(resolve => {
            fb.grantPermission(ok => resolve(!!ok), () => resolve(false));
        });
        if (!granted) return false;

        this.fetchToken();
        return true;
    }

    fetchToken() {
        window.FirebasePlugin.getToken(
            (token) => this.saveToken(token),
            (err) => console.warn('push token:', err)
        );
    }

    saveToken(token) {
        if (!token) return;
        Storage.set(TOKEN_KEY, token);
        if (!Auth.isLogged()) return;
        Api.post('/profile/device-token', { token, platform: window.cordova.platformId })
            .catch(err => console.warn('push token non enregistré:', err));
    }

    // Seul l'appui sur une notification est traité ici : quand l'app est ouverte,
    // le temps réel affiche déjà la bannière et joue le son.
    handleMessage(message) {
        if (!message || !message.tap || !Auth.isLogged()) return;
        const link = Notifications.safeLink(message.link);
        if (link && this.app) this.app.router.go(link);
    }

    // Badge sur l'icône de l'application
    setBadge(count) {
        if (!this.available() || !window.FirebasePlugin.setBadgeNumber) return;
        window.FirebasePlugin.setBadgeNumber(count);
    }
}

export default new PushService();