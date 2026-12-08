import { GENRES, PAD_KEYS } from './genres.js';
import { GrooveAudioEngine } from './audio-engine.js';
import {
  computeFrequencyBands,
  renderMasterSpectrum,
  renderPadDither,
  renderBrandLogo,
  FREQ_BANDS,
} from './dither.js';

const STORAGE_KEY = 'groove8x8_custom_pads_v1';

class GrooveBoardApp {
  constructor() {
    this.engine = new GrooveAudioEngine();
    this.currentGenreIndex = 0;
    this.selectedPadId = null;
    this.editSelectMode = false;
    this.paletteKey = 'phosphor';
    this.ditherStyle = 'spectrum';
    this.ditherDensity = '16x8';
    this.currentStep16 = 0;
    this.savedCustomizations = this.loadCustomizations();

    this.padCanvases = new Map();
    this.padElements = new Map();

    this.cacheDom();
    this.bindGlobalEvents();
    this.buildStepPips();
    this.renderGenreTabs();
    this.loadGenre(0);
    this.startRenderLoop();
  }

  cacheDom() {
    this.brandCanvas = document.getElementById('brandDitherCanvas');
    this.masterSpectrumCanvas = document.getElementById('masterSpectrumCanvas');
    this.activeLayersBadge = document.getElementById('activeLayersBadge');

    this.playStopBtn = document.getElementById('playStopBtn');
    this.playStopLabel = document.getElementById('playStopLabel');
    this.clearAllBtn = document.getElementById('clearAllBtn');
    this.recordWavBtn = document.getElementById('recordWavBtn');
    this.recordLabel = document.getElementById('recordLabel');

    this.bpmSlider = document.getElementById('bpmSlider');
    this.bpmVal = document.getElementById('bpmVal');
    this.swingSlider = document.getElementById('swingSlider');
    this.swingVal = document.getElementById('swingVal');
    this.masterVolSlider = document.getElementById('masterVolSlider');
    this.masterVolVal = document.getElementById('masterVolVal');

    this.genreTabsEl = document.getElementById('genreTabs');
    this.genreKeyBadge = document.getElementById('genreKeyBadge');
    this.stepIndicatorsEl = document.getElementById('stepIndicators');

    this.padGridEl = document.getElementById('padGrid');
    this.stemControlsEl = document.getElementById('stemControls');
    this.randomJamBtn = document.getElementById('randomJamBtn');
    this.editSelectToggleBtn = document.getElementById('editSelectToggleBtn');

    this.djFilterSlider = document.getElementById('djFilterSlider');
    this.djFilterVal = document.getElementById('djFilterVal');
    this.toggleGridEl = document.getElementById('toggleGrid');
    this.paletteSwitcherEl = document.getElementById('paletteSwitcher');
    this.ditherStyleSwitcherEl = document.getElementById('ditherStyleSwitcher');
    this.ditherDensitySwitcherEl = document.getElementById('ditherDensitySwitcher');

    // Inspector
    this.inspTitle = document.getElementById('inspTitle');
    this.inspTriggerBtn = document.getElementById('inspTriggerBtn');
    this.inspResetBtn = document.getElementById('inspResetBtn');
    this.inspDitherCanvas = document.getElementById('inspDitherCanvas');
    this.inspCat = document.getElementById('inspCat');
    this.inspFreqBand = document.getElementById('inspFreqBand');
    this.inspKey = document.getElementById('inspKey');
    this.inspNameInput = document.getElementById('inspNameInput');

    this.inspPlayModeEl = document.getElementById('inspPlayMode');
    this.inspWaveOverrideEl = document.getElementById('inspWaveOverride');

    this.inspVol = document.getElementById('inspVol');
    this.inspVolVal = document.getElementById('inspVolVal');
    this.inspPitch = document.getElementById('inspPitch');
    this.inspPitchVal = document.getElementById('inspPitchVal');
    this.inspCutoff = document.getElementById('inspCutoff');
    this.inspCutoffVal = document.getElementById('inspCutoffVal');
    this.inspRes = document.getElementById('inspRes');
    this.inspResVal = document.getElementById('inspResVal');
    this.inspPan = document.getElementById('inspPan');
    this.inspPanVal = document.getElementById('inspPanVal');
    this.inspGate = document.getElementById('inspGate');
    this.inspGateVal = document.getElementById('inspGateVal');

    this.inspSendReverb = document.getElementById('inspSendReverb');
    this.inspSendDelay = document.getElementById('inspSendDelay');
    this.inspSendCrush = document.getElementById('inspSendCrush');
    this.inspSendSidechain = document.getElementById('inspSendSidechain');
    this.inspPadMute = document.getElementById('inspPadMute');
    this.inspPadSolo = document.getElementById('inspPadSolo');

    this.inspStepGrid = document.getElementById('inspStepGrid');
    this.seqFillBtn = document.getElementById('seqFillBtn');
    this.seqRandomBtn = document.getElementById('seqRandomBtn');
    this.seqClearBtn = document.getElementById('seqClearBtn');
    this.statusMessage = document.getElementById('statusMessage');
  }

