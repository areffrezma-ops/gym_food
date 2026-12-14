/**
 * Catatan Sehat - Backend Google Apps Script
 * Gabungan GymLog (latihan gym) dan Catatan Makan Sehat dalam SATU Spreadsheet.
 *
 * Script Properties (Project Settings > Script Properties):
 *   ADMIN_EMAIL     (wajib)     email untuk masuk ke aplikasi
 *   ADMIN_PASSWORD  (wajib)     kata sandi untuk masuk ke aplikasi
 *   APP_SECRET      (otomatis)  kunci penandatangan sesi, dibuat saat login pertama
 *   GEMINI_API_KEY  (opsional)  analisis foto makanan dengan AI
 *   GEMINI_MODEL    (opsional)  default gemini-2.5-flash
 *
 * Aplikasi (frontend) berjalan di hosting statis dan memanggil URL Web App ini sebagai API JSON.
 * Deploy: Execute as "Me", Who has access "Anyone".
 */

/* ---------- Pintu masuk API ---------- */

// Fungsi GymLog yang boleh dipanggil dari frontend (semuanya memeriksa token sendiri)
var API_RPC_ = {
  getDashboardData: getDashboardData,
  getSesiList: getSesiList,
  getSesiDetail: getSesiDetail,
  saveSesiLatihan: saveSesiLatihan,
  deleteSesiLatihan: deleteSesiLatihan,
  getJenisLatihanList: getJenisLatihanList,
  saveJenisLatihan: saveJenisLatihan,
  deleteJenisLatihan: deleteJenisLatihan,
  getPengukuranFisikList: getPengukuranFisikList,
  savePengukuranFisik: savePengukuranFisik,
  deletePengukuranFisik: deletePengukuranFisik,
  getReportData: getReportData,
  getActivityLogs: getActivityLogs,
  deleteSampleData: deleteSampleData
};

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function authFail_(auth) {
  return json_({ ok: false, error: auth.error, expired: true, auth: true });
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (!p.action) {
      return ContentService.createTextOutput('Catatan Sehat API aktif.').setMimeType(ContentService.MimeType.TEXT);
    }
    var auth = verifyAuthToken_(p.token);
    if (!auth.valid) return authFail_(auth);
    switch (p.action) {
      case 'ping': return json_({ ok: true, data: 'pong' });
      case 'list': return json_({ ok: true, data: listLogs_(p.from, p.to) });
      case 'menu': return json_({ ok: true, data: readMenu_() });
      case 'profile': return json_({ ok: true, data: { profil: readProfile_(), berat: listWeights_() } });
      default: return json_({ ok: false, error: 'action tidak dikenal' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  try {
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (b.action === 'signIn') return json_(authSignIn(b.email, b.password, b.remember));

    if (b.action === 'gym') {
      var fn = Object.prototype.hasOwnProperty.call(API_RPC_, b.fn) ? API_RPC_[b.fn] : null;
      if (!fn) return json_({ ok: false, error: 'Fungsi tidak dikenal' });
      var args = Array.isArray(b.args) ? b.args : [];
      var res = fn.apply(null, [b.token].concat(args));
      if (res && res.ok === false && res.expired) res.auth = true;
      return json_(res);
    }

    var auth = verifyAuthToken_(b.token);
    if (!auth.valid) return authFail_(auth);
    switch (b.action) {
      case 'add': return json_({ ok: true, data: addLog_(b.entry) });
      case 'delete': return json_({ ok: true, data: deleteLog_(b.id) });
      case 'saveMenu': return json_({ ok: true, data: saveMenu_(b.rows) });
      case 'saveProfile': return json_({ ok: true, data: saveProfile_(b.profil) });
      case 'addWeight': return json_({ ok: true, data: addWeight_(b.tanggal, b.berat) });
      case 'analyze': return json_({ ok: true, data: analyze_(b.foto) });
      default: return json_({ ok: false, error: 'action tidak dikenal' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

/**
 * Mendapatkan referensi Spreadsheet aktif atau membuat baru
 */
function getSpreadsheet_() {
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  
  var props = PropertiesService.getScriptProperties();
  var savedId = props.getProperty('SPREADSHEET_ID');
  if (savedId) {
    try {
      return SpreadsheetApp.openById(savedId);
    } catch (err) {
      Logger.log('Gagal membuka spreadsheet tersimpan: ' + err.message);
    }
  }
  
  var newSs = SpreadsheetApp.create('GymLog - Catatan Latihan & Progres Gym Pribadi');
  props.setProperty('SPREADSHEET_ID', newSs.getId());
  return newSs;
}

/**
 * Inisialisasi Database dan Data Contoh jika sheet kosong
 */
function setupDatabase() {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    return { ok: false, error: 'Sistem sedang sibuk. Silakan coba kembali.' };
  }

  try {
    var ss = getSpreadsheet_();
    var props = PropertiesService.getScriptProperties();
    var seeded = props.getProperty('SEEDED') === '1';
    
    // Kunci rahasia sesi dibuat otomatis. Email/kata sandi login WAJIB diisi pemilik di Script Properties.
    if (!props.getProperty('APP_SECRET')) {
      props.setProperty('APP_SECRET', Utilities.getUuid());
    }

    var sheetsConfig = [
      {
        name: 'Jenis_Latihan',
        headers: ['id', 'kodeLatihan', 'namaLatihan', 'kategoriOtot', 'alatDigunakan', 'catatan', 'createdAt'],
        textCols: [1, 2, 3, 4, 5, 6, 7]
      },
      {
        name: 'Sesi_Latihan',
        headers: ['id', 'nomorSesi', 'tanggal', 'waktuMulai', 'waktuSelesai', 'totalSet', 'totalVolumeKg', 'catatan', 'createdAt'],
        textCols: [1, 2, 3, 4, 5, 8, 9]
      },
      {
        name: 'Detail_Latihan',
        headers: ['id', 'nomorSesi', 'namaLatihan', 'setKe', 'bebanKg', 'repetisi', 'totalBebanKg', 'catatanSet', 'createdAt'],
        textCols: [1, 2, 3, 8, 9]
      },
      {
        name: 'Pengukuran_Fisik',
        headers: ['id', 'tanggal', 'beratBadanKg', 'lingkarLenganCm', 'lingkarDadaCm', 'lingkarPerutCm', 'catatan', 'createdAt'],
        textCols: [1, 2, 7, 8]
      },
      {
        name: 'Log_Aktivitas',
        headers: ['id', 'tanggalWaktu', 'pengguna', 'aksi', 'detail', 'createdAt'],
        textCols: [1, 2, 3, 4, 5, 6]
      }
    ];

    var sampleIds = {
      Jenis_Latihan: [],
      Sesi_Latihan: [],
      Detail_Latihan: [],
      Pengukuran_Fisik: []
    };

    var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    var today = new Date();

    sheetsConfig.forEach(function (cfg) {
      var sheet = ss.getSheetByName(cfg.name);
      if (!sheet) {
        sheet = ss.insertSheet(cfg.name);
      }
      
      // Jika kosong atau baru, isi header
      if (sheet.getLastRow() === 0) {
        sheet.appendRow(cfg.headers);
        sheet.setFrozenRows(1);
        cfg.textCols.forEach(function (colIdx) {
          sheet.getRange(1, colIdx, Math.max(sheet.getMaxRows(), 10), 1).setNumberFormat('@');
        });
      }
    });

    // Cek dan isi data contoh jika masih hanya baris header
    var sLatihan = ss.getSheetByName('Jenis_Latihan');
    if (!seeded && sLatihan.getLastRow() === 1) {
      var sampleLatihan = [
        ['EX-001', 'Barbell Bench Press', 'Dada', 'Barbell & Bench', 'Target dada tengah dan trisep'],
        ['EX-002', 'Incline Dumbbell Press', 'Dada', 'Dumbbell & Incline Bench', 'Target dada bagian atas'],
        ['EX-003', 'Barbell Deadlift', 'Punggung', 'Barbell & Weight Plates', 'Penguatan rantai posterior tubuh'],
        ['EX-004', 'Lat Pulldown', 'Punggung', 'Cable Machine', 'Lebarkan otot lats'],
        ['EX-005', 'Barbell Back Squat', 'Kaki', 'Squat Rack & Barbell', 'Pilar latihan kekuatan paha depan & glutes'],
        ['EX-006', 'Romanian Deadlift', 'Kaki', 'Barbell / Dumbbell', 'Target paha belakang (hamstrings)'],
        ['EX-007', 'Overhead Shoulder Press', 'Bahu', 'Barbell / Dumbbell', 'Penguatan anterior dan deltoid tengah'],
        ['EX-008', 'Bicep Barbell Curl', 'Lengan', 'EZ Bar', 'Isolasi kontraksi otot bisep'],
        ['EX-009', 'Tricep Rope Pushdown', 'Lengan', 'Cable Station', 'Kekuatan trisep lateral & medial'],
        ['EX-010', 'Hanging Leg Raise', 'Perut & Core', 'Pull-up Bar', 'Penguatan perut bawah dan core']
      ];
      
      var rowsLatihan = sampleLatihan.map(function(item) {
        var id = 'JL-' + Utilities.getUuid().substring(0, 8);
        sampleIds.Jenis_Latihan.push(id);
        return [id, item[0], item[1], item[2], item[3], item[4], nowStr];
      });
      sLatihan.getRange(2, 1, rowsLatihan.length, 7).setValues(rowsLatihan);
    }

    var sSesi = ss.getSheetByName('Sesi_Latihan');
    var sDetail = ss.getSheetByName('Detail_Latihan');
    if (!seeded && sSesi.getLastRow() === 1) {
      var sampleSesi = [
        { d: 14, jamMulai: '07:00', jamSelesai: '08:15', note: 'Sesi latihan dada & trisep fokus hipertrofi' },
        { d: 11, jamMulai: '17:30', jamSelesai: '18:45', note: 'Sesi latihan punggung & bisep, grip terasa mantap' },
        { d: 8,  jamMulai: '06:45', jamSelesai: '08:00', note: 'Leg day intensitas sedang, peregangan maksimal' },
        { d: 5,  jamMulai: '18:00', jamSelesai: '19:15', note: 'Push day fokus bahu dan variasi chest press' },
        { d: 2,  jamMulai: '07:30', jamSelesai: '08:50', note: 'Deadlift & punggung berbeban bertahap' },
        { d: 0,  jamMulai: '07:15', jamSelesai: '08:30', note: 'Sesi penguatan seluruh otot tubuh (Full Body)' }
      ];

      var rowsSesi = [];
      var rowsDetail = [];

      sampleSesi.forEach(function(s, idx) {
        var sDate = new Date(today.getTime() - s.d * 24 * 60 * 60 * 1000);
        var tglStr = Utilities.formatDate(sDate, Session.getScriptTimeZone(), 'yyyy-MM-dd');
        var sId = 'SES-' + Utilities.getUuid().substring(0, 8);
        var noSesi = 'SESI-' + Utilities.formatDate(sDate, Session.getScriptTimeZone(), 'yyyyMM') + '-' + Utilities.formatString('%04d', idx + 1);
        sampleIds.Sesi_Latihan.push(sId);

        var details = [];
        if (idx % 2 === 0) {
          details.push({ lat: 'Barbell Bench Press', sets: [{ b: 60, r: 10 }, { b: 70, r: 8 }, { b: 75, r: 6 }] });
          details.push({ lat: 'Incline Dumbbell Press', sets: [{ b: 22, r: 10 }, { b: 24, r: 8 }] });
          details.push({ lat: 'Tricep Rope Pushdown', sets: [{ b: 25, r: 12 }, { b: 30, r: 10 }] });
        } else {
          details.push({ lat: 'Barbell Deadlift', sets: [{ b: 80, r: 8 }, { b: 100, r: 5 }, { b: 110, r: 4 }] });
          details.push({ lat: 'Lat Pulldown', sets: [{ b: 50, r: 10 }, { b: 55, r: 8 }] });
          details.push({ lat: 'Bicep Barbell Curl', sets: [{ b: 25, r: 10 }, { b: 27.5, r: 8 }] });
        }

        var totalSetCount = 0;
        var totalVolumeKg = 0;

        details.forEach(function(latItem) {
          latItem.sets.forEach(function(setObj, sIdx) {
            totalSetCount++;
            var vol = setObj.b * setObj.r;
            totalVolumeKg += vol;
            var dId = 'DET-' + Utilities.getUuid().substring(0, 8);
            sampleIds.Detail_Latihan.push(dId);
            rowsDetail.push([
              dId,
              noSesi,
              latItem.lat,
              sIdx + 1,
              setObj.b,
              setObj.r,
              vol,
              'RPE 8 ' + (sIdx === 0 ? 'Pemanasan' : 'Set Kerja'),
              nowStr
            ]);
          });
        });

        rowsSesi.push([
          sId,
          noSesi,
          tglStr,
          s.jamMulai,
          s.jamSelesai,
          totalSetCount,
          totalVolumeKg,
          s.note,
          nowStr
        ]);
      });

      if (rowsSesi.length > 0) {
        sSesi.getRange(2, 1, rowsSesi.length, 9).setValues(rowsSesi);
      }
      if (rowsDetail.length > 0) {
        sDetail.getRange(2, 1, rowsDetail.length, 9).setValues(rowsDetail);
      }
    }

    // Pengukuran fisik contoh tidak dibuat: berat badan dipakai untuk menghitung kebutuhan gizi,
    // jadi hanya data nyata dari pengguna yang boleh masuk ke sana.

    var sLog = ss.getSheetByName('Log_Aktivitas');
    if (!seeded && sLog.getLastRow() === 1) {
      var initLog = [
        ['LOG-' + Utilities.getUuid().substring(0, 8), nowStr, 'Sistem', 'Inisialisasi', 'Database GymLog berhasil dikonfigurasi otomatis', nowStr]
      ];
      sLog.getRange(2, 1, initLog.length, 6).setValues(initLog);
    }

    // Simpan daftar ID contoh agar bisa dihapus kapan pun oleh pemilik (hanya saat pertama kali)
    if (!seeded) {
      props.setProperty('SAMPLE_IDS', JSON.stringify(sampleIds));
      props.setProperty('SEEDED', '1');
    }

    // Bersihkan sheet bawaan 'Sheet1' jika ada dan kosong
    var defaultSheet = ss.getSheetByName('Sheet1');
    if (defaultSheet && ss.getSheets().length > 1 && defaultSheet.getLastRow() <= 1) {
      try { ss.deleteSheet(defaultSheet); } catch (e) {}
    }

    return { ok: true, message: 'Database siap digunakan.' };
  } catch (err) {
    Logger.log('Setup DB Error: ' + err.toString());
    return { ok: false, error: 'Gagal inisialisasi: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Verifikasi token autentikasi (HMAC SHA256)
 */
function verifyAuthToken_(token) {
  if (!token || typeof token !== 'string' || token.indexOf('.') === -1) {
    return { valid: false, expired: true, error: 'Token autentikasi tidak ditemukan.' };
  }
  
  var parts = token.split('.');
  var payloadBase64 = parts[0];
  var signature = parts[1];
  
  var secret = PropertiesService.getScriptProperties().getProperty('APP_SECRET');
  if (!secret) return { valid: false, expired: true, error: 'Kunci rahasia belum diatur.' };
  
  var expectedSig = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(payloadBase64, secret)
  );
  
  if (expectedSig !== signature) {
    return { valid: false, expired: true, error: 'Sesi tidak valid.' };
  }
  
  try {
    var jsonStr = Utilities.newBlob(Utilities.base64DecodeWebSafe(payloadBase64)).getDataAsString();
    var payload = JSON.parse(jsonStr);
    var nowMs = new Date().getTime();
    if (payload.exp && nowMs > payload.exp) {
      return { valid: false, error: 'Sesi telah berakhir, silakan masuk kembali.', expired: true };
    }
    return { valid: true, payload: payload };
  } catch (e) {
    return { valid: false, expired: true, error: 'Gagal memproses sesi token.' };
  }
}

/**
 * Autentikasi Pengguna
 */
function authSignIn(email, password, remember) {
  try {
    var props = PropertiesService.getScriptProperties();
    var adminEmail = String(props.getProperty('ADMIN_EMAIL') || '').trim();
    var adminPass = String(props.getProperty('ADMIN_PASSWORD') || '').trim();
    if (!adminEmail || !adminPass) {
      return { ok: false, error: 'Login belum diatur. Isi ADMIN_EMAIL dan ADMIN_PASSWORD di Script Properties.' };
    }

    // Batasi percobaan masuk yang gagal (5 kali, tunggu 10 menit)
    var cache = CacheService.getScriptCache();
    if ((Number(cache.get('login_fail')) || 0) >= 5) {
      return { ok: false, error: 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.' };
    }

    var emailInput = String(email || '').trim().toLowerCase();
    var passInput = String(password || '').trim();
    var okEmail = safeEq_(emailInput, adminEmail.toLowerCase());
    var okPass = safeEq_(passInput, adminPass);
    if (!(okEmail && okPass)) {
      cache.put('login_fail', String((Number(cache.get('login_fail')) || 0) + 1), 600);
      return { ok: false, error: 'Email atau kata sandi tidak cocok.' };
    }
    cache.remove('login_fail');

    setupDatabase(); // pastikan sheet dan kunci rahasia siap
    var secret = props.getProperty('APP_SECRET');
    if (!secret) {
      secret = Utilities.getUuid() + Utilities.getUuid();
      props.setProperty('APP_SECRET', secret);
    }

    var lifeMs = remember ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    var payload = {
      u: adminEmail,
      nama: 'Pemilik',
      role: 'Admin / Pemilik',
      exp: new Date().getTime() + lifeMs
    };
    var payloadB64 = Utilities.base64EncodeWebSafe(JSON.stringify(payload));
    var sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payloadB64, secret));

    recordLog_('Sistem', 'Masuk', 'Pengguna masuk ke aplikasi');

    return {
      ok: true,
      data: {
        token: payloadB64 + '.' + sig,
        user: { email: adminEmail, nama: 'Pemilik', role: 'Admin / Pemilik' }
      }
    };
  } catch (err) {
    return { ok: false, error: 'Kendala saat masuk: ' + err.message };
  }
}

/**
 * Catat aktivitas ke sheet Log_Aktivitas
 */
function recordLog_(pengguna, aksi, detail) {
  try {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName('Log_Aktivitas');
    if (!sheet) return;
    var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    var id = 'LOG-' + Utilities.getUuid().substring(0, 8);
    sheet.appendRow([id, nowStr, pengguna, aksi, detail, nowStr]);
  } catch (e) {
    Logger.log('Gagal mencatat log: ' + e.message);
  }
}

/**
 * Format sel tanggal ke string YYYY-MM-DD
 */
function formatDateCell_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  var str = String(val).trim();
  if (str.length >= 10 && str.charAt(4) === '-' && str.charAt(7) === '-') {
    return str.substring(0, 10);
  }
  return str;
}

/**
 * Ambil Dashboard & KPI Data
 */
function getDashboardData(token, filterPeriod) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };
  
  try {
    var ss = getSpreadsheet_();
    var sSesi = ss.getSheetByName('Sesi_Latihan');
    var sDetail = ss.getSheetByName('Detail_Latihan');
    var sFisik = ss.getSheetByName('Pengukuran_Fisik');
    var sJenis = ss.getSheetByName('Jenis_Latihan');
    
    var sesiData = sSesi && sSesi.getLastRow() > 1 ? sSesi.getRange(2, 1, sSesi.getLastRow() - 1, 9).getValues() : [];
    var detailData = sDetail && sDetail.getLastRow() > 1 ? sDetail.getRange(2, 1, sDetail.getLastRow() - 1, 9).getValues() : [];
    var fisikData = sFisik && sFisik.getLastRow() > 1 ? sFisik.getRange(2, 1, sFisik.getLastRow() - 1, 8).getValues() : [];
    var jenisCount = sJenis && sJenis.getLastRow() > 1 ? (sJenis.getLastRow() - 1) : 0;
    
    var todayStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    var now = new Date();
    
    // Tentukan batas waktu berdasarkan filter
    var daysLimit = 30;
    if (filterPeriod === 'today') daysLimit = 0;
    else if (filterPeriod === 'week') daysLimit = 7;
    else if (filterPeriod === 'month') daysLimit = 30;
    else if (filterPeriod === 'all') daysLimit = 9999;
    
    var totalVolume = 0;
    var totalSets = 0;
    var totalReps = 0;
    var sesiCount = 0;
    
    var chartMap = {}; // tanggal -> totalVolume
    var inPeriodNo = {};
    var recentSesi = [];
    
    sesiData.forEach(function (row) {
      var tgl = formatDateCell_(row[2]);
      if (!tgl) return;
      
      var diffDays = Math.floor((now.getTime() - new Date(tgl).getTime()) / (24 * 60 * 60 * 1000));
      if (diffDays <= daysLimit && diffDays >= 0) {
        sesiCount++;
        inPeriodNo[String(row[1])] = true;
        var vol = Number(row[6]) || 0;
        var sets = Number(row[5]) || 0;
        totalVolume += vol;
        totalSets += sets;
        
        if (!chartMap[tgl]) chartMap[tgl] = 0;
        chartMap[tgl] += vol;
      }
    });

    // Hitung total repetisi dari detail pada sesi dalam periode
    detailData.forEach(function (row) {
      if (inPeriodNo[String(row[1])]) totalReps += Number(row[5]) || 0;
    });

    // Siapkan sesi terbaru untuk tabel ringkas
    sesiData.slice().reverse().slice(0, 5).forEach(function (row) {
      recentSesi.push({
        id: String(row[0]),
        nomorSesi: String(row[1]),
        tanggal: formatDateCell_(row[2]),
        waktuMulai: String(row[3]),
        waktuSelesai: String(row[4]),
        totalSet: Number(row[5]) || 0,
        totalVolumeKg: Number(row[6]) || 0,
        catatan: String(row[7])
      });
    });

    // Ambil data berat badan terbaru
    var latestWeight = 0;
    var weightChange = 0;
    if (fisikData.length > 0) {
      var sortedFisik = fisikData.slice().sort(function (a, b) {
        return new Date(formatDateCell_(a[1])).getTime() - new Date(formatDateCell_(b[1])).getTime();
      });
      var latest = sortedFisik[sortedFisik.length - 1];
      latestWeight = Number(latest[2]) || 0;
      if (sortedFisik.length > 1) {
        var prev = sortedFisik[sortedFisik.length - 2];
        weightChange = Number((latestWeight - (Number(prev[2]) || 0)).toFixed(1));
      }
    }

    // Format list chart tanggal terurut
    var chartPoints = [];
    Object.keys(chartMap).sort().forEach(function (d) {
      chartPoints.push({ tanggal: d, volumeKg: chartMap[d] });
    });

    return {
      ok: true,
      data: {
        summary: {
          totalSesi: sesiCount,
          totalVolumeKg: Math.round(totalVolume),
          totalSet: totalSets,
          totalReps: totalReps,
          totalJenisLatihan: jenisCount,
          latestWeightKg: latestWeight,
          weightChangeKg: weightChange
        },
        chartData: chartPoints,
        recentSessions: recentSesi
      }
    };
  } catch (err) {
    return { ok: false, error: 'Gagal mengambil data ringkasan: ' + err.message };
  }
}

/**
 * Nomor Sesi Otomatis Berurutan: SESI-YYYYMM-0001
 */
function generateNextNomorSesi_(ss, tanggalStr) {
  var tgl = tanggalStr ? new Date(tanggalStr) : new Date();
  var prefix = 'SESI-' + Utilities.formatDate(tgl, Session.getScriptTimeZone(), 'yyyyMM') + '-';
  
  var sheet = ss.getSheetByName('Sesi_Latihan');
  if (!sheet || sheet.getLastRow() <= 1) {
    return prefix + '0001';
  }
  
  var rows = sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).getValues();
  var maxSeq = 0;
  for (var i = 0; i < rows.length; i++) {
    var val = String(rows[i][0]).trim();
    if (val.indexOf(prefix) === 0) {
      var seqPart = parseInt(val.substring(prefix.length), 10);
      if (!isNaN(seqPart) && seqPart > maxSeq) {
        maxSeq = seqPart;
      }
    }
  }
  return prefix + Utilities.formatString('%04d', maxSeq + 1);
}

/**
 * CRUD: Sesi Latihan & Detail Set Latihan
 */
function saveSesiLatihan(token, sesiPayload) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    return { ok: false, error: 'Antrean sedang padat. Mohon coba sesaat lagi.' };
  }

  try {
    var ss = getSpreadsheet_();
    var sSesi = ss.getSheetByName('Sesi_Latihan');
    var sDetail = ss.getSheetByName('Detail_Latihan');
    var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    
    var tgl = sesiPayload.tanggal ? sesiPayload.tanggal : Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    var setsArr = sesiPayload.sets || [];
    
    // Perhitungan total set dan total volume beban (Beban * Repetisi)
    var totalVolumeKg = 0;
    var totalSet = setsArr.length;
    setsArr.forEach(function (s) {
      var b = Number(s.bebanKg) || 0;
      var r = Number(s.repetisi) || 0;
      s.totalBebanKg = b * r;
      totalVolumeKg += s.totalBebanKg;
    });

    var isEdit = Boolean(sesiPayload.id);
    var sesiId = isEdit ? sesiPayload.id : ('SES-' + Utilities.getUuid().substring(0, 8));
    var nomorSesi = sesiPayload.nomorSesi;

    if (!isEdit || !nomorSesi) {
      nomorSesi = generateNextNomorSesi_(ss, tgl);
    }

    var rawCatatan = (sesiPayload.catatan || '').trim();
    var ketSetDanKg = totalSet + ' Set • Total ' + totalVolumeKg + ' kg';
    var catatanLengkap = rawCatatan;
    if (!catatanLengkap) {
      catatanLengkap = ketSetDanKg;
    } else if (catatanLengkap.indexOf('Set') === -1 && catatanLengkap.indexOf('kg') === -1) {
      catatanLengkap = catatanLengkap + ' (' + ketSetDanKg + ')';
    }

    if (isEdit) {
      // Cari baris sesi yang ada
      var sesiRange = sSesi.getRange(2, 1, sSesi.getLastRow() - 1, 9);
      var values = sesiRange.getValues();
      var foundRow = -1;
      for (var i = 0; i < values.length; i++) {
        if (String(values[i][0]) === sesiId) {
          foundRow = i + 2;
          break;
        }
      }
      
      if (foundRow === -1) {
        return { ok: false, error: 'Data sesi tidak ditemukan untuk diperbarui.' };
      }

      sSesi.getRange(foundRow, 1, 1, 9).setValues([[
        sesiId,
        nomorSesi,
        tgl,
        sesiPayload.waktuMulai || '',
        sesiPayload.waktuSelesai || '',
        totalSet,
        totalVolumeKg,
        catatanLengkap,
        nowStr
      ]]);

      // Hapus detail set lama untuk nomorSesi ini
      if (sDetail.getLastRow() > 1) {
        var detVals = sDetail.getRange(2, 1, sDetail.getLastRow() - 1, 9).getValues();
        for (var d = detVals.length - 1; d >= 0; d--) {
          if (String(detVals[d][1]) === nomorSesi) {
            sDetail.deleteRow(d + 2);
          }
        }
      }

      recordLog_(auth.payload.u, 'Ubah Sesi', 'Memperbarui sesi gym ' + nomorSesi);
    } else {
      // Tambah baris baru
      sSesi.appendRow([
        sesiId,
        nomorSesi,
        tgl,
        sesiPayload.waktuMulai || '',
        sesiPayload.waktuSelesai || '',
        totalSet,
        totalVolumeKg,
        catatanLengkap,
        nowStr
      ]);
      recordLog_(auth.payload.u, 'Tambah Sesi', 'Menambahkan sesi latihan baru ' + nomorSesi);
    }

    // Tulis rincian set baru
    if (setsArr.length > 0) {
      var rowsToAppend = setsArr.map(function (st, idx) {
        var b = Number(st.bebanKg) || 0;
        var r = Number(st.repetisi) || 0;
        var vol = Number(st.totalBebanKg) || (b * r);
        var note = (st.catatanSet || '').trim();
        var ketSet = b + ' kg × ' + r + ' reps';
        var finalSetNote = note ? (ketSet + ' • ' + note) : ketSet;
        return [
          'DET-' + Utilities.getUuid().substring(0, 8),
          nomorSesi,
          st.namaLatihan || 'Latihan',
          idx + 1,
          b,
          r,
          vol,
          finalSetNote,
          nowStr
        ];
      });
      sDetail.getRange(sDetail.getLastRow() + 1, 1, rowsToAppend.length, 9).setValues(rowsToAppend);
    }

    return {
      ok: true,
      data: {
        id: sesiId,
        nomorSesi: nomorSesi,
        totalSet: totalSet,
        totalVolumeKg: totalVolumeKg
      }
    };
  } catch (err) {
    return { ok: false, error: 'Gagal menyimpan sesi gym: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Mengambil daftar seluruh sesi gym
 */
function getSesiList(token) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sSesi = ss.getSheetByName('Sesi_Latihan');
    if (!sSesi || sSesi.getLastRow() <= 1) {
      return { ok: true, data: [] };
    }

    var rows = sSesi.getRange(2, 1, sSesi.getLastRow() - 1, 9).getValues();
    var list = rows.map(function (r) {
      var sSet = Number(r[5]) || 0;
      var sVol = Number(r[6]) || 0;
      var sCat = String(r[7] || '').trim();
      var ket = sSet + ' Set • Total ' + sVol + ' kg';
      if (!sCat) {
        sCat = ket;
      } else if (sCat.indexOf('Set') === -1 && sCat.indexOf('kg') === -1) {
        sCat = sCat + ' (' + ket + ')';
      }
      return {
        id: String(r[0]),
        nomorSesi: String(r[1]),
        tanggal: formatDateCell_(r[2]),
        waktuMulai: String(r[3]),
        waktuSelesai: String(r[4]),
        totalSet: sSet,
        totalVolumeKg: sVol,
        catatan: sCat,
        createdAt: formatDateCell_(r[8])
      };
    }).reverse();

    return { ok: true, data: list };
  } catch (err) {
    return { ok: false, error: 'Gagal memuat daftar sesi: ' + err.message };
  }
}

/**
 * Mengambil detail set latihan berdasarkan nomor sesi
 */
function getSesiDetail(token, nomorSesi) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sDetail = ss.getSheetByName('Detail_Latihan');
    if (!sDetail || sDetail.getLastRow() <= 1) {
      return { ok: true, data: [] };
    }

    var rows = sDetail.getRange(2, 1, sDetail.getLastRow() - 1, 9).getValues();
    var sets = [];
    rows.forEach(function (r) {
      if (String(r[1]) === String(nomorSesi)) {
        var b = Number(r[4]) || 0;
        var rep = Number(r[5]) || 0;
        var note = String(r[7] || '').trim();
        var ketSet = b + ' kg × ' + rep + ' reps';
        if (!note) {
          note = ketSet;
        } else if (note.indexOf('kg') === -1) {
          note = ketSet + ' • ' + note;
        }
        sets.push({
          id: String(r[0]),
          nomorSesi: String(r[1]),
          namaLatihan: String(r[2]),
          setKe: Number(r[3]) || 1,
          bebanKg: b,
          repetisi: rep,
          totalBebanKg: Number(r[6]) || 0,
          catatanSet: note
        });
      }
    });

    return { ok: true, data: sets };
  } catch (err) {
    return { ok: false, error: 'Gagal memuat detail set: ' + err.message };
  }
}

/**
 * Hapus sesi dan seluruh detail set terkait
 */
function deleteSesiLatihan(token, sesiId, nomorSesi) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    return { ok: false, error: 'Sedang sibuk. Silakan coba kembali.' };
  }

  try {
    var ss = getSpreadsheet_();
    var sSesi = ss.getSheetByName('Sesi_Latihan');
    var sDetail = ss.getSheetByName('Detail_Latihan');

    if (sSesi && sSesi.getLastRow() > 1) {
      var rows = sSesi.getRange(2, 1, sSesi.getLastRow() - 1, 2).getValues();
      for (var i = rows.length - 1; i >= 0; i--) {
        if (String(rows[i][0]) === String(sesiId)) {
          sSesi.deleteRow(i + 2);
          break;
        }
      }
    }

    if (sDetail && sDetail.getLastRow() > 1 && nomorSesi) {
      var detRows = sDetail.getRange(2, 2, sDetail.getLastRow() - 1, 1).getValues();
      for (var d = detRows.length - 1; d >= 0; d--) {
        if (String(detRows[d][0]) === String(nomorSesi)) {
          sDetail.deleteRow(d + 2);
        }
      }
    }

    recordLog_(auth.payload.u, 'Hapus Sesi', 'Menghapus sesi ' + (nomorSesi || sesiId));
    return { ok: true, message: 'Sesi latihan berhasil dihapus.' };
  } catch (err) {
    return { ok: false, error: 'Gagal menghapus sesi: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

/**
 * CRUD: Master Data Jenis Latihan
 */
function getJenisLatihanList(token) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sLatihan = ss.getSheetByName('Jenis_Latihan');
    if (!sLatihan || sLatihan.getLastRow() <= 1) {
      return { ok: true, data: [] };
    }

    var rows = sLatihan.getRange(2, 1, sLatihan.getLastRow() - 1, 7).getValues();
    var list = rows.map(function (r) {
      return {
        id: String(r[0]),
        kodeLatihan: String(r[1]),
        namaLatihan: String(r[2]),
        kategoriOtot: String(r[3]),
        alatDigunakan: String(r[4]),
        catatan: String(r[5]),
        createdAt: formatDateCell_(r[6])
      };
    });

    return { ok: true, data: list };
  } catch (err) {
    return { ok: false, error: 'Gagal memuat jenis latihan: ' + err.message };
  }
}

