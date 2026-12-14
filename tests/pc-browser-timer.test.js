const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const htmlSource = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
const customSoundScript = fs.readFileSync(path.resolve(__dirname, '../custom-sound.js'), 'utf8');
const scriptMatches = [...htmlSource.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.ok(scriptMatches.length >= 2, 'index.html should contain head init script and main app script');
const headInitScript = scriptMatches[0][1];
const mainAppScript = scriptMatches[scriptMatches.length - 1][1];

function localTime(day, hour, minute = 0, second = 0) {
    return new Date(2026, 8, day, hour, minute, second);
}

function createMockElement(id, overrides = {}) {
    const classes = new Set();
    const listeners = new Map();
    return {
        id,
        value: '',
        checked: false,
        disabled: false,
        textContent: '',
        innerHTML: '',
        title: '',
        min: '-180',
        max: '0',
        style: {},
        focused: false,
        children: [],
        classList: {
            add(...names) { names.forEach((n) => classes.add(n)); },
            remove(...names) { names.forEach((n) => classes.delete(n)); },
            toggle(name, force) {
                if (force === undefined) {
                    if (classes.has(name)) classes.delete(name);
                    else classes.add(name);
                } else if (force) {
                    classes.add(name);
                } else {
                    classes.delete(name);
                }
            },
            contains(name) { return classes.has(name); },
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        dispatchEvent(type) {
            const fns = listeners.get(type) || [];
            fns.forEach((fn) => fn({ target: this }));
        },
        appendChild(child) { this.children.push(child); },
        focus() { this.focused = true; },
        setAttribute() {},
        ...overrides,
    };
}

function createAppHarness({
    now = localTime(18, 12),
    storedSettings = undefined,
    rawStoredString = undefined,
    notificationPermission = 'granted',
    notificationSupported = true,
    requestPermissionHandler = undefined,
    swRegistrations = [],
    cacheNames = [],
    mockAudioPlay = undefined,
    mockStoredAudioBlob = undefined,
    mockAudioContextFactory = undefined,
} = {}) {
    const clock = { now: now.getTime() };
    const notifications = [];
    const alerts = [];
    const audioPlays = [];
    const webAudioEvents = [];
    const idbStore = new Map();
    if (mockStoredAudioBlob !== undefined) {
        idbStore.set('notification', mockStoredAudioBlob);
    }
    const storage = new Map();
    if (rawStoredString !== undefined) {
        storage.set('cafeTouchSettings', rawStoredString);
    } else if (storedSettings !== undefined) {
        storage.set('cafeTouchSettings', JSON.stringify(storedSettings));
    }

    class ClockDate extends Date {
        constructor(...args) {
            super(...(args.length ? args : [clock.now]));
        }
        static now() {
            return clock.now;
        }
    }

    const elements = new Map([
        ['cooldownInput', createMockElement('cooldownInput', { value: '180' })],
        ['actionTimeInput', createMockElement('actionTimeInput', { value: '30' })],
        ['notificationAdvanceInput', createMockElement('notificationAdvanceInput', { value: '0' })],
        ['notifyOnCompleteInput', createMockElement('notifyOnCompleteInput', { checked: false })],
        ['notificationSoundInput', createMockElement('notificationSoundInput', { checked: true })],
        ['customSoundWrapper', createMockElement('customSoundWrapper')],
        ['customSoundEnabledInput', createMockElement('customSoundEnabledInput', { checked: false })],
        ['customSoundControls', createMockElement('customSoundControls', { style: { display: 'none' } })],
        ['customSoundSelectBtn', createMockElement('customSoundSelectBtn')],
        ['customSoundFileInput', createMockElement('customSoundFileInput')],
        ['customSoundFileName', createMockElement('customSoundFileName')],
        ['customSoundClearBtn', createMockElement('customSoundClearBtn', { disabled: true })],
        ['customSoundVolumeInput', createMockElement('customSoundVolumeInput', { value: '100' })],
        ['customSoundVolumeValue', createMockElement('customSoundVolumeValue', { textContent: '100%' })],
        ['customSoundPreviewBtn', createMockElement('customSoundPreviewBtn', { disabled: true })],
        ['requireInteractionInput', createMockElement('requireInteractionInput', { checked: false })],
        ['preventFocusOnNotificationClickInput', createMockElement('preventFocusOnNotificationClickInput', { checked: false })],
        ['preventFocusWrapper', createMockElement('preventFocusWrapper')],
        ['showTitleTimerInput', createMockElement('showTitleTimerInput', { checked: true })],
        ['autoUpdateNextInput', createMockElement('autoUpdateNextInput', { checked: true })],
        ['sleepTimeEnabledInput', createMockElement('sleepTimeEnabledInput', { checked: false })],
        ['sleepTimeEnabledInputInner', createMockElement('sleepTimeEnabledInputInner', { checked: false })],
        ['sleepTimeStartInput', createMockElement('sleepTimeStartInput', { value: '' })],
        ['sleepTimeEndInput', createMockElement('sleepTimeEndInput', { value: '' })],
        ['sleepTimeNotifyOnEndInput', createMockElement('sleepTimeNotifyOnEndInput', { checked: true })],
        ['sleepTimeAutoUpdateInput', createMockElement('sleepTimeAutoUpdateInput', { checked: false })],
        ['sleepTimeAutoUpdateWrapper', createMockElement('sleepTimeAutoUpdateWrapper')],
        ['colorPicker', createMockElement('colorPicker', { value: '#06BBFA' })],
        ['remindTitleInput', createMockElement('remindTitleInput', { value: 'カフェタッチの時間です！' })],
        ['remindBodyInput', createMockElement('remindBodyInput', { value: 'カフェタッチを忘れずに♪' })],
        ['completeTitleInput', createMockElement('completeTitleInput', { value: 'カフェタッチ完了！' })],
        ['fixedTimesList', createMockElement('fixedTimesList')],
        ['timer', createMockElement('timer')],
        ['lastTouchDisplay', createMockElement('lastTouchDisplay')],
        ['statusDisplay', createMockElement('statusDisplay')],
        ['nextTouchDisplay', createMockElement('nextTouchDisplay')],
        ['completedBtn', createMockElement('completedBtn')],
        ['autoUpdateBar', createMockElement('autoUpdateBar')],
        ['muteBtn', createMockElement('muteBtn')],
        ['bellIconOn', createMockElement('bellIconOn')],
        ['bellIconOff', createMockElement('bellIconOff')],
        ['retroactivePanel', createMockElement('retroactivePanel', { style: { display: 'block' } })],
        ['retroactiveModeBtn', createMockElement('retroactiveModeBtn', { style: { display: 'none' } })],
        ['retroactiveSlider', createMockElement('retroactiveSlider', { min: '-180', max: '0', value: '0' })],
        ['retroactiveRangeLabel', createMockElement('retroactiveRangeLabel')],
        ['retroactiveSliderLabelMin', createMockElement('retroactiveSliderLabelMin')],
        ['retroactiveTimeInput', createMockElement('retroactiveTimeInput', { value: '' })],
        ['envGuideBtn', createMockElement('envGuideBtn')],
        ['envGuideModalTitle', createMockElement('envGuideModalTitle')],
        ['envGuideModalContent', createMockElement('envGuideModalContent')],
        ['envGuideSettingsContent', createMockElement('envGuideSettingsContent')],
        ['notificationStatus', createMockElement('notificationStatus')],
        ['notificationStatusInSettings', createMockElement('notificationStatusInSettings')],
        ['themeColorMeta', createMockElement('themeColorMeta')],
    ]);

    const themeRadios = {
        system: createMockElement('theme-system', { value: 'system', checked: true }),
        light: createMockElement('theme-light', { value: 'light', checked: false }),
        dark: createMockElement('theme-dark', { value: 'dark', checked: false }),
    };
    const h1El = createMockElement('h1');

    const rootProps = new Map();
    const documentElement = {
        style: {
            setProperty(k, v) { rootProps.set(k, v); },
            getPropertyValue(k) { return rootProps.get(k) || ''; },
        },
        classList: createMockElement('html').classList,
    };

    const document = {
        title: 'カフェタッチリマインダー',
        hidden: false,
        visibilityState: 'visible',
        documentElement,
        body: { style: {} },
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, createMockElement(id));
            return elements.get(id);
        },
        querySelector(sel) {
            if (sel === 'h1') return h1El;
            if (sel === 'input[name="themeMode"]:checked') {
                return Object.values(themeRadios).find((r) => r.checked) || null;
            }
            const match = /^input\[name="themeMode"\]\[value="([^"]+)"\]$/.exec(sel);
            if (match) return themeRadios[match[1]] || null;
            return null;
        },
        createElement(tag) {
            return createMockElement(tag);
        },
        addEventListener() {},
    };

    class MockNotification {
        constructor(title, options) {
            notifications.push({ title, options });
            this.onclick = null;
        }
        close() {}
    }
    MockNotification.permission = notificationPermission;
    MockNotification.requestPermission = requestPermissionHandler
        || (async () => MockNotification.permission);

    class MockWorker {
        constructor() { this.onmessage = null; }
        postMessage() {}
        terminate() {}
    }

    const localStorage = {
        getItem(k) { return storage.has(k) ? storage.get(k) : null; },
        setItem(k, v) { storage.set(k, String(v)); },
        removeItem(k) { storage.delete(k); },
        clear() { storage.clear(); },
    };

    const cacheSet = new Set(cacheNames);
    const caches = {
        async keys() { return [...cacheSet]; },
        async delete(key) { return cacheSet.delete(key); },
    };

    const navigator = {
        serviceWorker: {
            async getRegistrations() { return swRegistrations; },
        },
    };

    class MockAudio {
        constructor(src) {
            this.src = src;
            this.volume = 1;
            this.currentTime = 0;
            this.paused = true;
            this.onended = null;
        }
        pause() {
            this.paused = true;
        }
        async play() {
            audioPlays.push({ src: this.src, volume: this.volume });
            if (typeof mockAudioPlay === 'function') {
                return await mockAudioPlay(this);
            }
            this.paused = false;
        }
    }

    const mockIndexedDB = {
        open() {
            const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
            const db = {
                objectStoreNames: { contains: () => true },
                createObjectStore() {},
                transaction() {
                    const tx = {
                        oncomplete: null,
                        onerror: null,
                        onabort: null,
                        objectStore() {
                            return {
                                put(val, key) {
                                    idbStore.set(key, val);
                                    const r = { onerror: null };
                                    queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
                                    return r;
                                },
                                get(key) {
                                    const r = { result: idbStore.get(key), onsuccess: null, onerror: null };
                                    queueMicrotask(() => { if (r.onsuccess) r.onsuccess(); });
                                    return r;
                                },
                                delete(key) {
                                    idbStore.delete(key);
                                    const r = { onerror: null };
                                    queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
                                    return r;
                                },
                            };
                        },
                    };
                    return tx;
                },
                close() {},
            };
            queueMicrotask(() => {
                req.result = db;
                if (req.onsuccess) req.onsuccess();
            });
            return req;
        },
        deleteDatabase() {
            idbStore.clear();
            const req = { onsuccess: null, onerror: null, onblocked: null };
            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
            return req;
        },
    };

    const windowListeners = new Map();
    const context = {
        Date: ClockDate,
        document,
        localStorage,
        caches,
        navigator,
        Notification: MockNotification,
        Audio: MockAudio,
        indexedDB: mockIndexedDB,
        Worker: MockWorker,
        Blob: class MockBlob {},
        URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
        console: { log() {}, warn() {}, error() {} },
        alert(msg) { alerts.push(msg); },
        confirm: () => true,
        location: { reload() {} },
        setTimeout,
        clearTimeout,
    };
    if (typeof mockAudioContextFactory === 'function') {
        context.AudioContext = function MockAudioContext() {
            return mockAudioContextFactory(webAudioEvents);
        };
    }
    context.window = {
        caches,
        focus() {},
        addEventListener(type, fn) {
            if (!windowListeners.has(type)) windowListeners.set(type, []);
            windowListeners.get(type).push(fn);
        },
    };
    if (notificationSupported) {
        context.window.Notification = MockNotification;
    } else {
        delete context.Notification;
    }

    vm.createContext(context);
    vm.runInContext(headInitScript, context);
    vm.runInContext(customSoundScript, context);
    vm.runInContext(`
        ${mainAppScript}
        this.__api = {
            getState: () => ({
                fixedTimes,
                cooldownMinutes,
                actionTimeSeconds,
                notificationAdvanceSeconds,
                sleepTimeEnabled,
                sleepTimeStart,
                sleepTimeEnd,
                sleepTimeNotifyOnEnd,
                sleepTimeAutoUpdate,
                isDelayedBySleepTime,
                notifyOnComplete,
                notificationSound,
                muteNotifications,
                customSoundEnabled,
                customSoundVolume,
                customSoundFileName,
                showTitleTimer,
                autoUpdateNext,
                nextNotificationTime,
                lastNotifiedTime,
                actualNotifiedAt,
                lastCompletedTime,
                isSilentWaiting,
                isTimerReset,
                lastScheduledSource,
            }),
            setState: (patch) => {
                if ('fixedTimes' in patch) fixedTimes = patch.fixedTimes;
                if ('cooldownMinutes' in patch) cooldownMinutes = patch.cooldownMinutes;
                if ('actionTimeSeconds' in patch) actionTimeSeconds = patch.actionTimeSeconds;
                if ('notificationAdvanceSeconds' in patch) notificationAdvanceSeconds = patch.notificationAdvanceSeconds;
                if ('sleepTimeEnabled' in patch) sleepTimeEnabled = patch.sleepTimeEnabled;
                if ('sleepTimeStart' in patch) sleepTimeStart = patch.sleepTimeStart;
                if ('sleepTimeEnd' in patch) sleepTimeEnd = patch.sleepTimeEnd;
                if ('sleepTimeNotifyOnEnd' in patch) sleepTimeNotifyOnEnd = patch.sleepTimeNotifyOnEnd;
                if ('sleepTimeAutoUpdate' in patch) sleepTimeAutoUpdate = patch.sleepTimeAutoUpdate;
                if ('isDelayedBySleepTime' in patch) isDelayedBySleepTime = patch.isDelayedBySleepTime;
                if ('notifyOnComplete' in patch) notifyOnComplete = patch.notifyOnComplete;
                if ('notificationSound' in patch) notificationSound = patch.notificationSound;
                if ('muteNotifications' in patch) muteNotifications = patch.muteNotifications;
                if ('customSoundEnabled' in patch) customSoundEnabled = patch.customSoundEnabled;
                if ('customSoundVolume' in patch) customSoundVolume = patch.customSoundVolume;
                if ('customSoundFileName' in patch) customSoundFileName = patch.customSoundFileName;
                if ('showTitleTimer' in patch) showTitleTimer = patch.showTitleTimer;
                if ('autoUpdateNext' in patch) autoUpdateNext = patch.autoUpdateNext;
                if ('nextNotificationTime' in patch) nextNotificationTime = patch.nextNotificationTime;
                if ('lastNotifiedTime' in patch) lastNotifiedTime = patch.lastNotifiedTime;
                if ('actualNotifiedAt' in patch) actualNotifiedAt = patch.actualNotifiedAt;
                if ('lastCompletedTime' in patch) lastCompletedTime = patch.lastCompletedTime;
                if ('isSilentWaiting' in patch) isSilentWaiting = patch.isSilentWaiting;
                if ('isTimerReset' in patch) isTimerReset = patch.isTimerReset;
                if ('lastScheduledSource' in patch) lastScheduledSource = patch.lastScheduledSource;
                if ('retroactiveBaseTime' in patch) retroactiveBaseTime = patch.retroactiveBaseTime;
            },
            loadSettings,
            saveSettings,
            applySleepTime,
            recalculateNextNotificationTime,
            updateTimerLogic,
            updateDynamicTitle,
            markCompleted,
            resetTimer,
            confirmRetroactive,
            enableNotifications,
            updateNotificationStatus,
            unregisterLegacyServiceWorkers,
            clampNotificationAdvanceSeconds,
            showNotification,
            syncCustomSoundUI,
        };
    `, context);

    return {
        api: context.__api,
        elements,
        document,
        localStorage,
        caches,
        notifications,
        alerts,
        audioPlays,
        webAudioEvents,
        idbStore,
        CustomSoundBeta: context.CustomSoundBeta,
        MockNotification,
        moveTo(time) { clock.now = time.getTime(); },
        triggerLoad() {
            const fns = windowListeners.get('load') || [];
            fns.forEach((fn) => fn());
        },
        readSavedSettings() {
            const raw = localStorage.getItem('cafeTouchSettings');
            return raw ? JSON.parse(raw) : null;
        },
    };
}

