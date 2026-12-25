/*
 * The pure rules: prices, units, CSV, item checks, search, the stock posting and reconcile.
 * Run after `npm run build:core` (npm test does that).
 */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execSync } = require('node:child_process');

const C = require('../core/dist/cjs');

let failed = 0;
let passed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log('FAIL ' + name + (detail !== undefined ? '  -> ' + detail : ''));
  }
}

// ---------------------------------------------------------------- the shop's own examples
const parle = {
  units: [
    { code: 'pc', label: 'Piece', labelKn: 'ಪೀಸ್', perBase: 1, price: 5, min: 5, max: 5.5 },
    { code: 'pack', label: 'Pack', labelKn: 'ಪ್ಯಾಕ್', perBase: 24, price: 110 },
    { code: 'box', label: 'Box', labelKn: 'ಬಾಕ್ಸ್', perBase: 144, price: 640 },
  ],
};
const clinic = {
  units: [
    { code: 'pc', label: 'Piece', labelKn: '', perBase: 1, price: 2 },
    { code: 'line', label: 'Line', labelKn: 'ಲೈನ್', perBase: 16, price: 30, slabs: [{ minQty: 5, rate: 28 }, { minQty: 10, rate: 26 }] },
  ],
};
const rice = { units: [{ code: 'kg', label: 'Kg', labelKn: '', perBase: 1, price: 55, slabs: [{ minQty: 10, rate: 52 }] }, { code: 'bag', label: 'Bag', labelKn: '', perBase: 25, price: 1250 }] };

{
  const u = C.usedUnits([parle, clinic, rice, { units: [{ code: 'PC', label: 'Piece', labelKn: 'ಪೀಸ್' }, { code: 'pc', label: 'x' }] }]);
  check('used units: deduped case-insensitively, most used first', u[0].code === 'pc' && u[0].count === 3 && u.filter((x) => x.code.toLowerCase() === 'pc').length === 1, JSON.stringify(u));
  check('used units: most common label pairing', u[0].label === 'Piece' && u[0].labelKn === 'ಪೀಸ್', JSON.stringify(u[0]));
  check('used units: every name once', u.length === 6, JSON.stringify(u.map((x) => x.code)));
}
{
  // Every unit ever used comes back, not just the top few: "Box" must be suggested before it is typed.
  const many = Array.from({ length: 15 }, (_, i) => ({ units: [{ code: 'u' + i, label: 'U' + i }] }));
  many.push({ units: [{ code: 'Box', label: 'Box' }] });
  const all = C.usedUnits(many);
  check('used units: all of them, not a top few', all.length === 16 && all.some((x) => x.code === 'Box'), JSON.stringify(all.map((x) => x.code)));
  const item = fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'pages', 'admin', 'InventoryItem.tsx'), 'utf8');
  const sel = fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'components', 'Select.tsx'), 'utf8');
  check('unit name suggestions are not capped', /<SuggestInput limit=\{0\} value=\{u\.code\}/.test(item) && /limit > 0 \? limit : undefined/.test(sel));
  const buying = fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'roles', 'admin', 'Buying.tsx'), 'utf8');
  check('the Order tab has no carrier panel and no delivery line', !/CarrierLoads|DeliveryText/.test(buying));
}
{
  // 2026-12-21: the site works in the /stock folder of billing's bare-number address too.
  const web = (f) => fs.readFileSync(path.join(__dirname, '..', 'web', ...f.split('/')), 'utf8');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
  const srcs = walk(path.join(__dirname, '..', 'web', 'src')).filter((f) => /\.tsx?$/.test(f));
  const rooted = srcs.filter((f) => /(fetch|EventSource)\(\s*['"`]\/api/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.basename(f));
  check('no server call starts at the root: each goes through apiUrl', rooted.length === 0, rooted.join(', '));
  check('the built files come from /stock/', /base: '\/stock\/'/.test(web('vite.config.ts')));
  check('the router knows the folder', web('src/main.tsx').includes('<BrowserRouter basename={BASE || undefined}>') && web('src/main.tsx').includes('keepInsideBase();'));
  check('customer links carry the folder', web('src/lib/share.ts').includes('export const linkUrl = (path: string) => pageUrl(path);'));
  const base = web('src/lib/base.ts');
  check('the folder is read from the address', base.includes("/^\\/stock(\\/|$)/.test(window.location.pathname) ? '/stock' : ''"));
  const server = fs.readFileSync(path.join(__dirname, '..', 'server', 'src', 'index.ts'), 'utf8');
  check('the server takes /stock off first', server.indexOf("req.url.slice('/stock'.length)") > 0 && server.indexOf("req.url.slice('/stock'.length)") < server.indexOf('app.use(gzip())'));
}
{
  const p = C.priceFor(parle, 'pack', 1);
  check('a pack of Parle-G is ₹110, not 24 × ₹5', p.amount === 110 && p.baseQty === 24, JSON.stringify(p));
  const two = C.priceFor(parle, 'pack', 2);
  check('2 packs are 48 pieces and ₹220', two.baseQty === 48 && two.amount === 220);
  check('a box is 144 pieces', C.toBase(parle, 'box', 1) === 144);
  check('a box is 6 packs', C.fromBase(parle, 'pack', C.toBase(parle, 'box', 1)) === 6);
  check('unit codes ignore case', C.toBase(parle, 'BOX', 1) === 144);
  check('150 pieces read as a box and 6 pieces', C.describeQty(parle, 150) === '1 box 6 pc', C.describeQty(parle, 150));
  check('30 pieces read as a pack and 6', C.describeQty(parle, 30) === '1 pack 6 pc');
  check('in Kannada the labels are Kannada', C.describeQty(parle, 24, 'kn') === '1 ಪ್ಯಾಕ್');
  check('below zero keeps its sign', C.describeQty(parle, -30) === '-1 pack 6 pc');
  check('nothing is 0 of the base', C.describeQty(parle, 0) === '0 pc');
  check('a half kilo stays a half kilo', C.describeQty(rice, 12.5) === '12.5 kg', C.describeQty(rice, 12.5));
  check('26 kg of rice is a bag and a kilo', C.describeQty(rice, 26) === '1 bag 1 kg');
}
{
  check('4 lines of Clinic Plus at the line price', C.priceFor(clinic, 'line', 4).rate === 30);
  check('5 lines reach the 28 slab', C.priceFor(clinic, 'line', 5).rate === 28);
  check('6 lines are ₹168', C.priceFor(clinic, 'line', 6).amount === 168);
  check('10 lines reach the 26 slab, the highest one reached', C.priceFor(clinic, 'line', 10).rate === 26);
  check('a piece has no slab', C.priceFor(clinic, 'pc', 50).rate === 2);
  check('12 kg of rice is ₹624', C.priceFor(rice, 'kg', 12).amount === 624);
  // The list price: one of the selling unit, slabs counted by that unit's own quantity.
  const pkt = { sellUnit: 'pkt', units: [{ code: 'pc', label: 'Pc', labelKn: '', perBase: 1, price: 18 }, { code: 'pkt', label: 'Pkt', labelKn: '', perBase: 10, price: 170, slabs: [{ minQty: 5, rate: 160 }, { minQty: 10, rate: 150 }] }] };
  const sp = C.sellPriceOf(pkt);
  check('list price is one Pkt, not a piece', sp.unit.code === 'pkt' && sp.rate === 170 && sp.slabs.length === 2, JSON.stringify(sp));
  check('qty 1 of a slab unit is its own price', C.priceFor(pkt, 'pkt', 1).rate === 170 && !C.priceFor(pkt, 'pkt', 1).slab);
  check('slabs go by Pkts, not pieces', C.priceFor(pkt, 'pkt', 5).rate === 160 && C.priceFor(pkt, 'pkt', 9).rate === 160 && C.priceFor(pkt, 'pkt', 12).rate === 150);
  check('and for loose pieces too: 50 are 5 Pkts, at the Pkt range (2026-12-25)', C.priceFor(pkt, 'pc', 50).rate === 16 && C.priceFor(pkt, 'pc', 49).rate === 18 && C.priceFor(pkt, 'pc', 120).rate === 15);
  check('a slab from 1 sets the qty-1 price', C.unitRate1({ code: 'x', label: '', labelKn: '', perBase: 1, price: 10, slabs: [{ minQty: 1, rate: 9 }] }) === 9);
  check('no sellUnit falls back to the default unit', C.sellPriceOf(clinic).rate === C.sellUnitOf(clinic).price);
  check('9 kg is still the plain price', C.priceFor(rice, 'kg', 9).rate === 55);
  let threw = false;
  try {
    C.priceFor(parle, 'crate', 1);
  } catch {
    threw = true;
  }
  check('a unit the item does not have is refused', threw);
}
{
  // 2026-12-25: a range on one unit counts for every unit of the item.
  const u = (code, perBase, price, slabs, more) => ({ code, label: code, labelKn: '', perBase, price, ...(slabs ? { slabs } : {}), ...more });
  const s = (item, code) => C.slabsFor(item, item.units.find((x) => x.code === code)).map((x) => x.minQty + '+ ' + x.rate);
  const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) + ' wanted ' + JSON.stringify(want));
  const sugar = { units: [u('gm', 1, 0.046), u('500g', 500, 23), u('kg', 1000, 45, [{ minQty: 5, rate: 43 }, { minQty: 25, rate: 41.5 }]), u('bag', 50000, 2050)] };
  same('a Kg range on the 500 g packet: twice the count, half the rate', s(sugar, '500g'), ['10+ 21.5', '50+ 20.75']);
  same('on loose grams', s(sugar, 'gm'), ['5000+ 0.043', '25000+ 0.0415']);
  same('its own unit keeps its own', s(sugar, 'kg'), ['5+ 43', '25+ 41.5']);
  same('one Bag stays at its own price: the range starts below it', s(sugar, 'bag'), []);
  check('billed either way, the same goods cost the same', C.priceFor(sugar, 'kg', 5).amount === 215 && C.priceFor(sugar, '500g', 10).amount === 215 && C.priceFor(sugar, 'gm', 5000).amount === 215);
  check('just under the range, the plain price', C.priceFor(sugar, '500g', 9).rate === 23);
  // Set on the smallest unit, as most of the shop's are.
  const baba = { units: [u('pc', 1, 5, [{ minQty: 24, rate: 4.5833 }, { minQty: 144, rate: 4.4444 }]), u('pkt', 24, 110), u('box', 144, 640)] };
  same('a piece range reaches the Pkt', s(baba, 'pkt'), ['6+ 106.6667']);
  check('6 Pkts come to one Box exactly, no paise lost', C.priceFor(baba, 'pkt', 6).amount === 640, String(C.priceFor(baba, 'pkt', 6).amount));
  check('one Pkt and one Box keep their own prices', C.priceFor(baba, 'pkt', 1).amount === 110 && C.priceFor(baba, 'box', 1).amount === 640 && s(baba, 'box').length === 0);
  // It only ever lowers.
  const dear = { units: [u('pc', 1, 10, [{ minQty: 10, rate: 9 }]), u('pkt', 10, 80)] };
  same('a range dearer than the unit\'s own price is not used', s(dear, 'pkt'), []);
  const both = { units: [u('kg', 1, 50, [{ minQty: 10, rate: 45 }]), u('bag', 25, 1200, [{ minQty: 4, rate: 1000 }])] };
  same('both have ranges: each gains the other\'s where it is cheaper', [s(both, 'kg'), s(both, 'bag')], [['10+ 45', '100+ 40'], ['4+ 1000']]);
  const slip = { units: [u('gm', 1, 0.6, [{ minQty: 400, rate: 0.004 }]), u('kg', 1000, 600)] };
  same('a rate that is plainly a slip (0.004 for 0.6) stays where it was typed', s(slip, 'kg'), []);
  check('no ranges anywhere: none', s({ units: [u('pc', 1, 5), u('box', 12, 55)] }, 'box').length === 0);
  // The editor shows them as they are typed.
  const form = { units: [{ code: 'kg', label: 'Kg', labelKn: '', perBase: '1', price: '45', slabs: [{ minQty: '5', rate: '43' }, { minQty: '', rate: '' }] }, { code: '500g', label: '500g', labelKn: '', perBase: '0.5', price: '23', slabs: [] }] };
  same('the editor: what the 500 g gets from the Kg', C.rangesFromOthers(form, 1).map((x) => x.minQty + '+ ' + x.rate), ['10+ 21.5']);
  same('and the Kg from the 500 g: nothing', C.rangesFromOthers(form, 0), []);
  // Costs.
  const cost = (item, code) => C.costOfUnit(item, item.units.find((x) => x.code === code));
  const cig = { units: [u('pc', 1, 10), u('pkt', 10, 95, null, { cost: 85 }), u('ctn', 200, 1850)] };
  same('a cost on one unit is worked out for the rest', [cost(cig, 'pc'), cost(cig, 'pkt'), cost(cig, 'ctn')], [8.5, 85, 1700]);
  const two = { units: [u('pc', 1, 10, null, { cost: 9 }), u('pkt', 10, 95), u('ctn', 200, 1850, null, { cost: 1600 })] };
  same('the next bigger unit first; its own always', [cost(two, 'pc'), cost(two, 'pkt')], [9, 80]);
  check('no cost anywhere: none', cost({ units: [u('pc', 1, 10)] }, 'pc') === undefined);
}
{
  // 2026-12-25: a second name that sounds like the first was dropped without a word.
  const one = C.addAliasChip([], 'Jiragi');
  const two = C.addAliasChip(one, 'ಜೀರಗಿ');
  check('ಜೀರಗಿ beside Jiragi: both kept', two.length === 2, JSON.stringify(two));
  check('the same name again: once', C.addAliasChip(two, ' jiragi ').length === 2 && C.hasAliasChip(two, 'JIRAGI') && !C.hasAliasChip(two, 'Jeera'));
  check('the same name for one unit is its own', C.addAliasChip(two, 'Jiragi', 'kg').length === 3);
  const kept = C.checkItem({ nameEn: 'Jeera', nameKn: 'ಜೀರಿಗೆ', units: [{ code: 'kg', label: 'Kg', labelKn: '', perBase: 1, price: 300 }], aliases: [{ text: 'Jiragi' }, { text: 'ಜೀರಗಿ' }, { text: 'jiragi' }], racks: {}, reorderAt: {} });
  check('and saved as typed', kept.ok && kept.value.aliases.map((a) => a.text).join() === 'Jiragi,ಜೀರಗಿ', JSON.stringify(kept));
}
{
  const pc = parle.units[0];
  check('a rate under the lowest is flagged low', C.rateRange(pc, 4.5) === 'low');
  check('a rate over the highest is flagged high', C.rateRange(pc, 6) === 'high');
  check('a rate in the range is fine', C.rateRange(pc, 5.25) === null);
  check('no range, no flag', C.rateRange(parle.units[1], 1) === null);
  check('rupees without float dust', C.round2(0.1 + 0.2) === 0.3 && C.formatRupees(110) === '₹110' && C.formatRupees(5.5) === '₹5.50');
}

// ---------------------------------------------------------------- item checks
{
  const good = {
    nameEn: ' Parle-G ',
    nameKn: 'ಪಾರ್ಲೆ ಜಿ',
    units: [
      { code: 'pc', label: '', labelKn: '', perBase: 1, price: '5' },
      { code: 'pack', label: 'Pack', labelKn: '', perBase: '24', price: '110', slabs: [{ minQty: 10, rate: 105 }, { minQty: 5, rate: 108 }] },
    ],
    aliases: [{ text: 'parle' }, { text: 'parle pack', unit: 'pack' }, { text: 'Parle' }],
    racks: { loc_shop: ' Rack 3 ', loc_x: '' },
    reorderAt: { loc_shop: '48' },
  };
  const r = C.checkItem(good);
  check('a good item passes', r.ok, r.ok ? '' : r.error);
  if (r.ok) {
    check('names are trimmed', r.value.nameEn === 'Parle-G');
    check('a blank unit label falls back to the code', r.value.units[0].label === 'pc');
    check('numbers typed as text become numbers', r.value.units[1].perBase === 24 && r.value.units[1].price === 110);
    check('slabs come out in order', r.value.units[1].slabs[0].minQty === 5);
    check('a repeated other name is kept once', r.value.aliases.length === 2);
    check('empty racks are dropped and full ones trimmed', r.value.racks.loc_shop === 'Rack 3' && !('loc_x' in r.value.racks));
    check('an old level per place becomes one level in the base unit', r.value.lowAt.qty === 48 && r.value.lowAt.unit === 'pc' && !('reorderAt' in r.value));
    const boxed = C.checkItem({ ...good, lowAt: { qty: '2', unit: 'PACK' } });
    check('a level in another unit keeps that unit, spelt as the item spells it', boxed.ok && boxed.value.lowAt.qty === 2 && boxed.value.lowAt.unit === 'pack');
  }
  const bad = (patch, name) => {
    const res = C.checkItem({ ...good, ...patch });
    check(name, !res.ok, res.ok ? 'passed' : '');
  };
  bad({ nameEn: '', nameKn: '' }, 'an item with no name is refused');
  bad({ units: [] }, 'an item with no unit is refused');
  bad({ units: [good.units[0], { ...good.units[1], code: 'PC' }] }, 'the same unit code twice is refused, whatever the case');
  bad({ units: [good.units[0], { ...good.units[1], perBase: 2.5 }] }, 'a unit holding 2.5 base units is refused');
  bad({ units: [good.units[0], { ...good.units[1], perBase: 0 }] }, 'a unit holding 0 is refused');
  bad({ units: [{ ...good.units[0], perBase: 24 }] }, 'a base unit that is not 1 of itself is refused');
  bad({ units: [{ ...good.units[0], price: '' }] }, 'a unit with no price is refused');
  bad({ units: [{ ...good.units[0], price: -1 }] }, 'a negative price is refused');
  bad({ units: [{ ...good.units[0], min: 6, max: 5 }] }, 'a lowest rate above the highest is refused');
  bad({ units: [{ ...good.units[0], slabs: [{ minQty: 5, rate: 4 }, { minQty: 5, rate: 3 }] }] }, 'two slabs from the same quantity are refused');
  bad({ aliases: [{ text: 'parle crate', unit: 'crate' }] }, 'an other name pointing at a missing unit is refused');
  bad({ reorderAt: { loc_shop: -1 } }, 'a negative running-out level is refused');
  bad({ lowAt: { qty: 2, unit: 'crate' } }, 'a running-out level in a unit the item does not have is refused');
  bad({ lowAt: { qty: -1, unit: 'pc' } }, 'a negative running-out level in units is refused');
}

// ---------------------------------------------------------------- search, both scripts
{
  const item = { nameEn: 'Sona Masoori Rice', nameKn: 'ಅಕ್ಕಿ', aliases: [{ text: 'ಸೋನಾ' }] };
  check('English start of a word finds it', C.itemMatches(item, 'masoo'));
  check('Kannada typed in English finds it', C.itemMatches(item, 'akki'));
  check('Kannada finds it', C.itemMatches(item, 'ಅಕ್ಕಿ'));
  check('an other name finds it', C.itemMatches(item, 'sona'));
  check('the middle of a word does not', !C.itemMatches(item, 'soori'));
  check('an empty search finds nothing', !C.itemMatches(item, '  '));
  {
    // The client's miss: "Ni" found Nimraani, "Nim" found nothing (the anusvara fold keys it ninrani).
    const nim = { nameEn: 'Nimraani 5kg', nameKn: 'ನಿಮ್ರಾನಿ 5kg' };
    for (const q of ['N', 'n', 'Ni', 'Nim', 'NIM', 'Nimr', 'nimraani', 'Nimraani 5', 'ನಿ', 'ನಿಮ್', 'ನಿಮ್ರಾ', 'ನಿಮ್ರಾನಿ', '5kg'])
      check('Nimraani is found by ' + JSON.stringify(q), C.itemMatches(nim, q));
    check('by sound across scripts: "nimrani" finds it', C.itemMatches({ nameEn: '', nameKn: 'ನಿಮ್ರಾನಿ' }, 'nimrani'));
    check('by sound across scripts: "nim" finds the Kannada-only name', C.itemMatches({ nameEn: '', nameKn: 'ನಿಮ್ರಾನಿ' }, 'nim'));
    check('Kannada query finds the English-only name', C.itemMatches({ nameEn: 'Nimraani', nameKn: '' }, 'ನಿಮ್ರಾ'));
    check('zero-width characters in the query are ignored', C.itemMatches(nim, 'N\u200bi\u200dm\uFEFF'));
    check('zero-width characters in the name are ignored', C.itemMatches({ nameEn: 'Ni\u200Bmraani', nameKn: 'ನಿ\u200Cಮ್ರಾನಿ' }, 'nimr'));
    check('a query of only invisible characters finds nothing', !C.itemMatches(nim, '\u200b\u200c'));
    check('something else does not find it', !C.itemMatches(nim, 'Nir'));
    check('plainSearchText strips and lowers', C.plainSearchText(' Ni​m  Raani ') === 'nim raani');
  }
  {
    const hg = { aliases: [{ text: 'HG box', unit: 'Box' }, { text: 'Kit', unit: 'pc' }, { text: 'HG' }] };
    check('an alias with a unit answers it', C.matchedAliasUnit(hg, 'HG box') === 'Box');
    check('part of its second word too', C.matchedAliasUnit(hg, 'hg b') === 'Box');
    check('only its first word does not', C.matchedAliasUnit(hg, 'HG') === undefined);
    check('a whole one-word alias does', C.matchedAliasUnit(hg, 'kit') === 'pc');
    check('a part of it does not', C.matchedAliasUnit(hg, 'ki') === undefined);
  }
}

// ---------------------------------------------------------------- CSV
{
  const csv = C.toCsv(['a', 'b', 'c'], [['=SUM(A1)', -5, 'x, "y"'], ['ಅಕ್ಕಿ', 2.5, null]]);
  check('a CSV starts with a byte-order mark for Excel', csv.charCodeAt(0) === 0xfeff);
  check('lines end CRLF', csv.includes('\r\n'));
  check('a formula is shown as text', csv.includes("'=SUM(A1)"));
  check('a negative number is left alone', csv.includes(',-5,'));
  check('commas and quotes are quoted', csv.includes('"x, ""y"""'));
  const back = C.parseCsv(csv);
  check('it reads back', back.length === 3 && back[1][2] === 'x, "y"' && back[2][0] === 'ಅಕ್ಕಿ', JSON.stringify(back));
  check('and the guard comes off on the way in', C.unguard(back[1][0]) === '=SUM(A1)');
  check('quoted newlines survive', C.parseCsv('a,b\r\n"one\ntwo",3\r\n')[1][0] === 'one\ntwo');
  check('blank spreadsheet rows are dropped', C.parseCsv('a\r\n\r\n,\r\nb\r\n').length === 2);
}
{
  const items = [
    {
      id: 'it_1',
      nameEn: 'Parle-G',
      nameKn: 'ಪಾರ್ಲೆ ಜಿ',
      category: 'Biscuits',
      units: [
        { code: 'pc', label: 'Piece', labelKn: 'ಪೀಸ್', perBase: 1, price: 5, min: 5, max: 5.5, cost: 4.2 },
        { code: 'pack', label: 'Pack', labelKn: 'ಪ್ಯಾಕ್', perBase: 24, price: 110, slabs: [{ minQty: 5, rate: 108 }, { minQty: 10, rate: 105 }] },
      ],
      aliases: [{ text: 'parle' }, { text: 'parle pack', unit: 'pack' }],
      racks: { loc_shop: 'Rack 3' },
      lowAt: { qty: 2, unit: 'pack' },
      active: true,
      updatedAt: '',
    },
  ];
  const text = C.itemsToCsv(items, 'loc_shop');
  const back = C.itemsFromCsv(text, 'loc_shop');
  check('the items file reads back with no errors', back.errors.length === 0, JSON.stringify(back.errors));
  const it = back.items[0];
  check('one item with both units', back.items.length === 1 && it.units.length === 2);
  check('Kannada survives the round trip', it.nameKn === 'ಪಾರ್ಲೆ ಜಿ' && it.units[1].labelKn === 'ಪ್ಯಾಕ್');
  check('slabs survive', JSON.stringify(it.units[1].slabs) === JSON.stringify(items[0].units[1].slabs));
  check('range and cost survive', it.units[0].min === 5 && it.units[0].max === 5.5 && it.units[0].cost === 4.2);
  check('other names keep their unit', JSON.stringify(it.aliases) === JSON.stringify(items[0].aliases), JSON.stringify(it.aliases));
  check('the shop rack and level survive', it.racks.loc_shop === 'Rack 3' && it.lowAt.qty === 2 && it.lowAt.unit === 'pack', JSON.stringify(it.lowAt));
  const old = C.itemsFromCsv('name_en,unit_code,price,reorder_shop' + String.fromCharCode(10) + 'Tea,pc,10,6', 'loc_shop').items[0];
  check('an old file with reorder_shop still reads', C.checkItem(old).ok && C.checkItem(old).value.lowAt.qty === 6);
  const bare = C.checkItem(C.itemsFromCsv('name_en,unit_code,price,low_at' + String.fromCharCode(10) + 'Tea,pc,10,7', 'loc_shop').items[0]);
  check('low_at with no unit is in the base unit', bare.ok && bare.value.lowAt.unit === 'pc' && bare.value.lowAt.qty === 7);
  check('the row of each item is known', back.rows[0] === 2);

  const typed = [
    'name_en,name_kn,unit_code,per_base,price,slabs',
    'Clinic Plus,,pc,,2,',
    ',,line,16,30,5:28',
    'Rice,ಅಕ್ಕಿ,kg,,55,10:52',
    'Broken,,box,,,',
    'Sugar,,kg,,x,1-2',
  ].join('\n');
  const r = C.itemsFromCsv(typed, 'loc_shop');
  check('a spreadsheet typed by hand groups units under the item above', r.items[0].units.length === 2 && r.items[0].units[1].perBase === 16);
  check('a bad slab is reported with its row', r.errors.some((e) => e.row === 6), JSON.stringify(r.errors));
  const broken = C.checkItem(r.items[2]);
  check('a row with no price is caught by the item check', !broken.ok);
  check('a file with no price column is refused', C.itemsFromCsv('name_en,unit_code\nA,pc', 'x').errors[0].row === 1);
}

// ---------------------------------------------------------------- barcodes
{
  // EAN-13: the check digit, a new shop code, the bars.
  check('the Bingo packet\'s check digit is 4', C.ean13Check('890908100780') === 4);
  check('a whole EAN-13 is recognised', C.isEan13('8909081007804') && !C.isEan13('8909081007805') && !C.isEan13('12345'));
  check('a 12-digit UPC prints as EAN-13 with a 0', C.asEan13('036000291452') === '0036000291452');
  check('an odd code does not print', C.asEan13('ABC-1234') === null);
  const made = C.newShopBarcode(['2000000000000']);
  check('a new shop code: 13 digits, starts 20, valid', /^20\d{11}$/.test(made) && C.isEan13(made), made);
  let calls = 0;
  const seq = () => { calls++; return calls <= 10 ? 0 : 0.5; };
  const first = C.newShopBarcode([], () => 0);
  check('never one already taken', C.newShopBarcode([first], seq) !== first);
  const T = C.EAN_TABLES;
  const flip = (p) => p.replace(/./g, (b) => (b === '1' ? '0' : '1'));
  check('R is L with black and white swapped', T.L.every((p, d) => T.R[d] === flip(p)));
  check('G is R read backwards', T.R.every((p, d) => T.G[d] === p.split('').reverse().join('')));
  check('every L digit starts white and ends black', T.L.every((p) => p.length === 7 && p[0] === '0' && p[6] === '1'));
  const bars = C.ean13Modules('8909081007804');
  check('95 modules', bars.length === 95);
  check('start, middle and end guards', bars.startsWith('101') && bars.slice(45, 50) === '01010' && bars.endsWith('101'));
  check('the right half is the R patterns of the last six digits', bars.slice(50, 92) === ['0', '0', '7', '8', '0', '4'].map((d) => T.R[+d]).join(''));
  check('the left half follows the first digit\'s parity (8: LGLGGL)', bars.slice(3, 45) === ['9', '0', '9', '0', '8', '1'].map((d, i) => ('LGLGGL'[i] === 'L' ? T.L : T.G)[+d]).join(''));
  const fs = require('node:fs'); const path = require('node:path');
  const item = fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'pages', 'admin', 'InventoryItem.tsx'), 'utf8');
  check('the barcode box can generate a code', item.includes('newShopBarcode([...taken, ...codes])'));
  check('and print a label for one', item.includes('<BarcodeLabelDialog'));
}

