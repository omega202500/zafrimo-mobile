// Localisation des annonces : position GPS, adresse -> coordonnées, liens de carte.
// TODO API : si le serveur Laravel géocode les adresses, remplacer geocode() par un appel à l'API.
const GEOCODE_URL = 'https://nominatim.openstreetmap.org/search';
const GEOCODE_TIMEOUT_MS = 10000;

const round = (n) => Math.round(n * 1e6) / 1e6;

class LocationService {
    // Les coordonnées stockées sont-elles utilisables ?
    hasCoords(item) {
        const lat = Number(item && item.lat);
        const lng = Number(item && item.lng);
        return item != null && item.lat != null && item.lng != null
            && Number.isFinite(lat) && Number.isFinite(lng)
            && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    }

    // Position actuelle de l'appareil. Erreur : code 'denied' | 'unsupported' | 'error'
    getCurrentPosition() {
        return new Promise((resolve, reject) => {
            if (!navigator.geolocation) {
                return reject(Object.assign(new Error('unsupported'), { code: 'unsupported' }));
            }
            navigator.geolocation.getCurrentPosition(
                (p) => resolve({ lat: round(p.coords.latitude), lng: round(p.coords.longitude) }),
                (e) => reject(Object.assign(new Error('geo'), { code: e && e.code === 1 ? 'denied' : 'error' })),
                { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
            );
        });
    }

    // Adresse -> coordonnées. Renvoie { lat, lng } ou null si l'adresse est introuvable.
    async geocode(query) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), GEOCODE_TIMEOUT_MS);
        try {
            const url = `${GEOCODE_URL}?format=json&limit=1&countrycodes=it&q=${encodeURIComponent(query)}`;
            const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
            if (!res.ok) throw new Error('geocode-failed');
            const list = await res.json();
            if (!Array.isArray(list) || list.length === 0) return null;
            const lat = Number(list[0].lat);
            const lng = Number(list[0].lon);
            return Number.isFinite(lat) && Number.isFinite(lng) ? { lat: round(lat), lng: round(lng) } : null;
        } finally {
            clearTimeout(timer);
        }
    }

    // Carte intégrée (OpenStreetMap) centrée sur le point
    embedUrl(lat, lng) {
        const la = Number(lat);
        const lo = Number(lng);
        const d = 0.006;
        return `https://www.openstreetmap.org/export/embed.html?bbox=${lo - d},${la - d},${lo + d},${la + d}&layer=mapnik&marker=${la},${lo}`;
    }

    // Lien vers l'application de cartes : par coordonnées, sinon par adresse
    mapsUrl(item) {
        const query = this.hasCoords(item)
            ? `${Number(item.lat)},${Number(item.lng)}`
            : [item.address, item.city].filter(Boolean).join(', ');
        return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
    }

    openExternal(url) {
        if (window.cordova) window.open(url, '_system');
        else window.open(url, '_blank', 'noopener');
    }
}

export default new LocationService();