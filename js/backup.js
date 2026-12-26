// 백업 파일: 만들기 · 읽기(검사) · 합치기. 저장소는 건드리지 않는 순수 함수만 둔다.
// data = { records, progress, mine, settings, last }  (store.js의 snapshot과 같은 모양)

const VERSION = 1;
const clone = o => JSON.parse(JSON.stringify(o));
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const num = v => Number.isFinite(v) && v >= 0 ? v : 0;
const int = v => Math.floor(num(v));
const okId = s => typeof s === 'string' && /^[\w-]{1,80}$/.test(s) && s !== '__proto__';

export function makeBackup(d, withMine = true) {
  const progress = clone(d.progress);
  if (!withMine) for (const k in progress) if (k.startsWith('mine-')) delete progress[k];
  return {
    app: 'pilsa', version: VERSION, exportedAt: new Date().toISOString(),
    records: clone(d.records), progress, mine: withMine ? clone(d.mine) : [],
    settings: d.settings, last: !withMine && d.last?.startsWith('mine-') ? null : d.last,
  };
}

function readSettings(s) {
  if (!isObj(s)) return null;
  const out = {};
  for (const k of ['theme', 'font', 'sound']) if (/^[a-z]{1,12}$/.test(s[k])) out[k] = s[k];
  if (/^[0-3]$/.test(s.ahead)) out.ahead = s.ahead;
  if (Number.isFinite(s.volume)) out.volume = Math.min(100, Math.max(0, s.volume));
  if (typeof s.errSound === 'boolean') out.errSound = s.errSound;
  return out;
}

// 파일 내용은 믿지 않고, 아는 항목만 골라 담는다
export function readBackup(text) {
  let j;
  try { j = JSON.parse(text); }
  catch { throw new Error('이 파일은 읽을 수 없어요. 필사에서 내보낸 .json 파일을 골라 주세요.'); }
  if (!isObj(j) || j.app !== 'pilsa' || !isObj(j.records) || !isObj(j.progress))
    throw new Error('필사에서 내보낸 파일이 아니에요. 지금 기록은 그대로예요.');
  if (j.version > VERSION) throw new Error('더 새로운 버전에서 만든 파일이에요. 페이지를 새로 고친 뒤 다시 해 주세요.');
  const out = { records: {}, progress: {}, mine: [], settings: readSettings(j.settings), last: okId(j.last) ? j.last : null, at: new Date(j.exportedAt) };
  for (const r of Object.values(j.records)) {
    if (!isObj(r) || !okId(r.workId) || !/^\d{4}-\d\d-\d\d$/.test(r.date)) continue;
    const c = { date: r.date, workId: r.workId, title: String(r.title ?? '').slice(0, 60) };
    for (const f of ['ms', 'strokes', 'typed', 'errors', 'chars', 'paras', 'last']) c[f] = num(r[f]);
    out.records[c.date + '|' + c.workId] = c;
  }
  for (const [id, p] of Object.entries(j.progress)) {
    if (!okId(id) || !isObj(p)) continue;
    const s = isObj(p.S) ? p.S : {};
    out.progress[id] = {
      idx: int(p.idx), total: int(p.total), done: int(p.done),
      S: { strokes: num(s.strokes), typed: num(s.typed), errors: num(s.errors), ms: num(s.ms) },
    };
  }
  for (const m of Array.isArray(j.mine) ? j.mine : [])
    if (isObj(m) && okId(m.id) && typeof m.raw === 'string')
      out.mine.push({ id: m.id, title: String(m.title ?? '').slice(0, 60) || '제목 없는 글', added: num(m.added), raw: m.raw });
  return out;
}

// 더 많이 나간 쪽: 완독 횟수 → 문단 위치
const further = (a, b) => !a ? b : (((b.done || 0) - (a.done || 0)) || (b.idx - a.idx)) > 0 ? b : a;

export function combine(cur, file, mode) {
  const f = clone({ records: file.records, progress: file.progress, mine: file.mine, settings: file.settings, last: file.last });
  if (mode === 'replace') return { ...f, settings: f.settings || cur.settings };
  const o = clone(cur);
  // 아직 아무것도 안 친 브라우저면 읽던 작품도 파일을 따른다
  if (f.last && !Object.keys(o.records).length && !Object.keys(o.progress).length) o.last = f.last;
  // 같은 날·같은 작품은 더하지 않고 많이 쓴 쪽만: 같은 파일을 두 번 가져와도 숫자가 부풀지 않는다
  for (const [k, r] of Object.entries(f.records)) if (!o.records[k] || r.chars > o.records[k].chars) o.records[k] = r;
  for (const [k, p] of Object.entries(f.progress)) o.progress[k] = further(o.progress[k], p);
  const have = new Set(o.mine.map(m => m.id));
  o.mine.push(...f.mine.filter(m => !have.has(m.id)));
  o.settings = o.settings || f.settings;
  return o;
}

export function summary(d) {
  const rs = Object.values(d.records);
  return {
    days: new Set(rs.map(r => r.date)).size,
    chars: rs.reduce((n, r) => n + (r.chars || 0), 0),
    works: Object.values(d.progress).filter(p => p.idx || p.done).length,
    mine: d.mine.length,
  };
}
