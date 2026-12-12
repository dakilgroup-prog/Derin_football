# GEMINI.md — Google Antigravity (Gemini)

Ortak protokol `AGENTS.md`, proje kuralları `.agents/rules/*.md` dosyalarındadır; Antigravity bunları otomatik okur. Burada yalnızca Gemini'ye özel notlar bulunur, kurallar tekrarlanmaz.

## Gemini'ye özel

- **Özel alan projeye taşınır.** Antigravity'nin `brain/` artefaktları (implementation plan, task list, walkthrough, `scratch/` scriptleri) Claude'a görünmez.
  - Kalıcı kararlar ve sıradaki adım → `STATUS.md` → **Agent handoff → Gemini**
  - Tekrar kullanılacak scriptler → `scripts/`
  - Belgeler → `docs/`
- **Kısa yanıt kuralı handoff'u kapsamaz.** Genel "kısa yanıt / uzun özet yok" kuralı (quota-saver eklentisi) sohbet için geçerlidir. Oturum sonu handoff notu yine de `STATUS.md`'ye yazılır.
- **Git komutları birleştirilmez.** `git add` + `commit` + `push` tek komutta yapılmaz. `AGENTS.md` §4 geçerlidir: dosyalar adıyla eklenir, commit yalnızca kullanıcı onayıyla atılır. Commit mesajının son satırı `Agent: gemini` olur.
- Aynı anda çalışırken worktree `AGENTS.md` §5'teki yol ve dal adıyla açılır (`../3Dtest-wt/gemini-<iş>`).
- Kota tasarrufu kuralları (alt ajan kullanımı, paralel araç çağrısı) bilgisayar genelindeki quota-saver eklentisindedir; burada tekrarlanmaz.