function saveJenisLatihan(token, item) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (e) {
    return { ok: false, error: 'Sistem sedang sibuk.' };
  }

  try {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName('Jenis_Latihan');
    var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    var isEdit = Boolean(item.id);
    var id = isEdit ? item.id : ('JL-' + Utilities.getUuid().substring(0, 8));

    if (isEdit) {
      var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
      var foundIndex = -1;
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i][0]) === String(id)) {
          foundIndex = i + 2;
          break;
        }
      }
      if (foundIndex === -1) {
        return { ok: false, error: 'Data latihan tidak ditemukan.' };
      }
      sheet.getRange(foundIndex, 1, 1, 7).setValues([[
        id,
        item.kodeLatihan || ('EX-' + Utilities.formatString('%03d', sheet.getLastRow())),
        item.namaLatihan,
        item.kategoriOtot,
        item.alatDigunakan || '',
        item.catatan || '',
        nowStr
      ]]);
      recordLog_(auth.payload.u, 'Ubah Jenis Latihan', 'Memperbarui latihan: ' + item.namaLatihan);
    } else {
      var kode = item.kodeLatihan || ('EX-' + Utilities.formatString('%03d', sheet.getLastRow()));
      sheet.appendRow([
        id,
        kode,
        item.namaLatihan,
        item.kategoriOtot,
        item.alatDigunakan || '',
        item.catatan || '',
        nowStr
      ]);
      recordLog_(auth.payload.u, 'Tambah Jenis Latihan', 'Menambahkan latihan: ' + item.namaLatihan);
    }

    return { ok: true, data: { id: id } };
  } catch (err) {
    return { ok: false, error: 'Gagal menyimpan jenis latihan: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

function deleteJenisLatihan(token, id) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName('Jenis_Latihan');
    if (!sheet || sheet.getLastRow() <= 1) return { ok: false, error: 'Data kosong.' };

    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    for (var i = rows.length - 1; i >= 0; i--) {
      if (String(rows[i][0]) === String(id)) {
        sheet.deleteRow(i + 2);
        recordLog_(auth.payload.u, 'Hapus Latihan', 'Menghapus jenis latihan ID: ' + id);
        return { ok: true, message: 'Jenis latihan berhasil dihapus.' };
      }
    }
    return { ok: false, error: 'Data latihan tidak ditemukan.' };
  } catch (err) {
    return { ok: false, error: 'Gagal menghapus: ' + err.message };
  }
}

