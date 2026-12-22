# Spec: Integrasi Shopee (tarik pesanan + pendapatan bersih)

## Konteks

Sekarang tiap hari transaksi Shopee diinput manual: buka detail pesanan satu-satu di Seller Centre, ambil angka **pendapatan bersih** (estimasi penghasilan), lalu catat di app. Angka net saat barang dikirim cuma ada di detail pesanan — file export Shopee gak bisa dipakai (pecah-pecah, dan laporan Penghasilan Saya baru ada setelah dana cair).

Solusi: GAS tarik pesanan + estimasi pendapatan bersih via **Shopee Open Platform API v2**, sekali sehari. App menampilkan daftar "Siap dicatat"; owner pilih buku (potong stok FIFO) lalu catat.

Status (21 Des 2026): Go Live disetujui, toko asli terhubung, GAS live di Version 17 (bersama pengaman sync). `shopeeBackfill` 30 hari sudah jalan di sheet asli (318 pesanan). Trigger harian belum dipasang. Tab Shopee di app belum dibangun — desain mapping di bawah (bagian **Mapping listing → buku**) menunggu review owner.

---

## Keputusan (17 Des 2026)

| Topik | Keputusan |
|---|---|
| Sumber data | Shopee API v2, dipanggil dari GAS yang sama (tanpa server baru, tanpa npm) |
| Frekuensi | Trigger harian **23:00 WIB** + tombol **"Tarik sekarang"** di app |
| Kapan dicatat | Saat pesanan **diproses / dikirim** |
| Tanggal sale | **Waktu barang dikirim** (`shipTime` = `pickup_done_time`); kalau belum dikirim, tanggal hari ini (bisa diubah) |
| Angka pendapatan | **Estimasi** pendapatan bersih (`escrow_amount`) saat ditarik |
| 1 pesanan = | 1 transaksi di app. Lebih dari 1 buku → **bundle**, `finalPrice` = net pesanan |
| Potong stok / HPP | **Mapping per listing** (diputuskan 21 Des 2026, menggantikan prefill per pesanan): owner memetakan listing+variasi Shopee → buku app **sekali**; mapping langsung tersimpan dan otomatis berlaku untuk semua pesanan lain dari listing itu, di tanggal mana pun. SKU Shopee kosong, jadi tidak dipakai |
| Webhook / push | Tidak dipakai (GAS gak bisa baca header signature; POST ke GAS di-redirect 302) |

---

## Scope

**In scope (Fase 1):**
- GAS: hubungkan toko (OAuth Shopee), simpan token, tarik pesanan harian, tulis ke sheet `shopee_orders`
- App: tab **Shopee** — daftar Siap dicatat, modal pilih buku, catat jadi sale, tanda sudah dicatat
- Flag pesanan yang batal/retur setelah dicatat, dan selisih net estimasi vs final

**Out of scope (Fase 2+):**
- Auto-catat tanpa konfirmasi
- Sinkron stok app → Shopee
- Webhook real-time (butuh server terpisah, mis. Cloudflare Worker)
- Laporan khusus fee Shopee

**Constraint:**
- Sheet `sales` **tidak** ditulis oleh GAS Shopee. `syncData()` clear + rewrite `sales`, jadi GAS Shopee cuma nulis ke sheet sendiri.
- Tiap sheet punya **satu pemilik penulis**: `shopee_orders` = GAS trigger, `shopee_links` = app (via `syncData`).
- Pattern existing: DOM lewat `render.js`, state lewat `state.js`, FIFO lewat `fifo.js`.
- Channel detection Laporan tetap jalan: `note` sale Shopee selalu mengandung `shopee` (`isShopee()` di `laporan.js`, case-insensitive).

---

## Arsitektur

```
Shopee API v2
   │  (23:00 WIB trigger / "Tarik sekarang")
   ▼
GAS  shopeePull()  ──► sheet shopee_orders   (pemilik: GAS)
   ▲                         │
   │ ?action=shopee_pull     │ loadData() → data.shopeeOrders
   │                         ▼
App  tab Shopee ── pilih buku ──► S.sales (sale biasa/bundle) ──► syncData ──► sheet sales
                          └─────► S.shopeeLinks ─────────────────► syncData ──► sheet shopee_links (pemilik: app)
```

---

## Data

### Sheet `shopee_orders` (ditulis GAS, 1 baris per pesanan, upsert by No. Pesanan)

Judul kolom di sheet = istilah Seller Centre; kode pakai kunci internal (`SHOPEE_ORDER_COLUMNS`).

