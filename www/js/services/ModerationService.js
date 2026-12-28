import Storage from './StorageService.js';
import Api from './ApiService.js';
import settings from '../mocks/settings.js';

const BLOCKS_KEY = 'blocked_users';
const REPORTS_KEY = 'reports';

export const REPORT_TYPES = ['listing', 'news', 'user', 'conversation'];
export const REPORT_REASONS = ['spam', 'scam', 'fake', 'inappropriate', 'harassment', 'other'];

// Blocage, signalement et statuts de modération (cahier sections 8.1, 11 et 14)
// CONNECTÉ À L'API : GET|POST /blocks · DELETE /blocks/{id} · POST /reports
// La liste des bloqués est gardée sur le téléphone pour répondre tout de suite, et resynchronisée
// avec le serveur (c'est le serveur qui empêche réellement l'envoi de messages).
const REASON_TO_API = { spam: 'spam', scam: 'fraud', fake: 'fake', inappropriate: 'inappropriate', harassment: 'other', other: 'other' };

class ModerationService {
    constructor() {
        window.addEventListener('zafrimo:login', () => this.load().catch(() => {}));
        if (Storage.get('token')) setTimeout(() => this.load().catch(() => {}), 5000);
    }

    hasToken() { return !!Storage.get('token'); }

    // Remplace la liste locale par celle du serveur
    async load() {
        if (!this.hasToken()) return;
        const res = await Api.get('/blocks');
        Storage.set(BLOCKS_KEY, (res.blocks || []).map(b => ({
            id: String(b.id),
            name: b.display_name || '',
            photo: b.photo_url || '',
            blockedAt: b.blocked_at ? new Date(String(b.blocked_at).replace(' ', 'T')).getTime() : Date.now()
        })));
    }

    // ----- Blocage -----
    blockedUsers() {
        return Storage.get(BLOCKS_KEY) || [];
    }

    isBlocked(userId) {
        if (userId === undefined || userId === null) return false;
        return this.blockedUsers().some(u => String(u.id) === String(userId));
    }

    // user : { id, name, photo }
    block(user) {
        if (!user || user.id === undefined || user.id === null) return false;
        if (this.isBlocked(user.id)) return true;
        const entry = {
            id: String(user.id),
            name: user.name || '',
            photo: user.photo || '',
            blockedAt: Date.now()
        };
        Storage.set(BLOCKS_KEY, [entry, ...this.blockedUsers()]);
        if (this.hasToken()) {
            Api.post('/blocks', { blocked_id: Number(user.id) }).catch(() => {
                // le serveur a refusé : on annule le blocage affiché
                Storage.set(BLOCKS_KEY, this.blockedUsers().filter(u => String(u.id) !== String(user.id)));
            });
        }
        return true;
    }

    unblock(userId) {
        Storage.set(BLOCKS_KEY, this.blockedUsers().filter(u => String(u.id) !== String(userId)));
        if (this.hasToken()) Api.delete('/blocks/' + userId).catch(() => {});
    }

    // ----- Signalement -----
    reports() {
        return Storage.get(REPORTS_KEY) || [];
    }

    hasReported(type, targetId) {
        return this.reports().some(r => r.type === type && String(r.targetId) === String(targetId));
    }

    report({ type, targetId, reason, details = '' }) {
        if (!REPORT_TYPES.includes(type) || !REPORT_REASONS.includes(reason) || targetId === undefined || targetId === null) {
            throw new Error('invalid-report');
        }
        if (this.hasReported(type, targetId)) return { duplicate: true };

        const item = {
            id: 'r' + Date.now(),
            type,
            targetId: String(targetId),
            reason,
            details: String(details).trim().slice(0, 500),
            status: 'pending', // traité ensuite par l'administrateur
            createdAt: Date.now()
        };
        Storage.set(REPORTS_KEY, [item, ...this.reports()]);
        if (this.hasToken() && Number.isFinite(Number(targetId))) {
            Api.post('/reports', {
                reportable_type: type,
                reportable_id: Number(targetId),
                reason: REASON_TO_API[reason] || 'other',
                description: item.details || null
            }).catch(() => {});
        }
        return item;
    }

    // ----- Compte -----
    // Le statut vient du serveur : 'active' ou 'suspended'
    isSuspended(user) {
        return !!user && user.status === 'suspended';
    }

    // ----- Statut d'une annonce -----
    // 'pending' | 'rejected' | 'hidden' | 'published'
    listingStatus(listing) {
        if (!listing) return 'published';
        if (listing.status === 'pending' || listing.status === 'rejected') return listing.status;
        return listing.hidden ? 'hidden' : 'published';
    }

    // Visible par tout le monde (ni masquée, ni en attente, ni refusée)
    isListingPublic(listing) {
        return !!listing && !listing.hidden && (listing.status || 'published') === 'published';
    }

    // Modération préalable activée par l'administrateur (cahier section 11)
    preModeration() {
        return !!settings.preModeration;
    }
}

export default new ModerationService();