/**
 * CRUD: Pengukuran Fisik Tubuh
 */
function getPengukuranFisikList(token) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName('Pengukuran_Fisik');
    if (!sheet || sheet.getLastRow() <= 1) {
      return { ok: true, data: [] };
    }

    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues();
    var list = rows.map(function (r) {
      return {
        id: String(r[0]),
        tanggal: formatDateCell_(r[1]),
        beratBadanKg: Number(r[2]) || 0,
        lingkarLenganCm: Number(r[3]) || 0,
        lingkarDadaCm: Number(r[4]) || 0,
        lingkarPerutCm: Number(r[5]) || 0,
        catatan: String(r[6]),
        createdAt: formatDateCell_(r[7])
      };
    }).reverse();

    return { ok: true, data: list };
  } catch (err) {
    return { ok: false, error: 'Gagal memuat pengukuran: ' + err.message };
  }
}

function savePengukuranFisik(token, payload) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName('Pengukuran_Fisik');
    var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    var isEdit = Boolean(payload.id);
    var id = isEdit ? payload.id : ('FIS-' + Utilities.getUuid().substring(0, 8));
    var tgl = payload.tanggal || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');

    if (isEdit) {
      var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues();
      var foundIdx = -1;
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i][0]) === String(id)) {
          foundIdx = i + 2;
          break;
        }
      }
      if (foundIdx === -1) return { ok: false, error: 'Data pengukuran tidak ditemukan.' };
      sheet.getRange(foundIdx, 1, 1, 8).setValues([[
        id,
        tgl,
        Number(payload.beratBadanKg) || 0,
        Number(payload.lingkarLenganCm) || 0,
        Number(payload.lingkarDadaCm) || 0,
        Number(payload.lingkarPerutCm) || 0,
        payload.catatan || '',
        nowStr
      ]]);
      recordLog_(auth.payload.u, 'Ubah Fisik', 'Memperbarui pengukuran fisik tanggal ' + tgl);
    } else {
      sheet.appendRow([
        id,
        tgl,
        Number(payload.beratBadanKg) || 0,
        Number(payload.lingkarLenganCm) || 0,
        Number(payload.lingkarDadaCm) || 0,
        Number(payload.lingkarPerutCm) || 0,
        payload.catatan || '',
        nowStr
      ]);
      recordLog_(auth.payload.u, 'Tambah Fisik', 'Menambahkan pengukuran fisik baru: ' + (payload.beratBadanKg || 0) + ' kg');
    }

    return { ok: true, data: { id: id } };
  } catch (err) {
    return { ok: false, error: 'Gagal menyimpan pengukuran: ' + err.message };
  }
}