| Judul di sheet | Kunci internal | Isi |
|---|---|---|
| No. Pesanan | orderSn | No. pesanan Shopee |
| Status | status | Kode status Shopee (READY_TO_SHIP, PROCESSED, SHIPPED, TO_CONFIRM_RECEIVE, COMPLETED, IN_CANCEL, CANCELLED, TO_RETURN, UNPAID…) |
| Pembeli | buyer | `buyer_username` (bisa tersensor, PII access off) |
| Jasa Kirim | shippingCarrier | `shipping_carrier` dari `get_order_detail` (nama kurir pilihan pembeli). Ditambah 21 Des 2026 untuk memisahkan reguler vs instan/sameday |
| Produk (data) | lines_json | `[{itemId, modelId, itemName, modelName, itemSku, modelSku, qty, price}]` dari `item_list` |
| Total Dibayar Pembeli | buyerTotal | `total_amount` |
| Total Penghasilan | netIncome | `order_income.escrow_amount` |
| Penghasilan Final | netFinal | `TRUE` kalau status COMPLETED (angka final), selain itu `FALSE` (estimasi) |
| Total Biaya Shopee | shopeeFees | Jumlah 4 kolom biaya di bawah |
| Biaya Administrasi | commissionFee | `order_income.commission_fee` |
| Biaya Proses Pesanan | processingFee | `order_income.seller_order_processing_fee` |
| Biaya Layanan + Gratis Ongkir XTRA | serviceFee | `order_income.service_fee` — API menggabungkan Biaya Gratis Ongkir XTRA + Biaya Layanan Promo XTRA (diputuskan 21 Des 2026: dibiarkan gabung, gak dihitung pakai tarif) |
| Biaya Transaksi | transactionFee | `order_income.seller_transaction_fee` |
| Waktu Pesanan Dibuat, Waktu Pembayaran, Waktu Pengiriman, Update Terakhir | createTime, payTime, shipTime, updateTime | `yyyy-MM-dd HH:mm` WIB, disimpan sebagai teks (format kolom `@`) supaya gak di-convert Sheets |
| Ditarik Pada | pulledAt | Waktu terakhir baris ini ditulis |

Diverifikasi 21 Des 2026 dengan pesanan asli: Total Penghasilan dan Total Biaya Shopee cocok dengan Seller Centre. `credit_card_transaction_fee` / `buyer_transaction_fee` dibayar pembeli, tidak dihitung.

Kolom dicocokkan lewat **judul** (baris 1), bukan posisi: urutan kolom boleh digeser, kolom buatan sendiri dipertahankan, kolom script yang belum ada ditambah di ujung. Judul lama (kunci internal, dari versi sebelumnya) dikenali dan diganti ke judul baru di tempat. Teks judul jangan diubah manual. Kolom uang (Total Dibayar Pembeli, Total Penghasilan, Total Biaya Shopee, 4 kolom biaya) ditulis sebagai **angka** format `#,##0` supaya bisa di-SUM; dibaca ulang lewat `getValues()` (bukan tampilan, karena locale Indonesia menampilkan 37.250). Kolom lain tetap teks (`@`): kolom waktu sengaja teks karena `rowToObj` memotong jam dari nilai Date. Biaya jenis lain (mis. affiliate, kampanye) belum dihitung — cek nama field-nya dulu pakai `shopeeDebugEscrow`, baru tambah ke `SHOPEE_FEE_FIELDS`.

### Sheet `shopee_links` (ditulis app lewat `syncData`)

Penanda pesanan sudah dicatat + **snapshot** buku yang benar-benar dipotong saat dicatat (gak ikut berubah kalau mapping diubah belakangan).

| Kolom | Isi |
|---|---|
| orderSn | No. pesanan |
| saleId | `id` sale yang dibuat |
| netRecorded | Net yang dipakai saat dicatat |
| lines_json | `[{itemId, modelId, qty, books:[{bookId, qty}]}]` — buku yang dipotong per baris Shopee |
| recordedAt | Tanggal dicatat |
| flag | `''`, `batal`, `selisih` (diisi app saat render, bukan disimpan) |

### Sheet `shopee_map` (ditulis app lewat `syncData`) — baru, 21 Des 2026

Memori **listing → buku**. 1 baris per listing+variasi.

