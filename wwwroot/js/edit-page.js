let renderTask = null;

window.getDevicePixelRatio = function() {
    return window.devicePixelRatio || 1;
};

window.getPageSourceInfo = async function (pageData, rotateAngle) {
    try {
        if (!pageData) return null;
        // base64 の中身を取り出す（data:...;base64, を想定）
        let raw = pageData;
        const m = /^data:.*;base64,(.*)$/.exec(pageData);
        if (m && m[1]) raw = m[1];

        const dpr = window.getDevicePixelRatio();

        // try PDF
        try {
            const bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
            const pdf = await window.pdfjsLib.getDocument({
                data: bytes,
                standardFontDataUrl: pdfjsLib.GlobalWorkerOptions.standardFontDataUrl,
                wasmUrl: pdfjsLib.GlobalWorkerOptions.wasmUrl,
                openjpegJsUrl: pdfjsLib.GlobalWorkerOptions.openjpegJsUrl
            }).promise;
            try {
                const page = await pdf.getPage(1);
                const baseViewport = page.getViewport({ scale: 1, rotation: 0 });
                const { transform } = page.getViewport({ scale: 1, rotation: rotateAngle });
                return { origW: baseViewport.width, origH: baseViewport.height, dpr, pdfTransform: transform };
            } finally {
                if (pdf && typeof pdf.destroy === 'function') {
                    try { pdf.destroy(); } catch (e) { console.warn('pdf.destroy() error', e); }
                }
            }
        } catch (pdfErr) {
            // not PDF -> try image
            try {
                const dataUrl = pageData;
                const img = await new Promise((res, rej) => {
                    const i = new Image();
                    i.onload = () => res(i);
                    i.onerror = rej;
                    i.src = dataUrl;
                });
                return { origW: img.naturalWidth, origH: img.naturalHeight, dpr: dpr };
            } catch (imgErr) {
                console.error("getPageSourceInfo: not pdf nor image", imgErr);
                return null;
            }
        }
    } catch (err) {
        console.error("getPageSourceInfo error", err);
        return null;
    }
};

window.drawPdfPageToCanvas = async function (id, pageData, zoomLevel = 1.0, rotateAngle) {
    try {
        const canvasSelector = `#pdf-canvas-${id}`;
        const canvas = document.querySelector(canvasSelector);
        if (!canvas || !pageData) return;

        // pageData base64
        let rawBase64 = pageData;
        const m = /^data:.*;base64,(.*)$/.exec(pageData);
        if (m && m[1]) rawBase64 = m[1];

        let bytes;
        try { bytes = Uint8Array.from(atob(rawBase64), c => c.charCodeAt(0)); } catch (e) { console.error("drawPdfPageToCanvas: invalid base64", e); return; }

        const pdfjsLib = window.pdfjsLib;
        if (!pdfjsLib) { console.error("pdfjsLib not loaded"); return; }

        if (window._pdfRenderTask && window._pdfRenderTask.cancel) { try { window._pdfRenderTask.cancel(); } catch { } }

        const loadingTask = pdfjsLib.getDocument({
            data: bytes,
            cMapUrl: pdfjsLib.GlobalWorkerOptions.cMapUrl,
            cMapPacked: pdfjsLib.GlobalWorkerOptions.cMapPacked,
            standardFontDataUrl: pdfjsLib.GlobalWorkerOptions.standardFontDataUrl,
            wasmUrl: pdfjsLib.GlobalWorkerOptions.wasmUrl,
            openjpegJsUrl: pdfjsLib.GlobalWorkerOptions.openjpegJsUrl
        });
        const pdf = await loadingTask.promise;
        try {
            const page = await pdf.getPage(1);

            // 回転・ズームを反映したviewport
            const dpr = window.getDevicePixelRatio();
            const effectiveDpr = zoomLevel < 1 ? 1 : dpr;
            const targetScale = zoomLevel * effectiveDpr;
            const viewport = page.getViewport({ scale: targetScale, rotation: rotateAngle });

            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);
            // オフスクリーンcanvasでPDFを描画
            const off = document.createElement('canvas');
            off.width = Math.max(1, Math.round(viewport.width));
            off.height = Math.max(1, Math.round(viewport.height));
            const offCtx = off.getContext('2d');
            if (offCtx && offCtx.setTransform) offCtx.setTransform(1, 0, 0, 1, 0, 0);

            window._pdfRenderTask = page.render({ canvasContext: offCtx, viewport: viewport });
            await window._pdfRenderTask.promise;

            // メインcanvasに転送
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            // 中央に配置
            const dx = Math.round((canvas.width - off.width) / 2);
            const dy = Math.round((canvas.height - off.height) / 2);
            ctx.drawImage(off, 0, 0, off.width, off.height, dx, dy, off.width, off.height);

            // CSSズーム用のtransform（必要なら）
            if (ctx.setTransform) ctx.setTransform(effectiveDpr, 0, 0, effectiveDpr, 0, 0);
        } finally {
            if (pdf && typeof pdf.destroy === 'function') {
                try { pdf.destroy(); } catch (e) { console.warn('pdf.destroy() error', e); }
            }
        }
    } catch (err) {
        if (err && err.name === "RenderingCancelledException") return;
        console.error("drawPdfPageToCanvas error", err);
    }
};

