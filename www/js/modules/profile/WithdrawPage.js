import Page from '../../core/Page.js';
import Auth from '../../services/AuthService.js';
import Consulting, { WITHDRAW_METHODS } from '../../services/ConsultingService.js';
import Validator from '../../core/Validator.js';
import Toast from '../../components/Toast.js';
import { setFieldError } from '../../core/FormUtils.js';

// Contrôle IBAN : format + clé de contrôle (modulo 97)
export function isValidIban(raw) {
  const iban = String(raw || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const value = ch >= 'A' ? ch.charCodeAt(0) - 55 : ch;
    rest = Number(String(rest) + value) % 97;
  }
  return rest === 1;
}

// "12,50" ou "12.50" -> 1250 (centimes). NaN si illisible.
export function parseEuroToCents(text) {
  const clean = String(text || '').trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return NaN;
  return Math.round(parseFloat(clean) * 100);
}

export default class WithdrawPage extends Page {
  static route = '/withdraw';
  static access = 'consultant';
  static tabs = false;

  constructor(app, params = {}) {
    super(app, params);
    this.wallet = null;
    this.method = 'bank';
    this.busy = false;
  }

  async onEnter() {
    this.wallet = Consulting.wallet(Auth.user());
  }

  render() {
    const money = (cents) => Consulting.formatMoney(cents);
    const w = this.wallet;

    return `
      <section>
        ${this.header(this.t('withdraw.title'), { back: true })}

        <div class="glass card wallet-card">
          <div class="wallet-label">${this.t('wallet.available')}</div>
          <div class="wallet-balance">${money(w.availableCents)}</div>
        </div>

        <form id="withdrawForm" class="glass card" novalidate>
          <label class="field-label" for="amount">${this.t('withdraw.amount')} (€)</label>
          <input id="amount" class="field" type="text" inputmode="decimal" autocomplete="off" placeholder="0,00">
          <div class="chips" style="margin-top: 0;">
            <button type="button" class="chip" id="allBtn">${this.t('withdraw.all')}</button>
          </div>

          <label class="field-label">${this.t('withdraw.method')}</label>
          <div class="chips" style="margin-top: 0;">
            ${WITHDRAW_METHODS.map(m => `
              <button type="button" class="chip ${this.method === m ? 'on' : ''}" data-method="${m}">${this.t('withdraw.method.' + m)}</button>
            `).join('')}
          </div>

          <label class="field-label" for="destination" id="destLabel"></label>
          <input id="destination" class="field" autocomplete="off" autocapitalize="characters">

          <p class="muted" style="margin-bottom: 14px;">${this.t('withdraw.info').replace('{min}', money(w.minWithdrawalCents))}</p>

          <button type="submit" class="btn btn-lime" id="submitBtn" style="margin-bottom: 0;">${this.t('withdraw.submit')}</button>
        </form>
      </section>
    `;
  }

  bindEvents() {
    this.updateMethodUI();

    this.el.querySelectorAll('.chip[data-method]').forEach(btn => {
      btn.onclick = () => {
        this.method = btn.dataset.method;
        this.el.querySelectorAll('.chip[data-method]').forEach(b => b.classList.toggle('on', b === btn));
        setFieldError(this.el, 'destination', '');
        this.updateMethodUI();
      };
    });

    this.el.querySelector('#allBtn').onclick = () => {
      const cents = this.wallet.availableCents;
      this.el.querySelector('#amount').value = (cents / 100).toFixed(2).replace('.', ',');
      setFieldError(this.el, 'amount', '');
    };

    this.el.querySelector('#withdrawForm').onsubmit = (e) => {
      e.preventDefault();
      this.handleSubmit();
    };
  }

  updateMethodUI() {
    const isBank = this.method === 'bank';
    this.el.querySelector('#destLabel').textContent = this.t(isBank ? 'withdraw.iban' : 'withdraw.paypalEmail');
    const input = this.el.querySelector('#destination');
    input.placeholder = isBank ? 'IT60 X054 2811 1010 0000 0123 456' : 'email@example.com';
    input.type = isBank ? 'text' : 'email';
    input.value = '';
  }

  handleSubmit() {
    if (this.busy) return;
    const money = (cents) => Consulting.formatMoney(cents);
    const w = this.wallet;

    const amountCents = parseEuroToCents(this.el.querySelector('#amount').value);
    const destination = this.el.querySelector('#destination').value.trim();
    let hasError = false;

    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      setFieldError(this.el, 'amount', this.t('withdraw.errAmount'));
      hasError = true;
    } else if (amountCents < w.minWithdrawalCents) {
      setFieldError(this.el, 'amount', this.t('withdraw.errMin').replace('{min}', money(w.minWithdrawalCents)));
      hasError = true;
    } else if (amountCents > w.availableCents) {
      setFieldError(this.el, 'amount', this.t('withdraw.errMax'));
      hasError = true;
    } else {
      setFieldError(this.el, 'amount', '');
    }

    const destOk = this.method === 'bank' ? isValidIban(destination) : Validator.email(destination);
    if (!destOk) {
      setFieldError(this.el, 'destination', this.t(this.method === 'bank' ? 'withdraw.errIban' : 'withdraw.errEmail'));
      hasError = true;
    } else {
      setFieldError(this.el, 'destination', '');
    }

    if (hasError) return;

    this.busy = true;
    const submitBtn = this.el.querySelector('#submitBtn');
    submitBtn.disabled = true;

    try {
      Consulting.requestWithdrawal(Auth.user(), { amountCents, method: this.method, destination });
      Toast.show(this.t('withdraw.success'), { type: 'success' });
      this.app.router.go('/my-earnings');
    } catch (err) {
      // Le solde a pu changer entre-temps : on affiche le message correspondant
      const key = err.message === 'insufficient' ? 'withdraw.errMax'
        : err.message === 'below-min' ? 'withdraw.errMin' : 'withdraw.errGeneric';
      Toast.show(this.t(key).replace('{min}', money(w.minWithdrawalCents)), { type: 'error' });
      this.busy = false;
      submitBtn.disabled = false;
    }
  }
}