// 텍스트 정리, 문단 나누기, 한글 타수 계산

// 키보드로 치기 어려운 기호를 일반 기호로 바꾸고, 문단(줄) 배열로 돌려준다.
export function clean(raw) {
  return raw
    .replace(/\r/g, '')
    .replace(/[“”„″]/g, '"').replace(/[‘’′]/g, "'")
    .replace(/…+/g, '...').replace(/‥/g, '..').replace(/[—―–─]/g, '-')
    .replace(/[\u00A0\u2000-\u200B\u3000]/g, ' ')            // 특수 공백
    .replace(/[「『]/g, '"').replace(/[」』]/g, '"')
    .replace(/\s*\([\u3400-\u9FFF\uF900-\uFAFF\s,·]+\)/g, '') // (東光學校) 같은 한자 병기 제거
    .split('\n')
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => /[가-힣A-Za-z0-9]/.test(s));
}

// 화면에 한 번에 보여 줄 크기로 긴 문단을 문장 단위로 나눈다.
export function chunk(lines, max = 220) {
  const out = [];
  for (const l of lines) {
    if (l.length <= max) { out.push(l); continue; }
    const sents = l.match(/[^.!?]+[.!?"']*\s*/g) || [l];
    let buf = '';
    for (const s of sents) {
      if ((buf + s).length > max && buf) { out.push(buf.trim()); buf = ''; }
      buf += s;
    }
    if (buf.trim()) out.push(buf.trim());
  }
  // 문장 하나가 너무 길면(쉼표만 있는 긴 문장) 어절 단위로 한 번 더 자름
  return out.flatMap(p => p.length <= max * 1.6 ? [p] : splitWords(p, max));
}
function splitWords(p, max) {
  const words = p.split(' '), out = [];
  let buf = '';
  for (const w of words) {
    if ((buf + ' ' + w).length > max && buf) { out.push(buf); buf = w; }
    else buf = buf ? buf + ' ' + w : w;
  }
  if (buf) out.push(buf);
  return out;
}

export const toParas = raw => chunk(clean(raw));

// 사용자가 붙여 넣은 글: 빈 줄이 있으면 빈 줄로 문단을 나누고, 없으면 줄마다 문단
export function toParaLines(text) {
  text = text.replace(/\r/g, '');
  if (/\n\s*\n/.test(text)) return text.split(/\n\s*\n/).map(p => p.replace(/\n/g, ' ')).join('\n');
  return text;
}

// 한글 타수: 자모 단위 (겹모음·겹받침은 2타)
const CJ = new Set([9, 10, 11, 14, 15, 16, 19]);
const CF = new Set([3, 5, 6, 9, 10, 11, 12, 13, 14, 15, 18]);
export function strokes(ch) {
  const c = ch.charCodeAt(0);
  if (c >= 0xAC00 && c <= 0xD7A3) {
    const s = c - 0xAC00, j = Math.floor(s % 588 / 28), f = s % 28;
    return 1 + (CJ.has(j) ? 2 : 1) + (f ? (CF.has(f) ? 2 : 1) : 0);
  }
  return 1;
}

export const countChars = s => s.replace(/\s/g, '').length;

export function escHTML(s) {
  return String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}
