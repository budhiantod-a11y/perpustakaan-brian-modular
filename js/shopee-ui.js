// ═══════════════════════════════════════════════════════════════════════════
// shopee-ui.js — Modal tab Shopee (pola sama dengan modal di sales.js).
// Logic murni ada di shopee.js; di sini cuma modal + handler.
// ═══════════════════════════════════════════════════════════════════════════
import * as S from './state.js';
import { openModal, closeModal, showToast, today, uid, fmt } from './helpers.js';
import { totalStock, fifoDeduct, fifoSim } from './fifo.js';
import * as Shopee from './shopee.js';

let _render = () => {};
export function init(render) { _render = render; }

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const findBook = id => S.books.find(b => String(b.id) === String(id));
const view = () => Shopee.buildView({
  orders: S.shopee.orders, links: S.shopee.links, map: S.shopee.map,
  books: S.books, sales: S.sales, from: S.shopeeFrom,
});

// ── Modal "Petakan listing" ──────────────────────────────────────────────────
export function openShopeeMap(key) {
  const line = S.shopee.orders.flatMap(o => o.lines).find(l => Shopee.listingKey(l) === key);
  const existing = S.shopee.map.find(m => m.listingKey === key);
  S.set.shopeeMapDraft({
    key,
    itemName:  line?.itemName  || existing?.itemName  || '',
    modelName: line?.modelName || existing?.modelName || '',
    books: existing ? existing.books.map(b => ({ ...b })) : [],
    isEdit: !!existing,
  });
  drawMapModal();
}