// window.getTagNameFromEvent = function (e) {
//     // e.target.tagName を返す
//     return e && e.target && e.target.tagName ? e.target.tagName : "";
// };

window.getCanvasCoords = function (canvasSelector, clientX, clientY, zoomLevel) {
    const canvas = document.querySelector(canvasSelector);
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left) / zoomLevel;
    const y = (clientY - rect.top) / zoomLevel;
    return { x, y };
};

window.triggerFileInput = (element) => {
    element.click();
};
window.clearFileInput = function (element) {
    if (element) element.value = "";
};

// window.registerGlobalMouseUp = function (dotNetHelper) {
//     window._blazorMouseUpHandler = function (e) {
//         dotNetHelper.invokeMethodAsync('OnGlobalMouseUp');
//     };
//     window.addEventListener('mouseup', window._blazorMouseUpHandler);
// };
// window.unregisterGlobalMouseUp = function () {
//     if (window._blazorMouseUpHandler) {
//         window.removeEventListener('mouseup', window._blazorMouseUpHandler);
//         window._blazorMouseUpHandler = null;
//     }
// };

// window.registerGlobalMouseMove = function (dotNetRef) {
//     window._globalMouseMoveHandler = function (e) {
//         dotNetRef.invokeMethodAsync('OnGlobalMouseMove', {
//             clientX: e.clientX,
//             clientY: e.clientY
//         });
//     };
//     window.addEventListener('mousemove', window._globalMouseMoveHandler);
// };
// window.unregisterGlobalMouseMove = function () {
//     if (window._globalMouseMoveHandler) {
//         window.removeEventListener('mousemove', window._globalMouseMoveHandler);
//         window._globalMouseMoveHandler = null;
//     }
// };

window.getElementRect = function (selector) {
    const el = document.querySelector(selector);
    if (!el) return { left: 0, top: 0, width: 0, height: 0 };
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
};

window.getViewportSize = function () {
    return {
        width: window.innerWidth,
        height: window.innerHeight
    };
};

/**
 * edit-canvas-containerのサイズを計算して固定
 * ヘッダーとサイドバーを除いた画面領域のサイズに固定する
 */
window.updateEditContainerSize = function() {
    const container = document.getElementById('edit-canvas-container');
    if (!container) return { width: 0, height: 0 };
    
    const rect = container.getBoundingClientRect();
    return { 
        width: Math.max(1, rect.width), 
        height: Math.max(1, rect.height) 
    };
};

/**
 * EditPage用ウィンドウリサイズハンドラ
 */
// window.registerEditPageResize = function(dotNetRef) {
//     if (!dotNetRef) return;
    
//     window._editPageResize = window._editPageResize || {};
//     window._editPageResize.dotNetRef = dotNetRef;
    
//     let resizeTimer = null;
//     const onResize = function() {
//         if (resizeTimer) clearTimeout(resizeTimer);
//         resizeTimer = setTimeout(() => {
//             try {
//                 // コンテナサイズを更新
//                 const size = window.updateEditContainerSize();
                
//                 // .NET側に通知
//                 if (window._editPageResize.dotNetRef && window._editPageResize.dotNetRef.invokeMethodAsync) {
//                     window._editPageResize.dotNetRef.invokeMethodAsync('OnWindowResized', size.width, size.height).catch(() => {});
//                 }
//             } catch (e) {
//                 console.error('EditPage resize error', e);
//             }
//         }, 150);
//     };
    
//     window._editPageResize.handler = onResize;
//     window.addEventListener('resize', onResize, { passive: true });
    
//     // 初回実行
//     try {
//         window.updateEditContainerSize();
//     } catch (e) {}
// };

// window.unregisterEditPageResize = function() {
//     if (window._editPageResize && window._editPageResize.handler) {
//         window.removeEventListener('resize', window._editPageResize.handler);
//         window._editPageResize.handler = null;
//         window._editPageResize.dotNetRef = null;
//     }
// };

