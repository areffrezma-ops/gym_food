(() => {
  'use strict';

  /* ---------- Util ---------- */
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : 0; };
  const r1 = n => Math.round(n * 10) / 10;
  const pad = n => String(n).padStart(2, '0');
  const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => isoDate(new Date());
  const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const parseDate = s => new Date(s + 'T00:00:00');
  const fmtN = (n, d = 0) => Number(n).toLocaleString('id-ID', { maximumFractionDigits: d });
  const dmy = s => { const [y, m, d] = String(s).split('-'); return `${d}/${m}/${y}`; };
  const MEAL_KEYS = [['sarapan', 'Sarapan'], ['siang', 'Makan Siang'], ['malam', 'Makan Malam'], ['snack', 'Snack']];
  const JENIS_ORDER = ['Sarapan', 'Makan Siang', 'Makan Malam', 'Snack'];

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
  }

  /* ---------- Setelan & sesi masuk ---------- */
  const CFG_KEY = 'mt_cfg';
  const cfg = Object.assign({ url: '', target: 2000, csvFmt: 'id', local: false }, (() => {
    try { return JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch { return {}; }
  })());
  delete cfg.token; // versi lama menyimpan token aplikasi di sini; sekarang memakai login
  const saveCfg = () => { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch { /* penuh */ } };

  const AUTH_KEY = 'ms_auth';
  const Auth = {
    token: '', user: null,
    load() { try { const a = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); if (a && a.token) { this.token = a.token; this.user = a.user || null; } } catch { /* abaikan */ } },
    save() { try { localStorage.setItem(AUTH_KEY, JSON.stringify({ token: this.token, user: this.user })); } catch { /* abaikan */ } },
    clear() { this.token = ''; this.user = null; try { localStorage.removeItem(AUTH_KEY); } catch { /* abaikan */ } }
  };

  const cloud = () => !!cfg.url && !!Auth.token;

  /* ---------- Kerangka loading (skeleton) ---------- */
  const skelRows = (n = 3) => '<div class="skel-wrap" aria-hidden="true">' + Array.from({ length: n }, () =>
    '<div class="card skel-card"><div class="skel skel-line w40"></div><div class="skel skel-line w90"></div><div class="skel skel-line w65"></div></div>').join('') + '</div>';
  const skelKpi = () => Array.from({ length: 4 }, () =>
    '<div class="kpi skel-card"><div class="skel skel-line w50"></div><div class="skel skel-line w70 tall"></div><div class="skel skel-line w40"></div></div>').join('');

  /* ---------- Cloud API (Google Apps Script) ---------- */
  const isNetErr = e => !!e && (e.name === 'TypeError' || e.name === 'AbortError');
  const softErr = e => isNetErr(e) || !!e.soft || !!e.auth;

  /* ---------- Indikator proses (loading) ----------
     Setiap permintaan ke Spreadsheet (baca/simpan/ubah/hapus) menampilkan bilah progres + keterangan. */
  const Busy = {
    jobs: new Map(), seq: 0, shownAt: 0, timer: null, slow: null, el: null,
    ensure() {
      if (this.el) return;
      const d = document.createElement('div');
      d.id = 'busy'; d.hidden = true;
      d.setAttribute('role', 'status'); d.setAttribute('aria-live', 'polite');
      d.innerHTML = '<div class="busy-bar"><i></i></div><div class="busy-pill"><span class="busy-spin"></span><span id="busyText"></span></div>';
      document.body.appendChild(d);
      this.el = d;
    },
    start(label) {
      const id = ++this.seq;
      this.jobs.set(id, { label, t: Date.now() });
      clearTimeout(this.timer);
      if (this.el && !this.el.hidden) this.render();
      else this.timer = setTimeout(() => this.render(true), 150);   // tidak berkedip untuk proses yang sangat cepat
      return id;
    },
    end(id) {
      this.jobs.delete(id);
      if (this.jobs.size) { if (this.el && !this.el.hidden) this.render(); return; }
      clearTimeout(this.timer); clearTimeout(this.slow);
      if (!this.el || this.el.hidden) return;
      const wait = Math.max(0, 450 - (Date.now() - this.shownAt));  // tampil minimal sebentar agar terbaca
      this.timer = setTimeout(() => { if (!this.jobs.size) this.el.hidden = true; }, wait);
    },
    render(first) {
      this.ensure();
      if (!this.jobs.size) return;
      if (first || this.el.hidden) { this.el.hidden = false; this.shownAt = Date.now(); }
      const list = [...this.jobs.values()];
      const last = list[list.length - 1];
      document.getElementById('busyText').textContent = last.label + (list.length > 1 ? ` (+${list.length - 1})` : '');
      clearTimeout(this.slow);
      this.slow = setTimeout(() => {
        if (this.jobs.size) document.getElementById('busyText').textContent = [...this.jobs.values()].pop().label + ' — masih berjalan, mohon tunggu…';
      }, 6000);
    }
  };
  const busyLabel = (kind, name, args) => {
    const gymName = String(name || '');
    if (kind === 'read' || /^get|^list|^menu$|^profile$|^ping$/.test(gymName)) return 'Membaca data dari Spreadsheet…';
    if (/^delete|^del$|^hapus/.test(gymName)) return 'Menghapus data…';
    if (gymName === 'signIn') return 'Memeriksa akun…';
    if (gymName === 'analyze') return 'Menganalisis foto makanan…';
    if (/^save/.test(gymName) && args && args[0] && args[0].id) return 'Memperbarui data…';
    return 'Menyimpan data ke Spreadsheet…';
  };

  async function fetchT(url, opts = {}, ms = 25000, label = 'Memproses…') {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms);
    const job = Busy.start(label);
    try { return await fetch(url, { ...opts, signal: c.signal }); }
    finally { clearTimeout(t); Busy.end(job); }
  }

  async function unwrap(r) {
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.soft = true; throw e; }
    let j;
    try { j = await r.json(); }
    catch { const e = new Error('Respons bukan JSON. Pastikan deployment Apps Script berakses "Anyone".'); e.soft = true; throw e; }
    if (!j.ok) {
      const e = new Error(j.error || 'Terjadi kesalahan');
      if (j.auth || j.expired) { e.auth = true; authLost('Sesi berakhir. Silakan masuk kembali.'); }
      throw e;
    }
    return j.data;
  }

  const Api = {
    async get(params) {
      const u = new URL(cfg.url);
      Object.entries({ ...params, token: Auth.token }).forEach(([k, v]) => u.searchParams.set(k, v));
      return unwrap(await fetchT(u, {}, 25000, busyLabel('read', params.action)));
    },
    async post(body, ms) {
      // text/plain agar tidak memicu preflight CORS (Apps Script tidak mendukung OPTIONS)
      return unwrap(await fetchT(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...body, token: Auth.token })
      }, ms || 25000, busyLabel('post', body.action === 'gym' ? body.fn : body.action, body.action === 'gym' ? body.args : [body.entry || body.profil || body])));
    }
  };
  const rpc = (fn, ...args) => Api.post({ action: 'gym', fn, args }, 40000);

  /* ---------- Penyimpanan perangkat ----------
     Local = data mode lokal. Cache = salinan data Spreadsheet untuk dipakai offline. */
  function makeStore(p) {
    const g = (k, d) => { try { const v = JSON.parse(localStorage.getItem(p + k)); return v == null ? d : v; } catch { return d; } };
    const s = (k, v) => { try { localStorage.setItem(p + k, JSON.stringify(v)); return true; } catch { toast('Penyimpanan perangkat penuh'); return false; } };
    const inRange = (l, from, to) => (!from || l.tanggal >= from) && (!to || l.tanggal <= to);
    return {
      logs: () => g('logs', []),
      setLogs: l => s('logs', l),
      list(from, to) { return this.logs().filter(l => inRange(l, from, to)); },
      add(e) { const l = this.logs().filter(x => x.id !== e.id); l.push(e); this.setLogs(l); },
      del(id) { this.setLogs(this.logs().filter(l => l.id !== id)); },
      replaceRange(from, to, rows, keepIds) {
        const cutoff = isoDate(new Date(Date.now() - 120 * 864e5));
        const keep = this.logs().filter(l => keepIds.has(l.id) || (!inRange(l, from, to) && l.tanggal >= cutoff));
        this.setLogs(keep.concat(rows.filter(r => !keepIds.has(r.id))));
      },
      menu: () => g('menu', []),
      saveMenu: r => s('menu', r),
      profile: () => g('profile', null),
      saveProfile: v => s('profile', v),
      weights: () => g('weights', []),
      setWeights: w => s('weights', w),
      addWeight(t, b) { this.setWeights(this.weights().filter(x => x.tanggal !== t).concat([{ tanggal: t, berat: b }])); },
      delWeight(t) { this.setWeights(this.weights().filter(x => x.tanggal !== t)); }
    };
  }
  const Local = makeStore('mt_');
  const Cache = makeStore('mc_');

  /* ---------- Antrean offline (mode Spreadsheet) ---------- */
  const Q = {
    get() { try { return JSON.parse(localStorage.getItem('mq_queue') || '[]'); } catch { return []; } },
    set(q) { try { localStorage.setItem('mq_queue', JSON.stringify(q)); return true; } catch { return false; } }
  };

  let flushing = null;
  async function flush() {
    if (!cfg.url || !Auth.token || !navigator.onLine) return;
    if (flushing) return flushing;
    const run = (async () => {
      {
        let q;
        while ((q = Q.get()).length) {
          const item = q[0];
          try {
            await Api.post({ action: item.op, ...item.body }, item.op === 'add' ? 60000 : 25000);
          } catch (e) {
            if (softErr(e)) return;                          // jaringan/sesi bermasalah: data tetap aman di antrean
            Q.set(Q.get().filter(x => x.uid !== item.uid));  // ditolak server: buang agar tidak menyumbat
            throw e;
          }
          Q.set(Q.get().filter(x => x.uid !== item.uid));
        }
      }
    })();
    // dibersihkan setelah penetapan (jika antrean kosong, IIFE selesai sinkron sebelum `flushing` terisi)
    flushing = run.finally(() => { flushing = null; updateBadge(); });
    return flushing;
  }

  async function cloudWrite(op, body) {
    const item = { uid: newId(), op, body };
    let q = Q.get();
    if (op === 'saveMenu' || op === 'saveProfile') q = q.filter(x => x.op !== op); // hanya versi terbaru
    q.push(item);
    if (!Q.set(q)) {
      if (op === 'add' && body.entry.foto) {
        item.body = { entry: { ...body.entry, foto: '' } };
        if (!Q.set(q)) throw new Error('Penyimpanan perangkat penuh, coba saat online');
        toast('Foto tidak ikut tersimpan offline (penyimpanan penuh)');
      } else throw new Error('Penyimpanan perangkat penuh, coba saat online');
    }
    updateBadge();
    await flush();
    if (navigator.onLine && Q.get().some(x => x.uid === item.uid)) await flush();
    return { queued: Q.get().some(x => x.uid === item.uid) };
  }

  const pendingAddIds = () => new Set(Q.get().filter(x => x.op === 'add').map(x => x.body.entry.id));

  /* ---------- Lapisan data ---------- */
  const Data = {
    async list(from, to) {
      if (!cfg.url) return Local.list(from, to);
      try {
        await flush().catch(() => {});
        const rows = await Api.get({ action: 'list', from, to });
        Cache.replaceRange(from, to, rows, pendingAddIds());
      } catch (e) { if (!softErr(e)) throw e; }
      return Cache.list(from, to);
    },
    async add(e) {
      const { thumb, ...entry } = e;
      if (!cfg.url) { Local.add({ ...entry, foto: thumb || '' }); return { queued: false }; }
      Cache.add({ ...entry, foto: thumb || '' });
      return cloudWrite('add', { entry });
    },
    async del(id) {
      if (!cfg.url) { Local.del(id); return { queued: false }; }
      Cache.del(id);
      return cloudWrite('delete', { id });
    },
    async getMenu() {
      if (!cfg.url) return Local.menu();
      try {
        await flush().catch(() => {});
        const rows = await Api.get({ action: 'menu' });
        if (rows.length) Cache.saveMenu(rows);
        return rows;
      } catch (e) { if (!softErr(e)) throw e; return Cache.menu(); }
    },
    async saveMenu(rows) {
      if (!cfg.url) { Local.saveMenu(rows); return { queued: false }; }
      Cache.saveMenu(rows);
      return cloudWrite('saveMenu', { rows });
    },
    async getProfile() {
      if (!cfg.url) return { profil: Local.profile(), berat: Local.weights() };
      try {
        await flush().catch(() => {});
        const d = await Api.get({ action: 'profile' });
        const profil = d.profil && d.profil.sex ? d.profil : null;
        Cache.saveProfile(profil);
        Cache.setWeights(d.berat || []);
        return { profil, berat: d.berat || [] };
      } catch (e) {
        if (!softErr(e)) throw e;
        return { profil: Cache.profile(), berat: Cache.weights() };
      }
    },
    async saveProfile(p) {
      if (!cfg.url) { Local.saveProfile(p); return { queued: false }; }
      Cache.saveProfile(p);
      return cloudWrite('saveProfile', { profil: p });
    },
    async addWeight(tanggal, berat) {
      if (!cfg.url) { Local.addWeight(tanggal, berat); return { queued: false }; }
      Cache.addWeight(tanggal, berat);
      Gym.invalidate();
      return cloudWrite('addWeight', { tanggal, berat });
    }
  };

  const savedMsg = (r, ok) => (r && r.queued) ? 'Tersimpan di perangkat, akan disinkronkan saat online 📴' : ok;

  /* ---------- State ---------- */
  const state = { menu: null, menuWeek: 1, menuDirty: false, profile: null, weights: [], tab: 'today' };

  function menuFromRows(rows) {
    const m = {};
    for (let w = 1; w <= 4; w++) m[w] = Array.from({ length: 7 }, () => ({ sarapan: '', siang: '', malam: '', snack: '' }));
    (rows || []).forEach(r => {
      const w = num(r.minggu), d = num(r.hari) - 1;
      if (m[w] && d >= 0 && d < 7) m[w][d] = { sarapan: r.sarapan || '', siang: r.siang || '', malam: r.malam || '', snack: r.snack || '' };
    });
    return m;
  }
  function rowsFromMenu(m) {
    const rows = [];
    for (let w = 1; w <= 4; w++) m[w].forEach((d, i) => rows.push({ minggu: w, hari: i + 1, ...d }));
    return rows;
  }
  const cycleFor = dateStr => {
    const d = parseDate(dateStr);
    return { week: Math.min(4, Math.ceil(d.getDate() / 7)), day: (d.getDay() + 6) % 7 };
  };
  state.menu = menuFromRows(DEFAULT_MENU_ROWS);

  async function loadMenu() {
    try {
      const rows = await Data.getMenu();
      state.menu = menuFromRows(rows && rows.length ? rows : DEFAULT_MENU_ROWS);
    } catch (e) {
      state.menu = menuFromRows(DEFAULT_MENU_ROWS);
      toast('Gagal memuat menu: ' + e.message);
    }
    state.menuDirty = false;
  }

  const setWeights = arr => {
    state.weights = (arr || []).map(x => ({ tanggal: String(x.tanggal), berat: num(x.berat) }))
      .sort((a, b) => a.tanggal.localeCompare(b.tanggal));
  };
  const latestWeight = () => state.weights.length ? state.weights[state.weights.length - 1] : null;

  async function loadProfile() {
    try {
      const d = await Data.getProfile();
      state.profile = d.profil || null;
      setWeights(d.berat);
    } catch (e) { toast('Gagal memuat profil: ' + e.message); }
  }

  /* Target gizi harian: otomatis dari Profil bila lengkap, selain itu target kalori manual */
  function targets() {
    const w = latestWeight();
    if (state.profile && w) {
      const n = calcNeeds(state.profile, w.berat);
      if (n.ok) return { kcal: n.kcal, protein: n.protein, karbo: n.carb, lemak: n.fat, auto: true, needs: n };
    }
    return { kcal: cfg.target || 2000, auto: false };
  }

  /* ---------- Masuk / keluar ---------- */
  function showAuth(msg) {
    $('#aUrl').value = cfg.url || '';
    try { $('#aEmail').value = localStorage.getItem('ms_email') || ''; } catch { /* abaikan */ }
    $('#aPass').value = '';
    $('#aErr').textContent = msg || '';
    $('#auth-screen').hidden = false;
    document.body.classList.add('modal-open');
  }
  function hideAuth() {
    $('#auth-screen').hidden = true;
    document.body.classList.remove('modal-open');
  }
  function authLost(msg) {
    if (!cfg.url) return;
    Auth.clear();
    if ($('#auth-screen').hidden) showAuth(msg);
  }

  async function doLogin(evt) {
    evt.preventDefault();
    const url = $('#aUrl').value.trim();
    const email = $('#aEmail').value.trim();
    const pass = $('#aPass').value;
    const btn = $('#btnLogin');
    $('#aErr').textContent = '';
    if (!/^https:\/\/script\.google\.com\/.+\/exec/.test(url) && !/^https:\/\/script\.googleusercontent\.com\//.test(url) && !/^https?:\/\/(localhost|127\.0\.0\.1)/.test(url)) {
      $('#aErr').textContent = 'URL Web App tidak dikenali. Salin URL yang berakhiran /exec dari Apps Script.';
      return;
    }
    btn.disabled = true; btn.textContent = 'Memeriksa…';
    const prevUrl = cfg.url;
    cfg.url = url;
    try {
      const d = await Api.post({ action: 'signIn', email, password: pass, remember: $('#aRemember').checked }, 40000);
      if (prevUrl && prevUrl !== url) { Cache.setLogs([]); Cache.setWeights([]); Cache.saveProfile(null); Cache.saveMenu([]); Q.set([]); Gym.reset(); }
      Auth.token = d.token; Auth.user = d.user; Auth.save();
      cfg.local = false; saveCfg();
      try { localStorage.setItem('ms_email', email); } catch { /* abaikan */ }
      hideAuth();
      toast('Selamat datang ✓');
      await start();
    } catch (e) {
      cfg.url = prevUrl;
      $('#aErr').textContent = isNetErr(e) ? 'Tidak bisa terhubung. Periksa internet dan URL Web App.' : e.message;
    } finally {
      btn.disabled = false; btn.textContent = 'Masuk';
    }
  }

  function useLocal() {
    cfg.url = ''; cfg.local = true; saveCfg();
    Auth.clear();
    hideAuth();
    start();
  }

  function logout() {
    const n = Q.get().length;
    if (!confirm(n ? `Ada ${n} catatan yang belum tersinkron. Catatan itu tetap tersimpan di perangkat dan dikirim saat Anda masuk lagi. Keluar sekarang?` : 'Keluar dari aplikasi?')) return;
    Auth.clear();
    Cache.setLogs([]); Cache.setWeights([]); Cache.saveProfile(null); Cache.saveMenu([]);
    Gym.reset();
    state.profile = null; state.weights = [];
    showAuth('');
  }

  /* ---------- Navigasi & status ---------- */
  const NAV_OF = { menu: 'more', profile: 'more', settings: 'more' };

  function show(tab) {
    state.tab = tab;
    const navKey = NAV_OF[tab] || tab;
    $$('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + tab));
    $$('.bottomnav button').forEach(b => b.classList.toggle('on', b.dataset.tab === navKey));
    window.scrollTo(0, 0);
    if (tab === 'today') renderToday();
    if (tab === 'gym') Gym.show();
    if (tab === 'menu') { state.menuWeek = cycleFor(todayStr()).week; renderMenu(); }
    if (tab === 'history') renderHistory();
    if (tab === 'profile') renderProfile();
    if (tab === 'settings') fillSettings();
    if (tab === 'more') $('#whoami').textContent = cloud() ? (Auth.user && Auth.user.email ? Auth.user.email : 'Spreadsheet') : 'Mode lokal';
  }

  function updateBadge() {
    const n = Q.get().length;
    let t = cloud() ? '☁️ Spreadsheet' : cfg.url ? '🔒 Belum masuk' : '💾 Lokal';
    if (!navigator.onLine) t = '📴 Offline';
    if (n) t += ` · ${n} antre`;
    $('#modeBadge').textContent = t;
  }

  /* ---------- HARI INI ---------- */
  const sum = logs => logs.reduce((a, l) => ({
    kalori: a.kalori + num(l.kalori), protein: a.protein + num(l.protein),
    karbo: a.karbo + num(l.karbo), lemak: a.lemak + num(l.lemak)
  }), { kalori: 0, protein: 0, karbo: 0, lemak: 0 });

  function renderCycle(date) {
    const { week, day } = cycleFor(date);
    const m = state.menu[week][day];
    $('#cycleTitle').textContent = `· Minggu ke-${week}, ${HARI_NAMA[day]}`;
    $('#cycleBody').innerHTML = '<ul>' + MEAL_KEYS.map(([k, label]) =>
      `<li><b>${label}:</b> ${esc(m[k] || '-')}</li>`).join('') + '</ul>';
  }

  const statusLabel = (s, isToday) => s === 'ok' ? 'Terpenuhi ✓' : s === 'low' ? (isToday ? 'Belum' : 'Kurang') : 'Berlebih';

  function renderSummary(t, isToday) {
    const tg = targets();
    const target = tg.kcal;
    const kcal = Math.round(t.kalori);
    $('#sumKcal').textContent = kcal;
    $('#sumTarget').textContent = target;
    const sK = statusOf(kcal, target, 1.15);
    const bar = $('#sumBar');
    bar.style.width = Math.min(100, (kcal / target) * 100) + '%';
    bar.classList.toggle('over', sK === 'high');
    const chip = $('#sumChip');
    chip.className = 'tag ' + sK;
    chip.textContent = statusLabel(sK, isToday);
    chip.hidden = !kcal;
    const left = target - kcal;
    $('#sumLeft').textContent = left >= 0 ? `Sisa ${left} kkal` : `Lebih ${-left} kkal`;

    const nb = $('#needsBox');
    const vb = $('#verdict');
    if (tg.auto) {
      const defs = [['Protein', 'protein', 1.5], ['Karbohidrat', 'karbo', 1.15], ['Lemak', 'lemak', 1.15]];
      nb.innerHTML = defs.map(([n, k, hi]) => {
        const v = Math.round(t[k]), tv = tg[k], s = statusOf(t[k], tv, hi);
        return `<div class="nrow">
          <div class="nhead"><span class="nname">${n}</span><span class="nval">${v} / ${tv} g</span><span class="tag ${s}">${statusLabel(s, isToday)}</span></div>
          <div class="bar sm"><div class="bar-fill ${s === 'high' ? 'over' : ''}" style="width:${Math.min(100, v / tv * 100)}%"></div></div>
        </div>`;
      }).join('');

      const all = [['Kalori', 'kalori', tg.kcal, 'kkal', 1.15], ['Protein', 'protein', tg.protein, 'g', 1.5],
        ['Karbohidrat', 'karbo', tg.karbo, 'g', 1.15], ['Lemak', 'lemak', tg.lemak, 'g', 1.15]];
      const lows = [], highs = [];
      all.forEach(([n, k, tv, u, hi]) => {
        const s = statusOf(t[k], tv, hi);
        if (s === 'low') lows.push(`${n} ${Math.round(tv - t[k])} ${u}`);
        if (s === 'high') highs.push(`${n} +${Math.round(t[k] - tv)} ${u}`);
      });
      if (!t.kalori) {
        vb.hidden = true;
      } else {
        vb.hidden = false;
        vb.className = 'verdict ' + (highs.length ? 'high' : lows.length ? 'low' : 'ok');
        const parts = [];
        if (!lows.length && !highs.length) parts.push('✅ Kebutuhan kalori dan makronutrien hari ini sudah terpenuhi.');
        if (lows.length) parts.push(`${isToday ? '🕒 Masih perlu' : '⚠️ Belum terpenuhi'}: ${lows.join(', ')}.`);
        if (highs.length) parts.push(`⚠️ Melebihi target: ${highs.join(', ')}.`);
        vb.innerHTML = parts.map(p => `<p>${esc(p)}</p>`).join('');
      }
    } else {
      nb.innerHTML = `<div class="macros">
          <span>Protein <b>${Math.round(t.protein)}</b> g</span><span>Karbo <b>${Math.round(t.karbo)}</b> g</span><span>Lemak <b>${Math.round(t.lemak)}</b> g</span>
        </div>
        <p class="note">Target protein, karbo, dan lemak otomatis belum aktif. <button class="linkbtn" data-goto="profile">Lengkapi Profil</button></p>`;
      vb.hidden = true;
    }
  }

  function entryCard(l) {
    const items = (l.items || []).map(i => `${esc(i.nama)} (${esc(i.porsi)} ${esc(i.satuan || '')})`).join(', ');
    const img = l.foto ? `<img class="thumb" loading="lazy" referrerpolicy="no-referrer" src="${esc(l.foto)}" alt="Foto makanan">` : '';
    return `<div class="card entry">${img}
      <div class="info">
        <div class="head"><span>${esc(l.jenis)} · ${esc(l.waktu)}</span><span class="kcal">${Math.round(num(l.kalori))} kkal</span></div>
        <div class="items">${items || '-'}</div>
        ${l.catatan ? `<div class="muted small">📝 ${esc(l.catatan)}</div>` : ''}
        <button class="del" data-del="${esc(l.id)}">Hapus</button>
      </div></div>`;
  }

  let todaySeq = 0;
  async function renderToday() {
    const date = $('#todayDate').value || todayStr();
    const isToday = date === todayStr();
    const seq = ++todaySeq;                       // abaikan hasil permintaan lama bila tanggal sudah berpindah lagi
    const card = document.querySelector('.card.summary');
    renderCycle(date);
    const box = $('#todayList');
    box.innerHTML = skelRows(2);
    card.classList.add('is-loading');             // ringkasan tanggal sebelumnya diredupkan + animasi sampai data baru tiba
    $('#sumLeft').textContent = 'Memuat data…';
    $('#sumChip').hidden = true;
    const gymBox = $('#gymToday');
    gymBox.innerHTML = '';
    if (cloud()) {
      gymBox.innerHTML = '<div class="card skel-card" aria-hidden="true"><div class="skel skel-line w40"></div><div class="skel skel-line w70"></div></div>';
      Gym.todaySummary(date).then(h => { if (seq === todaySeq) gymBox.innerHTML = h; });
    }
    try {
      const logs = (await Data.list(date, date)).sort((a, b) =>
        JENIS_ORDER.indexOf(a.jenis) - JENIS_ORDER.indexOf(b.jenis) || String(a.waktu).localeCompare(String(b.waktu)));
      if (seq !== todaySeq) return;
      renderSummary(sum(logs), isToday);
      card.classList.remove('is-loading');
      box.innerHTML = logs.length ? logs.map(entryCard).join('')
        : '<p class="muted center">Belum ada catatan. Tekan ＋ Catat untuk menambah.</p>';
    } catch (e) {
      if (seq !== todaySeq) return;
      renderSummary(sum([]), isToday);
      card.classList.remove('is-loading');
      box.innerHTML = `<p class="error center">${esc(e.message)}</p>`;
    }
  }

  function bindToday() {
    $('#todayDate').addEventListener('change', renderToday);
    const shift = n => { const d = parseDate($('#todayDate').value || todayStr()); d.setDate(d.getDate() + n); $('#todayDate').value = isoDate(d); renderToday(); };
    $('#prevDay').addEventListener('click', () => shift(-1));
    $('#nextDay').addEventListener('click', () => shift(1));
    $('#todayList').addEventListener('click', async e => {
      const id = e.target.dataset.del;
      if (!id || !confirm('Hapus catatan ini?')) return;
      try { const r = await Data.del(id); toast(savedMsg(r, 'Dihapus')); renderToday(); } catch (err) { toast(err.message); }
    });
    document.addEventListener('click', e => {
      const g = e.target.closest('[data-goto]');
      if (g) show(g.dataset.goto);
    });
  }

  /* ---------- CATAT ---------- */
  let draft = { foto: '', thumb: '', items: [] };

  const guessJenis = () => {
    const h = new Date().getHours();
    return h < 10 ? 'Sarapan' : h < 15 ? 'Makan Siang' : h < 18 ? 'Snack' : 'Makan Malam';
  };

  function resetDraft() {
    draft = { foto: '', thumb: '', items: [] };
    $('#fDate').value = todayStr();
    $('#fTime').value = nowTime();
    $('#fJenis').value = guessJenis();
    $('#fNote').value = '';
    $('#preview').hidden = true;
    $('#previewImg').removeAttribute('src');
    $('#foodSearch').value = '';
    $('#foodResults').innerHTML = '';
    renderDraft();
  }

  function resizeImage(file, max, q) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s);
        c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', q));
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  async function onPhoto(file) {
    if (!file) return;
    try {
      draft.foto = await resizeImage(file, 1024, 0.8);
      draft.thumb = await resizeImage(file, 200, 0.6);
      $('#previewImg').src = draft.foto;
      $('#preview').hidden = false;
    } catch { toast('Gagal membaca foto'); }
  }

  function renderDraft() {
    const box = $('#draftItems');
    box.innerHTML = draft.items.length ? draft.items.map((it, i) => `
      <div class="item" data-i="${i}">
        <input class="in-name" data-f="nama" value="${esc(it.nama)}" placeholder="Nama makanan">
        <div class="item-row">
          <label>Jml<input data-f="porsi" type="number" inputmode="decimal" step="0.25" min="0" value="${it.porsi}"></label>
          <label>Satuan<input data-f="satuan" value="${esc(it.satuan)}"></label>
          <label>kkal/satuan<input data-f="kalori" type="number" inputmode="decimal" min="0" value="${it.kalori}"></label>
          <button type="button" class="icon danger" data-rm="${i}" aria-label="Hapus item">✕</button>
        </div>
        <div class="item-sub">= <b data-sub>${Math.round(it.porsi * it.kalori)}</b> kkal</div>
      </div>`).join('')
      : '<p class="muted center">Belum ada item. Analisis foto atau cari makanan di bawah.</p>';
    updateDraftTotals();
  }

  function updateDraftTotals() {
    const t = draft.items.reduce((a, i) => ({
      k: a.k + i.porsi * i.kalori, p: a.p + i.porsi * i.protein, c: a.c + i.porsi * i.karbo, l: a.l + i.porsi * i.lemak
    }), { k: 0, p: 0, c: 0, l: 0 });
    $('#dKcal').textContent = Math.round(t.k);
    $('#dP').textContent = Math.round(t.p);
    $('#dK').textContent = Math.round(t.c);
    $('#dL').textContent = Math.round(t.l);
  }

  const addItem = it => {
    draft.items.push({ nama: '', satuan: 'porsi', porsi: 1, kalori: 0, protein: 0, karbo: 0, lemak: 0, ...it });
    renderDraft();
  };

  async function doAnalyze() {
    if (!cloud()) return toast('Analisis AI butuh koneksi ke Spreadsheet dan masuk dulu. Atur di Setelan.');
    if (!navigator.onLine) return toast('Analisis AI butuh internet. Cari makanan dari daftar atau isi manual.');
    if (!draft.foto) return toast('Ambil foto dulu');
    const btn = $('#btnAnalyze');
    btn.disabled = true;
    btn.textContent = 'Menganalisis…';
    try {
      const res = await Api.post({ action: 'analyze', foto: draft.foto }, 70000);
      const items = (res.items || []);
      if (!items.length) toast('Tidak ada makanan terdeteksi. Tambah manual.');
      items.forEach(i => addItem({
        nama: String(i.nama || 'Makanan'), satuan: String(i.porsi || '1 porsi'), porsi: 1,
        kalori: num(i.kalori), protein: num(i.protein), karbo: num(i.karbo), lemak: num(i.lemak)
      }));
      if (res.catatan && !$('#fNote').value) $('#fNote').value = String(res.catatan).slice(0, 120);
      if (items.length) toast('Selesai. Periksa & koreksi bila perlu.');
    } catch (e) {
      toast('Analisis gagal: ' + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ Analisis foto & hitung kalori';
    }
  }

  async function doSave() {
    const items = draft.items.filter(i => i.nama.trim()).map(i => ({
      nama: i.nama.trim(), porsi: i.porsi, satuan: i.satuan,
      kalori: Math.round(i.porsi * i.kalori), protein: r1(i.porsi * i.protein),
      karbo: r1(i.porsi * i.karbo), lemak: r1(i.porsi * i.lemak)
    }));
    if (!items.length) return toast('Tambahkan minimal satu makanan');
    const t = sum(items);
    const entry = {
      id: newId(), tanggal: $('#fDate').value, waktu: $('#fTime').value, jenis: $('#fJenis').value,
      items, kalori: Math.round(t.kalori), protein: r1(t.protein), karbo: r1(t.karbo), lemak: r1(t.lemak),
      catatan: $('#fNote').value.trim(),
      foto: cfg.url ? draft.foto : draft.thumb,
      thumb: draft.thumb
    };
    if (!entry.tanggal || !entry.waktu) return toast('Tanggal dan waktu wajib diisi');
    const btn = $('#btnSave');
    btn.disabled = true;
    btn.textContent = 'Menyimpan…';
    try {
      const r = await Data.add(entry);
      toast(savedMsg(r, 'Tersimpan ✓'));
      $('#todayDate').value = entry.tanggal;
      resetDraft();
      show('today');
    } catch (e) {
      toast('Gagal menyimpan: ' + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Simpan';
    }
  }

  function bindCatat() {
    $('#btnCamera').addEventListener('click', () => $('#fileCamera').click());
    $('#btnGallery').addEventListener('click', () => $('#fileGallery').click());
    ['#fileCamera', '#fileGallery'].forEach(s => $(s).addEventListener('change', async e => {
      await onPhoto(e.target.files[0]);
      e.target.value = '';
    }));
    $('#btnAnalyze').addEventListener('click', doAnalyze);
    $('#btnManual').addEventListener('click', () => addItem({}));
    $('#btnSave').addEventListener('click', doSave);

    $('#draftItems').addEventListener('input', e => {
      const row = e.target.closest('.item');
      const f = e.target.dataset.f;
      if (!row || !f) return;
      const it = draft.items[+row.dataset.i];
      it[f] = (f === 'nama' || f === 'satuan') ? e.target.value : num(e.target.value);
      row.querySelector('[data-sub]').textContent = Math.round(it.porsi * it.kalori);
      updateDraftTotals();
    });
    $('#draftItems').addEventListener('click', e => {
      const rm = e.target.dataset.rm;
      if (rm === undefined) return;
      draft.items.splice(+rm, 1);
      renderDraft();
    });

    $('#foodSearch').addEventListener('input', e => {
      const q = e.target.value.trim().toLowerCase();
      const box = $('#foodResults');
      if (!q) { box.innerHTML = ''; return; }
      const hits = FOODS.map((f, i) => ({ f, i })).filter(x => x.f[0].toLowerCase().includes(q)).slice(0, 8);
      box.innerHTML = hits.length ? hits.map(({ f, i }) =>
        `<button type="button" data-food="${i}"><span>${esc(f[0])} <small>/ ${esc(f[1])}</small></span><b>${f[2]} kkal</b></button>`).join('')
        : '<p class="muted small">Tidak ditemukan. Gunakan "Item manual".</p>';
    });
    $('#foodResults').addEventListener('click', e => {
      const b = e.target.closest('[data-food]');
      if (!b) return;
      const f = FOODS[+b.dataset.food];
      addItem({ nama: f[0], satuan: f[1], porsi: 1, kalori: f[2], protein: f[3], karbo: f[4], lemak: f[5] });
      $('#foodSearch').value = '';
      $('#foodResults').innerHTML = '';
    });
  }

  /* ---------- MENU SIKLUS ---------- */
  function renderMenu() {
    const w = state.menuWeek;
    const cur = cycleFor(todayStr());
    $('#weekChips').innerHTML = [1, 2, 3, 4].map(n =>
      `<button class="chip ${n === w ? 'on' : ''}" data-w="${n}">Minggu ${n}</button>`).join('');
    $('#menuDays').innerHTML = state.menu[w].map((d, i) => {
      const isToday = w === cur.week && i === cur.day;
      return `<details class="card day" ${isToday ? 'open' : ''}>
        <summary><span>${HARI_NAMA[i]}${isToday ? '<span class="today-tag">hari ini</span>' : ''}</span><span class="muted">▾</span></summary>
        <div class="fields">
          ${MEAL_KEYS.map(([k, label]) => `<label>${label}<textarea rows="2" data-d="${i}" data-k="${k}">${esc(d[k])}</textarea></label>`).join('')}
        </div></details>`;
    }).join('');
  }

  function bindMenu() {
    $('#weekChips').addEventListener('click', e => {
      const w = e.target.dataset.w;
      if (!w) return;
      state.menuWeek = +w;
      renderMenu();
    });
    $('#menuDays').addEventListener('input', e => {
      const { d, k } = e.target.dataset;
      if (d === undefined) return;
      state.menu[state.menuWeek][+d][k] = e.target.value;
      state.menuDirty = true;
    });
    $('#btnSaveMenu').addEventListener('click', async () => {
      const btn = $('#btnSaveMenu');
      btn.disabled = true;
      try {
        const r = await Data.saveMenu(rowsFromMenu(state.menu));
        state.menuDirty = false;
        toast(savedMsg(r, 'Menu tersimpan ✓'));
      } catch (e) { toast('Gagal menyimpan: ' + e.message); }
      btn.disabled = false;
    });
    $('#btnResetMenu').addEventListener('click', () => {
      if (!confirm('Kembalikan semua menu (4 minggu) ke contoh bawaan? Perubahan Anda akan hilang setelah disimpan.')) return;
      state.menu = menuFromRows(DEFAULT_MENU_ROWS);
      state.menuDirty = true;
      renderMenu();
      toast('Menu contoh dimuat. Tekan Simpan Menu untuk menerapkan.');
    });
  }

  /* ---------- RIWAYAT & CSV ---------- */
  let histSeq = 0;
  async function renderHistory() {
    const from = $('#hFrom').value, to = $('#hTo').value;
    const box = $('#historyList');
    const seq = ++histSeq;
    box.innerHTML = skelRows(4);
    $('#historyAvg').textContent = 'Memuat data…';
    try {
      const logs = await Data.list(from, to);
      if (seq !== histSeq) return;
      const byDay = {};
      logs.forEach(l => { byDay[l.tanggal] = (byDay[l.tanggal] || 0) + num(l.kalori); });
      const days = Object.keys(byDay).sort().reverse();
      if (!days.length) { box.innerHTML = '<p class="muted center">Tidak ada data pada rentang ini.</p>'; $('#historyAvg').textContent = ''; return; }
      const target = targets().kcal;
      const max = Math.max(target, ...Object.values(byDay));
      const avg = Math.round(Object.values(byDay).reduce((a, b) => a + b, 0) / days.length);
      const okDays = days.filter(d => statusOf(byDay[d], target, 1.15) === 'ok').length;
      $('#historyAvg').textContent = `Rata-rata ${fmtN(avg)} kkal/hari · target ${fmtN(target)} · ${okDays} dari ${days.length} hari tercatat sesuai target`;
      box.innerHTML = '<div class="card">' + days.map(d => {
        const v = Math.round(byDay[d]);
        const dt = parseDate(d);
        const label = `${HARI_NAMA[(dt.getDay() + 6) % 7].slice(0, 3)} ${dt.getDate()}/${dt.getMonth() + 1}`;
        return `<div class="hrow" data-date="${d}">
          <span class="d">${label}</span>
          <div class="hbar"><i class="${v > target * 1.15 ? 'over' : ''}" style="width:${(v / max) * 100}%"></i></div>
          <span class="v">${v}</span></div>`;
      }).join('') + '</div><p class="muted small center">Ketuk baris untuk membuka hari tersebut.</p>';
    } catch (e) {
      if (seq !== histSeq) return;
      $('#historyAvg').textContent = '';
      box.innerHTML = `<p class="error center">${esc(e.message)}</p>`;
    }
  }

  function download(name, text) {
    const b = new Blob([text], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  const csvOf = (header, rows) => toCsv(header, rows, cfg.csvFmt);

  async function exportLogs(kind) {
    const from = $('#hFrom').value, to = $('#hTo').value;
    try {
      const logs = (await Data.list(from, to)).sort((a, b) =>
        a.tanggal.localeCompare(b.tanggal) || String(a.waktu).localeCompare(String(b.waktu)));
      if (!logs.length) return toast('Tidak ada data pada rentang ini');
      let header, rows = [];
      if (kind === 'log') {
        header = ['tanggal', 'waktu', 'jenis', 'makanan', 'kalori_kkal', 'protein_g', 'karbo_g', 'lemak_g', 'catatan'];
        rows = logs.map(l => [l.tanggal, l.waktu, l.jenis,
          (l.items || []).map(i => `${i.nama} (${[i.porsi, i.satuan].filter(Boolean).join(' ')})`).join('; '),
          num(l.kalori), num(l.protein), num(l.karbo), num(l.lemak), l.catatan || '']);
      } else {
        header = ['tanggal', 'waktu', 'jenis', 'makanan', 'jumlah', 'satuan', 'kalori_kkal', 'protein_g', 'karbo_g', 'lemak_g'];
        logs.forEach(l => (l.items || []).forEach(i => rows.push([l.tanggal, l.waktu, l.jenis, i.nama,
          num(i.porsi), i.satuan || '', num(i.kalori), num(i.protein), num(i.karbo), num(i.lemak)])));
      }
      download(`catatan-makan_${kind === 'log' ? 'per-catatan' : 'per-item'}_${from || 'awal'}_${to || 'akhir'}.csv`, csvOf(header, rows));
      toast(`${rows.length} baris diekspor`);
    } catch (e) { toast(e.message); }
  }

  function exportWeights() {
    if (!state.weights.length) return toast('Belum ada data berat badan');
    download('berat-badan.csv', csvOf(['tanggal', 'berat_kg'], state.weights.map(w => [w.tanggal, w.berat])));
    toast(`${state.weights.length} baris diekspor`);
  }

  function bindHistory() {
    const t = new Date(), f = new Date();
    f.setDate(t.getDate() - 6);
    $('#hFrom').value = isoDate(f);
    $('#hTo').value = isoDate(t);
    $('#btnHistory').addEventListener('click', renderHistory);
    $('#btnCsvLog').addEventListener('click', () => exportLogs('log'));
    $('#btnCsvItems').addEventListener('click', () => exportLogs('items'));
    $('#historyList').addEventListener('click', e => {
      const row = e.target.closest('[data-date]');
      if (!row) return;
      $('#todayDate').value = row.dataset.date;
      show('today');
    });
  }

  /* ---------- PROFIL ---------- */
  function renderProfile() {
    const p = state.profile || {};
    $('#pSex').value = p.sex || 'P';
    $('#pLahir').value = p.lahir || '';
    $('#pTinggi').value = p.tinggi || '';
    $('#pAkt').value = p.aktivitas || '1.375';
    $('#pGoal').value = p.tujuan || 'jaga';
    renderWeight();
    renderNeeds();
  }

  function renderWeight() {
    const ws = state.weights;
    const last = ws[ws.length - 1];
    $('#wCurrent').innerHTML = last
      ? `<span class="big">${fmtN(last.berat, 1)}</span> kg <span class="muted small">· terakhir ${dmy(last.tanggal)}</span>`
      : '<span class="muted">Belum ada data berat badan. Catat berat Anda di bawah.</span>';
    if (!$('#wDate').value) $('#wDate').value = todayStr();
    if (last && !$('#wKg').value) $('#wKg').value = last.berat;
    const canDelete = !cfg.url; // di mode Spreadsheet, hapus lewat Gym › Fisik (agar data lingkar tubuh tidak ikut hilang)
    $('#weightList').innerHTML = ws.slice(-12).reverse().map((w, i) => {
      const prev = ws[ws.length - 2 - i];
      const d = prev ? r1(w.berat - prev.berat) : null;
      const dtxt = d === null ? '' : d === 0 ? '±0' : (d > 0 ? '+' : '') + fmtN(d, 1);
      return `<div class="wrow"><span>${dmy(w.tanggal)}</span><b>${fmtN(w.berat, 1)} kg</b>
        <span class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${dtxt}</span>
        ${canDelete ? `<button class="del" data-wdel="${esc(w.tanggal)}">Hapus</button>` : '<span></span>'}</div>`;
    }).join('');
    $('#wNote').textContent = cfg.url ? 'Berat badan disimpan di Gym › Fisik (bersama lingkar tubuh). Mengubah atau menghapus lengkap dilakukan di sana.' : '';
  }

  function renderNeeds() {
    const box = $('#needsList');
    const p = state.profile, w = latestWeight();
    if (!p) { box.innerHTML = '<p class="muted">Simpan data diri di atas untuk melihat kebutuhan harian Anda.</p>'; return; }
    if (!w) { box.innerHTML = '<p class="muted">Catat berat badan terlebih dulu.</p>'; return; }
    const n = calcNeeds(p, w.berat);
    if (!n.ok) { box.innerHTML = `<p class="error">${esc(n.error)}</p>`; return; }
    const goalTxt = { turun: 'menurunkan', jaga: 'menjaga', naik: 'menaikkan' }[n.goal];
    const meal = [['Sarapan', 0.25], ['Makan siang', 0.35], ['Makan malam', 0.30], ['Snack', 0.10]]
      .map(([l, f]) => `${l} ${fmtN(Math.round(n.kcal * f / 10) * 10)}`).join(' · ');
    const row = (a, b) => `<div class="nl"><span>${a}</span><b>${b}</b></div>`;
    box.innerHTML = [
      row('IMT (BMI)', `${fmtN(n.bmi, 1)} · ${n.bmiCat}`),
      row('Berat ideal (IMT 18,5–24,9)', `${fmtN(n.idealMin, 1)}–${fmtN(n.idealMax, 1)} kg`),
      row('BMR (energi saat istirahat)', `${fmtN(n.bmr)} kkal`),
      row('TDEE (dengan aktivitas)', `${fmtN(n.tdee)} kkal`),
      `<div class="nl strong"><span>🎯 Target untuk ${goalTxt} berat</span><b>${fmtN(n.kcal)} kkal/hari</b></div>`,
      row('Protein', `${n.protein} g · ${n.pctP}% · ${fmtN(n.proteinPerKg, 1)} g/kg`),
      row('Karbohidrat', `${n.carb} g · ${n.pctC}%`),
      row('Lemak', `${n.fat} g · ${n.pctF}%`),
      row('Serat (acuan)', `≥ ${n.fiber} g`),
      row('Gula tambahan (acuan)', `≤ ${n.sugar} g`),
      row('Air minum (acuan)', `± ${fmtN(n.water, 1)} liter`),
      row('Natrium/garam (acuan)', `≤ ${fmtN(n.sodium)} mg`),
      row('Pembagian kalori (kkal)', meal)
    ].join('') +
      n.notes.map(t => `<p class="note">⚠️ ${esc(t)}</p>`).join('') +
      '<p class="note">Aplikasi menghitung kalori, protein, karbo, dan lemak dari catatan makan Anda. Serat, gula, air, dan garam hanya acuan (belum dilacak). Ini perkiraan umum untuk dewasa sehat, bukan saran medis; bila hamil/menyusui atau punya penyakit tertentu, ikuti anjuran dokter/ahli gizi.</p>';
  }

  function bindProfile() {
    $('#pAkt').innerHTML = ACT_LEVELS.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');

    $('#btnSaveProfile').addEventListener('click', async () => {
      const p = { sex: $('#pSex').value, lahir: $('#pLahir').value, tinggi: num($('#pTinggi').value), aktivitas: $('#pAkt').value, tujuan: $('#pGoal').value };
      if (!p.lahir) return toast('Isi tanggal lahir');
      const age = ageOn(p.lahir);
      if (!(age >= 18 && age <= 80)) return toast('Perhitungan ini untuk usia 18–80 tahun');
      if (!(p.tinggi >= 100 && p.tinggi <= 230)) return toast('Tinggi badan harus 100–230 cm');
      try {
        const r = await Data.saveProfile(p);
        state.profile = p;
        toast(savedMsg(r, 'Profil tersimpan ✓'));
        renderProfile();
        updateBadge();
      } catch (e) { toast('Gagal menyimpan: ' + e.message); }
    });

    $('#btnAddWeight').addEventListener('click', async () => {
      const tgl = $('#wDate').value, kg = r1(num($('#wKg').value));
      if (!tgl) return toast('Isi tanggal');
      if (!(kg >= 20 && kg <= 300)) return toast('Berat badan harus 20–300 kg');
      try {
        const r = await Data.addWeight(tgl, kg);
        setWeights(state.weights.filter(x => x.tanggal !== tgl).concat([{ tanggal: tgl, berat: kg }]));
        toast(savedMsg(r, 'Berat tercatat ✓'));
        $('#wKg').value = latestWeight().berat;
        renderProfile();
        updateBadge();
      } catch (e) { toast('Gagal menyimpan: ' + e.message); }
    });

    $('#weightList').addEventListener('click', e => {
      const t = e.target.dataset.wdel;
      if (!t || cfg.url || !confirm('Hapus catatan berat ' + dmy(t) + '?')) return;
      Local.delWeight(t);
      setWeights(state.weights.filter(x => x.tanggal !== t));
      toast('Dihapus');
      renderProfile();
    });

    $('#btnCsvWeight').addEventListener('click', exportWeights);
  }

  /* ---------- SETELAN ---------- */
  function fillSettings() {
    $('#sUrl').value = cfg.url;
    $('#sTarget').value = cfg.target;
    $('#sCsv').value = cfg.csvFmt;
  }

  function bindSettings() {
    $('#btnSaveSettings').addEventListener('click', async () => {
      const url = $('#sUrl').value.trim();
      cfg.target = Math.max(500, Math.round(num($('#sTarget').value)) || 2000);
      cfg.csvFmt = $('#sCsv').value === 'std' ? 'std' : 'id';
      const changed = url !== cfg.url;
      if (changed) {
        cfg.url = url;
        cfg.local = !url;
        Auth.clear();
        Cache.setLogs([]); Cache.setWeights([]); Cache.saveProfile(null); Cache.saveMenu([]);
        Gym.reset();
      }
      saveCfg();
      updateBadge();
      if (changed && url) { showAuth('Masuk untuk menyambungkan ke Spreadsheet ini.'); return; }
      await loadMenu();
      await loadProfile();
      toast('Setelan tersimpan ✓');
    });
    $('#btnTest').addEventListener('click', async () => {
      const url = $('#sUrl').value.trim();
      if (!url) return toast('Isi URL Web App dulu');
      try {
        const r = await fetchT(url, {}, 15000);
        const t = await r.text();
        toast(/Catatan Sehat API aktif/.test(t) ? 'Server terjangkau ✓' : 'URL terjangkau, tetapi bukan server Catatan Sehat. Periksa deployment.');
      } catch { toast('Tidak bisa terhubung ke URL itu'); }
    });

    let deferredInstall = null;
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      deferredInstall = e;
      $('#btnInstall').hidden = false;
    });
    $('#btnInstall').addEventListener('click', async () => {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      await deferredInstall.userChoice;
      deferredInstall = null;
      $('#btnInstall').hidden = true;
    });
    window.addEventListener('appinstalled', () => { $('#btnInstall').hidden = true; toast('Aplikasi terpasang ✓'); });
  }

  /* ---------- Online / offline ---------- */
  function bindNetwork() {
    window.addEventListener('online', async () => {
      updateBadge();
      const had = Q.get().length;
      try {
        await flush();
        if (had && !Q.get().length) toast('Kembali online, data tersinkron ✓');
        else if (!had) toast('Kembali online');
      } catch (e) { toast('Sinkronisasi gagal: ' + e.message); }
      updateBadge();
    });
    window.addEventListener('offline', () => {
      updateBadge();
      toast('Offline: catatan makan tetap bisa disimpan dan akan disinkronkan nanti');
    });
  }

  /* ---------- Jembatan ke modul Gym ---------- */
  const MS = {
    rpc, toast, esc, num, fmtN, dmy, isoDate, todayStr, parseDate,
    download, toCsv: (h, r) => csvOf(h, r),
    cloud, softErr, skelRows, skelKpi,
    refreshToday: () => { if (state.tab === 'today') renderToday(); },
    weightsChanged: async () => { await loadProfile(); if (state.tab === 'profile') renderProfile(); }
  };

  /* ---------- Mulai ---------- */
  async function start() {
    updateBadge();
    show('today');                       // tampil dulu dengan data yang ada di perangkat
    await loadMenu();
    await loadProfile();
    show(state.tab || 'today');          // segarkan tab yang sedang dibuka (jangan paksa kembali ke Hari Ini)
    flush().catch(() => {});
  }

  async function init() {
    Auth.load();
    Gym.init(MS);
    $$('.bottomnav button').forEach(b => b.addEventListener('click', () => show(b.dataset.tab)));
    bindToday(); bindCatat(); bindMenu(); bindHistory(); bindProfile(); bindSettings(); bindNetwork();
    $('#authForm').addEventListener('submit', doLogin);
    $('#btnLocal').addEventListener('click', useLocal);
    $('#btnLogout').addEventListener('click', logout);
    $('#todayDate').value = todayStr();
    resetDraft();
    updateBadge();

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }

    if ((!cfg.url && !cfg.local) || (cfg.url && !Auth.token)) { showAuth(''); return; }
    await start();
  }

  init();
})();
