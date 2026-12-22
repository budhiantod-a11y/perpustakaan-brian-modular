// ═══════════════════════════════════════════════════════════════════════════
// shopee.js — Logic tab Shopee (pesanan Shopee → sale). Spec: docs/SHOPEE_SPEC.md
// Tanpa DOM (tab di render.js, modal di shopee-ui.js). Fungsi di sini tidak mengubah state.
// ═══════════════════════════════════════════════════════════════════════════
import { totalStock, fifoSim } from './fifo.js';

// Status Shopee → perlakuan di app (tabel "Status pesanan Shopee" di spec)
export const RECORDABLE = ['READY_TO_SHIP', 'PROCESSED', 'RETRY_SHIP', 'SHIPPED', 'TO_CONFIRM_RECEIVE', 'COMPLETED'];
const HIDDEN = ['UNPAID', 'CANCELLED'];
const HELD   = ['IN_CANCEL', 'TO_RETURN'];

export const listingKey = l => `${l.itemId}_${l.modelId || 0}`;

// Konvensi catatan owner: reguler → "shopee", instan/sameday → "shopee instan/sameday"
export const noteFor = carrier => /instant|sameday/i.test(carrier || '') ? 'shopee instan/sameday' : 'shopee';

export const dateOf = o => (o.shipTime || '').slice(0, 10);

export const lastPulled = orders => orders.reduce((m, o) => o.pulledAt > m ? o.pulledAt : m, '');

const sameId = (a, b) => String(a) === String(b);
const findBook = (books, id) => books.find(b => sameId(b.id, id));

// ── Saran buku dari nama listing (bukan otomatis; owner yang memutuskan) ─────
const STOPWORDS = new Set(['buku', 'anak', 'paket', 'original', 'ori', 'dan', 'untuk', 'yang', 'dengan', 'isi', 'pcs', 'murah', 'import', 'impor']);
const words = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')
  .filter(w => w.length >= 2 && !STOPWORDS.has(w));