function createTimer({
    now,
    oldTime = localTime(18, 12),
    lastCompleted = localTime(18, 9),
    fixedTimes = ['04:00', '16:00'],
    cooldown = 180,
    actionTime = 30,
    advance = 10,
    autoUpdate = true,
    sleepDelayed = false,
    sleepEnabled = false,
    sleepStart = '15:00',
    sleepEnd = '17:00',
    sleepNotifyOnEnd = true,
    sleepAutoUpdate = false,
    silentWaiting = false,
    alreadyNotified = false,
    actualNotifiedAt = null,
    source = 'completed',
} = {}) {
    const app = createAppHarness({ now });
    app.api.setState({
        fixedTimes,
        cooldownMinutes: cooldown,
        actionTimeSeconds: actionTime,
        notificationAdvanceSeconds: advance,
        nextNotificationTime: oldTime ? new Date(oldTime.getTime()) : null,
        lastNotifiedTime: alreadyNotified && oldTime ? new Date(oldTime.getTime()) : null,
        actualNotifiedAt: actualNotifiedAt ? new Date(actualNotifiedAt.getTime()) : null,
        lastCompletedTime: lastCompleted ? new Date(lastCompleted.getTime()) : null,
        isSilentWaiting: silentWaiting,
        isDelayedBySleepTime: sleepDelayed,
        autoUpdateNext: autoUpdate,
        sleepTimeAutoUpdate: sleepAutoUpdate,
        sleepTimeEnabled: sleepEnabled,
        sleepTimeStart: sleepStart,
        sleepTimeEnd: sleepEnd,
        sleepTimeNotifyOnEnd: sleepNotifyOnEnd,
        lastScheduledSource: source,
    });
    // Sync DOM inputs so saveSettings() inside updateTimerLogic() does not overwrite state with default input values
    app.elements.get('cooldownInput').value = String(cooldown);
    app.elements.get('actionTimeInput').value = String(actionTime);
    app.elements.get('notificationAdvanceInput').value = String(advance);
    app.elements.get('autoUpdateNextInput').checked = autoUpdate;
    app.elements.get('sleepTimeEnabledInput').checked = sleepEnabled;
    app.elements.get('sleepTimeStartInput').value = sleepStart;
    app.elements.get('sleepTimeEndInput').value = sleepEnd;
    app.elements.get('sleepTimeNotifyOnEndInput').checked = sleepNotifyOnEnd;
    app.elements.get('sleepTimeAutoUpdateInput').checked = sleepAutoUpdate;

    return {
        app,
        tick: () => app.api.updateTimerLogic(),
        recalculate: (retroactive) => app.api.recalculateNextNotificationTime(retroactive),
        state: () => {
            const s = app.api.getState();
            return {
                next: s.nextNotificationTime?.getTime() ?? null,
                completed: s.lastCompletedTime?.getTime() ?? null,
                notified: s.lastNotifiedTime?.getTime() ?? null,
                actualNotifiedAt: s.actualNotifiedAt?.getTime() ?? null,
                silentWaiting: s.isSilentWaiting,
                sleepDelayed: s.isDelayedBySleepTime,
                timerReset: s.isTimerReset,
                source: s.lastScheduledSource,
            };
        },
        moveTo: (time) => app.moveTo(time),
        notifications: app.notifications,
        display: {
            get timer() { return app.elements.get('timer').textContent; },
            get statusDisplay() { return app.elements.get('statusDisplay').textContent; },
            get nextTouchDisplay() { return app.elements.get('nextTouchDisplay').textContent; },
            get title() { return app.document.title; },
        },
    };
}