| Kolom | Isi |
|---|---|
| listingKey | `itemId_modelId` (`modelId` = `0` kalau listing tanpa variasi). Kunci unik. Pemisah `_`, bukan `:` — `writeSheet` pakai `setValues` biasa, jadi `123:0` bisa dibaca Sheets sebagai jam |
| itemName | Nama listing saat dipetakan (cuma buat dibaca manusia; kunci tetap ID) |
| modelName | Nama variasi saat dipetakan |
| books_json | `[{bookId, qty}]` = isi **1 unit** listing. Listing satuan: `[{bookId, qty:1}]`. Listing paket: beberapa buku |
| updatedAt | Terakhir diubah |

- Ditulis oleh `shopeeSyncLinks_` (yang sudah dipanggil `syncData`), **hanya kalau** payload app punya array `shopeeMap` — pola sama dengan `shopee_links`, supaya app versi lama / sync biasa gak mengosongkan sheet ini.
- Dibaca oleh `shopeeLoad_` (yang sudah dipanggil `loadData`) → `data.shopee.map`.
- Jadi **tidak ada perubahan `Code.gs`**: cukup `Shopee.gs` + deploy versi baru.

### Status pesanan Shopee

`shopee_orders` = salinan mentah **semua** pesanan (termasuk UNPAID / CANCELLED). Penyaringan terjadi di app.

| Status | Arti | Di app |
|---|---|---|
| `UNPAID` | Belum dibayar | Tidak tampil, tidak bisa dicatat |
| `READY_TO_SHIP` | Dibayar, siap dikemas | Bisa dicatat |
| `PROCESSED` | Diproses / resi dibuat | Bisa dicatat |
| `RETRY_SHIP` | Pengiriman diulang | Bisa dicatat |
| `SHIPPED` | Dikirim | Bisa dicatat |
| `TO_CONFIRM_RECEIVE` | Sampai, tunggu konfirmasi | Bisa dicatat |
| `COMPLETED` | Selesai, net final | Bisa dicatat |
| `IN_CANCEL` | Pembeli minta batal | Ditahan, tidak bisa dicatat |
| `CANCELLED` | Batal | Tidak tampil |
| `TO_RETURN` | Proses retur | Tidak bisa dicatat |

Sudah dicatat lalu jadi `IN_CANCEL` / `CANCELLED` / `TO_RETURN` → **tidak** dihapus otomatis; muncul di **Perlu dicek** dengan tombol ke modal Retur existing. Status lain yang belum dikenal → tidak bisa dicatat, tampil di Perlu dicek.

Cek manual di sheet: filter kolom Status dulu (buang UNPAID / CANCELLED / IN_CANCEL / TO_RETURN) sebelum menjumlahkan Total Penghasilan.

### Pemetaan pesanan → sale

- 1 buku, qty 1 → sale **satuan**: `finalPrice = netIncome`, `qty = 1`
- Selain itu (qty > 1 atau > 1 buku) → sale **bundle**: `finalPrice = netIncome` (net pesanan utuh, gak dibagi → gak ada selisih pembulatan)
- `note` = **persis** konvensi owner yang sudah dipakai di data lama (diputuskan 21 Des 2026):
  - reguler → `shopee`
  - instan / sameday → `shopee instan/sameday`
  - huruf kecil, tanpa No. Pesanan (hubungan sale ↔ pesanan disimpan di `shopee_links`)
  - jenis dari kolom **Jasa Kirim**: nama mengandung `instant` atau `sameday` (case-insensitive) → `shopee instan/sameday`; selain itu → `shopee`. Jasa Kirim kosong → `shopee` + tanda ⚠️ supaya dicek
  - nama kurir yang ada di 30 hari pertama (21 Des 2026): reguler = SPX Standard, SPX Hemat, JNE Reguler; instan/sameday = SPX Sameday, SPX Instant, SPX Instant Prioritas, GrabExpress Sameday, GrabExpress Instant, Gosend Instant
- Kolom kurir terpisah di `sales`: **tidak** ditambah (data lama cuma punya info ini di note; nama kurir persis tetap ada di `shopee_orders`)
- `via` = `shopee`
- `date` = default `shipTime`, kalau kosong tanggal hari ini; bisa diubah di modal
- `customer` = `buyer` (username pembeli; sebelumnya owner mengosongkan kolom ini untuk Shopee — diputuskan diisi, 21 Des 2026)
- FIFO deduct lewat `fifo.js` seperti `saveBundleSale()` / sale manual
- Buku per pesanan = Σ (mapping listing × qty baris Shopee). Buku yang sama dari beberapa baris **digabung** dulu jadi satu item (lihat temuan FIFO no. 4)

---

## Mapping listing → buku (21 Des 2026)

Tujuan: owner gak perlu pilih buku per pesanan. Kerja owner sebanding dengan **jumlah listing yang laku**, bukan jumlah pesanan.

