# 3D AI Voice-Coached Soccer Game — Full Design Specification

## 1. Core Stack & Engine Decision

| Layer | Selected Technology | Rationale |
| :--- | :--- | :--- |
| **3D Engine** | **Three.js (WebGL2 / WebGPU)** + **TypeScript** + **Vite** | Native web execution with 1–3s load times, direct browser Mic/Audio/Gamepad access, PBR + HDRI + custom GLSL grass/skin shaders, and zero Unity WebGL WASM memory/HDRP limitations. |
| **Physics** | **Custom Sub-Stepped Soccer Physics** (+ **Rapier3D WASM** colliders) | Deterministic 120 Hz ball physics with Magnus spin/curve, turf friction, bounce restitution, and player capsule collision resolution. |
| **3D Characters & Mocap** | **Blender Headless Pipeline** → `.glb` Humanoid Rig + **Mixamo / BVH Mocap** | Standardized ~65-bone humanoid skeleton retargeted once so all 500+ players share mocap animations while varying height, build, skin tone, hair, and kit shaders. |
| **Speech-to-Text (Free)** | **Web Speech API (`SpeechRecognition`)** + **Transformers.js Whisper** fallback | Zero-cost real-time streaming mic transcription in Chrome/Edge, with optional offline WebGPU Whisper fallback. |
| **Tactical Brain (Free)** | **Dual-Tier:** `<15 ms` Local Soccer NLP Parser + Optional **Ollama (`qwen2.5:3b`)** | Instant zero-cost tactical execution offline, upgradable seamlessly to open-ended natural dialogue when local Ollama (or a free-tier LLM key) is active. |
| **Text-to-Speech (Free)** | **Local Free Neural TTS Sidecar (`Edge-TTS` / `Kokoro` / `Piper`)** + **Web `speechSynthesis`** fallback | Natural multi-accent male voices at \$0 cost via a lightweight Node/Python local bridge, falling back automatically to browser speech synthesis if run purely static. |
| **UI & Persistence** | **HTML/CSS HUD Overlay** + **IndexedDB** (+ JSON export/import) | Crisp 60 FPS broadcast HUD, radar charts for 500+ players, and persistent career/player progression storage in the browser. |

> [!IMPORTANT]
> **Why Native Web 3D beats Unity for Web Deployment:** Unity's photorealistic pipeline (HDRP) does **not** run on WebGL, and Unity WebGL builds suffer from heavy WASM downloads, strict 2 GB WASM heap limits, single-threaded bottlenecks, and awkward JavaScript bridges for live voice streaming. Three.js with PBR materials, HDRI stadium lighting, instanced grass shaders, and post-processing delivers high-end real-time visuals natively at 60 FPS in the browser.

---

## 2. End-to-End System Architecture

```mermaid
flowchart TD
    subgraph Input["Live User Input (Simultaneous)"]
        KB["Keyboard / Gamepad (Direct Player Control)"]
        MIC["Push-to-Talk Mic (Coach & Teammate Voice)"]
        CAM["Mode & Camera Switcher (Player / Coach / Tactical)"]
    end

    subgraph Voice["Free Voice & Tactical Brain"]
        STT["Free STT (Web Speech API / Local Whisper)"]
        NLP["Fast Tactical Intent Parser + Optional Local Ollama"]
        TTS["Free TTS (Neural Sidecar / Web Speech Synthesis)"]
    end

    subgraph Core["120Hz Match Simulation & Learning Core"]
        BB["Team & Player Tactical Blackboards"]
        UAI["Parameterized Utility AI (22 Players)"]
        PHY["Soccer Ball Physics (Magnus Curve, Pass/Shot Error Cones)"]
        XP["Live Skill XP & Tactical Habit Learning Engine"]
    end

    subgraph Render["60FPS Photorealistic Web 3D Engine (Three.js)"]
        RIG["Rigged Humanoid .GLB + Mocap Animation Blender"]
        STD["PBR Pitch, GPU Instanced Grass, HDRI Stadium & Shadows"]
        HUD["Broadcast HUD, Tactical Minimap & Radio Subtitles"]
    end

    subgraph Data["Persistence & Scouting Studio"]
        POOL["500+ Player Pool (Profiles, 24 Stats, Potential, Voices)"]
        TEAM["Custom Team Builder & Formation Editor"]
        DB["IndexedDB Save State (Skill Growth & Learned Habits)"]
    end

    KB --> PHY
    MIC --> STT --> NLP
    NLP -->|"Structured Command JSON"| BB
    NLP -->|"In-Character Reply"| TTS --> HUD
    BB --> UAI
    POOL --> TEAM --> UAI
    UAI --> PHY
    PHY --> XP --> DB
    DB --> POOL
    PHY --> RIG --> STD
    CAM --> STD
```

