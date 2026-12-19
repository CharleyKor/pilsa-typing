// 타자 소리: 소리 파일 없이 Web Audio로 만든다 (저작권·로딩 걱정 없음)
// 사용: sound.setKind('mech'); sound.setVolume(0.6); sound.key('a' | ' ' | 'Enter' | 'Backspace'); sound.error(); sound.para();

let ctx = null, master = null, noiseBuf = null;
let kind = 'basic', volume = 0.5, errorOn = true;

function ensure() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    // 작은 방 울림: 짧게 사라지는 잡음을 잔향으로 써서 합성음 티를 줄임
    const len = Math.floor(ctx.sampleRate * 0.22);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    const conv = ctx.createConvolver(); conv.buffer = ir;
    const send = ctx.createGain(); send.gain.value = 0.14;
    master.connect(send).connect(conv).connect(ctx.destination);
    // 1초짜리 흰 잡음 (누르는 소리의 재료)
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();   // 브라우저는 첫 키 입력 전에는 소리를 막아 둠
  return ctx;
}

const rnd = (a, b) => a + Math.random() * (b - a);

// 짧은 잡음 터짐: 필터 종류·주파수·길이·크기
function burst({ type = 'bandpass', freq = 3000, q = 1, dur = 0.03, gain = 0.5, at = 0 }) {
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = rnd(0.9, 1.1);
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, rnd(0, 0.8), dur + 0.02);
}
// 짧은 음: 시작 높이 → 끝 높이로 떨어지는 사인/삼각파
function tone({ type = 'sine', f0 = 200, f1 = 80, dur = 0.05, gain = 0.4, at = 0 }) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

// ---- 소리 종류 ----
// 키 종류: 'char' | 'space' | 'enter' | 'back'
const KINDS = {
  // 기본: 조용한 키보드를 가볍게 누르는 소리. 짧고 살짝 먹먹하게
  basic(k) {
    const low = k === 'space' || k === 'enter';
    burst({ type: 'lowpass', freq: low ? 1600 : rnd(2200, 2800), q: 0.9, dur: low ? 0.045 : 0.028, gain: 0.5 });
    burst({ freq: low ? 700 : rnd(1100, 1400), q: 1.8, dur: low ? 0.05 : 0.035, gain: 0.22, at: 0.006 });
    tone({ f0: low ? 140 : rnd(170, 200), f1: 70, dur: low ? 0.06 : 0.04, gain: 0.12, at: 0.004 });
  },
  // 타자기 (수동 타자기): 활자가 종이를 때리는 "탁" + 쇳소리 울림 + 기계 몸통 "덜컥"
  typewriter(k) {
    if (k === 'enter') {   // 캐리지 리턴: 톱니 "드르륵" 후 끝에서 "철컥"
      for (let i = 0; i < 9; i++) burst({ freq: 1500 + i * 90, q: 5, dur: 0.012, gain: 0.22, at: i * 0.022 + rnd(0, 0.004) });
      burst({ type: 'highpass', freq: 2500, dur: 0.02, gain: 0.45, at: 0.21 });
      burst({ type: 'lowpass', freq: 500, dur: 0.12, gain: 0.55, at: 0.21 });
      tone({ f0: 110, f1: 55, dur: 0.12, gain: 0.25, at: 0.21 });
      return;
    }
    if (k === 'space') {   // 스페이스: 활자 없이 이송 장치만 "착"
      burst({ freq: 1400, q: 3, dur: 0.022, gain: 0.4 });
      burst({ type: 'lowpass', freq: 450, dur: 0.06, gain: 0.4, at: 0.004 });
      return;
    }
    const v = rnd(0.85, 1.1);                                                    // 누르는 세기 차이
    burst({ type: 'highpass', freq: 3000, dur: 0.008, gain: 0.7 * v });          // 탁 (종이·고무 롤러)
    burst({ freq: rnd(2600, 3400), q: 9, dur: 0.07, gain: 0.16 * v, at: 0.002 }); // 쇳소리 울림
    tone({ f0: rnd(1650, 1800), f1: 1600, dur: 0.05, gain: 0.04, at: 0.002 });
    burst({ type: 'lowpass', freq: 420, dur: 0.06, gain: 0.5 * v, at: 0.006 });  // 덜컥 (기계 몸통)
    tone({ f0: 95, f1: 55, dur: 0.06, gain: 0.2 * v, at: 0.006 });
  },
  // 기계식 (청축 느낌): 높은 "찰칵" + 바닥에 닿는 소리
  mech(k) {
    const low = k === 'space' || k === 'enter';
    burst({ freq: low ? 2200 : rnd(3200, 4200), q: 2.5, dur: 0.018, gain: 0.55 });
    burst({ type: 'lowpass', freq: low ? 900 : 1500, dur: low ? 0.07 : 0.045, gain: 0.35, at: 0.012 });
    tone({ f0: low ? 160 : rnd(220, 260), f1: 70, dur: 0.05, gain: 0.18, at: 0.01 });
  },
  // 도각 (무접점·저소음 느낌): 낮고 둥근 "도각"
  thock(k) {
    const low = k === 'space' || k === 'enter';
    burst({ type: 'lowpass', freq: low ? 600 : rnd(900, 1200), q: 0.8, dur: low ? 0.09 : 0.06, gain: 0.6 });
    tone({ type: 'triangle', f0: low ? 130 : rnd(170, 200), f1: 60, dur: low ? 0.09 : 0.06, gain: 0.32 });
  },
  // 톡톡 (부드러운 팝): 조용하고 귀여운 소리
  pop(k) {
    const low = k === 'space' || k === 'enter';
    const f = low ? 420 : rnd(650, 900);
    tone({ f0: f * 1.6, f1: f, dur: 0.06, gain: 0.35 });
  },
};

