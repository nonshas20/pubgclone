'use client'

import { WEAPONS, WeaponId, KillFeedEntry } from '@/lib/game/types'
import { HudState } from '@/lib/game/engine'

interface HUDProps {
  hud: HudState | null
  killFeed: KillFeedEntry[]
  reloading: boolean
  reloadProgress: number
  inZone: boolean
  zoneRadius: number
  nextShrinkIn: number
  zonePhase: number
  damageDirections: { id: number; angle: number }[]
  hitMarker: { id: number; headshot: boolean } | null
  pickups: { id: number; label: string }[]
  sensitivity: number
  onSensitivityChange: (v: number) => void
  onRestart: () => void
}

export default function HUD({
  hud,
  killFeed,
  reloading,
  reloadProgress,
  inZone,
  zoneRadius,
  nextShrinkIn,
  zonePhase,
  damageDirections,
  hitMarker,
  pickups,
  sensitivity,
  onSensitivityChange,
}: HUDProps) {
  if (!hud) return null

  const weaponDef = WEAPONS[hud.currentWeapon]
  const healthPct = Math.max(0, Math.min(100, hud.health))
  const armorPct = Math.max(0, Math.min(100, hud.armor))
  const healthColor = healthPct > 50 ? '#22dd44' : healthPct > 25 ? '#ffaa22' : '#ff3333'

  // Minimap
  const mapSize = 180
  const worldSize = 220
  const scale = mapSize / worldSize
  const px = mapSize / 2 + hud.playerPosition.x * scale
  const pz = mapSize / 2 + hud.playerPosition.z * scale
  const zx = mapSize / 2 + hud.zoneCenter.x * scale
  const zz = mapSize / 2 + hud.zoneCenter.z * scale
  const zr = hud.zoneRadius * scale

  return (
    <div className="pointer-events-none absolute inset-0 z-10 select-none">
      {/* Damage flash overlay */}
      <div
        className="absolute inset-0 transition-opacity duration-200"
        style={{
          background: 'radial-gradient(ellipse at center, transparent 40%, rgba(255,0,0,0.45) 100%)',
          opacity: damageDirections.length > 0 ? 0.9 : 0,
        }}
      />

      {/* Out-of-zone warning */}
      {!inZone && (
        <div
          className="absolute inset-0"
          style={{
            background: 'radial-gradient(ellipse at center, transparent 50%, rgba(80,180,255,0.25) 100%)',
            boxShadow: 'inset 0 0 120px 30px rgba(80,180,255,0.4)',
          }}
        />
      )}

      {/* === Sniper scope overlay === */}
      {hud.isSniperScope && (
        <div className="absolute inset-0 z-20">
          {/* Black vignette with circular cutout (looking through the scope tube) */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at center, transparent 28%, rgba(0,0,0,0.85) 32%, rgba(0,0,0,1) 50%)',
            }}
          />
          {/* Outer scope ring (thin metallic shadow) */}
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              width: '38vmin',
              height: '38vmin',
              border: '2px solid rgba(20,20,20,0.95)',
              boxShadow:
                '0 0 0 4px rgba(40,40,40,0.6), inset 0 0 20px rgba(0,0,0,0.8)',
            }}
          />
          {/* Scope crosshair (mil-dot style: thin cross + center dot + tick marks) */}
          <svg
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            width="38vmin"
            height="38vmin"
            viewBox="0 0 400 400"
          >
            {/* Center crosshair lines */}
            <line x1="0" y1="200" x2="400" y2="200" stroke="#111" strokeWidth="1.5" />
            <line x1="200" y1="0" x2="200" y2="400" stroke="#111" strokeWidth="1.5" />
            {/* Mil-dot markers on horizontal line */}
            {[60, 100, 140, 260, 300, 340].map((x) => (
              <circle key={x} cx={x} cy={200} r="2" fill="#111" />
            ))}
            {/* Mil-dot markers on vertical line */}
            {[60, 100, 140, 260, 300, 340].map((y) => (
              <circle key={y} cx={200} cy={y} r="2" fill="#111" />
            ))}
            {/* Center red dot */}
            <circle cx="200" cy="200" r="2.5" fill="#cc2222" />
            {/* Range estimation marks (lower vertical) */}
            <line x1="190" y1="260" x2="210" y2="260" stroke="#111" strokeWidth="1" />
            <line x1="185" y1="300" x2="215" y2="300" stroke="#111" strokeWidth="1" />
            <line x1="180" y1="340" x2="220" y2="340" stroke="#111" strokeWidth="1" />
          </svg>
        </div>
      )}

      {/* === Normal crosshair (hidden when scoped sniper, dimmed when ADS non-sniper) === */}
      {!hud.isSniperScope && (
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{
            opacity: hud.adsActive && !weaponDef.isMelee ? 0 : 1,
            transition: 'opacity 0.1s',
          }}
        >
          <svg width="40" height="40" viewBox="0 0 40 40">
            <line x1="20" y1="6" x2="20" y2="14" stroke="white" strokeWidth="2" strokeOpacity="0.85" />
            <line x1="20" y1="26" x2="20" y2="34" stroke="white" strokeWidth="2" strokeOpacity="0.85" />
            <line x1="6" y1="20" x2="14" y2="20" stroke="white" strokeWidth="2" strokeOpacity="0.85" />
            <line x1="26" y1="20" x2="34" y2="20" stroke="white" strokeWidth="2" strokeOpacity="0.85" />
            <circle cx="20" cy="20" r="1.5" fill="white" />
          </svg>
        </div>
      )}

      {/* ADS center dot (when ADS-ing any non-sniper weapon — iron sights) */}
      {hud.adsActive && !hud.isSniperScope && !weaponDef.isMelee && (
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <div
            style={{
              width: '4px',
              height: '4px',
              background: '#ff3333',
              borderRadius: '50%',
              boxShadow: '0 0 4px rgba(255,0,0,0.6)',
            }}
          />
        </div>
      )}

      {/* Hit marker */}
      {hitMarker && (
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 animate-ping"
          style={{ animationDuration: '0.4s' }}
        >
          <svg width="50" height="50" viewBox="0 0 50 50">
            <line x1="10" y1="10" x2="18" y2="18" stroke={hitMarker.headshot ? '#ff3333' : '#ffffff'} strokeWidth="3" />
            <line x1="40" y1="10" x2="32" y2="18" stroke={hitMarker.headshot ? '#ff3333' : '#ffffff'} strokeWidth="3" />
            <line x1="10" y1="40" x2="18" y2="32" stroke={hitMarker.headshot ? '#ff3333' : '#ffffff'} strokeWidth="3" />
            <line x1="40" y1="40" x2="32" y2="32" stroke={hitMarker.headshot ? '#ff3333' : '#ffffff'} strokeWidth="3" />
          </svg>
        </div>
      )}

      {/* Damage direction indicators */}
      {damageDirections.map((d) => (
        <div
          key={d.id}
          className="absolute left-1/2 top-1/2 origin-center"
          style={{ transform: `translate(-50%, -50%) rotate(${d.angle}rad) translateY(-100px)` }}
        >
          <svg width="50" height="50" viewBox="0 0 50 50">
            <path d="M 10 35 L 25 10 L 40 35 Z" fill="rgba(255,80,80,0.85)" stroke="#ff3333" strokeWidth="1.5" />
          </svg>
        </div>
      ))}

      {/* Top bar: zone info */}
      <div className="absolute left-1/2 top-4 -translate-x-1/2 flex flex-col items-center gap-1">
        <div
          className="px-4 py-1.5 rounded-md backdrop-blur-sm font-mono text-sm font-bold tracking-wide"
          style={{
            background: nextShrinkIn > 0 ? 'rgba(20,30,40,0.65)' : 'rgba(80,30,150,0.7)',
            color: nextShrinkIn > 0 ? '#88ccff' : '#ff88ff',
            border: `1px solid ${nextShrinkIn > 0 ? 'rgba(80,160,220,0.5)' : 'rgba(180,80,200,0.6)'}`,
          }}
        >
          {nextShrinkIn > 0
            ? `ZONE SHRINKS IN ${Math.ceil(nextShrinkIn)}s`
            : `ZONE SHRINKING — PHASE ${zonePhase + 1}`}
        </div>
        <div className="text-xs font-mono text-cyan-200/80">
          Radius: {Math.round(zoneRadius)}m
        </div>
      </div>

      {/* Top-left: minimap */}
      <div className="absolute top-4 left-4">
        <div
          className="relative rounded-md overflow-hidden border-2"
          style={{
            width: mapSize,
            height: mapSize,
            background: 'rgba(40,50,30,0.85)',
            borderColor: inZone ? 'rgba(80,200,80,0.6)' : 'rgba(255,80,80,0.7)',
          }}
        >
          {/* Roads */}
          <div className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-1/2 bg-stone-600/60" />
          <div className="absolute top-0 bottom-0 left-1/2 w-[3px] -translate-x-1/2 bg-stone-600/60" />

          {/* Zone circle */}
          <div
            className="absolute rounded-full border-2"
            style={{
              left: zx - zr,
              top: zz - zr,
              width: zr * 2,
              height: zr * 2,
              borderColor: 'rgba(100,200,255,0.9)',
              background: 'rgba(100,200,255,0.08)',
            }}
          />

          {/* Player */}
          <div
            className="absolute w-2 h-2 rounded-full bg-green-400"
            style={{
              left: px - 4,
              top: pz - 4,
              boxShadow: '0 0 4px #4ade80',
            }}
          />

          {/* Enemies */}
          {hud.enemies.map((e, i) => {
            const ex = mapSize / 2 + e.x * scale
            const ez = mapSize / 2 + e.z * scale
            if (ex < 0 || ex > mapSize || ez < 0 || ez > mapSize) return null
            const dist = Math.sqrt((ex - px) ** 2 + (ez - pz) ** 2)
            if (dist > mapSize / 2) return null
            return (
              <div
                key={i}
                className="absolute w-1.5 h-1.5 rounded-full bg-red-500"
                style={{
                  left: ex - 3,
                  top: ez - 3,
                  boxShadow: '0 0 3px #ef4444',
                }}
              />
            )
          })}

          {/* Map label */}
          <div className="absolute top-1 left-1 text-[10px] font-mono text-cyan-200/80">ERANGEL</div>
          <div className="absolute bottom-1 right-1 text-[10px] font-mono text-white/60">
            {hud.alive} ALIVE
          </div>
        </div>
      </div>

      {/* Top-right: kills & alive */}
      <div className="absolute top-4 right-4 flex flex-col items-end gap-2">
        <div className="flex gap-2">
          <div className="px-3 py-1.5 rounded-md bg-black/60 backdrop-blur-sm border border-white/10 font-mono">
            <div className="text-[10px] text-stone-400 leading-none">KILLS</div>
            <div className="text-2xl font-bold text-yellow-400 leading-tight">{hud.kills}</div>
          </div>
          <div className="px-3 py-1.5 rounded-md bg-black/60 backdrop-blur-sm border border-white/10 font-mono">
            <div className="text-[10px] text-stone-400 leading-none">ALIVE</div>
            <div className="text-2xl font-bold text-red-400 leading-tight">{hud.alive}</div>
          </div>
        </div>

        {/* Sensitivity slider */}
        <div className="px-3 py-2 rounded-md bg-black/60 backdrop-blur-sm border border-white/10 pointer-events-auto">
          <div className="text-[10px] text-stone-400 font-mono mb-1">SENSITIVITY</div>
          <input
            type="range"
            min={0.0008}
            max={0.005}
            step={0.0002}
            value={sensitivity}
            onChange={(e) => onSensitivityChange(parseFloat(e.target.value))}
            className="w-32 accent-cyan-400"
          />
        </div>
      </div>

      {/* Kill feed (top-right under stats) */}
      <div className="absolute top-32 right-4 flex flex-col items-end gap-1 max-w-xs">
        {killFeed.slice(-5).map((entry) => (
          <div
            key={entry.id}
            className="px-2.5 py-1 rounded bg-black/60 backdrop-blur-sm border border-white/10 text-xs font-mono flex items-center gap-1.5"
          >
            <span className={entry.isPlayer ? 'text-green-400 font-bold' : 'text-red-400'}>
              {entry.killer}
            </span>
            <span className="text-stone-400">»</span>
            <span className="text-stone-300">{entry.weapon}</span>
            <span className="text-stone-400">»</span>
            <span className="text-red-400">{entry.victim}</span>
          </div>
        ))}
      </div>

      {/* Pickups (center-top under zone info) */}
      <div className="absolute top-24 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1">
        {pickups.map((p) => (
          <div
            key={p.id}
            className="px-3 py-1 rounded bg-green-900/80 border border-green-500/60 text-green-200 text-xs font-mono font-bold"
            style={{ animation: 'pickupFade 1.5s forwards' }}
          >
            + {p.label}
          </div>
        ))}
      </div>

      {/* Bottom-left: health & armor */}
      <div className="absolute bottom-4 left-4 flex flex-col gap-2 w-72">
        {/* Armor bar */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-cyan-300 w-10">ARMOR</span>
          <div className="flex-1 h-2.5 rounded-full bg-black/60 border border-white/10 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{
                width: `${armorPct}%`,
                background: 'linear-gradient(90deg, #0891b2, #22d3ee)',
              }}
            />
          </div>
          <span className="text-xs font-mono text-cyan-300 w-8 text-right">{Math.round(hud.armor)}</span>
        </div>
        {/* Health bar */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono w-10" style={{ color: healthColor }}>HP</span>
          <div className="flex-1 h-3.5 rounded-full bg-black/60 border border-white/10 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{
                width: `${healthPct}%`,
                background: `linear-gradient(90deg, ${healthColor}, ${healthColor}cc)`,
              }}
            />
          </div>
          <span className="text-sm font-mono font-bold w-8 text-right" style={{ color: healthColor }}>
            {Math.round(hud.health)}
          </span>
        </div>
      </div>

      {/* Bottom-right: weapon & ammo */}
      <div className="absolute bottom-4 right-4 flex flex-col items-end gap-1">
        <div className="px-4 py-2 rounded-md bg-black/65 backdrop-blur-sm border border-white/10 font-mono">
          <div className="text-[10px] text-stone-400 leading-none mb-0.5">{weaponDef.name}</div>
          {weaponDef.isMelee ? (
            <div className="text-2xl font-bold text-yellow-400">∞ MELEE</div>
          ) : (
            <div className="flex items-baseline gap-1.5">
              <span className={`text-3xl font-bold ${hud.ammo === 0 ? 'text-red-500' : 'text-white'}`}>
                {hud.ammo}
              </span>
              <span className="text-stone-400 text-lg">/</span>
              <span className="text-stone-400 text-lg">{hud.reserve}</span>
            </div>
          )}
        </div>
        {/* Reload progress */}
        {reloading && (
          <div className="px-3 py-1 rounded bg-orange-900/70 border border-orange-500/60 text-orange-200 text-xs font-mono">
            RELOADING... {Math.round(reloadProgress * 100)}%
          </div>
        )}
        {/* Weapon slots — 1=knife, 2=pistol, 3=smg, 4=ar, 5=shotgun, 6=sniper */}
        <div className="flex gap-1.5 mt-1 flex-wrap justify-end max-w-[280px]">
          {(['knife', 'pistol', 'smg', 'ar', 'shotgun', 'sniper'] as WeaponId[]).map((wid, idx) => {
            const has = hud.inventory.includes(wid)
            const isActive = hud.currentWeapon === wid
            const label = wid === 'knife' ? 'Karambit' : WEAPONS[wid].name.split(' ')[0]
            return (
              <div
                key={wid}
                className={`px-2 py-1 rounded text-[10px] font-mono ${
                  isActive
                    ? 'bg-yellow-500/80 text-black font-bold'
                    : has
                    ? 'bg-black/60 text-stone-200 border border-white/15'
                    : 'bg-black/40 text-stone-600 border border-white/5 line-through'
                }`}
              >
                <span className="opacity-60">{idx + 1}</span> {label}
              </div>
            )
          })}
        </div>
      </div>

      {/* Out of zone warning text */}
      {!inZone && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 mt-32">
          <div className="px-4 py-2 rounded bg-blue-900/80 border border-cyan-400/60 text-cyan-200 font-mono font-bold text-sm animate-pulse">
            ⚠ OUTSIDE THE ZONE — TAKING DAMAGE
          </div>
        </div>
      )}

      <style jsx>{`
        @keyframes pickupFade {
          0% { opacity: 0; transform: translateY(8px); }
          20% { opacity: 1; transform: translateY(0); }
          80% { opacity: 1; transform: translateY(-4px); }
          100% { opacity: 0; transform: translateY(-20px); }
        }
      `}</style>
    </div>
  )
}
