import { toParas, toParaLines, strokes, countChars, escHTML } from './text.js';
import { mine, progress, records, settings, lastWork, lastExport, snapshot, restore, today } from './store.js';
import { makeBackup, readBackup, combine, summary } from './backup.js';
import { extract, joinLines } from './pdf.js';
import { sound, SOUND_KINDS } from './sound.js';

const $ = id => document.getElementById(id);
const CHARS_PER_MIN = 120;   // 예상 시간 계산용 (한글 약 300타/분)

// ============ 작품 목록 ============
let LIB = [], MINE = [];
const textCache = new Map();

async function loadLibrary() {
  const r = await fetch('data/library.json');
  LIB = (await r.json()).map(w => ({ ...w, kind: 'lib' }));
}
async function loadMine() {
  MINE = (await mine.all()).map(w => ({ ...w, kind: 'mine', genre: '내 글', chars: countChars(w.raw) }))
    .sort((a, b) => b.added - a.added);
}
const allWorks = () => [...MINE, ...LIB];
const findWork = id => allWorks().find(w => w.id === id);

async function parasOf(w) {
  if (textCache.has(w.id)) return textCache.get(w.id);
  const raw = w.kind === 'mine' ? w.raw : await (await fetch(`data/works/${w.id}.txt`)).text();
  const p = toParas(raw);
  textCache.set(w.id, p);
  return p;
}

// ============ 필사 (타자) ============
const inp = $('inp');
const freshS = () => ({ strokes: 0, typed: 0, errors: 0, ms: 0 });
const T = {
  w: null, paras: [], idx: 0, S: freshS(), done: 0,
  sess: freshS(), paraMs: 0, lastKey: 0, composing: false, errs: new Set(), live: 0,
  wrongNow: new Set(),   // 지금 틀려 있는 자리 (알림음은 새로 틀린 자리에서만)
};

async function openWork(id) {
  const w = findWork(id) || LIB[0];
  if (!w) return;
  const paras = await parasOf(w);
  T.w = w; T.paras = paras;
  // 문단까지의 누적 글자 수 (진행률 계산용, 긴 장편도 매초 다시 세지 않도록)
  T.prefix = [0]; for (const p of paras) T.prefix.push(T.prefix.at(-1) + countChars(p));
  const p = progress.get(w.id);
  T.idx = p && p.idx < paras.length ? p.idx : 0;
  T.S = p?.S || freshS(); T.done = p?.done || 0;
  T.sess = freshS();
  lastWork.set(w.id);
  $('title').textContent = w.title;
  $('by').textContent = w.kind === 'mine' ? '내 글' : `${w.author} · ${w.year}`;
  document.title = `${w.title} — 필사`;
  resetPara();
  updateStats();
}
function saveProgress() {
  if (!T.w) return;
  progress.set(T.w.id, { idx: T.idx, total: T.paras.length, S: T.S, done: T.done });
}
function resetPara() {
  inp.value = ''; T.errs = new Set(); T.wrongNow = new Set(); T.paraMs = 0; T.live = 0;
  render();
}

function render() {
  if (!T.w) return;
  const tgt = T.paras[T.idx] || '', v = inp.value;
  let html = '', live = 0, newWrong = false;
  const wrong = new Set();
  for (let i = 0; i < tgt.length; i++) {
    const t = tgt[i];
    let cls = 'rest';
    if (i < v.length) {
      if (T.composing && i === v.length - 1) cls = 'comp';
      else if (v[i] === t) { cls = 'ok'; live += strokes(t); }
      else { cls = 'err'; T.errs.add(i); wrong.add(i); if (!T.wrongNow.has(i)) newWrong = true; }
    }
    if (i === v.length) cls += ' caret';
    const shown = cls === 'comp' ? v[i] : (t === ' ' && cls === 'err' ? '␣' : t);
    html += `<span class="${cls}">${escHTML(shown)}</span>`;
  }
  if (v.length >= tgt.length) html += '<span class="caret">&#8203;</span>';
  T.live = live;
  if (newWrong) sound.error();
  T.wrongNow = wrong;
  const ahead = +settings.get().ahead;
  const prev = T.idx > 0 ? `<p class="para done">${escHTML(T.paras[T.idx - 1])}</p>` : '';
  const next = T.paras.slice(T.idx + 1, T.idx + 1 + ahead).map(p => `<p class="para next">${escHTML(p)}</p>`).join('');
  $('paras').innerHTML = prev + `<p class="para cur">${html}</p>` + next;
  $('pos').textContent = `${(T.idx + 1).toLocaleString()} / ${T.paras.length.toLocaleString()} 문단`;
}

