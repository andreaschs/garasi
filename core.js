/* =====================================================================
   GARASI PRIBADI - LOGIKA INTI
   File ini dipakai di dua tempat:
   1. Google Apps Script (disalin ke Code.gs bersama adapter Sheets)
   2. Web, untuk "Mode demo" (data disimpan di HP, tanpa Google)
   Semua penyimpanan lewat objek DB yang disediakan adapter:
     DB.rows(tabel)                -> array objek (nilai berupa teks)
     DB.insert(tabel, obj)
     DB.update(tabel, id, patch)
     DB.deleteWhere(tabel, kolom, nilai)
     DB.setSetting(kunci, nilai)
     DB.uuid()
   ===================================================================== */

var SCHEMA = {
  Kendaraan: ['id', 'nama', 'jenis', 'tipe', 'plat', 'tahun', 'km_awal', 'km_sekarang', 'km_update_tgl', 'bbm_jenis', 'urutan', 'dibuat', 'dihapus'],
  Komponen: ['id', 'kendaraan_id', 'nama', 'merek', 'interval_km', 'interval_bulan', 'km_terakhir', 'tgl_terakhir', 'urutan', 'dibuat', 'dihapus'],
  Servis: ['id', 'kendaraan_id', 'tanggal', 'km', 'bengkel', 'catatan', 'dibuat', 'dihapus'],
  ServisItem: ['id', 'servis_id', 'komponen_id', 'nama', 'merek', 'harga'],
  BBM: ['id', 'kendaraan_id', 'tanggal', 'km', 'nominal', 'harga_liter', 'liter', 'penuh', 'dibuat', 'dihapus'],
  LogKM: ['id', 'kendaraan_id', 'tanggal', 'km', 'dibuat'],
  Dokumen: ['id', 'jenis', 'sub_jenis', 'kendaraan_id', 'tgl_terbit', 'berlaku_sampai', 'catatan', 'dibuat', 'dihapus'],
  BayarDokumen: ['id', 'dokumen_id', 'kendaraan_id', 'jenis', 'tanggal', 'biaya', 'catatan', 'dibuat'],
  Pengaturan: ['kunci', 'nilai']
};

/* Template komponen: [nama, interval km, interval bulan]. 0 = tidak dipakai.
   Angka ini perkiraan umum; sesuaikan dengan buku servis kendaraan Anda. */
var TEMPLATES = {
  matic: { label: 'Motor matic', jenis: 'motor', items: [
    ['Oli mesin', 2000, 3], ['Oli gardan', 6000, 12], ['Service CVT', 8000, 12], ['Servis berkala', 4000, 4],
    ['Busi', 8000, 12], ['Filter udara', 12000, 12], ['V-belt', 24000, 24], ['Roller', 16000, 24],
    ['Kampas rem depan', 10000, 0], ['Kampas rem belakang', 12000, 0], ['Minyak rem', 20000, 24],
    ['Air radiator', 12000, 12], ['Aki', 0, 24], ['Ban depan', 20000, 36], ['Ban belakang', 15000, 36]
  ] },
  bebek: { label: 'Motor bebek / sport', jenis: 'motor', items: [
    ['Oli mesin', 2000, 3], ['Servis berkala', 4000, 4], ['Rantai & gir', 15000, 0], ['Busi', 8000, 12],
    ['Filter udara', 12000, 12], ['Kampas rem depan', 10000, 0], ['Kampas rem belakang', 12000, 0],
    ['Minyak rem', 20000, 24], ['Kampas kopling', 20000, 0], ['Aki', 0, 24], ['Ban depan', 20000, 36], ['Ban belakang', 15000, 36]
  ] },
  mobil: { label: 'Mobil', jenis: 'mobil', items: [
    ['Oli mesin', 10000, 6], ['Filter oli', 10000, 6], ['Servis berkala', 10000, 6], ['Filter udara', 20000, 12],
    ['Filter kabin (AC)', 15000, 12], ['Spooring & balancing', 10000, 6], ['Busi', 40000, 24], ['Oli transmisi', 40000, 24],
    ['Minyak rem', 40000, 24], ['Coolant radiator', 40000, 24], ['Kampas rem depan', 30000, 0], ['Kampas rem belakang', 50000, 0],
    ['Aki', 0, 24], ['Ban', 40000, 48], ['Timing belt', 100000, 60]
  ] },
  kosong: { label: 'Kosong (isi sendiri)', jenis: '', items: [] }
};

var DOC_LABEL = { pajak_tahunan: 'Pajak tahunan', stnk_5th: 'STNK 5 tahunan + TNKB', sim: 'SIM' };

