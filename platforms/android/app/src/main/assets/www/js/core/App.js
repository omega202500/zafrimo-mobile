import Router from './Router.js';
import TabSwipe from './TabSwipe.js';
import routes from '../routes.js';
import I18n from '../services/I18nService.js';
import PushService from '../services/PushService.js';
import NotificationHub from '../services/NotificationHub.js';
import SystemService from '../services/SystemService.js';
import Auth from '../services/AuthService.js';
import ConversationService from '../services/ConversationService.js';

export default class App {
  async init() {
    await I18n.load(I18n.getCurrentLang());
    document.documentElement.lang = I18n.getCurrentLang();
    if (/Android [1-7]\./.test(navigator.userAgent)) document.body.classList.add('low-end'); // flou et animations allégés
    document.body.classList.add('platform-' + ((window.cordova && window.cordova.platformId) || 'web'));
    this.router = new Router(this, routes);
    SystemService.start(this);    // connexion, session expirée, erreurs non gérées
    if (Auth.isLogged()) Auth.refresh().catch(() => {}); // rôle, statut et étoiles à jour depuis le serveur
    this.router.start();
    new TabSwipe(this.router).start(); // balayage entre les rubriques
    ConversationService.start();  // conversations et messages non lus (rafraîchissement régulier)
    NotificationHub.start(this);  // compteurs en direct et bannière
    PushService.init(this);       // notifications push Firebase
  }
}