function finishPara() {
  const tgt = T.paras[T.idx], v = inp.value;
  const n = Math.min(v.length, tgt.length);
  let st = 0;
  for (let i = 0; i < n; i++) if (v[i] === tgt[i]) st += strokes(tgt[i]);
  const d = { strokes: st, typed: n, errors: [...T.errs].filter(i => i < n).length, ms: T.paraMs };
  for (const k in d) { T.S[k] += d[k]; T.sess[k] += d[k]; }
  records.add(T.w.id, T.w.title, { ...d, chars: countChars(tgt.slice(0, n)), paras: 1 });
  T.idx++;
  sound.para();
  if (T.idx >= T.paras.length) return finishWork();
  saveProgress(); resetPara(); updateStats();
}

function finishWork() {
  const S = T.S;
  $('doneTitle').textContent = `「${T.w.title}」 필사를 마쳤어요`;
  $('doneStats').innerHTML = tiles([
    [cpm(S.strokes, S.ms), '평균 타/분'], [acc(S), '정확도'], [fmtDur(S.ms), '걸린 시간'],
  ]);
  T.done++; T.idx = 0; T.S = freshS(); T.sess = freshS();
  saveProgress(); resetPara(); updateStats();
  openModal('doneModal');
}

function tick() {   // 실제로 타자 친 시간만 잰다 (5초 넘게 멈춘 시간은 빼기)
  const now = Date.now();
  if (T.lastKey && now - T.lastKey < 5000) T.paraMs += now - T.lastKey;
  T.lastKey = now;
  $('stage').classList.add('typing');
  clearTimeout(tick.t); tick.t = setTimeout(() => $('stage').classList.remove('typing'), 800);
}

function updateStats() {
  if (!T.w) return;
  const ms = T.sess.ms + T.paraMs;
  $('cpm').textContent = ms > 3000 ? cpm(T.sess.strokes + T.live, ms) : 0;
  const typed = T.sess.typed + inp.value.length, errors = T.sess.errors + T.errs.size;
  $('acc').textContent = typed ? acc({ typed, errors }) : '-';
  $('time').textContent = clock(ms);
  const doneChars = T.prefix[T.idx], total = T.prefix.at(-1);
  const pct = total ? doneChars / total * 100 : 0;
  $('progtxt').textContent = `진행률 ${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}% · ${doneChars.toLocaleString()} / ${total.toLocaleString()}자`;
  $('progbar').style.width = pct + '%';
}

// 입력 처리 (한글 조합 중에는 값을 건드리지 않음: 건드리면 조합이 끊긴다)
inp.addEventListener('compositionstart', () => { T.composing = true; });
inp.addEventListener('compositionend', () => { T.composing = false; render(); maybeNext(); });
inp.addEventListener('input', () => {
  tick(); $('hint').hidden = true;
  if (!T.composing && inp.value.includes('\n')) inp.value = inp.value.replace(/\n/g, '');
  render(); updateStats();
  if (!T.composing) maybeNext();
});
inp.addEventListener('keydown', e => {
  // 타자 소리: 실제로 누른 키마다 (한글 조합 중 키는 'Process'로 들어옴)
  if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey &&
      (e.key.length === 1 || e.key === 'Process' || e.key === 'Enter' || e.key === 'Backspace')) {
    sound.key(e.key === 'Process' ? 'a' : e.key);
  }
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    if (inp.value.length >= T.paras[T.idx].length - 1) finishPara();
  }
});
function maybeNext() {
  if (T.composing || !T.w) return;
  const tgt = T.paras[T.idx], v = inp.value;
  if (v.length > tgt.length) { inp.value = v.slice(0, tgt.length); finishPara(); }
  // 마지막 글자가 한글이 아니면(마침표 등) 다 치는 순간 넘어감. 한글이면 조합이 끝날 때(스페이스·Enter) 넘어감
  else if (v.length === tgt.length && v.at(-1) === tgt.at(-1) && !/[가-힣]/.test(v.at(-1))) finishPara();
}
setInterval(() => { if (T.w && currentView() === 'type') updateStats(); }, 1000);

