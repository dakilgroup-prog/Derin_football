# AGENTS.md — İki ajanın ortak çalışma protokolü

Bu projede iki yapay zeka ajanı çalışır: **Claude Code** ve **Google Antigravity (Gemini)**. Dönüşümlü ya da aynı anda çalışabilirler. Bu dosya ikisi için de bağlayıcıdır.

- **Proje kuralları tek yerde:** `.agents/rules/*.md`. Kural başka dosyaya kopyalanmaz.
- **Durum ve devir-teslim tek yerde:** `STATUS.md`. İkinci bir not, handoff ya da backlog dosyası açılmaz.
- **Mimari harita:** `MODULE_MAP.md`.
- **Ajana özel notlar:** `CLAUDE.md` / `GEMINI.md`.

## 1. Oturum başı

1. `STATUS.md` → **Agent handoff** bölümünü oku: diğer ajan en son ne yaptı, hangi dosyaları üstlendi, sıradaki adım ne?
2. `git status --short` ve `git worktree list` çalıştır. Commit edilmemiş değişiklik varsa, bunların kime ait olduğunu handoff'tan bul.
3. Diğer ajanın **üstlendiği dosyalara dokunma**. Gerekirse kullanıcıya sor.
4. Çalışacağın dosyaları `STATUS.md` içindeki **kendi** alt bölümüne "Üstlenilen dosyalar" olarak yaz. Bunu düzenlemeye başlamadan önce yap.
5. Kodu bulmak için önce `MODULE_MAP.md`'ye bak.

## 2. Oturum sonu

1. `STATUS.md` içinde **yalnızca kendi alt bölümünü** güncelle:
   - tarih
   - ne yapıldı (1–3 satır)
   - commit edilmemiş dosyalar
   - alınan kararlar
   - sıradaki adım
2. İşi biten dosyaları "Üstlenilen dosyalar"dan çıkar.
3. Kalıcı bir değişiklik olduysa `STATUS.md` → **Son değişiklikler** bölümüne tek satır ekle.
4. Modül, dosya ya da sorumluluk değiştiyse `MODULE_MAP.md`'yi güncelle.
5. Sonraki oturumda ya da diğer ajanın işine yarayacak her şey projeye yazılır, ajanın özel alanında kalmaz (Antigravity `brain/` klasörü ya da `scratch`, Claude belleği). Scriptler `scripts/` altına, belgeler `docs/` altına gider.

Handoff sohbete değil dosyaya yazılır ve kısa tutulur.

## 3. Dosya sahipliği

- Bir dosya, `STATUS.md`'de bir ajanın "Üstlenilen dosyalar" listesindeyse o ajanındır. Diğer ajan bu dosyayı düzenlemez, formatlamaz, geri almaz.
- **Ortak sıcak dosyalar.** Düzenlemeden önce iki ajanın listesine de bak:
  - `src/main.ts`
  - `src/engine/MatchEngine.ts`
  - `index.html`
  - `src/styles/main.css`
  - `package.json`, `package-lock.json`
  - `vite.config.ts`
  - `MODULE_MAP.md`
- `STATUS.md`: herkes yalnızca kendi alt bölümünü düzenler. "Backlog" ve "Son değişiklikler" bölümlerine yalnızca satır **eklenir**.
- Bağımlılık değişikliği (`npm install <paket>`) aynı anda yalnızca bir ajan tarafından yapılır ve handoff'a yazılır.

## 4. Git ve commit kuralları

- Commit **yalnızca kullanıcı istediğinde ya da onayladığında** atılır. Push ve merge de öyle.
- Dosyalar **adıyla** eklenir: `git add -- <dosya1> <dosya2>`. **Asla** `git add -A`, `git add .` ya da `git commit -a` kullanılmaz.
- Commit'ten önce `git diff --cached --stat` ile yalnızca kendi dosyalarının eklendiği doğrulanır.
- **Yasak:**
  - kendi alanın dışındaki dosyalarda `git stash`, `git reset`, `git checkout -- <dosya>` ya da `git restore`
  - `git clean`
  - `--force` push
  - başkasının commit'ini `--amend` ile değiştirmek
  - `--no-verify`
- Commit mesajı: `<alan>: <kısa özet>`. Örnek: `engine: dribble düellosu süre sınırı`. Gövdede neden yapıldığı yazar. Son satıra `Agent: claude` ya da `Agent: gemini` eklenir.
- Ana dal `main`'dir.

## 5. Aynı anda çalışma (git worktree)

İki ajan aynı anda çalışacaksa:

1. Ana klasörü (`c:\Users\AME\3Dtest`, dal `main`) önce gelen ajan kullanır. İkinci ajan ayrı bir worktree açar:
   ```
   git worktree add ../3Dtest-wt/<ajan>-<iş> -b agent/<ajan>/<iş>
   ```
   Örnek: `../3Dtest-wt/claude-voice-fix`, dal `agent/claude/voice-fix`.
2. Yeni worktree'de `npm install` çalıştırılır (`node_modules` worktree'ler arasında paylaşılmaz).
3. Dev sunucusu farklı portta çalışır: `npx vite --port 5174`. `launch_fpo.cmd` her zaman 5173'ü açar; bu yüzden ikinci kopyayı test etmek için kısayol değil 5174 adresi kullanılır.
4. İkinci ajan, işe başlarken ana klasördeki `STATUS.md` dosyasında kendi alt bölümüne worktree yolunu, dal adını ve üstlendiği dosyaları yazar.
5. Dalın `main`'e birleştirilmesi **yalnızca kullanıcı onayıyla** yapılır. Çakışma çıkarsa ajan kendi tarafını çözer, diğer ajanın değişikliğini silmez; emin değilse sorar.
6. İş bitince worktree yalnızca kullanıcı onayıyla kaldırılır: `git worktree remove <yol>`.
