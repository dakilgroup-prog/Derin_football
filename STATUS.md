# STATUS.md — Proje durumu ve devir-teslim

Durum, backlog ve devir-teslim için **tek** dosya. Kurallar `AGENTS.md` §1–§3'tedir:

- Her ajan "Agent handoff" altında yalnızca kendi bölümünü düzenler.
- "Backlog" ve "Son değişiklikler" bölümlerine yalnızca satır eklenir.

## Agent handoff

### Claude
- **Son oturum:** 2026-12-15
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
- **Yerinde koşma, kalecinin ortaya gelen şutları, kol duruşu, seyirci uğultusu (2026-12-15, commit edilmedi):**
  - Yerinde koşma: motor klibi niyet edilen hıza göre seçiyor; çarpışma oyuncuyu tutunca ya da `Jockey` sıfır hızda (kornerde savunmacılar, gol kutlaması/tekrar sırasında herkes) ayaklar yerinde adım atıyordu. `AthleteModelManager` artık gerçek yer hızını ölçüyor: adım atan klip (`STEPPING_CLIPS`) 0,3 sn hareketsiz kalırsa duruş klibi (Idle / KeeperReady) gösteriliyor. Ölçüm (180 sn maç): 0,8 sn'den uzun yerinde koşma 41 → 0.
  - Ortaya gelen şut: "yenilecek" zarı vücuda gelen şutta da ~%30 çıkıyordu, sonra top vücudundan geçiyordu (bacak arası). `computeSaveChance`: top vücut hattına ≤0,45 m (0,9 m'de sönen) geliyorsa şans ~0,97 (çok sert şutta biraz az); yan mesafeden, top gelmeden atabileceği adım düşülüyor. Yenilirse top eldivenden sekip omzunun üstünden ağlara düşüyor (`squirmPastKeeper`, `atBody`); kaleye giden yol yoksa blok. Tutamadığı vücut şutu kornere değil önüne sekiyor (`blockOffKeeper`). Kalkarken gelen şuta (dönen top) artık tepki veriyor ve vücuduyla durduruyor. Test: kaleciye 29 şut → 0 gol (önce 10), karışık 38 → 8 gol (önce ~%40), ters dalış 0.
  - Kollar: `KeeperReady`/`KeeperShuffle` eldivenleri sürekli göğüs hizasında öne uzatıyordu (donmuş gibi). Yüklemede kol/ön kol dönüşleri Idle kollarına doğru %50/%55 karıştırılıyor (`softenKeeperStanceArms`, GLB değişmedi): eldivenler bel hizasında (1,25 → ~0,95 m). Oyun uzaktaysa (>34 m) ya da gol kutlanırken kaleci rahat duruyor (Idle/Walk/Jog), duran toplarda da (`restingStance`). Kaleci HOLDING_SAVE dışında topu taşıma kol pozunda kalmıyor.
  - Seyirci: şarkılar arası (7-19 sn) yalnızca ~12 dB altta pembe gürültü vardı. Gerçek stadyum uğultusu (Freesound 206003, habbis92, CC0; Viking–Sarpsborg) 115 sn dikişsiz döngü, mono, -23 LUFS, 80 kbps: `public/assets/audio/ambience/stadium_crowd_bed.mp3` (+ `CREDITS.md`). `MatchSoundEngine` sürekli çalıyor, şarkının ~6 dB altında, tehlikeyle biraz yükseliyor; antrenmanda susuyor.
  - Commit edilmemiş: `src/rendering/AthleteModelManager.ts`, `src/engine/MatchEngine.ts`, `src/audio/MatchSoundEngine.ts`, `public/assets/audio/ambience/` (yeni, 1,1 MB mp3), `STATUS.md`, `MODULE_MAP.md`. Yayın ve kurulum dosyası güncellenmedi.
- **Kaleci kurtarışları ve dalışlar (2026-12-15, commit edildi, yayında değil):**
  - Kaleci topu düz çizgiyle tahmin ediyordu; her şutta güçlü falso var (1-2 m kavis), yanlış yöne dalıyordu. Artık `BallPhysics.predictPlaneCrossing` sürtünme, falso ve sekmeyle topun kalecinin kendi derinliğindeki çizgiyi nerede geçeceğini hesaplıyor (çizgiden çıkmışsa da).
  - Dalış, eldivenler en uçtayken (`GK_SAVE_REACH`: dalışta ~0,4-0,47 sn, ~2,2 m yana) top gelecek şekilde başlıyor; yakın şutta klip ortasından başlıyor. Yan itiş eldiveni topa götürecek kadar. Şut gelirken kaleci 2,6 m/sn'den hızlı kaymıyor (eskiden 7 m/sn ile topun önüne ışınlanıyordu).
  - Kurtarış zarı dalış anında atılıyor. Yenilecekse yine dalıyor ama eldiveni ~0,65 m kısa kalıyor (geç tepki, en geç 0,12 sn önce). Top yine de vücuduna/eldivenine değerse hızı düşüp yönü biraz değişerek ağlara gidiyor (`squirmPastKeeper`, gol şutu atanın). Kurtarış yalnızca top eldivene/vücuda değince (`ballMeetsKeeperBody`), top artık ellere ışınlanmıyor.
  - Dalış sırasında vücut topa dönmüyor (havada dönüp ters yöne dalmış görünüyordu).
  - Animasyon: GLB dalış klipleri yere düştüğü anda kesiliyor (kendi 0,2 sn'lik kalkışı tek kare gibiydi); yüksek dalış 0,2 sn'de yere yatıyor; ~0,25 sn yatıyor; sonra çalışma anında GLB pozlarından üretilen kalkış klibi (yatış → dizüstü → dizden kalkış → hazır duruş, ~1 sn; `AthleteModelManager.buildKeeperRecoveryClips`, `KEEPER_RECOVERY`). Tutulan top kalkış boyunca eldivenlerde, sonra göğüste taşıma pozu ve yavaşça ileri dönüş.
  - Topu kornere/auta çeldikten sonra duran top başlangıcı kaleciyi tek karede ayağa kaldırıyordu; artık kalkışını bitirip sonra yerine yürüyor.
  - Test (40 karışık sert şut): isabetli şutların hepsine tepki, ters dalış 0, kurtarış ~%55-65 (zar ortalaması 0,62). Araçlar scratchpad'de (`gkstats.cjs`, `gkfilm.cjs`, `gkmatch.cjs`), repoda değil.
  - Açık: maçta gol sayısının eskisine göre artıp artmadığı ölçülmedi (eski sürümle karşılaştırma yok). Gerekirse `computeSaveChance` biraz yükseltilir.
- **Taç, saha çevresi, kayan oyuncular, topa yığılma (2026-12-15, commit edildi, yayında):**
  - Taç: top atanın ellerinde (`getHeldBallPoint`, 4 avuç kemiğinin ortası). Yürürken göğüste, düdükte `ThrowIn` klibi 0,28 sn'de (eller başın üstünde) bekliyor, 0,46 sn'de bırakıyor (`setClipAt`). Top ellerden çıkıyor; `BallPhysics.touchlineGrace` 0,4 sn taç çizgisi kontrolünü atlıyor (yeniden taç olmasın).
  - Saha çevresi: stadyum (koltuk, seyirci, çatı bayrakları) x/z'de `BOWL_SCALE = 1.16` büyüdü; beton artık çizgilerden en az 10,6 m. Panolar yanlarda 5,5 m, kale arkasında 6 m, köşelerde açılı pano; yedek kulübeleri panoların arkasında; tünel halısı uzadı. Korner/taç atan artık duvarın içinden geçmiyor.
  - Kayan oyuncular: `AthleteModelManager.update` kök hızını ölçüyor; ayakta duran klipte hareket ediyorsa otomatik Walk/Jog/Sprint (kaleci KeeperShuffle); adım hızı (`STRIDE_SPEED`) ile klip hızı eşleşiyor.
  - Topa yığılma: topa yalnız en yakın oyuncu gidiyor (`isBallHeadingToward`), baskıya en fazla 3 kişi (`countTeammatesCloserToBall`), top bizdeyken diğerleri `computeSupportSpot` ile rakip kaleye doğru açılıyor; forvet zaman zaman ofsayt çizgisinde bekliyor. Ölçüm (`crowd.cjs`): topun 9 m'sinde 3+ oyuncu %27 → ~%15.
  - Kontrol: `tsc` temiz, `npm run build` temiz, başsız testler (taç, korner, 60 sn maç, antrenman) hatasız.
- **Edge sesleri denendi, kapatıldı + düdük (2026-12-14, commit edildi 6c9fba1, yayında):**
  - Azure yerine anahtarsız Edge "Read Aloud" sesleri: `server/edge_worker.py` (edge-tts, sunucuda `/opt/fpo-tts/venv`), `EdgeTts` akışlı MP3, Edge'de olmayan sesler (DE, GB, FR, IT, ES, BR) aynı dilden başka sesle ve perde kaydırmayla.
  - Sorun: Microsoft, çok istek atan adresi yavaşlatıyor (sunucuda satır başı 4-8 sn, ev bağlantısı ~0,9 sn); oyun satırı beklerken mikrofon kapalı. Kullanıcı: anlamıyor, isim öğretilemiyor, cevaplar çok geç; eski hâli daha iyiydi.
  - Karar: Edge yalnız `FPO_TTS_EDGE=1` ile açılır (varsayılan kapalı, canlıda kapalı → 503 → tarayıcı sesleri, eskisi gibi). `VoiceCoachSystem.ts` ve `vite.config.ts` değişiklikleri geri alındı. Venv sunucuda duruyor, kullanılmıyor.
  - Hakem düdüğünün sesi yarıya indi (`MatchSoundEngine.playWhistle`, 0,16 → 0,08). Yayında, yükleyici yeniden derlendi.
  - Edge'i yeniden denemek gerekirse: istekleri ev bilgisayarından yapmak (masaüstü başlatıcı) sunucudan daha hızlı olur; mikrofon bekleme sırasında kapanmamalı.
- **Yüz kalitesi + Batrakov (2026-12-14, commit edildi, yayında):**
  - Yüzler bulanık ve yan fotoğraflarda bozuktu. Nedenleri: 256 px fotoğraf, göz arası ortanca 44 px (doku ~132 ister). Yalnız göz ve ağızdan afin oturtma yapılıyordu. Yüzün yalnız ortası kullanılıyordu.
  - Yeni `scripts/facelm/build_faces.cjs`: Commons'ta aday tarar, puanlar (önden, çözünürlük, keskinlik, ağız/göz). 384×512 yüz kırpması (`public/assets/faces/`) ve 68 landmark üretir. Seçimler gözle kontrol sayfalarından `scripts/facelm/face_picks.json`'a yazılır.
  - Oyun tarafı:
    - `paintProjectedFace68`: 68 noktalı TPS. Sakal dahil tüm yüz kullanılıyor; dönük yüzde ayna dolgusu var. Kaş üstünde koyu saç perçemi atılıyor (alında daha sıkı parlaklık eşiği).
    - `faceShape.ts`: oyuncuya göre mesh şekli, 1,2 cm'ye kadar.
    - Gövde derisi fotoğraftan açıksa aydınlatılıyor.
    - Kahverengi göz dokusunun irisi kırmızıydı, kahverengi yapıldı.
  - 201 oyuncunun hepsi tarandı ve gözle karara bağlandı (`face_picks.json`): 166 yeni yüz kuruldu, 35 oyuncuda mevcut fotoğraf korundu (0). Reddedilenler: yanlış kişi (adaşlar, tablolar, heykeller, duvar resmi), çok genç, bulanık, aşağı bakan. `template` 50 önden yüzle yeniden üretildi.
  - Bilinen sınır: perçemi kaşa değen fotoğrafta (Son) kaşın üstünde koyu iz kalıyor; afro saç tabanı alın çizgisinde koyu bant yapabiliyor (taban dokudan).
  - Aleksey Batrakov `ws_201` eklendi:
    - Galatasaray, CAM, #83, sağ ayak, RUS sesi `ru-RU-DmitryNeural`.
    - Facts'te Galatasaray için `scripts/facts/overrides.json` (Wikidata geride).
    - Eski kayıtlara yeni oyuncu ekleniyor (`storage.ts`, `length >= 200`), denendi.
  - Wikimedia anonim aracı ~50 istekte 10 dk bekletiyor; tam tarama ~9 saat sürdü. Önbellek `%TEMP%/fpo-heads-cache/faces`.
  - Commit, push, deploy ve yükleyici yapıldı. Sıradaki: kullanıcı geri bildirimi.
- **Oyuncu bilgileri ve uydurmama kuralı (2026-12-13, commit edildi, yayında):** Yamal annesinin ve babasının adını uyduruyordu: AI internete bakmıyor, ezberden yazıyor ve istem "gerçek bilgilerle cevap ver, karakterde kal" diyordu. Şimdi `scripts/facts/fetch_player_facts.cjs` Wikidata'dan (Wikipedia maddesi üzerinden) 199 oyuncunun bilgisini `public/assets/data/player_facts.json`'a yazıyor (ebeveyn 56 oyuncuda; Wikidata'da olmayanlar madde cümlelerinden yalnız ad olarak, hepsi cümleleriyle gözden geçirildi). `playerFactsPrompt` bunları ve "uydurma, yanlışı düzelt, bilmediğin özel bilgiyi paylaşma" kuralını üç oyuncu istemine ekliyor. Oyunun kendi AI yoluyla denendi: Yamal anne-babasını doğru söylüyor (TR/EN), "annen Maria" deyince düzeltiyor; Salah ebeveynleri bilinmediği için özel diyor, "Kahire'de doğdun" deyince Nagrig diye düzeltiyor. Bremer Wikidata'da bulunamadı.
- **İsim öğretme (2026-12-13, commit b649ac1, yayında):** Chrome'un tanıyıcısı "Yamal" gibi isimleri bilmiyor ve yerine "camel", "the mall", TR'de "Kemal" yazıyor; eşleştirici doğru yazılmış hâli zaten buluyor. Kullanıcı 4 seçenekten yalnız "isim öğret"i seçti. Antrenman panelinde "🎓 İsim öğret": oyuncu seçilir, adı 3 kez söylenir, tanıyıcının yazdığı (`nameAliases.ts`, localStorage) o oyuncunun takma adı olur; NameMatcher'da tam eşleşme doğrudan çağırır, maç komutlarında da geçer. Başsız denendi (`teach.cjs`: "camel" öğretildi, "camel come here" oyuncuyu çağırdı; doğru yazılan isimde kayıt yapılmadı); isim ölçümü değişmedi (137/145, 2830/2900). Ayrıntı ve `phrases` testi: `MODULE_MAP.md`. Yükleyici bu sürümle yeniden derlendi (`release/FPO-Setup.exe`, 70 MB, bundle `index-o3WF931Y.js`) ve test klasöründe kurulup kaldırıldı.
- **Topsuz koşular + tek tıkla Windows kurulumu (2026-12-13, commit cef80b6 + ef994b7, yayında):**
  - Topu bir takım arkadaşı sürerken diğerleri artık ona koşmuyor. Önceden top taşıyıcıyla birlikte hareket ettiği için öndekiler "top bana geliyor" sanıp ona koşuyordu. Artık `findTeammateCarrier` + `computeSupportSpot` var: forvetler kaleye doğru, ofsayta düşmeden boşluğa koşuyor; orta saha açı veriyor; defans topun arkasında kalıyor. Pas seçimi, pas yolu açık olanı tercih ediyor. Eski sürümle yan yana başsız ölçüldü (`offball.cjs`): taşıyıcının 6 m yakınını hedefleyen arkadaş sayısı 1,33 → 0,32; ona doğru koşanların oranı %41–44 → %22–25; takımda kalan top dokunuşu %43–45 → %55–56.
  - Kurulum: `scripts/build_installer.ps1` → `release/FPO-Setup.exe` (69 MB, git'e girmez). Ayrıntı `MODULE_MAP.md`'de. Test klasöründe denendi: kurulum (3 sn, 349 dosya, kısayollar, kayıt), sunucu + başsız maç (AI sohbeti proxy üzerinden 200, dosya hatası yok), kaldırma. Gerçek Edge pencere modu (pencere kapanınca sunucunun durması) bu makinede başlıklı açılmadığı için denenmedi. İmzasız exe: SmartScreen "Yine de çalıştır" isteyebilir.
  - Sıradaki: kullanıcı yükleyiciyi başka bir PC'de dener (Edge pencere modu ilk kez orada denenecek). İstenirse `FPO-Setup.exe` sunucuya indirme olarak konabilir. Oyun değişince yükleyici yeniden derlenmeli.
- **Aksanlı erkek sesler, isimlerin söylenişi, "git X ile konuş" (2026-12-13, commit 4b55e11, yayında):**
  - Sesler: `/api/tts` artık sunucuda (`server/tts.mjs` + `server/ai-proxy.mjs`, Azure Speech). Her ulusun erkek nöral sesi İngilizce cevabı kendi aksanıyla okuyor (`worldPlayers200.ts` NATION_META: her ülkeye kendi dili ve 1–7 ses; Norveç, Hollanda, Hırvatistan, Polonya… artık İngiliz sesi değil). Anahtar yok: **kullanıcı Azure ücretsiz katmanında (F0, ayda 500.000 karakter) Speech kaynağı açıp `.env.local`'e `FPO_TTS_KEY` ve `FPO_TTS_REGION` yazacak**; deploy bunları `/etc/fpo-ai.env`'e taşır. Günlük toplam 15.000 karakter, IP başına 30/dk, 600/gün; aynı satırlar önbellekten. Anahtar yokken 503 → tarayıcı sesleri. Sahte Azure ile denendi (yanıt, önbellek, hatalı ses, origin, cross-site, günlük sınır, anahtarsız).
  - Tarayıcı yedeği (`maleVoice.ts`): oyuncunun dilinde erkek ses → yoksa o dilin sesi kalınlaştırılmış (pitch × 0,65; kullanıcı aksanı seçti) → yoksa metnin dilinde erkek ses. `useLocalNeuralTts` varsayılan açık; eski kayıtlarda `voiceSettingsRev` ile bir kez açılır; oyuncu sesleri eski kayıtlarda da koddan gelir.
  - İsimler: `src/voice/namePronunciation.ts` her ismi oyuncunun dilindeki söylenişiyle anahtarlar (Fransızca, İspanyolca, Portekizce BR/PT, Almanca, Hollandaca, İtalyanca, Türkçe, Lehçe, Hırvatça/Sırpça, Çekçe, İskandinav, Macarca, Arnavutça, Japonca/Korece, translit); duyulan kelimeler İngilizce (TR modunda Türkçe) okunuşla anahtarlanır. Tanıyıcının 4 alternatifi de deneniyor. Ölçüm (145 söyleniş, 200 kişilik havuz): eski 117 → yeni 137; 11 kişilik kadrolarda 2512 → 2830/2900 doğru, yanlış 12 → 5; 30 sıradan cümlede yanlış alarm 4 → 0. Varsayılan eşik 0,8.
  - "Git Saka ile konuş", "tell Rice to press higher": AI `go_to` eylemi (numaralı takım listesi + mesaj); isim yakalanırsa AI'sız da gider. Oyuncu yürür, arkadaşı drilden çıkıp bekler, mesajı iletir, arkadaşı AI ile cevap verir, ikisi de drile döner; kamera yürüyüşü ve ikiliyi gösteriyor. Başsız denendi (Džeko→Dias, Icardi→Dias).
  - Canlıda: `/fpo/api/tts` Caddy rotası eklendi, anahtar olmadığı için 503 veriyor (oyun tarayıcı seslerine düşüyor); AI sohbeti 200.
  - Sıradaki: kullanıcı `.env.local`'e Azure anahtarını eklerse yeniden deploy; gerçek seslerle Azure ses adlarını doğrula (bir ses adı yanlışsa yalnız o satır tarayıcıya düşer); kullanıcı onaylarsa commit/push.
- **Sunucu tarafı AI proxy (2026-12-13, commit'lendi ve yayında):** Groq anahtarı `.env.local`'de (git'e girmez), sunucuda `/etc/fpo-ai.env` (600 root). Model `openai/gpt-oss-120b` + `reasoning_effort: low` (Groq Llama modellerini kaldırmış; ayarlardaki kullanıcı anahtarı yolu da güncellendi). Canlıda ~0,6 sn yanıt, 45 sn sınırı yok; yerelde dev sunucusu da aynı anahtarı kullanıyor. `server/ai-proxy.mjs` systemd servisi `fpo-ai` (127.0.0.1:8790, MemoryMax 96M, ~27 MB), Caddy `/fpo/api/ai-*` → proxy. Anahtar `.env.local` içindeki `FPO_AI_KEY` ile deploy'da `/etc/fpo-ai.env`'e (root, 600) yazılır; git'e girmez. Anahtar yokken 503 döner, oyun ücretsiz katmana düşer. Sahte sağlayıcıyla denendi (yanıt, IP sınırı, origin, hatalı istek, sağlık). `fpo.ameborsa.com` için DNS kaydı hâlâ yok (önceden de yoktu).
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
- **Yüz, vücut, oyun ve saha (2026-12-13, commit'lendi ve yayında):**
  - Kafa takibi çalışıyor (kemik adı `mixamorigHead`; baş ve boyun topa döner). Müfettiş (inspector) kamerası yüzü kafa kemiğinden izliyor. Etnik/yaş yüz morph'ları kapatıldı: yüzü 2–10 cm kaydırıyor, gözler ve dişler yerinde kalıyordu. Saç rengi doku ortalamasına göre düzeltildi.
  - Yeni saçlar: topuz (Haaland, Raya, Lunin, Söyüncü) ve at kuyruğu (13 oyuncu), `hair_extra.glb` (`scripts/hair/build_extra_hair.cjs`, MakeHuman CC0/CC BY, `public/assets/models/CREDITS.md`). Haaland fotoğrafı yenilendi (ws_164, CC BY-SA, `apply_head.cjs`).
  - Oyun: kontrol edilen oyuncu 0,6 s girişsiz kalınca AI'a geçiyor (pas/çalım, yerinde yürüme bitti). Kamera: top ekran kenarına yaklaşınca geniş plana geçip bakış noktasını topa çekiyor. Duran top: atıcı yerine varmadan düdük çalmıyor (en çok +8 s), korner 3 m geriden koşu, taçta top göğüste taşınıp baş üstüne kalkıyor; taç klibini her kare `Idle`'a çeviren eski hata düzeltildi.
  - Saha: daha koyu ve canlı yeşil, çizgili korner direkleri ve logolu bayraklar, yan hakemlerin elinde bayrak (el kemiği adı düzeltildi), 1,25 m reklam panoları (`PitchAdBoards.ts`: 7 s'de bir kayarak değişen ve akan reklamlar, kurgusal sponsorlar), stadyum adı DERIN FIELD ve logo (`public/assets/branding/derin_field_logo.svg`).
- **Gol, kaleci, kart, antrenman (2026-12-13, commit'lendi ve yayında):**
  - Gol: top çizgide donmuyor, fileye girip yavaşlıyor (`BallPhysics.netGoalSign`), file çarpma yönünde ve hızla orantılı esniyor. Santrayı golü yiyen takım kullanıyor (eskiden topa son dokunanın rakibiydi).
  - Kart: cezalı oyuncu ve 1–2 takım arkadaşı hakeme 3 s itiraz ediyor. Kaleci: kale vuruşunda topu koyup geri geri yürüyor, sonra koşup vuruyor (bazen boştaki stopere kısa pas); tuttuğu topu yakındaki boş arkadaşına elle atıyor ya da degaj yapıyor.
  - Antrenman modu (`TrainingSession.ts`): şut, pas ikilileri, koşu turu; oyuncu adıyla çağrılınca kameraya gelir, yakın planda AI ile sesli sohbet, "dön" ile antrenmana döner. Yüz: yüklemede üretilen `Blink`/`Smile`/`BrowUp` morph'ları (göz kırpma her oyuncuda).
- **Yüz morph'ları, lip-sync, jestler, antrenman (2026-12-13, commit'lendi ve yayında):**
  - `soccer_athlete.glb` içinde gerçek yüz morph'ları: MakeHuman yüz iskeleti + poz birimlerinden (CC0) bake (`scripts/face/build_face_morphs.cjs`, Blender'sız, GLB yerinde). Gövde, dişler (alt dişler çeneyle) ve kaşlarda aynı adlar: 9 vizem + `Jaw_Open`, `Blink_L/R`, `Smile`, `Brow_Up/Down/Inner_Up`, `Mouth_Frown`, `Squint`. GLB 15,3 → 16,8 MB. Yükleme anında üretilen eski morph'lar silindi.
  - `FaceAnimator.ts`: metinden vizem zaman çizelgesi (TR fonetik, EN digraf kuralları), TTS ses başlangıcı/süresi ve kelime sınırlarıyla hizalanır (`speakPlayerVoice` son parametresi); TTS yoksa balonla oynar. `TalkGestures.ts`: konuşurken el/kol jestleri, kelime vuruşları, baş sallama/eğme; kalecinin top taşıma pozu.
  - Antrenman: herkes sürekli çalışıyor (şut devresi, kaleci yakalar ya da topu ağdan/kenardan alıp taşıyıp degajla geri yollar, pas-ve-takip, slalom). Kalabalık sesi kapalı, ses tanıma + TTS açık; çıkışta eski ayarlar geri gelir. Kamera sırayla istasyonları gösteriyor.
  - Denendi: `tsc`, `npm run build`, maç 60 s takılma testi (0), antrenman 54 s probu (kaleci 7 tam döngü), yakın plan konuşma kareleri, jest pozları. Gerçek tarayıcıda TTS sesiyle zamanlama denenmedi.
- **Ses, isim, komut, jest düzeltmeleri (2026-12-13, 2. tur, commit'lendi ve yayında; kullanıcı denedi: çalışıyor):**
  - Oyuncu konuşurken mikrofon kapalı (`holdMicForTts` / `releaseMicAfterTts`), kendi sesini duyup döngüye girmiyor. Ses tanıma donması: `hardRecycle` sonrası `startHung` hiç tetiklenmiyordu (`sessionAlive` ile düzeltildi); bayat ara metin bekçiyi kilitlemiyor.
  - Antrenman İngilizce başlar (tanıma + TTS); dil düğmesi ya da ses ayarı değişirse ikisi de seçilen dile geçer ve antrenmandan sonra da kalır, değişmezse çıkışta eski dil geri gelir.
  - `NameMatcher.ts`: isimler sese göre eşleşir (çok dilli yazım katlama + ağırlıklı edit mesafesi; "Holland" → Haaland, "yokeres" → Gyökeres, "jeko" → Džeko); bulunamazsa çağrı cümlesinde AI kadrodan seçer.
  - Konuşulan oyuncuya söylenen her şey AI'dan JSON ile döner (`askRaw`): `go_back` / `drill` (finishing, passing, dribbling) / `none` + yanıt; oyuncu yanıtı söyleyip yeni istasyonuna gider. AI yoksa yerel anahtar kelime yedeği.
  - Jestler iki kemikli IK ile yeniden yazıldı (bilek düz, avuç yönü ön kol dönüşüyle; kıvrılma yok). Lip-sync: nöral seste ses saati + ses seviyesi + başlama anı, tarayıcı sesinde kelime sınırlarına göre hız uyarlaması, İngilizce yazım kuralları genişletildi.
  - Kaleci, meşgulken ağa giren ikinci topu artık alıyor (önceden ağda kalıyordu).
  - Denendi: `tsc`, `npm run build`, maç 60 s (0 takılma), antrenman 90 s top takibi, isim testi 47/49, komut probu (isim → çağır → "work with the goalkeeper" → şut istasyonuna geçti), dil geri yükleme, kare süresi aynı (14,4 ms).
  - Kullanıcı: "ilk diyalogdan sonra konuşma kilitleniyor". Olası neden: ücretsiz katman 402 verince zincir Chrome yerleşik AI'ye düşüyor, `LanguageModel.create()` model indirilebilir durumdaysa hiç bitmiyor, `aiBusy` sonsuza kadar açık kalıyordu. Düzeltme: yerleşik AI yalnızca `availability() === 'available'` ise ve süre sınırıyla; her AI isteğine 25 sn üst sınır (`withTimeout`), geç gelen eski yanıt atılır, düşünürken söylenen cümle kuyruğa girer; tarayıcı TTS satırı 3 sn'de başlamazsa kuyruk sıfırlanır ve mikrofon geri gelir. Gerçek mikrofonlu Chrome'da 3 diyalog kilitlenmeden geçti.
  - Bulgu: Pollinations ücretsiz katmanı artık IP başına ~45 sn'de bir yanıt veriyor (402 FREE_LIMIT). Tüm AI yanıtlarını etkiler; ses ayarlarındaki API anahtarı (Gemini `AIza…` / Groq `gsk_…`) sınırı kaldırır.
- **Commit edilmemiş:** —
- **Kararlar:**
  - 2026-12-13: Kullanıcı bundan sonra İngilizce iletişim istedi (oyun arayüzü TR/EN kalır).
  - Antrenmanda dil: İngilizce başlar; kullanıcı antrenmanda dili değiştirirse o dil kalır.
  - Yüz morph'ları GLB'ye Node scriptiyle eklenir (Blender ve yüz projeksiyonu bake'i gerekmez; köşe/UV/iskelet değişmez).
  - Yüz morph'ları (`Face_African/Asian/Mature`) kullanılmıyor; düzeltmek için gözler/dişler de morph'lanmalı (Blender).
  - Reklam panolarında gerçek marka yok; sponsorlar kurgusal, DERIN FIELD logosu projeye ait.
  - Oyuncu boyları zaten gerçek veriden (`heightCm`, model ölçeği boy/180); değişiklik gerekmedi.
  - Kale vuruşu kuralla ayaktır; elle atış yalnızca kalecinin tuttuğu topta yapılır.
  - Antrenmanda maç motoru boşaltılır; çıkışta maç yeniden başlar ve menü açılır (açılıştaki gibi).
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
- **Sıradaki adım:** AI kullanımı `https://ameborsa.com/fpo/api/ai-health` ile izlenebilir (Groq ücretsiz katman sınırları). `fpo.ameborsa.com` için DNS A kaydı eklenirse alt alan da çalışır. Nöral TTS için `pip install edge-tts` (yoksa tarayıcı sesi kullanılır). İsteğe bağlı: göz kırpınca fotoğraf dokusu kapakta leke bırakıyor, Blender'da gerçek yüz shape key'leri (göz kırpmada kapak lekesi), Haaland varsayılan kadroda değil, rasta saç (CC BY, ~30k üçgen, ağır), De Bruyne saç rengi fazla turuncu, portre üreticisinde topuz çizimi.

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

- 2026-12-15 · Claude: Yerinde koşma yok (gerçek yer hızına göre duruş), kaleci vücuduna gelen şutu durduruyor (bacak arası yok, blok/sekme), kaleci duruşunda kollar bel hizasında ve uzakta rahat duruş, şarkı arası gerçek stadyum uğultusu (CC0 kayıt).
- 2026-12-15 · Claude: Kaleci: falsolu top tahmini (`predictPlaneCrossing`), eldivenin topla buluştuğu zamanlı dalış, yenilse de deneme, dalışta dönmeme, yere düşüş + çalışma anında üretilen kalkış klipleri, duran top kaleciyi artık tek karede kaldırmıyor.
- 2026-12-15 · Claude: Taç topu atanın ellerinde (`getHeldBallPoint`, `setClipAt`, `touchlineGrace`); stadyum `BOWL_SCALE` 1,16, panolar 5,5/6 m, açılı köşe panoları; kayan oyuncular için otomatik yürüme/koşu ve adım hızı eşleme; topa yığılma azaltıldı, topsuz oyuncular rakip kaleye koşuyor. Edge TTS isteğe bağlı (kapalı), düdük yarı sesle.
- 2026-12-14 · Claude: 201 oyuncu için Commons'ta daha iyi yüz fotoğrafı tarandı, 166 yeni yüz (`public/assets/faces/`, 68 landmark, TPS projeksiyon, oyuncuya göre yüz şekli `faceShape.ts`); Aleksey Batrakov (`ws_201`) eklendi.
- 2026-12-13 · Claude: Oyuncu bilgileri Wikidata'dan (`player_facts.json`, `playerFacts.ts`) ve AI'da uydurmama kuralı.
- 2026-12-13 · Claude: Aksanlı erkek nöral sesler (`/api/tts`, Azure Speech; anahtar bekleniyor), isimler oyuncunun dilindeki söylenişiyle eşleşiyor (`namePronunciation.ts`, tanıyıcı alternatifleri), "git X ile konuş": oyuncu arkadaşına gidip mesajı iletiyor.
- 2026-12-13 · Claude: Oyuncular yalnızca erkek sesle konuşuyor (`src/voice/maleVoice.ts`); cihazda erkek ses yoksa ses kalınlaştırılıyor.
- 2026-12-13 · Claude: Sunucu tarafı AI proxy (`server/ai-proxy.mjs`, systemd `fpo-ai`, Caddy `/fpo/api/ai-*`): kendi Groq anahtarımızla `openai/gpt-oss-120b`, ~0,6 sn yanıt, ücretsiz katmanın 45 sn sınırı kalktı; anahtar `.env.local` → `/etc/fpo-ai.env`, git'e girmez.
- 2026-12-13 · Claude: GLB'de gerçek yüz morph'ları (`scripts/face/build_face_morphs.cjs`), metin/ses tabanlı lip-sync, IK ile konuşma jestleri, antrenmanda herkes çalışıyor (şut, kaleci, pas, slalom), oyuncu konuşurken mikrofon kapalı, antrenman İngilizce, sese göre isim eşleştirme (`NameMatcher`), AI komutları (geri dön / istasyon değiştir), AI isteklerinde süre sınırı (kilitlenme düzeltmesi).
- 2026-12-13 · Claude: Gol fileye giriyor ve file esniyor, santra golü yiyen takımda, kart itirazı, kaleci geri adımlı kale vuruşu ve elle atış, antrenman modu (`TrainingSession`: çağrılan oyuncuyla yakın planda AI sohbet), yüz morph'ları (göz kırpma/gülümseme/kaş); kafa takibi, topuz/at kuyruğu saçları, Haaland fotoğrafı, reklam panoları, korner bayrakları, yan hakem bayrakları, DERIN FIELD logosu, gerçekçi duran toplar, top sürenin otomatik pası/çalımı, kamera düzeltmesi.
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
- 2026-12-13 (Claude): topsuz koşular (`computeSupportSpot`), isim öğretme (`nameAliases.ts`), tek tıkla Windows yükleyici (`installer/`, `scripts/build_installer.ps1`); commit cef80b6, b649ac1, ef994b7, yayında.
