// PDF → 문단 텍스트. pdf.js는 PDF를 처음 열 때만 불러온다.
// 모든 처리는 브라우저 안에서 하고, 파일을 서버로 보내지 않는다.

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';
let lib = null;
async function pdfjs() {
  if (!lib) {
    lib = await import(PDFJS + '/build/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = PDFJS + '/build/pdf.worker.min.mjs';
  }
  return lib;
}

// 결과: { paras: [[{text, sp}]], pages, removed, chars }
//  - paras: 문단마다 줄 목록. sp = 그 줄 끝에 공백이 남아 있었는지 (줄바꿈 자리 띄어쓰기 단서)
export async function extract(data, onProgress) {
  const { getDocument } = await pdfjs();
  let doc;
  try {
    doc = await getDocument({
      data, cMapUrl: PDFJS + '/cmaps/', cMapPacked: true, standardFontDataUrl: PDFJS + '/standard_fonts/',
    }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new Error('암호가 걸린 PDF는 열 수 없어요.');
    throw e;
  }

  // 1) 쪽마다 글자 조각을 줄로 묶기
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    onProgress && onProgress(p, doc.numPages);
    const tc = await (await doc.getPage(p)).getTextContent();
    const lines = []; let cur = null;
    const push = () => { if (cur && cur.text.trim()) lines.push(cur); cur = null; };
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
      if (!cur || Math.abs(y - cur.y) > h * 0.5) { push(); cur = { text: '', x, y, h, right: x }; }
      else if (x - cur.right > h * 0.25 && !cur.text.endsWith(' ') && it.str && !it.str.startsWith(' ')) cur.text += ' ';
      cur.text += it.str; cur.right = x + (it.width || 0);
      if (it.hasEOL) push();
    }
    push();
    pages.push(lines.map(l => ({ ...l, sp: /\s$/.test(l.text), text: l.text.replace(/\s+/g, ' ').trim() })));
  }

  // 2) 머리글·바닥글(여러 쪽에 되풀이되는 줄)과 쪽번호 빼기
  const norm = s => s.replace(/\d+/g, '#');
  const freq = {};
  pages.forEach(ls => new Set(ls.map(l => norm(l.text))).forEach(k => freq[k] = (freq[k] || 0) + 1));
  let removed = 0;
  const noise = l => /^[-–—\s]*\d{1,4}[-–—\s]*$/.test(l.text)
    || /(^|\s)(page\s*)?\d+\s*(\/|of)\s*\d+$/i.test(l.text)
    || (pages.length >= 3 && freq[norm(l.text)] >= Math.max(3, pages.length * 0.5));
  const kept = pages.map(ls => ls.filter(l => noise(l) ? (removed++, false) : true));

  // 3) 줄 → 문단: 줄 간격이 넓거나, 들여쓰기·가운데 정렬이거나, 앞줄이 문장 끝에서 짧게 끝나면 새 문단
  const paras = []; let cur = [], prev = null;
  for (const ls of kept) {
    if (!ls.length) continue;
    const xc = {}; ls.forEach(l => { const k = Math.round(l.x); xc[k] = (xc[k] || 0) + 1; });
    const left = +Object.entries(xc).sort((a, b) => b[1] - a[1])[0][0];   // 가장 흔한 줄 시작 = 본문 왼쪽 여백
    const rs = ls.map(l => l.right).sort((a, b) => a - b), maxR = rs[Math.floor(rs.length * 0.9)];
    const gaps = [];
    for (let i = 1; i < ls.length; i++) { const g = ls[i - 1].y - ls[i].y; if (g > 0) gaps.push(g); }
    gaps.sort((a, b) => a - b);
    const med = gaps[Math.floor(gaps.length / 2)] || ls[0].h * 1.5;
    ls.forEach((l, i) => {
      let brk = false;
      if (prev) {
        const gap = i > 0 ? ls[i - 1].y - l.y : null;
        const shortEnd = /[.!?。"'”’)]$/.test(prev.text) && prev.right < prev.maxR - prev.h * 2;
        const indent = l.x > left + l.h * 0.6, centered = l.x > left + l.h * 4;
        const prevCentered = prev.x > prev.left + prev.h * 4;
        brk = (gap !== null && gap > med * 1.45) || indent || centered || prevCentered || shortEnd;
      }
      if (brk && cur.length) { paras.push(cur); cur = []; }
      cur.push({ text: l.text, sp: l.sp });
      prev = { ...l, maxR, left };
    });
  }
  if (cur.length) paras.push(cur);

  const chars = paras.flat().reduce((n, l) => n + l.text.replace(/\s/g, '').length, 0);
  return { paras, pages: doc.numPages, removed, chars };
}

// 줄을 문단으로 이어 붙이기
//  mode 'auto'  : PDF에 줄 끝 공백 단서가 충분하면 그것을 따르고, 아니면 띄어 씀
//  mode 'space' : 줄바꿈 자리는 항상 띄어 씀
//  mode 'join'  : 한글-한글 사이 줄바꿈은 붙여 씀 (낱말 중간에서 줄이 바뀌는 PDF용)
export function joinLines(paras, mode = 'auto') {
  const all = paras.flat();
  const signal = all.filter(l => l.sp).length > all.length * 0.15;
  return paras.map(lines => {
    let buf = '';
    lines.forEach((l, i) => {
      if (!i) { buf = l.text; return; }
      const p = lines[i - 1];
      const hangulBoundary = /[가-힣]$/.test(buf) && /^[가-힣]/.test(l.text);
      if (/[A-Za-z]-$/.test(buf)) buf = buf.slice(0, -1) + l.text;              // 영어 하이픈 줄바꿈
      else if (mode === 'join' && hangulBoundary) buf += l.text;
      else if (mode === 'auto' && signal && !p.sp && hangulBoundary) buf += l.text;
      else buf += ' ' + l.text;
    });
    return buf;
  }).join('\n\n');
}