// Kata dari nama variasi berbobot 3: variasi yang menentukan buku mana
// (mis. listing "Touch and Feel" variasi "Hewan Peliharaan").
export function suggestBooks(itemName, modelName, books, n = 3) {
  const itemW = new Set(words(itemName)), modelW = new Set(words(modelName));
  if (!itemW.size && !modelW.size) return [];
  return books
    .map(b => {
      const bw = new Set(words(b.title));
      let score = 0, hit = 0;
      bw.forEach(w => {
        if (modelW.has(w)) { score += 3; hit++; }
        else if (itemW.has(w)) { score += 1; hit++; }
      });
      return { book: b, score, extra: bw.size - hit };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || a.extra - b.extra)
    .slice(0, n)
    .map(x => x.book);
}

// ── Satu pesanan → buku yang akan dipotong (mapping × qty, buku sama digabung) ──
function resolveLines(o, mapByKey) {
  const merged = new Map();
  const lines = o.lines.map(l => {
    const m = mapByKey.get(listingKey(l));
    if (m) m.books.forEach(b => {
      const k = String(b.bookId);
      merged.set(k, { bookId: b.bookId, qty: (merged.get(k)?.qty || 0) + b.qty * l.qty });
    });
    return { ...l, key: listingKey(l), mapped: m ? m.books : null };
  });
  return { lines, books: [...merged.values()] };
}

// ── Penyesuaian Pesanan (refund/koreksi setelah dana cair) ───────────────────
// Beres kalau total refund di Retur = potongannya, atau owner menandai beres untuk nominal itu
// (nominal berubah lagi → muncul lagi). Return null kalau tidak ada / sudah beres.
export function openAdjustment(o, link, sale) {
  const adj = o.adjustment || 0;
  if (!adj || link.adjDone === adj) return null;
  const refunded = (sale?.returLog || []).reduce((s, r) => s + (Number(r.refundAmount) || 0), 0);
  if (Math.round(refunded + adj) === 0) return null;
  return { amount: adj, refunded };
}

export const markAdjustmentDone = (links, orderSn, amount) =>
  links.map(l => l.orderSn === orderSn ? { ...l, adjDone: amount } : l);

// ── View lengkap tab Shopee ──────────────────────────────────────────────────
// Stok disimulasikan urut tanggal kirim terlama dulu (pesanan terbaru yang gak kebagian),
// pakai salinan batch — data asli tidak disentuh.
export function buildView({ orders, links, map, books, sales, from }) {
  // Link dianggap berlaku hanya kalau sale-nya masih ada. Sale dihapus di Penjualan →
  // pesanan muncul lagi sebagai belum dicatat (bisa dicatat ulang).
  const saleById = new Map(sales.map(s => [String(s.id), s]));
  const linkBySn = new Map(links.filter(l => saleById.has(String(l.saleId))).map(l => [l.orderSn, l]));
  const mapByKey = new Map(map.map(m => [m.listingKey, m]));

  const needCheck = [];
  const pending = [];
  for (const o of orders) {
    const link = linkBySn.get(o.orderSn);
    if (link) {
      if (HELD.includes(o.status) || o.status === 'CANCELLED') needCheck.push({ o, link, reason: 'batal' });
      else if (!RECORDABLE.includes(o.status)) needCheck.push({ o, link, reason: 'status' });
      else if (o.netFinal && o.netIncome !== null && o.netIncome !== link.netRecorded) needCheck.push({ o, link, reason: 'selisih' });
      const sale = saleById.get(String(link.saleId));
      const adj = openAdjustment(o, link, sale);
      if (adj) needCheck.push({ o, link, reason: 'penyesuaian', adj, sale });
      continue;
    }
    if (HIDDEN.includes(o.status)) continue;
    const d = dateOf(o) || (o.createTime || '').slice(0, 10);
    if (d && d < from) continue;
    if (!RECORDABLE.includes(o.status) && !HELD.includes(o.status)) { needCheck.push({ o, link: null, reason: 'status' }); continue; }
    pending.push({ o, ...resolveLines(o, mapByKey) });
  }

  // Urut: tanggal kirim terlama dulu; yang belum dikirim paling akhir
  const sortKey = p => (dateOf(p.o) || '9999') + ' ' + (p.o.shipTime || p.o.createTime);
  pending.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

  // Simulasi stok di salinan batch
  const sim = new Map();
  const simBook = b => {
    if (!sim.has(String(b.id))) sim.set(String(b.id), { ...b, batches: b.batches.map(bt => ({ ...bt })) });
    return sim.get(String(b.id));
  };

  for (const p of pending) {
    p.note = noteFor(p.o.shippingCarrier);
    p.hpp = 0; p.shortages = []; p.missing = [];
    if (HELD.includes(p.o.status)) { p.state = 'held'; continue; }
    if (p.lines.some(l => !l.mapped)) { p.state = 'unmapped'; continue; }
    if (p.o.netIncome === null) { p.state = 'nonet'; continue; }
    for (const it of p.books) {
      const b = findBook(books, it.bookId);
      if (!b) { p.missing.push(it.bookId); continue; }
      const have = totalStock(simBook(b));
      if (have < it.qty) p.shortages.push({ bookId: b.id, title: b.title, need: it.qty, have, short: it.qty - have });
    }
    if (p.missing.length) { p.state = 'missingbook'; continue; }
    if (p.shortages.length) { p.state = 'short'; continue; }
    for (const it of p.books) {
      const sb = simBook(findBook(books, it.bookId));
      const r = fifoSim(sb, it.qty);
      p.hpp += r.cogs;
      r.details.forEach(dt => { sb.batches.find(bt => sameId(bt.id, dt.batchId)).remaining -= dt.qty; });
    }
    p.state = 'ready';
  }

  // Listing belum dipetakan (dari pesanan yang belum dicatat, bukan yang ditahan)
  const unmappedByKey = new Map();
  for (const p of pending) {
    if (p.state === 'held') continue;
    for (const l of p.lines) {
      if (l.mapped) continue;
      const u = unmappedByKey.get(l.key) || { key: l.key, itemName: l.itemName, modelName: l.modelName, orderSns: new Set(), qty: 0 };
      u.orderSns.add(p.o.orderSn); u.qty += l.qty;
      unmappedByKey.set(l.key, u);
    }
  }
  const unmapped = [...unmappedByKey.values()]
    .map(u => ({ key: u.key, itemName: u.itemName, modelName: u.modelName, orderCount: u.orderSns.size, qty: u.qty,
                 suggestions: suggestBooks(u.itemName, u.modelName, books) }))
    .sort((a, b) => b.orderCount - a.orderCount || a.itemName.localeCompare(b.itemName));

  // Kelompok per tanggal kirim
  const groups = [];
  for (const p of pending) {
    const d = dateOf(p.o);
    let g = groups[groups.length - 1];
    if (!g || g.date !== d) { g = { date: d, items: [] }; groups.push(g); }
    g.items.push(p);
  }

  // Sale shopee manual sejak tanggal mulai → risiko dobel catat
  const linkedSaleIds = new Set([...linkBySn.values()].map(l => String(l.saleId)));
  const manualSince = sales.filter(s => /shopee/i.test(s.note || '') && s.date >= from && !linkedSaleIds.has(String(s.id))).length;

  // Berapa pesanan belum dicatat yang memakai tiap listing (untuk info di modal)
  const usage = new Map();
  for (const p of pending) {
    if (p.state === 'held') continue;
    new Set(p.lines.map(l => l.key)).forEach(k => usage.set(k, (usage.get(k) || 0) + 1));
  }

  return {
    usage,
    summary: {
      unrecorded: pending.length,
      unrecordedNet: pending.reduce((s, p) => s + (p.o.netIncome || 0), 0),
      ready: pending.filter(p => p.state === 'ready').length,
      readyNet: pending.filter(p => p.state === 'ready').reduce((s, p) => s + p.o.netIncome, 0),
      unmappedListings: unmapped.length,
      // Jumlah per status: { ready, unmapped, nonet, short, missingbook, held }
      byState: pending.reduce((acc, p) => { acc[p.state] = (acc[p.state] || 0) + 1; return acc; }, {}),
      needCheck: needCheck.length,
    },
    unmapped, groups, needCheck, manualSince,
  };
}

// ── Mapping: tambah / ganti / hapus (mengembalikan array baru) ───────────────
export function upsertMapping(map, { listingKey: key, itemName, modelName, books }, date) {
  const clean = [];
  for (const b of books) {
    const q = Math.floor(Number(b.qty) || 0);
    if (q <= 0) continue;
    const ex = clean.find(c => sameId(c.bookId, b.bookId));
    if (ex) ex.qty += q; else clean.push({ bookId: b.bookId, qty: q });
  }
  if (!key || !clean.length) throw new Error('Mapping harus berisi minimal 1 buku');
  const entry = { listingKey: key, itemName: itemName || '', modelName: modelName || '', books: clean, updatedAt: date };
  const i = map.findIndex(m => m.listingKey === key);
  return i >= 0 ? map.map((m, j) => j === i ? entry : m) : [...map, entry];
}

export const removeMapping = (map, key) => map.filter(m => m.listingKey !== key);

// ── Pesanan → sale (bentuk sama dengan sale manual / bundle di sales.js) ─────
// p = item dari buildView (state 'ready'); deductions = [{bookId, qty, cogs, details}] hasil fifoDeduct.
// 1 buku qty 1 → sale satuan; selain itu → bundle. finalPrice = net Shopee (pesanan utuh).
export function makeSale(p, deductions, { books, id, bundleId, date }) {
  const net = p.o.netIncome;
  const title = bid => findBook(books, bid)?.title || '?';
  const totalCogs = deductions.reduce((s, d) => s + d.cogs, 0);
  const totalQty  = deductions.reduce((s, d) => s + d.qty, 0);
  const bc = d => d.details.map(x => ({ batchId: x.batchId, qty: x.qty, buyPrice: x.buyPrice }));
  const common = {
    id, date, via: 'shopee', note: p.note, customer: p.o.buyer,
    finalPrice: net, finalSellPrice: net, cogs: totalCogs, profit: net - totalCogs,
  };
  if (deductions.length === 1 && totalQty === 1) {
    const d = deductions[0];
    const book = findBook(books, d.bookId);
    const normalP = book ? (book.normalPrice || book.sellPrice || 0) : 0;
    return { ...common, bookId: d.bookId, bookTitle: title(d.bookId), qty: 1, buyPrice: d.cogs,
             normalPrice: normalP, sellPrice: normalP, priceOverride: net !== normalP, batchConsumption: bc(d) };
  }
  return {
    ...common, bundleId, isBundle: true, bookId: null,
    bookTitle: deductions.map(d => `${title(d.bookId)} x${d.qty}`).join(' + '),
    qty: totalQty, buyPrice: totalQty ? Math.round(totalCogs / totalQty) : 0,
    normalPrice: 0, sellPrice: 0, priceOverride: false,
    bundleItems: deductions.map(d => ({
      bookId: d.bookId, bookTitle: title(d.bookId), qty: d.qty, cogs: d.cogs,
      buyPrice: d.qty ? Math.round(d.cogs / d.qty) : 0, batchConsumption: bc(d),
    })),
  };
}

// Snapshot untuk sheet shopee_links: buku per baris Shopee saat dicatat
export function makeLink(p, saleId, recordedAt) {
  return {
    orderSn: p.o.orderSn, saleId, netRecorded: p.o.netIncome, recordedAt,
    lines: p.lines.map(l => ({ itemId: l.itemId, modelId: l.modelId, qty: l.qty, books: l.mapped || [] })),
  };
}

// ── Catat massal: rencana + cek stok (tanpa mengubah apa pun) ────────────────
// items = SEMUA pesanan belum dicatat (urut tanggal kirim terlama); inScope(p) = yang mau dicatat.
// Stok dibagi berurutan: pesanan lebih lama di luar cakupan tetap "memakai" stok di simulasi
// (dicadangkan), supaya mencatat 1 hari gak mengambil stok jatah hari sebelumnya.
// Pesanan dicatat utuh atau tidak sama sekali. HPP = yang akan tercatat kalau dijalankan sekarang.
export function planBulk(items, books, inScope = () => true) {
  const sim = new Map();
  const simBook = b => {
    if (!sim.has(String(b.id))) sim.set(String(b.id), { ...b, batches: b.batches.map(bt => ({ ...bt })) });
    return sim.get(String(b.id));
  };
  const ok = [], short = [], skipped = [];
  let net = 0, hpp = 0;
  for (const p of items) {
    const mine = inScope(p);
    if (p.state !== 'ready' && p.state !== 'short') { if (mine) skipped.push(p); continue; }
    const lacks = [];
    for (const it of p.books) {
      const b = findBook(books, it.bookId);
      const have = b ? totalStock(simBook(b)) : 0;
      if (!b || have < it.qty) lacks.push({ bookId: it.bookId, title: b?.title || '?', need: it.qty, have });
    }
    if (lacks.length) { if (mine) short.push({ p, lacks }); continue; }
    let cost = 0;
    for (const it of p.books) {
      const sb = simBook(findBook(books, it.bookId));
      const r = fifoSim(sb, it.qty);
      cost += r.cogs;
      r.details.forEach(dt => { sb.batches.find(bt => sameId(bt.id, dt.batchId)).remaining -= dt.qty; });
    }
    if (mine) { ok.push(p); net += p.o.netIncome; hpp += cost; }
  }
  // Ringkasan kekurangan per buku: total butuh dari pesanan yang gagal, stok tersisa, tanggal terkena
  const byBook = new Map();
  for (const { p, lacks } of short) for (const l of lacks) {
    const k = String(l.bookId);
    const e = byBook.get(k) || { title: l.title, need: 0, have: l.have, dates: new Map() };
    e.need += l.need; e.have = Math.min(e.have, l.have);
    const d = dateOf(p.o) || '';
    e.dates.set(d, (e.dates.get(d) || 0) + 1);
    byBook.set(k, e);
  }
  const shortBooks = [...byBook.values()].map(e => ({ title: e.title, need: e.need, have: e.have, dates: [...e.dates].map(([date, n]) => ({ date, n })) }));
  return { ok, short, skipped, net, hpp, shortBooks };
}

// Filter tanggal bagian 2: null/tanggal yang sudah habis → tanggal terlama; 'all' tetap 'all'
export const dayKey = p => dateOf(p.o) || 'none';
export function resolveDay(groups, filter) {
  const keys = groups.map(g => g.date || 'none');
  return filter === 'all' || keys.includes(filter) ? filter : (keys[0] || 'all');
}

// ── Isi pesanan disesuaikan saat Catat (batal sebagian, barang tidak terkirim) ──
// sent = [{bookId, qty}] yang benar-benar dikirim (qty ≤ isi pesanan). '' kalau tidak berubah.
export function adjustNote(p, sent, books) {
  const qtyOf = (list, id) => list.filter(b => sameId(b.bookId, id)).reduce((s, b) => s + b.qty, 0);
  const removed = p.books
    .map(b => ({ bookId: b.bookId, less: b.qty - qtyOf(sent, b.bookId) }))
    .filter(x => x.less > 0);
  if (!removed.length) return '';
  const total = p.books.reduce((s, b) => s + b.qty, 0);
  const kirim = sent.reduce((s, b) => s + b.qty, 0);
  return `Shopee: isi disesuaikan, dikirim ${kirim} dari ${total} buku (tidak dikirim: ${removed.map(x => `${findBook(books, x.bookId)?.title || '?'} ×${x.less}`).join(', ')})`;
}
