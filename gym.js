/* Modul Gym (dulu GymLog): sesi latihan, jenis latihan, pengukuran fisik, laporan, log.
   Berbicara ke backend lewat MS.rpc(namaFungsi, ...argumen). Bacaan disimpan di perangkat
   (mg_*) agar tetap tampil saat offline; menyimpan perubahan butuh internet. */
window.Gym = (() => {
  'use strict';

  let MS = null;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => MS.esc(s);
  const KAT = ['Dada', 'Punggung', 'Kaki', 'Bahu', 'Lengan', 'Perut & Core'];
  const st = { view: 'dash', period: 'month', sesi: [], latihan: [], fisik: [], report: null, loaded: {} };

  /* ---------- Baca dengan cadangan offline ---------- */
  async function read(key, fn, args) {
    try {
      const d = await MS.rpc(fn, ...(args || []));
      try { localStorage.setItem('mg_' + key, JSON.stringify(d)); } catch { /* penuh */ }
      $('#gymOffline').hidden = true;
      return d;
    } catch (e) {
      if (MS.softErr(e)) {
        let c = null;
        try { c = localStorage.getItem('mg_' + key); } catch { /* abaikan */ }
        if (c) { $('#gymOffline').hidden = false; return JSON.parse(c); }
      }
      throw e;
    }
  }

  const errBox = (sel, e) => { const el = $(sel); if (el) el.innerHTML = `<p class="error center">${esc(e.message)}</p>`; };

  function needOnline() {
    if (!navigator.onLine) { MS.toast('Menyimpan data Gym butuh internet'); return true; }
    return false;
  }

  const dmy = s => MS.dmy(s);
  const fmtN = (n, d) => MS.fmtN(n, d);
  const jam = s => s.waktuMulai ? ` · ${esc(s.waktuMulai)}${s.waktuSelesai ? '–' + esc(s.waktuSelesai) : ''}` : '';

  /* ---------- Data bersama ---------- */
  async function loadLatihan(force) {
    if (!force && st.loaded.latihan) return st.latihan;
    st.latihan = await read('latihan', 'getJenisLatihanList');
    st.loaded.latihan = true;
    $('#gLatDatalist').innerHTML = st.latihan.map(l => `<option value="${esc(l.namaLatihan)}">${esc(l.kategoriOtot)}</option>`).join('');
    return st.latihan;
  }
  async function loadSesi(force) {
    if (!force && st.loaded.sesi) return st.sesi;
    st.sesi = await read('sesi', 'getSesiList');
    st.loaded.sesi = true;
    return st.sesi;
  }
  async function loadFisik(force) {
    if (!force && st.loaded.fisik) return st.fisik;
    st.fisik = await read('fisik', 'getPengukuranFisikList');
    st.loaded.fisik = true;
    return st.fisik;
  }

  function invalidate() { st.loaded = {}; }

  function reset() {
    invalidate();
    st.sesi = []; st.latihan = []; st.fisik = []; st.report = null;
    try {
      Object.keys(localStorage).filter(k => k.startsWith('mg_')).forEach(k => localStorage.removeItem(k));
    } catch { /* abaikan */ }
  }

  /* ---------- Navigasi dalam Gym ---------- */
  function setView(v) {
    st.view = v;
    $$('#gymNav .chip').forEach(b => b.classList.toggle('on', b.dataset.gv === v));
    $$('.gview').forEach(el => { el.hidden = el.id !== 'gv-' + v; });
    renderView();
  }

  function show() {
    const cloud = MS.cloud();
    $('#gymLocal').hidden = cloud;
    $('#gymBody').hidden = !cloud;
    if (cloud) setView(st.view);
  }

  function renderView() {
    switch (st.view) {
      case 'dash': return loadDash(st.period);
      case 'sesi': return renderSesiList();
      case 'latihan': return renderLatList();
      case 'fisik': return renderFisList();
      case 'laporan': return initReport();
      case 'log': return renderLog();
    }
  }

  /* ---------- Ringkasan ---------- */
  function chartSvg(points) {
    if (!points.length) return '<p class="muted center">Belum ada sesi pada periode ini.</p>';
    const pts = points.slice(-40);
    const W = 340, H = 170, pl = 40, pr = 8, pt = 10, pb = 24;
    const max = Math.max(...pts.map(p => p.volumeKg), 1);
    const n = pts.length;
    const slot = (W - pl - pr) / n;
    const bw = Math.min(30, slot * 0.66);
    const base = H - pb;
    const y = v => pt + (base - pt) * (1 - v / max);
    const cx = i => pl + slot * (i + 0.5);
    const short = d => { const [, m, dd] = d.split('-'); return `${+dd}/${+m}`; };
    let g = '';
    [0, 0.5, 1].forEach(f => {
      const yy = y(max * f);
      g += `<line x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}"/><text x="${pl - 4}" y="${yy + 3}" text-anchor="end">${fmtN(Math.round(max * f))}</text>`;
    });
    const bars = pts.map((p, i) =>
      `<rect class="bar" x="${cx(i) - bw / 2}" y="${y(p.volumeKg)}" width="${bw}" height="${Math.max(1, base - y(p.volumeKg))}" rx="3"><title>${dmy(p.tanggal)}: ${fmtN(p.volumeKg)} kg</title></rect>`).join('');
    const labelIdx = n <= 4 ? pts.map((_, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];
    const labels = labelIdx.map(i => `<text x="${cx(i)}" y="${H - 8}" text-anchor="middle">${short(pts[i].tanggal)}</text>`).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik volume beban per hari latihan">${g}${bars}${labels}</svg>`;
  }

  function sesiCard(s, actions) {
    return `<div class="card gcard" data-sid="${esc(s.id)}">
      <div class="ghead"><b class="gno">${esc(s.nomorSesi)}</b><span class="muted small">${dmy(s.tanggal)}${jam(s)}</span></div>
      <div class="gstats"><span><b>${s.totalSet}</b> set</span><span><b>${fmtN(s.totalVolumeKg)}</b> kg</span></div>
      <div class="items">${esc(s.catatan || '-')}</div>
      <div class="gdetail" hidden></div>
      ${actions ? `<div class="gact">
        <button class="smallbtn" data-sesi-detail="${esc(s.id)}">Rincian</button>
        <button class="smallbtn" data-sesi-edit="${esc(s.id)}">Ubah</button>
        <button class="smallbtn danger" data-sesi-del="${esc(s.id)}">Hapus</button></div>` : ''}
    </div>`;
  }

  let dashSeq = 0;
  async function loadDash(period) {
    st.period = period;
    const seq = ++dashSeq;                        // abaikan jawaban lama bila periode sudah diganti lagi
    $$('#gPeriod .chip').forEach(b => b.classList.toggle('on', b.dataset.gp === period));
    $('#gKpi').innerHTML = MS.skelKpi();
    $('#gChart').innerHTML = '<div class="skel skel-chart" aria-hidden="true"></div>';
    $('#gRecent').innerHTML = MS.skelRows(2);
    try {
      const d = await read('dash_' + period, 'getDashboardData', [period]);
      if (seq !== dashSeq) return;
      const s = d.summary;
      const diff = s.weightChangeKg;
      const diffTxt = !s.latestWeightKg ? 'Belum ada pengukuran'
        : diff === 0 ? 'Tidak berubah' : `${diff > 0 ? '▲' : '▼'} ${fmtN(Math.abs(diff), 1)} kg dari sebelumnya`;
      $('#gKpi').innerHTML = `
        <div class="kpi"><div class="kl">Sesi latihan</div><div class="kv">${fmtN(s.totalSesi)}</div><div class="ks">Kunjungan gym</div></div>
        <div class="kpi"><div class="kl">Volume angkatan</div><div class="kv">${fmtN(s.totalVolumeKg)} <small>kg</small></div><div class="ks">Akumulasi beban</div></div>
        <div class="kpi"><div class="kl">Set &amp; repetisi</div><div class="kv">${fmtN(s.totalSet)} <small>set</small></div><div class="ks">${fmtN(s.totalReps)} repetisi</div></div>
        <div class="kpi"><div class="kl">Berat terkini</div><div class="kv">${s.latestWeightKg ? fmtN(s.latestWeightKg, 1) : '-'} <small>kg</small></div><div class="ks">${esc(diffTxt)}</div></div>`;
      $('#gChart').innerHTML = chartSvg(d.chartData || []);
      $('#gRecent').innerHTML = (d.recentSessions || []).length
        ? d.recentSessions.map(x => sesiCard(x, false)).join('')
        : '<p class="muted center">Belum ada sesi. Tekan "Catat Sesi" untuk memulai.</p>';
    } catch (e) {
      if (seq !== dashSeq) return;
      errBox('#gKpi', e); $('#gChart').innerHTML = ''; $('#gRecent').innerHTML = '';
    }
  }

  /* ---------- Sesi ---------- */
  async function renderSesiList() {
    const box = $('#gSesiList');
    box.innerHTML = MS.skelRows(3);
    try {
      await loadSesi(true);
      filterSesi();
    } catch (e) { errBox('#gSesiList', e); }
  }

  function filterSesi() {
    const q = ($('#gSesiSearch').value || '').toLowerCase().trim();
    const list = st.sesi.filter(s => !q || s.nomorSesi.toLowerCase().includes(q) || (s.catatan || '').toLowerCase().includes(q));
    $('#gSesiList').innerHTML = list.length ? list.map(s => sesiCard(s, true)).join('')
      : `<p class="muted center">${st.sesi.length ? 'Tidak ada yang cocok.' : 'Belum ada riwayat sesi gym.'}</p>`;
  }

  async function toggleDetail(id, btn) {
    const card = btn.closest('.gcard');
    const box = card.querySelector('.gdetail');
    if (!box.hidden) { box.hidden = true; return; }
    const s = st.sesi.find(x => x.id === id);
    if (!s) return;
    box.hidden = false;
    box.innerHTML = '<span class="muted">Memuat rincian…</span>';
    try {
      const sets = await read('detail_' + s.nomorSesi, 'getSesiDetail', [s.nomorSesi]);
      const groups = {};
      sets.forEach(x => { (groups[x.namaLatihan] = groups[x.namaLatihan] || []).push(x); });
      box.innerHTML = Object.keys(groups).length
        ? Object.keys(groups).map(k => `<p><b>${esc(k)}</b><br><span class="muted">${groups[k].map(x => `${fmtN(x.bebanKg, 1)} kg × ${x.repetisi}`).join(' · ')}</span></p>`).join('')
        : '<span class="muted">Tidak ada rincian set.</span>';
    } catch (e) { box.innerHTML = `<span class="error">${esc(e.message)}</span>`; }
  }

  /* Modal */
  function openModal(id) {
    const m = $('#' + id);
    m.hidden = false;
    document.body.classList.add('modal-open');
    const f = m.querySelector('input:not([type=hidden]),select,textarea');
    if (f) setTimeout(() => f.focus(), 50);
  }
  function closeModals() {
    $$('.modal-backdrop').forEach(m => { m.hidden = true; });
    document.body.classList.remove('modal-open');
  }

  const stripSetNote = n => String(n || '').replace(/^[\d.,]+ kg × [\d.,]+ reps(?: • )?/, '');
  const stripSesiNote = c => {
    c = String(c || '');
    if (/^\d+ Set • Total [\d.,]+ kg$/.test(c)) return '';
    return c.replace(/ \(\d+ Set • Total [\d.,]+ kg\)$/, '');
  };

  function addSetRow(nama, beban, reps, note) {
    const row = document.createElement('div');
    row.className = 'set-row';
    row.innerHTML = `
      <input class="set-lat" list="gLatDatalist" placeholder="Pilih / ketik latihan" value="${esc(nama || '')}" aria-label="Latihan" autocomplete="off">
      <div class="set-grid">
        <label>Beban (kg)<input class="set-beban" type="number" inputmode="decimal" step="0.5" min="0" value="${beban ?? 20}"></label>
        <label>Repetisi<input class="set-reps" type="number" inputmode="numeric" min="0" value="${reps ?? 10}"></label>
        <button type="button" class="icon danger" data-rmset aria-label="Hapus set">✕</button>
      </div>
      <input class="set-note" placeholder="Catatan set (opsional)" value="${esc(note || '')}" aria-label="Catatan set">`;
    $('#gSets').appendChild(row);
    calcVol();
  }

  function calcVol() {
    let t = 0;
    $$('#gSets .set-row').forEach(r => { t += (MS.num(r.querySelector('.set-beban').value)) * (MS.num(r.querySelector('.set-reps').value)); });
    $('#gSesiVol').textContent = fmtN(t, 1) + ' kg';
    return t;
  }

  async function openSesi(item) {
    try { await loadLatihan(); } catch { /* datalist tetap kosong, boleh ketik bebas */ }
    $('#mSesiTitle').textContent = item ? 'Ubah ' + item.nomorSesi : 'Catat Sesi Gym';
    $('#gSesiId').value = item ? item.id : '';
    $('#gSesiNomor').value = item ? item.nomorSesi : '';
    $('#gSesiTgl').value = item ? item.tanggal : MS.todayStr();
    $('#gSesiMulai').value = item ? item.waktuMulai : '';
    $('#gSesiSelesai').value = item ? item.waktuSelesai : '';
    $('#gSesiCatatan').value = item ? stripSesiNote(item.catatan) : '';
    $('#gSets').innerHTML = '';
    if (!item) { addSetRow(); addSetRow(); addSetRow(); openModal('modal-sesi'); return; }
    openModal('modal-sesi');
    $('#gSets').innerHTML = '<p class="muted">Memuat rincian set…</p>';
    try {
      const sets = await read('detail_' + item.nomorSesi, 'getSesiDetail', [item.nomorSesi]);
      $('#gSets').innerHTML = '';
      if (sets.length) sets.forEach(x => addSetRow(x.namaLatihan, x.bebanKg, x.repetisi, stripSetNote(x.catatanSet)));
      else addSetRow();
    } catch (e) { $('#gSets').innerHTML = ''; addSetRow(); MS.toast('Gagal memuat rincian: ' + e.message); }
  }

  async function saveSesi() {
    if (needOnline()) return;
    const tgl = $('#gSesiTgl').value;
    if (!tgl) return MS.toast('Pilih tanggal sesi');
    const sets = $$('#gSets .set-row').map(r => ({
      namaLatihan: r.querySelector('.set-lat').value.trim(),
      bebanKg: MS.num(r.querySelector('.set-beban').value),
      repetisi: MS.num(r.querySelector('.set-reps').value),
      catatanSet: r.querySelector('.set-note').value.trim()
    })).filter(x => x.namaLatihan);
    if (!sets.length) return MS.toast('Isi minimal satu set dengan nama latihan');
    const payload = {
      id: $('#gSesiId').value, nomorSesi: $('#gSesiNomor').value, tanggal: tgl,
      waktuMulai: $('#gSesiMulai').value, waktuSelesai: $('#gSesiSelesai').value,
      catatan: $('#gSesiCatatan').value.trim(), sets
    };
    const btn = $('#gSaveSesi');
    btn.disabled = true; btn.textContent = 'Menyimpan…';
    try {
      const r = await MS.rpc('saveSesiLatihan', payload);
      MS.toast(`Sesi tersimpan (${r.nomorSesi})`);
      closeModals();
      invalidate();
      renderView();
      MS.refreshToday();
    } catch (e) { MS.toast('Gagal menyimpan: ' + e.message); }
    finally { btn.disabled = false; btn.textContent = 'Simpan Sesi'; }
  }

  async function deleteSesi(id) {
    const s = st.sesi.find(x => x.id === id);
    if (!s || needOnline()) return;
    if (!confirm(`Hapus sesi ${s.nomorSesi} beserta seluruh set-nya?`)) return;
    try {
      await MS.rpc('deleteSesiLatihan', s.id, s.nomorSesi);
      MS.toast('Sesi dihapus');
      invalidate();
      renderView();
      MS.refreshToday();
    } catch (e) { MS.toast('Gagal menghapus: ' + e.message); }
  }

  /* ---------- Jenis latihan ---------- */
  async function renderLatList() {
    $('#gLatList').innerHTML = MS.skelRows(3);
    try { await loadLatihan(true); filterLat(); } catch (e) { errBox('#gLatList', e); }
  }

  function filterLat() {
    const q = ($('#gLatSearch').value || '').toLowerCase().trim();
    const list = st.latihan.filter(l => !q || [l.namaLatihan, l.kategoriOtot, l.alatDigunakan, l.kodeLatihan].some(x => String(x || '').toLowerCase().includes(q)));
    $('#gLatList').innerHTML = list.length ? list.map(l => `<div class="card gcard">
      <div class="ghead"><b>${esc(l.namaLatihan)}</b><span class="muted small">${esc(l.kodeLatihan)}</span></div>
      <div class="tagline"><span class="pill">${esc(l.kategoriOtot)}</span>${l.alatDigunakan ? `<span class="pill">${esc(l.alatDigunakan)}</span>` : ''}</div>
      ${l.catatan ? `<div class="items">${esc(l.catatan)}</div>` : ''}
      <div class="gact"><button class="smallbtn" data-lat-edit="${esc(l.id)}">Ubah</button><button class="smallbtn danger" data-lat-del="${esc(l.id)}">Hapus</button></div>
    </div>`).join('') : `<p class="muted center">${st.latihan.length ? 'Tidak ada yang cocok.' : 'Belum ada jenis latihan.'}</p>`;
  }

  function openLatihan(item) {
    $('#mLatTitle').textContent = item ? 'Ubah jenis latihan' : 'Tambah jenis latihan';
    $('#gLatId').value = item ? item.id : '';
    $('#gLatKode').value = item ? item.kodeLatihan : '';
    $('#gLatNama').value = item ? item.namaLatihan : '';
    const kats = KAT.slice();
    if (item && !kats.includes(item.kategoriOtot)) kats.push(item.kategoriOtot);
    $('#gLatKat').innerHTML = kats.map(k => `<option>${esc(k)}</option>`).join('');
    $('#gLatKat').value = item ? item.kategoriOtot : KAT[0];
    $('#gLatAlat').value = item ? item.alatDigunakan : '';
    $('#gLatCatatan').value = item ? item.catatan : '';
    openModal('modal-latihan');
  }

  async function saveLatihan() {
    if (needOnline()) return;
    const nama = $('#gLatNama').value.trim();
    if (!nama) return MS.toast('Nama latihan wajib diisi');
    const payload = {
      id: $('#gLatId').value, kodeLatihan: $('#gLatKode').value.trim(), namaLatihan: nama,
      kategoriOtot: $('#gLatKat').value, alatDigunakan: $('#gLatAlat').value.trim(), catatan: $('#gLatCatatan').value.trim()
    };
    const btn = $('#gSaveLat');
    btn.disabled = true;
    try {
      await MS.rpc('saveJenisLatihan', payload);
      MS.toast('Jenis latihan tersimpan');
      closeModals();
      invalidate();
      renderView();
    } catch (e) { MS.toast('Gagal menyimpan: ' + e.message); }
    finally { btn.disabled = false; }
  }

  async function deleteLatihan(id) {
    const l = st.latihan.find(x => x.id === id);
    if (!l || needOnline()) return;
    if (!confirm(`Hapus jenis latihan "${l.namaLatihan}"? Sesi lama yang memakainya tidak terhapus.`)) return;
    try {
      await MS.rpc('deleteJenisLatihan', id);
      MS.toast('Jenis latihan dihapus');
      invalidate();
      renderView();
    } catch (e) { MS.toast('Gagal menghapus: ' + e.message); }
  }

  /* ---------- Fisik ---------- */
  async function renderFisList() {
    $('#gFisList').innerHTML = MS.skelRows(3);
    try {
      await loadFisik(true);
      $('#gFisList').innerHTML = st.fisik.length ? st.fisik.map((f, i) => {
        const prev = st.fisik[i + 1];
        const d = prev ? Math.round((f.beratBadanKg - prev.beratBadanKg) * 10) / 10 : null;
        const dTxt = d === null ? '' : d === 0 ? '±0' : (d > 0 ? '+' : '') + fmtN(d, 1);
        const cm = (v, l) => v ? `<span>${l} <b>${fmtN(v, 1)}</b> cm</span>` : '';
        return `<div class="card gcard">
          <div class="ghead"><b>${fmtN(f.beratBadanKg, 1)} kg ${dTxt ? `<span class="muted small">(${dTxt})</span>` : ''}</b><span class="muted small">${dmy(f.tanggal)}</span></div>
          <div class="delta-line">${cm(f.lingkarLenganCm, 'Lengan')}${cm(f.lingkarDadaCm, 'Dada')}${cm(f.lingkarPerutCm, 'Perut')}</div>
          ${f.catatan ? `<div class="items">${esc(f.catatan)}</div>` : ''}
          <div class="gact"><button class="smallbtn" data-fis-edit="${esc(f.id)}">Ubah</button><button class="smallbtn danger" data-fis-del="${esc(f.id)}">Hapus</button></div>
        </div>`;
      }).join('') : '<p class="muted center">Belum ada pengukuran fisik.</p>';
    } catch (e) { errBox('#gFisList', e); }
  }

  function openFisik(item) {
    $('#mFisTitle').textContent = item ? 'Ubah pengukuran fisik' : 'Pengukuran fisik';
    $('#gFisId').value = item ? item.id : '';
    $('#gFisTgl').value = item ? item.tanggal : MS.todayStr();
    $('#gFisBB').value = item ? item.beratBadanKg : (st.fisik[0] ? st.fisik[0].beratBadanKg : '');
    $('#gFisLengan').value = item && item.lingkarLenganCm ? item.lingkarLenganCm : '';
    $('#gFisDada').value = item && item.lingkarDadaCm ? item.lingkarDadaCm : '';
    $('#gFisPerut').value = item && item.lingkarPerutCm ? item.lingkarPerutCm : '';
    $('#gFisCatatan').value = item ? item.catatan : '';
    openModal('modal-fisik');
  }

  async function saveFisik() {
    if (needOnline()) return;
    const bb = MS.num($('#gFisBB').value);
    if (!(bb >= 20 && bb <= 300)) return MS.toast('Berat badan harus 20–300 kg');
    if (!$('#gFisTgl').value) return MS.toast('Pilih tanggal');
    const payload = {
      id: $('#gFisId').value, tanggal: $('#gFisTgl').value, beratBadanKg: bb,
      lingkarLenganCm: MS.num($('#gFisLengan').value), lingkarDadaCm: MS.num($('#gFisDada').value),
      lingkarPerutCm: MS.num($('#gFisPerut').value), catatan: $('#gFisCatatan').value.trim()
    };
    const btn = $('#gSaveFis');
    btn.disabled = true;
    try {
      await MS.rpc('savePengukuranFisik', payload);
      MS.toast('Pengukuran tersimpan');
      closeModals();
      invalidate();
      renderView();
      MS.weightsChanged();
    } catch (e) { MS.toast('Gagal menyimpan: ' + e.message); }
    finally { btn.disabled = false; }
  }

  async function deleteFisik(id) {
    if (needOnline()) return;
    if (!confirm('Hapus data pengukuran ini?')) return;
    try {
      await MS.rpc('deletePengukuranFisik', id);
      MS.toast('Pengukuran dihapus');
      invalidate();
      renderView();
      MS.weightsChanged();
    } catch (e) { MS.toast('Gagal menghapus: ' + e.message); }
  }

  /* ---------- Laporan ---------- */
  function initReport() {
    if (!$('#gRepStart').value) presetReport();
  }
  function presetReport() {
    const tipe = $('#gRepTipe').value;
    const end = new Date(), start = new Date();
    if (tipe === 'bulanan') start.setDate(start.getDate() - 30);
    $('#gRepStart').value = MS.isoDate(start);
    $('#gRepEnd').value = MS.isoDate(end);
  }

  let repSeq = 0;
  async function runReport() {
    const out = $('#gRepOut');
    const seq = ++repSeq;
    st.report = null;
    out.innerHTML = MS.skelRows(2);
    try {
      const d = await read('rep_' + $('#gRepStart').value + '_' + $('#gRepEnd').value, 'getReportData',
        [$('#gRepTipe').value, $('#gRepStart').value, $('#gRepEnd').value]);
      if (seq !== repSeq) return;
      st.report = d;
      renderReport(d);
    } catch (e) { if (seq !== repSeq) return; st.report = null; errBox('#gRepOut', e); }
  }

  const detailText = (s, html) => {
    if (!s.details || !s.details.length) return html ? esc(s.catatan || '-') : (s.catatan || '');
    const g = {};
    s.details.forEach(x => { (g[x.namaLatihan] = g[x.namaLatihan] || []).push(`${x.bebanKg}kg×${x.repetisi}`); });
    return Object.keys(g).map(k => html ? `<b>${esc(k)}</b> (${g[k].join(', ')})` : `${k} (${g[k].join(', ')})`).join('; ');
  };

  function renderReport(d) {
    let h = `<div class="card"><h3>Rekap sesi gym ${dmy(d.dateStart)} – ${dmy(d.dateEnd)}</h3>
      <p class="muted">${d.totalSesi} sesi · ${fmtN(d.totalVolumeKg)} kg · ${fmtN(d.totalSet)} set</p>`;
    if (!d.sessions.length) h += '<p class="muted">Tidak ada sesi pada periode ini.</p>';
    else h += `<div class="rep-wrap"><table class="rep-table"><thead><tr><th>Sesi</th><th>Tanggal</th><th class="n">Set</th><th class="n">Volume</th><th>Latihan</th></tr></thead><tbody>${
      d.sessions.map(s => `<tr><td><b>${esc(s.nomorSesi)}</b></td><td>${dmy(s.tanggal)}</td><td class="n">${s.totalSet}</td><td class="n">${fmtN(s.totalVolumeKg)} kg</td><td>${detailText(s, true)}</td></tr>`).join('')
    }</tbody></table></div>`;
    h += '</div>';
    if (d.measurements && d.measurements.length) {
      h += `<div class="card"><h3>Pengukuran fisik pada periode</h3><div class="rep-wrap"><table class="rep-table"><thead><tr><th>Tanggal</th><th class="n">BB</th><th class="n">Lengan</th><th class="n">Dada</th><th class="n">Perut</th><th>Catatan</th></tr></thead><tbody>${
        d.measurements.map(m => `<tr><td>${dmy(m.tanggal)}</td><td class="n"><b>${fmtN(m.beratBadanKg, 1)}</b></td><td class="n">${m.lingkarLenganCm || '-'}</td><td class="n">${m.lingkarDadaCm || '-'}</td><td class="n">${m.lingkarPerutCm || '-'}</td><td>${esc(m.catatan || '-')}</td></tr>`).join('')
      }</tbody></table></div></div>`;
    }
    $('#gRepOut').innerHTML = h;
  }

  function printReport() {
    const d = st.report;
    if (!d) return MS.toast('Tampilkan laporan terlebih dahulu');
    const cell = 'border:1px solid #999;padding:6px;';
    $('#print-area').innerHTML = `<div style="font-family:sans-serif;padding:10px">
      <h2 style="margin:0">Catatan Sehat - Laporan Latihan</h2>
      <p style="font-size:13px">Periode ${esc(d.dateStart)} s/d ${esc(d.dateEnd)} · Dicetak ${new Date().toLocaleDateString('id-ID')}</p>
      <p style="font-size:14px"><b>Ringkasan:</b> ${d.totalSesi} sesi · ${fmtN(d.totalVolumeKg)} kg · ${fmtN(d.totalSet)} set</p>
      <table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr style="background:#eee">
        <th style="${cell}text-align:left">Sesi</th><th style="${cell}text-align:left">Tanggal</th><th style="${cell}text-align:right">Set</th><th style="${cell}text-align:right">Volume (kg)</th><th style="${cell}text-align:left">Latihan / catatan</th></tr></thead><tbody>${
      d.sessions.map(s => `<tr><td style="${cell}">${esc(s.nomorSesi)}</td><td style="${cell}">${esc(s.tanggal)}</td><td style="${cell}text-align:right">${s.totalSet}</td><td style="${cell}text-align:right">${fmtN(s.totalVolumeKg)}</td><td style="${cell}">${detailText(s, true)}</td></tr>`).join('')
    }</tbody></table></div>`;
    window.print();
  }

  /* ---------- Log & data contoh ---------- */
  async function renderLog() {
    $('#gLogList').innerHTML = MS.skelRows(4);
    try {
      const logs = await read('log', 'getActivityLogs');
      $('#gLogList').innerHTML = logs.length ? logs.map(l => `<div class="card gcard">
        <div class="ghead"><b>${esc(l.aksi)}</b><span class="muted small">${esc(l.tanggalWaktu)}</span></div>
        <div class="items">${esc(l.detail)}</div></div>`).join('') : '<p class="muted center">Belum ada aktivitas.</p>';
    } catch (e) { errBox('#gLogList', e); }
  }

  async function deleteSamples() {
    if (needOnline()) return;
    if (!confirm('Hapus SEMUA data contoh bawaan? Data buatan Anda sendiri tetap aman.')) return;
    try {
      const res = await MS.rpc('deleteSampleData');
      MS.toast(typeof res === 'string' ? res : 'Data contoh dihapus');
    } catch (e) {
      MS.toast(e.message);
    }
    invalidate();
    renderView();
  }

  /* ---------- CSV ---------- */
  function csv(name, header, rows, empty) {
    if (!rows.length) return MS.toast(empty);
    MS.download(name, MS.toCsv(header, rows));
    MS.toast(`${rows.length} baris diekspor`);
  }

  function bind() {
    $('#gymNav').addEventListener('click', e => { const b = e.target.closest('[data-gv]'); if (b) setView(b.dataset.gv); });
    $('#gPeriod').addEventListener('click', e => { const b = e.target.closest('[data-gp]'); if (b) loadDash(b.dataset.gp); });

    // tombol "baru" di semua tampilan
    $('#tab-gym').addEventListener('click', e => {
      const n = e.target.closest('[data-gnew]');
      if (n) {
        if (needOnline()) return;
        ({ sesi: () => openSesi(null), latihan: () => openLatihan(null), fisik: () => openFisik(null) })[n.dataset.gnew]();
        return;
      }
      const t = e.target;
      if (t.dataset.sesiDetail) toggleDetail(t.dataset.sesiDetail, t);
      else if (t.dataset.sesiEdit) { if (!needOnline()) openSesi(st.sesi.find(x => x.id === t.dataset.sesiEdit)); }
      else if (t.dataset.sesiDel) deleteSesi(t.dataset.sesiDel);
      else if (t.dataset.latEdit) { if (!needOnline()) openLatihan(st.latihan.find(x => x.id === t.dataset.latEdit)); }
      else if (t.dataset.latDel) deleteLatihan(t.dataset.latDel);
      else if (t.dataset.fisEdit) { if (!needOnline()) openFisik(st.fisik.find(x => x.id === t.dataset.fisEdit)); }
      else if (t.dataset.fisDel) deleteFisik(t.dataset.fisDel);
    });

    $('#gSesiSearch').addEventListener('input', filterSesi);
    $('#gLatSearch').addEventListener('input', filterLat);

    $('#gAddSet').addEventListener('click', () => {
      const last = $$('#gSets .set-row').pop();
      addSetRow(last ? last.querySelector('.set-lat').value : '', last ? last.querySelector('.set-beban').value : 20, last ? last.querySelector('.set-reps').value : 10);
    });
    $('#gSets').addEventListener('input', calcVol);
    $('#gSets').addEventListener('click', e => { if (e.target.dataset.rmset !== undefined) { e.target.closest('.set-row').remove(); calcVol(); } });

    $('#gSaveSesi').addEventListener('click', saveSesi);
    $('#gSaveLat').addEventListener('click', saveLatihan);
    $('#gSaveFis').addEventListener('click', saveFisik);
    $$('.modal-backdrop').forEach(m => m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) closeModals(); }));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModals(); });

    $('#gRepTipe').addEventListener('change', presetReport);
    $('#gRepGo').addEventListener('click', runReport);
    $('#gRepPrint').addEventListener('click', printReport);
    $('#gRepCsv').addEventListener('click', () => {
      const d = st.report;
      if (!d) return MS.toast('Tampilkan laporan terlebih dahulu');
      csv(`laporan-gym_${d.dateStart}_${d.dateEnd}.csv`, ['nomor_sesi', 'tanggal', 'set', 'volume_kg', 'latihan_atau_catatan'],
        d.sessions.map(s => [s.nomorSesi, s.tanggal, s.totalSet, s.totalVolumeKg, detailText(s, false)]), 'Tidak ada sesi untuk diekspor');
    });
    $('#gBtnSample').addEventListener('click', deleteSamples);

    $('#gCsvSesi').addEventListener('click', () => csv('gym-sesi.csv',
      ['nomor_sesi', 'tanggal', 'mulai', 'selesai', 'total_set', 'volume_kg', 'catatan'],
      st.sesi.map(s => [s.nomorSesi, s.tanggal, s.waktuMulai, s.waktuSelesai, s.totalSet, s.totalVolumeKg, s.catatan]), 'Tidak ada sesi untuk diekspor'));
    $('#gCsvLat').addEventListener('click', () => csv('gym-jenis-latihan.csv',
      ['kode', 'nama', 'otot', 'alat', 'catatan'],
      st.latihan.map(l => [l.kodeLatihan, l.namaLatihan, l.kategoriOtot, l.alatDigunakan, l.catatan]), 'Tidak ada latihan untuk diekspor'));
    $('#gCsvFis').addEventListener('click', () => csv('gym-pengukuran-fisik.csv',
      ['tanggal', 'berat_kg', 'lengan_cm', 'dada_cm', 'perut_cm', 'catatan'],
      st.fisik.map(f => [f.tanggal, f.beratBadanKg, f.lingkarLenganCm || '', f.lingkarDadaCm || '', f.lingkarPerutCm || '', f.catatan]), 'Tidak ada pengukuran untuk diekspor'));
  }

  function init(ms) { MS = ms; bind(); }

  /* Ringkasan latihan pada tanggal tertentu, untuk kartu di halaman "Hari Ini" */
  async function todaySummary(date) {
    try {
      const list = await read('sesi', 'getSesiList');
      st.sesi = list; st.loaded.sesi = true;
      const hari = list.filter(s => s.tanggal === date);
      if (!hari.length) return '';
      const set = hari.reduce((a, s) => a + s.totalSet, 0);
      const vol = hari.reduce((a, s) => a + s.totalVolumeKg, 0);
      return `<div class="card gcard"><div class="ghead"><b>🏋️ Latihan hari ini</b><button class="linkbtn" data-goto="gym">Buka Gym</button></div>
        <div class="gstats"><span><b>${hari.length}</b> sesi</span><span><b>${fmtN(set)}</b> set</span><span><b>${fmtN(vol)}</b> kg</span></div>
        <div class="items">${esc(hari.map(s => stripSesiNote(s.catatan) || s.nomorSesi).join(' · '))}</div></div>`;
    } catch { return ''; }
  }

  return { init, show, reset, invalidate, todaySummary };
})();