$('stage').addEventListener('click', () => inp.focus());
$('restart').addEventListener('click', () => {
  if (!confirm(`「${T.w.title}」을(를) 처음부터 다시 할까요? 이 작품의 진행 상황이 지워져요.`)) return;
  progress.del(T.w.id); openWork(T.w.id);
});
// ============ 첫 화면 표지 ============
const cover = $('cover');
const coverOpen = () => !cover.hidden && !cover.classList.contains('leave');
function closeCover() {
  if (!coverOpen()) return;
  try { sessionStorage.setItem('pilsa:cover', '1'); } catch (e) {}
  cover.classList.add('leave');
  setTimeout(() => { cover.hidden = true; }, 500);
  if (currentView() === 'type') inp.focus();
}
$('coverStart').addEventListener('click', closeCover);
// 표지가 떠 있는 동안에는 키가 입력칸으로 가지 않게 막고, Enter로 시작
document.addEventListener('keydown', e => {
  if (!coverOpen()) return;
  if (e.key === 'Tab') return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === 'Enter' || e.key === ' ') closeCover();
}, true);
if (coverOpen()) $('coverStart').focus();
// 필사 화면에서는 아무 곳에서나 글자를 치면 입력칸으로
document.addEventListener('keydown', e => {
  if (currentView() !== 'type' || document.querySelector('.modal.open')) return;
  if (document.activeElement === inp || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.length === 1 || e.key === 'Process') inp.focus();
});

// ============ 화면 전환 ============
const currentView = () => (location.hash.replace(/^#\/?/, '') || 'type');
function route() {
  let v = currentView();
  if (!['type', 'library', 'records'].includes(v)) v = 'type';
  for (const s of document.querySelectorAll('.view')) s.hidden = s.id !== 'view-' + v;
  for (const a of document.querySelectorAll('nav a')) a.classList.toggle('on', a.dataset.view === v);
  if (v === 'library') renderLibrary();
  if (v === 'records') renderRecords();
  if (v === 'type') { document.title = T.w ? `${T.w.title} — 필사` : '필사'; if (!coverOpen()) setTimeout(() => inp.focus(), 0); updateStats(); }
  else document.title = (v === 'library' ? '서재' : '기록') + ' — 필사';
}
window.addEventListener('hashchange', route);

// ============ 서재 ============
let filter = '전체';
function renderLibrary() {
  const works = allWorks();
  const genres = ['전체', '소설', '장편소설', '수필', '내 글'];
  const count = g => g === '전체' ? works.length : works.filter(w => w.genre === g).length;
  $('chips').innerHTML = genres.filter(g => g === '전체' || g === '내 글' || count(g))
    .map(g => `<button data-g="${g}" class="${g === filter ? 'on' : ''}">${g}<em>${count(g)}</em></button>`).join('');
  const q = $('q').value.trim();
  const list = works.filter(w => (filter === '전체' || w.genre === filter) &&
    (!q || w.title.includes(q) || (w.author || '').includes(q)));
  if (!list.length) {
    $('grid').innerHTML = `<div class="empty">${filter === '내 글' && !q ? '아직 넣은 글이 없어요. 오른쪽 위 "+ 내 글 넣기"로 PDF나 텍스트를 넣어 보세요.' : '찾는 작품이 없어요.'}</div>`;
    return;
  }
  $('grid').innerHTML = list.map(w => {
    const p = progress.get(w.id);
    const pct = p && p.total ? Math.round(p.idx / p.total * 100) : 0;
    const sub = w.kind === 'mine' ? `${new Date(w.added).toLocaleDateString('ko-KR')} 추가` : `${w.author} · ${w.year}`;
    const badge = p?.done ? `완독 ${p.done}회` : pct ? `${pct}%` : '';
    return `<div class="card ${T.w?.id === w.id ? 'on' : ''}" data-id="${w.id}" tabindex="0">
      <div class="genre">${escHTML(w.genre)}</div>
      <b>${escHTML(w.title)}</b>
      <div class="meta">${escHTML(sub)}</div>
      <div class="meta">${w.chars.toLocaleString()}자 · 약 ${fmtDur(w.chars / CHARS_PER_MIN * 60000)}</div>
      ${badge ? `<span class="pct">${badge}</span>` : ''}
      <div class="bar"><i style="width:${pct}%"></i></div>
      ${w.kind === 'mine' ? '<button class="del" title="지우기">지우기</button>' : ''}
    </div>`;
  }).join('');
}
$('chips').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { filter = b.dataset.g; renderLibrary(); } });
$('q').addEventListener('input', renderLibrary);
$('grid').addEventListener('click', e => {
  const card = e.target.closest('.card'); if (!card) return;
  if (e.target.classList.contains('del')) return removeMine(card.dataset.id);
  pickWork(card.dataset.id);
});
$('grid').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('card')) pickWork(e.target.dataset.id); });
async function pickWork(id) { await openWork(id); location.hash = '#/'; }

