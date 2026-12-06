import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../wwwroot/js/edit-page.js', import.meta.url), 'utf8');

function createEditor() {
    function target() {
        const listeners = {};
        const attributes = new Map();
        return {
            style: {},
            addEventListener(type, handler) { (listeners[type] ??= []).push(handler); },
            async emit(type, event) {
                await Promise.all((listeners[type] ?? []).map(handler => handler({ ...event, type })));
            },
            setAttribute(name, value) { attributes.set(name, String(value)); },
            removeAttribute(name) { attributes.delete(name); },
            getAttribute(name) { return attributes.get(name); },
            hasAttribute(name) { return attributes.has(name); }
        };
    }

    const window = target();
    const document = target();
    const container = target();
    const page = target();
    const canvas = target();
    const preview = target();
    const strokePreview = target();
    const line = target();
    const dot = target();
    const calls = [];
    container.dataset = { tool: 'Pen', ready: 'true', coverColor: '#aa0033', penWidth: '16' };
    container.setPointerCapture = () => {};
    container.querySelector = () => page;
    page.querySelector = selector => ({ canvas, '.cover-preview': preview, '.stroke-preview': strokePreview })[selector];
    strokePreview.querySelector = selector => ({ polyline: line, circle: dot })[selector];
    strokePreview.viewBox = { baseVal: { width: 200, height: 300 } };
    strokePreview.setAttribute('hidden', '');
    canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 600 });
    document.getElementById = () => container;
    const dotNetRef = { invokeMethodAsync: async (...args) => { calls.push(args); } };
    const console = { error() {} };
    new Function('window', 'document', 'console', source)(window, document, console);
    window.registerEditPageCanvasHandlers(dotNetRef);
    return { window, document, container, canvas, strokePreview, line, dot, calls };
}

test('pen previews and commits a colored stroke, but cancels an interrupted gesture', async () => {
    const app = createEditor();
    const event = { pointerId: 1, isPrimary: true, button: 0, target: app.canvas, clientX: 50, clientY: 80 };
    await app.container.emit('pointerdown', event);
    assert.equal(app.strokePreview.hasAttribute('hidden'), false);
    await app.window.emit('pointermove', { ...event, clientX: 110, clientY: 200 });
    assert.equal(app.line.getAttribute('stroke'), '#aa0033');
    assert.equal(app.line.getAttribute('stroke-width'), '16');
    assert.equal(app.line.getAttribute('points'), '20,30 50,90');
    await app.window.emit('pointerup', { ...event, clientX: 110, clientY: 200 });
    assert.equal(app.strokePreview.hasAttribute('hidden'), true);
    assert.deepEqual(app.calls, [['AddStroke', [{ x: 0.1, y: 0.1 }, { x: 0.25, y: 0.3 }], 16, '#aa0033']]);

    await app.container.emit('pointerdown', event);
    await app.window.emit('pointercancel', event);
    assert.equal(app.strokePreview.hasAttribute('hidden'), true);
    assert.equal(app.calls.length, 1);
});

test('eyedropper sets the color, preserves it on cancellation, and reports unsupported browsers', async () => {
    const app = createEditor();
    const event = { target: { closest: () => true } };
    app.window.EyeDropper = class { async open() { return { sRGBHex: '#abcdef' }; } };
    await app.document.emit('click', event);
    assert.deepEqual(app.calls, [['SetDrawingColor', '#abcdef']]);
    app.window.EyeDropper = class { async open() { throw new DOMException('cancelled', 'AbortError'); } };
    await app.document.emit('click', event);
    assert.equal(app.calls.length, 1);
    app.window.EyeDropper = undefined;
    await app.document.emit('click', event);
    assert.equal(app.calls[1][0], 'ShowDrawingError');
});
