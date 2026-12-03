// Motor de análise musical: FFT, Cromagrama, Krumhansl-Schmuckler e YIN (pitch vocal/melódico)

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_PT = {
  'C': 'Dó', 'C#': 'Dó# / Réb', 'D': 'Ré', 'D#': 'Ré# / Mib',
  'E': 'Mi', 'F': 'Fá', 'F#': 'Fá# / Solb', 'G': 'Sol',
  'G#': 'Sol# / Láb', 'A': 'Lá', 'A#': 'Lá# / Sib', 'B': 'Si'
};

// Perfis tonais de Krumhansl-Schmuckler
const MAJOR_KS = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_KS = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1, wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

function pearson(a, b) {
  let ma = 0, mb = 0;
  for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
  ma /= 12; mb /= 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return num / Math.sqrt(da * db + 1e-12);
}

export function detectKeysFromChroma(chroma) {
  const results = [];
  for (let root = 0; root < 12; root++) {
    const rot = new Array(12);
    for (let i = 0; i < 12; i++) rot[i] = chroma[(root + i) % 12];
    results.push({
      root,
      mode: 'Maior',
      cifra: NOTE_NAMES[root],
      label: `${NOTE_NAMES[root]} (${NOTE_PT[NOTE_NAMES[root]]} Maior)`,
      score: pearson(rot, MAJOR_KS)
    });
    results.push({
      root,
      mode: 'Menor',
      cifra: `${NOTE_NAMES[root]}m`,
      label: `${NOTE_NAMES[root]}m (${NOTE_PT[NOTE_NAMES[root]]} Menor)`,
      score: pearson(rot, MINOR_KS)
    });
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}

export function getRelativeKey(keyObj) {
  if (keyObj.mode === 'Maior') {
    const relRoot = (keyObj.root + 9) % 12;
    return `${NOTE_NAMES[relRoot]}m`;
  }
  const relRoot = (keyObj.root + 3) % 12;
  return `${NOTE_NAMES[relRoot]}`;
}

export function getHarmonicField(keyObj) {
  if (keyObj.mode === 'Maior') {
    const steps = [0, 2, 4, 5, 7, 9, 11];
    const qual = ['', 'm', 'm', '', '', 'm', '°'];
    return steps.map((s, idx) => NOTE_NAMES[(keyObj.root + s) % 12] + qual[idx]);
  }
  const steps = [0, 2, 3, 5, 7, 8, 10];
  const qual = ['m', '°', '', 'm', 'm', '', ''];
  return steps.map((s, idx) => NOTE_NAMES[(keyObj.root + s) % 12] + qual[idx]);
}

export function freqToNoteInfo(freq) {
  const exactMidi = 69 + 12 * Math.log2(freq / 440);
  const midi = Math.round(exactMidi);
  const cents = Math.round((exactMidi - midi) * 100);
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return { midi, cents, name: `${name}${octave}`, pitchClass: ((midi % 12) + 12) % 12 };
}

export function yinPitch(samples, start, W, sr, minF = 130, maxF = 1050) {
  const minTau = Math.floor(sr / maxF);
  const maxTau = Math.min(Math.floor(sr / minF), W - 1);
  if (maxTau <= minTau) return null;

  const d = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < W - maxTau; j++) {
      const diff = samples[start + j] - samples[start + j + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }

  const cmnd = new Float32Array(maxTau + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    running += d[tau];
    cmnd[tau] = running === 0 ? 1 : (d[tau] * tau) / running;
  }

  let bestTau = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmnd[tau] < 0.18) {
      while (tau + 1 <= maxTau && cmnd[tau + 1] < cmnd[tau]) tau++;
      bestTau = tau;
      break;
    }
  }
  if (bestTau === -1) return null;

  let betterTau = bestTau;
  if (bestTau > minTau && bestTau < maxTau) {
    const s0 = cmnd[bestTau - 1], s1 = cmnd[bestTau], s2 = cmnd[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) betterTau += (s2 - s0) / denom;
  }
  return { freq: sr / betterTau, cmnd: cmnd[bestTau] };
}

export function classifyVocalRange(minMidi, maxMidi) {
  if (minMidi == null || maxMidi == null) return 'Indeterminada';
  const mid = (minMidi + maxMidi) / 2;
  if (mid >= 68) return 'Soprano';
  if (mid >= 64) return 'Mezzo-soprano';
  if (mid >= 59) return 'Contralto / Tenor';
  if (mid >= 53) return 'Barítono';
  return 'Baixo';
}