---

## 3. Step-by-Step Functional Specification

### Step 1: Real-Time Photorealistic Web 3D, Rigging & Mocap Pipeline
1. **Stadium & Pitch Rendering:**
   - **PBR Lighting:** Physical sky + 4-corner floodlight directional rigs + HDRI environment reflections + ACES Filmic tone mapping.
   - **Turf & Grass:** Mow-striped PBR pitch base normal/roughness maps layered with **GPU-instanced 3D grass blades** around the active camera frustum that bend dynamically, plus crisp chalk markings, goal nets with spring vertex deformation on goal impact, and a low-draw-call 3D stadium bowl with animated crowd billboards.
   - **Post-Processing:** Cascaded Shadow Maps (CSM), Screen-Space Ambient Occlusion (GTAO/SSAO), subtle floodlight Bloom, and broadcast color grading.
2. **Rigged 3D Players & Parametric Diversity:**
   - Automated **Blender Python generation/export script** producing a clean, Mixamo-compatible ~65-bone humanoid `.glb` soccer athlete base mesh.
   - Per-instance GPU customization across all 500+ players: height (`1.65m–2.02m`), torso/leg build scaling, 8 skin-tone PBR presets, modular hair/facial-hair meshes, home/away kit patterns, dynamic jersey numbers, and boot colors.
3. **Mocap Locomotion & Action State Machine:**
   - Retargeted `.glb` mocap clip library: *Idle, Walk, Jog, Sprint, Defensive Jockey/Strafe, Dribble Touch, Short Inside-Foot Pass, Driven Long Pass/Cross, Instep Shot, Standing Tackle, Slide Tackle, Header, GK Ready/Dive Left/Dive Right/Catch, Call-for-Pass Wave*.
   - Smooth 150–250 ms skeletal cross-fading + procedural spine/neck IK so players track the ball visually and turn their heads when responding to your voice.

---

### Step 2: Ball Physics & Simultaneous Player + Coach Control
1. **Authentic Soccer Physics:**
   - 120 Hz fixed-timestep integration for ball velocity $\vec{v}$ and angular spin $\vec{\omega}$:
     $$\vec{F}_{\text{total}} = m\vec{g} - c_d |\vec{v}|\vec{v} + c_m (\vec{\omega} \times \vec{v})$$
   - Enables curled finesse shots, topspin dips, backspin lofted through-balls, turf drag deceleration, and realistic post/crossbar rebounds.
2. **Simultaneous Dual Gameplay Mode:**
   - **Direct Player Control + Voice:** Control your selected outfield player (`WASD` / Left Stick to move, `Shift` / `RT` sprint, `Space/A` pass, `W/Y` through-ball, `D/B` shoot, `S/X` lob/cross, `Q/LB` switch active player) while pressing Push-to-Talk (`V` / `RB`) at any moment to command AI teammates verbally.
   - **Pure Manager / Sideline Mode (`C` toggle):** Release direct player cursor at any instant (before or mid-match) so all 11 teammates run on Utility AI while you coach freely from the touchline, tactical overhead camera, or broadcast camera.

