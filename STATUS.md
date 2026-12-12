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
- **Üstlenilen dosyalar:** yok
- **Commit edilmemiş:** yok (yüz fotoğrafları kullanıcı onayıyla commit'lendi)
- **Kararlar:**
  - Kurallar yalnızca `.agents/rules/` altında; git kuralları yalnızca `AGENTS.md` §4'te.
  - Handoff yalnızca bu dosyada.
  - Ana dal `main`.
  - Git kimliği (genel): Ali Murat Erkorkmaz <alimurat@alimurat.com>.
  - Fotoğraf kimliği yalnızca dosya bilgisinden alınır (Wikipedia ana görseli, oyuncunun Commons kategorisi ya da ad ve soyadı geçen dosya adı); yüzden kimlik tahmini yapılmaz.
  - Yandan çekilmiş fotoğraflar reddedilir; bunlar yüz projeksiyonunu bozar.
- **Sıradaki adım:** Kullanıcının 2026-12-12 tarihli 8 maddelik listesi (bkz. Backlog).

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
- [ ] 191 eski fotoğrafın kalite taraması (yandan, bulanık ya da küçük yüzler), `scripts/facelm` ile. Wikimedia istek sınırı yüzünden saatler sürebilir.
- [ ] `npm run gen-models`, var olmayan `scripts/run_blender_export.py` dosyasını çağırıyor: düzelt ya da kaldır.
- [ ] `scripts/bake_face_projection.py` içindeki sabit mutlak yolları script konumuna göre göreli yap.

## Son değişiklikler

En yeni en üstte, tarih, ajan, tek satır.

- 2026-12-12 · Claude: 7 oyuncunun yüz fotoğrafı Commons'tan yenilendi, `landmarks.json` 191 → 198 kayıt; `scripts/facelm/` aracı eklendi.
- 2026-12-12 · Claude: İki ajanlı kural ve devir-teslim sistemi kuruldu.
- 2026-12-11 · Gemini: Yüz projeksiyonu yeniden yazıldı (Blender bake `face_projection.bin` + `landmarks.json`, göz ve ağız üzerinden affine uydurma, ten rengi maskesi, renk eşlemeli karışım).
- 2026-12-11 · Gemini: `MatchEngine.resolveDribbleDuel`: 0,75 saniyeyi aşan düello çözülüyor, kaybeden aksiyon bekleme süresi alıyor (sonsuz dönme bitti).
- 2026-12-11 · Gemini: `.xp-toast` kutuları yarı saydam pembe, 16px. Topu süren oyuncunun isim etiketi ölçeği `0.036*viewH` (en az 0.14).
