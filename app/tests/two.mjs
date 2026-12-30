// 두 사람이 쓰는 모습: 브라우저를 두 개 띄워(프로필 폴더가 다르다) 하나가 만들고, 다른 하나가 영상 속 QR의 주소로 열어 후원한다.
// 이어서 서버가 없을 때, 응답을 잃었을 때, 기한이 지났을 때, 지웠을 때, 확인 전 보호소, 스크립트가 든 이름을 본다.
// 사용: node app/tests/two.mjs [--save] [--dist] [이름 일부]   --dist면 배포할 묶음을 정적 파일까지 모두 workerd로 돌린다
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launch } from './browser.mjs';
import { OUT, SHOTS, contrast, h1, layout, open, press, readQr, samples, story, text, type, videoOf } from './kit.mjs';

const save = process.argv.includes('--save'), dist = process.argv.includes('--dist'), only = process.argv.slice(2).find((a) => !a.startsWith('--'));
const one = await launch({ dist }), two = await launch({ share: one }), { url, worker } = one;
const has = async (p, re) => assert.match(await text(p), re), wait = (p, s, timeout = 30000) => p.waitForFunction((t) => document.querySelector('main').innerText.includes(t), { timeout }, s), go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash);
const bad = [], shot = async (p, name) => { for (const width of [390, 1280]) { await p.setViewport({ width, height: 844 }); await new Promise((ok) => setTimeout(ok, 250)); for (const b of [...await layout(p), ...await contrast(p)]) bad.push(`${width}px ${name}: ${b}`); if (save) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(SHOTS, `${width}-${name.startsWith('m3b') ? name : `m3-${name}`}.png`), fullPage: true }); } } await p.setViewport({ width: 390, height: 844 }); };
const make = async (p, more) => { await samples(p); await story(p, more); await press(p, 'Make the reel'); await h1(p, 'is ready', 60000); };
const used = path.join(OUT, 'tmp', 'fixtures', 'used.jpg'), SECRET = /automatic check|filled in|very quickly|within|interval|timing|for \d+ shelters|Needs review/i;
const linkOf = (p) => p.$eval('a.button.big', (a) => a.href), gifts = async (id) => (await worker.db.prepare('SELECT * FROM gifts WHERE campaign = ?').bind(id).all()).results, idOf = (link) => link.match(/#\/c\/(\w+)/)[1];
/** 이 쪽에서만 /api/를 막는다. mode: 'down'(닿지 않음), 'lost'(서버는 받았는데 답을 잃음), 'slow'(요청이 많아 429), 'later'(지웠지만 사진은 아직), null(정상) */
const net = (p, mode) => p.evaluate((m) => { const real = self.realFetch ??= self.fetch.bind(self); self.fetch = async (u, o) => { if (!m || !String(u).startsWith('/api/')) return real(u, o); if (m === 'slow') return Response.json({ error: 'slow-down' }, { status: 429 }); if (m === 'later' && o?.method === 'DELETE') { await real(u, o); return Response.json({ deleted: true, photos: 'later' }); } if (m === 'later') return real(u, o); if (m === 'lost') await real(u, o); throw new TypeError('Failed to fetch'); }; }, mode);

/** 지금 저장된 영상의 끝 화면에서 읽은 QR. 없으면 null */
const codeIn = async (p, name) => { const file = path.join(OUT, 'tmp', name), b = await p.evaluate(async () => { const { store } = await import('/js/store.js'), c = (await store.mine())[0], u = new Uint8Array(await c.video.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }); await writeFile(file, Buffer.from(b, 'base64')); return readQr(file, 13.5, 720); };

const cases = {
  '읽기 제한에 걸리면 까닭과 다시 시도를 보여 준다. 사진이 없어도 장부는 열린다. 사진을 못 지웠으면 그렇게 말한다': async (a, b) => {
    await make(a); const link = await linkOf(a), id = idOf(link), { photos } = await worker.db.prepare('SELECT photos FROM campaigns WHERE id = ?').bind(id).first();
    await b.goto(`${url}/#/`); await b.reload(); await h1(b, 'Fifteen'); await net(b, 'slow'); await go(b, `#/c/${id}`); await h1(b, 'This page didn’t open'); await has(b, /That was a lot of requests in a short time\. Wait a minute, then try again\./); await shot(b, 'm9-slow'); await net(b, null); await press(b, 'Try again'); await h1(b, 'Help Oyen'); await press(b, 'Give RM25'); await h1(b, 'ledger');
    await worker.kv.delete(photos); await b.goto(`${link}/ledger`); await b.reload(); await h1(b, 'Oyen’s ledger'); await has(b, /RM49\.62 received of RM120/); b.expected = /404/;
    await go(a, `#/c/${id}`); await h1(a, 'Help Oyen'); await net(a, 'later'); await press(a, 'Delete this page'); await press(a, 'Delete for good'); await h1(a, 'Oyen’s page is deleted'); await has(a, /We couldn’t delete the photos just now, so our server will try again within the hour\./); assert.doesNotMatch(await text(a), /Give RM/); assert.equal(await a.evaluate(() => document.activeElement.tagName), 'H1'); await shot(a, 'm9-photos-later'); await press(a, 'Go to the start'); await h1(a, 'Fifteen'); assert.doesNotMatch(await text(a), /Made in this browser/);
  },
  '두 프로필: 하나가 만들고, 다른 하나가 QR 주소로 열어 후원, 첫째의 장부에 보임': async (a, b) => {
    await samples(a); await story(a, { delay: 40 }); await has(a, /This also puts a giving page online\. Anyone with the link can see these photos, the name and the story\. We delete the page on \d+ \w+ \d{4}/); await shot(a, '1-notice');
    await press(a, 'Make the reel'); await h1(a, 'is ready', 60000); await has(a, /Anyone with the link can open the giving page until/); await shot(a, '2-ready');
    const file = path.join(OUT, 'tmp', 'two.mp4'); await writeFile(file, await videoOf(a)); const qr = await readQr(file, 13.5, 360); assert.equal(qr, await linkOf(a));
    await b.goto(qr); await b.reload(); await h1(b, 'Help Oyen'); await has(b, /RM120/); assert.doesNotMatch(await text(b), /You made this page/); assert.ok(await b.$('.reel canvas'), '받는 쪽은 사진으로 그린다'); assert.equal(await b.$('.reel video'), null); await shot(b, '3-other-device');
    await press(b, 'Give RM25'); await h1(b, 'Oyen’s ledger'); await has(b, /RM49\.62 received of RM120/);
    await a.goto(`${qr}/ledger`); await a.reload(); await h1(a, 'Oyen’s ledger'); await has(a, /RM49\.62 received of RM120/); await shot(a, '4-maker-ledger');
    // 후원이 있는 화면은 그대로 두고, 고친 영상은 새 주소를 받는다
    await go(a, `#/c/${idOf(qr)}`); await h1(a, 'Help Oyen'); await has(a, /You made this page[\s\S]*We delete it on/); await press(a, 'Delete this page'); await shot(a, '5-delete'); await press(a, 'Keep it'); assert.ok(await a.$('.reel video'), '만든 사람에게는 영상이 있다');
    await press(a, 'Delete this page'); await press(a, 'Delete for good'); await h1(a, 'Fifteen'); assert.doesNotMatch(await text(a), /Made in this browser/);
    await b.reload(); await h1(b, 'Nothing here'); await has(b, /This page isn’t online/); b.expected = /404/;
  },
  '후원이 온 뒤 고쳐 다시 만들기: 먼저 화면은 그대로, 새 영상은 새 주소': async (a, b) => {
    await make(a); const first = await linkOf(a); await b.goto(first); await b.reload(); await h1(b, 'Help Oyen'); await press(b, 'Give RM25'); await h1(b, 'ledger');
    await press(a, 'Edit the story'); await h1(a, 'Tell the story'); await type(a, 'line-1', 'Loves a warm windowsill'); await press(a, 'Make the reel'); await h1(a, 'is ready', 60000); await has(a, /Your earlier page already has gifts, so it stays as it is/); const second = await linkOf(a); assert.notEqual(first, second);
    await b.goto(second); await h1(b, 'Help Oyen'); assert.equal((await gifts(idOf(first))).length, 1);
    await press(a, 'Edit the story'); await h1(a, 'Tell the story'); await type(a, 'line-1', 'Sleeps in the sink'); await press(a, 'Make the reel'); await h1(a, 'is ready', 60000); assert.equal(await linkOf(a), second, '후원이 없으면 같은 주소에 바꿔 넣는다');
  },
  '만들 때 서버가 없음: 이유를 말하고 영상은 내려받을 수 있음. 돌아오면 그 자리에서 올림': async (a, b) => {
    await samples(a); await story(a); await net(a, 'down'); await press(a, 'Make the reel'); await h1(a, 'reel is ready', 60000); await has(a, /The giving page isn’t online yet\. We can’t reach Fifteen right now[\s\S]*The reel has no QR code for now/); assert.equal(await codeIn(a, 'down.mp4'), null, '올리지 못한 영상에는 QR이 없다'); await has(a, /Download video/); assert.equal(await a.$('a.button.big'), null); await shot(a, '6-server-down');
    await press(a, 'Put the giving page online'); await wait(a, 'isn’t online yet'); await net(a, null); await a.reload(); await h1(a, 'Tell the story').catch(() => {});
    await go(a, '#/'); await h1(a, 'Fifteen'); await a.click('.mine a'); await h1(a, 'Oyen’s page isn’t online yet'); await has(a, /Download video/); await shot(a, '7-unsent');
    await press(a, 'Put the giving page online'); await h1(a, 'Help Oyen', 60000); assert.equal(await codeIn(a, 'back.mp4'), a.url(), '올린 뒤에는 QR이 든 영상으로 바뀐다'); await b.goto(a.url()); await b.reload(); await h1(b, 'Help Oyen');
  },
  '만들기의 응답을 잃음: 다시 눌러도 하나만 만들어짐': async (a) => {
    await samples(a); await story(a, { name: 'Lost' }); a.expected = /409/; await net(a, 'lost'); await a.evaluate(() => { const f = self.fetch; self.fetch = (u, o) => (String(u) === '/api/nonce' ? self.realFetch(u, o) : f(u, o)); }); await press(a, 'Make the reel'); await h1(a, 'is ready', 60000); await has(a, /isn’t online yet/);
    await net(a, null); await press(a, 'Put the giving page online'); await a.waitForSelector('a.button.big', { timeout: 60000 }); assert.equal(await codeIn(a, 'lost.mp4'), await linkOf(a)); assert.equal(await worker.db.prepare("SELECT COUNT(*) n FROM campaigns WHERE name = 'Lost'").first('n'), 1);
  },
  '후원할 때 서버가 없거나 응답을 잃음: 이유를 말하고, 다시 눌러도 한 건': async (a, b) => {
    await make(a); const link = await linkOf(a); await b.goto(link); await b.reload(); await h1(b, 'Help Oyen'); await new Promise((ok) => setTimeout(ok, 5200)); // 잠깐 기억하는 5초를 넘긴다
    await net(b, 'down'); await press(b, 'Give RM25'); await wait(b, 'We can’t reach Fifteen right now'); await shot(b, '8-gift-failed'); assert.equal((await gifts(idOf(link))).length, 0);
    b.expected = /409/; await net(b, 'lost'); await press(b, 'Give RM25'); await b.waitForFunction(() => !document.querySelector('form.give button[type=submit]').disabled); assert.equal((await gifts(idOf(link))).length, 1, '서버는 받았다');
    await net(b, null); await press(b, 'Give RM25'); await h1(b, 'Oyen’s ledger'); await has(b, /RM49\.62 received/); assert.equal((await gifts(idOf(link))).length, 1);
    await net(b, 'down'); await new Promise((ok) => setTimeout(ok, 5200)); await go(b, `#/c/${idOf(link)}`); await h1(b, 'This page didn’t open'); await has(b, /We can’t reach Fifteen right now/); await net(b, null); await press(b, 'Try again'); await h1(b, 'Help Oyen');
  },
  '반려인 영상이 서버의 캠페인을 도움: 고르고, 후원하고, 전체판이 열림. 서버에는 반려인 영상의 흔적이 없음': async (a) => {
    await make(a, { name: 'Tompok' }); const id = idOf(await linkOf(a)); await go(a, '#/pet/photos'); await h1(a, 'Add photos'); await press(a, 'Try with sample photos'); await h1(a, 'Choose the cover', 60000); await press(a, 'Next: story and who to help'); await h1(a, 'choose who to help');
    await has(a, /Your pet’s photos and reel stay on this device/); await type(a, 'name', 'Milo'); await a.click(`input[name=help][value="${id}"]`); await press(a, 'Make the reel'); await h1(a, 'Milo’s reel is ready', 90000); const pet = a.url().split('/').at(-1);
    await press(a, 'Make the full version'); await wait(a, 'Give RM10 or more to Tompok to download it', 60000); await press(a, 'Give to Tompok'); await h1(a, 'Help Tompok'); await press(a, 'Give RM25'); await h1(a, 'Tompok’s ledger'); await press(a, 'Open Milo’s full version'); await wait(a, 'The full version is yours');
    let all = ''; for (const t of ['campaigns', 'gifts', 'registers', 'nonces']) all += JSON.stringify((await worker.db.prepare(`SELECT * FROM ${t}`).all()).results); assert.equal((await gifts(id)).length, 1); assert.ok(!all.includes('Milo') && !all.includes(pet));
    await net(a, 'down'); await a.reload(); await wait(a, 'The full version is yours');
  },
  '공개 목록: 확인된 보호소의 캠페인이 고를 것에 보이고, 사진이 깨진 것은 빠짐': async (a, b) => {
    await make(a, { name: 'Listed' }); const id = idOf(await linkOf(a)), row = await worker.db.prepare('SELECT * FROM campaigns WHERE id = ?').bind(id).first();
    await worker.db.batch([worker.db.prepare("INSERT OR REPLACE INTO shelters (id, name, status, created) VALUES ('s2', 'Checked shelter', 'verified', 0)"), worker.db.prepare("UPDATE campaigns SET shelter = 's2', expires = NULL WHERE id = ?").bind(id)]);
    const copy = { ...row, id: 'brokenpp', name: 'Broken', shelter: 's2', photos: 'brokenpp-aaaaaaaaaaaaaaaa' }; await worker.kv.put(copy.photos, new Uint8Array(2_000_000)); await worker.db.prepare(`INSERT INTO campaigns (${Object.keys(copy)}) VALUES (${Object.keys(copy).map(() => '?')})`).bind(...Object.values(copy)).run();
    await go(b, '#/pet/photos'); await h1(b, 'Add photos'); await press(b, 'Try with sample photos'); await h1(b, 'Choose the cover', 60000); await press(b, 'Next: story and who to help'); await h1(b, 'choose who to help'); await has(b, /Listed[\s\S]*Kopi/); assert.doesNotMatch(await text(b), /Broken/);
    await worker.db.prepare("DELETE FROM campaigns WHERE shelter = 's2'").run();
  },
  '기한이 지남: 남에게는 없는 화면, 만든 사람에게는 닫힌 이유와 영상': async (a, b) => {
    await make(a); const link = await linkOf(a), id = idOf(link); await worker.db.prepare('UPDATE campaigns SET expires = 1 WHERE id = ?').bind(id).run(); a.expected = b.expected = /404/;
    await b.goto(link); await b.reload(); await h1(b, 'Nothing here'); await a.goto(link); await a.reload(); await h1(a, 'Oyen’s page is closed'); await has(a, /Download video/); await shot(a, '9-closed'); await press(a, 'Delete my copy'); await press(a, 'Delete for good'); await h1(a, 'Fifteen'); assert.doesNotMatch(await text(a), /Made in this browser/);
  },
  '자동 확인의 이유는 만든 사람에게만: 다른 브라우저의 화면과 응답에는 닮은 사진 한 문장뿐': async (a, b) => {
    const visit = async (link) => { const got = []; b.on('response', async (r) => { if (/\/api\/campaigns\//.test(r.url())) got.push(await r.text().catch(() => '')); }); await b.goto(link); await b.reload(); await h1(b, 'Help'); await go(b, `${new URL(link).hash}/ledger`); await h1(b, 'ledger'); const book = await text(b); await go(b, new URL(link).hash); await h1(b, 'Help'); return { page: await text(b), book, api: got.join() }; };
    // 예시 사진으로 순식간에 채움: 만든 사람은 이유를 보고, 남은 아무것도 모른다
    await make(a); await has(a, /Our automatic check noticed something[\s\S]*(filled in within|very quickly)[\s\S]*Visitors don’t see this/); const plain = await visit(await linkOf(a));
    for (const s of [plain.page, plain.book, plain.api]) { assert.ok(s.length > 100); assert.doesNotMatch(s, SECRET); assert.doesNotMatch(s, /looks similar|"similar":true/); }
    // 이미 쓴 사진을 자르고 뒤집은 것: 남에게는 중립적인 한 문장만
    await a.click('::-p-text(Start another)'); await h1(a, 'Add photos'); await (await a.$('input[type=file]')).uploadFile(used); await h1(a, 'Check the framing', 60000); await has(a, /This looks like a photo in Kopi’s campaign\. If it’s the same animal, you can continue/);
    await story(a, { name: 'Copy' }); await press(a, 'Make the reel'); await h1(a, 'is ready', 60000); await has(a, /looks like one on Kopi’s page[\s\S]*Visitors see only one sentence/); const link = await linkOf(a), alike = await visit(link);
    assert.match(alike.page, /A photo here looks similar to one on another page, which can happen when the same animal has more than one page\./); assert.match(alike.api, /"similar":true/); assert.doesNotMatch(alike.book, /looks similar/); for (const s of [alike.page, alike.book, alike.api]) assert.doesNotMatch(s, SECRET); assert.doesNotMatch(alike.page, /Kopi/); await shot(b, 'm3b-1-similar-visitor');
    await press(a, 'Open the giving page'); await h1(a, 'Help Copy'); await has(a, /You made this page[\s\S]*Our automatic check noticed something/); await shot(a, 'm3b-2-maker-notes');
  },
  '고정한 페이지: 영상에서 왔고 매시간 비워진다고 알리고, 사진 저작자 목록으로 가고, 만든 사람에게는 실제 날짜를 말함': async (a, b) => {
    await make(a); const link = await linkOf(a), id = idOf(link), end = Date.parse('2027-04-30T23:59:59Z'); await b.goto(link); await b.reload(); await h1(b, 'Help Oyen'); assert.doesNotMatch(await text(b), /demo video/, '다른 페이지에는 없다');
    await worker.db.batch([worker.db.prepare('INSERT INTO pins (campaign) VALUES (?)').bind(id), worker.db.prepare('UPDATE campaigns SET expires = ? WHERE id = ?').bind(end, id)]);
    await b.reload(); await h1(b, 'Help Oyen'); await has(b, /This page is from our demo video\. Gifts reset every hour\./); await shot(b, 'm7-1-pinned'); await press(b, 'Give RM25'); await h1(b, 'ledger'); await has(b, /This page is from our demo video/); await shot(b, 'm7-2-pinned-ledger');
    for (let i = 0; i < 6; i++) { await go(b, `#/c/${id}`); await h1(b, 'Help Oyen'); if (await b.$('form.give')) { await b.click('form.give button[type=submit]'); await h1(b, 'ledger'); } } await go(b, `#/c/${id}`); await h1(b, 'Help Oyen'); await has(b, /This need is paid for[\s\S]*Try giving on our example, Kopi/); await shot(b, 'm7-3-pinned-full');
    await press(b, 'See who took the photos'); await h1(b, 'How it works'); const at = () => b.evaluate(() => ({ focus: document.activeElement.textContent, top: Math.round(document.activeElement.getBoundingClientRect().top), view: innerHeight })); let p = await at(); assert.equal(p.focus, 'Photo credits'); assert.ok(p.top >= 0 && p.top < p.view / 2, JSON.stringify(p)); await has(b, /Kelabu, the cat in our demo video\s+Misty by Brett Jordan/); await has(b, /it stays until 30 April 2027, and its gifts reset every hour/); assert.equal((await b.$$('.how a[href*="x1brett"]')).length, 5); await shot(b, 'm7-4-credits');
    await b.reload(); await h1(b, 'How it works'); p = await at(); assert.equal(p.focus, 'Photo credits', '주소로 바로 열어도 같다'); await go(b, '#/how'); await b.waitForFunction(() => document.activeElement.tagName === 'H1');
    await a.goto(link); await a.reload(); await h1(a, 'Help Oyen'); const day = await a.evaluate((t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), end); await has(a, new RegExp(`We delete it on ${day}`)); assert.match(day, /^(30 Apr|1 May) 2027$/);
  },
  '실제 보호소의 장부: 후원 전에는 지울 수 있다고 하고, 그 사이 후원이 오면 거절하고 이유를 말함': async (a, b) => {
    await make(a, { name: 'Tompok' }); const link = await linkOf(a), id = idOf(link); a.expected = /409/;
    await worker.db.batch([worker.db.prepare("INSERT OR REPLACE INTO shelters (id, name, status, created) VALUES ('s3', 'Checked shelter', 'verified', 0)"), worker.db.prepare("UPDATE campaigns SET shelter = 's3' WHERE id = ?").bind(id)]);
    await a.goto(link); await a.reload(); await h1(a, 'Help Tompok'); await has(a, /We delete it on \d+ \w+ \d{4} unless a gift arrives\. You can delete it until the first gift arrives/); await press(a, 'Delete this page');
    await b.goto(link); await b.reload(); await h1(b, 'Help Tompok'); await press(b, 'Give RM25'); await h1(b, 'Tompok’s ledger');
    await press(a, 'Delete for good'); await wait(a, 'This page has gifts now, so its ledger stays public and the page can’t be deleted.'); await shot(a, 'm3b-3-delete-refused');
    await a.reload(); await h1(a, 'Help Tompok'); await has(a, /It has gifts, so its ledger stays public/); assert.equal(await a.$('.remove'), null); await b.reload(); await h1(b, 'Tompok’s ledger'); assert.equal((await gifts(id)).length, 1); await worker.db.prepare("UPDATE shelters SET status = 'unverified' WHERE id = 's3'").run();
  },
  '신고: 이유를 골라야 보내지고, 기록만 되고, 페이지는 그대로 열려 있음. 만든 사람과 예시에는 없음': async (a, b) => {
    await make(a); const link = await linkOf(a), id = idOf(link), rows = async () => (await worker.db.prepare('SELECT * FROM reports WHERE campaign = ?').bind(id).all()).results;
    await b.goto(link); await b.reload(); await h1(b, 'Help Oyen'); assert.equal(await b.$eval('.report details', (e) => e.open), false); assert.equal(await b.$eval('.give-page', (e) => e.lastElementChild.className), 'report'); await shot(b, 'm3b-4-report-closed');
    await b.click('.report summary'); assert.equal((await b.$$('.report input')).length, 5); assert.equal(await b.$('.report input:not([type=radio]), .report textarea'), null, '자유 입력 없음'); await press(b, 'Send report'); await wait(b, 'Choose a reason first.'); assert.equal((await rows()).length, 0);
    await b.click('.report input[value=untrue]'); await net(b, 'down'); await press(b, 'Send report'); await wait(b, 'We can’t reach Fifteen right now'); await net(b, null); await shot(b, 'm3b-5-report-open');
    await press(b, 'Send report'); await wait(b, 'Your report is saved. The page stays up for now'); await shot(b, 'm3b-6-report-sent'); const r = await rows(); assert.deepEqual(r.map((x) => [x.campaign, x.reason, Object.keys(x).length]), [[id, 'untrue', 3]]);
    await b.reload(); await h1(b, 'Help Oyen'); await press(b, 'Give RM25'); await h1(b, 'Oyen’s ledger'); await a.goto(link); await a.reload(); await h1(a, 'Help Oyen'); assert.equal(await a.$('.report'), null); await go(b, '#/c/kopi'); await h1(b, 'Help Kopi'); assert.equal(await b.$('.report'), null);
    await press(a, 'Delete this page'); await press(a, 'Delete for good'); await h1(a, 'Fifteen'); assert.equal((await rows()).length, 0);
  },
  '확인 전 보호소와 스크립트가 든 글: 후원이 닫혀 있고, 글자 그대로 보임': async (a, b) => {
    await make(a); const id = idOf(await linkOf(a)), evil = '<img src=x onerror=boom()>'; // 24자를 넘지만 서버를 뚫었다고 치고 DB에 바로 넣는다
    await worker.db.batch([worker.db.prepare("INSERT OR REPLACE INTO shelters (id, name, status, created) VALUES ('s1', ?, 'unverified', 0)").bind(evil), worker.db.prepare('UPDATE campaigns SET shelter = ?, name = ?, need = ?, captions = ?, checks = ? WHERE id = ?').bind('s1', evil, evil, JSON.stringify([evil]), JSON.stringify([evil]), id)]);
    await b.evaluateOnNewDocument(() => { self.boom = () => { self.boomed = true; }; }); await b.goto(`${url}/#/c/${id}`); await b.reload(); await h1(b, 'Help <img'); await has(b, /Gifts aren’t open yet[\s\S]*Until a person has checked/); assert.equal(await b.$('form.give'), null); assert.equal(await b.$('img[src="x"]'), null); await shot(b, '10-unverified');
    await go(b, `#/c/${id}/ledger`); await h1(b, 'ledger'); assert.equal(await b.evaluate(() => self.boomed ?? null), null); assert.equal(await b.$('img[src="x"]'), null);
    await go(b, '#/'); await h1(b, 'Fifteen'); assert.doesNotMatch(await text(b), /<img/);
  },
};

const todo = Object.entries(cases).filter(([n]) => !only || n.includes(only)), t0 = Date.now(); let failed = 0;
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let c; (c = todo.shift());) {
    const [name, run] = c, a = await open(one.browser, url), b = await open(two.browser, url);
    try { await run(a, b); for (const p of [a, b]) assert.deepEqual(p.errors.filter((e) => !p.expected?.test(e)), []); console.log(`통과  ${name}`); } catch (e) { failed++; console.log(`실패  ${name}\n      ${String(e.stack ?? e).slice(0, 700)}\n      ${a.url()} | ${b.url()}`); }
    await a.browserContext().close(); await b.browserContext().close();
  }
}));
if (bad.length) { failed++; console.log([...new Set(bad)].join('\n')); }
await two.close(); await one.close(); console.log(`실패 ${failed}건, ${((Date.now() - t0) / 1000).toFixed(0)}초${dist ? ' (배포 묶음, 모두 workerd)' : ''}`); process.exitCode = failed ? 1 : 0;
