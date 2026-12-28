import ConversationService from '../services/ConversationService.js';
import Moderation from '../services/ModerationService.js';
import ActionSheet from './ActionSheet.js';
import Dialog from './Dialog.js';
import ReportModal from './ReportModal.js';
import { escapeHtml } from '../core/Html.js';
import Prefs from '../services/ChatPrefs.js';
import Storage from '../services/StorageService.js';
import I18n from '../services/I18nService.js';
import Toast from './Toast.js';
import Notifications from '../services/NotificationService.js';

// Mode silencieux : ni bannière ni son pour cette discussion
Notifications.addSuppressor(item => {
    const m = String(item.link || '').match(/^\/(?:chat|consultation)\/(\d+)$/);
    return item.event === 'message.received' && !!(m && Prefs.get(m[1]).muted);
});

const TXT = {
    fr: { theme: 'Thème de la discussion', mute: 'Mode silencieux', unmute: 'Réactiver le son', clear: 'Effacer la discussion', clearText: 'Les messages seront masqués sur ce téléphone.', soon: 'Bientôt disponible', msg: 'Message', t1: 'Vert ZafriMo', t2: 'Nuit', t3: 'Forêt' },
    en: { theme: 'Chat theme', mute: 'Mute', unmute: 'Unmute', clear: 'Clear chat', clearText: 'Messages will be hidden on this phone.', soon: 'Coming soon', msg: 'Message', t1: 'ZafriMo green', t2: 'Night', t3: 'Forest' },
    it: { theme: 'Tema della chat', mute: 'Silenzia', unmute: 'Riattiva audio', clear: 'Svuota chat', clearText: 'I messaggi saranno nascosti su questo telefono.', soon: 'Presto disponibile', msg: 'Messaggio', t1: 'Verde ZafriMo', t2: 'Notte', t3: 'Foresta' }
};
const tx = key => (TXT[I18n.getCurrentLang()] || TXT.fr)[key];
const THEMES = ['', 'theme-night', 'theme-forest'];

