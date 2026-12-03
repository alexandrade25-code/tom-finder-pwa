import {
  NOTE_NAMES,
  analyzeAudioBuffer,
  classifyVocalRange,
  detectKeysFromChroma,
  fft,
  freqToNoteInfo,
  getHarmonicField,
  getRelativeKey,
  yinPitch
} from './dsp.js';

const $ = (id) => document.getElementById(id);

// Registro do Service Worker (PWA)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// Botão de instalação PWA
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $('installBtn').classList.remove('hidden');
});

$('installBtn').addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  $('installBtn').classList.add('hidden');
});

// Abas
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

function showStatus(msg) {
  $('statusText').textContent = msg;
  $('statusBox').classList.remove('hidden');
}

function hideStatus() {
  $('statusBox').classList.add('hidden');
}

function renderResults(res) {
  const top = res.topKeys[0];
  $('mainKey').textContent = top.cifra;
  $('mainKeyDetail').textContent = top.label;
  $('relativeKey').textContent = res.relative;
  $('confidenceVal').textContent = `${Math.max(0, Math.round(top.score * 100))}%`;

  // Campo harmônico
  $('chordsList').innerHTML = res.harmonicField
    .map((c) => `<span class="chip">${c}</span>`)
    .join('');

  // Análise vocal/melódica
  $('vFirst').textContent = res.vocal.firstNote;
  $('vMin').textContent = res.vocal.minNote;
  $('vMax').textContent = res.vocal.maxNote;
  $('vRange').textContent = res.vocal.rangeLabel;

  // Cromagrama
  const maxC = Math.max(...res.chroma, 1e-6);
  $('chromaBars').innerHTML = res.chroma
    .map((val, i) => {
      const pct = Math.max(4, Math.round((val / maxC) * 100));
      return `
        <div class="bar-col">
          <div class="bar-fill" style="height:${pct}%"></div>
          <span class="bar-label">${NOTE_NAMES[i]}</span>
        </div>`;
    })
    .join('');

  // Outras possibilidades
  $('altKeys').innerHTML = res.topKeys
    .slice(1)
    .map((k) => `<span class="pill">${k.cifra} (${Math.round(k.score * 100)}%)</span>`)
    .join('');

  // Linha do tempo de modulação
  $('timeline').innerHTML = (res.segments || [])
    .map((s) => `<span class="pill">${Math.round(s.start)}s–${Math.round(s.end)}s: <strong>${s.cifra}</strong></span>`)
    .join('');

  $('results').classList.remove('hidden');
}

async function processArrayBuffer(arrayBuffer, label) {
  showStatus(`Decodificando ${label}...`);
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    showStatus('Analisando espectro e tonalidade...');
    // Pequeno yield para a UI atualizar antes do cálculo
    await new Promise((r) => setTimeout(r, 40));
    const result = analyzeAudioBuffer(audioBuffer, (pct) => {
      $('statusText').textContent = `Analisando áudio... ${pct}%`;
    });
    hideStatus();
    renderResults(result);
  } catch (err) {
    hideStatus();
    alert('Não foi possível decodificar este áudio: ' + err.message);
  } finally {
    ctx.close().catch(() => {});
  }
}

// 1) Arquivo Local
$('fileInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const buf = await file.arrayBuffer();
  await processArrayBuffer(buf, file.name);
});