---

### Step 3: Free Voice Recognition, Tactical Brain & Player TTS
1. **Input (STT — \$0):**
   - Hold or toggle `V` (or gamepad bumper). Live transcript streams on-screen via `SpeechRecognition` (or local `Transformers.js` Whisper).
2. **Command Understanding (Dual-Tier Brain — \$0):**
   - **Addressing:** Call a specific player by name (*"Silva..."*), position (*"Left wing..."*, *"Defenders..."*), or address the whole team (*"Everyone..."*). If no name is spoken while you carry the ball, the nearest relevant teammate or receiver responds.
   - **Supported Live Tactical Intents:**

| Category | Example Voice Commands | AI Blackboard Effect |
| :--- | :--- | :--- |
| **Off-Ball Runs** | *"Marco, make a run in behind!"*, *"Overlap on the right!"* | Overrides target player state to `SPRINT_IN_BEHIND` / `OVERLAP_WING` for 6–10s and raises pass-request priority. |
| **Ball Actions** | *"Pass to me!"*, *"Cross it now!"*, *"Take the shot!"*, *"Switch play!"* | Forces AI ball-carrier utility spike on the requested action within 0.3–0.8s (subject to `Coachability` & `Vision`). |
| **Positioning** | *"Stay wide"*, *"Cut inside"*, *"Drop deep to help midfield"* | Shifts persistent tactical anchor zone `(dx, dz)` on the pitch formation grid. |
| **Defense & Pressing** | *"Everyone press high!"*, *"Park the bus"*, *"Man-mark number 9!"* | Adjusts team defensive line height, pressing trigger radius, or assigns tight `MAN_MARK` target ID. |
| **Tempo & Mentality** | *"Calm down, keep possession"*, *"Play direct / fast counter!"* | Modifies team pass-risk threshold, dribble frequency, and sprint stamina burn. |

3. **Spoken Player Replies (TTS — \$0):**
   - Players evaluate their current state (stamina, pressure, marking, personality, and relationship/coachability) and speak back concisely:
     - *High Stamina + Open:* `"On my way Coach, play it behind the fullback!"`
     - *Marked Tightly:* `"I'm doubled up right now, look left!"`
     - *Low Stamina (<20%):* `"Legs are heavy boss, trying to get back!"`
   - Voiced via local neural TTS sidecar (`Edge-TTS` / `Kokoro`, distinct accent/voice per nationality) with automatic zero-config fallback to tuned Web `speechSynthesis`.

---

### Step 4: Pool of 500+ Players, Scouting Database & Team Builder
1. **500+ Player Database Schema:**
   - Procedurally seeded (deterministic + persisted in IndexedDB) pool of **500+ unique footballers** spanning **45+ nationalities** with culturally authentic names, ages (`17–36`), heights, weights, preferred foot, appearance genes, voice accent IDs, and 6 personality types (*Leader, Playmaker, Workhorse, Speedster, Maverick, Anchor*).
   - **24 Core Attributes (`1–99`) + Growth Metadata:**
     - **Physical (6):** Acceleration, Sprint Speed, Stamina, Strength, Agility, Jumping.
     - **Technical (9):** Dribbling, Ball Control, Short Passing, Long Passing, Crossing, Finishing, Shot Power, Tackling, Interceptions.
     - **Mental & Tactical (6):** Vision, Off-the-Ball, Positioning, Composure, Reactions, **Coachability** (governs voice command compliance speed & XP bonus from coaching).
     - **Goalkeeping (3):** Reflexes, Diving, Handling.
     - **Growth Fields:** Current Overall (`OVR`), Hidden Potential (`POT`), Learning Rate, and Personal Tactical Habit Weights.