function drawMapModal() {
  const d = S.shopeeMapDraft;
  if (!d) return;
  const usage = view().usage.get(d.key) || 0;
  const inDraft = id => d.books.some(b => String(b.bookId) === String(id));
  const suggestions = Shopee.suggestBooks(d.itemName, d.modelName, S.books).filter(b => !inDraft(b.id));

  openModal(`
    <div class="modal-title">${d.isEdit ? 'Ubah mapping listing' : 'Petakan listing'}</div>
    <div style="margin-bottom:16px;padding:10px 12px;background:var(--bg);border-radius:var(--radius-s)">
      <div style="font-size:11px;color:var(--text3);margin-bottom:2px">Listing Shopee</div>
      <div style="font-weight:600;font-size:13px">${esc(d.itemName) || '<span style="color:var(--text3)">(nama listing tidak ada)</span>'}</div>
      ${d.modelName ? `<div style="font-size:13px;margin-top:4px">Variasi: <strong style="color:var(--accent)">${esc(d.modelName)}</strong></div>` : ''}
    </div>

    <div style="font-size:12px;font-weight:600;color:var(--text2);margin-bottom:8px">Isi <u>1 unit</u> listing ini <span style="font-weight:400;color:var(--text3)">(paket = tambah beberapa buku)</span>:</div>
    ${d.books.length === 0 ? `<div style="font-size:12px;color:var(--text3);margin-bottom:12px">Belum ada buku. Pilih dari saran atau cari di bawah. Listing paket = tambah beberapa buku.</div>` : `
    <div style="margin-bottom:12px">
      ${d.books.map((it, idx) => {
        const b = findBook(it.bookId);
        return `<div class="bundle-item-row" style="display:flex;gap:12px;align-items:center">
          <div style="flex:1;min-width:0">
            <div style="font-weight:600;font-size:13px">${b ? esc(b.title) : `<span style="color:var(--red)">Buku #${esc(it.bookId)} tidak ditemukan</span>`}</div>
            ${b ? `<div style="font-size:11px;color:var(--text3)">Stok sekarang: ${totalStock(b)}</div>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            <button class="btn btn-ghost btn-xs" onclick="shopeeMapQty(${idx},-1)">−</button>
            <span style="font-weight:700;min-width:24px;text-align:center">${it.qty}</span>
            <button class="btn btn-ghost btn-xs" onclick="shopeeMapQty(${idx},1)">+</button>
            <button class="btn btn-danger btn-xs" style="margin-left:4px" onclick="shopeeMapRemove(${idx})">✕</button>
          </div>
        </div>`;
      }).join('')}
    </div>`}

    ${suggestions.length ? `
    <div style="margin-bottom:12px">
      <div style="font-size:12px;font-weight:600;color:var(--text2);margin-bottom:6px">Saran dari judul:</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        ${suggestions.map(b => `<button class="btn btn-ghost btn-sm" onclick='shopeeMapAdd(${JSON.stringify(b.id)})'>+ ${esc(b.title)} <span style="color:var(--text3)">(stok ${totalStock(b)})</span></button>`).join('')}
      </div>
    </div>` : ''}

    <div style="margin-bottom:12px">
      <div style="font-size:12px;font-weight:600;color:var(--text2);margin-bottom:6px">Cari buku:</div>
      <div class="search-input-wrap">
        <input class="inp" id="shopee-map-search" type="text" placeholder="Ketik judul, penulis, penerbit…" autocomplete="off" oninput="shopeeMapSearch(this.value)">
        <button class="search-clear-btn" onclick="clearInputField('shopee-map-search')" type="button">✕ Clear</button>
        <div id="shopee-map-results" style="position:absolute;left:0;right:0;top:100%;z-index:10;background:var(--surface);border:1px solid var(--border);border-top:none;border-radius:0 0 var(--radius-s) var(--radius-s);display:none;max-height:220px;overflow-y:auto;box-shadow:0 4px 12px rgba(0,0,0,.1)"></div>
      </div>
    </div>

    <div style="font-size:12px;color:var(--text2)">ℹ Mapping ini dipakai untuk <strong>${usage} pesanan</strong> belum dicatat dari listing ini, dan pesanan berikutnya. Stok belum dipotong sampai pesanan dicatat.</div>

    <div class="modal-footer">
      ${d.isEdit ? `<button class="btn btn-danger" style="margin-right:auto" onclick="shopeeMapDelete()">Hapus mapping</button>` : ''}
      <button class="btn btn-ghost" onclick="closeShopeeMap()">Batal</button>
      <button class="btn btn-primary" onclick="shopeeMapSave()" ${d.books.length ? '' : 'disabled'}>Simpan mapping</button>
    </div>`);
}

export function shopeeMapSearch(query) {
  const el = document.getElementById('shopee-map-results');
  if (!el) return;
  const q = query.toLowerCase().trim();
  if (!q) { el.style.display = 'none'; return; }
  // Semua buku (termasuk stok 0): mapping bukan soal stok
  const matches = S.books
    .filter(b => [b.title, b.author, b.barcode, b.publisher].some(v => String(v || '').toLowerCase().includes(q)))
    .slice(0, 8);
  el.innerHTML = matches.length
    ? matches.map(b => `<div style="padding:8px 12px;cursor:pointer;font-size:13px;border-bottom:1px solid var(--border)" onmousedown='shopeeMapAdd(${JSON.stringify(b.id)})'>
        <div style="font-weight:600">${esc(b.title)}</div>
        <div style="font-size:11px;color:var(--text3)">${esc(b.publisher || '')} · stok ${totalStock(b)}</div>
      </div>`).join('')
    : `<div style="padding:10px 12px;font-size:12px;color:var(--text3)">Tidak ditemukan</div>`;
  el.style.display = 'block';
}

export function shopeeMapAdd(bookId) {
  const d = S.shopeeMapDraft;
  if (!d) return;
  const ex = d.books.find(b => String(b.bookId) === String(bookId));
  if (ex) ex.qty += 1; else d.books.push({ bookId, qty: 1 });
  drawMapModal();
}

export function shopeeMapQty(idx, delta) {
  const it = S.shopeeMapDraft?.books[idx];
  if (!it) return;
  it.qty = Math.max(1, it.qty + delta);
  drawMapModal();
}

export function shopeeMapRemove(idx) {
  S.shopeeMapDraft?.books.splice(idx, 1);
  drawMapModal();
}

export function closeShopeeMap() {
  S.set.shopeeMapDraft(null);
  closeModal();
}

// Mapping cuma boleh disimpan kalau mapping dari Sheets sudah termuat — kalau tidak,
// tersimpan di memori saja lalu hilang saat refresh (atau lebih buruk: menimpa sheet).
function canSave() {
  if (S.shopee.mapLoaded) return true;
  showToast('Mapping belum bisa disimpan: Apps Script belum versi terbaru atau data Shopee belum termuat. Refresh app.', 'err');
  return false;
}

export function shopeeMapSave() {
  const d = S.shopeeMapDraft;
  if (!d || !canSave()) return;
  let next;
  try { next = Shopee.upsertMapping(S.shopee.map, { listingKey: d.key, itemName: d.itemName, modelName: d.modelName, books: d.books }, today()); }
  catch (e) { showToast(e.message, 'err'); return; }
  const usage = view().usage.get(d.key) || 0;
  S.shopee.map = next;
  S.save();
  closeShopeeMap();
  showToast(`Mapping disimpan ✓ dipakai di ${usage} pesanan`);
  _render();
}

export function shopeeMapDelete() {
  const d = S.shopeeMapDraft;
  if (!d || !canSave()) return;
  if (!confirm('Hapus mapping listing ini? Pesanan yang belum dicatat jadi "belum dipetakan" lagi. Pesanan yang sudah dicatat tidak berubah.')) return;
  S.shopee.map = Shopee.removeMapping(S.shopee.map, d.key);
  S.save();
  closeShopeeMap();
  showToast('Mapping dihapus');
  _render();
}

// ── Catat 1 pesanan → sale di Penjualan ─────────────────────────────────────
// Isi bisa dikurangi (batal sebagian / barang tidak terkirim): yang dipotong cuma yang dikirim.
const findPending = (V, sn) => V.groups.flatMap(g => g.items).find(p => p.o.orderSn === sn);
const CATATABLE = ['ready', 'short'];

export function openShopeeCatat(orderSn) {
  if (!S.shopee.mapLoaded) { showToast('Data Shopee belum termuat lengkap. Refresh app.', 'err'); return; }
  const p = findPending(view(), orderSn);
  if (!p || !CATATABLE.includes(p.state)) { showToast('Pesanan ini belum bisa dicatat', 'err'); return; }
  S.set.shopeeCatatDraft({
    orderSn,
    date: (p.o.shipTime || '').slice(0, 10) || today(),
    books: p.books.map(b => ({ bookId: b.bookId, qty: b.qty, max: b.qty })),
  });
  drawCatatModal();
}

function drawCatatModal() {
  const d = S.shopeeCatatDraft;
  if (!d) return;
  const p = findPending(view(), d.orderSn);
  if (!p) { closeShopeeCatat(); return; }
  const sent = d.books.filter(b => b.qty > 0);
  const lacks = sent.filter(it => { const b = findBook(it.bookId); return !b || totalStock(b) < it.qty; });
  // HPP yang benar-benar akan tercatat kalau dicatat SEKARANG (stok saat ini)
  const hpp = sent.reduce((s, it) => { const b = findBook(it.bookId); return s + (b ? fifoSim(b, it.qty).cogs : 0); }, 0);
  const note = Shopee.adjustNote(p, sent, S.books);
  const canSave = sent.length > 0 && lacks.length === 0;
  openModal(`
    <div class="modal-title">Catat pesanan Shopee</div>
    <div style="margin-bottom:14px;padding:10px 12px;background:var(--bg);border-radius:var(--radius-s);font-size:13px">
      <div style="font-weight:600">${esc(p.o.orderSn)} · ${esc(p.o.buyer)}</div>
      <div style="color:var(--text3);font-size:12px">${esc(p.o.status)} · kirim ${esc(p.o.shipTime || 'belum dikirim')} · ${esc(p.o.shippingCarrier || 'kurir kosong')}</div>
    </div>
    <div style="font-size:12px;font-weight:600;color:var(--text2);margin-bottom:6px">Buku yang <u>benar-benar dikirim</u> (stok dipotong FIFO):</div>
    ${d.books.map((it, idx) => {
      const b = findBook(it.bookId);
      const stock = b ? totalStock(b) : 0;
      const kurang = it.qty > 0 && stock < it.qty;
      return `<div class="bundle-item-row" style="display:flex;gap:12px;align-items:center;${kurang ? 'border-color:var(--red);background:#fef2f2' : ''}${it.qty === 0 ? 'opacity:.55' : ''}">
        <div style="flex:1;min-width:0">
          <div style="font-weight:600;font-size:13px">${esc(b?.title || '?')}${it.qty < it.max ? ` <span class="badge badge-amber" style="font-size:10px">dikurangi dari ${it.max}</span>` : ''}</div>
          <div style="font-size:11px;color:${kurang ? 'var(--red)' : 'var(--text3)'}">stok ${stock}${it.qty ? ` → ${stock - it.qty}` : ''}${kurang ? ' · stok tidak cukup' : ''}</div>
        </div>
        <div style="display:flex;align-items:center;gap:6px">
          <button class="btn btn-ghost btn-xs" ${it.qty <= 0 ? 'disabled' : ''} onclick="shopeeCatatQty(${idx},-1)">−</button>
          <span style="font-weight:700;min-width:24px;text-align:center">${it.qty}</span>
          <button class="btn btn-ghost btn-xs" ${it.qty >= it.max ? 'disabled' : ''} onclick="shopeeCatatQty(${idx},1)">+</button>
        </div>
      </div>`;
    }).join('')}
    ${note ? `<div style="font-size:12px;color:var(--amber);margin-top:6px">✎ ${esc(note)}<br><span style="color:var(--text3)">Disimpan di editNote transaksi.</span></div>` : ''}
    <div style="display:grid;grid-template-columns:auto 1fr;gap:6px 16px;font-size:13px;margin:14px 0">
      <span style="color:var(--text3)">Net</span><strong>${fmt(p.o.netIncome)}${p.o.netFinal ? '' : ' <span style="font-weight:400;color:var(--text3)">(estimasi)</span>'}</strong>
      <span style="color:var(--text3)">HPP</span><span>${fmt(hpp)}</span>
      <span style="color:var(--text3)">Profit</span><strong style="color:${p.o.netIncome - hpp < 0 ? 'var(--red)' : 'var(--green)'}">${fmt(p.o.netIncome - hpp)}</strong>
      <span style="color:var(--text3)">Catatan</span><span>${esc(p.note)}</span>
      <span style="color:var(--text3)">Customer</span><span>${esc(p.o.buyer)}</span>
    </div>
    <div style="font-size:12px;font-weight:600;color:var(--text2);margin-bottom:6px">Tanggal transaksi:</div>
    <input class="inp" type="date" id="shopee-catat-date" value="${d.date}" onchange="shopeeCatatDate(this.value)">
    ${!sent.length ? '<div style="font-size:12px;color:var(--red);margin-top:8px">Minimal 1 buku dikirim.</div>' : ''}
    ${lacks.length ? '<div style="font-size:12px;color:var(--red);margin-top:8px">Stok tidak cukup — kurangi buku yang tidak dikirim, atau input restock dulu.</div>' : ''}
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeShopeeCatat()">Batal</button>
      <button class="btn btn-green" ${canSave ? '' : 'disabled'} onclick="shopeeCatatConfirm()">Catat ke Penjualan</button>
    </div>`);
}

export function shopeeCatatQty(idx, delta) {
  const it = S.shopeeCatatDraft?.books[idx];
  if (!it) return;
  it.qty = Math.min(it.max, Math.max(0, it.qty + delta));
  drawCatatModal();
}

export function shopeeCatatDate(v) {
  if (S.shopeeCatatDraft && v) S.shopeeCatatDraft.date = v;
}

export function closeShopeeCatat() {
  S.set.shopeeCatatDraft(null);
  closeModal();
}

export function shopeeCatatConfirm() {
  const d = S.shopeeCatatDraft;
  if (!d) return;
  const date = document.getElementById('shopee-catat-date')?.value || d.date || today();
  // Hitung ulang dari data terbaru — jangan percaya keadaan saat modal dibuka
  const p = findPending(view(), d.orderSn);
  if (!p || !CATATABLE.includes(p.state)) { closeShopeeCatat(); showToast('Pesanan ini sudah tidak bisa dicatat (status berubah)', 'err'); _render(); return; }
  const sent = d.books.filter(b => b.qty > 0).map(b => ({ bookId: b.bookId, qty: Math.min(b.qty, p.books.find(x => String(x.bookId) === String(b.bookId))?.qty || 0) }));
  if (!sent.length || sent.some(b => !b.qty)) { showToast('Isi pesanan tidak valid', 'err'); return; }
  for (const it of sent) {
    const b = findBook(it.bookId);
    if (!b || totalStock(b) < it.qty) { showToast(`Stok ${b?.title || 'buku'} tidak cukup`, 'err'); drawCatatModal(); return; }
  }
  const deductions = sent.map(it => ({ bookId: findBook(it.bookId).id, qty: it.qty, ...fifoDeduct(findBook(it.bookId).id, it.qty) }));
  const sale = Shopee.makeSale(p, deductions, { books: S.books, id: uid(), bundleId: 'b_' + uid(), date });
  const note = Shopee.adjustNote(p, sent, S.books);
  if (note) sale.editNote = note;
  S.sales.push(sale);
  S.shopee.links = [...S.shopee.links, Shopee.makeLink(p, sale.id, today())];
  S.save();
  closeShopeeCatat();
  showToast(`✓ ${p.o.orderSn} dicatat · profit ${fmt(sale.profit)}`);
  _render();
}

// ── Tarik pesanan terbaru dari Shopee sekarang (di luar jadwal 23:00) ─────────
export async function shopeePullNow() {
  if (S.shopeePulling) return;
  const redraw = () => { if (S.currentTab === 'shopee') _render(); };
  S.set.shopeePulling(true);
  redraw();
  let msg, type = 'ok';
  try {
    const r = await S.pullShopee();
    msg = `✓ ${r.count} pesanan Shopee diperbarui${r.adjusted ? ` · ${r.adjusted} penyesuaian baru` : ''}`;
    if (r.warning) { msg += ` · ⚠ ${r.warning}`; type = 'err'; }
  } catch (e) {
    msg = e.message; type = 'err';
  }
  S.set.shopeePulling(false);
  redraw();
  showToast(msg, type);
}

// ── Penyesuaian Pesanan: tandai beres (yang tidak lewat Retur, mis. koreksi ongkir) ──
export function shopeeAdjDone(orderSn) {
  if (!S.shopee.mapLoaded) { showToast('Data Shopee belum termuat lengkap. Refresh app.', 'err'); return; }
  const c = view().needCheck.find(x => x.reason === 'penyesuaian' && x.o.orderSn === orderSn);
  if (!c) return;
  if (!confirm(`Tandai penyesuaian ${c.adj.amount < 0 ? '−' : '+'}${fmt(Math.abs(c.adj.amount))} pesanan ${orderSn} sudah beres?\n\nIni cuma menghilangkannya dari daftar. Uang dan stok TIDAK berubah. Kalau uangnya belum tercatat, catat dulu di Retur atau Cashflow.`)) return;
  S.shopee.links = Shopee.markAdjustmentDone(S.shopee.links, orderSn, c.adj.amount);
  S.save();
  showToast('✓ Ditandai beres');
  _render();
}

// ── Catat semua yang siap (ikut filter tanggal) ──────────────────────────────
function bulkPlan() {
  const V = view();
  const day = Shopee.resolveDay(V.groups, S.shopeeDateFilter);
  const items = V.groups.flatMap(g => g.items);
  const inScope = day === 'all' ? () => true : p => Shopee.dayKey(p) === day;
  return { day, plan: Shopee.planBulk(items, S.books, inScope) };
}

const dayText = d => !d || d === 'none' ? 'belum dikirim'
  : new Date(d + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });

