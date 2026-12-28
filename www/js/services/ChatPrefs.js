import Storage from './StorageService.js';

// Préférences d'une discussion (enregistrées sur ce téléphone) : muted, theme, clearedId
export default {
  get(id) { return (Storage.get('chat_prefs') || {})[id] || {}; },
  set(id, patch) {
    const all = Storage.get('chat_prefs') || {};
    all[id] = { ...all[id], ...patch };
    Storage.set('chat_prefs', all);
  }
};
