/* ══════════════════════════════════════════════════════════
   SyntaxLab Kasir & Laba — logika aplikasi (SPA demo)
   Alpine.js + Chart.js + localStorage (tanpa backend)
   ══════════════════════════════════════════════════════════ */

const WA_NUMBER = '6281392684232';
const STORAGE_KEY = 'syntaxlab-kasir:v1';
const DEFAULT_STORE_NAME = 'Kopi Senja Nusantara';

/* Instance Chart.js disimpan di luar state Alpine agar tidak ter-proxy
   (Alpine mem-proxy objek reaktif; instance Chart bisa rusak karenanya). */
let chartInstance = null;

/* Data 6 hari sebelumnya (statis). Hari ke-7 dihitung dari transaksi hari ini. */
const SAMPLE_HISTORY = [
  { omzet: 145000, laba: 68000 },
  { omzet: 189000, laba: 95000 },
  { omzet: 162000, laba: 78000 },
  { omzet: 210000, laba: 112000 },
  { omzet: 178000, laba: 89000 },
  { omzet: 235000, laba: 128000 },
];

/* Biaya bulanan bawaan: sewa, gaji, listrik, dan lainnya */
const BIAYA_BULANAN_DEFAULT = { sewa: 500000, gaji: 300000, listrik: 100000, lainnya: 0 };

function normalisasiBiayaBulanan(sumber) {
  const hasil = { ...BIAYA_BULANAN_DEFAULT };
  if (sumber && typeof sumber === 'object') {
    Object.keys(hasil).forEach((kunci) => {
      const nilai = Number(sumber[kunci]);
      hasil[kunci] = Number.isFinite(nilai) ? Math.max(0, nilai) : BIAYA_BULANAN_DEFAULT[kunci];
    });
  }
  return hasil;
}

/* ── Helper format & tanggal ─────────────────────────────── */
function fmtRupiah(n) {
  const v = Math.round(Number(n) || 0);
  return 'Rp ' + v.toLocaleString('id-ID');
}

function fmtCompact(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1000) return 'Rp ' + Math.round(v / 1000) + 'rb';
  return fmtRupiah(v);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dateStr(d) {
  const date = d || new Date();
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function timeStr(d) {
  const date = d || new Date();
  return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
}

function makeId(prefix) {
  return prefix + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
}

function sampleDayLabels() {
  const fmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' });
  const labels = [];
  for (let i = 6; i >= 1; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    labels.push(fmt.format(d).replace('.', ''));
  }
  return labels;
}

/* ── Data awal (seed) ────────────────────────────────────── */
function seedProducts() {
  return [
    { id: 'p1', name: 'Es Kopi Susu Aren', sku: 'KSN-001', cost: 8000, price: 18000 },
    { id: 'p2', name: 'Americano Ice', sku: 'KSN-002', cost: 6500, price: 15000 },
    { id: 'p3', name: 'Croissant Butter', sku: 'KSN-003', cost: 9000, price: 20000 },
    { id: 'p4', name: 'Matcha Latte', sku: 'KSN-004', cost: 10000, price: 22000 },
  ];
}

function seedTransactions(products) {
  const byName = (name) => products.find((p) => p.name === name) || products[0];
  const make = (name, qty, minutesAgo) => {
    const p = byName(name);
    const d = new Date(Date.now() - minutesAgo * 60000);
    return {
      id: makeId('tx'),
      productId: p.id,
      name: p.name,
      qty: qty,
      cost: p.cost,
      price: p.price,
      total: p.price * qty,
      date: dateStr(d),
      time: timeStr(d),
      status: 'Lunas',
    };
  };
  return [
    make('Es Kopi Susu Aren', 2, 120),
    make('Americano Ice', 1, 65),
    make('Matcha Latte', 1, 30),
  ];
}

function loadStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    return null;
  }
}

/* ══════════════════════════════════════════════════════════
   Komponen utama Alpine
   ══════════════════════════════════════════════════════════ */
