# Oktanote — Derinlemesine İnceleme Raporu

**Tarih:** 12 Aralık 2026
**İnceleme kapsamı:** 67 dosya (≈10.600 satır JS, 4.514 satır `index.html`, 233 KB HTML + 164 KB satır içi script), Supabase şeması, CI, PWA/service worker, belgeler
**Yöntem:** Statik analiz + `node ci/check.mjs` (232 PASS) + jsdom ile uygulamayı gerçekten yükleyip 13 ekranı ve tüm modalleri gezme (runtime hata: 0) + saat dilimi / tarih sınır durumları için ayrı test koşuları

> Not: Bu rapor inceleme amaçlıdır; kodu **değiştirmedim**. Hiçbir dosya silinmedi/taşınmadı. Aşağıdaki maddeler önem sırasına göre gruplanmıştır.

---

## 0) Genel değerlendirme (özet)

Uygulamanın **mühendislik kalitesi yaşına göre belirgin şekilde yüksek**: XSS kaçışı disiplinli, özel tarih yardımcıları (`toDateKey`/`parseDateKey`) doğru yazılmış, yerel kayıt kurtarma koruması var, ayar yazımları geri alınabilir (transactional), yedek doğrulaması ve SHA-256 kontrolü var, OCR akışı çok geçişli ve test edilmiş, RLS politikaları ve `security definer`/`search_path` hijyeni yerinde, CI bağımlılıksız ve kapsamlı.

Buna karşılık **bakım/borç tarafı ciddi biçimde birikmiş**:
- 4 farklı "sürüm gerçeği" var (12.9.28 / 12.1.0 / 12.0.1 / 11.4.1) ve 23 dosya başlığında v11.3–v11.5 yazıyor.
- Çok sayıda modül "ben yaptım" diyor ama arayüzden çağrılmıyor ya da tersi.
- Aynı tarih problemi bazı dosyalarda çözülmüş, bazılarında **hâlâ canlı** (bütçe/toplu gider/GPS/CSV).
- Kullanıcıya **yanlış bilgi veren** metinler var (gizlilik politikası "hesap yok" diyor, uygulamada e-posta hesabı var).
- Üretilmiş `tailwind.css` ile HTML'deki `class`lar uyuşmuyor; 20+ sınıf hiç tanımlı değil.

---

## 1) ✅ SİLİNMESİ GEREKENLER

### 1.1 Ölü testler ve ölü kod
| # | Yer | Sorun | Öneri |
|---|-----|-------|-------|
| 1 | `ci/check.mjs:639` | `process.exit(fail ? 1 : 0);` çağrısı dosyanın **ortasında**; sonrasındaki iki test (`reset uses stable shared empty vehicle ID`, `reset preserves cloud sync baselines…`) **hiç çalışmıyor**. CI yeşil görünse de bu iki regresyon testi sahte güven veriyor. | `process.exit`'i dosyanın en sonuna taşı; iki testi de çalıştığını doğrulayacak şekilde geri getir. |
| 2 | `ocr.js` (~1690–1740) | `let mergedSoFar`, `let m2`, `let m3` sırasıyla `const weak`, `const stillWeak`, `const weak5` için kullanılıyor ama **hiçbir yerde tekrar kullanılmıyor**; 3 fazladan `mergeResults()` çağrısı (her biri binlerce satır metin üzerinde) tamamen israf. | `mergedSoFar/m2/m3` değişkenlerini kaldır, `const weak = !mergedSoFar…` yerine `mergeResults(passes)` tek sefer hesaplanıp yeniden kullanılmalı. |
| 3 | `secure-backup.js` (108 satır, tamamı) | `window.YakitSecureBackup` **hiçbir yerden çağrılmıyor** (0 referans). UI'dan kaldırılmış (v11.5.1 "şifreli yedek seçeneği kaldırıldı") ama dosya duruyor. | Ya sil, ya Ayarlar → Yedekler'e geri bağla. README/KURULUM ile çelişki de böylece kalkar. |
| 4 | `index.html:733` "Varsayılan Verilere Sıfırla" | `resetDemoData()` adı "demo" diyor ama artık demo **yüklemiyor**; aksine her şeyi silip boş "Aracım" bırakıyor. Ayrıca `i18n.js:313` hâlâ *"Tüm kayıtlarınız silinip varsayılan demo verileri yüklenecek"* diyor. Kullanıcıyı yanıltan, tehlikeli bir metin. | Etiketi "Tüm verileri sıfırla" yap, i18n metnini düzelt. İşlevi Ayarlar → Yedekler'deki "Tüm verileri sıfırla" ile **aynı yere** taşı (şu an iki ayrı giriş var). |
| 5 | `index.html:1562–1582` `defaultState` | İçinde **sahte demo kaydı** var: "Toyota Corolla" (7778 km) + "Shell - Atatürk Bulvarı" dolumu (`id:'r1'`). İlk açılışta kullanıcı sahte bir araca ve sahte bir doluma sahip oluyor; README "demo verisi yüklemez" dese de **ilk kurulumda yüklüyor**. | `defaultState`'i boş `vehicles: [{id: emptyVehicleId, name:'Aracım', …}]` + boş listeler yap (reset akışıyla aynı kimlik). |
| 6 | `oktanote-ui.js` + `a11y.js:31–33` | `edit-vehicle-modal`, `expense-modal`, `trip-modal` için `hide: true` işaretlenmiş; Esc basıldığında yalnızca `hidden` sınıfı ekleniyor, **temizlik (input/görsel/URL cache) yapılmıyor**. | Bu üç modal için `close:` eylemi (`closeExpenseModal` vb.) bağla veya `hide` davranışına "temizle" kancası ekle. |
| 7 | `serve.py:32` | Çıktı: `Yakıt Takip v7 → http://localhost:8080` — proje adı Okta**n**ote ama eski "Yakıt Takip" adı ve v7 kalmış. | Metni `Oktanote → …` yap. |
| 8 | Eski sürüm günlükleri | `README.md` içinde **20 başlık** (v11.4 → v12.1) üst üste; `KURULUM.txt` v12.0.1'de başlıyor; `LICENSES.txt`'te Supabase **hiç yok** (sadece Leaflet/Inter/FA/Tesseract/Open-Meteo/Photon/OSM var). | README'yi "son sürüm + kısa geçmiş" olarak sadeleştir; eski sürüm notlarını `CHANGELOG.md`'ye taşı; `LICENSES.txt`'e Supabase JS + Supabase (self-hosted değil) atfı ekle. |
| 9 | `README.md:112`, `KURULUM.txt:53,69` | Depo adı `ozzkkk/OktaNote-v11.4.1` yazıyor; gerçek depo `ozzkkk/Oktanote`. PR #1 linki de eski. | Gerçek depo ve PR akışıyla güncelle. |
| 10 | `README.md` "v11.5 test durumu" | "Bu dalda testler tamamlanmadan sürüm yayınlanmış sayılmaz… v11.5 henüz test aşamasındadır" — uygulama artık 12.9.28 ve yayında. Yanlış durum bilgisi. | Bölümü sil veya güncel test durumuyla değiştir. |