test('short delay (< cooldown) fires notification and auto-updates from actual notification time + actionTime', () => {
    const timer = createTimer({
        now: localTime(18, 19, 2, 0),
        oldTime: localTime(18, 19, 0, 30),
        lastCompleted: localTime(18, 16, 0, 30),
        advance: 0,
        actionTime: 30,
    });

    // 90秒遅れで復帰 → 停止せず通知を発火し、実通知時刻(19:02:00)から30秒の操作待機へ入る
    timer.tick();
    assert.equal(timer.notifications.length, 1);
    assert.equal(timer.state().notified, localTime(18, 19, 0, 30).getTime());
    assert.equal(timer.state().actualNotifiedAt, localTime(18, 19, 2, 0).getTime());
    assert.equal(timer.display.statusDisplay, 'カフェタッチ中... (30s)');

    // 29秒後はまだ操作待機中、通知も重複しない
    timer.moveTo(localTime(18, 19, 2, 29));
    timer.tick();
    assert.equal(timer.notifications.length, 1);
    assert.equal(timer.state().completed, localTime(18, 16, 0, 30).getTime());
    assert.equal(timer.display.statusDisplay, 'カフェタッチ中... (1s)');

    // 30秒後に実通知時刻 + 操作時間(19:02:30)で自動完了し、次回は22:02:30になる
    timer.moveTo(localTime(18, 19, 2, 30));
    timer.tick();
    assert.equal(timer.notifications.length, 1);
    assert.equal(timer.state().completed, localTime(18, 19, 2, 30).getTime());
    assert.equal(timer.state().next, localTime(18, 22, 2, 30).getTime());
    assert.equal(timer.state().actualNotifiedAt, null);
    assert.equal(timer.state().source, 'completed');
});

test('delay threshold uses cooldownMinutes: 1s below auto-updates, exact cooldown resyncs quietly to next fixed time', () => {
    // クールタイム(180分) - 1秒遅れ → 短時間遅延として通知＋自動更新
    const justBefore = createTimer({
        now: localTime(18, 21, 59, 59),
        oldTime: localTime(18, 19, 0, 0),
        lastCompleted: localTime(18, 16, 0, 0),
        advance: 0,
        actionTime: 30,
    });
    justBefore.tick();
    assert.equal(justBefore.notifications.length, 1);
    assert.equal(justBefore.display.statusDisplay, 'カフェタッチ中... (30s)');

    // ちょうどクールタイム(180分)遅れ → 長期遅延として通知せず次の固定時刻(翌04:00)へ再同期
    const exactCooldown = createTimer({
        now: localTime(18, 22, 0, 0),
        oldTime: localTime(18, 19, 0, 0),
        lastCompleted: localTime(18, 16, 0, 0),
        advance: 0,
        actionTime: 30,
    });
    exactCooldown.tick();
    assert.equal(exactCooldown.notifications.length, 0);
    assert.equal(exactCooldown.state().next, localTime(19, 4, 0, 0).getTime());
    assert.equal(exactCooldown.state().source, 'fixed');
    assert.equal(exactCooldown.display.statusDisplay, 'いつでもタッチ可能');
    assert.equal(exactCooldown.display.title, '☕ カフェタッチリマインダー');
});

