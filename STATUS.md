# STATUS.md — Proje durumu ve devir-teslim

Durum, backlog ve devir-teslim için **tek** dosya. Kurallar `AGENTS.md` §1–§3'tedir:

- Her ajan "Agent handoff" altında yalnızca kendi bölümünü düzenler.
- "Backlog" ve "Son değişiklikler" bölümlerine yalnızca satır eklenir.

## Agent handoff

### Claude
- **Son oturum:** 2026-12-12
- **Çalışma yeri:** ana klasör (`c:\Users\AME\3Dtest`), dal `main`
- **Yapılan:** İki ajanlı kural sistemi kuruldu:
  - `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `STATUS.md`, `.agents/rules/`
  - `docs/design_spec.md` ve `scripts/bake_face_projection.py`, Antigravity'nin özel klasöründen projeye kopyalandı.
  - `MODULE_MAP.md` sadeleştirildi.
- **Üstlenilen dosyalar:** yok
- **Commit edilmemiş:** yok. `d70b6fc` mevcut projenin ilk hâli; ardından gelen commit kural sistemi.
- **Kararlar:**
  - Kurallar yalnızca `.agents/rules/` altında; git kuralları yalnızca `AGENTS.md` §4'te.
  - Handoff yalnızca bu dosyada.
  - Ana dal `main`.
  - Git kimliği (genel): Ali Murat Erkorkmaz <alimurat@alimurat.com>.
- **Sıradaki adım:** Kullanıcı Antigravity'de aktif kuralları kontrol edecek. `20-asset-pipeline.md` dosyasındaki virgüllü `globs` tanınmıyorsa düzeltilecek.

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
- [ ] `landmarks.json`'da yüzü bulunamayan 9 fotoğraf (200 fotoğraftan 191'i bulundu) için landmark üret. Üretim scripti Gemini'nin `scratch/facelm/detect.js` dosyasında; gerekiyorsa `scripts/` altına taşı.
- [ ] `npm run gen-models`, var olmayan `scripts/run_blender_export.py` dosyasını çağırıyor: düzelt ya da kaldır.
- [ ] `scripts/bake_face_projection.py` içindeki sabit mutlak yolları script konumuna göre göreli yap.

## Son değişiklikler

En yeni en üstte, tarih, ajan, tek satır.

- 2026-12-12 · Claude: İki ajanlı kural ve devir-teslim sistemi kuruldu.
- 2026-12-11 · Gemini: Yüz projeksiyonu yeniden yazıldı (Blender bake `face_projection.bin` + `landmarks.json`, göz ve ağız üzerinden affine uydurma, ten rengi maskesi, renk eşlemeli karışım).
- 2026-12-11 · Gemini: `MatchEngine.resolveDribbleDuel`: 0,75 saniyeyi aşan düello çözülüyor, kaybeden aksiyon bekleme süresi alıyor (sonsuz dönme bitti).
- 2026-12-11 · Gemini: `.xp-toast` kutuları yarı saydam pembe, 16px. Topu süren oyuncunun isim etiketi ölçeği `0.036*viewH` (en az 0.14).