window.waitForNextFrame = function () {
    return new Promise(resolve => requestAnimationFrame(resolve));
};

window.measureMaxLineWidth = function (text, fontSize, fontFamily, isBold = false) {
    const canvas = window._measureTextCanvas || (window._measureTextCanvas = document.createElement("canvas"));
    const ctx = canvas.getContext("2d");
    ctx.font = `${isBold ? 'bold ' : ''}${fontSize}px ${fontFamily}`;
    const lines = text.split('\n');
    let maxWidth = 0;
    for (const line of lines) {
        const w = ctx.measureText(line).width;
        if (w > maxWidth) maxWidth = w;
    }
    return maxWidth;
};

window.focusAndSelectTextarea = function (id) {
    const textarea = document.getElementById(id);
    if (!textarea) throw new Error(`Textarea not found: ${id}`);
    textarea.focus({ preventScroll: true });
    textarea.select();
};

window.autoResizeTextarea = function (ref) {
    try {
        const resolveEl = (r) => {
            if (!r) return null;
            if (typeof r === "string") return document.getElementById(r);
            if (r instanceof HTMLElement) return r;
            return r;
        };
        const el = resolveEl(ref);
        if (!el || !el.style) {
            console.debug("autoResizeTextarea: element not found:", ref);
            return 0;
        }

        return new Promise((resolve) => {
            requestAnimationFrame(() => {
                try {
                    // 高さを一旦リセット（重要：削除時に縮小するため）
                    el.style.height = "1px"; // ← "auto" より確実
                    void el.getBoundingClientRect(); // 強制リフロー
                    
                    const cs = window.getComputedStyle(el);
                    const fontSize = parseFloat(cs.fontSize) || 16;
                    const lineHeight = parseFloat(cs.lineHeight) || fontSize * 1.2;
                    
                    // scrollHeight で実際の高さを取得
                    const scrollH = el.scrollHeight;
                    
                    // 行数を計算（削除時も正確に計算）
                    const lines = Math.max(1, Math.ceil(scrollH / lineHeight));
                    const textareaH = lines * lineHeight;
                    
                    // 高さを設定
                    el.style.height = textareaH + "px";
                    el.style.overflow = "hidden";

                    console.log(`autoResizeTextarea: scrollH=${scrollH}, lines=${lines}, textareaH=${textareaH}`); // ← デバッグ用
                    resolve(textareaH); // border を含めない
                } catch (err) {
                    console.error("autoResizeTextarea inner error", err);
                    resolve(0);
                }
            });
        });
    } catch (err) {
        console.error("autoResizeTextarea error", err);
        return 0;
    }
};

// 画像のBase64からサイズ取得
window.getImageSizeFromBase64 = function (base64) {
    return new Promise(resolve => {
        const img = new Image();
        img.onload = function () {
            resolve({ width: img.width, height: img.height });
        };
        img.src = base64;
    });
};

/**
 * EditPage用のマウスムーブハンドラを登録
 * リサイズ/ドラッグ中のみBlazor側に通知
 */
window.registerEditPageMouseHandlers = function(dotNetRef) {
    if (!dotNetRef) return;
    
    window._editPageMouse = window._editPageMouse || {};
    window._editPageMouse.dotNetRef = dotNetRef;
    window._editPageMouse.isActive = false; // リサイズ/ドラッグ中フラグ
    
    let lastMoveTime = 0;
    const throttleMs = 16; // 60FPS
    
    const onMouseMove = function(e) {
        // リサイズ/ドラッグ中でなければ何もしない
        if (!window._editPageMouse.isActive) return;
        
        // スロットル処理
        const now = Date.now();
        if (now - lastMoveTime < throttleMs) return;
        lastMoveTime = now;
        
        // Blazor側に通知
        if (window._editPageMouse.dotNetRef && window._editPageMouse.dotNetRef.invokeMethodAsync) {
            // console.log(`onMouseMove: clientX=${e.clientX}, clientY=${e.clientY}`);
            window._editPageMouse.dotNetRef.invokeMethodAsync('OnMouseMove', {
                clientX: e.clientX,
                clientY: e.clientY
            }).catch(() => {});
        }
    };
    
    const onMouseUp = function(e) {
        window._editPageMouse.isActive = false;
        
        if (window._editPageMouse.dotNetRef && window._editPageMouse.dotNetRef.invokeMethodAsync) {
            window._editPageMouse.dotNetRef.invokeMethodAsync('OnMouseUp').catch(() => {});
        }
    };
    
    window._editPageMouse.moveHandler = onMouseMove;
    window._editPageMouse.upHandler = onMouseUp;
    
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('mouseup', onMouseUp);
};

