/**
 * gestures.js — MediaPipe Hands wrapper + scale-invariant gesture classification
 */

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [0, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [0, 13], [13, 14], [14, 15], [15, 16],// Ring
  [0, 17], [17, 18], [18, 19], [19, 20],// Pinky
  [5, 9], [9, 13], [13, 17]             // Palm arch
];

function dist2D(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function getPalmCenter(landmarks) {
  const indices = [0, 5, 9, 13, 17];
  let x = 0;
  let y = 0;
  for (const idx of indices) {
    x += landmarks[idx].x;
    y += landmarks[idx].y;
  }
  return { x: x / indices.length, y: y / indices.length };
}

function getHandSize(landmarks) {
  return Math.max(0.04, dist2D(landmarks[0], landmarks[9]));
}

/**
 * Classifies a single hand into: 'PINCH', 'FIST', 'OPEN_PALM', or 'NEUTRAL'
 */
function classifySingleHand(landmarks) {
  const size = getHandSize(landmarks);
  const palm = getPalmCenter(landmarks);

  const thumbIndexDist = dist2D(landmarks[4], landmarks[8]) / size;

  const tipIndices = [8, 12, 16, 20];
  const tipDists = tipIndices.map((idx) => dist2D(landmarks[idx], palm) / size);
  const avgTipDist = tipDists.reduce((a, b) => a + b, 0) / tipDists.length;
  const maxTipDist = Math.max(...tipDists);

  // Count extended fingers (excluding thumb)
  const extendedCount = tipDists.filter((d) => d > 1.15).length;

  // FIST: all fingertips tucked close to palm center
  if (avgTipDist < 0.92 && maxTipDist < 1.12) {
    return 'FIST';
  }

  // PINCH: thumb tip + index tip close together, with other fingers not all fist-curled
  const otherTipsAvg = (tipDists[1] + tipDists[2] + tipDists[3]) / 3;
  if (thumbIndexDist < 0.38 && otherTipsAvg > 0.78) {
    return 'PINCH';
  }

  // OPEN_PALM: at least 3 fingers extended and thumb-index separated
  if (extendedCount >= 3 && thumbIndexDist > 0.5) {
    return 'OPEN_PALM';
  }

  return 'NEUTRAL';
}

/**
 * Detects a two-handed heart shape formed by touching thumb tips at bottom
 * and index fingertips at top.
 */
function detectTwoHandHeart(handsLandmarks) {
  if (!handsLandmarks || handsLandmarks.length < 2) return false;

  const h1 = handsLandmarks[0];
  const h2 = handsLandmarks[1];
  const avgSize = (getHandSize(h1) + getHandSize(h2)) * 0.5;

  const thumbDist = dist2D(h1[4], h2[4]) / avgSize;
  const indexDist = dist2D(h1[8], h2[8]) / avgSize;
  const wristDist = dist2D(h1[0], h2[0]) / avgSize;

  const avgIndexY = (h1[8].y + h2[8].y) * 0.5;
  const avgThumbY = (h1[4].y + h2[4].y) * 0.5;

  // Thumbs meet at bottom, index tips meet above thumbs, wrists apart
  return (
    thumbDist < 0.95 &&
    indexDist < 1.05 &&
    avgIndexY < avgThumbY - 0.1 * avgSize &&
    wristDist > 0.65
  );
}

class HandTracker {
  constructor(videoEl, onResultsCallback, onErrorCallback) {
    this.videoEl = videoEl;
    this.onResultsCallback = onResultsCallback;
    this.onErrorCallback = onErrorCallback || null;
    this.hands = null;
    this.stream = null;
    this.isRunning = false;
    this.isStarting = false;
    this.isSending = false;
    this.rafId = null;
    this.hasLoggedDetection = false;
  }

  _initMediaPipeHands() {
    if (this.hands) return;

    if (typeof Hands === 'undefined') {
      const err = new Error('MediaPipe Hands library failed to load. Check your internet connection or CDN script.');
      console.error('[GlitchGrip][MediaPipe] Loading error:', err);
      throw err;
    }

    console.log('[GlitchGrip][MediaPipe] Initializing Hands instance...');
    try {
      this.hands = new Hands({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
      });

      this.hands.setOptions({
        maxNumHands: 2,
        modelComplexity: 1,
        minDetectionConfidence: 0.65,
        minTrackingConfidence: 0.6
      });

      this.hands.onResults((results) => {
        const count = results.multiHandLandmarks ? results.multiHandLandmarks.length : 0;
        if (count > 0 && !this.hasLoggedDetection) {
          this.hasLoggedDetection = true;
          console.log(`[GlitchGrip][MediaPipe] Hand detection active (${count} hand(s) detected).`);
        }
        this.onResultsCallback(results);
      });
      console.log('[GlitchGrip][MediaPipe] Hands instance initialized.');
    } catch (err) {
      console.error('[GlitchGrip][MediaPipe] Initialization failed:', err);
      this.hands = null;
      throw err;
    }
  }

  _formatCameraError(err) {
    const name = err && err.name ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      console.error('[GlitchGrip][Camera] Permission denied (NotAllowedError):', err);
      return 'Camera permission denied. Please allow webcam access for this site in your browser settings and try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      console.error('[GlitchGrip][Camera] No camera device found (NotFoundError):', err);
      return 'No webcam device was found. Please connect a camera and retry.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      console.error('[GlitchGrip][Camera] Camera is in use or unreadable (NotReadableError):', err);
      return 'Your webcam is currently in use by another application or could not be read. Close other camera apps and retry.';
    }
    console.error('[GlitchGrip][Camera] Initialization error:', err);
    return (err && err.message) || 'Unable to access webcam. Please check browser permissions and retry.';
  }

  async start() {
    if (this.isRunning || this.isStarting) {
      console.log('[GlitchGrip][Camera] Start ignored: already running or starting.');
      return;
    }

    this.isStarting = true;
    console.log('[GlitchGrip][Camera] Initializing webcam (640x480)...');

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Webcam API (getUserMedia) is not supported in this browser.');
      }

      this._initMediaPipeHands();

      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user'
        },
        audio: false
      });

      const videoTracks = this.stream.getVideoTracks();
      if (videoTracks.length > 0) {
        console.log(`[GlitchGrip][Camera] Acquired video track: ${videoTracks[0].label || 'Webcam'}`);
        videoTracks[0].onended = () => {
          console.warn('[GlitchGrip][Camera] Webcam disconnected (track ended).');
          this.stop();
          if (this.onErrorCallback) {
            this.onErrorCallback('Webcam disconnected. Click CAM: OFF to reconnect.');
          }
        };
      }

      this.videoEl.width = 640;
      this.videoEl.height = 480;
      this.videoEl.srcObject = this.stream;

      await new Promise((resolve, reject) => {
        if (this.videoEl.readyState >= 1) {
          resolve();
          return;
        }
        const onMeta = () => {
          cleanup();
          resolve();
        };
        const onErr = (e) => {
          cleanup();
          reject(e);
        };
        const cleanup = () => {
          this.videoEl.removeEventListener('loadedmetadata', onMeta);
          this.videoEl.removeEventListener('error', onErr);
        };
        this.videoEl.addEventListener('loadedmetadata', onMeta);
        this.videoEl.addEventListener('error', onErr);
      });

      await this.videoEl.play();
      console.log(
        `[GlitchGrip][Camera] Video playing (${this.videoEl.videoWidth}x${this.videoEl.videoHeight}). Starting MediaPipe detection loop.`
      );

      this.isRunning = true;
      this.isSending = false;
      this.hasLoggedDetection = false;
      this._loop();
    } catch (err) {
      this.stop();
      const friendlyMsg = this._formatCameraError(err);
      const wrapped = new Error(friendlyMsg);
      wrapped.originalError = err;
      throw wrapped;
    } finally {
      this.isStarting = false;
    }
  }

  _loop() {
    if (!this.isRunning) return;

    if (
      this.videoEl.readyState >= 2 &&
      !this.videoEl.paused &&
      this.videoEl.videoWidth > 0 &&
      !this.isSending &&
      this.hands
    ) {
      this.isSending = true;
      this.hands
        .send({ image: this.videoEl })
        .catch((err) => {
          console.error('[GlitchGrip][MediaPipe] Frame processing error:', err);
        })
        .finally(() => {
          this.isSending = false;
        });
    }

    this.rafId = requestAnimationFrame(() => this._loop());
  }

  stop() {
    const wasRunning = this.isRunning || Boolean(this.stream);
    this.isRunning = false;
    this.isSending = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.srcObject = null;
    }
    if (wasRunning) {
      console.log('[GlitchGrip][Camera] Webcam tracks stopped and MediaPipe frame loop halted.');
    }
  }
}

window.GlitchGestures = {
  HAND_CONNECTIONS,
  getPalmCenter,
  classifySingleHand,
  detectTwoHandHeart,
  HandTracker
};
