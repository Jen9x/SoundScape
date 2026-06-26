/* ============================================
   SoundScape — Audio Visualizer Engine
   ============================================ */

(() => {
    'use strict';

    // ── DOM Elements ──────────────────────────
    const startScreen = document.getElementById('startScreen');
    const startBtn = document.getElementById('startBtn');
    const mainApp = document.getElementById('mainApp');
    const canvas = document.getElementById('visualizerCanvas');
    const ctx = canvas.getContext('2d');
    const dbFill = document.getElementById('dbFill');
    const dbLabel = document.getElementById('dbLabel');
    const gainSlider = document.getElementById('gainSlider');
    const vizSwitcher = document.getElementById('vizSwitcher');

    // ── Audio State ───────────────────────────
    let audioCtx, analyser, gainNode, source;
    let dataArray, bufferLength;
    let freqArray, freqBufferLength;

    // ── Visualization State ───────────────────
    let currentMode = 'wave';
    let animFrameId = null;
    let gainMultiplier = 3;
    let time = 0;

    // ── Color Themes ──────────────────────────
    const themes = {
        purple: {
            gradient: ['#a855f7', '#6366f1', '#06b6d4'],
            glow: 'rgba(168, 85, 247, 0.5)',
            bg: 'rgba(168, 85, 247, 0.02)',
        },
        ocean: {
            gradient: ['#06b6d4', '#3b82f6', '#8b5cf6'],
            glow: 'rgba(6, 182, 212, 0.5)',
            bg: 'rgba(6, 182, 212, 0.02)',
        },
        fire: {
            gradient: ['#f97316', '#ef4444', '#fbbf24'],
            glow: 'rgba(249, 115, 22, 0.5)',
            bg: 'rgba(249, 115, 22, 0.02)',
        },
        emerald: {
            gradient: ['#10b981', '#06b6d4', '#a3e635'],
            glow: 'rgba(16, 185, 129, 0.5)',
            bg: 'rgba(16, 185, 129, 0.02)',
        },
    };
    let currentTheme = themes.purple;

    // ── History buffer for terrain mode ───────
    const terrainHistory = [];
    const TERRAIN_ROWS = 60;

    // ── Canvas Resize ─────────────────────────
    function resizeCanvas() {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.parentElement.getBoundingClientRect();
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
        ctx.scale(dpr, dpr);
        canvas.style.width = rect.width + 'px';
        canvas.style.height = rect.height + 'px';
    }

    window.addEventListener('resize', resizeCanvas);

    // ── Audio Initialization ──────────────────
    async function initAudio() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });

            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 2048;
            analyser.smoothingTimeConstant = 0.82;

            gainNode = audioCtx.createGain();
            gainNode.gain.value = 1;

            source = audioCtx.createMediaStreamSource(stream);
            source.connect(gainNode);
            gainNode.connect(analyser);

            bufferLength = analyser.frequencyBinCount;
            dataArray = new Uint8Array(bufferLength);
            freqBufferLength = analyser.frequencyBinCount;
            freqArray = new Uint8Array(freqBufferLength);

            // Transition UI
            startScreen.classList.add('hidden');
            mainApp.classList.remove('hidden');
            resizeCanvas();

            // Start animation
            animate();
        } catch (err) {
            console.error('Microphone access denied:', err);
            startBtn.querySelector('.btn-text').textContent = 'Access Denied — Retry';
            startBtn.style.background = 'linear-gradient(135deg, #ef4444, #dc2626)';
        }
    }

    // ── Main Animation Loop ───────────────────
    function animate() {
        animFrameId = requestAnimationFrame(animate);
        time += 0.008;

        const w = canvas.width / (window.devicePixelRatio || 1);
        const h = canvas.height / (window.devicePixelRatio || 1);

        // Clear with subtle trail
        ctx.fillStyle = `rgba(10, 10, 18, 0.25)`;
        ctx.fillRect(0, 0, w, h);

        // Get audio data
        analyser.getByteTimeDomainData(dataArray);
        analyser.getByteFrequencyData(freqArray);

        // Update dB meter
        updateMeter();

        // Draw current visualization
        switch (currentMode) {
            case 'wave':
                drawWaveform(w, h);
                break;
            case 'bars':
                drawBars(w, h);
                break;
            case 'circular':
                drawCircular(w, h);
                break;
            case 'terrain':
                drawTerrain(w, h);
                break;
        }
    }

    // ── dB Meter ──────────────────────────────
    function updateMeter() {
        let sum = 0;
        for (let i = 0; i < freqBufferLength; i++) {
            sum += freqArray[i];
        }
        const avg = sum / freqBufferLength;
        const pct = Math.min((avg / 255) * gainMultiplier * 100, 100);
        const db = avg > 0 ? (20 * Math.log10(avg / 255)).toFixed(1) : '-∞';

        dbFill.style.width = pct + '%';
        dbLabel.textContent = db + ' dB';
    }

    // ── Visualization: Waveform ───────────────
    function drawWaveform(w, h) {
        const centerY = h / 2;
        const sliceWidth = w / bufferLength;

        // Draw multiple layered waves for depth
        for (let layer = 2; layer >= 0; layer--) {
            const alpha = 0.2 + (2 - layer) * 0.35;
            const lineWidth = 1 + (2 - layer) * 1.2;
            const offset = layer * 3;
            const colors = currentTheme.gradient;

            const gradient = ctx.createLinearGradient(0, 0, w, 0);
            gradient.addColorStop(0, colors[0]);
            gradient.addColorStop(0.5, colors[1]);
            gradient.addColorStop(1, colors[2]);

            ctx.beginPath();
            ctx.lineWidth = lineWidth;
            ctx.strokeStyle = gradient;
            ctx.globalAlpha = alpha;

            // Glow effect for front wave
            if (layer === 0) {
                ctx.shadowColor = currentTheme.glow;
                ctx.shadowBlur = 20;
                ctx.globalAlpha = 1;
            }

            let x = 0;
            for (let i = 0; i < bufferLength; i++) {
                const v = (dataArray[i] / 128.0 - 1) * gainMultiplier;
                const y = centerY + v * (h * 0.35) + Math.sin(time * 2 + i * 0.01) * offset;

                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
                x += sliceWidth;
            }

            ctx.stroke();
            ctx.shadowBlur = 0;
            ctx.globalAlpha = 1;
        }

        // Subtle fill under main wave
        ctx.beginPath();
        const fillGradient = ctx.createLinearGradient(0, centerY - h * 0.35, 0, centerY + h * 0.35);
        fillGradient.addColorStop(0, 'transparent');
        fillGradient.addColorStop(0.5, currentTheme.bg);
        fillGradient.addColorStop(1, 'transparent');

        let x = 0;
        for (let i = 0; i < bufferLength; i++) {
            const v = (dataArray[i] / 128.0 - 1) * gainMultiplier;
            const y = centerY + v * (h * 0.35);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
            x += sliceWidth;
        }
        ctx.lineTo(w, centerY);
        ctx.lineTo(0, centerY);
        ctx.closePath();
        ctx.fillStyle = fillGradient;
        ctx.globalAlpha = 0.3;
        ctx.fill();
        ctx.globalAlpha = 1;
    }

    // ── Visualization: Frequency Bars ─────────
    function drawBars(w, h) {
        const barCount = 80;
        const gap = 3;
        const barWidth = (w - gap * barCount) / barCount;
        const colors = currentTheme.gradient;

        for (let i = 0; i < barCount; i++) {
            const freqIndex = Math.floor((i / barCount) * freqBufferLength * 0.7);
            const value = freqArray[freqIndex] / 255;
            const boosted = Math.pow(value, 0.8) * gainMultiplier * 0.6;
            const barHeight = Math.max(2, boosted * h * 0.85);

            const x = i * (barWidth + gap) + gap / 2;
            const y = h - barHeight;

            // Create per-bar gradient
            const grad = ctx.createLinearGradient(x, h, x, y);
            const t = i / barCount;
            const color = lerpColor(colors[0], colors[1], t);
            const colorTop = lerpColor(colors[1], colors[2], t);
            grad.addColorStop(0, color);
            grad.addColorStop(1, colorTop);

            // Glow
            ctx.shadowColor = currentTheme.glow;
            ctx.shadowBlur = boosted > 0.3 ? 12 : 0;

            // Draw rounded bar
            ctx.beginPath();
            const radius = Math.min(barWidth / 2, 6);
            ctx.moveTo(x, h);
            ctx.lineTo(x, y + radius);
            ctx.arcTo(x, y, x + radius, y, radius);
            ctx.arcTo(x + barWidth, y, x + barWidth, y + radius, radius);
            ctx.lineTo(x + barWidth, h);
            ctx.closePath();
            ctx.fillStyle = grad;
            ctx.fill();

            // Mirror reflection (subtle)
            ctx.globalAlpha = 0.08;
            ctx.fillStyle = grad;
            ctx.fillRect(x, h, barWidth, barHeight * 0.3);
            ctx.globalAlpha = 1;
        }

        ctx.shadowBlur = 0;
    }

    // ── Visualization: Circular ───────────────
    function drawCircular(w, h) {
        const cx = w / 2;
        const cy = h / 2;
        const baseRadius = Math.min(w, h) * 0.2;
        const colors = currentTheme.gradient;
        const bars = 180;

        // Rotating background ring
        ctx.beginPath();
        ctx.arc(cx, cy, baseRadius - 5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.03)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Inner glow circle
        const innerGlow = ctx.createRadialGradient(cx, cy, 0, cx, cy, baseRadius * 0.8);
        innerGlow.addColorStop(0, currentTheme.glow);
        innerGlow.addColorStop(1, 'transparent');
        ctx.beginPath();
        ctx.arc(cx, cy, baseRadius * 0.8, 0, Math.PI * 2);
        ctx.fillStyle = innerGlow;
        ctx.globalAlpha = 0.1;
        ctx.fill();
        ctx.globalAlpha = 1;

        // Draw frequency spokes
        for (let i = 0; i < bars; i++) {
            const freqIndex = Math.floor((i / bars) * freqBufferLength * 0.6);
            const value = freqArray[freqIndex] / 255;
            const boosted = Math.pow(value, 0.7) * gainMultiplier * 0.5;

            const angle = (i / bars) * Math.PI * 2 - Math.PI / 2 + time * 0.3;
            const len = boosted * baseRadius * 1.8;

            const x1 = cx + Math.cos(angle) * baseRadius;
            const y1 = cy + Math.sin(angle) * baseRadius;
            const x2 = cx + Math.cos(angle) * (baseRadius + len);
            const y2 = cy + Math.sin(angle) * (baseRadius + len);

            const t = i / bars;
            const color = lerpColor(colors[0], colors[2], t);

            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.globalAlpha = 0.4 + boosted * 0.6;

            if (boosted > 0.15) {
                ctx.shadowColor = currentTheme.glow;
                ctx.shadowBlur = 8;
            }

            ctx.stroke();
            ctx.shadowBlur = 0;
            ctx.globalAlpha = 1;
        }

        // Inner waveform ring
        ctx.beginPath();
        for (let i = 0; i < bufferLength; i++) {
            const v = (dataArray[i] / 128.0 - 1) * gainMultiplier;
            const angle = (i / bufferLength) * Math.PI * 2 - Math.PI / 2 + time * 0.3;
            const r = baseRadius * 0.6 + v * baseRadius * 0.3;
            const x = cx + Math.cos(angle) * r;
            const y = cy + Math.sin(angle) * r;

            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = colors[0];
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.6;
        ctx.stroke();
        ctx.globalAlpha = 1;

        // Center dot
        ctx.beginPath();
        ctx.arc(cx, cy, 4, 0, Math.PI * 2);
        ctx.fillStyle = colors[0];
        ctx.shadowColor = currentTheme.glow;
        ctx.shadowBlur = 20;
        ctx.fill();
        ctx.shadowBlur = 0;
    }

    // ── Visualization: Terrain / Waterfall ────
    function drawTerrain(w, h) {
        // Downsample frequency data
        const slices = 128;
        const row = new Float32Array(slices);
        for (let i = 0; i < slices; i++) {
            const idx = Math.floor((i / slices) * freqBufferLength * 0.65);
            row[i] = (freqArray[idx] / 255) * gainMultiplier * 0.5;
        }

        // Push to history
        terrainHistory.unshift(row);
        if (terrainHistory.length > TERRAIN_ROWS) terrainHistory.pop();

        const colors = currentTheme.gradient;
        const rowHeight = h / TERRAIN_ROWS;

        // Draw rows back to front
        for (let r = terrainHistory.length - 1; r >= 0; r--) {
            const rowData = terrainHistory[r];
            const yBase = h - (terrainHistory.length - 1 - r) * rowHeight;
            const age = r / TERRAIN_ROWS;

            ctx.beginPath();
            const xStep = w / (slices - 1);

            for (let i = 0; i < slices; i++) {
                const x = i * xStep;
                const elevation = rowData[i] * h * 0.25;
                const y = yBase - elevation;

                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }

            // Close path for fill
            ctx.lineTo(w, yBase);
            ctx.lineTo(0, yBase);
            ctx.closePath();

            // Fill with gradient
            const fillGrad = ctx.createLinearGradient(0, yBase - h * 0.25, 0, yBase);
            const c = lerpColor(colors[0], colors[2], age);
            fillGrad.addColorStop(0, c);
            fillGrad.addColorStop(1, 'rgba(10,10,18,0.9)');

            ctx.fillStyle = fillGrad;
            ctx.globalAlpha = 0.15 + (1 - age) * 0.55;
            ctx.fill();

            // Stroke the line
            ctx.strokeStyle = lerpColor(colors[0], colors[1], age);
            ctx.lineWidth = r === 0 ? 2.5 : 1;
            ctx.globalAlpha = 0.3 + (1 - age) * 0.7;

            if (r === 0) {
                ctx.shadowColor = currentTheme.glow;
                ctx.shadowBlur = 10;
            }

            // Redraw path for stroke (without the close)
            ctx.beginPath();
            for (let i = 0; i < slices; i++) {
                const x = i * xStep;
                const elevation = rowData[i] * h * 0.25;
                const y = yBase - elevation;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.shadowBlur = 0;
            ctx.globalAlpha = 1;
        }
    }

    // ── Utility: Lerp between two hex colors ──
    function lerpColor(a, b, t) {
        const ah = parseInt(a.replace('#', ''), 16);
        const bh = parseInt(b.replace('#', ''), 16);

        const ar = (ah >> 16) & 0xff, ag = (ah >> 8) & 0xff, ab = ah & 0xff;
        const br = (bh >> 16) & 0xff, bg = (bh >> 8) & 0xff, bb = bh & 0xff;

        const rr = Math.round(ar + (br - ar) * t);
        const rg = Math.round(ag + (bg - ag) * t);
        const rb = Math.round(ab + (bb - ab) * t);

        return `rgb(${rr}, ${rg}, ${rb})`;
    }

    // ── Event: Start Button ───────────────────
    startBtn.addEventListener('click', initAudio);

    // ── Event: Viz Mode Switching ─────────────
    vizSwitcher.addEventListener('click', (e) => {
        const btn = e.target.closest('.viz-btn');
        if (!btn) return;

        currentMode = btn.dataset.mode;
        document.querySelectorAll('.viz-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        // Reset terrain history on mode switch
        terrainHistory.length = 0;

        // Clear canvas for clean transition
        const w = canvas.width / (window.devicePixelRatio || 1);
        const h = canvas.height / (window.devicePixelRatio || 1);
        ctx.clearRect(0, 0, w, h);
    });

    // ── Event: Color Theme Switching ──────────
    document.querySelectorAll('.color-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const theme = btn.dataset.theme;
            currentTheme = themes[theme];

            // Update CSS theme
            document.documentElement.setAttribute('data-theme', theme);

            // Update active state
            document.querySelectorAll('.color-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        });
    });

    // ── Event: Gain Slider ────────────────────
    gainSlider.addEventListener('input', (e) => {
        gainMultiplier = parseFloat(e.target.value);
    });

})();
