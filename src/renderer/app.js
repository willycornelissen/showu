(function () {
  'use strict';

  const MathLib = window.ShowUMath;

  const state = {
    mode: 'idle', // 'idle' | 'countdown' | 'recording' | 'paused' | 'exporting' | 'saved'
    outputDir: '',
    desktopDir: '',
    quality: '1080p',
    fps: 30,
    camEnabled: true,
    micEnabled: true,
    camMirror: true,
    bubbleSize: 'M',
    bubbleNormX: 0,
    bubbleNormY: 1,
    ringStyle: 'white',
    minimizeOnRecord: true,
    countdownEnabled: true,

    screenStream: null,
    camStream: null,
    micStream: null,
    audioCtx: null,
    audioGain: null,
    audioAnalyser: null,
    audioDest: null,

    selectedCamId: '',
    selectedMicId: '',

    hoverBubble: false,
    draggingBubble: false,
    dragOffsetX: 0,
    dragOffsetY: 0,

    sessionId: null,
    mediaRecorder: null,
    recordedMimeType: '',
    chunkQueue: Promise.resolve(),
    hasAudioTrack: false,

    activeElapsedMs: 0,
    lastResumeTs: 0,
    timerInterval: null,
    countdownTimer: null,

    lastSavedResult: null,
    lastBubbleGeom: null,
  };

  const els = {
    screenVideo: document.getElementById('screen-video'),
    camVideo: document.getElementById('cam-video'),
    canvas: document.getElementById('preview-canvas'),
    emptyOverlay: document.getElementById('empty-screen-overlay'),
    dragHint: document.getElementById('drag-hint'),
    countdownOverlay: document.getElementById('countdown-overlay'),
    countdownNumber: document.getElementById('countdown-number'),

    statusPill: document.getElementById('status-pill'),
    statusText: document.getElementById('status-text'),
    outputDirLabel: document.getElementById('output-dir-label'),
    btnOutputDir: document.getElementById('btn-output-dir'),

    btnChooseScreenHero: document.getElementById('btn-choose-screen-hero'),
    btnSelectScreen: document.getElementById('btn-select-screen'),
    screenStatusBadge: document.getElementById('screen-status-badge'),
    screenResInfo: document.getElementById('screen-resolution-info'),

    dockIdle: document.getElementById('dock-idle'),
    dockRecording: document.getElementById('dock-recording'),
    btnQuickCam: document.getElementById('btn-quick-cam'),
    btnQuickMic: document.getElementById('btn-quick-mic'),
    btnStartRecording: document.getElementById('btn-start-recording'),

    recLiveDot: document.getElementById('rec-live-dot'),
    recTimer: document.getElementById('rec-timer'),
    btnLiveCam: document.getElementById('btn-live-cam'),
    btnLiveMic: document.getElementById('btn-live-mic'),
    btnPauseResume: document.getElementById('btn-pause-resume'),
    btnStopSave: document.getElementById('btn-stop-save'),
    btnDiscard: document.getElementById('btn-discard'),
    btnCancelCountdown: document.getElementById('btn-cancel-countdown'),

    chkCamEnabled: document.getElementById('chk-cam-enabled'),
    camSettingsBody: document.getElementById('cam-settings-body'),
    selectCam: document.getElementById('select-cam'),
    camMessage: document.getElementById('cam-message'),
    chkCamMirror: document.getElementById('chk-cam-mirror'),

    chkMicEnabled: document.getElementById('chk-mic-enabled'),
    selectMic: document.getElementById('select-mic'),
    micMessage: document.getElementById('mic-message'),
    micMeterFill: document.getElementById('mic-meter-fill'),

    selectQuality: document.getElementById('select-quality'),
    selectFps: document.getElementById('select-fps'),
    chkMinimize: document.getElementById('chk-minimize'),
    chkCountdown: document.getElementById('chk-countdown'),

    modalSourcePicker: document.getElementById('modal-source-picker'),
    btnCloseSourcePicker: document.getElementById('btn-close-source-picker'),
    sourceGrid: document.getElementById('source-grid'),

    modalExporting: document.getElementById('modal-exporting'),
    exportProgressBar: document.getElementById('export-progress-bar'),
    exportProgressText: document.getElementById('export-progress-text'),

    modalSaved: document.getElementById('modal-saved'),
    savedPathText: document.getElementById('saved-path-text'),
    savedFilename: document.getElementById('saved-filename'),
    savedSize: document.getElementById('saved-size'),
    savedDuration: document.getElementById('saved-duration'),
    savedPreview: document.getElementById('saved-preview'),
    btnOpenVideo: document.getElementById('btn-open-video'),
    btnShowFolder: document.getElementById('btn-show-folder'),
    btnCopyPath: document.getElementById('btn-copy-path'),
    btnRecordAnother: document.getElementById('btn-record-another'),

    toastContainer: document.getElementById('toast-container'),
  };

  const ctx = els.canvas.getContext('2d', { alpha: false });
  let activeSourcePickerRequestId = null;
  let renderWorker = null;

  function showToast(message, isError = false) {
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function formatFileSize(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${b} B`;
    const kb = b / 1024;
    if (kb < 1024) return `${kb.toFixed(1)} KB`;
    const mb = kb / 1024;
    if (mb < 1024) return `${mb.toFixed(1)} MB`;
    return `${(mb / 1024).toFixed(2)} GB`;
  }

  function getActiveElapsedSec() {
    if (state.mode === 'recording') {
      return (state.activeElapsedMs + (Date.now() - state.lastResumeTs)) / 1000;
    }
    return state.activeElapsedMs / 1000;
  }

  function updateCanvasDimensions() {
    if (state.mode === 'recording' || state.mode === 'paused') return;

    let srcW = 1280;
    let srcH = 720;
    if (state.screenStream && els.screenVideo.videoWidth > 0 && els.screenVideo.videoHeight > 0) {
      srcW = els.screenVideo.videoWidth;
      srcH = els.screenVideo.videoHeight;
    }

    const { width, height } = MathLib.computeOutputDimensions(srcW, srcH, state.quality);
    if (els.canvas.width !== width || els.canvas.height !== height) {
      els.canvas.width = width;
      els.canvas.height = height;
    }
    els.canvas.style.aspectRatio = `${width} / ${height}`;
  }

  function syncUI() {
    const isRecOrPaused = state.mode === 'recording' || state.mode === 'paused';
    const hasScreen = Boolean(state.screenStream);

    els.emptyOverlay.classList.toggle('hidden', hasScreen || state.mode !== 'idle');
    els.dragHint.classList.toggle('hidden', !state.camEnabled || isRecOrPaused);

    els.dockIdle.classList.toggle('hidden', isRecOrPaused);
    els.dockRecording.classList.toggle('hidden', !isRecOrPaused);

    els.chkCamEnabled.checked = state.camEnabled;
    els.camSettingsBody.classList.toggle('disabled', !state.camEnabled);
    els.btnQuickCam.classList.toggle('active', state.camEnabled);
    els.btnQuickCam.querySelector('span').textContent = state.camEnabled ? 'Cam On' : 'Cam Off';
    els.btnLiveCam.textContent = state.camEnabled ? 'Cam On' : 'Cam Off';

    els.chkMicEnabled.checked = state.micEnabled;
    els.btnQuickMic.classList.toggle('active', state.micEnabled);
    els.btnQuickMic.querySelector('span').textContent = state.micEnabled ? 'Mic On' : 'Mic Off';
    els.btnLiveMic.textContent = state.micEnabled ? 'Mic On' : 'Mic Muted';

    // Lock resolution/fps/source controls while recording
    els.selectQuality.disabled = isRecOrPaused;
    els.selectFps.disabled = isRecOrPaused;
    els.btnSelectScreen.disabled = isRecOrPaused;
    els.btnOutputDir.disabled = isRecOrPaused;

    // Status pill
    els.statusPill.className = 'status-pill';
    const elapsedText = MathLib.formatDuration(getActiveElapsedSec());
    els.recTimer.textContent = elapsedText;

    if (state.mode === 'recording') {
      els.statusPill.classList.add('status-recording');
      els.statusText.textContent = `REC ${elapsedText}`;
      els.recLiveDot.classList.remove('paused');
      els.btnPauseResume.textContent = 'Pause';
    } else if (state.mode === 'paused') {
      els.statusPill.classList.add('status-paused');
      els.statusText.textContent = `Paused ${elapsedText}`;
      els.recLiveDot.classList.add('paused');
      els.btnPauseResume.textContent = 'Resume';
    } else if (state.mode === 'countdown') {
      els.statusPill.classList.add('status-countdown');
      els.statusText.textContent = 'Starting...';
    } else if (state.mode === 'exporting') {
      els.statusPill.classList.add('status-exporting');
      els.statusText.textContent = 'Saving MP4...';
    } else {
      els.statusPill.classList.add('status-idle');
      els.statusText.textContent = hasScreen ? 'Ready to Record' : 'Ready';
    }

    if (hasScreen) {
      els.screenStatusBadge.className = 'badge badge-green';
      els.screenStatusBadge.textContent = 'Active';
      els.screenResInfo.textContent = `Capturing ${els.screenVideo.videoWidth || '?'}×${els.screenVideo.videoHeight || '?'} → Output ${els.canvas.width}×${els.canvas.height} MP4`;
    } else {
      els.screenStatusBadge.className = 'badge badge-muted';
      els.screenStatusBadge.textContent = 'Not selected';
      els.screenResInfo.textContent = 'No display or window active yet.';
    }

    if (state.outputDir) {
      const parts = state.outputDir.split('/').filter(Boolean);
      const shortName = parts.length > 0 ? parts[parts.length - 1] : state.outputDir;
      els.outputDirLabel.textContent = state.outputDir === state.desktopDir ? 'Desktop' : shortName;
      els.btnOutputDir.title = `Saving MP4s to ${state.outputDir} (click to change)`;
    }

    window.showu.notifyState({
      state: state.mode,
      elapsedText,
    });
  }

  // Inline Web Worker ticker ensures canvas compositing never pauses when minimized
  function startRenderTicker() {
    if (renderWorker) {
      renderWorker.terminate();
      renderWorker = null;
    }
    const intervalMs = Math.max(15, Math.round(1000 / state.fps));
    const code = `
      let timer = setInterval(() => self.postMessage('tick'), ${intervalMs});
      self.onmessage = (e) => {
        if (e.data === 'stop') clearInterval(timer);
      };
    `;
    const blob = new Blob([code], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    renderWorker = new Worker(workerUrl);
    URL.revokeObjectURL(workerUrl);
    renderWorker.onmessage = () => renderFrame();
  }

  function drawPlaceholderBackground(w, h) {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0f1422');
    grad.addColorStop(1, '#161c30');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.lineWidth = 1;
    const step = 48;
    ctx.beginPath();
    for (let x = step; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = step; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  }

  function renderFrame() {
    const w = els.canvas.width;
    const h = els.canvas.height;

    if (state.screenStream && els.screenVideo.readyState >= 2) {
      ctx.drawImage(els.screenVideo, 0, 0, w, h);
    } else {
      drawPlaceholderBackground(w, h);
    }

    if (state.camEnabled && state.camStream && els.camVideo.readyState >= 2) {
      const geom = MathLib.computeBubbleGeometry(w, h, {
        normX: state.bubbleNormX,
        normY: state.bubbleNormY,
        sizePreset: state.bubbleSize,
      });
      state.lastBubbleGeom = geom;

      const crop = MathLib.computeWebcamCrop(
        els.camVideo.videoWidth || 640,
        els.camVideo.videoHeight || 480
      );

      // Soft drop shadow behind circle
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = Math.max(12, Math.round(geom.r * 0.25));
      ctx.shadowOffsetY = Math.round(geom.r * 0.08);
      ctx.beginPath();
      ctx.arc(geom.cx, geom.cy, geom.r, 0, Math.PI * 2);
      ctx.fillStyle = '#000';
      ctx.fill();
      ctx.restore();

      // Clipped circular webcam video
      ctx.save();
      ctx.beginPath();
      ctx.arc(geom.cx, geom.cy, geom.r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();

      if (state.camMirror) {
        ctx.translate(geom.cx + geom.r, geom.cy - geom.r);
        ctx.scale(-1, 1);
        ctx.drawImage(
          els.camVideo,
          crop.sx,
          crop.sy,
          crop.sSize,
          crop.sSize,
          0,
          0,
          geom.diameter,
          geom.diameter
        );
      } else {
        ctx.drawImage(
          els.camVideo,
          crop.sx,
          crop.sy,
          crop.sSize,
          crop.sSize,
          geom.cx - geom.r,
          geom.cy - geom.r,
          geom.diameter,
          geom.diameter
        );
      }
      ctx.restore();

      // Crisp border ring
      if (state.ringStyle !== 'none') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(geom.cx, geom.cy, geom.r, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(3, Math.round(geom.r * 0.045));
        ctx.strokeStyle = state.ringStyle === 'violet' ? '#818cf8' : '#ffffff';
        ctx.stroke();
        ctx.restore();
      }

      // Preview-only hover highlight (never painted during active recording)
      if (state.mode === 'idle' && (state.hoverBubble || state.draggingBubble)) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(geom.cx, geom.cy, geom.r + 5, 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = 'rgba(165, 180, 252, 0.9)';
        ctx.stroke();
        ctx.restore();
      }
    } else {
      state.lastBubbleGeom = null;
    }

    updateAudioMeter();
  }

  function updateAudioMeter() {
    if (!state.audioAnalyser || !state.micEnabled) {
      els.micMeterFill.style.width = '0%';
      return;
    }
    const data = new Uint8Array(state.audioAnalyser.frequencyBinCount);
    state.audioAnalyser.getByteTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i += 1) {
      const v = Math.abs(data[i] - 128) / 128;
      if (v > peak) peak = v;
    }
    const pct = Math.min(100, Math.round(Math.pow(peak, 0.65) * 140));
    els.micMeterFill.style.width = `${pct}%`;
  }

  async function populateDeviceLists() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput');
      const mics = devices.filter((d) => d.kind === 'audioinput');

      els.selectCam.innerHTML = '';
      if (cams.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'No camera detected';
        els.selectCam.appendChild(opt);
      } else {
        cams.forEach((cam, i) => {
          const opt = document.createElement('option');
          opt.value = cam.deviceId;
          opt.textContent = cam.label || `Camera ${i + 1}`;
          if (cam.deviceId === state.selectedCamId) opt.selected = true;
          els.selectCam.appendChild(opt);
        });
        if (!state.selectedCamId && cams[0]) {
          state.selectedCamId = cams[0].deviceId;
        }
      }

      els.selectMic.innerHTML = '';
      if (mics.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'No microphone detected';
        els.selectMic.appendChild(opt);
      } else {
        mics.forEach((mic, i) => {
          const opt = document.createElement('option');
          opt.value = mic.deviceId;
          opt.textContent = mic.label || `Microphone ${i + 1}`;
          if (mic.deviceId === state.selectedMicId) opt.selected = true;
          els.selectMic.appendChild(opt);
        });
        if (!state.selectedMicId && mics[0]) {
          state.selectedMicId = mics[0].deviceId;
        }
      }
    } catch (err) {
      console.warn('Could not enumerate devices:', err);
    }
  }

  function stopStream(stream) {
    if (!stream) return;
    stream.getTracks().forEach((t) => t.stop());
  }

  async function initCamera(deviceId) {
    stopStream(state.camStream);
    state.camStream = null;
    els.camMessage.classList.add('hidden');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;

    try {
      const videoConstraint = deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 } };
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraint,
        audio: false,
      });
      state.camStream = stream;
      els.camVideo.srcObject = stream;
      await els.camVideo.play().catch(() => {});
      await populateDeviceLists();
    } catch (err) {
      els.camMessage.textContent = `Camera unavailable: ${err.message}`;
      els.camMessage.classList.remove('hidden');
      state.camEnabled = false;
      syncUI();
    }
  }

  async function initMic(deviceId) {
    stopStream(state.micStream);
    state.micStream = null;
    els.micMessage.classList.add('hidden');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;

    try {
      const audioConstraint = deviceId
        ? { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true }
        : { echoCancellation: true, noiseSuppression: true };
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraint,
        video: false,
      });
      state.micStream = stream;

      if (!state.audioCtx) {
        state.audioCtx = new AudioContext();
        state.audioGain = state.audioCtx.createGain();
        state.audioAnalyser = state.audioCtx.createAnalyser();
        state.audioAnalyser.fftSize = 256;
        state.audioDest = state.audioCtx.createMediaStreamDestination();
        state.audioGain.connect(state.audioAnalyser);
        state.audioGain.connect(state.audioDest);
      }

      if (state.audioSource) {
        state.audioSource.disconnect();
      }
      state.audioSource = state.audioCtx.createMediaStreamSource(stream);
      state.audioSource.connect(state.audioGain);
      state.audioGain.gain.value = state.micEnabled ? 1 : 0;

      if (state.audioCtx.state === 'suspended') {
        await state.audioCtx.resume();
      }
      await populateDeviceLists();
    } catch (err) {
      els.micMessage.textContent = `Microphone unavailable: ${err.message}`;
      els.micMessage.classList.remove('hidden');
      state.micEnabled = false;
      syncUI();
    }
  }

  async function selectScreen() {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: state.fps, max: 60 },
        },
        audio: false,
      });

      stopStream(state.screenStream);
      state.screenStream = stream;
      els.screenVideo.srcObject = stream;

      await new Promise((resolve) => {
        if (els.screenVideo.videoWidth > 0) {
          resolve();
          return;
        }
        els.screenVideo.onloadedmetadata = () => resolve();
        setTimeout(resolve, 1200);
      });

      await els.screenVideo.play().catch(() => {});

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          state.screenStream = null;
          els.screenVideo.srcObject = null;
          if (state.mode === 'recording' || state.mode === 'paused') {
            showToast('Screen sharing stopped — saving your MP4 recording...');
            stopAndSaveRecording();
          } else {
            updateCanvasDimensions();
            syncUI();
          }
        });
      }

      updateCanvasDimensions();
      syncUI();
      return true;
    } catch (err) {
      if (err && err.name !== 'AbortError' && err.name !== 'NotAllowedError') {
        showToast(`Could not capture screen: ${err.message}`, true);
      }
      return false;
    }
  }

  function pickSupportedMimeType(withAudio) {
    const candidates = withAudio
      ? [
          'video/webm;codecs=vp8,opus',
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=h264,opus',
          'video/webm',
        ]
      : [
          'video/webm;codecs=vp8',
          'video/webm;codecs=vp9',
          'video/webm;codecs=h264',
          'video/webm',
        ];
    for (const mime of candidates) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return '';
  }

  function runCountdown() {
    if (!state.countdownEnabled) return Promise.resolve(true);

    return new Promise((resolve) => {
      state.mode = 'countdown';
      syncUI();
      let remaining = 3;
      els.countdownNumber.textContent = String(remaining);
      els.countdownOverlay.classList.remove('hidden');

      const finish = (ok) => {
        clearInterval(state.countdownTimer);
        state.countdownTimer = null;
        els.countdownOverlay.classList.add('hidden');
        resolve(ok);
      };

      const onCancel = () => {
        els.btnCancelCountdown.removeEventListener('click', onCancel);
        state.mode = 'idle';
        syncUI();
        finish(false);
      };
      els.btnCancelCountdown.addEventListener('click', onCancel);

      state.countdownTimer = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          els.btnCancelCountdown.removeEventListener('click', onCancel);
          finish(true);
        } else {
          els.countdownNumber.textContent = String(remaining);
        }
      }, 1000);
    });
  }

  async function startRecording() {
    if (state.mode !== 'idle') return;

    if (!state.screenStream) {
      const ok = await selectScreen();
      if (!ok) return;
    }

    const proceed = await runCountdown();
    if (!proceed) return;

    try {
      if (state.audioCtx && state.audioCtx.state === 'suspended') {
        await state.audioCtx.resume();
      }

      updateCanvasDimensions();
      renderFrame();

      const canvasStream = els.canvas.captureStream(state.fps);
      const tracks = [...canvasStream.getVideoTracks()];

      let hasAudio = false;
      if (state.micEnabled && state.audioDest && state.micStream) {
        const audioTracks = state.audioDest.stream.getAudioTracks();
        if (audioTracks.length > 0) {
          tracks.push(audioTracks[0]);
          hasAudio = true;
        }
      }

      const combinedStream = new MediaStream(tracks);
      const mimeType = pickSupportedMimeType(hasAudio);
      if (!mimeType) {
        throw new Error('No supported WebM MediaRecorder codec available.');
      }

      const sessionId = await window.showu.startRecording();
      state.sessionId = sessionId;
      state.hasAudioTrack = hasAudio;
      state.recordedMimeType = mimeType;
      state.chunkQueue = Promise.resolve();
      state.activeElapsedMs = 0;
      state.lastResumeTs = Date.now();

      const recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: 6_000_000,
      });

      recorder.ondataavailable = (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        const sid = state.sessionId;
        state.chunkQueue = state.chunkQueue.then(async () => {
          const buf = await ev.data.arrayBuffer();
          await window.showu.writeChunk(sid, buf);
        });
      };

      state.mediaRecorder = recorder;
      state.mode = 'recording';
      recorder.start(500);
      syncUI();

      state.timerInterval = setInterval(() => {
        syncUI();
      }, 500);

      if (state.minimizeOnRecord) {
        setTimeout(() => {
          if (state.mode === 'recording') {
            window.showu.minimizeWindow();
          }
        }, 250);
      }
    } catch (err) {
      state.mode = 'idle';
      syncUI();
      showToast(`Failed to start recording: ${err.message}`, true);
    }
  }

  function togglePauseResume() {
    if (!state.mediaRecorder) return;
    if (state.mode === 'recording') {
      state.mediaRecorder.pause();
      state.activeElapsedMs += Date.now() - state.lastResumeTs;
      state.mode = 'paused';
      syncUI();
    } else if (state.mode === 'paused') {
      state.mediaRecorder.resume();
      state.lastResumeTs = Date.now();
      state.mode = 'recording';
      syncUI();
    }
  }

  function stopMediaRecorderAndFlush() {
    return new Promise((resolve) => {
      const rec = state.mediaRecorder;
      if (!rec || rec.state === 'inactive') {
        resolve();
        return;
      }
      rec.onstop = () => resolve();
      rec.stop();
    });
  }

  async function stopAndSaveRecording() {
    if (state.mode !== 'recording' && state.mode !== 'paused') return;

    const durationSec = getActiveElapsedSec();
    clearInterval(state.timerInterval);
    state.timerInterval = null;

    state.mode = 'exporting';
    els.exportProgressBar.style.width = '0%';
    els.exportProgressText.textContent = '0%';
    els.modalExporting.classList.remove('hidden');
    syncUI();

    try {
      await stopMediaRecorderAndFlush();
      await state.chunkQueue;

      const result = await window.showu.finishRecording({
        sessionId: state.sessionId,
        fps: state.fps,
        hasAudio: state.hasAudioTrack,
        durationSec,
        outputDir: state.outputDir,
      });

      state.sessionId = null;
      state.mediaRecorder = null;
      state.lastSavedResult = result;

      els.modalExporting.classList.add('hidden');
      showSavedModal(result);
    } catch (err) {
      els.modalExporting.classList.add('hidden');
      state.mode = 'idle';
      state.sessionId = null;
      state.mediaRecorder = null;
      syncUI();
      showToast(`Export failed: ${err.message}`, true);
    }
  }

  async function discardRecording() {
    if (state.mode !== 'recording' && state.mode !== 'paused') return;
    clearInterval(state.timerInterval);
    state.timerInterval = null;

    const sid = state.sessionId;
    await stopMediaRecorderAndFlush();
    await state.chunkQueue;
    if (sid) {
      await window.showu.discardRecording(sid);
    }
    state.sessionId = null;
    state.mediaRecorder = null;
    state.mode = 'idle';
    syncUI();
    showToast('Recording discarded.');
  }

  function showSavedModal(result) {
    state.mode = 'saved';
    syncUI();

    els.savedPathText.textContent = result.outputPath;
    els.savedFilename.textContent = result.fileName;
    els.savedSize.textContent = formatFileSize(result.sizeBytes);
    els.savedDuration.textContent = MathLib.formatDuration(result.durationSec);
    els.savedPreview.src = encodeURI(`file://${result.outputPath}`);
    els.modalSaved.classList.remove('hidden');
  }

  function closeSavedModal() {
    els.savedPreview.pause();
    els.savedPreview.removeAttribute('src');
    els.savedPreview.load();
    els.modalSaved.classList.add('hidden');
    state.mode = 'idle';
    updateCanvasDimensions();
    syncUI();
  }

  function toggleCam() {
    state.camEnabled = !state.camEnabled;
    if (state.camEnabled && !state.camStream) {
      initCamera(state.selectedCamId);
    }
    syncUI();
  }

  function toggleMic() {
    state.micEnabled = !state.micEnabled;
    if (state.audioGain) {
      state.audioGain.gain.value = state.micEnabled ? 1 : 0;
    }
    if (state.micEnabled && !state.micStream) {
      initMic(state.selectedMicId);
    }
    syncUI();
  }

  // Canvas pointer interaction for direct drag-anywhere bubble positioning
  function clientToCanvasPoint(clientX, clientY) {
    const rect = els.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    const x = ((clientX - rect.left) / rect.width) * els.canvas.width;
    const y = ((clientY - rect.top) / rect.height) * els.canvas.height;
    return { x, y };
  }

  function clearCornerActive() {
    document.querySelectorAll('.corner-btn').forEach((btn) => btn.classList.remove('active'));
  }

  function setupCanvasInteraction() {
    els.canvas.addEventListener('pointerdown', (e) => {
      if (!state.camEnabled || !state.lastBubbleGeom) return;
      const pt = clientToCanvasPoint(e.clientX, e.clientY);
      const g = state.lastBubbleGeom;
      if (Math.hypot(pt.x - g.cx, pt.y - g.cy) <= g.r + 6) {
        state.draggingBubble = true;
        state.dragOffsetX = pt.x - g.cx;
        state.dragOffsetY = pt.y - g.cy;
        els.canvas.setPointerCapture(e.pointerId);
        els.canvas.style.cursor = 'grabbing';
      }
    });

    els.canvas.addEventListener('pointermove', (e) => {
      if (!state.camEnabled || !state.lastBubbleGeom) {
        els.canvas.style.cursor = 'default';
        return;
      }
      const pt = clientToCanvasPoint(e.clientX, e.clientY);
      const g = state.lastBubbleGeom;

      if (state.draggingBubble) {
        const targetCx = pt.x - state.dragOffsetX;
        const targetCy = pt.y - state.dragOffsetY;
        const spanX = Math.max(1, g.maxX - g.minX);
        const spanY = Math.max(1, g.maxY - g.minY);
        state.bubbleNormX = MathLib.clamp((targetCx - g.minX) / spanX, 0, 1);
        state.bubbleNormY = MathLib.clamp((targetCy - g.minY) / spanY, 0, 1);
        clearCornerActive();
        return;
      }

      const inside = Math.hypot(pt.x - g.cx, pt.y - g.cy) <= g.r + 6;
      state.hoverBubble = inside;
      els.canvas.style.cursor = inside ? 'grab' : 'default';
    });

    const endDrag = () => {
      if (state.draggingBubble) {
        state.draggingBubble = false;
        els.canvas.style.cursor = state.hoverBubble ? 'grab' : 'default';
      }
    };

    els.canvas.addEventListener('pointerup', endDrag);
    els.canvas.addEventListener('pointercancel', endDrag);
    els.canvas.addEventListener('pointerleave', () => {
      state.hoverBubble = false;
      if (!state.draggingBubble) els.canvas.style.cursor = 'default';
    });
  }

  function setupEventListeners() {
    els.btnChooseScreenHero.addEventListener('click', selectScreen);
    els.btnSelectScreen.addEventListener('click', selectScreen);

    els.btnOutputDir.addEventListener('click', async () => {
      const chosen = await window.showu.chooseOutputDir();
      if (chosen) {
        state.outputDir = chosen;
        syncUI();
      }
    });

    els.btnQuickCam.addEventListener('click', toggleCam);
    els.btnLiveCam.addEventListener('click', toggleCam);
    els.chkCamEnabled.addEventListener('change', () => {
      state.camEnabled = els.chkCamEnabled.checked;
      if (state.camEnabled && !state.camStream) initCamera(state.selectedCamId);
      syncUI();
    });

    els.btnQuickMic.addEventListener('click', toggleMic);
    els.btnLiveMic.addEventListener('click', toggleMic);
    els.chkMicEnabled.addEventListener('change', () => {
      state.micEnabled = els.chkMicEnabled.checked;
      if (state.audioGain) state.audioGain.gain.value = state.micEnabled ? 1 : 0;
      if (state.micEnabled && !state.micStream) initMic(state.selectedMicId);
      syncUI();
    });

    els.selectCam.addEventListener('change', () => {
      state.selectedCamId = els.selectCam.value;
      initCamera(state.selectedCamId);
    });

    els.selectMic.addEventListener('change', () => {
      state.selectedMicId = els.selectMic.value;
      initMic(state.selectedMicId);
    });

    els.chkCamMirror.addEventListener('change', () => {
      state.camMirror = els.chkCamMirror.checked;
    });

    document.querySelectorAll('[data-group="bubble-size"] .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document
          .querySelectorAll('[data-group="bubble-size"] .seg-btn')
          .forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.bubbleSize = btn.dataset.size;
      });
    });

    document.querySelectorAll('[data-group="ring-style"] .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document
          .querySelectorAll('[data-group="ring-style"] .seg-btn')
          .forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.ringStyle = btn.dataset.ring;
      });
    });

    document.querySelectorAll('.corner-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        clearCornerActive();
        btn.classList.add('active');
        const pos = MathLib.getCornerNormalizedPosition(btn.dataset.corner);
        state.bubbleNormX = pos.normX;
        state.bubbleNormY = pos.normY;
      });
    });

    els.selectQuality.addEventListener('change', () => {
      state.quality = els.selectQuality.value;
      updateCanvasDimensions();
      syncUI();
    });

    els.selectFps.addEventListener('change', () => {
      state.fps = Number(els.selectFps.value) || 30;
      startRenderTicker();
    });

    els.chkMinimize.addEventListener('change', () => {
      state.minimizeOnRecord = els.chkMinimize.checked;
    });

    els.chkCountdown.addEventListener('change', () => {
      state.countdownEnabled = els.chkCountdown.checked;
    });

    els.btnStartRecording.addEventListener('click', startRecording);
    els.btnPauseResume.addEventListener('click', togglePauseResume);
    els.btnStopSave.addEventListener('click', stopAndSaveRecording);
    els.btnDiscard.addEventListener('click', discardRecording);

    // Fallback source picker modal
    els.btnCloseSourcePicker.addEventListener('click', () => {
      if (activeSourcePickerRequestId) {
        window.showu.resolveSourcePicker(activeSourcePickerRequestId, null);
        activeSourcePickerRequestId = null;
      }
      els.modalSourcePicker.classList.add('hidden');
    });

    window.showu.onOpenSourcePicker(({ requestId, sources }) => {
      activeSourcePickerRequestId = requestId;
      els.sourceGrid.innerHTML = '';
      sources.forEach((src) => {
        const card = document.createElement('button');
        card.className = 'source-item';
        const img = document.createElement('img');
        img.src = src.thumbnail;
        img.alt = src.name;
        const label = document.createElement('span');
        label.textContent = src.name;
        card.appendChild(img);
        card.appendChild(label);
        card.addEventListener('click', () => {
          const rid = activeSourcePickerRequestId;
          activeSourcePickerRequestId = null;
          els.modalSourcePicker.classList.add('hidden');
          window.showu.resolveSourcePicker(rid, src.id);
        });
        els.sourceGrid.appendChild(card);
      });
      els.modalSourcePicker.classList.remove('hidden');
    });

    window.showu.onExportProgress((pct) => {
      const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
      els.exportProgressBar.style.width = `${clamped}%`;
      els.exportProgressText.textContent = `${clamped}%`;
    });

    window.showu.onTrayAction((action) => {
      if (action === 'toggle-pause') togglePauseResume();
      else if (action === 'stop') stopAndSaveRecording();
    });

    // Saved modal actions
    els.btnOpenVideo.addEventListener('click', () => {
      if (state.lastSavedResult) {
        window.showu.openFile(state.lastSavedResult.outputPath);
      }
    });
    els.btnShowFolder.addEventListener('click', () => {
      if (state.lastSavedResult) {
        window.showu.showInFolder(state.lastSavedResult.outputPath);
      }
    });
    els.btnCopyPath.addEventListener('click', async () => {
      if (state.lastSavedResult) {
        await window.showu.copyText(state.lastSavedResult.outputPath);
        showToast('MP4 path copied to clipboard!');
      }
    });
    els.btnRecordAnother.addEventListener('click', closeSavedModal);

    if (navigator.mediaDevices) {
      navigator.mediaDevices.ondevicechange = () => populateDeviceLists();
    }
  }

  async function init() {
    const cfg = await window.showu.getConfig();
    state.desktopDir = cfg.desktopDir;
    state.outputDir = cfg.desktopDir;

    setupCanvasInteraction();
    setupEventListeners();
    updateCanvasDimensions();
    syncUI();
    startRenderTicker();

    await populateDeviceLists();
    await initCamera('');
    await initMic('');
  }

  init();
}());
