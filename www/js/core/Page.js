import I18n from '../services/I18nService.js';
import Auth from '../services/AuthService.js';
import Notifications from '../services/NotificationService.js';
import { escapeHtml } from './Html.js';

export default class Page {
  static route = '/';
  static access = 'public';
  static tabs = false;       // true => affiche la barre de navigation
  static fullscreen = false; // true => page plein écran (chat)

  constructor(app, params = {}) {
    this.app = app;
    this.params = params;
    this.el = null;
  }

  t(key) {
    return I18n.t(key);
  }

  header(title, options = true) {
    const back = typeof options === 'boolean' ? options : (options?.back !== false);
    const showNotifications = typeof options === 'object' && options?.notifications !== undefined
      ? options.notifications
      : Auth.isLogged();
    const unread = showNotifications ? Notifications.unreadCount() : 0;

    return `<div class="topbar">
      ${back ? `<button class="round" data-back aria-label="${this.t('common.back')}">&#8249;</button>` : '<span></span>'}
      <strong>${escapeHtml(title)}</strong>
      ${showNotifications ? `<div class="topbar-actions">
        <button class="round bell" data-go="/notifications" aria-label="${this.t('notif.title')}"><i class="fa-solid fa-bell" aria-hidden="true"></i><span class="bell-badge" data-bell-badge ${unread ? '' : 'hidden'}>${unread > 9 ? '9+' : unread}</span></button>
        <button class="round profile-btn" data-go="/profile" aria-label="${this.t('nav.profile')}">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
        </button>
      </div>` : '<span></span>'}
    </div>`;
  }

  render() {
    return '';
  }

  async onEnter() {}   // chargement des données (le DOM n'existe pas encore)
  bindEvents() {}      // écouteurs propres à la page
  onMounted() {}       // appelé quand le DOM est prêt (timers, abonnements, scroll)
  onLeave() {}         // nettoyage (timers, sockets)

  // Boutons communs : navigation et retour
  bindCommon() {
    this.el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => this.app.router.go(b.dataset.go));
    this.el.querySelectorAll('[data-back]').forEach(b => b.onclick = () => this.app.router.back());
  }

  async mount(container, isStale = () => false) {
    await this.onEnter();
    if (isStale()) return false; // l'utilisateur a déjà navigué ailleurs
    container.innerHTML = this.render();
    this.el = container;
    this.bindCommon();
    this.bindEvents();
    this.onMounted();
    return true;
  }

  // Redessine la page (utilisé par MessagesPage, ListingDetailPage, MyListingsPage)
  reRender() {
    if (!this.el) return;
    this.el.innerHTML = this.render();
    this.bindCommon();
    this.bindEvents();
    this.onMounted();
  }
}