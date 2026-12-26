# 필사 — 긴 글 타자 연습

저작권이 끝난 한국 근대 소설·수필과 내 PDF/텍스트로 긴 글 타자 연습을 하는 웹사이트.
빌드 도구 없이 바로 올릴 수 있는 정적 사이트(HTML·CSS·JS 모듈)예요.

## 실행

```powershell
powershell -ExecutionPolicy Bypass -File tools/serve.ps1
```
브라우저에서 http://localhost:8765 을 열어요. (파일을 더블클릭해서 `file://`로 열면 작품 목록을 못 불러와요.)

## 구조

| 경로 | 내용 |
|---|---|
| `index.html` | 화면 뼈대 (필사 · 서재 · 기록 · 설정 · 내 글 넣기) |
| `css/style.css` | 밤/종이 테마, 글자 크기, 모바일 |
| `js/app.js` | 화면 전환, 타자 처리(한글 조합 대응), 서재, 기록, 내 글 넣기 |
| `js/text.js` | 텍스트 정리, 문단 나누기, 한글 타수(자모 단위) 계산 |
| `js/pdf.js` | PDF 글자 뽑기(pdf.js, CDN), 머리글·쪽번호 제거, 줄 → 문단 |
| `js/store.js` | 저장: 내 글은 IndexedDB, 진행·기록·설정은 localStorage |
| `js/backup.js` | 기록 내보내기·가져오기: 백업 파일 만들기, 검사, 합치기 규칙 |
| `data/library.json`, `data/works/*.txt` | 서재 작품 (위키문헌) |
| `tools/works.json` | 서재 작품 목록 |
| `tools/fetch-library.ps1` | 위키문헌에서 작품을 받아 `data/`를 만드는 스크립트 |
| `tools/serve.ps1` | 개발용 로컬 서버 |
| `preview/` | 초기 미리보기 (참고용) |

## 서재 작품 추가

1. `tools/works.json`에 한 줄 추가 (`wiki`는 위키문헌 문서 제목이 다를 때만)
2. `powershell -ExecutionPolicy Bypass -File tools/fetch-library.ps1`

작가 사망 연도가 **1962년 이전**인 작품만 넣으세요. (그 뒤에 돌아가신 작가는 사후 70년 동안 저작권이 있어요.)
번역본·현대어 개작본은 번역자·편집자 권리가 따로 있을 수 있어요.
위키문헌은 요청이 많으면 막히므로 스크립트가 3초 간격으로 받아요.

## 배포

정적 파일만 있으므로 GitHub Pages, Netlify, Cloudflare Pages 등에 폴더째 올리면 돼요. (`tools/`, `preview/`는 올리지 않아도 돼요.)

## 개인정보

내 글(PDF·텍스트)과 기록은 모두 사용자 브라우저에만 저장되고 서버로 보내지 않아요.
