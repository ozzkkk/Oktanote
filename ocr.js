/* Oktanote v12.9.40 — Gerçek OCR (Tesseract.js, tamamen yerel/çevrimdışı)
 * - Motor ve Türkçe model aynı klasörden yüklenir, CDN yoktur.
 * - Görüntü cihazdan çıkmaz; işleme WebWorker içinde yapılır.
 * - Çıkarılan alanlar: yakıt türü, litre, birim fiyat, toplam tutar, tarih, saat.
 * - Sonuçlar kullanıcıya düzenlenebilir şekilde gösterilir, onaylanmadan kaydedilmez.
 * v11.0: seçilmeyen okumalar "Diğer okumalar" olarak gösterilir (tek dokunuşla seçim);
 *        miktar × fiyat satırındaki tutar, satır sonu gürültüsü varsa ve çarpımla
 *        %3 içinde uyuşuyorsa aday kabul edilir. Ölçülen doğruluk 62/72 (%86).
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------
  // Sayı / metin yardımcıları
  // ------------------------------------------------------------------
  const TR_UPPER = { 'ı': 'I', 'i': 'İ', 'ş': 'Ş', 'ğ': 'Ğ', 'ü': 'Ü', 'ö': 'Ö', 'ç': 'Ç' };
  function trUpper(s) {
    return String(s || '').replace(/[ıişğüöç]/g, c => TR_UPPER[c] || c).toUpperCase();
  }
  // OCR'ın rakam içinde sık karıştırdığı harfler
  function fixDigits(s) {
    return String(s || '')
      .replace(/[OoQD]/g, '0')
      .replace(/[lIı|]/g, '1')
      .replace(/[Ss]/g, '5')
      .replace(/[B]/g, '8')
      .replace(/[Zz]/g, '2')
      .replace(/[Gg]/g, '6')
      .replace(/[Vv]/g, '2');
  }

  /* Türkçe sayı biçimlerini çözer:
   *  "3.468,00" -> 3468   "42,50" -> 42.5   "81.60" -> 81.6
   *  "3.468" -> belirsiz: hem 3468 hem 3.468 aday olarak döner.
   */
  function parseTrNumberCandidates(raw) {
    if (raw == null) return [];
    const spaced = String(raw).trim();
    let s = spaced.replace(/\s/g, '').replace(/[₺]|TL|TRY/gi, '');
    // OCR binlik ayracı olarak ':' okuyabilir: 1:989.12 -> 1989.12 (saat 10:44 bozulmaz)
    s = s.replace(/(\d):(\d{3})(?=[.,\d]|$)/g, '$1$2');
    if (!s) return [];
    const hasDot = s.includes('.'), hasComma = s.includes(',');
    const out = [];
    const push = (v) => { if (Number.isFinite(v) && v > 0 && !out.some(x => Math.abs(x - v) < 1e-9)) out.push(v); };

    if (hasDot && hasComma) {
      // Son görülen ayraç ondalık kabul edilir
      const decIsComma = s.lastIndexOf(',') > s.lastIndexOf('.');
      const norm = decIsComma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
      push(parseFloat(norm));
    } else if (hasComma) {
      push(parseFloat(s.replace(',', '.')));
      // "1,234" binlik de olabilir
      if (/^\d{1,3},\d{3}$/.test(s)) push(parseFloat(s.replace(',', '')));
    } else if (hasDot) {
      push(parseFloat(s));
      if (/^\d{1,3}(\.\d{3})+$/.test(s)) push(parseFloat(s.replace(/\./g, '')));
    } else {
      push(parseFloat(s));
    }
    // OCR ondalık ayracı yerine boşluk bırakabilir: "8 560" -> 8.560, "500 . 00" -> 500.00
    const sp = spaced.replace(/[₺]|TL|TRY/gi, '').replace(/\s*\.\s*/g, '.').replace(/\s+/g, ' ');
    let m2;
    if ((m2 = sp.match(/^(\d{1,3}) (\d{3})$/))) { const v = parseFloat(m2[1] + '.' + m2[2]); if (Number.isFinite(v) && !out.some(x => Math.abs(x - v) < 1e-9)) out.push(v); }
    if ((m2 = sp.match(/^(\d{1,3}) (\d{2})$/))) { const v = parseFloat(m2[1] + '.' + m2[2]); if (Number.isFinite(v) && !out.some(x => Math.abs(x - v) < 1e-9)) out.push(v); }
    return out.filter(Number.isFinite);
  }

  function parseTrNumber(raw) {
    const c = parseTrNumberCandidates(raw);
    return c.length ? c[0] : null;
  }

  const NUM = '([0-9OoQDlIı|SsBZzGg][0-9OoQDlIı|SsBZzGg.,:\\s]{0,14})';
  /* Türk fişlerinde tutar çoğu zaman '*', 'x', '"' gibi bir önekle yazılır:
   *   TOPLAM        *410,00      TOPLAM   x650,29      TOPLAM  "4.309,74
   * Etiket ile sayı arasındaki bu işaretler atlanmalı, yoksa satır hiç eşleşmez. */
  const SEP = '\\s*[:=]?\\s*[*x×#\'"“”«».,\\-–—]{0,3}\\s*';

  function collectCandidates(lines, patterns, { min, max }) {
    const found = [];
    lines.forEach((line, idx) => {
      const U = trUpper(line);
      patterns.forEach((re, pri) => {
        const m = U.match(re);
        if (!m) return;
        const rawNum = m[m.length - 1];
        if (!/[0-9]/.test(String(rawNum))) return; // salt harf -> rakam sanma
        parseTrNumberCandidates(fixDigits(rawNum)).forEach(v => {
          if (v < min || v > max) return;
          found.push({ value: v, line: idx, priority: pri, raw: String(rawNum).trim(), text: line.trim() });
        });
      });
    });
    // düşük priority sayısı = daha güvenilir etiket
    found.sort((a, b) => a.priority - b.priority || a.line - b.line);
    return found;
  }

  /* Türkiye'deki akaryakıt fişlerinin neredeyse tamamı miktar ve birim fiyatı
   * TEK satırda yazar:  "84,15 LT X 51,22"  /  "10,000 LT x 41.00"
   * OCR 'LT'yi 'LI', 'L1', 'IT' diye okuyabilir; hepsini kabul ediyoruz. */
  const LT_UNIT = '(?:L[Iİ1T]T?|IT|LT|R)';
  // Miktar ve fiyat daima ondalıklı yazılır (23,920 / 41,80). OCR birimi
  // 'LT', 'LI', 'TAX', '1T' diye bozabilir; birimi esnek tut, ondalığı şart koş.
  const QTY_PRICE_RE = new RegExp(
    '([0-9]+[., ][0-9]{1,3})\\s*(?:[A-Z0-9]{0,3}\\s*)?[X×*#]\\s*([0-9]+[., ][0-9]{1,3})'
  );

  const LITER_PATTERNS = [
    new RegExp('(?:L[Iİ]TRE|LITRE|LTR|LT\\b)' + SEP + NUM),
    new RegExp('(?:M[Iİ]KTAR|MIKTAR|VOLUME|QTY)' + SEP + NUM),
    new RegExp(NUM + '\\s*(?:L[Iİ]TRE|LITRE|LTR|LT\\b)')
  ];
  const META_LINE = /L[Iİ]SANS|MERS[Iİ]S|VERG[Iİ]|T[Iİ]C\.?\s*S[Iİ]C|ADA\s*NO|F[Iİ][SŞ]\s*NO|POMPA|TERM[Iİ]NAL|[İI][SŞ]YER[Iİ]|EPDK|[SŞ][Iİ]RKET|TEL\s*:|MH\.|MAH\.|CAD\.|BLV\.|SOK\.|NO\s*:/;
  const PRICE_PATTERNS = [
    new RegExp('(?:B[Iİ]R[Iİ]M\\s*F[Iİ]YAT|BR\\.?\\s*F[Iİ]YAT|UNIT\\s*PRICE)' + SEP + NUM),
    new RegExp('(?:TL\\s*/\\s*LT|TL/L|F[Iİ]YAT\\s*/\\s*LT)' + SEP + NUM),
    new RegExp('(?:F[Iİ]YAT|PRICE)' + SEP + NUM)
  ];
  const TOTAL_PATTERNS = [
    new RegExp('(?:GENEL\\s*TOPLAM|TOPLAM\\s*TUTAR|ODENECEK|ÖDENECEK)' + SEP + NUM),
    new RegExp('(?:TOPLAM|TOTAL|TUTAR|AMOUNT)' + SEP + NUM),
    new RegExp('(?:KDV\\s*DAH[Iİ]L|DAHIL\\s*TOPLAM)' + SEP + NUM),
    new RegExp('(?:NAK[Iİ]T|KRED[Iİ]|K\\.?\\s*KARTI|B\\.?\\s*KARTI|KART)' + SEP + NUM),
    new RegExp(NUM + '\\s*(?:TL|₺|TRY)\\b')
  ];
  const TOTAL_SKIP_LINE = /KAR[SŞ]ILI[GĞ]I|KARSILIGI|MAL\s*VEYA|H[Iİ]ZMET[Iİ]\s*ALDIM|ALDI[GĞ]IM|PARAF\s*PARA|PUAN|KES[Iİ]M|HESAP/;
  /* KDV satırları toplam sanılmamalı: "TOPKDV *108,38" */
  const KDV_LINE = /\bKDV\b|TOPKDV|VERG[Iİ]/;

  /* OCR yıllarda 0↔9/6/8/O karışması sık görülür (2026 → 2926).
   * Aralık dışı bir yıl okunduysa tek haneli düzeltme dener.
   */
  function repairYear(token) {
    const cleaned = fixDigits(String(token || ''));
    if (!/^\d{4}$/.test(cleaned)) return null;
    const n = +cleaned;
    const nowYear = new Date().getFullYear();
    const inRange = (y) => y >= 2000 && y <= nowYear + 1;
    if (inRange(n)) return { year: n, repaired: false };
    // OCR yılın ilk hanesini de bozabiliyor: 2024 → 7024, 2025 → 1025
    const alts = {
      '9': ['0', '2'], '6': ['0', '2'], '8': ['0', '2'], '5': ['0', '2'],
      '3': ['0', '2'], '1': ['0', '2'], '7': ['2', '1', '0'], '4': ['2'],
      '0': ['9', '6', '8', '2']
    };
    for (let i = 0; i < 4; i++) {   // ilk hane de bozulabilir: 7024 → 2024
      for (const rep of (alts[cleaned[i]] || [])) {
        const cand = +(cleaned.slice(0, i) + rep + cleaned.slice(i + 1));
        if (inRange(cand)) return { year: cand, repaired: true };
      }
    }
    return null;
  }

  function extractDate(text) {
    const out = [];
    const push = (yTok, m, d, raw, pri) => {
      const yr = repairYear(yTok);
      if (!yr) return;
      const dirty = (String(yTok) + String(m) + String(d)).replace(/[0-9]/g, '').length;
      m = +fixDigits(m); d = +fixDigits(d);
      // OCR gün/ay ilk hanesini bozabilir: 66 -> 06, 0V -> 02. Tek hane onarımı dene.
      const repairDay = (v) => {
        if (v >= 1 && v <= 31) return v;
        const t = String(v).padStart(2, '0');
        const alts = { '6': ['0','1','2'], '8': ['0','1','2'], '9': ['0','1','2'], '5': ['0','1','2'], '3': ['0','1','2'], '7': ['0','1'], '4': ['0','1'] };
        for (let i = 0; i < t.length; i++) for (const r of (alts[t[i]] || [])) {
          const c = +(t.slice(0, i) + r + t.slice(i + 1));
          if (c >= 1 && c <= 31) return c;
        }
        return v;
      };
      d = repairDay(d);
      // Ay alanı sayısal olarak 13–99 aralığındaysa başka bir rakama
      // dönüştürme: ör. TOPLAM 1.330,00 içinden türeyen "01.3309"
      // yanlışlıkla 01.03.2009 tarihine çevrilmemeli.
      if (m < 1 || m > 12 || d < 1 || d > 31) return;
      // Ay/gün onarımı sonrasında takvimde gerçekten var olan tarihi doğrula.
      const check = new Date(Date.UTC(yr.year, m - 1, d));
      if (check.getUTCFullYear() !== yr.year || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return;
      const key = `${yr.year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const existing = out.find(o => o.key === key);
      if (existing) { existing.priority = Math.min(existing.priority, pri); existing.dirty = Math.min(existing.dirty, dirty); return; }
      out.push({ key, raw, priority: pri, repaired: yr.repaired, dirty });
    };
    const Y = '([0-9OoQDlIı|SsBZzGgVv]{4})';
    const D = '([0-9OoQDlIı|SsBZzGgVv]{1,2})';
    const SP = '[./\\-\u2019\u2018\u0027:|\\s]+';
    const lines = String(text || '').split(/\r?\n/);
    lines.forEach((line) => {
      const U = trUpper(line);
      if (META_LINE.test(U)) return; // MERSİS/LİSANS/TİC/SİC/ADA NO satırları tarih değildir
      const labeled = /TAR[Iİ]H|DATE/.test(U);
      // İkincil tarihler (hesap kesim / son ödeme) ana tarihin önüne geçmesin
      const secondary = /KES[Iİ]M|HESAP|VADE|SON\s*[ÖO]DEME/.test(U);
      const pri = secondary ? 3 : (labeled ? 0 : 1);
      let m;
      const re1 = new RegExp(D + SP + D + SP + Y, 'g');
      while ((m = re1.exec(U))) push(m[3], m[2], m[1], m[0], pri);
      const re2 = new RegExp(Y + SP + D + SP + D, 'g');
      while ((m = re2.exec(U))) push(m[1], m[2], m[3], m[0], pri);
      // Ayraç eksik/kaymış: 13'112024, 13/112024, 13.1124  -> GG AA YYYYY
      const re3 = new RegExp(D + SP + '([0-9]{4,6})\\b', 'g');
      while ((m = re3.exec(U))) {
        const tail = m[2];
        // Dört haneli kuyruk (örn. "V:0100") fiş numarası/kod olabilir.
        // Ayraçsız GGAAyyyy biçimi yalnızca açıkça tarih etiketli satırda kabul edilir.
        if (tail.length === 6) push(tail.slice(2), tail.slice(0, 2), m[1], m[0], pri);
        else if (tail.length === 4 && labeled) push('20' + tail.slice(2), tail.slice(0, 2), m[1], m[0], pri + 1);
      }
    });
    // etiketli > etiketsiz, onarılmamış > onarılmış
    out.sort((a, b) => a.priority - b.priority || (a.repaired ? 1 : 0) - (b.repaired ? 1 : 0) || (a.dirty || 0) - (b.dirty || 0));
    return out[0] || null;
  }

  // ------------------------------------------------------------------
  // v9: Yakıt türü ve saat
  // ------------------------------------------------------------------
  const REFUEL_FUEL_TYPES = ['Kurşunsuz 95', 'Kurşunsuz 97/98', 'Motorin (Dizel)', 'LPG'];
  const FUEL_TYPE_PATTERNS = [
    { value: 'LPG', re: /\bLPG\b|OTOGAZ|AUTOGAS|PROPAN|PROPANE/ },
    { value: 'Motorin (Dizel)', re: /MOTOR[Iİ]N|MOTORIN|D[Iİ]ZEL|DIZEL|DIESEL|EURODI|EUROD[Iİ]|EXCELLIUM|OPT[Iİ]MUM|V-?MAX|ULTRA\s*FORCE\s*MOT(?:O|OR[Iİ]N)/ },
    { value: 'Kurşunsuz 97/98', re: /(?:KURSUNSUZ|KURŞUNSUZ|BENZ[Iİ]N|GASOLINE|UNLEADED|S[UÜ]PER|OKTAN|RON)\s*(?:97|98)|97\s*\/\s*98|S[UÜ]PER\s*PLUS/ },
    { value: 'Kurşunsuz 95', re: /ULTRA\s*FORCE\s*95|(?:KURSUNSUZ|KURŞUNSUZ|BENZ[Iİ]N|GASOLINE|UNLEADED|SUPER|OKTAN|RON)\s*95|95\s*OKT(?:AN)?|RON\s*95|EURO\s*SUPER|K\s*[B6]NZ|KBENZ|6NZ|BNZ\s*95|\bBENZ[Iİ]N\b|\bKURSUNSUZ\b|\bKURŞUNSUZ\b/ },
  ];
  function extractFuelType(lines) {
    let best = null;
    (lines || []).forEach((line, idx) => {
      const U = trUpper(line);
      if (KDV_LINE.test(U) || /\bTOPLAM\b|\bNAK[Iİ]T\b|KART/.test(U) || META_LINE.test(U)) return;
      let priority = 2;
      if (/(?:YAKIT|FUEL|ÜRÜN|URUN|PRODUCT)\s*(?:T[Iİ]P[Iİ]|TÜRÜ|TURU|CINSI|ADI|TYPE|NAME)?\s*[:=]?/.test(U)) priority = 0;
      else if (/%\s*\d{1,2}/.test(U) && /[0-9][0-9.,]*[.,][0-9]{2}/.test(U)) priority = 0;
      else if (/[0-9][0-9.,]*\s*(?:TL|₺)|[*x×%]\s*[0-9]|[0-9][0-9.,]*\s*LT\s*[X×*]/.test(U)) priority = 1;
      for (const p of FUEL_TYPE_PATTERNS) {
        if (!p.re.test(U)) continue;
        const cand = { value: p.value, source: line.trim(), priority, line: idx, verified: priority === 0 };
        if (!best || priority < best.priority) best = cand;
        break;
      }
    });
    return best;
  }

  const TIME_TOKEN = /(^|[^\d])([01]?\d|2[0-3])\s*[:;]\s*([0-5]\d)(?!\d)/g;
  function normalizeTime(h, m) {
    h = +h; m = +m;
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }
  function extractTime(text) {
    const lines = String(text || '').split(/\r?\n/);
    const out = [];
    lines.forEach((line, idx) => {
      const U = trUpper(line);
      const labeled = /SAAT|TIME|ZAMAN/.test(U);
      if (!labeled && (KDV_LINE.test(U) || /\bTOPLAM\b|\bNAK[Iİ]T\b|KART|\bLT\s*[X×*]|\bZ\s*NO\b|\bEKÜ\b|POMPA|TERM[Iİ]NAL|[İI]SYER[Iİ]|F[Iİ][SŞ]\s*NO|ONAY|KODU/.test(U))) return;
      const dateMatch = U.match(/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/);
      const hasDate = !!dateMatch;
      const dateStart = dateMatch ? dateMatch.index : -1;
      const dateEnd = dateMatch ? dateStart + dateMatch[0].length : -1;
      const pri = labeled ? 0 : hasDate ? 1 : 2;
      let m; TIME_TOKEN.lastIndex = 0;
      while ((m = TIME_TOKEN.exec(U)) !== null) {
        const val = normalizeTime(m[2], m[3]);
        if (!val) continue;
        out.push({ value: val, source: line.trim(), raw: m[0].trim(), priority: pri, line: idx, verified: labeled });
      }
      // Bazı fişlerde saat ayraçsız basılır (15:10 yerine 1510).
      // Bu biçimi yalnızca aynı satırda tarih biçimli ifade varsa kabul et;
      // fiş/terminal/seri numaralarını saat sanma.
      if (hasDate) {
        const compact = /(^|[^0-9])([01][0-9]|2[0-3])([0-5][0-9])(?=$|[^0-9])/g;
        while ((m = compact.exec(U)) !== null) {
          // YYYY içindeki son dört rakam (örn. 2024) saat gibi görünse de
          // tarih aralığının içindeyse aday olarak değerlendirme.
          if (m.index >= dateStart && m.index < dateEnd) continue;
          const val = normalizeTime(m[2], m[3]);
          if (val) out.push({ value: val, source: line.trim(), raw: m[0].trim(), priority: pri, line: idx, verified: false });
        }
      }
    });
    out.sort((a, b) => a.priority - b.priority || a.line - b.line);
    return out[0] || null;
  }

  function parseTsvRows(tsv) {
    return String(tsv || '').split(/\r?\n/)
      .map(l => l.split('\t'))
      .filter(c => c.length >= 12 && c[11] && c[11].trim())
      .map(c => ({ level: +c[0], block: +c[2], par: +c[3], line: +c[4], left: +c[6], top: +c[7], width: +c[8], height: +c[9], conf: +c[10], text: c[11].trim() }));
  }

  /* Saat küçük yazıldığında OCR "01:09" yerine "0:09" okuyabilir.
   * TSV'den saat/tarih kutusunu bulup yalnız o bölgeyi PSM 7 + rakam whitelist
   * ile yeniden okur. Böylece tam fiş yeniden işlenmez, küçük bir kırpma yeterli. */
  async function verifyTimeWithCrop(worker, imageBlob, parsed) {
    try {
      const rows = parsed && parsed._tsvRows || [];
      if (!rows.length || !worker || !imageBlob) return parsed;
      const dateRow = rows.find(r => r.level === 5 && extractDate(r.text));
      const timeRow = rows.find(r => r.level === 5 && /^\d{1,2}[:;.]\d{2}$/.test(r.text) && dateRow && Math.abs(r.top - dateRow.top) < 200 && r.left > dateRow.left);
      let rect = null;
      if (timeRow) {
        rect = { x: timeRow.left - 25, y: timeRow.top - 25, w: timeRow.width + 50, h: timeRow.height + 50 };
      } else if (dateRow) {
        const lineRow = rows.find(r => r.level === 4 && r.block === dateRow.block && r.par === dateRow.par && r.line === dateRow.line);
        if (lineRow) {
          const x = Math.round(lineRow.left + lineRow.width * 0.62);
          rect = { x, y: lineRow.top - 15, w: lineRow.left + lineRow.width - x - 5, h: lineRow.height + 30 };
        }
      }
      if (!rect || rect.w < 10 || rect.h < 10) return parsed;
      const bitmap = await loadBitmap(imageBlob);
      rect.x = Math.max(0, Math.min(Math.round(rect.x), bitmap.width - 1));
      rect.y = Math.max(0, Math.min(Math.round(rect.y), bitmap.height - 1));
      rect.w = Math.max(1, Math.min(Math.round(rect.w), bitmap.width - rect.x));
      rect.h = Math.max(1, Math.min(Math.round(rect.h), bitmap.height - rect.y));
      const c = document.createElement('canvas');
      c.width = rect.w * 3; c.height = rect.h * 3;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, c.width, c.height);
      if (bitmap.close) bitmap.close();
      const blob = await new Promise(res => c.toBlob(res, 'image/png'));
      if (!blob) return parsed;
      await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789:' });
      let rr;
      try { rr = await worker.recognize(blob); }
      finally { await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' }); }
      const t = extractTime(rr && rr.data && rr.data.text || '');
      if (!t) return parsed;
      const old = parsed.fields.time;
      const oldConf = timeRow ? timeRow.conf : 0;
      const newConf = Number(rr && rr.data && rr.data.confidence) || 0;
      const oldSingle = old && /^\d:\d{2}$/.test(String(old.raw || old.value));
      if (!old || oldSingle || newConf >= oldConf + 5 || (t.value !== old.value && newConf > oldConf)) {
        parsed.fields.time = { value: t.value, source: `Saat bölgesi yeniden okundu: ${t.value}`, sourceType: 'time-crop', verified: newConf >= 80, raw: t.raw, confidence: Math.round(newConf) };
        parsed.foundCount = ['liters', 'price', 'total', 'date', 'fuelType', 'time'].filter(k => parsed.fields[k]).length;
      }
    } catch (e) { if (e && e.name === 'OcrCancelled') throw e; console.warn('Saat doğrulama başarısız:', e); }
    return parsed;
  }

  // ------------------------------------------------------------------
  // v10.4: Hedefli kırpma ile sayısal alan doğrulama
  // Tam fiş okumasında bozulan TOPLAM / litre×fiyat / tarih satırlarını
  // TSV'den bulup yalnız o bölgeyi PSM 7 + rakam ağırlıklı whitelist ile
  // yeniden okur. Küçük kırpma = daha yüksek doğruluk, düşük maliyet.
  // ------------------------------------------------------------------
  async function cropRecognize(worker, imageBlob, rect, whitelist) {
    const bitmap = await loadBitmap(imageBlob);
    rect.x = Math.max(0, Math.min(Math.round(rect.x), bitmap.width - 1));
    rect.y = Math.max(0, Math.min(Math.round(rect.y), bitmap.height - 1));
    rect.w = Math.max(1, Math.min(Math.round(rect.w), bitmap.width - rect.x));
    rect.h = Math.max(1, Math.min(Math.round(rect.h), bitmap.height - rect.y));
    if (rect.w < 12 || rect.h < 10) { if (bitmap.close) bitmap.close(); return null; }
    const scale = rect.h < 60 ? 4 : 3;
    const c = document.createElement('canvas');
    c.width = rect.w * scale; c.height = rect.h * scale;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, c.width, c.height);
    if (bitmap.close) bitmap.close();
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    if (!blob) return null;
    await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: whitelist });
    let rr;
    try { rr = await worker.recognize(blob); }
    finally { await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' }); }
    return { text: (rr && rr.data && rr.data.text || '').trim(), conf: Number(rr && rr.data && rr.data.confidence) || 0 };
  }
  // TSV'de satır (level 4) metni boş gelir; kelimeleri (level 5) birleştirip
  // satır kutusu ve metni üretiyoruz.
  function groupLines(rows) {
    const map = new Map();
    for (const r of rows) {
      if (r.level !== 5) continue;
      const k = r.block + ':' + r.par + ':' + r.line;
      let g = map.get(k);
      if (!g) { g = { block: r.block, par: r.par, line: r.line, left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height, words: [] }; map.set(k, g); }
      g.left = Math.min(g.left, r.left); g.top = Math.min(g.top, r.top);
      g.right = Math.max(g.right, r.left + r.width); g.bottom = Math.max(g.bottom, r.top + r.height);
      g.words.push(r);
    }
    return [...map.values()].map(g => {
      g.words.sort((a, b) => a.left - b.left);
      g.text = g.words.map(w => w.text).join(' ');
      g.width = g.right - g.left; g.height = g.bottom - g.top;
      return g;
    }).sort((a, b) => a.top - b.top || a.left - b.left);
  }
  function lineRect(rows, word) {
    const g = groupLines(rows).find(g => g.block === word.block && g.par === word.par && g.line === word.line);
    if (!g) return null;
    return { x: g.left, y: g.top, w: g.width, h: g.height, line: g };
  }
  // Birleştirme sonrası çapraz tutarlılık: litre×fiyat≈toplam değilse ve
  // fark yuvarlamadan büyükse, 3 ondalıklı (OCR artefaktı) alanı düzelt.
  // İki sayı arasındaki OCR hane hatası maliyeti (kaç rakam farklı)
  function digitCost(a, b) {
    const sa = Number(a).toFixed(2).replace('.', ''), sb = Number(b).toFixed(2).replace('.', '');
    if (sa.length !== sb.length) return Math.abs(sa.length - sb.length) + 2;
    let d = 0; for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) d++;
    return d;
  }
  /* litre × fiyat ≈ toplam tutmuyorsa hangi alanı düzelteceğimize karar verir.
   * OCR'dan en az rakam değiştirerek tutarlılığa ulaşan düzeltmeyi seçer;
   * böylece temiz okunmuş birim fiyat (41,80) bozulmaz, hatalı litre (23,97→23,92) düzelir. */
  function pickReconcile(L, P, T) {
    const err = Math.abs(L * P - T);
    if (!(L > 0 && P > 0 && T > 0) || err / Math.max(T, 1) <= 0.001) return null;
    const dL = +(T / P).toFixed(2), dP = +(T / L).toFixed(2);
    const eL = Math.abs(dL * P - T), eP = Math.abs(L * dP - T);
    const okL = dL > 0 && eL + 0.005 < err && Math.abs(dL - L) / L < 0.02;
    const okP = dP > 0 && eP + 0.005 < err && Math.abs(dP - P) / P < 0.02;
    if (!okL && !okP) return null;
    if (okL && !okP) return { field: 'L', value: dL };
    if (okP && !okL) return { field: 'P', value: dP };
    const cL = digitCost(L, dL), cP = digitCost(P, dP);
    if (cL !== cP) return cL < cP ? { field: 'L', value: dL } : { field: 'P', value: dP };
    return eL <= eP ? { field: 'L', value: dL } : { field: 'P', value: dP };
  }

  function reconcileNumeric(fields) {
    // Çapraz hesap yalnızca tutarlılığı denetler; fişte basılı litre/fiyatı
    // veya toplamı sessizce değiştirmez. Yanlış okunan toplam, doğru birim
    // fiyatı (ya da litreyi) matematiksel olarak "düzeltmemelidir".
    return fields;
  }


  function fieldConfidence(field, votes, passCount) {
    if (!field) return 0;
    if (Number.isFinite(field.confidence)) {
      // Farklı ön işleme geçişlerinde aynı basılı rakamın tekrar okunması,
      // tek bir Tesseract confidence değerinden daha güçlü kanıttır.
      // Geçişler ilişkili olduğundan katkıyı sınırlı tut.
      const consensusBonus = Number.isFinite(votes) ? Math.min(16, Math.max(0, Math.floor(votes - 1)) * 4) : 0;
      return Math.max(0, Math.min(100, Math.round(field.confidence + consensusBonus)));
    }
    let score = field.computed ? 55 : field.verified ? 90 : 68;
    if (field.repaired) score = Math.min(score, 62);
    if (field.corrected) score = Math.max(score, 76);
    if (Number.isFinite(votes) && passCount > 0) score = score * 0.65 + Math.max(0, Math.min(1, votes / passCount)) * 35;
    return Math.max(0, Math.min(100, Math.round(score)));
  }
  function attachFieldConfidence(fields, passCount) {
    // Yüzde yalnızca hedefli görüntü kırpmasından alınan gerçek Tesseract
    // ölçümü veya QR doğrulaması varsa gösterilir. Oy/aritmetik tahmini
    // fieldConfidence() içinde karar desteği olarak kalır, UI yüzdesi olmaz.
    Object.keys(fields || {}).forEach(key => {
      const f = fields[key];
      if (!f) return;
      if (f.sourceType === 'qr-code') f.confidence = 100;
      else if (Number.isFinite(f.confidence)) f.confidence = fieldConfidence(f, f.votes, passCount || 1);
      else delete f.confidence;
    });
    return fields;
  }
  function shouldReplaceWithCrop(oldField, newConfidence) {
    if (!oldField) return true;
    const oldConfidence = fieldConfidence(oldField, oldField.votes, 1);
    return newConfidence >= Math.max(55, oldConfidence + 5);
  }

  // Sayısal alanlarda ilk tam-fiș geçişinin "verified" işareti matematiksel
  // kombinasyon seçiminden gelebilir; bu, rakamların görüntüden kesin okunduğu
  // anlamına gelmez. Bu yüzden yüksek güvenli hedefli kırpma, yalnız bu türetilmiş
  // doğrulamayı aşabilir. Karekoddan gelen değerler asla OCR kırpmasıyla ezilmez.
  function shouldReplaceNumericWithCrop(oldField, newConfidence) {
    if (!oldField) return true;
    if (oldField.sourceType === 'qr-code') return false;
    if (oldField.computed) return true;
    if (Number.isFinite(oldField.confidence)) {
      return newConfidence >= Math.max(75, oldField.confidence + 3);
    }
    return newConfidence >= 75;
  }

  function shouldAcceptPriceCrop(value, confidence, oldField) {
    return Number.isFinite(value) && value >= 1 && value <= 500 &&
      Number.isFinite(confidence) && confidence >= 75 &&
      shouldReplaceNumericWithCrop(oldField, confidence);
  }

  // Hedefli kırpmadan yalnızca tek, açık bir sayı çıkar. Farklı sayıları
  // (ör. fiş no veya miktar) aynı kırpmadan yanlışlıkla seçmemek için
  // adayın alanın makul aralığında ve 2-3 ondalıklı olmasını şart koş.
  function parseNumericCropValue(text, min, max) {
    const tokens = String(text || '').match(/[0-9][0-9.,]*/g) || [];
    const candidates = [];
    for (const token of tokens) {
      if (!/[.,][0-9]{2,3}$/.test(token)) continue;
      for (const value of parseTrNumberCandidates(token)) {
        if (value >= min && value <= max && !candidates.some(v => Math.abs(v - value) < 0.0005)) candidates.push(value);
      }
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  // TSV kelime kutusunu komşu karakterleri de koruyacak biçimde genişlet.
  // Termal fişlerde rakamın kenarındaki silik noktalar/kuyruklar kesilmesin.
  function expandWordRect(word, padX, padY) {
    const px = Number.isFinite(padX) ? padX : 12;
    const py = Number.isFinite(padY) ? padY : 10;
    return { x: word.left - px, y: word.top - py, w: word.width + px * 2, h: word.height + py * 2 };
  }

  // Fiyatın TSV kelime kutusunu bul; satır genişliğine göre tahmin etme.
  function findQtyPriceWord(lines) {
    const candidates = [];
    (lines || []).forEach(line => {
      const words = (line.words || []).slice().sort((a, b) => a.left - b.left);
      words.forEach(word => {
        const raw = String(word.text || '').trim();
        if (!/[.,][0-9]{2,3}/.test(raw)) return;
        const values = parseTrNumberCandidates(fixDigits(raw));
        const value = values.find(n => n >= 1 && n <= 500);
        if (value === undefined) return;
        candidates.push({ word, value });
      });
    });
    // Operatörlü satırlarda önce operatörden sonraki en yakın sayı.
    for (const line of (lines || [])) {
      const words = (line.words || []).slice().sort((a, b) => a.left - b.left);
      const operator = words.findIndex(w => /^(?:X|×|\\*)$/i.test(String(w.text || '').trim()));
      if (operator < 0) continue;
      const next = words.slice(operator + 1).map(word => candidates.find(c => c.word === word))
        .find(Boolean);
      if (next) return next;
    }
    candidates.sort((a, b) => (b.word.left + b.word.width) - (a.word.left + a.word.width));
    return candidates.length ? candidates[0] : null;
  }

  function findTotalAmountWord(line) {
    if (!line || !Array.isArray(line.words)) return null;
    const labelIndex = line.words.findIndex(w => /^(?:TOPLAM|TUTAR|TOTAL|AMOUNT|GENEL)$/i.test(trUpper(w.text)));
    const candidates = line.words.slice(labelIndex >= 0 ? labelIndex + 1 : 0)
      .map(word => {
        const raw = String(word.text || '').trim().replace(/^[*₺]+/, '');
        if (!/[.,][0-9]{2,3}$/.test(raw)) return null;
        const value = parseNumericCropValue(fixDigits(raw), 5, 500000);
        return value == null ? null : { word, value };
      }).filter(Boolean);
    candidates.sort((a, b) => (b.word.left + b.word.width) - (a.word.left + a.word.width));
    return candidates[0] || null;
  }

  function countPrintedTotalEvidence(lines, totalValue) {
    if (!Array.isArray(lines) || !Number.isFinite(Number(totalValue))) return [];
    const target = Math.round(Number(totalValue) * 100);
    const roles = [
      ['product', line => FUEL_WORDS.test(trUpper(line)) && !KDV_LINE.test(trUpper(line))],
      ['total', line => /\b(?:TOPLAM|GENEL\s*TOPLAM|TUTAR)\b/i.test(trUpper(line))],
      ['payment', line => /(?:NAK[Iİ]T|K[Iİ]T|KART[Iİ]?|KRED[Iİ])/.test(trUpper(line))]
    ];
    const found = [];
    for (const [role, matches] of roles) {
      const line = lines.find(value => matches(value) && (() => {
        const text = trUpper(value);
        const tokens = text.match(/[0-9][0-9.,]*[.,][0-9]{2}/g) || [];
        return tokens.some(token => parseTrNumberCandidates(fixDigits(token)).some(n => Math.round(n * 100) === target));
      })());
      if (line) found.push(role);
    }
    return found;
  }

  function applyPrintedTotalEvidence(result) {
    const field = result && result.fields && result.fields.total;
    if (!field || field.sourceType === 'qr-code' || field.computed) return result;
    const lines = result.lines || [];
    const evidence = countPrintedTotalEvidence(lines, field.value);
    field.evidenceSources = evidence;
    if (evidence.length) {
      // Tekrarlanan basılı tutar satırları kaynak desteğidir; Tesseract'ın
      // görüntü güven ölçümü değildir. Güven yüzdesine dönüştürme.
      field.verified = evidence.length >= 2 && evidence.includes('total');
      field.source = (field.source ? field.source + ' · ' : '') +
        (evidence.length + ' ayrı fiş satırında aynı tutar doğrulandı');
    }
    return result;
  }

  function recount(parsed) {
    parsed.foundCount = ['liters', 'price', 'total', 'date', 'fuelType', 'time'].filter(k => parsed.fields[k]).length;
  }

  // Matematiksel tutarlılık tek başına OCR görüntü güveni değildir.
  // Fiyat/toplam zayıfsa en az bir bağımsız ön işleme geçişi daha yap.
  function needsNumericConfidencePass(parsed, threshold) {
    const limit = Number.isFinite(threshold) ? threshold : 75;
    const fields = parsed && parsed.fields || {};
    return ['price', 'total'].some(key => {
      const field = fields[key];
      if (!field) return false;
      // Gerçek kırpma ölçümü varsa onu, yoksa geçiş/oy temelli tahmini
      // yalnız yeniden okuma kararı için kullan. UI'da ölçülmüş güven gibi sunma.
      const score = Number.isFinite(Number(field.confidence))
        ? Number(field.confidence) : fieldConfidence(field, field.votes, parsed && parsed.passes || 1);
      return Number.isFinite(score) && score < limit;
    });
  }

  async function verifyNumericCrops(worker, imageBlob, parsed) {
    try {
      const rows = parsed && parsed._tsvRows || [];
      if (!rows.length || !worker || !imageBlob) return parsed;
      const lines = groupLines(rows);
      const words = rows.filter(r => r.level === 5);
      const NUMWL = '0123456789.,';

      // --- TOPLAM / TUTAR ---
      const CROP_SKIP = /KODU|MERS[Iİ]S|L[Iİ]SANS|T[Iİ]C|S[Iİ]C|ADA\s*NO|[ÜU]YE|POS\s*NO|[İI][SŞ]LEM|SATI[SŞ]|F[Iİ][SŞ]\s*NO|POMPA|TERM[Iİ]NAL/;
      const totalLineIndex = lines.findIndex(g => /\\b(TOPLAM|TUTAR|GENEL\\s*TOPLAM|TOTAL|AMOUNT)\\b/i.test(trUpper(g.text)) && !CROP_SKIP.test(trUpper(g.text)));
      const totalLine = totalLineIndex >= 0 ? lines[totalLineIndex] : null;
      if (totalLine) {
        // Önce etiket satırındaki tutar kelimesinin kendi TSV kutusunu bul.
        // Tutar alt satırdaysa yalnız yakınındaki ilk sayısal satıra bak.
        let totalWord = findTotalAmountWord(totalLine);
        let amountLine = totalLine;
        if (!totalWord) {
          const next = lines.slice(totalLineIndex + 1)
            .filter(g => g.top > totalLine.top && g.top < totalLine.top + totalLine.height * 3.5)
            .sort((a, b) => a.top - b.top)[0];
          if (next) {
            totalWord = findTotalAmountWord(next);
            if (totalWord) amountLine = next;
          }
        }
        let rect;
        if (totalWord) {
          rect = expandWordRect(totalWord.word, 14, 12);
        } else {
          // Fallback: yalnız sağdaki tutar sütununu kırp; etiket ve diğer
          // satır metinlerini OCR alanına mümkün olduğunca dahil etme.
          rect = { x: amountLine.left + amountLine.width * 0.52, y: amountLine.top - 8,
            w: amountLine.width * 0.48 + 8, h: amountLine.height + 16 };
        }
        const rr = await cropRecognize(worker, imageBlob, rect, NUMWL);
        const val = rr ? parseNumericCropValue(fixDigits(rr.text), 5, 500000) : null;
        const old = parsed.fields.total;
        const cropConfidence = Math.round(rr && rr.conf || 0);
        const pairTotal = parsed.fields.liters && parsed.fields.price ? parsed.fields.liters.value * parsed.fields.price.value : null;
        const oldMatchesPair = old && !old.computed && pairTotal != null &&
          amountsMatchToCent(parsed.fields.liters.value, parsed.fields.price.value, old.value);
        const cropMatchesPair = val != null && pairTotal != null &&
          amountsMatchToCent(parsed.fields.liters.value, parsed.fields.price.value, val);
        // Metin OCR'ı matematikle kuruş hassasiyetinde uyuşuyorsa, uyuşmayan
        // tek bir kırpma okuması daha yüksek güven puanıyla onu ezemez.
        const cropConflictsWithTrustedText = oldMatchesPair && !cropMatchesPair;
        if (val != null && !cropConflictsWithTrustedText && shouldReplaceNumericWithCrop(old, cropConfidence)) {
          parsed.fields.total = { value: +val.toFixed(2), source: `Fişte basılı tutar yeniden okundu: ${String(val).replace('.', ',')}`, sourceType: 'total-crop', verified: cropConfidence >= 80, confidence: cropConfidence, crop: true, printed: true, ...(pairTotal != null && Math.abs(pairTotal - val) / Math.max(val, 1) > 0.005 ? { discrepancy: +Math.abs(pairTotal - val).toFixed(2), calculatedValue: +pairTotal.toFixed(2) } : {}), ...(old && old.value !== +val.toFixed(2) ? { corrected: true, ocrValue: old.value } : {}) };
          recount(parsed);
        }
      }

      // --- litre × fiyat satırı ---
      const qtyLine = lines.find(g => /[0-9][.,][0-9]{1,3}\s*[A-Z]{0,3}\s*[X×*]/i.test(g.text) || (/[X×*]/.test(g.text) && /\bLT|\bLI\b|L[Iİ]TRE|LTX|[0-9][.,][0-9]{2,3}/i.test(g.text)));
      if (qtyLine) {
        // Fiyatı miktar ve çarpma işaretinden ayrı bir görüntü bölgesinde oku.
        // Tam satır OCR'ından bağımsız bu ikinci okuma, yalnız tek bir fiyat
        // adayı üretirse ve mevcut güçlü kanıtla çelişmezse kullanılabilir.
        const priceWord = findQtyPriceWord([qtyLine]);
        const priceRect = priceWord ? expandWordRect(priceWord.word, 14, 12) : {
          x: qtyLine.left + qtyLine.width * 0.58,
          y: qtyLine.top - 8,
          w: Math.max(12, qtyLine.width * 0.42 + 8),
          h: qtyLine.height + 16
        };
        const priceCrop = await cropRecognize(worker, imageBlob, priceRect, NUMWL);
        if (priceCrop) {
          const priceValue = parseNumericCropValue(priceCrop.text, 1, 500);
          const priceConfidence = Math.round(priceCrop.conf || 0);
          // Fişteki basılı toplam, pompa yuvarlaması nedeniyle litre × fiyat
          // hesabından birkaç kuruş farklı olabilir. Aritmetik uyuşmazlık,
          // görüntüden açıkça okunan birim fiyat kırpmasını veto etmemeli;
          // fark ayrı numericConsistency uyarısı olarak gösterilir.
          if (shouldAcceptPriceCrop(priceValue, priceConfidence, parsed.fields.price)) {
            const oldPrice = parsed.fields.price;
            parsed.fields.price = {
              value: +priceValue.toFixed(3),
              source: `Birim fiyat rakamları ayrı bölgeden yeniden okundu: ${priceCrop.text}`,
              sourceType: 'price-crop',
              verified: priceConfidence >= 80,
              confidence: priceConfidence,
              crop: true,
              independentCrop: true,
              ...(oldPrice && oldPrice.value !== +priceValue.toFixed(3) ? { corrected: true, ocrValue: oldPrice.value } : {})
            };
          }
        }

        const rr = await cropRecognize(worker, imageBlob, { x: qtyLine.left - 6, y: qtyLine.top - 8, w: qtyLine.width + 12, h: qtyLine.height + 16 }, NUMWL + 'Xx*LlIi');
        if (rr) {
          const qp = extractQtyPrice([rr.text]);
          const cropConfidence = Math.round(rr.conf || 0);
          if (qp.liters && shouldReplaceNumericWithCrop(parsed.fields.liters, cropConfidence)) {
            const old = parsed.fields.liters;
            parsed.fields.liters = { value: +qp.liters.value.toFixed(3), source: `Litre bölgesi yeniden okundu: ${rr.text}`, verified: cropConfidence >= 80, confidence: cropConfidence, crop: true, ...(old && old.value !== +qp.liters.value.toFixed(3) ? { corrected: true, ocrValue: old.value } : {}) };
          }
          if (qp.price && shouldReplaceNumericWithCrop(parsed.fields.price, cropConfidence)) {
            const old = parsed.fields.price;
            parsed.fields.price = { value: +qp.price.value.toFixed(3), source: `Fiyat bölgesi yeniden okundu: ${rr.text}`, verified: cropConfidence >= 80, confidence: cropConfidence, crop: true, ...(old && old.value !== +qp.price.value.toFixed(3) ? { corrected: true, ocrValue: old.value } : {}) };
          }
          recount(parsed);
        }
      }

      // --- tarih ---
      const dateLine = lines.find(g => extractDate(g.text)) || lines.find(g => /TAR[Iİ]H|DATE/i.test(g.text));
      if (dateLine) {
        const rr = await cropRecognize(worker, imageBlob, { x: dateLine.left - 6, y: dateLine.top - 8, w: Math.min(dateLine.width * 0.62, 460) + 12, h: dateLine.height + 16 }, NUMWL + '/-:');
        if (rr) {
          const d = extractDate(rr.text);
          const old = parsed.fields.date;
          if (d && (!old || (old.repaired && !d.repaired))) {
            parsed.fields.date = { value: d.key, source: d.repaired ? `OCR "${d.raw}" okudu; yıl onarıldı` : `Tarih bölgesi yeniden okundu: ${d.raw}`, verified: !d.repaired && rr.conf >= 75, repaired: !!d.repaired, confidence: Math.round(rr.conf) };
            recount(parsed);
          }
        }
      }
    } catch (e) { if (e && e.name === 'OcrCancelled') throw e; console.warn('Sayısal alan doğrulama başarısız:', e); }
    return parsed;
  }

  /* Aynı tutar fişte birkaç kez yazılır (ürün satırı, TOPLAM, K.KARTI, TUTAR).
   * OCR birini bozsa bile (1.000,04) doğru değer (1.000,00) çoğunlukla kazanır. */
  function voteTotals(totals) {
    if (!totals.length) return totals;
    const groups = [];
    for (const t of totals) {
      const g = groups.find(g => Math.round(g.value * 100) === Math.round(t.value * 100));
      if (g) { g.items.push(t); g.votes += 1; g.bestPri = Math.min(g.bestPri, t.priority); }
      else groups.push({ value: t.value, items: [t], votes: 1, bestPri: t.priority });
    }
    groups.sort((a, b) => b.votes - a.votes || a.bestPri - b.bestPri);
    const out = [];
    for (const g of groups) {
      // grup içinde en düşük öncelikli (en güvenilir etiketli) örneği temsilci seç
      const rep = g.items.slice().sort((a, b) => a.priority - b.priority)[0];
      out.push(Object.assign({}, rep, { priority: g.bestPri, votes: g.votes }));
      for (const it of g.items) if (it !== rep) out.push(it);
    }
    return out;
  }

  /* Adayları çapraz doğrulayarak en tutarlı üçlüyü seçer:
   * litre × birim fiyat ≈ toplam
   */
  function numericConsistency(liters, price, total) {
    if (![liters, price, total].every(v => Number.isFinite(Number(v)))) return null;
    const expectedRaw = Number(liters) * Number(price);
    const expected = Math.round((expectedRaw + Number.EPSILON) * 100) / 100;
    const printed = Math.round((Number(total) + Number.EPSILON) * 100) / 100;
    const difference = Math.round(Math.abs(expected - printed) * 100) / 100;
    // Üç ondalıklı litre ve iki ondalıklı TL/L alanlarından yapılan hesapta
    // 5 kuruş üzerindeki farkı otomatik olarak "uyumlu" sayma. Daha büyük
    // fark kullanıcıya gösterilir; basılı alanların hiçbiri değiştirilmez.
    const tolerance = 0.05;
    return {
      calculatedTotal: expected,
      printedTotal: printed,
      difference,
      tolerance,
      consistent: difference <= tolerance
    };
  }

  function amountsMatchToCent(liters, price, total) {
    const check = numericConsistency(liters, price, total);
    return !!(check && check.consistent);
  }

  function chooseConsistent(liters, prices, totals) {
    let best = null;
    const L = liters.slice(0, 8), P = prices.slice(0, 8), T = totals.slice(0, 8);
    for (const l of L) for (const p of P) for (const t of T) {
      const expected = l.value * p.value;
      const rel = Math.abs(expected - t.value) / Math.max(t.value, 1);
      // Fişteki litre × birim fiyat, toplamla kuruş hassasiyetinde uyuşmalı.
      // Yüzdesel tolerans 165,05 yerine 165,65 gibi yanlış okumaları kabul ediyordu.
      if (!amountsMatchToCent(l.value, p.value, t.value)) continue;
      const score = rel * 100 + (l.priority + p.priority + t.priority) * 0.5 - Math.min(5, t.votes || 1) * 0.25;
      if (!best || score < best.score) best = { l, p, t, score, rel };
    }
    return best;
  }

  /* "84,15 LT X 51,22" / "10,000 LT x 41.00" / "15,520 LT X 41,909"
   * Miktar ve birim fiyatı tek satırdan çıkarır. Türk akaryakıt fişlerinin
   * standart düzeni budur ve ayrı "BİRİM FİYAT" etiketi genelde hiç yoktur. */
  function extractQtyPrice(lines) {
    const out = { liters: null, price: null };
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const U = trUpper(line);
      const m = U.match(QTY_PRICE_RE);
      if (!m) continue;
      const lc = parseTrNumberCandidates(fixDigits(m[1]));
      const pc = parseTrNumberCandidates(fixDigits(m[2]));
      // Miktar 0,5–1500 L, birim fiyat 1–500 TL aralığında olmalı
      const l = lc.find(v => v >= 0.5 && v <= 1500);
      const p = pc.find(v => v >= 1 && v <= 500);
      if (l !== undefined && !out.liters) {
        out.liters = { value: l, line: idx, priority: -1, raw: m[1], text: line.trim() };
      }
      if (p !== undefined && !out.price) {
        out.price = { value: p, line: idx, priority: -1, raw: m[2], text: line.trim() };
      }
      // Satır sonundaki tutar (ürün satırı toplamı): "8,560 LT X 41,06 *352,29"
      if (!out.total) {
        const rest = U.slice(m.index + m[0].length);
        // v11.0: satır sonunda OCR'ın eklediği gürültüye (—, ", ., boşluk) izin ver.
        // Örn. "8 560 LT X 41,90  \"352,29   —"  → 352,29
        let tm = rest.match(/([0-9][0-9., ]*[.,][0-9]{2})\s*$/);
        if (!tm) tm = rest.match(/([0-9][0-9., ]*[.,][0-9]{2})\s*[^0-9]{1,6}\s*$/);
        if (tm) {
          const tv = parseTrNumberCandidates(fixDigits(tm[1])).find(v => v >= 5 && v <= 500000);
          // Gürültü toleransıyla bulunan tutar, aynı satırdaki miktar × birim fiyat
          // çarpımına yakın olmalı (%3). Böylece "20 TL" gibi KDV/oran değerleri
          // toplam adayı olmaz.
          let ok = tv !== undefined;
          if (ok && /[^0-9]{1,6}\s*$/.test(rest.slice(rest.indexOf(tm[1]) + tm[1].length))) {
            if (l !== undefined && p !== undefined) {
              const expect = l * p;
              ok = Math.abs(tv - expect) <= Math.max(1, expect * 0.03);
            } else ok = false;
          }
          if (ok) out.total = { value: tv, line: idx, priority: 1, raw: tm[1], text: line.trim() };
        }
      }
      if (out.liters && out.price) break;
    }
    return out;
  }

  /* Ürün satırı: "MOTORİN %20 *410,00" — yakıt adı + KDV oranı + tutar.
   * TOPLAM satırı okunamadığında güçlü bir yedektir. */
  const FUEL_WORDS = /MOTOR[Iİ]N|MOTORIN|BENZ[Iİ]N|KURSUNSUZ|KURŞUNSUZ|EURODI|EUROD[Iİ]|EXCELLIUM|OPT[Iİ]MUM|LPG|OTOGAZ|D[Iİ]ZEL|DIZEL|K\\s*[B6]NZ|KBENZ|6NZ|BNZ|V-?MAX|FUELSAVE|POWER|NITRO|ULTRA\s*FORCE/;
  // Bazı fişlerde OCR, NAKİT kelimesinin ilk harflerini düşürüp
  // "KIT #165,05" gibi okuyabiliyor. Ödeme satırındaki tutarı ayrıca aday yap.
  function extractPaymentTotal(lines, liters, price) {
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const U = trUpper(line);
      if (!/(?:NAK[Iİ]T|K[Iİ]T|KART[Iİ]?|KRED[Iİ])/.test(U)) continue;
      if (KDV_LINE.test(U) || TOTAL_SKIP_LINE.test(U)) continue;
      const re = /([0-9][0-9.,]*[.,][0-9]{2})/g;
      const values = [];
      let m;
      while ((m = re.exec(U)) !== null) {
        parseTrNumberCandidates(fixDigits(m[1])).forEach(v => {
          if (v >= 5 && v <= 500000) values.push({ value: v, raw: m[1] });
        });
      }
      if (!values.length) continue;
      const expected = liters && price ? Number(liters.value) * Number(price.value) : null;
      values.sort((a, b) => {
        const am = expected == null ? 0 : (amountsMatchToCent(liters.value, price.value, a.value) ? 1 : 0);
        const bm = expected == null ? 0 : (amountsMatchToCent(liters.value, price.value, b.value) ? 1 : 0);
        return bm - am;
      });
      const chosen = values[0];
      return { value: chosen.value, line: idx, priority: -1, raw: chosen.raw, text: line.trim(), sourceType: 'payment-line' };
    }
    return null;
  }

  function extractProductTotal(lines) {
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const U = trUpper(line);
      if (!FUEL_WORDS.test(U)) continue;
      if (KDV_LINE.test(U)) continue;
      // Satırdaki tüm sayıları topla; %20 gibi oranları ele
      // KDV oranı OCR'da '%20', 'x20', '*20', '(“620' gibi görünebilir → at
      const cleaned = U
        .replace(/[%X*×(“"']\s*\d{1,2}\b/g, ' ')
        .replace(/%\s*\d+/g, ' ');
      const cand = [];
      // Tutarlar Türk fişlerinde daima ondalıklı yazılır; ayraçsız sayıları alma.
      const re = /([0-9][0-9.,]*[.,][0-9]{1,3})/g;
      let m;
      while ((m = re.exec(cleaned)) !== null) {
        parseTrNumberCandidates(fixDigits(m[1])).forEach(v => {
          if (v >= 5 && v <= 500000) cand.push(v);
        });
      }
      if (cand.length) {
        const v = Math.max.apply(null, cand);
        return { value: v, line: idx, priority: 2, raw: String(v), text: line.trim() };
      }
    }
    return null;
  }

  /* ÇOKLU GEÇİŞ OYLAMASI
   * Aynı fiş farklı ön işlemeyle 2 kez okunur. Her geçiş farklı hatalar yapar;
   * alan alan birleştirip litre × fiyat ≈ toplam denetimini sağlayan kombinasyon
   * seçilir. Ölçüm: tek geçiş 11/12, oylama 12/12 (3 gerçek fiş).
   */
  function mergeResults(results) {
    const valid = (results || []).filter(Boolean);
    if (!valid.length) return null;
    if (valid.length === 1) {
      attachFieldConfidence(valid[0].fields || {}, 1);
      // Tek geçişte bile seçilmeyen ham adaylar gösterilir (v11.0).
      const r = valid[0], alts = {};
      ['liters', 'price', 'total'].forEach(k => {
        const chosen = r.fields && r.fields[k] ? r.fields[k].value : null;
        const seen = new Set([String(chosen)]), list = [];
        ((r.candidates && r.candidates[k]) || []).forEach(v => {
          const n = Number(v);
          if (!isFinite(n) || seen.has(String(n))) return;
          seen.add(String(n));
          list.push({ value: n, votes: 1, pass: 1 });
        });
        if (list.length) alts[k] = list.slice(0, 3);
      });
      return Object.assign({}, r, { alternatives: Object.assign({}, r.alternatives || {}, alts) });
    }

    // Alan başına adayları topla (değer → oy sayısı + en iyi kaynak)
    function gather(key) {
      const map = new Map();
      function add(f, ri, weight, candidateOnly) {
        if (!f || f.value == null) return;
        const numeric = key === 'liters' || key === 'price' || key === 'total';
        const k = numeric ? Number(f.value).toFixed(key === 'total' ? 2 : 3) : String(f.value);
        const prev = map.get(k);
        if (prev) {
          prev.votes += weight;
          if (!candidateOnly && weight > prev.weight) { prev.field = f; prev.weight = weight; prev.pass = ri; }
        } else {
          map.set(k, { value: numeric ? Number(f.value) : f.value,
            field: f, votes: weight, weight, pass: ri, candidateOnly: !!candidateOnly });
        }
      }
      valid.forEach((r, ri) => {
        const f = r.fields && r.fields[key];
        if (f && f.value != null) {
          // Hesaplanmış değerler gerçek OCR okumasından daha az güvenilir
          // Saat bölgesinden hedefli kırpma ile yüksek güvenle okunan değer,
          // tam fiş OCR'ındaki birkaç düşük güvenli hatalı okumadan üstün tutulur.
          const verifiedTimeCrop = key === 'time' && f.sourceType === 'time-crop' &&
            f.verified === true && Number(f.confidence) >= 80;
          const verifiedNumericCrop = (key === 'price' || key === 'total') &&
            (f.sourceType === 'price-crop' || f.sourceType === 'total-crop') &&
            f.verified === true && Number(f.confidence) >= 80;
          const weight = verifiedTimeCrop || verifiedNumericCrop ? 5 + Math.min(1, Number(f.confidence) / 100) :
            f.computed ? 0.4 : (f.corrected ? 0.9 : 1);
          add(f, ri, weight, false);
        }
        // Bir geçişte seçilmeyen adaylar diğer geçişteki doğru alanlarla
        // çapraz doğrulanabilsin. Sayısal alanların tamamını havuza al;
        // özellikle litre×fiyat satırında bir geçişin yanlış seçtiği litre,
        // başka bir geçişte doğru okunmuş olabilir.
        if (key === 'liters' || key === 'price' || key === 'total') {
          const rawCandidates = (r.candidates && r.candidates[key]) || [];
          rawCandidates.forEach((value, ci) => {
            const n = Number(value);
            if (!Number.isFinite(n)) return;
            const decimals = key === 'total' ? 2 : 3;
            const selected = f && Number(f.value).toFixed(decimals) === n.toFixed(decimals);
            if (selected) return; // aynı geçişteki seçili değeri ikinci kez sayma
            const isQtyPrice = ci === 0 && (key === 'liters' || key === 'price');
            add({ value: n,
              source: isQtyPrice ? 'Diğer OCR geçişinde litre × fiyat satırından okundu' : 'Diğer OCR geçişinde bulunan sayısal aday',
              sourceType: isQtyPrice ? 'qty-price-line-alternative' : 'ocr-alternative',
              verified: false }, ri, isQtyPrice ? 0.75 : 0.5, true);
          });
        }
      });
      return [...map.values()].sort((a, b) => b.votes - a.votes);
    }

    const L = gather('liters'), P = gather('price');
    let T = gather('total');
    // Oy eşitliğinde etiketli (TOPLAM/TUTAR) toplamı, kırpma ile okunmuş toplamdan yeğle
    T = T.slice().sort((a, b) => b.votes - a.votes || ((a.field.crop ? 1 : 0) - (b.field.crop ? 1 : 0)));
    let D = gather('date');
    D = D.slice().sort((a, b) => b.votes - a.votes || ((a.field.repaired ? 1 : 0) - (b.field.repaired ? 1 : 0)) || ((a.field.dirty || 0) - (b.field.dirty || 0)) || ((a.field.datePriority || 1) - (b.field.datePriority || 1)));
    const F = gather('fuelType'), TT = gather('time');

    // En tutarlı (L, P, T) üçlüsünü bul: çarpım toplamı doğrulamalı ve oy yüksek olmalı
    let best = null;
    for (const l of L.slice(0, 4)) {
      for (const p of P.slice(0, 4)) {
        // Toplam adayları içinde matematikle eşleşen tek doğru değer,
        // OCR oy sıralamasında ilk dört dışında kalabilir. Hiçbir toplam
        // adayını sırf oy sırası nedeniyle doğrulama dışı bırakma.
        for (const t of T) {
          const expected = l.value * p.value;
          const rel = Math.abs(expected - t.value) / Math.max(t.value, 1);
          if (!amountsMatchToCent(l.value, p.value, t.value)) continue;
          // Matematiksel olarak yakın üçlü, oy sayısından önce gelir.
          // Litre/fiyat satırından gelen adaylara küçük kaynak önceliği verilir.
          const sourceBonus = (l.field.sourceType === 'qty-price-line-alternative' ? 0.35 : 0) +
            (p.field.sourceType === 'qty-price-line-alternative' ? 0.35 : 0);
          const score = (l.votes + p.votes + t.votes) + Math.min(5, t.votes || 1) * 0.5 -
            rel * 8 + sourceBonus;
          if (!best || score > best.score) best = { l, p, t, score, rel };
        }
      }
    }

    const fields = {};
    let consistent = false;
    if (best) {
      consistent = true;
      fields.liters = Object.assign({}, best.l.field, { verified: true, votes: best.l.votes });
      fields.price = Object.assign({}, best.p.field, { verified: true, votes: best.p.votes });
      fields.total = Object.assign({}, best.t.field, { verified: true, votes: best.t.votes });
    } else {
      // Tutarlı üçlü yoksa her alanda en çok oy alanı kullan
      if (L[0]) fields.liters = Object.assign({}, L[0].field, { votes: L[0].votes });
      if (P[0]) fields.price = Object.assign({}, P[0].field, { votes: P[0].votes });
      if (T[0]) fields.total = Object.assign({}, T[0].field, { votes: T[0].votes });
      // Eksik alanı mevcutlardan hesapla
      if (!fields.price && fields.liters && fields.total) {
        fields.price = { value: +(fields.total.value / fields.liters.value).toFixed(2),
          source: 'Toplam ÷ litre ile hesaplandı', computed: true };
      }
      if (!fields.total && fields.liters && fields.price) {
        fields.total = { value: +(fields.liters.value * fields.price.value).toFixed(2),
          source: 'Litre × birim fiyat ile hesaplandı', computed: true };
      }
      if (!fields.liters && fields.price && fields.total && !fields.total.computed) {
        fields.liters = { value: +(fields.total.value / fields.price.value).toFixed(2),
          source: 'Toplam ÷ birim fiyat ile hesaplandı', computed: true };
      }
    }
    if (D[0]) {
      fields.date = Object.assign({}, D[0].field, { votes: D[0].votes });
      if (D.length > 1 && D[0].votes > D[1].votes) fields.date.verified = true;
    }
    if (F[0]) {
      fields.fuelType = Object.assign({}, F[0].field, { votes: F[0].votes });
      if (F[0].votes >= valid.length || (F.length > 1 && F[0].votes > F[1].votes)) fields.fuelType.verified = true;
    }
    if (TT[0]) {
      fields.time = Object.assign({}, TT[0].field, { votes: TT[0].votes });
      if (TT[0].votes >= valid.length || (TT.length > 1 && TT[0].votes > TT[1].votes)) fields.time.verified = true;
    }

    attachFieldConfidence(fields, valid.length);
    const foundCount = ['liters', 'price', 'total', 'date', 'fuelType', 'time'].filter(k => fields[k]).length;
    const correctedCount = ['liters', 'price', 'total'].filter(k => fields[k] && fields[k].corrected).length;
    // v11.0 — ALTERNATİF OKUMALAR
    // Düşük çözünürlüklü fişlerde motor aynı alan için birkaç farklı değer
    // okuyor. Sessizce birini seçmek yerine diğerlerini de kullanıcıya
    // gösteriyoruz: tek dokunuşla doğru okumaya geçilebilir.
    const alternatives = {};
    [['liters', L], ['price', P], ['total', T], ['date', D], ['time', TT]].forEach(([k, arr]) => {
      const chosen = fields[k] ? fields[k].value : null;
      const seen = new Set([String(chosen)]);
      const list = [];
      (arr || []).forEach(c => {
        const key = String(c.value);
        if (seen.has(key) || c.value == null) return;
        seen.add(key);
        list.push({ value: c.value, votes: Math.round(c.votes * 100) / 100, pass: c.pass + 1 });
      });
      // Aynı alan için geçişlerde görülen HAM adaylar (seçilmemiş olanlar).
      // Kaç geçişte görüldüğüne göre sıralanır; böylece tek bir geçişte
      // okunan doğru değer de kullanıcıya sunulur.
      if (k === 'liters' || k === 'price' || k === 'total') {
        const freq = new Map();
        valid.forEach((r, ri) => {
          const arr = (r.candidates && r.candidates[k]) || [];
          const uniq = new Set(arr.map(Number).filter(n => isFinite(n)));
          uniq.forEach(n => {
            const key = n.toFixed(k === 'total' ? 2 : 3);
            if (seen.has(String(n)) || seen.has(key)) return;
            const prev = freq.get(key);
            if (prev) { prev.n++; if (ri + 1 < prev.pass) prev.pass = ri + 1; }
            else freq.set(key, { value: n, n: 1, pass: ri + 1 });
          });
        });
        [...freq.values()].sort((a, b) => b.n - a.n || a.pass - b.pass).forEach(c => {
          if (seen.has(String(c.value))) return;
          seen.add(String(c.value));
          list.push({ value: c.value, votes: c.n, pass: c.pass });
        });
      }
      if (list.length) alternatives[k] = list.slice(0, 3);
    });

    // Ham metinleri birleştir: kullanıcı hangi geçişte ne okunduğunu görebilsin
    const raw = valid.map((r, i) => `--- ${i + 1}. okuma ---\n${r.raw || ''}`).join('\n\n');
    const confidence = Math.round(valid.reduce((a, r) => a + (r.confidence || 0), 0) / valid.length);
    // Farklı görüntü ön işleme geçişlerinde bulunan etiketli fiş satırlarını
    // birleştir; tekrar eden toplam kanıtı tek bir geçişe bağlı kalmasın.
    const mergedLines = [...new Set(valid.flatMap(r => Array.isArray(r.lines) ? r.lines : []))];
    return {
      fields, foundCount, correctedCount, consistent, raw, alternatives,
      lines: mergedLines, confidence, passes: valid.length
    };
  }

  // Opet ve uyumlu istasyon fişlerindeki QR verisini metin OCR'ından bağımsız çöz.
  // Örnek payload: "2900675919 1712406704 166 MOTORIN 30,690"
  function parseReceiptQrPayload(payload) {
    const raw = String(payload || '').trim();
    if (!raw) return null;
    const tokens = raw.split(/[|;\s]+/).filter(Boolean);
    const timestampTokens = [...raw.matchAll(/(?<!\d)(?:1[3-9]\d{8}|2\d{9}|1[3-9]\d{11}|2\d{12})(?!\d)/g)];
    let timestamp = null, date = null, time = null;
    for (const match of timestampTokens) {
      const token = match[0], n = Number(token);
      const ms = token.length === 13 ? n : n * 1000;
      const d = new Date(ms);
      // VKN/istasyon kodları da 10 haneli olabilir. Yalnız gerçekçi fiş
      // tarihine denk gelen Unix zamanını kabul et (diğer sayısal kodları ele).
      if (!Number.isFinite(d.getTime()) || d.getUTCFullYear() < 2010 || d.getUTCFullYear() > new Date().getFullYear() + 2) continue;
      timestamp = Math.floor(ms / 1000);
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(d);
      const part = type => (parts.find(p => p.type === type) || {}).value || '';
      date = part('year') + '-' + part('month') + '-' + part('day');
      time = normalizeTime(part('hour'), part('minute'));
      break;
    }
    const fuelIndex = tokens.findIndex(t => /^(?:MOTOR[Iİ]N|D[Iİ]ZEL|BENZ[Iİ]N|GASOL[Iİ]NE|LPG|OTOGAZ)$/i.test(trUpper(t)));
    let fuelType = null;
    if (fuelIndex >= 0) {
      const token = trUpper(tokens[fuelIndex]);
      fuelType = /MOTOR[Iİ]N|D[Iİ]ZEL/.test(token) ? 'Motorin (Dizel)'
        : /LPG|OTOGAZ/.test(token) ? 'LPG' : 'Benzin';
    }
    let liters = null;
    if (fuelIndex >= 0) {
      const volumeToken = tokens.slice(fuelIndex + 1).find(t => /^\d{1,4}[,.]\d{1,3}$/.test(t));
      if (volumeToken) {
        const n = parseTrNumber(volumeToken);
        if (Number.isFinite(n) && n >= 0.5 && n <= 1500) liters = +n.toFixed(3);
      }
    }
    if (!timestamp && !fuelType && liters == null) return null;
    return { raw, timestamp, date, time, fuelType, liters, litersText: liters != null ? String(tokens.slice(fuelIndex + 1).find(t => /^\d{1,4}[,.]\d{1,3}$/.test(t)) || '').replace('.', ',') : null };
  }

  async function decodeReceiptQr(file) {
    try {
      if (typeof window.BarcodeDetector !== 'function') return null;
      const supported = await window.BarcodeDetector.getSupportedFormats();
      if (!supported.includes('qr_code')) return null;
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const bitmap = await loadBitmap(file);
      try {
        const codes = await detector.detect(bitmap);
        const code = (codes || []).find(x => x && x.rawValue);
        return code ? parseReceiptQrPayload(code.rawValue) : null;
      } finally { if (bitmap && bitmap.close) bitmap.close(); }
    } catch (e) {
      console.warn('Fiş karekodu okunamadı; metin OCR ile devam ediliyor:', e);
      return null;
    }
  }

  function applyReceiptQr(result, qr) {
    if (!result || !result.fields || !qr) return result;
    const f = result.fields;
    const source = 'Karekod doğrulaması';
    const trusted = { source, sourceType: 'qr-code', verified: true, confidence: 100 };
    if (qr.liters != null) f.liters = Object.assign({ value: qr.liters, displayValue: qr.litersText || String(qr.liters).replace('.', ',') }, trusted);
    if (qr.fuelType) f.fuelType = Object.assign({ value: qr.fuelType }, trusted);
    if (qr.date) f.date = Object.assign({ value: qr.date, datePriority: 0 }, trusted);
    if (qr.time) f.time = Object.assign({ value: qr.time, raw: qr.time }, trusted);
    result.qrDetected = true;
    result.qrPayload = qr.raw;
    result.qrVerifiedFields = ['liters', 'date', 'time', 'fuelType'].filter(k => !!f[k] && f[k].sourceType === 'qr-code').length;
    result.foundCount = ['liters', 'price', 'total', 'date', 'fuelType', 'time'].filter(k => f[k]).length;
    result.raw = (result.raw ? result.raw + '\n\n' : '') + '--- Karekod verisi ---\n' + qr.raw;
    return result;
  }

  // QR doğrulaması OCR'ın seçtiği litreyi değiştirebilir. Bu nedenle
  // litre × fiyat × basılı toplam tutarlılığını QR alanları uygulandıktan
  // sonra yeniden hesapla; eski OCR üçlüsünün tutarsızlık bayrağını taşıma.
  function refreshNumericConsistency(result) {
    const f = result && result.fields;
    if (!f || !f.liters || !f.price || !f.total || f.total.computed ||
        f.liters.computed || f.price.computed) {
      if (result) { result.numericCheck = null; result.consistent = false; }
      return result;
    }
    result.numericCheck = numericConsistency(f.liters.value, f.price.value, f.total.value);
    result.consistent = !!(result.numericCheck && result.numericCheck.consistent);
    return result;
  }

  function parseReceipt(text) {
    const raw = String(text || '');
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    // 1) Önce "84,15 LT X 51,22" satırını ara — Türk fişlerinde en güvenilir kaynak.
    const qtyPrice = extractQtyPrice(lines);

    const liters = collectCandidates(lines, LITER_PATTERNS, { min: 0.5, max: 1500 })
      .filter(c => !META_LINE.test(trUpper(c.text)));
    const prices = collectCandidates(lines, PRICE_PATTERNS, { min: 1, max: 500 })
      .filter(c => !META_LINE.test(trUpper(c.text)));
    // KDV / yasal metin satırlarını toplam adaylarından çıkar
    const totalLines = lines.filter(l => { const U = trUpper(l); return !KDV_LINE.test(U) && !TOTAL_SKIP_LINE.test(U); });
    let totals = collectCandidates(totalLines, TOTAL_PATTERNS, { min: 5, max: 500000 });
    // POS slipi: "TUTAR" etiketi tek satır, tutar bir sonraki satırda ("1.830,59 TL")
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^[\W_]*TUTAR[\W_]*$/i.test(trUpper(lines[i]))) {
        const nxt = trUpper(lines[i + 1]);
        const mm = nxt.match(/([0-9][0-9.,\s]{2,14})\s*(?:TL|₺|TRY)?/);
        if (mm && /[0-9]/.test(mm[1])) {
          parseTrNumberCandidates(fixDigits(mm[1])).forEach(v => {
            if (v >= 5 && v <= 500000) totals.push({ value: v, line: i + 1, priority: 0, raw: mm[1].trim(), text: lines[i + 1].trim() });
          });
        }
      }
    }

    // Miktar×fiyat satırından gelenler en yüksek öncelikli (priority -1)
    if (qtyPrice.liters) liters.unshift(qtyPrice.liters);
    if (qtyPrice.price) prices.unshift(qtyPrice.price);
    if (qtyPrice.total) totals.push(qtyPrice.total);
    // Ödeme satırı (NAKİT/KART) ürün satırındaki OCR hatasına karşı ayrı kaynaktır.
    const paymentTotal = extractPaymentTotal(lines, qtyPrice.liters, qtyPrice.price);
    if (paymentTotal) totals.push(paymentTotal);
    // Ürün satırındaki tutar (MOTORİN %20 *410,00) toplam için yedek adaydır.
    const productTotal = extractProductTotal(lines);
    if (productTotal) totals.push(Object.assign({}, productTotal, { priority: 0, sourceType: 'product-line' }));
    totals = voteTotals(totals);

    const date = extractDate(raw);
    const fuelType = extractFuelType(lines);
    const time = extractTime(raw);

    const combo = chooseConsistent(liters, prices, totals);
    const pick = (arr) => arr.length ? arr[0] : null;

    const L = combo ? combo.l : pick(liters);
    const P = combo ? combo.p : pick(prices);
    const T = combo ? combo.t : pick(totals);

    const fields = {
      liters: L ? { value: +L.value.toFixed(3), source: L.text, sourceType: L === qtyPrice.liters ? 'qty-price-line' : 'ocr-candidate', verified: !!combo } : null,
      price: P ? { value: +P.value.toFixed(3), source: P.text, sourceType: P === qtyPrice.price ? 'qty-price-line' : 'ocr-candidate', verified: !!combo } : null,
      total: T ? { value: +T.value.toFixed(2), source: T.text, verified: !!combo } : null,
      date: date ? { value: date.key, source: date.repaired ? `OCR "${date.raw}" okudu; yıl onarıldı` : date.raw, verified: date.priority === 0 && !date.repaired, repaired: !!date.repaired, dirty: date.dirty || 0, datePriority: date.priority } : null,
      fuelType: fuelType ? { value: fuelType.value, source: fuelType.source, verified: fuelType.verified } : null,
      time: time ? { value: time.value, source: time.source, verified: time.verified, raw: time.raw, timePriority: time.priority } : null
    };

    // Toplam yoksa litre×fiyattan hesapla (kullanıcıya "hesaplandı" olarak işaretlenir)
    if (!fields.total && fields.liters && fields.price) {
      fields.total = {
        value: +(fields.liters.value * fields.price.value).toFixed(2),
        source: 'Litre × birim fiyat ile hesaplandı',
        verified: false, computed: true
      };
    }
    // Birim fiyat yoksa toplam/litreden hesapla
    if (!fields.price && fields.liters && fields.total && !fields.total.computed) {
      fields.price = {
        value: +(fields.total.value / fields.liters.value).toFixed(2),
        source: 'Toplam ÷ litre ile hesaplandı',
        verified: false, computed: true
      };
    }
    // Litre okunamadıysa toplam ÷ birim fiyat ile hesapla
    if (!fields.liters && fields.price && fields.total && !fields.total.computed) {
      fields.liters = {
        value: +(fields.total.value / fields.price.value).toFixed(2),
        source: 'Toplam ÷ birim fiyat ile hesaplandı',
        verified: false, computed: true
      };
    }

    // Çapraz hesap yalnızca tutarlılığı kontrol eder; basılı alanları değiştirmez.

    const foundCount = ['liters', 'price', 'total', 'date', 'fuelType', 'time'].filter(k => fields[k]).length;
    const correctedCount = ['liters', 'price', 'total'].filter(k => fields[k] && fields[k].corrected).length;
    // v11.0: seçilmeyen adaylar da dışarı verilir; birleştirme sonrası
    // "Diğer okumalar" olarak kullanıcıya gösterilir.
    const candidates = {
      liters: liters.map(c => c.value),
      price: prices.map(c => c.value),
      total: totals.map(c => c.value)
    };
    return refreshNumericConsistency({ fields, foundCount, correctedCount, consistent: !!combo, raw, lines, candidates });
  }

  // ------------------------------------------------------------------
  // Görüntü ön işleme (kontrast + gri tonlama + ölçek)
  // ------------------------------------------------------------------
  /* ÖN İŞLEME — deneysel olarak doğrulandı (3 gerçek fiş, 12 alan):
   *   eski (2,5× sınırlı büyütme)          : 2/12
   *   kısa kenar 1500 px, gri tonlama      : 11/12
   *   + 2. varyant (2000 px + %2–98 germe) : 12/12 (oylama ile)
   *
   * En büyük kazanç BÜYÜTME. Tesseract büyük harf yüksekliği olarak ~20–30 px
   * ister; 225 px genişliğindeki bir fişte yazı 6–8 px kalır ve okunamaz.
   * Eski 2,5× sınırı bunu engelliyordu; artık kaldırıldı.
   *
   * variant 'plain'   : yalnız gri tonlama + büyütme (termal fişte en iyi)
   * variant 'stretch' : + %2–98 persentil kontrast germe (soluk fişte en iyi)
   */
  // Ayrılabilir kutu bulanıklaştırma (integral görüntü) — O(n)
  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    const win = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      let acc = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / win;
        const xa = Math.min(w - 1, x + r + 1), xs = Math.max(0, x - r);
        acc += src[row + xa] - src[row + xs];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / win;
        const ya = Math.min(h - 1, y + r + 1), ys = Math.max(0, y - r);
        acc += tmp[ya * w + x] - tmp[ys * w + x];
      }
    }
    return out;
  }
  function otsuThreshold(gray) {
    const hist = new Uint32Array(256);
    for (let j = 0; j < gray.length; j++) hist[gray[j]]++;
    const total = gray.length;
    let sum = 0; for (let v = 0; v < 256; v++) sum += v * hist[v];
    let sumB = 0, wB = 0, maxVar = 0, thr = 127;
    for (let v = 0; v < 256; v++) {
      wB += hist[v]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += v * hist[v];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) { maxVar = between; thr = v; }
    }
    return thr;
  }

  // CLAHE: kontrast sınırlı uyarlamalı histogram eşitleme (soluk/karanlık fiş)
  function clahe(gray, w, h, tiles, clip) {
    tiles = tiles || 8; clip = clip || 2.5;
    const tw = Math.ceil(w / tiles), th = Math.ceil(h / tiles);
    const maps = [];
    for (let ty = 0; ty < tiles; ty++) for (let tx = 0; tx < tiles; tx++) {
      const x0 = tx * tw, y0 = ty * th, x1 = Math.min(w, x0 + tw), y1 = Math.min(h, y0 + th);
      const hist = new Uint32Array(256); let cnt = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[gray[y * w + x]]++; cnt++; }
      const limit = Math.max(1, Math.round(clip * cnt / 256));
      let excess = 0; for (let i = 0; i < 256; i++) if (hist[i] > limit) { excess += hist[i] - limit; hist[i] = limit; }
      const add = Math.floor(excess / 256); let rem = excess - add * 256;
      for (let i = 0; i < 256; i++) { hist[i] += add; if (rem > 0) { hist[i]++; rem--; } }
      const map = new Uint8ClampedArray(256); let acc = 0; const scale = 255 / Math.max(1, cnt);
      for (let i = 0; i < 256; i++) { acc += hist[i]; map[i] = Math.round(acc * scale); }
      maps.push(map);
    }
    const out = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) {
      const fy = y / th - 0.5; let ty0 = Math.max(0, Math.min(tiles - 1, Math.floor(fy))); const fy1 = fy - Math.floor(fy); const ty1 = Math.min(tiles - 1, ty0 + 1);
      for (let x = 0; x < w; x++) {
        const fx = x / tw - 0.5; let tx0 = Math.max(0, Math.min(tiles - 1, Math.floor(fx))); const fx1 = fx - Math.floor(fx); const tx1 = Math.min(tiles - 1, tx0 + 1);
        const v = gray[y * w + x];
        const a = maps[ty0 * tiles + tx0][v] + (maps[ty0 * tiles + tx1][v] - maps[ty0 * tiles + tx0][v]) * fx1;
        const bb = maps[ty1 * tiles + tx0][v] + (maps[ty1 * tiles + tx1][v] - maps[ty1 * tiles + tx0][v]) * fx1;
        out[y * w + x] = a + (bb - a) * fy1;
      }
    }
    return out;
  }
  // Deskew: uyarlamalı ikili görüntü üzerinde izdüşüm profili ile eğiklik açısı tahmini
  function estimateSkew(gray, w, h) {
    const dw = 480, dh = Math.max(1, Math.round(h * dw / w));
    const small = new Uint8ClampedArray(dw * dh);
    for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) small[y * dw + x] = gray[Math.round(y * h / dh) * w + Math.round(x * w / dw)];
    // yerel ortalama ile metni izole et (karanlık arka planı değil)
    const r = 12; const integ = new Float64Array((dw + 1) * (dh + 1));
    for (let y = 0; y < dh; y++) { let row = 0; for (let x = 0; x < dw; x++) { row += small[y * dw + x]; integ[(y + 1) * (dw + 1) + (x + 1)] = integ[y * (dw + 1) + (x + 1)] + row; } }
    const bin = new Uint8Array(dw * dh);
    for (let j = 0; j < small.length; j++) { const x = j % dw, y = (j / dw) | 0; const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(dw - 1, x + r), y1 = Math.min(dh - 1, y + r); const area = (x1 - x0 + 1) * (y1 - y0 + 1); const s = integ[(y1 + 1) * (dw + 1) + (x1 + 1)] - integ[y0 * (dw + 1) + (x1 + 1)] - integ[(y1 + 1) * (dw + 1) + x0] + integ[y0 * (dw + 1) + x0]; bin[j] = small[j] < s / area - 6 ? 1 : 0; }
    const score = (ang) => { const t = Math.tan(ang * Math.PI / 180), cx = dw / 2; const proj = new Float64Array(dh + 40); for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) if (bin[y * dw + x]) { const yy = Math.round(y + t * (x - cx)) + 20; if (yy >= 0 && yy < proj.length) proj[yy]++; } let s = 0; for (let i = 0; i < proj.length; i++) s += proj[i] * proj[i]; return s; };
    let best = 0, bs = -1;
    for (let a = -12; a <= 12; a += 1) { const sc = score(a); if (sc > bs) { bs = sc; best = a; } }
    for (let a = best - 1; a <= best + 1; a += 0.25) { const sc = score(a); if (sc > bs) { bs = sc; best = a; } }
    return best;
  }

  async function preprocessImage(file, opts) {
    const o = opts || {};
    const variant = o.variant || 'plain';
    const targetShort = o.targetShort || (variant === 'stretch' ? 2000 : 1500);
    const maxDim = o.maxDim || 4000;

    const bitmap = await loadBitmap(file);
    let { width, height } = bitmap;
    let sx = 0, sy = 0, sw = width, sh = height;
    // 'receipt' / crop: karanlık arka plandaki parlak fiş bölgesini kırp (metni büyütür)
    if (o.crop || variant === 'receipt') {
      try {
        const dw = Math.min(360, width), dh = Math.round(height * (dw / width));
        const tc = document.createElement('canvas'); tc.width = dw; tc.height = dh;
        const tx = tc.getContext('2d', { willReadFrequently: true });
        tx.drawImage(bitmap, 0, 0, dw, dh);
        const px = tx.getImageData(0, 0, dw, dh).data;
        let sum = 0; const gn = dw * dh;
        for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
        const mean = sum / gn, th = Math.max(90, mean * 1.15);
        let minx = dw, miny = dh, maxx = 0, maxy = 0, cnt = 0;
        for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
          const i = (y * dw + x) * 4, g = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
          if (g > th) { cnt++; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
        }
        if (cnt > gn * 0.03 && maxx - minx > dw * 0.2 && maxy - miny > dh * 0.2) {
          const kx = width / dw, ky = height / dh;
          const mx = (maxx - minx) * 0.04, my = (maxy - miny) * 0.04;
          sx = Math.max(0, Math.round((minx - mx) * kx)); sy = Math.max(0, Math.round((miny - my) * ky));
          sw = Math.min(width - sx, Math.round((maxx - minx + 2 * mx) * kx));
          sh = Math.min(height - sy, Math.round((maxy - miny + 2 * my) * ky));
        }
      } catch (e) { /* kırpma başarısız: tam kare */ }
    }
    const shortSide = Math.min(sw, sh);
    const longSide = Math.max(sw, sh);

    // Kısa kenarı hedefe çıkar; çok büyükse bellek için küçült.
    let scale = 1;
    if (shortSide < targetShort) scale = targetShort / shortSide;
    if (longSide * scale > maxDim) scale = maxDim / longSide;
    // Aşırı büyütme (8×) yeni bilgi üretmez, sadece yavaşlatır.
    scale = Math.min(scale, 8);

    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return file;
    // Kübik benzeri yumuşatma: metin kenarlarını korur
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, w, h);
    // Deskew: belirgin eğiklik varsa görüntüyü döndür
    if (o.deskew) {
      try {
        const g0 = ctx.getImageData(0, 0, w, h).data;
        const gg = new Uint8ClampedArray(w * h);
        for (let i = 0, j = 0; i < g0.length; i += 4, j++) gg[j] = (g0[i] * 0.299 + g0[i + 1] * 0.587 + g0[i + 2] * 0.114) | 0;
        const ang = estimateSkew(gg, w, h);
        if (Math.abs(ang) >= 1.5) {
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
          ctx.translate(w / 2, h / 2); ctx.rotate(-ang * Math.PI / 180);
          ctx.drawImage(bitmap, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
      } catch (e) { /* deskew başarısız: döndürme */ }
    }
    if (bitmap.close) bitmap.close();

    try {
      const img = ctx.getImageData(0, 0, w, h);
      const d = img.data;
      const n = w * h;
      const hist = new Uint32Array(256);
      for (let i = 0; i < d.length; i += 4) {
        const g = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
        d[i] = d[i + 1] = d[i + 2] = g;
        hist[g]++;
      }
      // Gri tonlama dizisi (tek kanal) — tüm varyantlar bunu kullanır
      const gray = new Uint8ClampedArray(n);
      for (let i = 0, j = 0; i < d.length; i += 4, j++) gray[j] = d[i];

      const stretch = (lo, hi) => {
        const range = Math.max(1, hi - lo);
        for (let j = 0; j < n; j++) {
          let g = ((gray[j] - lo) * 255) / range;
          gray[j] = g < 0 ? 0 : g > 255 ? 255 : g;
        }
      };
      const percentileStretch = (cutPct) => {
        const cut = n * cutPct;
        let acc = 0, lo = 0, hi = 255;
        for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= cut) { lo = v; break; } }
        acc = 0;
        for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= cut) { hi = v; break; } }
        if (hi - lo < 240) stretch(lo, hi);
      };

      if (variant === 'clahe') {
        const eq = clahe(gray, w, h, o.tiles || 8, o.clip || 2.5);
        for (let j = 0; j < n; j++) gray[j] = eq[j];
      } else if (variant === 'stretch') {
        percentileStretch(0.02);
      } else if (variant === 'otsu' || variant === 'adaptive' || variant === 'sharpen' || variant === 'receipt') {
        if (variant !== 'receipt') percentileStretch(0.01);
        if (variant === 'sharpen') {
          // Unsharp mask: kenarları belirginleştir (bulanık telefon fotoğrafı)
          const blur = boxBlur(gray, w, h, Math.max(1, Math.round(Math.min(w, h) / 300)));
          for (let j = 0; j < n; j++) {
            const g = gray[j] + (gray[j] - blur[j]) * 1.2;
            gray[j] = g < 0 ? 0 : g > 255 ? 255 : g;
          }
        }
        if (variant === 'otsu') {
          const t = otsuThreshold(gray);
          for (let j = 0; j < n; j++) gray[j] = gray[j] > t ? 255 : 0;
        } else if (variant === 'adaptive' || variant === 'receipt') {
          // Yerel ortalama eşiği: uneven lighting / gölge / karanlık fişte en iyisi
          const r = Math.max(8, Math.round(Math.min(w, h) / 40));
          const mean = boxBlur(gray, w, h, r);
          const C = Number.isFinite(o.C) ? o.C : 12;
          for (let j = 0; j < n; j++) gray[j] = gray[j] < mean[j] - C ? 0 : 255;
        }
      }
      for (let i = 0, j = 0; i < d.length; i += 4, j++) d[i] = d[i + 1] = d[i + 2] = gray[j];
      ctx.putImageData(img, 0, 0);
    } catch (e) { /* güvenlik kısıtı: orijinali kullan */ }

    const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    return blob || file;
  }


  async function loadBitmap(file) {
    if (typeof createImageBitmap === 'function') {
      try { return await createImageBitmap(file); } catch (e) { /* fallback */ }
    }
    const url = URL.createObjectURL(file);
    try {
      return await new Promise((res, rej) => {
        const img = new Image();
        const t = setTimeout(() => rej(new Error('Görsel yüklenemedi')), 15000);
        img.onload = () => { clearTimeout(t); res(img); };
        img.onerror = () => { clearTimeout(t); rej(new Error('Görsel açılamadı')); };
        img.src = url;
      });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }

  // ------------------------------------------------------------------
  // Tesseract motoru
  // ------------------------------------------------------------------
  const OCR_ASSETS = {
    lib: './tesseract.min.js',
    worker: './tesseract-worker.min.js',
    core: './tesseract-core-simd-lstm.wasm.js',
    lang: './'
  };

  const state = { worker: null, loading: null, ready: false, lastResult: null, busy: false, scan: null, warming: false };
  let modalGeneration = 0;

  function cancelError() { const err = new Error('Fiş okuma iptal edildi.'); err.name = 'OcrCancelled'; return err; }
  function checkCancelled(scan) { if (scan.cancelled) throw cancelError(); }
  function waitForScan(promise, scan) {
    checkCancelled(scan);
    return Promise.race([Promise.resolve(promise), scan.cancelPromise]).then(value => { checkCancelled(scan); return value; });
  }
  function cancelScan() {
    const scan = state.scan;
    if (!scan || scan.cancelled) return false;
    scan.cancelled = true;
    scan.rejectCancel(cancelError());
    // createWorker henüz sürüyorsa ortak hazırlık tamamlanınca yeniden kullanılabilir.
    // Etkin worker durdurulur; Tesseract bekleyen recognize vaadini çözmeyebilir.
    if (scan.worker && state.worker === scan.worker) {
      state.worker = null; state.ready = false;
      Promise.resolve().then(() => scan.worker.terminate()).catch(() => {});
    } else if (!scan.worker && state.loading) {
      // Tesseract başlangıcı tamamlanmadan doğrudan kesilemiyor; yeni bir
      // tarama/hazırlık kullanmıyorsa oluşan worker hemen serbest bırakılır.
      state.loading.then(worker => {
        if (!state.busy && !state.warming && state.worker === worker) {
          state.worker = null; state.ready = false;
          return worker.terminate();
        }
      }).catch(() => {});
    }
    return true;
  }
  function finishEarly() {
    if (!state.scan || state.scan.cancelled) return false;
    state.scan.stopRequested = true;
    const btn = $('ocr-finish-btn');
    if (btn) btn.disabled = true;
    setProgress('Mevcut okuma tamamlanınca sonuç gösterilecek', 0);
    return true;
  }

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      if (typeof window.Tesseract !== 'undefined') return resolve();
      const existing = document.querySelector(`script[data-ocr-src="${src}"]`);
      if (existing && existing.dataset.ocrLoaded === '1') return resolve();
      const s = existing || document.createElement('script');
      let done = false;
      const finish = (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) reject(err); else { s.dataset.ocrLoaded = '1'; resolve(); }
      };
      // Ağ kesilirse sonsuza kadar beklemeyi önle
      const timer = setTimeout(() => finish(new Error('OCR kütüphanesi zaman aşımına uğradı. Dosyaların sunucuda olduğunu kontrol edin.')), 30000);
      s.addEventListener('load', () => finish());
      s.addEventListener('error', () => finish(new Error('OCR kütüphanesi yüklenemedi: ' + src)));
      if (!existing) {
        s.src = src; s.async = true; s.dataset.ocrSrc = src;
        document.head.appendChild(s);
      }
    });
  }

  async function hasSimd() {
    try {
      return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    } catch (e) { return false; }
  }

  function progressCb(m) {
    if (!state.busy && !state.warming) return;
    const status = String(m && m.status || '');
    const p = Math.round((Number(m && m.progress) || 0) * 100);
    const map = {
      'loading tesseract core': 'OCR motoru yükleniyor',
      'initializing tesseract': 'Motor başlatılıyor',
      'loading language traineddata': 'Türkçe dil modeli yükleniyor',
      'initializing api': 'Hazırlanıyor',
      'recognizing text': 'Fiş okunuyor'
    };
    const label = map[status] || (status ? status : 'İşleniyor');
    setProgress(label, p);
  }

  async function ensureWorker() {
    if (state.ready && state.worker) return state.worker;
    if (state.loading) return state.loading;
    state.loading = (async () => {
      if (!(await hasSimd())) {
        throw new Error('Bu cihazın tarayıcısı OCR için gereken WebAssembly SIMD desteğini sunmuyor. Lütfen güncel Chrome/Safari kullanın veya bilgileri elle girin.');
      }
      setProgress('OCR motoru hazırlanıyor', 2);
      await loadScriptOnce(OCR_ASSETS.lib);
      if (typeof Tesseract === 'undefined') throw new Error('Tesseract yüklenemedi.');
      const worker = await Tesseract.createWorker('tur', 1, {
        workerPath: OCR_ASSETS.worker,
        corePath: OCR_ASSETS.core,
        langPath: OCR_ASSETS.lang,
        gzip: true,
        workerBlobURL: false,
        cacheMethod: 'write',
        logger: progressCb
      });
      await worker.setParameters({
        tessedit_pageseg_mode: '6',
        preserve_interword_spaces: '1'
      });
      state.worker = worker;
      state.ready = true;
      return worker;
    })();
    try { return await state.loading; }
    finally { state.loading = null; }
  }

  /* ÇOKLU GEÇİŞ
   * 1. geçiş: kısa kenar 1500 px, gri tonlama. Çoğu fişte 4/4 verir ve biter.
   * 2. geçiş: yalnız gerekirse — 2000 px + persentil germe. Farklı hatalar yapar.
   * Sonuçlar alan alan oylanır (mergeResults). Ölçüm: 2/12 → 12/12.
   */
  async function recognizeFile(file, opts) {
    const o = opts || {};
    if (state.busy) throw new Error('Devam eden bir tarama var.');
    state.busy = true;
    state.lastResult = null;
    const scan = { cancelled: false, stopRequested: false, worker: null };
    scan.cancelPromise = new Promise((_resolve, reject) => { scan.rejectCancel = reject; });
    state.scan = scan;
    try {
      setProgress('Fiş karekodu kontrol ediliyor', 3);
      const qrData = await waitForScan(decodeReceiptQr(file), scan);
      const realWorker = await waitForScan(ensureWorker(), scan);
      scan.worker = realWorker;
      const worker = {
        recognize: (...args) => { checkCancelled(scan); return waitForScan(realWorker.recognize(...args), scan); },
        setParameters: (...args) => { checkCancelled(scan); return waitForScan(realWorker.setParameters(...args), scan); }
      };
      const pre = (window.YakitOCR && window.YakitOCR.preprocessImage) || preprocessImage;
      const passes = [];
      let mergedCount = -1;
      let mergedCache;
      function currentMerge() {
        // Geçiş eklenmedikçe aynı sonuçları tekrar birleştirme.
        if (mergedCount !== passes.length) {
          mergedCache = passes.length > 1 ? mergeResults(passes) : passes[0];
          mergedCount = passes.length;
        }
        return mergedCache;
      }

      // --- 1. geçiş ---
      setProgress('Görüntü iyileştiriliyor', 5);
      const pre1 = await waitForScan(pre(file, { variant: 'plain', targetShort: 1500 }), scan);
      setProgress('Fiş okunuyor', 12);
      const r1 = await worker.recognize(pre1, {}, { text: true, tsv: true });
      const p1 = parseReceipt(r1 && r1.data && r1.data.text || '');
      p1.confidence = r1 && r1.data && Number.isFinite(r1.data.confidence) ? Math.round(r1.data.confidence) : null;
      p1._tsvRows = parseTsvRows(r1 && r1.data && r1.data.tsv);
      await waitForScan(verifyTimeWithCrop(worker, pre1, p1), scan);
      await waitForScan(verifyNumericCrops(worker, pre1, p1), scan);
      passes.push(p1);

      // Yeterli mi? 6 alan bulundu ve tutarlar birbirini doğruluyorsa bitir.
      const numericOk = p1.consistent && ['liters', 'price', 'total', 'date'].every(k => p1.fields[k]);
      // POS / kart slipi: yakıt-litre-fiyat yoktur; tutar+tarih+saat yeterlidir.
      const U1 = trUpper(p1.raw || '');
      const posSlip = /TUTAR|PARAF|VISA|MASTER|POS\s*NO|TERM[Iİ]NAL|SATI[SŞ]/.test(U1) &&
        !/[0-9][.,][0-9]{1,3}\s*[A-Z]{0,3}\s*[X×*]/.test(U1) && !FUEL_WORDS.test(U1);
      const posOk = posSlip && p1.fields.total && p1.fields.date && p1.fields.time;
      const goodEnough = (numericOk && p1.fields.fuelType && p1.fields.time) || posOk;
      const forceSecond = o.passes === 2;
      const lowNumericConfidence = needsNumericConfidencePass(p1);
      if (!scan.stopRequested && (!goodEnough || forceSecond || lowNumericConfidence)) {
        setProgress('İkinci okuma (doğrulama)', 55);
        try {
          const pre2 = await waitForScan(pre(file, { variant: 'stretch', targetShort: 2000 }), scan);
          setProgress('Fiş yeniden okunuyor', 62);
          const r2 = await worker.recognize(pre2, {}, { text: true, tsv: true });
          const p2 = parseReceipt(r2 && r2.data && r2.data.text || '');
          p2.confidence = r2 && r2.data && Number.isFinite(r2.data.confidence) ? Math.round(r2.data.confidence) : null;
          p2._tsvRows = parseTsvRows(r2 && r2.data && r2.data.tsv);
          await waitForScan(verifyTimeWithCrop(worker, pre2, p2), scan);
          await waitForScan(verifyNumericCrops(worker, pre2, p2), scan);
          passes.push(p2);
        } catch (e) {
          if (e && e.name === 'OcrCancelled') throw e;
          console.warn('İkinci geçiş başarısız, ilk sonuç kullanılıyor:', e);
        }
      }

      // --- 3. geçiş: karanlık / gölgeli / eğri fişler için yerel eşikleme ---
      const mergedSoFar = currentMerge();
      const weak = !mergedSoFar.consistent || mergedSoFar.foundCount < 5 ||
        ['liters', 'price', 'total', 'date'].some(k => !mergedSoFar.fields[k]) ||
        needsNumericConfidencePass(mergedSoFar);
      if (!scan.stopRequested && (weak || o.passes === 3) && passes.length < 3) {
        setProgress('Zor görüntü için üçüncü okuma', 78);
        try {
          const pre3 = await waitForScan(pre(file, { variant: 'adaptive', targetShort: 2500 }), scan);
          const r3 = await worker.recognize(pre3, {}, { text: true, tsv: true });
          const p3 = parseReceipt(r3 && r3.data && r3.data.text || '');
          p3.confidence = r3 && r3.data && Number.isFinite(r3.data.confidence) ? Math.round(r3.data.confidence) : null;
          p3._tsvRows = parseTsvRows(r3 && r3.data && r3.data.tsv);
          await waitForScan(verifyTimeWithCrop(worker, pre3, p3), scan);
          await waitForScan(verifyNumericCrops(worker, pre3, p3), scan);
          passes.push(p3);
        } catch (e) { if (e && e.name === 'OcrCancelled') throw e; console.warn('Üçüncü geçiş başarısız:', e); }
      }

      // --- 4. geçiş: hâlâ litre/fiyat eksikse parlak fiş bölgesini kırpıp oku ---
      const m2 = currentMerge();
      const stillWeak = !m2.fields.liters || !m2.fields.price || !m2.consistent;
      if (!scan.stopRequested && (stillWeak || o.passes === 4) && passes.length < 4) {
        setProgress('Fiş bölgesi kırpılarak okunuyor', 86);
        try {
          const pre4 = await waitForScan(pre(file, { variant: 'receipt', targetShort: 3000, C: 8, crop: true }), scan);
          const r4 = await worker.recognize(pre4, {}, { text: true, tsv: true });
          const p4 = parseReceipt(r4 && r4.data && r4.data.text || '');
          p4.confidence = r4 && r4.data && Number.isFinite(r4.data.confidence) ? Math.round(r4.data.confidence) : null;
          p4._tsvRows = parseTsvRows(r4 && r4.data && r4.data.tsv);
          await waitForScan(verifyTimeWithCrop(worker, pre4, p4), scan);
          await waitForScan(verifyNumericCrops(worker, pre4, p4), scan);
          passes.push(p4);
        } catch (e) { if (e && e.name === 'OcrCancelled') throw e; console.warn('Dördüncü geçiş başarısız:', e); }
      }

      // --- 5. geçiş: hâlâ zayıfsa CLAHE + deskew (agresif ön işleme) ---
      const m3 = currentMerge();
      // 4 geçişte hiçbir alan bulunamadıysa (fiş olmayan fotoğraf) 5. geçiş zaman kaybıdır.
      const weak5 = m3.foundCount > 0 && (!m3.fields.liters || !m3.fields.price || !m3.consistent);
      if (!scan.stopRequested && (weak5 || o.passes === 5) && passes.length < 5) {
        setProgress('Kontrast ve eğiklik düzeltilerek okunuyor', 90);
        try {
          const pre5 = await waitForScan(pre(file, { variant: 'clahe', targetShort: 3000, deskew: true }), scan);
          const r5 = await worker.recognize(pre5, {}, { text: true, tsv: true });
          const p5 = parseReceipt(r5 && r5.data && r5.data.text || '');
          p5.confidence = r5 && r5.data && Number.isFinite(r5.data.confidence) ? Math.round(r5.data.confidence) : null;
          p5._tsvRows = parseTsvRows(r5 && r5.data && r5.data.tsv);
          await waitForScan(verifyTimeWithCrop(worker, pre5, p5), scan);
          await waitForScan(verifyNumericCrops(worker, pre5, p5), scan);
          passes.push(p5);
        } catch (e) { if (e && e.name === 'OcrCancelled') throw e; console.warn('Beşinci geçiş başarısız:', e); }
      }

      setProgress('Sonuçlar birleştiriliyor', 92);
      const merged = currentMerge();
      reconcileNumeric(merged.fields);
      attachFieldConfidence(merged.fields, merged.passes || passes.length);
      applyPrintedTotalEvidence(merged);
      applyReceiptQr(merged, qrData);
      refreshNumericConsistency(merged);
      // QR ile gelen basılı hacim ve zaman alanları, OCR oylamasından sonra uygulanır.
      merged.correctedCount = ['liters', 'price', 'total'].filter(k => merged.fields[k] && merged.fields[k].corrected).length;
      merged.passes = passes.length;
      merged.stoppedEarly = scan.stopRequested;
      state.lastResult = merged;
      return merged;
    } finally { if (state.scan === scan) state.scan = null; state.busy = false; }
  }

  async function terminate() {
    cancelScan();
    if (state.worker) { try { await state.worker.terminate(); } catch (e) {} }
    state.worker = null; state.ready = false;
  }

  // ------------------------------------------------------------------
  // Arayüz
  // ------------------------------------------------------------------
  const $ = id => document.getElementById(id);

  function setProgress(label, pct) {
    const box = $('ocr-progress');
    const bar = $('ocr-progress-bar');
    const txt = $('ocr-progress-text');
    if (box) box.classList.remove('hidden');
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (txt) txt.textContent = `${label} · %${Math.max(0, Math.min(100, pct))}`;
  }
  function hideProgress() {
    const box = $('ocr-progress');
    if (box) box.classList.add('hidden');
  }
  function setStatus(msg, kind) {
    const el = $('ocr-status');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'text-[11px] leading-relaxed ' + (kind === 'error' ? 'text-rose-600' : kind === 'ok' ? 'text-emerald-700' : 'text-slate-500');
  }

  function showPicker() {
    $('ocr-step-pick')?.classList.remove('hidden');
    $('ocr-step-result')?.classList.add('hidden');
    hideProgress();
  }
  function showResult() {
    $('ocr-step-pick')?.classList.add('hidden');
    $('ocr-step-result')?.classList.remove('hidden');
    hideProgress();
  }

  function fuelBadge(f) {
    return !f ? '<span class="text-[9px] font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded">bulunamadı</span>'
      : f.verified ? '<span class="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">doğrulandı</span>'
      : '<span class="text-[9px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">kontrol edin</span>';
  }
  function fuelFieldRow() {
    const f = state.lastResult && state.lastResult.fields.fuelType;
    const opts = ['', ...REFUEL_FUEL_TYPES].map(v =>
      `<option value="${escapeAttr(v)}" ${f && f.value === v ? 'selected' : ''}>${escapeHtml(v || 'Seçilmedi / elle seçin')}</option>`).join('');
    return `
      <div class="bg-white rounded-xl border border-slate-200 p-2.5 space-y-1">
        <div class="flex items-center justify-between">
          <label class="text-[11px] font-semibold text-slate-600" for="ocr-f-fuelType">Yakıt türü</label>
          ${fuelBadge(f)}
        </div>
        <select id="ocr-f-fuelType" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-bold text-slate-800 focus:outline-none focus:border-slate-800">${opts}</select>
        ${f && f.source ? `<div class="text-[9px] text-slate-400 truncate" title="${escapeAttr(f.source)}">${escapeHtml(f.source)}</div>` : ''}
      </div>`;
  }
  function formatReceiptAmount(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(value ?? '');
  }
  function fieldRow(key, label, unit, step) {
    if (key === 'fuelType') return fuelFieldRow();
    const f = state.lastResult && state.lastResult.fields[key];
    const val = f ? (key === 'date' ? f.value : key === 'time' ? normalizeTime(String(f.value).slice(0, 2), String(f.value).slice(3, 5)) || '' : key === 'total' ? formatReceiptAmount(f.value) : (f.displayValue || String(f.value).replace('.', ','))) : '';
    // Düşük kaliteli hedefli kırpma ölçümleri (%80 altı) kullanıcıya
    // güvenilir bir yüzde gibi sunulmaz; alan "kontrol edin" olarak kalır.
    const showConfidence = f && Number.isFinite(f.confidence) &&
      (f.sourceType === 'qr-code' || f.confidence >= 80);
    const confidenceBadge = showConfidence
      ? `<span class="text-[9px] font-bold ${f.confidence >= 85 ? 'text-emerald-700 bg-emerald-50' : 'text-amber-700 bg-amber-50'} px-1.5 py-0.5 rounded">Güven %${Math.round(f.confidence)}</span>`
      : '';
    const badge = !f ? '<span class="text-[9px] font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded">bulunamadı</span>'
      : f.corrected ? '<span class="text-[9px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">düzeltildi</span>'
      : f.repaired ? '<span class="text-[9px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">onarıldı</span>'
      : f.computed ? '<span class="text-[9px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">hesaplandı</span>'
      : f.verified ? '<span class="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">doğrulandı</span>'
      : '<span class="text-[9px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">kontrol edin</span>';
    const type = key === 'date' ? 'date' : key === 'time' ? 'time' : 'text';
    const inputMode = (key === 'date' || key === 'time') ? '' : 'inputmode="decimal"';
    return `
      <div class="bg-white rounded-xl border border-slate-200 p-2.5 space-y-1">
        <div class="flex items-center justify-between">
          <label class="text-[11px] font-semibold text-slate-600" for="ocr-f-${key}">${label}</label>
          <div class="flex items-center gap-1.5">${badge}${confidenceBadge}</div>
        </div>
        <div class="flex items-center gap-2">
          <input id="ocr-f-${key}" type="${type}" ${inputMode} value="${escapeAttr(val)}" step="${key === 'time' ? '60' : step || '0.01'}"
            class="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-bold text-slate-800 focus:outline-none focus:border-slate-800">
          ${unit ? `<span class="text-[11px] font-semibold text-slate-400 shrink-0">${unit}</span>` : ''}
        </div>
        ${f && f.source ? `<div class="text-[9px] text-slate-400 truncate" title="${escapeAttr(f.source)}">${escapeHtml(f.source)}</div>` : ''}
        ${altChips(key)}
      </div>`;
  }

  /* v11.0 — diğer geçişlerde okunan alternatif değerler (tek dokunuşla değiştir) */
  function altChips(key) {
    const alts = state.lastResult && state.lastResult.alternatives && state.lastResult.alternatives[key];
    if (!alts || !alts.length) return '';
    const isEn = window.YakitI18n && window.YakitI18n.getLang() === 'en';
    const fmt = v => key === 'date' || key === 'time' ? String(v) : key === 'total' ? formatReceiptAmount(v) : String(v).replace('.', ',');
    const chips = alts.map(a =>
      `<button type="button" onclick="YakitOCR.pickAlternative('${key}','${escapeAttr(String(a.value))}')"
        class="text-[10px] font-bold text-slate-600 bg-slate-100 border border-slate-200 rounded-lg px-2 py-1"
        title="${escapeAttr(a.pass + '. okuma')}">${escapeHtml(fmt(a.value))}</button>`).join('');
    return `<div class="flex items-center gap-1.5 flex-wrap pt-0.5">
      <span class="text-[9px] text-slate-400 font-semibold">${isEn ? 'Other readings:' : 'Diğer okumalar:'}</span>${chips}</div>`;
  }

  function pickAlternative(key, value) {
    const el = $('ocr-f-' + key);
    if (!el) return;
    el.value = (key === 'date' || key === 'time') ? String(value) : String(value).replace('.', ',');
    if (typeof window.showToast === 'function') {
      window.showToast(window.YakitI18n && window.YakitI18n.getLang() === 'en'
        ? 'Value applied — please check' : 'Değer uygulandı — kontrol edin');
    }
  }

  function escapeHtml(v) { return window.OktanoteEscape(v); }
  function escapeAttr(v) { return escapeHtml(v); }

  function renderResult(parsed) {
    const box = $('ocr-fields');
    if (box) {
      box.innerHTML =
        fieldRow('fuelType', 'Yakıt türü', '') +
        fieldRow('liters', 'Litre (fişteki birim)', 'L') +
        fieldRow('price', 'Birim fiyat (fişteki birim)', '₺/L') +
        fieldRow('total', 'Toplam Tutar', '₺') +
        fieldRow('date', 'Tarih', '') +
        fieldRow('time', 'Saat', '') +
        '<div class="text-[10px] text-slate-400 leading-relaxed">Fiş litre ve TL/L olarak okunur; dolum formuna aktarınca seçtiğiniz hacim birimine çevrilir.</div>';
    }
    const raw = $('ocr-raw-text');
    if (raw) raw.textContent = parsed.raw || '(metin bulunamadı)';
    const conf = $('ocr-confidence');
    if (conf) {
      const extra = parsed.correctedCount ? ` · ${parsed.correctedCount} alan çapraz hesapla düzeltildi` : '';
      const confidenceText = parsed.confidence != null ? `Metin OCR güveni: %${parsed.confidence}` : 'Metin OCR tamamlandı';
      const qrText = parsed.qrDetected ? ` · Karekod: ${parsed.qrVerifiedFields || 0} alan doğrulandı` : '';
      const checkText = parsed.numericCheck
        ? ` · Hesaplanan: ${formatReceiptAmount(parsed.numericCheck.calculatedTotal)} ₺ · Fark: ${formatReceiptAmount(parsed.numericCheck.difference)} ₺`
        : '';
      conf.textContent = `${parsed.stoppedEarly ? 'Erken durduruldu · ' : ''}${confidenceText}${qrText} · ${parsed.foundCount}/6 alan bulundu${checkText}${extra}`;
    }
    showResult();
    if (parsed.foundCount === 0) {
      setStatus('Fişten bilgi çıkarılamadı. Fotoğrafı daha net ve düz çekmeyi deneyin ya da bilgileri elle girin.', 'error');
    } else if (!parsed.consistent) {
      if (parsed.numericCheck) {
        setStatus(`Tutarları kontrol edin. Litre × birim fiyat ${formatReceiptAmount(parsed.numericCheck.calculatedTotal)} ₺; fişteki toplam ${formatReceiptAmount(parsed.numericCheck.printedTotal)} ₺. Fark ${formatReceiptAmount(parsed.numericCheck.difference)} ₺ (izin verilen en fazla 0,05 ₺).`, 'error');
      } else {
        setStatus('Alanlar bulundu ancak tutarların matematiksel kontrolü yapılamadı. Lütfen alanları kontrol edip onaylayın.', 'error');
      }
    } else {
      setStatus('Alanlar bulundu; hesaplanan ve fişteki toplam tutar 0,05 ₺ tolerans içinde. Yine de kontrol edip onaylayın.', 'ok');
    }
  }

  async function handleFile(file) {
    if (!file || state.busy) return;
    const generation = modalGeneration;
    $('ocr-scan-controls')?.classList.remove('hidden');
    $('ocr-finish-hint')?.classList.remove('hidden');
    const finishBtn = $('ocr-finish-btn');
    if (finishBtn) finishBtn.disabled = false;
    if (!/^image\//.test(file.type || '')) { setStatus('Lütfen bir görsel dosyası seçin.', 'error'); return; }
    const prev = $('ocr-preview');
    if (prev) {
      try { prev.src = URL.createObjectURL(file); prev.classList.remove('hidden'); } catch (e) {}
    }
    $('ocr-step-pick')?.classList.add('hidden');
    setStatus('');
    setProgress('Başlatılıyor', 0);
    try {
      const parsed = await recognizeFile(file);
      if (generation === modalGeneration) renderResult(parsed);
    } catch (err) {
      if (generation !== modalGeneration) return;
      if (!err || err.name !== 'OcrCancelled') console.error('OCR hatası:', err);
      hideProgress();
      showPicker();
      const input = $('ocr-file-input'); if (input) input.value = '';
      const camera = $('ocr-camera-input'); if (camera) camera.value = '';
      setStatus((err && err.message) ? err.message : 'Fiş okunamadı. Lütfen tekrar deneyin veya elle girin.', err && err.name === 'OcrCancelled' ? '' : 'error');
    }
  }

  function readField(key) {
    const el = $('ocr-f-' + key);
    if (!el) return null;
    const v = el.value.trim();
    if (!v) return null;
    if (key === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
    if (key === 'time') return /^\d{2}:\d{2}$/.test(v) ? v : null;
    if (key === 'fuelType') return REFUEL_FUEL_TYPES.includes(v) ? v : null;
    const n = parseTrNumber(v);
    return Number.isFinite(n) ? n : null;
  }

  function applyToRefuel() {
    const liters = readField('liters');
    const price = readField('price');
    const total = readField('total');
    const date = readField('date');
    const time = readField('time');
    const fuelType = readField('fuelType');
    if (!liters && !total) {
      setStatus('En az litre veya toplam tutar girilmeli.', 'error');
      return;
    }
    closeReceiptModal();
    if (typeof window.openRefuelModal === 'function') {
      window.openRefuelModal({ liters: liters || '', price: price || '', total: total || '', date: date || '', time: time || '', fuelType: fuelType || '' });
      if (date) {
        const d = $('refuel-date');
        if (d) d.value = date;
      }
      if (time) {
        const t = $('refuel-time');
        if (t) t.value = time;
      }
      if (fuelType) {
        const ft = $('refuel-type');
        if (ft && Array.from(ft.options).some(o => o.value === fuelType)) ft.value = fuelType;
      }
      // Birim fiyat boşsa toplam/litreden türet
      const priceEl = $('refuel-price');
      if (priceEl && !price && liters && total) priceEl.value = (total / liters).toFixed(2);
      if (typeof window.showToast === 'function') window.showToast('Fiş bilgileri aktarıldı — kontrol edip kaydedin');
    }
  }

  function openReceiptModal() {
    const modal = $('receipt-modal');
    if (!modal) return;
    modalGeneration++;
    modal.classList.remove('hidden');
    state.lastResult = null;
    setStatus('');
    showPicker();
    const prev = $('ocr-preview');
    if (prev) { prev.classList.add('hidden'); prev.removeAttribute('src'); }
    const input = $('ocr-file-input');
    if (input) input.value = '';
  }
  function closeReceiptModal() {
    modalGeneration++;
    cancelScan();
    const modal = $('receipt-modal');
    if (modal) modal.classList.add('hidden');
  }

  function toggleRaw() {
    const box = $('ocr-raw-box');
    if (box) box.classList.toggle('hidden');
  }

  // Motoru önceden indir (kullanıcı isterse)
  async function warmUp() {
    if (state.busy || state.warming) return;
    state.warming = true;
    $('ocr-scan-controls')?.classList.add('hidden');
    $('ocr-finish-hint')?.classList.add('hidden');
    try {
      setStatus('OCR motoru hazırlanıyor…');
      await ensureWorker();
      if (state.busy) return;
      hideProgress();
      setStatus('OCR hazır. Artık internet olmadan da fiş okuyabilirsiniz.', 'ok');
      if (typeof window.showToast === 'function') window.showToast('OCR motoru hazır ✓');
    } catch (err) {
      if (!state.busy) { hideProgress(); setStatus((err && err.message) || 'OCR motoru hazırlanamadı.', 'error'); }
    } finally { state.warming = false; }
  }

  // v11.2: Kamera mı var? Dokunmatik cihazlarda capture="environment" arka kamerayı açar.
  // Fare ile kullanılan masaüstünde capture yok sayılır; kamera düğmesi gizlenir.
  function cameraLikely() {
    try {
      if (navigator.maxTouchPoints > 0) return true;
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
      if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')) return true;
    } catch (e) {}
    return false;
  }

  function setupPickButtons() {
    const camLabel = $('ocr-camera-label');
    const camHint = $('ocr-camera-hint');
    const galleryLabel = $('ocr-gallery-label');
    const hasCam = cameraLikely();
    if (camLabel) camLabel.classList.toggle('hidden', !hasCam);
    if (camHint) camHint.classList.toggle('hidden', !hasCam);
    if (galleryLabel && !hasCam) {
      // Tek seçenek kaldığında galeri düğmesi ana düğme görünümünü alır
      galleryLabel.classList.remove('bg-white', 'border', 'border-slate-200', 'text-slate-700');
      galleryLabel.classList.add('bg-slate-800', 'text-white', 'shadow');
    }
    const photoCam = document.getElementById('refuel-photo-camera-label');
    if (photoCam) photoCam.classList.toggle('hidden', !hasCam);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const input = $('ocr-file-input');
    if (input) input.addEventListener('change', e => handleFile(e.target.files && e.target.files[0]));
    const cam = $('ocr-camera-input');
    if (cam) cam.addEventListener('change', e => handleFile(e.target.files && e.target.files[0]));
    setupPickButtons();
    $('ocr-cancel-btn')?.addEventListener('click', cancelScan);
    $('ocr-finish-btn')?.addEventListener('click', finishEarly);
    $('ocr-apply-btn')?.addEventListener('click', applyToRefuel);
    $('ocr-retry-btn')?.addEventListener('click', () => {
      state.lastResult = null; showPicker(); setStatus('');
      const i = $('ocr-file-input'); if (i) i.value = '';
      const c = $('ocr-camera-input'); if (c) c.value = '';
    });
    $('ocr-raw-btn')?.addEventListener('click', toggleRaw);
    $('ocr-warmup-btn')?.addEventListener('click', warmUp);
  });

  window.YakitOCR = {
    mergeResults, fieldConfidence, attachFieldConfidence, numericConsistency, countPrintedTotalEvidence, applyPrintedTotalEvidence, needsNumericConfidencePass, refreshNumericConsistency, shouldReplaceWithCrop, shouldReplaceNumericWithCrop,
    parseReceipt, parseReceiptQrPayload, decodeReceiptQr, applyReceiptQr, formatReceiptAmount, parseTrNumber, parseTrNumberCandidates, extractDate,
    extractFuelType, extractTime, normalizeTime, parseTsvRows, verifyTimeWithCrop,
    verifyNumericCrops, cropRecognize, parseNumericCropValue, findQtyPriceWord, findTotalAmountWord, expandWordRect, shouldAcceptPriceCrop, groupLines, reconcileNumeric,
    REFUEL_FUEL_TYPES,
    recognizeFile, ensureWorker, terminate, warmUp, cancelScan, finishEarly,
    openReceiptModal, closeReceiptModal, applyToRefuel, handleFile, consumeShared,
    cameraLikely, setupPickButtons,
    state, preprocessImage, pickAlternative
  };

  // Eski çağrı adları index.html içinde kullanılıyor
  window.openReceiptModal = openReceiptModal;
  // v11.1: "Paylaş → Oktanote" ile gelen fotoğrafı bir kez oku ve sil.
  async function consumeShared() {
    if (!/[?&]shared=1/.test(location.search || '')) return false;
    try {
      if (window.history && history.replaceState) {
        history.replaceState(null, '', location.pathname);
      }
      if (!window.caches) return false;
      const cache = await caches.open('yakit-takip-share');
      const res = await cache.match('./__shared_receipt__');
      if (!res) return false;
      const sharedAt = Number(res.headers.get('X-Shared-At'));
      const age = Date.now() - sharedAt;
      if (!sharedAt || age < 0 || age > 24 * 60 * 60 * 1000) { await cache.delete('./__shared_receipt__'); return false; }
      const blob = await res.blob();
      const name = decodeURIComponent(res.headers.get('X-File-Name') || 'fis.jpg');
      await cache.delete('./__shared_receipt__');
      const file = new File([blob], name, { type: blob.type || 'image/jpeg' });
      openReceiptModal();
      await handleFile(file);
      return true;
    } catch (e) {
      console.warn('Paylaşılan fiş okunamadı:', e);
      return false;
    }
  }

  window.processReceiptScan = function (e) { handleFile(e && e.target && e.target.files && e.target.files[0]); };
})();
