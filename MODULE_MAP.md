# FPO — AI Voice Soccer 3D (`c:\Users\AME\3Dtest`) — Module Map

## Quick Architecture Reference (Read Targeted Ranges Only)

- **Entry & App Shell:**
  - `index.html` — Full-screen 3D stadium canvas, graphical TV broadcast scorebug (`#sb-home-crest`, `#sb-home-code`, `#sb-away-code`, `#sb-away-crest`), speech functionalities ON/OFF toggle (`#hud-speech-toggle-btn`), toggleable HUD windows (`#win-voice`, `#win-radar`, `#win-player`, `#hub-header`), and bottom-centered continuous speech (`#hud-speech-rec-label`, light blue / black text) & TTS reply (`#hud-tts-reply-label`, light teal / black text) labels.
  - `src/main.ts` — `SoccerGameApp` lifecycle, `refreshTeamBrandingEverywhere()`, speech enable/disable toggle (`syncSpeechToggleUi`), continuous voice callbacks, Hub tabs, and hardened `requestAnimationFrame` render loop.
  - `src/styles/main.css` — Graphical scorebug, 3-panel transfer & replacement studio, speech ON/OFF pill styles, toggleable glass panels, and bottom-centered speech/TTS label styles.
  - `launch_fpo.cmd` — Desktop `FPO` shortcut launcher (`http://localhost:5173` + optional local neural TTS sidecar on port `8765`).

- **3D Match Simulation & Ball Physics:**
  - `src/engine/MatchEngine.ts` — 11v11 / 7v7 / 5v5 simulation, 22 players + 3 officials (`REF`, `AR1`, `AR2`), exact 3D boot/header contact, 9-clip goalkeeper AI, choreographed set-piece rituals (`KICKOFF`, `FREE_KICK`, `PENALTY`, `OFFSIDE`, `THROW_IN`, `CORNER`) with 3.6s foul ground struggle, vanishing spray, yellow/red cards, and live coached tactical overrides.
  - `src/engine/BallPhysics.ts` — 4-substep aerodynamic drag, Magnus curve spin, turf bounce/rolling friction, cylindrical post/crossbar collisions, and goal/corner/goal-kick/throw-in boundary detection.
  - `src/engine/InputController.ts` — Hybrid keyboard (`WASD`, `Shift`, `Space`, `K`, `U`, `Enter` Shoot, `Q`, `C`, `1-5`) & HTML5 Gamepad controls. Offside ON/OFF toggle lives in `index.html` (`#hud-offside-btn`) → `matchSettings.offsideEnabled`; close ball control = `MatchEngine.applyCloseBallControl`; GK loose-ball claim = `looseRush` in `stepGoalkeeperAi`.

- **Photorealistic 3D Rendering & Blender Pipeline:**
  - `src/rendering/StadiumRenderer.ts` — UEFA-class 3D stadium (`public/assets/models/stadium_arena.glb`), high-res 3D Jumbotron (`1024x576`), central roof scoreboard (`1024x192`) & pitch-side perimeter LED boards displaying graphical club shields and custom Home/Opponent team names, orthogonal dark-concrete tunnels, multi-map animated 3D crowd, broadcast green turf shader, ACES Filmic post-processing, and symmetric dual-goal broadcast camera.
  - `src/rendering/AthleteModelManager.ts` — Rigged 3D human athletes (`public/assets/models/soccer_athlete.glb`, 29+ skeletal clips + facial morph lip-sync), exact landmark-registered 3D real face photo UV projection (`buildPersonalizedHeadSkinTexture` onto MakeHuman's 90°-CCW face island with harmonized neck/body skin tone), dynamic front-chest graphical team name + back surname/number kits, referee props, and speech bubbles.
  - `scripts/build_photoreal_athlete.py` & `scripts/build_stadium_and_crowd.py` — Blender 4.4 procedural GLB & PBR texture generators.

- **Continuous Bilingual (TR / EN) Voice, Open-Domain AI & Progression:**
  - `src/voice/VoiceCoachSystem.ts` — Always-on continuous `SpeechRecognition` (with 3.5s watchdog heartbeat, 1.35s stuck-interim auto-commit, fresh-instance recycling, and self-echo guard), bilingual tactical NLP, personality-adapted player replies, and non-blocking TTS (`scripts/free_tts_server.mjs` + Web Speech SAPI5).
  - `src/voice/OpenDomainAiEngine.ts` & `vite.config.ts` — ≤20-word open-domain AI answering any question in Turkish & English via frontier cloud LLM (`/api/ai-chat` Vite proxy + direct browser fallback to `text.pollinations.ai/openai`), plus optional Gemini/Groq/OpenAI/Ollama routing.
  - `src/data/worldPlayers200.ts`, `src/data/uniformCatalog.ts`, `src/data/headPhotoService.ts` & `src/data/storage.ts` — 200 world-famous soccer stars with \$1 Billion (\$1,000M) transfer budget, 200 face-cropped real head photographs (`public/assets/heads/ws_001.jpg`..`ws_200.jpg`), 50 world uniforms across 12 kit patterns, automatic Computer opponent team drafting (preserving custom user-entered opponent team names), and IndexedDB persistence (`ai_voice_soccer_db_v3_world200`).
  - `src/ui/TransferAndUniformStudio.ts`, `src/progression/SkillLearningEngine.ts` & `src/ui/ScoutingAndTeamStudio.ts` — Three-panel scrollable \$1 Billion Transfer Market (200 World Stars pool + Selected Squad click-to-replace panel + 50 Uniforms & live 3D fitted-head/kit preview) with Your Team Name & Opponent Team Name graphical inputs, match XP, attribute level-ups, and tactics board.

## Face projection & duel fixes (2026-12-11)
- `src/data/faceProjection.ts`: photo->head projection. `public/assets/models/face_projection.bin` (Blender bake: face-UV texel -> frontal 3D coords in eye-distance units + facing; regenerate with scratch `bake_face_projection.py`) + `public/assets/heads/landmarks.json` (eyes/mouth per photo, face-api 68pt, 191/200; missing ones use legacy patch). Affine fit on eyes+mouth, skin-chroma mask rejects background/hair, colour-matched blend. Called from `AthleteModelManager.buildPersonalizedHeadSkinTexture`.
- `MatchEngine.resolveDribbleDuel`: contested dribble > 0.75s is resolved (carrier breaks free or defender steals), loser gets action cooldown -> no endless spinning.
- `.xp-toast` event boxes: translucent pink, 16px. Ball-carrier name tag scale 0.036*viewH (min 0.14).
