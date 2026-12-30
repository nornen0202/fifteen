// 모든 정적 파일에 붙이는 머리글. 열려 있을 때는 build.mjs가 _headers에 적고, 잠근 동안은 worker.js가 붙인다.
// 스크립트는 우리 파일만. 이름에 스크립트가 들어와도 실행되지 않게 하는 두 번째 막이다(첫째는 글자로만 그리는 것)
// noindex: 캠페인 화면은 주소의 # 뒤에 있어 검색 엔진에는 모두 '/' 한 쪽이다. 그래서 사이트 전체를 뺀다
export const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' blob: data:; media-src blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'X-Robots-Tag': 'noindex',
};
