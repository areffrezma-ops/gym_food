/* Data statis: daftar makanan umum (perkiraan) dan menu siklus contoh.
   Format FOODS: [nama, satuan, kkal, protein(g), karbo(g), lemak(g)] per 1 satuan.
   Angka adalah perkiraan rata-rata, bukan hasil laboratorium. */
const FOODS = [
  ['Nasi putih', 'piring (150 g)', 195, 4, 43, 0.4],
  ['Nasi merah', 'piring (150 g)', 165, 3.5, 35, 1.3],
  ['Nasi goreng', 'piring', 450, 12, 60, 17],
  ['Lontong', 'porsi (100 g)', 120, 2.5, 26, 0.3],
  ['Bubur ayam', 'mangkuk', 350, 12, 50, 10],
  ['Mie goreng', 'piring', 480, 11, 64, 19],
  ['Mie ayam', 'mangkuk', 400, 15, 55, 14],
  ['Bakso', 'mangkuk', 320, 17, 36, 12],
  ['Soto ayam (tanpa nasi)', 'mangkuk', 200, 15, 10, 10],
  ['Gado-gado', 'porsi', 295, 12, 30, 15],
  ['Pecel sayur', 'porsi', 260, 10, 28, 12],
  ['Sate ayam + bumbu kacang', '10 tusuk', 330, 28, 12, 19],
  ['Rendang daging', 'potong', 195, 17, 4, 12],
  ['Telur rebus', 'butir', 78, 6.3, 0.6, 5.3],
  ['Telur dadar', 'butir', 120, 7, 1, 9],
  ['Telur mata sapi', 'butir', 95, 6.3, 0.4, 7.3],
  ['Ayam goreng', 'potong', 260, 22, 6, 16],
  ['Ayam panggang/bakar (dada)', 'potong (100 g)', 165, 31, 0, 3.6],
  ['Ikan bakar', 'potong (100 g)', 150, 24, 0, 5.5],
  ['Ikan goreng', 'ekor sedang', 220, 22, 3, 13],
  ['Pepes ikan', 'bungkus', 140, 18, 3, 6],
  ['Tempe goreng', '2 potong', 150, 9, 8, 9],
  ['Tahu goreng', '2 potong', 150, 9, 3, 10],
  ['Tumis kangkung', 'porsi', 70, 2.5, 6, 4],
  ['Sayur bening', 'mangkuk', 40, 2, 7, 0.5],
  ['Capcay', 'porsi', 120, 5, 12, 6],
  ['Pisang', 'buah', 105, 1.3, 27, 0.4],
  ['Apel', 'buah', 95, 0.5, 25, 0.3],
  ['Jeruk', 'buah', 62, 1.2, 15, 0.2],
  ['Pepaya', 'potong (150 g)', 65, 0.7, 16, 0.2],
  ['Semangka', 'potong (200 g)', 60, 1.2, 15, 0.3],
  ['Alpukat', '1/2 buah', 120, 1.5, 6, 11],
  ['Oatmeal (matang)', 'mangkuk', 160, 6, 27, 3],
  ['Roti gandum', '2 lembar', 160, 8, 28, 2],
  ['Roti tawar putih', '2 lembar', 150, 5, 28, 2],
  ['Yogurt plain', 'cup (150 ml)', 90, 5, 7, 5],
  ['Susu full cream', 'gelas (200 ml)', 130, 7, 10, 7],
  ['Kacang tanah/almond', 'genggam (30 g)', 170, 7, 5, 14],
  ['Ubi rebus', 'buah sedang', 130, 2, 30, 0.2],
  ['Singkong rebus', 'potong (100 g)', 160, 1.4, 38, 0.3],
  ['Jagung rebus', 'tongkol', 130, 4, 29, 2],
  ['Kentang rebus', 'buah', 130, 3, 30, 0.2],
  ['Gorengan (bakwan)', 'buah', 130, 3, 14, 7],
  ['Es teh manis', 'gelas', 90, 0, 22, 0],
  ['Kopi susu gula', 'gelas', 120, 3, 17, 4],
  ['Teh tawar / kopi hitam', 'gelas', 3, 0, 0, 0]
];

/* ---- Menu siklus contoh: 4 minggu x 7 hari ---- */
const HARI_NAMA = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

const _POOL = {
  sarapan: [
    'Oatmeal + pisang + sejumput kacang',
    'Telur rebus 2 butir + roti gandum + tomat',
    'Bubur ayam tanpa kerupuk + sayur',
    'Pepaya + yogurt plain + granola',
    'Nasi merah 1/2 piring + telur dadar sayur',
    'Yogurt plain + buah + chia',
    'Roti gandum + alpukat + telur rebus',
    'Lontong sayur porsi kecil + tempe',
    'Pancake gandum + stroberi',
    'Ubi rebus + telur rebus',
    'Nasi uduk mini + orek tempe',
    'Bubur kacang hijau (santan encer)',
    'Omelet jamur + roti gandum'
  ],
  siang: [
    'Nasi merah + ikan bakar + tumis kangkung',
    'Nasi + ayam panggang + lalapan',
    'Gado-gado (lontong sedikit)',
    'Nasi + pepes ikan + sayur bening',
    'Soto ayam bening + 1/2 porsi nasi',
    'Pecel sayur + tempe + tahu',
    'Nasi + tumis tahu tempe + sup sayur',
    'Nasi + semur telur + capcay',
    'Pasta gandum + ayam + brokoli',
    'Nasi + pindang ikan + oseng buncis',
    'Salad ayam + ubi rebus',
    'Nasi + sayur asem + ikan goreng sedikit minyak',
    'Nasi + tongseng ayam sayur'
  ],
  malam: [
    'Sup ayam sayur + 1 centong nasi',
    'Ikan kukus jahe + brokoli',
    'Tumis tahu + sayur bening',
    'Telur orak-arik + sayur + ubi',
    'Sup tahu ikan',
    'Nasi merah 1/2 piring + pepes tahu + lalapan',
    'Salad tuna + roti gandum',
    'Soto bening ayam tanpa nasi',
    'Capcay + telur rebus',
    'Sup labu + ayam suwir',
    'Tempe bacem panggang + sayur',
    'Ikan bakar + tumis sawi',
    'Sayur bayam + perkedel tahu'
  ],
  snack: [
    'Apel atau jeruk',
    'Segenggam kacang almond/tanah',
    'Yogurt plain',
    'Pisang',
    'Pepaya potong',
    'Kacang rebus',
    'Jagung rebus',
    'Edamame rebus',
    'Alpukat 1/2 buah',
    'Semangka',
    'Ubi rebus',
    'Timun + wortel',
    'Susu rendah lemak'
  ]
};

function _buildDefaultMenu() {
  const rows = [];
  for (let w = 0; w < 4; w++) {
    for (let d = 0; d < 7; d++) {
      const i = w * 7 + d;
      rows.push({
        minggu: w + 1,
        hari: d + 1,
        sarapan: _POOL.sarapan[i % 13],
        siang: _POOL.siang[(i + 3) % 13],
        malam: _POOL.malam[(i + 5) % 13],
        snack: _POOL.snack[(i + 2) % 13]
      });
    }
  }
  return rows;
}

const DEFAULT_MENU_ROWS = _buildDefaultMenu();