async function removeMine(id) {
  const w = findWork(id);
  if (!w || !confirm(`「${w.title}」을(를) 지울까요? 진행 상황도 함께 지워져요.`)) return;
  await mine.del(id); progress.del(id); textCache.delete(id);
  await loadMine();
  if (T.w?.id === id) { T.w = null; await openWork(LIB[0].id); }
  renderLibrary();
}

// ============ 기록 ============
function renderRecords() {
  const rs = Object.values(records.all());
  const sum = f => rs.reduce((n, r) => n + (r[f] || 0), 0);
  const tot = { ms: sum('ms'), strokes: sum('strokes'), typed: sum('typed'), errors: sum('errors'), chars: sum('chars') };
  const days = new Set(rs.map(r => r.date)).size;
  $('lastExport').textContent = lastExport.get() ? `마지막으로 내보낸 날: ${lastExport.get()}` : '아직 내보낸 적이 없어요.';
  $('tiles').innerHTML = tiles([
    [tot.chars.toLocaleString() + '자', '지금까지 옮겨 쓴 글자'],
    [fmtDur(tot.ms), `필사한 시간 · ${days}일`],
    [tot.ms > 3000 ? cpm(tot.strokes, tot.ms) : '-', '평균 타/분'],
    [tot.typed ? acc(tot) : '-', '평균 정확도'],
  ]);
  // 최근 14일 그래프 (하루 글자 수)
  const byDay = {};
  rs.forEach(r => byDay[r.date] = (byDay[r.date] || 0) + r.chars);
  const cols = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); cols.push(today(d)); }
  const max = Math.max(1, ...cols.map(d => byDay[d] || 0));
  $('chart').innerHTML = cols.map((d, i) => {
    const v = byDay[d] || 0, [, m, dd] = d.split('-');
    const label = i === 13 ? '오늘' : (i % 2 === 1 ? `${+m}/${+dd}` : '');
    return `<div class="col ${v ? '' : 'zero'}" data-tip="${+m}월 ${+dd}일 · ${v.toLocaleString()}자"><i style="height:${v / max * 100}%"></i><span>${label}</span></div>`;
  }).join('');
  // 최근 필사
  const recent = rs.sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, 30);
  $('recent').innerHTML = recent.length ? `<table><thead><tr><th>날짜</th><th>작품</th><th class="num">글자</th><th class="num">타/분</th><th class="num">정확도</th><th class="num">시간</th></tr></thead><tbody>${
    recent.map(r => `<tr><td>${r.date.slice(5).replace('-', '/')}</td><td>${escHTML(r.title)}</td><td class="num">${r.chars.toLocaleString()}</td><td class="num">${r.ms > 3000 ? cpm(r.strokes, r.ms) : '-'}</td><td class="num">${r.typed ? acc(r) : '-'}</td><td class="num">${fmtDur(r.ms)}</td></tr>`).join('')
  }</tbody></table>` : '<div class="empty">아직 기록이 없어요. 한 문단만 옮겨 써도 여기에 쌓여요. 다른 기기에서 쓰던 기록은 위의 "가져오기"로 불러올 수 있어요.</div>';
}
$('clearRecords').addEventListener('click', () => {
  if (confirm('지금까지의 기록(그래프·최근 필사)을 모두 지울까요? 작품별 진행 상황은 그대로 남아요.')) { records.clear(); renderRecords(); }
});

