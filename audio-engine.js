// Polyphonic Web Audio Synthesizer, Clock Scheduler & DSP Rack for GROOVE8X8

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class GrooveAudioEngine {
  constructor() {
    this.ctx = null;
    this.isInitialized = false;
    this.isPlaying = false;

    this.bpm = 82;
    this.swing = 0.12; // 0..0.5
    this.currentStep = 0; // 0..31 (2 bars of 16th notes)
    this.nextNoteTime = 0;
    this.schedulerTimer = null;

    // Global Performance & FX toggles
    this.toggles = {
      quantize: false,    // false = Instant Phase Lock (starts immediately on current beat!), true = Bar Queue
      holdMode: false,    // true = Gate Hold
      sidechain: true,    // duck bass/chords on beat
      reverb: true,
      delay: true,
      bitcrush: false,
      tapeWarmth: true,
      vinylNoise: false,
      leadOctave: false,
      halfTime: false,
      metronome: false,
    };

    // Stem bus states
    this.stems = {
      drum: { muted: false, solo: false },
      bass: { muted: false, solo: false },
      chord: { muted: false, solo: false },
      lead: { muted: false, solo: false },
    };

    this.masterVolume = 0.85;
    this.djFilterValue = 0; // -100..100

    // Pad runtime state map: padId -> { active, queued, energy, lastTriggerTime }
    this.padRuntime = new Map();
    this.pads = []; // Current genre's 16 pad configs (mutable & customizable)

    // Callbacks
    this.onStep = null;
    this.onPadStateChange = null;

    // WAV Recording state
    this.isRecording = false;
    this.recBuffersL = [];
    this.recBuffersR = [];
    this.recNode = null;

    // Reusable noise buffer
    this.noiseBuffer = null;
    this.vinylSource = null;
    this.vinylGain = null;
  }

  ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();

    // Create 2-second white/pink noise buffer
    const sr = this.ctx.sampleRate;
    this.noiseBuffer = this.ctx.createBuffer(1, sr * 2, sr);
    const ch = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = Math.random() * 2 - 1;
    }

    // Master Analyser for 8x8 frequency spectrum
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.72;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

    // Master Limiter & Volume
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.masterVolume;

    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -4;
    this.limiter.knee.value = 8;
    this.limiter.ratio.value = 10;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.14;

    // Tape Warmth WaveShaper
    this.tapeShaper = this.ctx.createWaveShaper();
    this.tapeShaper.curve = this.makeSaturationCurve(1.8);
    this.tapeShaper.oversample = '2x';

    // Master DJ Filter
    this.djFilter = this.ctx.createBiquadFilter();
    this.djFilter.type = 'allpass';
    this.djFilter.frequency.value = 1000;

    // Global Bitcrusher WaveShaper (staircase quantization)
    this.bitcrushShaper = this.ctx.createWaveShaper();
    this.bitcrushShaper.curve = this.makeBitcrushCurve(16);
    this.crushWetGain = this.ctx.createGain();
    this.crushWetGain.gain.value = 0;
    this.crushDryGain = this.ctx.createGain();
    this.crushDryGain.gain.value = 1;

    // Sidechain bus for pumping
    this.sidechainBus = this.ctx.createGain();
    this.sidechainBus.gain.value = 1;

    // Clean mix bus (pre-DJ-filter)
    this.preFilterBus = this.ctx.createGain();
    this.preFilterBus.gain.value = 1;

    // Stem buses
    this.stemBuses = {
      drum: this.ctx.createGain(),
      bass: this.ctx.createGain(),
      chord: this.ctx.createGain(),
      lead: this.ctx.createGain(),
    };
    this.stemBuses.drum.connect(this.preFilterBus);
    this.stemBuses.bass.connect(this.sidechainBus);
    this.stemBuses.chord.connect(this.sidechainBus);
    this.stemBuses.lead.connect(this.preFilterBus);
    this.sidechainBus.connect(this.preFilterBus);

    // Reverb Send Bus
    this.reverbSend = this.ctx.createGain();
    this.reverbConvolver = this.ctx.createConvolver();
    this.reverbConvolver.buffer = this.makeReverbImpulse(1.9, 2.6);
    this.reverbReturn = this.ctx.createGain();
    this.reverbReturn.gain.value = this.toggles.reverb ? 0.38 : 0;
    this.reverbSend.connect(this.reverbConvolver);
    this.reverbConvolver.connect(this.reverbReturn);
    this.reverbReturn.connect(this.preFilterBus);

    // Tempo-Synced Stereo Delay Send Bus
    this.delaySend = this.ctx.createGain();
    this.delayNodeL = this.ctx.createDelay(2.0);
    this.delayNodeR = this.ctx.createDelay(2.0);
    this.delayFeedback = this.ctx.createGain();
    this.delayFeedback.gain.value = 0.36;
    this.delayTone = this.ctx.createBiquadFilter();
    this.delayTone.type = 'lowpass';
    this.delayTone.frequency.value = 2600;
    this.delayMerger = this.ctx.createChannelMerger(2);
    this.delayReturn = this.ctx.createGain();
    this.delayReturn.gain.value = this.toggles.delay ? 0.34 : 0;

    this.delaySend.connect(this.delayNodeL);
    this.delayNodeL.connect(this.delayNodeR);
    this.delayNodeR.connect(this.delayTone);
    this.delayTone.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNodeL);
    this.delayNodeL.connect(this.delayMerger, 0, 0);
    this.delayNodeR.connect(this.delayMerger, 0, 1);
    this.delayMerger.connect(this.delayReturn);
    this.delayReturn.connect(this.preFilterBus);
    this.updateDelayTime();

    // Per-Pad Bitcrush Send Bus (always crushed so individual pads can toggle crush!)
    this.padCrushSend = this.ctx.createGain();
    this.padCrushShaper = this.ctx.createWaveShaper();
    this.padCrushShaper.curve = this.makeBitcrushCurve(12);
    this.padCrushSend.connect(this.padCrushShaper);
    this.padCrushShaper.connect(this.preFilterBus);

    // Signal chain after preFilterBus -> dry/crush split -> djFilter -> tapeShaper -> limiter -> masterGain -> analyser -> destination
    this.preFilterBus.connect(this.crushDryGain);
    this.preFilterBus.connect(this.bitcrushShaper);
    this.bitcrushShaper.connect(this.crushWetGain);

    this.postCrushBus = this.ctx.createGain();
    this.crushDryGain.connect(this.postCrushBus);
    this.crushWetGain.connect(this.postCrushBus);

    this.postCrushBus.connect(this.djFilter);
    this.djFilter.connect(this.tapeShaper);
    this.tapeShaper.connect(this.limiter);
    this.limiter.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    // Vinyl dust subtle crackle layer
    this.vinylGain = this.ctx.createGain();
    this.vinylGain.gain.value = 0;
    this.vinylGain.connect(this.masterGain);
    this.startVinylLoop();

    this.applyToggleStates();
    this.isInitialized = true;
  }

  makeSaturationCurve(drive) {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
  }

  makeBitcrushCurve(steps) {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.round(x * steps) / steps;
    }
    return curve;
  }

  makeReverbImpulse(duration, decay) {
    const sr = this.ctx.sampleRate;
    const length = Math.floor(sr * duration);
    const impulse = this.ctx.createBuffer(2, length, sr);
    for (let c = 0; c < 2; c++) {
      const data = impulse.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        const white = (Math.random() * 2 - 1) * env;
        lp = lp * 0.45 + white * 0.55;
        data[i] = lp;
      }
    }
    return impulse;
  }

  startVinylLoop() {
    if (!this.ctx || this.vinylSource) return;
    const sr = this.ctx.sampleRate;
    const len = sr * 4;
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      // Soft pink hiss + occasional micro pop
      const w = Math.random() * 2 - 1;
      last = last * 0.85 + w * 0.08;
      const pop = Math.random() < 0.00045 ? (Math.random() * 0.7 - 0.35) : 0;
      data[i] = last + pop;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 2400;
    hp.Q.value = 0.7;
    src.connect(hp);
    hp.connect(this.vinylGain);
    src.start();
    this.vinylSource = src;
  }

  loadGenrePads(pads) {
    this.pads = pads;
    this.padRuntime.clear();
    for (const p of pads) {
      this.padRuntime.set(p.id, {
        active: false,
        queued: false,
        energy: 0,
        lastTriggerTime: 0,
      });
    }
  }

  setBpm(bpm) {
    this.bpm = Math.max(60, Math.min(185, bpm));
    this.updateDelayTime();
  }

  setSwing(pct) {
    this.swing = Math.max(0, Math.min(0.5, pct / 100));
  }

  setMasterVolume(pct) {
    this.masterVolume = Math.max(0, Math.min(1, pct / 100));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  setDjFilter(val) {
    this.djFilterValue = val;
    if (!this.djFilter || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (Math.abs(val) < 5) {
      this.djFilter.type = 'allpass';
      this.djFilter.Q.setTargetAtTime(0.7, now, 0.02);
    } else if (val < 0) {
      this.djFilter.type = 'lowpass';
      const norm = (100 + val) / 100; // 0 at -100, 1 at 0
      const freq = 160 * Math.pow(110, norm);
      this.djFilter.frequency.setTargetAtTime(freq, now, 0.02);
      this.djFilter.Q.setTargetAtTime(2.6, now, 0.02);
    } else {
      this.djFilter.type = 'highpass';
      const norm = val / 100; // 0..1
      const freq = 30 * Math.pow(150, norm);
      this.djFilter.frequency.setTargetAtTime(freq, now, 0.02);
      this.djFilter.Q.setTargetAtTime(2.4, now, 0.02);
    }
  }

  updateDelayTime() {
    if (!this.delayNodeL || !this.ctx) return;
    const sixteenth = 60 / this.bpm / 4;
    const dotted8th = sixteenth * 3;
    const quarter = sixteenth * 4;
    const now = this.ctx.currentTime;
    this.delayNodeL.delayTime.setTargetAtTime(dotted8th, now, 0.04);
    this.delayNodeR.delayTime.setTargetAtTime(quarter, now, 0.04);
  }

  applyToggleStates() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.reverbReturn.gain.setTargetAtTime(this.toggles.reverb ? 0.38 : 0, now, 0.03);
    this.delayReturn.gain.setTargetAtTime(this.toggles.delay ? 0.34 : 0, now, 0.03);
    this.crushWetGain.gain.setTargetAtTime(this.toggles.bitcrush ? 0.85 : 0, now, 0.02);
    this.crushDryGain.gain.setTargetAtTime(this.toggles.bitcrush ? 0.15 : 1, now, 0.02);
    this.tapeShaper.curve = this.makeSaturationCurve(this.toggles.tapeWarmth ? 2.1 : 1.05);
    this.vinylGain.gain.setTargetAtTime(this.toggles.vinylNoise ? 0.09 : 0, now, 0.06);
    this.updateStemGains();
  }

  setToggle(name, value) {
    this.toggles[name] = value;
    this.applyToggleStates();
  }

  updateStemGains() {
    if (!this.ctx) return;
    const anySolo = Object.values(this.stems).some((s) => s.solo);
    const now = this.ctx.currentTime;
    for (const [cat, st] of Object.entries(this.stems)) {
      const bus = this.stemBuses[cat];
      if (!bus) continue;
      let gain = 1;
      if (st.muted) gain = 0;
      else if (anySolo && !st.solo) gain = 0;
      bus.gain.setTargetAtTime(gain, now, 0.02);
    }
  }

  startTransport() {
    this.ensureContext();
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.currentStep = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.03;
    this.schedulerTimer = setInterval(() => this.scheduler(), 25);
  }

  stopTransport() {
    this.isPlaying = false;
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.currentStep = 0;
    if (this.onStep) this.onStep(0, false);
  }

  clearAllPads() {
    for (const [id, rt] of this.padRuntime.entries()) {
      rt.active = false;
      rt.queued = false;
      rt.energy = 0;
    }
    this.stopTransport();
    if (this.onPadStateChange) this.onPadStateChange();
  }

  pressPad(padId, isPointerDown = true) {
    this.ensureContext();
    const pad = this.pads.find((p) => p.id === padId);
    const rt = this.padRuntime.get(padId);
    if (!pad || !rt) return;

    const effectiveMode = this.toggles.holdMode ? 'hold' : pad.playMode;

    if (effectiveMode === 'oneshot') {
      if (!isPointerDown) return;
      this.triggerPadImmediate(pad, rt);
      if (this.onPadStateChange) this.onPadStateChange();
      return;
    }

    if (effectiveMode === 'hold') {
      if (isPointerDown) {
        rt.active = true;
        rt.queued = false;
        if (!this.isPlaying) this.startTransport();
        else this.triggerPadStep(pad, rt, this.currentStep % 16, this.ctx.currentTime + 0.005);
      } else {
        rt.active = false;
        rt.queued = false;
      }
      if (this.onPadStateChange) this.onPadStateChange();
      return;
    }

    // Loop mode (toggle on/off)
    if (!isPointerDown) return;

    if (rt.active) {
      rt.active = false;
      rt.queued = false;
      // Stop transport automatically if zero loop pads remain active/queued
      const anyActive = Array.from(this.padRuntime.values()).some((r) => r.active || r.queued);
      if (!anyActive) {
        this.stopTransport();
      }
    } else {
      const anyPlayingNow = this.isPlaying && Array.from(this.padRuntime.values()).some((r) => r.active);
      if (!anyPlayingNow) {
        // First pad pressed starts immediately on step 0!
        rt.active = true;
        rt.queued = false;
        if (!this.isPlaying) {
          this.startTransport();
        } else {
          this.currentStep = 0;
          this.triggerPadStep(pad, rt, 0, this.ctx.currentTime + 0.01);
        }
      } else if (this.toggles.quantize) {
        // Bar Quantize mode: queue until next beat/bar boundary (every 4 or 16 steps)
        rt.queued = !rt.queued;
      } else {
        // Instant Phase Lock: layer immediately at current synchronized beat!
        rt.active = true;
        rt.queued = false;
        this.triggerPadStep(pad, rt, this.currentStep % 16, this.ctx.currentTime + 0.008);
      }
    }

    if (this.onPadStateChange) this.onPadStateChange();
  }

  triggerPadImmediate(pad, rt) {
    const now = this.ctx.currentTime + 0.005;
    rt.energy = 1.0;
    rt.lastTriggerTime = performance.now();
    // Play the first active note/hit in the pad's pattern (or step 0)
    const stepIdx = pad.steps.findIndex((s) => s > 0);
    this.playVoiceForPad(pad, Math.max(0, stepIdx), now);
  }

  scheduler() {
    if (!this.isPlaying || !this.ctx) return;
    const lookahead = 0.11;

    while (this.nextNoteTime < this.ctx.currentTime + lookahead) {
      this.scheduleStep(this.currentStep, this.nextNoteTime);
      this.advanceStep();
    }
  }

  advanceStep() {
    const mult = this.toggles.halfTime ? 2 : 1;
    const base16th = (60 / this.bpm / 4) * mult;
    const isOdd = this.currentStep % 2 === 1;
    const swingOffset = isOdd ? base16th * this.swing * 0.5 : -base16th * this.swing * 0.5;
    this.nextNoteTime += Math.max(0.03, base16th + swingOffset);
    this.currentStep = (this.currentStep + 1) % 32;
  }

  scheduleStep(step32, time) {
    const step16 = step32 % 16;

    // Resolve queued pads at beat (every 4 steps) or bar (0, 16)
    if (step16 % 4 === 0) {
      let changed = false;
      for (const pad of this.pads) {
        const rt = this.padRuntime.get(pad.id);
        if (rt && rt.queued) {
          rt.queued = false;
          rt.active = true;
          changed = true;
        }
      }
      if (changed && this.onPadStateChange) {
        setTimeout(() => this.onPadStateChange(), 0);
      }
    }

    // Check individual pad solo
    const anyPadSolo = this.pads.some((p) => p.solo);

    // Optional Metronome
    if (this.toggles.metronome && step16 % 4 === 0) {
      this.playMetronomeClick(time, step16 === 0);
    }

    // Trigger all active pads for this step
    for (const pad of this.pads) {
      const rt = this.padRuntime.get(pad.id);
      if (!rt || !rt.active) continue;
      if (pad.muted || (anyPadSolo && !pad.solo)) continue;
      this.triggerPadStep(pad, rt, step16, time, step32);
    }

    // Schedule visual playhead callback near exact audio time
    const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
    setTimeout(() => {
      if (this.isPlaying && this.onStep) {
        this.onStep(step16, true);
      }
    }, delayMs);
  }

  triggerPadStep(pad, rt, step16, time, step32 = step16) {
    const val = pad.steps[step16];
    if (!val) return;

    // Trigger sidechain ducking on kick beats or drum kicks
    if (this.toggles.sidechain && ((pad.category === 'drum' && pad.voice === 'kick') || (pad.category === 'drum' && pad.voice === 'beat' && step16 % 4 === 0))) {
      this.triggerSidechain(time);
    }

    // Update visual energy at audio time
    const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
    setTimeout(() => {
      rt.energy = Math.min(1, 0.72 + (val > 1 ? 0.28 : 0.15));
      rt.lastTriggerTime = performance.now();
    }, delayMs);

    this.playVoiceForPad(pad, step16, time, step32);
  }

  triggerSidechain(time) {
    if (!this.sidechainBus) return;
    const g = this.sidechainBus.gain;
    g.cancelScheduledValues(time);
    g.setValueAtTime(1.0, time);
    g.linearRampToValueAtTime(0.32, time + 0.012);
    g.exponentialRampToValueAtTime(1.0, time + 0.21);
  }

  playMetronomeClick(time, isDownbeat) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isDownbeat ? 1500 : 1000, time);
    gain.gain.setValueAtTime(0.14, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.05);
  }

  /**
   * Builds per-pad routing chain (Filter -> Pan -> Gain -> Stem + Sends) and triggers synthesis.
   */
  playVoiceForPad(pad, step16, time, step32 = step16) {
    const ctx = this.ctx;
    const outGain = ctx.createGain();
    outGain.gain.value = (pad.volume / 100) * 0.72;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(pad.cutoff, time);
    filter.Q.setValueAtTime(pad.resonance, time);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pad.pan / 100, time);

    filter.connect(panner);
    panner.connect(outGain);

    // Connect to Stem Bus (or pad bitcrush send)
    if (pad.sendCrush) {
      outGain.connect(this.padCrushSend);
    } else {
      const stem = this.stemBuses[pad.category] || this.stemBuses.lead;
      outGain.connect(stem);
    }

    if (pad.sendReverb) {
      const revTap = ctx.createGain();
      revTap.gain.value = 0.55;
      outGain.connect(revTap);
      revTap.connect(this.reverbSend);
    }
    if (pad.sendDelay) {
      const delTap = ctx.createGain();
      delTap.gain.value = 0.5;
      outGain.connect(delTap);
      delTap.connect(this.delaySend);
    }

    const pitchShift = pad.pitch + (pad.category === 'lead' && this.toggles.leadOctave ? 12 : 0);
    const gateMult = pad.gate / 100;
    const stepDur = (60 / this.bpm / 4) * (this.toggles.halfTime ? 2 : 1);
    const stepVal = pad.steps[step16];

    switch (pad.voice) {
      case 'kick':
        this.synthKick(filter, time, pitchShift, gateMult, pad.tone || 'punch');
        break;
      case 'snare':
        this.synthSnare(filter, time, pitchShift, gateMult, pad.tone || 'snare');
        break;
      case 'clap':
        this.synthClap(filter, time, pitchShift, gateMult);
        break;
      case 'hat':
        this.synthHat(filter, time, pitchShift, gateMult, stepVal === 2);
        break;
      case 'perc':
        this.synthPerc(filter, time, pitchShift, gateMult, step16, pad);
        break;
      case 'beat':
        // Combo drum loop: kick on 1/3, snare/clap on 2/4, subtle ghost perc
        this.synthBeatCombo(filter, time, step16, pitchShift, gateMult, stepVal);
        break;
      case 'bass':
        this.synthBass(filter, time, pad, step16, step32, pitchShift, stepDur * gateMult);
        break;
      case 'chord':
        this.synthChord(filter, time, pad, step16, step32, pitchShift, stepDur * gateMult);
        break;
      case 'arp':
      case 'lead':
        this.synthLead(filter, time, pad, step16, step32, pitchShift, stepDur * gateMult);
        break;
      case 'fx':
        this.synthFx(filter, time, pad, step16, pitchShift, stepDur * gateMult);
        break;
      default:
        this.synthLead(filter, time, pad, step16, step32, pitchShift, stepDur * gateMult);
    }
  }

  synthKick(dest, time, pitchShift, gateMult, tone) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const shift = Math.pow(2, pitchShift / 12);
    osc.type = 'sine';
    const startF = (tone === '808' ? 125 : 155) * shift;
    const endF = (tone === '808' ? 38 : 46) * shift;
    const dur = (tone === '808' ? 0.42 : 0.24) * gateMult;

    osc.frequency.setValueAtTime(startF, time);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, endF), time + 0.085);

    g.gain.setValueAtTime(0.95, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.02);

    // Subtle beater click
    const click = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    click.type = 'triangle';
    click.frequency.setValueAtTime(950 * shift, time);
    click.frequency.exponentialRampToValueAtTime(160, time + 0.02);
    cg.gain.setValueAtTime(0.32, time);
    cg.gain.exponentialRampToValueAtTime(0.001, time + 0.025);
    click.connect(cg);
    cg.connect(dest);
    click.start(time);
    click.stop(time + 0.03);
  }

  synthSnare(dest, time, pitchShift, gateMult, tone) {
    const shift = Math.pow(2, pitchShift / 12);
    const dur = (tone === 'gated' ? 0.3 : 0.18) * gateMult;

    // Noise body
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1900 * shift, time);
    bp.Q.value = 0.85;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.65, time);
    ng.gain.exponentialRampToValueAtTime(0.001, time + dur);
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(dest);
    noise.start(time);
    noise.stop(time + dur + 0.02);

    // Pitched drum shell
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210 * shift, time);
    osc.frequency.exponentialRampToValueAtTime(115 * shift, time + 0.07);
    og.gain.setValueAtTime(0.5, time);
    og.gain.exponentialRampToValueAtTime(0.001, time + 0.11 * gateMult);
    osc.connect(og);
    og.connect(dest);
    osc.start(time);
    osc.stop(time + 0.13 * gateMult);
  }

  synthClap(dest, time, pitchShift, gateMult) {
    const shift = Math.pow(2, pitchShift / 12);
    const offsets = [0, 0.011, 0.022, 0.035];
    offsets.forEach((off, idx) => {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1450 * shift, time + off);
      bp.Q.value = 1.4;
      const g = this.ctx.createGain();
      const tail = idx === offsets.length - 1 ? 0.22 * gateMult : 0.035;
      g.gain.setValueAtTime(idx === offsets.length - 1 ? 0.55 : 0.42, time + off);
      g.gain.exponentialRampToValueAtTime(0.001, time + off + tail);
      noise.connect(bp);
      bp.connect(g);
      g.connect(dest);
      noise.start(time + off);
      noise.stop(time + off + tail + 0.02);
    });
  }

  synthHat(dest, time, pitchShift, gateMult, isOpen) {
    const shift = Math.pow(2, pitchShift / 12);
    const dur = (isOpen ? 0.26 : 0.055) * gateMult;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(7200 * shift, time);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isOpen ? 0.38 : 0.28, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    noise.connect(hp);
    hp.connect(g);
    g.connect(dest);
    noise.start(time);
    noise.stop(time + dur + 0.02);
  }

  synthPerc(dest, time, pitchShift, gateMult, step16, pad) {
    const noteOffset = pad.notes ? pad.notes[step16 % pad.notes.length] : 0;
    const baseMidi = (pad.baseMidi || 60) + noteOffset + pitchShift;
    const freq = midiToFreq(baseMidi);
    const dur = 0.14 * gateMult;

    const osc = this.ctx.createOscillator();
    osc.type = pad.wave !== 'auto' ? pad.wave : 'triangle';
    osc.frequency.setValueAtTime(freq * 1.35, time);
    osc.frequency.exponentialRampToValueAtTime(freq, time + 0.04);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.45, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  synthBeatCombo(dest, time, step16, pitchShift, gateMult, stepVal) {
    if (stepVal === 1) {
      this.synthKick(dest, time, pitchShift, gateMult, 'punch');
    } else if (stepVal === 2) {
      this.synthSnare(dest, time, pitchShift, gateMult, 'snare');
    } else if (stepVal === 3) {
      this.synthHat(dest, time, pitchShift, gateMult, false);
    }
  }

  synthBass(dest, time, pad, step16, step32, pitchShift, dur) {
    const bar = Math.floor(step32 / 16);
    const notesArr = pad.notes2 && bar === 1 ? pad.notes2 : pad.notes;
    const semi = notesArr ? notesArr[step16 % notesArr.length] : 0;
    const freq = midiToFreq((pad.baseMidi || 36) + semi + pitchShift);

    const wave = pad.wave !== 'auto' ? pad.wave : (pad.synthWave || 'sawtooth');
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = wave;
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 0.5, time); // sub reinforcement

    if (pad.detune) {
      osc1.detune.setValueAtTime(pad.detune, time);
    }

    // Internal analog filter envelope
    const envFilter = this.ctx.createBiquadFilter();
    envFilter.type = 'lowpass';
    envFilter.Q.value = pad.tone === 'acid' ? 7.5 : 2.5;
    const peakCut = Math.min(pad.cutoff, pad.tone === 'acid' ? 3200 : 1400);
    envFilter.frequency.setValueAtTime(peakCut, time);
    envFilter.frequency.exponentialRampToValueAtTime(Math.max(110, peakCut * 0.25), time + dur * 0.85);

    const g = this.ctx.createGain();
    const len = Math.max(0.08, dur * 1.05);
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.56, time + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, time + len);

    osc1.connect(envFilter);
    osc2.connect(envFilter);
    envFilter.connect(g);
    g.connect(dest);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + len + 0.03);
    osc2.stop(time + len + 0.03);
  }

  synthChord(dest, time, pad, step16, step32, pitchShift, dur) {
    const bar = Math.floor(step32 / 16);
    const prog = pad.chords2 && bar === 1 ? pad.chords2 : pad.chords;
    if (!prog || !prog.length) return;
    const chordOffsets = prog[Math.floor(step16 / 4) % prog.length];

    const wave = pad.wave !== 'auto' ? pad.wave : (pad.synthWave || 'sawtooth');
    const len = Math.max(0.18, dur * (pad.tone === 'stab' ? 1.3 : 3.4));
    const attack = pad.tone === 'pad' ? 0.08 : 0.015;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.24 / Math.sqrt(chordOffsets.length), time + attack);
    g.gain.exponentialRampToValueAtTime(0.001, time + len);
    g.connect(dest);

    for (const offset of chordOffsets) {
      const f = midiToFreq((pad.baseMidi || 57) + offset + pitchShift);
      const o1 = this.ctx.createOscillator();
      o1.type = wave;
      o1.frequency.setValueAtTime(f, time);
      o1.detune.setValueAtTime(-6, time);

      const o2 = this.ctx.createOscillator();
      o2.type = wave === 'sine' ? 'triangle' : wave;
      o2.frequency.setValueAtTime(f, time);
      o2.detune.setValueAtTime(6, time);

      o1.connect(g);
      o2.connect(g);
      o1.start(time);
      o2.start(time);
      o1.stop(time + len + 0.04);
      o2.stop(time + len + 0.04);
    }
  }

  synthLead(dest, time, pad, step16, step32, pitchShift, dur) {
    const bar = Math.floor(step32 / 16);
    const notesArr = pad.notes2 && bar === 1 ? pad.notes2 : pad.notes;
    const semi = notesArr ? notesArr[step16 % notesArr.length] : 0;
    const freq = midiToFreq((pad.baseMidi || 69) + semi + pitchShift);

    const wave = pad.wave !== 'auto' ? pad.wave : (pad.synthWave || 'square');
    const len = Math.max(0.09, dur * (pad.voice === 'arp' ? 0.95 : 1.75));

    const o1 = this.ctx.createOscillator();
    o1.type = wave;
    o1.frequency.setValueAtTime(freq, time);

    const o2 = this.ctx.createOscillator();
    o2.type = pad.tone === 'bell' ? 'sine' : wave;
    o2.frequency.setValueAtTime(pad.tone === 'bell' ? freq * 2.0 : freq, time);
    o2.detune.setValueAtTime(pad.tone === 'bell' ? 0 : 9, time);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.32, time + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, time + len);

    o1.connect(g);
    o2.connect(g);
    g.connect(dest);
    o1.start(time);
    o2.start(time);
    o1.stop(time + len + 0.03);
    o2.stop(time + len + 0.03);
  }

  synthFx(dest, time, pad, step16, pitchShift, dur) {
    const shift = Math.pow(2, pitchShift / 12);
    if (pad.tone === 'riser') {
      const len = Math.max(0.45, dur * 4);
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 4.0;
      bp.frequency.setValueAtTime(300 * shift, time);
      bp.frequency.exponentialRampToValueAtTime(4800 * shift, time + len);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.01, time);
      g.gain.linearRampToValueAtTime(0.34, time + len * 0.85);
      g.gain.exponentialRampToValueAtTime(0.001, time + len);
      noise.connect(bp);
      bp.connect(g);
      g.connect(dest);
      noise.start(time);
      noise.stop(time + len + 0.03);
    } else {
      // Retro laser/coin/chime FX
      const len = 0.25;
      const osc = this.ctx.createOscillator();
      osc.type = pad.wave !== 'auto' ? pad.wave : 'square';
      const base = midiToFreq((pad.baseMidi || 76) + pitchShift);
      osc.frequency.setValueAtTime(base * 1.5, time);
      osc.frequency.exponentialRampToValueAtTime(base * 0.5, time + len);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.28, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + len);
      osc.connect(g);
      g.connect(dest);
      osc.start(time);
      osc.stop(time + len + 0.02);
    }
  }

  getFrequencyData() {
    if (!this.analyser) return null;
    this.analyser.getByteFrequencyData(this.freqData);
    return this.freqData;
  }

  // WAV Recording (Stereo 16-bit PCM)
  startRecording() {
    this.ensureContext();
    if (this.isRecording) return;
    this.recBuffersL = [];
    this.recBuffersR = [];
    this.isRecording = true;

    this.recNode = this.ctx.createScriptProcessor(4096, 2, 2);
    this.recNode.onaudioprocess = (e) => {
      if (!this.isRecording) return;
      this.recBuffersL.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      this.recBuffersR.push(new Float32Array(e.inputBuffer.getChannelData(1)));
    };
    this.masterGain.connect(this.recNode);
    this.recNode.connect(this.ctx.destination);
  }

  stopRecordingAndExportWav(filename = 'groove8x8-soundtrack.wav') {
    if (!this.isRecording) return null;
    this.isRecording = false;
    if (this.recNode) {
      this.masterGain.disconnect(this.recNode);
      this.recNode.disconnect();
      this.recNode = null;
    }

    const totalLen = this.recBuffersL.reduce((acc, b) => acc + b.length, 0);
    if (totalLen === 0) return null;

    const wavBuffer = this.encodeWav(this.recBuffersL, this.recBuffersR, totalLen, this.ctx.sampleRate);
    const blob = new Blob([wavBuffer], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return blob.size;
  }

  encodeWav(bufL, bufR, totalSamples, sampleRate) {
    const buffer = new ArrayBuffer(44 + totalSamples * 4);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + totalSamples * 4, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 2, true); // stereo
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 4, true);
    view.setUint16(32, 4, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, totalSamples * 4, true);

    let offset = 44;
    for (let i = 0; i < bufL.length; i++) {
      const l = bufL[i];
      const r = bufR[i];
      for (let j = 0; j < l.length; j++) {
        const sL = Math.max(-1, Math.min(1, l[j]));
        const sR = Math.max(-1, Math.min(1, r[j]));
        view.setInt16(offset, sL < 0 ? sL * 0x8000 : sL * 0x7fff, true);
        view.setInt16(offset + 2, sR < 0 ? sR * 0x8000 : sR * 0x7fff, true);
        offset += 4;
      }
    }
    return buffer;
  }
}
