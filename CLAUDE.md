# CLAUDE.md — Claude Code

Ortak protokol ve her zaman geçerli proje kuralları:

@AGENTS.md
@.agents/rules/00-core.md

## Kapsamlı kurallar (dokunmadan önce oku)

Bu kurallar her zaman yüklenmez. İlgili dosyalara dokunmadan önce oku:

| Dokunulacak yer | Kural dosyası |
|---|---|
| `scripts/**`, `public/assets/**` | `.agents/rules/20-asset-pipeline.md` |

Yeni bir `.agents/rules/*.md` dosyası eklenirse: `trigger: always_on` ise yukarıya `@` ile eklenir, değilse bu tabloya bir satır yazılır. Kural metni buraya kopyalanmaz.

## Claude'a özel

- Handoff `STATUS.md` → **Agent handoff → Claude** bölümüne yazılır. Projeyle ilgili bilgi kişisel belleğe (`~/.claude/projects/.../memory`) değil projeye yazılır; Gemini o belleği göremez.
- Commit mesajları `AGENTS.md` §4 formatındadır. Son satırlar:
  ```
  Agent: claude
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  ```
- Aynı anda çalışırken worktree `AGENTS.md` §5'teki yol ve dal adıyla açılır (`../3Dtest-wt/claude-<iş>`).
- Shell: Windows. PowerShell 5.1 ve Git Bash mevcut.
