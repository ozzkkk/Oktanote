# Oktanote

## Kayıt güvenliği ve atomik senkronizasyon
- Dolum ekleme/düzenleme/silme, gider, gezi, araç, bakım, bütçe ve tekrarlayan gider işlemleri ortak doğrulamalı kayıt/geri alma mekanizmasına taşındı.
- Kalıcı kayıt sonrası depodan geri okuma doğrulaması eklendi; başarısız kayıtta bellek ve ham depolama verisi geri yüklenir.
- Fotoğraflar, dolum veya araç kaydı kalıcı olarak silinmeden temizlenmez.
- Yedek geri yükleme ve tüm verileri sıfırlama işlemleri atomik yerel kayıt akışına bağlandı.
- Bulut kayıt ekleme/güncelleme/silme ve fotoğraf tombstone işlemleri tek Supabase RPC transaction'ında uygulanır.
- Kayıt ve fotoğraf senkronizasyon geçmişi tek yerel anahtarda saklanır.
- Başarısız cloud batch sonrasında baseline ilerletilmez; sonraki deneme güvenli uzlaştırma yapar.
- Kayıt, fotoğraf, geri alma ve yeniden deneme senaryoları için CI regresyon testleri eklendi.

Araç yakıt, gider, gezi ve bakım kayıtları için çevrimdışı öncelikli web uygulaması. Güncel uygulama sürümü: **12.9.40**. Kaynak: `version.json`; `settings.js` otomatik eşitlenir.

## Ekran düzeni

Oktanote, tablet ve masaüstünde de ortalanmış, en fazla 480 piksel genişliğinde telefon çerçevesiyle kullanılır. Geniş ekranlarda uygulama ayrı bir tablet veya masaüstü düzenine geçmez.

## Güvenlik politikası ve barındırma

GitHub Pages'te CSP, HTML içindeki meta etiketiyle uygulanır; Netlify'da ek olarak HTTP başlığı ve frame-ancestors, HSTS, Permissions-Policy ve X-Frame-Options başlıkları tanımlıdır. GitHub Pages bu HTTP başlıklarını yapılandırmaya izin vermez; meta CSP, frame-ancestors veya HSTS yerine geçmez. CSP, `script-src-elem 'self'` ile destekleyen tarayıcılarda satır içi script öğelerini engeller; mevcut olay işleyicileri için `script-src-attr 'unsafe-inline'` ve eski tarayıcı uyumluluğu için `script-src 'unsafe-inline'` korunur. Satır içi stillere ve kullanıcı tanımlı Photon sunucusu için HTTPS bağlantılarına da izin verilir. Bu nedenle tam bir XSS veya veri sızdırma engeli değildir; eski tarayıcılarda script öğesi kısıtlaması da uygulanmayabilir.

## Uygulama güncellemeleri

Yeni sürümler otomatik denetlenir ve uygulama açıkken kullanıcıya "Güncelle" veya "Daha sonra" seçeneği sunulur. Güncelle seçilirse bekleyen sürüm hemen etkinleştirilir; aksi hâlde tarayıcı eski sürümü kullanan tüm sekmeler kapandığında bekleyen sürümü kendiliğinden etkinleştirebilir.

## Dil desteği

İngilizce arayüz **beta** durumundadır: bazı ekranlar ve mesajlar Türkçe kalabilir. Türkçe ve İngilizce arasında Ayarlar → Dil bölümünden geçiş yapılabilir; seçim veri değerlerini çevirmemelidir.

## Bildirimler

Bakım, bütçe ve yedek hatırlatmaları uygulama açıkken kontrol edilir. İzin verildiğinde desteklenen tarayıcılarda servis çalışanı üzerinden gösterilir. Uygulama kapalıyken kendiliğinden zamanlanmış hatırlatma gönderilmez.

## Kullanım ve veriler