  loadCustomizations() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  savePadCustomization(pad) {
    this.savedCustomizations[pad.id] = {
      name: pad.name,
      playMode: pad.playMode,
      wave: pad.wave,
      volume: pad.volume,
      pitch: pad.pitch,
      cutoff: pad.cutoff,
      resonance: pad.resonance,
      pan: pad.pan,
      gate: pad.gate,
      sendReverb: pad.sendReverb,
      sendDelay: pad.sendDelay,
      sendCrush: pad.sendCrush,
      sendSidechain: pad.sendSidechain,
      steps: [...pad.steps],
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.savedCustomizations));
    } catch {
      // Ignore storage quota errors
    }
  }

  applySavedCustomization(pad) {
    const saved = this.savedCustomizations[pad.id];
    if (!saved) return pad;
    return {
      ...pad,
      ...saved,
      steps: Array.isArray(saved.steps) ? [...saved.steps] : [...pad.steps],
    };
  }

  setStatus(msg) {
    this.statusMessage.textContent = msg;
  }

  buildStepPips() {
    this.stepIndicatorsEl.innerHTML = '';
    this.stepPips = [];
    for (let i = 0; i < 16; i++) {
      const pip = document.createElement('div');
      pip.className = 'step-pip' + (i % 4 === 0 ? ' beat' : '');
      this.stepIndicatorsEl.appendChild(pip);
      this.stepPips.push(pip);
    }
  }

  renderGenreTabs() {
    this.genreTabsEl.innerHTML = '';
    GENRES.forEach((genre, idx) => {
      const btn = document.createElement('button');
      btn.className = 'genre-tab' + (idx === this.currentGenreIndex ? ' active' : '');
      btn.innerHTML = `<span>${genre.name}</span><span class="g-bpm">${genre.bpm}</span>`;
      btn.addEventListener('click', () => this.loadGenre(idx));
      this.genreTabsEl.appendChild(btn);
    });
  }

  loadGenre(idx) {
    this.engine.clearAllPads();
    this.currentGenreIndex = idx;
    const genre = GENRES[idx];

    // Deep clone genre pads + apply saved tweaks
    const pads = genre.pads.map((p) => this.applySavedCustomization({
      ...p,
      steps: [...p.steps],
      notes: p.notes ? [...p.notes] : null,
      notes2: p.notes2 ? [...p.notes2] : null,
      chords: p.chords ? p.chords.map((c) => [...c]) : null,
      chords2: p.chords2 ? p.chords2.map((c) => [...c]) : null,
    }));

    this.engine.loadGenrePads(pads);
    this.engine.setBpm(genre.bpm);
    this.engine.setSwing(genre.swing);

    this.bpmSlider.value = genre.bpm;
    this.bpmVal.textContent = genre.bpm;
    this.swingSlider.value = genre.swing;
    this.swingVal.textContent = `${genre.swing}%`;
    this.genreKeyBadge.textContent = `KEY: ${genre.keyLabel}`;

    this.renderGenreTabs();
    this.renderPadGrid();
    this.selectPad(pads[0].id);
    this.updateTransportUi();
    this.setStatus(`LOADED ${genre.name} (${genre.bpm} BPM · ${genre.keyLabel}) — TAP PADS TO LAYER`);
  }

  renderPadGrid() {
    this.padGridEl.innerHTML = '';
    this.padCanvases.clear();
    this.padElements.clear();

    this.engine.pads.forEach((pad, index) => {
      const btn = document.createElement('div');
      btn.className = 'pad-btn';
      btn.dataset.cat = pad.category;
      btn.dataset.padId = pad.id;
      btn.setAttribute('role', 'button');
      btn.setAttribute('tabindex', '0');

      const keyChar = PAD_KEYS[index] || '';

      btn.innerHTML = `
        <div class="pad-top">
          <span class="pad-key">${keyChar}</span>
          <span class="pad-mode-tag">${pad.playMode.toUpperCase()}</span>
          <button class="pad-edit-btn" type="button" title="Customize Pad">⚙</button>
        </div>
        <div class="pad-dither-wrap">
          <canvas class="pad-dither-canvas" width="16" height="16"></canvas>
          <div class="pad-freq-info">
            <span class="pad-freq-hz">${pad.freqLabel}</span>
            <span class="pad-freq-hz">${pad.category.toUpperCase()}</span>
          </div>
        </div>
        <div class="pad-bottom">
          <div class="pad-title">${pad.name}</div>
          <div class="pad-sub">
            <span>VOL ${pad.volume}%</span>
            <span>${pad.pitch >= 0 ? `+${pad.pitch}` : pad.pitch}st</span>
          </div>
        </div>
      `;

      const editBtn = btn.querySelector('.pad-edit-btn');
      editBtn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      });
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectPad(pad.id);
        this.setStatus(`CUSTOMIZING: ${pad.name}`);
      });

      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.selectPad(pad.id);
        this.setStatus(`CUSTOMIZING: ${pad.name}`);
      });

      btn.addEventListener('pointerdown', (e) => {
        if (e.button === 2) return;
        this.selectPad(pad.id);
        if (this.editSelectMode || e.shiftKey) {
          this.setStatus(`SELECTED FOR EDIT: ${pad.name}`);
          return;
        }
        this.engine.pressPad(pad.id, true);
        this.updateTransportUi();
      });

      btn.addEventListener('pointerup', () => {
        const effHold = this.engine.toggles.holdMode || pad.playMode === 'hold';
        if (effHold && !this.editSelectMode) {
          this.engine.pressPad(pad.id, false);
          this.updateTransportUi();
        }
      });

      btn.addEventListener('pointerleave', () => {
        const effHold = this.engine.toggles.holdMode || pad.playMode === 'hold';
        const rt = this.engine.padRuntime.get(pad.id);
        if (effHold && rt && rt.active) {
          this.engine.pressPad(pad.id, false);
          this.updateTransportUi();
        }
      });

      const canvas = btn.querySelector('.pad-dither-canvas');
      this.padCanvases.set(pad.id, canvas);
      this.padElements.set(pad.id, btn);
      this.padGridEl.appendChild(btn);
    });

    this.refreshPadStates();
  }

  refreshPadStates() {
    let activeCount = 0;
    for (const pad of this.engine.pads) {
      const el = this.padElements.get(pad.id);
      const rt = this.engine.padRuntime.get(pad.id);
      if (!el || !rt) continue;

      if (rt.active) activeCount++;
      el.classList.toggle('active', rt.active);
      el.classList.toggle('queued', rt.queued);
      el.classList.toggle('selected', pad.id === this.selectedPadId);
      el.classList.toggle('muted-pad', pad.muted);

      const modeTag = el.querySelector('.pad-mode-tag');
      if (modeTag) {
        modeTag.textContent = rt.queued ? 'QUEUED' : pad.playMode.toUpperCase();
      }
      const titleEl = el.querySelector('.pad-title');
      if (titleEl) titleEl.textContent = pad.name;
      const subEl = el.querySelector('.pad-sub');
      if (subEl) {
        subEl.innerHTML = `<span>VOL ${pad.volume}%</span><span>${pad.pitch >= 0 ? `+${pad.pitch}` : pad.pitch}st</span>`;
      }
    }

    this.activeLayersBadge.textContent = `${activeCount} LAYER${activeCount === 1 ? '' : 'S'}`;
  }

  selectPad(padId) {
    this.selectedPadId = padId;
    this.refreshPadStates();
    this.populateInspector();
  }

  getSelectedPad() {
    return this.engine.pads.find((p) => p.id === this.selectedPadId) || null;
  }

  populateInspector() {
    const pad = this.getSelectedPad();
    if (!pad) return;

    const genre = GENRES[this.currentGenreIndex];
    this.inspTitle.textContent = pad.name;
    this.inspCat.textContent = pad.category.toUpperCase();
    this.inspFreqBand.textContent = pad.freqLabel;
    this.inspKey.textContent = genre.keyLabel;
    this.inspNameInput.value = pad.name;

    this.inspPlayModeEl.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === pad.playMode);
    });
    this.inspWaveOverrideEl.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.wave === pad.wave);
    });

    this.inspVol.value = pad.volume;
    this.inspVolVal.textContent = `${pad.volume}%`;
    this.inspPitch.value = pad.pitch;
    this.inspPitchVal.textContent = `${pad.pitch >= 0 ? '+' : ''}${pad.pitch} st`;
    this.inspCutoff.value = pad.cutoff;
    this.inspCutoffVal.textContent = `${pad.cutoff} Hz`;
    this.inspRes.value = pad.resonance;
    this.inspResVal.textContent = `${pad.resonance}`;
    this.inspPan.value = pad.pan;
    this.inspPanVal.textContent = pad.pan === 0 ? 'CENTER' : pad.pan < 0 ? `L ${Math.abs(pad.pan)}` : `R ${pad.pan}`;
    this.inspGate.value = pad.gate;
    this.inspGateVal.textContent = `${pad.gate}%`;

    this.inspSendReverb.classList.toggle('active', pad.sendReverb);
    this.inspSendDelay.classList.toggle('active', pad.sendDelay);
    this.inspSendCrush.classList.toggle('active', pad.sendCrush);
    this.inspSendSidechain.classList.toggle('active', pad.sendSidechain);
    this.inspPadMute.classList.toggle('active', pad.muted);
    this.inspPadSolo.classList.toggle('active', pad.solo);

    this.renderInspectorStepGrid(pad);
  }

  renderInspectorStepGrid(pad) {
    this.inspStepGrid.innerHTML = '';
    pad.steps.forEach((val, idx) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'seq-step' + (idx % 4 === 0 ? ' beat-start' : '') + (val > 0 ? ' on' : '');
      cell.textContent = idx + 1;
      cell.addEventListener('click', () => {
        pad.steps[idx] = pad.steps[idx] > 0 ? 0 : 1;
        this.savePadCustomization(pad);
        this.renderInspectorStepGrid(pad);
      });
      this.inspStepGrid.appendChild(cell);
    });
  }

  updateTransportUi() {
    const playing = this.engine.isPlaying;
    this.playStopBtn.classList.toggle('playing', playing);
    this.playStopLabel.textContent = playing ? 'STOP' : 'PLAY';
    this.refreshPadStates();
  }

  bindGlobalEvents() {
    this.engine.onStep = (step16, active) => {
      this.currentStep16 = step16;
      this.stepPips.forEach((pip, i) => {
        pip.classList.toggle('now', active && i === step16);
      });
      const stepCells = this.inspStepGrid.querySelectorAll('.seq-step');
      stepCells.forEach((c, i) => {
        c.classList.toggle('playhead', active && i === step16);
      });
    };

    this.engine.onPadStateChange = () => {
      this.updateTransportUi();
    };

    this.playStopBtn.addEventListener('click', () => {
      this.engine.ensureContext();
      if (this.engine.isPlaying) {
        this.engine.stopTransport();
      } else {
        const anyActive = Array.from(this.engine.padRuntime.values()).some((r) => r.active);
        if (!anyActive) {
          this.triggerAutoGroove();
          return;
        }
        this.engine.startTransport();
      }
      this.updateTransportUi();
    });

    this.clearAllBtn.addEventListener('click', () => {
      this.engine.clearAllPads();
      this.updateTransportUi();
      this.setStatus('CLEARED ALL LAYERS');
    });

    this.recordWavBtn.addEventListener('click', () => {
      if (!this.engine.isRecording) {
        this.engine.startRecording();
        this.recordWavBtn.classList.add('recording');
        this.recordLabel.textContent = 'SAVE WAV';
        this.setStatus('RECORDING SOUNDTRACK... PRESS SAVE WAV TO EXPORT');
      } else {
        const genre = GENRES[this.currentGenreIndex];
        const bytes = this.engine.stopRecordingAndExportWav(`${genre.id}-groove8x8.wav`);
        this.recordWavBtn.classList.remove('recording');
        this.recordLabel.textContent = 'REC WAV';
        if (bytes) {
          this.setStatus(`EXPORTED ${genre.id}-groove8x8.wav (${Math.round(bytes / 1024)} KB)`);
        } else {
          this.setStatus('RECORDING CANCELLED (EMPTY BUFFER)');
        }
      }
    });

    this.bpmSlider.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      this.engine.setBpm(v);
      this.bpmVal.textContent = v;
    });

    this.swingSlider.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      this.engine.setSwing(v);
      this.swingVal.textContent = `${v}%`;
    });

    this.masterVolSlider.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      this.engine.setMasterVolume(v);
      this.masterVolVal.textContent = `${v}%`;
    });

    this.djFilterSlider.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      this.engine.ensureContext();
      this.engine.setDjFilter(v);
      this.djFilterVal.textContent = Math.abs(v) < 5 ? 'FLAT' : v < 0 ? `LPF ${v}` : `HPF +${v}`;
    });

    this.randomJamBtn.addEventListener('click', () => this.triggerAutoGroove());

    this.editSelectToggleBtn.addEventListener('click', () => {
      this.editSelectMode = !this.editSelectMode;
      this.editSelectToggleBtn.classList.toggle('active', this.editSelectMode);
      this.editSelectToggleBtn.textContent = `EDIT MODE: ${this.editSelectMode ? 'ON' : 'OFF'}`;
      this.setStatus(this.editSelectMode ? 'EDIT MODE ON — CLICK PADS TO ADJUST WITHOUT TRIGGERING' : 'JAM MODE — CLICK PADS TO PLAY & LAYER');
    });

    // Stem Bus Mute / Solo
    this.stemControlsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const cat = btn.dataset.cat;
      const action = btn.dataset.action;
      if (!cat || !this.engine.stems[cat]) return;

      this.engine.ensureContext();
      if (action === 'mute') {
        this.engine.stems[cat].muted = !this.engine.stems[cat].muted;
        const isMuted = this.engine.stems[cat].muted;
        btn.classList.toggle('active', !isMuted);
        btn.classList.toggle('muted', isMuted);
        btn.textContent = isMuted ? 'MUTE' : 'ON';
      } else if (action === 'solo') {
        this.engine.stems[cat].solo = !this.engine.stems[cat].solo;
        btn.classList.toggle('active', this.engine.stems[cat].solo);
      }
      this.engine.updateStemGains();
    });

    // Hardware Toggle Bank
    this.toggleGridEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.hw-toggle');
      if (!btn) return;
      const key = btn.dataset.toggle;
      if (!key) return;

      if (key === 'scanlines') {
        const on = document.body.classList.toggle('scanlines-on');
        btn.classList.toggle('active', on);
        document.getElementById('state-scanlines').textContent = on ? 'ON' : 'OFF';
        return;
      }

      this.engine.ensureContext();
      const next = !this.engine.toggles[key];
      this.engine.setToggle(key, next);
      btn.classList.toggle('active', next);

      const labelMap = {
        quantize: next ? 'BAR Q' : 'PHASE',
        holdMode: next ? 'HOLD' : 'LATCH',
        sidechain: next ? 'PUMP' : 'OFF',
        reverb: next ? 'ON' : 'OFF',
        delay: next ? 'SYNC' : 'OFF',
        bitcrush: next ? 'CRUSH' : 'OFF',
        tapeWarmth: next ? 'WARM' : 'CLEAN',
        vinylNoise: next ? 'DUST' : 'OFF',
        leadOctave: next ? '+1 OCT' : 'NORM',
        halfTime: next ? '0.5X' : '1X',
        metronome: next ? 'CLICK' : 'OFF',
      };
      const stateEl = document.getElementById(`state-${key}`);
      if (stateEl) stateEl.textContent = labelMap[key] || (next ? 'ON' : 'OFF');
      this.setStatus(`TOGGLE ${key.toUpperCase()}: ${labelMap[key] || next}`);
    });

    // Dither Palette & Style Switchers
    this.paletteSwitcherEl.addEventListener('click', (e) => {
      const pill = e.target.closest('.pill');
      if (!pill) return;
      this.paletteKey = pill.dataset.palette;
      document.body.classList.remove('theme-phosphor', 'theme-dmg', 'theme-vapor', 'theme-c64', 'theme-mono');
      document.body.classList.add(`theme-${this.paletteKey}`);
      this.paletteSwitcherEl.querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === pill));
    });

    this.ditherStyleSwitcherEl.addEventListener('click', (e) => {
      const pill = e.target.closest('.pill');
      if (!pill) return;
      this.ditherStyle = pill.dataset.dstyle;
      this.ditherStyleSwitcherEl.querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === pill));
    });

    this.ditherDensitySwitcherEl.addEventListener('click', (e) => {
      const pill = e.target.closest('.pill');
      if (!pill) return;
      this.ditherDensity = pill.dataset.density;
      this.ditherDensitySwitcherEl.querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p === pill));
    });

    // Inspector Bindings
    this.inspTriggerBtn.addEventListener('click', () => {
      const pad = this.getSelectedPad();
      if (pad) {
        this.engine.pressPad(pad.id, true);
        this.updateTransportUi();
      }
    });

    this.inspResetBtn.addEventListener('click', () => {
      const pad = this.getSelectedPad();
      if (!pad) return;
      delete this.savedCustomizations[pad.id];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.savedCustomizations));
      const orig = GENRES[this.currentGenreIndex].pads.find((p) => p.id === pad.id);
      if (orig) {
        Object.assign(pad, {
          ...orig,
          steps: [...orig.steps],
        });
      }
      this.populateInspector();
      this.refreshPadStates();
      this.setStatus(`RESET ${pad.name} TO DEFAULT`);
    });

    this.inspNameInput.addEventListener('input', (e) => {
      const pad = this.getSelectedPad();
      if (!pad) return;
      pad.name = e.target.value.toUpperCase() || 'PAD';
      this.inspTitle.textContent = pad.name;
      this.savePadCustomization(pad);
      this.refreshPadStates();
    });

    this.inspPlayModeEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      const pad = this.getSelectedPad();
      if (!btn || !pad) return;
      pad.playMode = btn.dataset.mode;
      this.savePadCustomization(pad);
      this.populateInspector();
      this.refreshPadStates();
    });

    this.inspWaveOverrideEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      const pad = this.getSelectedPad();
      if (!btn || !pad) return;
      pad.wave = btn.dataset.wave;
      this.savePadCustomization(pad);
      this.populateInspector();
    });

    const bindSlider = (el, prop, formatFn, outEl) => {
      el.addEventListener('input', (e) => {
        const pad = this.getSelectedPad();
        if (!pad) return;
        pad[prop] = Number(e.target.value);
        outEl.textContent = formatFn(pad[prop]);
        this.savePadCustomization(pad);
        this.refreshPadStates();
      });
    };

    bindSlider(this.inspVol, 'volume', (v) => `${v}%`, this.inspVolVal);
    bindSlider(this.inspPitch, 'pitch', (v) => `${v >= 0 ? '+' : ''}${v} st`, this.inspPitchVal);
    bindSlider(this.inspCutoff, 'cutoff', (v) => `${v} Hz`, this.inspCutoffVal);
    bindSlider(this.inspRes, 'resonance', (v) => `${v}`, this.inspResVal);
    bindSlider(this.inspPan, 'pan', (v) => (v === 0 ? 'CENTER' : v < 0 ? `L ${Math.abs(v)}` : `R ${v}`), this.inspPanVal);
    bindSlider(this.inspGate, 'gate', (v) => `${v}%`, this.inspGateVal);

    const bindPadToggle = (btn, prop) => {
      btn.addEventListener('click', () => {
        const pad = this.getSelectedPad();
        if (!pad) return;
        pad[prop] = !pad[prop];
        btn.classList.toggle('active', pad[prop]);
        if (prop !== 'muted' && prop !== 'solo') {
          this.savePadCustomization(pad);
        }
        this.refreshPadStates();
      });
    };

    bindPadToggle(this.inspSendReverb, 'sendReverb');
    bindPadToggle(this.inspSendDelay, 'sendDelay');
    bindPadToggle(this.inspSendCrush, 'sendCrush');
    bindPadToggle(this.inspSendSidechain, 'sendSidechain');
    bindPadToggle(this.inspPadMute, 'muted');
    bindPadToggle(this.inspPadSolo, 'solo');

    this.seqFillBtn.addEventListener('click', () => {
      const pad = this.getSelectedPad();
      if (!pad) return;
      pad.steps = pad.steps.map((_, i) => (i % 2 === 0 ? 1 : 0));
      this.savePadCustomization(pad);
      this.renderInspectorStepGrid(pad);
    });

    this.seqRandomBtn.addEventListener('click', () => {
      const pad = this.getSelectedPad();
      if (!pad) return;
      pad.steps = pad.steps.map((_, i) => (i % 4 === 0 || Math.random() < 0.35 ? 1 : 0));
      this.savePadCustomization(pad);
      this.renderInspectorStepGrid(pad);
    });

    this.seqClearBtn.addEventListener('click', () => {
      const pad = this.getSelectedPad();
      if (!pad) return;
      pad.steps = pad.steps.map(() => 0);
      this.savePadCustomization(pad);
      this.renderInspectorStepGrid(pad);
    });

    // Keyboard Jamming
    window.addEventListener('keydown', (e) => {
      if ((e.target.tagName === 'INPUT' && e.target.type !== 'range') || e.repeat) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.playStopBtn.click();
        return;
      }
      if (e.code === 'Escape') {
        this.clearAllBtn.click();
        return;
      }

      const key = e.key.toUpperCase();
      const idx = PAD_KEYS.indexOf(key);
      if (idx !== -1 && this.engine.pads[idx]) {
        const pad = this.engine.pads[idx];
        this.selectPad(pad.id);
        this.engine.pressPad(pad.id, true);
        this.updateTransportUi();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
      const key = e.key.toUpperCase();
      const idx = PAD_KEYS.indexOf(key);
      if (idx !== -1 && this.engine.pads[idx]) {
        const pad = this.engine.pads[idx];
        const effHold = this.engine.toggles.holdMode || pad.playMode === 'hold';
        if (effHold) {
          this.engine.pressPad(pad.id, false);
          this.updateTransportUi();
        }
      }
    });
  }

  triggerAutoGroove() {
    this.engine.ensureContext();
    const genre = GENRES[this.currentGenreIndex];
    this.engine.clearAllPads();

    // Pick 1-2 drums, 1 bass, 1 chord, 1 lead for a balanced layered soundtrack
    const drums = this.engine.pads.filter((p) => p.category === 'drum' && p.playMode === 'loop');
    const basses = this.engine.pads.filter((p) => p.category === 'bass' && p.playMode === 'loop');
    const chords = this.engine.pads.filter((p) => p.category === 'chord' && p.playMode === 'loop');
    const leads = this.engine.pads.filter((p) => p.category === 'lead' && p.playMode === 'loop');

    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    const chosen = [
      pick(drums),
      drums[2] || pick(drums),
      pick(basses),
      pick(chords),
      pick(leads),
    ].filter(Boolean);

    for (const p of chosen) {
      const rt = this.engine.padRuntime.get(p.id);
      if (rt) rt.active = true;
    }

    this.engine.startTransport();
    this.updateTransportUi();
    this.setStatus(`AUTO GROOVE ACTIVE ON ${genre.name} — CLICK MORE PADS TO LAYER!`);
  }

  startRenderLoop() {
    const loop = (nowMs) => {
      const t = nowMs / 1000;
      const freqData = this.engine.getFrequencyData();
      const sr = this.engine.ctx ? this.engine.ctx.sampleRate : 44100;
      const fftSize = this.engine.analyser ? this.engine.analyser.fftSize : 2048;
      const bands = computeFrequencyBands(freqData, sr, fftSize);

      // Brand animated 8x8 dither badge
      renderBrandLogo(this.brandCanvas, this.paletteKey, t);

      // Master 8x8 per-frequency-band spectrum
      renderMasterSpectrum(this.masterSpectrumCanvas, bands, this.paletteKey);

      // Pad dither density presets
      let padCols = 16;
      let padRows = 8;
      let padCell = 12;
      if (this.ditherDensity === '8x8') {
        padCols = 8;
        padRows = 8;
        padCell = 16;
      } else if (this.ditherDensity === '24x12') {
        padCols = 24;
        padRows = 12;
        padCell = 8;
      }

      // Per-pad 8x8 frequency-reactive dither canvases
      for (const pad of this.engine.pads) {
        const rt = this.engine.padRuntime.get(pad.id);
        const canvas = this.padCanvases.get(pad.id);
        if (!rt || !canvas) continue;

        // Smooth decay of pad trigger envelope
        rt.energy *= 0.89;
        if (rt.energy < 0.01) rt.energy = 0;

        renderPadDither(canvas, {
          category: pad.category,
          energy: rt.energy,
          active: rt.active,
          bandIndex: pad.bandIndex,
          bands,
          style: this.ditherStyle,
          paletteKey: this.paletteKey,
          time: t,
          cols: padCols,
          rows: padRows,
          cellSize: padCell,
        });
      }

      // Selected pad large inspector preview (chunky 8x8 or 16x16 Bayer matrix)
      const selPad = this.getSelectedPad();
      if (selPad && this.inspDitherCanvas) {
        const rt = this.engine.padRuntime.get(selPad.id) || { energy: 0, active: false };
        const inspSize = this.ditherDensity === '8x8' ? 8 : 16;
        const inspCell = this.ditherDensity === '8x8' ? 16 : 8;
        renderPadDither(this.inspDitherCanvas, {
          category: selPad.category,
          energy: rt.energy,
          active: rt.active,
          bandIndex: selPad.bandIndex,
          bands,
          style: this.ditherStyle,
          paletteKey: this.paletteKey,
          time: t,
          cols: inspSize,
          rows: inspSize,
          cellSize: inspCell,
        });
      }

      requestAnimationFrame(loop);
    };

    requestAnimationFrame(loop);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.grooveApp = new GrooveBoardApp();
});
