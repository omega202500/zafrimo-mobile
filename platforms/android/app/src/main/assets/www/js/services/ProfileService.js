import Storage from './StorageService.js';
import Auth from './AuthService.js';
import Api from './ApiService.js';

export const LIMITS = { usernameMin: 2, usernameMax: 30, specialtyMax: 60, descriptionMax: 500 };

// Profil du membre (cahier 6.2, 6.3 et 8.2)
// API : POST /profile (profil + photo) · POST /profile/status (disponibilité)
class ProfileService {
    // Propriétaire / professionnel / consultant : profil public complet
    isOwnerProfile(user) {
        return !!user && user.role !== 'visitor';
    }

    // Le membre est-il disponible pour répondre ? (cahier 8.2)
    isAvailable(user) {
        return !user || user.available !== false;
    }

    // Mise à jour immédiate à l'écran, puis envoi au serveur (annulée si le serveur refuse)
    setAvailable(value) {
        const user = Auth.user();
        if (!user) return;
        const previous = user.available !== false;
        Storage.set('user', { ...user, available: !!value });
        Api.post('/profile/status', { availability_status: value ? 'available' : 'unavailable' })
            .catch(() => {
                const u = Auth.user();
                if (u) Storage.set('user', { ...u, available: previous });
            });
    }

    // Réduit une photo de profil (max 400 px) pour garder un stockage léger
    shrinkImage(dataUrl, max = 400) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                const ratio = Math.min(1, max / Math.max(img.width, img.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(img.width * ratio);
                canvas.height = Math.round(img.height * ratio);
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL('image/jpeg', 0.8));
            };
            img.onerror = () => reject(new Error('unsupported-format'));
            img.src = dataUrl;
        });
    }

    // Renvoie les erreurs sous la forme { champ: 'clé de traduction' } (vide si tout est bon)
    validate(data, { isOwner }) {
        const errors = {};
        const name = (data.username || '').trim();

        if (name.length < LIMITS.usernameMin || name.length > LIMITS.usernameMax) {
            errors.username = 'editProfile.errUsername';
        }
        if (!(data.city || '').trim()) {
            errors.city = 'editProfile.errCity';
        }
        if (isOwner) {
            const from = data.hoursFrom || '';
            const to = data.hoursTo || '';
            // Les deux heures ensemble ou aucune, et la fin après le début
            if ((from && !to) || (!from && to) || (from && to && to <= from)) {
                errors.hours = 'editProfile.errHours';
            }
        }
        return errors;
    }

    // Le numéro de téléphone n'est jamais modifié ni affiché ici (cahier 6.2)
    async update(data) {
        const user = Auth.user();
        if (!user) throw new Error('not-logged');

        const body = {
            display_name: data.username.trim(),
            city: data.city.trim()
        };

        if (this.isOwnerProfile(user)) {
            body.specialty = (data.specialty || '').trim().slice(0, LIMITS.specialtyMax);
            body.hours_from = data.hoursFrom || null;
            body.hours_to = data.hoursTo || null;
            body.description = (data.description || '').trim().slice(0, LIMITS.descriptionMax);
        }

        // Nouvelle photo (data URL) → envoyée ; photo retirée → remove_photo ; sinon on ne touche à rien
        if (data.photo && data.photo.startsWith('data:')) body.photo_data = data.photo;
        else if (!data.photo && user.photo) body.remove_photo = true;

        const res = await Api.post('/profile', body);
        const next = Auth.mapUser(res.user);
        Storage.set('user', next);
        return next;
    }
}

export default new ProfileService();