// ============ 기록 내보내기 · 가져오기 ============
let expData = null, expMine = true;
const expName = () => `필사-기록-${today()}.json`;
function renderExport() {
  const s = summary(makeBackup(expData, expMine)), n = expData.mine.length;
  const none = !s.days && !s.works && !n;
  $('expRecords').textContent = `${s.days}일 · ${s.chars.toLocaleString()}자`;
  $('expWorks').textContent = `${s.works}편`;
  $('expMine').textContent = `내 글 ${n}편`;
  $('expMineSwitch').classList.toggle('on', expMine);
  $('expMineSwitch').setAttribute('aria-checked', expMine);
  $('expMineNote').hidden = !n;
  $('expName').textContent = '파일 이름: ' + expName();
  $('doExport').disabled = none;
  $('expStatus').textContent = none ? '아직 내보낼 기록이 없어요.' : '';
}
$('openExport').addEventListener('click', async () => {
  try { expData = await snapshot(); } catch (e) { return toast('저장된 기록을 읽지 못했어요. 페이지를 새로 고친 뒤 다시 해 주세요.'); }
  expMine = true; renderExport(); openModal('expModal');
});
$('expMineSwitch').addEventListener('click', () => { expMine = !expMine; renderExport(); });
$('doExport').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(makeBackup(expData, expMine))], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = expName(); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  lastExport.set(today());
  closeModal('expModal'); renderRecords();
  toast('파일로 내보냈어요. 다운로드 폴더를 확인해 주세요.');
});