export function openShopeeCatatSemua() {
  if (!S.shopee.mapLoaded) { showToast('Data Shopee belum termuat lengkap. Refresh app.', 'err'); return; }
  const { day, plan } = bulkPlan();
  const scope = day === 'all' ? 'semua tanggal' : dayText(day);
  openModal(`
    <div class="modal-title">Catat ${plan.ok.length} pesanan Shopee?</div>
    <div style="font-size:12px;color:var(--text3);margin-bottom:12px">Cakupan: ${esc(scope)} · stok dibagi mulai tanggal kirim terlama</div>
    <div style="padding:10px 12px;background:var(--green-s);border-radius:var(--radius-s);font-size:13px;margin-bottom:12px">
      ✅ <strong>${plan.ok.length} pesanan siap</strong> · Net ${fmt(plan.net)} · HPP ${fmt(plan.hpp)} · Profit ${fmt(plan.net - plan.hpp)}
    </div>
    ${plan.short.length ? `
    <div style="padding:10px 12px;background:var(--red-s);border-radius:var(--radius-s);font-size:13px;margin-bottom:12px">
      <div style="font-weight:600;margin-bottom:6px">⚠️ Stok kurang — ${plan.short.length} pesanan tidak ikut dicatat:</div>
      ${plan.shortBooks.map(b => `<div style="margin-bottom:4px"><strong>${esc(b.title)}</strong>: butuh ${b.need} · stok tersisa ${b.have}
        <span style="color:var(--text3)">→ ${b.dates.map(x => `${dayText(x.date)} (${x.n})`).join(', ')}</span></div>`).join('')}
      <div style="font-size:12px;color:var(--text2);margin-top:6px">Biasanya karena ada restock yang belum diinput. Setelah restock diinput, pesanan ini bisa dicatat lagi.</div>
    </div>` : ''}
    ${plan.skipped.length ? `<div style="font-size:12px;color:var(--text3);margin-bottom:12px">${plan.skipped.length} pesanan lain belum siap (belum dipetakan / net belum ada / ditahan) — tidak ikut.</div>` : ''}
    <div style="font-size:12px;color:var(--text2)">Semua masuk ke Penjualan (tanggal = tanggal kirim) dan dikirim ke Google Sheets <strong>sekali</strong> di akhir.</div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Batal</button>
      <button class="btn btn-green" ${plan.ok.length ? '' : 'disabled'} onclick="shopeeCatatSemuaConfirm()">Catat ${plan.ok.length} yang cukup</button>
    </div>`);
}

