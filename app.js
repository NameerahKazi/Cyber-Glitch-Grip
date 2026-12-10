/**
 * app.js — GlitchGrip p5.js renderer, visual effects, calibration & game loop
 */

(function () {
  const HIGHSCORE_KEY = 'glitchgrip_highscore';
  const GAME_DURATION_SEC = 60;
  const COMBO_WINDOW_MS = 3200;

  const PALETTES = [
    { name: 'CYBER_CYAN', primary: '#00f3ff', secondary: '#b600ff' },
    { name: 'ACID_MATRIX', primary: '#00ff9d', secondary: '#00d9ff' },
    { name: 'SOLAR_CRIMSON', primary: '#ff2a6d', secondary: '#ffae00' },
    { name: 'HYPER_VIOLET', primary: '#e879f9', secondary: '#38bdf8' }
  ];

  const CODE_BYTES = [
    '0x1F', '01', '10', 'SYS', '>>', '//', '{ }', 'FF', '0xA9', 'ACK', 'SYNC', 'NULL'
  ];

  const CALIBRATION_STEPS = [
    {
      gesture: 'OPEN_PALM',
      icon: '🖐️',
      title: 'OPEN PALM',
      instruction: 'Hold one or both hands open in front of your webcam with fingers spread.'
    },
    {
      gesture: 'PINCH',
      icon: '🤏',
      title: 'PINCH',
      instruction: 'Touch your thumb tip and index fingertip together to emit code bytes.'
    },
    {
      gesture: 'FIST',
      icon: '✊',
      title: 'FIST',
      instruction: 'Close all fingertips into your palm to charge a lightning burst.'
    },
    {
      gesture: 'HEART',
      icon: '🫶',
      title: 'TWO-HANDED HEART',
      instruction: 'Touch both thumbs at the bottom and both index fingertips at the top.'
    }
  ];

  // App State
  let gameState = 'TUTORIAL'; // TUTORIAL | CALIBRATION | PLAYING | GAMEOVER
  let paletteIndex = 0;
  let showCamBg = false;

  // Game Metrics
  let score = 0;
  let highScore = parseInt(localStorage.getItem(HIGHSCORE_KEY) || '0', 10);
  let combo = 1;
  let maxCombo = 1;
  let lastComboTime = 0;
  let level = 1;
  let timeRemaining = GAME_DURATION_SEC;
  let lastFrameMs = 0;

  // Calibration State
  let calibStepIdx = 0;
  let calibHoldProgress = 0;

  // Hand Tracking State
  let handTracker = null;
  let isCameraBusy = false;
  let latestHands = [];
  let handSlotMap = []; // maps index in latestHands -> 0 (Left/P1) or 1 (Right/P2)
  let handGestures = ['NONE', 'NONE']; // [Left/P1, Right/P2]
  let isHeartActive = false;
  let lastGestureTrigger = {
    PINCH_0: 0,
    PINCH_1: 0,
    FIST_0: 0,
    FIST_1: 0,
    HEART: 0,
    STRING: 0
  };

  // Visual Effects Pools
  let particles = [];
  let lightningBolts = [];
  let shockwaves = [];
  let screenShake = 0;
  let bannerTimeout = null;

  // DOM Elements
  const videoEl = document.getElementById('webcam');
  const hudLayer = document.getElementById('hud-layer');
  const tutorialOverlay = document.getElementById('tutorial-overlay');
  const calibrationOverlay = document.getElementById('calibration-overlay');
  const gameoverOverlay = document.getElementById('gameover-overlay');
  const cameraErrorOverlay = document.getElementById('camera-error-overlay');

  const trackingDot = document.getElementById('tracking-dot');
  const trackingStatus = document.getElementById('tracking-status');
  const hudScore = document.getElementById('hud-score');
  const hudCombo = document.getElementById('hud-combo');
  const comboBarFill = document.getElementById('combo-bar-fill');
  const hudLevel = document.getElementById('hud-level');
  const hudTimer = document.getElementById('hud-timer');
  const hudHighscore = document.getElementById('hud-highscore');
  const hand0Badge = document.getElementById('hand-0-gesture');
  const hand1Badge = document.getElementById('hand-1-gesture');
  const paletteBadge = document.getElementById('palette-name');

  const eventBanner = document.getElementById('event-banner');
  const eventBannerText = document.getElementById('event-banner-text');

  // Calibration DOM
  const calibStepCounter = document.getElementById('calib-step-counter');
  const calibIcon = document.getElementById('calib-icon');
  const calibTitle = document.getElementById('calib-title');
  const calibInstruction = document.getElementById('calib-instruction');
  const calibDetectStatus = document.getElementById('calib-detect-status');
  const calibPercent = document.getElementById('calib-percent');
  const calibProgressFill = document.getElementById('calib-progress-fill');
  const calibDots = document.querySelectorAll('#calib-dots .step-dot');

  // Game Over DOM
  const goScore = document.getElementById('go-score');
  const goHighscore = document.getElementById('go-highscore');
  const goCombo = document.getElementById('go-combo');
  const goLevel = document.getElementById('go-level');
  const newHighscoreBadge = document.getElementById('new-highscore-badge');

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function applyPalette(idx) {
    paletteIndex = idx % PALETTES.length;
    const pal = PALETTES[paletteIndex];
    const root = document.documentElement;
    root.style.setProperty('--primary', pal.primary);
    root.style.setProperty('--secondary', pal.secondary);
    root.style.setProperty('--primary-glow', hexToRgba(pal.primary, 0.45));
    root.style.setProperty('--secondary-glow', hexToRgba(pal.secondary, 0.45));
    root.style.setProperty('--panel-border', hexToRgba(pal.primary, 0.28));
    paletteBadge.textContent = pal.name;
  }

  function showBanner(text, duration = 1400) {
    eventBannerText.textContent = text;
    eventBanner.classList.remove('hidden');
    if (bannerTimeout) clearTimeout(bannerTimeout);
    bannerTimeout = setTimeout(() => {
      eventBanner.classList.add('hidden');
    }, duration);
  }

  const btnCamBg = document.getElementById('btn-cam-bg');

  function updateCamButtonUI(isOn) {
    if (btnCamBg) {
      btnCamBg.textContent = isOn ? 'CAM: ON' : 'CAM: OFF';
    }
  }

  function updateHUD() {
    hudScore.textContent = String(score).padStart(5, '0');
    hudCombo.textContent = `x${combo}`;
    hudLevel.textContent = String(level).padStart(2, '0');
    hudTimer.textContent = `${Math.ceil(timeRemaining)}s`;
    hudHighscore.textContent = String(highScore).padStart(5, '0');

    hand0Badge.textContent = isHeartActive ? 'HEART_LINK' : (handGestures[0] || 'NONE');
    hand1Badge.textContent = isHeartActive ? 'HEART_LINK' : (handGestures[1] || 'NONE');
  }

  function addScore(basePoints, label) {
    const now = performance.now();
    if (now - lastComboTime <= COMBO_WINDOW_MS) {
      combo = Math.min(10, combo + 1);
    } else {
      combo = 1;
    }
    lastComboTime = now;
    if (combo > maxCombo) maxCombo = combo;

    const gained = basePoints * combo;
    score += gained;

    const newLevel = Math.floor(score / 600) + 1;
    if (newLevel > level) {
      level = newLevel;
      window.cyberAudio.playGestureSFX('LEVEL_UP');
      showBanner(`LEVEL UP // ${String(level).padStart(2, '0')}`, 1600);
      screenShake = Math.max(screenShake, 8);
    } else if (label) {
      // Subtle feedback for special combos
      if (label === 'HEART') {
        showBanner(`HEART OVERDRIVE +${gained}`, 1200);
      }
    }

    updateHUD();
  }

  // ==========================================
  // Visual Effect Spawners
  // ==========================================
  function spawnCodeBytes(x, y, colHex) {
    for (let i = 0; i < 14; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.4 + Math.random() * 3.8;
      particles.push({
        kind: 'BYTE',
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.2,
        text: CODE_BYTES[Math.floor(Math.random() * CODE_BYTES.length)],
        color: colHex,
        alpha: 255,
        size: 11 + Math.random() * 6,
        decay: 4.5 + Math.random() * 3
      });
    }
  }

  function spawnLightningBurst(x, y, colHex, secondaryHex) {
    screenShake = Math.max(screenShake, 10);
    shockwaves.push({
      x,
      y,
      radius: 12,
      maxRadius: 210,
      color: colHex,
      alpha: 255
    });

    // Jagged lightning bolts radiating out
    for (let b = 0; b < 8; b++) {
      const baseAngle = (Math.PI * 2 * b) / 8 + (Math.random() - 0.5) * 0.4;
      const points = [{ x, y }];
      let cx = x;
      let cy = y;
      const segments = 6;
      for (let s = 1; s <= segments; s++) {
        const stepLen = 22 + Math.random() * 24;
        const jitterAngle = baseAngle + (Math.random() - 0.5) * 0.75;
        cx += Math.cos(jitterAngle) * stepLen;
        cy += Math.sin(jitterAngle) * stepLen;
        points.push({ x: cx, y: cy });
      }
      lightningBolts.push({
        points,
        color: b % 2 === 0 ? colHex : secondaryHex,
        alpha: 255,
        weight: 2.5 + Math.random() * 1.5
      });
    }

    // Sparks
    for (let i = 0; i < 24; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 7;
      particles.push({
        kind: 'SPARK',
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color: i % 2 === 0 ? colHex : secondaryHex,
        alpha: 255,
        size: 3 + Math.random() * 4,
        decay: 7 + Math.random() * 4
      });
    }
  }

  function spawnHeartCelebration(cx, cy, primaryHex, secondaryHex) {
    screenShake = Math.max(screenShake, 7);
    shockwaves.push({
      x: cx,
      y: cy,
      radius: 20,
      maxRadius: 320,
      color: secondaryHex,
      alpha: 255
    });

    // Parametric heart particle wave
    const count = 56;
    for (let i = 0; i < count; i++) {
      const t = (Math.PI * 2 * i) / count;
      const hx = 16 * Math.pow(Math.sin(t), 3);
      const hy = -(
        13 * Math.cos(t) -
        5 * Math.cos(2 * t) -
        2 * Math.cos(3 * t) -
        Math.cos(4 * t)
      );
      particles.push({
        kind: 'SPARK',
        x: cx + hx * 2.5,
        y: cy + hy * 2.5,
        vx: hx * 0.32,
        vy: hy * 0.32,
        color: i % 2 === 0 ? secondaryHex : primaryHex,
        alpha: 255,
        size: 5 + Math.random() * 4,
        decay: 3.6 + Math.random() * 2
      });
    }
  }

  // ==========================================
  // MediaPipe Results Handler
  // ==========================================
  function onHandResults(results) {
    const landmarksList = results.multiHandLandmarks || [];
    const handednessList = results.multiHandedness || [];
    latestHands = landmarksList;

    if (landmarksList.length > 0) {
      trackingDot.classList.add('active');
      trackingStatus.textContent = `NEURAL LINK: ${landmarksList.length} HAND${landmarksList.length > 1 ? 'S' : ''} LOCKED`;
    } else {
      trackingDot.classList.remove('active');
      trackingStatus.textContent =
        handTracker && handTracker.isRunning
          ? 'NEURAL LINK: SCANNING...'
          : 'NEURAL LINK: STANDBY';
    }

    handGestures = ['NONE', 'NONE'];
    handSlotMap = [];
    const usedSlots = new Set();

    for (let i = 0; i < Math.min(2, landmarksList.length); i++) {
      const gesture = window.GlitchGestures.classifySingleHand(landmarksList[i]);
      const mpLabel =
        handednessList[i] && handednessList[i].label
          ? handednessList[i].label
          : null;

      // In mirrored selfie view on unflipped video, MediaPipe 'Right' = user's Left hand (P1, slot 0)
      // and MediaPipe 'Left' = user's Right hand (P2, slot 1).
      let slot = i;
      if (mpLabel === 'Right') slot = 0;
      else if (mpLabel === 'Left') slot = 1;

      if (usedSlots.has(slot)) {
        slot = slot === 0 ? 1 : 0;
      }
      usedSlots.add(slot);
      handSlotMap[i] = slot;
      handGestures[slot] = gesture;
    }

    isHeartActive = window.GlitchGestures.detectTwoHandHeart(landmarksList);

    // Update Web Audio reactive drone
    const twoHandsOpen =
      landmarksList.length === 2 &&
      handGestures[0] === 'OPEN_PALM' &&
      handGestures[1] === 'OPEN_PALM';

    if (isHeartActive) {
      window.cyberAudio.setDroneState('HEART');
    } else if (handGestures.includes('FIST')) {
      window.cyberAudio.setDroneState('FIST');
    } else if (handGestures.includes('PINCH')) {
      window.cyberAudio.setDroneState('PINCH');
    } else if (handGestures.includes('OPEN_PALM')) {
      window.cyberAudio.setDroneState('OPEN_PALM', twoHandsOpen);
    } else {
      window.cyberAudio.setDroneState('NONE');
    }

    updateHUD();

    // Trigger gesture effects in CALIBRATION or PLAYING
    if (gameState === 'PLAYING' || gameState === 'CALIBRATION') {
      processGestureTriggers(landmarksList, twoHandsOpen);
    }
  }

  function processGestureTriggers(landmarksList, twoHandsOpen) {
    const now = performance.now();
    const pal = PALETTES[paletteIndex];
    const w = window.innerWidth;
    const h = window.innerHeight;

    // 1. Two-Handed Heart
    if (isHeartActive && now - lastGestureTrigger.HEART > 1200) {
      lastGestureTrigger.HEART = now;
      const p1 = window.GlitchGestures.getPalmCenter(landmarksList[0]);
      const p2 = window.GlitchGestures.getPalmCenter(landmarksList[1]);
      const cx = (1 - (p1.x + p2.x) * 0.5) * w;
      const cy = ((p1.y + p2.y) * 0.5) * h;
      spawnHeartCelebration(cx, cy, pal.primary, pal.secondary);
      window.cyberAudio.playGestureSFX('HEART');
      if (gameState === 'PLAYING') addScore(250, 'HEART');
    }

    // 2. Per-hand Pinch & Fist
    for (let i = 0; i < Math.min(2, landmarksList.length); i++) {
      const lm = landmarksList[i];
      const slot = handSlotMap[i] !== undefined ? handSlotMap[i] : i;
      const g = handGestures[slot];
      const handColor = slot === 0 ? pal.primary : pal.secondary;

      if (g === 'PINCH' && now - lastGestureTrigger[`PINCH_${slot}`] > 650) {
        lastGestureTrigger[`PINCH_${slot}`] = now;
        const px = (1 - (lm[4].x + lm[8].x) * 0.5) * w;
        const py = ((lm[4].y + lm[8].y) * 0.5) * h;

        applyPalette(paletteIndex + 1);
        spawnCodeBytes(px, py, PALETTES[paletteIndex].primary);
        window.cyberAudio.playGestureSFX('PINCH');
        if (gameState === 'PLAYING') addScore(100, 'PINCH');
      } else if (g === 'FIST' && now - lastGestureTrigger[`FIST_${slot}`] > 650) {
        lastGestureTrigger[`FIST_${slot}`] = now;
        const palm = window.GlitchGestures.getPalmCenter(lm);
        const fx = (1 - palm.x) * w;
        const fy = palm.y * h;

        spawnLightningBurst(fx, fy, handColor, pal.secondary);
        window.cyberAudio.playGestureSFX('FIST');
        if (gameState === 'PLAYING') addScore(120, 'FIST');
      }
    }

    // 3. Two Open Palms Energy String trickle score
    if (twoHandsOpen && !isHeartActive && now - lastGestureTrigger.STRING > 550) {
      lastGestureTrigger.STRING = now;
      if (gameState === 'PLAYING') addScore(45);
    }
  }

  // ==========================================
  // Flow & State Transitions
  // ==========================================
  function handleCameraDisconnect(message) {
    latestHands = [];
    handSlotMap = [];
    handGestures = ['NONE', 'NONE'];
    isHeartActive = false;
    showCamBg = false;
    updateCamButtonUI(false);
    trackingDot.classList.remove('active');
    trackingStatus.textContent = message || 'CAM DISCONNECTED';
    updateHUD();
  }

  async function startCamera() {
    if (isCameraBusy) return false;
    if (handTracker && handTracker.isRunning) {
      updateCamButtonUI(true);
      return true;
    }

    isCameraBusy = true;
    trackingStatus.textContent = 'NEURAL LINK: INITIALIZING CAM...';

    try {
      if (!handTracker) {
        handTracker = new window.GlitchGestures.HandTracker(
          videoEl,
          onHandResults,
          handleCameraDisconnect
        );
      }
      await handTracker.start();
      showCamBg = true;
      updateCamButtonUI(true);
      trackingStatus.textContent = 'NEURAL LINK: SCANNING...';
      return true;
    } catch (err) {
      showCamBg = false;
      updateCamButtonUI(false);
      trackingDot.classList.remove('active');
      const errMsg =
        (err && err.message) ||
        'Unable to access webcam. Please check browser permissions and retry.';
      trackingStatus.textContent = `CAM ERROR: ${errMsg}`;
      throw err;
    } finally {
      isCameraBusy = false;
    }
  }

  function stopCamera() {
    if (handTracker) {
      handTracker.stop();
    }
    latestHands = [];
    handSlotMap = [];
    handGestures = ['NONE', 'NONE'];
    isHeartActive = false;
    showCamBg = false;
    updateCamButtonUI(false);
    trackingDot.classList.remove('active');
    trackingStatus.textContent = 'NEURAL LINK: STANDBY';
    window.cyberAudio.setDroneState('NONE');
    updateHUD();
  }

  async function ensureCameraAndStart(nextState) {
    window.cyberAudio.init();
    try {
      await startCamera();
      cameraErrorOverlay.classList.add('hidden');
      tutorialOverlay.classList.add('hidden');
      hudLayer.classList.remove('hidden');

      if (nextState === 'CALIBRATION') {
        startCalibration();
      } else {
        startGame();
      }
    } catch (err) {
      document.getElementById('camera-error-msg').textContent =
        err.message || 'Unable to access webcam. Please check browser permissions and retry.';
      tutorialOverlay.classList.add('hidden');
      cameraErrorOverlay.classList.remove('hidden');
    }
  }

  function startCalibration() {
    gameState = 'CALIBRATION';
    calibStepIdx = 0;
    calibHoldProgress = 0;
    gameoverOverlay.classList.add('hidden');
    calibrationOverlay.classList.remove('hidden');
    renderCalibrationStep();
  }

  function renderCalibrationStep() {
    const step = CALIBRATION_STEPS[calibStepIdx];
    calibStepCounter.textContent = `STEP ${calibStepIdx + 1} OF ${CALIBRATION_STEPS.length}`;
    calibIcon.textContent = step.icon;
    calibTitle.textContent = step.title;
    calibInstruction.textContent = step.instruction;
    calibProgressFill.style.width = '0%';
    calibPercent.textContent = '0%';
    calibDetectStatus.textContent = 'WAITING FOR GESTURE...';

    calibDots.forEach((dot, idx) => {
      dot.classList.remove('active', 'done');
      if (idx < calibStepIdx) dot.classList.add('done');
      else if (idx === calibStepIdx) dot.classList.add('active');
    });
  }

  function advanceCalibrationStep() {
    calibStepIdx++;
    calibHoldProgress = 0;
    if (calibStepIdx >= CALIBRATION_STEPS.length) {
      calibrationOverlay.classList.add('hidden');
      startGame();
    } else {
      renderCalibrationStep();
    }
  }

  function startGame() {
    gameState = 'PLAYING';
    score = 0;
    combo = 1;
    maxCombo = 1;
    level = 1;
    timeRemaining = GAME_DURATION_SEC;
    lastComboTime = 0;
    lastFrameMs = performance.now();

    calibrationOverlay.classList.add('hidden');
    gameoverOverlay.classList.add('hidden');
    hudLayer.classList.remove('hidden');
    updateHUD();
    showBanner('SYSTEM ONLINE // GO!', 1300);
  }

  function endGame() {
    gameState = 'GAMEOVER';
    stopCamera();
    let isNewHigh = false;
    if (score > highScore) {
      highScore = score;
      localStorage.setItem(HIGHSCORE_KEY, String(highScore));
      isNewHigh = true;
    }

    goScore.textContent = score.toLocaleString();
    goHighscore.textContent = highScore.toLocaleString();
    goCombo.textContent = `x${maxCombo}`;
    goLevel.textContent = level;
    newHighscoreBadge.classList.toggle('hidden', !isNewHigh);

    gameoverOverlay.classList.remove('hidden');
    updateHUD();
  }

  // ==========================================
  // UI Event Listeners
  // ==========================================
  document.getElementById('btn-start-calibration').addEventListener('click', () => {
    ensureCameraAndStart('CALIBRATION');
  });

  document.getElementById('btn-quick-start').addEventListener('click', () => {
    ensureCameraAndStart('PLAYING');
  });

  document.getElementById('btn-skip-calib-step').addEventListener('click', () => {
    advanceCalibrationStep();
  });

  document.getElementById('btn-play-again').addEventListener('click', () => {
    ensureCameraAndStart('PLAYING');
  });

  document.getElementById('btn-recalibrate').addEventListener('click', () => {
    ensureCameraAndStart('CALIBRATION');
  });

  document.getElementById('btn-retry-camera').addEventListener('click', () => {
    ensureCameraAndStart('CALIBRATION');
  });

  document.getElementById('btn-end-run').addEventListener('click', () => {
    if (gameState === 'PLAYING') endGame();
  });

  document.getElementById('btn-audio').addEventListener('click', (e) => {
    window.cyberAudio.init();
    const muted = window.cyberAudio.toggleMute();
    e.currentTarget.innerHTML = muted
      ? '<span>🔇</span> AUDIO: OFF'
      : '<span>🔊</span> AUDIO: ON';
  });

  btnCamBg.addEventListener('click', async () => {
    if (isCameraBusy) return;
    window.cyberAudio.init();

    if (handTracker && handTracker.isRunning) {
      stopCamera();
    } else {
      try {
        await startCamera();
        cameraErrorOverlay.classList.add('hidden');
      } catch (err) {
        document.getElementById('camera-error-msg').textContent =
          err.message || 'Unable to access webcam. Please check browser permissions and retry.';
        cameraErrorOverlay.classList.remove('hidden');
      }
    }
  });

  window.addEventListener('beforeunload', () => {
    stopCamera();
  });

  // Initialize palette & high score on load
  applyPalette(0);
  hudHighscore.textContent = String(highScore).padStart(5, '0');

  // ==========================================
  // p5.js Sketch (60fps Render Loop)
  // ==========================================
  new p5((p) => {
    p.setup = () => {
      const cnv = p.createCanvas(window.innerWidth, window.innerHeight);
      cnv.parent('canvas-container');
      p.frameRate(60);
      p.textFont('Share Tech Mono');
    };

    p.windowResized = () => {
      p.resizeCanvas(window.innerWidth, window.innerHeight);
    };

    p.draw = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - (lastFrameMs || now)) / 1000);
      lastFrameMs = now;

      const pal = PALETTES[paletteIndex];

      // Background
      p.background(3, 4, 7);

      // Optional subtle mirrored webcam feed
      if (showCamBg && videoEl.readyState >= 2) {
        p.push();
        p.translate(p.width, 0);
        p.scale(-1, 1);
        p.tint(255, 48);
        p.drawingContext.drawImage(videoEl, 0, 0, p.width, p.height);
        p.pop();
      }

      // Screen Shake transform
      p.push();
      if (screenShake > 0.2) {
        p.translate(
          (Math.random() - 0.5) * screenShake,
          (Math.random() - 0.5) * screenShake
        );
        screenShake *= 0.86;
      } else {
        screenShake = 0;
      }

      // Subtle Cyber Grid Floor
      drawCyberGrid(p, pal.primary, now);

      // Calibration Logic
      if (gameState === 'CALIBRATION') {
        updateCalibration(dt);
      }

      // Gameplay Timer & Combo Bar
      if (gameState === 'PLAYING') {
        timeRemaining -= dt;
        if (timeRemaining <= 0) {
          timeRemaining = 0;
          endGame();
        } else {
          const comboElapsed = now - lastComboTime;
          const comboPct =
            combo > 1 || comboElapsed < COMBO_WINDOW_MS
              ? Math.max(0, 1 - comboElapsed / COMBO_WINDOW_MS) * 100
              : 0;
          comboBarFill.style.width = `${comboPct}%`;
          if (comboElapsed > COMBO_WINDOW_MS && combo > 1) {
            combo = 1;
          }
          updateHUD();
        }
      }

      // Draw Energy String between two Open Palms
      if (
        latestHands.length === 2 &&
        handGestures[0] === 'OPEN_PALM' &&
        handGestures[1] === 'OPEN_PALM' &&
        !isHeartActive
      ) {
        const c1 = window.GlitchGestures.getPalmCenter(latestHands[0]);
        const c2 = window.GlitchGestures.getPalmCenter(latestHands[1]);
        drawEnergyString(
          p,
          (1 - c1.x) * p.width,
          c1.y * p.height,
          (1 - c2.x) * p.width,
          c2.y * p.height,
          pal.primary,
          pal.secondary,
          now
        );
      }

      // Draw Hand Landmarks & Connections
      for (let i = 0; i < latestHands.length; i++) {
        const slot = handSlotMap[i] !== undefined ? handSlotMap[i] : i;
        const handColor = slot === 0 ? pal.primary : pal.secondary;
        drawHandSkeleton(p, latestHands[i], handColor, handGestures[slot]);
      }

      // Draw Shockwaves, Lightning Bolts, Particles
      drawShockwaves(p);
      drawLightning(p);
      drawParticles(p);

      p.pop();
    };
  });

  function updateCalibration(dt) {
    const step = CALIBRATION_STEPS[calibStepIdx];
    if (!step) return;

    const matched =
      step.gesture === 'HEART'
        ? isHeartActive
        : handGestures.includes(step.gesture);

    if (matched) {
      calibHoldProgress = Math.min(1, calibHoldProgress + dt * 1.25);
      calibDetectStatus.textContent = 'GESTURE LOCKED — HOLD STEADY...';
    } else {
      calibHoldProgress = Math.max(0, calibHoldProgress - dt * 0.8);
      calibDetectStatus.textContent = 'WAITING FOR GESTURE...';
    }

    const pct = Math.round(calibHoldProgress * 100);
    calibProgressFill.style.width = `${pct}%`;
    calibPercent.textContent = `${pct}%`;

    if (calibHoldProgress >= 1) {
      window.cyberAudio.playGestureSFX('LEVEL_UP');
      advanceCalibrationStep();
    }
  }

  function drawCyberGrid(p, primaryHex, now) {
    p.push();
    const horizon = p.height * 0.62;
    const c = p.color(primaryHex);
    c.setAlpha(28 + Math.min(30, level * 5));
    p.stroke(c);
    p.strokeWeight(1);

    // Perspective vertical lines
    const cols = 14;
    for (let i = -cols; i <= cols; i++) {
      const xTop = p.width * 0.5 + i * 48;
      const xBot = p.width * 0.5 + i * 165;
      p.line(xTop, horizon, xBot, p.height);
    }

    // Moving horizontal scan lines
    const offset = (now * 0.04) % 45;
    for (let y = horizon + offset; y < p.height; y += 45) {
      p.line(0, y, p.width, y);
    }
    p.pop();
  }

  function drawHandSkeleton(p, landmarks, hexColor, gestureLabel) {
    p.push();
    const c = p.color(hexColor);
    const glow = p.color(hexColor);
    glow.setAlpha(85);

    // Connections (outer glow + crisp core)
    for (const [a, b] of window.GlitchGestures.HAND_CONNECTIONS) {
      const x1 = (1 - landmarks[a].x) * p.width;
      const y1 = landmarks[a].y * p.height;
      const x2 = (1 - landmarks[b].x) * p.width;
      const y2 = landmarks[b].y * p.height;

      p.stroke(glow);
      p.strokeWeight(6);
      p.line(x1, y1, x2, y2);

      p.stroke(c);
      p.strokeWeight(2);
      p.line(x1, y1, x2, y2);
    }

    // 21 Landmarks
    p.noStroke();
    const tipSet = new Set([4, 8, 12, 16, 20]);
    for (let i = 0; i < landmarks.length; i++) {
      const x = (1 - landmarks[i].x) * p.width;
      const y = landmarks[i].y * p.height;
      const isTip = tipSet.has(i);

      p.fill(glow);
      p.circle(x, y, isTip ? 18 : 11);

      p.fill('#ffffff');
      p.circle(x, y, isTip ? 7 : 4.5);
    }

    // Floating gesture tag near wrist
    const wx = (1 - landmarks[0].x) * p.width;
    const wy = landmarks[0].y * p.height + 26;
    p.fill(c);
    p.textSize(13);
    p.textAlign(p.CENTER);
    p.text(isHeartActive ? 'HEART' : gestureLabel, wx, wy);
    p.pop();
  }

  function drawEnergyString(p, x1, y1, x2, y2, primaryHex, secondaryHex, now) {
    p.push();
    const steps = 28;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;

    // Draw 2 intertwined plasma waves
    [
      { hex: primaryHex, freq: 0.22, speed: 0.012, amp: 18, weight: 3 },
      { hex: secondaryHex, freq: 0.31, speed: -0.016, amp: 14, weight: 2 }
    ].forEach((wave) => {
      const col = p.color(wave.hex);
      const glow = p.color(wave.hex);
      glow.setAlpha(90);

      p.noFill();
      p.stroke(glow);
      p.strokeWeight(wave.weight * 3);
      p.beginShape();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const envelope = Math.sin(t * Math.PI);
        const offset =
          Math.sin(i * wave.freq + now * wave.speed) * wave.amp * envelope;
        p.vertex(x1 + dx * t + nx * offset, y1 + dy * t + ny * offset);
      }
      p.endShape();

      p.stroke(col);
      p.strokeWeight(wave.weight);
      p.beginShape();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const envelope = Math.sin(t * Math.PI);
        const offset =
          Math.sin(i * wave.freq + now * wave.speed) * wave.amp * envelope;
        p.vertex(x1 + dx * t + nx * offset, y1 + dy * t + ny * offset);
      }
      p.endShape();
    });

    // Glowing midpoint orb
    const mx = (x1 + x2) * 0.5;
    const my = (y1 + y2) * 0.5;
    const orbGlow = p.color(primaryHex);
    orbGlow.setAlpha(110);
    p.noStroke();
    p.fill(orbGlow);
    p.circle(mx, my, 26 + Math.sin(now * 0.01) * 6);
    p.fill('#ffffff');
    p.circle(mx, my, 9);
    p.pop();
  }

  function drawShockwaves(p) {
    p.push();
    p.noFill();
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i];
      const c = p.color(sw.color);
      c.setAlpha(sw.alpha);
      p.stroke(c);
      p.strokeWeight(3);
      p.circle(sw.x, sw.y, sw.radius * 2);

      sw.radius += (sw.maxRadius - sw.radius) * 0.14;
      sw.alpha -= 10;
      if (sw.alpha <= 0) shockwaves.splice(i, 1);
    }
    p.pop();
  }

  function drawLightning(p) {
    p.push();
    p.noFill();
    for (let i = lightningBolts.length - 1; i >= 0; i--) {
      const bolt = lightningBolts[i];
      const c = p.color(bolt.color);
      c.setAlpha(bolt.alpha);
      p.stroke(c);
      p.strokeWeight(bolt.weight);
      p.beginShape();
      for (const pt of bolt.points) {
        p.vertex(pt.x, pt.y);
      }
      p.endShape();

      bolt.alpha -= 18;
      if (bolt.alpha <= 0) lightningBolts.splice(i, 1);
    }
    p.pop();
  }

  function drawParticles(p) {
    p.push();
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      const c = p.color(pt.color);
      c.setAlpha(pt.alpha);

      if (pt.kind === 'BYTE') {
        p.noStroke();
        p.fill(c);
        p.textSize(pt.size);
        p.textAlign(p.CENTER, p.CENTER);
        p.text(pt.text, pt.x, pt.y);
      } else {
        p.noStroke();
        p.fill(c);
        p.circle(pt.x, pt.y, pt.size);
      }

      pt.x += pt.vx;
      pt.y += pt.vy;
      pt.vx *= 0.96;
      pt.vy *= 0.96;
      pt.alpha -= pt.decay;

      if (pt.alpha <= 0) particles.splice(i, 1);
    }
    p.pop();
  }
})();