1. Daftar **Belum dicatat** dikelompokkan per tanggal kirim, urut **paling lama dulu**.
2. Tiap baris produk dalam pesanan punya status: ✅ **Terpetakan** (ada di `shopee_map`) atau ⚠️ **Belum**.
3. Owner klik baris ⚠️ → modal mapping: nama listing + variasi Shopee, **saran buku** dari pencocokan judul (nama listing vs judul buku di app), owner setuju / ganti / tambah buku (listing paket) + qty per unit.
4. **Simpan** → mapping langsung masuk `S.shopeeMap` + sync. Semua pesanan lain dari listing yang sama (tanggal mana pun) langsung ✅. Toast: *"Mapping ini juga dipakai di N pesanan lain."*
5. Pesanan yang semua barisnya ✅ → bisa **Catat** satu-satu, atau **"Catat semua yang lengkap"** (konfirmasi dulu: jumlah pesanan, total net, total HPP).
6. Mapping bisa diubah kapan saja; hanya berpengaruh ke pesanan yang **belum** dicatat. Pesanan yang sudah dicatat memakai snapshot di `shopee_links`.

Saran buku (bukan otomatis): normalisasi teks (huruf kecil, buang tanda baca, kata umum seperti "buku", "anak", "paket", "original"), lalu skor kata yang sama antara nama listing dan judul buku. Tampilkan 3 teratas; owner tetap yang memutuskan.

---

## FIFO & pencatatan mundur (cek `fifo.js`, 21 Des 2026)

Konteks: transaksi Shopee Desember belum dicatat sama sekali (dikonfirmasi owner), jadi backlog ±300 pesanan akan dicatat belakangan dengan tanggal kirim masing-masing.

Temuan:
1. `fifoDeduct` **tidak melihat tanggal sale** — selalu ambil batch tertua (by `batch.date`) yang masih ada sisa **saat tombol Catat ditekan**.
2. Akibatnya untuk backlog di **bulan yang sama**: **total HPP bulan itu tetap benar** (unit yang terpakai tetap N unit tertua, apa pun urutan catatnya). Yang bisa bergeser cuma **pembagian HPP per transaksi** (sale Shopee 1 Des bisa dapat batch yang "seharusnya" dipakai sale manual 5 Des, dan sebaliknya). Untuk laporan bulanan ini aman.
3. Risiko nyata kalau backlog **melewati pergantian bulan**: mis. sale Januari sudah dicatat duluan lalu backlog Desember dicatat belakangan → HPP pindah antar bulan. Aturan: **"Catat semua" memproses urut tanggal kirim terlama dulu**, dan backlog sebaiknya diselesaikan sebelum tutup bulan.
4. Bug di pola existing `saveBundleSale`: `deductions.find(d => d.bookId === item.bookId)` — kalau buku yang sama muncul 2x dalam satu bundle, `cogs`/`batchConsumption` item kedua salah. Catat Shopee **wajib menggabungkan buku yang sama** sebelum deduct (mis. 2 listing paket berbagi 1 buku).
5. `fifoDeduct` kalau stok kurang cuma kasih toast dan return `cogs: 0` (HPP nol diam-diam). Catat Shopee **wajib cek stok semua buku dulu** (seperti `saveBundleSale`), dan di "Catat semua" pesanan yang stoknya kurang **dilewati** + ditandai **"Stok kurang"**, bukan dicatat dengan HPP 0.
6. Catat memakai stok **saat ini**: kalau ada restock bertanggal sesudah tanggal kirim, batch itu bisa terpakai oleh sale yang tanggalnya lebih awal. Total tetap benar (no. 2); dicatat saja sebagai keterbatasan.
7. Stok app Desember sekarang **lebih besar dari fisik** (penjualan Shopee belum dipotong). Mencatat backlog justru membetulkannya; stok kurang (no. 5) = tanda data restock/stok app ada yang belum lengkap.

---

## Alur GAS (file baru `GAS-Shopee`)

Diletakkan sebagai file kedua di project Apps Script yang sama. Secrets di **Project Settings → Script Properties** (diisi owner sendiri, tidak ditulis di kode/repo):
`SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`, `SHOPEE_HOST` (sandbox / live). Token toko disimpan di Script Properties oleh kode.