/**
 * リサイズ/ドラッグ開始を通知
 */
window.setEditPageMouseActive = function(active) {
    if (window._editPageMouse) {
        window._editPageMouse.isActive = !!active;
    }
};

window.unregisterEditPageMouseHandlers = function() {
    if (window._editPageMouse) {
        if (window._editPageMouse.moveHandler) {
            window.removeEventListener('mousemove', window._editPageMouse.moveHandler);
        }
        if (window._editPageMouse.upHandler) {
            window.removeEventListener('mouseup', window._editPageMouse.upHandler);
        }
        window._editPageMouse = null;
    }
};

// キーボードイベントハンドラの登録
window.registerEditPageKeyHandler = function(dotNetRef) {
    if (!dotNetRef) return;
    
    window._editPageKey = window._editPageKey || {};
    window._editPageKey.dotNetRef = dotNetRef;
    
    const onKeyDown = function(e) {
        // input, textarea, select 要素内でのキー入力は無視
        const tagName = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
        if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
            return;
        }
        
        // Delete または Backspace キー
        if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault(); // ブラウザの戻る動作を防止
            if (window._editPageKey.dotNetRef && window._editPageKey.dotNetRef.invokeMethodAsync) {
                window._editPageKey.dotNetRef.invokeMethodAsync('OnKeyDown', e.key).catch(() => {});
            }
        }
    };
    
    window._editPageKey.keyDownHandler = onKeyDown;
    document.addEventListener('keydown', onKeyDown);
};

window.unregisterEditPageKeyHandler = function() {
    if (window._editPageKey && window._editPageKey.keyDownHandler) {
        document.removeEventListener('keydown', window._editPageKey.keyDownHandler);
        window._editPageKey = null;
    }
};

let editCanvasListeners;