function g_num(v) {
  if (v === null || v === undefined || v === '') return 0;
  var x = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
  return isFinite(x) ? x : 0;
}
function g_req(v, msg) {
  if (v === undefined || v === null || String(v).trim() === '') throw new Error(msg);
}
function g_isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
function g_addMonths(s, m) {
  var p = String(s).split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1 + m, 1));
  var last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(p[2], last));
  return d.toISOString().slice(0, 10);
}
function g_stamp() { return new Date().toISOString(); }
function g_alive(r) { return String(r.dihapus).toUpperCase() !== 'TRUE'; }
function g_find(table, id) {
  var r = DB.rows(table).filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Data tidak ditemukan (' + table + ')');
  return r;
}
function g_pick(d, keys) {
  var o = {};
  keys.forEach(function (k) { if (d[k] !== undefined) o[k] = d[k]; });
  return o;
}

function g_snapshot() {
  var out = {};
  ['Kendaraan', 'Komponen', 'Servis', 'BBM', 'Dokumen'].forEach(function (t) { out[t] = DB.rows(t).filter(g_alive); });
  out.BayarDokumen = DB.rows('BayarDokumen');
  var sid = {};
  out.Servis.forEach(function (s) { sid[s.id] = 1; });
  out.ServisItem = DB.rows('ServisItem').filter(function (i) { return sid[i.servis_id]; });
  out.Pengaturan = {};
  DB.rows('Pengaturan').forEach(function (r) { if (r.kunci) out.Pengaturan[r.kunci] = r.nilai; });
  return out;
}

function g_bumpKm(v, km, today) {
  if (km > g_num(v.km_sekarang)) {
    DB.update('Kendaraan', v.id, { km_sekarang: km, km_update_tgl: today });
    DB.insert('LogKM', { id: DB.uuid(), kendaraan_id: v.id, tanggal: today, km: km, dibuat: g_stamp() });
  }
}