1. **`shopeeConnectLink()`** — dijalankan dari editor, log URL authorize. Owner buka, login Shopee, izinkan.
2. **Callback** — Shopee redirect ke URL web app dengan `?code=…&shop_id=…`. `doGet` existing ditambah: kalau ada `code` + `shop_id` → tukar jadi token (`/api/v2/auth/token/get`), simpan, tampilkan "Toko terhubung".
3. **`shopeePull()`** — dipanggil trigger 23:00 dan `?action=shopee_pull`:
   - `LockService` supaya gak dobel jalan
   - Refresh token kalau sisa < 10 menit (`/api/v2/auth/access_token/get`)
   - Jendela waktu: dari `lastPull − 1 jam` s/d sekarang (maks 15 hari per call, dipecah kalau lebih)
   - `get_order_list` (update_time) → `get_order_detail` (per 50) → `get_escrow_detail_batch` (per 50, fallback satu-satu)
   - Upsert ke `shopee_orders` (baca sheet sekali, ubah di memory, tulis sekali)
   - `lastPull` hanya maju kalau sukses
   - Tombol **Tarik sekarang** di tab Shopee (`S.pullShopee`): panggil `shopee_pull`, lalu `load`, dan **hanya** `shopee.orders` yang diganti; buku/penjualan/link/mapping di app tidak disentuh dan tidak ada sync
4. **`shopeeSetupTrigger()`** — buat trigger harian jam 23 (timezone project: Asia/Jakarta).
5. **`shopeeBackfill(days)`** — tarik mundur N hari, dijalankan manual sekali di awal.
6. **`loadData()`** — tambah `shopeeOrders` dan `shopeeLinks`. **`syncData()`** — tambah tulis `shopee_links`.

Signing: `HMAC-SHA256(partner_key, partner_id + path + timestamp [+ access_token + shop_id])`, hex lowercase, via `Utilities.computeHmacSha256Signature`.

---

## Alur App (tab Shopee) — desain 21 Des 2026

Tab baru **Shopee**, di navigasi **tepat sesudah Penjualan**.

```
Dashboard  Stok buku  Penjualan  [Shopee]  Restock  Laporan  …
┌──────────────────────────────────────────────────────────────┐
│ Shopee   Terakhir ditarik: 21 Des 23:00        [Tarik sekarang] │
│ ┌ Belum dicatat ┐┌ Siap dicatat ┐┌ Listing belum ┐┌ Perlu dicek ┐ │
│ │ 318 · Rp 24jt ││ 0            ││ dipetakan 47  ││ 0           │ │
├──────────────────────────────────────────────────────────────┤
│ 1. LISTING BELUM DIPETAKAN  (urut jumlah pesanan terbanyak)    │
│   Paket Seri Dino 3 Buku   saran: Dino Rex, Ptera, Tri  42 [Petakan] │
│   Wipe Clean · Huruf       saran: Wipe Clean ABC        31 [Petakan] │
├──────────────────────────────────────────────────────────────┤
│ 2. PESANAN PER TANGGAL KIRIM (terlama dulu) [Catat semua yang lengkap (n)] │
│   Senin, 1 Des · 9 pesanan                                     │
│   2612010ABC  ✅ Paket Seri Dino ×1       Rp 117.330  HPP 78.000 [Catat]   │
│   2612010ABD  ⚠️ Ensiklopedia ×2 belum dipetakan  Rp 121.180    [Petakan] │
│   2612010ABE  ⚠️ Stok kurang: Dino Rex kurang 1   Rp 98.000              │
├──────────────────────────────────────────────────────────────┤
│ 3. PERLU DICEK                                                 │
│   2612150XYZ  Batal setelah dicatat → buka Retur               │
│   2612100QWE  Net final Rp 84.900 ≠ dicatat Rp 85.400          │
└──────────────────────────────────────────────────────────────┘
```

### Dua langkah: Petakan ≠ Catat

| Langkah | Yang terjadi | Masuk tab Penjualan? |
|---|---|---|
| **Petakan** | Simpan listing → buku di `shopee_map`. Pesanan jadi ✅ siap dicatat. Stok **belum** dipotong | Belum |
| **Catat** | Pesanan jadi sale: stok dipotong FIFO, HPP + profit dihitung, `shopee_links` ditulis | Ya |

Setelah dicatat, sale muncul di **Penjualan** (tanggal = tanggal kirim, note `shopee` / `shopee instan/sameday`, customer = username pembeli, via `shopee`) dan ikut Dashboard, Laporan (channel Shopee via note), Cashflow, Laporan Keuangan. Pesanan hilang dari daftar belum dicatat.

### Bagian-bagian