window.registerEditPageCanvasHandlers = function (dotNetRef) {
    window.unregisterEditPageCanvasHandlers();
    const container = document.getElementById('edit-canvas-container');
    const page = container.querySelector('.pdf-page');
    const canvas = page.querySelector('canvas');
    const preview = page.querySelector('.cover-preview');
    const strokePreview = page.querySelector('.stroke-preview');
    const previewLine = strokePreview.querySelector('polyline');
    const previewDot = strokePreview.querySelector('circle');
    editCanvasListeners = new AbortController();
    const { signal } = editCanvasListeners;
    let gesture;
    let suppressClick = false;

    function reportDrawingError(error, message) {
        console.error(message, error);
        dotNetRef.invokeMethodAsync('ShowDrawingError', message).catch(console.error);
    }

    document.addEventListener('click', async e => {
        if (!e.target.closest?.('#edit-eyedropper')) return;
        if (!window.EyeDropper) {
            reportDrawingError(new Error('EyeDropper API unavailable'),
                'このブラウザーではスポイトを利用できません。色選択から指定してください。');
            return;
        }
        try {
            const result = await new window.EyeDropper().open();
            await dotNetRef.invokeMethodAsync('SetDrawingColor', result.sRGBHex);
        } catch (error) {
            if (error.name !== 'AbortError')
                reportDrawingError(error, 'スポイトで色を取得できませんでした。');
        }
    }, { signal });

    function coverBounds(e) {
        const { bounds, x, y } = gesture;
        const nextX = Math.max(0, Math.min(bounds.width, e.clientX - bounds.left));
        const nextY = Math.max(0, Math.min(bounds.height, e.clientY - bounds.top));
        return [Math.min(x, nextX), Math.min(y, nextY), Math.abs(nextX - x), Math.abs(nextY - y)];
    }

    container.addEventListener('pointerdown', e => {
        suppressClick = false;
        if (gesture || e.button !== 0 || !e.isPrimary || container.dataset.ready !== 'true') return;
        const tool = container.dataset.tool;
        if (tool === 'Select' && !e.target.closest('.edit-element')) {
            if (e.target === container) {
                const bounds = container.getBoundingClientRect();
                if (e.clientX >= bounds.left + container.clientWidth || e.clientY >= bounds.top + container.clientHeight) return;
            }
            if (container.scrollWidth <= container.clientWidth && container.scrollHeight <= container.clientHeight) return;
            gesture = { tool, id: e.pointerId, x: e.clientX, y: e.clientY,
                left: container.scrollLeft, top: container.scrollTop, moved: false };
        } else if ((tool === 'Cover' || tool === 'Pen') && e.target === canvas) {
            const bounds = canvas.getBoundingClientRect();
            gesture = { tool, id: e.pointerId, bounds, x: e.clientX - bounds.left, y: e.clientY - bounds.top,
                color: container.dataset.coverColor, width: Number(container.dataset.penWidth) };
            if (tool === 'Cover') {
                preview.style.backgroundColor = gesture.color;
            } else {
                gesture.points = [];
                previewLine.setAttribute('stroke', gesture.color);
                previewLine.setAttribute('stroke-width', gesture.width);
                previewDot.setAttribute('fill', gesture.color);
                previewDot.setAttribute('r', gesture.width / 2);
                addStrokePoint(e);
                strokePreview.removeAttribute('hidden');
            }
            container.setPointerCapture(e.pointerId);
        }
    }, { signal });

    function addStrokePoint(e) {
        const { bounds, points } = gesture;
        const x = Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width));
        const y = Math.max(0, Math.min(1, (e.clientY - bounds.top) / bounds.height));
        const last = points[points.length - 1];
        if (last && last.x === x && last.y === y) return;
        points.push({ x, y });
        const viewBox = strokePreview.viewBox.baseVal;
        previewLine.setAttribute('points', points.map(p => `${p.x * viewBox.width},${p.y * viewBox.height}`).join(' '));
        previewDot.setAttribute('cx', x * viewBox.width);
        previewDot.setAttribute('cy', y * viewBox.height);
        previewDot.style.display = points.length === 1 ? '' : 'none';
    }

    window.addEventListener('pointermove', e => {
        if (gesture?.id !== e.pointerId) return;
        if (gesture.tool === 'Select') {
            const dx = e.clientX - gesture.x;
            const dy = e.clientY - gesture.y;
            if (!gesture.moved) {
                if (Math.hypot(dx, dy) < 4) return;
                container.setPointerCapture(e.pointerId);
                gesture.moved = true;
                container.setAttribute('data-panning', '');
            }
            container.scrollLeft = gesture.left - dx;
            container.scrollTop = gesture.top - dy;
        } else if (gesture.tool === 'Cover') {
            const [x, y, width, height] = coverBounds(e);
            preview.style.left = `${x}px`;
            preview.style.top = `${y}px`;
            preview.style.width = `${width}px`;
            preview.style.height = `${height}px`;
            preview.hidden = false;
        } else {
            const coalesced = e.getCoalescedEvents?.();
            for (const point of coalesced?.length ? coalesced : [e]) addStrokePoint(point);
        }
    }, { signal });

    function endGesture(e) {
        if (gesture?.id !== e.pointerId) return;
        if (e.type === 'pointerup' && gesture.tool === 'Cover') {
            const [x, y, width, height] = coverBounds(e);
            const bounds = gesture.bounds;
            if (width >= 2 && height >= 2) {
                dotNetRef.invokeMethodAsync('AddCover', x / bounds.width, y / bounds.height,
                    width / bounds.width, height / bounds.height, gesture.color)
                    .catch(error => reportDrawingError(error, '矩形を追加できませんでした。'));
            }
        } else if (e.type === 'pointerup' && gesture.tool === 'Pen') {
            addStrokePoint(e);
            dotNetRef.invokeMethodAsync('AddStroke', gesture.points, gesture.width, gesture.color)
                .catch(error => reportDrawingError(error, 'ペンの線を追加できませんでした。'));
        }
        suppressClick = gesture.tool === 'Cover' || gesture.tool === 'Pen' || gesture.moved;
        preview.hidden = true;
        strokePreview.setAttribute('hidden', '');
        container.removeAttribute('data-panning');
        gesture = undefined;
    }

    window.addEventListener('pointerup', endGesture, { signal });
    window.addEventListener('pointercancel', endGesture, { signal });
    container.addEventListener('lostpointercapture', endGesture, { signal });
    container.addEventListener('click', e => {
        if (suppressClick && e.detail > 0) {
            suppressClick = false;
            e.stopPropagation();
        }
    }, { capture: true, signal });

    document.addEventListener('paste', e => {
        if (container.dataset.ready !== 'true' || !['Select', 'Text'].includes(container.dataset.tool)) return;
        if (e.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
        const text = e.clipboardData?.getData('text/plain');
        if (!text?.trim()) return;

        const bounds = canvas.getBoundingClientRect();
        const viewport = container.getBoundingClientRect();
        const x = Math.max(bounds.left, viewport.left) + 12;
        const y = Math.max(bounds.top, viewport.top) + 12;
        e.preventDefault();
        dotNetRef.invokeMethodAsync('PasteTextBoxes', text, x, y).catch(console.error);
    }, { signal });
};

window.unregisterEditPageCanvasHandlers = function () {
    editCanvasListeners?.abort();
    editCanvasListeners = undefined;
};