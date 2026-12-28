import Page from '../../core/Page.js';
import Notifications from '../../services/NotificationService.js';
import PushService from '../../services/PushService.js';
import { escapeHtml } from '../../core/Html.js';
import I18n from '../../services/I18nService.js';

// Centre de notifications (cahier 8.3)
export default class NotificationsPage extends Page {
  static route = '/notifications';
  static access = 'auth';
  static tabs = false;

  constructor(app, params = {}) {
    super(app, params);
    this.items = [];
    this.showPrompt = false;
    this.limit = 20; // nombre de notifications affichées
  }

  async onEnter() {
    if (!Notifications.loaded) {
      try { await Notifications.refresh(); } catch (e) { /* réseau coupé : on affiche ce qui est en mémoire */ }
    } else {
      Notifications.refresh().then(() => {
        if (this.app.router.current !== this) return;
        this.items = Notifications.all();
        this.reRender();
      }).catch(() => {});
    }
    this.items = Notifications.all();
    this.showPrompt = await PushService.shouldAskPermission();
  }

  renderItem(item) {
    const info = Notifications.describe(item);
    return `
      <div class="notif-item ${item.read ? '' : 'unread'}" data-id="${escapeHtml(item.id)}" data-link="${escapeHtml(item.link || '')}">
        <div class="notif-icon"><i class="${info.icon}" aria-hidden="true"></i></div>
        <div class="notif-body">
          <div class="row">
            <strong style="font-size: 14px;">${escapeHtml(info.title)}</strong>
            <span class="muted notif-time">${Notifications.timeAgo(item.createdAt)}</span>
          </div>
          <p class="muted notif-text">${escapeHtml(info.text)}</p>
        </div>
      </div>
    `;
  }

  render() {
    const unread = this.items.filter(n => !n.read).length;

    return `
      <section>
        ${this.header(this.t('notif.title'), { back: true })}

        ${this.showPrompt ? `
        <div class="glass card push-prompt">
          <strong>${this.t('notif.promptTitle')}</strong>
          <p class="muted" style="font-size: 14px;">${this.t('notif.promptText')}</p>
          <div class="actions">
            <button class="btn btn-glass" id="promptLater">${this.t('notif.promptLater')}</button>
            <button class="btn btn-lime" id="promptEnable">${this.t('notif.promptEnable')}</button>
          </div>
        </div>
        ` : ''}

        ${this.items.length === 0 ? `
        <div class="glass card" style="text-align: center; padding: 24px;">
          <div style="font-size: 48px; margin-bottom: 12px;"><i class="fa-solid fa-bell" aria-hidden="true"></i></div>
          <h3>${this.t('notif.empty')}</h3>
          <p class="muted">${this.t('notif.emptyDesc')}</p>
        </div>
        ` : `
        <div class="row" style="margin-bottom: 14px;">
          <span class="muted">${this.t('notif.unread').replace('{n}', String(unread))}</span>
          <button class="chip" id="markAllRead" style="font-size: 12px; padding: 6px 12px;" ${unread ? '' : 'hidden'}>${this.t('notif.markAll')}</button>
        </div>

        <div class="glass card" style="padding: 6px;">
          ${this.items.slice(0, this.limit).map(n => this.renderItem(n)).join('')}
        </div>
        ${this.items.length > this.limit ? `
        <button class="btn btn-glass" id="showMore" type="button">${{ fr: 'Voir plus', en: 'Show more', it: 'Mostra altro' }[I18n.getCurrentLang()] || 'Voir plus'}</button>
        ` : ''}
        `}
      </section>
    `;
  }

  bindEvents() {
    this.el.querySelectorAll('.notif-item').forEach(el => {
      el.onclick = () => {
        Notifications.markRead(el.dataset.id);
        if (el.dataset.link) {
          this.app.router.go(el.dataset.link);
        } else {
          this.items = Notifications.all();
          this.reRender();
        }
      };
    });

    const more = this.el.querySelector('#showMore');
    if (more) {
      more.onclick = () => {
        this.limit += 20;
        this.reRender();
      };
    }

    const markAll = this.el.querySelector('#markAllRead');
    if (markAll) {
      markAll.onclick = () => {
        Notifications.markAllRead();
        this.items = Notifications.all();
        this.reRender();
      };
    }

    // Autorisation des notifications push (visible seulement dans l'application installée)
    const enable = this.el.querySelector('#promptEnable');
    if (enable) {
      enable.onclick = async () => {
        await PushService.register();
        PushService.dismissPrompt(); // on ne repose pas la question, l'utilisateur a répondu
        this.showPrompt = false;
        this.reRender();
      };
    }

    const later = this.el.querySelector('#promptLater');
    if (later) {
      later.onclick = () => {
        PushService.dismissPrompt();
        this.showPrompt = false;
        this.reRender();
      };
    }
  }
}