// 합격 기준 3: 경계 입력. 멈추지 않고 이유를 말하는지 본다. 경우마다 브라우저 컨텍스트가 따로다.
// 사용: node app/tests/edge.mjs   (시험용 사진은 산출물 폴더의 tmp/fixtures)
import assert from 'node:assert/strict';
import path from 'node:path';
import { launch } from './browser.mjs';
import { OUT, h1, open, press, samples, story, text, type } from './kit.mjs';

const fx = (...n) => n.map((f) => path.join(OUT, 'tmp', 'fixtures', f)), big = (n) => Array.from({ length: n }, (_, i) => path.join(OUT, '..', 'photos', `pet${i % 8 + 1}.jpg`));
const { url, browser, close } = await launch();
const pick = async (page, files) => { await page.evaluate(() => { location.hash = '#/make/photos'; }); await h1(page, 'Add photos'); await (await page.$('input[type=file]')).uploadFile(...files); };
const has = async (page, re) => assert.match(await text(page), re);
// Chrome 159의 Storage.overrideQuotaForOrigin은 IndexedDB 쓰기를 막지 않았다(3MB 제한에서 6MB가 저장됨). 그래서 한도를 넘는 쓰기의 거래를 중단시켜 흉내 낸다.
const quota = (page, limit) => page.evaluate((max) => {
  const put = IDBObjectStore.prototype.put, size = (v) => (v instanceof Blob ? v.size : ArrayBuffer.isView(v) ? v.byteLength : v && typeof v === 'object' ? Object.values(v).reduce((a, x) => a + size(x), 0) : 8);
  IDBObjectStore.prototype.put = function (v) { const r = put.call(this, v); if (size(v) > max) this.transaction.abort(); return r; };
}, limit);
const make = async (page, want = 'is ready') => { await press(page, 'Make the reel'); await h1(page, want, 45000); };
const wait = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('main').innerText), { timeout: 60000 }, re.source);

const inWorker = (p, code) => p.evaluate((src) => {
  const W = Worker;
  self.profiles = [];
  self.Worker = class extends W {
    constructor(u, o) {
      if (!String(u).includes('reel-worker')) { super(u, o); return; }
      const prelude = `const early = []; self.onmessage = (e) => early.push(e); ${src}; await import(${JSON.stringify(String(u))}); early.forEach((e) => self.onmessage(e));`;
      super(URL.createObjectURL(new Blob([prelude], { type: 'text/javascript' })), o);
      this.addEventListener('message', (e) => {
        if (e.data.profile) { self.profiles.push(e.data.profile); e.stopImmediatePropagation(); }
      });
    }
  };
}, code);

// 첫 인코더에서만 시각 불일치나 콜백 누락을 재현한다. 재시도는 실제 인코더에 맡긴다.
const timestamps = (mode) => async (p) => {
  await samples(p); await story(p);
  await inWorker(p, `
    const mode = '${mode}';
    // Firefox 162에서 기록한 첫 여덟 콜백의 표시 시각(µs)
    const pts = [0, 33333, 133333, 66667, 100000, 200000, 166667, 233333];
    let attempts = 0;
    self.VideoEncoder = class extends VideoEncoder {
      constructor(options) {
        let i = 0;
        super(++attempts === 1 ? { ...options, output(chunk, meta) {
          const n = i++;
          if (mode === 'missing' && n === 4) return;
          let timestamp;
          if (mode === 'order') timestamp = pts[n];
          if (mode === 'start' && n === 0) timestamp = 33333;
          if (mode === 'rounding' && chunk.timestamp !== 0) timestamp = chunk.timestamp - 1;
          if (timestamp == null) return options.output(chunk, meta);
          const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
          options.output(new EncodedVideoChunk({ type: chunk.type, duration: chunk.duration, timestamp, data }), meta);
        }} : options);
      }
      configure(c) { postMessage({ profile: c.codec }); super.configure(c); }
    }`);
  await make(p);
  const profiles = await p.evaluate(() => self.profiles);
  if (mode === 'missing') {
    await has(p, /card is ready[\s\S]*The video stopped before it was finished/);
    assert.deepEqual(profiles, ['avc1.640020']);
    assert.equal(await p.$('video'), null);
  } else {
    await has(p, /reel is ready/);
    if (mode === 'rounding') assert.deepEqual(profiles, ['avc1.640020']);
    else {
      assert.equal(profiles.length, 2); assert.equal(profiles[0], 'avc1.640020'); assert.match(profiles[1], /^avc1\.42/);
    }
    assert.equal(await p.$eval('video', v => v.error), null);
  }
};