- **Ringkasan** (4 kartu): belum dicatat (jumlah + total net), siap dicatat, listing belum dipetakan, perlu dicek.
- **1. Listing belum dipetakan** — tempat kerja utama untuk backlog. Satu baris per `listingKey` yang punya pesanan belum dicatat, urut **jumlah pesanan terbanyak** (map 10 teratas biasanya sudah menutup sebagian besar pesanan). Tampil saran buku dari pencocokan judul.
- **2. Pesanan per tanggal kirim** — dikelompokkan per tanggal, terlama dulu. Tiap pesanan: no. pesanan, pembeli, produk + status (✅ / ⚠️ belum dipetakan / ⚠️ stok kurang / ⚠️ net belum ada), net, HPP. Tombol **Catat** (lengkap) atau **Petakan** (belum).
- **3. Perlu dicek** — sudah dicatat lalu batal/retur (→ modal Retur existing), atau `netFinal = TRUE` dan net final ≠ net dicatat (→ Edit Sale existing, atau abaikan).
- **Siap dicatat** = status READY_TO_SHIP / PROCESSED / RETRY_SHIP / SHIPPED / TO_CONFIRM_RECEIVE / COMPLETED (lihat **Status pesanan Shopee**), belum ada di `shopee_links`, net sudah ada, semua baris terpetakan. UNPAID atau batal sebelum dicatat → tidak tampil.

### Modal "Petakan listing"

- Judul: nama listing + variasi Shopee.
- Isi **1 unit** listing: daftar buku + qty + stok saat ini; hapus (×) per buku; kolom cari untuk tambah buku (pakai search existing). Prefill dari saran judul (3 teratas, owner yang memutuskan).
- Info dampak: *"Mapping ini juga dipakai di N pesanan lain."*
- **Simpan mapping** → `S.shopeeMap` + sync. Lalu app **menawarkan**: *"N pesanan dari listing ini sudah lengkap. Catat sekarang?"* → masuk ke cek stok di bawah (owner tetap bisa pilih nanti).

### Cek stok sebelum catat (wajib, juga untuk 1 pesanan)

Sebelum apa pun dipotong, app menghitung kebutuhan stok semua pesanan yang akan dicatat lalu tampilkan ringkasan:

```
Catat 41 pesanan?
✅ 38 pesanan siap   · Net Rp 4.215.000 · HPP Rp 2.890.000
⚠️ Stok kurang — 3 pesanan tidak bisa dicatat:
   Dino Rex   butuh 41 · stok 38 · kurang 3  → 18 Des (2), 19 Des (1)
   Biasanya karena ada restock yang belum diinput.
[ Batal ]   [ Catat 38 yang cukup ]
```

Aturan:
- Stok dibagi **urut tanggal kirim terlama dulu**; kalau habis, pesanan **terbaru** yang gak kebagian.
- Satu pesanan dicatat **utuh atau tidak sama sekali** (gak ada potong sebagian).
- Buku yang sama dari beberapa baris/listing dalam satu pesanan **digabung** dulu (temuan FIFO no. 4).
- Pesanan yang dilewati tetap di daftar dengan ⚠️ *"Stok kurang: <judul> kurang N"*; setelah restock diinput, otomatis bisa dicatat lagi.
- **Batal** = tidak ada yang berubah.
- Hasil dikirim ke Sheets **sekali** di akhir (satu `save()`), bukan per pesanan.

### File

`js/shopee.js` (logic: mapping, saran judul, cek stok, catat; modal), render tab di `render.js` (modify minimal), tombol nav + `goTab` di `index.html` / `app.js`, state `shopeeOrders` / `shopeeLinks` / `shopeeMap` di `state.js` (ikut payload `syncToSheets`).

---

## Edge cases

- Pesanan berubah status lagi setelah ditarik → upsert menimpa baris yang sama, gak dobel
- Trigger gagal semalam → jendela malam berikutnya mulai dari `lastPull` terakhir yang sukses
- Escrow belum tersedia (mis. baru dibayar) → `netIncome` kosong, baris tampil dengan ⚠ "net belum ada", gak bisa dicatat sampai tarikan berikutnya
- Refresh token kadaluarsa (> 30 hari gak jalan) → app tampil "Toko perlu dihubungkan ulang"
- Stok buku gak cukup → modal blok seperti sale manual
- `bootFetching` guard tetap berlaku: catat Shopee gak boleh sync sebelum boot fetch selesai
- Sale Shopee dihapus di app → link ikut dihapus supaya pesanan balik ke Siap dicatat
- Listing dihapus lalu dibuat ulang di Shopee → `itemId` baru → perlu dipetakan ulang (mapping lama dibiarkan)
- Listing dipetakan ke buku yang belum ada di app → tambah buku dulu (Stok Buku), baru petakan
- Buku di mapping dihapus dari app → baris jadi ⚠️ lagi, minta petakan ulang
- Sync ditolak pengaman (`⛔ Ditolak`) setelah "Catat semua" → data app lama; refresh app, mapping & link yang belum tersimpan harus diulang. Catat semua dikirim **sekali** di akhir (bukan per pesanan)
- `shopee_map` dan `shopee_links` ditulis clear + rewrite (sama seperti sheet lain), jadi app dengan data lama bisa menghapus mapping. Saat membangun langkah 3: tambahkan keduanya ke `SYNC_GUARD_TABLES` di `Pengaman.gs`, **dengan syarat** tabel hanya dicek kalau payload memang membawa field-nya (app versi lama yang gak kirim `shopeeMap` gak boleh bikin semua sync ditolak)

