/*
 * The door billing's server uses, /api/billing-link: item search in either script, the rate for a
 * quantity, the round-off step, and live drafts with ticks both ways. Only with the right key, and
 * not there at all when stock has no key set.
 */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn, execSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const out = path.join(root, '.test-build-billinglink');
execSync('npx tsc -p server/tsconfig.json --outDir ' + JSON.stringify(out), { cwd: root, stdio: 'inherit' });

let failed = 0;
let passed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log('FAIL ' + name + (detail !== undefined ? '  -> ' + detail : ''));
  }
}
const eq = (name, got, want) => check(name, got === want, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));

const KEY = 'billing-link-test-key';

const PORT_BASE = 6180 + Math.floor(Math.random() * 30);
let nextPort = 0;

/** A stock server of its own, on its own port and data folder. Never a database. */
async function start(extra, seed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-blink-'));
  if (seed) {
    const repo = await require(path.join(out, 'store', 'file.js')).createFileRepo(dir);
    await seed(repo, require(path.join(out, 'pin.js')).hashPin);
    await repo.close();
  }
  // One random base, then a port each: four servers drawing at random from one range of 300
  // sometimes drew the same one, and the second could not listen ("fetch failed").
  const port = PORT_BASE + nextPort++;
  const base = 'http://localhost:' + port;
  const proc = spawn(process.execPath, [path.join(out, 'index.js')], {
    env: { ...process.env, MONGO_URI: '', DEMO: '', BILLING_URL: '', BILLING_PIN: '', LINK_KEY: '', PORT: String(port), DATA_DIR: dir, JWT_SECRET: 'blinktest', SEED_ADMIN_PHONE: '9000000001', SEED_ADMIN_PIN: '4821', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 300; i++) {
    try {
      if ((await fetch(base + '/api/health')).ok) break;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, log: () => log, stop: async () => {
      // Waits for the server to go before removing its folder and exiting: Windows asserts otherwise.
      const gone = new Promise((r) => proc.once('exit', r));
      proc.kill();
      await gone;
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function main() {
  // A shop worker, a godown person and a login that was removed, for billing's sign-in by person.
  const on = await start({ LINK_KEY: KEY }, async (repo, hashPin) => {
    const at = new Date().toISOString();
    // People already there means SEED_ADMIN_* is ignored, so the admin is seeded here too.
    await repo.createPerson({ id: 'p_a', name: 'Test admin', phone: '9000000001', role: 'admin', active: true, pinHash: hashPin('4821'), tv: 1, createdAt: at });
    for (const [id, role, phone, extra] of [['p_w', 'worker', '9111100021', {}], ['p_g', 'godown', '9111100022', { linkedId: 'loc_g' }], ['p_v', 'vendor', '9111100023', {}]]) {
      await repo.createPerson({ id, name: 'Test ' + role, phone, role, ...extra, active: true, pinHash: hashPin('2468'), tv: 1, createdAt: at });
    }
  });
  const off = await start({});
  // SHOP_ADMIN_PHONE picks a later admin; a stock with no active admin answers 409.
  const two = await start({ LINK_KEY: KEY, SHOP_ADMIN_PHONE: '+91 90000 00002' }, async (repo, hashPin) => {
    await repo.createPerson({ id: 'p_a1', name: 'First', phone: '9000000001', role: 'admin', active: true, pinHash: hashPin('4821'), tv: 1, createdAt: '2020-01-01T00:00:00.000Z' });
    await repo.createPerson({ id: 'p_a2', name: 'Second', phone: '9000000002', role: 'admin', active: true, pinHash: hashPin('4821'), tv: 1, createdAt: '2021-01-01T00:00:00.000Z' });
    // "SVT 1kg" (2026-12-21): counted in boxes, sold by the piece, and boxes sold more lately.
    const at = new Date().toISOString();
    await repo.saveItem({ id: 'it_svt', nameEn: 'SVT 1kg', nameKn: 'ಎಸ್‌ವಿಟಿ', units: [{ code: 'Piece', label: 'Piece', labelKn: 'ಪೀಸ್', perBase: 1, price: 155 }, { code: 'Box', label: 'Box', labelKn: 'ಬಾಕ್ಸ್', perBase: 10, price: 1510 }], defaultUnit: 'Box', sellUnit: 'Piece', aliases: [], racks: {}, active: true, updatedAt: at });
    const line = (unit, i) => ({ i, name: 'SVT', qty: 1, rate: unit === 'Box' ? 1510 : 155, amount: unit === 'Box' ? 1510 : 155, state: 'typed-match', itemId: 'it_svt', unit });
    const bills = [['Box'], ['Box'], ['Box'], ['Piece']].map((units, i) => ({ id: 'b_svt' + i, no: 900 + i, at, lines: units.map((u, k) => line(u, k + 1)), total: 0, paid: 0, balance: 0 }));
    await repo.putDocs('bills', bills);
  });
  const none = await start({ LINK_KEY: KEY }, async (repo, hashPin) => {
    await repo.createPerson({ id: 'p_x', name: 'Gone', phone: '9000000001', role: 'admin', active: false, pinHash: hashPin('4821'), tv: 1, createdAt: '2020-01-01T00:00:00.000Z' });
    await repo.createPerson({ id: 'p_w', name: 'W', phone: '9111100021', role: 'worker', active: true, pinHash: hashPin('2468'), tv: 1, createdAt: '2020-01-01T00:00:00.000Z' });
  });
  try {
    const sk = async (base) => { const r = await fetch(base + '/api/billing-link/shop-auth', { method: 'POST', headers: { 'X-Link-Key': KEY } }); return { status: r.status, body: await r.json().catch(() => null) }; };
    const s2 = await sk(two.base);
    check('shop-auth picks SHOP_ADMIN_PHONE', s2.status === 200 && s2.body.person.id === 'p_a2', JSON.stringify(s2));
    eq('shop-auth with no active admin is 409', (await sk(none.base)).status, 409);
    const login = await fetch(on.base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '9000000001', pin: '4821' }) });
    const token = (await login.json()).token;
    const call = async (p, body) => {
      const r = await fetch(on.base + '/api' + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    const link = async (p, body, key = KEY, base = on.base) => {
      const r = await fetch(base + '/api/billing-link' + p, { method: body ? 'POST' : 'GET', headers: { ...(key != null ? { 'X-Link-Key': key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json().catch(() => null) };
    };

    // ---- a selling unit the shop chose leads, whatever sold (2026-12-21)
    {
      const tl = await fetch(two.base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '9000000002', pin: '4821' }) });
      const tTok = (await tl.json()).token;
      const svt = async () => (await link('/items?q=svt', null, KEY, two.base)).body.items.find((i) => i.id === 'it_svt');
      const s1 = await svt();
      check('SVT: the chosen selling unit (Piece) leads and is picked, though boxes sold more', s1 && s1.units.map((u) => u.code).join() === 'Piece,Box' && s1.sellUnit === 'Piece', JSON.stringify(s1));
      const all = await (await fetch(two.base + '/api/items', { headers: { Authorization: 'Bearer ' + tTok } })).json();
      const { id: _id, updatedAt: _u, sellUnit: _s, ...rest } = all.find((i) => i.id === 'it_svt');
      const cleared = await fetch(two.base + '/api/items/it_svt', { method: 'PUT', headers: { Authorization: 'Bearer ' + tTok, 'Content-Type': 'application/json' }, body: JSON.stringify(rest) });
      eq('(the selling unit is cleared)', cleared.status, 200);
      const s3 = await svt();
      check('SVT with no selling unit chosen: the box sold most leads, as before', s3 && s3.units.map((u) => u.code).join() === 'Box,Piece' && s3.sellUnit === 'Box', JSON.stringify(s3));
    }

    const rice =(await call('/items', { nameEn: 'Sona Masoori rice', nameKn: 'ಅಕ್ಕಿ', units: [{ code: 'kg', label: 'Kg', labelKn: 'ಕೆಜಿ', perBase: 1, price: 60, min: 55, max: 65, slabs: [{ minQty: 25, rate: 56 }] }], aliases: [], racks: {}, reorderAt: {} })).body;
    const parle = (await call('/items', { nameEn: 'Parle-G', nameKn: 'ಪಾರ್ಲೆ-ಜಿ', units: [{ code: 'pc', label: 'pc', labelKn: 'ಪೀಸ್', perBase: 1, price: 5, min: 4, max: 6 }, { code: 'pack', label: 'Pack', labelKn: 'ಪ್ಯಾಕ್', perBase: 24, price: 110 }], aliases: [{ text: 'biscuit' }], racks: {}, reorderAt: {} })).body;
    check('items made', rice && rice.id && parle && parle.id, JSON.stringify(rice));

    // ---- the key
    eq('no key: refused', (await link('/settings', null, null)).status, 401);
    eq('a wrong key: refused', (await link('/settings', null, 'nope')).status, 401);
    eq('a key of another length: refused', (await link('/settings', null, KEY + 'x')).status, 401);
    eq('with no key set on stock, the door is not there', (await link('/settings', null, KEY, off.base)).status, 404);
    eq('not even for items', (await link('/items?q=rice', null, KEY, off.base)).status, 404);

    // ---- search
    const names = async (q) => (await link('/items?q=' + encodeURIComponent(q))).body.items.map((i) => i.id);
    check('English finds it', (await names('rice')).includes(rice.id));
    check('Kannada finds it', (await names('ಅಕ್ಕಿ')).includes(rice.id));
    check('Kannada typed in English finds it', (await names('akki')).includes(rice.id));
    check('an alias finds it', (await names('biscuit')).includes(parle.id));
    eq('nothing typed, nothing found', (await names('')).length, 0);
    {
      const nim = (await call('/items', { nameEn: 'Nimraani 5kg', nameKn: 'ನಿಮ್ರಾನಿ 5kg', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 300 }], aliases: [], racks: {}, reorderAt: {} })).body;
      for (const q of ['Ni', 'Nim', 'Nimr', 'nimraani', 'ನಿಮ್'])
        check('billing search finds Nimraani by ' + q, (await names(q)).includes(nim.id));
    }
    const p = (await link('/items?q=parle')).body.items[0];
    check('with its units, prices and range, and no cost', p.units.length === 2 && p.units[0].price === 5 && p.units[0].min === 4 && p.units[0].max === 6 && p.units[1].code === 'pack' && p.units[1].price === 110 && p.units[1].min === undefined && !('cost' in p.units[0]) && p.nameKn === 'ಪಾರ್ಲೆ-ಜಿ', JSON.stringify(p));
    const r1 = (await link('/items?q=rice')).body.items.find((i) => i.id === rice.id);
    check('a slab item answers its qty-1 price and its slabs', r1.units[0].price === 60 && r1.units[0].basePrice === 60 && r1.units[0].slabs.length === 1 && r1.units[0].slabs[0].rate === 56, JSON.stringify(r1));
    check('the qty-1 quote matches the list price', (await link('/quote?item=' + rice.id + '&unit=kg&qty=1')).body.rate === 60);
    eq('limit is kept', (await link('/items?q=p&limit=1')).body.items.length, 1);
    // By id: the units of what is already on a bill, the default one first, as a search has them.
    const byId = (await link('/items?ids=' + p.id + ',' + rice.id + ',it_none')).body.items;
    eq('items by id: just those that exist', byId.map((i) => i.id).sort().join(), [p.id, rice.id].sort().join());
    check('with the same units and default as a search', JSON.stringify(byId.find((i) => i.id === p.id).units.map((u) => u.code)) === JSON.stringify((await link('/items?q=parle')).body.items[0].units.map((u) => u.code)) && byId.find((i) => i.id === p.id).sellUnit === (await link('/items?q=parle')).body.items[0].sellUnit);
    eq('no ids, no items', (await link('/items?ids=')).body.items.length, 0);
    const put = (id, body) => fetch(on.base + '/api/items/' + id, { method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const parleBody = { nameEn: parle.nameEn, nameKn: parle.nameKn, units: parle.units, aliases: parle.aliases, racks: {}, reorderAt: {} };
    eq('switching an item off', (await put(parle.id, { ...parleBody, active: false })).status, 200);
    check('a switched-off item is not offered', !(await names('parle')).includes(parle.id));
    await put(parle.id, { ...parleBody, active: true });
    // The default unit comes first, so billing's chips lead with it; an older item keeps its order.
    eq('a pack default is saved', (await put(parle.id, { ...parleBody, defaultUnit: 'PACK' })).status, 200);
    const pd = (await link('/items?q=parle')).body.items[0];
    check('the default unit comes first, the rest after', pd.units.map((u) => u.code).join() === 'pack,pc', JSON.stringify(pd.units));
    check('and is named as the selling unit when none is chosen', pd.sellUnit === 'pack', JSON.stringify(pd));
    // Counted in packs, sold by the piece: billing leads with the selling unit.
    eq('a selling unit is saved', (await put(parle.id, { ...parleBody, defaultUnit: 'pack', sellUnit: 'PC' })).status, 200);
    const ps = (await link('/items?q=parle')).body.items[0];
    check('the selling unit comes first and is named', ps.units.map((u) => u.code).join() === 'pc,pack' && ps.sellUnit === 'pc', JSON.stringify(ps));
    await put(parle.id, parleBody);
    eq('with no default, the first unit leads again', (await link('/items?q=parle')).body.items[0].units[0].code, 'pc');

    // ---- an other name tied to a unit
    const hg = (await call('/items', { nameEn: 'Hide and Go', nameKn: 'ಹೈಡ್', units: [{ code: 'pc', label: 'pc', labelKn: 'ಪೀಸ್', perBase: 1, price: 10 }, { code: 'Box', label: 'Box', labelKn: 'ಬಾಕ್ಸ್', perBase: 12, price: 110 }], aliases: [{ text: 'HG box', unit: 'Box' }, { text: 'HG' }], racks: {}, reorderAt: {} })).body;
    check('an item with a unit alias is made', hg && hg.id, JSON.stringify(hg));
    const hgBox = (await link('/items?q=' + encodeURIComponent('HG box'))).body.items.find((i) => i.id === hg.id);
    eq('"HG box" answers its unit', hgBox && hgBox.matchedUnit, 'Box');
    const hgOnly = (await link('/items?q=HG')).body.items.find((i) => i.id === hg.id);
    check('"HG" finds it with no matched unit', hgOnly && !('matchedUnit' in hgOnly), JSON.stringify(hgOnly));
    const hgName = (await link('/items?q=hide')).body.items.find((i) => i.id === hg.id);
    check('its own name has no matched unit', hgName && !('matchedUnit' in hgName), JSON.stringify(hgName));

    // ---- a group's name lists the group (2026-12-13)
    const biscuit = (nameEn, nameKn) => ({ nameEn, nameKn, category: 'Biscuits', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 10 }], aliases: [], racks: {}, reorderAt: {} });
    const marie = (await call('/items', biscuit('Marie Gold', 'ಮೇರಿ'))).body;
    const goodDay = (await call('/items', biscuit('Good Day', 'ಗುಡ್ ಡೇ'))).body;
    const group = await names('biscuits');
    check('a group\'s name lists every item in it', group.includes(marie.id) && group.includes(goodDay.id), JSON.stringify(group));
    check('three letters of it do too', (await names('bis')).includes(goodDay.id));
    const gm = (await link('/items?q=biscuits')).body.items.find((i) => i.id === marie.id);
    eq('each with its group', gm && gm.category, 'Biscuits');
    eq('the limit still holds', (await link('/items?q=biscuits&limit=1')).body.items.length, 1);

    // ---- saved to fill in later (2026-12-13)
    const laterItem = await fetch(on.base + '/api/items', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ nameEn: 'Later soap', nameKn: '', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 0 }], aliases: [], racks: {}, needsDetails: true }) }).then((r) => r.json());
    eq('an item saved to fill in later is marked', laterItem.needsDetails, true);
    const filled = await (await put(laterItem.id, { nameEn: 'Later soap', nameKn: '', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 25 }], aliases: [], racks: {} })).json();
    check('an ordinary save clears the mark', filled.units[0].price === 25 && !filled.needsDetails, JSON.stringify(filled));
    const again = await (await put(laterItem.id, { nameEn: 'Later soap', nameKn: '', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 25 }, { code: 'box', label: 'Box', labelKn: '', perBase: 12, price: 0 }], aliases: [], racks: {}, needsDetails: true })).json();
    check('a saved item can be marked to fill in later again (2026-12-24)', again.needsDetails === true && again.id === laterItem.id && again.units.length === 2, JSON.stringify(again));
    // Its priced unit is what billing gets, by name and by id; the Box comes with its price.
    const inBilling = async (path) => (await link(path)).body.items.filter((i) => i.id === laterItem.id).map((i) => i.units.map((u) => u.code + ' ' + u.price).join() + ' / ' + i.sellUnit).join();
    eq('to fill in: billing gets the priced unit only', await inBilling('/items?q=later'), 'pc 25 / pc');
    eq('and the same by id', await inBilling('/items?ids=' + laterItem.id), 'pc 25 / pc');
    await put(laterItem.id, { nameEn: 'Later soap', nameKn: '', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 0 }, { code: 'box', label: 'Box', labelKn: '', perBase: 12, price: 280 }], aliases: [], racks: {}, needsDetails: true });
    eq('to fill in: the Box alone priced is the one billing picks', await inBilling('/items?q=later'), 'box 280 / box');
    await put(laterItem.id, { nameEn: 'Later soap', nameKn: '', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 25 }, { code: 'box', label: 'Box', labelKn: '', perBase: 12, price: 280 }], aliases: [], racks: {} });
    eq('filled in: both units', await inBilling('/items?q=later'), 'pc 25,box 280 / pc');

    // ---- barcodes: a scan at the counter
    {
      const bingo = (await call('/items', { nameEn: 'Bingo Mad Angles', nameKn: 'ಬಿಂಗೋ', units: [{ code: 'pkt', label: 'Packet', labelKn: 'ಪ್ಯಾಕೆಟ್', perBase: 1, price: 5, barcodes: ['8909081 007804'] }, { code: 'box', label: 'Box', labelKn: 'ಬಾಕ್ಸ್', perBase: 30, price: 140, barcodes: ['18909081007801'] }], aliases: [], racks: {}, reorderAt: {} })).body;
      check('an item with barcodes is made, codes tidied', bingo && bingo.units[0].barcodes.join() === '8909081007804', JSON.stringify(bingo));
      const pkt = await link('/barcode?code=8909081007804');
      check('a scanned code finds its item, in the packet', pkt.status === 200 && pkt.body.item.id === bingo.id && pkt.body.item.matchedUnit === 'pkt' && pkt.body.item.units.some((u) => u.code === 'pkt' && u.price === 5), JSON.stringify(pkt));
      check('with no cost and no codes sent', !JSON.stringify(pkt.body).includes('cost') && !JSON.stringify(pkt.body).includes('barcodes'), JSON.stringify(pkt.body));
      {
        // Build 101: a cost the shop has set goes along, for the line under the bill (the owner's asking).
        const priced = { ...bingo, units: bingo.units.map((u) => (u.code === 'pkt' ? { ...u, cost: 3.5 } : u)) };
        const r = await fetch(on.base + '/api/items/' + bingo.id, { method: 'PUT', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(priced) });
        check('(the cost was saved)', r.status === 200);
        const again = (await link('/barcode?code=8909081007804')).body.item;
        const box = again.units.find((u) => u.code === 'box');
        const perPkt = priced.units.find((u) => u.code === 'box').perBase / priced.units.find((u) => u.code === 'pkt').perBase;
        check('a unit with a cost sends it; one without, the same cost worked out for it', again.units.find((u) => u.code === 'pkt').cost === 3.5 && box.cost === 3.5 * perPkt, JSON.stringify(again.units));
      }
      eq('the carton code bills the box', (await link('/barcode?code=18909081007801')).body.item.matchedUnit, 'box');
      eq('the code finds it in billing search too', (await names('8909081007804')).includes(bingo.id), true);
      eq('the start of a code finds nothing', (await names('8909081')).includes(bingo.id), false);
      eq('no key, no barcode', (await link('/barcode?code=8909081007804', null, null)).status, 401);
      eq('a bad code is 400', (await link('/barcode?code=' + encodeURIComponent('<x>'))).status, 400);
      const un = await link('/barcode?code=8901234567890');
      check('an unknown code is 404 unknown', un.status === 404 && un.body.unknown === true, JSON.stringify(un));
      await link('/barcode?code=8901234567890');
      const list = (await call('/admin/unknown-scans')).body.scans;
      check('and waits for the admin, counted', list.length === 1 && list[0].code === '8901234567890' && list[0].count === 2, JSON.stringify(list));
      const clash = await call('/items', { nameEn: 'Copy', nameKn: '', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 1, barcodes: ['8909081007804'] }], aliases: [], racks: {}, reorderAt: {} });
      check('a code already on another item is refused, naming it', clash.status === 409 && /Bingo/.test(clash.body.error), JSON.stringify(clash));
      const linked = await call('/admin/unknown-scans/8901234567890/link', { itemId: rice.id, unit: 'kg' });
      check('linking puts the code on the unit', linked.status === 200 && linked.body.units[0].barcodes.includes('8901234567890'), JSON.stringify(linked));
      eq('and off the list', (await call('/admin/unknown-scans')).body.scans.length, 0);
      eq('and the next scan bills it', (await link('/barcode?code=8901234567890')).body.item.id, rice.id);
      await link('/barcode?code=4000000000001');
      const del = await fetch(on.base + '/api/admin/unknown-scans/4000000000001', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
      eq('dismissing takes it off', del.status === 204 && (await call('/admin/unknown-scans')).body.scans.length, 0);
    }

    // ---- units kept in stock for reference only (2026-12-21)
    {
      const body = { nameEn: 'Haldiram bhujia', nameKn: 'ಭುಜಿಯಾ', sellUnit: 'pkt', units: [{ code: 'pkt', label: 'Packet', labelKn: 'ಪ್ಯಾಕೆಟ್', perBase: 1, price: 10 }, { code: 'carton', label: 'Carton', labelKn: 'ಕಾರ್ಟನ್', perBase: 48, price: 450, hideInBilling: true, barcodes: ['18901234500011'] }, { code: 'line', label: 'Line', labelKn: '', perBase: 12, price: 115 }], aliases: [], racks: {}, reorderAt: {} };
      const bh = (await call('/items', body)).body;
      check('a unit kept out of billing is saved with its flag', bh && bh.units[1].hideInBilling === true && !('hideInBilling' in bh.units[0]), JSON.stringify(bh && bh.units));
      const found = (await link('/items?q=bhujia')).body.items.find((i) => i.id === bh.id);
      check("billing's search leaves the hidden unit out", found && found.units.map((u) => u.code).join() === 'pkt,line' && found.sellUnit === 'pkt' && !JSON.stringify(found).includes('hideInBilling'), JSON.stringify(found));
      const scan = (await link('/barcode?code=18901234500011')).body.item;
      check('a scan of its own code still sends it', scan && scan.matchedUnit === 'carton' && scan.units.map((u) => u.code).join() === 'pkt,carton,line', JSON.stringify(scan));
      eq('(every unit hidden)', (await put(bh.id, { ...body, units: body.units.map((u) => ({ ...u, hideInBilling: true })) })).status, 200);
      const only = (await link('/items?q=bhujia')).body.items.find((i) => i.id === bh.id);
      check('every unit hidden: the selling unit still goes, so it can be billed', only && only.units.map((u) => u.code).join() === 'pkt' && only.sellUnit === 'pkt', JSON.stringify(only));
      eq('a quote for a hidden unit still answers', (await link('/quote?item=' + bh.id + '&unit=carton&qty=1')).body.rate, 450);
    }

    // ---- quote
    const q1 = (await link('/quote?item=' + rice.id + '&unit=kg&qty=2')).body;
    check('the plain rate', q1.rate === 60 && q1.amount === 120 && q1.unit === 'kg' && q1.slab === false && q1.warn === null, JSON.stringify(q1));
    const q2 = (await link('/quote?item=' + rice.id + '&unit=KG&qty=25')).body;
    check('a slab lowers it from 25 kg, and 56 is inside the range', q2.rate === 56 && q2.amount === 1400 && q2.slab === true && q2.warn === null, JSON.stringify(q2));
    const q3 = (await link('/quote?item=' + parle.id + '&unit=pack&qty=2')).body;
    check('a pack is its own price', q3.rate === 110 && q3.amount === 220, JSON.stringify(q3));
    eq('an unknown unit is 404', (await link('/quote?item=' + rice.id + '&unit=box&qty=1')).status, 404);
    eq('an unknown item is 404', (await link('/quote?item=it_none&unit=kg&qty=1')).status, 404);
    eq('no quantity is 400', (await link('/quote?item=' + rice.id + '&unit=kg')).status, 400);
    // A slab below the shop's own minimum shows as a warning, never a refusal.
    await put(rice.id, ({ nameEn: 'Sona Masoori rice', nameKn: 'ಅಕ್ಕಿ', units: [{ code: 'kg', label: 'Kg', labelKn: 'ಕೆಜಿ', perBase: 1, price: 60, min: 58, max: 65, slabs: [{ minQty: 25, rate: 56 }] }], aliases: [], racks: {}, reorderAt: {} }));
    eq('below the range warns', (await link('/quote?item=' + rice.id + '&unit=kg&qty=30')).body.warn, 'below');

    // ---- settings
    eq('round-off is none until set', (await link('/settings')).body.roundTo, 0);
    const set = await fetch(on.base + '/api/admin/settings', { method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ roundTo: 5 }) });
    eq('the shop sets round to 5', set.status, 200);
    eq('and billing reads it', (await link('/settings')).body.roundTo, 5);

    // ---- sign-in by person, for billing
    const auth = (phone, pin, key = KEY) => link('/auth', { phone, pin }, key);
    const a1 = await auth('9000000001', '4821');
    check('admin signs in through the link', a1.status === 200 && a1.body.role === 'admin' && typeof a1.body.name === 'string' && typeof a1.body.token === 'string', JSON.stringify(a1));
    const me = await fetch(on.base + '/api/me', { headers: { Authorization: 'Bearer ' + a1.body.token } });
    check('and the token is a normal stock session', me.status === 200 && (await me.json()).role === 'admin');
    const a2 = await auth('9111100021', '2468');
    check('a shop worker', a2.status === 200 && a2.body.role === 'worker' && a2.body.name === 'Test worker' && a2.body.token, JSON.stringify(a2));
    const wb = await fetch(on.base + '/api/worker/bills', { headers: { Authorization: 'Bearer ' + a2.body.token } });
    eq('whose session opens the worker screen', wb.status, 200);
    const a3 = await auth('+91 91111 00022', '2468');
    check('an old godown login, phone written any way', a3.status === 200 && a3.body.role === 'godown', JSON.stringify(a3));
    eq('opens the worker screen', (await fetch(on.base + '/api/worker/bills', { headers: { Authorization: 'Bearer ' + a3.body.token } })).status, 200);
    eq('and the Godown tab', (await fetch(on.base + '/api/godown/places', { headers: { Authorization: 'Bearer ' + a3.body.token } })).status, 200);
    const a4 = await auth('9111100021', '0000');
    check('a wrong PIN is 401 with a message', a4.status === 401 && a4.body.error && !a4.body.token, JSON.stringify(a4));
    eq('an unknown phone is 401', (await auth('9999999999', '2468')).status, 401);
    const a5 = await auth('9111100023', '2468');
    check('a removed login is 403 with its message', a5.status === 403 && /no longer/i.test(a5.body.error) && !a5.body.token, JSON.stringify(a5));
    eq('no key, no sign-in', (await auth('9000000001', '4821', null)).status, 401);
    eq('a wrong key, no sign-in', (await auth('9000000001', '4821', 'nope')).status, 401);
    eq('no door when stock has no key', (await link('/auth', { phone: '9000000001', pin: '4821' }, KEY, off.base)).status, 404);
    for (let i = 0; i < 5; i++) await auth('9111100022', '0000');
    eq('five wrong PINs lock it, as the login does', (await auth('9111100022', '2468')).status, 429);

    // ---- the shop-PIN sign-in: a session for the shop's admin
    eq('shop-auth: no key 401', (await link('/shop-auth', {}, null)).status, 401);
    eq('shop-auth: wrong key 401', (await link('/shop-auth', {}, 'nope')).status, 401);
    eq('shop-auth: no door when stock has no key', (await link('/shop-auth', {}, KEY, off.base)).status, 404);
    const sa = await link('/shop-auth', {});
    check('shop-auth gives the oldest admin', sa.status === 200 && typeof sa.body.token === 'string' && sa.body.person.id === 'p_a', JSON.stringify(sa));
    eq('whose token opens the admin home', (await fetch(on.base + '/api/admin/home', { headers: { Authorization: 'Bearer ' + sa.body.token } })).status, 200);

    // ---- a live draft, ticks both ways
    const lines = [
      { key: 'a', nameEn: 'Parle-G', nameKn: 'ಪಾರ್ಲೆ-ಜಿ', qty: 2, unit: 'pack', rate: 110, stockItemId: parle.id },
      { key: 'b', nameEn: '', nameKn: '', qty: 1, rate: 60, ink: true },
    ];
    const d1 = await link('/draft', { draftId: 'd_x', customerName: 'Ramesh', lines });
    eq('a draft is taken', d1.status, 200);
    check('with no ticks yet', d1.body.ticks.a.fetched === false && d1.body.ticks.b.fetched === false, JSON.stringify(d1.body));
    const w1 = (await call('/worker/bills')).body;
    check('the worker sees it as being written', w1.length === 1 && w1[0].draftId === 'd_x' && w1[0].no === 0 && w1[0].customer === 'Ramesh' && w1[0].total === 280, JSON.stringify(w1));
    check('its picked line knows the item', w1[0].lines[0].itemId === parle.id && w1[0].lines[0].unit === 'pack');
    eq('a worker ticks line 1', (await call('/worker/drafts/d_x/lines/0/fetched', { fetched: true })).status, 200);
    eq('a line that is not there is 404', (await call('/worker/drafts/d_x/lines/9/fetched', { fetched: true })).status, 404);
    eq('a draft that is not there is 404', (await call('/worker/drafts/d_none/fetched', { fetched: true })).status, 404);
    const d2 = (await link('/draft', { draftId: 'd_x', customerName: 'Ramesh', lines: [...lines, { key: 'c', nameEn: 'Rice', qty: 1, rate: 60 }] })).body;
    check('the tick comes back, and survives a new line', d2.ticks.a.fetched === true && d2.ticks.a.at > 0 && d2.ticks.c.fetched === false, JSON.stringify(d2));
    // The counter unticks given later than the worker's tick: the later change wins.
    const later = d2.ticks.a.at + 1000;
    const d3 = (await link('/draft', { draftId: 'd_x', lines: [{ ...lines[0], given: false, givenAt: later }, { ...lines[1], given: true, givenAt: later }] })).body;
    check('billing\'s later change wins', d3.ticks.a.fetched === false && d3.ticks.b.fetched === true, JSON.stringify(d3));
    const d4 = (await link('/draft', { draftId: 'd_x', lines: [{ ...lines[0], given: true, givenAt: 1 }, { ...lines[1], given: true, givenAt: later }] })).body;
    eq('an older given does not undo a newer tick', d4.ticks.a.fetched, false);
    eq('select all on a draft', (await call('/worker/drafts/d_x/fetched', { fetched: true })).status, 200);
    check('ticks every line', Object.values((await link('/draft', { draftId: 'd_x', lines })).body.ticks).every((t) => t.fetched));
    // Real strokes on a draft line reach the worker, a bad or huge one falls back to the flag.
    const ink = { w: 300, h: 60, strokes: [[10, 10, 50, 40, 90, 20]] };
    await link('/draft', { draftId: 'd_ink', lines: [{ key: 'h', qty: 1, rate: 5, ink }, { key: 'j', qty: 1, rate: 5, ink: { w: 'x' } }, { key: 'k', qty: 1, rate: 5, ink: { w: 300, h: 60, strokes: Array.from({ length: 300 }, () => Array(80).fill(1)) } }] });
    const wi = (await call('/worker/bills')).body.find((b) => b.draftId === 'd_ink');
    check("a draft line's handwriting reaches the pick list", wi && JSON.stringify(wi.lines[0].ink) === JSON.stringify(ink) && !wi.lines[1].ink && !wi.lines[2].ink, JSON.stringify(wi && wi.lines));
    // One item written on two or three lines: every line of it, none of it dropped (the shop's asking).
    const ink2 = { w: 300, h: 60, strokes: [[5, 5, 60, 30]] };
    await link('/draft', { draftId: 'd_ink', lines: [{ key: 'h', qty: 1, rate: 5, ink, moreInk: [ink2, ink] }, { key: 'm', qty: 1, rate: 5, nameEn: 'Rice', moreInk: [{ w: 1, h: 1, strokes: [] }] }] });
    const wm = (await call('/worker/bills')).body.find((b) => b.draftId === 'd_ink');
    check('the second and third written lines reach the pick list too', wm && JSON.stringify(wm.lines[0].ink) === JSON.stringify(ink) && JSON.stringify(wm.lines[0].moreInk) === JSON.stringify([ink2, ink]), JSON.stringify(wm && wm.lines[0]));
    check('an empty second line is not sent on', wm && !wm.lines[1].moreInk, JSON.stringify(wm && wm.lines[1]));
    await link('/draft', { draftId: 'd_ink', closed: true, lines: [] });
    eq('a bad draft is 400', (await link('/draft', { lines: [] })).status, 400);
    eq('a closed draft goes', (await link('/draft', { draftId: 'd_x', closed: true, lines: [] })).status, 200);
    eq('from the worker screen too', (await call('/worker/bills')).body.length, 0);

    // ---- one sign-in for the app: a fresh session without a PIN
    const jwt = require(require.resolve('jsonwebtoken', { paths: [path.join(root, 'server')] }));
    eq('session: no key 401', (await link('/session', { token: a2.body.token }, null)).status, 401);
    eq('session: no door when stock has no key', (await link('/session', { token: a2.body.token }, KEY, off.base)).status, 404);
    const rn1 = await link('/session', { token: a2.body.token });
    check('session renews a worker from their own session', rn1.status === 200 && rn1.body.role === 'worker' && typeof rn1.body.token === 'string', JSON.stringify(rn1));
    eq('which opens the worker screen', (await fetch(on.base + '/api/worker/bills', { headers: { Authorization: 'Bearer ' + rn1.body.token } })).status, 200);
    const old = jwt.sign({ pid: 'p_w', role: 'worker', tv: 1, iat: Math.floor(Date.now() / 1000) - 40 * 86400, exp: Math.floor(Date.now() / 1000) - 10 * 86400 }, 'blinktest');
    eq('an expired session (40 days old) still renews', (await link('/session', { token: old })).status, 200);
    const ancient = jwt.sign({ pid: 'p_w', role: 'worker', tv: 1, iat: Math.floor(Date.now() / 1000) - 400 * 86400 }, 'blinktest');
    eq('one older than 180 days does not', (await link('/session', { token: ancient })).status, 401);
    eq('a session signed elsewhere does not', (await link('/session', { token: jwt.sign({ pid: 'p_w', role: 'worker', tv: 1 }, 'other') })).status, 401);
    eq('nothing to renew is 401', (await link('/session', {})).status, 401);
    const byPhone = await link('/session', { phone: '+91 90000 00001' });
    check('an admin by phone (billing signed them in)', byPhone.status === 200 && byPhone.body.role === 'admin', JSON.stringify(byPhone));
    eq('a worker is never renewed by phone alone', (await link('/session', { phone: '9111100021' })).status, 401);
    // A PIN change bumps the token version: the old session must not come back by renewing.
    const pinCh = await fetch(on.base + '/api/auth/pin', { method: 'POST', headers: { Authorization: 'Bearer ' + a2.body.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ oldPin: '2468', newPin: '1357' }) });
    eq('the worker changes their PIN', pinCh.status, 200);
    eq('after which their old session does not renew', (await link('/session', { token: a2.body.token })).status, 401);

    // ---- the whole-shop backup, restore and erase, from billing's server
    eq('backup: no key 401', (await link('/backup', null, null)).status, 401);
    eq('backup: no door when stock has no key', (await link('/backup', null, KEY, off.base)).status, 404);
    const bk = await link('/backup');
    check('backup through the link is stock\'s own file', bk.status === 200 && bk.body.format === 'shridhar-stock-backup' && bk.body.collections.items.length >= 3, JSON.stringify(bk.body && bk.body.counts));
    const itemsBefore = bk.body.collections.items.length;
    eq('restore: no key 401', (await link('/restore', { backup: bk.body }, null)).status, 401);
    eq('restore: wrong key 401', (await link('/restore', { backup: bk.body }, 'nope')).status, 401);
    eq('restore: a file that is not a backup is 400', (await link('/restore', { backup: { hello: 1 } })).status, 400);
    const chk = await link('/restore', { backup: bk.body, check: true });
    check('restore check answers counts and changes nothing', chk.status === 200 && chk.body.checked === true && chk.body.counts.items === itemsBefore, JSON.stringify(chk.body));
    eq('erase: a bad mode is 400', (await link('/erase', { mode: 'all' })).status, 400);
    eq('erase: no key 401', (await link('/erase', { mode: 'stock' }, null)).status, 401);
    const er = await link('/erase', { mode: 'everything' });
    check('erase everything through the link, with a safety backup', er.status === 200 && er.body.mode === 'everything' && /^safety-/.test(er.body.safety) && er.body.counts.items === 0, JSON.stringify(er.body));
    const rs = await link('/restore', { backup: bk.body });
    check('restore through the link puts it back, with a safety backup', rs.status === 200 && rs.body.counts.items === itemsBefore && /^safety-/.test(rs.body.safety), JSON.stringify(rs.body));
    check('the items are back', (await call('/items')).body.length === itemsBefore);
    const ek = await link('/erase', { mode: 'stock' });
    check('erase stock keeps the items', ek.status === 200 && ek.body.counts.items === itemsBefore, JSON.stringify(ek.body));
    const big = await fetch(on.base + '/api/billing-link/restore', { method: 'POST', headers: { 'X-Link-Key': KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ backup: bk.body, pad: 'x'.repeat(4 * 1024 * 1024) }) });
    eq('the link restore takes more than the 3 MB the rest get', big.status, 200);
    const bigNoKey = await fetch(on.base + '/api/billing-link/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pad: 'x'.repeat(4 * 1024 * 1024) }) });
    eq('but never reads a big body without the key', bigNoKey.status, 401);
  } catch (err) {
    failed++;
    console.log('FAIL threw: ' + err.stack + '\n' + on.log());
  } finally {
    await Promise.all([on.stop(), off.stop(), two.stop(), none.stop()]);
  }
  console.log('billinglinktest: ' + passed + ' passed, ' + failed + ' failed');
  // Let open sockets close by themselves: process.exit() here trips a libuv assert on Windows.
  process.exitCode = failed ? 1 : 0;
}

main();
