'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { GameEngine, HudState, PhaseInfo } from '@/lib/game/engine'
import { WeaponId, KillFeedEntry, GameStats, Difficulty, DIFFICULTIES } from '@/lib/game/types'
import * as THREE from 'three'
import HUD from './HUD'

type Screen = 'menu' | 'playing' | 'gameover' | 'victory'

export default function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<GameEngine | null>(null)
  const [screen, setScreen] = useState<Screen>('menu')
  const [hud, setHud] = useState<HudState | null>(null)
  const [killFeed, setKillFeed] = useState<KillFeedEntry[]>([])
  const [reloading, setReloading] = useState(false)
  const [reloadProgress, setReloadProgress] = useState(0)
  const [inZone, setInZone] = useState(true)
  const [zoneRadius, setZoneRadius] = useState(110)
  const [nextShrinkIn, setNextShrinkIn] = useState(0)
  const [zonePhase, setZonePhase] = useState(0)
  const [damageDirections, setDamageDirections] = useState<{ id: number; angle: number }[]>([])
  const [hitMarker, setHitMarker] = useState<{ id: number; headshot: boolean } | null>(null)
  const [pickups, setPickups] = useState<{ id: number; label: string }[]>([])
  const [sensitivity, setSensitivity] = useState(0.0022)
  const [difficulty, setDifficulty] = useState<Difficulty>('normal')
  const [finalStats, setFinalStats] = useState<GameStats | null>(null)
  const [pointerLocked, setPointerLocked] = useState(false)
  const [paused, setPaused] = useState(false)
  const [phaseInfo, setPhaseInfo] = useState<PhaseInfo | null>(null)
  const [gamePhase, setGamePhase] = useState<'plane' | 'parachute' | 'ground'>('plane')
  const [killBanner, setKillBanner] = useState<{ id: number; weapon: WeaponId; victimName: string; headshot: boolean } | null>(null)
  const [grenadeCount, setGrenadeCount] = useState(3)

  const pickupIdRef = useRef(0)
  const damageIdRef = useRef(0)
  const hitMarkerIdRef = useRef(0)
  const killBannerIdRef = useRef(0)

  // Init engine when canvas is ready and user starts game
  const startGame = useCallback(() => {
    if (!canvasRef.current) return
    // Clean up existing engine
    if (engineRef.current) {
      engineRef.current.dispose()
      engineRef.current = null
    }
    // Reset state
    setHud(null)
    setKillFeed([])
    setReloading(false)
    setReloadProgress(0)
    setInZone(true)
    setZoneRadius(110)
    setNextShrinkIn(0)
    setZonePhase(0)
    setDamageDirections([])
    setHitMarker(null)
    setPickups([])
    setFinalStats(null)
    setPaused(false)
    setPhaseInfo(null)
    setGamePhase('plane')
    setKillBanner(null)
    setGrenadeCount(3)

    const engine = new GameEngine(canvasRef.current, {
      onHudUpdate: (h) => {
        setHud(h)
        setInZone(h.inZone)
        setZoneRadius(h.zoneRadius)
      },
      onKillFeed: (entry) => {
        setKillFeed((prev) => [...prev.slice(-9), entry])
      },
      onPickup: (label) => {
        const id = pickupIdRef.current++
        setPickups((prev) => [...prev, { id, label }])
        setTimeout(() => {
          setPickups((prev) => prev.filter((p) => p.id !== id))
        }, 1500)
      },
      onHitMarker: (headshot) => {
        const id = hitMarkerIdRef.current++
        setHitMarker({ id, headshot })
        setTimeout(() => {
          setHitMarker((prev) => (prev && prev.id === id ? null : prev))
        }, 400)
      },
      onDamageTaken: (direction) => {
        const id = damageIdRef.current++
        // Direction points from player to attacker; we want angle on screen
        // Compute angle relative to camera yaw (passed via the vector)
        const angle = Math.atan2(direction.x, direction.z) + Math.PI
        setDamageDirections((prev) => [...prev, { id, angle }])
        setTimeout(() => {
          setDamageDirections((prev) => prev.filter((d) => d.id !== id))
        }, 1200)
      },
      onGameOver: (stats) => {
        setFinalStats(stats)
        setScreen('gameover')
      },
      onVictory: (stats) => {
        setFinalStats(stats)
        setScreen('victory')
      },
      onWeaponSwitch: () => {},
      onZoneUpdate: (radius, nextShrink, phase) => {
        setZoneRadius(radius)
        setNextShrinkIn(nextShrink)
        setZonePhase(phase)
      },
      onReloadStateChange: (r, p) => {
        setReloading(r)
        setReloadProgress(p)
      },
      onPhaseChange: (phase, info) => {
        setGamePhase(phase)
        setPhaseInfo(info)
      },
      onKill: (weapon, victimName, headshot) => {
        const id = killBannerIdRef.current++
        setKillBanner({ id, weapon, victimName, headshot })
        // Auto-clear after 2.5s
        setTimeout(() => {
          setKillBanner((prev) => (prev && prev.id === id ? null : prev))
        }, 2500)
      },
      onGrenadeCountChange: (count) => {
        setGrenadeCount(count)
      },
    }, difficulty)
    engine.setSensitivity(sensitivity)
    engine.start()
    engineRef.current = engine
    // Expose engine globally for debugging
    ;(window as unknown as { __gameEngine?: GameEngine }).__gameEngine = engine
    setScreen('playing')

    // Request pointer lock on next click
    setTimeout(() => {
      canvasRef.current?.requestPointerLock()
    }, 100)
  }, [sensitivity, difficulty])

  // Track pointer lock state
  useEffect(() => {
    const handler = () => {
      const locked = document.pointerLockElement === canvasRef.current
      setPointerLocked(locked)
      if (!locked && screen === 'playing') {
        setPaused(true)
      } else if (locked && screen === 'playing') {
        setPaused(false)
      }
    }
    document.addEventListener('pointerlockchange', handler)
    return () => document.removeEventListener('pointerlockchange', handler)
  }, [screen])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      engineRef.current?.dispose()
    }
  }, [])

  const handleSensitivityChange = (v: number) => {
    setSensitivity(v)
    engineRef.current?.setSensitivity(v)
  }

  const handleResume = () => {
    canvasRef.current?.requestPointerLock()
  }

  return (
    <div className="fixed inset-0 bg-black overflow-hidden">
      <canvas ref={canvasRef} className="block w-full h-full" />

      {screen === 'playing' && hud && gamePhase === 'ground' && (
        <HUD
          hud={hud}
          killFeed={killFeed}
          reloading={reloading}
          reloadProgress={reloadProgress}
          inZone={inZone}
          zoneRadius={zoneRadius}
          nextShrinkIn={nextShrinkIn}
          zonePhase={zonePhase}
          damageDirections={damageDirections}
          hitMarker={hitMarker}
          pickups={pickups}
          sensitivity={sensitivity}
          onSensitivityChange={handleSensitivityChange}
          onRestart={() => startGame()}
        />
      )}

      {/* === VALORANT-STYLE KILL BANNER === */}
      {screen === 'playing' && killBanner && (
        <div
          key={killBanner.id}
          className="pointer-events-none absolute left-1/2 top-1/3 -translate-x-1/2 z-30"
          style={{ animation: 'killBannerIn 0.4s cubic-bezier(0.16, 1, 0.3, 1)' }}
        >
          <div className="flex flex-col items-center gap-2">
            {/* Skull + diamond logo (Valorant-style) */}
            <div className="relative" style={{ animation: 'killLogoPulse 0.6s ease-out' }}>
              <svg width="80" height="80" viewBox="0 0 80 80">
                {/* Outer hexagon (gold) */}
                <polygon
                  points="40,4 72,22 72,58 40,76 8,58 8,22"
                  fill="none"
                  stroke="#ffcc33"
                  strokeWidth="3"
                  style={{ filter: 'drop-shadow(0 0 8px rgba(255,204,51,0.7))' }}
                />
                {/* Inner hexagon (darker) */}
                <polygon
                  points="40,12 64,26 64,54 40,68 16,54 16,26"
                  fill="rgba(20,20,20,0.85)"
                  stroke="rgba(255,204,51,0.4)"
                  strokeWidth="1"
                />
                {/* Skull icon (stylized) */}
                <ellipse cx="40" cy="36" rx="14" ry="13" fill="#f4e9d4" />
                <rect x="32" y="46" width="16" height="8" rx="2" fill="#f4e9d4" />
                {/* Eyes */}
                <circle cx="34" cy="36" r="3" fill="#1a1a1a" />
                <circle cx="46" cy="36" r="3" fill="#1a1a1a" />
                {/* Nose */}
                <polygon points="40,40 38,44 42,44" fill="#1a1a1a" />
                {/* Teeth gaps */}
                <rect x="34" y="48" width="2" height="6" fill="#1a1a1a" />
                <rect x="39" y="48" width="2" height="6" fill="#1a1a1a" />
                <rect x="44" y="48" width="2" height="6" fill="#1a1a1a" />
              </svg>
              {killBanner.headshot && (
                <div
                  className="absolute -top-2 -right-2 px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold font-mono rotate-12"
                  style={{ animation: 'headshotPop 0.3s ease-out' }}
                >
                  HEADSHOT
                </div>
              )}
            </div>

            {/* "ELIMINATED" text */}
            <div
              className="text-3xl font-black tracking-wider font-mono"
              style={{
                color: '#ffcc33',
                textShadow: '0 0 12px rgba(255,204,51,0.6), 0 2px 4px rgba(0,0,0,0.8)',
                animation: 'killTextSlide 0.4s ease-out 0.1s both',
              }}
            >
              ELIMINATED
            </div>

            {/* Victim name */}
            <div
              className="text-base font-bold font-mono text-red-400"
              style={{
                textShadow: '0 0 8px rgba(255,80,80,0.6), 0 1px 2px rgba(0,0,0,0.8)',
                animation: 'killTextSlide 0.4s ease-out 0.15s both',
              }}
            >
              {killBanner.victimName}
            </div>
          </div>

          <style jsx>{`
            @keyframes killBannerIn {
              0% { opacity: 0; transform: translate(-50%, -20px) scale(0.85); }
              100% { opacity: 1; transform: translate(-50%, 0) scale(1); }
            }
            @keyframes killLogoPulse {
              0% { transform: scale(0.5) rotate(-15deg); opacity: 0; }
              60% { transform: scale(1.15) rotate(5deg); opacity: 1; }
              100% { transform: scale(1) rotate(0deg); opacity: 1; }
            }
            @keyframes killTextSlide {
              0% { opacity: 0; transform: translateY(10px); }
              100% { opacity: 1; transform: translateY(0); }
            }
            @keyframes headshotPop {
              0% { transform: scale(0) rotate(0deg); opacity: 0; }
              60% { transform: scale(1.3) rotate(15deg); opacity: 1; }
              100% { transform: scale(1) rotate(12deg); opacity: 1; }
            }
          `}</style>
        </div>
      )}

      {/* === GRENADE COUNTER (bottom-center, above weapon slots) === */}
      {screen === 'playing' && hud && gamePhase === 'ground' && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-1">
          <div
            className={`px-3 py-1.5 rounded-md backdrop-blur-sm border font-mono flex items-center gap-2 ${
              grenadeCount > 0
                ? 'bg-black/65 border-white/15 text-green-400'
                : 'bg-black/65 border-red-500/30 text-stone-500'
            }`}
          >
            <span className="text-xs">💣</span>
            <span className="text-sm font-bold">FRAG × {grenadeCount}</span>
            <span className="text-[10px] text-stone-400 ml-1">[G]</span>
          </div>
        </div>
      )}

      {/* PHASE OVERLAY (plane / parachute) */}
      {screen === 'playing' && phaseInfo && gamePhase !== 'ground' && (
        <div className="pointer-events-none absolute inset-0 z-10 select-none">
          {/* Top center: phase title */}
          <div className="absolute top-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
            <div className="px-5 py-2 rounded-md backdrop-blur-sm font-mono text-base font-bold tracking-widest"
              style={{
                background: gamePhase === 'plane' ? 'rgba(40,30,80,0.7)' : 'rgba(20,40,60,0.7)',
                color: gamePhase === 'plane' ? '#aaccff' : '#88ddff',
                border: `1px solid ${gamePhase === 'plane' ? 'rgba(120,140,220,0.5)' : 'rgba(100,180,220,0.5)'}`,
              }}
            >
              {gamePhase === 'plane' ? '✈ IN-FLIGHT' : '🪂 PARACHUTING'}
            </div>
            {phaseInfo.message && (
              <div className="px-3 py-1 rounded bg-black/60 border border-white/10 text-yellow-300 text-sm font-mono font-bold animate-pulse">
                {phaseInfo.message}
              </div>
            )}
          </div>

          {/* Altitude gauge (right side) */}
          <div className="absolute right-6 top-1/2 -translate-y-1/2 flex flex-col items-center gap-2">
            <div className="text-[10px] font-mono text-cyan-300 tracking-wider">ALT</div>
            <div className="relative w-3 h-48 rounded-full bg-black/60 border border-white/20 overflow-hidden">
              <div
                className="absolute bottom-0 left-0 right-0 transition-all duration-200"
                style={{
                  height: `${Math.min(100, (phaseInfo.altitude / 80) * 100)}%`,
                  background: 'linear-gradient(to top, #22dd44, #ffaa22, #ff3333)',
                }}
              />
            </div>
            <div className="text-lg font-mono font-bold text-white">{Math.round(phaseInfo.altitude)}m</div>
          </div>

          {/* Plane progress bar (bottom, during plane phase) */}
          {gamePhase === 'plane' && (
            <div className="absolute bottom-8 left-1/2 -translate-x-1/2 w-80">
              <div className="text-[10px] font-mono text-stone-400 text-center mb-1">FLIGHT PATH</div>
              <div className="h-2 rounded-full bg-black/60 border border-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-blue-500 transition-all"
                  style={{ width: `${phaseInfo.planeProgress * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Controls hint (bottom-left) */}
          <div className="absolute bottom-8 left-8 px-3 py-2 rounded bg-black/60 border border-white/10 text-xs font-mono text-stone-300">
            {gamePhase === 'plane' ? (
              <div><span className="text-yellow-400">SPACE</span> — Jump from plane</div>
            ) : (
              <div className="flex flex-col gap-1">
                <div><span className="text-yellow-400">SPACE</span> — {phaseInfo.parachuteOpen ? '(parachute open)' : 'Open parachute'}</div>
                <div><span className="text-yellow-400">WASD</span> — {phaseInfo.parachuteOpen ? 'Steer descent' : 'Steer free-fall'}</div>
                <div><span className="text-yellow-400">MOUSE</span> — Look around</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MENU SCREEN */}
      {screen === 'menu' && (
        <div className="absolute inset-0 z-20 flex items-center justify-center">
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(135deg, #1a1f2e 0%, #0d1117 50%, #1a1410 100%)',
            }}
          />
          <div
            className="absolute inset-0 opacity-30"
            style={{
              backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Cpath d='M0 40 L40 0 L80 40 L40 80 Z' stroke='%23ffcc33' stroke-width='0.5' fill='none'/%3E%3C/svg%3E")`,
            }}
          />
          <div className="relative z-10 max-w-2xl mx-auto px-8 text-center">
            <div className="mb-2">
              <span className="text-yellow-400 text-xs font-mono tracking-[0.4em]">Z.AI BATTLE ROYALE</span>
            </div>
            <h1 className="text-7xl font-black mb-2 tracking-tight">
              <span className="text-yellow-400">PUBG</span>
              <span className="text-white"> CLONE</span>
            </h1>
            <div className="text-orange-400 text-xl font-bold mb-8 tracking-wider">
              ⚡ FIRST PERSON SURVIVAL ⚡
            </div>

            <div className="bg-black/50 backdrop-blur-sm border border-yellow-500/30 rounded-lg p-6 mb-6 text-left">
              <h2 className="text-yellow-400 font-bold text-lg mb-3 font-mono">▶ CONTROLS</h2>
              <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm text-stone-200 font-mono">
                <div><span className="text-cyan-400">WASD</span> — Move</div>
                <div><span className="text-cyan-400">MOUSE</span> — Look</div>
                <div><span className="text-cyan-400">LEFT CLICK</span> — Shoot</div>
                <div><span className="text-cyan-400">RIGHT CLICK</span> — Scope / ADS</div>
                <div><span className="text-cyan-400">SPACE</span> — Jump</div>
                <div><span className="text-cyan-400">SHIFT</span> — Sprint</div>
                <div><span className="text-cyan-400">CTRL</span> — Crouch</div>
                <div><span className="text-cyan-400">R</span> — Reload</div>
                <div><span className="text-cyan-400">F</span> — Inspect Weapon</div>
                <div><span className="text-cyan-400">G</span> — Throw Grenade</div>
                <div><span className="text-cyan-400">1-6</span> — Switch Weapons (1=Knife)</div>
                <div><span className="text-cyan-400">ESC</span> — Pause</div>
              </div>
            </div>

            <div className="bg-black/50 backdrop-blur-sm border border-red-500/30 rounded-lg p-4 mb-6 text-left">
              <h2 className="text-red-400 font-bold text-sm mb-2 font-mono">▶ OBJECTIVE</h2>
              <p className="text-stone-300 text-sm font-mono leading-relaxed">
                Fly in on the cargo plane, then <span className="text-cyan-400 font-bold">press SPACE</span> to
                parachute onto Erangel. Loot weapons, armor, and medkits. Survive the shrinking
                blue zone against <span className="text-yellow-400 font-bold">{DIFFICULTIES[difficulty].enemyCount} enemies</span>.
                Last player standing wins
                <span className="text-yellow-400 font-bold"> "WINNER WINNER CHICKEN DINNER!"</span>
              </p>
            </div>

            {/* Difficulty selector */}
            <div className="bg-black/50 backdrop-blur-sm border border-cyan-500/30 rounded-lg p-4 mb-8 text-left">
              <h2 className="text-cyan-400 font-bold text-sm mb-3 font-mono">▶ DIFFICULTY</h2>
              <div className="grid grid-cols-4 gap-2 mb-2">
                {(Object.keys(DIFFICULTIES) as Difficulty[]).map((d) => {
                  const cfg = DIFFICULTIES[d]
                  const isActive = difficulty === d
                  return (
                    <button
                      key={d}
                      onClick={() => setDifficulty(d)}
                      className={`px-2 py-2 rounded-md font-mono font-bold text-xs transition-all border-2 ${
                        isActive
                          ? 'bg-white/10 text-white scale-105'
                          : 'bg-black/40 text-stone-400 border-white/5 hover:bg-black/60'
                      }`}
                      style={isActive ? { borderColor: cfg.color, color: cfg.color } : {}}
                    >
                      {cfg.label}
                    </button>
                  )
                })}
              </div>
              <p className="text-stone-400 text-xs font-mono">
                <span style={{ color: DIFFICULTIES[difficulty].color }}>●</span>{' '}
                {DIFFICULTIES[difficulty].description}
              </p>
            </div>

            <button
              onClick={startGame}
              className="px-12 py-4 bg-gradient-to-r from-yellow-500 to-orange-500 text-black font-black text-2xl tracking-wider rounded-lg hover:scale-105 transition-transform shadow-lg shadow-yellow-500/30 border-2 border-yellow-300"
            >
              ▶ DEPLOY
            </button>
            <p className="text-stone-500 text-xs mt-4 font-mono">
              Click to lock mouse. Press ESC to pause.
            </p>
          </div>
        </div>
      )}

      {/* PAUSE SCREEN */}
      {screen === 'playing' && paused && !finalStats && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="text-center">
            <h2 className="text-5xl font-black text-white mb-2">PAUSED</h2>
            <p className="text-stone-400 mb-8 font-mono">Click resume to lock mouse and continue</p>
            <div className="flex flex-col gap-3 items-center">
              <button
                onClick={handleResume}
                className="px-8 py-3 bg-yellow-500 text-black font-bold text-lg rounded-lg hover:scale-105 transition-transform"
              >
                ▶ RESUME
              </button>
              <button
                onClick={startGame}
                className="px-8 py-2 bg-stone-700 text-white font-bold rounded-lg hover:bg-stone-600 transition-colors"
              >
                ↻ RESTART
              </button>
              <button
                onClick={() => setScreen('menu')}
                className="px-8 py-2 bg-stone-800 text-stone-300 font-bold rounded-lg hover:bg-stone-700 transition-colors"
              >
                ⌂ MAIN MENU
              </button>
            </div>
            <div className="mt-8 max-w-md mx-auto">
              <label className="text-stone-400 text-sm font-mono block mb-2">MOUSE SENSITIVITY</label>
              <input
                type="range"
                min={0.0008}
                max={0.005}
                step={0.0002}
                value={sensitivity}
                onChange={(e) => handleSensitivityChange(parseFloat(e.target.value))}
                className="w-full accent-yellow-400"
              />
            </div>
          </div>
        </div>
      )}

      {/* GAME OVER SCREEN */}
      {screen === 'gameover' && finalStats && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/90">
          <div className="text-center max-w-md px-6">
            <h2 className="text-6xl font-black text-red-500 mb-2 tracking-wider">ELIMINATED</h2>
            <p className="text-stone-400 mb-8 font-mono">You were knocked out.</p>

            <div className="bg-stone-900/80 border border-red-500/30 rounded-lg p-6 mb-6 grid grid-cols-2 gap-4 text-left font-mono">
              <div>
                <div className="text-stone-500 text-xs">RANK</div>
                <div className="text-3xl font-bold text-yellow-400">#{finalStats.rank}</div>
              </div>
              <div>
                <div className="text-stone-500 text-xs">KILLS</div>
                <div className="text-3xl font-bold text-white">{finalStats.kills}</div>
              </div>
              <div>
                <div className="text-stone-500 text-xs">SURVIVED</div>
                <div className="text-2xl font-bold text-cyan-400">
                  {Math.floor(finalStats.survivalTime / 60)}:
                  {String(Math.floor(finalStats.survivalTime % 60)).padStart(2, '0')}
                </div>
              </div>
              <div>
                <div className="text-stone-500 text-xs">RESULT</div>
                <div className="text-2xl font-bold text-red-400">DEFEAT</div>
              </div>
            </div>

            <div className="flex gap-3 justify-center">
              <button
                onClick={startGame}
                className="px-8 py-3 bg-yellow-500 text-black font-bold text-lg rounded-lg hover:scale-105 transition-transform"
              >
                ↻ REDEPLOY
              </button>
              <button
                onClick={() => setScreen('menu')}
                className="px-8 py-3 bg-stone-700 text-white font-bold rounded-lg hover:bg-stone-600 transition-colors"
              >
                ⌂ MENU
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VICTORY SCREEN */}
      {screen === 'victory' && finalStats && (
        <div className="absolute inset-0 z-20 flex items-center justify-center">
          <div
            className="absolute inset-0"
            style={{
              background: 'radial-gradient(ellipse at center, #2a1f08 0%, #0a0805 70%)',
            }}
          />
          {/* Confetti dots */}
          <div className="absolute inset-0 overflow-hidden">
            {Array.from({ length: 30 }).map((_, i) => (
              <div
                key={i}
                className="absolute w-2 h-3"
                style={{
                  left: `${(i * 37) % 100}%`,
                  top: `-20px`,
                  background: ['#ffcc33', '#ff8833', '#22dd44', '#ff3344'][i % 4],
                  animation: `confetti ${3 + (i % 3)}s linear ${(i % 5) * 0.3}s infinite`,
                }}
              />
            ))}
          </div>
          <div className="relative z-10 text-center max-w-md px-6">
            <div className="text-7xl mb-4">🏆</div>
            <h2 className="text-3xl font-black text-yellow-400 mb-2 tracking-wide">
              WINNER WINNER
            </h2>
            <h2 className="text-5xl font-black text-orange-400 mb-6 tracking-wide">
              CHICKEN DINNER!
            </h2>

            <div className="bg-stone-900/80 border border-yellow-500/40 rounded-lg p-6 mb-6 grid grid-cols-2 gap-4 text-left font-mono">
              <div>
                <div className="text-stone-500 text-xs">RANK</div>
                <div className="text-3xl font-bold text-yellow-400">#1</div>
              </div>
              <div>
                <div className="text-stone-500 text-xs">KILLS</div>
                <div className="text-3xl font-bold text-white">{finalStats.kills}</div>
              </div>
              <div>
                <div className="text-stone-500 text-xs">SURVIVED</div>
                <div className="text-2xl font-bold text-cyan-400">
                  {Math.floor(finalStats.survivalTime / 60)}:
                  {String(Math.floor(finalStats.survivalTime % 60)).padStart(2, '0')}
                </div>
              </div>
              <div>
                <div className="text-stone-500 text-xs">RESULT</div>
                <div className="text-2xl font-bold text-green-400">VICTORY</div>
              </div>
            </div>

            <button
              onClick={startGame}
              className="px-12 py-3 bg-gradient-to-r from-yellow-500 to-orange-500 text-black font-black text-xl rounded-lg hover:scale-105 transition-transform"
            >
              ↻ PLAY AGAIN
            </button>
          </div>

          <style jsx>{`
            @keyframes confetti {
              0% { transform: translateY(0) rotate(0deg); opacity: 1; }
              100% { transform: translateY(110vh) rotate(720deg); opacity: 0.7; }
            }
          `}</style>
        </div>
      )}
    </div>
  )
}