- Uygulama: https://ozzkkk.github.io/Oktanote/ · Depo: https://github.com/ozzkkk/Oktanote
- Kayıtlar ve fotoğraflar cihazda tutulur. Supabase hesabı ve bulut senkronizasyonu isteğe bağlıdır; senkronizasyon varsayılan olarak kapalıdır. Eşitleme planlaması ve çakışma kararları `sync-plan.js` içinde saf olarak hesaplanır; otomatik testlerde sahte bulut kullanılır, bu testler canlı Supabase dağıtımının doğrulaması değildir.
- Yedek alıp geri yüklemek için Ana menü → Yedekleme bölümünü kullanın. Dışa aktarılan yedekler şifreli değildir; güvenli bir yerde saklayın.
- Ayarlar’daki tüm verileri sıfırlama işlemi yerel kayıtları, fotoğrafları ve uygulama içi yedekleri siler; boş bir araç bırakır. Önce yedek alın.
- Fiş OCR, harita, hava durumu, GPS ve raporlama özellikleri bulunur. Harita ve hava durumu internet gerektirir; OCR dosyaları ilk kullanımda indirilir. Fiş okurken **İptal et** mevcut taramayı bırakır; **Bu okuma yeterli** devam eden okuma ve alan doğrulamaları tamamlanınca erken sonuç gösterir. Erken sonuçlar dahil tüm alanlar kaydetmeden önce kontrol edilmelidir. Motor ilk kez hazırlanırken iptal, arayüzü hemen serbest bırakır; başlamış motor hazırlığı arka planda tamamlanıp başka tarama kullanmıyorsa temizlenir.

## OCR dosyaları ve depo boyutu

Değerlendirmede izlenen dosyaların toplamı yaklaşık 8,34 MB (Git geçmişi hariç), OCR çekirdeği ve Türkçe model birlikte yaklaşık 5,90 MB olarak ölçüldü. OCR motor dosyaları ana kabuktan ayrı önbellektedir; ilk kullanımda veya isteğe bağlı önbelleğe alma sırasında indirilir. Git LFS işaretçileriyle yayın yapmamak için Pages iş akışında gerçek dosyaların indirilmesi gerekir; kota ve dağıtım maliyeti de değerlendirilmelidir. Release varlıkları ise farklı adres, yönlendirme ve erişim/önbellek davranışının doğrulanmasını gerektirir. Mevcut boyut ve çevrimdışı çalışma önceliği nedeniyle öneri, dosyaları şimdilik depoda tutmaktır; taşıma yapılmamıştır.

## Sürüm yönetimi

Ana uygulama kodu `app.js` (durum ve başlatma), `app-refuel.js`, `app-vehicles.js` ve `app-render.js` dosyalarına ayrılmıştır. Bunlar `index.html` sonunda belirtilen sırayla yüklenen klasik scriptlerdir ve mevcut ortak uygulama kapsamını paylaşır. Ana sayfanın tıklama eylemleri `app-actions.js` içindeki açık eylem listesine ve `data-app-action` niteliklerine bağlıdır; ana HTML'deki giriş, değişiklik ve klavye olayları da aynı dosyada doğrudan dinleyicilerle bağlanır. Değişiklik yaparken yeni eylemleri ilgili listeye ve çevrimdışı kabuğa dahil edilen ilgili dosyaya ekleyin. Diğer modüllerde satır içi olaylar bulunduğundan bunlar kaldırılana kadar CSP olay işleyicilerine izin vermeye devam eder.

Ekran çiziminde `renderAll()` eski çağrılarla uyumlu bir köprüdür: ortak üst bilgi ve birim etiketlerini, ardından yalnızca görünür ana ekran bölümünü yeniler. `renderSection(name)` gizli bölümleri çizmez; ekran açıldığında güncel verilerden oluşturulur. Yazdırma öncesi, görünür olmasa bile rapor özel olarak güncellenir. Liste filtreleri yalnız ilgili görünümü yeniler.

`version.json` içindeki `appVersion` uygulama sürümünün tek kaynağıdır. `node tools/sync-version.mjs` komutu uygulama sürüm sabitini, birinci taraf dosya başlıklarını ve belgelerdeki güncel sürüm bilgisini eşitler; `node tools/sync-version.mjs --check` uyumsuzlukları değişiklik yapmadan denetler. Üçüncü taraf kütüphanelerin ve geçmiş sürüm notlarının sürümleri değiştirilmez. Hukuki belge sürümü ve OCR motor önbelleği uygulama sürümünden bağımsızdır.

`cacheRevision`, servis çalışanının önbellek neslini uygulama sürümünden bağımsız değiştirmeye yarar. Uygulama kabuğundaki dosyalar değiştiğinde, uygulama sürümü değişmese bile `version.json` içinde bu değeri yenileyin ve eşitleme komutunu çalıştırın; aksi hâlde kurulu cihazlar eski dosyaları kullanabilir.

## Geliştirme ve yayın

Yerel test için `python3 serve.py` çalıştırın; kontroller için `node ci/check.mjs` kullanın. GitHub Pages yayını `main` dalındaki değişikliklerle yapılır. Geliştirme dalları doğrudan canlı yayını değiştirmez. Kurulum ayrıntıları [KURULUM.txt](KURULUM.txt), eski sürüm notları [CHANGELOG.md](CHANGELOG.md) içindedir.
