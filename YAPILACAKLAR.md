# Oktanote — Yapılacaklar Listesi 🗹

> **Nasıl kullanıyoruz:** Her madde `- [ ]` ile başlar. Bir maddeyi birlikte yaptığımızda
> `- [x]` ile tikleriz. Kanıt satırları dosya:satır şeklindedir; tarih: 14 Aralık 2026 yeniden incelemesi.
> Öncelik sırası: **1 → 2 → 3 → 4** (kritikten iyileştirmeye).

---

## 1. 🔴 Kritik — Veri doğruluğu (önce bunlar)

- [x] **1.1 `budget.js:10` — `today()` UTC kayması.** `new Date().toISOString().slice(0,10)` 00:00–02:59 arası **önceki günü** verir; ayın 1'inde bütçe hedefi **önceki aya** düşer. Yerel tarih yardımcısı kullanılmalı (`toDateKey` gibi). → **Yapıldı (14.12.2026):** `fmtLocal()` eklendi, `today()` yerel takvim tarihine geçirildi; CI'a 6 regresyon testi eklendi.
- [x] **1.2 `budget.js:14-18` — `addMonths()` her adımda 1 gün geriye kayıyor.** `TZ=Europe/Istanbul` ile doğrulandı: `addMonths('2026-12-01',1)` → **`2026-12-31`** (olması gereken `2027-01-01`), `('2026-01-15',1)` → `2026-02-14`. 12 aylık zincir 12 gün şaşar → tekrarlayan giderler yanlış tarihte oluşur. `maintenance.js:54`'teki yerel-bileşenli doğru örnek oradan alınmalı. → **Yapıldı (14.12.2026):** `addMonths` yerel bileşenlerle yeniden yazıldı (ay sonu kıstması korunaklı: 31 Oca + 1 ay → 28 Şub); 4 zaman diliminde + CI regresyon testleriyle doğrulandı — 12 aylık zincir artık sürüklenmiyor.
- [x] **1.3 `gps.js:83-84` — tarih UTC, saat yerel.** `startDate/endDate` `toISOString()` ile, `startTime/endTime` `toTimeString()` ile üretiliyor → gece yarısı biten gezide **tarih bir gün geri, saat yerel** tutarsız kayıt. → **Yapıldı (14.12.2026):** `localKey()` helper'ı eklendi; tarih artık yerel, saatle tutarlı. CI'da `toISOString().slice` yasağı testi var.
- [x] **1.4 `csv-import.js:22` — fallback tarih dönüşümü** `toISOString().slice(0,10)`; tanınmayan biçimdeki tarihler bir gün geri aktarılabilir (birincil formatlar doğru). → **Yapıldı (14.12.2026):** yerel bileşen formatlamasına geçirildi; İstanbul'da `dateKey('March 5, 2024')` eski kodla `2024-03-04` veriyordu, artık `2024-03-05`. CI testi eklendi.
- [x] **1.5 `notify.js:23` — regex çift kaçışlı, asla eşleşmiyor.** Dosyada literal `/^\\d{4}-\\d{2}-\\d{2}$/` var (`od -c` ile doğrulandı) → `dateKey('2026-12-01')` yerel yerine `new Date(string)` dalına düşer. Düzelt: `/^\d{4}-\d{2}-\d{2}$/`. → **Yapıldı (14.12.2026):** tek kaçışa düzeltildi; `TZ=America/New_York`'ta eski kod `2026-11-30` üretiyordu, artık `2026-12-01`. CI testi eklendi. (Not: mevcut "date-only stable" testi İstanbul'da yanlış kodla da geçiyordu — negatif ofset testi eklendi.)
- [x] **1.6 `save()` dönüş değeri kontrolsüz — sessiz veri kaybı.** `budget.js` (10 çağrı, ör. :65, :100, :123), `gps.js:88`, `csv-import.js` → kota dolduğunda toast yine de *"güncellendi"* diyor. `if (!save()) toast('Kaydedilemedi…')` ile sarılmalı. → **Yapıldı (14.12.2026):** budget.js 5 noktada kontrol + geri alma (ekleme/silme/processDue anlık görüntüsü), gps.js'te kayıt başarısızsa gezisi geri alma; csv-import zaten kontrol ediyormuş (doğrulandı). CI testi eklendi.
- [x] **1.7 `settings-ui.js:456` — dil değişikliğinde `S.set` sonucu kontrolsüz** ("Dil güncellendi" gösteriliyor ama kayıt başarısız olabilir). Diğer 2 kontrol edilen çağrı gibi burası da sarılmalı. → **Yapıldı (14.12.2026):** `else if (!S.set(...))` ile kalıcı olmayan seçimde hata toast'ı gösteriliyor. CI testi eklendi.
- [x] **1.8 `index.html:1562-1582` — `defaultState` sahte demo verisiyle geliyor.** İlk açılışta kullanıcı "Toyota Corolla" (7778 km) + "Shell - Atatürk Bulvarı" dolumu + `weather: 'Güneşli · 19°C'` sahibi oluyor. Boş `Aracım` + boş listeler yap (reset akışındaki `emptyVehicleId` ile aynı kimlik). → **Yapıldı (14.12.2026):** `emptyVehicleId` üst kapsama taşındı, defaultState reset ile aynı boş duruma geçirildi (araç: `Aracım`, 0 km, ikon/renk), statik başlık placeholder'ı da `Aracım`. Demo string'leri repoda kalmadı; CI testi eklendi.