---

## Kasus nyata: isi pesanan ≠ yang dikirim (22 Des 2026)

Net Shopee selalu = yang benar-benar dibayar. Yang bisa salah adalah **buku yang dipotong** (app pakai isi pesanan asli).

| Kasus | Kapan ketahuan | Cara beres |
|---|---|---|
| Batal sebagian (seller batalkan 1 item, Shopee tetap catat isi lama, net cuma untuk yang dikirim) | Sebelum dicatat (biasanya tampil ⚠️ stok kurang / net kecil) | **Sesuaikan & catat**: di modal Catat kurangi qty buku yang tidak dikirim (tidak bisa melebihi isi pesanan). Yang dipotong cuma yang dikirim; `editNote` = "Shopee: isi disesuaikan, dikirim X dari Y buku (tidak dikirim: …)" |
| Refund / penyesuaian setelah dana dilepas (pesanan COMPLETED, Seller Centre: "Penyesuaian Pesanan") | Setelah dicatat | **Retur** existing per judul yang tidak terkirim: qty, 📦 Balik ke Stok, refund = nominal penyesuaian (dibagi per judul, total harus pas), tanggal = tanggal penyesuaian. Muncul otomatis di **Perlu dicek**. Laporan Keuangan + Cashflow ikut benar; baris Penjualan / Dashboard / Laporan performa tetap angka asli (perilaku Retur umum) |

- API (terbukti dari `shopeeDebugEscrow`, 22 Des): `escrow_amount` **tidak berubah** oleh penyesuaian setelah dana dilepas. Nominalnya ada di `total_adjustment_amount` (−145.674), hasil akhirnya di `escrow_amount_after_adjustment` (145.676).
- Kolom **Penyesuaian Pesanan** di `shopee_orders` = `total_adjustment_amount`. `netIncome` sengaja **tidak** diganti: refund dicatat lewat Retur, jadi mengganti net = potongan dobel.
- Angka penyesuaian diambil lewat `get_escrow_detail` per pesanan. Jalur `get_escrow_detail_batch` menghasilkan 0 untuk pesanan yang sama (22 Des), jadi tidak dipakai untuk pesanan COMPLETED.
- Tiap tarikan mengecek ulang pesanan COMPLETED yang update terakhirnya ≤ 30 hari (`shopeeRecheckAdjustments_`), karena belum pasti penyesuaian mengubah `update_time`. Kalau cek ini gagal, pesanan tetap tersimpan dan Google kirim email error.
- **Perlu dicek** menampilkan penyesuaian pesanan yang sudah dicatat sampai total refund di Retur = nominalnya, atau owner klik **Tandai beres** (disimpan di `shopee_links.adjDone` = nominal yang dibereskan; nominal berubah lagi → muncul lagi). Tandai beres tidak mengubah uang/stok.
- Deteksi otomatis batal sebagian (usulan, belum dibuat): tandai kalau net < ±60% nilai barang (Σ harga × qty). Bukan "net < HPP" — owner kadang sengaja jual rugi (dead stock).

## Setup (owner, sekali)

1. Tunggu approval profil developer (≤ 27 Des 2026)
2. Console → App List → Create App: tipe *Seller In-house*, API v2, redirect domain `script.google.com`, izin **Order** + **Payment**
3. Isi Script Properties: Partner ID, Partner Key, host sandbox
4. Paste `GAS-Shopee`, update `doGet` / `loadData` / `syncData`, deploy versi baru (URL tetap sama: Manage deployments → Edit → New version)
5. Jalankan `shopeeConnectLink()` → izinkan toko sandbox → `shopeeBackfill(7)` → cek sheet
6. Go Live → ganti ke Partner Key + host live → hubungkan toko asli → `shopeeSetupTrigger()`