{
  const base = { nameEn: 'Bingo', nameKn: '', aliases: [], racks: {} };
  const ok = C.checkItem({ ...base, units: [{ code: 'pkt', label: 'Packet', labelKn: '', perBase: 1, price: 5, barcodes: [' 8909081 007804 ', '8909081007804', ''] }, { code: 'box', label: 'Box', labelKn: '', perBase: 30, price: 140, barcodes: ['abc-1234'] }] });
  check('barcodes are tidied, deduped and kept on their unit', ok.ok && ok.value.units[0].barcodes.join() === '8909081007804' && ok.value.units[1].barcodes.join() === 'ABC-1234', JSON.stringify(ok));
  const none = C.checkItem({ ...base, units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 1, barcodes: [] }] });
  check('no barcodes, no field', none.ok && !('barcodes' in none.value.units[0]));
  check('a bad barcode is refused', !C.checkItem({ ...base, units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 1, barcodes: ['12'] }] }).ok);
  check('one code on two units is refused', !C.checkItem({ ...base, units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 1, barcodes: ['12345678'] }, { code: 'box', label: 'box', labelKn: '', perBase: 2, price: 2, barcodes: ['12345678'] }] }).ok);
  check('eleven codes on a unit is too many', !C.checkItem({ ...base, units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 1, barcodes: Array.from({ length: 11 }, (_, i) => '1000000' + i) }] }).ok);
  const item = { ...ok.value, id: 'it1', active: true, updatedAt: '' };
  check('an exact code finds the item', C.itemMatches(item, '8909081007804') && C.itemMatches(item, 'abc-1234'));
  check('a part of a code does not', !C.itemMatches(item, '890908100780'));
  check('findBarcode answers the unit', C.findBarcode([item], '8909081007804').unit === 'pkt' && C.findBarcode([item], 'ABC-1234').unit === 'box');
  check('an inactive item keeps no code', C.findBarcode([{ ...item, active: false }], '8909081007804') === undefined);
  let list = [];
  list = C.withUnknownScan(list, '111111', '2026-01-01T00:00:00.000Z');
  list = C.withUnknownScan(list, '222222', '2026-01-02T00:00:00.000Z');
  list = C.withUnknownScan(list, '111111', '2026-01-03T00:00:00.000Z');
  check('an unknown code scanned again is counted and moves to the top', list.length === 2 && list[0].code === '111111' && list[0].count === 2 && list[0].firstAt.startsWith('2026-01-01'));
  let many = [];
  for (let i = 0; i < 210; i++) many = C.withUnknownScan(many, 'C' + (100000 + i), '2026-01-01T00:00:00.000Z');
  check('the newest 200 unknown codes are kept', many.length === 200 && many[0].code === 'C100209');
  const csv = C.itemsToCsv([item], 'loc_shop');
  const back = C.itemsFromCsv(csv, 'loc_shop').items[0];
  check('barcodes survive the items file', back.units[0].barcodes.join() === '8909081007804' && back.units[1].barcodes.join() === 'ABC-1234', csv);
  const noCol = C.itemsFromCsv('name_en,unit_code,price' + String.fromCharCode(10) + 'Tea,pc,10', 'loc_shop').items[0];
  check('a file without the column says nothing about codes', !('barcodes' in noCol.units[0]));
  const f = C.itemToForm(item);
  check('the editor form carries the codes both ways', f.units[0].barcodes.join() === '8909081007804' && C.formToInput(f).units[1].barcodes.join() === 'ABC-1234');
}

// ---------------------------------------------------------------- roles
check('a PIN is 4 to 6 digits', C.checkPin('1234') === null && C.checkPin('123456') === null && C.checkPin('123') && C.checkPin('12a4') && C.checkPin('1234567'));
check('every role has a home screen', C.ROLES.every((r) => typeof C.ROLE_HOME[r] === 'string'));

// ---------------------------------------------------------------- Kannada strings
{
  const { STRINGS } = C;
  const en = Object.keys(STRINGS.en);
  const kn = STRINGS.kn;
  const missing = en.filter((k) => !kn[k] || !kn[k].trim());
  check('every string has Kannada', missing.length === 0, missing.join(', '));
  const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  const mismatched = en.filter((k) => vars(STRINGS.en[k]) !== vars(kn[k]));
  check('Kannada keeps every {placeholder}', mismatched.length === 0, mismatched.join(', '));
}

// ---------------------------------------------------------------- one total across places
{
  const box = { id: 'p', units: parle.units, racks: {}, active: true };
  const lv = [{ itemId: 'p', locationId: 'shop', qty: 100 }, { itemId: 'p', locationId: 'g1', qty: 150 }, { itemId: 'q', locationId: 'g1', qty: 999 }];
  check('the total adds the shop and every godown', C.totalQty(box, lv) === 250);
  check('totals for every item in one pass', C.totalsByItem(lv).get('q') === 999);
  const two = { ...box, lowAt: { qty: 2, unit: 'box' } };
  check('2 box is 288 pieces', C.lowBase(two) === 288);
  check('250 pieces in all is below 2 box', C.isLow(two, 250));
  check('300 is not, however little the shop has', !C.isLow(two, 300));
  check('an item with no level is never low', !C.isLow(box, -5));
  const legacy = { ...box, reorderAt: { shop: 48, g1: 24 } };
  check('an old level per place is read as their sum, in pieces', JSON.stringify(C.lowAtOf(legacy)) === JSON.stringify({ qty: 72, unit: 'pc' }));
  check('and filled in as lowAt when read', C.withLowAt(legacy).lowAt.qty === 72 && C.withLowAt(legacy).reorderAt.g1 === 24);
  check('a saved lowAt wins over the old levels', C.lowAtOf({ ...legacy, lowAt: { qty: 1, unit: 'pack' } }).unit === 'pack');
  const form = C.itemToForm({ ...legacy, nameEn: 'P', nameKn: '', aliases: [], updatedAt: '' });
  check('the editor shows the old levels as one number', form.lowQty === '72' && form.lowUnit === 'pc');
  const back = C.formToInput({ ...form, lowQty: '3', lowUnit: 'pack' });
  check('and sends back one level with its unit', back.lowAt.qty === 3 && back.lowAt.unit === 'pack' && !back.reorderAt);
}

// ---------------------------------------------------------------- a session handed over by billing's Stock tab
{
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJwaWQiOiJwXzEifQ.sig-_x';
  const a = C.tokenFromHash('#token=' + jwt);
  check('#token= gives the token and leaves no hash', a && a.token === jwt && a.rest === '', JSON.stringify(a));
  const b = C.tokenFromHash('#tab=2&token=' + encodeURIComponent(jwt));
  check('other hash parts are kept', b && b.token === jwt && b.rest === '#tab=2', JSON.stringify(b));
  check('no hash, no handover', C.tokenFromHash('') === null && C.tokenFromHash('#') === null);
  check('a hash with no token is left alone', C.tokenFromHash('#step=3') === null);
  check('something that is not a JWT is refused', C.tokenFromHash('#token=<script>') === null && C.tokenFromHash('#token=') === null);
}

// ---------------------------------------------------------------- default unit, slabs in the editor, suppliers per item
{
  const it = { id: 'p', nameEn: 'Parle-G', nameKn: '', units: parle.units, aliases: [], racks: {}, active: true, updatedAt: '' };
  check('an older item defaults to its first unit', C.defaultUnitOf(it).code === parle.units[0].code);
  check('a chosen default is used', C.defaultUnitOf({ ...it, defaultUnit: 'pack' }).code === 'pack');
  check('a default whose unit was removed falls back to the first', C.defaultUnitOf({ ...it, defaultUnit: 'crate' }).code === parle.units[0].code);
  const order = C.unitsDefaultFirst({ ...it, defaultUnit: 'pack' }).map((u) => u.code);
  check('the default comes first, the rest in their order', order[0] === 'pack' && order.length === parle.units.length && order.slice(1).join() === parle.units.filter((u) => u.code !== 'pack').map((u) => u.code).join(), order.join());
  check('a quantity in one unit', C.qtyInUnit(it, 'pack', 48) === '2 pack');
  const ok = C.checkItem({ ...it, defaultUnit: 'PACK', suppliers: ['sup_1', 'sup_1', ' sup_2 '] });
  check('checkItem keeps the default in the unit\'s own spelling, and suppliers once each', ok.ok && ok.value.defaultUnit === 'pack' && ok.value.suppliers.join() === 'sup_1,sup_2', JSON.stringify(ok));
  const gone = C.checkItem({ ...it, defaultUnit: 'crate' });
  check('a default the item lacks is dropped', gone.ok && !('defaultUnit' in gone.value));

  // Slabs and min/max round-trip through the editor.
  const withSlabs = { ...it, defaultUnit: 'pack', suppliers: ['sup_1'], units: [{ ...parle.units[0], min: 4, max: 6 }, { ...parle.units[1], slabs: [{ minQty: 5, rate: 108 }, { minQty: 10, rate: 105 }] }, ...parle.units.slice(2)] };
  const f = C.itemToForm(withSlabs);
  check('the form shows the default unit and suppliers', f.defaultUnit === 'pack' && f.suppliers.join() === 'sup_1');
  check('the form shows slabs and the range as text', f.units[1].slabs[1].minQty === '10' && f.units[1].slabs[1].rate === '105' && f.units[0].min === '4' && f.units[0].max === '6');
  const f2 = { ...f, units: f.units.map((u, i) => (i === 1 ? { ...u, slabs: [...u.slabs, { minQty: '', rate: '' }] } : u)) };
  const r = C.checkItem(C.formToInput(f2));
  check('and back again, an empty slab row ignored', r.ok && JSON.stringify(r.value.units[1].slabs) === JSON.stringify(withSlabs.units[1].slabs) && r.value.units[0].min === 4 && r.value.units[0].max === 6 && r.value.defaultUnit === 'pack' && r.value.suppliers[0] === 'sup_1', JSON.stringify(r));
  const half = { ...f, units: f.units.map((u, i) => (i === 1 ? { ...u, slabs: [{ minQty: '5', rate: '' }] } : u)) };
  const hr = C.checkItem(C.formToInput(half));
  check('a half-filled slab is refused with a reason', !hr.ok && /slab/.test(hr.error), JSON.stringify(hr));
  const p = C.priceFor(C.checkItem(C.formToInput(f)).value, 'pack', 10);
  check('the saved slab prices the quantity', p.rate === 105);
  const back = C.formToInput({ ...f, defaultUnit: 'gone' });
  check('a default unit not on the form is not sent', !('defaultUnit' in back));

  // Suppliers per item: by hand, and from purchase orders.
  const po = (id, sup, status, at, cost, extra) => ({ id, no: 1, supplierId: sup, to: 'shop', lines: [{ itemId: 'p', unit: 'pack', qty: 10, cost }], status, at, times: status === 'received' ? { received: at } : {}, ...extra });
  const pos = [po('a', 'sup_2', 'received', '2026-01-01T00:00:00Z', 100), po('b', 'sup_3', 'received', '2026-03-01T00:00:00Z', 98), po('c', 'sup_2', 'cancelled', '2026-04-01T00:00:00Z', 90), { ...po('d', 'sup_4', 'ordered', '2026-02-01T00:00:00Z', 1), lines: [{ itemId: 'other', unit: 'pc', qty: 1, cost: 1 }] }];
  const rows = C.itemSuppliers({ id: 'p', suppliers: ['sup_1', 'sup_2'] }, pos);
  check('the latest one bought from is the usual supplier', rows[0].supplierId === 'sup_3' && rows[0].lastCost === 98 && !rows[0].manual, JSON.stringify(rows));
  check('a hand-added one with orders keeps both', rows[1].supplierId === 'sup_2' && rows[1].manual && rows[1].lastCost === 100 && rows[1].orders === 1);
  check('a hand-added one never ordered from comes last', rows[2].supplierId === 'sup_1' && rows[2].manual && rows[2].lastAt === undefined && rows.length === 3);
  check('the buy list groups by the usual one', C.usualSuppliers([{ id: 'p' }, { id: 'q', suppliers: ['sup_9'] }, { id: 'none' }], pos).get('p') === 'sup_3' && C.usualSuppliers([{ id: 'q', suppliers: ['sup_9'] }], pos).get('q') === 'sup_9');
  check('a new order line starts in the default unit at the last cost', JSON.stringify(C.poLineDefault({ ...it, defaultUnit: 'pack' }, rows, 'sup_2')) === JSON.stringify({ unit: 'pack', cost: 100 }));

  // The Stock tab summary.
  const now = Date.parse('2026-03-31T00:00:00Z');
  const mv = (kind, qty, at) => ({ id: kind + at, key: kind + at, at, kind, itemId: 'p', qty, ref: '', by: '' });
  const moves = [mv('sale', 60, '2026-03-20T00:00:00Z'), mv('sale', 30, '2026-03-25T00:00:00Z'), mv('cancel', 30, '2026-03-26T00:00:00Z'), mv('sale', 999, '2026-01-01T00:00:00Z')];
  const costed = { ...it, units: [{ ...parle.units[0], cost: 4 }, ...parle.units.slice(1)] };
  const si = C.stockInfo(costed, 120, moves, pos, now);
  check('value at cost', si.valueAtCost === 480, JSON.stringify(si));
  check('last bought: the newest received order', si.lastBought.supplierId === 'sup_3' && si.lastBought.cost === 98 && si.lastBought.unit === 'pack');
  check('last sold', si.lastSold.at === '2026-03-25T00:00:00Z' && si.lastSold.qty === 30);
  check('30 days sold, cancels taken off, old sales left out', si.sold30 === 60);
  check('days left at that rate', si.daysLeft === 60);
  check('nothing sold: no days left figure', C.stockInfo(it, 5, [], [], now).daysLeft === undefined);
}