## 2. ⚖️ Hukuki metinler — KVKK riski (yayın bloklayıcı)

- [x] **2.1 `legal.js:41`** — *"Hesap açma, abonelik veya ödeme gerektirmez"* → **yanlış**: Supabase e-posta/şifre hesabı var (`auth.js`).
- [x] **2.2 `legal.js:58`** — *"Geliştiricinin bir sunucusu, veritabanı veya kullanıcı hesabı sistemi yoktur"* → **yanlış**: Supabase projesi, `user_records`/`user_photos` tabloları, private storage bucket ve Edge Function var.
- [x] **2.3 `legal.js:197`** — *"Uygulamada kullanıcı hesabı, oturum açma … yoktur"* → **yanlış**: oturum açma var.
- [x] **2.4 `legal.js:256`** — *"sunucusu olmadığı için zaten hiçbir kullanıcı verisi toplanmaz"* → **yanlış**: bulut senkronizasyonu açıksa toplanır.
- [x] **2.5 `legal.js:584`** — *"İsterseniz 'Şifreli yedek al' ile…"* → özellik arayüzden kaldırıldı; madde 4.5 ile birlikte düzelt.
- [x] **2.6 `legal.js` sürüm geçmişi v11.7.0'da bitiyor** — uygulama `12.9.28` (`settings.js:10`). v11.8–v12.9 arası eklenmeli (en azından hesap/bulut/senkron bölümleri).
- [x] **2.7 Metinleri gerçeğe göre yeniden yaz:** hesap + **isteğe bağlı** bulut senkronizasyonu + Supabase (veri işleyen, yurt dışı aktarım) + hesap silme hakkı (Edge Function) + fotoğrafların varsayılan olarak cihazda kalması. Tablo `legal.js:767` ("Oktanote veri sunucusu: Yok") dahil.

## 3. 🎨 Arayüz — telefon / tablet / masaüstü