---

## Urutan kerja

1. ✅ `GAS-Shopee` + hook `doGet` / `loadData` / `syncData` → diuji di sheet salinan, lalu live (Version 17)
2. ✅ Go Live, backfill 30 hari di sheet asli
3. ✅ (kode, 22 Des 2026) GAS: sheet `shopee_map` (baca di `shopeeLoad_`, tulis di `shopeeSyncLinks_`) + `shopee_links`/`shopee_map` masuk pengaman sebagai tabel opsional. **Belum dipasang** — dipasang + deploy bareng rilis tab Shopee (langkah 6), karena sebelum itu app belum mengirim `shopeeMap`
4. ✅ (kode, 22 Des 2026) Tab Shopee read-only (daftar per tanggal kirim + net + status ✅/⚠️). `js/shopee.js` = logic tanpa DOM, render di `render.js`. Data Shopee **tidak** disimpan ke localStorage dan **tidak** ikut `syncToSheets`. Tambahan: input **Mulai dari** (default 2026-11-29 — buffer 2 hari sebelum Desember, preferensi per perangkat) — pesanan dikirim sebelum tanggal ini dianggap sudah diinput manual; peringatan kalau ada sale `shopee` manual sejak tanggal itu (risiko dobel catat)
5. ✅ (kode, 22 Des 2026) Modal Petakan listing (`js/shopee-ui.js`): tombol Petakan di bagian 1, link petakan/ubah per baris produk di bagian 2; saran judul jadi tombol + (tidak di-prefill — owner klik sendiri), kata dari nama variasi berbobot 3; cari semua buku termasuk stok 0; hapus mapping. `shopeeMap` ikut payload sync **hanya kalau** `S.shopee.mapLoaded` (GAS mengembalikan array `map` tanpa error) — kalau tidak, simpan ditolak dengan toast. Butuh GAS langkah 3 ter-deploy **sebelum** app di-push
6. ✅ (kode, 22 Des 2026) Catat 1 pesanan: tombol **Catat** di pesanan ✅ → modal konfirmasi (buku + stok sebelum→sesudah, net, HPP **sesuai stok saat ini** via `fifoSim`, catatan, customer, tanggal bisa diubah). Saat konfirmasi view dihitung ulang + stok dicek lagi, lalu `fifoDeduct` per buku (sudah digabung), sale satuan (1 buku qty 1) atau bundle, `via:'shopee'`, link ke `shopee_links`. `shopeeLinks` ikut payload sync bareng `shopeeMap` (syarat sama: `mapLoaded`). Link yang `saleId`-nya sudah tidak ada di sales diabaikan → pesanan bisa dicatat ulang setelah sale dihapus
7. ✅ (kode, 22 Des 2026) Catat semua yang siap: tombol di bagian 2, **ikut filter tanggal** (1 hari atau semua). Modal ringkasan: jumlah siap + net/HPP/profit, stok kurang per buku (butuh / stok tersisa / tanggal terkena), jumlah yang belum siap. `planBulk`: stok dibagi urut tanggal kirim terlama; pesanan lebih lama **di luar cakupan tetap mencadangkan stok** (mencatat 1 hari gak mengambil jatah hari sebelumnya); utuh atau tidak sama sekali. Eksekusi: rencana dihitung ulang, stok dicek lagi per pesanan, satu `save()` = satu sync. Juga: filter tanggal kirim di bagian 2 (default tanggal terlama, panah ← →), rincian status di kartu Belum dicatat
8. Seksi Perlu dicek
9. `shopeeSetupTrigger` (trigger harian) — bisa kapan saja, gak tergantung app

---

## Pertanyaan terbuka

- (Selesai 21 Des 2026) Aturan instan/sameday: lihat **Pemetaan pesanan → sale**

Diputuskan 21 Des 2026 (owner: "you decide"): bagian 2 menampilkan **semua** pesanan belum dicatat dengan statusnya; riwayat cukup lewat **tab Penjualan** (tidak ada seksi Sudah dicatat di tab Shopee); tawaran **"Catat sekarang?"** setelah simpan mapping **dipakai**.
- Kolom readable "Produk" (`Judul A ×1; Judul B ×2`) di `shopee_orders`: ditunda, owner bilang nanti
- Rekap harian (tab rumus terpisah): ditunda
- Format kolom uang tidak kena ke baris yang tersembunyi filter saat backfill jalan → matikan filter sebelum Run manual (owner memilih tidak diperbaiki di kode)