### 1.2 Dokümantasyon içi çelişkiler (silinmeli/düzeltilmeli)
- `supabase/README.md`: *"app sync behavior (v12.4.0)"*, *"Sync remains manually initiated; it does not run in the background"*, *"Photo deletion propagation … intentionally not enabled yet"*. Gerçek: `index.html` `autoSync('startup')` + `syncBeforeExit()` çalıştırıyor, `sync.js` fotoğraf tombstone'larını (silme yayılımı) uyguluyor. **Üç madde de yanlış.**
- `MARKA-VE-HUKUK.md`: hâlâ "(v11.4)" başlıklı; marka riski notları güncel ama hukuki metinlerdeki hesap/bulut ifadeleriyle birlikte gözden geçirilmeli.

---

## 2) 🔴 DÜZELTİLMESİ GEREKENLER — Kritik / Yüksek

### 2.1 Kullanıcıya yanlış bilgi veren hukuki metinler (KVKK açısından riskli)
| # | Yer | Sorun |
|---|-----|-------|
| 11 | `legal.js:41` | *"Hesap açma, abonelik veya ödeme gerektirmez"* — uygulamada **Supabase e-posta/şifre hesabı** var (v12.1). |
| 12 | `legal.js:58` | *"Geliştiricinin bir sunucusu, veritabanı veya kullanıcı hesabı sistemi yoktur."* — Supabase projesi (`rhlfazkfadenjyvlpika.supabase.co`), `user_records`, `user_photos`, private storage bucket ve Edge Function **var**. |
| 13 | `legal.js:197` | *"Uygulamada kullanıcı hesabı, oturum açma, analitik, reklam veya izleme kodu yoktur."* — oturum açma var. |
| 14 | `legal.js:256` | *"Uygulamanın sunucusu olmadığı için zaten hiçbir kullanıcı verisi toplanmaz."* — bulut senkronizasyonu açıksa toplanır. |
| 15 | `legal.js:584` | *"İsterseniz 'Şifreli yedek al' ile dosyayı parola ile şifreleyebilirsiniz"* — bu özellik arayüzden kaldırıldı (bkz. madde 3). |
| 16 | `legal.js` sürüm geçmişi | Son kayıt **v11.7.0**; v11.8–v12.9 arası hiç yok. Ama uygulama 12.9.28. Sürüm geçmişi 7 major sürüm geride. |

**Öneri:** Gizlilik politikası/KVKK aydınlatma metni, hesap + opsiyonel bulut senkronizasyonu + Supabase (veri işleyen, yurt dışı aktarım) + silme hakkı (Edge Function) gerçeğine göre **yeniden yazılmalı**. Bu, yayın öncesi *bloklayıcı* bir maddedir.

