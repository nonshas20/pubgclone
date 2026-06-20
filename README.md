# 🎯 PUBG Clone — First-Person Battle Royale

A browser-based, first-person PUBG-style battle royale shooter built with **Three.js** and **Next.js 16**. Drop from a cargo plane, parachute onto Erangel, loot weapons, survive the shrinking blue zone, and be the last player standing.

> **"WINNER WINNER CHICKEN DINNER!"** 🍗

---

## ✨ Features

### Core Gameplay
- **First-person shooter** with full mouse-look (pointer lock) and WASD movement
- **Plane deploy sequence** — fly across the map in a cargo plane with contrail, then jump and parachute
- **Parachute physics** — free-fall, auto-open at low altitude, or open manually with Space
- **Shrinking blue zone** with 8 progressive phases and escalating damage
- **25–50 AI enemies** (difficulty-scaled) with patrol/chase/attack state machine, line-of-sight detection, and strafing
- **Headshot detection** with 2.2× damage multiplier
- **Loot system** — weapons, ammo, medkits, armor, bandages scattered across the map

### Weapons (6 total)
| Slot | Weapon | Type | Notes |
|------|--------|------|-------|
| 1 | **Karambit** | Knife (melee) | Default. Finger-spin inspect flourish. 55 dmg, 1.8× headshot |
| 2 | **P92 Pistol** | Semi-auto | 15-round mag, 60m range |
| 3 | **Micro SMG** | Full-auto | 30-round mag, fast fire rate |
| 4 | **M4 Rifle** | Full-auto | 30-round mag, 150m range, ACOG-style scope |
| 5 | **S12 Shotgun** | Semi-auto | 8 pellets per shot, devastating at close range |
| 6 | **AWM Sniper** | Bolt-action | 120 dmg, 400m range, 4× scope with mil-dot overlay |

### Throwable
- **Frag Grenade** (press **G**) — arc trajectory, 2.5s fuse, 8m blast radius with falloff
- Detailed explosion: flash light, expanding shockwave ring, fireball with color shift, rising smoke, flying debris

### Difficulty Levels
| Difficulty | Enemies | Accuracy | Damage | Zone Dmg | Notes |
|-----------|---------|----------|--------|----------|-------|
| 🟢 Easy | 15 | 45% | 0.6× | 0.6× | Start with 50 armor |
| 🟡 Normal | 25 | 100% | 1.0× | 1.0× | Default |
| 🟠 Hard | 35 | 140% | 1.4× | 1.6× | Faster enemy fire rate |
| 🔴 Insane | 50 | 180% | 1.8× | 2.5× | Brutal zone, long detection range |

### Visuals & Polish
- **Ray-traced-style rendering**: VSM soft shadows, 4K shadow maps, ACES filmic tone mapping, PMREM environment map for IBL reflections
- **Layered atmospheric fog**: exponential density fog + height-based tint
- **Detailed world**: 220×220m terrain with undulation, 4 towns (Pochinki, Rozhok, Sosnovka, Georgopol), mountains ring, trees (pine + broadleaf), rocks, crates, barrels, power line towers, roads with lane markings
- **Detailed weapon viewmodels**: picatinny rails, iron sights, ejection ports, curved magazines, stocks, muzzle devices (suppressor/flash hider), scope with lenses and turrets
- **Sniper scope overlay**: black vignette with mil-dot crosshair when ADS
- **Valorant-style kill banner**: animated skull-in-hexagon logo, "ELIMINATED" text, victim name, headshot badge, two-tone chime sound
- **Hit markers** (white for body, red for headshot)
- **Damage direction indicators** (red arrows pointing toward attackers)
- **Kill feed** with weapon/killer/victim
- **Minimap** with player, enemies, zone circle, roads
- **Synthesized audio** via WebAudio: gunshots, explosions, reloads, pickups, plane engine, wind whoosh, kill chime

### Animations
- **Reload animation** — weapon dips and tilts forward, then snaps back
- **Inspect animation** (press **F**) — guns do a showcase rotation; Karambit does a finger-spin flourish
- **Grenade throw animation** — wind back, throw forward, recover
- **View bob** while walking, **ADS lerp** with FOV zoom
- **Muzzle flash** light + mesh on every shot
- **Bullet tracers** and **impact sparks**

---

## 🎮 Controls

| Input | Action |
|-------|--------|
| **WASD** | Move |
| **Mouse** | Look |
| **Left Click** | Shoot / Melee swing (knife) |
| **Right Click** | Scope / ADS (aim down sights) |
| **Space** | Jump · Deploy from plane · Open parachute |
| **Shift** | Sprint |
| **Ctrl** | Crouch |
| **R** | Reload |
| **F** | Inspect weapon |
| **G** | Throw grenade |
| **1–6** | Switch weapons (1=Knife, 2=Pistol, 3=SMG, 4=AR, 5=Shotgun, 6=Sniper) |
| **Q** | Quick-swap to next weapon |
| **Esc** | Pause |

---

## 🚀 Quick Start