test('actualNotifiedAt persists across reload during delayed action wait', () => {
    const app = createAppHarness({
        now: localTime(18, 19, 2, 0),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 180,
            actionTimeSeconds: 30,
            autoUpdateNext: true,
            nextNotificationTime: localTime(18, 19, 0, 30).toISOString(),
            lastCompletedTime: localTime(18, 16, 0, 30).toISOString(),
            lastScheduledSource: 'completed',
        },
    });
    app.api.loadSettings();
    assert.equal(app.notifications.length, 1);
    assert.equal(app.readSavedSettings().actualNotifiedAt, localTime(18, 19, 2, 0).toISOString());

    // 10秒後(19:02:10)にリロードしても即完了せず残り20秒の操作待機を継続すること
    const reloaded = createAppHarness({
        now: localTime(18, 19, 2, 10),
        storedSettings: app.readSavedSettings(),
    });
    reloaded.api.loadSettings();
    assert.equal(reloaded.notifications.length, 0);
    assert.equal(reloaded.elements.get('statusDisplay').textContent, 'カフェタッチ中... (20s)');
    assert.equal(reloaded.api.getState().lastCompletedTime.getTime(), localTime(18, 16, 0, 30).getTime());

    // 19:02:30 に正しく自動完了すること
    reloaded.moveTo(localTime(18, 19, 2, 30));
    reloaded.api.updateTimerLogic();
    assert.equal(reloaded.api.getState().lastCompletedTime.getTime(), localTime(18, 19, 2, 30).getTime());
    assert.equal(reloaded.api.getState().nextNotificationTime.getTime(), localTime(18, 22, 2, 30).getTime());
    assert.equal(reloaded.api.getState().actualNotifiedAt, null);
});

test('early advance notification still waits until scheduled time + actionTime even when actionTime < advance', () => {
    const timer = createTimer({
        now: localTime(18, 15, 59, 50),
        oldTime: localTime(18, 16, 0, 0),
        lastCompleted: localTime(18, 13, 0, 0),
        advance: 10,
        actionTime: 5,
        source: 'fixed',
    });

    // 15:59:50 に前倒し通知が発火するが、操作待機は予定時刻(16:00:00)から始まる
    timer.tick();
    assert.equal(timer.notifications.length, 1);
    assert.equal(timer.display.statusDisplay, '');
    assert.equal(timer.display.timer, '00:00:10');

    // 15:59:55（実通知+5秒）でも予定時刻前なので完了しない
    timer.moveTo(localTime(18, 15, 59, 55));
    timer.tick();
    assert.equal(timer.state().completed, localTime(18, 13, 0, 0).getTime());
    assert.equal(timer.display.statusDisplay, '');
    assert.equal(timer.display.timer, '00:00:05');

    // 16:00:00 から5秒間の操作待機に入り、16:00:05 に完了する
    timer.moveTo(localTime(18, 16, 0, 0));
    timer.tick();
    assert.equal(timer.display.statusDisplay, 'カフェタッチ中... (5s)');

    timer.moveTo(localTime(18, 16, 0, 5));
    timer.tick();
    assert.equal(timer.state().completed, localTime(18, 16, 0, 5).getTime());
    assert.equal(timer.state().next, localTime(18, 19, 0, 5).getTime());
});

test('long delay (>= cooldown) resyncs quietly to next fixed time, shows anytime touch even when diff < cooldown, and resumes on next reset', () => {
    // 1. 16:00完了→19:00予定→深夜02:00復帰（次の固定時刻04:00まで2時間 < クールタイム3時間）
    const lateNight = createTimer({
        now: localTime(19, 2, 0, 0),
        oldTime: localTime(18, 19, 0, 0),
        lastCompleted: localTime(18, 16, 0, 0),
        advance: 0,
    });
    lateNight.tick();
    assert.equal(lateNight.notifications.length, 0);
    assert.equal(lateNight.state().next, localTime(19, 4, 0, 0).getTime());
    assert.equal(lateNight.state().source, 'fixed');
    assert.equal(lateNight.state().completed, localTime(18, 16, 0, 0).getTime());
    assert.equal(lateNight.display.timer, '00:00:00');
    assert.equal(lateNight.display.statusDisplay, 'いつでもタッチ可能');
    assert.equal(lateNight.display.title, '☕ カフェタッチリマインダー');

    // 04:00 になれば普通に通知が1回発火し、自動更新が再開する
    lateNight.moveTo(localTime(19, 4, 0, 0));
    lateNight.tick();
    assert.equal(lateNight.notifications.length, 1);
    assert.equal(lateNight.display.statusDisplay, 'カフェタッチ中... (30s)');
    lateNight.moveTo(localTime(19, 4, 0, 30));
    lateNight.tick();
    assert.equal(lateNight.state().completed, localTime(19, 4, 0, 30).getTime());
    assert.equal(lateNight.state().next, localTime(19, 7, 0, 30).getTime());

    // 2. 数週間ぶりの復帰でも古い通知をリプレイせず、次の未来の固定時刻へ再同期する
    const weeksAway = createTimer({
        now: localTime(18, 17, 0, 0),
        oldTime: localTime(1, 12, 0, 0),
        lastCompleted: localTime(1, 9, 0, 0),
        advance: 0,
    });
    weeksAway.tick();
    weeksAway.tick();
    assert.equal(weeksAway.notifications.length, 0);
    assert.equal(weeksAway.state().next, localTime(19, 4, 0, 0).getTime());
    assert.equal(weeksAway.display.statusDisplay, 'いつでもタッチ可能');

    // 3. 固定リセット時刻が未設定の長期遅延は静かに resetTimer() で停止する
    const noFixed = createTimer({
        now: localTime(19, 9, 0, 0),
        oldTime: localTime(18, 19, 0, 0),
        lastCompleted: localTime(18, 16, 0, 0),
        fixedTimes: [],
    });
    noFixed.tick();
    assert.equal(noFixed.notifications.length, 0);
    assert.equal(noFixed.state().next, null);
    assert.equal(noFixed.state().timerReset, true);
    assert.equal(noFixed.display.statusDisplay, 'タイマー未設定');
});

test('sleeping past cooldown during action wait after notification resyncs quietly instead of completing in the past', () => {
    const timer = createTimer({
        now: localTime(19, 9, 0, 0),
        oldTime: localTime(18, 19, 0, 0),
        lastCompleted: localTime(18, 16, 0, 0),
        alreadyNotified: true,
        actualNotifiedAt: localTime(18, 19, 0, 0),
        advance: 0,
    });

    timer.tick();
    assert.equal(timer.notifications.length, 0);
    assert.equal(timer.state().completed, localTime(18, 16, 0, 0).getTime());
    assert.equal(timer.state().next, localTime(19, 16, 0, 0).getTime());
    assert.equal(timer.state().source, 'fixed');
    assert.equal(timer.display.statusDisplay, 'いつでもタッチ可能');
});

test('delayed resume respects manual update, sleep time, and initial uncompleted placeholder', () => {
    // 1. 手動更新モード（autoUpdateNext = false）は短時間遅延で通知後「タッチ待機中...」で止まる
    const manual = createTimer({
        now: localTime(18, 19, 5, 0),
        oldTime: localTime(18, 19, 0, 0),
        lastCompleted: localTime(18, 16, 0, 0),
        autoUpdate: false,
        advance: 0,
    });
    manual.tick();
    assert.equal(manual.notifications.length, 1);
    assert.equal(manual.display.statusDisplay, 'タッチ待機中...');
    manual.moveTo(localTime(18, 19, 6, 0));
    manual.tick();
    assert.equal(manual.state().completed, localTime(18, 16, 0, 0).getTime());
    assert.equal(manual.display.statusDisplay, 'タッチ待機中...');

    // 2. おやすみ明けの遅延通知で sleepTimeAutoUpdate = false なら通知後に「タッチ待機中...」で止まる
    const sleepEndManual = createTimer({
        now: localTime(19, 7, 5, 0),
        oldTime: localTime(19, 7, 0, 0),
        lastCompleted: localTime(18, 22, 0, 0),
        sleepEnabled: true,
        sleepStart: '23:00',
        sleepEnd: '07:00',
        sleepDelayed: true,
        sleepAutoUpdate: false,
        advance: 0,
    });
    sleepEndManual.tick();
    assert.equal(sleepEndManual.notifications.length, 1);
    assert.equal(sleepEndManual.display.statusDisplay, 'タッチ待機中...');
    sleepEndManual.moveTo(localTime(19, 7, 6, 0));
    sleepEndManual.tick();
    assert.equal(sleepEndManual.state().completed, localTime(18, 22, 0, 0).getTime());

    // 3. おやすみタイム外だった予定が遅延しておやすみタイム中に復帰した場合は通知せず終了時刻へ保留
    const delayedIntoSleep = createTimer({
        now: localTime(18, 23, 10, 0),
        oldTime: localTime(18, 22, 50, 0),
        lastCompleted: localTime(18, 19, 50, 0),
        sleepEnabled: true,
        sleepStart: '23:00',
        sleepEnd: '07:00',
        sleepNotifyOnEnd: true,
        advance: 0,
    });
    delayedIntoSleep.tick();
    assert.equal(delayedIntoSleep.notifications.length, 0);
    assert.equal(delayedIntoSleep.state().next, localTime(19, 7, 0, 0).getTime());
    assert.equal(delayedIntoSleep.state().sleepDelayed, true);

    // 4. 初回未完了（lastCompletedTime = null）では「いつでもタッチ可能」や ☕ タイトルにならない
    const initialUncompleted = createTimer({
        now: localTime(18, 14, 0, 0),
        oldTime: localTime(18, 16, 0, 0),
        lastCompleted: null,
        source: 'fixed',
        advance: 0,
    });
    initialUncompleted.tick();
    assert.equal(initialUncompleted.display.statusDisplay, '');
    assert.equal(initialUncompleted.display.title, '(120分) カフェタッチリマインダー');
});

