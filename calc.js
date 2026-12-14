/* Perhitungan gizi dan utilitas CSV (fungsi murni, bisa diuji di Node).
   Rumus: Mifflin-St Jeor (BMR), faktor aktivitas (TDEE), AMDR/praktik umum untuk makronutrien.
   Semua hasil adalah perkiraan umum untuk dewasa sehat, bukan saran medis. */

const ACT_LEVELS = [
  [1.2, 'Sangat ringan: kerja duduk, jarang olahraga'],
  [1.375, 'Ringan: olahraga 1-3 kali/minggu'],
  [1.55, 'Sedang: olahraga 3-5 kali/minggu'],
  [1.725, 'Berat: olahraga 6-7 kali/minggu'],
  [1.9, 'Sangat berat: kerja fisik berat / latihan 2x sehari']
];

function _calcDate(s) { return new Date(s + 'T00:00:00'); }

function ageOn(lahir, ref) {
  if (!lahir) return NaN;
  ref = ref || new Date();
  const b = _calcDate(lahir);
  if (isNaN(b)) return NaN;
  let a = ref.getFullYear() - b.getFullYear();
  const m = ref.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && ref.getDate() < b.getDate())) a--;
  return a;
}

/* p: {sex:'P'|'W', lahir:'YYYY-MM-DD', tinggi:cm, aktivitas, tujuan:'turun'|'jaga'|'naik'}, w: berat kg */
function calcNeeds(p, w) {
  const age = ageOn(p.lahir);
  const h = Number(p.tinggi);
  if (!(age >= 18 && age <= 80)) {
    return { ok: false, error: 'Rumus ini untuk dewasa usia 18-80 tahun. Untuk anak/remaja, lansia, ibu hamil/menyusui, atau penyakit tertentu, konsultasikan ke dokter atau ahli gizi.' };
  }
  if (!(h >= 100 && h <= 230) || !(w >= 20 && w <= 300)) {
    return { ok: false, error: 'Data tinggi atau berat badan belum valid.' };
  }

  const male = p.sex === 'P';
  const act = Number(p.aktivitas) || 1.375;
  const hm = h / 100;
  const bmi = w / (hm * hm);
  const bmr = 10 * w + 6.25 * h - 5 * age + (male ? 5 : -161);
  const tdee = bmr * act;
  const notes = [];

  let goal = p.tujuan || 'jaga';
  if (goal === 'turun' && bmi < 18.5) {
    goal = 'jaga';
    notes.push('IMT Anda di bawah normal, jadi target diset untuk menjaga berat badan, bukan menurunkan.');
  }
  if (goal === 'naik' && bmi >= 25) {
    notes.push('IMT Anda sudah di atas normal. Menaikkan berat badan sebaiknya dikonsultasikan dulu.');
  }

  let kcal = tdee + (goal === 'turun' ? -500 : goal === 'naik' ? 300 : 0);
  if (goal === 'turun') {
    const floor = male ? 1500 : 1200;
    if (kcal < floor) {
      kcal = floor;
      notes.push('Target dibatasi batas minimum yang umum dianggap aman (' + floor + ' kkal/hari).');
    }
  }
  kcal = Math.round(kcal / 10) * 10;

  const base = { turun: 1.2, jaga: 0.9, naik: 1.4 }[goal] + (act >= 1.55 ? 0.3 : 0);
  const proteinG = Math.round(Math.min(w * base, 0.35 * kcal / 4));
  const fatG = Math.round(0.25 * kcal / 9);
  const carbG = Math.max(0, Math.round((kcal - proteinG * 4 - fatG * 9) / 4));

  const pct = g => Math.round(g / kcal * 100);
  const r1 = n => Math.round(n * 10) / 10;

  return {
    ok: true, goal: goal, age: age,
    bmi: r1(bmi),
    bmiCat: bmi < 18.5 ? 'Berat kurang' : bmi < 25 ? 'Normal' : bmi < 30 ? 'Berat lebih' : 'Obesitas',
    idealMin: r1(18.5 * hm * hm), idealMax: r1(24.9 * hm * hm),
    bmr: Math.round(bmr), tdee: Math.round(tdee), kcal: kcal,
    protein: proteinG, carb: carbG, fat: fatG,
    proteinPerKg: r1(proteinG / w),
    pctP: pct(proteinG * 4), pctC: pct(carbG * 4), pctF: pct(fatG * 9),
    fiber: Math.round(14 * kcal / 1000),
    sugar: Math.round(0.10 * kcal / 4),
    water: Math.round(w * 35 / 100) / 10,
    sodium: 2000,
    notes: notes
  };
}

/* 'low' < 85% target, 'high' > highAt x target, selain itu 'ok' */
function statusOf(val, target, highAt) {
  if (!target) return 'ok';
  const r = val / target;
  return r < 0.85 ? 'low' : r > highAt ? 'high' : 'ok';
}

/* fmt: 'id' = pemisah ; dan koma desimal (Excel Indonesia), 'std' = pemisah , dan titik desimal */
function toCsv(header, rows, fmt) {
  const sep = fmt === 'id' ? ';' : ',';
  const cell = v => {
    if (typeof v === 'number') {
      let s = String(Math.round(v * 10) / 10);
      if (fmt === 'id') s = s.replace('.', ',');
      return s;
    }
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",;\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  };
  return '﻿' + [header].concat(rows).map(r => r.map(cell).join(sep)).join('\r\n');
}

if (typeof module !== 'undefined') module.exports = { ACT_LEVELS, ageOn, calcNeeds, statusOf, toCsv };