// ---------------------------------------------------------------- refill trips
{
  const L = (id, kind) => ({ id, name: id, nameKn: '', kind, active: true });
  const locs = [L('shop', 'shop'), L('g1', 'godown'), L('g2', 'godown')];
  const it = (id, reorder) => ({ id, nameEn: id, nameKn: '', units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 1 }], aliases: [], racks: {}, reorderAt: { shop: reorder }, active: true, updatedAt: '' });
  const items = [it('a', 10), it('b', 10), it('c', 10), it('d', 10), it('e', 10)];
  const st = (itemId, locationId, qty) => ({ itemId, locationId, qty });
  const stock = [
    st('a', 'shop', 4), st('a', 'g1', 100), st('a', 'g2', 5),
    st('b', 'shop', 2), st('b', 'g1', 3),
    st('c', 'shop', 50), st('c', 'g1', 100),
    st('d', 'shop', -2),
    st('e', 'shop', 1), st('e', 'g2', 40),
  ];
  const r = C.proposeRefill(items, stock, locs);
  const trip = (g) => r.trips.find((t) => t.from === g);
  check('low items from one godown make one trip', trip('g1') && trip('g1').lines.map((l) => l.itemId).join() === 'a,b', JSON.stringify(r.trips));
  check('the godown with the most is chosen', trip('g1').lines[0].itemId === 'a' && !trip('g2').lines.some((l) => l.itemId === 'a'));
  check('topped up to twice the level', trip('g1').lines[0].qty === 16);
  check('never more than the godown has', trip('g1').lines[1].qty === 3);
  check('what is still short is to buy', r.buy.some((b) => b.itemId === 'b' && b.qty === 15));
  check('an item no godown has is to buy, from below zero', r.buy.some((b) => b.itemId === 'd' && b.qty === 22));
  check('an item that is not low is left alone', !r.trips.some((t) => t.lines.some((l) => l.itemId === 'c')));
  check('the busiest trip comes first', r.trips[0].from === 'g1');
  check('no shop, no trips', C.proposeRefill(items, stock, [L('g1', 'godown')]).trips.length === 0);
  check('a short shelf with plenty in the godowns is not to buy', !r.buy.some((b) => b.itemId === 'a' || b.itemId === 'e'));
  const full = C.proposeRefill([it('f', 10)], [st('f', 'shop', 20), st('f', 'g1', -15)], locs);
  // 2026-12-24: the shop's own case, and the ones its counts showed.
  const jar = { units: [{ code: 'Jar', label: 'Jar', labelKn: '', perBase: 1, price: 170 }], defaultUnit: 'Jar' };
  const box = { units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 10 }, { code: 'Box', label: 'Box', labelKn: '', perBase: 84, price: 800 }], defaultUnit: 'Box' };
  const mk = (id, extra) => ({ id, nameEn: id, nameKn: '', aliases: [], racks: {}, active: true, updatedAt: '', ...extra });
  const shop = locs[0], g1 = locs[1], g2 = locs[2];
  const chikki = mk('chikki', { ...jar, lowAt: { qty: 4, unit: 'Jar' }, lowAtPlace: { shop: { qty: 4, unit: 'Jar' } } });
  const one = C.proposeRefill([chikki], [st('chikki', 'shop', 2), st('chikki', 'g1', 6)], locs).trips;
  check('Chikki 2rs: 2 Jar in the shop below 4, 6 upstairs: bring the 6', one.length === 1 && one[0].from === 'g1' && one[0].to === 'shop' && one[0].lines[0].qty === 6, JSON.stringify(one));
  check('exactly at the level is not short', C.bringNeed(chikki, shop, 4) === 0 && C.bringNeed(chikki, shop, 3) === 5);
  const rin = mk('rin', box);
  check('the shop below zero is short with no level at all, in whole default units', C.bringNeed(rin, shop, -361) === 420, String(C.bringNeed(rin, shop, -361)));
  check('at zero or above, an item with no level is not', C.bringNeed(rin, shop, 0) === 0 && C.bringNeed(rin, shop, 5) === 0);
  check('nor is a godown below zero with no level', C.bringNeed(rin, g1, -5) === 0);
  const capped = C.proposeRefill([rin], [st('rin', 'shop', -361), st('rin', 'g2', 400)], locs).trips;
  check('never more than the godown has, whole units or not', capped[0].lines[0].qty === 400 && capped[0].lines[0].shopQty === -361);
  // A godown with a level of its own is filled from another godown's spare, after the shop.
  const both = mk('both', { ...jar, lowAtPlace: { shop: { qty: 4, unit: 'Jar' }, g2: { qty: 3, unit: 'Jar' }, g1: { qty: 2, unit: 'Jar' } } });
  const t2 = C.proposeRefill([both], [st('both', 'shop', 1), st('both', 'g1', 12), st('both', 'g2', 0)], locs).trips;
  check('the shop is filled first, then the other godown, from what is left above its level', t2.length === 2 && t2[0].to === 'shop' && t2[0].lines[0].qty === 7 && t2[1].from === 'g1' && t2[1].to === 'g2' && t2[1].lines[0].qty === 3, JSON.stringify(t2));
  const fromShop = C.proposeRefill([both], [st('both', 'shop', 50), st('both', 'g1', 5), st('both', 'g2', 5)].slice(0, 1), locs).trips;
  check('goods are never proposed out of the shop', fromShop.length === 0, JSON.stringify(fromShop));
  const askedT = (status, to) => ({ to, status, lines: [{ itemId: 'both', qty: 1 }] });
  check('what is asked for or on the way to a place is not proposed again', C.withoutAsked(t2, [askedT('requested', 'shop')]).map((t) => t.to).join() === 'g2' && C.withoutAsked(t2, [askedT('sent', 'shop'), askedT('sent', 'g2')]).length === 0);
  check('a finished or cancelled transfer hides nothing', C.withoutAsked(t2, [askedT('received', 'shop'), askedT('cancelled', 'g2')]).length === 2);
  check('the level for all places stands in for the shop only', C.shelfLevel(mk('x', { ...jar, lowAt: { qty: 4, unit: 'Jar' } }), shop) === 4 && C.shelfLevel(mk('x', { ...jar, lowAt: { qty: 4, unit: 'Jar' } }), g1) === undefined);
  void g2;
  check('a full shelf whose total is low is still to buy', full.trips.length === 0 && full.buy[0] && full.buy[0].itemId === 'f' && full.buy[0].qty === 15, JSON.stringify(full));
}

// ---------------------------------------------------------------- handwriting drawn on screen
{
  const ink = { w: 100, h: 40, strokes: [[10, 10, 20, 30, 40, 20], [50, 5], []] };
  const d = C.inkPath(ink);
  check('a stroke becomes a path', d.startsWith('M10 10L20 30L40 20'), d);
  check('a single tap is still a visible dot', d.includes('M50 5l0.01 0'));
  const b = C.inkBounds(ink);
  check('the writing\'s box is found', b.minX === 10 && b.maxX === 50 && b.minY === 5 && b.maxY === 30, JSON.stringify(b));
  check('empty ink is not writing', !C.hasInk({ w: 1, h: 1, strokes: [[]] }) && C.hasInk(ink));
}

// ---------------------------------------------------------------- suggested buy qty (new order form)
{
  const it = { units: [{ code: 'pc', perBase: 1 }, { code: 'box', perBase: 60 }, { code: 'pack', perBase: 12 }], lowAt: { qty: 2, unit: 'box' } };
  const s = C.suggestBuyQty(it, 30);
  check('suggest: up to twice the level, biggest unit, rounded up', s && s.unit === 'box' && s.qty === 4, JSON.stringify(s));
  const d = C.suggestBuyQty({ ...it, defaultUnit: 'pack' }, 100);
  check('suggest: in the default unit when chosen', d && d.unit === 'pack' && d.qty === 12, JSON.stringify(d));
  check('suggest: at least one', C.suggestBuyQty({ units: [{ code: 'box', perBase: 60 }], lowAt: { qty: 1, unit: 'box' } }, 59.9).qty === 2 && C.suggestBuyQty({ units: [{ code: 'pc', perBase: 1 }, { code: 'box', perBase: 1000 }], lowAt: { qty: 1, unit: 'pc' } }, 0).qty === 1);
  check('suggest: none when not low', C.suggestBuyQty(it, 120) === undefined);
  check('suggest: none without a level', C.suggestBuyQty({ units: it.units }, 0) === undefined);
}

// ---------------------------------------------------------------- posting and reconcile (server code, file store)
// ---------------------------------------------------------------- round off
{
  const r = (t, step) => JSON.stringify(C.roundOff(t, step));
  check('no rounding leaves the total alone', r(102.4, 0) === '{"rounded":102.4,"diff":0}', r(102.4, 0));
  check('to the rupee: 102.40 is 102, off by -0.40', r(102.4, 1) === '{"rounded":102,"diff":-0.4}', r(102.4, 1));
  check('to the rupee: 102.50 goes up to 103', r(102.5, 1) === '{"rounded":103,"diff":0.5}', r(102.5, 1));
  check('to ₹5: 102.50 is 105', r(102.5, 5) === '{"rounded":105,"diff":2.5}', r(102.5, 5));
  check('to ₹5: 1266 is 1265', r(1266, 5) === '{"rounded":1265,"diff":-1}', r(1266, 5));
  check('to ₹10: 1265 goes up to 1270', r(1265, 10) === '{"rounded":1270,"diff":5}', r(1265, 10));
  check('a round total has no round-off', r(110, 10) === '{"rounded":110,"diff":0}', r(110, 10));
  check('no floating dust: 0.1 + 0.2 to the rupee', r(0.1 + 0.2, 1) === '{"rounded":0,"diff":-0.3}', r(0.1 + 0.2, 1));
}

// ---------------------------------------------------------------- the worker's walk
{
  const lines = [
    { i: 0, place: 'Main godown', placeOrder: 1, rack: 'Bay A' },
    { i: 1, place: 'Shop', placeOrder: 0, rack: 'Rack 10' },
    { i: 2, rack: '' },
    { i: 3, place: 'Shop', placeOrder: 0, rack: 'Rack 2' },
    { i: 4, place: 'Shop', placeOrder: 0, rack: 'rack 2' },
    { i: 5, place: 'Shop', placeOrder: 0, rack: 'Counter' },
    { i: 6, place: 'Annex', placeOrder: 2, rack: 'Bay A' },
  ];
  const g = C.groupPick(lines);
  const order = g.map((x) => (x.other ? 'other' : x.place + ':' + x.rack)).join(' > ');
  check('shop racks first, in natural order, then godowns in order, then other', order === 'Shop:Counter > Shop:Rack 2 > Shop:Rack 10 > Main godown:Bay A > Annex:Bay A > other', order);
  check('"Rack 2" and "rack 2" are one rack', g[1].lines.map((l) => l.i).join() === '3,4');
  check('a line with no rack anywhere is in the last group', g[g.length - 1].other && g[g.length - 1].lines[0].i === 2);
  check('every line is in exactly one group', g.reduce((a, x) => a + x.lines.length, 0) === lines.length);
}

// ---------------------------------------------------------------- Excel files
{
  const enc = new TextEncoder();
  check('CRC32 of "123456789" is cbf43926', C.crc32(enc.encode('123456789')).toString(16) === 'cbf43926', C.crc32(enc.encode('123456789')).toString(16));
  check('CRC32 of nothing is 0', C.crc32(new Uint8Array(0)) === 0);
  const sheets = [
    { name: 'Shop', header: ['name', 'qty'], rows: [['Parle-G', 60], ['ಸಕ್ಕರೆ <&> "x"', -2.5], ['=HYPERLINK("x")', null]] },
    { name: 'Main/godown?', header: ['name'], rows: [['Bay A']] },
  ];
  const z = Buffer.from(C.toXlsx(sheets));
  // Read the ZIP back the way Excel does: from the end of central directory.
  const eocd = z.length - 22;
  check('the file ends with an end-of-central-directory record', z.readUInt32LE(eocd) === 0x06054b50);
  const count = z.readUInt16LE(eocd + 10);
  const cenSize = z.readUInt32LE(eocd + 12);
  const cenAt = z.readUInt32LE(eocd + 16);
  check('it lists 6 files (4 parts and 2 sheets)', count === 6, count);
  check('the central directory sits right before the end record', cenAt + cenSize === eocd);
  const files = {};
  let at = cenAt;
  let localHeaders = 0;
  for (let n = 0; n < count; n++) {
    check('central header ' + n + ' has its signature', z.readUInt32LE(at) === 0x02014b50);
    const crc = z.readUInt32LE(at + 16);
    const size = z.readUInt32LE(at + 24);
    const nameLen = z.readUInt16LE(at + 28);
    const extraLen = z.readUInt16LE(at + 30);
    const commentLen = z.readUInt16LE(at + 32);
    const off = z.readUInt32LE(at + 42);
    const name = z.toString('utf8', at + 46, at + 46 + nameLen);
    if (z.readUInt32LE(off) === 0x04034b50) localHeaders++;
    const dataAt = off + 30 + z.readUInt16LE(off + 26) + z.readUInt16LE(off + 28);
    const data = z.subarray(dataAt, dataAt + size);
    check(name + ' is stored, not compressed', z.readUInt16LE(off + 8) === 0);
    check(name + ' has the right CRC', C.crc32(data) === crc);
    files[name] = data.toString('utf8');
    at += 46 + nameLen + extraLen + commentLen;
  }
  check('every entry has its local header', localHeaders === count, localHeaders);
  const want = ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'];
  check('with the parts Excel needs', want.every((w) => w in files), Object.keys(files).join());
  const s1 = files['xl/worksheets/sheet1.xml'] || '';
  check('text is an inline string', s1.includes('<c r="A2" t="inlineStr"><is><t xml:space="preserve">Parle-G</t></is></c>'));
  check('numbers are numbers', s1.includes('<c r="B2"><v>60</v></c>') && s1.includes('<c r="B3"><v>-2.5</v></c>'));
  check('Kannada and XML characters survive, escaped', s1.includes('ಸಕ್ಕರೆ &lt;&amp;&gt; &quot;x&quot;'));
  check('a formula is kept as text', s1.includes(">'=HYPERLINK(&quot;x&quot;)</t>"));
  check('an empty cell is left out', !s1.includes('r="B4"'));
  check('a sheet name Excel would refuse is cleaned', (files['xl/workbook.xml'] || '').includes('name="Main godown"'));
}

/** listDocs with a filter, order, limit and fields; the Mongo translation; the items cache. */
async function queries(out) {
  const { matchesFilter, shapeDocs, asQuery } = require(path.join(out, 'store', 'types.js'));
  const { mongoFilter, DOC_INDEXES } = require(path.join(out, 'store', 'mongo.js'));
  const { withCache, dataVersion } = require(path.join(out, 'store', 'index.js'));
  const { stockValueOf } = require(path.join(out, 'routes', 'roles.js'));
  const bill = { id: '1', no: 1, at: '2026-10-03T05:00:00Z', balance: 20, lines: [{ state: 'matched' }, { state: 'to-confirm', ink: { s: 1 } }] };
  const cancelled = { ...bill, id: '2', no: 2, cancelled: true };
  check('equality still works', matchesFilter(bill, { no: 1 }) && !matchesFilter(bill, { no: 2 }));
  check('one of a list still works', matchesFilter(bill, { no: [1, 3] }) && !matchesFilter(bill, { no: [2] }));
  check('a range on time', matchesFilter(bill, { at: { gte: '2026-10-03T00:00:00Z' } }) && !matchesFilter(bill, { at: { gte: '2026-10-04T00:00:00Z' } }));
  check('not-equal matches a missing field', matchesFilter(bill, { cancelled: { ne: true } }) && !matchesFilter(cancelled, { cancelled: { ne: true } }));
  check('a dotted path looks into the lines', matchesFilter(bill, { 'lines.state': 'to-confirm' }) && !matchesFilter(bill, { 'lines.state': 'none' }));
  check('exists into the lines', matchesFilter(bill, { 'lines.ink': { exists: true } }) && !matchesFilter({ ...bill, lines: [{}] }, { 'lines.ink': { exists: true } }));
  check('greater than', matchesFilter(bill, { balance: { gt: 0 } }) && !matchesFilter({ ...bill, balance: 0 }, { balance: { gt: 0 } }));
  const docs = [{ id: 'a', no: 2, at: 'b' }, { id: 'b', no: 3, at: 'a' }, { id: 'c', no: 1, at: 'c' }];
  check('sorted newest number first, limited', shapeDocs(docs, { sort: { no: -1 }, limit: 2 }).map((d) => d.id).join() === 'b,a');
  check('only the fields asked for, and the id', JSON.stringify(shapeDocs(docs, { fields: ['no'] })[0]) === '{"id":"a","no":2}');
  check('a bare filter is still a filter', asQuery({ status: 'sent' }).filter.status === 'sent' && asQuery({ limit: 3 }).limit === 3);
  check('to Mongo: ranges, not-equal, lists, exists', JSON.stringify(mongoFilter({ at: { gte: 'x' }, cancelled: { ne: true }, no: [1], 'lines.ink': { exists: true } })) === JSON.stringify({ at: { $gte: 'x' }, cancelled: { $ne: true }, no: { $in: [1] }, 'lines.ink': { $exists: true, $ne: null } }));
  check('bills are indexed by time, number, cancelled, waiting lines (and dismissed), money due and handwriting', JSON.stringify(DOC_INDEXES.bills) === JSON.stringify([{ at: -1 }, { no: -1 }, { cancelled: 1, at: -1 }, { 'lines.state': 1 }, { 'lines.state': 1, dismissed: 1 }, { 'lines.state': 1, dismissed: 1, no: 1 }, { balance: 1 }, { hasInk: 1 }]));
  {
    const bill = [{ id: 'b', no: 1, lines: [{ i: 0, ink: { w: 1 }, inked: true, state: 'x' }, { i: 1, name: 'Sugar' }] }];
    const lite = shapeDocs(bill, { omit: ['lines.ink'] })[0];
    check('omit: the ink is left out of every line, the rest kept', !lite.lines[0].ink && lite.lines[0].inked === true && lite.lines[1].name === 'Sugar' && lite.no === 1, JSON.stringify(lite));
    check('omit: the stored bill is not touched', bill[0].lines[0].ink.w === 1);
    check('omit: a full query', asQuery({ omit: ['lines.ink'] }).omit[0] === 'lines.ink');
  }
  check('transfers and orders by status and time', DOC_INDEXES.transfers.some((i) => i.status === 1 && i.at === -1) && DOC_INDEXES.pos.some((i) => i.status === 1 && i.at === -1));
  check('stock value counts only what is held, at base cost', stockValueOf([{ id: 'x', units: [{ cost: 2 }] }, { id: 'y', units: [{}] }], [{ itemId: 'x', qty: 3 }, { itemId: 'x', qty: -5 }, { itemId: 'x', qty: 4 }, { itemId: 'y', qty: 9 }]) === 14);

  let reads = 0;
  let saved = { id: 'i1', nameEn: 'Sugar', units: [] };
  const inner = { kind: 'file', listItems: async () => (reads++, [JSON.parse(JSON.stringify(saved))]), listLocations: async () => [], saveItem: async (it) => void (saved = it), putDoc: async () => undefined };
  const cached = withCache(inner);
  const v0 = dataVersion();
  const a = await cached.listItems();
  a[0].nameEn = 'changed in hand';
  const b = await cached.listItems();
  check('items are read once and then kept', reads === 1);
  check('each reader gets its own copy', b[0].nameEn === 'Sugar');
  check('getItem comes from the kept list', (await cached.getItem('i1')).nameEn === 'Sugar' && reads === 1);
  await cached.saveItem({ ...saved, nameEn: 'Jaggery' });
  check('an item save drops the list', (await cached.listItems())[0].nameEn === 'Jaggery' && reads === 2);
  await cached.putDoc('bills', { id: '1' });
  check('every write moves the version on', dataVersion() > v0);
}