export function shopeeCatatSemuaConfirm() {
  // Hitung ulang dari data terbaru
  const { plan } = bulkPlan();
  const newLinks = [];
  let done = 0, failed = 0, profit = 0;
  for (const p of plan.ok) {
    // Cek stok nyata lagi sebelum potong — pesanan utuh atau tidak sama sekali
    if (p.books.some(it => { const b = findBook(it.bookId); return !b || totalStock(b) < it.qty; })) { failed++; continue; }
    const deductions = p.books.map(it => ({ bookId: findBook(it.bookId).id, qty: it.qty, ...fifoDeduct(findBook(it.bookId).id, it.qty) }));
    const date = (p.o.shipTime || '').slice(0, 10) || today();
    const sale = Shopee.makeSale(p, deductions, { books: S.books, id: uid(), bundleId: 'b_' + uid(), date });
    S.sales.push(sale);
    newLinks.push(Shopee.makeLink(p, sale.id, today()));
    done++; profit += sale.profit;
  }
  if (done) {
    S.shopee.links = [...S.shopee.links, ...newLinks];
    S.save();  // satu kali sync untuk semua
  }
  closeModal();
  showToast(`✓ ${done} pesanan dicatat · profit ${fmt(profit)}${failed ? ` · ${failed} dilewati (stok berubah)` : ''}`, failed ? 'err' : 'ok');
  _render();
}