export const SOUND_KINDS = [
  { id: 'off', name: '끄기' },
  { id: 'basic', name: '기본' },
  { id: 'typewriter', name: '타자기' },
  { id: 'mech', name: '기계식' },
  { id: 'thock', name: '도각' },
  { id: 'pop', name: '톡톡' },
];

export const sound = {
  setKind(k) { kind = k; },
  setVolume(v) { volume = v; if (master) master.gain.value = v; },
  setError(on) { errorOn = on; },
  get kind() { return kind; },

  // 키를 누를 때마다 (한글 조합 중에도 실제로 누른 횟수대로 남)
  key(key) {
    if (kind === 'off' || volume <= 0) return;
    ensure();
    const k = key === ' ' ? 'space' : key === 'Enter' ? 'enter' : key === 'Backspace' ? 'back' : 'char';
    KINDS[kind](k);
  },
  // 틀린 글자: 낮고 짧은 "둥"
  error() {
    if (kind === 'off' || !errorOn || volume <= 0) return;
    ensure();
    tone({ type: 'sine', f0: 140, f1: 90, dur: 0.12, gain: 0.35, at: 0.02 });
  },
  // 문단 끝: 타자기는 "땡", 나머지는 부드러운 두 음
  para() {
    if (kind === 'off' || volume <= 0) return;
    ensure();
    if (kind === 'typewriter') {   // 종 "땡": 종 특유의 어긋난 배음
      tone({ f0: 2480, f1: 2478, dur: 1.3, gain: 0.2 });
      tone({ f0: 2480 * 2.76, f1: 2480 * 2.75, dur: 0.5, gain: 0.05 });
      tone({ f0: 2480 * 5.4, f1: 2480 * 5.38, dur: 0.2, gain: 0.02 });
      burst({ type: 'highpass', freq: 4000, dur: 0.01, gain: 0.25 });
    } else {
      tone({ f0: 880, f1: 878, dur: 0.25, gain: 0.12 });
      tone({ f0: 1318, f1: 1316, dur: 0.35, gain: 0.1, at: 0.09 });
    }
  },
};