function deletePengukuranFisik(token, id) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName('Pengukuran_Fisik');
    if (!sheet || sheet.getLastRow() <= 1) return { ok: false, error: 'Data kosong.' };

    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    for (var i = rows.length - 1; i >= 0; i--) {
      if (String(rows[i][0]) === String(id)) {
        sheet.deleteRow(i + 2);
        recordLog_(auth.payload.u, 'Hapus Fisik', 'Menghapus data pengukuran ID: ' + id);
        return { ok: true, message: 'Data pengukuran berhasil dihapus.' };
      }
    }
    return { ok: false, error: 'Data tidak ditemukan.' };
  } catch (err) {
    return { ok: false, error: 'Gagal menghapus: ' + err.message };
  }
}

/**
 * Laporan: Harian & Bulanan
 */
function getReportData(token, type, dateStart, dateEnd) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sSesi = ss.getSheetByName('Sesi_Latihan');
    var sDetail = ss.getSheetByName('Detail_Latihan');
    var sFisik = ss.getSheetByName('Pengukuran_Fisik');

    var sesiRows = sSesi && sSesi.getLastRow() > 1 ? sSesi.getRange(2, 1, sSesi.getLastRow() - 1, 9).getValues() : [];
    var detailRows = sDetail && sDetail.getLastRow() > 1 ? sDetail.getRange(2, 1, sDetail.getLastRow() - 1, 9).getValues() : [];
    var fisikRows = sFisik && sFisik.getLastRow() > 1 ? sFisik.getRange(2, 1, sFisik.getLastRow() - 1, 8).getValues() : [];

    var dStart = dateStart ? new Date(dateStart + 'T00:00:00') : new Date('2000-01-01');
    var dEnd = dateEnd ? new Date(dateEnd + 'T23:59:59') : new Date('2099-12-31');

    var filteredSesi = [];
    var sesiNoMap = {};

    sesiRows.forEach(function (r) {
      var tglStr = formatDateCell_(r[2]);
      if (!tglStr) return;
      var curDate = new Date(tglStr + 'T12:00:00');
      if (curDate >= dStart && curDate <= dEnd) {
        var obj = {
          id: String(r[0]),
          nomorSesi: String(r[1]),
          tanggal: tglStr,
          waktuMulai: String(r[3]),
          waktuSelesai: String(r[4]),
          totalSet: Number(r[5]) || 0,
          totalVolumeKg: Number(r[6]) || 0,
          catatan: String(r[7]),
          details: []
        };
        filteredSesi.push(obj);
        sesiNoMap[obj.nomorSesi] = obj;
      }
    });

    // Tempelkan detail set pada tiap sesi
    detailRows.forEach(function (d) {
      var noSesi = String(d[1]);
      if (sesiNoMap[noSesi]) {
        sesiNoMap[noSesi].details.push({
          namaLatihan: String(d[2]),
          setKe: Number(d[3]),
          bebanKg: Number(d[4]),
          repetisi: Number(d[5]),
          totalBebanKg: Number(d[6]),
          catatanSet: String(d[7])
        });
      }
    });

    // Filter pengukuran fisik
    var filteredFisik = [];
    fisikRows.forEach(function (f) {
      var fTglStr = formatDateCell_(f[1]);
      if (!fTglStr) return;
      var fDate = new Date(fTglStr + 'T12:00:00');
      if (fDate >= dStart && fDate <= dEnd) {
        filteredFisik.push({
          tanggal: fTglStr,
          beratBadanKg: Number(f[2]) || 0,
          lingkarLenganCm: Number(f[3]) || 0,
          lingkarDadaCm: Number(f[4]) || 0,
          lingkarPerutCm: Number(f[5]) || 0,
          catatan: String(f[6])
        });
      }
    });

    // Hitung ringkasan total laporan
    var totalVolumeSemua = 0;
    var totalSetSemua = 0;
    filteredSesi.forEach(function (s) {
      totalVolumeSemua += s.totalVolumeKg;
      totalSetSemua += s.totalSet;
    });

    return {
      ok: true,
      data: {
        type: type,
        dateStart: dateStart,
        dateEnd: dateEnd,
        totalSesi: filteredSesi.length,
        totalVolumeKg: totalVolumeSemua,
        totalSet: totalSetSemua,
        sessions: filteredSesi,
        measurements: filteredFisik
      }
    };
  } catch (err) {
    return { ok: false, error: 'Gagal membuat laporan: ' + err.message };
  }
}

