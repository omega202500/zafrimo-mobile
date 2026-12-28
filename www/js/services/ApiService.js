import Storage from './StorageService.js';
import { API_URL } from '../config.js'; // l'adresse de l'API se change dans js/config.js

export { API_URL };
const TIMEOUT_MS = 15000;        // écritures (envoi, modification)
const READ_TIMEOUT_MS = 25000;   // lectures : un serveur qui se réveille peut mettre plus de 15 s
const MAX_PARALLEL = 3;          // requêtes simultanées au maximum : au-delà, elles font la queue

// File d'attente : l'application ne bombarde plus un petit serveur de dizaines de requêtes d'un coup
let running = 0;
const waiting = [];
function acquire() {
  return new Promise(resolve => {
    if (running < MAX_PARALLEL) { running++; resolve(); } else { waiting.push(resolve); }
  });
}
function release() {
  const next = waiting.shift();
  if (next) next(); else running--;
}

// Erreur d'API. status = 0 quand il n'y a pas de réponse (réseau coupé, délai dépassé).
export class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

class ApiService {
  // options.timeout : délai en ms (envoi de photos = plus long que le délai par défaut)
  async request(method, path, body, options = {}) {
    // Une lecture (GET) qui échoue faute de réponse est retentée une fois (réveil du serveur, réseau instable)
    const isRead = method === 'GET';
    const timeout = options.timeout || (isRead ? READ_TIMEOUT_MS : TIMEOUT_MS);
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.send(method, path, body, timeout);
      } catch (err) {
        const noAnswer = err instanceof ApiError && err.status === 0;
        if (!(isRead && noAnswer && attempt < 2)) throw err;
      }
    }
  }

  async send(method, path, body, timeout) {
    await acquire(); // le délai ne commence qu'une fois la requête réellement partie
    try {
      return await this.sendNow(method, path, body, timeout);
    } finally {
      release();
    }
  }

  async sendNow(method, path, body, timeout) {
    const token = Storage.get('token');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;

    let res;
    try {
      res = await fetch(API_URL + path, {
        method,
        signal: controller.signal,
        headers: {
          // Pour un FormData (envoi de photo), le navigateur fixe lui-même le Content-Type
          ...(!isForm && { 'Content-Type': 'application/json' }),
          Accept: 'application/json',
          ...(token && { Authorization: `Bearer ${token}` })
        },
        body: body === undefined ? undefined : (isForm ? body : JSON.stringify(body))
      });
    } catch (err) {
      // Pas de réseau, serveur injoignable ou délai dépassé
      throw new ApiError(err.name === 'AbortError' ? 'timeout' : 'network', 0);
    } finally {
      clearTimeout(timer);
    }

    // Jeton refusé : la session a expiré. (Sans jeton envoyé, par exemple un mauvais mot de passe à la connexion,
    // ce n'est pas une expiration.)
    if (res.status === 401 && token) {
      Storage.remove('token');
      Storage.remove('user');
      window.dispatchEvent(new CustomEvent('zafrimo:session-expired'));
      throw new ApiError('session-expired', 401);
    }

    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      throw new ApiError((data && data.message) || String(res.status), res.status, data);
    }
    return data;
  }

  get(path) { return this.request('GET', path); }
  post(path, body, options) { return this.request('POST', path, body, options); }
  put(path, body, options) { return this.request('PUT', path, body, options); }
  patch(path, body, options) { return this.request('PATCH', path, body, options); }
  patch(path, body) { return this.request('PATCH', path, body); }
  delete(path) { return this.request('DELETE', path); }
}

export default new ApiService();