var ACTIONS = {
  getAll: function () { return g_snapshot(); },

  saveVehicle: function (d) {
    g_req(d.nama, 'Nama kendaraan wajib diisi');
    if (['motor', 'mobil'].indexOf(d.jenis) < 0) throw new Error('Jenis harus motor atau mobil');
    if (d.id) {
      g_find('Kendaraan', d.id);
      DB.update('Kendaraan', d.id, g_pick(d, ['nama', 'jenis', 'plat', 'tahun', 'bbm_jenis']));
      return g_snapshot();
    }
    var id = DB.uuid(), km = g_num(d.km_awal), now = g_stamp();
    DB.insert('Kendaraan', {
      id: id, nama: d.nama, jenis: d.jenis, tipe: d.tipe || '', plat: d.plat || '', tahun: d.tahun || '',
      km_awal: km, km_sekarang: km, km_update_tgl: d.today, bbm_jenis: d.bbm_jenis || '',
      urutan: DB.rows('Kendaraan').length, dibuat: now, dihapus: 'FALSE'
    });
    DB.insert('LogKM', { id: DB.uuid(), kendaraan_id: id, tanggal: d.today, km: km, dibuat: now });
    var list = d.komponen || (TEMPLATES[d.tipe] ? TEMPLATES[d.tipe].items.map(function (t) {
      return { nama: t[0], interval_km: t[1], interval_bulan: t[2] };
    }) : []);
    list.forEach(function (c, i) {
      DB.insert('Komponen', {
        id: DB.uuid(), kendaraan_id: id, nama: c.nama, merek: c.merek || '',
        interval_km: g_num(c.interval_km), interval_bulan: g_num(c.interval_bulan),
        km_terakhir: (c.km_terakhir === undefined || c.km_terakhir === '') ? km : g_num(c.km_terakhir),
        tgl_terakhir: c.tgl_terakhir || d.today, urutan: i, dibuat: now, dihapus: 'FALSE'
      });
    });
    if (g_isDate(d.pajak_tgl)) DB.insert('Dokumen', { id: DB.uuid(), jenis: 'pajak_tahunan', sub_jenis: '', kendaraan_id: id, tgl_terbit: '', berlaku_sampai: d.pajak_tgl, catatan: '', dibuat: now, dihapus: 'FALSE' });
    if (g_isDate(d.stnk_tgl)) DB.insert('Dokumen', { id: DB.uuid(), jenis: 'stnk_5th', sub_jenis: '', kendaraan_id: id, tgl_terbit: '', berlaku_sampai: d.stnk_tgl, catatan: '', dibuat: now, dihapus: 'FALSE' });
    return g_snapshot();
  },

  deleteVehicle: function (d) {
    g_find('Kendaraan', d.id);
    DB.update('Kendaraan', d.id, { dihapus: 'TRUE' });
    DB.rows('Dokumen').filter(function (x) { return x.kendaraan_id === d.id; })
      .forEach(function (x) { DB.update('Dokumen', x.id, { dihapus: 'TRUE' }); });
    return g_snapshot();
  },

  saveComponent: function (d) {
    g_req(d.nama, 'Nama komponen wajib diisi');
    if (g_num(d.interval_km) <= 0 && g_num(d.interval_bulan) <= 0) throw new Error('Isi interval KM atau interval bulan (minimal salah satu)');
    var f = {
      nama: d.nama, merek: d.merek || '', interval_km: g_num(d.interval_km), interval_bulan: g_num(d.interval_bulan),
      km_terakhir: g_num(d.km_terakhir), tgl_terakhir: g_isDate(d.tgl_terakhir) ? d.tgl_terakhir : d.today
    };
    if (d.id) { DB.update('Komponen', d.id, f); return g_snapshot(); }
    var v = g_find('Kendaraan', d.kendaraan_id);
    if (d.km_terakhir === undefined || d.km_terakhir === '') f.km_terakhir = g_num(v.km_sekarang);
    f.id = DB.uuid(); f.kendaraan_id = v.id; f.dibuat = g_stamp(); f.dihapus = 'FALSE';
    f.urutan = DB.rows('Komponen').filter(function (x) { return x.kendaraan_id === v.id; }).length;
    DB.insert('Komponen', f);
    return g_snapshot();
  },

  deleteComponent: function (d) { DB.update('Komponen', d.id, { dihapus: 'TRUE' }); return g_snapshot(); },

  moveComponent: function (d) {
    var c = g_find('Komponen', d.id);
    var list = DB.rows('Komponen').filter(function (x) { return x.kendaraan_id === c.kendaraan_id && g_alive(x); })
      .sort(function (a, b) { return g_num(a.urutan) - g_num(b.urutan); });
    var i = list.map(function (x) { return x.id; }).indexOf(c.id), j = i + (d.arah < 0 ? -1 : 1);
    if (j < 0 || j >= list.length) return g_snapshot();
    var t = list[i]; list[i] = list[j]; list[j] = t;
    list.forEach(function (x, k) { if (g_num(x.urutan) !== k) DB.update('Komponen', x.id, { urutan: k }); });
    return g_snapshot();
  },

  updateKm: function (d) {
    var v = g_find('Kendaraan', d.kendaraan_id), km = g_num(d.km);
    if (km <= 0) throw new Error('Isi angka KM yang benar');
    if (km < g_num(v.km_sekarang) && !d.koreksi) {
      throw new Error('KM baru (' + km + ') lebih kecil dari KM sekarang (' + g_num(v.km_sekarang) + '). Centang "Koreksi" jika memang salah catat sebelumnya.');
    }
    DB.update('Kendaraan', v.id, { km_sekarang: km, km_update_tgl: d.today });
    DB.insert('LogKM', { id: DB.uuid(), kendaraan_id: v.id, tanggal: d.today, km: km, dibuat: g_stamp() });
    return g_snapshot();
  },

  saveService: function (d) {
    var v = g_find('Kendaraan', d.kendaraan_id);
    if (!g_isDate(d.tanggal)) throw new Error('Tanggal servis wajib diisi');
    var km = g_num(d.km);
    if (km <= 0) throw new Error('KM saat servis wajib diisi');
    var items = (d.items || []).filter(function (i) { return i && (i.komponen_id || String(i.nama || '').trim()); });
    if (!items.length) throw new Error('Tambahkan minimal satu item servis');
    var f = { kendaraan_id: v.id, tanggal: d.tanggal, km: km, bengkel: d.bengkel || '', catatan: d.catatan || '' };
    var id = d.id;
    if (id) { g_find('Servis', id); DB.update('Servis', id, f); DB.deleteWhere('ServisItem', 'servis_id', id); }
    else { id = DB.uuid(); f.id = id; f.dibuat = g_stamp(); f.dihapus = 'FALSE'; DB.insert('Servis', f); }
    items.forEach(function (i) {
      DB.insert('ServisItem', { id: DB.uuid(), servis_id: id, komponen_id: i.komponen_id || '', nama: i.nama || '', merek: i.merek || '', harga: g_num(i.harga) });
    });
    g_bumpKm(v, km, d.today);
    return g_snapshot();
  },

  deleteService: function (d) { DB.update('Servis', d.id, { dihapus: 'TRUE' }); return g_snapshot(); },

  saveFuel: function (d) {
    var v = g_find('Kendaraan', d.kendaraan_id);
    if (!g_isDate(d.tanggal)) throw new Error('Tanggal wajib diisi');
    var km = g_num(d.km), nominal = g_num(d.nominal), hl = g_num(d.harga_liter);
    if (km <= 0) throw new Error('KM odometer wajib diisi');
    if (nominal <= 0) throw new Error('Nominal wajib diisi');
    if (hl <= 0) throw new Error('Harga per liter wajib diisi');
    var f = { kendaraan_id: v.id, tanggal: d.tanggal, km: km, nominal: nominal, harga_liter: hl,
      liter: Math.round(nominal / hl * 100) / 100, penuh: d.penuh ? 'TRUE' : 'FALSE' };
    if (d.id) DB.update('BBM', d.id, f);
    else { f.id = DB.uuid(); f.dibuat = g_stamp(); f.dihapus = 'FALSE'; DB.insert('BBM', f); }
    g_bumpKm(v, km, d.today);
    return g_snapshot();
  },

  deleteFuel: function (d) { DB.update('BBM', d.id, { dihapus: 'TRUE' }); return g_snapshot(); },

  saveDoc: function (d) {
    if (!DOC_LABEL[d.jenis]) throw new Error('Jenis dokumen tidak dikenal');
    var f = { jenis: d.jenis, sub_jenis: d.sub_jenis || '', kendaraan_id: '', tgl_terbit: '', berlaku_sampai: '', catatan: d.catatan || '' };
    if (d.jenis === 'sim') {
      g_req(d.sub_jenis, 'Pilih golongan SIM');
      if (!g_isDate(d.tgl_terbit)) throw new Error('Tanggal penerbitan SIM wajib diisi');
      f.tgl_terbit = d.tgl_terbit;
      f.berlaku_sampai = g_addMonths(d.tgl_terbit, 60);
    } else {
      g_find('Kendaraan', d.kendaraan_id);
      f.kendaraan_id = d.kendaraan_id;
      if (!g_isDate(d.berlaku_sampai)) throw new Error('Tanggal jatuh tempo wajib diisi');
      f.berlaku_sampai = d.berlaku_sampai;
      var dup = DB.rows('Dokumen').filter(function (x) { return g_alive(x) && x.jenis === d.jenis && x.kendaraan_id === d.kendaraan_id && x.id !== d.id; });
      if (dup.length) throw new Error(DOC_LABEL[d.jenis] + ' untuk kendaraan ini sudah ada. Ubah yang lama saja.');
    }
    if (d.id) DB.update('Dokumen', d.id, f);
    else { f.id = DB.uuid(); f.dibuat = g_stamp(); f.dihapus = 'FALSE'; DB.insert('Dokumen', f); }
    return g_snapshot();
  },

  payDoc: function (d) {
    var doc = g_find('Dokumen', d.dokumen_id);
    var tgl = g_isDate(d.tanggal) ? d.tanggal : d.today;
    DB.insert('BayarDokumen', { id: DB.uuid(), dokumen_id: doc.id, kendaraan_id: doc.kendaraan_id || '', jenis: doc.jenis,
      tanggal: tgl, biaya: g_num(d.biaya), catatan: d.catatan || '', dibuat: g_stamp() });
    if (doc.jenis === 'pajak_tahunan') {
      DB.update('Dokumen', doc.id, { berlaku_sampai: g_addMonths(doc.berlaku_sampai, 12) });
    } else if (doc.jenis === 'stnk_5th') {
      DB.update('Dokumen', doc.id, { berlaku_sampai: g_addMonths(doc.berlaku_sampai, 60) });
      DB.rows('Dokumen').filter(function (x) { return g_alive(x) && x.jenis === 'pajak_tahunan' && x.kendaraan_id === doc.kendaraan_id; })
        .forEach(function (p) { DB.update('Dokumen', p.id, { berlaku_sampai: g_addMonths(p.berlaku_sampai, 12) }); });
    } else {
      var terbit = g_isDate(d.tgl_terbit) ? d.tgl_terbit : tgl;
      DB.update('Dokumen', doc.id, { tgl_terbit: terbit, berlaku_sampai: g_addMonths(terbit, 60) });
    }
    return g_snapshot();
  },

  deleteDoc: function (d) { DB.update('Dokumen', d.id, { dihapus: 'TRUE' }); return g_snapshot(); },

  saveSetting: function (d) {
    g_req(d.kunci, 'Kunci pengaturan kosong');
    DB.setSetting(d.kunci, d.nilai === undefined ? '' : d.nilai);
    return g_snapshot();
  }
};

function handleRequest(req) {
  var fn = ACTIONS[req.action];
  if (!fn) throw new Error('Aksi tidak dikenal: ' + req.action);
  var d = req.data || {};
  d.today = g_isDate(d.today) ? d.today : (g_isDate(req.today) ? req.today : new Date().toISOString().slice(0, 10));
  return fn(d);
}
