// === BETA: CUSTOM SOUND START ===
(function (global) {
    'use strict';

    const DB_NAME = 'cafeTouchAudioDB';
    const DB_VERSION = 1;
    const STORE_NAME = 'sounds';
    const SOUND_KEY = 'notification';
    const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
    const PLAY_TIMEOUT_MS = 1500;

    let cachedObjectUrl = null;
    let activeAudio = null;
    let activeAudioContext = null;
    let activeBufferSource = null;
    let activeGainNode = null;
    let activePlayId = 0;
    let isPreviewPlaying = false;
    let uiInitialized = false;

    function normalizeVolume(value) {
        const num = Number(value);
        if (!Number.isFinite(num)) return 1;
        return Math.min(1, Math.max(0, num));
    }

    function revokeCachedUrl() {
        if (cachedObjectUrl) {
            try {
                if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
                    URL.revokeObjectURL(cachedObjectUrl);
                }
            } catch (err) {
                console.warn('Failed to revoke custom sound object URL:', err);
            }
            cachedObjectUrl = null;
        }
    }

    function setPreviewButtonState(playing) {
        isPreviewPlaying = playing;
        if (typeof document === 'undefined') return;
        const btn = document.getElementById('customSoundPreviewBtn');
        if (btn) {
            btn.textContent = playing ? '⏹ 停止' : '▶ 試聴';
        }
    }

    function closeAudioContextSafely(ctx) {
        if (!ctx) return;
        try {
            if (typeof ctx.close === 'function' && ctx.state !== 'closed') {
                const res = ctx.close();
                if (res && typeof res.catch === 'function') {
                    res.catch(() => {});
                }
            }
        } catch (err) {
            console.warn('Failed to close AudioContext:', err);
        }
    }

    function stop() {
        activePlayId += 1;

        if (activeBufferSource) {
            try {
                activeBufferSource.onended = null;
                activeBufferSource.stop();
            } catch (err) {
                // すでに停止済みの場合などは無視
            }
            try {
                activeBufferSource.disconnect();
            } catch (err) {
                // ignore
            }
            activeBufferSource = null;
        }

        if (activeGainNode) {
            try {
                activeGainNode.disconnect();
            } catch (err) {
                // ignore
            }
            activeGainNode = null;
        }

        if (activeAudioContext) {
            closeAudioContextSafely(activeAudioContext);
            activeAudioContext = null;
        }

        if (activeAudio) {
            try {
                activeAudio.onended = null;
                activeAudio.pause();
                activeAudio.currentTime = 0;
            } catch (err) {
                console.warn('Failed to stop custom sound audio:', err);
            }
            activeAudio = null;
        }

        setPreviewButtonState(false);
    }

    function openDB() {
        return new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined' || !indexedDB) {
                reject(new Error('IndexedDB is not available'));
                return;
            }
            try {
                const request = indexedDB.open(DB_NAME, DB_VERSION);
                request.onupgradeneeded = (event) => {
                    const db = event.target.result;
                    if (!db.objectStoreNames.contains(STORE_NAME)) {
                        db.createObjectStore(STORE_NAME);
                    }
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
            } catch (err) {
                reject(err);
            }
        });
    }

    async function saveAudioBlob(blob) {
        const db = await openDB();
        try {
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                const store = tx.objectStore(STORE_NAME);
                const req = store.put(blob, SOUND_KEY);
                req.onerror = () => reject(req.error || new Error('Failed to save audio blob'));
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error || new Error('Transaction error while saving audio blob'));
                tx.onabort = () => reject(tx.error || new Error('Transaction aborted while saving audio blob'));
            });
            stop();
            revokeCachedUrl();
            if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
                cachedObjectUrl = URL.createObjectURL(blob);
            }
        } finally {
            db.close();
        }
    }

    async function loadAudioBlob() {
        const db = await openDB();
        try {
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const store = tx.objectStore(STORE_NAME);
                const req = store.get(SOUND_KEY);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => reject(req.error || new Error('Failed to load audio blob'));
            });
        } finally {
            db.close();
        }
    }

    async function clearAudioBlob() {
        stop();
        revokeCachedUrl();
        try {
            const db = await openDB();
            try {
                await new Promise((resolve, reject) => {
                    const tx = db.transaction(STORE_NAME, 'readwrite');
                    const store = tx.objectStore(STORE_NAME);
                    const req = store.delete(SOUND_KEY);
                    req.onerror = () => reject(req.error || new Error('Failed to clear audio blob'));
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => reject(tx.error || new Error('Transaction error while clearing audio blob'));
                });
            } finally {
                db.close();
            }
        } catch (err) {
            console.warn('Failed to clear custom sound from IndexedDB:', err);
        }
    }

    async function deleteDatabase() {
        stop();
        revokeCachedUrl();
        if (typeof indexedDB === 'undefined' || !indexedDB || typeof indexedDB.deleteDatabase !== 'function') {
            return;
        }
        try {
            await new Promise((resolve) => {
                const req = indexedDB.deleteDatabase(DB_NAME);
                req.onsuccess = () => resolve();
                req.onerror = () => resolve();
                req.onblocked = () => resolve();
            });
        } catch (err) {
            console.warn('Failed to delete custom sound database:', err);
        }
    }

    function withTimeout(promise, ms, onTimeout) {
        let timerId = null;
        return new Promise((resolve, reject) => {
            timerId = setTimeout(() => {
                if (typeof onTimeout === 'function') {
                    try {
                        onTimeout();
                    } catch (err) {
                        // ignore
                    }
                }
                const err = new Error(`Custom sound playback timed out after ${ms}ms`);
                err.name = 'TimeoutError';
                reject(err);
            }, ms);

            Promise.resolve(promise).then(
                (value) => {
                    clearTimeout(timerId);
                    resolve(value);
                },
                (err) => {
                    clearTimeout(timerId);
                    reject(err);
                }
            );
        });
    }

    function readBlobAsArrayBuffer(blob) {
        if (blob && typeof blob.arrayBuffer === 'function') {
            return blob.arrayBuffer();
        }
        if (typeof FileReader !== 'undefined') {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error || new Error('Failed to read audio blob'));
                reader.readAsArrayBuffer(blob);
            });
        }
        return Promise.reject(new Error('Blob cannot be read as ArrayBuffer'));
    }

    function getAudioContextConstructor() {
        if (typeof AudioContext !== 'undefined') return AudioContext;
        if (typeof webkitAudioContext !== 'undefined') return webkitAudioContext;
        if (typeof window !== 'undefined') {
            return window.AudioContext || window.webkitAudioContext || null;
        }
        return null;
    }

    async function playWithWebAudio(blob, volume, playId, timeoutMs) {
        const AudioCtx = getAudioContextConstructor();
        if (!AudioCtx) {
            return { ok: false, allowFallbackToElement: true };
        }

        let ctx = null;
        let cancelled = false;

        const abortContext = () => {
            cancelled = true;
            if (ctx) {
                closeAudioContextSafely(ctx);
                ctx = null;
            }
        };

        try {
            const arrayBuffer = await withTimeout(readBlobAsArrayBuffer(blob), timeoutMs, abortContext);
            if (cancelled || playId !== activePlayId) {
                abortContext();
                return { ok: false, allowFallbackToElement: false };
            }

            ctx = new AudioCtx();

            if (ctx.state !== 'running') {
                await withTimeout(ctx.resume(), timeoutMs, abortContext);
            }

            if (cancelled || playId !== activePlayId || !ctx || ctx.state !== 'running') {
                abortContext();
                return { ok: false, allowFallbackToElement: false };
            }

            let audioBuffer;
            try {
                audioBuffer = await withTimeout(ctx.decodeAudioData(arrayBuffer.slice(0)), timeoutMs, abortContext);
            } catch (decodeErr) {
                const isTimeout = decodeErr && decodeErr.name === 'TimeoutError';
                abortContext();
                return { ok: false, allowFallbackToElement: !isTimeout };
            }

            if (cancelled || playId !== activePlayId || !ctx || ctx.state !== 'running') {
                abortContext();
                return { ok: false, allowFallbackToElement: false };
            }

            const source = ctx.createBufferSource();
            const gainNode = ctx.createGain();
            source.buffer = audioBuffer;
            gainNode.gain.value = normalizeVolume(volume);
            source.connect(gainNode);
            gainNode.connect(ctx.destination);

            activeAudioContext = ctx;
            activeBufferSource = source;
            activeGainNode = gainNode;

            source.onended = () => {
                if (activeBufferSource === source) {
                    activeBufferSource = null;
                    activeGainNode = null;
                    closeAudioContextSafely(activeAudioContext);
                    activeAudioContext = null;
                    setPreviewButtonState(false);
                }
            };

            source.start(0);
            return { ok: true, allowFallbackToElement: false };
        } catch (err) {
            console.warn('Web Audio API playback failed, falling back to OS sound:', err);
            abortContext();
            return { ok: false, allowFallbackToElement: false };
        }
    }

    async function playWithAudioElement(blob, volume, playId, timeoutMs) {
        if (typeof Audio === 'undefined') return false;
        if (!cachedObjectUrl) {
            if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
                return false;
            }
            cachedObjectUrl = URL.createObjectURL(blob);
        }

        let audio = null;
        let cancelled = false;

        const abortElement = () => {
            cancelled = true;
            if (audio) {
                try {
                    audio.onended = null;
                    audio.pause();
                    audio.currentTime = 0;
                    audio.src = '';
                } catch (err) {
                    // ignore
                }
                if (activeAudio === audio) {
                    activeAudio = null;
                }
                audio = null;
            }
        };

        try {
            audio = new Audio(cachedObjectUrl);
            audio.volume = normalizeVolume(volume);
            activeAudio = audio;
            audio.onended = () => {
                if (activeAudio === audio) {
                    activeAudio = null;
                    setPreviewButtonState(false);
                }
            };

            await withTimeout(audio.play(), timeoutMs, abortElement);

            if (cancelled || playId !== activePlayId) {
                abortElement();
                return false;
            }
            return true;
        } catch (err) {
            console.warn('HTMLMediaElement playback failed, falling back to OS sound:', err);
            abortElement();
            setPreviewButtonState(false);
            return false;
        }
    }

    async function playNotificationSound(volume = 1, options = {}) {
        stop();
        const playId = activePlayId;
        const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : PLAY_TIMEOUT_MS;

        let blob = null;
        try {
            blob = await withTimeout(loadAudioBlob(), timeoutMs);
        } catch (err) {
            console.warn('Failed to load custom sound from IndexedDB:', err);
            return false;
        }
        if (!blob || playId !== activePlayId) return false;

        const webAudioResult = await playWithWebAudio(blob, volume, playId, timeoutMs);
        if (webAudioResult.ok) return true;
        if (!webAudioResult.allowFallbackToElement || playId !== activePlayId) {
            return false;
        }

        return await playWithAudioElement(blob, volume, playId, timeoutMs);
    }

    async function togglePreview(volume = 1) {
        if (isPreviewPlaying && (activeAudio || activeBufferSource)) {
            stop();
            return false;
        }
        const played = await playNotificationSound(volume);
        if (!played) {
            setPreviewButtonState(false);
            if (typeof alert === 'function') {
                alert('カスタム通知音を再生できませんでした。音声ファイルが設定されているか確認してください。');
            }
            return false;
        }
        setPreviewButtonState(true);
        return true;
    }

    function syncUI({ notificationSound, customSoundEnabled, customSoundVolume, customSoundFileName }) {
        if (typeof document === 'undefined') return;

        const wrapper = document.getElementById('customSoundWrapper');
        const enabledInput = document.getElementById('customSoundEnabledInput');
        const controls = document.getElementById('customSoundControls');
        const selectBtn = document.getElementById('customSoundSelectBtn');
        const fileInput = document.getElementById('customSoundFileInput');
        const fileNameEl = document.getElementById('customSoundFileName');
        const clearBtn = document.getElementById('customSoundClearBtn');
        const volumeInput = document.getElementById('customSoundVolumeInput');
        const volumeValueEl = document.getElementById('customSoundVolumeValue');
        const previewBtn = document.getElementById('customSoundPreviewBtn');

        const parentEnabled = Boolean(notificationSound);
        const enabled = Boolean(customSoundEnabled);
        const vol = normalizeVolume(customSoundVolume);
        const volPercent = Math.round(vol * 100);
        const hasFile = Boolean(customSoundFileName);

        if (enabledInput) {
            enabledInput.checked = enabled;
            enabledInput.disabled = !parentEnabled;
        }

        if (wrapper) {
            wrapper.classList.toggle('setting-disabled', !parentEnabled);
        }

        if (controls) {
            controls.style.display = enabled ? 'block' : 'none';
        }

        const controlsDisabled = !parentEnabled || !enabled;
        if (selectBtn) selectBtn.disabled = controlsDisabled;
        if (fileInput) fileInput.disabled = controlsDisabled;
        if (clearBtn) clearBtn.disabled = controlsDisabled || !hasFile;
        if (volumeInput) {
            volumeInput.value = String(volPercent);
            volumeInput.disabled = controlsDisabled;
        }
        if (volumeValueEl) {
            volumeValueEl.textContent = `${volPercent}%`;
        }
        if (previewBtn) {
            previewBtn.disabled = controlsDisabled || !hasFile;
        }
        if (fileNameEl) {
            fileNameEl.textContent = hasFile ? customSoundFileName : '未設定（OS標準通知音を使用）';
        }

        if (controlsDisabled && isPreviewPlaying) {
            stop();
        }
    }

    function initUI({ getState, onStateChange }) {
        if (uiInitialized || typeof document === 'undefined') return;
        uiInitialized = true;

        const enabledInput = document.getElementById('customSoundEnabledInput');
        const selectBtn = document.getElementById('customSoundSelectBtn');
        const fileInput = document.getElementById('customSoundFileInput');
        const clearBtn = document.getElementById('customSoundClearBtn');
        const volumeInput = document.getElementById('customSoundVolumeInput');
        const previewBtn = document.getElementById('customSoundPreviewBtn');

        if (enabledInput) {
            enabledInput.addEventListener('change', (e) => {
                const enabled = Boolean(e.target.checked);
                if (!enabled) stop();
                onStateChange({ customSoundEnabled: enabled });
            });
        }

        if (selectBtn && fileInput) {
            selectBtn.addEventListener('click', () => {
                fileInput.click();
            });
        }

        if (fileInput) {
            fileInput.addEventListener('change', async (e) => {
                const file = e.target.files && e.target.files[0];
                if (!file) return;

                if (file.size > MAX_FILE_SIZE_BYTES) {
                    if (typeof alert === 'function') {
                        alert('音声ファイルのサイズは 5MB 以下にしてください。');
                    }
                    fileInput.value = '';
                    return;
                }

                try {
                    await saveAudioBlob(file);
                    onStateChange({ customSoundFileName: file.name });
                } catch (err) {
                    console.error('Failed to save custom sound:', err);
                    if (typeof alert === 'function') {
                        alert('音声ファイルの保存に失敗しました。');
                    }
                } finally {
                    fileInput.value = '';
                }
            });
        }

        if (clearBtn) {
            clearBtn.addEventListener('click', async () => {
                await clearAudioBlob();
                onStateChange({ customSoundFileName: '' });
            });
        }

        if (volumeInput) {
            const handleVolume = (e) => {
                const vol = normalizeVolume(Number(e.target.value) / 100);
                if (activeAudio) {
                    activeAudio.volume = vol;
                }
                if (activeGainNode) {
                    activeGainNode.gain.value = vol;
                }
                const volumeValueEl = document.getElementById('customSoundVolumeValue');
                if (volumeValueEl) {
                    volumeValueEl.textContent = `${Math.round(vol * 100)}%`;
                }
                onStateChange({ customSoundVolume: vol });
            };
            volumeInput.addEventListener('input', handleVolume);
            volumeInput.addEventListener('change', handleVolume);
        }

        if (previewBtn) {
            previewBtn.addEventListener('click', () => {
                const state = getState();
                togglePreview(state.customSoundVolume);
            });
        }

        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('beforeunload', () => {
                stop();
                revokeCachedUrl();
            });
        }
    }

    const api = {
        DB_NAME,
        STORE_NAME,
        SOUND_KEY,
        MAX_FILE_SIZE_BYTES,
        PLAY_TIMEOUT_MS,
        normalizeVolume,
        saveAudioBlob,
        loadAudioBlob,
        clearAudioBlob,
        deleteDatabase,
        playNotificationSound,
        togglePreview,
        stop,
        syncUI,
        initUI,
        _resetForTest() {
            stop();
            revokeCachedUrl();
            uiInitialized = false;
        },
    };

    global.CustomSoundBeta = api;
    if (typeof window !== 'undefined') {
        window.CustomSoundBeta = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this);
// === BETA: CUSTOM SOUND END ===