test('ordinary PC notification and retroactive silent waiting keep their existing flow', () => {
    const ordinary = createTimer({
        now: localTime(18, 15, 59, 50),
        oldTime: localTime(18, 16),
        advance: 10,
        alreadyNotified: false,
    });
    ordinary.tick();
    assert.equal(ordinary.notifications.length, 1);
    assert.equal(ordinary.state().silentWaiting, false);
    ordinary.moveTo(localTime(18, 16, 0, 30));
    ordinary.tick();
    assert.equal(ordinary.state().next, localTime(18, 19, 0, 30).getTime());

    const retroactive = createTimer({ now: localTime(18, 15, 30), fixedTimes: ['16:00'] });
    retroactive.recalculate(true);
    const registered = retroactive.state();
    assert.equal(registered.next, localTime(18, 12).getTime());
    assert.equal(registered.silentWaiting, true);
    retroactive.tick();
    assert.deepEqual(retroactive.state(), registered);
    assert.equal(retroactive.notifications.length, 0);
    assert.equal(retroactive.display.statusDisplay, 'タッチ待機中...');
});

test('applySleepTime handles same-day, overnight night-side, overnight morning-side, and same-hour overnight ranges', () => {
    const app = createAppHarness();

    // 1. 通常時間帯 (15:00〜17:00)
    app.api.setState({ sleepTimeStart: '15:00', sleepTimeEnd: '17:00' });
    assert.equal(app.api.applySleepTime(localTime(18, 14, 59, 59)).isInside, false);
    const daytimeInside = app.api.applySleepTime(localTime(18, 15, 30));
    assert.equal(daytimeInside.isInside, true);
    assert.equal(daytimeInside.nextDate.getTime(), localTime(18, 17, 0, 0).getTime());
    assert.equal(app.api.applySleepTime(localTime(18, 17, 0, 0)).isInside, false);

    // 2. 日跨ぎ (23:00〜07:00)
    app.api.setState({ sleepTimeStart: '23:00', sleepTimeEnd: '07:00' });
    const nightSide = app.api.applySleepTime(localTime(18, 23, 30));
    assert.equal(nightSide.isInside, true);
    // 翌朝 07:00 になること（明後日にならないこと）
    assert.equal(nightSide.nextDate.getTime(), localTime(19, 7, 0, 0).getTime());

    const earlyMorningSide = app.api.applySleepTime(localTime(19, 2, 15));
    assert.equal(earlyMorningSide.isInside, true);
    assert.equal(earlyMorningSide.nextDate.getTime(), localTime(19, 7, 0, 0).getTime());

    assert.equal(app.api.applySleepTime(localTime(19, 7, 0, 0)).isInside, false);
    assert.equal(app.api.applySleepTime(localTime(19, 12, 0, 0)).isInside, false);

    // 3. 同一時間内の日跨ぎ (07:30〜07:00)
    app.api.setState({ sleepTimeStart: '07:30', sleepTimeEnd: '07:00' });
    const sameHourNight = app.api.applySleepTime(localTime(18, 7, 45));
    assert.equal(sameHourNight.isInside, true);
    assert.equal(sameHourNight.nextDate.getTime(), localTime(19, 7, 0, 0).getTime());

    const sameHourEarly = app.api.applySleepTime(localTime(18, 6, 50));
    assert.equal(sameHourEarly.isInside, true);
    assert.equal(sameHourEarly.nextDate.getTime(), localTime(18, 7, 0, 0).getTime());

    assert.equal(app.api.applySleepTime(localTime(18, 7, 15)).isInside, false);
    assert.equal(app.api.applySleepTime(localTime(18, 7, 0)).isInside, false);
    assert.equal(app.api.applySleepTime(localTime(18, 7, 30)).isInside, true);

    // 4. 同時刻指定は無効扱い
    app.api.setState({ sleepTimeStart: '07:00', sleepTimeEnd: '07:00' });
    assert.equal(app.api.applySleepTime(localTime(18, 7, 0)).isInside, false);
});

test('actionTimeSeconds = 0 is preserved on save/load and cooldownMinutes is validated', () => {
    const app = createAppHarness({
        now: localTime(18, 12),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 120,
            actionTimeSeconds: 0,
        },
    });
    app.api.loadSettings();
    assert.equal(app.api.getState().actionTimeSeconds, 0);
    assert.equal(app.elements.get('actionTimeInput').value, 0);
    assert.equal(app.api.getState().cooldownMinutes, 120);

    // 無効値（0未満の cooldownMinutes、負の actionTimeSeconds）は安全なデフォルトへフォールバック
    const invalidApp = createAppHarness({
        now: localTime(18, 12),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 0,
            actionTimeSeconds: -5,
        },
    });
    invalidApp.api.loadSettings();
    assert.equal(invalidApp.api.getState().cooldownMinutes, 180);
    assert.equal(invalidApp.api.getState().actionTimeSeconds, 30);
});

test('notificationAdvanceSeconds defaults to 0, clamps 0..120 on save/load, and advances PC notifications', () => {
    // 1. デフォルトは 0 秒
    const freshApp = createAppHarness({ now: localTime(18, 12) });
    assert.equal(freshApp.api.getState().notificationAdvanceSeconds, 0);
    freshApp.api.loadSettings();
    assert.equal(freshApp.api.getState().notificationAdvanceSeconds, 0);
    assert.equal(freshApp.elements.get('notificationAdvanceInput').value, 0);

    // 2. 範囲クランプ（読み込み時・保存時）
    const highApp = createAppHarness({
        now: localTime(18, 12),
        storedSettings: { notificationAdvanceSeconds: 999 },
    });
    highApp.api.loadSettings();
    assert.equal(highApp.api.getState().notificationAdvanceSeconds, 120);

    const lowApp = createAppHarness({
        now: localTime(18, 12),
        storedSettings: { notificationAdvanceSeconds: -10 },
    });
    lowApp.api.loadSettings();
    assert.equal(lowApp.api.getState().notificationAdvanceSeconds, 0);

    lowApp.elements.get('notificationAdvanceInput').value = '150';
    lowApp.api.saveSettings();
    assert.equal(lowApp.api.getState().notificationAdvanceSeconds, 120);
    assert.equal(lowApp.readSavedSettings().notificationAdvanceSeconds, 120);

    lowApp.elements.get('notificationAdvanceInput').value = '0';
    lowApp.api.saveSettings();
    assert.equal(lowApp.api.getState().notificationAdvanceSeconds, 0);
    assert.equal(lowApp.readSavedSettings().notificationAdvanceSeconds, 0);

    // 3. 正の値での前倒し通知 (15秒前)
    const timer = createTimer({
        now: localTime(18, 15, 59, 44),
        oldTime: localTime(18, 16),
        advance: 15,
        alreadyNotified: false,
    });
    timer.tick();
    assert.equal(timer.notifications.length, 0);
    timer.moveTo(localTime(18, 15, 59, 45));
    timer.tick();
    assert.equal(timer.notifications.length, 1);
});

