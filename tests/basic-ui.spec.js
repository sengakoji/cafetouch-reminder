// tests/basic-ui.spec.js
// PCブラウザ向け UI・設定保存・回帰検証 E2E テスト
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.jpg': 'image/jpeg',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
};

function startLocalStaticServer(rootDir) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const rel = (req.url || '/').split('?')[0];
            const target = path.resolve(rootDir, rel === '/' ? 'index.html' : rel.replace(/^\/+/, ''));
            if (target !== rootDir && !target.startsWith(rootDir + path.sep)) {
                res.writeHead(403);
                res.end();
                return;
            }
            fs.readFile(target, (err, data) => {
                if (err) {
                    res.writeHead(404);
                    res.end('Not Found');
                    return;
                }
                const contentType = MIME_TYPES[path.extname(target)] || 'application/octet-stream';
                res.writeHead(200, { 'Content-Type': contentType });
                res.end(data);
            });
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ server, url: `http://127.0.0.1:${port}` });
        });
    });
}

test.describe('基本UI - PCブラウザ専用', () => {
    let localServer = null;
    let targetUrl = process.env.APP_URL || '';
    let pageErrors;
    let consoleErrors;

    test.beforeAll(async () => {
        if (!targetUrl) {
            const started = await startLocalStaticServer(path.resolve(__dirname, '..'));
            localServer = started.server;
            targetUrl = started.url;
        }
    });

    test.afterAll(async () => {
        if (localServer) {
            if (typeof localServer.closeAllConnections === 'function') {
                localServer.closeAllConnections();
            }
            await new Promise((resolve) => localServer.close(resolve));
            localServer = null;
        }
    });

    test.beforeEach(async ({ page }) => {
        pageErrors = [];
        consoleErrors = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));
        page.on('console', (msg) => {
            if (msg.type() === 'error') {
                consoleErrors.push(msg.text());
            }
        });

        // オフライン環境でも外部 Web フォント読み込みエラーが出ないようスタブ化
        await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => {
            route.fulfill({ status: 200, contentType: 'text/css', body: '' });
        });

        await page.goto(targetUrl);
        await page.waitForLoadState('domcontentloaded');
    });

    test.afterEach(async () => {
        expect(pageErrors, 'ページ内で例外が発生していないこと').toEqual([]);
        expect(consoleErrors, 'コンソールエラーが発生していないこと').toEqual([]);
    });

    test('ページタイトルと h1 が正しく表示される', async ({ page }) => {
        await expect(page).toHaveTitle(/カフェタッチリマインダー/);
        const h1 = page.locator('h1');
        await expect(h1).toBeVisible();
        await expect(h1).toContainText('カフェタッチリマインダー');
    });

    test('タイマーとミュートボタンが表示され、ミュート切り替えができる', async ({ page }) => {
        const timer = page.locator('#timer');
        await expect(timer).toBeVisible();
        await expect(timer).toHaveText(/^\d{2}:\d{2}:\d{2}$/);

        const muteBtn = page.locator('#muteBtn');
        await expect(muteBtn).toBeVisible();
        await muteBtn.click();
        await expect(muteBtn).toHaveClass(/muted/);
        await muteBtn.click();
        await expect(muteBtn).not.toHaveClass(/muted/);
    });

    test('「カフェタッチ完了」ボタンが表示されクリックできる', async ({ page }) => {
        const btn = page.locator('#completedBtn');
        await expect(btn).toBeVisible();
        await btn.click();
        const timer = page.locator('#timer');
        await expect(timer).toBeVisible();
        await expect(timer).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    });

    test('遡及入力パネルの開閉と空欄決定ガードが機能する', async ({ page }) => {
        const retroBtn = page.locator('#retroactiveModeBtn');
        await expect(retroBtn).toBeVisible();
        await retroBtn.click();

        const panel = page.locator('#retroactivePanel');
        await expect(panel).toBeVisible();

        // 空欄のまま「決定」を押してもエラーにならずパネルが開いたまま維持されること
        await page.locator('#retroactiveTimeInput').fill('');
        await panel.getByText('決定').click();
        await expect(panel).toBeVisible();

        await panel.getByText('キャンセル').click();
        await expect(panel).toBeHidden();
    });

    test('設定パネルが開閉し、通知を早める時間（秒）の表示・保存・クランプが機能する', async ({ page }) => {
        const toggleLabel = page.locator('label[for="settingsToggle"]');
        await expect(toggleLabel).toBeVisible();
        await toggleLabel.click();

        const settingsContent = page.locator('.settings-content');
        await expect(settingsContent).toBeVisible();

        // 通知を早める時間（秒）がPC設定として表示され、デフォルト0秒であること
        const advanceInput = page.locator('#notificationAdvanceInput');
        await expect(advanceInput).toBeVisible();
        await expect(advanceInput).toHaveValue('0');

        // 15秒を設定してリロード後に復元されること
        await advanceInput.fill('15');
        await advanceInput.dispatchEvent('change');

        await page.reload();
        await page.locator('label[for="settingsToggle"]').click();
        await expect(page.locator('#notificationAdvanceInput')).toHaveValue('15');

        // 上限超過 (200) は 120 にクランプされ、0秒も正しく保存・復元されること
        await page.locator('#notificationAdvanceInput').fill('200');
        await page.locator('#notificationAdvanceInput').dispatchEvent('change');
        await expect(page.locator('#notificationAdvanceInput')).toHaveValue('120');

        await page.locator('#notificationAdvanceInput').fill('0');
        await page.locator('#notificationAdvanceInput').dispatchEvent('change');
        await page.reload();
        await page.locator('label[for="settingsToggle"]').click();
        await expect(page.locator('#notificationAdvanceInput')).toHaveValue('0');

        // 設定パネルを閉じる
        await page.locator('label[for="settingsToggle"]').click();
        await expect(settingsContent).toBeHidden();
    });

    test('操作時間 0 秒とタブタイトル表示設定がリロード後も保持される', async ({ page }) => {
        await page.locator('label[for="settingsToggle"]').click();

        const actionTimeInput = page.locator('#actionTimeInput');
        await actionTimeInput.fill('0');

        const titleToggleLabel = page.locator('label[for="showTitleTimerInput"]');
        await titleToggleLabel.click();
        await expect(page.locator('#showTitleTimerInput')).not.toBeChecked();

        await page.reload();
        await page.locator('label[for="settingsToggle"]').click();
        await expect(page.locator('#actionTimeInput')).toHaveValue('0');
        await expect(page.locator('#showTitleTimerInput')).not.toBeChecked();
    });

    test('おやすみタイムトグル操作でエラーが発生せず外側・内側が同期する', async ({ page }) => {
        await page.locator('label[for="settingsToggle"]').click();

        // 外側トグルを ON にする（以前 ReferenceError が出ていた箇所）
        const outerToggle = page.locator('#sleepTimeEnabledOuter .toggle-switch');
        await outerToggle.click();
        await expect(page.locator('#sleepTimeEnabledInput')).toBeChecked();

        // おやすみタイム詳細を開き、内側トグルが同期していることを確認
        await page.locator('label[for="sleepTimeToggle"]').click();
        await expect(page.locator('#sleepTimeEnabledInputInner')).toBeChecked();

        // 時刻を設定し、保留した通知を受け取るトグルを OFF にしてもエラーが出ないこと
        await page.locator('#sleepTimeStartInput').fill('23:00');
        await page.locator('#sleepTimeEndInput').fill('07:00');
        await page.locator('label[for="sleepTimeNotifyOnEndInput"]').click();
        await expect(page.locator('#sleepTimeNotifyOnEndInput')).not.toBeChecked();

        // 外側トグルを OFF に戻すと内側も OFF になること
        await outerToggle.click();
        await expect(page.locator('#sleepTimeEnabledInput')).not.toBeChecked();
        await expect(page.locator('#sleepTimeEnabledInputInner')).not.toBeChecked();
    });

    test('localStorage が破損していてもエラーなく初期化される', async ({ page }) => {
        await page.evaluate(() => {
            localStorage.setItem('cafeTouchSettings', '{corrupted-json');
        });
        await page.reload();
        await expect(page.locator('#timer')).toBeVisible();
        await page.locator('label[for="settingsToggle"]').click();
        await expect(page.locator('#cooldownInput')).toHaveValue('180');
        await expect(page.locator('#actionTimeInput')).toHaveValue('30');
        await expect(page.locator('#notificationAdvanceInput')).toHaveValue('0');
    });

    test('カスタム通知音（ベータ）UIの表示・トグル切替・親トグル連動でエラーが発生しない', async ({ page }) => {
        await page.locator('label[for="settingsToggle"]').click();

        const wrapper = page.locator('#customSoundWrapper');
        const toggleInput = page.locator('#customSoundEnabledInput');
        const toggleLabel = page.locator('label[for="customSoundEnabledInput"]');
        const controls = page.locator('#customSoundControls');

        await expect(wrapper).toBeVisible();
        await expect(toggleInput).not.toBeChecked();
        await expect(controls).toBeHidden();
        await expect(wrapper).not.toHaveClass(/setting-disabled/);

        // ベータトグルを ON にすると詳細コントロールが表示される
        await toggleLabel.click();
        await expect(toggleInput).toBeChecked();
        await expect(controls).toBeVisible();
        await expect(page.locator('#customSoundSelectBtn')).toBeVisible();
        await expect(page.locator('#customSoundVolumeInput')).toHaveValue('100');

        // 親トグル「通知時に音を鳴らす」を OFF にすると無効化表示になる
        await page.locator('label[for="notificationSoundInput"]').click();
        await expect(wrapper).toHaveClass(/setting-disabled/);

        // 親トグルを ON に戻すと有効に戻る
        await page.locator('label[for="notificationSoundInput"]').click();
        await expect(wrapper).not.toHaveClass(/setting-disabled/);

        // リロード後も ON 状態が保持される
        await page.reload();
        await page.locator('label[for="settingsToggle"]').click();
        await expect(page.locator('#customSoundEnabledInput')).toBeChecked();
        await expect(page.locator('#customSoundControls')).toBeVisible();
    });
});
