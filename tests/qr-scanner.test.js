import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../wwwroot/js/qrcode-utils.js', import.meta.url), 'utf8');

function createScanner() {
    let now = 0;
    let nextTimer = 0;
    const timers = new Map();
    const errors = [];
    const scanners = [];
    const window = {
        innerWidth: 400,
        innerHeight: 800,
        addEventListener() {},
        removeEventListener() {}
    };
    const document = {
        createElement: () => ({}),
        head: { appendChild: script => queueMicrotask(() => script.onload()) },
        getElementById: () => ({}),
        querySelector: () => null
    };
    class Html5Qrcode {
        constructor() { scanners.push(this); }
        async start(camera, config, onSuccess) { this.onSuccess = onSuccess; }
        async stop() {}
        clear() {}
    }
    const setTimeout = (callback, delay) => {
        const id = ++nextTimer;
        timers.set(id, { callback, delay });
        return id;
    };
    const clearTimeout = id => timers.delete(id);
    const clock = { now: () => now };
    const console = { log() {}, error: (...args) => errors.push(args) };
    new Function('window', 'document', 'Html5Qrcode', 'Html5QrcodeSupportedFormats',
        'setTimeout', 'clearTimeout', 'Date', 'console', source)(
        window, document, Html5Qrcode, { QR_CODE: 0 }, setTimeout, clearTimeout, clock, console);

    return {
        window,
        scanners,
        errors,
        advance(ms) { now += ms; },
        async deliver() {
            const entry = [...timers].find(([, timer]) => timer.delay === 0);
            assert.ok(entry, 'scan notification should be scheduled');
            timers.delete(entry[0]);
            await entry[1].callback();
        },
        pendingNotifications() { return [...timers.values()].filter(timer => timer.delay === 0).length; }
    };
}

test('scanner delivers decoded text once per ten seconds without concurrent notifications', async () => {
    const app = createScanner();
    const received = [];
    await app.window.startQrScanner('scanner', 'camera', {
        invokeMethodAsync: async (method, text) => received.push([method, text])
    });
    const scanner = app.scanners[0];
    scanner.onSuccess('日本語', { result: { rawBytes: [0, 1, 2] } });
    scanner.onSuccess('日本語');
    scanner.onSuccess('other');
    assert.equal(app.pendingNotifications(), 1);
    await app.deliver();
    assert.deepEqual(received, [['OnQrCodeScanned', '日本語']]);

    scanner.onSuccess('日本語');
    assert.equal(app.pendingNotifications(), 0);
    scanner.onSuccess('other');
    await app.deliver();
    app.window.forgetQrScan('other');
    scanner.onSuccess('other');
    await app.deliver();
    app.window.forgetQrScan(null);
    scanner.onSuccess('日本語');
    await app.deliver();
    app.advance(10000);
    scanner.onSuccess('日本語');
    await app.deliver();
    assert.deepEqual(received.map(item => item[1]), ['日本語', 'other', 'other', '日本語', '日本語']);
});

test('failed or stopped notifications can be retried', async () => {
    const app = createScanner();
    let calls = 0;
    const target = {
        invokeMethodAsync: async () => {
            calls++;
            if (calls === 1) throw new Error('interop failed');
        }
    };
    await app.window.startQrScanner('scanner', 'camera', target);
    app.scanners[0].onSuccess('code');
    await app.deliver();
    assert.equal(app.errors.length, 1);
    app.scanners[0].onSuccess('code');
    await app.deliver();
    assert.equal(calls, 2);

    app.scanners[0].onSuccess('new code');
    await app.window.stopQrScanner();
    await app.deliver();
    assert.equal(calls, 2);
    await app.window.startQrScanner('scanner', 'camera', target);
    app.scanners[1].onSuccess('new code');
    await app.deliver();
    assert.equal(calls, 3);
});