test('markCompleted and confirmRetroactive do not crash when nextNotificationTime is null during sleepTimeNotifyOnEnd=false', () => {
    const app = createAppHarness({
        now: localTime(18, 22, 0),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 180,
            notifyOnComplete: true,
            sleepTimeEnabled: true,
            sleepTimeStart: '23:00',
            sleepTimeEnd: '07:00',
            sleepTimeNotifyOnEnd: false,
        },
    });
    app.api.loadSettings();

    // 22:00 完了 → 次回は 01:00（おやすみタイム中）かつ保留OFF → nextNotificationTime === null
    assert.doesNotThrow(() => app.api.markCompleted());
    assert.equal(app.api.getState().nextNotificationTime, null);
    assert.equal(app.notifications.length, 1);
    assert.match(app.notifications[0].options.body, /次回未設定（おやすみタイム中）/);

    // 遡及登録でも同様にクラッシュせず安全に通知される
    app.api.setState({ retroactiveBaseTime: localTime(18, 22, 0) });
    app.elements.get('retroactiveTimeInput').value = '21:30';
    assert.doesNotThrow(() => app.api.confirmRetroactive());
    assert.equal(app.api.getState().nextNotificationTime, null);
    assert.equal(app.notifications.length, 2);
    assert.match(app.notifications[1].options.body, /次回未設定（おやすみタイム中）/);
});

test('confirmRetroactive guards against empty or invalid time input without throwing', () => {
    const app = createAppHarness({ now: localTime(18, 14, 0) });
    app.api.loadSettings();
    const beforeCompleted = app.api.getState().lastCompletedTime;

    app.elements.get('retroactiveTimeInput').value = '';
    assert.doesNotThrow(() => app.api.confirmRetroactive());
    assert.equal(app.api.getState().lastCompletedTime, beforeCompleted);
    assert.equal(app.elements.get('retroactiveTimeInput').focused, true);

    app.elements.get('retroactiveTimeInput').value = '99:99';
    assert.doesNotThrow(() => app.api.confirmRetroactive());
    assert.equal(app.api.getState().lastCompletedTime, beforeCompleted);
});

test('showTitleTimer toggle is saved, restored, and controls document.title', () => {
    const app = createAppHarness({ now: localTime(18, 12, 0) });
    app.api.loadSettings();
    assert.equal(app.api.getState().showTitleTimer, true);

    app.elements.get('showTitleTimerInput').checked = false;
    app.api.saveSettings();
    app.api.updateDynamicTitle();

    assert.equal(app.api.getState().showTitleTimer, false);
    assert.equal(app.readSavedSettings().showTitleTimer, false);
    assert.equal(app.document.title, 'カフェタッチリマインダー');

    // リロード相当で復元されること
    const reloaded = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: app.readSavedSettings(),
    });
    reloaded.api.loadSettings();
    assert.equal(reloaded.api.getState().showTitleTimer, false);
    assert.equal(reloaded.elements.get('showTitleTimerInput').checked, false);
});

test('corrupted localStorage JSON falls back safely to defaults without crashing', () => {
    const app = createAppHarness({
        now: localTime(18, 12, 0),
        rawStoredString: '{invalid json',
    });
    assert.doesNotThrow(() => app.api.loadSettings());
    assert.deepEqual([...app.api.getState().fixedTimes], ['04:00', '16:00']);
    assert.equal(app.api.getState().cooldownMinutes, 180);
    assert.equal(app.api.getState().actionTimeSeconds, 30);
    assert.equal(app.api.getState().notificationAdvanceSeconds, 0);
});

test('unregisterLegacyServiceWorkers unregisters SWs, unsubscribes push, clears cafetouch caches, and removes pushSubscription', async () => {
    let unregistered = 0;
    let unsubscribed = 0;
    const regs = [
        {
            pushManager: {
                async getSubscription() {
                    return { async unsubscribe() { unsubscribed += 1; return true; } };
                },
            },
            async unregister() { unregistered += 1; return true; },
        },
        { async unregister() { unregistered += 1; return true; } },
    ];
    const app = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: { cooldownMinutes: 180 },
        swRegistrations: regs,
        cacheNames: ['cafetouch-v4', 'cafetouch-v3', 'other-app-cache'],
    });
    app.localStorage.setItem('pushSubscription', '{"endpoint":"https://example.com"}');

    await app.api.unregisterLegacyServiceWorkers();

    assert.equal(unregistered, 2);
    assert.equal(unsubscribed, 1);
    assert.equal(app.localStorage.getItem('pushSubscription'), null);
    assert.ok(app.localStorage.getItem('cafeTouchSettings') !== null);
    assert.deepEqual(await app.caches.keys(), ['other-app-cache']);
});

test('resetTimer stays stopped across reload until markCompleted resumes scheduling', () => {
    const app = createAppHarness({ now: localTime(18, 12, 0) });
    app.api.loadSettings();
    assert.ok(app.api.getState().nextNotificationTime instanceof Date);

    // 明示リセット後は停止状態となり、isTimerReset が保存される
    app.api.resetTimer();
    assert.equal(app.api.getState().nextNotificationTime, null);
    assert.equal(app.api.getState().isTimerReset, true);
    assert.equal(app.elements.get('statusDisplay').textContent, 'タイマー未設定');
    assert.equal(app.elements.get('lastTouchDisplay').textContent, '前回 00:00:00');
    assert.equal(app.readSavedSettings().isTimerReset, true);

    // リロード相当（loadSettings）でも勝手に再開しないこと
    const reloaded = createAppHarness({
        now: localTime(18, 12, 30),
        storedSettings: app.readSavedSettings(),
    });
    reloaded.api.loadSettings();
    assert.equal(reloaded.api.getState().nextNotificationTime, null);
    assert.equal(reloaded.api.getState().isTimerReset, true);
    assert.equal(reloaded.elements.get('statusDisplay').textContent, 'タイマー未設定');

    // markCompleted() を呼ぶと正常にタイマーが再開すること
    reloaded.api.markCompleted();
    assert.equal(reloaded.api.getState().isTimerReset, false);
    assert.equal(reloaded.api.getState().nextNotificationTime.getTime(), localTime(18, 15, 30).getTime());
    assert.equal(reloaded.readSavedSettings().isTimerReset, false);
});

test('completing during sleep time with sleepTimeNotifyOnEnd=false preserves lastTouchDisplay and shows sleep status', () => {
    const app = createAppHarness({
        now: localTime(18, 22, 15, 30),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 180,
            sleepTimeEnabled: true,
            sleepTimeStart: '23:00',
            sleepTimeEnd: '07:00',
            sleepTimeNotifyOnEnd: false,
        },
    });
    app.api.loadSettings();

    app.api.markCompleted();
    assert.equal(app.api.getState().nextNotificationTime, null);
    assert.equal(app.elements.get('lastTouchDisplay').textContent, '前回 22:15:30');
    assert.equal(app.elements.get('lastTouchDisplay').classList.contains('placeholder'), false);
    assert.equal(app.elements.get('statusDisplay').textContent, 'おやすみタイム中');
    assert.equal(app.elements.get('nextTouchDisplay').textContent, '次回 未設定');
});

test('updateNotificationStatus switches banner and settings text by permission state', () => {
    // 1. default（未設定）
    const app = createAppHarness({ now: localTime(18, 12, 0), notificationPermission: 'default' });
    app.api.updateNotificationStatus();
    assert.equal(app.document.documentElement.style.getPropertyValue('--notification-request-display'), 'block');
    assert.equal(app.elements.get('notificationStatus').textContent, '⚠️ ここをクリックして通知を許可してください');
    assert.equal(app.elements.get('notificationStatusInSettings').textContent, '通知が無効です');

    // 2. denied（ブロック中）
    app.MockNotification.permission = 'denied';
    app.api.updateNotificationStatus();
    assert.equal(app.document.documentElement.style.getPropertyValue('--notification-request-display'), 'block');
    assert.equal(
        app.elements.get('notificationStatus').textContent,
        '🚫 通知がブロックされています（アドレスバーのアイコン → サイトの設定 から通知を許可してください）',
    );
    assert.equal(
        app.elements.get('notificationStatusInSettings').textContent,
        '通知がブロックされています（ブラウザ設定から許可してください）',
    );

    // 3. granted（許可済み）
    app.MockNotification.permission = 'granted';
    app.api.updateNotificationStatus();
    assert.equal(app.document.documentElement.style.getPropertyValue('--notification-request-display'), 'none');
    assert.equal(app.elements.get('notificationStatusInSettings').textContent, '✓ 通知が有効になっています');

    // 4. 非対応ブラウザ
    const unsupported = createAppHarness({ now: localTime(18, 12, 0), notificationSupported: false });
    unsupported.api.updateNotificationStatus();
    assert.equal(unsupported.document.documentElement.style.getPropertyValue('--notification-request-display'), 'block');
    assert.equal(unsupported.elements.get('notificationStatus').textContent, '⚠️ このブラウザは通知に対応していません');
    assert.equal(unsupported.elements.get('notificationStatusInSettings').textContent, '通知非対応のブラウザです');
});

