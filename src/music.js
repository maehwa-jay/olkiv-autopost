// 릴스 배경음악을 코드로 작곡·합성해 WAV로 만든다.
// 외부 음원을 쓰지 않으므로 저작권 걱정이 없다. 날짜를 시드로 조(키)와 진행을 바꿔 매번 조금씩 다르게 들린다.
// brand/music/<분위기>/ 에 직접 고른 음원(mp3·wav·m4a)이 있으면 그것을 먼저 쓴다 (pickMusic 참고).
import { writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./common.js";

const SR = 44100;
const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// 화음은 MIDI 음 번호. 한 화음이 2마디(8박) 동안 이어진다.
export const MOODS = {
  calm: { bpm: 76, chords: [[48, 55, 59, 64], [45, 52, 55, 60], [41, 48, 52, 57], [43, 50, 55, 59]], pad: 0.5, pluck: "sparse", drums: null, bass: 0.22 },
  warm: { bpm: 88, chords: [[41, 48, 53, 57], [48, 52, 55, 60], [50, 53, 57, 62], [46, 50, 53, 58]], pad: 0.42, pluck: "8th", drums: "soft", bass: 0.28 },
  upbeat: { bpm: 112, chords: [[48, 52, 55, 60], [43, 50, 55, 59], [45, 52, 57, 60], [41, 48, 53, 57]], pad: 0.25, pluck: "8th", drums: "full", bass: 0.38 },
  tech: { bpm: 100, chords: [[45, 52, 57, 60], [41, 48, 53, 57], [48, 55, 60, 64], [43, 50, 55, 62]], pad: 0.3, pluck: "16th", drums: "full", bass: 0.38 },
};

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** 분위기와 길이(초)로 스테레오 음악을 합성해 WAV 파일로 저장한다 */
export async function synthMusic(mood, seconds, outFile, seed = 1) {
  const m = MOODS[mood] || MOODS.calm;
  const rand = rng(seed);
  const transpose = Math.floor(rand() * 5) - 2; // -2 ~ +2 반음
  const rotate = Math.floor(rand() * m.chords.length);
  const chords = m.chords.map((_, i) => m.chords[(i + rotate) % m.chords.length].map((n) => n + transpose));

  const n = Math.ceil(seconds * SR);
  const L = new Float32Array(n), R = new Float32Array(n);
  const beat = 60 / m.bpm, chordLen = beat * 8;
  const add = (i, l, r) => { if (i >= 0 && i < n) { L[i] += l; R[i] += r; } };

  // 1) 패드: 살짝 어긋난 톱니파 두 개 + 저역 통과로 부드럽게
  for (let c = 0; c * chordLen < seconds; c++) {
    const notes = chords[c % chords.length];
    const t0 = c * chordLen, len = chordLen + 0.6;
    notes.forEach((note, k) => {
      const f = hz(note + 12), pan = (k / (notes.length - 1)) * 0.6 - 0.3;
      let ph1 = rand(), ph2 = rand(), lp = 0;
      const a = 1 - Math.exp((-2 * Math.PI * 1100) / SR);
      for (let j = 0; j < len * SR; j++) {
        const t = j / SR;
        const env = Math.min(t / 0.8, 1) * Math.min((len - t) / 0.6, 1);
        ph1 = (ph1 + f / SR) % 1; ph2 = (ph2 + (f * 1.004) / SR) % 1;
        lp += a * ((ph1 * 2 - 1 + ph2 * 2 - 1) * 0.5 - lp);
        const v = lp * env * m.pad * 0.12;
        add(Math.floor(t0 * SR) + j, v * (1 - pan), v * (1 + pan));
      }
    });
  }

  // 2) 플럭(뜯는 소리): 화음 음을 오르내리며, 핑퐁 딜레이용으로 따로 모은다
  const pl = new Float32Array(n);
  const step = m.pluck === "16th" ? beat / 4 : m.pluck === "8th" ? beat / 2 : beat;
  for (let s = 0, t = 0; t < seconds; s++, t = s * step) {
    if (m.pluck === "sparse" && rand() < 0.45) continue;
    const notes = chords[Math.floor(t / chordLen) % chords.length];
    const order = [0, 1, 2, 3, 2, 1];
    const note = notes[order[s % order.length]] + (m.pluck === "16th" ? 24 : 12);
    const f = hz(note), len = 0.45, start = Math.floor(t * SR);
    for (let j = 0; j < len * SR && start + j < n; j++) {
      const tt = j / SR, ph = (f * tt) % 1;
      const tri = 1 - 4 * Math.abs(ph - 0.5);
      pl[start + j] += tri * Math.exp(-tt * 7) * 0.16 * Math.min(tt / 0.004, 1, (len - tt) / 0.03);
    }
  }
  const d = Math.floor(beat * 0.75 * SR);
  for (let i = 0; i < n; i++) {
    const echoL = i >= d ? pl[i - d] * 0.32 : 0, echoR = i >= 2 * d ? pl[i - 2 * d] * 0.2 : 0;
    add(i, pl[i] + echoL, pl[i] + echoR);
  }

  // 3) 베이스: 근음, 박마다(경쾌) 또는 1·3박
  const bassStep = m.drums === "full" ? beat : beat * 2;
  for (let t = 0; t < seconds; t += bassStep) {
    const f = hz(chords[Math.floor(t / chordLen) % chords.length][0] - 12), start = Math.floor(t * SR);
    const blen = Math.min(0.5, bassStep * 0.95);
    for (let j = 0; j < blen * SR && start + j < n; j++) {
      const tt = j / SR;
      const v = Math.tanh(Math.sin(2 * Math.PI * f * tt) * 1.6) * Math.exp(-tt * 4) * m.bass * Math.min(tt / 0.01, 1, (blen - tt) / 0.04);
      add(start + j, v, v);
    }
  }

  // 4) 드럼: 킥(사인 음정 하강) + 하이햇(노이즈)
  if (m.drums) {
    const kickGain = m.drums === "soft" ? 0.35 : 0.6;
    for (let b = 0, t = 0; t < seconds; b++, t = b * beat) {
      if (m.drums === "soft" && b % 2) continue;
      const start = Math.floor(t * SR);
      let ph = 0;
      for (let j = 0; j < 0.3 * SR && start + j < n; j++) {
        const tt = j / SR, f = 45 + 90 * Math.exp(-tt * 30);
        ph += f / SR;
        const v = Math.sin(2 * Math.PI * ph) * Math.exp(-tt * 9) * kickGain * Math.min((0.3 - tt) / 0.04, 1);
        add(start + j, v, v);
      }
      if (m.drums === "full") {
        const hs = Math.floor((t + beat / 2) * SR);
        let prev = 0;
        for (let j = 0; j < 0.05 * SR && hs + j < n; j++) {
          const w = rand() * 2 - 1, hp = w - prev; prev = w;
          const v = hp * Math.exp(-(j / SR) * 80) * 0.08 * Math.min(j / (SR * 0.001), 1);
          add(hs + j, v * 0.8, v);
        }
      }
    }
  }

  // 마스터: 페이드 인/아웃, 부드러운 클리핑, 정규화
  const fadeIn = SR * 1, fadeOut = SR * 2;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const g = Math.min(i / fadeIn, 1) * Math.min((n - i) / fadeOut, 1);
    L[i] = Math.tanh(L[i] * g * 1.2); R[i] = Math.tanh(R[i] * g * 1.2);
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  const norm = peak > 0 ? 0.89 / peak : 1;

  // 16비트 스테레오 WAV
  const buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(L[i] * norm * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(R[i] * norm * 32767), 46 + i * 4);
  }
  await writeFile(outFile, buf);
  return { mood, bpm: m.bpm, transpose };
}

/**
 * 배경음악을 고른다. brand/music/<mood>/ 에 음원이 있으면 날짜 시드로 하나 고르고, 없으면 합성한다.
 * 돌려주는 값: { file, source: "library" | "generated", ... }
 */
export async function pickMusic(mood, seconds, outDir, seed) {
  const dir = path.join(ROOT, "brand/music", mood);
  if (existsSync(dir)) {
    const files = (await readdir(dir)).filter((f) => /\.(mp3|wav|m4a|aac|ogg)$/i.test(f)).sort();
    if (files.length) {
      const f = files[seed % files.length];
      return { file: path.join(dir, f), source: "library", name: f, mood };
    }
  }
  const out = path.join(outDir, "music.wav");
  const info = await synthMusic(mood, seconds, out, seed);
  return { file: out, source: "generated", ...info };
}