let impData = null, impCur = null, impMode = 'merge', undoData = null;
const impStatus = msg => { $('impStatus').textContent = msg; };
function impStep(review) { $('impPick').hidden = review; $('impReview').hidden = !review; impStatus(''); }
$('openImport').addEventListener('click', () => { impStep(false); openModal('impModal'); });
$('impBack').addEventListener('click', () => impStep(false));
async function takeBackup(f) {
  if (!f) return;
  if (f.size > 200 * 1024 * 1024) return impStatus('파일이 너무 커요. 필사에서 내보낸 파일이 맞는지 확인해 주세요.');
  try { impData = readBackup(await f.text()); impCur = await snapshot(); }
  catch (e) { return impStatus(e.message || '파일을 읽지 못했어요.'); }
  impMode = 'merge';
  $('impName').textContent = f.name + (isNaN(impData.at) ? '' : ` · ${impData.at.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}에 내보냄`);
  impStep(true); renderImport();
}
function renderImport() {
  const merge = impMode === 'merge';
  for (const b of $('impMode').children) b.classList.toggle('on', b.dataset.v === impMode);
  $('impNote').classList.toggle('warn', !merge);
  $('impNote').textContent = merge
    ? '지금 기록은 그대로 두고 파일 내용을 더해요. 같은 작품은 더 많이 나간 쪽으로 이어지고, 같은 날 같은 작품은 많이 쓴 쪽만 남겨요.'
    : '지금 이 브라우저의 기록과 내 글을 지우고, 파일 내용으로 바꿔요.';
  $('doImport').textContent = merge ? '합치기' : '바꾸기';
  const cols = [impCur, impData, combine(impCur, impData, impMode)].map(summary);
  $('impCmp').innerHTML = [['필사한 날', 'days', '일'], ['글자', 'chars', '자'], ['진행 중·완독', 'works', '편'], ['내 글', 'mine', '편']]
    .map(([l, k, u]) => `<tr><td>${l}</td>${cols.map(c => `<td class="num">${c[k].toLocaleString()}${u}</td>`).join('')}</tr>`).join('');
}
$('impMode').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { impMode = b.dataset.v; renderImport(); } });
$('impFile').addEventListener('change', e => { takeBackup(e.target.files[0]); e.target.value = ''; });
const impDrop = $('impDrop');
['dragenter', 'dragover'].forEach(ev => impDrop.addEventListener(ev, e => { e.preventDefault(); impDrop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => impDrop.addEventListener(ev, e => { e.preventDefault(); impDrop.classList.remove('over'); }));
impDrop.addEventListener('drop', e => takeBackup(e.dataTransfer.files[0]));

// 저장소를 바꾼 뒤에는 화면이 들고 있던 값(열린 작품·위치)도 다시 읽는다
async function applyData(d) {
  await restore(d);
  textCache.clear();
  await loadMine();
  applySettings();
  await openWork(lastWork.get());
  renderRecords();
}
$('doImport').addEventListener('click', async () => {
  $('doImport').disabled = true;
  try {
    await applyData(combine(impCur, impData, impMode));
    undoData = impCur;
    closeModal('impModal');
    toast(impMode === 'merge' ? '파일의 기록을 합쳤어요.' : '파일의 기록으로 바꿨어요.', true);
  } catch (e) {
    console.error(e);
    impStatus('가져오지 못했어요. 브라우저 저장 공간이 부족할 수 있어요. 지금 기록은 그대로예요.');
  }
  $('doImport').disabled = false;
});
$('undoImport').addEventListener('click', async () => {
  const d = undoData; if (!d) return;
  hideToast();
  try { await applyData(d); toast('가져오기 전으로 되돌렸어요.'); }
  catch (e) { console.error(e); toast('되돌리지 못했어요.'); }
});
function toast(msg, undo) {
  $('toastMsg').textContent = msg; $('undoImport').hidden = !undo; $('toast').hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(hideToast, undo ? 15000 : 4000);
}
function hideToast() { $('toast').hidden = true; undoData = null; clearTimeout(toast.t); }
window.addEventListener('hashchange', hideToast);   // 다른 화면에서 새로 친 기록을 되돌리기가 지우지 않도록

// ============ 내 글 넣기 ============
let pdfResult = null, edited = false;
function openAdd() {
  openModal('addModal');
  pdfResult = null; edited = false;
  setStatus(''); $('joinRow').hidden = true;
  $('mTitle').value = ''; $('mText').value = ''; updCount();
}
$('openAdd').addEventListener('click', openAdd);
function setStatus(msg, bad) { const s = $('status'); s.textContent = msg; s.classList.toggle('bad', !!bad); }
function updCount() {
  const t = $('mText').value;
  $('mCount').textContent = t.trim() ? `${countChars(t).toLocaleString()}자` : '';
  $('saveAdd').disabled = !t.trim();
}
$('mText').addEventListener('input', () => { edited = true; updCount(); });

const drop = $('drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) handleFile(f); });
$('file').addEventListener('change', e => { const f = e.target.files[0]; if (f) handleFile(f); e.target.value = ''; });

async function handleFile(f) {
  $('mTitle').value = f.name.replace(/\.(pdf|txt)$/i, '');
  pdfResult = null; edited = false; $('joinRow').hidden = true;
  try {
    if (/\.txt$/i.test(f.name) || f.type === 'text/plain') {
      let text = await f.text();
      if (text.includes('\uFFFD')) text = new TextDecoder('euc-kr').decode(await f.arrayBuffer()); // 옛 한글 TXT(EUC-KR)
      $('mText').value = text.trim();
      setStatus('텍스트 파일을 불러왔어요.');
    } else if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
      if (f.size > 50 * 1024 * 1024) return setStatus('50MB가 넘는 PDF는 넣을 수 없어요.', true);
      setStatus('PDF에서 글자를 뽑는 중이에요…');
      const r = await extract(await f.arrayBuffer(), (p, n) => setStatus(`PDF에서 글자를 뽑는 중이에요… (${p}/${n}쪽)`));
      if (r.chars < r.pages * 20) {
        setStatus('글자를 거의 찾지 못했어요. 스캔한 이미지 PDF는 아직 지원하지 않아요.', true);
        $('mText').value = joinLines(r.paras); updCount(); return;
      }
      pdfResult = r;
      $('mText').value = joinLines(r.paras, 'auto');
      setJoinMode('auto'); $('joinRow').hidden = false;
      setStatus(`${r.pages}쪽에서 ${r.chars.toLocaleString()}자를 뽑았어요.${r.removed ? ` 머리글·쪽번호 ${r.removed}줄은 뺐어요.` : ''} 어색한 곳은 아래에서 고쳐 주세요.`);
    } else return setStatus('PDF나 TXT 파일만 넣을 수 있어요.', true);
  } catch (err) {
    console.error(err);
    setStatus(navigator.onLine ? '파일을 읽지 못했어요: ' + (err.message || err) : 'PDF를 읽으려면 인터넷 연결이 필요해요.', true);
  }
  updCount();
}
function setJoinMode(v) { for (const b of $('joinMode').children) b.classList.toggle('on', b.dataset.v === v); }
$('joinMode').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !pdfResult) return;
  if (edited && !confirm('줄바꿈 방식을 바꾸면 아래 칸에서 고친 내용이 사라져요. 바꿀까요?')) return;
  setJoinMode(b.dataset.v);
  $('mText').value = joinLines(pdfResult.paras, b.dataset.v); edited = false; updCount();
});