/**
 * Ambil Riwayat Audit Log Aktivitas
 */
function getActivityLogs(token) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  try {
    var ss = getSpreadsheet_();
    var sheet = ss.getSheetByName('Log_Aktivitas');
    if (!sheet || sheet.getLastRow() <= 1) {
      return { ok: true, data: [] };
    }

    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getValues();
    var logs = rows.map(function (r) {
      return {
        id: String(r[0]),
        tanggalWaktu: formatDateCell_(r[1]) || String(r[1]),
        pengguna: String(r[2]),
        aksi: String(r[3]),
        detail: String(r[4])
      };
    }).reverse().slice(0, 50);

    return { ok: true, data: logs };
  } catch (err) {
    return { ok: false, error: 'Gagal memuat log aktivitas: ' + err.message };
  }
}

/**
 * Hapus Data Contoh (Khusus Pemilik)
 */
function deleteSampleData(token) {
  var auth = verifyAuthToken_(token);
  if (!auth.valid) return { ok: false, error: auth.error, expired: auth.expired };

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    return { ok: false, error: 'Sistem sibuk. Coba lagi.' };
  }

  try {
    var props = PropertiesService.getScriptProperties();
    var sampleStr = props.getProperty('SAMPLE_IDS');
    if (!sampleStr) {
      return { ok: false, error: 'Data contoh sudah pernah dihapus sebelumnya atau tidak ditemukan.' };
    }

    var sampleIds = JSON.parse(sampleStr);
    var ss = getSpreadsheet_();

    // Hapus dari masing-masing sheet
    ['Detail_Latihan', 'Sesi_Latihan', 'Pengukuran_Fisik', 'Jenis_Latihan'].forEach(function (sheetName) {
      var sheet = ss.getSheetByName(sheetName);
      var idsToDelete = sampleIds[sheetName] || [];
      if (sheet && sheet.getLastRow() > 1 && idsToDelete.length > 0) {
        var idSet = {};
        idsToDelete.forEach(function (id) { idSet[id] = true; });
        var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
        for (var i = rows.length - 1; i >= 0; i--) {
          var rowId = String(rows[i][0]);
          if (idSet[rowId]) {
            sheet.deleteRow(i + 2);
          }
        }
      }
    });

    props.deleteProperty('SAMPLE_IDS');
    recordLog_(auth.payload.u, 'Hapus Sampel', 'Data sampel contoh berhasil dibersihkan');

    return { ok: true, message: 'Data contoh berhasil dihapus. Database kini bersih untuk catatan pribadi Anda.' };
  } catch (err) {
    return { ok: false, error: 'Gagal menghapus data contoh: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

/* =====================================================================
 * BAGIAN CATATAN MAKAN SEHAT
 * Sheet: Log (catatan makan), Menu (menu siklus 4 minggu), Profil (data diri).
 * Berat badan memakai sheet Pengukuran_Fisik milik GymLog (satu sumber data).
 * ===================================================================== */

var SH = { LOG: 'Log', MENU: 'Menu', PROFIL: 'Profil' };
var LOG_HEAD = ['id', 'tanggal', 'waktu', 'jenis', 'makanan', 'kalori', 'protein', 'karbo', 'lemak', 'foto', 'catatan', 'dibuat'];
var MENU_HEAD = ['minggu', 'hari', 'sarapan', 'siang', 'malam', 'snack'];
var PROFIL_HEAD = ['kunci', 'nilai'];
var PROFIL_KEYS = ['sex', 'lahir', 'tinggi', 'aktivitas', 'tujuan'];
var DATE_RE_ = /^\d{4}-\d{2}-\d{2}$/;

/* ---------- Helper ---------- */
function props_() { return PropertiesService.getScriptProperties(); }

// Perbandingan teks yang waktunya tidak bergantung pada letak perbedaan
function safeEq_(a, b) {
  a = String(a); b = String(b);
  var diff = a.length ^ b.length;
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function sheet_(name, head) {
  var ss = getSpreadsheet_();
  var s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    s.setFrozenRows(1);
    // kolom tanggal/waktu/nilai profil tetap berupa teks agar tidak diubah jadi Date oleh Sheets
    if (name === SH.LOG) s.getRange('B:C').setNumberFormat('@');
    if (name === SH.PROFIL) s.getRange('B:B').setNumberFormat('@');
  }
  return s;
}

// Cegah formula injection dari teks bebas
function safe_(v) {
  v = v == null ? '' : String(v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function fmtDate_(v, tz) {
  return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : String(v);
}
function fmtTime_(v, tz) {
  return v instanceof Date ? Utilities.formatDate(v, tz, 'HH:mm') : String(v);
}

/* ---------- Log makanan ---------- */
function listLogs_(from, to) {
  var s = sheet_(SH.LOG, LOG_HEAD);
  var last = s.getLastRow();
  if (last < 2) return [];
  var tz = Session.getScriptTimeZone();
  var rows = s.getRange(2, 1, last - 1, LOG_HEAD.length).getValues();
  var out = [];
  rows.forEach(function (r) {
    var tgl = fmtDate_(r[1], tz);
    if ((from && tgl < from) || (to && tgl > to)) return;
    var items = [];
    try { items = JSON.parse(r[4] || '[]'); } catch (e) { /* abaikan */ }
    out.push({
      id: String(r[0]), tanggal: tgl, waktu: fmtTime_(r[2], tz), jenis: r[3], items: items,
      kalori: Number(r[5]) || 0, protein: Number(r[6]) || 0, karbo: Number(r[7]) || 0, lemak: Number(r[8]) || 0,
      foto: r[9] || '', catatan: r[10] || ''
    });
  });
  return out;
}

function addLog_(e) {
  if (!e || !e.tanggal || !e.waktu) throw new Error('Data tidak lengkap');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var s = sheet_(SH.LOG, LOG_HEAD);
    var id = e.id || Utilities.getUuid();

    // Idempoten: antrean offline bisa mengirim ulang; jangan buat baris ganda
    var last = s.getLastRow();
    if (last > 1) {
      var ids = s.getRange(2, 1, last - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === String(id)) return { id: id, dup: true };
      }
    }

    var foto = e.foto || '';
    if (foto.indexOf('data:') === 0) foto = savePhoto_(foto, e.tanggal + '_' + id);
    s.appendRow([
      id, e.tanggal, e.waktu, safe_(e.jenis), JSON.stringify(e.items || []),
      Number(e.kalori) || 0, Number(e.protein) || 0, Number(e.karbo) || 0, Number(e.lemak) || 0,
      foto, safe_(e.catatan), new Date()
    ]);
    return { id: id, foto: foto };
  } finally {
    lock.releaseLock();
  }
}

function deleteLog_(id) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var s = sheet_(SH.LOG, LOG_HEAD);
    var last = s.getLastRow();
    if (last < 2) return false;
    var ids = s.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(id)) { s.deleteRow(i + 2); return true; }
    }
    return false;
  } finally {
    lock.releaseLock();
  }
}

