---
trigger: always_on
---

# Proje çekirdek kuralları — FPO (AI Voice Soccer 3D)

## Proje

- Tarayıcıda çalışan 3D futbol oyunu: sesli koçluk (TR/EN), 200 gerçek oyunculu transfer pazarı, yüz fotoğrafından kafa dokusu.
- Stack: **Vite 5 + TypeScript 5 + Three.js 0.170**. Başka framework yok.
- Tasarım belgesi ve yol haritası: `docs/design_spec.md`. Yalnızca gerektiğinde, ilgili bölümü okunur.
- Kullanıcıyla Türkçe konuşulur. Oyun arayüzü iki dillidir (TR/EN); yeni metinler iki dilde eklenir.

## Komutlar

| İş | Komut |
|---|---|
| Geliştirme sunucusu | `npm run dev` (port 5173). Masaüstü kısayolu: `launch_fpo.cmd` |
| Tip kontrolü | `npx tsc --noEmit`. Her TypeScript değişikliğinden sonra çalıştırılır ve temiz olmalıdır. |
| Üretim derlemesi | `npm run build` (`tsc && vite build` → `dist/`, git'e girmez) |
| TTS sunucusu | `npm run tts-server` (port 8765, isteğe bağlı) |

## Okuma ekonomisi

- Kod aramaya önce `MODULE_MAP.md` ile başla.
- Büyük dosyaları baştan sona okuma. Önce ara, sonra yalnızca ilgili satır aralığını (genelde 80–200 satır) oku. Büyükler:
  - `src/engine/MatchEngine.ts` ~4000 satır
  - `src/rendering/StadiumRenderer.ts` ~2250
  - `src/rendering/AthleteModelManager.ts` ~1500
  - `src/voice/VoiceCoachSystem.ts`, `src/ui/TransferAndUniformStudio.ts`, `src/main.ts` ~1100–1250
- Hiç okunmaz ve taranmaz: `node_modules/`, `dist/`, `assets_staging/` ve `public/assets/` altındaki ikili dosyalar (`.glb`, `.hdr`, `.jpg`, `.png`, `.bin`).

## Gizli bilgi

- API anahtarı, token ya da şifre koda ve git'e yazılmaz. Gerekirse `.env.local` kullanılır (git'e girmez).
- `vite.config.ts` içindeki `/api/ai-chat` proxy'si anahtarsız çalışacak şekilde kalır.
