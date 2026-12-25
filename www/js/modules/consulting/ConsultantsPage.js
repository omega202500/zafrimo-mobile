import Page from '../../core/Page.js';
import Auth from '../../services/AuthService.js';
import Consulting from '../../services/ConsultingService.js';
import Moderation from '../../services/ModerationService.js';
import StarRating from '../../components/StarRating.js';
import { escapeHtml } from '../../core/Html.js';

const DEFAULT_AVATAR = 'assets/img/owner-avatar.webp';

// Liste des consultants (cahier 10) : recherche et accès à la fiche de chaque consultant (/consultant/:id).
export default class ConsultantsPage extends Page {
  static route = '/consultations';
  static access = 'auth';
  static tabs = true;

  constructor(app, params = {}) {
    super(app, params);
    this.consultants = [];
    this.searchQuery = '';
  }

  async onEnter() {
    this.consultants = Consulting.listConsultants(Auth.user());
  }

  filtered() {
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return this.consultants;

    return this.consultants.filter(c => [
      c.name || '',
      c.specialty || '',
      c.city || ''
    ].join(' ').toLowerCase().includes(q));
  }

  render() {
    return `
      <section>
        ${this.header(this.t('consultants.title'))}

        <input id="searchInput" class="field" placeholder="${this.t('consultants.searchPlaceholder')}" value="${escapeHtml(this.searchQuery)}" autocomplete="off">

        <div id="consultantList" style="margin-top: 14px;">${this.renderList()}</div>
      </section>
    `;
  }

  renderList() {
    if (this.consultants.length === 0) {
      return `
        <div class="glass card" style="text-align: center; padding: 24px;">
          <div style="font-size: 48px; margin-bottom: 12px;"><i class="fa-solid fa-user-tie" aria-hidden="true"></i></div>
          <h3>${this.t('consultants.empty')}</h3>
          <p class="muted">${this.t('consultants.emptyDesc')}</p>
        </div>
      `;
    }

    const list = this.filtered();
    if (list.length === 0) {
      return `
        <div class="glass card" style="text-align: center; padding: 24px;">
          <h3>${this.t('consultants.noResults')}</h3>
          <p class="muted">${this.t('consultants.noResultsDesc')}</p>
        </div>
      `;
    }

    return `<div class="glass card conv-list">${list.map(c => this.renderConsultantCard(c)).join('')}</div>`;
  }

  renderConsultantCard(c) {
    const blocked = Moderation.isBlocked(c.id);
    const online = !!c.online;

    return `
      <div class="conv-item" data-id="${escapeHtml(String(c.id))}">
        <div class="conv-avatar-wrap">
          <img class="conv-avatar ${online ? 'online' : ''}" src="${escapeHtml(c.photo || DEFAULT_AVATAR)}" alt="">
          ${online ? '<span class="conv-dot"></span>' : ''}
        </div>

        <div class="conv-main">
          <div class="conv-top">
            <span class="conv-name">${escapeHtml(c.name || '')}</span>
            <span class="conv-time">${Consulting.formatMoney(Consulting.priceCents(c))}</span>
          </div>
          <div class="conv-tags">
            ${c.specialty ? `<span class="status-pill published">${escapeHtml(c.specialty)}</span>` : ''}
            ${blocked ? `<span class="status-pill failed">${this.t('consultants.blocked')}</span>` : ''}
          </div>
          <div style="margin-top: 6px;">${new StarRating({ value: c.stars || 0 }).render()}</div>
        </div>
      </div>
    `;
  }

  // Redessine seulement la liste : le champ de recherche garde le clavier ouvert
  refreshList() {
    const list = this.el && this.el.querySelector('#consultantList');
    if (list) list.innerHTML = this.renderList();
  }

  bindEvents() {
    const search = this.el.querySelector('#searchInput');
    search.oninput = () => {
      this.searchQuery = search.value;
      this.refreshList();
    };

    this.el.querySelector('#consultantList').onclick = (e) => {
      const item = e.target.closest('.conv-item');
      if (item) this.app.router.go('/consultant/' + encodeURIComponent(item.dataset.id));
    };
  }
}