function savePhoto_(dataUrl, name) {
  var m = /^data:(.+?);base64,(.+)$/.exec(dataUrl);
  if (!m) return '';
  var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name + '.jpg');
  var it = DriveApp.getFoldersByName('FotoMakanan');
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder('FotoMakanan');
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w400';
}

/* ---------- Menu siklus ---------- */
function readMenu_() {
  var s = sheet_(SH.MENU, MENU_HEAD);
  var last = s.getLastRow();
  if (last < 2) return [];
  return s.getRange(2, 1, last - 1, MENU_HEAD.length).getValues().map(function (r) {
    return {
      minggu: Number(r[0]), hari: Number(r[1]),
      sarapan: String(r[2]), siang: String(r[3]), malam: String(r[4]), snack: String(r[5])
    };
  });
}

function saveMenu_(rows) {
  if (!rows || !rows.length) throw new Error('Menu kosong');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var s = sheet_(SH.MENU, MENU_HEAD);
    var last = s.getLastRow();
    if (last > 1) s.getRange(2, 1, last - 1, MENU_HEAD.length).clearContent();
    var vals = rows.map(function (r) {
      return [Number(r.minggu), Number(r.hari), safe_(r.sarapan), safe_(r.siang), safe_(r.malam), safe_(r.snack)];
    });
    s.getRange(2, 1, vals.length, MENU_HEAD.length).setValues(vals);
    return vals.length;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Profil & berat badan ---------- */
function readProfile_() {
  var s = sheet_(SH.PROFIL, PROFIL_HEAD);
  var last = s.getLastRow();
  var o = {};
  if (last < 2) return o;
  var tz = Session.getScriptTimeZone();
  s.getRange(2, 1, last - 1, 2).getValues().forEach(function (r) {
    var k = String(r[0]);
    if (PROFIL_KEYS.indexOf(k) < 0) return;
    o[k] = k === 'tinggi' ? Number(r[1]) : (r[1] instanceof Date ? fmtDate_(r[1], tz) : String(r[1]));
  });
  return o;
}

function saveProfile_(p) {
  if (!p) throw new Error('Profil kosong');
  var sex = String(p.sex);
  var tinggi = Number(p.tinggi);
  var tujuan = String(p.tujuan);
  var akt = String(p.aktivitas);
  if (sex !== 'P' && sex !== 'W') throw new Error('Jenis kelamin tidak valid');
  if (!DATE_RE_.test(String(p.lahir))) throw new Error('Tanggal lahir tidak valid');
  if (!(tinggi >= 100 && tinggi <= 230)) throw new Error('Tinggi badan tidak valid');
  if (['turun', 'jaga', 'naik'].indexOf(tujuan) < 0) throw new Error('Tujuan tidak valid');
  if (['1.2', '1.375', '1.55', '1.725', '1.9'].indexOf(akt) < 0) throw new Error('Aktivitas tidak valid');

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var s = sheet_(SH.PROFIL, PROFIL_HEAD);
    var last = s.getLastRow();
    if (last > 1) s.getRange(2, 1, last - 1, 2).clearContent();
    var vals = [['sex', sex], ['lahir', String(p.lahir)], ['tinggi', String(tinggi)], ['aktivitas', akt], ['tujuan', tujuan]];
    s.getRange(2, 1, vals.length, 2).setValues(vals);
    return true;
  } finally {
    lock.releaseLock();
  }
}

