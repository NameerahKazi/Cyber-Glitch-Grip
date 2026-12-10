/**
 * audio.js — Self-contained Web Audio API cyberpunk synth loop + reactive ambient drone
 */
class CyberAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.droneGain = null;
    this.droneFilter = null;
    this.droneOsc1 = null;
    this.droneOsc2 = null;
    this.isMuted = false;
    this.isInitialized = false;
    this.stepTimer = null;
    this.currentStep = 0;
    this.currentGestureState = 'NONE';
  }

  init() {
    if (this.isInitialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.isMuted ? 0 : 0.65;
    this.masterGain.connect(this.ctx.destination);

    // Music bus
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.42;
    this.musicGain.connect(this.masterGain);

    // Reactive ambient drone bus
    this.droneFilter = this.ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 220;
    this.droneFilter.Q.value = 4.5;

    this.droneGain = this.ctx.createGain();
    this.droneGain.gain.value = 0.16;

    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.masterGain);

    this._startDrone();
    this._startSequencer();
    this.isInitialized = true;
  }

  _startDrone() {
    // D2 (73.42 Hz) + A2 (110 Hz) detuned cyber drone
    this.droneOsc1 = this.ctx.createOscillator();
    this.droneOsc1.type = 'sawtooth';
    this.droneOsc1.frequency.value = 73.42;

    this.droneOsc2 = this.ctx.createOscillator();
    this.droneOsc2.type = 'triangle';
    this.droneOsc2.frequency.value = 110.25;

    this.droneOsc1.connect(this.droneFilter);
    this.droneOsc2.connect(this.droneFilter);

    this.droneOsc1.start();
    this.droneOsc2.start();
  }

  _startSequencer() {
    // 112 BPM -> 16th note = ~133.9 ms
    const stepMs = 134;
    // D minor / cyberpunk bassline (Hz)
    const bassNotes = [
      73.42, 0, 73.42, 73.42,
      87.31, 0, 73.42, 0,
      98.00, 0, 87.31, 73.42,
      110.00, 0, 116.54, 110.00
    ];
    const arpNotes = [
      293.66, 349.23, 440.00, 587.33,
      293.66, 349.23, 440.00, 523.25,
      392.00, 440.00, 587.33, 659.25,
      440.00, 523.25, 587.33, 698.46
    ];

    this.stepTimer = setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || this.isMuted) return;
      const now = this.ctx.currentTime;
      const step = this.currentStep % 16;

      // Kick on 0, 4, 8, 12
      if (step % 4 === 0) {
        this._playKick(now);
      }

      // Off-beat hi-hat on 2, 6, 10, 14
      if (step % 4 === 2) {
        this._playHat(now);
      }

      // Bassline
      const bassFreq = bassNotes[step];
      if (bassFreq > 0) {
        this._playBass(now, bassFreq);
      }

      // Subtle cyber arp every 2nd step
      if (step % 2 === 1) {
        this._playArp(now, arpNotes[step]);
      }

      this.currentStep++;
    }, stepMs);
  }

  _playKick(time) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, time);
    osc.frequency.exponentialRampToValueAtTime(38, time + 0.14);

    gain.gain.setValueAtTime(0.45, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.19);
  }

  _playHat(time) {
    const bufferSize = this.ctx.sampleRate * 0.04;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6500;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.11, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    noise.start(time);
  }

  _playBass(time, freq) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620, time);
    filter.frequency.exponentialRampToValueAtTime(180, time + 0.12);

    gain.gain.setValueAtTime(0.22, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.13);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.14);
  }

  _playArp(time, freq) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    gain.gain.setValueAtTime(0.06, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.12);
  }

  /**
   * Smoothly modulates the ambient drone based on active gesture state
   */
  setDroneState(state, twoHandsOpen = false) {
    if (!this.isInitialized || !this.ctx || this.currentGestureState === state && state !== 'OPEN_PALM') {
      return;
    }
    this.currentGestureState = state;
    const now = this.ctx.currentTime;

    if (state === 'HEART') {
      this.droneFilter.frequency.setTargetAtTime(1400, now, 0.12);
      this.droneOsc1.frequency.setTargetAtTime(110.0, now, 0.15);
      this.droneOsc2.frequency.setTargetAtTime(164.81, now, 0.15);
      this.droneGain.gain.setTargetAtTime(0.24, now, 0.1);
    } else if (state === 'FIST') {
      this.droneFilter.frequency.setTargetAtTime(750, now, 0.06);
      this.droneOsc1.frequency.setTargetAtTime(55.0, now, 0.08);
      this.droneOsc2.frequency.setTargetAtTime(82.41, now, 0.08);
      this.droneGain.gain.setTargetAtTime(0.26, now, 0.06);
    } else if (state === 'PINCH') {
      this.droneFilter.frequency.setTargetAtTime(980, now, 0.08);
      this.droneOsc1.frequency.setTargetAtTime(87.31, now, 0.1);
      this.droneOsc2.frequency.setTargetAtTime(130.81, now, 0.1);
      this.droneGain.gain.setTargetAtTime(0.2, now, 0.08);
    } else if (state === 'OPEN_PALM') {
      const targetFreq = twoHandsOpen ? 820 : 420;
      this.droneFilter.frequency.setTargetAtTime(targetFreq, now, 0.15);
      this.droneOsc1.frequency.setTargetAtTime(73.42, now, 0.15);
      this.droneOsc2.frequency.setTargetAtTime(twoHandsOpen ? 146.83 : 110.25, now, 0.15);
      this.droneGain.gain.setTargetAtTime(twoHandsOpen ? 0.22 : 0.16, now, 0.12);
    } else {
      this.droneFilter.frequency.setTargetAtTime(180, now, 0.2);
      this.droneOsc1.frequency.setTargetAtTime(73.42, now, 0.2);
      this.droneOsc2.frequency.setTargetAtTime(110.25, now, 0.2);
      this.droneGain.gain.setTargetAtTime(0.12, now, 0.2);
    }
  }

  /**
   * One-shot gesture sound effects
   */
  playGestureSFX(type) {
    if (!this.isInitialized || !this.ctx || this.isMuted) return;
    const now = this.ctx.currentTime;

    if (type === 'PINCH') {
      // Crystalline cyber chime
      [880, 1318.5].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.04);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.25, now + 0.22);
        gain.gain.setValueAtTime(0.18, now + idx * 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now + idx * 0.04);
        osc.stop(now + 0.3);
      });
    } else if (type === 'FIST') {
      // Lightning crack + sub impact
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.28);
      gain.gain.setValueAtTime(0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.32);
    } else if (type === 'HEART') {
      // Euphoric cyber chord swell
      [293.66, 369.99, 440.0, 587.33].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.03);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.14, now + 0.08 + i * 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 0.78);
      });
    } else if (type === 'LEVEL_UP') {
      [440, 554.37, 659.25, 880].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, now + i * 0.06);
        gain.gain.setValueAtTime(0.1, now + i * 0.06);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.2);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now + i * 0.06);
        osc.stop(now + i * 0.06 + 0.22);
      });
    }
  }

  toggleMute() {
    this.isMuted = !this.isMuted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.isMuted ? 0 : 0.65,
        this.ctx.currentTime,
        0.04
      );
    }
    return this.isMuted;
  }
}

window.cyberAudio = new CyberAudio();
