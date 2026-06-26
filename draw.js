/* ============================================
   SoundDraw — Visual-to-Sound Synthesis Engine
   ============================================
   X-axis = time, Y-axis = frequency (low bottom, high top).
   A playhead scans left→right; every column of drawn pixels
   becomes a mix of sine/square/etc. oscillators.
   ============================================ */

(() => {
    'use strict';

    // ── Constants ─────────────────────────────
    const NUM_BANDS     = 48;          // frequency bands (4 octaves, 12 per octave)
    const FREQ_MIN      = 130.81;      // C3
    const FREQ_MAX      = 2093.0;      // C7
    const SCAN_FPS      = 60;
    const GAIN_RAMP_T   = 0.015;       // seconds – smooths clicks
    const DRAW_HUE_START = 270;        // purple
    const DRAW_HUE_END   = 190;        // cyan

    // ── Frequency table (logarithmic) ─────────
    const frequencies = [];
    for (let i = 0; i < NUM_BANDS; i++) {
        frequencies.push(FREQ_MIN * Math.pow(FREQ_MAX / FREQ_MIN, i / (NUM_BANDS - 1)));
    }

    // Note names for labels
    const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    function freqToNote(freq) {
        const midi = Math.round(12 * Math.log2(freq / 440) + 69);
        const oct  = Math.floor(midi / 12) - 1;
        const name = NOTE_NAMES[midi % 12];
        return name + oct;
    }

    // ── DOM refs ──────────────────────────────
    const canvas       = document.getElementById('drawCanvas');
    const ctx          = canvas.getContext('2d', { willReadFrequently: true });
    const wrapper      = document.getElementById('canvasWrapper');
    const freqSidebar  = document.getElementById('freqSidebar');
    const btnPlay      = document.getElementById('btnPlay');
    const iconPlay     = document.getElementById('iconPlay');
    const iconStop     = document.getElementById('iconStop');
    const btnLoop      = document.getElementById('btnLoop');
    const btnClear     = document.getElementById('btnClear');
    const speedSlider  = document.getElementById('speedSlider');
    const speedValue   = document.getElementById('speedValue');
    const volumeSlider = document.getElementById('volumeSlider');
    const brushSlider  = document.getElementById('brushSize');
    const brushSizeVal = document.getElementById('brushSizeVal');

    // ── State ─────────────────────────────────
    let currentTool     = 'pen';
    let brushSize       = 12;
    let waveType        = 'sine';
    let isDrawing       = false;
    let dragStartX      = 0;
    let dragStartY      = 0;
    let lastX           = 0;
    let lastY           = 0;
    let isPlaying       = false;
    let isLooping       = false;
    let playheadX       = 0;
    let playbackSpeed   = 100;     // pixels per second
    let masterVolume    = 0.5;

    // Offscreen canvas stores the drawing data
    let offCanvas, offCtx;
    // Snapshot for shape preview (so we can restore while dragging)
    let shapeSnapshot   = null;

    // Audio
    let audioCtx        = null;
    let masterGain      = null;
    let oscBank         = [];      // { osc, gain }
    let playInterval    = null;
    let lastFrameTime   = 0;

    // ── Frequency sidebar labels ──────────────
    function buildFreqLabels() {
        freqSidebar.innerHTML = '';
        // Show labels at every octave (every 12 bands) and the top
        for (let i = 0; i < NUM_BANDS; i++) {
            if (i % 12 === 0 || i === NUM_BANDS - 1) {
                const label = document.createElement('div');
                label.className = 'freq-label';
                label.id = `flabel-${i}`;
                const note = freqToNote(frequencies[i]);
                label.textContent = note;
                // position: band 0 = bottom, band N-1 = top
                // The canvas Y maps: top=0 means highest freq, bottom=height means lowest freq
                // So band i at fraction = i/(N-1), Y% from top = 100 - fraction*100
                const pct = 100 - (i / (NUM_BANDS - 1)) * 100;
                label.style.top = pct + '%';
                freqSidebar.appendChild(label);
            }
        }
    }

    // ── Canvas sizing ─────────────────────────
    function resizeCanvas() {
        const rect = wrapper.getBoundingClientRect();
        const w = Math.floor(rect.width);
        const h = Math.floor(rect.height);

        // If offscreen exists, preserve its content
        let prevData = null;
        if (offCanvas) {
            prevData = offCtx.getImageData(0, 0, offCanvas.width, offCanvas.height);
        }

        canvas.width  = w;
        canvas.height = h;

        // Create / resize offscreen
        if (!offCanvas) {
            offCanvas = document.createElement('canvas');
            offCtx    = offCanvas.getContext('2d', { willReadFrequently: true });
        }
        offCanvas.width  = w;
        offCanvas.height = h;

        // Restore previous drawing if we had one
        if (prevData) {
            offCtx.putImageData(prevData, 0, 0);
        }

        renderDisplay();
    }

    window.addEventListener('resize', resizeCanvas);

    // ── Render the display canvas ─────────────
    function renderDisplay() {
        const w = canvas.width;
        const h = canvas.height;

        ctx.clearRect(0, 0, w, h);

        // Background
        ctx.fillStyle = '#0c0c16';
        ctx.fillRect(0, 0, w, h);

        // Grid lines
        drawGrid(w, h);

        // Draw the user's artwork from offscreen
        ctx.drawImage(offCanvas, 0, 0);

        // Playhead
        if (isPlaying || playheadX > 0) {
            drawPlayhead(w, h);
        }
    }

    function drawGrid(w, h) {
        ctx.save();
        // Horizontal lines at octave boundaries
        for (let i = 0; i < NUM_BANDS; i++) {
            const y = bandToY(i, h);
            if (i % 12 === 0) {
                ctx.strokeStyle = 'rgba(255,255,255,0.06)';
                ctx.lineWidth = 1;
            } else if (i % 6 === 0) {
                ctx.strokeStyle = 'rgba(255,255,255,0.025)';
                ctx.lineWidth = 0.5;
            } else {
                continue;
            }
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
        }

        // Vertical time markers every 100px
        ctx.strokeStyle = 'rgba(255,255,255,0.03)';
        ctx.lineWidth = 0.5;
        for (let x = 100; x < w; x += 100) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();
        }
        ctx.restore();
    }

    function drawPlayhead(w, h) {
        const x = Math.floor(playheadX);
        if (x < 0 || x > w) return;

        ctx.save();
        // Glow
        const grad = ctx.createLinearGradient(x - 15, 0, x + 15, 0);
        grad.addColorStop(0, 'transparent');
        grad.addColorStop(0.4, 'rgba(245, 158, 11, 0.06)');
        grad.addColorStop(0.5, 'rgba(245, 158, 11, 0.12)');
        grad.addColorStop(0.6, 'rgba(245, 158, 11, 0.06)');
        grad.addColorStop(1, 'transparent');
        ctx.fillStyle = grad;
        ctx.fillRect(x - 15, 0, 30, h);

        // Line
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.shadowColor = 'rgba(245, 158, 11, 0.6)';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();

        // Triangle indicator at top
        ctx.fillStyle = '#f59e0b';
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.moveTo(x - 6, 0);
        ctx.lineTo(x + 6, 0);
        ctx.lineTo(x, 8);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
    }

    // ── Band ↔ Y mapping ─────────────────────
    // Band 0 = lowest freq → at bottom of canvas
    // Band N-1 = highest freq → at top
    function bandToY(bandIndex, h) {
        return h - ((bandIndex + 0.5) / NUM_BANDS) * h;
    }

    function yToBand(y, h) {
        const band = Math.floor((1 - y / h) * NUM_BANDS);
        return Math.max(0, Math.min(NUM_BANDS - 1, band));
    }

    // ── Drawing color for a Y position ────────
    function colorForY(y, h) {
        const t   = 1 - y / h;  // 0=bottom, 1=top
        const hue = DRAW_HUE_START + (DRAW_HUE_END - DRAW_HUE_START) * t;
        return `hsl(${hue}, 85%, 65%)`;
    }

    // ── Get mouse position relative to canvas ─
    function getPos(e) {
        const rect = canvas.getBoundingClientRect();
        return {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
    }

    // ── Drawing functions ─────────────────────

    function drawOnOffscreen(x1, y1, x2, y2, erase) {
        offCtx.save();
        if (erase) {
            offCtx.globalCompositeOperation = 'destination-out';
            offCtx.strokeStyle = 'rgba(255,255,255,1)';
        } else {
            offCtx.strokeStyle = colorForY((y1 + y2) / 2, canvas.height);
            offCtx.shadowColor = offCtx.strokeStyle;
            offCtx.shadowBlur = brushSize * 0.4;
        }
        offCtx.lineWidth = brushSize;
        offCtx.lineCap = 'round';
        offCtx.lineJoin = 'round';
        offCtx.beginPath();
        offCtx.moveTo(x1, y1);
        offCtx.lineTo(x2, y2);
        offCtx.stroke();
        offCtx.restore();
    }

    function drawDot(x, y, erase) {
        offCtx.save();
        if (erase) {
            offCtx.globalCompositeOperation = 'destination-out';
            offCtx.fillStyle = 'rgba(255,255,255,1)';
        } else {
            offCtx.fillStyle = colorForY(y, canvas.height);
            offCtx.shadowColor = offCtx.fillStyle;
            offCtx.shadowBlur = brushSize * 0.4;
        }
        offCtx.beginPath();
        offCtx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
        offCtx.fill();
        offCtx.restore();
    }

    function commitShape(shape, x1, y1, x2, y2) {
        const cx = (x1 + x2) / 2;
        const cy = (y1 + y2) / 2;

        offCtx.save();
        offCtx.strokeStyle = colorForY(cy, canvas.height);
        offCtx.lineWidth = brushSize;
        offCtx.lineCap = 'round';
        offCtx.lineJoin = 'round';
        offCtx.shadowColor = offCtx.strokeStyle;
        offCtx.shadowBlur = brushSize * 0.5;

        if (shape === 'line') {
            offCtx.beginPath();
            offCtx.moveTo(x1, y1);
            offCtx.lineTo(x2, y2);
            offCtx.stroke();
        } else if (shape === 'rect') {
            const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
            const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
            offCtx.strokeRect(rx, ry, rw, rh);
            // Light fill
            offCtx.fillStyle = colorForY(cy, canvas.height);
            offCtx.globalAlpha = 0.2;
            offCtx.fillRect(rx, ry, rw, rh);
        } else if (shape === 'circle') {
            const rx = Math.abs(x2 - x1) / 2;
            const ry = Math.abs(y2 - y1) / 2;
            offCtx.beginPath();
            offCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
            offCtx.stroke();
            // Light fill
            offCtx.fillStyle = colorForY(cy, canvas.height);
            offCtx.globalAlpha = 0.2;
            offCtx.fill();
        }
        offCtx.restore();
    }

    // Preview shape on display canvas (non-destructive)
    function previewShape(shape, x1, y1, x2, y2) {
        renderDisplay();

        const cx = (x1 + x2) / 2;
        const cy = (y1 + y2) / 2;

        ctx.save();
        ctx.strokeStyle = colorForY(cy, canvas.height);
        ctx.lineWidth = brushSize;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = ctx.strokeStyle;
        ctx.shadowBlur = brushSize * 0.5;
        ctx.setLineDash([6, 4]);

        if (shape === 'line') {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
        } else if (shape === 'rect') {
            const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
            const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
            ctx.strokeRect(rx, ry, rw, rh);
        } else if (shape === 'circle') {
            const rx = Math.abs(x2 - x1) / 2;
            const ry = Math.abs(y2 - y1) / 2;
            ctx.beginPath();
            ctx.ellipse(cx, cy, Math.max(1,rx), Math.max(1,ry), 0, 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.restore();
    }

    // ── Mouse handlers ────────────────────────
    canvas.addEventListener('mousedown', (e) => {
        const pos = getPos(e);
        isDrawing  = true;
        dragStartX = pos.x;
        dragStartY = pos.y;
        lastX      = pos.x;
        lastY      = pos.y;

        if (currentTool === 'pen' || currentTool === 'eraser') {
            drawDot(pos.x, pos.y, currentTool === 'eraser');
            renderDisplay();
        }
    });

    canvas.addEventListener('mousemove', (e) => {
        if (!isDrawing) return;
        const pos = getPos(e);

        if (currentTool === 'pen' || currentTool === 'eraser') {
            drawOnOffscreen(lastX, lastY, pos.x, pos.y, currentTool === 'eraser');
            lastX = pos.x;
            lastY = pos.y;
            renderDisplay();
        } else {
            // Shape preview
            previewShape(currentTool, dragStartX, dragStartY, pos.x, pos.y);
        }
    });

    canvas.addEventListener('mouseup', (e) => {
        if (!isDrawing) return;
        isDrawing = false;
        const pos = getPos(e);

        if (currentTool === 'line' || currentTool === 'rect' || currentTool === 'circle') {
            commitShape(currentTool, dragStartX, dragStartY, pos.x, pos.y);
            renderDisplay();
        }
    });

    canvas.addEventListener('mouseleave', () => {
        if (isDrawing && (currentTool === 'pen' || currentTool === 'eraser')) {
            isDrawing = false;
        }
    });

    // Touch support
    canvas.addEventListener('touchstart', (e) => {
        e.preventDefault();
        const touch = e.touches[0];
        canvas.dispatchEvent(new MouseEvent('mousedown', {
            clientX: touch.clientX, clientY: touch.clientY
        }));
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
        e.preventDefault();
        const touch = e.touches[0];
        canvas.dispatchEvent(new MouseEvent('mousemove', {
            clientX: touch.clientX, clientY: touch.clientY
        }));
    }, { passive: false });

    canvas.addEventListener('touchend', (e) => {
        e.preventDefault();
        canvas.dispatchEvent(new MouseEvent('mouseup', {}));
    }, { passive: false });

    // ── Audio engine ──────────────────────────

    function initAudio() {
        if (audioCtx) return;
        audioCtx   = new (window.AudioContext || window.webkitAudioContext)();
        masterGain = audioCtx.createGain();
        masterGain.gain.value = masterVolume;
        masterGain.connect(audioCtx.destination);

        // Create oscillator bank
        oscBank = [];
        for (let i = 0; i < NUM_BANDS; i++) {
            const osc  = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type      = waveType;
            osc.frequency.value = frequencies[i];
            gain.gain.value = 0;

            osc.connect(gain);
            gain.connect(masterGain);
            osc.start();

            oscBank.push({ osc, gain });
        }
    }

    function setWaveType(type) {
        waveType = type;
        oscBank.forEach(o => { o.osc.type = type; });
    }

    function startPlayback() {
        initAudio();
        if (audioCtx.state === 'suspended') audioCtx.resume();

        isPlaying = true;
        playheadX = 0;
        lastFrameTime = performance.now();

        btnPlay.classList.add('playing');
        iconPlay.style.display = 'none';
        iconStop.style.display = 'block';

        requestAnimationFrame(playbackLoop);
    }

    function stopPlayback() {
        isPlaying = false;
        playheadX = 0;

        btnPlay.classList.remove('playing');
        iconPlay.style.display = 'block';
        iconStop.style.display = 'none';

        // Silence all oscillators
        if (oscBank.length) {
            const now = audioCtx.currentTime;
            oscBank.forEach(o => {
                o.gain.gain.setTargetAtTime(0, now, GAIN_RAMP_T);
            });
        }

        // Clear active freq labels
        document.querySelectorAll('.freq-label').forEach(l => l.classList.remove('active-freq'));

        renderDisplay();
    }

    function playbackLoop(timestamp) {
        if (!isPlaying) return;

        const dt = (timestamp - lastFrameTime) / 1000; // seconds
        lastFrameTime = timestamp;

        playheadX += playbackSpeed * dt;

        const w = canvas.width;
        if (playheadX >= w) {
            if (isLooping) {
                playheadX = 0;
            } else {
                stopPlayback();
                return;
            }
        }

        scanColumn(Math.floor(playheadX));
        renderDisplay();

        requestAnimationFrame(playbackLoop);
    }

    function scanColumn(x) {
        if (x < 0 || x >= offCanvas.width) return;

        const h = offCanvas.height;
        const imgData = offCtx.getImageData(x, 0, 1, h);
        const pixels  = imgData.data; // RGBA, length = h * 4

        const bandHeight = h / NUM_BANDS;
        const now = audioCtx.currentTime;

        for (let i = 0; i < NUM_BANDS; i++) {
            // Band i: lowest at bottom. In pixel space, band 0 is at bottom.
            // pixelY for band i goes from h - (i+1)*bandHeight to h - i*bandHeight
            const yStart = Math.floor(h - (i + 1) * bandHeight);
            const yEnd   = Math.floor(h - i * bandHeight);

            let sum = 0;
            let count = 0;
            for (let y = yStart; y < yEnd; y++) {
                const idx = y * 4;
                // Check alpha channel — any drawn pixel has alpha > 0
                const a = pixels[idx + 3];
                if (a > 0) {
                    // Also consider brightness from RGB
                    const brightness = (pixels[idx] + pixels[idx+1] + pixels[idx+2]) / (3 * 255);
                    sum += (a / 255) * Math.max(0.3, brightness);
                    count++;
                }
            }

            const intensity = count > 0 ? Math.min(1, (sum / Math.max(1, yEnd - yStart)) * 3) : 0;
            const bandGain  = intensity * 0.15; // keep it reasonable

            oscBank[i].gain.gain.setTargetAtTime(bandGain, now, GAIN_RAMP_T);
        }

        // Update sidebar indicators
        updateFreqIndicators();
    }

    function updateFreqIndicators() {
        if (!oscBank.length) return;
        document.querySelectorAll('.freq-label').forEach(label => {
            const id = label.id;
            const idx = parseInt(id.split('-')[1]);
            if (isNaN(idx)) return;
            const g = oscBank[idx]?.gain.gain.value || 0;
            if (g > 0.001) {
                label.classList.add('active-freq');
            } else {
                label.classList.remove('active-freq');
            }
        });
    }

    // ── Presets ────────────────────────────────

    function presetScale() {
        const w = offCanvas.width;
        const h = offCanvas.height;
        const bandH = h / NUM_BANDS;
        // Draw a staircase: C major scale across the width
        const scaleSteps = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
        const stepWidth  = w / scaleSteps.length;

        scaleSteps.forEach((note, i) => {
            if (note >= NUM_BANDS) return;
            const x = i * stepWidth;
            const y = h - (note + 0.5) * bandH;
            const color = colorForY(y, h);

            offCtx.save();
            offCtx.fillStyle = color;
            offCtx.shadowColor = color;
            offCtx.shadowBlur = 10;
            offCtx.fillRect(x + 4, y - bandH * 0.7, stepWidth - 8, bandH * 1.4);
            offCtx.restore();
        });

        renderDisplay();
    }

    function presetChord() {
        const w = offCanvas.width;
        const h = offCanvas.height;
        const bandH = h / NUM_BANDS;
        // Draw horizontal bars for a C major chord: C(0), E(4), G(7), C(12), E(16), G(19)
        const notes = [0, 4, 7, 12, 16, 19, 24];
        const margin = w * 0.1;

        notes.forEach(note => {
            if (note >= NUM_BANDS) return;
            const y = h - (note + 0.5) * bandH;
            const color = colorForY(y, h);

            offCtx.save();
            offCtx.fillStyle = color;
            offCtx.shadowColor = color;
            offCtx.shadowBlur = 12;
            offCtx.fillRect(margin, y - bandH * 0.5, w - margin * 2, bandH);
            offCtx.restore();
        });

        renderDisplay();
    }

    function presetSweep() {
        const w = offCanvas.width;
        const h = offCanvas.height;

        offCtx.save();
        offCtx.lineWidth = 10;
        offCtx.lineCap = 'round';

        // Draw a diagonal sweep from low-left to high-right
        const steps = 200;
        for (let i = 0; i < steps - 1; i++) {
            const t1 = i / steps;
            const t2 = (i + 1) / steps;
            const x1 = t1 * w;
            const x2 = t2 * w;
            const y1 = h - t1 * h * 0.85 - h * 0.075;
            const y2 = h - t2 * h * 0.85 - h * 0.075;

            offCtx.strokeStyle = colorForY((y1+y2)/2, h);
            offCtx.shadowColor = offCtx.strokeStyle;
            offCtx.shadowBlur = 8;

            offCtx.beginPath();
            offCtx.moveTo(x1, y1);
            offCtx.lineTo(x2, y2);
            offCtx.stroke();
        }
        offCtx.restore();

        renderDisplay();
    }

    // ── UI Events ─────────────────────────────

    // Tool switching
    document.querySelectorAll('.tool-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            currentTool = btn.dataset.tool;
            document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            canvas.style.cursor = currentTool === 'eraser' ? 'cell' : 'crosshair';
        });
    });

    // Waveform switching
    document.querySelectorAll('.wave-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.wave-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            setWaveType(btn.dataset.wave);
        });
    });

    // Play / Stop
    btnPlay.addEventListener('click', () => {
        if (isPlaying) {
            stopPlayback();
        } else {
            startPlayback();
        }
    });

    // Loop
    btnLoop.addEventListener('click', () => {
        isLooping = !isLooping;
        btnLoop.classList.toggle('active', isLooping);
    });

    // Clear
    btnClear.addEventListener('click', () => {
        if (isPlaying) stopPlayback();
        offCtx.clearRect(0, 0, offCanvas.width, offCanvas.height);
        renderDisplay();
    });

    // Speed slider
    speedSlider.addEventListener('input', () => {
        playbackSpeed = parseInt(speedSlider.value);
        speedValue.textContent = playbackSpeed;
    });

    // Volume slider
    volumeSlider.addEventListener('input', () => {
        masterVolume = parseInt(volumeSlider.value) / 100;
        if (masterGain) {
            masterGain.gain.setTargetAtTime(masterVolume, audioCtx.currentTime, 0.02);
        }
    });

    // Brush size
    brushSlider.addEventListener('input', () => {
        brushSize = parseInt(brushSlider.value);
        brushSizeVal.textContent = brushSize;
    });

    // Presets
    document.getElementById('presetScale').addEventListener('click', presetScale);
    document.getElementById('presetChord').addEventListener('click', presetChord);
    document.getElementById('presetSweep').addEventListener('click', presetSweep);

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT') return;
        switch (e.key.toLowerCase()) {
            case ' ':
                e.preventDefault();
                if (isPlaying) stopPlayback(); else startPlayback();
                break;
            case 'p': document.getElementById('toolPen').click(); break;
            case 'l': document.getElementById('toolLine').click(); break;
            case 'r': document.getElementById('toolRect').click(); break;
            case 'c': document.getElementById('toolCircle').click(); break;
            case 'e': document.getElementById('toolEraser').click(); break;
            case 'delete':
            case 'backspace':
                btnClear.click();
                break;
        }
    });

    // ── Init ──────────────────────────────────
    buildFreqLabels();
    resizeCanvas();

})();