const svg = d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
    video: svg('<rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10l6-3v10l-6-3"/>'),
    call: svg('<path d="M5 3h4l2 5-2.500 1.500a12 12 0 006 6L16 13l5 2v4a2 2 0 01-2 2A16 16 0 013 5a2 2 0 012-2z"/>'),
    smile: svg('<circle cx="12" cy="12" r="9"/><path d="M8 14s1.500 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>'),
    clip: svg('<path d="M20 11l-8.500 8.500a5 5 0 01-7-7L13 4a3.500 3.500 0 015 5l-8.500 8.500a2 2 0 01-3-3L14 7"/>'),
    camera: svg('<path d="M4 8h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="3.500"/>'),
    mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>'),
    send: svg('<path d="M4 4l17 8-17 8 3-8zM7 12h14"/>')
};
const clock = ms => { const s = Math.round((ms || 0) / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const avatar = (photo, name) => photo
    ? `<img class="chat-avatar" src="${escapeHtml(photo)}" alt="">`
    : `<span class="chat-avatar">${escapeHtml((name || '?').charAt(0).toUpperCase())}</span>`;

const MORE_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>`;

const TICK = '<path d="M1.5 8.5l3.5 3.5L12 4.5" />';
const TICK2 = '<path d="M6.5 11.8l.9.9L14.5 5" />';

// Flèches d'état : ✓ envoyé · ✓✓ reçu · ✓✓ colorées = lu
function ticks(status) {
    const double = status === 'delivered' || status === 'read';
    return `<span class="chat-ticks ${status}" data-status="${status}" aria-label="${status}">
        <svg width="16" height="12" viewBox="0 0 16 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${TICK}${double ? TICK2 : ''}</svg>
    </span>`;
}

export default class ChatView {
    constructor(props) {
        this.props = props;
        this.conv = props.conv;
        this.isExpired = props.isExpired || false;
        this.isBlocked = props.isBlocked || false;
        this.t = props.t || ((key) => key);
        this.mediaRecorder = null;
        this.mediaStream = null;
        this.voiceChunks = [];
        this.voiceStartedAt = 0;
        this.voicePausedAt = 0;
        this.voicePausedMs = 0;
        this.cancelVoice = false;
        this.voiceTimer = null;
    }

    // En-tête commun aux deux types de chat (nom, statut en ligne, menu)
    static header(conv, t) {
        const o = conv.other || {};
        const online = !!o.online;
        return `
            <div class="topbar chat-head">
                <button class="chat-icon" type="button" data-back aria-label="${escapeHtml(t('common.back'))}">‹</button>
                <div class="chat-who" data-profile>
                    ${avatar(o.photo, o.name)}
                    <div class="chat-title">
                        <strong>${escapeHtml(o.name || '')}</strong>
                        <div class="chat-status ${online ? 'on' : ''}">${online ? t('owner.online') : t('owner.offline')}</div>
                    </div>
                </div>
                <button class="chat-icon" type="button" data-soon aria-label="Vidéo">${I.video}</button>
                <button class="chat-icon" type="button" data-soon aria-label="Appel">${I.call}</button>
                <button class="chat-icon" type="button" data-menu aria-label="${escapeHtml(t('chat.menu'))}">${MORE_ICON}</button>
            </div>
        `;
    }

    // Branche le menu "⋯" et le bouton "Débloquer".
    // onChanged : appelé après un blocage/déblocage (la page se redessine).
    static bindModeration(root, conv, { t, goTo, onChanged }) {
        const other = conv.other || {};

        const menuBtn = root.querySelector('[data-menu]');
        if (menuBtn) {
            menuBtn.onclick = () => {
                const blocked = Moderation.isBlocked(other.id);

                const blockItem = blocked
                    ? {
                        label: t('block.unblock'),
                        onClick: () => {
                            Moderation.unblock(other.id);
                            onChanged();
                        }
                    }
                    : {
                        label: t('block.action'),
                        danger: true,
                        onClick: async () => {
                            const ok = await Dialog.confirm({
                                title: t('block.confirmTitle').replace('{name}', escapeHtml(other.name || '')),
                                message: t('block.confirmText'),
                                confirmText: t('block.confirm'),
                                cancelText: t('common.cancel'),
                                danger: true
                            });
                            if (ok) {
                                Moderation.block(other);
                                onChanged();
                            }
                        }
                    };

                const muted = !!Prefs.get(conv.id).muted;
                ChatView.openMenu([
                        {
                            label: tx('theme'),
                            onClick: () => ActionSheet.open({
                                cancelText: t('common.cancel'),
                                items: THEMES.map((theme, i) => ({
                                    label: tx('t' + (i + 1)),
                                    onClick: () => { Prefs.set(conv.id, { theme }); onChanged(); }
                                }))
                            })
                        },
                        { label: tx(muted ? 'unmute' : 'mute'), onClick: () => Prefs.set(conv.id, { muted: !muted }) },
                        blockItem,
                        {
                            label: tx('clear'),
                            onClick: async () => {
                                const ok = await Dialog.confirm({ title: tx('clear'), message: tx('clearText'), confirmText: tx('clear'), cancelText: t('common.cancel'), danger: true });
                                if (!ok) return;
                                Prefs.set(conv.id, { clearedId: Math.max(0, ...conv.messages.map(m => Number(m.id) || 0)) });
                                onChanged();
                            }
                        },
                        { label: t('report.conversation'), onClick: () => ReportModal.open({ type: 'conversation', targetId: conv.id }) }
                ]);
            };
        }

        const profile = root.querySelector('[data-profile]');
        if (profile) profile.onclick = () => goTo('/owner/' + encodeURIComponent(String(other.id || '')));
        root.querySelectorAll('[data-soon]').forEach(b => { b.onclick = () => Toast.show(tx('soon')); });
        root.querySelector('.chat-page')?.classList.add(Prefs.get(conv.id).theme || 'theme-default');

        const unblockBtn = root.querySelector('#unblockBtn');
        if (unblockBtn) {
            unblockBtn.onclick = () => {
                Moderation.unblock(other.id);
                onChanged();
            };
        }
    }

    static openMenu(items) {
        const host = document.createElement('div');
        host.className = 'chat-menu-backdrop';
        host.innerHTML = `<div class="chat-menu" role="menu">${items.map((it, i) =>
            `<button type="button" role="menuitem" data-i="${i}">${escapeHtml(it.label)}</button>`).join('')}</div>`;
        const close = () => { host.remove(); window.removeEventListener('hashchange', close); };
        host.onclick = e => {
            const i = e.target.dataset?.i;
            close();
            if (i !== undefined) items[Number(i)].onClick();
        };
        window.addEventListener('hashchange', close);
        document.body.appendChild(host);
    }

    render() {
        return `
            <div class="chat-container">
                ${this.renderMessages()}
                ${this.renderInput()}
            </div>
        `;
    }

    renderMessages() {
        const { conv } = this;
        const cleared = Prefs.get(conv?.id).clearedId || 0;
        const list = (conv?.messages || []).filter(m => !(Number(m.id) <= cleared));
        const body = (list.length === 0)
            ? `<p class="muted chat-empty">${this.t('chat.noMessages')}</p>`
            : list.map(m => this.renderMessage(m)).join('');
        return `<div class="chat-messages">${body}</div>`;
    }

    // Anciens messages sans état : lus si l'autre a répondu depuis, sinon reçus
    statusOf(msg) {
        if (msg.status) return msg.status;
        const msgs = (this.conv && this.conv.messages) || [];
        return msgs.some(m => m.sender === 'other' && m.sentAt > msg.sentAt) ? 'read' : 'delivered';
    }

    // Met à jour les flèches d'un message sans redessiner le chat
    static updateStatus(root, msgId, status) {
        const el = root.querySelector(`[data-msg-id="${CSS.escape(String(msgId))}"] .chat-ticks`);
        if (el) el.outerHTML = ticks(status);
    }

    // Anciens messages sans état : lus si l'autre a répondu depuis, sinon reçus
    renderMessage(msg) {
        const isMe = msg.sender === 'me';
        const time = ConversationService.formatTime(msg.sentAt);
        return `
            <div class="chat-message ${isMe ? 'me' : 'other'}" data-msg-id="${escapeHtml(String(msg.id))}">
                <div class="chat-bubble">
                    ${msg.reply ? `<div class="quote" data-ref="${escapeHtml(String(msg.reply.id))}"><strong>${escapeHtml(this.authorName(msg.reply.mine))}</strong><span>${escapeHtml(msg.reply.text || '')}</span></div>` : ''}
                    ${msg.type === 'audio' ? this.renderVoice(msg, isMe) : `<div class="chat-text">${escapeHtml(msg.text)}</div>`}
                    <div class="chat-time">${time}${isMe ? ticks(this.statusOf(msg)) : ''}</div>
                </div>
            </div>
        `;
    }

    renderVoice(msg, isMe) {
        const me = Storage.get('user') || {};
        const who = isMe ? me : (this.conv.other || {});
        const bars = Array.from({ length: 28 }, (_, i) => `<i style="height:${5 + ((i * 7 + Number(msg.id || 0) * 3) % 17)}px"></i>`).join('');
        return `
            <div class="voice-msg" data-src="${escapeHtml(msg.audio || '')}" data-ms="${Number(msg.durationMs) || 0}">
                <button type="button" class="voice-play" aria-label="${escapeHtml(this.t('chat.voiceMessage'))}">▶</button>
                <div><div class="voice-bars">${bars}</div><span class="voice-len">${clock(msg.durationMs)}</span></div>
                <span class="voice-who">${avatar(who.photo, who.name)}${I.mic}</span>
            </div>`;
    }

    // Lecture : un seul message vocal à la fois
    toggleVoice(el) {
        const same = this.playing === el;
        if (!same) {
            this.stopPlayer();
            this.playing = el;
            this.player = new Audio(el.dataset.src);
            this.player.ontimeupdate = () => {
                const total = Number(el.dataset.ms) / 1000 || this.player.duration || 1;
                const bars = el.querySelectorAll('.voice-bars i');
                const done = Math.round(this.player.currentTime / total * bars.length);
                bars.forEach((b, i) => b.classList.toggle('on', i < done));
                el.querySelector('.voice-len').textContent = clock(this.player.currentTime * 1000);
            };
            this.player.onended = () => this.stopPlayer();
        }
        const button = el.querySelector('.voice-play');
        if (this.player.paused) {
            button.textContent = '❚❚';
            this.player.play().catch(() => { this.stopPlayer(); Toast.show(this.t('chat.voiceError'), { type: 'error' }); });
        } else {
            this.player.pause();
            button.textContent = '▶';
        }
    }

    stopPlayer() {
        this.player?.pause();
        if (this.playing) {
            this.playing.querySelector('.voice-play').textContent = '▶';
            this.playing.querySelector('.voice-len').textContent = clock(Number(this.playing.dataset.ms));
            this.playing.querySelectorAll('.voice-bars i').forEach(b => b.classList.remove('on'));
        }
        this.player = this.playing = null;
    }

    authorName(mine) {
        return mine ? ({ fr: 'Vous', en: 'You', it: 'Tu' }[I18n.getCurrentLang()] || 'Vous') : (this.conv.other?.name || '');
    }

    startReply(root, row) {
        const msg = this.conv.messages.find(m => String(m.id) === row.dataset.msgId);
        if (!msg) return;
        this.conv.replyTo = msg.id;
        const bar = root.querySelector('.reply-bar');
        if (!bar) return; // saisie désactivée (bloqué ou consultation terminée)
        bar.querySelector('strong').textContent = this.authorName(msg.sender === 'me');
        bar.querySelector('span').textContent = msg.type === 'audio' ? '🎤' : msg.text;
        bar.hidden = false;
        root.querySelector('#chatInput')?.focus();
    }

    endReply(root) {
        this.conv.replyTo = null;
        const bar = root.querySelector('.reply-bar');
        if (bar) bar.hidden = true;
    }

    // Glisser un message vers la droite (ou double-clic sur PC) pour y répondre
    bindReply(root) {
        const box = root.querySelector('.chat-messages');
        let start = null;
        box.addEventListener('touchstart', e => {
            const row = e.target.closest('.chat-message');
            start = row && { row, x: e.touches[0].clientX, y: e.touches[0].clientY };
        }, { passive: true });
        box.addEventListener('touchend', e => {
            if (!start) return;
            const dx = e.changedTouches[0].clientX - start.x;
            const dy = Math.abs(e.changedTouches[0].clientY - start.y);
            if (dx > 60 && dy < 40) this.startReply(root, start.row);
            start = null;
        }, { passive: true });
        box.addEventListener('dblclick', e => {
            const row = e.target.closest('.chat-message');
            if (row) this.startReply(root, row);
        });
        root.querySelector('.reply-bar button').onclick = () => this.endReply(root);
    }

    renderInput() {
        if (this.isExpired) {
            return `
                <div class="chat-input glass">
                    <p class="muted chat-ended">${this.t('consultation.ended')}</p>
                </div>
            `;
        }
        if (this.isBlocked) {
            return `
                <div class="chat-input glass">
                    <p class="muted chat-ended">${this.t('block.chatBlocked')}</p>
                    <button type="button" id="unblockBtn" class="btn btn-glass chat-unblock">${this.t('block.unblock')}</button>
                </div>
            `;
        }
        return `
            <div class="chat-input chat-composer">
                <div class="reply-bar" hidden><div><strong></strong><span></span></div><button type="button" class="chat-icon" aria-label="Annuler">✕</button></div>
                <div class="chat-input-row" id="chatInputRow">
                    <div class="composer-pill">
                        <button type="button" class="chat-icon" data-emoji aria-label="Emoji">${I.smile}</button>
                        <input type="text" id="chatInput" placeholder="${tx('msg')}" maxlength="1000" autocomplete="off">
                        <button type="button" class="chat-icon" data-soon aria-label="Fichier">${I.clip}</button>
                        <button type="button" class="chat-icon" data-soon aria-label="Photo">${I.camera}</button>
                    </div>
                    <button id="voiceBtn" class="composer-action" type="button" aria-label="${escapeHtml(this.t('chat.voiceStart'))}">${I.mic}</button>
                    <button id="sendBtn" class="composer-action" type="button" aria-label="${escapeHtml(this.t('chat.send'))}" hidden>${I.send}</button>
                </div>
                <div id="voicePreview" class="voice-preview" hidden>
                    <button id="voiceCancel" class="round voice-cancel" type="button" aria-label="${escapeHtml(this.t('chat.voiceCancel'))}">&#10005;</button>
                    <span class="voice-record-dot" aria-hidden="true"></span>
                    <span id="voiceTime" class="voice-time">00:00</span>
                    <div class="voice-wave" aria-hidden="true">${Array.from({ length: 24 }, (_, i) => '<span style="--bar-index:' + i + '"></span>').join('')}</div>
                    <button id="voicePause" class="round voice-pause" type="button" hidden aria-label="${escapeHtml(this.t('chat.voicePause'))}">&#10074;&#10074;</button>
                    <button id="voiceSend" class="round voice-send" type="button" aria-label="${escapeHtml(this.t('chat.voiceSend'))}">&#10148;</button>
                </div>
                <p id="voiceStatus" class="muted chat-voice-status" aria-live="polite" hidden></p>
            </div>
        `;
    }
    // Ajoute UN message au DOM sans tout redessiner
    appendMessage(root, msg) {
        const box = root.querySelector('.chat-messages');
        if (!box) return;
        box.querySelector('.chat-empty')?.remove();
        const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
        box.insertAdjacentHTML('beforeend', this.renderMessage(msg));
        if (nearBottom || msg.sender === 'me') box.scrollTop = box.scrollHeight;
    }

    bindEvents(root, onSend) {
        this.props.root = root;
        const input = root.querySelector('#chatInput');
        const sendBtn = root.querySelector('#sendBtn');
        const voiceBtn = root.querySelector('#voiceBtn');
        const status = root.querySelector('#voiceStatus');
        if (!input || !sendBtn) return;

        this.conv.replyTo = null;
        this.bindReply(root);

        // Micro quand le champ est vide, bouton Envoyer dès qu'on écrit
        const swap = () => { const has = !!input.value.trim(); sendBtn.hidden = !has; voiceBtn.hidden = has; };
        input.oninput = swap;
        root.querySelector('[data-emoji]').onclick = () => input.focus();
        root.querySelector('.chat-messages').onclick = e => {
            const play = e.target.closest('.voice-play');
            if (play) this.toggleVoice(play.closest('.voice-msg'));
            const quote = e.target.closest('.quote');
            if (quote) root.querySelector(`[data-msg-id="${CSS.escape(quote.dataset.ref)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        };

        sendBtn.onclick = async () => {
            const text = input.value.trim();
            if (!text || sendBtn.disabled) return;
            sendBtn.disabled = true; // évite un double envoi pendant l'attente du serveur
            try {
                if (await onSend(text)) { input.value = ''; this.endReply(root); swap(); input.focus(); }
            } finally {
                sendBtn.disabled = false;
            }
        };
        input.onkeydown = event => {
            if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendBtn.click(); }
        };
        input.onfocus = () => setTimeout(() => this.scrollToBottom(root), 300);
        voiceBtn.onclick = () => this.startVoiceRecording(root, onSend);
        root.querySelector('#voiceCancel').onclick = () => this.cancelRecording();
        root.querySelector('#voicePause').onclick = event => this.toggleVoicePause(root, event.currentTarget);
        root.querySelector('#voiceSend').onclick = () => {
            if (this.mediaRecorder?.state === 'recording' || this.mediaRecorder?.state === 'paused') {
                this.stopVoiceRecording();
            }
        };
    }

    async startVoiceRecording(root, onSend) {
        const status = root.querySelector('#voiceStatus');
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            status.hidden = false;
            status.textContent = this.t('chat.voiceUnsupported');
            return;
        }
        try {
            this.cancelVoice = false;
            this.voiceSendCallback = onSend;
            this.voicePausedAt = 0;
            this.voicePausedMs = 0;
            this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (this.cancelVoice) { this.releaseVoiceStream(); return; }
            const formats = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
            const mimeType = formats.find(type => MediaRecorder.isTypeSupported?.(type));
            this.mediaRecorder = new MediaRecorder(this.mediaStream, mimeType ? { mimeType } : undefined);
            this.voiceChunks = [];
            this.voiceStartedAt = Date.now();
            this.mediaRecorder.ondataavailable = event => { if (event.data?.size) this.voiceChunks.push(event.data); };
            this.mediaRecorder.onstop = () => this.finishVoiceRecording(root);
            this.mediaRecorder.start();
            root.querySelector('#chatInputRow').hidden = true;
            root.querySelector('#voicePreview').hidden = false;
            root.querySelector('#voicePreview').classList.add('is-recording');
            root.querySelector('#voicePause').innerHTML = '&#10074;&#10074;';
            root.querySelector('#voicePause').setAttribute('aria-label', this.t('chat.voicePause'));
            status.hidden = false;
            status.textContent = this.t('chat.voiceRecording');
            this.startVoiceMeter(root);
            this.voiceTimer = setInterval(() => {
                this.updateVoiceTime(root);
                if (this.voiceElapsedMs() >= 60000) this.stopVoiceRecording();
            }, 250);
        } catch (error) {
            this.releaseVoiceStream();
            status.hidden = false;
            status.textContent = error.name === 'NotAllowedError' ? this.t('chat.voicePermission') : this.t('chat.voiceError');
        }
    }

    toggleVoicePause(root, button) {
        const status = root.querySelector('#voiceStatus');
        if (this.mediaRecorder?.state === 'recording') {
            this.mediaRecorder.pause();
            this.voicePausedAt = Date.now();
            clearInterval(this.voiceTimer);
            this.voiceTimer = null;
            this.stopVoiceMeter();
            root.querySelector('#voicePreview').classList.remove('is-recording');
            button.innerHTML = '&#9654;';
            button.setAttribute('aria-label', this.t('chat.voiceResume'));
            status.textContent = this.t('chat.voicePaused');
        } else if (this.mediaRecorder?.state === 'paused') {
            this.voicePausedMs += Date.now() - this.voicePausedAt;
            this.voicePausedAt = 0;
            this.mediaRecorder.resume();
            root.querySelector('#voicePreview').classList.add('is-recording');
            button.innerHTML = '&#10074;&#10074;';
            button.setAttribute('aria-label', this.t('chat.voicePause'));
            status.textContent = this.t('chat.voiceRecording');
            this.startVoiceMeter(root);
            this.voiceTimer = setInterval(() => {
                this.updateVoiceTime(root);
                if (this.voiceElapsedMs() >= 60000) this.stopVoiceRecording();
            }, 250);
        }
    }

    voiceElapsedMs() {
        const end = this.voicePausedAt || Date.now();
        return Math.max(0, end - this.voiceStartedAt - this.voicePausedMs);
    }

    startVoiceMeter(root) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        try {
            this.audioContext = new AudioContextClass();
            this.audioAnalyser = this.audioContext.createAnalyser();
            this.audioAnalyser.fftSize = 64;
            this.audioContext.createMediaStreamSource(this.mediaStream).connect(this.audioAnalyser);
            this.audioLevels = new Uint8Array(this.audioAnalyser.fftSize);
            const bars = root.querySelectorAll('.voice-wave span');
            const draw = () => {
                if (!this.audioAnalyser) return;
                this.audioAnalyser.getByteTimeDomainData(this.audioLevels);
                let sum = 0;
                for (const value of this.audioLevels) sum += (value - 128) ** 2;
                const level = Math.sqrt(sum / this.audioLevels.length) / 32;
                bars.forEach((bar, index) => {
                    const variation = ((index * 17 + Date.now() / 80) % 11) / 22;
                    bar.style.setProperty('--level', String(Math.min(1, 0.15 + level + variation)));
                });
                this.voiceFrame = requestAnimationFrame(draw);
            };
            draw();
        } catch { this.audioAnalyser = null; }
    }

    updateVoiceTime(root) {
        const seconds = Math.floor(this.voiceElapsedMs() / 1000);
        const time = root.querySelector('#voiceTime');
        if (time) time.textContent = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    }

    stopVoiceRecording() {
        if (this.mediaRecorder?.state === 'recording' || this.mediaRecorder?.state === 'paused') this.mediaRecorder.stop();
    }

    async finishVoiceRecording(root) {
        const chunks = this.voiceChunks;
        const durationMs = Math.min(60000, this.voiceElapsedMs());
        const mimeType = this.mediaRecorder?.mimeType || chunks[0]?.type || 'audio/webm';
        this.voiceChunks = [];
        this.mediaRecorder = null;
        this.stopVoiceMeter();
        root.querySelector('#voicePreview').classList.remove('is-recording');
        this.releaseVoiceStream();
        clearInterval(this.voiceTimer);
        this.voiceTimer = null;
        if (this.cancelVoice) return;
        const status = root.querySelector('#voiceStatus');
        try {
            if (!chunks.length) throw new Error('empty-recording');
            const blob = new Blob(chunks, { type: mimeType });
            const src = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob);
            });
            const send = this.voiceSendCallback;
            this.voiceSendCallback = null;
            if (!send || !(await send('', { src, durationMs }))) throw new Error('send-failed');
            this.endReply(root);
            this.clearVoicePreview(root);
            status.hidden = true;
            status.textContent = '';
        } catch {
            this.cancelRecording();
            root.querySelector('#chatInputRow').hidden = false;
            status.hidden = false;
            status.textContent = this.t('chat.voiceError');
        }
    }

    stopVoiceMeter() {
        if (this.voiceFrame) cancelAnimationFrame(this.voiceFrame);
        this.voiceFrame = null;
        this.audioAnalyser = null;
        if (this.audioContext && this.audioContext.state !== 'closed') this.audioContext.close();
        this.audioContext = null;
    }

    releaseVoiceStream() {
        this.mediaStream?.getTracks().forEach(track => track.stop());
        this.mediaStream = null;
    }

    clearVoicePreview(root) {
        root.querySelector('#voicePreview').hidden = true;
        root.querySelector('#voicePreview').classList.remove('is-recording');
        root.querySelector('#chatInputRow').hidden = false;
        root.querySelector('#voiceTime').textContent = '00:00';
        root.querySelectorAll('.voice-wave span').forEach(bar => bar.style.removeProperty('--level'));
        const status = root.querySelector('#voiceStatus');
        status.hidden = true;
        status.textContent = '';
        root.querySelector('#voicePause').innerHTML = '&#10074;&#10074;';
    }

    cancelRecording() {
        this.stopPlayer();
        this.cancelVoice = true;
        if (this.mediaRecorder?.state === 'recording' || this.mediaRecorder?.state === 'paused') this.mediaRecorder.stop();
        this.stopVoiceMeter();
        this.releaseVoiceStream();
        clearInterval(this.voiceTimer);
        this.voiceTimer = null;
        this.voiceSendCallback = null;
        const root = this.props.root;
        if (root?.querySelector('#voicePreview')) this.clearVoicePreview(root);
    }
    scrollToBottom(root) {
        const box = root.querySelector('.chat-messages');
        if (box) box.scrollTop = box.scrollHeight;
    }
}
