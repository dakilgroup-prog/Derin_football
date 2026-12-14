---
trigger: glob
globs: "scripts/**, public/assets/**"
---

# 3D asset hattı (Blender / GLB / yüz projeksiyonu)

`scripts/` ya da `public/assets/` altında çalışırken geçerlidir.

## Blender

- Python scriptleri **headless Blender 4.4** ile çalışır:
  `"C:\Program Files\Blender Foundation\Blender 4.4\blender.exe" --background --python scripts/<script>.py`
- Üreticiler:
  - `build_photoreal_athlete.py` → `public/assets/models/soccer_athlete.glb`
  - `build_stadium_and_crowd.py`, `build_multimap_crowd.py` → stadyum ve seyirci
  - `generate_athlete_glb.py` → eski/basit sporcu
- Kaynak dosyalar `assets_staging/` altındadır (MakeHuman, mocap). Bu klasör git'e girmez; silinmez, taşınmaz.
- `npm run gen-models`, var olmayan `scripts/run_blender_export.py` dosyasını çağırır. Bu komut çalışmaz; scriptleri doğrudan Blender ile çalıştır.

## Yüz projeksiyonu

- Akış: `src/data/faceProjection.ts` + `public/assets/models/face_projection.bin` + `public/assets/heads/landmarks.json`.
- `face_projection.bin` dosyası `scripts/bake_face_projection.py` ile yeniden üretilir.
  - Script `soccer_athlete.glb` dosyasını okur.
  - İçinde **sabit mutlak yollar** vardır (`C:\Users\AME\3Dtest\...`). Worktree'de çalıştırmadan önce yolları düzelt; yoksa ana klasördeki dosya ezilir.
  - `soccer_athlete.glb` yeniden üretilirse bu bake **tekrar çalıştırılmalıdır** (UV adası ve iskelet değişebilir).