### 2.2 Tarih/saat dilimi hataları (Türkiye UTC+3'te gün kayması)
Uygulamanın ana dosyası bu problemi doğru çözmüş (`toDateKey`, `parseDateKey`, `notify.js` 12.0.0'da düzeltilmiş) ama **4 modül hâlâ `toISOString().slice(0,10)`** kullanıyor. Bu, UTC gece yarısı ile yerel gece yarısı arasında **bir gün önceye** kayıyor.

| # | Yer | Sorun | Doğrulanmış etki |
|---|-----|-------|------------------|
| 17 | `budget.js:10` | `today() = new Date().toISOString().slice(0,10)` | 00:00–02:59 arasında "bu ayın harcaması" **önceki günü** sayar; ayın 1'i ise **önceki aya** düşer → bütçe yüzdesi ve "%90/%100 uyarı" bildirimleri yanlış. |
| 18 | `budget.js:11-18` `addMonths()` | Ay ekleme `toISOString()` ile birleşiyor | **Kanıtlandı (TZ=Europe/Istanbul):** `addMonths('2026-12-01',1)` → `2026-12-31` (beklenen `2027-01-01`); `addMonths('2026-01-15',1)` → **`2026-02-14`**; 12 aylık zincir her adımda 1 gün geri kayıyor (`2027-04-25`…). Tekrarlayan giderler **her ay bir gün erken** ve yanlış tarihte oluşuyor. |
| 19 | `gps.js:83-84` | `startDate`/`endDate` `toISOString()`; ama `startTime`/`endTime` `toTimeString()` (yerel) | Gece 00:00–02:59 arası biten gezide **tarih bir gün geri, saat yerel** → tutarsız kayıt; istatistiklerde gün yanlış. |
| 20 | `csv-import.js:22` | Fallback `new Date(s).toISOString().slice(0,10)` | Tanınmayan biçimdeki tarihler bir gün geri aktarılabilir. (Birincil formatlar doğru.) |
| 21 | `notify.js:23` | `/^\\\\d{4}-\\\\d{2}-\\\\d{2}$/` | **Fazla kaçış**: `\\d` (literal ters bölü + d) aranıyor, asla eşleşmiyor. Kanıt: `TZ=America/New_York`'ta `dateKey('2026-12-01')` → **`2026-11-30`**. `daysBetween` sonuçları tesadüfen doğru (12:00 hilesi) ama `dateKey()` API'si negatif UTC ofsetlerde yanlış. Guard mantığının parçası olduğu için düzeltilmeli: `/^\d{4}-\d{2}-\d{2}$/`. |

**Öneri:** Tüm modüller için tek bir `OktanoteDate` yardımcı modülü (`toDateKey`, `parseDateKey`, `addMonths`, `todayKey`, `daysBetween`) çıkar; `toISOString().slice(0,10)` kullanımını CI'da **yasakla** (grep tabanlı kural).

### 2.3 Tailwind çıktısı ile HTML uyuşmuyor → görsel bozulma
`tailwind.css` derlenmiş ama sonradan eklenen sınıflar **yeniden derlenmemiş**. Üretimde tanımsız (dolayısıyla etkisiz) sınıflar:

| # | Sınıf | Nerede | Sonuç |
|---|-------|--------|-------|
| 22 | `z-[56]` | `oktanote-ui.js:10` (`OktanoteUI`'nin ürettiği **tüm** modaller) | Modallerin z-index'i yok → sayfa içeriğinin altında kalabilir; `oktanote-ui` ile açılan 8+ modal (bütçe, tekrarlayan gider, CSV, istasyon, şifreli yedek, modal başlıkları) **bozuk açılır**. |
| 23 | `z-[100]` | `index.html:945` (`refuel-photo-viewer`), `pwa.js:178` (güncelleme penceresi) | Fotoğraf tam ekran görüntüleyici ve güncelleme penceresi diğer katmanların altında kalır. |
| 24 | `inline-flex`, `mr-2`, `pr-20`, `inset-y-0`, `my-auto`, `mt-1.5`, `ml-4`, `pl-3`, `pr-2`, `top-4`, `h-11`, `border-l`, `col-span-2`, `justify-end`, `mt-1.5`, `bg-white/15`, `bg-black/90`, `bg-slate-950/80`, `border-dashed`, `border-emerald-100`, `border-rose-100`, `border-amber-100`, `text-emerald-500/800`, `bg-emerald-600`, `accent-rose-600`, `rounded-t-2xl`, `rounded-sm`, `text-amber-800`, `transition-transform`, `max-w-full`, `min-w-[76px]` | `index.html`, `auth.js`, `settings-ui.js`, `advanced-reports.js` | Buton hizaları, kart kenarlıkları, "Göster" düğmesinin konumu, yetki etiketleri, fotoğraf görüntüleyici arka planı vb. **stilsiz** kalır. |
| 25 | `no-scrollbar` (16 kullanım), `tabular-nums`, `drawer-panel`, `sheet-panel`, `nav-btn`, `nav-pill`, `st-toggle`, `yt-dot`, `app-shell` | HTML/JS | **Hiçbir CSS dosyasında tanımı yok** — ya silinmeli ya stilleri yazılmalı. `no-scrollbar` özellikle mobilde kaydırma çubuğunun görünmesine yol açar. |

**Öneri:** Tailwind derlemesini CI'a dahil et (`tailwindcss -i src.css -o tailwind.css --minify` + `--content` taraması) veya bu 20–30 sınıfı `pwa.css`'e elle ekle. **En azından `z-[56]` ve `z-[100]` acil.**

### 2.4 Yerel ayar kaydının sessizce kullanılmaması
| # | Yer | Sorun |
|---|-----|-------|
| 26 | `settings-ui.js:450–457` | Dil seçiminde `if (window.YakitI18n.setLang) setLang(v); else S.set('language', v)` — `setLang` zaten `YakitSettings.set('language')` çağırıyor, sorun yok gibi görünse de; `S.set` **başarısız olduğunda** (kota/özel mod) hiçbir hata gösterilmiyor; kullanıcı "Dil güncellendi" görüyor ama ayar kalıcı olmuyor. `settings-ui` genelinde `S.set()` dönüş değeri çoğu yerde kontrol edilmiyor (bkz. madde 27). |
| 27 | `budget.js:64-66`, `budget.js:90-92`, `csv-import.js`, `gps.js` | `save()` / `window.saveState()` dönüşü **kontrol edilmiyor**: `s.budgets[v.id] = val; save(); repaint(); toast('Bütçe güncellendi')`. Depolama dolarsa kullanıcıya **"güncellendi"** deniyor, oysa kaydedilmedi. v11.9.0 tam olarak bunu düzeltmek için çıkmış ama yeni modüller atlanmış. |
| 28 | `settings.js` / `theme.js` | Tema `theme.js` içinde ham `localStorage` ile okunuyor, diğer tüm ayarlar `settings.js` üzerinden. İki ayrı yazma yolu → birinde hata olursa tema ile diğer ayarlar tutarsız kalabilir. `theme.js` `YakitSettings.set`'e delege etmeli. |

### 2.5 Güvenlik başlıkları ve CSP yok
| # | Yer | Sorun |
|---|-----|-------|
| 29 | `netlify.toml`, GitHub Pages | `Content-Security-Policy` **yok**, `X-Frame-Options` yok, `Permissions-Policy` yok, HSTS yok. Uygulama `cdn.jsdelivr.net`'ten Supabase SDK'sını **dinamik olarak** yüklüyor (`auth.js:10,36-55`). CSP olmadığı için herhangi bir XSS (veya ele geçirilmiş bir CDN yanıtı) doğrudan oturum token'ına erişebilir. |
| 30 | `auth.js` | Supabase SDK **sürüm sabitlenmiş** (`@2.117.2`) ama **SRI (integrity) yok**. `auth.js:39-48` script'i elle enjekte ediyor. En azından `script.integrity` + `crossOrigin='anonymous'` veya SDK'yı repoya al (çevrimdışı PWA ile de tutarlı olur). |

**Öneri (netlify.toml'a):**
```
Content-Security-Policy = "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; connect-src 'self' https://*.supabase.co https://photon.komoot.io https://api.open-meteo.com https://tile.openstreetmap.org; img-src 'self' data: blob: https://*.tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-ancestors 'none'"
Permissions-Policy = "geolocation=(self), camera=(self)"
X-Frame-Options = "DENY"
Strict-Transport-Security = "max-age=31536000; includeSubDomains"
```
(`'unsafe-inline'` şimdilik gerekli: `index.html` içinde 164 KB satır içi script ve çok sayıda `onclick=` var — bkz. madde 41.)

### 2.6 PWA / service worker
| # | Yer | Sorun |
|---|-----|-------|
| 31 | `sw.js:96-99` | `activate` içinde **`SHARE_CACHE` (`yakit-takip-share`) silinmiyor**; "paylaşılan fiş" görseli tarayıcıda süresiz kalıyor (gizlilik). `CACHE_PREFIX` kontrolüne takılmıyor ama hiçbir yerde de temizlenmiyor. |
| 32 | `sw.js` (tamamı) | **`notificationclick` handler yok**, `showNotification` yok. Uygulama bildirimleri yalnızca sayfa açıkken `new Notification()` ile gösteriyor. Kapalıyken hatırlatma **yok** (README'de "yerel bildirimler" deniyor, beklenti yanlış). |
| 33 | `notify.js:42` | `new Notification()` mobil Chrome'da (Android) çoğu sürümde **çalışmaz/atılır**; kalıcı bildirim için `ServiceWorkerRegistration.showNotification()` gerekir. |
| 34 | `sw.js:8` + `pwa.js` | `install`'da `Promise.all(APP_SHELL.map(fetch(cache:'reload')))` — 48 dosya paralel indiriliyor. Tek bir dosya 404/timeout olursa **tüm kurulum başarısız** olur ve kullanıcı çevrimdışı desteğini kaybeder; `skipWaiting` de yok, bu yüzden eski SW günlerce aktif kalabilir. Kısmi başarıya izin verilmeli (`Promise.allSettled`) veya dosyalar sıralı/tekrar denenmeli. |

---

## 3) 🟠 DÜZELTİLMESİ GEREKENLER — Orta

| # | Yer | Sorun | Öneri |
|---|-----|-------|-------|
| 35 | `index.html` `renderAll` | `renderAll()` **tüm ekranı** yeniden çiziyor (13 görünüm, grafikler, listeler, raporlar). Her kayıt işleminden sonra ve her `saveState()` sonrası çağrılıyor. Zaten `setInterval`/`renderPanel` gibi döngüler de var (`weather` 1 sn'de bir). | Değişen bölümü hedefleyen `renderSection(name)` fonksiyonlarına ayır; `switchView` sırasında yalnızca görünür ekranı çiz. |
| 36 | `index.html` 4.514 satır | 164 KB satır içi script, 8.000+ satır aralığında tek `function` bloğu; test/servis edilebilirlik düşük. | `app.js`'e çıkar (en azından `state`, `render`, `refuel`, `vehicle`, `station` gruplarına). SW `APP_SHELL`'e ekle. |
| 37 | `settings-ui.js` + `index.html` + `budget.js` | Bütçe ayarı, tekrarlayan giderler ve sıfırlama **iki yerden** çağrılabiliyor (Ayarlar ve menü `YakitBudget.openSettings()` / `resetDemoData`). | Tek bir yere topla; menüdeki yinelenen kısayolları kaldır. |
| 38 | `i18n.js` | İngilizce sözlük uygulamanın **~%40'ını** kapsamıyor: `auth.js` %100, `sync.js` %100, `legal.js` %98, `contact.js` %100, `advanced-reports.js` %100, `notify.js` %100, `secure-backup.js` %100, `budget.js` %100 Türkçe kalıyor. Ayrıca `DICT` koddaki dizelerle elle hizalanıyor → **test yok**. | Ya `en` dil seçeneğini "beta" olarak işaretle, ya eksik anahtarları ekle. `ci/check.mjs`'e "kritik dizeler DICT'te var mı" testi ekle. |
| 39 | `i18n.js` + `charted` | `theme.css` `!important` ile her şeyi eziyor, ama grafikler (`charts.js:86–92`) `stroke="#e2e8f0"`, `fill="#94a3b8"` **sabit** renk kullanıyor → koyu temada grid/etiketler soluk/okunmaz. `theme.css`'te sadece `svg text` düzeltilmiş. | Grafik renklerini `getComputedStyle`/CSS değişkeni (`--chart-grid`) üzerinden oku. |
| 40 | `theme.css` | 97 `bg-white`, 108 `bg-slate-50` **sabit açık renk**; `dark:` sınıfı hiç kullanılmıyor (0). Koyu tema `!important` ile sahte olarak "boyanıyor". Yeni eklenen her katman (modaller, `OktanoteUI`, `pwa.js` penceresi, `a11y` skip link) koyu temada kırılmaya aday. | Ya gerçek `dark:` sınıflarına geç, ya `theme.css`'e `data-theme=dark` için eksik bileşen sınıflarını ekle + görsel regresyon testi. |
| 41 | `index.html` + modüller | 16+ `innerHTML` bloğu, `onclick="..."` satır içi handler'lar, `eval`-benzeri kod yok (iyi) ama CSP'yi sıkılaştırmayı engelliyor. | Event delegation'a geç (zaten `pwa.js`/`settings-ui.js` yapıyor); inline `onclick`'leri `data-action`'a çevir. |
| 42 | `index.html:2927` + `2914` + `2934` | Hava durumu seçicisinin varsayılanı `Güneşli` + `18°C`; kullanıcı hiç dokunmasa bile kayda `weather: "Güneşli · 18°C"` yazılıyor. Yani **veri uyduruluyor** ve raporda gerçek gibi görünüyor. | Varsayılanı "Belirtilmedi" yap; seçilmezse `weather` alanını boş bırak (görüntüleme zaten `r.weather ?` ile korumalı). |
| 43 | `index.html:2927` + `stations.js:15` | İstasyon seçilmezse `station: 'Belirtilmedi'` **veri olarak** kaydediliyor; `stations.js` fiyat karşılaştırmasında `'Belirtilmedi'` adlı sahte bir "istasyon" satırı oluşabilir (filtre yalnızca boş string'i atıyor). | Kaydetmede boş bırak, gösterimde `|| 'Belirtilmedi'` kullan (zaten öyle). |
| 44 | `settings-ui.js` (durum çubuğu) | `S.set()` dönüşü kontrol edilmiyor; ayar kaydı başarısız olduğunda kullanıcıya bilgi verilmiyor (v11.9.0 ile çelişki). | `settings-ui` içindeki tüm `S.set` çağrılarını `if (!S.set(...)) toast(hata)` ile sar. |
| 45 | `index.html:1672` `resetDemoData` | `YakitSettings.resetAllData()` **await edilmiyor** (`.catch` var, iyi) ama `idbClearPhotos()` de await edilmiyor; `saveState()` sonrası `renderAll()` çağrılıyor. Sıra garantisi yok; hızlı art arda sıfırlama yarış koşulu üretebilir. | `async` yap, `await` zinciri kur. |
| 46 | `index.html` `saveRefuel` | `station: selectedStationName \|\| 'Belirtilmedi'` → "Belirtilmedi" gerçek bir istasyon adı gibi kaydediliyor; düzenleme ekranında `record.station !== 'Belirtilmedi'` özel kontrolü var (kırılgan). | Yeni kayıtlarda `''` kullan; eski kayıtlar için göç (migration) yaz. |
| 47 | `budget.js:10` + `maintenance.js:41` + `advanced-reports.js:5` | Üç ayrı `todayKey`/`today`/`localKey` uygulaması; ikisi doğru, biri (budget) yanlış. | Tek yardımcı modül (bkz. 2.2). |
| 48 | `esc()` fonksiyonu | **11 ayrı dosyada** aynı kaçış fonksiyonu kopyalanmış (`index.html`, `auth.js`, `browse.js`, `charts.js`, `contact.js`, `legal.js`, `maintenance.js`, `ocr.js`, `oktanote-ui.js`, `settings-ui.js`, `sync.js`). `escapeHtml` de 3 yerde. | `OktanoteUI.esc`'e birleştir; tek kaynak. |
| 49 | `ocr.js` | 5 geçişli OCR pipeline (her geçişte `recognize` + `parseReceipt` + TSV + crop doğrulama) mobilde **dakikalarca** sürebilir; `state.busy` kilidi iyi ama iptal (abort) yok. | Geçişleri kullanıcıya "yeterli" seviyede durdur (zaten `needsNumericConfidencePass` var), iptal düğmesi ekle. |
| 50 | `supabase/functions/delete-account/index.ts` | `Access-Control-Allow-Origin: "*"` — JWT ile korunuyor, ama `*` yerine uygulama origin'i yazılmalı. Ayrıca bucket temizliği `for(;;)` döngüsünde 1000'lik sayfalarla; `list` API'sinde `offset` yoksa sonsuz döngü riski var (kod her turda `offset:0` kullanıyor, silinenler listeden çıkıyor — doğru ama yorumda belirtilmeli). | `ALLOWED_ORIGIN` secret'ı ekle; sonsuz döngüye sert üst sınır (`max 50 iterations`). |
| 51 | `auth.js` | `detectSessionInUrl: true` + `emailRedirectTo: window.location.origin + window.location.pathname` — GitHub Pages alt yolunda (`/Oktanote/`) doğru görünüyor. Ancak **şifre sıfırlama** sonrası `recoveryMode` yalnızca `PASSWORD_RECOVERY` olayına bağlı; sayfa yenilenirse mod kaybolur ve kullanıcı normal giriş ekranına düşer. | `recoveryMode`'u URL hash'inden (`type=recovery`) de oku. |
| 52 | `auth.js:20` `esc()` | `String(value || '').replace(/[&<>"']/g, '')` — bu **kaçış değil, silme**! `<script>` → `script`. `OktanoteUI` yoksa XSS'e açık (düşük olasılık ama hatalı desen). | `OktanoteUI.esc`'e bağımlı olmadan doğru kaçış uygula. |
| 53 | `sync.js` | 623 satırda senkronizasyon + çakışma çözümü + fotoğraf hash + tombstone + baseline — tek dosya. Testleri yalnızca regex tabanlı (madde 54). | Mantığı saf fonksiyonlara ayır (`planSync`, `detectConflicts`), böylece birim testi yazılabilsin. |
| 54 | `ci/check.mjs` | 203 `ok()` çağrısının **~%48'i** yalnızca kaynak metninde string/regex arıyor (`ok('...', src.includes("..."))`). Bu testler **davranışı** değil **yazımı** doğruluyor; kod biçimlendirilirse kırılır, mantık bozulsa geçer. Ayrıca sürüm numaraları teste gömülü (`appVer === '12.9.28'`), her sürümde elle güncelleme gerekiyor. | Davranış testlerini (data-safety, settings, notify, OCR — bunlar iyi) koru; metin testlerini azalt. Sürüm kontrolünü "app == sw prefix" gibi türetilmiş kurala çevir. |
| 55 | Genel | `.gitignore` **yok**. `node_modules`, `package.json` gibi geçici dosyalar (ben de test için oluşturdum, temizledim) kolayca repoya girebilir. | `.gitignore` ekle (`node_modules/`, `*.log`, `.DS_Store`, test çıktıları). |
| 56 | `index.html` | `<noscript>` **yok**. JS kapalıysa tamamen boş beyaz sayfa. | Kısa bir `<noscript>` uyarısı ekle. |
| 57 | `contact.js:14` | İletişim e-postası `o.elver@gmail.com` koda gömülü (spam botlarına açık). `legal.js`'te de aynı adres geçiyor. | Obfuscate et veya bir form servisi kullan (yine de "sunucuya gitmiyor" iddiası korunacaksa `mailto:` kalabilir). |

---

## 4) 🟡 İYİLEŞTİRME / TEKNİK BORÇ

| # | Konu | Not |
|---|------|-----|
| 58 | **Sürüm kaosu** | `settings.js APP_VERSION = '12.9.28'`; `README` v12.1.0; `KURULUM` v12.0.1; `sw.js` başlığı v11.4.1; `pwa.css` v11.3; 23 modül başlığı v11.3–v11.5; `supabase/README` v12.4.0; `legal.js` sürüm geçmişi v11.7.0'da bitiyor. Tek bir `version.json` + tüm başlıkları ondan üret. |
| 59 | **Yinelenen yardımcılar** | `today` 5 dosyada, `num` 6, `esc` 11, `pad` 3, `daysBetween` 2, `addMonths` 2, `fmtDate/money` 2'şer. |
| 60 | **`tailwind.css` kaynağı yok** | 25 KB minify edilmiş CSS; `tailwind.config`/giriş CSS dosyası repoda yok → **yeniden derlenemez**. Yeni sınıf eklemek imkânsız hale gelmiş (madde 2.3'ün kök nedeni). Kaynak `styles/src.css` + `tailwind.config.js` ekle. |
| 61 | **İlk yükleme boyutu** | APP_SHELL 48 dosya ≈ **1,4 MB** (+ index.html 277 KB). Mobil 3G'de ilk açılış yavaş. |
| 62 | **Toplam depo 7,3 MB** | `tur.traineddata.gz` 2 MB + `tesseract-core-simd-lstm.wasm.js` 3,9 MB + `leaflet.js` 147 KB — hepsi Git'te. Git LFS veya release asset'e taşınabilir (GH Pages ile uyum dikkate alınarak). |
| 63 | **OCR 5,8 MB talep üzerine** | İyi tasarlanmış (OCR_VERSION 6.0.0 sabit), ama kullanıcıya "hazır mı" durumu net gösterilmeli; `PRECACHE_OCR` mesajı var, UI'da kontrol edilmeli. |
| 64 | **`simd` zorunluluğu** | `ocr.js:ensureWorker` — SIMD yoksa OCR tamamen devre dışı, sadece elle giriş. Eski cihazlarda beklenti yönetimi (UI'da önceden kontrol) yok. |
| 65 | **Erişilebilirlik** | `a11y.js` iyi (role=dialog, focus trap, Esc, skip link, aria-live). Eksikler: `aria-current` yok (aktif menü), `role="tablist"` yok (istatistik sekmeleri), tablo başlıkları (`<th scope>`) elle yazılmamış, `index.html` satır içi `onclick`'ler klavye ile çalışmıyor. |
| 66 | **`manifest.webmanifest`** | `share_target` + `shortcuts` var (iyi). Ancak `screenshots` dosyaları **gerçek uygulamadan** mı emin olunmalı; `sizes` doğru (390x844, 1280x900). `id: "./"` göreli — Chrome'da çalışır, Safari'de sorun çıkarabilir. |
| 67 | **`netlify.toml` ile GitHub Pages çelişkisi** | Proje GitHub Pages ile yayınlanıyor (deploy.yml) ama `netlify.toml`'daki **kritik MIME/Cache başlıkları** (özellikle `tur.traineddata.gz` için `Content-Encoding: identity`) yalnızca Netlify'da geçerli. GitHub Pages bu başlıkları **veremez** → OCR `.gz` dosyası tarayıcı tarafından otomatik açılabilir ve **çift açma hatası** oluşabilir. Bu, canlı ortamda OCR'ı kırabilecek gerçek bir risktir. | GitHub Pages'te `.gz` MIME sorununu test et; gerekirse dosyayı `.bin`/`.dat` olarak yeniden adlandır ve `gzip: true` yerine açık yolu kullan. |
| 68 | **`share_target` POST → SW** | `sw.js` POST'u yakalıyor, iyi. Ancak `SHARE_CACHE` temizlenmediği için (madde 31) paylaşılan fiş görseli kalıcı kalır. |
| 69 | **`pwa.js` güncelleme akışı** | `applyUpdate` `SKIP_WAITING` gönderiyor, `controllerchange` dinliyor (iyi). Ama `skipWaiting` **yalnızca kullanıcı tıklarsa**; otomatik güncelleme yok. Bu bilinçli bir tercih olabilir, README'de belirtilmeli. |
| 70 | **Veri göçü yok** | `defaultState` `station:'Belirtilmedi'`, `weather:'Güneşli · 19°C'` gibi eski kayıtlar için göç yok; `vehicles` alanları (`icon`, `color`) `loadState`'te varsayılanla dolduruluyor (iyi) ama `refuels` içindeki `station/weather` temizlenmiyor. |
| 71 | **`photon.komoot.io` oran sınırı** | `PHOTON_MIN_INTERVAL_MS = 1100` var (iyi). Ancak hata durumunda kullanıcıya "kamu demo sunucusu" açıklaması gösterilmiyor; uzun vadede kendi proxy'niz gerekir. |
| 72 | **`leaflet.js` 147 KB, `defer`/lazy** | `map-loader.js` ile tembel yükleniyor (iyi) ama `leaflet.css` de APP_SHELL'de tam boyutta. |
| 73 | **`i18n` MutationObserver** | `document.body` üzerinde `subtree:true, childList:true` + `a11y.js`'te aynı gövdede ikinci bir observer → her DOM değişikliğinde iki tam yürüyüş. Büyük listelerde (1000+ kayıt) performans düşer. `requestIdleCallback`/debounce ekle. |
| 74 | **`invoice/PDF` çıktısı** | `print.css` var, `advanced-reports` `report-print-period` var; ama `window.print()` çağrısının koyu temada arka planı düzgün bastığı test edilmemiş (`theme.css !important` print'te de geçerli). |
| 75 | **Test kapsamı** | `data-safety`, `settings` (transactional), `notify` (tarih), `gps` (km), OCR (çok kapsamlı) iyi test edilmiş. **Test edilmeyen**: `sync.js` planlama/çakışma, `secure-backup` (kullanılmıyor), `sw.js` önbellek temizliği, `stations`, `budget addMonths` (madde 18'in nedeni), `csv-import` sayı/tarih ayrıştırma, `manifest`/`a11y`. |

---

## 5) Önerilen uygulama sırası (yol haritası)

**Hemen (yayın bloklayıcı):**
1. Hukuki metinleri gerçeğe göre düzelt (madde 11–16) — KVKK riski.
2. `budget.js` tarih hataları (17–18) ve `gps.js` tarih/saat tutarsızlığı (19) — **veri bozulması**.
3. `tailwind.css`'i yeniden derle veya `z-[56]`, `z-[100]` + eksik 30 sınıfı ekle (22–25) — **arayüz bozukluğu**.
4. `ci/check.mjs` `process.exit` bug'ı (1) — sahte yeşil CI.
5. `defaultState` demo verisi + "demo verisi yüklenir" metni (5, 4).

**Kısa vade:**
6. `toISOString` yasak kuralı + tek tarih yardımcı modülü (2.2, 47).
7. `save()` dönüş kontrolü tüm modüllerde (27, 44).
8. CSP + güvenlik başlıkları, SDK'ya SRI (29–30).
9. `theme.css` `!important` borcu: gerçek `dark:` sınıfları veya genişletilmiş override + görsel test (39–40).
10. Ölü kod silme: `secure-backup.js`, `mergedSoFar/m2/m3`, `serve.py` metni (3, 2, 7).

**Orta vade:**
11. `index.html` satır içi script'i modüllere böl (36).
12. i18n kapsamını tamamla veya `en`'i beta işaretle (38).
13. `sync.js` saf fonksiyonlara ayır + birim testleri (53, 75).
14. Tek sürüm kaynağı (`version.json`) (58).
15. `tailwind.config` + kaynak CSS'i repoya ekle (60).

---

## 6) Ekler — doğrulanmış kanıtlar

**CI gerçek çıktısı:** 232 PASS, 0 FAIL (ancak madde 1 nedeniyle 2 test hiç koşmuyor).

**jsdom ile yükleme:** 27 modül yüklendi, 13 ekran + drawer + alt menüler + tüm modaller açıldı, **runtime hatası 0**. Tek uyarı: `IndexedDB kullanılamıyor (base64 yedek modu)` — jsdom sınırlaması, gerçek tarayıcıda yok.

**Tarih testleri (TZ=Europe/Istanbul):**
```
addMonths('2026-12-01', 1) = 2026-12-31   (beklenen 2027-01-01)
addMonths('2026-01-15', 1) = 2026-02-14   (beklenen 2026-02-15)
addMonths('2026-01-31', 1) = 2026-02-27   (beklenen 2026-02-28)
01:30 yerel → toISOString().slice(0,10) = önceki gün
```

**Tailwind eksik sınıflar (özet):** `z-[56]`, `z-[100]`, `inline-flex`, `mr-2`, `pr-20`, `inset-y-0`, `my-auto`, `border-l`, `col-span-2`, `bg-white/15`, `bg-black/90`, `bg-slate-950/80`, `border-dashed`, `no-scrollbar`, `tabular-nums`, `drawer-panel`, `sheet-panel`, `nav-btn`, `nav-pill`, `st-toggle`, `yt-dot`, `app-shell` (+ daha fazlası).

**i18n kapsamı (TR dize → EN sözlükte yok):** `auth.js` %100, `sync.js` %100, `legal.js` %98, `contact.js` %100, `advanced-reports.js` %100, `notify.js` %100, `budget.js` %100, `browse.js` %95, `csv-import.js` %90, `secure-backup.js` %100, `settings-ui.js` %60, `index.html` %61.

---

### Son söz
Uygulamanın **çekirdeği sağlam**; sorunların çoğu "sonradan eklenen özelliklerin eski altyapıya dikiş atması"ndan kaynaklanıyor: tarih yardımcısı varken yeni modüllerin `toISOString` kullanması, yeni ekranların `settings.set` hatasını yutması, yeni Tailwind sınıflarının derlenmemesi, yeni hesap/bulut özelliğinin hukuki metinlere hiç yansımaması. Yukarıdaki 1–5 maddeleri düzeltmek, uygulamayı "çalışıyor ama yanlış bilgi/veri üretiyor" durumundan çıkarır.