### Prerequisites
- **Node.js 18+** (or [Bun](https://bun.sh) for faster installs)
- A modern browser with WebGL 2 support (Chrome, Firefox, Edge, Safari)

### Install & Run

```bash
# Clone the repo
git clone https://github.com/nonshas20/pubgclone.git
cd pubgclone

# Install dependencies (pick one)
npm install
# or
yarn install
# or (recommended — fastest)
bun install

# Start the dev server
npm run dev
# or
bun run dev
```

Open **http://localhost:3000** in your browser.

### Play
1. Pick a difficulty on the menu (Easy / Normal / Hard / Insane)
2. Click **▶ DEPLOY**
3. Click the screen to lock your mouse
4. Ride the plane, then press **Space** to jump
5. Press **Space** again to open your parachute (or auto-open at low altitude)
6. Land, loot, fight, survive!

---

## 🏗️ Build for Production

```bash
npm run build
npm run start
```

The production build serves on **http://localhost:3000**.

---

## 📂 Project Structure

```
pubgclone/
├── src/
│   ├── app/
│   │   ├── page.tsx              # Entry — loads the Game component
│   │   ├── layout.tsx            # Root layout + metadata
│   │   └── globals.css           # Global styles (full-screen game canvas)
│   ├── components/
│   │   └── game/
│   │       ├── Game.tsx          # React wrapper (screen state, HUD wiring, kill banner, grenade counter)
│   │       └── HUD.tsx           # Full HUD overlay (crosshair, scope, minimap, ammo, etc.)
│   └── lib/
│       └── game/
│           ├── engine.ts         # GameEngine class (render loop, input, AI, weapons, zone, audio, grenades)
│           ├── world.ts          # Procedural map builder (terrain, buildings, mountains, trees, roads)
│           ├── enemies.ts        # Enemy factory + health bar sprite
│           ├── loot.ts           # Loot pickup factory + animation
│           └── types.ts          # Weapon defs, difficulty configs, shared types
├── public/                       # Static assets (logo, robots.txt)
├── prisma/                       # Prisma schema (unused by game, part of scaffold)
├── package.json
├── tsconfig.json
├── tailwind.config.ts
├── next.config.ts
└── README.md
```

---

## 🛠️ Tech Stack

| Layer | Tech |
|-------|------|
| **Framework** | Next.js 16 (App Router, Turbopack) |
| **Language** | TypeScript 5 (strict) |
| **3D Engine** | Three.js 0.184 |
| **Styling** | Tailwind CSS 4 + shadcn/ui |
| **State** | React hooks (useState/useRef) + Zustand-ready |
| **Audio** | WebAudio API (synthesized, no asset files) |
| **Package Manager** | Bun (recommended) / npm / yarn |

---

## ⚙️ Configuration

### Mouse Sensitivity
Adjustable in-game via the slider on the pause menu or top-right HUD. Default: `0.0022`. When ADS, sensitivity auto-scales with FOV zoom (scoped = slower, more precise).

### Difficulty
Select on the main menu before deploying. Difficulty cannot be changed mid-match — restart to switch.

### Performance Notes
- The renderer uses **VSM shadow maps** at 4K resolution — high quality but GPU-intensive. If FPS drops, lower `sun.shadow.mapSize` in `src/lib/game/engine.ts`.
- **Environment map** (PMREM) is generated once at startup for IBL reflections on metal/painted surfaces.
- The scene renders at `min(devicePixelRatio, 2)` for crisp visuals without over-rendering on high-DPI displays.

---

## 🧩 Extending the Game

### Add a new weapon
1. Add an entry to `WEAPONS` in `src/lib/game/types.ts`
2. Add the weapon ID to the `WeaponId` type and the slot order arrays in `engine.ts`
3. Add a viewmodel builder branch in `buildViewmodel()` (or reuse `buildGunViewmodel`)
4. Add the weapon to the loot spawn pool in `engine.ts` → `spawnInitialLoot()`

### Add a new enemy type
Modify `createEnemy()` in `src/lib/game/enemies.ts` — add new meshes, health, and a `type` field. Then branch the AI logic in `updateEnemies()` in `engine.ts`.

### Tweak the map
Edit `src/lib/game/world.ts` — the layout is procedurally seeded with `mulberry32(1337)`. Change the seed for a different layout, or add new building/cover types in `buildWorld()`.

---

## 🐛 Troubleshooting

| Issue | Fix |
|-------|-----|
| **Black screen on load** | Check browser console — ensure WebGL 2 is enabled. Update GPU drivers. |
| **Mouse doesn't lock** | Click the canvas once. Some browsers require a user gesture before pointer lock. |
| **Lag / low FPS** | Lower shadow map size in `engine.ts`. Reduce enemy count via difficulty. Close other GPU-heavy tabs. |
| **Audio doesn't play** | Browser autoplay policies require a user click first — click DEPLOY, then the canvas. |
| **Can't kill enemies** | Make sure you're not in plane/parachute phase. Knife has 3.2m range — get close. |
| **Stuck in parachute** | Wait for landing (descent is ~5 m/s with chute open). Or press Esc → Restart. |

---

## 📜 License

MIT — see [LICENSE](LICENSE). Feel free to fork, modify, and share.

---

## 🙏 Credits

Built with:
- [Three.js](https://threejs.org/) — 3D engine
- [Next.js](https://nextjs.org/) — React framework
- [Tailwind CSS](https://tailwindcss.com/) — styling
- [shadcn/ui](https://ui.shadcn.com/) — UI components

Inspired by **PUBG: Battlegrounds** and **Valorant**. This is a fan-made educational project, not affiliated with Krafton or Riot Games.

---

## ⭐ Show Your Support

If you enjoyed this project, give it a star on GitHub! 🌟

Questions? Open an issue at [github.com/nonshas20/pubgclone/issues](https://github.com/nonshas20/pubgclone/issues).