$('saveAdd').addEventListener('click', async () => {
  const raw = toParaLines($('mText').value);
  if (!toParas(raw).length) return setStatus('필사할 글이 없어요.', true);
  const w = { id: 'mine-' + Date.now().toString(36), title: $('mTitle').value.trim() || '제목 없는 글', added: Date.now(), raw };
  try { await mine.put(w); }
  catch (e) { return setStatus('브라우저 저장 공간이 부족해요. 오래된 내 글을 지운 뒤 다시 해 주세요.', true); }
  await loadMine();
  closeModal('addModal');
  await pickWork(w.id);
});

// ============ 설정 ============
$('soundSeg').innerHTML = SOUND_KINDS.map(k => `<button data-v="${k.id}">${k.name}</button>`).join('');
function applySettings() {
  const s = settings.get();
  document.body.dataset.theme = s.theme;
  document.body.dataset.font = s.font;
  sound.setKind(s.sound); sound.setVolume(s.volume / 100); sound.setError(!!s.errSound);
  $('volRange').value = s.volume;
  $('volOut').textContent = s.volume + '%';
  $('muteBtn').textContent = s.volume == 0 ? '🔇' : s.volume < 40 ? '🔈' : s.volume < 75 ? '🔉' : '🔊';
  $('errSwitch').classList.toggle('on', !!s.errSound);
  $('errSwitch').setAttribute('aria-checked', !!s.errSound);
  for (const el of [$('volRange'), $('muteBtn'), $('errSwitch')]) el.closest('.setrow').style.opacity = s.sound === 'off' ? .4 : 1;
  for (const seg of document.querySelectorAll('[data-set]'))
    for (const b of seg.children) b.classList.toggle('on', b.dataset.v === String(s[seg.dataset.set]));
  render();
}
$('openSettings').addEventListener('click', () => openModal('setModal'));
for (const seg of document.querySelectorAll('[data-set]')) {
  seg.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    settings.set({ [seg.dataset.set]: b.dataset.v }); applySettings();
    if (seg.dataset.set === 'sound') previewSound();
  });
}
// 소리를 고르면 짧게 들려주기
function previewSound() {
  ['a', 'a', 'a', ' ', 'a', 'a', 'Enter'].forEach((k, i) => setTimeout(() => sound.key(k), i * 110 + Math.random() * 25));
}
$('volRange').addEventListener('input', e => { settings.set({ volume: +e.target.value }); applySettings(); });
$('volRange').addEventListener('change', () => sound.key('a'));
let lastVolume = 50;
$('muteBtn').addEventListener('click', () => {
  const v = settings.get().volume;
  if (v > 0) { lastVolume = v; settings.set({ volume: 0 }); } else settings.set({ volume: lastVolume || 50 });
  applySettings(); sound.key('a');
});
$('errSwitch').addEventListener('click', () => {
  settings.set({ errSound: !settings.get().errSound }); applySettings();
  sound.error();
});

// ============ 모달 공통 ============
function openModal(id) { $(id).classList.add('open'); }
function closeModal(id) { $(id).classList.remove('open'); if (currentView() === 'type') inp.focus(); }
for (const m of document.querySelectorAll('.modal')) {
  m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) closeModal(m.id); });
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { const m = document.querySelector('.modal.open'); if (m) closeModal(m.id); }
});

// ============ 표시 도우미 ============
function cpm(st, ms) { return Math.round(st / (ms / 60000)).toLocaleString(); }
function acc({ typed, errors }) { return Math.max(0, Math.round((1 - errors / typed) * 1000) / 10) + '%'; }
function clock(ms) { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function fmtDur(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return ms > 0 ? '1분 미만' : '0분';
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`;
}
function tiles(list) { return list.map(([v, l]) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`).join(''); }

// ============ 시작 ============
(async function start() {
  applySettings();
  try {
    await loadLibrary();
  } catch (e) {
    $('paras').innerHTML = '<p class="para">작품 목록을 불러오지 못했어요. 이 사이트는 웹 서버에서 열어야 해요. (tools/serve.ps1 참고)</p>';
    return;
  }
  try { await loadMine(); } catch (e) { console.warn('내 글을 불러오지 못했어요', e); }
  await openWork(lastWork.get() || LIB[0].id);
  route();
})();
