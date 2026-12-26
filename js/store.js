// 저장소: 큰 글(내 글)은 IndexedDB, 작은 값(진행·기록·설정)은 localStorage
// 모든 데이터는 이 브라우저에만 저장되고 서버로 보내지 않는다.

const DB_NAME = 'pilsa', STORE = 'mine';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
export const mine = {
  all: () => tx('readonly', s => s.getAll()),
  put: w => tx('readwrite', s => s.put(w)),
  del: id => tx('readwrite', s => s.delete(id)),
};

// ---- localStorage 도우미 ----
const P = 'pilsa:';
const get = (k, d) => { try { const v = localStorage.getItem(P + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const set = (k, v) => localStorage.setItem(P + k, JSON.stringify(v));
const del = k => localStorage.removeItem(P + k);

// 작품별 진행: { idx, S:{strokes,typed,errors,ms} }
export const progress = {
  get: id => get('p:' + id, null),
  set: (id, v) => set('p:' + id, v),
  del: id => del('p:' + id),
};

// 하루·작품별 기록: { "2026-12-20|bombom": {date, workId, title, ms, strokes, typed, errors, chars} }
export const records = {
  all: () => get('records', {}),
  add(workId, title, d) {
    const all = get('records', {});
    const date = today();
    const k = date + '|' + workId;
    const r = all[k] || { date, workId, title, ms: 0, strokes: 0, typed: 0, errors: 0, chars: 0, paras: 0 };
    for (const f of ['ms', 'strokes', 'typed', 'errors', 'chars', 'paras']) r[f] += d[f] || 0;
    r.title = title; r.last = Date.now();
    all[k] = r; set('records', all);
  },
  clear: () => del('records'),
};
export function today(t = new Date()) {
  const z = n => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}`;
}

export const settings = {
  defaults: { theme: 'night', font: 'm', ahead: 2, sound: 'basic', volume: 50, errSound: true },
  get() { return { ...this.defaults, ...get('settings', {}) }; },
  set(v) { set('settings', { ...this.get(), ...v }); },
};

export const lastWork = { get: () => get('last', null), set: id => set('last', id) };

export const lastExport = { get: () => get('exported', null), set: d => set('exported', d) };

// ---- 백업: 저장된 것 전부 꺼내기 / 통째로 갈아 끼우기 ----
export async function snapshot() {
  const prog = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith(P + 'p:')) { const v = get(k.slice(P.length), null); if (v) prog[k.slice(P.length + 2)] = v; }
  }
  return { records: get('records', {}), progress: prog, mine: await mine.all(), settings: get('settings', null), last: get('last', null) };
}
async function write(d) {
  await tx('readwrite', s => { s.clear(); for (const m of d.mine) s.put(m); });
  for (const k of Object.keys(localStorage)) if (k.startsWith(P + 'p:')) localStorage.removeItem(k);
  for (const [id, v] of Object.entries(d.progress)) progress.set(id, v);
  for (const k of ['records', 'settings', 'last']) d[k] == null ? del(k) : set(k, d[k]);
}
export async function restore(d) {
  const before = await snapshot();
  try { await write(d); }
  catch (e) { await write(before); throw e; }   // 공간 부족 등으로 중간에 멈추면 원래대로
}