2. **Scouting & Custom Team Creation Studio:**
   - Browse, search, multi-filter (by position, nationality, age range, minimum attribute sliders, foot, personality), sort, and compare players side-by-side with **hexagonal radar charts** and a **live 3D rotating player model preview**.
   - **Create Unlimited Custom Teams:** Choose club name, 3-letter abbreviation, crest shape/colors, home & away kit colors, default formation (`4-3-3`, `4-4-2`, `4-2-3-1`, `3-5-2`, `5-3-2`), starting XI + 7 substitutes, and captain.
   - Save multiple custom clubs and pit any two created teams (or preset rival clubs) against each other.

---

### Step 5: Live Skill Development & Learning Engine
Players improve in **two distinct, visible ways** as they play and listen to you:

1. **Attribute Mastery XP (Execution Quality):**
   - Every on-pitch action awards micro-XP to the exact attributes used, weighted by match difficulty and age/potential curves:
     - *Example:* Threading a through-ball past two defenders awards XP to `Vision`, `Short/Long Passing`, and `Composure`. As `Short Passing` climbs from `62 → 78`, the physics pass-angle error cone narrows from `±9.5°` to `±3.2°` and ball speed control sharpens noticeably.
2. **Tactical Habit Adaptation (Behavioral Learning):**
   - Each player owns a persistent **Decision Weight Vector** $W_p$ (e.g., `pass_vs_dribble`, `shoot_distance_bias`, `overlap_frequency`, `press_aggression`, `risk_tolerance`).
   - Whenever you give a voice instruction (e.g., telling a young winger *"Cut inside and shoot"* or *"Stop dribbling and pass early"*) and it leads to positive expected threat ($\Delta xT > 0$, shot on target, goal, or clean possession retention), $W_p$ updates via reinforcement learning (`reward × learning_rate × coachability`).
   - Over several matches, **that player begins making those exact runs and choices autonomously** without needing to be told every time!
3. **Post-Match Development Report:**
   - Displays per-player match ratings (`1.0–10.0`), exact attribute level-ups (`+1 Finishing`, `+0.6 Positioning`), and newly acquired Tactical Traits (e.g., *Learned: Early Crosser*, *Learned: High Press Trigger*).

---

## 4. Phased Build Roadmap

> [!TIP]
> Each phase produces a runnable, testable build in `c:\Users\AME\3Dtest` so you can play, inspect visuals, and give feedback incrementally.

- **Phase 1 — Engine Core, PBR Stadium & Soccer Physics:** Vite + TypeScript + Three.js setup, HDRI floodlit stadium, GPU-instanced grass pitch, 120 Hz ball physics with Magnus curve, goal detection, and multi-angle cameras.
- **Phase 2 — Blender 3D Rigged Humanoid Pipeline & Mocap Animations:** Headless Blender script generating the rigged `.glb` soccer athlete + mocap animation clips, parametric kit/body/skin/hair customization, and smooth skeletal animation blending + ball-tracking IK.
- **Phase 3 — 500+ Player Pool, Scouting Studio & Team Builder:** 500+ multi-nationality player generator, IndexedDB persistence, scouting filter/comparison UI with radar charts & 3D preview, and custom club/formation builder.
- **Phase 4 — Full 11v11 Match AI & Simultaneous Dual Control:** Parameterized Utility AI for all positions (GK, Defense, Midfield, Attack), set pieces (kickoff, throw-ins, goal kicks, corners), simultaneous Keyboard/Gamepad player control + instant Manager mode toggle.
- **Phase 5 — Free Live Voice Coaching (STT + Tactical Brain + TTS):** Push-to-Talk mic integration, streaming transcript HUD, fast NLP tactical intent parser (+ optional local Ollama connector), AI blackboard command execution, and free neural TTS sidecar + browser TTS fallback with spatial callouts.
- **Phase 6 — Skill Progression, Tactical Learning & Career Loop:** Live micro-XP tracking, reinforcement updates to player tactical habit weights, post-match progression dashboard, and visual/audio polish.