// Helper compartilhado para análise ao vivo (Microfone e Áudio Interno)
function createLiveAnalyzer(sampleRate, fftSize, ui) {
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const liveChroma = new Float64Array(12);
  let samplesCount = 0;
  let firstNote = null;
  let minNote = null;
  let maxNote = null;

  return function pushSamples(timeBuf) {
    let rms = 0;
    for (let i = 0; i < timeBuf.length; i++) rms += timeBuf[i] * timeBuf[i];
    rms = Math.sqrt(rms / timeBuf.length);
    if (rms < 0.01) return;

    for (let i = 0; i < fftSize; i++) {
      re[i] = (timeBuf[i] || 0) * hann[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let b = 1; b < fftSize / 2; b++) {
      const f = (b * sampleRate) / fftSize;
      if (f < 65 || f > 2000) continue;
      const mag = Math.hypot(re[b], im[b]);
      const pc = ((Math.round(69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12;
      liveChroma[pc] += mag;
    }

    const pitch = yinPitch(timeBuf, 0, Math.min(2048, timeBuf.length), sampleRate, 110, 1050);
    if (pitch && pitch.cmnd < 0.16) {
      const info = freqToNoteInfo(pitch.freq);
      ui.noteName.textContent = info.name;
      ui.noteFreq.textContent = `${pitch.freq.toFixed(1)} Hz`;
      if (!firstNote) firstNote = info;
      if (!minNote || info.midi < minNote.midi) minNote = info;
      if (!maxNote || info.midi > maxNote.midi) maxNote = info;
      ui.maxNote.textContent = maxNote.name;
    }

    samplesCount++;
    ui.samples.textContent = `${samplesCount} leituras`;

    if (samplesCount % 4 === 0) {
      const keys = detectKeysFromChroma(liveChroma);
      renderResults({
        chroma: Array.from(liveChroma),
        topKeys: keys.slice(0, 4),
        relative: getRelativeKey(keys[0]),
        harmonicField: getHarmonicField(keys[0]),
        segments: [],
        vocal: {
          firstNote: firstNote ? firstNote.name : '—',
          minNote: minNote ? minNote.name : '—',
          maxNote: maxNote ? maxNote.name : '—',
          rangeLabel: classifyVocalRange(minNote?.midi, maxNote?.midi)
        }
      });
    }
  };
}

// 2) Captura de Áudio Interno do Celular (Android 10+ via plugin nativo Capacitor)
let sysCapturing = false;
let sysListeners = [];
let sysAnalyzer = null;

function decodePcm16Base64(b64) {
  const bin = atob(b64);
  const len = bin.length >> 1;
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const lo = bin.charCodeAt(i * 2);
    const hi = bin.charCodeAt(i * 2 + 1);
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    out[i] = val / 32768.0;
  }
  return out;
}

$('sysToggleBtn').addEventListener('click', async () => {
  const plugin = window.Capacitor?.Plugins?.InternalAudio;
  if (!plugin) {
    alert('A captura de áudio interno só funciona no aplicativo Android (APK) instalado no celular (Android 10+).');
    return;
  }

  if (sysCapturing) {
    await stopSysCapture(plugin);
    return;
  }

  try {
    sysAnalyzer = createLiveAnalyzer(22050, 4096, {
      noteName: $('sysNoteName'),
      noteFreq: $('sysNoteFreq'),
      maxNote: $('sysMaxNote'),
      samples: $('sysSamples')
    });

    const chunkHandle = await plugin.addListener('audioChunk', (data) => {
      if (!sysCapturing || !data?.pcmBase64) return;
      sysAnalyzer(decodePcm16Base64(data.pcmBase64));
    });
    const errHandle = await plugin.addListener('captureError', async (err) => {
      await stopSysCapture(plugin);
      alert(err?.message || 'Erro na captura interna.');
    });
    sysListeners = [chunkHandle, errHandle];

    await plugin.startCapture();
    sysCapturing = true;
    $('sysToggleBtn').textContent = '⏹️ Parar Captura Interna';
    $('sysToggleBtn').classList.add('recording');
    $('sysNoteBox').classList.remove('hidden');
  } catch (err) {
    await stopSysCapture(plugin);
    alert('Não foi possível iniciar a captura: ' + (err?.message || err));
  }
});

async function stopSysCapture(plugin) {
  sysCapturing = false;
  for (const h of sysListeners) {
    try { await h.remove(); } catch {}
  }
  sysListeners = [];
  try { await plugin.stopCapture(); } catch {}
  $('sysToggleBtn').textContent = '🔊 Capturar Áudio do Celular';
  $('sysToggleBtn').classList.remove('recording');
}

// 3) Microfone ao Vivo
let micState = null;

$('micToggleBtn').addEventListener('click', async () => {
  if (micState) {
    stopMic();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    source.connect(analyser);

    const timeBuf = new Float32Array(analyser.fftSize);
    const pushSamples = createLiveAnalyzer(ctx.sampleRate, analyser.fftSize, {
      noteName: $('liveNoteName'),
      noteFreq: $('liveNoteFreq'),
      maxNote: $('liveMaxNote'),
      samples: $('liveSamples')
    });

    $('micToggleBtn').textContent = '⏹️ Parar Escuta';
    $('micToggleBtn').classList.add('recording');
    $('liveNoteBox').classList.remove('hidden');

    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(timeBuf);
      pushSamples(timeBuf);
    }, 120);

    micState = { stream, ctx, timer };
  } catch (err) {
    alert('Permissão de microfone negada ou indisponível: ' + err.message);
  }
});

function stopMic() {
  if (!micState) return;
  clearInterval(micState.timer);
  micState.stream.getTracks().forEach((t) => t.stop());
  micState.ctx.close().catch(() => {});
  micState = null;
  $('micToggleBtn').textContent = '🎙️ Iniciar Escuta ao Vivo';
  $('micToggleBtn').classList.remove('recording');
}