// Berat badan dibaca dari Pengukuran_Fisik (satu nilai per tanggal, yang terakhir menang)
function listWeights_() {
  var s = getSpreadsheet_().getSheetByName('Pengukuran_Fisik');
  if (!s || s.getLastRow() < 2) return [];
  var rows = s.getRange(2, 1, s.getLastRow() - 1, 3).getValues();
  var map = {};
  rows.forEach(function (r) {
    var t = formatDateCell_(r[1]);
    var w = Number(r[2]);
    if (DATE_RE_.test(t) && w > 0) map[t] = w;
  });
  return Object.keys(map).sort().map(function (t) { return { tanggal: t, berat: map[t] }; });
}

// Catat berat cepat: perbarui baris pada tanggal itu, atau tambah baris baru
function addWeight_(tanggal, berat) {
  berat = Number(berat);
  if (!DATE_RE_.test(String(tanggal))) throw new Error('Tanggal tidak valid');
  if (!(berat >= 20 && berat <= 300)) throw new Error('Berat badan tidak valid');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = getSpreadsheet_();
    var s = ss.getSheetByName('Pengukuran_Fisik');
    if (!s) { setupDatabase(); s = ss.getSheetByName('Pengukuran_Fisik'); }
    var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    var last = s.getLastRow();
    if (last > 1) {
      var rows = s.getRange(2, 1, last - 1, 2).getValues();
      for (var i = rows.length - 1; i >= 0; i--) {
        if (formatDateCell_(rows[i][1]) === String(tanggal)) {
          s.getRange(i + 2, 3).setValue(berat);
          s.getRange(i + 2, 8).setValue(nowStr);
          return true;
        }
      }
    }
    s.appendRow(['FIS-' + Utilities.getUuid().substring(0, 8), String(tanggal), berat, 0, 0, 0, '', nowStr]);
    return true;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Analisis foto (Gemini) ---------- */
function analyze_(dataUrl) {
  var key = props_().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY belum diatur di Script Properties');
  var m = /^data:(.+?);base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Foto tidak valid');
  var model = props_().getProperty('GEMINI_MODEL') || 'gemini-2.5-flash';

  var prompt =
    'Kamu ahli gizi Indonesia. Identifikasi semua makanan dan minuman pada foto, perkirakan porsi yang terlihat, ' +
    'lalu hitung kalori dan makronutrien per item untuk porsi tersebut. ' +
    'Balas HANYA JSON dengan bentuk: ' +
    '{"items":[{"nama":"string","porsi":"string, mis. 1 piring (150 g)","kalori":angka kkal,"protein":angka gram,"karbo":angka gram,"lemak":angka gram}],"catatan":"string singkat"}. ' +
    'Jika foto bukan makanan, kembalikan items kosong.';

  var payload = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: m[1], data: m[2] } }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
  };

  var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': key },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  var code = res.getResponseCode();
  var body = JSON.parse(res.getContentText());
  if (code !== 200) throw new Error('Gemini error ' + code + ': ' + ((body.error && body.error.message) || 'tidak diketahui'));

  var parts = body.candidates && body.candidates[0] && body.candidates[0].content && body.candidates[0].content.parts;
  var text = parts && parts[0] && parts[0].text;
  if (!text) throw new Error('Respons AI kosong');
  text = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  var parsed = JSON.parse(text);
  return { items: Array.isArray(parsed.items) ? parsed.items : [], catatan: parsed.catatan || '' };
}