test('enableNotifications shows site-settings guidance on default result or error without blocking alert', async () => {
    const app = createAppHarness({
        now: localTime(18, 12, 0),
        notificationPermission: 'default',
        requestPermissionHandler: async () => 'default',
    });

    await app.api.enableNotifications();
    assert.equal(app.alerts.length, 0);
    assert.equal(
        app.elements.get('notificationStatus').textContent,
        '⚠️ 許可ダイアログが表示されない場合は、アドレスバーのアイコン（サイトの設定）から通知を許可してください',
    );

    // 例外発生時も alert なしで同じ補足案内を表示すること
    const failingApp = createAppHarness({
        now: localTime(18, 12, 0),
        notificationPermission: 'default',
        requestPermissionHandler: async () => { throw new Error('quiet prompt blocked'); },
    });

    await failingApp.api.enableNotifications();
    assert.equal(failingApp.alerts.length, 0);
    assert.equal(
        failingApp.elements.get('notificationStatus').textContent,
        '⚠️ 許可ダイアログが表示されない場合は、アドレスバーのアイコン（サイトの設定）から通知を許可してください',
    );
});

test('completing an already-fired early fixed-time notification skips the same fixed time and avoids false anytime-touch at reset', () => {
    const app = createAppHarness({
        now: localTime(18, 15, 59, 50),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 180,
            notificationAdvanceSeconds: 10,
            nextNotificationTime: localTime(18, 16, 0, 0).toISOString(),
            lastCompletedTime: localTime(18, 13, 30, 0).toISOString(),
            lastScheduledSource: 'fixed',
        },
    });
    app.api.loadSettings();

    // 15:59:50 に 16:00 の前倒し通知が発火
    app.api.updateTimerLogic();
    assert.equal(app.notifications.length, 1);
    assert.equal(app.api.getState().lastNotifiedTime.getTime(), localTime(18, 16, 0, 0).getTime());

    // 15:59:55 に通知クリック等で即完了 → 同じ 16:00 は再選択されず 19:00:00 が設定される
    app.moveTo(localTime(18, 15, 59, 55));
    app.api.markCompleted();
    assert.equal(app.api.getState().lastCompletedTime.getTime(), localTime(18, 16, 0, 0).getTime());
    assert.equal(app.api.getState().nextNotificationTime.getTime(), localTime(18, 19, 0, 0).getTime());
    assert.equal(app.api.getState().lastScheduledSource, 'completed');
    assert.equal(app.notifications.length, 1);

    // 5秒後の 16:00:00 になっても「いつでもタッチ可能」に誤判定されず通常カウントダウンを維持すること
    app.moveTo(localTime(18, 16, 0, 0));
    app.api.updateTimerLogic();
    assert.equal(app.elements.get('statusDisplay').textContent, '');
    assert.equal(app.elements.get('timer').textContent, '03:00:00');
    assert.equal(app.document.title, '(180分) カフェタッチリマインダー');
});

test('cooldown completion, unnotified completion, and retroactive input before a fixed reset still schedule that fixed reset', () => {
    // 1. クールタイム由来の通知（15:59:50）を 15:59:55 に完了 → 直後の 16:00 リセットをそのまま予定する
    const cooldownApp = createAppHarness({
        now: localTime(18, 15, 59, 55),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 180,
            notificationAdvanceSeconds: 10,
            nextNotificationTime: localTime(18, 15, 59, 58).toISOString(),
            lastNotifiedTime: localTime(18, 15, 59, 58).toISOString(),
            lastCompletedTime: localTime(18, 12, 59, 58).toISOString(),
            lastScheduledSource: 'completed',
        },
    });
    cooldownApp.api.loadSettings();
    cooldownApp.api.markCompleted();
    assert.equal(cooldownApp.api.getState().nextNotificationTime.getTime(), localTime(18, 16, 0, 0).getTime());
    assert.equal(cooldownApp.api.getState().lastScheduledSource, 'fixed');

    // 2. 通知未発火の固定時刻予定に対して 14:00 に手動完了 → 16:00 を飛ばさず予定する
    const earlyManualApp = createAppHarness({
        now: localTime(18, 14, 0, 0),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 180,
            notificationAdvanceSeconds: 10,
            nextNotificationTime: localTime(18, 16, 0, 0).toISOString(),
            lastNotifiedTime: null,
            lastCompletedTime: localTime(18, 13, 30, 0).toISOString(),
            lastScheduledSource: 'fixed',
        },
    });
    earlyManualApp.api.loadSettings();
    earlyManualApp.api.markCompleted();
    assert.equal(earlyManualApp.api.getState().nextNotificationTime.getTime(), localTime(18, 16, 0, 0).getTime());
    assert.equal(earlyManualApp.api.getState().lastScheduledSource, 'fixed');

    // 3. 遡及登録（isRetroactive = true）で 15:59:55 を登録 → 16:00 を飛ばさず予定する
    const retroApp = createAppHarness({
        now: localTime(18, 15, 59, 55),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 180,
            notificationAdvanceSeconds: 10,
            nextNotificationTime: localTime(18, 16, 0, 0).toISOString(),
            lastNotifiedTime: localTime(18, 16, 0, 0).toISOString(),
            lastScheduledSource: 'fixed',
        },
    });
    retroApp.api.loadSettings();
    retroApp.api.setState({ lastCompletedTime: localTime(18, 15, 59, 55) });
    retroApp.api.recalculateNextNotificationTime(true);
    assert.equal(retroApp.api.getState().nextNotificationTime.getTime(), localTime(18, 16, 0, 0).getTime());
    assert.equal(retroApp.api.getState().lastScheduledSource, 'fixed');
});

test('custom sound beta: plays custom audio and dispatches silent: true when enabled and playback succeeds', async () => {
    const app = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: {
            notificationSound: true,
            customSoundEnabled: true,
            customSoundVolume: 0.6,
            customSoundFileName: 'chime.mp3',
        },
        mockStoredAudioBlob: { size: 1024, type: 'audio/mpeg' },
    });
    app.api.loadSettings();

    await app.api.showNotification('テストタイトル', 'テスト本文', 'remind');
    assert.equal(app.audioPlays.length, 1);
    assert.equal(app.audioPlays[0].volume, 0.6);
    assert.equal(app.notifications.length, 1);
    assert.equal(app.notifications[0].options.silent, true);
});

test('custom sound beta: falls back to silent: false when audio playback is rejected or audio is missing', async () => {
    const rejectedApp = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: {
            notificationSound: true,
            customSoundEnabled: true,
            customSoundVolume: 0.8,
            customSoundFileName: 'chime.mp3',
        },
        mockStoredAudioBlob: { size: 1024, type: 'audio/mpeg' },
        mockAudioPlay: async () => {
            const err = new Error('Autoplay blocked');
            err.name = 'NotAllowedError';
            throw err;
        },
    });
    rejectedApp.api.loadSettings();

    await rejectedApp.api.showNotification('テストタイトル', 'テスト本文', 'remind');
    assert.equal(rejectedApp.audioPlays.length, 1);
    assert.equal(rejectedApp.notifications.length, 1);
    assert.equal(rejectedApp.notifications[0].options.silent, false);

    // 音声未登録（IndexedDB に Blob なし）でも無音にせず OS 標準通知音へフォールバックすること
    const missingBlobApp = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: {
            notificationSound: true,
            customSoundEnabled: true,
            customSoundVolume: 1,
            customSoundFileName: '',
        },
    });
    missingBlobApp.api.loadSettings();

    await missingBlobApp.api.showNotification('テストタイトル', 'テスト本文', 'remind');
    assert.equal(missingBlobApp.audioPlays.length, 0);
    assert.equal(missingBlobApp.notifications.length, 1);
    assert.equal(missingBlobApp.notifications[0].options.silent, false);
});