- [x] **3.1 `z-[56]` tanımsız → tüm OktanoteUI modalları katmansız.** `oktanote-ui.js:10` her modalı `z-[56]` ile açıyor; `tailwind.css`'te karşılığı **yok** → modal içerik altında/üstünde kayabilir. **En acil görsel hata.**
- [x] **3.2 `z-[100]` tanımsız** → fotoğraf görüntüleyici (`index.html:945`) ve güncelleme penceresi (`pwa.js:178`) diğer katmanların altında kalabilir.
- [x] **3.3 `tailwind.css` yeniden derlenemiyor (kaynak dosya yok) ve ~40 sınıf eksik.** Doğrulanan eksikler (kullanılıyor ama hiçbir CSS'te yok): `inline-flex, mr-2, mt-1.5, ml-4, pl-3, pr-2, pr-20, my-auto, top-4, h-11, inset-y-0, justify-end, border-l, col-span-2, border-dashed, bg-white/15, bg-black/90, bg-slate-950/80, bg-emerald-600, bg-violet-700, bg-blue-700, accent-rose-600, border-amber-100, border-emerald-100, border-rose-100, text-emerald-500/800, text-amber-800, text-violet-800, rounded-t-2xl, rounded-sm, transition-transform, rotate-180, cursor-zoom-in, max-w-full, min-w-[76px], py-3.5, print:block`. Not: `pt-[max(...)]` ve `pb-[max(...)]` zaten mevcuttu.
- [x] **3.4 Hiçbir yerde tanımsız bileşen sınıfları:** `nav-btn` (6), `nav-pill` (8), `st-toggle` (1), `yt-dot` (2), `tabular-nums` (1) → ya tanımla ya kaldır. (`app-shell/drawer-panel/sheet-panel/no-scrollbar` **var** — `index.html` içindeki satır içi `<style>`'ta; onlara dokunma.)
- [x] **3.5 Eksik Font Awesome ikonları → boş ikon görünüyor.** `icons.css`'te `.x:before` kuralı olmayan ve gerçekten kullanılanlar: `fa-chevron-down` (4: drawer açılır gruplar + settings-ui:70), `fa-arrow-down` (pwa.js:180 güncelleme penceresi), `fa-eye` (index.html:588), `fa-right-from-bracket` (auth.js:161 "Oturumu kapat"), `fa-user-xmark` (auth.js:162 "Hesabı sil"), `fa-right-to-bracket` (auth.js:311 menü "Giriş yap"), `fa-regular fa-circle` (settings-ui.js:327,348 — ayrıca `fa-regular` font'u hiç yüklenmiyor, çift hatalı).
- [x] **3.6 Koyu tema kırılgan:** `dark:` sınıfı kullanımı **0**; `theme.css` 15 `!important` override'ı ile boyanıyor; `charts.js:86-92` grid/etiket renkleri sabit `#e2e8f0`/`#94a3b8` → koyu temada soluk. Grafik renklerini CSS değişkeninden oku; yeni eklenen katmanlar için `theme.css` kapsamını genişlet.
- [x] **3.7 Geniş ekran (tablet/Windows) kararı netleştirilmeli.** Uygulama bilinçli olarak **480px telefon çerçevesi** (`index.html` satır içi stil, `@media 640px` ile ortalanmış kart) ve HTML'de **hiç `sm:/md:/lg:` sınıfı yok**. Karar: telefon çerçevesi korunacak; tercih README içinde belgelendi.
- [x] **3.8 `index.html:2927` — hava durumu `cond` seçilmezse** form her zaman `'Güneşli'` varsayılanını (`:2440, :2490`) kayda geçiriyor; kullanıcı hiç dokunmasa bile kayıtta hava var. Varsayılanı "Belirtilmedi"/boş yap.
- [x] **3.9 `index.html:2927` — istasyon `selectedStationName || 'Belirtilmedi'`** veri olarak kaydediliyor; `stations.js` fiyat karşılaştırmasında sahte "'Belirtilmedi'" istasyonu oluşabilir. Kaydetmede `''`, gösterimde `|| 'Belirtilmedi'`.
- [x] **3.10 `index.html:733` + `i18n.js:313` — sıfırlama metni yanıltıcı.** Buton *"Varsayılan Verilere Sıfırla"* diyor, EN çeviri *"demo data loaded"* diyor; gerçek işlem ise **her şeyi silip boş araç bırakıyor** (`index.html:1673` doğru mesajı kullanıyor). Etiket + ölü EN anahtarını düzelt ("Tüm verileri sıfırla").
- [x] **3.11 `<noscript>` yok** → JS kapalıysa boş sayfa. Kısa bir uyarı ekle.
- [x] **3.12 Bildirimler mobilde güvenilir değil:** `notify.js:42` `new Notification()` Android Chrome'da atılır; kalıcı gösterim için `sw.js`'e `showNotification` + `notificationclick` handler eklenmeli (bkz. 5.3).

## 4. 🛡️ Güvenlik & yedekleme

- [ ] **4.1 CSP ve güvenlik başlıkları — kısmen tamamlandı.** GitHub Pages meta CSP ve Netlify başlıklarına eklendi. Destekleyen tarayıcılarda `script-src-elem 'self'` satır içi script öğelerini engeller; mevcut olay işleyicileri ve eski tarayıcı uyumluluğu için `unsafe-inline` devam eder. Yerel Chromium’da engelleme, mevcut işleyiciler, uygulama ve gerçek OCR test edildi. Ana HTML’deki 20 giriş/değişiklik/klavye olayı dinleyicilere taşındı; diğer modüllerdeki satır içi olayların taşınması ve CSP'nin daha fazla sıkılaştırılması açık. GitHub Pages özel X-Frame-Options, Permissions-Policy ve HSTS başlıklarını yapılandırmayı desteklemez; canlı doğrulama ve barındırma kararı bekliyor.
- [x] **4.2 Supabase SDK'ya SRI yok.** `auth.js:10,36-48` sürüm sabitlenmiş jsdelivr script'ini elle enjekte ediyor ama `integrity` yok → `script.integrity` + `crossOrigin` ekle veya SDK'yı repoya al (çevrimdışı PWA ile de tutarlı olur).
- [x] **4.3 `auth.js:20` — `esc()` kaçış değil silme.** `replace(/[&<>"']/g, '')` → `<script>`'i `script`'e çeviriyor; hatalı desen. Gerçek HTML-escape uygula (`&amp;` vb.) veya `OktanoteUI.esc`'e düşmesini garantile.
- [ ] **4.4 Hesap silme CORS — dağıtıldı, canlı doğrulama bekliyor.** `ALLOWED_ORIGINS` `https://ozzkkk.github.io` olarak ayarlandı; `delete-account` yeni kodu Supabase’e dağıtıldı, sürüm 3 aktif ve JWT doğrulaması açık görünüyor. Yerel CORS testleri başarılı; bu ortamdan canlı uç noktaya erişim olmadığı için gerçek preflight/oturum ve hesap silme akışı henüz doğrulanmadı. Gerçek hesap silmeden kontrollü test yapılmalı.
- [x] **4.5 `secure-backup.js` (108 satır) ölü kod.** `window.YakitSecureBackup`'ın **0** çağıranı var; arayüz girişi yok (yalnız script etiketi + a11y kaydı + SW shell). **Ya sil ya da Ayarlar → Yedekler'e geri bağla**; `legal.js:584` (madde 2.5) ve `LICENSES.txt` ile çelişki böyle çözülür.
- [x] **4.6 Yedekleme altyapısı iyi — dokunma, sadece test:** `settings.js` `buildBackup/validateBackup` + SHA-256 bütünlük + geri yüklemede foto güvenlik yedeği + `resetAllData` transactional. Var olan `ci/check.mjs` yedek testleri korunmalı (232 PASS).
- [x] **4.7 `supabase/README.md:20,31` üç eski iddia:** *"Sync remains manually initiated; it does not run in the background"* ve *"Photo deletion propagation … not enabled yet"* — ikisi de artık **yanlış** (`index.html:4461` açılışta `autoSync`, `:2744` çıkışta `syncBeforeExit`, tombstone'lar uygulanıyor). Güncelle.
- [x] **4.8 `LICENSES.txt`'te Supabase atfı yok** (0 eşleşme) — `auth.js`/`sync.js` kullandığı için ekle.

## 5. 📱 PWA / Service Worker

- [x] **5.1 `sw.js` install `Promise.all` — tek dosya 404/timeout tüm kurulumu düşürüyor.** 48 dosyanın her biri `cache:'reload'` ile indiriliyor; biri başarısızsa kullanıcı çevrimdışı desteğini kaybeder. `Promise.allSettled` ile isteğe bağlı görsellerin hatası kurulumu engellemez, sonra istenince yeniden alınır. Temel dosya eksikse güvenli güncelleme için eski sürüm korunur.
- [ ] **5.2 `tur.traineddata.gz` GitHub Pages riski.** MIME/`Content-Encoding: identity` başlıkları **yalnızca `netlify.toml`'da** var; GH Pages (`deploy.yml` tüm repoyu yayınlıyor) bu başlıkları veremez → tarayıcı `.gz`'yı çift açabilir. Yerel Chromium’da hem sıkıştırılmış hem önceden açılmış veriyle OCR başarılı; canlı GitHub Pages üzerinde henüz doğrulanmadı.
- [x] **5.3 Kapatılmış sekmede hatırlatma yok.** `sw.js`'te `notificationclick`/`showNotification` yok; README "yerel bildirimler" diyor ama uygulama yalnız **açıkken** bildiriyor. Ya SW bildirimini ekle ya README/ayar metnini gerçeğe uyarla.
- [x] **5.4 `SKIP_WAITING` yalnız kullanıcı tıklarsa çalışıyor** (`pwa.js:264-267`) — bilinçli tercih olabilir; README'de "güncelleme elle onaylanır" diye belgele.
- [x] **5.5 ⚠️ Doğrulama:** `SHARE_CACHE` activate'te **siliniyor** (`sw.js:96-99` prefix filtresi) ve `ocr.js:2108` okuduktan sonra siliyor — önceki "asla temizlenmiyor" iddiası **geçersiz**. 24 saatlik süre eklendi: açılışta/aktivasyonda süresi dolan görsel silinir, güncel paylaşım yeni SW aktivasyonunda korunur. Tarayıcı kapalıyken zamanında silinmesi garanti edilmez.

## 6. 🧹 Silinmesi / temizlenmesi gerekenler

- [x] **6.1 `ci/check.mjs:639` — `process.exit()` dosyanın ortasında.** 645 satırlık dosyada çıkışın **altında kalan 2 test hiç çalışmıyor** (`reset uses stable shared empty vehicle ID`, `reset preserves cloud sync baselines…`) → sahte yeşil CI. Çıkışı en sona taşı; `node ci/check.mjs` ile 234 test çalıştığını doğrula.
- [x] **6.2 `ocr.js:1703-1739` — `mergedSoFar`/`m2`/`m3` her seferinde `mergeResults(passes)` yeniden hesaplıyor** ama sonuçlar tekrar kullanılmıyor → 3 israf çağrı (binlerce satır metin üzerinde). Geçiş sayısı değişmediği sürece birleştirilmiş sonuç yeniden kullanılıyor; yeni geçiş gelirse yeniden hesaplanıyor.
- [x] **6.3 `serve.py:32`** — hâlâ `Yakıt Takip v7` yazıyor → `Oktanote`.
- [x] **6.4 Eski depo adı her yerde:** `README.md:112`, `KURULUM.txt:53,69`, `legal.js:17` → `ozzkkk/OktaNote-v11.4.1`; gerçek depo `ozzkkk/Oktanote`.
- [x] **6.5 `README.md` sürüm yığını + yanlış durum:** 20 üst üste sürüm başlığı (v11.4→v12.1), başlık 12.1.0 ama uygulama **12.9.28**; `:116` "v11.5 henüz test aşamasındadır" artık yanlış. Sadeleştir, geçmişi `CHANGELOG.md`'ye taşı.
- [x] **6.6 `KURULUM.txt`** v12.0.1'de başlıyor, `:67` "v11.5 henüz test aşamasında" diyor — güncelle/sil.
- [x] **6.7 Sürüm kaosu → tek kaynak:** `settings.js:10` `12.9.28` doğru; buna karşılık **23 JS dosyası başlığı v11.3–v11.5**, `pwa.css` v11.3, `sw.js` yorumu v11.4.1, `serve.py` v7, README 12.1.0, KURULUM 12.0.1, `supabase/README` 12.4.0, `legal.js` 11.7.0. Bir `version.json` + otomatik başlık senkronu (CI kontrolüyle).
- [x] **6.8 `.gitignore` yok** → `node_modules/`, `*.log`, `.DS_Store`, paket dosyaları ekle.
- [x] **6.9 `i18n.js:313` ölü anahtar** ("…demo verileri yüklenecek…" — artık hiçbir yerde kullanılmıyor, gerçek mesaj farklı) → sil/güncelle.

## 7. 🌍 i18n (İngilizce kapsamı)

- [x] **7.1 %100 Türkçe kalan modüller:** `auth.js` (%100), `sync.js` (%100), `contact.js` (%97), `legal.js` (%91), `budget.js` (%100), `notify.js` (%44), `csv-import.js` (%60), `settings-ui.js` (%39 eksik), `stations.js` (%67). İngilizce dil seçiminde "beta" olarak işaretlendi; bazı ekranların Türkçe kalabileceği belirtildi. Kritik hesap/senkronizasyon uyarıları ayrıca çevrildi; tam çeviri henüz yapılmadı.
- [x] **7.2 `ci/check.mjs`'e i18n testi ekle:** Silme, geri yükleme ve senkronizasyon için seçilmiş kritik dizeler, dinamik araç silme mesajı ve Türkçe davranışı otomatik test ediliyor.

## 8. 🛠️ Kod kalitesi / teknik borç (orta–uzun vade)

- [x] **8.1 Tek tarih yardımcısı modülü.** `today` 5, `esc` 11, `num` 6, `pad` 3 dosyada kopyalanmış; `budget` yanlış, `maintenance`/`notify` doğru. `OktanoteDate` (`toDateKey/parseDateKey/addMonths/todayKey/daysBetween`) + `esc` tek kaynak; Tarih ve HTML kaçışı için ortak yardımcılar eklendi; tarih sınırları, saat dilimleri ve birinci taraf dosyalarda UTC tarih-kesme yasağı CI ile doğrulanıyor.
- [x] **8.2 Ana uygulama kodunun bölünmesi ve tıklama olayları.** Durum/başlatma, dolum, araç, çizim ve eylemler ayrı scriptlere taşındı; ana sayfa ve dinamik çizimler izinli `data-app-action` delegasyonu kullanıyor. Dosyalar çevrimdışı kabuğa eklendi. Diğer modüllerdeki ve tıklama dışındaki satır içi olaylar CSP maddesi 4.1 kapsamında açık kalır.
- [x] **8.3 Hedefli ekran çizimi.** `renderAll()` ortak üst bilgiyi ve yalnız görünür bölümü yeniler; listeler, grafikler ve raporlar ekran açıldığında güncel verilerle çizilir. Gizli rapor yazdırma öncesinde ayrıca hazırlanır; filtreler sadece ilgili listeyi yeniler.
- [x] **8.4 `theme.js:11,31` ham `localStorage`** yazıyor, diğer her şey `settings.js` üzerinden → tema ayarı da `YakitSettings.set`'e delege edilsin (çift yazma yolu riski). → **Yapıldı:** Tema yazımı yalnız ayarlar modülünden yapılır; erken açılış okuması korunur ve başarısız kayıt görünümü değiştirmez.
- [x] **8.5 Senkronizasyon planlama ve davranış testleri.** Saf planlama/çakışma işlevleri `sync-plan.js` içine ayrıldı; kararlar, silmeler, sürüm yarışları, yedek ve fotoğraf senaryoları sahte bulutla test ediliyor. Cihazdaki silme kararının buluta uygulanmadığı çakışma düzeltildi; güncel main dalındaki atomik bulut işlemi ve hesap bazlı eşitleme ile birleştirildi. Bazı diğer statik kontroller korunuyor; birleşik sürümün canlı Supabase uçtan uca testi yapılmadı.
- [x] **8.6 OCR durdurma.** İptal ve mevcut okuma tamamlandıktan sonra erken sonuç alma eklendi; iptal edilen sonuç gösterilmez, yeni tarama başlatılabilir. Motor hazırlığı sürüyorsa sonradan temizlenir.
- [ ] **8.7 E-posta adresinin spam riski — ertelendi.** Kullanıcı kararıyla mevcut açık adres ve `mailto` düzeni şimdilik korunacak; spam veya başka bir düzeltme ihtiyacı ortaya çıkarsa tekrar değerlendirilecek. Adresin gizlenmesi tam koruma sağlamaz; harici form servisi ek veri işleme ve bağımlılık getirir.
- [x] **8.8 `resetDemoData` (`index.html:1672`) async değil** — `resetAllData()`/`idbClearPhotos()` await edilmiyor → sıfırlama sırası garanti değil; `async/await` zinciri kur. → **Yapıldı:** Ayar/yedek ve fotoğraf temizliği sırayla beklenir; işlem sırasında etkileşim engellenir, hata durumunda kısmi sıfırlama uyarılır.
- [x] **8.9 Erişilebilirlik boşlukları:** aktif menüde `aria-current` yok, istatistik sekmelerinde `role="tablist"` yok, tablolarda `<th scope>` yok. → **Yapıldı:** Etkin menü, klavye destekli istatistik sekmeleri ve istasyon tablosu başlıkları erişilebilirlik nitelikleriyle güncellendi.
- [x] **8.10 Repo ağırlığı değerlendirmesi.** İzlenen dosyalar yaklaşık 8,34 MB; OCR çekirdeği ve Türkçe model yaklaşık 5,90 MB. Git LFS ve release varlığı seçenekleri değerlendirildi; GitHub Pages dağıtımı ve çevrimdışı OCR için ek işlem/test gerektirir. Öneri mevcut dosyaları korumak; taşıma yapılmadı.

## ✅ İyi durumda — bunlara dokunma (doğrulandı)

- XSS kaçışı disiplinli (`esc`/`escapeHtml` 16 dosyada); **`eval` yok**.
- Supabase şeması sağlam: RLS tam (`user_records`/`user_photos` 4'er politika), storage politikaları, `anon` anahtarı yalnız publishable, Edge Function `security definer` hijyeni.
- Yedekleme: SHA-256 bütünlük, foto güvenlik yedeği zorunlu geri yükleme, transactional ayar yazımı, `data-safety.js` doğrulama.
- `ci/check.mjs` 232 PASS (davranış testleri: OCR, sync, yedek, bildirim, GPS gerçekten iyi).
- Çevrimdışı PWA kabuğu + OCR talep-üzerine indirme tasarımı; `share_target` akışı doğru.
- Erişilebilirlik temeli (`a11y.js`): role=dialog, focus trap, Esc, skip link, aria-live.
- Temel tarih yardımcıları (`toDateKey`/`parseDateKey` ana uygulamada) doğru; `notify.js` gün testleri iyi.
- İkonlar/görseller `manifest` boyutlarıyla eşleşiyor; HTML'de **duplicate id yok** (295 id).

---

### Önerilen sıralama
1. **Hemen:** Bölüm 1 (veri doğruluğu) + Bölüm 2 (hukuki) + madde 3.1/3.2 (z-index) + 6.1 (CI çıkışı).
2. **Kısa vade:** Bölüm 3 kalanı + Bölüm 4 (güvenlik başlıkları, SRI) + Bölüm 6 temizliği.
3. **Orta vade:** Bölüm 5 (PWA) + Bölüm 7 (i18n) + Bölüm 8 (teknik borç).