/** The shop's records kept in memory (2026-12-23): the database is slowed past 10 GB a week. */
async function heldStore(out) {
  const { createFileRepo } = require(path.join(out, 'store', 'file.js'));
  const { holdInMemory } = require(path.join(out, 'store', 'held.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-held-'));
  try {
    const file = await createFileRepo(dir);
    const asked = {};
    let broken = null;
    // The database, counting what is read from it, and failing when told to.
    const db = Object.fromEntries(
      Object.entries(file).map(([k, v]) => [
        k,
        typeof v !== 'function' ? v : async (...a) => {
          asked[k] = (asked[k] ?? 0) + 1;
          if (broken === k) throw new Error('database gone');
          return v(...a);
        },
      ]),
    );
    const fresh = () => { for (const k of Object.keys(asked)) delete asked[k]; };
    const ink = { w: 300, h: 60, strokes: [[1, 2, 3, 4]] };
    const bill = (no, extra) => ({ id: String(no), no, at: '2026-12-2' + no + 'T10:00:00Z', hasInk: true, lines: [{ i: 0, ink, moreInk: [ink], inked: true, state: 'to-confirm' }, { i: 1, name: 'Sugar', state: 'typed' }], ...extra });
    const item = (id, nameEn) => ({ id, nameEn, nameKn: '', active: true, racks: {}, units: [{ code: 'pc', label: 'Piece', labelKn: '', perBase: 1, price: 5 }] });
    await file.putDocs('bills', [bill(1), bill(2), bill(3, { hasInk: false, lines: [{ i: 0, name: 'Rice', state: 'typed' }] })]);
    await file.putDoc('transfers', { id: 't1', no: 1, status: 'sent' });
    await file.saveItem(item('i1', 'Sugar'));
    await file.setStock('i1', 'shop', 10);

    const held = holdInMemory(db);
    check('held: before it is filled, reads go to the database', (await held.listDocs('bills')).length === 3 && asked.listDocs === 1 && !held.held().length);
    await held.fill();
    check('held: every record but the photos is in memory', held.held().includes('bills') && held.held().includes('items') && held.held().includes('stock') && held.held().includes('stockmoves') && !held.held().includes('deliveryPhotos'), held.held().join());
    fresh();
    const list = await held.listDocs('bills', { sort: { no: -1 }, limit: 2, omit: ['lines.ink', 'lines.moreInk'] });
    check('held: the bills list asks the database nothing', list.map((b) => b.no).join() === '3,2' && !list[1].lines[0].ink && list[1].lines[0].inked === true && !asked.listDocs, JSON.stringify(asked));
    check('held: nor do items, stock, moves and transfers', (await held.listItems())[0].nameEn === 'Sugar' && (await held.listStock())[0].qty === 10 && (await held.listMoves({})).length === 0 && (await held.listDocs('transfers', { status: ['sent'] })).length === 1 && Object.keys(asked).length === 0, JSON.stringify(asked));
    list[0].no = 99;
    check('held: what comes out is a copy', (await held.listDocs('bills', { filter: { no: 3 }, fields: ['no'] })).length === 1);

    // Handwriting is fetched only when somebody looks at it, and then kept.
    const inked = await held.getDoc('bills', '1');
    check('held: a whole bill has its writing, both lines of it', JSON.stringify(inked.lines[0].ink) === JSON.stringify(ink) && inked.lines[0].moreInk.length === 1 && asked.getDoc === 1);
    await held.getDoc('bills', '1');
    check('held: and is read once', asked.getDoc === 1);
    check('held: a bill with no writing is whole already', (await held.getDoc('bills', '3')).lines[0].name === 'Rice' && asked.getDoc === 1);
    const both = await held.listDocs('bills', { filter: { no: [1, 2] }, fields: ['no', 'lines'] });
    check('held: a list wanting the writing reads only the bills missing it', both.length === 2 && both.every((b) => b.lines[0].ink) && asked.listDocs === 1, JSON.stringify(asked));
    check('held: a bill that is not there is null, without asking', (await held.getDoc('bills', '77')) === null && asked.getDoc === 1);

    // Writes: the database first, then the copy.
    fresh();
    const b2 = await held.getDoc('bills', '2');
    b2.lines[0].state = 'confirmed';
    await held.putDoc('bills', b2);
    b2.lines[0].state = 'changed in hand';
    check('held: a write is in the database and in memory', (await file.getDoc('bills', '2')).lines[0].state === 'confirmed' && (await held.listDocs('bills', { filter: { no: 2 }, omit: ['lines.ink', 'lines.moreInk'] }))[0].lines[0].state === 'confirmed' && !asked.listDocs);
    check('held: with its writing kept', !!(await file.getDoc('bills', '2')).lines[0].ink && !!(await held.getDoc('bills', '2')).lines[0].ink);
    await Promise.all(Array.from({ length: 20 }, () => held.incStock('i1', 'shop', -0.5)));
    check('held: many counts at once add up, here and there', (await held.listStock(['i1']))[0].qty === 0 && (await file.listStock(['i1']))[0].qty === 0);
    const mv = (key) => ({ id: key, key, at: '2026-12-23T10:00:00Z', kind: 'sale', itemId: 'i1', qty: 1, from: 'shop', ref: '', by: 'p' });
    check('held: the same move twice counts once', (await held.insertMove(mv('a'))) === true && (await held.insertMove(mv('a'))) === false && (await held.listMoves({ itemId: 'i1' })).length === 1);
    await held.saveItem(item('i2', 'Rice'));
    await held.saveItem(item('i1', 'Jaggery'));
    fresh();
    check('held: a saved item shows at once, in its old place', (await held.listItems()).map((i) => i.nameEn).join() === 'Jaggery,Rice' && (await held.getItem('i1')).nameEn === 'Jaggery' && !asked.listItems);
    await held.deleteDoc('transfers', 't1');
    check('held: a deleted record is gone', (await held.listDocs('transfers')).length === 0 && (await file.listDocs('transfers')).length === 0);

    // A write that fails may still have reached the database: read it again rather than guess.
    broken = 'putDoc';
    const b1 = await held.getDoc('bills', '1');
    const err = await held.putDoc('bills', { ...b1, customer: { name: 'Never saved' } }).then(() => null, (e) => e);
    broken = null;
    check('held: a failed write is told to whoever asked for it', err && err.message === 'database gone');
    check('held: and the list is not left wrong', !(await held.listDocs('bills', { filter: { no: 1 } }))[0].customer);
    await held.fill();
    check('held: it is in memory again after', held.held().includes('bills'));

    // A read that overlaps a write is made again, so nothing written meanwhile is lost.
    const slow = holdInMemory({ ...file, listDocs: async (c, f) => { const r = await file.listDocs(c, f); await new Promise((ok) => setTimeout(ok, 15)); return r; } });
    const filling = slow.fill();
    await new Promise((ok) => setTimeout(ok, 5));
    for (let i = 0; i < 12; i++) await slow.putDoc('transfers', { id: 'w' + i, no: i, status: 'sent' });
    await filling;
    await slow.fill();
    check('held: records written while it was being read are there', (await slow.listDocs('transfers')).length === 12, String((await slow.listDocs('transfers')).length));

    // A restore replaces everything underneath.
    const dump = await held.dumpAll();
    dump.bills = [bill(9)];
    await held.restoreAll(dump);
    check('held: after a restore the old records are gone', (await held.listDocs('bills')).map((b) => b.no).join() === '9' && (await held.getDoc('bills', '1')) === null);
    await held.fill();
    check('held: and the new ones are in memory', (await held.listDocs('bills')).map((b) => b.no).join() === '9' && held.held().includes('bills'));
    await held.eraseAll();
    check('held: erasing leaves nothing', (await held.listDocs('bills')).length === 0 && (await held.listItems()).length === 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Which bills the worker sees: the open ones, and one saved while it was being fetched. */
function drafts(out) {
  const D = require(path.join(out, 'billing', 'drafts.js'));
  const now = Date.now();
  const lines = [{ key: 'a', nameEn: 'Sugar', nameKn: '', qty: 1, rate: 46 }, { key: 'b', nameEn: 'Rice', nameKn: '', qty: 1, rate: 60 }];
  const bill = (no, a, b) => ({ no, lines: [{ fetched: a }, { fetched: b }] });
  D.putDraft({ draftId: 'w1', customerName: '', lines }, now);
  D.takeDraft('w1', 501, now);
  check('worker: a bill nobody was fetching goes when it is saved', !D.stillWalked([bill(501, false, false)], now).length && !D.walkedNos().includes(501));
  D.putDraft({ draftId: 'w2', customerName: '', lines }, now);
  D.tickDraft('w2', 0, true, now);
  D.putDraft({ draftId: 'w2', customerName: '', lines }, now + 1000);
  D.takeDraft('w2', 502, now + 2000);
  check('worker: one half fetched stays when it is saved', D.stillWalked([bill(501, false, false), bill(502, true, false)], now + 3000).map((b) => b.no).join() === '502');
  check('worker: finished, it shows done for a minute', D.stillWalked([bill(502, true, true)], now + 4000).length === 1 && D.stillWalked([bill(502, true, true)], now + 4000 + D.WALK_DONE_MS + 1).length === 0);
  D.putDraft({ draftId: 'w3', customerName: '', lines }, now);
  D.tickDraft('w3', 0, true, now);
  D.takeDraft('w3', 503, now);
  check('worker: never finished, it goes after half an hour', D.stillWalked([bill(503, true, false)], now + D.WALK_MS + 1).length === 0 && !D.walkedNos().includes(503));
  D.putDraft({ draftId: 'w4', customerName: '', lines }, now);
  D.tickDraft('w4', null, true, now);
  D.takeDraft('w4', 504, now);
  check('worker: a bill already fetched whole goes when it is saved', !D.walkedNos().includes(504));
}

async function ledger() {
  const out = path.join(__dirname, '..', '.test-build-unit');
  execSync('npx tsc -p server/tsconfig.json --outDir ' + JSON.stringify(out), { cwd: path.join(__dirname, '..'), stdio: 'inherit' });
  const { createFileRepo } = require(path.join(out, 'store', 'file.js'));
  const { post, reconcile } = require(path.join(out, 'posting.js'));
  const { pollDelay, POLL_BUSY_MS, POLL_IDLE_MS } = require(path.join(out, 'billing', 'sync.js'));
  {
    const now = Date.parse('2026-10-03T10:00:00Z');
    const ago = (min) => new Date(now - min * 60_000).toISOString();
    check('billing is read every 3 s while a bill is open', pollDelay([{ at: ago(2) }], 0, now) === POLL_BUSY_MS && POLL_BUSY_MS === 3000);
    check('and every 15 s when the shop is quiet', pollDelay([{ at: ago(30) }], 0, now) === POLL_IDLE_MS && POLL_IDLE_MS === 15000);
    check('a cancelled bill does not keep it busy', pollDelay([{ at: ago(2), cancelled: true }], 0, now) === POLL_IDLE_MS);
    check('a read that brought something new keeps it busy', pollDelay([], now - 60_000, now) === POLL_BUSY_MS);
    check('no bills at all is quiet', pollDelay([], 0, now) === POLL_IDLE_MS);
  }
  await queries(out);
  await heldStore(out);
  drafts(out);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-unit-'));
  try {
    const repo = await createFileRepo(dir);
    const mv = (key, kind, qty, extra) => ({ id: key, key, at: new Date().toISOString(), kind, itemId: 'it_1', qty, ref: '', by: 'p', ...extra });
    await post(repo, [mv('open:1', 'open', 100, { to: 'shop' })]);
    const again = await post(repo, [mv('open:1', 'open', 100, { to: 'shop' })]);
    check('the same key posted twice moves stock once', again.length === 0);
    await post(repo, [mv('x:1', 'transfer_out', 30, { from: 'shop', to: 'godown' })]);
    await post(repo, [mv('s:1', 'sale', 90, { from: 'shop' })]);
    const levels = await repo.listStock();
    const q = (loc) => levels.find((l) => l.locationId === loc)?.qty;
    check('a transfer takes from one place and gives to another', q('godown') === 30);
    check('stock may go below zero', q('shop') === -20, String(q('shop')));
    await post(repo, [mv('z:1', 'sale', 0, { from: 'shop' })]);
    check('a move of nothing is not recorded', (await repo.listMoves({})).length === 3);

    await repo.setStock('it_1', 'shop', 999);
    await repo.setStock('it_1', 'nowhere', 5);
    const r = await reconcile(repo);
    check('reconcile finds a tampered number and a stray one', r.fixed.length === 2, JSON.stringify(r.fixed));
    const after = await repo.listStock();
    check('and puts them back to the ledger', after.find((l) => l.locationId === 'shop').qty === -20 && after.find((l) => l.locationId === 'nowhere').qty === 0);
    check('a second reconcile has nothing to fix', (await reconcile(repo)).fixed.length === 0);

    const repo2 = await createFileRepo(dir);
    check('the file store keeps it all across a restart', (await repo2.listMoves({})).length === 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- running out at one place
{
  const units = [
    { code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 1 },
    { code: 'box', label: 'Box', labelKn: '', perBase: 12, price: 10 },
  ];
  const legacy = { units, reorderAt: { shop: 24, g1: 6 } };
  const m = C.lowAtPlaceOf(legacy);
  check('old per-place levels read as per-place levels in pieces', m.shop.qty === 24 && m.shop.unit === 'pc' && m.g1.qty === 6, JSON.stringify(m));
  check('and nothing is rewritten on the item', !('lowAtPlace' in legacy) && legacy.reorderAt.shop === 24);
  check('the total from old levels is unchanged', C.lowAtOf(legacy).qty === 30);
  check('an item saved under the new rule does not read old levels', Object.keys(C.lowAtPlaceOf({ ...legacy, lowAt: null })).length === 0);
  const set = { units, lowAt: { qty: 10, unit: 'box' }, lowAtPlace: { shop: { qty: 2, unit: 'box' }, g1: { qty: 1, unit: 'crate' } }, reorderAt: { shop: 99 } };
  check('a saved per-place level wins and keeps its unit', C.lowAtPlaceOf(set).shop.unit === 'box' && C.placeLowBase(set, 'shop') === 24);
  check('a per-place level in a unit the item lost is ignored', !C.lowAtPlaceOf(set).g1);
  check('below a place level is low there', C.isLowAt(set, 'shop', 23) && !C.isLowAt(set, 'shop', 24) && !C.isLowAt(set, 'g2', 0));

  const base = { nameEn: 'Tea', nameKn: '', units, aliases: [], racks: {} };
  const ok = C.checkItem({ ...base, lowAtPlace: { shop: { qty: '2', unit: 'BOX' }, g1: { qty: '', unit: 'pc' } } });
  check('checkItem keeps a place level spelt as the item spells it, blanks dropped', ok.ok && ok.value.lowAtPlace.shop.unit === 'box' && ok.value.lowAtPlace.shop.qty === 2 && !('g1' in ok.value.lowAtPlace), ok.ok ? JSON.stringify(ok.value.lowAtPlace) : ok.error);
  check('no place levels, no lowAtPlace', C.checkItem(base).ok && !('lowAtPlace' in C.checkItem(base).value));
  check('a negative place level is refused', !C.checkItem({ ...base, lowAtPlace: { shop: { qty: -1, unit: 'pc' } } }).ok);
  check('a place level in a unit the item does not have is refused', !C.checkItem({ ...base, lowAtPlace: { shop: { qty: 1, unit: 'crate' } } }).ok);

  const item = { id: 't', ...base, lowAt: { qty: 1, unit: 'box' }, lowAtPlace: { shop: { qty: 2, unit: 'box' } }, active: true, updatedAt: '' };
  const form = C.itemToForm(item);
  check('the form holds the place level', form.lowPlace.shop.qty === '2' && form.lowPlace.shop.unit === 'box');
  const back = C.formToInput({ ...form, lowPlace: { ...form.lowPlace, g1: { qty: ' ', unit: 'pc' } } });
  check('and sends it back, empty places left out', back.lowAtPlace.shop.qty === 2 && !('g1' in back.lowAtPlace));
  check('an empty form sends no place levels', !('lowAtPlace' in C.formToInput(C.blankItemForm())));

  // Refill: the shop's own level decides the shelf, brought up to twice it; the total still decides buying.
  const L = (id, kind) => ({ id, name: id, nameKn: '', kind, active: true });
  const locs = [L('shop', 'shop'), L('g1', 'godown')];
  const st = (itemId, locationId, qty) => ({ itemId, locationId, qty });
  const mk = (id, extra) => ({ id, nameEn: id, nameKn: '', units, aliases: [], racks: {}, active: true, updatedAt: '', ...extra });
  const r = C.proposeRefill(
    [mk('p', { lowAt: { qty: 100, unit: 'pc' }, lowAtPlace: { shop: { qty: 1, unit: 'box' } } }), mk('q', { lowAt: { qty: 10, unit: 'pc' } }), mk('s', { lowAtPlace: { shop: { qty: 5, unit: 'pc' } } })],
    [st('p', 'shop', 4), st('p', 'g1', 500), st('q', 'shop', 4), st('q', 'g1', 50), st('s', 'shop', 1), st('s', 'g1', 50)],
    locs,
  );
  const line = (id) => r.trips[0] && r.trips[0].lines.find((l) => l.itemId === id);
  check('the shop level decides the shelf, brought up to twice it', line('p') && line('p').qty === 20 && line('p').level === 12, JSON.stringify(r.trips));
  check('without a shop level the total level is used, as before', line('q') && line('q').qty === 16 && line('q').level === 10);
  check('a shop level alone still fills the shelf, and nothing is bought', line('s') && line('s').qty === 9 && !r.buy.some((b) => b.itemId === 's'));
  check('the buy list still reads the total level', !r.buy.some((b) => b.itemId === 'p'));

  // The items file: a low_<place> column per place, and old files without it.
  const places = [{ id: 'loc_shop', name: 'Shop' }, { id: 'g9', name: 'Main Godown' }];
  check('a place column is named from the place', C.placeLowColumn('Main Godown') === 'low_main_godown');
  const csv = C.itemsToCsv([{ ...item, lowAtPlace: { loc_shop: { qty: 2, unit: 'box' } } }], 'loc_shop', places);
  check('the file carries low_shop', csv.split(String.fromCharCode(10))[0].includes('low_shop,low_main_godown'), csv.split(String.fromCharCode(10))[0]);
  const read = C.itemsFromCsv(csv, 'loc_shop', places);
  const ci = C.checkItem(read.items[0]);
  check('low_shop reads back', read.errors.length === 0 && ci.ok && ci.value.lowAtPlace.loc_shop.qty === 2 && ci.value.lowAtPlace.loc_shop.unit === 'box' && !ci.value.lowAtPlace.g9, JSON.stringify(read.items[0].lowAtPlace));
  const old = C.itemsFromCsv('name_en,unit_code,price,low_at' + String.fromCharCode(10) + 'Tea,pc,10,7', 'loc_shop', places).items[0];
  check('an old file without place columns reads as before', !('lowAtPlace' in old) && C.checkItem(old).ok);
  check('with no places given the file is as it was', !C.itemsToCsv([item], 'loc_shop').includes('low_shop'));
}

// ---------------------------------------------------------------- selling unit vs counting unit
{
  const units = [
    { code: 'kg', label: 'Kg', labelKn: '', perBase: 1, price: 50 },
    { code: 'bag', label: 'Bag', labelKn: '', perBase: 25, price: 1200 },
  ];
  check('no selling unit: the default unit sells', C.sellUnitOf({ units, defaultUnit: 'bag' }).code === 'bag');
  check('a selling unit wins over the default', C.sellUnitOf({ units, defaultUnit: 'bag', sellUnit: 'KG' }).code === 'kg');
  check('a selling unit the item lost falls back', C.sellUnitOf({ units, defaultUnit: 'bag', sellUnit: 'crate' }).code === 'bag');
  check('units sell-first', C.unitsSellFirst({ units, defaultUnit: 'bag', sellUnit: 'kg' }).map((u) => u.code).join() === 'kg,bag');
  const base = { nameEn: 'Rice', nameKn: '', units, aliases: [], racks: {} };
  const r = C.checkItem({ ...base, defaultUnit: 'bag', sellUnit: ' KG ' });
  check('checkItem keeps the selling unit, spelt as the item spells it', r.ok && r.value.sellUnit === 'kg' && r.value.defaultUnit === 'bag');
  check('a selling unit the item does not have is dropped', C.checkItem({ ...base, sellUnit: 'crate' }).ok && !('sellUnit' in C.checkItem({ ...base, sellUnit: 'crate' }).value));
  const f = C.itemToForm({ id: 'r', ...base, defaultUnit: 'bag', sellUnit: 'kg', active: true, updatedAt: '' });
  check('the form holds both units', f.defaultUnit === 'bag' && f.sellUnit === 'kg' && C.formToInput(f).sellUnit === 'kg');
  check('an item with no selling unit leaves it empty in the form', C.itemToForm({ id: 'r', ...base, active: true, updatedAt: '' }).sellUnit === '' && !('sellUnit' in C.formToInput(C.blankItemForm())));
}

// ---------------------------------------------------------------- rack suggestions
{
  const its = [
    { racks: { shop: 'Rack 10', g1: 'Back' } },
    { racks: { shop: 'Rack 2' } },
    { racks: { shop: ' rack 2 ' } },
    { racks: { shop: '  ', g1: 'Front' } },
    { racks: {} },
    {},
  ];
  const r = C.rackNames(its, 'shop');
  check('rack suggestions: each once, in natural order', JSON.stringify(r) === JSON.stringify(['Rack 2', 'Rack 10']), JSON.stringify(r));
  check('rack suggestions are per place', JSON.stringify(C.rackNames(its, 'g1')) === JSON.stringify(['Back', 'Front']));
  check('rack suggestions: a place with none has none', C.rackNames(its, 'g9').length === 0);
}

// ---------------------------------------------------------------- other names as chips (item form)
{
  const chips = C.aliasChips('parle pack, pack\n\n  marie  \nbiscuit ,');
  check('aliasChips reads lines', JSON.stringify(chips) === JSON.stringify([{ text: 'parle pack', unit: 'pack' }, { text: 'marie', unit: '' }, { text: 'biscuit', unit: '' }]), JSON.stringify(chips));
  check('aliasesFromChips writes lines', C.aliasesFromChips(chips) === 'parle pack, pack\nmarie\nbiscuit');
  check('round trip', C.aliasesFromChips(C.aliasChips(C.aliasesFromChips(chips))) === C.aliasesFromChips(chips));
  let c = C.addAliasChip([], 'Good Day');
  c = C.addAliasChip(c, 'good  day');
  check('duplicate ignored', c.length === 1, JSON.stringify(c));
  c = C.addAliasChip(c, 'good day', 'pack');
  check('same name other unit kept', c.length === 2);
  c = C.addAliasChip(c, 'a, b');
  check('comma dropped from name', c[2].text === 'a b', JSON.stringify(c[2]));
  check('empty ignored', C.addAliasChip(c, '   ') === c);
  const form = { ...C.blankItemForm(), aliases: C.aliasesFromChips(c) };
  check('formToInput reads chips', JSON.stringify(C.formToInput(form).aliases) === JSON.stringify([{ text: 'Good Day' }, { text: 'good day', unit: 'pack' }, { text: 'a b' }]), JSON.stringify(C.formToInput(form).aliases));
  let full = [];
  for (let i = 0; i < 25; i++) full = C.addAliasChip(full, 'n' + i);
  check('max 20 names', full.length === C.MAX_ALIASES && C.MAX_ALIASES === 20, full.length);
  // A name typed but not added with + Add still goes in on Save.
  const pf = { ...C.blankItemForm(), aliases: 'shakkare\nಸಕ್ಕರೆ ಪುಡಿ' };
  check('pending name added on save', JSON.stringify(C.formToInput(C.withPendingAlias(pf, { text: ' cheeni ', unit: '' })).aliases) === JSON.stringify([{ text: 'shakkare' }, { text: 'ಸಕ್ಕರೆ ಪುಡಿ' }, { text: 'cheeni' }]));
  check('empty pending changes nothing', C.withPendingAlias(pf, { text: '  ', unit: '' }) === pf);
  check('pending unit the form lacks means any unit', C.formToInput(C.withPendingAlias(pf, { text: 'x', unit: 'zz' })).aliases[2].unit === undefined);
}

// Price by pack size: the Sugar example.
{
  const r = C.slabsFromPacks([
    { size: 1000, price: 55 },
    { size: 500, price: 28 },
    { size: 250, price: 14 },
    { size: 125, price: 8, from: 100 },
    { size: 50, price: 4 },
  ]);
  check('sugar base is the smallest pack rate', r && r.price === 0.08, JSON.stringify(r));
  check('sugar slabs', JSON.stringify(r.slabs) === JSON.stringify([{ minQty: 50, rate: 0.08 }, { minQty: 100, rate: 0.064 }, { minQty: 250, rate: 0.056 }, { minQty: 500, rate: 0.056 }, { minQty: 1000, rate: 0.055 }]), JSON.stringify(r.slabs));
  const item = { units: [{ code: 'g', label: 'g', labelKn: '', perBase: 1, price: r.price, slabs: r.slabs }] };
  for (const [g, want] of [[1000, 55], [500, 28], [250, 14], [125, 8], [50, 4]]) check('sugar ' + g + ' g costs ' + want, C.priceFor(item, 'g', g).amount === want, C.priceFor(item, 'g', g).amount);
  check('quotes match', JSON.stringify(r.quotes.map((q) => q.amount)) === JSON.stringify([4, 8, 14, 28, 55]), JSON.stringify(r.quotes));
  check('per-g rate shown exactly', C.formatRate(C.packRate({ size: 500, price: 28 })) === '₹0.056');
  check('no usable rows', C.slabsFromPacks([{ size: 0, price: 5 }, { size: 10, price: NaN }]) === null);
  check('one pack: price only', JSON.stringify(C.slabsFromPacks([{ size: 1, price: 3 }])) === JSON.stringify({ price: 3, slabs: [], quotes: [{ size: 1, rate: 3, amount: 3 }] }));
  check('passes checkItem', C.checkItem({ nameEn: 'Sugar', nameKn: '', units: item.units, aliases: [], racks: {} }).ok);
}

// Price by pack size, opened on an item: rows from its units and slabs, applied to the form.
{
  const u = (code, perBase, price, slabs = []) => ({ ...C.blankUnit(false), code, label: code, perBase, price, slabs });
  const f = { ...C.blankItemForm(), units: [u('gm', '1', '0.06', [{ minQty: '125', rate: '0.064' }, { minQty: '1000', rate: '0.05' }]), u('Kg', '1000', '55'), u('half', '500', '28'), u('box', '', '9'), u('nop', '250', '')] };
  const rows = C.packsFromItem(f);
  check('packsFromItem: units then uncovered slabs', JSON.stringify(rows) === JSON.stringify([{ size: '125', price: '8', from: '' }, { size: '500', price: '28', from: '', unit: 2 }, { size: '1000', price: '55', from: '', unit: 1 }]), JSON.stringify(rows));
  check('packsFromItem: nothing usable', C.packsFromItem(C.blankItemForm()).length === 0);
  const g = C.applyPacks(f, rows);
  check('applyPacks: the price of one stays as it was', g.units[0].price === '0.06', g.units[0].price);
  check('applyPacks: base slabs', JSON.stringify(g.units[0].slabs) === JSON.stringify([{ minQty: '125', rate: '0.064' }, { minQty: '500', rate: '0.056' }, { minQty: '1000', rate: '0.055' }]), JSON.stringify(g.units[0].slabs));
  const h = C.applyPacks(f, rows.map((r) => (r.unit === 1 ? { ...r, price: '110' } : r)));
  check('applyPacks: edited unit row sets that unit price', h.units[1].price === '110' && h.units[2].price === '28' && h.units[3].price === '9');
  {
    const kg = [{ size: '1000', price: '110', from: '', unit: 1 }];
    check('applyPacks: Kg=1000 at 110 alone leaves gm at 0.06', C.applyPacks(f, kg).units[0].price === '0.06');
    const unpriced = { ...f, units: [{ ...f.units[0], price: '0' }, ...f.units.slice(1)] };
    check('applyPacks: a base unit nobody has priced starts at the smallest pack\'s rate', C.applyPacks(unpriced, kg).units[0].price === '0.11');
  }
  check('applyPacks: no usable row', C.applyPacks(f, [{ size: '', price: '', from: '' }]) === null);
  check('applyPacks leaves the input alone', f.units[1].price === '55');
}

// "When applying range price of below unit should not change. Ex: vim 10rs it should stay 10rs for single piece."
{
  const u = (code, perBase, price, slabs = []) => ({ ...C.blankUnit(false), code, label: code, perBase, price, slabs });
  const vim = { ...C.blankItemForm(), nameEn: 'Vim', units: [u('pc', '1', '10'), u('Box', '12', '108')] };
  const opened = C.applyPacks(vim, C.packsFromItem(vim));
  check('Vim: opening the pack panel leaves the single piece at 10', opened.units[0].price === '10', opened.units[0].price);
  check('Vim: the box is the range from 12 at 9', JSON.stringify(opened.units[0].slabs) === JSON.stringify([{ minQty: '12', rate: '9' }]), JSON.stringify(opened.units[0].slabs));
  const item = { units: C.formToInput(opened).units };
  for (const [n, want] of [[1, 10], [11, 110], [12, 108], [24, 216]]) check('Vim: ' + n + ' pc cost ' + want, C.priceFor(item, 'pc', n).amount === want, C.priceFor(item, 'pc', n).amount);
  const cheaper = C.applyPacks(opened, C.packsFromItem(opened).map((r) => ({ ...r, price: '102' })));
  check('Vim: a cheaper box moves the range, never the piece', cheaper.units[0].price === '10' && cheaper.units[0].slabs[0].rate === '8.5' && cheaper.units[1].price === '102');
  const from6 = C.applyPacks(vim, [{ size: '12', price: '108', from: '6', unit: 1 }]);
  check('Vim: a range from 6 starts at 6', C.priceFor({ units: C.formToInput(from6).units }, 'pc', 5).amount === 50 && C.priceFor({ units: C.formToInput(from6).units }, 'pc', 6).amount === 54);
  check('a pack of one is the price of one', C.applyPacks(vim, [{ size: '1', price: '11', from: '' }, { size: '12', price: '108', from: '' }]).units[0].price === '11');
  const r = C.slabsFromPacks([{ size: 12, price: 120 }], 10);
  check('a range at the same rate is kept too', r.price === 10 && r.quotes[0].amount === 120);
}

// The order units are shown in: the selling unit, then the shop's own order, else biggest first.
{
  const unit = (code, perBase, price = 1) => ({ code, label: code, labelKn: '', perBase, price });
  const sugar = { nameEn: 'Sugar', nameKn: '', sellUnit: 'Kg', defaultUnit: 'Bag', aliases: [], racks: {}, units: [unit('gm', 1), unit('50g', 50), unit('125g', 125), unit('Kg', 1000), unit('500g', 500), unit('250g', 250), unit('Bag', 50000)] };
  const codes = (i) => C.orderedUnits(i).map((x) => x.code).join();
  check('units: the selling one, then the biggest first', codes(sugar) === 'Kg,Bag,500g,250g,125g,50g,gm', codes(sugar));
  check('units: the shop\'s own order after the selling one', codes({ ...sugar, unitOrder: ['500g', '250g', '125g', '50g', 'gm', 'Bag'] }) === 'Kg,500g,250g,125g,50g,gm,Bag');
  check('units: one not in the order goes after it, biggest first', codes({ ...sugar, unitOrder: ['50g'] }) === 'Kg,50g,Bag,500g,250g,125g,gm', codes({ ...sugar, unitOrder: ['50g'] }));
  check('units: an order naming the selling unit still has it first', codes({ ...sugar, unitOrder: ['500g', 'Kg'] }).startsWith('Kg,500g,'));
  check('units: billing gets them in that order', C.unitsSellFirst(sugar).map((x) => x.code).join() === codes(sugar));
  check('units: the item itself is not reordered (the first is the base)', sugar.units[0].code === 'gm');
  const ok = C.checkItem({ ...sugar, unitOrder: ['50G', 'crate', '50g', ' Bag '] });
  check('checkItem keeps the order in the units\' own spelling, once each, unknown ones dropped', ok.ok && JSON.stringify(ok.value.unitOrder) === JSON.stringify(['50g', 'Bag']), JSON.stringify(ok.value && ok.value.unitOrder));
  check('no order, no field', !('unitOrder' in C.checkItem(sugar).value) && !('unitOrder' in C.checkItem({ ...sugar, unitOrder: 'Kg' }).value));
  const f = C.itemToForm({ ...sugar, id: 'i', active: true, updatedAt: '' });
  check('the form shows the same order', C.formUnitsInOrder(f).map((x) => x.code).join() === codes(sugar));
  const up = C.moveUnitOrder(f, '50g', -1);
  check('moving one up', C.formUnitsInOrder(up).map((x) => x.code).join() === 'Kg,Bag,500g,250g,50g,125g,gm', C.formUnitsInOrder(up).map((x) => x.code).join());
  check('nothing moves past the selling unit, nor off the end', C.moveUnitOrder(f, 'Bag', -1) === f && C.moveUnitOrder(f, 'gm', 1) === f && C.moveUnitOrder(f, 'Kg', 1) === f);
  const back = C.formToInput(up);
  check('and it is saved with the item', JSON.stringify(back.unitOrder) === JSON.stringify(['Bag', '500g', '250g', '50g', '125g', 'gm']) && codes(back) === 'Kg,Bag,500g,250g,50g,125g,gm');
  check('a quick price change keeps it', JSON.stringify(C.quickPriceInput({ ...back, id: 'i', active: true, updatedAt: '' }, 3, '60').unitOrder) === JSON.stringify(back.unitOrder));
  check('the base unit stays first in what is saved', back.units[0].code === 'gm' && back.units[0].perBase === 1);
}

// What sells most comes first in billing's search (build 100).
{
  const unit = (code, perBase, price = 1) => ({ code, label: code, labelKn: '', perBase, price });
  // Counted in Kg with no selling unit chosen: what sells leads (build 100).
  const sugar = { nameEn: 'Sugar', nameKn: 'ಸಕ್ಕರೆ', defaultUnit: 'Kg', units: [unit('gm', 1), unit('500g', 500), unit('Kg', 1000), unit('Bag', 50000)] };
  const codes = (sold, it = sugar) => C.unitsBySales(it, sold).map((u) => u.code).join();
  check('nothing sold: the default unit and the shop\'s order', codes({}) === 'Kg,Bag,500g,gm', codes({}));
  check('500g sold most: it comes first', codes({ '500g': 12, Kg: 4 }) === '500g,Kg,Bag,gm', codes({ '500g': 12, Kg: 4 }));
  check('equal sales keep the item\'s order', codes({ Bag: 2, gm: 2 }) === 'Bag,gm,Kg,500g', codes({ Bag: 2, gm: 2 }));
  check('the item itself is not reordered', sugar.units[0].code === 'gm');
  // A selling unit the shop chose always leads, the rest by sales (2026-12-21).
  const sold = { ...sugar, sellUnit: 'Kg' };
  check('a chosen selling unit stays first however the others sold', codes({ '500g': 12, Kg: 4, Bag: 1 }, sold) === 'Kg,500g,Bag,gm', codes({ '500g': 12, Kg: 4, Bag: 1 }, sold));
  check('chosen in another spelling, still first', codes({ '500g': 12 }, { ...sugar, sellUnit: ' kg ' }) === 'Kg,500g,Bag,gm', codes({ '500g': 12 }, { ...sugar, sellUnit: ' kg ' }));
  check('a chosen unit the item no longer has changes nothing', codes({ '500g': 12 }, { ...sugar, sellUnit: 'Crate' }) === '500g,Kg,Bag,gm');
  // "SVT 1kg": counted in boxes, sold by the piece, boxes sold more lately: Piece first and picked.
  const svt = { nameEn: 'SVT 1kg', nameKn: '', defaultUnit: 'Box', sellUnit: 'Piece', units: [unit('Piece', 1, 155), unit('Box', 10, 1510)] };
  const b = C.unitsForBilling(svt, { Box: 9, Piece: 2 });
  check('SVT: Piece first and picked though boxes sold more', b.units.map((u) => u.code).join() === 'Piece,Box' && b.sell.code === 'Piece', JSON.stringify(b));
  const noChoice = C.unitsForBilling({ ...svt, sellUnit: undefined }, { Box: 9, Piece: 2 });
  check('SVT with no selling unit chosen: the box sold most leads, as before', noChoice.units[0].code === 'Box' && noChoice.sell.code === 'Box', JSON.stringify(noChoice));
  check('nothing sold, nothing chosen: the default unit is picked', C.unitsForBilling({ ...svt, sellUnit: undefined }).sell.code === 'Box');
  // Units kept for reference only (2026-12-21).
  const hid = { ...svt, units: [unit('Piece', 1, 155), { ...unit('Box', 10, 1510), hideInBilling: true }, unit('Line', 5, 760)] };
  const h1 = C.unitsForBilling(hid, { Box: 9 });
  check('a hidden unit is left out of billing', h1.units.map((u) => u.code).join() === 'Piece,Line' && h1.sell.code === 'Piece', JSON.stringify(h1));
  const h2 = C.unitsForBilling(hid, {}, 'box');
  check('but a scan of its own code still sends it', h2.units.map((u) => u.code).join() === 'Piece,Box,Line', JSON.stringify(h2));
  const allHid = { ...svt, units: svt.units.map((u) => ({ ...u, hideInBilling: true })) };
  const h3 = C.unitsForBilling(allHid, { Box: 9 });
  check('every unit hidden: the selling unit still goes', h3.units.map((u) => u.code).join() === 'Piece' && h3.sell.code === 'Piece', JSON.stringify(h3));
  const h4 = C.unitsForBilling({ ...hid, units: [{ ...unit('Piece', 1, 155), hideInBilling: true }, unit('Box', 10, 1510)] });
  check('a hidden selling unit gives way to the first unit shown', h4.units.map((u) => u.code).join() === 'Box' && h4.sell.code === 'Box', JSON.stringify(h4));
  // Saved to fill in later with only some units priced (2026-12-24): the shop's Akki Nuchhu.
  const say = (r) => r.units.map((u) => u.code).join() + ' / ' + r.sell.code;
  const akki = { needsDetails: true, units: [unit('gm', 1, 0), unit('Kg', 1000, 45), unit('Bag', 50000, 0)] };
  check('to fill in: only the priced unit goes to billing, and is the one picked', say(C.unitsForBilling(akki)) === 'Kg / Kg', say(C.unitsForBilling(akki)));
  check('to fill in: even when an unpriced unit is the default, chosen or sold most', say(C.unitsForBilling({ ...akki, defaultUnit: 'Bag', sellUnit: 'gm' }, { gm: 9 })) === 'Kg / Kg');
  check('to fill in: each further price brings its unit', say(C.unitsForBilling({ ...akki, defaultUnit: 'Bag', units: [akki.units[0], akki.units[1], unit('Bag', 50000, 2100)] })) === 'Bag,Kg / Bag');
  const twoPriced = { ...akki, units: [akki.units[0], akki.units[1], unit('Bag', 50000, 2100)] };
  check('to fill in: Kg and Bag priced, gm blank: a pick takes the Kg, not the Bag', say(C.unitsForBilling(twoPriced)) === 'Bag,Kg / Kg', say(C.unitsForBilling(twoPriced)));
  check('to fill in: unless the Bag is what sells', say(C.unitsForBilling(twoPriced, { Bag: 3 })) === 'Bag,Kg / Bag');
  check('to fill in: a blank Bag as the default gives the Kg, the biggest priced below it', say(C.unitsForBilling({ ...akki, defaultUnit: 'Bag', units: [unit('gm', 1, 0.05), akki.units[1], akki.units[2]] })).endsWith(' / Kg'));
  check('to fill in: a price kept only as a quantity rate counts', say(C.unitsForBilling({ ...akki, units: [akki.units[0], { ...unit('Kg', 1000, 0), slabs: [{ minQty: 5, rate: 44 }] }] })) === 'Kg / Kg');
  check('to fill in: a unit kept out of billing stays out', say(C.unitsForBilling({ ...akki, units: [akki.units[0], akki.units[1], { ...unit('Bag', 50000, 2100), hideInBilling: true }] })) === 'Kg / Kg');
  check('to fill in: a scan of an unpriced unit still finds it, a pick stays on the priced one', say(C.unitsForBilling({ ...akki, defaultUnit: 'Bag' }, {}, 'bag')) === 'Bag,Kg / Kg', say(C.unitsForBilling({ ...akki, defaultUnit: 'Bag' }, {}, 'bag')));
  check('to fill in: nothing priced yet, the units go as before', say(C.unitsForBilling({ ...akki, units: akki.units.map((u) => ({ ...u, price: 0 })) })) === 'gm,Bag,Kg / gm');
  check('an item fully saved with a 0 price is left as it is', say(C.unitsForBilling({ ...akki, needsDetails: undefined })) === 'gm,Bag,Kg / gm');
  const item = { nameEn: 'Sugar', nameKn: 'ಸಕ್ಕರೆ', aliases: [{ text: 'sakkare' }] };
  check('match tiers: exact, start, word start, other', [C.matchTier(item, 'sugar'), C.matchTier(item, 'su'), C.matchTier({ nameEn: 'White sugar', nameKn: '' }, 'sug'), C.matchTier(item, 'ಸಕ್ಕ')].join() === '0,1,2,1');
  check('an other name counts as a name', C.matchTier(item, 'sakkare') === 0);
}

// Quick edit suggests each box from its bigger neighbour, as the prices are typed (chali Adaki).
{
  const unit = (code, perBase, price) => ({ code, label: code, labelKn: '', perBase, price });
  const adaki = { id: 'a', nameEn: 'chali Adaki', nameKn: '', sellUnit: 'Kg', aliases: [], racks: {}, active: true, updatedAt: '', units: [unit('gm', 1, 0.44), unit('50g', 50, 0), unit('125g', 125, 60), unit('250g', 250, 115), unit('500g', 500, 220), unit('Kg', 1000, 440)] };
  const s = C.quickSuggestions(adaki);
  check('the empty 50g box is suggested from 125g', s['50g'] === 24, JSON.stringify(s));
  check('250g shows what 500g makes it; 500g already fits', s['250g'] === 110 && !('500g' in s), JSON.stringify(s));
  check('nothing for a base unit already priced', !('gm' in s), JSON.stringify(s));
  const typing = C.quickSuggestions(adaki, { Kg: '460' });
  check('typing the Kg changes the 500g suggestion at once', typing['500g'] === 230, JSON.stringify(typing));
  check('a half-typed box suggests nothing odd', C.quickSuggestions(adaki, { Kg: '' })['500g'] === undefined, JSON.stringify(C.quickSuggestions(adaki, { Kg: '' })));
}

// "From range should be fixed, only price should change whenever the reference unit price changes":
// Sugar in gm, Kg 1000 at ₹58 and Bag 50000 at ₹2850, gm slabs from 40, 100, 200, 400, 900, 50000.
{
  const u = (code, perBase, price, slabs = []) => ({ ...C.blankUnit(false), code, label: code, perBase, price, slabs });
  const sl = (minQty, rate) => ({ minQty, rate });
  const gmSlabs = [sl('40', '0.065'), sl('100', '0.062'), sl('200', '0.06'), sl('400', '0.059'), sl('900', '0.058'), sl('50000', '0.057')];
  const f = { ...C.blankItemForm(), nameEn: 'Sugar', units: [u('gm', '1', '0.065', gmSlabs), u('Kg', '1000', '58'), u('Bag', '50000', '2850')] };
  const froms = (g) => g.units[0].slabs.map((s) => s.minQty).join(',');
  const rateAt = (g, m) => g.units[0].slabs.find((s) => s.minQty === m)?.rate;
  const links = C.unitSlabLinks(f);
  check('links: Kg made the slab from 900, Bag the one from 50000', links.get(1) === 4 && links.get(2) === 5 && !links.has(0), JSON.stringify([...links]));

  const g = C.withUnitPrice(f, 1, '60');
  check('Kg 58 -> 60: the From quantities stay exactly', froms(g) === '40,100,200,400,900,50000', froms(g));
  check('Kg 58 -> 60: its slab from 900 follows at 0.06', rateAt(g, '900') === '0.06' && g.units[1].price === '60', rateAt(g, '900'));
  check('Kg 58 -> 60: the other slabs keep their rates', ['40', '100', '200', '400', '50000'].every((m) => rateAt(g, m) === rateAt(f, m)));
  check('withUnitPrice leaves the input alone', rateAt(f, '900') === '0.058' && f.units[1].price === '58');
  const b = C.withUnitPrice(f, 2, '3000');
  check('Bag 2850 -> 3000: its slab from 50000 follows at 0.06, From kept', rateAt(b, '50000') === '0.06' && froms(b) === froms(f), JSON.stringify(b.units[0].slabs));

  // Typed one key at a time, with the links taken when the box got focus: emptying it loses nothing.
  let t = C.withUnitPrice(f, 1, '', links);
  check('an emptied price box leaves the slab as it was', rateAt(t, '900') === '0.058' && t.units[1].price === '');
  t = C.withUnitPrice(t, 1, '6', links);
  t = C.withUnitPrice(t, 1, '62', links);
  check('typed key by key, the slab ends at the final price', rateAt(t, '900') === '0.062' && froms(t) === froms(f), rateAt(t, '900'));
  check('a price of 0 does not touch the slab', rateAt(C.withUnitPrice(f, 1, '0'), '900') === '0.058');
  check('the base unit price never moves slabs', JSON.stringify(C.withUnitPrice(f, 0, '0.07').units[0].slabs) === JSON.stringify(gmSlabs));
  const noLink = { ...f, units: [u('gm', '1', '0.065', [sl('900', '0.05')]), u('Kg', '1000', '58')] };
  check('a slab at another rate is not the unit\'s and stays', JSON.stringify(C.withUnitPrice(noLink, 1, '60').units[0].slabs) === JSON.stringify([sl('900', '0.05')]));

  // The pack panel opens with the Kg's From as it was set, not reset to 1000.
  const rows = C.packsFromItem(f);
  const kg = rows.find((r) => r.unit === 1);
  check('packsFromItem: the Kg row keeps From 900', kg && kg.from === '900' && kg.size === '1000', JSON.stringify(rows));
  check('packsFromItem: the Bag row is From its own size', rows.find((r) => r.unit === 2)?.from === '', JSON.stringify(rows));
  check('packsFromItem: no stray row for the 900 slab', !rows.some((r) => r.size === '900'), JSON.stringify(rows));
  const opened = C.applyPacks(f, rows);
  check('opening the panel changes no From and no rate', JSON.stringify(opened.units[0].slabs) === JSON.stringify(gmSlabs) && opened.units[0].price === '0.065', JSON.stringify(opened.units[0]));
  const inPanel = C.applyPacks(f, rows.map((r) => (r.unit === 1 ? { ...r, price: '60' } : r)));
  check('Kg 60 in the panel: the slab from 900 is 0.06, no new slab from 1000', froms(inPanel) === froms(f) && rateAt(inPanel, '900') === '0.06' && inPanel.units[1].price === '60', JSON.stringify(inPanel.units[0].slabs));
  const odd = { ...f, units: [u('gm', '1', '0.0583', [sl('40', '0.0583')]), u('Kg', '1000', '58')] };
  check('packsFromItem: a slab row comes back at its exact rate', C.applyPacks(odd, C.packsFromItem(odd)).units[0].slabs.find((s) => s.minQty === '40')?.rate === '0.0583', JSON.stringify(C.packsFromItem(odd)));

  // Quick edit's price save: the editor's own save, with the slab following.
  const item = { id: 'it_s', active: true, updatedAt: '', ...C.formToInput(f) };
  const input = C.quickPriceInput(item, 1, ' 60 ');
  check('quick price: the unit gets the new price', input.units[1].price === 60 && input.units[2].price === 2850, JSON.stringify(input.units.map((x) => x.price)));
  check('quick price: the slab from 900 follows, From kept', JSON.stringify(input.units[0].slabs.map((s) => s.minQty)) === '[40,100,200,400,900,50000]' && input.units[0].slabs.find((s) => s.minQty === 900).rate === 0.06);
  check('quick price: names, aliases and racks come through', input.nameEn === 'Sugar' && JSON.stringify(input.racks) === '{}' && Array.isArray(input.aliases));
  check('quick price: passes checkItem', C.checkItem(input).ok, JSON.stringify(C.checkItem(input)));
  check('quick price: an empty box is refused by checkItem', !C.checkItem(C.quickPriceInput(item, 1, '')).ok);
}
{
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'web', 'src', ...p), 'utf8');
  const inv = read('pages', 'admin', 'Inventory.tsx');
  const ed = read('pages', 'admin', 'InventoryItem.tsx');
  const css = read('styles.css');
  check('New item from an open category carries it', /'\/admin\/inventory\/new' \+ \(cat != null && cat !== NO_CAT \? '\?category=' \+ encodeURIComponent\(cat\)/.test(inv));
  check('the new item form starts in that category', /get\('category'\)/.test(ed) && /category: startCategory/.test(ed));
  check('quick edit is on Inventory', /<QuickEdit mode=\{quick!\}/.test(inv));
  {
    const qe = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'web', 'src', 'pages', 'admin', 'QuickEdit.tsx'), 'utf8');
    check('quick edit: one dropdown for every stock change', /STOCK_ACTIONS/.test(qe) && ['add', 'counted', 'damaged', 'expired', 'other'].every((a) => qe.includes("value: '" + a + "'")));
    check('quick edit: no separate Add button any more', !qe.includes("saveStock(item, l, 'add')"));
  }
  check('quick edit: the name column stays put while the rest scrolls', /\.qe-table \.qe-name \{ position: sticky; left: 0;/.test(css) && /\.qe-wrap \{ overflow-x: auto;/.test(css));
  check('the count form does not offer "Stock added"', /ADJUST_REASONS\.filter\(\(r\) => r !== 'added'\)/.test(ed));
}

// ---------------------------------------------------------------- 3D view: the sample layout from racks
{
  const its = [
    { id: 'a', racks: { shop: 'Rack 1' } },
    { id: 'b', racks: { shop: 'Rack 2' } },
    { id: 'c', racks: { shop: 'Rack 3' } },
    { id: 'd', racks: { shop: 'Rack 4' } },
    { id: 'e', racks: { shop: 'Rack 10', g1: 'Back' } },
    { id: 'f', racks: {} },
  ];
  const l = C.layoutFor({ id: 'shop' }, its);
  check('3D: one shelving unit per rack, in natural order', JSON.stringify(l.racks.map((r) => r.name)) === JSON.stringify(['Rack 1', 'Rack 2', 'Rack 3', 'Rack 4', 'Rack 10']), JSON.stringify(l.racks.map((r) => r.name)));
  check('3D: rows of four, the fifth starts a new row', l.racks[0].z === l.racks[3].z && l.racks[4].z > l.racks[0].z);
  check('3D: units in a row do not overlap', l.racks[1].x - l.racks[0].x >= l.racks[0].w);
  check('3D: the sample plan is the same every time', JSON.stringify(C.layoutFor({ id: 'shop' }, its)) === JSON.stringify(l));
  check('3D: each place has its own racks', JSON.stringify(C.layoutFor({ id: 'g1' }, its).racks.map((r) => r.name)) === '["Back"]');
  check('3D: a place with no racks has an empty plan', C.layoutFor({ id: 'g9' }, its).racks.length === 0);
  check('3D: items with stock but no rack get a "No rack" unit', C.layoutFor({ id: 'shop' }, its, new Set(['f'])).racks.some((r) => r.name === 'No rack'));
  const saved = { racks: [{ name: 'Rack 1', x: 5, z: 5, w: 3, d: 1, h: 2, rot: 90 }, { name: 'bad', x: 'x' }] };
  const m = C.layoutFor({ id: 'shop', layout: saved }, its);
  check('3D: a saved layout is kept, malformed racks dropped', m.racks[0].x === 5 && m.racks[0].rot === 90 && !m.racks.some((r) => r.name === 'bad'));
  check('3D: racks missing from a saved layout are added behind it', m.racks.length === 5 && m.racks.slice(1).every((r) => r.z > 5.5));
  // Status colours.
  const pc = [{ code: 'pc', label: 'Piece', labelKn: '', perBase: 1, price: 1 }];
  const it = (extra) => ({ id: 'x', nameEn: 'X', nameKn: '', units: pc, aliases: [], racks: { shop: 'R' }, active: true, updatedAt: '', ...extra });
  const placed = it({ lowAtPlace: { shop: { qty: 10, unit: 'pc' } } });
  check('3D: below the place level is red', C.itemStatusAt(placed, 'shop', 5, 100) === 'low');
  check('3D: under 1.5× the place level is amber', C.itemStatusAt(placed, 'shop', 12, 100) === 'getting-low');
  check('3D: well above is green', C.itemStatusAt(placed, 'shop', 30, 30) === 'ok');
  const total = it({ lowAt: { qty: 20, unit: 'pc' } });
  check('3D: with no place level, the total decides', C.itemStatusAt(total, 'shop', 5, 15) === 'low' && C.itemStatusAt(total, 'shop', 5, 100) === 'ok');
  check('3D: an item with no level and none left is grey', C.itemStatusAt(it({}), 'shop', 0, 0) === 'empty');
  check('3D: a rack is its worst item', C.rackStatus([{ status: 'ok' }, { status: 'low' }, { status: 'empty' }]) === 'low' && C.rackStatus([{ status: 'empty' }]) === 'empty' && C.rackStatus([]) === 'empty');
  const rc = C.rackContents([placed], [{ itemId: 'x', locationId: 'shop', qty: 3 }], 'shop');
  check('3D: rack contents keyed by rack', rc.get('r')?.[0]?.qty === 3 && rc.get('r')[0].status === 'low');
}

// ---------------------------------------------------------------- exact prices (₹0.056 a gram)
{
  const r = C.checkItem({ nameEn: 'Saffron', nameKn: '', units: [{ code: 'g', label: 'g', labelKn: '', perBase: 1, price: '0.056', min: '0.05', max: '0.0612', cost: '0.0415', slabs: [{ minQty: 100, rate: '0.052' }] }] });
  const u = r.ok ? r.value.units[0] : {};
  check('price 0.056 saved exactly', r.ok && u.price === 0.056 && u.min === 0.05 && u.max === 0.0612 && u.cost === 0.0415 && u.slabs[0].rate === 0.052, JSON.stringify(r));
  const q = C.priceFor({ units: [u] }, 'g', 10);
  check('quote at 0.056: rate exact, amount to paise', q.rate === 0.056 && q.amount === 0.56, JSON.stringify(q));
  check('quote slab at 0.052', C.priceFor({ units: [u] }, 'g', 250).amount === 13, '');
  check('round4', C.round4(0.05612345) === 0.0561);
  check('formatRate', C.formatRate(0.056) === '₹0.056' && C.formatRate(170) === '₹170' && C.formatRate(9.17) === '₹9.17' && C.formatRate(9.1) === '₹9.1', [C.formatRate(0.056), C.formatRate(170), C.formatRate(9.17)].join(' '));
  for (const f of ['web/src/roles/admin/Flows.tsx', 'web/src/roles/RoleScreens.tsx', 'web/src/roles/Reports.tsx']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    check('no round-off text in ' + f, !/round off/i.test(src) && !src.includes('ರೌಂಡ್ ಆಫ್'));
  }
}

// ================================================================ item form (agent A): costs, blank unit, transliterate, smallest-pack slab
{
  const u = (code, perBase, cost) => ({ ...C.blankUnit(false), code, label: code, perBase, price: '1', cost });
  const bag = { ...C.blankItemForm(), units: [u('g', '1', ''), u('250g', '250', ''), u('500g', '500', ''), u('kg', '1000', ''), u('bag', '50000', '2700')] };
  const r = C.costsFromUnit(bag, C.biggestUnitIndex(bag));
  check('A costs: bag is the biggest unit', C.biggestUnitIndex(bag) === 4);
  check('A costs: bag 2700 -> g 0.054, 250g 13.5, 500g 27, kg 54', JSON.stringify(r.units.map((x) => x.cost)) === JSON.stringify(['0.054', '13.5', '27', '54', '2700']), JSON.stringify(r.units.map((x) => x.cost)));
  const soap = { ...C.blankItemForm(), units: [u('pc', '1', ''), u('dz', '12', ''), u('box', '60', '540')] };
  check('A costs: box 540 of 60 -> pc 9, dz 108', JSON.stringify(C.costsFromUnit(soap, 2).units.map((x) => x.cost)) === JSON.stringify(['9', '108', '540']));
  check('A costs: from the base unit', JSON.stringify(C.costsFromUnit({ ...soap, units: [u('pc', '1', '9'), soap.units[1], soap.units[2]] }, 0).units.map((x) => x.cost)) === JSON.stringify(['9', '108', '540']));
  check('A costs: no cost in that unit -> null', C.costsFromUnit(soap, 1) === null && C.costsFromUnit(soap, 9) === null);
  check('A costs: input left alone', soap.units[0].cost === '');
  const b = C.blankItemForm();
  check('A blank form: base unit empty, no Piece', b.units.length === 1 && b.units[0].code === '' && b.units[0].label === '' && b.units[0].perBase === '1' && b.lowUnit === '' && b.defaultUnit === '' && b.sellUnit === '');
  check('A toKannada: sakkare -> ಸಕ್ಕರೆ', C.toKannada('Sakkare') === 'ಸಕ್ಕರೆ', C.toKannada('Sakkare'));
  check('A toKannada: vimala -> ವಿಮಲ', C.toKannada('vimala') === 'ವಿಮಲ', C.toKannada('vimala'));
  check('A toKannada: two words', C.toKannada('akki hittu') === 'ಅಕ್ಕಿ ಹಿತ್ತು', C.toKannada('akki hittu'));
  check('A toEnglish: ಸಕ್ಕರೆ -> Sakkare', C.toEnglish('ಸಕ್ಕರೆ') === 'Sakkare', C.toEnglish('ಸಕ್ಕರೆ'));
  check('A toEnglish: ವಿಮಲ -> Vimala', C.toEnglish('ವಿಮಲ') === 'Vimala', C.toEnglish('ವಿಮಲ'));
  check('A round trip finds the same item', C.searchKey(C.toEnglish('ಎಣ್ಣೆ')) === C.searchKey('enne') && C.searchKey(C.toKannada('enne')) === C.searchKey('ಎಣ್ಣೆ'));
  const s1 = C.slabsFromPacks([{ size: 500, price: 28 }, { size: 1000, price: 55 }]);
  check('A smallest pack gets a slab from its size', JSON.stringify(s1.slabs) === JSON.stringify([{ minQty: 500, rate: 0.056 }, { minQty: 1000, rate: 0.055 }]), JSON.stringify(s1.slabs));
  const s2 = C.slabsFromPacks([{ size: 1, price: 5 }, { size: 24, price: 110 }]);
  check('A smallest pack from 1: no extra slab', JSON.stringify(s2.slabs) === JSON.stringify([{ minQty: 24, rate: 4.5833 }]), JSON.stringify(s2.slabs));
  const s3 = C.slabsFromPacks([{ size: 250, price: 14, from: 100 }]);
  check('A smallest pack at its own from', s3.price === 0.056 && JSON.stringify(s3.slabs) === JSON.stringify([{ minQty: 100, rate: 0.056 }]), JSON.stringify(s3));
  // Transliteration rules + seed dictionary + learned spellings.
  const tk = [['Santoor', 'ಸಂತೂರ್'], ['Small', 'ಸ್ಮಾಲ್'], ['Vimal', 'ವಿಮಲ್'], ['Parle', 'ಪಾರ್ಲೆ'], ['Surf', 'ಸರ್ಫ್'], ['Rin', 'ರಿನ್'], ['Tide', 'ಟೈಡ್'], ['Lux', 'ಲಕ್ಸ್'], ['Dettol', 'ಡೆಟಾಲ್'], ['Colgate', 'ಕೋಲ್ಗೇಟ್'], ['Maggi', 'ಮ್ಯಾಗಿ'], ['Sunsilk', 'ಸನ್ಸಿಲ್ಕ್'], ['Clinic Plus', 'ಕ್ಲಿನಿಕ್ ಪ್ಲಸ್'], ['Punjabi Tadka', 'ಪಂಜಾಬಿ ತಡ್ಕಾ'], ['Sugar', 'ಶುಗರ್'], ['Rice', 'ರೈಸ್'], ['Vimal Bar 200g', 'ವಿಮಲ್ ಬಾರ್ 200ಗ್']];
  for (const [en, kn] of tk) check('A toKannada dict: ' + en, C.toKannada(en) === kn, C.toKannada(en));
  const rk = [['santoor', 'ಸಂತೂರ್'], ['small', 'ಸ್ಮಾಲ್'], ['jeera', 'ಜೀರ'], ['ball', 'ಬಾಲ್'], ['bindu', 'ಬಿಂದು'], ['kumkum', 'ಕುಂಕುಮ್'], ['enne', 'ಎನ್ನೆ'], ['amma', 'ಅಮ್ಮ'], ['dal', 'ದಾಲ್'], ['tomato', 'ತೊಮತೊ']];
  for (const [en, kn] of rk) check('A toKannadaRule: ' + en, C.toKannadaRule(en) === kn, C.toKannadaRule(en));
  check('A learned beats dictionary and rules', C.toKannada('Vimal Bindu', { vimal: 'ವಿಮಾಲ್', bindu: 'ಬಿಂದೂ' }) === 'ವಿಮಾಲ್ ಬಿಂದೂ', C.toKannada('Vimal Bindu', { vimal: 'ವಿಮಾಲ್', bindu: 'ಬಿಂದೂ' }));
  check('A learnedFrom keeps only corrected words', JSON.stringify(C.learnedFrom('Vimal Jeera', 'ವಿಮಲ್ ಜೀರಾ')) === JSON.stringify({ jeera: 'ಜೀರಾ' }), JSON.stringify(C.learnedFrom('Vimal Jeera', 'ವಿಮಲ್ ಜೀರಾ')));
  check('A learnedFrom: word counts differ -> nothing', Object.keys(C.learnedFrom('Clinic Plus', 'ಕ್ಲಿನಿಕ್ಪ್ಲಸ್')).length === 0);
  const sg = C.kannadaSuggestions('Small');
  check('A suggestions: up to 3, dictionary first, unique', sg.length >= 2 && sg.length <= 3 && sg[0] === 'ಸ್ಮಾಲ್' && new Set(sg).size === sg.length, JSON.stringify(sg));
  check('A toEnglish unchanged: ಸಂತೂರ್ -> Santuur', C.toEnglish('ಸಂತೂರ್') === 'Santuur', C.toEnglish('ಸಂತೂರ್'));
  check('A round trip: Santoor/ಸಂತೂರ್ same search key', C.searchKey(C.toKannada('Santoor')) === C.searchKey('santoor') && C.searchKey(C.toKannada('Small')) === C.searchKey('small'), C.searchKey(C.toKannada('Santoor')) + ' ' + C.searchKey('santoor'));
}
// ================================================================ end item form (agent A)

// ================================================================ purchasing (agent B): carriers, landed cost, lots, sorts, calculator
{
  // The delivery charge, shared by value, else by quantity; the shares always add up.
  const byVal = C.splitCharge([{ qty: 2, value: 300 }, { qty: 10, value: 100 }], 100);
  check('B: charge shared by value 3:1', byVal[0] === 75 && byVal[1] === 25, JSON.stringify(byVal));
  const byQty = C.splitCharge([{ qty: 1 }, { qty: 3, value: 50 }], 80);
  check('B: a line without a value shares by quantity', byQty[0] === 20 && byQty[1] === 60, JSON.stringify(byQty));
  const thirds = C.splitCharge([{ qty: 1 }, { qty: 1 }, { qty: 1 }], 100);
  check('B: paise rounding goes to the last line, the sum stays exact', thirds[0] === 33.33 && thirds[2] === 33.34 && Math.abs(thirds.reduce((a, b) => a + b, 0) - 100) < 1e-9, JSON.stringify(thirds));
  check('B: no charge, no shares', C.splitCharge([{ qty: 1 }], 0)[0] === 0 && C.splitCharge([], 50).length === 0);
  // A 50 kg bag at ₹2700 with ₹100 of delivery on one bag: ₹2800 a bag, per g 0.056, per kg 56.
  check('B: landed cost = (cost × qty + share) / qty', C.landedUnitCost(2700, 1, 100) === 2800 && C.landedUnitCost(540, 2, 20) === 550);
  const bag = [
    { code: 'g', label: 'g', labelKn: '', perBase: 1, price: 0.06 },
    { code: 'kg', label: 'Kg', labelKn: '', perBase: 1000, price: 60 },
    { code: 'bag', label: 'Bag', labelKn: '', perBase: 50000, price: 2900 },
  ];
  const uc = C.unitCostsFrom(bag, 'bag', 2800);
  check('B: other units’ costs from the landed one (per-base × perBase)', uc[0].cost === 0.056 && uc[1].cost === 56 && uc[2].cost === 2800, JSON.stringify(uc.map((u) => u.cost)));
  const soap = C.unitCostsFrom([{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price: 10 }, { code: 'dozen', label: 'Dozen', labelKn: '', perBase: 12, price: 115 }, { code: 'box', label: 'Box', labelKn: '', perBase: 60, price: 580 }], 'box', 540);
  check('B: wheel soap box ₹540 → pc ₹9, dozen ₹108', soap[0].cost === 9 && soap[1].cost === 108 && soap[2].cost === 540, JSON.stringify(soap.map((u) => u.cost)));
  check('B: an unknown unit changes nothing', C.unitCostsFrom(bag, 'tin', 5) === bag);

  // Lots: first expiring, first out, never refusing.
  const lots = [
    { id: 'a', itemId: 'i', placeId: 's', qty: 5, expiry: '2026-12-01', receivedAt: '2026-10-01' },
    { id: 'b', itemId: 'i', placeId: 's', qty: 5, expiry: '2026-11-01', receivedAt: '2026-10-02' },
  ];
  const f = C.consumeFefo(lots, 7);
  const after = Object.fromEntries(f.after.map((l) => [l.id, l.qty]));
  check('B: FEFO takes the November lot first, then December', after.b === 0 && after.a === 3 && f.taken[0].lot.id === 'b' && f.taken[0].qty === 5 && f.taken[1].qty === 2, JSON.stringify(f));
  const over = C.consumeFefo(lots, 50);
  check('B: selling more than the lots hold never fails', over.after.every((l) => l.qty === 0));
  const exp = C.expiringWithin([...lots, { id: 'c', itemId: 'j', placeId: 's', qty: 2, expiry: '2026-10-10', receivedAt: '2026-09-01' }, { id: 't', itemId: 'j', placeId: 'transit:transfer 3', qty: 1, expiry: '2026-10-11', receivedAt: '' }, { id: 'z', itemId: 'j', placeId: 's', qty: 0, expiry: '2026-10-12', receivedAt: '' }], '2026-10-20', 15);
  check('B: expiring in 15 days: expired included, soonest first, none in transit or used up', exp.map((l) => l.id).join() === 'c,b', exp.map((l) => l.id).join());
  check('B: addDays crosses a month', C.addDays('2026-10-20', 15) === '2026-11-04');
  const soon = C.soonestExpiry(lots);
  check('B: soonest expiry per item', soon.get('i') === '2026-11-01');

  // The product list's sorts.
  const it = (id, nameEn, price, category) => ({ id, nameEn, nameKn: '', category, units: [{ code: 'pc', label: 'pc', labelKn: '', perBase: 1, price }], aliases: [], racks: {}, active: true, updatedAt: '' });
  const list = [it('x', 'Sugar', 45, 'Grocery'), it('y', 'Atta', 60), it('z', 'Biscuit', 10, 'Bakery')];
  const facts = {
    total: new Map([['x', 5], ['y', 50], ['z', 1]]),
    sold: new Map([['x', 30], ['z', 90]]),
    expiry: new Map([['y', '2026-11-02'], ['x', '2026-12-01']]),
    price: (i) => C.sellPriceOf(i).rate,
  };
  const order = (by) => C.sortItems(list, by, facts).map((i) => i.id).join('');
  check('B: sort by name', order('name') === 'yzx', order('name'));
  check('B: sort by price, low to high', order('price') === 'zxy', order('price'));
  check('B: sort by stock, lowest first', order('stock') === 'zxy', order('stock'));
  check('B: sort by highest selling (30 days)', order('selling') === 'zxy', order('selling'));
  check('B: sort by category, none last', order('category') === 'zxy', order('category'));
  check('B: sort by expiry, soonest first, none last', order('expiry') === 'yxz', order('expiry'));
  {
    const lv = [{ itemId: 'a', locationId: 'g', qty: 5 }, { itemId: 'b', locationId: 'g', qty: 12 }, { itemId: 'c', locationId: 'g', qty: 0 }, { itemId: 'd', locationId: 's', qty: 3 }];
    const mv = [
      { itemId: 'c', at: '2026-01-01T00:00:00Z', to: 'g' },
      { itemId: 'c', at: '2026-02-01T00:00:00Z', from: 'g' },
      { itemId: 'e', at: '2026-03-01T00:00:00Z', from: 's', to: 'g' },
      { itemId: 'e', at: '2026-04-01T00:00:00Z', from: 'g', to: 's' },
      { itemId: 'a', at: '2026-01-05T00:00:00Z', to: 'g' },
      { itemId: 'd', at: '2026-01-05T00:00:00Z', to: 's' },
    ];
    const r = C.placeItems('g', lv, mv);
    check('place: now is what is there, most first', r.now.map((x) => x.itemId + x.qty).join() === 'b12,a5', JSON.stringify(r.now));
    check('place: before is moved-through items now at 0, newest first, with last date', r.before.map((x) => x.itemId + '@' + x.lastAt.slice(0, 7)).join() === 'e@2026-04,c@2026-02', JSON.stringify(r.before));
    check('place: other places are not mixed in', !r.now.some((x) => x.itemId === 'd') && !r.before.some((x) => x.itemId === 'd'));
  }
  check('B: every sort is offered', C.ITEM_SORTS.join() === 'name,price,stock,selling,expiry,category,volatility,place', C.ITEM_SORTS.join());
  const dirOrder = (by, dir) => C.sortItems(list, by, facts, dir).map((i) => i.id).join('');
  check('B: name descending', dirOrder('name', 'desc') === 'xzy', dirOrder('name', 'desc'));
  check('B: price high to low', dirOrder('price', 'desc') === 'yxz', dirOrder('price', 'desc'));
  check('B: stock highest first', dirOrder('stock', 'desc') === 'yxz', dirOrder('stock', 'desc'));
  check('B: selling lowest first', dirOrder('selling', 'asc') === 'yxz', dirOrder('selling', 'asc'));
  check('B: selling default is descending', C.DEFAULT_SORT_DIR.selling === 'desc' && dirOrder('selling', 'desc') === order('selling'));
  check('B: expiry latest first, none still last', dirOrder('expiry', 'desc') === 'xyz', dirOrder('expiry', 'desc'));
  check('B: category Z–A, none still last', dirOrder('category', 'desc') === 'xzy', dirOrder('category', 'desc'));
  // Price volatility: from mirrored bills, per unit, oldest first.
  const bill = (at, lines, cancelled) => ({ at, cancelled, lines });
  const vol = C.priceVolatility([
    bill('2026-10-03', [{ itemId: 'x', unit: 'pc', rate: 50 }, { itemId: 'z', unit: 'pc', rate: 10 }]),
    bill('2026-10-01', [{ itemId: 'x', unit: 'pc', rate: 45 }, { itemId: 'x', unit: 'box', rate: 400 }]),
    bill('2026-10-02', [{ itemId: 'x', unit: 'pc', rate: 45 }, { itemId: 'x', unit: 'box', rate: 420 }, { itemId: 'z', unit: 'pc', rate: 10 }]),
    bill('2026-10-04', [{ itemId: 'x', unit: 'pc', rate: 45 }, { itemId: 'y', unit: 'pc', rate: 1 }]),
    bill('2026-10-05', [{ itemId: 'y', unit: 'pc', rate: 99 }], true),
    bill('2026-10-06', [{ itemId: 'y', unit: 'pc', rate: 99, state: 'not-item' }, { name: 'free', rate: 5 }, { itemId: 'z', unit: 'pc', rate: 0 }]),
  ]);
  const vx = vol.get('x');
  // pc: 45,45,50,45 -> 2 changes; box: 400,420 -> 1 change. Spread pc (50-45)/46.25=0.108, box 20/410=0.049.
  check('B: volatility counts changes between consecutive sales of the same unit', vx && vx.changes === 3, JSON.stringify(vx));
  check('B: volatility spread is the widest (max-min)/avg', vx && vx.spread === 0.108, JSON.stringify(vx));
  check('B: steady price has no changes; cancelled, not-stock and zero-rate lines skipped', vol.get('z').changes === 0 && vol.get('z').spread === 0 && vol.get('y').changes === 0, JSON.stringify([...vol]));
  const vfacts = { ...facts, volatility: new Map([['x', { changes: 2, spread: 0.1 }], ['y', { changes: 2, spread: 0.3 }]]) };
  const vo = (dir) => C.sortItems(list, 'volatility', vfacts, dir).map((i) => i.id).join('');
  check('B: volatility: most changes first, spread breaks ties', vo() === 'yxz', vo());
  check('B: volatility ascending flips it', vo('asc') === 'zxy', vo('asc'));

  // The calculator sheet: whole keypad at every size, bottom sheet when narrow.
  for (const [w, h, mode] of [[360, 640, 'bottom'], [800, 1280, 'center'], [1280, 800, 'center'], [1024, 600, 'center']]) {
    const l = C.calcSheetLayout(w, h);
    check('calc sheet ' + w + 'x' + h + ': ' + mode + ', full keypad, no scroll', l.mode === mode && l.height === C.CALC_SHEET_FULL_H && !l.scroll, JSON.stringify(l));
  }
  const tiny = C.calcSheetLayout(800, 300);
  check('calc sheet in a 300px-tall window scrolls inside, never off screen', tiny.scroll && tiny.height === 268, JSON.stringify(tiny));
  // The calculator: a parser, never eval.
  const cases = [
    ['2+3*4', 14],
    ['(2+3)*4', 20],
    ['540 ÷ 60', 9],
    ['9 × 12', 108],
    ['10 − 2.5', 7.5],
    ['0.1+0.2', 0.3],
    ['200 + 10%', 220],
    ['200 - 10%', 180],
    ['200 × 10%', 20],
    ['50%', 0.5],
    ['-3 + 5', 2],
    ['2700/50000', 0.054],
    ['1,250 + 50', 1300],
    ['.5*4', 2],
  ];
  for (const [e, want] of cases) check('B: calc ' + e + ' = ' + want, C.calc(e) === want, String(C.calc(e)));
  for (const bad of ['', '2+', '1/0', '2**3', 'alert(1)', '(1+2', '1..2', 'process.exit()'])
    check('B: calc refuses ' + JSON.stringify(bad), C.calc(bad) === null, String(C.calc(bad)));
  const calcSrc = fs.readFileSync(path.join(__dirname, '..', 'core', 'src', 'purchasing.ts'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'components', 'Calculator.tsx'), 'utf8');
  check('B: no eval or Function in the calculator', !/\beval\s*\(|new Function/.test(calcSrc));
  const help = fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'pages', 'Help.tsx'), 'utf8');
  check('B: Help tells about the Samsung handwriting keyboard, in both languages', help.includes('Samsung Keyboard to handwriting mode') && help.includes('ಕೈಬರಹ ಮೋಡ್'));
  const inv = fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'pages', 'admin', 'Inventory.tsx'), 'utf8');
  check('B: the product list has no per-place columns, keeps Total and Price', !inv.includes('locs.map((l) => (\n                  <th') && inv.includes("t('stock.total')") && inv.includes('inv-price'));
}
// ================================================================ end purchasing (agent B)

// ================================================================ client feedback: price suggestions, pack change, stock value rows, sales series
{
  const u = (code, perBase, price) => ({ ...C.blankUnit(false), code, label: code, perBase, price });
  // Sugar: base g, Bag = 50000 g at 2850.
  let f = { ...C.blankItemForm(), units: [u('g', '1', ''), u('bag', '50000', '2850'), u('kg', '1000', '')] };
  let s = C.unitSuggestions(f);
  check('F sugar: 1 kg follows the bag, 2850/50000 = 0.057 a g -> 57', s.suggest[2] === 57 && s.rate[2] === 0.057 && s.from[2] === 1, JSON.stringify(s));
  check('F sugar: g follows the bag too (0.06, round2)', s.suggest[0] === 0.06, JSON.stringify(s.suggest));
  check('F sugar: the bag has nothing bigger and its own price: no suggestion', s.suggest[1] === null);
  // Enter 58 for the kg, then add 500 g: 500 g follows the kg, not the bag.
  f = { ...f, units: [...f.units.slice(0, 2), u('kg', '1000', '58'), u('500g', '500', '')] };
  s = C.unitSuggestions(f);
  check('F sugar: kg at 58 -> 500 g suggests 29 (0.058 a g, from the kg)', s.suggest[3] === 29 && s.rate[3] === 0.058 && s.from[3] === 2, JSON.stringify(s));
  check('F sugar: the kg, priced 58, still shows what the bag makes it (57)', s.suggest[2] === 57 && s.from[2] === 1, JSON.stringify(s));
  f = { ...f, units: [...f.units.slice(0, 3), u('500g', '500', '30'), u('250g', '250', '')] };
  s = C.unitSuggestions(f);
  check('F sugar: 500 g at 30 -> 250 g suggests 15 (0.06 a g)', s.suggest[4] === 15 && s.rate[4] === 0.06, JSON.stringify(s));
  check('F sugar: g follows the smallest pack above it (250 g has none, so 500 g): 0.06', s.suggest[0] === 0.06 && s.from[0] === 3, JSON.stringify(s));
  // The shop's Hesara Bele: 30 kg bag at 2500, 1 kg at 130 -> 500 g is 65, not the bag's 41.67.
  const hb = { ...C.blankItemForm(), units: [u('gm', '1', ''), u('30kg', '30000', '2500'), u('Kg', '1000', '130'), u('500g', '500', '')] };
  s = C.unitSuggestions(hb);
  check('F hesara bele: 500 g suggests 65 from the 1 kg, not 41.67 from the bag', s.suggest[3] === 65 && s.from[3] === 2, JSON.stringify(s));
  check('F hesara bele: the order of the units does not matter', C.unitSuggestions({ ...hb, units: [hb.units[0], hb.units[3], hb.units[2], hb.units[1]] }).suggest[1] === 65);
  check('F a typed price that already matches gets no suggestion', C.unitSuggestions({ ...hb, units: [...hb.units.slice(0, 3), u('500g', '500', '65')] }).suggest[3] === null);
  check('F a unit with nothing bigger priced, empty, follows the biggest smaller one', C.unitSuggestions({ ...C.blankItemForm(), units: [u('g', '1', ''), u('kg', '1000', '60'), u('bag', '25000', '')] }).suggest[2] === 1500);
  const fc = { ...C.blankItemForm(), units: [{ ...u('g', '1', ''), cost: '' }, { ...u('bag', '50000', ''), cost: '2700' }, { ...u('kg', '1000', ''), cost: '' }] };
  const sc = C.unitSuggestions(fc, 'cost');
  check('F cost: bag 2700 -> kg cost 54 (same as costsFromUnit)', sc.suggest[2] === 54 && C.costsFromUnit(fc, 1).units[2].cost === '54', JSON.stringify(sc));
  // Saved items carry 0 where nobody has priced a unit: 0 is "not priced", never a reference.
  const zero = C.unitSuggestions({ ...C.blankItemForm(), units: [u('gm', '1', '0'), u('30kg', '30000', '2500'), u('Kg', '1000', '0'), u('500g', '500', '0')] });
  check('F a unit saved at 0 is suggested a price, and is no reference', zero.suggest[2] === 83.33 && zero.suggest[3] === 41.67 && zero.from[3] === 1, JSON.stringify(zero));
  check('F no price anywhere -> no suggestion', C.unitSuggestions({ ...C.blankItemForm(), units: [u('g', '1', ''), u('kg', '1000', '')] }).suggest.every((x) => x === null));

  // Pack size change: Box was 60 pc, now 72; 360 pc in stock.
  const wheel = { units: [{ code: 'pc', perBase: 1 }, { code: 'box', perBase: 60 }] };
  const pc = C.packChange(wheel, u('box', '72', '600'), 360);
  check('F pack change: 60 -> 72, 6 Box -> 5 Box', pc && pc.was === 60 && pc.now === 72 && pc.stock === 360 && pc.wasPacks === 6 && pc.nowPacks === 5, JSON.stringify(pc));
  check('F pack change: unchanged / new / blank -> null', C.packChange(wheel, u('box', '60', ''), 360) === null && C.packChange(wheel, u('crate', '10', ''), 1) === null && C.packChange(wheel, u('box', '', ''), 1) === null);
  check('F pack change: no stock known -> was/now only', (() => { const x = C.packChange(wheel, u('box', '72', ''), undefined); return x && x.stock === undefined && x.now === 72; })());

  // Stock value rows add up to the Home tile's sum.
  const items = [
    { id: 'a', nameEn: 'Sugar', nameKn: 'ಸಕ್ಕರೆ', active: true, units: [{ code: 'g', perBase: 1, price: 0.06, cost: 0.054 }, { code: 'kg', perBase: 1000, price: 60 }], defaultUnit: 'kg' },
    { id: 'b', nameEn: 'Soap', nameKn: 'ಸೋಪ್', active: true, units: [{ code: 'pc', perBase: 1, price: 10, cost: 9.1 }] },
    { id: 'c', nameEn: 'Salt', nameKn: 'ಉಪ್ಪು', active: true, units: [{ code: 'pc', perBase: 1, price: 20 }] },
    { id: 'd', nameEn: 'Old', nameKn: '', active: false, units: [{ code: 'pc', perBase: 1, price: 1, cost: 0.33 }] },
  ];
  const stock = [
    { itemId: 'a', locationId: 'shop', qty: 12500 },
    { itemId: 'a', locationId: 'g1', qty: 50000 },
    { itemId: 'b', locationId: 'shop', qty: 37 },
    { itemId: 'b', locationId: 'g1', qty: -3 },
    { itemId: 'c', locationId: 'shop', qty: 5 },
    { itemId: 'd', locationId: 'g1', qty: 7 },
  ];
  const tile = (() => { const held = new Map(); for (const x of stock) if (x.qty > 0) held.set(x.itemId, (held.get(x.itemId) ?? 0) + x.qty); let sum = 0; for (const i of items) sum += (i.units[0]?.cost ?? 0) * (held.get(i.id) ?? 0); return sum; })();
  const v = C.stockValueRows(items, stock);
  check('F stock value: total equals the tile exactly', v.total === tile, v.total + ' vs ' + tile);
  check('F stock value: rows add up to the tile (to paise)', Math.abs(v.rows.reduce((a, r) => a + r.value, 0) - tile) < 0.01);
  check('F stock value: sugar 62.5 kg at 54 = 3375, first', v.rows[0].itemId === 'a' && v.rows[0].qty === 62.5 && v.rows[0].unit === 'kg' && v.rows[0].unitCost === 54 && v.rows[0].value === 3375, JSON.stringify(v.rows[0]));
  check('F stock value: salt flagged no cost', v.noCost === 1 && v.rows.find((r) => r.itemId === 'c').noCost);
  check('F stock value: one place only', C.stockValueRows(items, stock, 'shop').rows.length === 3 && C.stockValueRows(items, stock, 'shop').total === 12500 * 0.054 + 37 * 9.1);

  // Sales series: buckets in IST.
  const now = Date.parse('2026-11-15T12:00:00+05:30');
  const line = (itemId, amount, baseQty, state = 'typed') => ({ i: 0, name: '', qty: 1, rate: amount, amount, state, itemId, baseQty });
  const bills = [
    { at: '2026-11-14T18:40:00.000Z', total: 100, lines: [line('a', 60, 1000), line('b', 40, 4)] }, // 15 Nov 00:10 IST
    { at: '2026-11-14T18:20:00.000Z', total: 50, lines: [line('a', 50, 800)] }, // 14 Nov 23:50 IST
    { at: '2026-11-15T05:00:00.000Z', total: 30, cancelled: true, lines: [line('a', 30, 500)] },
    { at: '2026-11-15T06:00:00.000Z', total: 70, lines: [line('a', 20, 0, 'to-confirm'), line('', 30, 0, 'not-item'), line('a', 20, 300)] },
    { at: '2026-09-02T06:00:00.000Z', total: 999, lines: [line('a', 999, 9000)] },
  ];
  const day = C.salesSeries(bills, 'day', undefined, now);
  check('F series day: 30 buckets ending today', day.length === 30 && day[29].key === '2026-11-15' && day[0].key === '2026-10-17', day[0].key + '..' + day[29].key);
  check('F series day: IST midnight split, cancelled left out', day[29].amount === 170 && day[29].count === 2 && day[28].amount === 50, JSON.stringify(day.slice(28)));
  const dayA = C.salesSeries(bills, 'day', 'a', now);
  check('F series item: linked lines only', dayA[29].amount === 80 && dayA[29].qty === 1300 && dayA[29].count === 2 && dayA[28].qty === 800, JSON.stringify(dayA.slice(28)));
  const mon = C.salesSeries(bills, 'month', 'a', now);
  check('F series month: 12 months Dec..Nov', mon.length === 12 && mon[0].key === '2025-12' && mon[11].key === '2026-11', mon.map((p) => p.key).join(','));
  check('F series month: Sep and Nov', mon[9].amount === 999 && mon[11].amount === 130 && mon[11].qty === 2100, JSON.stringify(mon.slice(9)));
  // Range windows, like a bank statement.
  const k1 = C.seriesKeys('day', now, '2026-10-01');
  check('F window: 30 days from 1 Oct is 1-30 Oct', k1.length === 30 && k1[0] === '2026-10-01' && k1[29] === '2026-10-30', k1[0] + '..' + k1[29]);
  check('F window: a start too late ends today', C.seriesKeys('day', now, '2026-11-10')[29] === '2026-11-15' && C.seriesKeys('day', now, '2027-01-01')[29] === '2026-11-15');
  const m1 = C.seriesKeys('month', now, '2025-03');
  check('F window: 12 months from Mar 2025', m1[0] === '2025-03' && m1[11] === '2026-02', m1.join(','));
  check('F window: a day as month start uses its month', C.seriesKeys('month', now, '2025-03-17')[0] === '2025-03');
  check('F window: bad start -> latest', C.seriesKeys('day', now, 'junk')[29] === '2026-11-15');
  check('F step: back 30 days', C.stepWindow('day', '2026-10-01', -1, now) === '2026-09-01');
  check('F step: forward stops at the latest window, then null', C.stepWindow('day', '2026-10-01', 1, now) === '2026-10-17' && C.stepWindow('day', '2026-10-17', 1, now) === null);
  check('F step: months', C.stepWindow('month', '2024-01', 1, now) === '2025-01' && C.stepWindow('month', '2025-12', 1, now) === null);
  check('F series with start: Sep window has the Sep bill', C.salesSeries(bills, 'month', 'a', now, '2026-01').find((p) => p.key === '2026-09').amount === 999);
  // Several bars together.
  const bills2 = bills.map((b, n) => ({ ...b, no: n + 1 }));
  const d2 = C.salesDetails(bills2, 'day', ['2026-11-14', '2026-11-15']);
  check('F details all: two days combined', d2.amount === 220 && d2.bills === 3 && d2.rows.length === 3, JSON.stringify(d2));
  check('F details all: items biggest first, linked only', d2.items[0].itemId === 'a' && d2.items[0].amount === 130 && d2.items[0].qty === 2100 && d2.items[1].itemId === 'b', JSON.stringify(d2.items));
  const d1 = C.salesDetails(bills2, 'day', ['2026-11-15']);
  check('F details all: one day', d1.amount === 170 && d1.bills === 2);
  const da = C.salesDetails(bills2, 'day', ['2026-11-14', '2026-11-15'], 'a');
  check('F details item: its lines only, newest first', da.amount === 130 && da.qty === 2100 && da.rows.length === 3 && da.bills === 3 && da.rows[0].billNo === 4, JSON.stringify(da.rows));
  const dm = C.salesDetails(bills2, 'month', ['2026-09', '2026-11'], 'a');
  check('F details months combined', dm.amount === 1129 && dm.qty === 11100, JSON.stringify(dm));
  check('F details: junk keys ignored', C.salesDetails(bills2, 'day', ['x', '2026-11']).amount === 0);
  check('F keyRange: IST', C.keyRange('day', '2026-11-15').from === '2026-11-14T18:30:00.000Z' && C.keyRange('month', '2026-11').to === '2026-11-30T18:30:00.000Z');
  // Profit and loss: cost = the line's unit cost (or base cost x size) x qty, as salesByItem.
  const cat = new Map([
    ['a', { units: [{ code: 'g', perBase: 1, cost: 0.05 }, { code: 'kg', perBase: 1000, cost: 52 }] }],
    ['b', { units: [{ code: 'pc', perBase: 1 }] }],
    ['l', { units: [{ code: 'pc', perBase: 1, cost: 15 }] }],
  ]);
  check('F lineCost: unit cost x qty', C.lineCost(cat.get('a'), { unit: 'kg', qty: 2, baseQty: 2000 }) === 104);
  check('F lineCost: base cost x base qty without a unit', C.lineCost(cat.get('a'), { qty: 1, baseQty: 300 }) === 15);
  check('F lineCost: no cost -> null', C.lineCost(cat.get('b'), { unit: 'pc', qty: 4, baseQty: 4 }) === null && C.lineCost(undefined, { qty: 1, baseQty: 1 }) === null);
  check('F profitOf: margin %', JSON.stringify(C.profitOf(200, 150)) === '{"profit":50,"margin":25}' && C.profitOf(0, 0).margin === null);
  check('F profitOf: loss', C.profitOf(100, 130).profit === -30 && C.profitOf(100, 130).margin === -30);
  const pb = [
    { no: 1, at: '2026-11-15T05:00:00.000Z', total: 210, lines: [line('a', 120, 2000), line('b', 40, 4), line('', 50, 0, 'not-item')] },
    { no: 2, at: '2026-11-15T06:00:00.000Z', total: 30, lines: [{ ...line('l', 30, 3), unit: 'pc', qty: 3 }] },
  ];
  pb[0].lines[0] = { ...pb[0].lines[0], unit: 'kg', qty: 2 };
  const pd = C.salesDetails(pb, 'day', ['2026-11-15'], undefined, cat);
  check('F profit all: sales cover the bills, profit only costed lines', pd.amount === 240 && pd.linkedSales === 190 && pd.costedSales === 150 && pd.cost === 149 && pd.profit === 1, JSON.stringify(pd));
  check('F profit all: no-cost item counted and flagged', pd.noCostItems === 1 && pd.items.find((r) => r.itemId === 'b').cost === null && pd.items.find((r) => r.itemId === 'b').profit === null);
  check('F profit all: per item profit and loss', pd.items.find((r) => r.itemId === 'a').profit === 16 && pd.items.find((r) => r.itemId === 'l').profit === -15, JSON.stringify(pd.items));
  check('F profit all: margin of costed sales', pd.margin === 0.7, String(pd.margin));
  const pl = C.salesDetails(pb, 'day', ['2026-11-15'], 'l', cat);
  check('F loss item: line cost, loss, negative margin', pl.cost === 45 && pl.profit === -15 && pl.margin === -50 && pl.rows[0].cost === 45 && pl.rows[0].profit === -15, JSON.stringify(pl));
  const pn = C.salesDetails(pb, 'day', ['2026-11-15'], 'b', cat);
  check('F no-cost item: profit 0 of nothing, flagged', pn.costedSales === 0 && pn.margin === null && pn.noCostItems === 1 && pn.rows[0].cost === null);
  const ps = C.salesSeries(pb, 'day', undefined, now, undefined, cat);
  check('F series profit per bar', ps[29].profit === 1 && ps[29].cost === 149 && ps[29].costedSales === 150, JSON.stringify(ps[29]));
  check('F series without a catalogue: no profit', C.salesSeries(pb, 'day', undefined, now)[29].profit === 0);
}

// ---------------------------------------------------------------- 2026-12-13: order totals, fill in later, groups, sold to
{
  check('order line: 46080 for 2 is 23040 each', C.costFromTotal('46080', '2') === '23040');
  check('order line: no quantity, no cost from the total', C.costFromTotal('100', '') === null && C.costFromTotal('', '2') === null && C.costFromTotal('100', '0') === null);
  check('order line: thirds keep four places', C.costFromTotal('1000', '3') === '333.3333');
  check('order line: the total is quantity x cost', C.lineTotal({ qty: '2', cost: '23040' }) === '46080');
  check('order line: a typed total shows as typed', C.lineTotal({ qty: '3', cost: '333.3333', total: '1000' }) === '1000');
  check('order line: blank when there is nothing to multiply', C.lineTotal({ qty: '', cost: '5' }) === '');

  const f = { ...C.blankItemForm(), nameEn: 'Mystery soap' };
  const later = C.checkItem(C.formToLaterInput(f));
  check('fill in later: a name alone saves', later.ok, JSON.stringify(later));
  check('fill in later: as pc at 0, marked to come back to', later.ok && later.value.units[0].code === 'pc' && later.value.units[0].price === 0 && later.value.needsDetails === true, JSON.stringify(later.value));
  check('fill in later: an ordinary save still refuses it', !C.checkItem(C.formToInput(f)).ok);
  const f2 = {
    ...C.blankItemForm(),
    nameEn: 'Baba',
    units: [{ ...C.blankUnit(true), code: 'pc', price: '' }, { ...C.blankUnit(false), code: 'box', perBase: '144', price: '' }, { ...C.blankUnit(false), code: '', perBase: '' }],
  };
  const later2 = C.checkItem(C.formToLaterInput(f2));
  check('fill in later: what was typed is kept, a half unit left off', later2.ok && later2.value.units.map((u) => u.code + u.perBase).join() === 'pc1,box144', JSON.stringify(later2));
  const whole = C.checkItem(C.formToInput({ ...f, units: [{ ...C.blankUnit(true), code: 'pc', price: '10' }] }));
  check('fill in later: an ordinary save carries no mark', whole.ok && !('needsDetails' in whole.value), JSON.stringify(whole));
  check('fill in later: still needs a name', !C.checkItem(C.formToLaterInput(C.blankItemForm())).ok);

  // On an item saved before (2026-12-24): the shop's Akki Nuchhu, a Kg just added with no price yet.
  const nuchhu = {
    id: 'it_n', nameEn: 'Akki Nuchhu 55rs', nameKn: 'ಅಕ್ಕಿ ನುಚ್ಚು 55rs', active: true, updatedAt: '', aliases: [], racks: {}, defaultUnit: 'Bag',
    units: [{ code: 'Gm', label: 'Gm', labelKn: '', perBase: 1, price: 0.05 }, { code: 'Bag', label: 'Bag', labelKn: '', perBase: 50000, price: 2400, cost: 2300, barcodes: ['8909081007804'] }],
  };
  const nf = C.itemToForm(nuchhu);
  const withKg = { ...nf, sellUnit: 'Kg', units: [...nf.units, { ...C.blankUnit(false), code: 'Kg', label: 'Kg', perBase: '1000' }] };
  check('later, a saved item: an ordinary save asks for the price', !C.checkItem(C.formToInput(withKg)).ok);
  const kg = C.checkItem(C.formToLaterInput(withKg, undefined, nuchhu));
  check('later, a saved item: it saves, the new unit at 0, marked', kg.ok && kg.value.needsDetails === true && kg.value.sellUnit === 'Kg'
    && kg.value.units.map((u) => u.code + '/' + u.perBase + '/' + u.price).join() === 'Gm/1/0.05,Bag/50000/2400,Kg/1000/0', JSON.stringify(kg));
  const emptied = { ...nf, units: nf.units.map((u) => ({ ...u, code: u.code === 'Bag' ? '' : u.code, price: '', perBase: u.code === 'Bag' ? '' : u.perBase })) };
  const kept = C.checkItem(C.formToLaterInput(emptied, undefined, nuchhu));
  check('later, a saved item: emptied boxes keep what was saved, no unit is lost', kept.ok
    && kept.value.units.map((u) => u.code + '/' + u.perBase + '/' + u.price).join() === 'Gm/1/0.05,Bag/50000/2400'
    && kept.value.units[1].cost === 2300 && kept.value.units[1].barcodes.join() === '8909081007804', JSON.stringify(kept));
  const gone = C.checkItem(C.formToLaterInput({ ...nf, defaultUnit: '', units: [nf.units[0], { ...C.blankUnit(false), code: '' }, { ...C.blankUnit(false), code: '' }] }, undefined, nuchhu));
  check('later, a saved item: a unit taken off does not come back', gone.ok && gone.value.units.map((u) => u.code).join() === 'Gm', JSON.stringify(gone));
  const typed = C.checkItem(C.formToLaterInput({ ...nf, units: nf.units.map((u) => ({ ...u, price: u.code === 'Bag' ? '2500' : '0' })) }, undefined, nuchhu));
  check('later, a saved item: a price typed counts, 0 too', typed.ok && typed.value.units.map((u) => u.price).join() === '0,2500', JSON.stringify(typed));
  const itemPage = fs.readFileSync(require('node:path').join(__dirname, '..', 'web/src/pages/admin/InventoryItem.tsx'), 'utf8');
  check('later: the button is on every item, and knows the saved one', !itemPage.includes('(!item || item.needsDetails) &&') && itemPage.includes('formToLaterInput(withPendingAlias(form, pendingAlias), active, item)'));

  check('groups: by the whole name', C.categoryMatches('Biscuits', 'biscuits'));
  check('groups: or three letters at its start', C.categoryMatches('Biscuits', 'Bis') && !C.categoryMatches('Biscuits', 'bi'));
  check('groups: not from the middle', !C.categoryMatches('Biscuits', 'cuit'));
  check('groups: no group, no match', !C.categoryMatches(undefined, 'bis'));

  check('sold to: the bill in a sale\'s ref', C.billNoOfRef('bill 351 line 4') === 351 && C.billNoOfRef('order 12') === null && C.billNoOfRef(undefined) === null);
}

// ---------------------------------------------------------------- 2026-12-21: units kept out of billing, orders in the default unit, sharing
{
  const unit = (code, perBase, price, extra = {}) => ({ code, label: code, labelKn: '', perBase, price, ...extra });
  const svt = { id: 'i_svt', nameEn: 'SVT 1kg', nameKn: '', defaultUnit: 'Box', sellUnit: 'Piece', aliases: [], racks: {}, active: true, updatedAt: '', units: [unit('Piece', 1, 155), unit('Box', 10, 1510, { hideInBilling: true })] };
  const ok = C.checkItem(svt);
  check('hidden from billing: checkItem keeps the flag', ok.ok && ok.value.units[1].hideInBilling === true && !('hideInBilling' in ok.value.units[0]), JSON.stringify(ok.value && ok.value.units));
  const odd = C.checkItem({ ...svt, units: [unit('Piece', 1, 155, { hideInBilling: 'yes' }), unit('Box', 10, 1510, { hideInBilling: false })] });
  check('hidden from billing: only a real true hides a unit', odd.ok && odd.value.units.every((u) => !('hideInBilling' in u)), JSON.stringify(odd.value && odd.value.units));
  const f = C.itemToForm(svt);
  check('hidden from billing: the form shows it unticked, the rest ticked', f.units[1].hideInBilling === true && !f.units[0].hideInBilling);
  const back = C.formToInput(f);
  check('hidden from billing: saved back from the form', back.units[1].hideInBilling === true && !('hideInBilling' in back.units[0]), JSON.stringify(back.units));
  const shown = C.formToInput({ ...f, units: f.units.map((u) => ({ ...u, hideInBilling: false })) });
  check('hidden from billing: ticking it again shows it', shown.units.every((u) => !('hideInBilling' in u)));
  check('hidden from billing: a quick price change keeps it', C.quickPriceInput(svt, 0, '160').units[1].hideInBilling === true);
  check('hidden from billing: "fill in later" keeps it', C.formToLaterInput(f).units[1].hideInBilling === true);

  // A purchase order line in the item's default unit: 5 Bag of sugar is 250 Kg, ₹2770 a Bag is ₹55.4 a Kg.
  const sugar = { defaultUnit: 'Kg', units: [unit('gm', 1, 0.06), unit('Kg', 1000, 58), unit('Bag', 50000, 2850)] };
  const d = C.inDefaultUnit(sugar, 'Bag', 5, 2770);
  check('order line: 5 Bag is 250 Kg at ₹55.4 a Kg', d && d.qty === 250 && d.unit.code === 'Kg' && d.cost === 55.4, JSON.stringify(d));
  check('order line: nothing when ordered in the default unit', C.inDefaultUnit(sugar, 'Kg', 5, 58) === null && C.inDefaultUnit(sugar, 'kg', 5) === null);
  check('order line: a smaller unit too (500 gm = 0.5 Kg)', C.inDefaultUnit(sugar, 'gm', 500, 0.06).qty === 0.5);
  check('order line: no cost, no rate', C.inDefaultUnit(sugar, 'Bag', 2).cost === null && C.inDefaultUnit(sugar, 'Bag', 2, 0).cost === null);
  check('order line: no default chosen reads the first unit', C.inDefaultUnit({ units: sugar.units }, 'Bag', 5, 2770).qty === 250000 && C.inDefaultUnit({ units: sugar.units }, 'Bag', 5, 2770).cost === 0.0554);
  check('order line: an unknown unit or no quantity says nothing', C.inDefaultUnit(sugar, 'Crate', 5) === null && C.inDefaultUnit(sugar, 'Bag', 0) === null);
  // ... in the unit it is SOLD in, not the stock unit (the shop's asking).
  const baba = { defaultUnit: 'Box', sellUnit: 'Pkt', units: [unit('Pkt', 1, 265), unit('Kat', 3, 789), unit('Box', 80, 23500)] };
  const b = C.inSellUnit(baba, 'Box', 2, 20000);
  check('order line: 2 Box of Baba is 160 Pkt at ₹250 a Pkt, not the stock unit', b && b.qty === 160 && b.unit.code === 'Pkt' && b.cost === 250, JSON.stringify(b));
  check('order line: ordered in the selling unit says nothing', C.inSellUnit(baba, 'pkt', 10, 250) === null);
  check('order line: a Kat is 3 Pkt', C.inSellUnit(baba, 'Kat', 1, 750).qty === 3 && C.inSellUnit(baba, 'Kat', 1, 750).cost === 250);
  check('order line: no selling unit set: the default unit', C.inSellUnit({ defaultUnit: 'Kg', units: sugar.units }, 'Bag', 5, 2770).unit.code === 'Kg');
  check('order line: a selling unit that is gone: the default unit', C.inSellUnit({ ...sugar, sellUnit: 'Tin' }, 'Bag', 5, 2770).unit.code === 'Kg');

  // WhatsApp and the shared text.
  check('WhatsApp number: ten digits get 91', C.waPhone('98860 12345') === '919886012345' && C.waPhone('+91 98860-12345') === '919886012345' && C.waPhone('098860 12345') === '919886012345');
  check('WhatsApp number: none or too short is no number', C.waPhone('') === '' && C.waPhone(undefined) === '' && C.waPhone('12345') === '');
  check('WhatsApp link in a browser: wa.me with the chat', C.whatsappUrl('9886012345', 'a b&c', false) === 'https://wa.me/919886012345?text=a%20b%26c', C.whatsappUrl('9886012345', 'a b&c', false));
  check('WhatsApp link in the app: whatsapp://', C.whatsappUrl('9886012345', 'hi', true) === 'whatsapp://send?phone=919886012345&text=hi', C.whatsappUrl('9886012345', 'hi', true));
  check('WhatsApp link with no phone: the chooser', C.whatsappUrl('', 'hi', true) === 'whatsapp://send?text=hi' && C.whatsappUrl(undefined, 'hi', false) === 'https://wa.me/?text=hi');
  check('share date: a day and a time in India', C.shareDate('2026-12-24') === '24-12-2026' && C.shareDate('2026-12-20T20:00:00.000Z') === '21-12-2026' && C.shareDate('soon') === 'soon');
  const en = (a) => a;
  const kn = (_a, b) => b;
  const order = { no: 12, at: '2026-12-21T05:00:00.000Z', expectedOn: '2026-12-24', lines: [{ name: 'Sugar', qty: 5, unit: 'Bag' }, { name: 'Parle-G', qty: 10, unit: 'Box' }], total: 14350 };
  const t = C.orderShareText(order, en);
  check('order text: number, date, expected, a line each, total', t === 'Order #12 · 21-12-2026\nExpected: 24-12-2026\n\nSugar — 5 Bag\nParle-G — 10 Box\n\nTotal: ₹14350', JSON.stringify(t));
  const t2 = C.orderShareText({ ...order, expectedOn: undefined, total: 0 }, en);
  check('order text: no expected date, no cost known: neither line', t2 === 'Order #12 · 21-12-2026\n\nSugar — 5 Bag\nParle-G — 10 Box', JSON.stringify(t2));
  check('order text in Kannada', C.orderShareText(order, kn).startsWith('ಆರ್ಡರ್ #12 · 21-12-2026\nನಿರೀಕ್ಷೆ: 24-12-2026') && C.orderShareText(order, kn).endsWith('ಒಟ್ಟು: ₹14350'));
  // 2026-12-21: the vendor sees each line's price when one was typed; the carrier never sees where a line goes.
  const priced = C.orderShareText({ no: 27, at: '2026-12-21T05:00:00.000Z', lines: [{ name: 'Wheel Soap 10Rs', qty: 1, unit: 'Box', cost: 370 }, { name: 'Sugar', qty: 10, unit: 'Bag', cost: 2800 }, { name: 'Salt', qty: 2, unit: 'Bag', cost: 0 }], total: 28370 }, en);
  check('order text: each line with its price when typed, none when not', priced === 'Order #27 · 21-12-2026\n\nWheel Soap 10Rs — 1 Box × ₹370 = ₹370\nSugar — 10 Bag × ₹2800 = ₹28000\nSalt — 2 Bag\n\nTotal: ₹28370', JSON.stringify(priced));
  check('order line: paise kept', C.orderLineText({ name: 'Oil', qty: 3, unit: 'L', cost: 142.5 }) === 'Oil — 3 L × ₹142.50 = ₹427.50', C.orderLineText({ name: 'Oil', qty: 3, unit: 'L', cost: 142.5 }));
  const g = C.goodsShareText({ date: '2026-12-21', vehicleNo: 'KA 01 AB 1234', lines: [{ name: 'Sugar', qty: 5, unit: 'Bag', from: 'Sri Ram Traders' }, { name: 'Rice', qty: 2, unit: 'Bag', from: 'Mahesh Agencies' }, { name: 'Parle-G', qty: 10, unit: 'Box', from: 'Sri Ram Traders' }] }, en);
  check('goods text: day and vehicle, then by supplier, no rack or place', g === 'Goods to bring · 21-12-2026 · KA 01 AB 1234\n\nFrom Sri Ram Traders:\nSugar — 5 Bag\nParle-G — 10 Box\n\nFrom Mahesh Agencies:\nRice — 2 Bag', JSON.stringify(g));
  check('the arrival share never says where a line goes', !/→/.test(fs.readFileSync(path.join(__dirname, '..', 'core', 'src', 'share.ts'), 'utf8')) && !/storeIn\[[^\]]*\][^\n]*\n?[^\n]*\bto:/.test(fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'roles', 'admin', 'Arrivals.tsx'), 'utf8')));
  check('the order card sends each line\'s cost', /unit: unitWord\(l\.itemId, l\.unit\), cost: l\.cost \}/.test(fs.readFileSync(path.join(__dirname, '..', 'web', 'src', 'roles', 'admin', 'Buying.tsx'), 'utf8')));
  check('goods text: no supplier known, just the lines', C.goodsShareText({ lines: [{ name: 'Sugar', qty: 5, unit: 'Bag' }] }, en) === 'Goods to bring\n\nSugar — 5 Bag');
  // The screens use them.
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'web', 'src', ...p), 'utf8');
  check('the order card shares the order', /<ShareButtons\s+testId="order-share"/.test(read('roles', 'admin', 'Buying.tsx')) && /orderShareText\(/.test(read('roles', 'admin', 'Buying.tsx')));
  check('carrier trips and loads share their goods', /goodsShareText\(/.test(read('roles', 'admin', 'Carriers.tsx')) && /goodsShareText\(/.test(read('roles', 'admin', 'Arrivals.tsx')));
  check('the app opens whatsapp:// in place, a browser wa.me in a new tab', /whatsappUrl\(phone, text, app\)/.test(read('lib', 'share.ts')) && /const app = inApp\(\)/.test(read('lib', 'share.ts')));
  check('a saved order\'s prices can be typed after the goods came', /data-edit-prices/.test(read('roles', 'admin', 'Buying.tsx')) && /'\/admin\/purchases\/' \+ p\.id \+ '\/costs'/.test(read('roles', 'admin', 'Buying.tsx')));
  check('the order line shows the selling unit', /inSellUnit\(\{ \.\.\.it, sellUnit: sellUnits\[it\.id\]/.test(read('roles', 'admin', 'Buying.tsx')) && /'\/admin\/sell-units'/.test(read('roles', 'admin', 'Buying.tsx')) && !/bi\('each', 'ಒಂದಕ್ಕೆ'\)/.test(read('roles', 'admin', 'Buying.tsx')));
  check('the item editor has "Show in billing" per unit', /hideInBilling: !e\.target\.checked/.test(read('pages', 'admin', 'InventoryItem.tsx')) && read('pages', 'admin', 'InventoryItem.tsx').includes("bi('Show in billing', 'ಬಿಲ್ಲಿಂಗ್‌ನಲ್ಲಿ ತೋರಿಸಿ')"));
}

ledger()
  .catch((err) => {
    failed++;
    console.log('FAIL ledger tests threw: ' + err.stack);
  })
  .finally(() => {
    console.log('unittest: ' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
  });