- `landmarks.json`, face-api 68 noktalık modelle üretilmiştir (200 fotoğraftan 198'i bulundu). Eksik olanlar eski yama yöntemini kullanır.

## Kafa fotoğrafları (`public/assets/heads/ws_*.jpg`) — `scripts/facelm/`

- Kurulum: `cd scripts/facelm && npm ci` (`node_modules` git'e girmez).
- Aday bulma: `node scripts/facelm/find_candidates.cjs <ws_id...>`.
  - Yalnızca Wikimedia Commons'taki serbest lisanslı fotoğraflar kullanılır.
  - Kırpma, mevcut kafaların kadrajıyla yapılır: göz arası genişliğin %17'si, göz hizası yukarıdan %40.
  - Adaylar proje dışındaki bir önbellek klasörüne yazılır.
- Uygulama: `node scripts/facelm/apply_head.cjs <ws_id> <aday_no>`. Fotoğrafı değiştirir, landmark'ı yalnızca o oyuncu için `landmarks.json`'a ekler ve `public/assets/heads/CREDITS.md`'ye kaynak, yazar ve lisans yazar (CC BY ve BY-SA için zorunlu).
- Kaynak bulma: `node scripts/facelm/trace_sources.cjs [ws_id...]` (`--accept <ws_id...>`: eşiğin hemen altında kalan ama yan yana bakınca aynı olan fotoğrafı kaynak olarak işaretler). Mevcut fotoğrafı Commons'taki serbest lisanslı dosyalarla göz hizasından karşılaştırır (aynı fotoğraf ≥ 0,90, aynı kişinin başka fotoğrafı ≤ 0,5; eşik 0,85). Sonuçlar önbellekteki `sources.json`'a yazılır; `--write-credits` eşleşenleri `CREDITS.md`'ye ekler. Eşleşmeyenin kaynağı bilinmiyor demektir, değiştirilir.
- Uygun serbest aday yoksa (bulanık, yandan, yüz yok): `public/assets/heads/<ws_id>.jpg` silinir, `landmarks.json` girdisi kaldırılır, oyuncu `src/data/headPhotoService.ts` → `NO_FREE_HEAD_PHOTO` listesine eklenir. Menüler üretilen portreyi, 3D kafa varsayılan dokuyu kullanır; Wikipedia'dan canlı çekilmez.
- `find_candidates.cjs` 16 MP'den büyük görüntüleri atlar; tfjs-wasm bunlarda süreci yakalanamaz biçimde çökertiyor (`Aborted()`).
- Ortak Commons kodu (oyuncu listesi, API, aday dosyalar, kırpma puanı, CREDITS satırı): `scripts/facelm/commons.cjs`.
- Landmark'ları yeniden ölçmek: `node scripts/facelm/apply_head.cjs --landmarks <ws_id...>`, hepsi için `--landmarks --all`.
- Kimlik yalnızca dosya bilgisinden alınır (Wikipedia ana görseli, oyuncunun Commons kategorisi, ad ve soyadı geçen dosya adı). Seçimden önce adaylar gözle kontrol edilir; yandan çekilmiş fotoğraflar reddedilir.
- Wikimedia sık istek gönderilince 10 dakikaya kadar bekletir. Araç bu süreleri bekler ve API yanıtlarını önbellekte tutar.

## Yüksek çözünürlüklü yüz dokuları (`public/assets/faces/`) — `scripts/facelm/build_faces.cjs`

- 3D kafa, varsa `faces/<ws_id>.jpg` dosyasını kullanır: 384×512, gözler yatay, göz arası 136 px (yüz adasında göz arası ~132 texel). 68 landmark `faces/landmarks68.json` içindedir. Yoksa eski 256 px `heads/` yolu çalışır.
- `landmarks68.json` içinde ayrıca:
  - `_template`: ortalama önden yüz, mesh birimlerinde. Çene noktaları mesh siluetine oturtulmuştur.
  - `_mean`: ortalama yüz, yalnızca gözlere göre normalize edilmiş. Yüz şekillendirme için kullanılır.
  - Yenilemek için: `build_faces.cjs template [--from-cache]`.
- Akış:
  1. `scan` (aday bulma ve puanlama). Puanı belirleyenler: yüzün önden olması (burun-göz ve çene simetrisi), çözünürlük (küçük yüzde 1920/3840 px küçük resim ya da orijinal indirilir, yalnızca yüz bölgesi çözülür), keskinlik, açık ağız, göz açıklığı ve kalabalık.
  2. `sheet` (gözle kontrol sayfası).
  3. Seçimler `scripts/facelm/face_picks.json` dosyasına yazılır. `0` mevcut fotoğrafı korur.
  4. `apply --auto`: `faces/`, `heads/`, her iki landmark dosyasını ve `CREDITS.md`'yi yazar.
- Gözle kontrolde reddedilenler:
  - aynı adlı başka kişi (ör. oyuncu Kim Min-jae)
  - çok genç yaştan fotoğraf
  - bulanık ya da yandan çekilmiş fotoğraf
  - açık ağız veya dişleri gösteren gülüş (3D dudaklar kapalı)
- Wikimedia, anonim araçları ~50 istekten sonra 10 dakika bekletir. `scan`, oyuncu başına az istek atar (yalnızca en.wikipedia ana görseli, en fazla 3 alt kategori, tek arama). `--resume` biteni atlar, `--worst-first` en kötü mevcut fotoğraftan başlar. 200 oyuncu saatler sürer.
- Oyunda:
  - `faceProjection.paintProjectedFace68`: 68 noktalık thin-plate spline ile çizer. Yüz çerçevesinin içi (sakal dahil) olduğu gibi alınır. Yan dönük fotoğrafta uzak yarı, yakın yarının aynasıyla doldurulur.
  - `src/rendering/faceShape.ts`: oyuncuya göre mesh şekli; çene, çene ucu, burun, ağız ve kaş.

## Ek saçlar (`public/assets/models/hair_extra.glb`) — `scripts/hair/`

- Üretim: `node scripts/hair/build_extra_hair.cjs`. Blender gerekmez; `pngjs` `scripts/facelm/node_modules` içinden alınır (`cd scripts/facelm && npm ci`).
- Girdiler `assets_staging/` altındadır: `makehuman/{base.obj,targets/}` ve `hair_dl/n<nid>/` (MakeHuman topluluk saçları: `.mhclo`, `.obj`, diffuse `.png`). İndirme adresleri `hair_dl/assets.json` dizinindedir.
- Script, `build_photoreal_athlete.py` gövde karışımını (etnik ve kas hedefleri, 1,80 m) tekrarlar. `soccer_athlete.glb` gövdesi değişirse buradaki karışım da aynı tutulur.
- Doğrulama: `--check` sistem `long01` saçını oturtup GLB'deki `Hair_long` ile karşılaştırır; sapma ~0 mm olmalıdır.
- Yeni saç: `HAIRS` listesine eklenir, oyundaki adı `Hair_<stil>` olur, `src/types/game.ts` → `hairStyle` ve `AthleteModelManager` stil eşlemesi güncellenir. Yalnızca CC0 / CC BY saçlar; kaynak ve yazar `public/assets/models/CREDITS.md`'ye yazılır. Üçgen bütçesi saç başına ~10k.
- Oyun GLB'yi kafa kemiğine bağlar (`AthleteModelManager.loadExtraHair`); GLB bind pozundadır.

## Tezahürat kayıtları (`public/assets/audio/chants/`)

- Yalnızca CC0, kamu malı, CC BY ve CC BY-SA kayıtlar. Her dosya `CREDITS.md`'de yazar, lisans ve kaynakla yer alır.
- İşleme: en yoğun bölüm (≤ 80 sn), mono, -23 LUFS, MP3 80 kbps (ffmpeg). Liste ve tür (`song`, `celebrate`, `clap`) `manifest.json`'dadır; kod değişmeden kayıt eklenip çıkarılır.
- Ezgisi telifli şarkılar (ör. pop şarkıları, "I'm Forever Blowing Bubbles") ve küfürlü/siyasi tezahüratlar alınmaz.

## İkili dosyalar ve git

- Büyük ikili dosyalar (`.glb`, `.hdr`, dokular) her değişiklikte depoyu büyütür. Yeniden üretilen asset'ler kullanıcı onayı olmadan commit edilmez. Commit mesajında hangi scriptle üretildikleri yazılır.
- Asset'leri iki ajan aynı anda yeniden üretmez. Üretimden önce ilgili `.glb` dosyası `STATUS.md`'de üstlenilir.

## Yüz morph'ları (`soccer_athlete.glb`) — `scripts/face/`

- Üretim: `node scripts/face/build_face_morphs.cjs` (`--dry`: yalnızca rapor, `--units`: her MakeHuman poz birimi ayrı morph olarak, ayar için). Blender gerekmez; GLB yerinde düzenlenir.
- Girdiler `assets_staging/` altındadır: `makehuman/{base.obj,targets/,rigs/rig.default.json,rigs/weights.default.json,makehuman_system_assets.zip}` ve `face_dl/face-poseunits.{bvh,json}` (MakeHuman `makehuman/data/poseunits/`, CC0).
- Yöntem: MakeHuman yüz iskeleti (çene, dudak, göz kapağı, kaş kemikleri) poz birimleriyle bükülür, gövde doğrusal karışımlı deri (LBS) ile deforme edilir, fark morph olur. Dişler ve kaşlar `.mhclo` ile bükülmüş gövdeye yeniden oturtulur; alt dişler çeneyle iner. Morph listesi ve birim karışımları scriptteki `MORPHS` tablosundadır.
- GLB'deki gövde ile yeniden kurulan gövdenin köşe eşleşmesi 0 mm olmalıdır (script raporlar, 0,2 mm'yi aşarsa durur). Gövde karışımı `build_photoreal_athlete.py` ile aynıdır; orada değişirse burada da değişir.
- Yeniden çalıştırma önceki çalıştırmanın eklediklerini siler (`asset.extras.fpoFaceMorphs`). `build_photoreal_athlete.py` GLB'yi yeniden üretirse bu script de tekrar çalıştırılır.
- İskelet, UV ve köşe konumları değişmez; `bake_face_projection.py` yeniden çalıştırılmaz.
- Oyunda: `src/rendering/FaceAnimator.ts` (vizemler, göz kırpma, ifadeler) ve `src/rendering/TalkGestures.ts` (konuşma jestleri).
