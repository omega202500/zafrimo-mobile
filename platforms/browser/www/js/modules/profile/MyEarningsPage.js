import Page from '../../core/Page.js';
import Auth from '../../services/AuthService.js';
import Consulting from '../../services/ConsultingService.js';
import { escapeHtml } from '../../core/Html.js';

export default class MyEarningsPage extends Page {
  static route = '/my-earnings';
  static access = 'consultant';
  static tabs = false;

  constructor(app, params = {}) {
    super(app, params);
    this.data = null;
  }

  async onEnter() {
    this.data = Consulting.wallet(Auth.user());
  }

  render() {
    const header = this.header(this.t('profile.myEarnings'), { back: true });
    const d = this.data;
    const money = (cents) => Consulting.formatMoney(cents);
    const ratePercent = Math.round((d.commissionRate || 0) * 100);
    const canWithdraw = d.availableCents >= d.minWithdrawalCents && d.availableCents > 0;

    return `
      <section>
        ${header}

        <div class="glass card wallet-card">
          <div class="wallet-label">${this.t('wallet.available')}</div>
          <div class="wallet-balance">${money(d.availableCents)}</div>
          <button class="btn btn-lime" id="withdrawBtn" ${canWithdraw ? '' : 'disabled'}>
            ${this.t('wallet.withdraw')}
          </button>
          ${canWithdraw ? '' : `<p class="muted wallet-hint">${this.t('wallet.minHint').replace('{min}', money(d.minWithdrawalCents))}</p>`}
        </div>

        <div class="stat-grid">
          <div class="glass card stat">
            <div class="stat-label">${this.t('wallet.pending')}</div>
            <div class="stat-value">${money(d.pendingCents)}</div>
            <div class="payment-row-meta">${this.t('wallet.pendingHint')}</div>
          </div>
          <div class="glass card stat">
            <div class="stat-label">${this.t('wallet.inProgress')}</div>
            <div class="stat-value">${money(d.inProgressCents)}</div>
            <div class="payment-row-meta">${this.t('wallet.inProgressHint')}</div>
          </div>
        </div>

        <div class="glass card">
          <h3 style="margin-bottom: 8px;">${this.t('wallet.summary')}</h3>
          <div class="earn-row">
            <span>${this.t('myEarnings.gross')}</span>
            <strong>${money(d.grossCents)}</strong>
          </div>
          <div class="earn-row">
            <span>${this.t('myEarnings.commission').replace('{n}', String(ratePercent))}</span>
            <strong>− ${money(d.commissionCents)}</strong>
          </div>
          <div class="earn-row">
            <span>${this.t('myEarnings.net')}</span>
            <strong>${money(d.netCents)}</strong>
          </div>
          <div class="earn-row">
            <span>${this.t('wallet.withdrawn')}</span>
            <strong>${money(d.withdrawnCents)}</strong>
          </div>
        </div>

        <div class="glass card">
          <h3 style="margin-bottom: 8px;">${this.t('wallet.withdrawals')}</h3>
          ${d.withdrawals.length === 0 ? `<p class="muted">${this.t('wallet.noWithdrawals')}</p>` : d.withdrawals.map(w => `
            <div class="earn-row">
              <div style="min-width: 0;">
                <div style="font-weight: 600;">${escapeHtml(w.reference)}</div>
                <div class="payment-row-meta">${Consulting.formatDate(w.createdAt)} · ${escapeHtml(this.t('withdraw.method.' + w.method))} ${escapeHtml(w.destination)}</div>
              </div>
              <div style="text-align: right;">
                <div class="price" style="font-size: 16px;">${money(w.amountCents)}</div>
                <span class="status-pill ${escapeHtml(w.status)}">${this.t('wallet.status.' + w.status)}</span>
              </div>
            </div>
          `).join('')}
          ${d.payouts.length > 0 ? `<h3 style="margin: 16px 0 8px;">${this.t('myEarnings.payoutsTitle')}</h3>` + d.payouts.map(po => `
            <div class="earn-row">
              <div style="min-width: 0;">
                <div style="font-weight: 600;">${escapeHtml(po.note || this.t('myEarnings.payoutNote'))}</div>
                <div class="payment-row-meta">${Consulting.formatDate(po.date)}</div>
              </div>
              <span class="price" style="font-size: 16px;">${money(po.amountCents)}</span>
            </div>
          `).join('') : ''}
          <p class="muted" style="margin-top: 12px; font-size: 13px;">${this.t('myEarnings.payoutsInfo')}</p>
        </div>

        <div class="glass card">
          <h3 style="margin-bottom: 8px;">${this.t('myEarnings.lastTitle')}</h3>
          ${d.payments.length === 0 ? `<p class="muted">${this.t('myEarnings.noEarnings')}</p>` : d.payments.slice(0, 20).map(p => `
            <div class="earn-row">
              <div style="min-width: 0;">
                <div style="font-weight: 600;">${escapeHtml(p.reference)}</div>
                <div class="payment-row-meta">${Consulting.formatDate(p.paidAt)}</div>
              </div>
              <div style="text-align: right;">
                <div class="price" style="font-size: 16px;">${money(p.netCents)}</div>
                <div class="payment-row-meta">${money(p.amountCents)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </section>
    `;
  }

  bindEvents() {
    const btn = this.el.querySelector('#withdrawBtn');
    if (btn) btn.onclick = () => this.app.router.go('/withdraw');
  }
}