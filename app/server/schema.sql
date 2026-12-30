-- D1. 금액은 모두 센. 색인을 늘리면 쓰기 행이 늘어 무료 한도를 쓰므로 꼭 필요한 것만 둔다.
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
-- 끄는 스위치. '': 모두 열림, 'make': 만들기만 닫음, 'all': 만들기와 후원을 닫음(모르는 값도 all로 본다). 다시 배포하지 않아도 바로 듣는다(server/ops.mjs).
INSERT OR IGNORE INTO meta (k, v) VALUES ('closed', '');

-- 하루(UTC)에 새로 만든 건수와 사진 바이트. 한도는 rules.js의 DAILY. 지우거나 다시 만들어도 돌려주지 않는다.
CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, n INTEGER NOT NULL, bytes INTEGER NOT NULL) WITHOUT ROWID;

-- status: unverified(사람이 확인하기 전) 또는 verified. demo는 처음부터 확인된 가상의 보호소다.
CREATE TABLE IF NOT EXISTS shelters (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified', 'verified')), key_hash TEXT, created INTEGER NOT NULL) WITHOUT ROWID;
INSERT OR IGNORE INTO shelters (id, name, status, created) VALUES ('demo', 'Demo shelter', 'verified', 0);

-- received와 matched는 후원과 같은 거래에서만 바뀐다. photos는 KV의 열쇠, shape은 사진마다 크기와 보여 주는 방법.
-- checks는 자동 확인의 결과 { like: 닮은 사진 수, reasons: 만든 사람에게 준 문장 }. 공개 응답에는 닮은 사진이 있는지만 나간다.
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY, created INTEGER NOT NULL, expires INTEGER, shelter TEXT NOT NULL, name TEXT NOT NULL, captions TEXT NOT NULL, need TEXT NOT NULL,
  goal INTEGER NOT NULL, match_limit INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0, matched INTEGER NOT NULL DEFAULT 0,
  photos TEXT NOT NULL, shape TEXT NOT NULL, checks TEXT NOT NULL, owner_hash TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS gifts (campaign TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, cents INTEGER NOT NULL, method TEXT NOT NULL, fee INTEGER NOT NULL, net INTEGER NOT NULL, match INTEGER NOT NULL CHECK (match >= 0), PRIMARY KEY (campaign, id)) WITHOUT ROWID;

-- 등록 기록. guard.js의 입력. vectors는 int8로 줄인 임베딩들을 이어 base64로(vectors.js): D1은 BLOB을 숫자 배열로 돌려줘서 CPU를 많이 쓴다.
-- device는 브라우저의 무작위 값을 서버 비밀로 서명한 것이고, 하루가 지나면 지운다.
CREATE TABLE IF NOT EXISTS registers (created INTEGER NOT NULL, campaign TEXT NOT NULL, shelter TEXT NOT NULL, device TEXT NOT NULL, stats TEXT NOT NULL, vectors TEXT NOT NULL, PRIMARY KEY (created, campaign)) WITHOUT ROWID;

-- 신고: 어느 캠페인, 이유, 시각만. 누가 했는지는 적지 않는다. 신고로 페이지가 내려가지는 않는다. 사람이 보고 내리는 법은 docs/HOSTING.md.
CREATE TABLE IF NOT EXISTS reports (campaign TEXT NOT NULL, at INTEGER NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (campaign, at, reason)) WITHOUT ROWID;

-- 영상 속 QR이 여는 페이지. ops.mjs의 pin이 넣는다. 기한은 campaigns.expires에 있고, 여기 있는 demo 캠페인의 모의 후원은 매시간 0으로 되돌린다.
CREATE TABLE IF NOT EXISTS pins (campaign TEXT PRIMARY KEY) WITHOUT ROWID;

-- 아직 지우지 못한 사진(KV의 열쇠). 캠페인을 지우는 거래 안에서 함께 적고, KV에서 지우면 없앤다. 남은 것은 매시간 예약이 다시 지운다.
CREATE TABLE IF NOT EXISTS trash (file TEXT PRIMARY KEY, campaign TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;

-- 이미 쓴 값. 두 번째 삽입은 실패하고 그 거래 전체가 되돌아간다.
CREATE TABLE IF NOT EXISTS nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