test('custom sound beta: does not play custom audio when notificationSound is false or notifications are muted', async () => {
    // 1. notificationSound = false
    const soundOffApp = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: {
            notificationSound: false,
            customSoundEnabled: true,
            customSoundFileName: 'chime.mp3',
        },
        mockStoredAudioBlob: { size: 1024, type: 'audio/mpeg' },
    });
    soundOffApp.api.loadSettings();

    await soundOffApp.api.showNotification('テストタイトル', 'テスト本文', 'remind');
    assert.equal(soundOffApp.audioPlays.length, 0);
    assert.equal(soundOffApp.notifications.length, 1);
    assert.equal(soundOffApp.notifications[0].options.silent, true);
    assert.equal(soundOffApp.elements.get('customSoundWrapper').classList.contains('setting-disabled'), true);

    // 2. muteNotifications = true (type !== 'test')
    const mutedApp = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: {
            notificationSound: true,
            muteNotifications: true,
            customSoundEnabled: true,
            customSoundFileName: 'chime.mp3',
        },
        mockStoredAudioBlob: { size: 1024, type: 'audio/mpeg' },
    });
    mutedApp.api.loadSettings();

    await mutedApp.api.showNotification('テストタイトル', 'テスト本文', 'remind');
    assert.equal(mutedApp.audioPlays.length, 0);
    assert.equal(mutedApp.notifications.length, 0);
});

test('custom sound beta: defaults to customSoundEnabled = false and preserves legacy settings compatibility', () => {
    const legacyApp = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: {
            fixedTimes: ['04:00', '16:00'],
            cooldownMinutes: 180,
            actionTimeSeconds: 30,
            notificationSound: true,
        },
    });
    legacyApp.api.loadSettings();

    const state = legacyApp.api.getState();
    assert.equal(state.customSoundEnabled, false);
    assert.equal(state.customSoundVolume, 1);
    assert.equal(state.customSoundFileName, '');
    assert.equal(legacyApp.elements.get('customSoundEnabledInput').checked, false);
    assert.equal(legacyApp.elements.get('customSoundWrapper').classList.contains('setting-disabled'), false);

    // 通常経路は同期で Notification を発火する
    legacyApp.api.showNotification('同期テスト', '本文', 'remind');
    assert.equal(legacyApp.audioPlays.length, 0);
    assert.equal(legacyApp.notifications.length, 1);
    assert.equal(legacyApp.notifications[0].options.silent, false);
});

test('custom sound beta: plays via Web Audio API when AudioContext reaches running state and dispatches silent: true', async () => {
    const app = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: {
            notificationSound: true,
            customSoundEnabled: true,
            customSoundVolume: 0.4,
            customSoundFileName: 'chime.wav',
        },
        mockStoredAudioBlob: {
            size: 1024,
            type: 'audio/wav',
            async arrayBuffer() { return new ArrayBuffer(16); },
        },
        mockAudioContextFactory: (events) => {
            const ctx = {
                state: 'suspended',
                destination: {},
                async resume() {
                    this.state = 'running';
                    events.push({ type: 'resume', state: this.state });
                },
                async decodeAudioData() {
                    events.push({ type: 'decode' });
                    return { duration: 1.0 };
                },
                createBufferSource() {
                    return {
                        buffer: null,
                        onended: null,
                        connect() {},
                        disconnect() {},
                        start() { events.push({ type: 'start' }); },
                        stop() {},
                    };
                },
                createGain() {
                    const gain = { value: 1 };
                    return {
                        gain,
                        connect() { events.push({ type: 'gain', value: gain.value }); },
                        disconnect() {},
                    };
                },
                async close() {
                    this.state = 'closed';
                    events.push({ type: 'close' });
                },
            };
            return ctx;
        },
    });
    app.api.loadSettings();

    await app.api.showNotification('Web Audio テスト', '本文', 'remind');
    assert.equal(app.notifications.length, 1);
    assert.equal(app.notifications[0].options.silent, true);
    assert.equal(app.audioPlays.length, 0);
    assert.ok(app.webAudioEvents.some((e) => e.type === 'start'));
    assert.ok(app.webAudioEvents.some((e) => e.type === 'gain' && e.value === 0.4));
});

test('custom sound beta: closes AudioContext and falls back to silent: false when suspended or timed out without delayed playback', async () => {
    // 1. resume() しても running にならない場合は破棄して silent: false
    const suspendedApp = createAppHarness({
        now: localTime(18, 12, 0),
        storedSettings: {
            notificationSound: true,
            customSoundEnabled: true,
            customSoundVolume: 1,
            customSoundFileName: 'chime.wav',
        },
        mockStoredAudioBlob: {
            size: 1024,
            type: 'audio/wav',
            async arrayBuffer() { return new ArrayBuffer(16); },
        },
        mockAudioContextFactory: (events) => ({
            state: 'suspended',
            destination: {},
            async resume() {
                events.push({ type: 'resume-stayed-suspended' });
            },
            async decodeAudioData() {
                events.push({ type: 'decode' });
                return { duration: 1.0 };
            },
            createBufferSource() {
                return {
                    connect() {},
                    disconnect() {},
                    start() { events.push({ type: 'start' }); },
                    stop() {},
                };
            },
            createGain() {
                return { gain: { value: 1 }, connect() {}, disconnect() {} };
            },
            async close() {
                this.state = 'closed';
                events.push({ type: 'close' });
            },
        }),
    });
    suspendedApp.api.loadSettings();

    await suspendedApp.api.showNotification('保留テスト', '本文', 'remind');
    assert.equal(suspendedApp.notifications.length, 1);
    assert.equal(suspendedApp.notifications[0].options.silent, false);
    assert.equal(suspendedApp.audioPlays.length, 0);
    assert.ok(suspendedApp.webAudioEvents.some((e) => e.type === 'close'));
    assert.equal(suspendedApp.webAudioEvents.some((e) => e.type === 'start'), false);

    // 2. resume() がタイムアウトした場合は破棄して false を返し、後から resume が解決しても再生されない
    let resolveLateResume = null;
    const timeoutApp = createAppHarness({
        now: localTime(18, 12, 0),
        mockStoredAudioBlob: {
            size: 1024,
            type: 'audio/wav',
            async arrayBuffer() { return new ArrayBuffer(16); },
        },
        mockAudioContextFactory: (events) => ({
            state: 'suspended',
            destination: {},
            resume() {
                return new Promise((resolve) => {
                    resolveLateResume = () => {
                        this.state = 'running';
                        resolve();
                    };
                });
            },
            async decodeAudioData() {
                events.push({ type: 'decode' });
                return { duration: 1.0 };
            },
            createBufferSource() {
                return {
                    connect() {},
                    disconnect() {},
                    start() { events.push({ type: 'start' }); },
                    stop() {},
                };
            },
            createGain() {
                return { gain: { value: 1 }, connect() {}, disconnect() {} };
            },
            async close() {
                this.state = 'closed';
                events.push({ type: 'close' });
            },
        }),
    });

    const played = await timeoutApp.CustomSoundBeta.playNotificationSound(1, { timeoutMs: 30 });
    assert.equal(played, false);
    assert.ok(timeoutApp.webAudioEvents.some((e) => e.type === 'close'));

    // タイムアウト後に遅れて resume が解決しても、破棄済みなので decode/start されないこと
    if (resolveLateResume) resolveLateResume();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(timeoutApp.webAudioEvents.some((e) => e.type === 'start'), false);
    assert.equal(timeoutApp.audioPlays.length, 0);
});
