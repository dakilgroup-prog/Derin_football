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
- `landmarks.json`, face-api 68 noktalık modelle üretilmiştir (200 fotoğraftan 191'i bulundu). Eksik olanlar eski yama yöntemini kullanır.

## İkili dosyalar ve git

- Büyük ikili dosyalar (`.glb`, `.hdr`, dokular) her değişiklikte depoyu büyütür. Yeniden üretilen asset'ler kullanıcı onayı olmadan commit edilmez. Commit mesajında hangi scriptle üretildikleri yazılır.
- Asset'leri iki ajan aynı anda yeniden üretmez. Üretimden önce ilgili `.glb` dosyası `STATUS.md`'de üstlenilir.