/* ===== CodeStudio: backup harian — dibuat otomatis, jangan diubah ===== */
/**
 * Backup harian: setiap malam semua sheet disalin ke spreadsheet "<nama> — Backup",
 * satu salinan per hari (Senin…Minggu), jadi 7 hari terakhir selalu tersimpan.
 * Aktifkan sekali: pilih aktifkanBackupHarian di editor Apps Script, lalu Jalankan.
 */
function csHanyaPemilik_() {
  var me = Session.getActiveUser().getEmail();
  if (!me || me !== Session.getEffectiveUser().getEmail()) {
    throw new Error('Hanya pemilik skrip yang boleh menjalankan backup.');
  }
}

function backupSekarang() {
  csHanyaPemilik_();
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SPREADSHEET_ID');
  var source = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!source) throw new Error('Spreadsheet aplikasi belum ada. Jalankan setupDatabase dulu.');
  var backup = null;
  var backupId = props.getProperty('CS_BACKUP_ID');
  if (backupId) {
    try { backup = SpreadsheetApp.openById(backupId); } catch (e) { backup = null; }
  }
  var created = false;
  if (!backup) {
    backup = SpreadsheetApp.create(source.getName() + ' — Backup');
    props.setProperty('CS_BACKUP_ID', backup.getId());
    created = true;
  }
  var blank = created ? backup.getSheets()[0] : null;
  var day = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][new Date().getDay()];
  source.getSheets().forEach(function (sheet) {
    var name = (sheet.getName() + ' · ' + day).slice(0, 99);
    var old = backup.getSheetByName(name);
    var copy = sheet.copyTo(backup);
    if (old) backup.deleteSheet(old);
    copy.setName(name);
  });
  if (blank && backup.getSheets().length > 1) backup.deleteSheet(blank);
  return { ok: true, url: backup.getUrl(), day: day };
}

function aktifkanBackupHarian() {
  csHanyaPemilik_();
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'backupSekarang') ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('backupSekarang').timeBased().everyDays(1).atHour(1).create();
  return backupSekarang();
}
/* ===== /CodeStudio backup ===== */