const cases = {
  '사진 1장: 추천 표시 없이 영상까지': async (p) => {
    await pick(p, fx('rotated.jpg')); await h1(p, 'Check the framing', 60000);
    assert.equal(await p.$('.tag'), null);
    await story(p, { lines: [] }); await make(p, 'reel is ready');
  },
  '회전 정보가 있는 사진: 바로 세워지고 원본과 같은 임베딩': async (p) => {
    const r = await p.evaluate(async (b64) => {
      const { readPhoto } = await import('/js/photos.js'), a = await readPhoto(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob()), b = await readPhoto(await (await fetch('/samples/oyen-2.jpg')).blob());
      return { size: [a.width, a.height], want: [b.width, b.height], cos: a.embedding.reduce((s, v, i) => s + v * b.embedding[i], 0) };
    }, (await import('node:fs')).readFileSync(fx('rotated.jpg')[0]).toString('base64'));
    assert.deepEqual(r.size, r.want); assert.ok(r.cos > 0.98, `cos ${r.cos}`);
  },
  '12MP 8장(9장째는 빼고 알림), 8장으로 영상': async (p) => {
    await pick(p, [...big(8), ...fx('food.jpg')]); await h1(p, 'Choose the cover', 90000);
    assert.equal(await p.$$eval('.photos li', (e) => e.length), 8); await has(p, /A reel holds 8 photos\. We left out 1\./);
    await story(p); await make(p, 'reel is ready');
  },
  '아주 작은 사진, 손상 파일, 사진이 아닌 파일': async (p) => {
    await pick(p, fx('tiny.jpg', 'broken.jpg', 'notes.jpg')); await h1(p, 'Check the framing', 60000);
    await has(p, /This photo is small \(60 × 40\)/); await has(p, /“broken\.jpg” was left out/); await has(p, /“notes\.jpg” was left out/);
  },
  '모두 손상: 사진 화면에 남아 이유를 말함': async (p) => { await pick(p, fx('broken.jpg')); await wait(p, /“broken\.jpg” was left out\. This browser can’t open it/); await h1(p, 'Add photos'); },
  '동물이 아닌 사진: 알리되 막지 않음, 그대로 두기와 빼기': async (p) => {
    await pick(p, [...fx('food.jpg'), path.resolve('app/www/samples/oyen-4.jpg')]); await h1(p, 'Choose the cover', 60000);
    await has(p, /We couldn’t spot a cat or dog in this photo\./);
    assert.ok(await p.$eval('.next a', (a) => a.getAttribute('href') === '#/make/story'), '다음으로 갈 수 있다');
    await press(p, 'Keep it'); assert.doesNotMatch(await text(p), /couldn’t spot/); assert.equal(await p.$$eval('.photos li', (e) => e.length), 2);
  },
  '동물을 한 장도 못 찾음: 표지를 추천하지 않고, 그대로 두어도 마찬가지': async (p) => {
    await pick(p, fx('food.jpg', 'bowl.jpg')); await h1(p, 'Choose the cover', 60000);
    assert.equal(await p.$$eval('.photos li', (e) => e.length), 2); assert.equal((await text(p)).match(/couldn’t spot a cat or dog/g).length, 2); const none = async () => { assert.equal(await p.$('.tag'), null); assert.doesNotMatch(await text(p), /We suggest a cover/); };
    await none(); await press(p, 'Keep it'); await none();
  },
  '초과 후원: 직접 입력 칸이 한도를 미리 말하고 넘으면 보내지 않음. 예시(이 브라우저)도 같은 규칙': async (p) => {
    const over = async (name, left, max, fpx) => {
      await p.click('input[name=amount][value=other]'); await has(p, new RegExp(`Up to ${max}\\. After the fee, that covers the ${left} still needed\\.`)); await type(p, 'other-amount', '10000'); await has(p, new RegExp(`The most you can give now is ${max}\\.`)); await press(p, 'Give'); await h1(p, `Help ${name}`); assert.equal(await p.$eval('#other-amount', (e) => e.getAttribute('aria-invalid')), 'true');
      await p.click('input[name=method][value=fpx]'); await has(p, new RegExp(`Up to ${fpx}\\.`)); await p.click('input[name=method][value=ewallet]');
    };
    await p.evaluate(() => { location.hash = '#/c/kopi'; }); await h1(p, 'Help Kopi'); await over('Kopi', 'RM71\\.70', 'RM72\\.79', 'RM72\\.95'); await type(p, 'other-amount', '72.79'); await press(p, 'Give RM72.79'); await h1(p, 'Kopi’s ledger'); await has(p, /RM180 received of RM180[\s\S]*This need is paid for\./); assert.doesNotMatch(await text(p), /can still match|is used up/);
    const late = await p.evaluate(async () => (await import('/js/store.js')).store.give('kopi', 1000, 'qr').then(() => 'taken', (e) => e.code)); assert.equal(late, 'done');
    await samples(p); await story(p, { need: 'food' }); await make(p); await press(p, 'Open the giving page'); await h1(p, 'Help Oyen'); await p.waitForSelector('form.give'); assert.deepEqual(await p.$$eval('input[name=amount]', (e) => e.filter((x) => x.offsetParent).map((x) => x.value)), ['1000', '2500', 'other'], 'RM50은 RM43 요청의 한도를 넘어 보이지 않는다');
    await over('Oyen', 'RM43', 'RM43\\.65', 'RM44\\.25');
    // 그 사이 다른 사람이 RM10을 낸다(매칭까지 RM19.85). 옛 한도로 내면 적지 않고 새 한도를 보여 준다
    p.expected = /409/; await p.evaluate(async () => { const id = location.hash.slice(4), { nonce } = await (await fetch(`/api/campaigns/${id}`)).json(); await fetch(`/api/campaigns/${id}/gifts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cents: 1000, method: 'qr', nonce }) }); });
    await type(p, 'other-amount', '43.65'); await press(p, 'Give RM43.65'); await wait(p, /We didn’t record your RM43\.65 gift\. The most you can give now is RM23\.50\./); await has(p, /RM19\.85 received, RM23\.15 to go/); assert.equal(await p.$eval('#other-amount', (e) => e.value), '23.5');
    await press(p, 'Give RM23.50'); await h1(p, 'Oyen’s ledger'); await has(p, /RM43 received of RM43[\s\S]*This need is paid for\./); await has(p, /Entries are recorded automatically when a simulated gift is made\./);
  },
  '이미 쓴 사진(자르고 뒤집음): 만든 사람에게 어느 페이지인지와 할 일을 말함': async (p) => {
    await pick(p, fx('used.jpg')); await h1(p, 'Check the framing', 60000); await has(p, /This looks like a photo in Kopi’s campaign/);
    await story(p, { name: 'Copy' }); await make(p); await press(p, 'Open the giving page'); await h1(p, 'Help Copy'); await has(p, /You made this page[\s\S]*Our automatic check noticed something\. It doesn’t block your page\.[\s\S]*A photo here looks like one on Kopi’s page\. If it’s the same animal, you can leave it\. If the photo isn’t yours, replace it\.[\s\S]*Visitors see only one sentence/);
  },
  '이미 쓴 사진의 화면 캡처: 여백을 자른 사본으로 찾음': async (p) => { await pick(p, fx('shot.jpg')); await h1(p, 'Check the framing', 60000); await has(p, /This looks like a photo in Kopi’s campaign/); },
  'RM10 미만, 글자, 빈 이름: 요청과 후원 양쪽': async (p) => {
    await samples(p); await press(p, 'Next: story and need'); await h1(p, 'Tell the story');
    await press(p, 'Make the reel'); await has(p, /Add the animal’s name\./);
    await type(p, 'name', 'Oyen'); await press(p, 'Make the reel'); await has(p, /Choose what the money is for\./);
    await p.click('input[name=need][value=own]'); await press(p, 'Make the reel'); await has(p, /Say what the money is for\./);
    await type(p, 'need-label', 'Eye drops'); await type(p, 'need-amount', '9.99'); await press(p, 'Make the reel'); await has(p, /The smallest amount is RM10/);
    await p.evaluate(() => { location.hash = '#/c/kopi'; }); await h1(p, 'Help Kopi');
    await p.click('input[name=amount][value=other]');
    for (const [v, re] of [['5', /The smallest amount is RM10/], ['abc', /Enter an amount in ringgit/], ['99999', /The largest amount is RM10,000/]]) { await type(p, 'other-amount', v); await press(p, 'Give'); await has(p, re); }
    await type(p, 'other-amount', '42.50'); await press(p, 'Give RM42.50'); await h1(p, 'Kopi’s ledger'); await has(p, /−RM0\.64[\s\S]*\+RM29\.84[\s\S]*RM71\.70/);
  },
  '비용과 모금 계산: 화면에 나오고, 파일을 못 읽으면 그 절만 빠짐': async (p) => {
    const how = async () => { await p.evaluate(() => { location.hash = '#/'; }); await p.waitForFunction(() => !document.querySelector('.how')); await p.evaluate(() => { location.hash = '#/how'; }); await h1(p, 'How it works'); };
    await how(); await has(p, /This isn’t a forecast[\s\S]*RM36\.75[\s\S]*RM206\.85[\s\S]*RM827\.40/);
    await p.setRequestInterception(true); p.on('request', (r) => (r.url().endsWith('/economics.json') ? r.respond({ status: 200, contentType: 'application/json', body: 'x' }) : r.continue()));
    await how(); await has(p, /What we store/); assert.equal(await p.$('.sums'), null);
  },
  '긴 이름과 긴 문구: 입력을 제한하고 영상까지': async (p) => {
    await samples(p); await story(p, { name: 'Wolfeschlegelsteinhausenbergerdorff', lines: ['W'.repeat(60), '한글 문구도 그려진다'] });
    assert.equal(await p.$eval('#name', (e) => e.value.length), 24); assert.equal(await p.$eval('#line-1', (e) => e.value.length), 30);
    await make(p, 'reel is ready'); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  },
  '순식간에 채운 양식: 만든 사람에게 안내만 붙고 후원은 됨, 고쳐 다시 만들어도 새 등록으로 치지 않음': async (p) => {
    await samples(p); await story(p); await make(p); await has(p, /Our automatic check noticed something\.[\s\S]*(The form was filled in within \d\.\d seconds|The text went in very quickly)\.[\s\S]*Visitors don’t see this\./); // PC가 바쁘면 채우는 데 2초가 넘어 둘째 사유가 된다. 경계는 guard.test.mjs가 본다
   
    await press(p, 'Edit the story'); await h1(p, 'Tell the story'); await type(p, 'line-1', 'Loves a warm windowsill'); await make(p); assert.doesNotMatch(await text(p), /look like photos/);
    await press(p, 'Open the giving page'); await h1(p, 'Help Oyen'); await has(p, /You made this page[\s\S]*Our automatic check noticed something/); await press(p, 'Give RM25'); await h1(p, 'Oyen’s ledger'); assert.doesNotMatch(await text(p), /automatic check|filled in|quickly/, '공개 장부에는 없다');
  },
  '저장 공간이 조금 모자람: 영상만 빼고 저장': async (p) => {
    await samples(p); await story(p); await quota(p, 3_000_000); await make(p, 'reel is ready'); await has(p, /short on storage, so the video wasn’t saved/);
    await p.goto(p.url().replace(/#.*/, '#/')); await p.reload(); await h1(p, 'Fifteen'); await has(p, /Made in this browser[\s\S]*Oyen/);
  },
  '저장 공간이 가득 참: 이 탭에서는 끝까지 가고 이유를 말함': async (p) => {
    await samples(p); await story(p); await quota(p, 0); await make(p, 'reel is ready'); await has(p, /out of storage, so your copy wasn’t saved/);
    await press(p, 'Open the giving page'); await h1(p, 'Help Oyen'); await press(p, 'Give RM25'); await h1(p, 'Oyen’s ledger'); assert.doesNotMatch(await text(p), /disappears/, '후원은 서버에 남는다');
    await p.evaluate(() => { location.hash = '#/c/kopi'; }); await h1(p, 'Help Kopi'); await press(p, 'Give RM25'); await h1(p, 'Kopi’s ledger'); await has(p, /this entry disappears when you close the tab/);
  },
  'H.264를 못 만드는 브라우저: 이유와 카드': async (p) => {
    await samples(p); await story(p);
    await inWorker(p, 'delete self.VideoEncoder');
    await make(p, 'card is ready'); await has(p, /can’t make MP4 videos, so we made an image card[\s\S]*To get the video, try a recent version of Chrome\./); assert.ok(await p.$('img.card'));
  },
  '지원 응답 뒤 인코딩이 실패하면 중단 이유와 카드만 보인다': async (p) => {
    await samples(p); await story(p);
    await inWorker(p, "VideoEncoder.prototype.encode = () => { throw new Error('encode'); }");
    await make(p, 'card is ready');
    await has(p, /The video stopped before it was finished[\s\S]*Download card/);
    assert.doesNotMatch(await text(p), /can’t make MP4|last three seconds|Download video/);
  },
  '인코더 콜백의 표시 시각 역행: Baseline으로 한 번 재시도': timestamps('order'),
  '인코더 콜백의 첫 시각 33333: Baseline으로 한 번 재시도': timestamps('start'),
  '인코더 콜백 한 개 누락: 재시도와 MP4 없이 실패 안내와 카드': timestamps('missing'),
  '인코더 콜백 반올림: 0 이외 시각이 모두 1µs 작아도 High 한 번으로 영상': timestamps('rounding'),
  '만드는 중 취소': async (p) => { await samples(p); await story(p); await p.emulateCPUThrottling(4); await press(p, 'Make the reel'); await press(p, 'Cancel'); await h1(p, 'Tell the story'); assert.equal(await p.evaluate(async () => (await (await import('/js/store.js')).store.campaigns()).length), 1); },
  '모델을 못 받음: 사진은 쓸 수 있음': async (p) => {
    await p.setRequestInterception(true); p.on('request', (r) => (r.url().includes('/model/') ? r.abort() : r.continue())); p.expected = /ERR_FAILED/;
    await samples(p); await has(p, /Photo checks aren’t available/); assert.equal(await p.$('.tag'), null);
  },
  '없는 캠페인 주소': async (p) => { await p.evaluate(() => { location.hash = '#/c/zzzz9999'; }); await h1(p, 'Nothing here'); await has(p, /This page isn’t online\. We delete pages made with the demo shelter after 14 days/); p.expected = /404/; },
  '움직임 줄이기: 저절로 돌지 않음': async (p) => { await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]); await p.reload(); await h1(p, 'Fifteen'); await p.waitForSelector('.pause.off'); },
  '기록: 정한 칸이 모두 있고 내용은 없음': async (p) => {
    await samples(p); await story(p, { name: 'Secretname' }); await make(p);
    const rows = await p.evaluate(async () => (await (await import('/js/store.js')).store.events()).map((r) => ({ ...r, photo_embedding: r.photo_embedding?.map((e) => e?.length) ?? null })));
    for (const r of rows) for (const k of ['event', 't_ms', 'server_time', 'device_key', 'shelter_id', 'photo_hash', 'photo_embedding', 'input_stats', 'nonce']) assert.ok(k in r, k);
    for (const e of ['open', 'pick', 'type', 'register']) assert.ok(rows.some((r) => r.event === e), e);
    const reg = rows.find((r) => r.event === 'register'); assert.equal(reg.photo_hash.length, 5); assert.match(reg.photo_hash[0], /^[0-9a-f]{16}$/); assert.deepEqual(reg.photo_embedding, [1280, 1280, 1280, 1280, 1280]); assert.equal(reg.input_stats.name.chars, 10); assert.ok(reg.nonce);
    assert.doesNotMatch(JSON.stringify(rows), /Secretname|kopitiam/);
  },
};

const only = process.argv[2], todo = Object.entries(cases).filter(([n]) => !only || n.includes(only)), t0 = Date.now(); let failed = 0;
await Promise.all(Array.from({ length: 4 }, async () => { // 한꺼번에 네 개까지
  for (let c; (c = todo.shift());) {
    const [name, run] = c, page = await open(browser, url);
    try { await run(page); assert.deepEqual(page.errors.filter((e) => !page.expected?.test(e)), []); console.log(`통과  ${name}`); } catch (e) { failed++; console.log(`실패  ${name}\n      ${String(e.message).slice(0, 400)}\n      ${page.url()}`); }
    await page.browserContext().close();
  }
}));
await close(); console.log(`실패 ${failed}건, ${((Date.now() - t0) / 1000).toFixed(0)}초`); process.exitCode = failed ? 1 : 0;
