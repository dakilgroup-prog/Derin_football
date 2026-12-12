# STATUS.md — Proje durumu ve devir-teslim

Durum, backlog ve devir-teslim için **tek** dosya. Kurallar `AGENTS.md` §1–§3'tedir:

- Her ajan "Agent handoff" altında yalnızca kendi bölümünü düzenler.
- "Backlog" ve "Son değişiklikler" bölümlerine yalnızca satır eklenir.

## Agent handoff

### Claude
- **Son oturum:** 2026-12-12
- **Çalışma yeri:** ana klasör (`c:\Users\AME\3Dtest`), dal `main`
- **Yapılan:**
  - İki ajanlı kural sistemi kuruldu (commit'lendi).
  - Yüzü bulunamayan 9 fotoğraftan 7'si Wikimedia Commons'taki serbest lisanslı fotoğraflarla değiştirildi ve `landmarks.json`'a eklendi (191 → 198):
    - `ws_016` Vicario, `ws_039` Frimpong, `ws_064` Dumfries, `ws_065` Acerbi, `ws_112` Arda Güler, `ws_120` Koopmeiners, `ws_157` Mitoma
    - Eski 191 kayıt değişmedi.
  - Kaynak ve lisans bilgisi: `public/assets/heads/CREDITS.md`.
  - Araç: `scripts/facelm/` (Gemini'nin `scratch/facelm/detect.js` dosyasının yerini alıyor).
  - 8 maddelik liste uygulandı (commit edilmedi, oyunda denenmedi; yalnızca `tsc` temiz): top sürenin baskı altında pas/çalım kararı, kaleci kurtarma olasılığı ve ışınlanma düzeltmeleri, top sürme animasyonu yumuşatma, yakın plan kamerası 5 m orta plan, faul oranı düşürüldü, sentez tezahüratlar (`CrowdChantSynth`), replay (`ReplaySystem`, `V` tuşu), PWA manifest ve Android ikonları.
  - Kullanıcı denemesinden sonra: formalar baş aşağıydı (kit dokuları `flipY=true` idi, model glTF UV kullanıyor → `false`); tezahüratlar uğultunun ~14 dB altındaydı (seviye yükseltildi, limiter eklendi); şut tuşu tek basış = alçak, çift basış (260 ms) = yüksek şut.
  - İkinci tur (commit'lendi): sesli asistan yalnızca sorulara, oyun/oyuncu konuşmasına ve kendisine hitaba yanıt veriyor, iki kadro bağlamda; 200 fotoğraf gözle tarandı, 108 oyuncunun saç/sakal/saç rengi düzeltildi; 18 boy ve 131 gerçek kilo Wikidata'dan, vücut yapısı BMI'dan; kafa gövde genişliğiyle büyümüyor; gerçek tezahürat kaydı oynatıcısı (`RecordedChantPlayer`) eklendi ama kayıt henüz yok.
- **Üstlenilen dosyalar:** yok
- **Telefon ve Android (2026-12-12, commit'lendi):**
  - Dokunmatik kontroller artık menüde, duraklatmada ve maç sonu penceresinde gizli. Önceden menünün üstüne binip dokunuşları engelliyordu.
  - Kısa ekranlarda (yükseklik ≤ 520 px) menü ve HUD küçültüldü (CSS `zoom`).
  - Telefon katmanı (`quality.ts`): son işlem ve gölge yok, çözünürlük uyarlamalı (taban 0,75).
  - Tüm cihazlarda:
    - Aynı kemikleri kullanan mesh'ler tek iskeleti paylaşıyor: oyuncu başına ~10 iskelet yerine 1.
    - Opak çizimler shader programına göre sıralı.
    - Maç başlayınca menüdeki 3D önizleme kapanıyor; önceden ikinci bir WebGL görünümü her karede çiziyordu.
  - Ölçüm (Pixel 7 emülasyonu, CPU 4x yavaş): 28 → 57–60 fps. Canlıya alındı.
  - Android: `android/` (TWA, paket `com.ameborsa.fpo`) ve `scripts/build_android.sh`.
    - İmza anahtarı, SDK ve Bubblewrap `C:\Users\AME\.fpo-android` altında, git dışında.
    - `assetlinks.json` canlıda; Google doğruladı.
  - APK derlendi (1.0.0, kod 1, imza SHA-256 assetlinks ile aynı) ve https://ameborsa.com/fpo/fpo.apk adresinden indirilebiliyor (`deploy_fpo.sh` kopyalar). SDK lisansları kullanıcı onayıyla kabul edildi.
  - 1.0.0 açılışta çöküyordu: `enableSiteSettingsShortcut: false` iken Bubblewrap `ManageDataLauncherActivity`'yi manifest'e koymuyor, androidbrowserhelper 2.8 yine de açmaya çalışıyor. 1.0.1 (kod 2) bu ayar `true` ile derlendi; Android 15 emülatöründe (`C:\Users\AME\.fpo-android\avd\fpo_test`, Play imajı) açılıyor, tam ekran ve yatay. `build_android.sh` ayar false ise durur.
  - Galaxy A14'te (Mali-G52/G57) hâlâ kasıyordu. Önceki ölçüm yanıltıcıydı: CPU yavaşlatılmıştı ama GPU bilgisayarınkiydi. Sahne kare başına ~19 M üçgen çiziyordu (seyirci ~15 M, koltuk ~2 M).
  - Telefon katmanında artık: seyirci gövde+baş (kişi başı ~32 üçgen, doku yok, hareketsiz), koltuklar kutu, oyuncularda normal haritası/sheen/clearcoat yok, dişler gizli. Sonuç ~1 M üçgen. Sol altta FPS göstergesi.
  - Caddy: /fpo/ sayfası ve manifest `Cache-Control: no-cache`. Telefon eski sürümü önbellekten açmasın diye.
  - Huawei P30 denemesi: çok daha hızlı. Sağdaki bazı düğmeler ekran dışında kalıyordu: sağ üst düğme sırası, skor tabelası ve XP bildirimi artık güvenli alan (çentik, yuvarlak köşe) boşluğuyla konumlanıyor; Chrome'un sistem yazı boyutuyla yazıyı büyütmesi kapalı (`text-size-adjust`). Gerçek telefonda doğrulanmadı.
  - Saha yeşili koyulaştırıldı (shader'da çim x0,5, 3D çim yaprakları da), top daha görünür. Tüm cihazlarda.
- **Fotoğraf kaynakları (2026-12-12):** 193 fotoğraf tarandı: 151 eşik üstü, 31 gözle aynı (`trace_sources.cjs --accept`). Kaynağı bulunamayan 11 fotoğraftan 6 tanesi serbest lisanslı Commons fotoğrafıyla değişti (`apply_head.cjs`: ws_015, 036, 070, 093, 151, 194). 5 tanesinde uygun aday yok (ws_040, 061, 150, 159, 196); bunlar silindi ve `NO_FREE_HEAD_PHOTO` listesine girdi. Sonuç: 195 fotoğraf, her birinin CREDITS.md satırı var.
- **Commit edilmemiş:** —
- **Kararlar:**
  - Android uygulaması TWA'dır, yani siteyi Chrome ile tam ekran açar. Oyun güncellemesi için yeni APK gerekmez, `deploy_fpo.sh` yeterlidir.
  - İmza anahtarı (`fpo-release.jks`) kaybolursa uygulama güncellenemez; yedeklenmeli.
  - Kurallar yalnızca `.agents/rules/` altında; git kuralları yalnızca `AGENTS.md` §4'te.
  - Handoff yalnızca bu dosyada.
  - Ana dal `main`.
  - Git kimliği (genel): Ali Murat Erkorkmaz <alimurat@alimurat.com>.
  - Fotoğraf kimliği yalnızca dosya bilgisinden alınır (Wikipedia ana görseli, oyuncunun Commons kategorisi ya da ad ve soyadı geçen dosya adı); yüzden kimlik tahmini yapılmaz.
  - Yandan çekilmiş fotoğraflar reddedilir; bunlar yüz projeksiyonunu bozar.
  - MatchEngine deterministik değil, bu yüzden replay yeniden simülasyon değil kayıtlı anlık görüntülerdir.
  - Tezahürat: gerçek kayıtlar (CC0/CC BY/CC BY-SA, kullanıcı seçimi: Türk + Avrupa karışık) `public/assets/audio/chants/` altına; yoksa sentez koro çalar. Kayıtlar -23 LUFS'a normalize edilir.
  - Yayın: oyun AMENIUM ile aynı Lightsail sunucusunda (18.158.68.178), **https://ameborsa.com/fpo/** (çalışıyor; Caddy'de ameborsa.com bloğunun içinde `handle_path /fpo/*`) ve `fpo.ameborsa.com` (Caddy bloğu hazır, DNS A kaydı yetkili bölgede henüz yok). Dosyalar `/srv/fpo`; derleme göreli taban (`base: './'`, kodda `assetUrl()`), tek kopya iki adreste de çalışır. ameborsa.com Cloudflare'de değil, DNS AWS'de. SSH anahtarı `c:\projects\test project\LightsailDefaultKey-eu-central-1.pem` (git'e girmez).
  - Oyuncu görünümü kayıtlı oyundan değil koddaki veriden gelir (`storage.ts` yüklemede yeniler).
  - `launch_fpo.cmd` hâlâ 127.0.0.1'e bağlı: telefona açmak (LAN, HTTPS tünel ya da yayın) kullanıcının kararını bekliyor.
- **Sıradaki adım:** Fotoğraf değişikliklerini kullanıcı onayıyla commit et ve `deploy_fpo.sh` ile yayınla. Sonra, kullanıcının dediği gibi, yüz ve vücut iyileştirmeleri (bkz. Backlog: fotoğraf kalitesi, kafa takibi).

### Gemini
- **Son oturum:** 2026-12-12 (Antigravity kaydına göre son komut `/compact`, 10:22)
- **Çalışma yeri:** ana klasör, dal `main`
- **Yapılan (2026-12-11):** Yüz projeksiyonu yeniden yazıldı, dribbling düellosu sonsuz dönme hatası düzeltildi (bkz. Son değişiklikler).
- **Üstlenilen dosyalar:** yok
- **Commit edilmemiş:** —
- **Kararlar:** —
- **Sıradaki adım:** Gemini bir sonraki oturumda bu bölümü doldurmalı. `brain/` klasöründe kalan açık işler varsa (task list, plan) aşağıdaki Backlog'a taşınmalı.

## Backlog

Yol haritası: `docs/design_spec.md` §4. Aşama 1–6'nın hangilerinin tamamlandığı henüz işaretlenmedi.

- [ ] Yol haritası aşamalarının (1–6) durumunu kontrol edip buraya işaretle.
- [x] `landmarks.json`'da yüzü bulunamayan 9 fotoğraf (200 fotoğraftan 191'i bulundu) için landmark üret. → 7'si yapıldı (2026-12-12, Claude), kalanlar aşağıda.
- [ ] `ws_150` Kenan Yıldız ve `ws_196` Kolo Muani: Commons'ta önden çekilmiş serbest lisanslı fotoğraf yok (hepsi profil). Oyun eski yama yöntemini kullanıyor. Yeni fotoğraf yüklenirse: `node scripts/facelm/find_candidates.cjs ws_150 ws_196`.
- [ ] Kullanıcı listesi (2026-12-12):
  1. Topu alan oyuncu rakip yaklaşınca kendi etrafında dönüyor; çalım atmalı ya da boştaki arkadaşına pas vermeli.
  2. Kaleci neredeyse her şutu kurtarıyor ve zaman zaman ışınlanıyor.
  3. Top sürme animasyonu kötü.
  4. Yakın planda yüzler kötü görünüyor; kamera bu kadar yaklaşmamalı.
  5. Çok fazla faul var.
  6. Tezahürat yalnızca uğultu; seyirci şarkıları gibi sesler eklenmeli.
  7. REPLAY özelliği.
  8. Telefondan erişim: Android'de tek dokunuşla açılan ikon.
- [ ] Telefon: oyuna dokunmatik kontrol yok; telefonda yalnızca izleme ve sesli koçluk (HTTPS gerekir) anlamlı.
- [ ] `AthleteModelManager`: kafa takibi (top/kameraya bakma) hiç çalışmıyor; kemik `'mixamorig:Head'` adıyla aranıyor ama GLTFLoader adı `mixamorigHead` yapıyor.
- [ ] Yüz fotoğrafı kalitesi (2026-12-12 gözle tarama): yandan/uzak/bulanık/aksesuarlı ya da aşırı kırpılmış fotoğraflar yüz dokusunu bozuyor. Örnekler: ws_017, 036 (yalnız gözler), 039, 052 (kulaklık), 057, 070, 072 (güneş gözlüğü), 123 (şapka), 151, 157, 162, 175 (şapka), 187, 188, 197.
- [ ] 191 eski fotoğrafın kalite taraması (yandan, bulanık ya da küçük yüzler), `scripts/facelm` ile. Wikimedia istek sınırı yüzünden saatler sürebilir.
- [ ] `npm run gen-models`, var olmayan `scripts/run_blender_export.py` dosyasını çağırıyor: düzelt ya da kaldır.
- [ ] `scripts/bake_face_projection.py` içindeki sabit mutlak yolları script konumuna göre göreli yap.

## Son değişiklikler

En yeni en üstte, tarih, ajan, tek satır.

- 2026-12-12 · Claude: Yüz fotoğraflarının kaynakları çıkarıldı (CREDITS.md 195 satır); kaynağı bilinmeyen 6 fotoğraf serbest lisanslıyla değişti, 5 tanesi silindi (`NO_FREE_HEAD_PHOTO`).
- 2026-12-12 · Claude: Telefon modu (Galaxy A14/P30: kare başına ~19 M → ~1 M üçgen, basit seyirci ve koltuk, FPS göstergesi, güvenli alan), daha koyu saha yeşili, Android uygulaması (TWA, `android/`, `scripts/build_android.sh`, https://ameborsa.com/fpo/fpo.apk).
- 2026-12-12 · Claude: Oyun yayında: https://ameborsa.com/fpo/ (Lightsail + Caddy, `scripts/deploy_fpo.sh`); dokunmatik kontroller; göreli dosya yolları (`assetUrl`); 12 serbest lisanslı tezahürat kaydı; fotoğraf kaynak tarama aracı.
- 2026-12-12 · Claude: Seçici sesli asistan, 200 oyuncunun saç/sakal/boy/kilo verisi, forma dokusu yönü, şut yüksekliği (tek/çift basış), kayıtlı tezahürat oynatıcısı.
- 2026-12-12 · Claude: Kullanıcının 8 maddelik listesi (AI pas/çalım, kaleci, animasyon, kamera, faul, tezahürat, replay, PWA ikonları).
- 2026-12-12 · Claude: 7 oyuncunun yüz fotoğrafı Commons'tan yenilendi, `landmarks.json` 191 → 198 kayıt; `scripts/facelm/` aracı eklendi.
- 2026-12-12 · Claude: İki ajanlı kural ve devir-teslim sistemi kuruldu.
- 2026-12-11 · Gemini: Yüz projeksiyonu yeniden yazıldı (Blender bake `face_projection.bin` + `landmarks.json`, göz ve ağız üzerinden affine uydurma, ten rengi maskesi, renk eşlemeli karışım).
- 2026-12-11 · Gemini: `MatchEngine.resolveDribbleDuel`: 0,75 saniyeyi aşan düello çözülüyor, kaybeden aksiyon bekleme süresi alıyor (sonsuz dönme bitti).
- 2026-12-11 · Gemini: `.xp-toast` kutuları yarı saydam pembe, 16px. Topu süren oyuncunun isim etiketi ölçeği `0.036*viewH` (en az 0.14).
