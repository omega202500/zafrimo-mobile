// ─────────────────────────────────────────────────────────────────────────────
// Adresse de l'API Laravel : c'est le SEUL endroit à modifier.
// ─────────────────────────────────────────────────────────────────────────────

// 1) Production : l'URL de ton backend sur Render (toujours en https), terminée par /api
const PROD_API_URL = 'https://zafrimo-api.onrender.com/api'; // ← AJOUT DE "/api" ICI

// 2) Mets true pour construire l'APK de production
// const USE_PROD = true;
const USE_PROD = false;

// 3) Développement (backend lancé sur ton PC avec `php artisan serve`)
const DEV_PORT = 8000;
// Adresse du PC vue par l'application :
//  - '127.0.0.1'     : navigateur sur le PC, ou téléphone en USB avec `adb reverse`
//  - '192.168.1.225' : téléphone en Wi-Fi (IP du PC, sans espace)
const DEV_HOST = '127.0.0.1';

function devApiUrl() {
  return `http://${DEV_HOST}:${DEV_PORT}/api`;
}

export const API_URL = USE_PROD ? PROD_API_URL : devApiUrl();

// Racine du serveur (sans /api) : sert à construire les URLs des images (/storage/...)
export const ASSET_URL = API_URL.replace(/\/api\/?$/, '');

// Temps réel (WebSocket Laravel Reverb)
//  - Render gratuit : pas de WebSocket possible -> enabled: false (rafraîchissement régulier)
//  - Développement  : serveur lancé avec `php artisan reverb:start`
//  - Production VPS : renseigner PROD_WS avec le nom de domaine du VPS (wss, port 443)
const PROD_WS = { enabled: false, host: '', port: 443, tls: true, key: '' };

// key = REVERB_APP_KEY du .env du serveur (clé publique)
export const WS = USE_PROD
  ? PROD_WS
  : { enabled: true, host: DEV_HOST, port: 8080, tls: false, key: 'zafrimo-local-key' };