document.addEventListener('alpine:init', () => {
  Alpine.data('posApp', () => ({
    storeName: DEFAULT_STORE_NAME,
    role: 'owner', // 'owner' | 'kasir'
    activeTab: 'dashboard', // 'dashboard' | 'hpp' | 'struk'
    products: [],
    transactions: [],

    modalOpen: false,
    newProduct: { name: '', sku: '', cost: '', price: '' },

    hpp: { name: '', material: '', packagingOp: '', margin: 45 },

    receipt: { buyer: '', payment: 'Tunai', note: '', qtys: {} },
    copyFeedback: false,
    copyTimer: null,
    biayaBulanan: { ...BIAYA_BULANAN_DEFAULT },

    /* Tur onboarding (popup sambutan + highlight langkah) */
    tourSeen: false,
    tourWelcome: false,
    tourActive: false,
    tourStep: 0,
    tourPos: { top: 0, left: 0 },
    tourSteps: [
      { id: 'kpi', target: '#kpiGrid', tab: 'dashboard', dynamic: 'kpi', title: 'Ringkasan real-time', text: 'Omzet, modal (HPP), dan laba kotor hari ini terhitung otomatis setiap penjualan dicatat.' },
      { id: 'katalog', target: '#katalogKasir', tab: 'dashboard', title: 'Catat penjualan 1 klik', text: 'Klik tombol "+ Jual" pada produk — transaksi langsung tercatat dan angka di langkah sebelumnya berubah. Silakan coba, lalu lanjut.' },
      { id: 'chart', target: '#chartCard', tab: 'dashboard', dynamic: 'chart', title: 'Grafik 7 hari terakhir', text: 'Batang hitam adalah omzet, abu-abu adalah laba kotor. Batang "Hari Ini" bergerak mengikuti transaksi.' },
      { id: 'role', target: '#roleSwitcher', tab: 'dashboard', dynamic: 'role', title: 'Mode Owner & Kasir', text: 'Klik Kasir: laba kotor, margin kotor, laba bersih, dan input biaya langsung disembunyikan. Klik Owner untuk membukanya lagi.' },
      { id: 'hpp', target: '#hppCard', tab: 'hpp', title: 'Kalkulator HPP & harga jual', text: 'Isi biaya bahan dan kemasan, geser target margin — harga jual ideal, laba kotor per pcs, dan proyeksinya terhitung. Lalu simpan ke katalog.' },
      { id: 'struk', target: '#receiptItems', tab: 'struk', title: 'Buat & cetak struk', text: 'Atur jumlah item untuk melihat preview nota terupdate, lalu klik Cetak Struk atau Salin Teks Nota.' },
    ],

    /* ── Siklus hidup ── */
    init() {
      const stored = loadStored();
      if (stored) {
        this.storeName = stored.storeName || DEFAULT_STORE_NAME;
        this.role = stored.role === 'kasir' ? 'kasir' : 'owner';
        this.products = Array.isArray(stored.products) ? stored.products : seedProducts();
        this.transactions = Array.isArray(stored.transactions)
          ? stored.transactions
          : seedTransactions(this.products);
        this.tourSeen = stored.tourSeen === true;
        this.biayaBulanan = normalisasiBiayaBulanan(stored.biayaBulanan);
      } else {
        this.products = seedProducts();
        this.transactions = seedTransactions(this.products);
        this.save();
      }
      this.ensureReceiptQtys();
      // DOM sudah ter-parse (script di akhir body); beri jeda 0 agar layout final.
      setTimeout(() => this.initChart(), 0);
      this.maybeShowTour();
    },

    save() {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            storeName: this.storeName,
            role: this.role,
            products: this.products,
            transactions: this.transactions,
            tourSeen: this.tourSeen,
            biayaBulanan: this.biayaBulanan,
          })
        );
      } catch (e) {
        /* localStorage tidak tersedia (mode privat dsb.) — demo tetap berjalan di memori */
      }
    },

    /* ── Navigasi & peran ── */
    setTab(tab) {
      this.activeTab = tab;
      if (tab === 'dashboard') {
        setTimeout(() => {
          if (chartInstance) chartInstance.resize();
          this.updateChart();
        }, 0);
      }
    },

    setRole(role) {
      // Ingat langkah tur saat ini berdasarkan identitas targetnya,
      // bukan nomor urut, agar tetap sama setelah daftar langkah berubah.
      const langkahAktif = this.currentTourStep();
      const idLangkahAktif = langkahAktif && langkahAktif.id ? langkahAktif.id : null;
      this.role = role;
      this.save();
      this.updateChart();
      if (role === 'kasir' && this.activeTab === 'hpp') this.setTab('dashboard');
      if (this.tourActive && idLangkahAktif) {
        const langkahTerlihat = this.langkahTurTerlihat();
        let indeksBaru = langkahTerlihat.findIndex((langkah) => langkah.id === idLangkahAktif);
        if (indeksBaru < 0) {
          const posisiLama = this.tourSteps.findIndex((langkah) => langkah.id === idLangkahAktif);
          indeksBaru = langkahTerlihat.findIndex(
            (langkah) => this.tourSteps.indexOf(langkah) > posisiLama
          );
        }
        if (indeksBaru >= 0) this.goTourStep(indeksBaru);
        else this.endTour();
      }
    },

    scrollToCatalog() {
      const el = document.getElementById('katalogKasir');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },

    resetDemo() {
      if (!confirm('Reset seluruh simulasi ke data awal? Produk, transaksi, nama toko, dan peran akan kembali seperti semula.')) return;
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (e) { /* abaikan */ }
      this.storeName = DEFAULT_STORE_NAME;
      this.role = 'owner';
      this.products = seedProducts();
      this.transactions = seedTransactions(this.products);
      this.receipt = { buyer: '', payment: 'Tunai', note: '', qtys: {} };
      this.hpp = { name: '', material: '', packagingOp: '', margin: 45 };
      this.newProduct = { name: '', sku: '', cost: '', price: '' };
      this.modalOpen = false;
      this.copyFeedback = false;
      this.tourSeen = false;
      this.tourWelcome = false;
      this.tourActive = false;
      this.tourStep = 0;
      this.biayaBulanan = { ...BIAYA_BULANAN_DEFAULT };
      this.clearTourHighlight();
      this.ensureReceiptQtys();
      this.save();
      this.setTab('dashboard');
      this.updateChart();
      this.maybeShowTour();
    },

    /* ── Tur onboarding ── */
    maybeShowTour() {
      if (this.tourSeen) return;
      setTimeout(() => {
        if (!this.tourSeen && !this.modalOpen && !this.tourActive) this.tourWelcome = true;
      }, 600);
    },

    startTour() {
      this.modalOpen = false;
      this.endTour();
      this.tourWelcome = true;
    },

    beginTour() {
      this.tourWelcome = false;
      this.tourActive = true;
      this.goTourStep(0);
    },

    goTourStep(index) {
      const step = this.langkahTurTerlihat()[index];
      if (!step) return;
      this.tourStep = index;
      this.clearTourHighlight();
      if (step.tab) this.setTab(step.tab);
      setTimeout(() => {
        const el = document.querySelector(step.target);
        if (el) {
          el.classList.add('tour-target-active');
          el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
        }
        setTimeout(() => this.positionTour(), 50);
      }, 60);
    },

    nextTourStep() {
      if (this.tourStep >= this.langkahTurTerlihat().length - 1) {
        this.finishTour();
        return;
      }
      this.goTourStep(this.tourStep + 1);
    },

    prevTourStep() {
      if (this.tourStep > 0) this.goTourStep(this.tourStep - 1);
    },

    skipTour() {
      this.tourWelcome = false;
      this.endTour();
      this.markTourSeen();
    },

    finishTour() {
      this.tourWelcome = false;
      this.endTour();
      this.markTourSeen();
    },

    endTour() {
      this.tourActive = false;
      this.clearTourHighlight();
    },

    markTourSeen() {
      if (!this.tourSeen) {
        this.tourSeen = true;
        this.save();
      }
    },

    clearTourHighlight() {
      if (typeof document === 'undefined' || !document.querySelectorAll) return;
      document.querySelectorAll('.tour-target-active').forEach((el) => el.classList.remove('tour-target-active'));
    },

    langkahTurTerlihat() {
      // Langkah Kalkulator HPP hanya tersedia untuk Owner.
      return this.role === 'kasir'
        ? this.tourSteps.filter((langkah) => langkah.tab !== 'hpp')
        : this.tourSteps;
    },

    currentTourStep() {
      return this.langkahTurTerlihat()[this.tourStep] || {};
    },

    tourStepText() {
      const step = this.currentTourStep();
      if (step.dynamic === 'kpi') {
        return this.role === 'kasir'
          ? 'Omzet tetap terlihat, tetapi laba kotor, margin kotor, dan laba bersih disembunyikan khusus untuk peran Kasir. Di langkah 4 nanti kita buka sebagai Owner.'
          : 'Omzet, modal (HPP), dan laba kotor hari ini terhitung otomatis setiap penjualan dicatat. Laba bersih dikurangi biaya operasional per hari.';
      }
      if (step.dynamic === 'chart') {
        return this.role === 'kasir'
          ? 'Batang hitam adalah omzet. Batang laba kotor sengaja disembunyikan untuk peran Kasir — kembali ke mode Owner untuk melihatnya.'
          : 'Batang hitam adalah omzet, abu-abu adalah laba kotor. Batang "Hari Ini" bergerak mengikuti transaksi.';
      }
      if (step.dynamic === 'role') {
        return this.role === 'kasir'
          ? 'Sedang mode Kasir: laba kotor, margin kotor, laba bersih, input biaya, dan Kalkulator HPP disembunyikan. Klik Owner untuk membuka semuanya.'
          : 'Klik Kasir: laba kotor, margin kotor, laba bersih, input biaya, dan menu Kalkulator HPP langsung disembunyikan. Klik Owner untuk membukanya lagi.';
      }
      return step.text || '';
    },

    positionTour() {
      const step = this.currentTourStep();
      if (!this.tourActive || !step.target) return;
      const el = document.querySelector(step.target);
      if (!el) return;
      if (window.innerWidth < 640) {
        this.tourPos = { top: 0, left: 0 };
        return;
      }
      const r = el.getBoundingClientRect();
      const w = Math.min(350, window.innerWidth - 24);
      const left = Math.min(Math.max(12, r.left), Math.max(12, window.innerWidth - w - 12));
      let top = r.bottom + 12;
      const estH = 200;
      if (top + estH > window.innerHeight - 12) top = Math.max(12, r.top - estH - 12);
      this.tourPos = { top: Math.round(top), left: Math.round(left) };
    },

    tourTooltipStyle() {
      const pos = this.tourPos;
      if (typeof window !== 'undefined' && window.innerWidth < 640) return {};
      return { top: pos.top + 'px', left: pos.left + 'px' };
    },

    /* ── Format ── */
    rupiah(n) {
      return fmtRupiah(n);
    },

    /* ── Transaksi hari ini & KPI ── */
    todayTransactions() {
      const today = dateStr();
      return this.transactions.filter((tx) => tx.date === today);
    },

    todayTransactionsDesc() {
      return this.todayTransactions().slice().reverse();
    },

    todayCount() {
      return this.todayTransactions().length;
    },

    totalOmzet() {
      return this.todayTransactions().reduce((sum, tx) => sum + (Number(tx.total) || 0), 0);
    },

    totalModal() {
      return this.todayTransactions().reduce((sum, tx) => sum + (Number(tx.cost) || 0) * (Number(tx.qty) || 0), 0);
    },

    totalLaba() {
      return this.totalOmzet() - this.totalModal();
    },

    totalBiayaBulanan() {
      // Nilai kosong atau negatif selalu dihitung sebagai 0.
      return ['sewa', 'gaji', 'listrik', 'lainnya'].reduce((total, kunci) => {
        const nilai = Number(this.biayaBulanan ? this.biayaBulanan[kunci] : 0) || 0;
        return total + Math.max(0, nilai);
      }, 0);
    },

    biayaHarian() {
      return this.totalBiayaBulanan() / 30;
    },

    labaBersih() {
      return this.totalLaba() - this.biayaHarian();
    },

    marginLabel() {
      const omzet = this.totalOmzet();
      if (!omzet) return '0%';
      const pct = (this.totalLaba() / omzet) * 100;
      return pct.toLocaleString('id-ID', { maximumFractionDigits: 1 }) + '%';
    },

    bestSeller() {
      const counts = {};
      this.todayTransactions().forEach((tx) => {
        const key = tx.productId || tx.name;
        if (!counts[key]) counts[key] = { name: tx.name, qty: 0 };
        counts[key].qty += Number(tx.qty) || 0;
      });
      let best = null;
      Object.values(counts).forEach((item) => {
        if (!best || item.qty > best.qty) best = item;
      });
      return best;
    },

    bestSellerName() {
      const best = this.bestSeller();
      return best ? best.name : '—';
    },

    bestSellerQtyLabel() {
      const best = this.bestSeller();
      return best ? best.qty + ' terjual hari ini' : 'Belum ada penjualan';
    },

    addSale(product) {
      if (!product) return;
      const now = new Date();
      this.transactions.push({
        id: makeId('tx'),
        productId: product.id,
        name: product.name,
        qty: 1,
        cost: Number(product.cost) || 0,
        price: Number(product.price) || 0,
        total: Number(product.price) || 0,
        date: dateStr(now),
        time: timeStr(now),
        status: 'Lunas',
      });
      this.save();
      this.updateChart();
    },

    deleteTransaction(id) {
      this.transactions = this.transactions.filter((tx) => tx.id !== id);
      this.save();
      this.updateChart();
    },

    /* ── Grafik Chart.js ── */
    omzetSeries() {
      return SAMPLE_HISTORY.map((d) => d.omzet).concat([this.totalOmzet()]);
    },

    labaSeries() {
      return SAMPLE_HISTORY.map((d) => d.laba).concat([this.totalLaba()]);
    },

    initChart() {
      const canvas = document.getElementById('omzetChart');
      if (!canvas || typeof Chart === 'undefined') return;
      if (chartInstance) chartInstance.destroy();

      chartInstance = new Chart(canvas, {
        type: 'bar',
        data: {
          labels: sampleDayLabels().concat(['Hari Ini']),
          datasets: [
            {
              label: 'Omzet',
              data: this.omzetSeries(),
              backgroundColor: '#18181B',
              borderRadius: 4,
              barPercentage: 0.62,
              categoryPercentage: 0.7,
            },
            {
              label: 'Laba Kotor',
              data: this.labaSeries(),
              backgroundColor: '#CBD5E1',
              borderRadius: 4,
              barPercentage: 0.62,
              categoryPercentage: 0.7,
              hidden: this.role !== 'owner',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              position: 'top',
              align: 'end',
              onClick: () => {},
              labels: {
                usePointStyle: true,
                pointStyle: 'circle',
                boxWidth: 6,
                boxHeight: 6,
                padding: 16,
                font: { family: '"Plus Jakarta Sans", sans-serif', size: 11, weight: '600' },
                color: '#52525B',
              },
            },
            tooltip: {
              backgroundColor: '#18181B',
              padding: 10,
              cornerRadius: 8,
              displayColors: false,
              titleFont: { family: '"Plus Jakarta Sans", sans-serif', size: 12, weight: '700' },
              bodyFont: { family: '"Plus Jakarta Sans", sans-serif', size: 12 },
              callbacks: {
                label: (ctx) => ' ' + ctx.dataset.label + ': ' + fmtRupiah(ctx.parsed.y),
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              border: { display: false },
              ticks: {
                font: { family: '"Plus Jakarta Sans", sans-serif', size: 10 },
                color: '#71717A',
                maxRotation: 0,
                autoSkip: true,
                maxTicksLimit: 7,
              },
            },
            y: {
              grid: { color: '#EEF2F7' },
              border: { display: false },
              ticks: {
                font: { family: '"Plus Jakarta Sans", sans-serif', size: 10 },
                color: '#71717A',
                maxTicksLimit: 5,
                callback: (v) => fmtCompact(v),
              },
            },
          },
        },
      });
    },

    updateChart() {
      if (!chartInstance) return;
      chartInstance.data.datasets[0].data = this.omzetSeries();
      chartInstance.data.datasets[1].data = this.labaSeries();
      chartInstance.data.datasets[1].hidden = this.role !== 'owner';
      chartInstance.update();
    },

    /* ── Produk ── */
    ensureReceiptQtys() {
      const qtys = Object.assign({}, this.receipt.qtys);
      let changed = false;
      this.products.forEach((p) => {
        if (!(p.id in qtys)) {
          qtys[p.id] = 0;
          changed = true;
        }
      });
      if (changed) this.receipt.qtys = qtys;
    },

    nextSku() {
      return 'PRD-' + String(this.products.length + 1).padStart(3, '0');
    },

    addProductFromModal() {
      const name = (this.newProduct.name || '').trim();
      const cost = Math.max(0, Math.round(Number(this.newProduct.cost) || 0));
      const price = Math.max(0, Math.round(Number(this.newProduct.price) || 0));
      if (!name || price <= 0) return;

      this.products.push({
        id: makeId('p'),
        name: name,
        sku: (this.newProduct.sku || '').trim() || this.nextSku(),
        cost: cost,
        price: price,
      });
      this.ensureReceiptQtys();
      this.save();
      this.modalOpen = false;
      this.newProduct = { name: '', sku: '', cost: '', price: '' };
    },

    newProductMarginLabel() {
      const cost = Number(this.newProduct.cost) || 0;
      const price = Number(this.newProduct.price) || 0;
      if (cost <= 0 || price <= 0) return '';
      const pct = ((price - cost) / price) * 100;
      return 'Margin kotor ' + pct.toLocaleString('id-ID', { maximumFractionDigits: 1 }) + '% · laba kotor ' + fmtRupiah(price - cost) + ' per pcs';
    },

    /* ── Kalkulator HPP ── */
    hppTotal() {
      return (Number(this.hpp.material) || 0) + (Number(this.hpp.packagingOp) || 0);
    },

    hppPrice() {
      const cost = this.hppTotal();
      if (cost <= 0) return 0;
      // Margin dibatasi 10 sampai 90 persen agar harga jual selalu terdefinisi.
      const margin = Math.min(Math.max(Number(this.hpp.margin) || 0, 10), 90);
      return Math.round(cost / (1 - margin / 100));
    },

    hppProfit() {
      return this.hppPrice() - this.hppTotal();
    },

    hppProjection() {
      // Asumsi 30 pcs/hari × 30 hari.
      return this.hppProfit() * 30 * 30;
    },

    saveHppToCatalog() {
      const name = (this.hpp.name || '').trim();
      const cost = Math.round(this.hppTotal());
      const price = this.hppPrice();
      if (!name || cost <= 0 || price <= 0) return;

      this.products.push({
        id: makeId('p'),
        name: name,
        sku: this.nextSku(),
        cost: cost,
        price: price,
      });
      this.ensureReceiptQtys();
      this.save();
      this.setTab('dashboard');
    },

    /* ── Cetak Struk ── */
    qtyOf(productId) {
      return Number(this.receipt.qtys[productId]) || 0;
    },

    changeQty(productId, delta) {
      const next = Math.max(0, Math.min(99, this.qtyOf(productId) + delta));
      this.receipt.qtys[productId] = next;
    },

    receiptItems() {
      return this.products
        .filter((p) => this.qtyOf(p.id) > 0)
        .map((p) => ({
          id: p.id,
          name: p.name,
          price: Number(p.price) || 0,
          qty: this.qtyOf(p.id),
          subtotal: (Number(p.price) || 0) * this.qtyOf(p.id),
        }));
    },

    receiptTotal() {
      return this.receiptItems().reduce((sum, item) => sum + item.subtotal, 0);
    },

    receiptDateLabel() {
      const now = new Date();
      const tgl = new Intl.DateTimeFormat('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(now);
      return tgl + ', ' + timeStr(now) + ' WIB';
    },

    buildReceiptText() {
      const items = this.receiptItems();
      const lines = [];
      lines.push('*' + this.storeName + '*');
      lines.push('Nota Pesanan');
      lines.push('--------------------------------');
      lines.push('Tanggal : ' + this.receiptDateLabel());
      lines.push('Pembeli : ' + ((this.receipt.buyer || '').trim() || '-'));
      lines.push('Pembayaran : ' + this.receipt.payment);
      lines.push('--------------------------------');
      items.forEach((item, i) => {
        lines.push((i + 1) + '. ' + item.name + ' x' + item.qty + ' - ' + fmtRupiah(item.subtotal));
      });
      lines.push('--------------------------------');
      if ((this.receipt.note || '').trim()) lines.push('Catatan: ' + this.receipt.note.trim());
      lines.push('*Total Bayar: ' + fmtRupiah(this.receiptTotal()) + '*');
      lines.push('Terima kasih atas pembelian Anda!');
      return lines.join('\n');
    },

    printReceipt() {
      if (!this.receiptItems().length) return;
      // CSS @media print di style.css memastikan hanya nota yang tercetak.
      window.print();
    },

    waCtaUrl(message) {
      return 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(message);
    },

    async copyReceipt() {
      if (!this.receiptItems().length) return;
      const text = this.buildReceiptText();
      try {
        await navigator.clipboard.writeText(text);
      } catch (e) {
        // Fallback untuk konteks di mana Clipboard API tidak tersedia (mis. file://).
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
        } catch (err) { /* abaikan — feedback tetap ditampilkan */ }
        ta.remove();
      }
      this.copyFeedback = true;
      if (this.copyTimer) clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => {
        this.copyFeedback = false;
      }, 2000);
    },
  }));
});