// Analisa um AudioBuffer completo (downsample para ~11025Hz para velocidade e precisão)
export function analyzeAudioBuffer(audioBuffer, onProgress) {
  const origSr = audioBuffer.sampleRate;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  const targetSr = 11025;
  const step = Math.max(1, Math.round(origSr / targetSr));
  const sr = origSr / step;
  const len = Math.floor(ch0.length / step);
  const mono = new Float32Array(len);
  const side = ch1 ? new Float32Array(len) : null;

  for (let i = 0; i < len; i++) {
    const idx = i * step;
    if (ch1) {
      mono[i] = 0.5 * (ch0[idx] + ch1[idx]);
      side[i] = 0.5 * (ch0[idx] - ch1[idx]);
    } else {
      mono[i] = ch0[idx];
    }
  }

  const N = 4096;
  const hop = 2048;
  const hann = new Float32Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));

  const durationSec = len / sr;
  const segDur = 25;
  const numSegs = Math.max(1, Math.ceil(durationSec / segDur));
  const totalChroma = new Float64Array(12);
  const segChromas = Array.from({ length: numSegs }, () => new Float64Array(12));

  const re = new Float64Array(N);
  const im = new Float64Array(N);

  const pitchNotes = [];
  let curNote = null;

  const totalFrames = Math.floor((len - N) / hop);
  let frameIdx = 0;

  for (let start = 0; start + N <= len; start += hop) {
    for (let i = 0; i < N; i++) {
      re[i] = mono[start + i] * hann[i];
      im[i] = 0;
    }
    fft(re, im);

    const t = start / sr;
    const segIdx = Math.min(numSegs - 1, Math.floor(t / segDur));

    for (let bin = 1; bin < N / 2; bin++) {
      const freq = (bin * sr) / N;
      if (freq < 65 || freq > 2000) continue;
      const mag = Math.hypot(re[bin], im[bin]);
      const midi = Math.round(69 + 12 * Math.log2(freq / 440));
      const pc = ((midi % 12) + 12) % 12;
      totalChroma[pc] += mag;
      segChromas[segIdx][pc] += mag;
    }

    // Análise melódica/vocal via YIN em janela menor (1024 amostras)
    let midE = 0, sideE = 0;
    for (let i = 0; i < 1024; i++) {
      midE += mono[start + i] * mono[start + i];
      if (side) sideE += side[start + i] * side[start + i];
    }
    const midRms = Math.sqrt(midE / 1024);
    const sideRms = side ? Math.sqrt(sideE / 1024) : 0;
    const centerOk = !side || midRms / (sideRms + 1e-6) > 1.1;

    if (midRms > 0.025 && centerOk) {
      const p = yinPitch(mono, start, 1024, sr, 140, 950);
      if (p && p.cmnd < 0.16) {
        const info = freqToNoteInfo(p.freq);
        if (!curNote || t - curNote.endT > 0.25 || curNote.midi !== info.midi) {
          if (curNote && curNote.count >= 2) pitchNotes.push(curNote);
          curNote = { midi: info.midi, name: info.name, startT: t, endT: t, count: 1, freq: p.freq };
        } else {
          curNote.endT = t;
          curNote.count++;
        }
      }
    }

    frameIdx++;
    if (onProgress && frameIdx % 40 === 0) {
      onProgress(Math.min(99, Math.round((frameIdx / Math.max(1, totalFrames)) * 100)));
    }
  }
  if (curNote && curNote.count >= 2) pitchNotes.push(curNote);

  const keys = detectKeysFromChroma(totalChroma);
  const segments = segChromas.map((ch, idx) => {
    const k = detectKeysFromChroma(ch)[0];
    return {
      start: idx * segDur,
      end: Math.min(durationSec, (idx + 1) * segDur),
      cifra: k.cifra,
      score: k.score
    };
  });

  // Resumo melódico/vocal
  const firstNote = pitchNotes.length > 0 ? pitchNotes[0] : null;
  let minNote = null, maxNote = null;
  for (const n of pitchNotes) {
    if (!minNote || n.midi < minNote.midi) minNote = n;
    if (!maxNote || n.midi > maxNote.midi) maxNote = n;
  }

  return {
    durationSec,
    chroma: Array.from(totalChroma),
    topKeys: keys.slice(0, 4),
    relative: getRelativeKey(keys[0]),
    harmonicField: getHarmonicField(keys[0]),
    segments,
    vocal: {
      firstNote: firstNote ? `${firstNote.name} (${firstNote.startT.toFixed(1)}s)` : '—',
      minNote: minNote ? minNote.name : '—',
      maxNote: maxNote ? `${maxNote.name} (${maxNote.startT.toFixed(1)}s)` : '—',
      rangeLabel: classifyVocalRange(minNote?.midi, maxNote?.midi)
    }
  };
}
