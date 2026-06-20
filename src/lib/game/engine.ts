import * as THREE from 'three'
import { buildWorld, WorldData } from './world'
import { createEnemy, updateEnemyHealthBar, EnemyState } from './enemies'
import { createLoot, updateLootAnimation, getLootLabel, LootItem } from './loot'
import {
  WeaponId,
  WeaponState,
  WEAPONS,
  EnemyState as EnemyStateType,
  KillFeedEntry,
  GameStats,
  Difficulty,
  DifficultyConfig,
  DIFFICULTIES,
} from './types'

export interface GameCallbacks {
  onHudUpdate: (hud: HudState) => void
  onKillFeed: (entry: KillFeedEntry) => void
  onPickup: (label: string) => void
  onHitMarker: (headshot: boolean) => void
  onDamageTaken: (direction: THREE.Vector3) => void
  onGameOver: (stats: GameStats) => void
  onVictory: (stats: GameStats) => void
  onWeaponSwitch: (weapon: WeaponId) => void
  onZoneUpdate: (radius: number, nextShrinkIn: number, phase: number) => void
  onReloadStateChange: (reloading: boolean, progress: number) => void
  onPhaseChange: (phase: 'plane' | 'parachute' | 'ground', info: PhaseInfo) => void
  onKill: (weapon: WeaponId, victimName: string, headshot: boolean) => void
  onGrenadeCountChange: (count: number) => void
}

// Grenade state: tracks a thrown grenade's physics + explosion lifecycle
interface GrenadeState {
  mesh: THREE.Group
  position: THREE.Vector3
  velocity: THREE.Vector3
  angularVelocity: THREE.Vector3
  fuseTime: number // seconds remaining until detonation
  exploded: boolean
}

// Explosion effect (separate from grenade after detonation)
interface ExplosionEffect {
  group: THREE.Group
  bornAt: number
  duration: number
  light: THREE.PointLight
  shockwave: THREE.Mesh
  fireball: THREE.Mesh
  smokeParts: { mesh: THREE.Mesh; vel: THREE.Vector3 }[]
  debrisParts: { mesh: THREE.Mesh; vel: THREE.Vector3; angVel: THREE.Vector3 }[]
}

export interface PhaseInfo {
  altitude: number
  canDeploy: boolean
  planeProgress: number // 0..1
  parachuteOpen: boolean
  message: string
}

export interface HudState {
  health: number
  armor: number
  kills: number
  alive: number
  currentWeapon: WeaponId
  ammo: number
  reserve: number
  reloading: boolean
  inZone: boolean
  playerPosition: { x: number; z: number }
  enemies: { x: number; z: number; alive: boolean; angle: number }[]
  zoneCenter: { x: number; z: number }
  zoneRadius: number
  inventory: WeaponId[]
  // ADS scope info for HUD overlay (vignette + crosshair)
  adsActive: boolean
  adsProgress: number // 0..1, how far ADS has lerped
  isSniperScope: boolean // true when current weapon is sniper + ADS
}

interface InputState {
  forward: boolean
  backward: boolean
  left: boolean
  right: boolean
  jump: boolean
  sprint: boolean
  crouch: boolean
  shoot: boolean
  ads: boolean
  reload: boolean
  inspect: boolean // F key pressed
  throwGrenade: boolean // G key pressed
  switchWeapon: number // -1 = none, 0-4 = weapon slot
}

export class GameEngine {
  private canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private clock: THREE.Clock
  private world: WorldData
  private callbacks: GameCallbacks

  private enemies: EnemyStateType[] = []
  private loot: LootItem[] = []
  private floatingDamage: { id: number; text: string; pos: THREE.Vector3; bornAt: number; color: string }[] = []

  private playerVelocity = new THREE.Vector3()
  private playerPosition = new THREE.Vector3(0, 1.7, 0)
  private playerHealth = 100
  private playerArmor = 0
  private playerKills = 0
  private playerAlive = true
  private playerOnGround = true
  private playerCrouching = false
  private playerSpeed = 0
  private playerRecoilOffset = 0
  private playerRecoilRecovery = 0
  private lastDamageTime = 0
  private damageDirection = new THREE.Vector3()
  private damageFlashUntil = 0
  private gameOver = false
  private victory = false

  // Weapons
  private inventory: WeaponId[] = ['knife', 'pistol']
  private currentWeaponIndex = 0
  private weapons: Map<WeaponId, WeaponState> = new Map()
  private viewmodel: THREE.Group
  private viewmodelWeapon: THREE.Object3D | null = null
  private muzzleFlash: THREE.PointLight
  private muzzleFlashMesh: THREE.Mesh
  private muzzleFlashUntil = 0
  private adsProgress = 0

  // Camera rotation
  private yaw = 0
  private pitch = 0
  private targetYaw = 0
  private targetPitch = 0

  // Input
  private input: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false,
    sprint: false,
    crouch: false,
    shoot: false,
    ads: false,
    reload: false,
    inspect: false,
    throwGrenade: false,
    switchWeapon: -1,
  }

  // Inspect animation state
  private inspecting = false
  private inspectStart = 0
  private inspectDuration = 3.0 // seconds

  // Reload animation state (tracked separately from weapon reload state)
  private reloadAnimStart = 0
  private reloadAnimActive = false
  private reloadAnimDuration = 0

  // Grenade system
  private grenadeCount = 3 // start with 3 grenades by default
  private grenades: GrenadeState[] = [] // active thrown grenades
  private grenadeThrowAnimActive = false
  private grenadeThrowAnimStart = 0
  private grenadeThrowAnimDuration = 0.6
  private explosions: ExplosionEffect[] = []

  private pointerLocked = false

  // Game phase: 'plane' -> 'parachute' -> 'ground'
  private gamePhase: 'plane' | 'parachute' | 'ground' = 'plane'
  private phaseStartTime = 0
  private planeMesh: THREE.Group | null = null
  private planePathStart = new THREE.Vector3(-180, 80, -120)
  private planePathEnd = new THREE.Vector3(180, 80, 120)
  private parachuteMesh: THREE.Group | null = null
  private parachuteOpen = false
  private parachuteDeployedAt = 0
  private parachuteAutoOpenHeight = 25 // auto-open at this height
  private contrailPoints: THREE.Vector3[] = []
  private contrailLine: THREE.Line | null = null
  private contrailMeshes: THREE.Mesh[] = []

  // Blue zone
  private zoneCenter = new THREE.Vector3(0, 0, 0)
  private zoneRadius = 110
  private zoneTargetRadius = 110
  private zoneShrinking = false
  private zoneShrinkRate = 0
  private zonePhase = 0
  private zoneShrinkStart = 0
  private zoneNextShrinkAt = 45 // first shrink starts 45s after game start
  private zoneMesh: THREE.Mesh
  private zoneDamagePerSecond = 1

  // Tracer effect pool
  private tracers: { mesh: THREE.Line; bornAt: number; life: number }[] = []

  // Bullet impact pool
  private impacts: { mesh: THREE.Mesh; bornAt: number; life: number }[] = []

  // Audio (synthesized via WebAudio)
  private audioCtx: AudioContext | null = null

  // Raycasters
  private raycaster = new THREE.Raycaster()

  // Bounding boxes for collision
  private playerBox = new THREE.Box3()
  private tmpVec = new THREE.Vector3()
  private tmpVec2 = new THREE.Vector3()
  private tmpBox = new THREE.Box3()

  // Stats
  private startTime = 0

  // Render loop
  private animationId = 0
  private running = false

  // Mouse sensitivity
  private sensitivity = 0.0022

  // Respawn-enemy timer
  private lastEnemySpawnAttempt = 0

  // Floating damage ID counter
  private floatingDamageId = 0

  // Difficulty
  private difficulty: DifficultyConfig = DIFFICULTIES.normal

  // Atmospheric fog (secondary linear layer)
  private farFogColor: THREE.Color = new THREE.Color(0xb8c8d8)
  private farFogNear = 120
  private farFogFar = 260

  // Sun reference (for shadow camera updates as player moves)
  private sun: THREE.DirectionalLight | null = null

  // Environment map (for IBL reflections)
  private envMap: THREE.Texture | null = null

  constructor(canvas: HTMLCanvasElement, callbacks: GameCallbacks, difficulty: Difficulty = 'normal') {
    this.canvas = canvas
    this.callbacks = callbacks
    this.difficulty = DIFFICULTIES[difficulty]

    // Renderer — enhanced for "ray-traced-style" visuals:
    // VSM shadow maps (soft, penumbra-like), high-res, ACES tone mapping.
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.shadowMap.enabled = true
    // VSM gives softer, more cinematic shadows than PCFSoft
    this.renderer.shadowMap.type = THREE.VSMShadowMap
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.1

    // Scene — layered atmospheric fog (exponential density + linear far fog).
    // Background color used as the fog tint for seamless depth blending.
    const skyColor = new THREE.Color(0x9bb8d3)
    this.scene = new THREE.Scene()
    this.scene.background = skyColor
    // Primary exponential fog (atmospheric haze near ground)
    this.scene.fog = new THREE.FogExp2(0x9bb8d3, 0.012)
    // Secondary linear fog for distant fade — applied as a custom field
    // and used in the render loop for an extra layered tint.
    this.farFogColor = new THREE.Color(0xb8c8d8)
    this.farFogNear = 120
    this.farFogFar = 260

    // Camera
    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 500)
    this.camera.position.copy(this.playerPosition)

    // === Image-based lighting environment (for "ray-traced" reflections) ===
    // Generate a PMREM-encoded environment map from a procedural sky scene so
    // MeshStandardMaterial gets glossy reflections on metal/painted surfaces.
    this.buildEnvironmentMap()

    // Lighting — 3-point setup with high-quality sun shadows
    const ambient = new THREE.AmbientLight(0xb0c4de, 0.35)
    this.scene.add(ambient)

    // Key light (sun): bigger shadow map + soft VSM for ray-traced-style penumbra
    const sun = new THREE.DirectionalLight(0xfff4d4, 1.8)
    sun.position.set(60, 90, 40)
    sun.castShadow = true
    sun.shadow.mapSize.set(4096, 4096)
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 300
    sun.shadow.camera.left = -120
    sun.shadow.camera.right = 120
    sun.shadow.camera.top = 120
    sun.shadow.camera.bottom = -120
    sun.shadow.bias = -0.0003
    // VSM-specific settings for softer edges
    sun.shadow.radius = 4
    sun.shadow.blurSamples = 16
    this.scene.add(sun)
    this.scene.add(sun.target)
    this.sun = sun

    // Fill light (sky bounce) — softer, no shadows
    const fill = new THREE.DirectionalLight(0x88aacc, 0.35)
    fill.position.set(-50, 40, -30)
    this.scene.add(fill)

    // Hemisphere light: sky color from above, ground color from below (ambient bounce)
    const hemi = new THREE.HemisphereLight(0x9bb8d3, 0x4a5a3a, 0.5)
    this.scene.add(hemi)

    // Rim light from behind for character/edge separation
    const rim = new THREE.DirectionalLight(0xffd9a0, 0.25)
    rim.position.set(-30, 20, -60)
    this.scene.add(rim)

    // World
    this.world = buildWorld()
    this.scene.add(this.world.group)

    // Sky gradient clouds (large spheres)
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.5,
      fog: false,
    })
    for (let i = 0; i < 12; i++) {
      const cloud = new THREE.Mesh(new THREE.SphereGeometry(15 + Math.random() * 10, 8, 6), cloudMat)
      cloud.position.set(
        (Math.random() - 0.5) * 400,
        60 + Math.random() * 30,
        (Math.random() - 0.5) * 400
      )
      cloud.scale.y = 0.3
      this.scene.add(cloud)
    }

    // Viewmodel (weapon held by player)
    this.viewmodel = new THREE.Group()
    this.camera.add(this.viewmodel)
    this.scene.add(this.camera)

    // Raycaster needs camera reference for sprite raycasting (enemy health bars / name labels)
    this.raycaster.camera = this.camera

    // Muzzle flash light
    this.muzzleFlash = new THREE.PointLight(0xffaa33, 0, 8)
    this.muzzleFlash.position.set(0.2, -0.15, -0.8)
    this.viewmodel.add(this.muzzleFlash)

    // Muzzle flash mesh
    const flashGeo = new THREE.SphereGeometry(0.08, 6, 6)
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffdd66,
      transparent: true,
      opacity: 0,
    })
    this.muzzleFlashMesh = new THREE.Mesh(flashGeo, flashMat)
    this.muzzleFlashMesh.position.set(0.2, -0.15, -0.8)
    this.viewmodel.add(this.muzzleFlashMesh)

    // Initial weapons: knife (default, slot 1) + pistol (slot 2)
    this.initWeaponState('knife', 0, 0)
    this.initWeaponState('pistol', 15, 60)
    this.currentWeaponIndex = 0 // start with knife equipped
    this.buildViewmodel()

    // Zone mesh (cylinder)
    const zoneGeo = new THREE.CylinderGeometry(1, 1, 60, 64, 1, true)
    const zoneMat = new THREE.MeshBasicMaterial({
      color: 0x44aaff,
      transparent: true,
      opacity: 0.15,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    })
    this.zoneMesh = new THREE.Mesh(zoneGeo, zoneMat)
    this.zoneMesh.position.set(0, 30, 0)
    this.scene.add(this.zoneMesh)

    // Plane (used during deploy phase)
    this.planeMesh = this.buildPlane()
    this.scene.add(this.planeMesh)

    // Parachute (used during parachute phase)
    this.parachuteMesh = this.buildParachute()
    this.parachuteMesh.visible = false
    this.scene.add(this.parachuteMesh)

    // Spawn enemies
    this.spawnInitialEnemies()

    // Spawn loot
    this.spawnInitialLoot()

    // Apply difficulty starting armor
    this.playerArmor = Math.min(100, this.difficulty.startingArmor)

    // Clock
    this.clock = new THREE.Clock()
    this.startTime = performance.now() / 1000

    // Place player on the plane initially
    this.gamePhase = 'plane'
    this.phaseStartTime = this.startTime
    this.playerPosition.set(this.planePathStart.x, this.planePathStart.y, this.planePathStart.z)
    this.playerVelocity.set(0, 0, 0)
    this.playSound('plane')
  }

  /**
   * Generate a procedural sky environment map for image-based lighting (IBL).
   * This gives MeshStandardMaterial realistic reflections on metal/painted
   * surfaces — a "ray-traced-like" effect without true hardware RT.
   */
  private buildEnvironmentMap() {
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer)
      // Build a tiny procedural scene as the env source: gradient sky + sun disk
      const envScene = new THREE.Scene()
      // Sky dome (gradient via vertex colors on a large sphere)
      const skyGeo = new THREE.SphereGeometry(100, 32, 16)
      const skyMat = new THREE.MeshBasicMaterial({
        side: THREE.BackSide,
        vertexColors: true,
      })
      const colors = new Float32Array(skyGeo.attributes.position.count * 3)
      const top = new THREE.Color(0x4a7fb0) // sky zenith
      const mid = new THREE.Color(0x9bb8d3) // horizon
      const bot = new THREE.Color(0xcdd8e0) // hazy ground
      const pos = skyGeo.attributes.position
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) / 100 // -1..1
        let c: THREE.Color
        if (y > 0) {
          c = mid.clone().lerp(top, y)
        } else {
          c = mid.clone().lerp(bot, -y)
        }
        colors[i * 3] = c.r
        colors[i * 3 + 1] = c.g
        colors[i * 3 + 2] = c.b
      }
      skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      const skyDome = new THREE.Mesh(skyGeo, skyMat)
      envScene.add(skyDome)

      // Sun disk (bright spot for highlight reflection)
      const sunGeo = new THREE.SphereGeometry(8, 16, 16)
      const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff4d4 })
      const sunMesh = new THREE.Mesh(sunGeo, sunMat)
      sunMesh.position.set(60, 70, 40)
      envScene.add(sunMesh)

      // Ground plane (subtle green for ground bounce color)
      const groundGeo = new THREE.PlaneGeometry(200, 200)
      const groundMat = new THREE.MeshBasicMaterial({ color: 0x4a5a3a })
      const ground = new THREE.Mesh(groundGeo, groundMat)
      ground.rotation.x = -Math.PI / 2
      ground.position.y = -10
      envScene.add(ground)

      const envRT = pmrem.fromScene(envScene, 0.04)
      this.envMap = envRT.texture
      this.scene.environment = this.envMap

      // Cleanup
      pmrem.dispose()
      skyGeo.dispose()
      skyMat.dispose()
      sunGeo.dispose()
      sunMat.dispose()
      groundGeo.dispose()
      groundMat.dispose()
    } catch (e) {
      // Environment map is optional — silently ignore if WebGL runs out of memory
      console.warn('Environment map generation failed:', e)
    }
  }

  private buildPlane(): THREE.Group {
    const plane = new THREE.Group()
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.6, metalness: 0.3 })
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x2244aa, roughness: 0.5, metalness: 0.4 })
    const windowMat = new THREE.MeshStandardMaterial({ color: 0x113355, roughness: 0.2, metalness: 0.8, emissive: 0x224488, emissiveIntensity: 0.3 })

    // Fuselage
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 1.8, 22, 16), bodyMat)
    fuselage.rotation.z = Math.PI / 2
    fuselage.castShadow = true
    plane.add(fuselage)

    // Nose cone
    const nose = new THREE.Mesh(new THREE.ConeGeometry(2.2, 4, 16), bodyMat)
    nose.rotation.z = -Math.PI / 2
    nose.position.x = 13
    plane.add(nose)

    // Tail cone
    const tail = new THREE.Mesh(new THREE.ConeGeometry(1.8, 3, 16), bodyMat)
    tail.rotation.z = Math.PI / 2
    tail.position.x = -12.5
    plane.add(tail)

    // Wings (main)
    const wing = new THREE.Mesh(new THREE.BoxGeometry(6, 0.4, 16), accentMat)
    wing.position.set(1, 0, 0)
    wing.castShadow = true
    plane.add(wing)

    // Tail wings (horizontal)
    const tailWingH = new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 8), accentMat)
    tailWingH.position.set(-10, 0, 0)
    plane.add(tailWingH)

    // Vertical stabilizer
    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(3, 4, 0.3), accentMat)
    tailFin.position.set(-10, 2, 0)
    plane.add(tailFin)

    // Engines under wings
    for (const z of [-5, 5]) {
      const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 3, 12), bodyMat)
      engine.rotation.z = Math.PI / 2
      engine.position.set(1, -1.5, z)
      plane.add(engine)
      // Engine intake (dark)
      const intake = new THREE.Mesh(new THREE.CircleGeometry(0.7, 12), new THREE.MeshStandardMaterial({ color: 0x111111 }))
      intake.position.set(2.5, -1.5, z)
      intake.rotation.y = Math.PI / 2
      plane.add(intake)
    }

    // Windows row
    for (let i = -6; i <= 6; i++) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.5), windowMat)
      w.position.set(i * 1.3, 0.5, 1.8)
      plane.add(w)
      const w2 = w.clone()
      w2.position.z = -1.8
      plane.add(w2)
    }

    // Stripe
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(20, 0.3, 0.1), accentMat)
    stripe.position.set(0, -0.5, 2.2)
    plane.add(stripe)
    const stripe2 = stripe.clone()
    stripe2.position.z = -2.2
    plane.add(stripe2)

    return plane
  }

  private buildParachute(): THREE.Group {
    const group = new THREE.Group()
    // Canopy (dome)
    const canopyGeo = new THREE.SphereGeometry(3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0xff8833,
      roughness: 0.7,
      side: THREE.DoubleSide,
    })
    const canopy = new THREE.Mesh(canopyGeo, canopyMat)
    canopy.scale.set(1, 0.7, 1)
    canopy.position.y = 4.5
    group.add(canopy)

    // Canopy panels (alternating colors)
    const panelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, side: THREE.DoubleSide })
    for (let i = 0; i < 8; i++) {
      const panel = new THREE.Mesh(
        new THREE.SphereGeometry(2.95, 16, 8, (i / 8) * Math.PI * 2, Math.PI / 4, 0, Math.PI / 2),
        i % 2 === 0 ? panelMat : canopyMat
      )
      panel.scale.set(1, 0.7, 1)
      panel.position.y = 4.5
      group.add(panel)
    }

    // Suspension lines
    const lineMat = new THREE.LineBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.7 })
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2
      const points = [
        new THREE.Vector3(Math.cos(angle) * 2.9, 4.5, Math.sin(angle) * 2.9),
        new THREE.Vector3(0, 1.7, 0),
      ]
      const geo = new THREE.BufferGeometry().setFromPoints(points)
      const line = new THREE.Line(geo, lineMat)
      group.add(line)
    }

    group.visible = false
    return group
  }

  private initWeaponState(id: WeaponId, ammo: number, reserve: number) {
    this.weapons.set(id, {
      id,
      ammo,
      reserve,
      reloading: false,
      reloadStart: 0,
      lastShot: 0,
    })
  }

  private buildViewmodel() {
    // Clear old weapon group (and dispose all child meshes/geometries/materials)
    if (this.viewmodelWeapon) {
      this.viewmodel.remove(this.viewmodelWeapon)
      this.viewmodelWeapon.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry?.dispose()
          const mat = child.material
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
          else mat?.dispose()
        }
      })
    }
    const id = this.inventory[this.currentWeaponIndex]
    const def = WEAPONS[id]
    const group = new THREE.Group()

    if (def.isMelee) {
      this.buildKnifeViewmodel(group, def)
    } else {
      this.buildGunViewmodel(group, id, def)
    }

    group.position.set(0.25, -0.22, -0.45)
    group.rotation.y = -0.05
    this.viewmodel.add(group)
    this.viewmodelWeapon = group
  }

  /**
   * Build a Karambit-style knife: curved blade (swept forward), finger ring at the back.
   * Held blade-forward (tactical grip).
   */
  private buildKnifeViewmodel(group: THREE.Group, _def: typeof WEAPONS[WeaponId]) {
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xc8ccd0,
      roughness: 0.18,
      metalness: 0.95,
      envMapIntensity: 1.5,
    })
    const handleMat = new THREE.MeshStandardMaterial({
      color: 0x1a1a1a,
      roughness: 0.7,
      metalness: 0.2,
    })
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x2a2a2a,
      roughness: 0.4,
      metalness: 0.7,
    })

    // Handle (short grip, held in fist)
    const handle = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.06, 0.18),
      handleMat
    )
    handle.position.set(0, 0, 0.05)
    group.add(handle)

    // Finger ring (the signature karambit ring at the back of the handle)
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.05, 0.018, 12, 24),
      ringMat
    )
    ring.position.set(0, 0, 0.18)
    ring.rotation.x = Math.PI / 2 // ring faces the player
    group.add(ring)

    // Curved blade: built from a custom BufferGeometry shaped like a tiger claw.
    // We'll approximate it with a flattened, swept wedge using a Shape + ExtrudeGeometry.
    const bladeShape = new THREE.Shape()
    bladeShape.moveTo(0, 0)
    bladeShape.quadraticCurveTo(0.08, 0.10, 0.05, 0.28) // outer curve (sharp edge)
    bladeShape.quadraticCurveTo(0.02, 0.34, -0.04, 0.30) // tip
    bladeShape.quadraticCurveTo(-0.02, 0.20, -0.03, 0.08) // inner curve (spine)
    bladeShape.lineTo(0, 0)
    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.015,
      bevelEnabled: true,
      bevelThickness: 0.003,
      bevelSize: 0.003,
      bevelSegments: 2,
    })
    // Center the blade on Z
    bladeGeo.translate(0, 0, -0.0075)
    const blade = new THREE.Mesh(bladeGeo, steelMat)
    blade.position.set(0, 0, -0.05) // blade extends forward (negative Z = into screen)
    blade.rotation.x = -Math.PI / 2 // blade points forward (away from camera)
    group.add(blade)

    // Secondary edge highlight (thin emissive line on the cutting edge)
    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.1,
      metalness: 1.0,
      emissive: 0x335577,
      emissiveIntensity: 0.4,
    })
    const edge = new THREE.Mesh(
      new THREE.BoxGeometry(0.005, 0.30, 0.008),
      edgeMat
    )
    edge.position.set(0.04, -0.13, -0.05)
    edge.rotation.x = -0.15
    group.add(edge)

    // Position the whole knife so it's visible in the bottom-right like a held blade
    // (already applied via group.position above; here we just center the blade nicely)
    group.scale.setScalar(1.2)
  }

  private buildGunViewmodel(group: THREE.Group, id: WeaponId, def: typeof WEAPONS[WeaponId]) {
    // === Materials ===
    // Polymer receiver (main body color)
    const bodyMat = new THREE.MeshStandardMaterial({
      color: def.color,
      roughness: 0.55,
      metalness: 0.35,
    })
    // Dark metal for barrel, controls, and small parts
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x1a1a1a,
      roughness: 0.3,
      metalness: 0.92,
    })
    // Rubberized grip/stock (matte black, non-reflective)
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x0a0a0a,
      roughness: 0.9,
      metalness: 0.05,
    })
    // Brass/copper accents (ejection port edge, trigger)
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x8a6020,
      roughness: 0.35,
      metalness: 0.85,
    })

    // Weapon-specific dimensions
    const isLong = id === 'sniper' || id === 'ar' || id === 'shotgun'
    const bodyLen = isLong ? 0.55 : 0.32
    const barrelLen = id === 'sniper' ? 0.85 : id === 'ar' ? 0.55 : id === 'shotgun' ? 0.45 : id === 'smg' ? 0.28 : 0.18

    // === Receiver (main body) — slightly tapered box ===
    const bodyGeo = new THREE.BoxGeometry(0.10, 0.14, bodyLen)
    const body = new THREE.Mesh(bodyGeo, bodyMat)
    body.castShadow = true
    group.add(body)

    // === Upper rail (picatinny-style) — thin dark strip on top ===
    const railGeo = new THREE.BoxGeometry(0.04, 0.015, bodyLen * 0.85)
    const rail = new THREE.Mesh(railGeo, metalMat)
    rail.position.set(0, 0.078, -0.02)
    group.add(rail)
    // Rail segments (small cross-bars for picatinny look)
    for (let i = 0; i < 6; i++) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.018, 0.012), metalMat)
      seg.position.set(0, 0.078, -0.18 + i * 0.06)
      group.add(seg)
    }

    // === Rear sight (fixed) ===
    const rearSight = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.025, 0.02), metalMat)
    rearSight.position.set(0, 0.095, 0.12)
    group.add(rearSight)
    // Rear sight notch (tiny gap represented by a thin dark box on top)
    const rearNotch = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.012, 0.022), rubberMat)
    rearNotch.position.set(0, 0.105, 0.12)
    group.add(rearNotch)

    // === Front sight (post) ===
    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.04, 0.018), metalMat)
    frontSight.position.set(0, 0.095, -0.3 - barrelLen * 0.7)
    group.add(frontSight)
    // Front sight hood (for AR/sniper style)
    if (id === 'ar' || id === 'sniper') {
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.025), metalMat)
      hood.position.set(0, 0.10, -0.3 - barrelLen * 0.7)
      group.add(hood)
    }

    // === Barrel ===
    const barrelGeo = new THREE.CylinderGeometry(0.022, 0.022, barrelLen, 12)
    const barrel = new THREE.Mesh(barrelGeo, metalMat)
    barrel.rotation.x = Math.PI / 2
    barrel.position.set(0, 0.02, -bodyLen / 2 - barrelLen / 2)
    group.add(barrel)

    // === Muzzle device (different per weapon) ===
    const muzzleZ = -bodyLen / 2 - barrelLen
    if (id === 'sniper') {
      // Suppressor (long cylinder)
      const suppGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.18, 16)
      const supp = new THREE.Mesh(suppGeo, metalMat)
      supp.rotation.x = Math.PI / 2
      supp.position.set(0, 0.02, muzzleZ - 0.09)
      group.add(supp)
      // Suppressor ridges
      for (let i = 0; i < 5; i++) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.003, 4, 16), metalMat)
        ring.rotation.x = Math.PI / 2
        ring.position.set(0, 0.02, muzzleZ - 0.02 - i * 0.035)
        group.add(ring)
      }
    } else if (id === 'ar' || id === 'smg') {
      // Flash hider (short cone with prongs)
      const fhGeo = new THREE.CylinderGeometry(0.028, 0.022, 0.06, 8)
      const fh = new THREE.Mesh(fhGeo, metalMat)
      fh.rotation.x = Math.PI / 2
      fh.position.set(0, 0.02, muzzleZ - 0.03)
      group.add(fh)
    } else if (id === 'shotgun') {
      // Plain bead sight at muzzle
      const bead = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), metalMat)
      bead.position.set(0, 0.04, muzzleZ)
      group.add(bead)
    }

    // === Handguard (covers barrel, has ventilation slots) ===
    if (isLong) {
      const hgGeo = new THREE.BoxGeometry(0.075, 0.07, barrelLen * 0.55)
      const hg = new THREE.Mesh(hgGeo, bodyMat)
      hg.position.set(0, 0.01, -bodyLen / 2 - barrelLen * 0.35)
      group.add(hg)
      // Ventilation slots (dark grooves)
      for (let i = 0; i < 4; i++) {
        const slot = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.015, 0.015), rubberMat)
        slot.position.set(0, 0.045, -bodyLen / 2 - barrelLen * 0.2 - i * 0.06)
        group.add(slot)
      }
    }

    // === Grip (angled, with texture) ===
    const gripGeo = new THREE.BoxGeometry(0.075, 0.18, 0.09)
    const grip = new THREE.Mesh(gripGeo, rubberMat)
    grip.position.set(0, -0.16, 0.10)
    grip.rotation.x = 0.25
    group.add(grip)
    // Grip texture lines
    for (let i = 0; i < 4; i++) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.005, 0.02), accentMat)
      line.position.set(0, -0.08 - i * 0.035, 0.13 + i * 0.015)
      line.rotation.x = 0.25
      group.add(line)
    }

    // === Trigger guard + trigger ===
    const guardGeo = new THREE.TorusGeometry(0.025, 0.008, 6, 12, Math.PI)
    const guard = new THREE.Mesh(guardGeo, metalMat)
    guard.position.set(0, -0.09, 0.02)
    guard.rotation.x = Math.PI
    group.add(guard)
    // Trigger itself
    const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.025, 0.012), metalMat)
    trigger.position.set(0, -0.10, 0.03)
    group.add(trigger)

    // === Magazine ===
    const magLen = id === 'sniper' ? 0.12 : id === 'shotgun' ? 0.0 : 0.18
    if (magLen > 0) {
      // Slightly curved magazine for AR/SMG, straight for pistol/sniper
      if (id === 'ar' || id === 'smg') {
        // Curved mag (two angled boxes)
        const magTop = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.10, 0.10), bodyMat)
        magTop.position.set(0, -0.18, -0.04)
        group.add(magTop)
        const magBot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.10, 0.10), bodyMat)
        magBot.position.set(0, -0.26, -0.06)
        magBot.rotation.x = -0.2
        group.add(magBot)
        // Mag baseplate
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.015, 0.105), rubberMat)
        base.position.set(0, -0.31, -0.07)
        base.rotation.x = -0.2
        group.add(base)
      } else {
        // Straight mag
        const mag = new THREE.Mesh(new THREE.BoxGeometry(0.07, magLen, 0.09), bodyMat)
        mag.position.set(0, -0.10 - magLen / 2, -0.04)
        group.add(mag)
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.015, 0.095), rubberMat)
        base.position.set(0, -0.10 - magLen, -0.04)
        group.add(base)
      }
    }

    // === Stock (for long weapons) ===
    if (isLong) {
      const stockGeo = new THREE.BoxGeometry(0.08, 0.12, 0.18)
      const stock = new THREE.Mesh(stockGeo, rubberMat)
      stock.position.set(0, -0.02, 0.28)
      group.add(stock)
      // Stock buttpad (rubber)
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.13, 0.025), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.95 }))
      pad.position.set(0, -0.02, 0.38)
      group.add(pad)
    }

    // === Charging handle (small detail on the right side) ===
    if (id === 'ar' || id === 'smg') {
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.015, 0.04), metalMat)
      ch.position.set(0.06, 0.04, 0.05)
      group.add(ch)
    }

    // === Ejection port (dark slot on the right side of receiver) ===
    if (isLong) {
      const port = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.025, 0.08), rubberMat)
      port.position.set(0.051, 0.02, -0.05)
      group.add(port)
    }

    // === Scope mount + scope (for sniper) ===
    if (id === 'sniper') {
      // Scope mount rings (two short cylinders)
      for (const z of [-0.05, 0.05]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 6, 12), metalMat)
        ring.rotation.x = Math.PI / 2
        ring.position.set(0, 0.10, z)
        group.add(ring)
      }
      // Main scope body
      const scopeGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.32, 16)
      const scopeMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.25, metalness: 0.85 })
      const scope = new THREE.Mesh(scopeGeo, scopeMat)
      scope.rotation.x = Math.PI / 2
      scope.position.set(0, 0.13, 0)
      group.add(scope)
      // Objective lens (front, larger)
      const objLens = new THREE.Mesh(new THREE.CircleGeometry(0.04, 16), new THREE.MeshStandardMaterial({ color: 0x223355, roughness: 0.1, metalness: 0.9, emissive: 0x112244, emissiveIntensity: 0.4 }))
      objLens.position.set(0, 0.13, -0.16)
      objLens.rotation.y = Math.PI
      group.add(objLens)
      // Ocular lens (rear, smaller)
      const ocuLens = new THREE.Mesh(new THREE.CircleGeometry(0.035, 16), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.1, metalness: 0.9 }))
      ocuLens.position.set(0, 0.13, 0.16)
      group.add(ocuLens)
      // Elevation/windage turrets (small cylinders on top)
      const turret1 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 8), metalMat)
      turret1.position.set(0, 0.17, 0)
      group.add(turret1)
      const turret2 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 8), metalMat)
      turret2.rotation.z = Math.PI / 2
      turret2.position.set(0.022, 0.13, 0)
      group.add(turret2)
    }

    // === Foregrip (for AR/SMG — vertical grip under handguard) ===
    if (id === 'ar' || id === 'smg') {
      const fg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.10, 8), rubberMat)
      fg.position.set(0, -0.10, -0.18)
      group.add(fg)
    }

    // Set cast shadow on all child meshes
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) child.castShadow = true
    })
  }

  private spawnInitialEnemies() {
    const count = this.difficulty.enemyCount
    const health = this.difficulty.enemyHealth
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5
      const dist = 25 + Math.random() * 80
      const x = Math.cos(angle) * dist
      const z = Math.sin(angle) * dist
      // Avoid spawning right on top of player
      if (Math.sqrt(x * x + z * z) < 15) continue
      const enemy = createEnemy(new THREE.Vector3(x, 0, z))
      enemy.health = health
      enemy.maxHealth = health
      updateEnemyHealthBar(enemy)
      this.scene.add(enemy.mesh)
      this.enemies.push(enemy)
    }
  }

  private spawnInitialLoot() {
    const spawns = this.world.lootSpawns
    const weaponChoices: WeaponId[] = ['smg', 'ar', 'sniper', 'shotgun']

    for (let i = 0; i < spawns.length; i++) {
      const pos = spawns[i]
      const r = Math.random()
      if (r < 0.25) {
        const wId = weaponChoices[Math.floor(Math.random() * weaponChoices.length)]
        const loot = createLoot('weapon', pos.clone(), wId)
        this.scene.add(loot.mesh)
        this.loot.push(loot)
      } else if (r < 0.55) {
        const loot = createLoot('ammo', pos.clone(), undefined, 30 + Math.floor(Math.random() * 30))
        this.scene.add(loot.mesh)
        this.loot.push(loot)
      } else if (r < 0.75) {
        const loot = createLoot('medkit', pos.clone())
        this.scene.add(loot.mesh)
        this.loot.push(loot)
      } else if (r < 0.9) {
        const loot = createLoot('armor', pos.clone())
        this.scene.add(loot.mesh)
        this.loot.push(loot)
      } else {
        const loot = createLoot('bandage', pos.clone())
        this.scene.add(loot.mesh)
        this.loot.push(loot)
      }
    }
  }

  public start() {
    if (this.running) return
    this.running = true
    this.bindEvents()
    this.clock.start()
    this.startTime = performance.now() / 1000
    this.phaseStartTime = this.startTime
    // Schedule first zone shrink 90s after start (gives time for plane + parachute)
    this.zoneNextShrinkAt = this.startTime + 90
    this.loop()
  }

  // Player presses Space to jump out of plane
  public deployFromPlane() {
    if (this.gamePhase !== 'plane') return
    this.transitionToParachute()
  }

  private transitionToParachute() {
    this.gamePhase = 'parachute'
    this.phaseStartTime = performance.now() / 1000
    this.parachuteOpen = false
    this.parachuteDeployedAt = 0
    // Velocity: forward from plane motion + slight downward
    this.playerVelocity.set(0, -2, 0)
    if (this.parachuteMesh) {
      this.parachuteMesh.visible = false
    }
    // Keep the plane flying away visually (don't remove it) — it flies off into the distance
    // Just stop the contrail emission by leaving the planeMesh where it is and let it continue
    // moving along its path naturally (we'll keep updating in background briefly)
    this.playSound('parachute')
  }

  private clearContrail() {
    for (const p of this.contrailMeshes) {
      this.scene.remove(p)
      p.geometry.dispose()
      ;(p.material as THREE.Material).dispose()
    }
    this.contrailMeshes = []
  }

  private transitionToGround() {
    this.gamePhase = 'ground'
    this.phaseStartTime = performance.now() / 1000
    this.playerPosition.y = 1.7
    this.playerVelocity.set(0, 0, 0)
    this.playerOnGround = true
    if (this.parachuteMesh) {
      this.parachuteMesh.visible = false
    }
    // Clean up plane visuals now that we're on the ground
    this.clearContrail()
    if (this.planeMesh) {
      this.planeMesh.visible = false
    }
    this.callbacks.onPhaseChange('ground', {
      altitude: 0,
      canDeploy: false,
      planeProgress: 1,
      parachuteOpen: false,
      message: '',
    })
  }

  public stop() {
    this.running = false
    cancelAnimationFrame(this.animationId)
    this.unbindEvents()
  }

  public dispose() {
    this.stop()
    this.renderer.dispose()
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose()
        const m = obj.material
        if (Array.isArray(m)) m.forEach((mm) => mm.dispose())
        else m?.dispose()
      }
    })
  }

  // === INPUT ===
  private onKeyDown = (e: KeyboardEvent) => {
    if (this.gameOver || this.victory) return
    // Don't intercept browser shortcuts
    if (e.ctrlKey && e.code !== 'ControlLeft') return
    if (e.altKey) return
    if (e.metaKey) return
    switch (e.code) {
      case 'KeyW': this.input.forward = true; break
      case 'KeyS': this.input.backward = true; break
      case 'KeyA': this.input.left = true; break
      case 'KeyD': this.input.right = true; break
      case 'Space': this.input.jump = true; e.preventDefault(); break
      case 'ShiftLeft': case 'ShiftRight': this.input.sprint = true; break
      case 'ControlLeft': case 'ControlRight': this.input.crouch = true; e.preventDefault(); break
      case 'KeyR': this.input.reload = true; break
      case 'KeyF': this.input.inspect = true; break
      case 'KeyG': this.input.throwGrenade = true; break
      case 'Digit1': this.input.switchWeapon = 0; break
      case 'Digit2': this.input.switchWeapon = 1; break
      case 'Digit3': this.input.switchWeapon = 2; break
      case 'Digit4': this.input.switchWeapon = 3; break
      case 'Digit5': this.input.switchWeapon = 4; break
      case 'Digit6': this.input.switchWeapon = 5; break
      case 'KeyQ':
        // Quick swap to previous weapon
        if (this.inventory.length > 1) {
          this.input.switchWeapon = (this.currentWeaponIndex + 1) % this.inventory.length
        }
        break
    }
  }

  private onKeyUp = (e: KeyboardEvent) => {
    switch (e.code) {
      case 'KeyW': this.input.forward = false; break
      case 'KeyS': this.input.backward = false; break
      case 'KeyA': this.input.left = false; break
      case 'KeyD': this.input.right = false; break
      case 'Space': this.input.jump = false; break
      case 'ShiftLeft': case 'ShiftRight': this.input.sprint = false; break
      case 'ControlLeft': case 'ControlRight': this.input.crouch = false; break
    }
  }

  private onMouseDown = (e: MouseEvent) => {
    if (!this.pointerLocked) return
    if (e.button === 0) this.input.shoot = true
    if (e.button === 2) this.input.ads = true
  }

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.input.shoot = false
    if (e.button === 2) this.input.ads = false
  }

  private onMouseMove = (e: MouseEvent) => {
    if (!this.pointerLocked) return
    // Sensitivity scales with FOV ratio so scoped aiming feels precise.
    // (camera.fov / 75) means: when zoomed in to fov=18, mult ≈ 0.24 (4x slower).
    const mult = this.camera.fov / 75
    this.targetYaw -= e.movementX * this.sensitivity * mult
    this.targetPitch -= e.movementY * this.sensitivity * mult
    this.targetPitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, this.targetPitch))
  }

  private onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.canvas
  }

  private onResize = () => {
    this.camera.aspect = window.innerWidth / window.innerHeight
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(window.innerWidth, window.innerHeight)
  }

  private bindEvents() {
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('mousedown', this.onMouseDown)
    window.addEventListener('mouseup', this.onMouseUp)
    window.addEventListener('mousemove', this.onMouseMove)
    document.addEventListener('pointerlockchange', this.onPointerLockChange)
    window.addEventListener('resize', this.onResize)
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  private unbindEvents() {
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('mousedown', this.onMouseDown)
    window.removeEventListener('mouseup', this.onMouseUp)
    window.removeEventListener('mousemove', this.onMouseMove)
    document.removeEventListener('pointerlockchange', this.onPointerLockChange)
    window.removeEventListener('resize', this.onResize)
  }

  public requestPointerLock() {
    this.canvas.requestPointerLock()
  }

  public setSensitivity(v: number) {
    this.sensitivity = v
  }

  // === DEBUG HELPERS ===
  public debugTeleportToEnemy() {
    const alive = this.enemies.filter((e) => e.alive)
    if (alive.length === 0) return 'no alive enemies'
    // Find nearest alive enemy
    let nearest = alive[0]
    let nearestDist = Infinity
    for (const e of alive) {
      const d = e.mesh.position.distanceTo(this.playerPosition)
      if (d < nearestDist) {
        nearestDist = d
        nearest = e
      }
    }
    // Teleport player 5m in front of the enemy, looking at it
    const enemyPos = nearest.mesh.position.clone()
    // Place player 5m to the side, at the same height
    const offset = new THREE.Vector3(5, 0, 0)
    this.playerPosition.set(enemyPos.x + offset.x, 1.7, enemyPos.z + offset.z)
    // Make player look at the enemy
    const toEnemy = enemyPos.clone().sub(this.playerPosition).setY(0).normalize()
    this.targetYaw = Math.atan2(-toEnemy.x, -toEnemy.z)
    this.targetPitch = 0
    this.yaw = this.targetYaw
    this.pitch = this.targetPitch
    this.camera.position.copy(this.playerPosition)
    return {
      teleportedTo: nearest.name,
      enemyHealth: nearest.health,
      distance: nearestDist,
      totalAlive: alive.length,
    }
  }

  public debugGetEnemies() {
    return this.enemies
      .filter((e) => e.alive)
      .slice(0, 10)
      .map((e) => ({
        name: e.name,
        health: e.health,
        position: { x: e.mesh.position.x, y: e.mesh.position.y, z: e.mesh.position.z },
        distanceToPlayer: e.mesh.position.distanceTo(this.playerPosition),
      }))
  }

  public debugShootRay() {
    // Cast a ray from camera forward and report what it hits
    const origin = new THREE.Vector3()
    this.camera.getWorldPosition(origin)
    const dir = new THREE.Vector3()
    this.camera.getWorldDirection(dir)
    this.raycaster.set(origin, dir)
    this.raycaster.far = 200

    const enemyTargets: THREE.Object3D[] = []
    for (const e of this.enemies) {
      if (!e.alive) continue
      e.mesh.traverse((child) => {
        if (child.isMesh) enemyTargets.push(child)
      })
    }
    const worldHits = this.raycaster.intersectObjects(this.world.group.children, true)
    const enemyHits = this.raycaster.intersectObjects(enemyTargets, false)

    return {
      origin: { x: origin.x, y: origin.y, z: origin.z },
      dir: { x: dir.x, y: dir.y, z: dir.z },
      worldHitCount: worldHits.length,
      worldFirst: worldHits.length > 0
        ? { distance: worldHits[0].distance, point: worldHits[0].point, object: worldHits[0].object.type }
        : null,
      enemyHitCount: enemyHits.length,
      enemyFirst: enemyHits.length > 0
        ? { distance: enemyHits[0].distance, point: enemyHits[0].point, object: enemyHits[0].object.type }
        : null,
      enemyCount: this.enemies.filter((e) => e.alive).length,
    }
  }

  public debugForceKillNearest() {
    const alive = this.enemies.filter((e) => e.alive)
    if (alive.length === 0) return 'no alive enemies'
    let nearest = alive[0]
    let nearestDist = Infinity
    for (const e of alive) {
      const d = e.mesh.position.distanceTo(this.playerPosition)
      if (d < nearestDist) {
        nearestDist = d
        nearest = e
      }
    }
    nearest.health = 0
    this.killEnemy(nearest, performance.now() / 1000)
    return { killed: nearest.name, distance: nearestDist }
  }

  // === MAIN LOOP ===
  private loop = () => {
    if (!this.running) return
    this.animationId = requestAnimationFrame(this.loop)
    const dt = Math.min(this.clock.getDelta(), 0.05)
    const t = performance.now() / 1000

    if (!this.gameOver && !this.victory && this.pointerLocked) {
      if (this.gamePhase === 'plane') {
        this.updatePlanePhase(dt, t)
      } else if (this.gamePhase === 'parachute') {
        this.updateParachutePhase(dt, t)
      } else {
        this.updatePlayer(dt, t)
        this.updateWeapons(dt, t)
        this.updateEnemies(dt, t)
        this.updateZone(dt, t)
        this.updateLoot(t)
        this.updateGrenades(dt, t)
        this.updateExplosions(dt, t)
        this.updateFloatingDamage(dt, t)
        this.updateTracers(dt, t)
        this.updateImpacts(dt, t)
        this.updateHud(t)
      }
    } else if (!this.gameOver && !this.victory && !this.pointerLocked) {
      // Still animate plane/parachute visuals even if pointer not locked yet
      if (this.gamePhase === 'plane') {
        this.updatePlanePhase(dt, t)
      } else if (this.gamePhase === 'parachute') {
        this.updateParachutePhase(dt, t)
      }
    }

    this.yaw += (this.targetYaw - this.yaw) * 0.6
    this.pitch += (this.targetPitch - this.pitch) * 0.6
    this.camera.rotation.order = 'YXZ'
    this.camera.rotation.y = this.yaw + this.playerRecoilOffset * 0.3
    this.camera.rotation.x = this.pitch + this.playerRecoilOffset

    // ADS lerp (only meaningful on ground)
    if (this.gamePhase === 'ground') {
      const def = WEAPONS[this.inventory[this.currentWeaponIndex]]
      const targetFov = this.input.ads ? def.fov : 75
      const targetAds = this.input.ads ? 1 : 0
      // Snappy ADS-in (faster), slightly slower ADS-out for a weighty feel
      const adsSpeed = this.input.ads ? 18 : 10
      this.adsProgress += (targetAds - this.adsProgress) * Math.min(1, dt * adsSpeed)
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * adsSpeed)
      this.camera.updateProjectionMatrix()
    } else {
      // Wider FOV while flying
      this.adsProgress += (0 - this.adsProgress) * Math.min(1, dt * 4)
      this.camera.fov += (80 - this.camera.fov) * Math.min(1, dt * 4)
      this.camera.updateProjectionMatrix()
    }

    // Viewmodel position based on ADS (only show on ground)
    if (this.viewmodelWeapon) {
      const currentWeaponId = this.inventory[this.currentWeaponIndex]
      // Hide the gun viewmodel when fully scoped with sniper (scope overlay takes over)
      const sniperScoped =
        currentWeaponId === 'sniper' && this.input.ads && this.adsProgress > 0.6
      this.viewmodelWeapon.visible = this.gamePhase === 'ground' && !sniperScoped
      const adsOffset = this.adsProgress

      // Base position: when ADS, weapon moves to camera center (iron sights aligned
      // with crosshair) and stays at a fixed distance (don't pull it into the camera
      // or it gets clipped by the near plane).
      let baseX = 0.25 - adsOffset * 0.25 // hip → center
      let baseY = -0.22 + adsOffset * 0.10 // slight lift so sights align with crosshair
      let baseZ = -0.45 - adsOffset * 0.05 // tiny push back (further from camera), never closer
      let rotX = 0
      let rotY = -0.05 + adsOffset * 0.05 // straighten Y rotation when ADS
      let rotZ = 0

      // Slight bob while moving
      const bobAmount = this.playerOnGround && this.playerSpeed > 1 ? Math.sin(t * 12) * 0.012 * (1 - adsOffset) : 0
      baseY += bobAmount

      // === Reload animation ===
      // Weapon dips down, tilts forward, then snaps back up at the end.
      // The animation runs over reloadAnimDuration, with two phases:
      //  - 0..0.7: dip down + tilt forward (eject mag)
      //  - 0.7..1.0: snap back up (insert mag)
      if (this.reloadAnimActive) {
        const rp = Math.min(1, (t - this.reloadAnimStart) / this.reloadAnimDuration)
        let dip: number
        let tilt: number
        if (rp < 0.7) {
          // Ease-in dip
          const k = rp / 0.7
          const ease = k * k * (3 - 2 * k) // smoothstep
          dip = -0.18 * ease
          tilt = 0.5 * ease
        } else {
          // Snap back
          const k = (rp - 0.7) / 0.3
          const ease = 1 - (1 - k) * (1 - k) // ease-out
          dip = -0.18 * (1 - ease)
          tilt = 0.5 * (1 - ease)
        }
        baseY += dip
        rotX += tilt
        // Subtle horizontal sway during reload
        baseX += Math.sin(rp * Math.PI) * 0.05
      }

      // === Grenade throw animation ===
      // Weapon (or empty hand) sweeps down and forward, then back up.
      // 0..0.4: wind back (weapon dips down and back)
      // 0.4..0.6: throw (weapon sweeps forward fast)
      // 0.6..1.0: recover to idle
      if (this.grenadeThrowAnimActive) {
        const gp = Math.min(1, (t - this.grenadeThrowAnimStart) / this.grenadeThrowAnimDuration)
        let throwDip = 0
        let throwForward = 0
        let throwRotX = 0
        if (gp < 0.4) {
          // Wind back
          const k = gp / 0.4
          const ease = k * k * (3 - 2 * k)
          throwDip = -0.15 * ease
          throwForward = 0.08 * ease // pull back (positive Z = toward camera)
          throwRotX = -0.4 * ease // tilt back
        } else if (gp < 0.6) {
          // Throw forward (fast)
          const k = (gp - 0.4) / 0.2
          const ease = k * k * (3 - 2 * k)
          throwDip = -0.15 + 0.3 * ease // swing up
          throwForward = 0.08 - 0.4 * ease // push forward
          throwRotX = -0.4 + 1.0 * ease // tilt forward
        } else {
          // Recover
          const k = (gp - 0.6) / 0.4
          const ease = 1 - (1 - k) * (1 - k)
          throwDip = 0.15 * (1 - ease)
          throwForward = -0.32 * (1 - ease)
          throwRotX = 0.6 * (1 - ease)
        }
        baseY += throwDip
        baseZ += throwForward
        rotX += throwRotX
      }

      // === Inspect animation ===
      // For guns: weapon lifts and rotates for showcase.
      // For knife: signature karambit finger-spin flourish (full 360° around the grip).
      if (this.inspecting) {
        const ip = Math.min(1, (t - this.inspectStart) / this.inspectDuration)
        const currentWeaponId = this.inventory[this.currentWeaponIndex]
        const isKnife = !!WEAPONS[currentWeaponId].isMelee

        if (isKnife) {
          // === Knife inspect: spin flourish ===
          // 0..0.15: bring knife up to center
          // 0.15..0.85: two full spins around Z axis (finger through ring)
          // 0.85..1.0: return to idle
          let lift = 0
          let spin = 0
          let tilt = 0
          if (ip < 0.15) {
            const k = ip / 0.15
            const ease = k * k * (3 - 2 * k)
            lift = 0.20 * ease
            tilt = -0.3 * ease
          } else if (ip < 0.85) {
            const k = (ip - 0.15) / 0.7
            // Two full rotations around Z (the spin axis through the grip)
            spin = k * Math.PI * 4
            lift = 0.20
            tilt = -0.3
          } else {
            const k = (ip - 0.85) / 0.15
            const ease = 1 - (1 - k) * (1 - k)
            lift = 0.20 * (1 - ease)
            spin = Math.PI * 4 * (1 - ease)
            tilt = -0.3 * (1 - ease)
          }
          baseY += lift
          baseZ += 0.05
          rotX += tilt
          rotZ += spin
        } else {
          // === Gun inspect: lift + slow showcase rotation ===
          let lift = 0
          let rotInspectX = 0
          let rotInspectY = 0
          let rotInspectZ = 0
          if (ip < 0.2) {
            const k = ip / 0.2
            const ease = k * k * (3 - 2 * k)
            lift = 0.15 * ease
            rotInspectX = -0.4 * ease
            rotInspectY = 0.6 * ease
            rotInspectZ = 0.3 * ease
          } else if (ip < 0.8) {
            const k = (ip - 0.2) / 0.6
            // Slow continuous rotation during showcase
            lift = 0.15
            rotInspectX = -0.4 + Math.sin(k * Math.PI * 2) * 0.1
            rotInspectY = 0.6 + Math.sin(k * Math.PI * 2) * 0.25
            rotInspectZ = 0.3 + Math.cos(k * Math.PI * 2) * 0.1
          } else {
            const k = (ip - 0.8) / 0.2
            const ease = 1 - (1 - k) * (1 - k)
            lift = 0.15 * (1 - ease)
            rotInspectX = -0.4 * (1 - ease)
            rotInspectY = 0.6 * (1 - ease)
            rotInspectZ = 0.3 * (1 - ease)
          }
          baseY += lift
          baseZ += 0.1 // bring weapon a bit closer to camera
          rotX += rotInspectX
          rotY += rotInspectY
          rotZ += rotInspectZ
        }
      }

      this.viewmodelWeapon.position.set(baseX, baseY, baseZ)
      this.viewmodelWeapon.rotation.set(rotX, rotY, rotZ)
    }

    // Muzzle flash
    if (t < this.muzzleFlashUntil) {
      const remaining = (this.muzzleFlashUntil - t) / 0.05
      this.muzzleFlash.intensity = remaining * 4
      ;(this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).opacity = remaining
    } else {
      this.muzzleFlash.intensity = 0
      ;(this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).opacity = 0
    }

    // Recoil recovery
    if (this.playerRecoilOffset > 0) {
      this.playerRecoilOffset -= dt * 2.5
      if (this.playerRecoilOffset < 0) this.playerRecoilOffset = 0
    }

    // Damage flash effect (red tint via fog)
    if (t < this.damageFlashUntil) {
      // already rendered via HUD overlay; just track time
    }

    // Follow shadow camera: keep the sun's shadow frustum centered on the
    // player so high-detail shadows are always present near the camera.
    if (this.sun) {
      const shadowSize = 80
      this.sun.position.set(
        this.playerPosition.x + 60,
        this.playerPosition.y + 90,
        this.playerPosition.z + 40
      )
      this.sun.target.position.copy(this.playerPosition)
      this.sun.target.updateMatrixWorld()
      const cam = this.sun.shadow.camera as THREE.OrthographicCamera
      cam.left = -shadowSize
      cam.right = shadowSize
      cam.top = shadowSize
      cam.bottom = -shadowSize
      cam.updateProjectionMatrix()
    }

    // Layered atmospheric fog: tint the clear color toward the far fog color
    // based on camera height (lower = hazier). This simulates low-lying fog
    // without changing the scene's existing FogExp2 density.
    const altitudeFactor = Math.max(0, Math.min(1, (80 - this.playerPosition.y) / 80))
    const bgColor = (this.scene.background as THREE.Color) || new THREE.Color(0x9bb8d3)
    const fogTint = bgColor.clone().lerp(this.farFogColor, altitudeFactor * 0.4)
    this.renderer.setClearColor(fogTint, 1)

    this.renderer.render(this.scene, this.camera)
  }

  // === PLANE PHASE ===
  private updatePlanePhase(dt: number, t: number) {
    const phaseElapsed = t - this.phaseStartTime
    const planeDuration = 25 // seconds the plane flies across
    const progress = Math.min(1, phaseElapsed / planeDuration)

    // Plane position along path
    const planePos = new THREE.Vector3().lerpVectors(this.planePathStart, this.planePathEnd, progress)
    // Direction of travel
    const dir = new THREE.Vector3().subVectors(this.planePathEnd, this.planePathStart).normalize()

    if (this.planeMesh) {
      this.planeMesh.position.copy(planePos)
      // Orient plane so its nose points along the direction of travel
      // (fuselage is built along the X axis — rotate Y to face travel dir)
      this.planeMesh.rotation.y = Math.atan2(dir.x, dir.z) - Math.PI / 2
      // Slight banking / bobbing for life
      this.planeMesh.rotation.z = Math.sin(t * 0.5) * 0.04
      this.planeMesh.rotation.x = Math.sin(t * 0.7) * 0.02
      this.planeMesh.position.y = planePos.y + Math.sin(t * 0.4) * 0.6

      // Contrail: emit a small puff at the tail every frame
      // Tail is at the back of the plane along -dir
      const tailOffset = dir.clone().multiplyScalar(-11).add(new THREE.Vector3(0, 1, 0))
      const tailPos = planePos.clone().add(tailOffset)
      // Add a small cloud puff
      if (this.contrailMeshes.length < 80) {
        const puff = new THREE.Mesh(
          new THREE.SphereGeometry(0.6 + Math.random() * 0.4, 6, 4),
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.7,
            fog: false,
          })
        )
        puff.position.copy(tailPos)
        puff.userData.bornAt = t
        puff.userData.startOpacity = 0.7
        this.scene.add(puff)
        this.contrailMeshes.push(puff)
      }
    }

    // Age out old contrail puffs
    for (let i = this.contrailMeshes.length - 1; i >= 0; i--) {
      const p = this.contrailMeshes[i]
      const age = t - p.userData.bornAt
      if (age > 3) {
        this.scene.remove(p)
        p.geometry.dispose()
        ;(p.material as THREE.Material).dispose()
        this.contrailMeshes.splice(i, 1)
      } else {
        const ratio = age / 3
        ;(p.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - ratio)
        p.scale.setScalar(1 + ratio * 2)
        p.position.y += dt * 0.3 // slowly rise
      }
    }

    // External chase camera: behind and above the plane, looking forward
    const camOffset = dir.clone().multiplyScalar(-22).add(new THREE.Vector3(0, 8, 0))
    const camPos = planePos.clone().add(camOffset)
    this.playerPosition.copy(camPos)
    this.camera.position.copy(camPos)
    // Look toward a point ahead of the plane (so the plane stays in view)
    const lookTarget = planePos.clone().add(dir.clone().multiplyScalar(10))
    // Compute yaw/pitch from look direction so the FPS camera frame matches
    const lookDir = lookTarget.clone().sub(camPos).normalize()
    this.targetYaw = Math.atan2(-lookDir.x, -lookDir.z)
    this.targetPitch = -lookDir.y // negative pitch looks down
    // Snap to target (no smoothing needed — chase cam tracks plane exactly)
    this.yaw = this.targetYaw
    this.pitch = this.targetPitch

    // Allow Space to deploy
    if (this.input.jump) {
      this.input.jump = false
      this.deployFromPlane()
      return
    }

    // Auto-deploy at end of plane path
    if (progress >= 1) {
      this.deployFromPlane()
      return
    }

    // Notify UI
    this.callbacks.onPhaseChange('plane', {
      altitude: planePos.y,
      canDeploy: true,
      planeProgress: progress,
      parachuteOpen: false,
      message: progress > 0.15 ? 'PRESS SPACE TO JUMP' : 'ENJOYING THE FLIGHT...',
    })
  }

  // === PARACHUTE PHASE ===
  private updateParachutePhase(dt: number, t: number) {
    // Free-fall until parachute opens (or auto-open at threshold height)
    if (!this.parachuteOpen) {
      // Free fall: accelerate downward
      this.playerVelocity.y -= 8 * dt
      this.playerVelocity.y = Math.max(this.playerVelocity.y, -35)

      // WASD provides horizontal steering (slight)
      const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
      const steer = new THREE.Vector3()
      if (this.input.forward) steer.add(forward)
      if (this.input.backward) steer.sub(forward)
      if (this.input.right) steer.add(right)
      if (this.input.left) steer.sub(right)
      if (steer.lengthSq() > 0) {
        steer.normalize().multiplyScalar(3)
        this.playerVelocity.x += (steer.x - this.playerVelocity.x) * Math.min(1, dt * 2)
        this.playerVelocity.z += (steer.z - this.playerVelocity.z) * Math.min(1, dt * 2)
      } else {
        this.playerVelocity.x *= 0.96
        this.playerVelocity.z *= 0.96
      }

      // Space deploys parachute manually
      if (this.input.jump) {
        this.input.jump = false
        this.openParachute(t)
      }
      // Auto-open at threshold
      if (this.playerPosition.y <= this.parachuteAutoOpenHeight && this.playerPosition.y > 5) {
        this.openParachute(t)
      }
    } else {
      // Parachute open: slow descent
      // After opening, settle to -5 m/s
      const targetFall = -5
      this.playerVelocity.y += (targetFall - this.playerVelocity.y) * Math.min(1, dt * 1.5)

      // Steering: stronger horizontal control
      const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
      const steer = new THREE.Vector3()
      if (this.input.forward) steer.add(forward)
      if (this.input.backward) steer.sub(forward)
      if (this.input.right) steer.add(right)
      if (this.input.left) steer.sub(right)
      if (steer.lengthSq() > 0) {
        steer.normalize().multiplyScalar(7)
        this.playerVelocity.x += (steer.x - this.playerVelocity.x) * Math.min(1, dt * 1.5)
        this.playerVelocity.z += (steer.z - this.playerVelocity.z) * Math.min(1, dt * 1.5)
      } else {
        this.playerVelocity.x *= 0.95
        this.playerVelocity.z *= 0.95
      }

      // Animate parachute canopy sway
      if (this.parachuteMesh) {
        this.parachuteMesh.rotation.z = Math.sin(t * 1.5) * 0.08
        this.parachuteMesh.rotation.x = Math.cos(t * 1.2) * 0.05
      }
    }

    // Apply velocity
    this.playerPosition.x += this.playerVelocity.x * dt
    this.playerPosition.y += this.playerVelocity.y * dt
    this.playerPosition.z += this.playerVelocity.z * dt

    // Clamp to world bounds
    const halfWorld = 108
    if (this.playerPosition.x < -halfWorld) this.playerPosition.x = -halfWorld
    if (this.playerPosition.x > halfWorld) this.playerPosition.x = halfWorld
    if (this.playerPosition.z < -halfWorld) this.playerPosition.z = -halfWorld
    if (this.playerPosition.z > halfWorld) this.playerPosition.z = halfWorld

    // Land?
    if (this.playerPosition.y <= 1.7) {
      this.playerPosition.y = 1.7
      this.transitionToGround()
      return
    }

    // Camera follows player
    this.camera.position.copy(this.playerPosition)

    // Parachute mesh follows player (above)
    if (this.parachuteMesh && this.parachuteOpen) {
      this.parachuteMesh.visible = true
      this.parachuteMesh.position.copy(this.playerPosition)
    }

    // Notify UI
    this.callbacks.onPhaseChange('parachute', {
      altitude: this.playerPosition.y,
      canDeploy: !this.parachuteOpen,
      planeProgress: 1,
      parachuteOpen: this.parachuteOpen,
      message: this.parachuteOpen
        ? 'STEER WITH WASD — LAND SAFELY'
        : this.playerPosition.y > this.parachuteAutoOpenHeight
        ? 'PRESS SPACE TO OPEN PARACHUTE'
        : 'AUTO-OPENING...',
    })
  }

  private openParachute(t: number) {
    if (this.parachuteOpen) return
    this.parachuteOpen = true
    this.parachuteDeployedAt = t
    if (this.parachuteMesh) {
      this.parachuteMesh.visible = true
      this.parachuteMesh.position.copy(this.playerPosition)
    }
    // Cut downward velocity
    this.playerVelocity.y = Math.max(this.playerVelocity.y, -3)
  }

  // === PLAYER ===
  private updatePlayer(dt: number, t: number) {
    const speed = this.input.crouch ? 2.5 : this.input.sprint ? 8.5 : this.input.ads ? 2.5 : 5.5
    const accel = 18
    const friction = 10

    // Direction vectors based on yaw
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw))

    const wishDir = new THREE.Vector3()
    if (this.input.forward) wishDir.add(forward)
    if (this.input.backward) wishDir.sub(forward)
    if (this.input.right) wishDir.add(right)
    if (this.input.left) wishDir.sub(right)
    wishDir.y = 0
    if (wishDir.lengthSq() > 0) wishDir.normalize()

    // Horizontal movement
    const targetVel = wishDir.multiplyScalar(speed)
    this.playerVelocity.x += (targetVel.x - this.playerVelocity.x) * Math.min(1, accel * dt)
    this.playerVelocity.z += (targetVel.z - this.playerVelocity.z) * Math.min(1, accel * dt)

    // Gravity & jump
    if (this.input.jump && this.playerOnGround) {
      this.playerVelocity.y = 6.5
      this.playerOnGround = false
    }
    this.playerVelocity.y -= 18 * dt

    // Crouch
    const targetHeight = this.input.crouch ? 1.1 : 1.7
    this.playerPosition.y += (targetHeight - (this.playerPosition.y - 0)) * Math.min(1, dt * 8)
    // Hack: store standing height delta
    if (this.playerPosition.y < 0.5) this.playerPosition.y = 0.5

    // Attempt move with collision (per-axis)
    const move = this.playerVelocity.clone().multiplyScalar(dt)

    // X axis
    this.playerPosition.x += move.x
    if (this.collidesWithWorld()) {
      this.playerPosition.x -= move.x
      this.playerVelocity.x = 0
    }

    // Z axis
    this.playerPosition.z += move.z
    if (this.collidesWithWorld()) {
      this.playerPosition.z -= move.z
      this.playerVelocity.z = 0
    }

    // Y axis (ground check)
    this.playerPosition.y += move.y
    if (this.playerPosition.y < targetHeight) {
      this.playerPosition.y = targetHeight
      this.playerVelocity.y = 0
      this.playerOnGround = true
    } else {
      this.playerOnGround = false
    }

    // World bounds
    const halfWorld = 108
    if (this.playerPosition.x < -halfWorld) this.playerPosition.x = -halfWorld
    if (this.playerPosition.x > halfWorld) this.playerPosition.x = halfWorld
    if (this.playerPosition.z < -halfWorld) this.playerPosition.z = -halfWorld
    if (this.playerPosition.z > halfWorld) this.playerPosition.z = halfWorld

    // Apply to camera
    this.camera.position.copy(this.playerPosition)
    // Bob
    this.playerSpeed = Math.sqrt(this.playerVelocity.x ** 2 + this.playerVelocity.z ** 2)
    if (this.playerOnGround && this.playerSpeed > 0.5) {
      const bob = Math.sin(t * 12) * 0.04 * (this.playerSpeed / 8.5)
      this.camera.position.y += bob
    }

    // Outside zone damage
    const dx = this.playerPosition.x - this.zoneCenter.x
    const dz = this.playerPosition.z - this.zoneCenter.z
    const distFromCenter = Math.sqrt(dx * dx + dz * dz)
    if (distFromCenter > this.zoneRadius) {
      const dmg = this.zoneDamagePerSecond * this.difficulty.zoneDamageMultiplier * dt
      this.damagePlayer(dmg, new THREE.Vector3(0, 0, 0), true)
    }
  }

  private collidesWithWorld(): boolean {
    const radius = 0.4
    const pos = this.playerPosition
    this.playerBox.min.set(pos.x - radius, pos.y - 1.6, pos.z - radius)
    this.playerBox.max.set(pos.x + radius, pos.y + 0.2, pos.z + radius)
    for (const c of this.world.colliders) {
      if (this.playerBox.intersectsBox(c)) return true
    }
    return false
  }

  private damagePlayer(amount: number, fromDirection: THREE.Vector3, fromZone = false) {
    if (!this.playerAlive) return
    let dmg = amount
    // Armor absorbs 50%
    if (this.playerArmor > 0 && !fromZone) {
      const absorbed = Math.min(this.playerArmor, dmg * 0.5)
      this.playerArmor -= absorbed
      dmg -= absorbed
    }
    this.playerHealth -= dmg
    this.lastDamageTime = performance.now() / 1000
    this.damageDirection.copy(fromDirection).normalize()
    this.damageFlashUntil = performance.now() / 1000 + 0.3
    if (!fromZone) {
      this.callbacks.onDamageTaken(fromDirection)
    }
    if (this.playerHealth <= 0) {
      this.playerHealth = 0
      this.die()
    }
  }

  private die() {
    this.playerAlive = false
    this.gameOver = true
    document.exitPointerLock()
    const rank = this.enemies.filter((e) => e.alive).length + 1
    this.callbacks.onGameOver({
      kills: this.playerKills,
      damage: 0,
      survivalTime: performance.now() / 1000 - this.startTime,
      rank,
      alive: false,
    })
  }

  // === WEAPONS ===
  private updateWeapons(dt: number, t: number) {
    // Weapon switch — use slot map: 0=pistol, 1=smg, 2=ar, 3=shotgun, 4=sniper
    if (this.input.switchWeapon >= 0) {
      const slotIdx = this.input.switchWeapon
      const slotOrder: WeaponId[] = ['knife', 'pistol', 'smg', 'ar', 'shotgun', 'sniper']
      const targetId = slotOrder[slotIdx]
      const invIdx = this.inventory.indexOf(targetId)
      if (invIdx >= 0 && invIdx !== this.currentWeaponIndex) {
        this.currentWeaponIndex = invIdx
        this.buildViewmodel()
        this.callbacks.onWeaponSwitch(this.inventory[invIdx])
        this.playSound('switch')
        // Cancel any active inspect/reload anim — the new weapon starts fresh
        this.inspecting = false
        this.reloadAnimActive = false
      }
      this.input.switchWeapon = -1
    }

    // Reload
    const wid = this.inventory[this.currentWeaponIndex]
    const def = WEAPONS[wid]
    const ws = this.weapons.get(wid)!

    if (this.input.reload && !ws.reloading && ws.ammo < def.magSize && ws.reserve > 0) {
      ws.reloading = true
      ws.reloadStart = t
      // Trigger reload animation
      this.reloadAnimActive = true
      this.reloadAnimStart = t
      this.reloadAnimDuration = def.reloadTime
      this.playSound('reload')
    }
    this.input.reload = false

    if (ws.reloading) {
      const progress = (t - ws.reloadStart) / def.reloadTime
      this.callbacks.onReloadStateChange(true, Math.min(1, progress))
      if (progress >= 1) {
        const needed = def.magSize - ws.ammo
        const take = Math.min(needed, ws.reserve)
        ws.ammo += take
        ws.reserve -= take
        ws.reloading = false
        this.reloadAnimActive = false
        this.callbacks.onReloadStateChange(false, 0)
      }
    }

    // Inspect (F key) — start the inspect animation, block shooting while active
    if (this.input.inspect && !this.inspecting && !ws.reloading && this.gamePhase === 'ground') {
      this.inspecting = true
      this.inspectStart = t
    }
    this.input.inspect = false

    // End inspect after duration
    if (this.inspecting && t - this.inspectStart > this.inspectDuration) {
      this.inspecting = false
    }

    // Grenade throw (G key) — independent of equipped weapon
    if (this.input.throwGrenade && this.grenadeCount > 0 && this.gamePhase === 'ground' && !this.inspecting) {
      if (t - this.grenadeThrowAnimStart > this.grenadeThrowAnimDuration) {
        this.throwGrenade(t)
      }
    }
    this.input.throwGrenade = false

    // End grenade throw animation
    if (this.grenadeThrowAnimActive && t - this.grenadeThrowAnimStart > this.grenadeThrowAnimDuration) {
      this.grenadeThrowAnimActive = false
    }

    // Shooting (blocked while inspecting or reloading)
    if (this.input.shoot && !ws.reloading && !this.inspecting) {
      const interval = 1 / def.fireRate
      if (t - ws.lastShot >= interval) {
        if (def.isMelee) {
          // Knife: melee swing (no ammo cost)
          this.meleeAttack(t)
          ws.lastShot = t
          this.input.shoot = false // single swing per click
        } else if (ws.ammo > 0) {
          this.shoot(t)
          ws.ammo -= 1
          ws.lastShot = t
          if (!def.auto) this.input.shoot = false
        } else {
          // auto reload
          this.input.reload = true
          this.playSound('empty')
        }
      }
    }
  }

  /**
   * Knife melee attack: cast a short ray forward; if it hits an enemy within
   * melee range, deal damage. Also triggers a swing animation overlay.
   */
  private meleeAttack(t: number) {
    const def = WEAPONS[this.inventory[this.currentWeaponIndex]]
    const range = def.meleeRange ?? 3

    // Trigger swing animation (reuse reload anim infra for a quick dip/swing)
    this.reloadAnimActive = true
    this.reloadAnimStart = t
    this.reloadAnimDuration = 0.35 // short swing

    // Play a swing sound (reuse 'switch' click as a stand-in whoosh)
    this.playSound('switch')

    // Cast a short ray from camera
    const origin = new THREE.Vector3()
    this.camera.getWorldPosition(origin)
    const dir = new THREE.Vector3()
    this.camera.getWorldDirection(dir)
    this.raycaster.set(origin, dir)
    this.raycaster.far = range

    // Collect enemy meshes (skip sprites — same fix as fireRay)
    const enemyTargets: THREE.Object3D[] = []
    for (const e of this.enemies) {
      if (!e.alive) continue
      e.mesh.traverse((child) => {
        if (child.isMesh) enemyTargets.push(child)
      })
    }
    const enemyHits = this.raycaster.intersectObjects(enemyTargets, false)

    if (enemyHits.length > 0) {
      const enemyHit = enemyHits[0]
      // Find which enemy by walking up the parent chain
      let obj: THREE.Object3D | null = enemyHit.object
      while (obj && !this.enemies.some((e) => e.mesh === obj)) {
        obj = obj.parent
      }
      const enemy = obj ? this.enemies.find((e) => e.mesh === obj) : null
      if (enemy && enemy.alive) {
        const isHead = enemyHit.object === enemy.headMesh || enemyHit.object.userData.part === 'head'
        const dmg = isHead ? def.damage * 1.8 : def.damage
        enemy.health -= dmg
        enemy.hitFlashUntil = t + 0.15
        this.callbacks.onHitMarker(isHead)
        this.spawnFloatingDamage(`-${Math.round(dmg)}`, enemyHit.point.clone(), isHead ? '#ff3333' : '#ffaa33')

        if (enemy.health <= 0) {
          this.killEnemy(enemy, t, false, isHead)
        } else {
          if (enemy.state === 'patrol') enemy.state = 'chase'
          updateEnemyHealthBar(enemy)
        }
      }
    }
  }

  // === GRENADE SYSTEM ===

  /**
   * Throw a grenade: spawn a grenade mesh at the camera, give it a forward+up
   * arc velocity, start a 2.5s fuse, and trigger the throw animation.
   */
  private throwGrenade(t: number) {
    if (this.grenadeCount <= 0) return
    this.grenadeCount -= 1
    this.callbacks.onGrenadeCountChange(this.grenadeCount)

    // Throw animation
    this.grenadeThrowAnimActive = true
    this.grenadeThrowAnimStart = t

    // Build grenade mesh
    const mesh = this.buildGrenadeMesh()
    // Spawn position: slightly in front of camera, at chest height
    const origin = new THREE.Vector3()
    this.camera.getWorldPosition(origin)
    const forward = new THREE.Vector3()
    this.camera.getWorldDirection(forward)
    const spawnPos = origin.clone().add(forward.clone().multiplyScalar(0.6)).add(new THREE.Vector3(0, -0.1, 0))
    mesh.position.copy(spawnPos)
    this.scene.add(mesh)

    // Velocity: forward + upward (arc). Use camera yaw for horizontal direction.
    const yawOnly = forward.clone().setY(0).normalize()
    const speed = 18
    const velocity = yawOnly.multiplyScalar(speed).add(new THREE.Vector3(0, 6, 0))

    // Angular velocity (tumbling)
    const angularVelocity = new THREE.Vector3(
      (Math.random() - 0.5) * 10,
      (Math.random() - 0.5) * 10,
      (Math.random() - 0.5) * 10
    )

    this.grenades.push({
      mesh,
      position: spawnPos.clone(),
      velocity,
      angularVelocity,
      fuseTime: 2.5,
      exploded: false,
    })

    this.playSound('throw')
  }

  /**
   * Build a detailed grenade mesh: olive-drab body, segmented ridges,
   * metal top fuse, safety lever (spoon), and pull ring.
   */
  private buildGrenadeMesh(): THREE.Group {
    const group = new THREE.Group()

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x3a4a2a, // olive drab
      roughness: 0.75,
      metalness: 0.15,
    })
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x555555,
      roughness: 0.35,
      metalness: 0.9,
    })
    const leverMat = new THREE.MeshStandardMaterial({
      color: 0x777777,
      roughness: 0.4,
      metalness: 0.85,
    })

    // Main body (slightly egg-shaped: scaled sphere)
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), bodyMat)
    body.scale.set(1, 1.15, 1)
    body.castShadow = true
    group.add(body)

    // Segmentation ridges (horizontal bands around the body)
    for (let i = -2; i <= 2; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.13, 0.008, 6, 24),
        new THREE.MeshStandardMaterial({ color: 0x2a3a1a, roughness: 0.9 })
      )
      ring.rotation.x = Math.PI / 2
      ring.position.y = i * 0.045
      ring.scale.set(1, 1, 1 - Math.abs(i) * 0.15)
      group.add(ring)
    }

    // Top fuse neck (small cylinder)
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.06, 12), metalMat)
    neck.position.y = 0.16
    group.add(neck)

    // Top cap (where the striker is)
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.04, 12), metalMat)
    cap.position.y = 0.20
    group.add(cap)

    // Safety lever (spoon) — a flat curved piece along the side
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.18, 0.05), leverMat)
    lever.position.set(0.04, 0.12, 0)
    lever.rotation.z = 0.15
    group.add(lever)

    // Pull ring (at the top, for the pin)
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.006, 6, 16), metalMat)
    ring.position.set(0, 0.24, 0)
    ring.rotation.x = Math.PI / 2
    group.add(ring)

    // Pin (going through the cap)
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.1, 6), metalMat)
    pin.rotation.z = Math.PI / 2
    pin.position.set(0, 0.20, 0)
    group.add(pin)

    return group
  }

  /**
   * Update all active grenades: physics (gravity, ground bounce, world collision),
   * fuse countdown, and detonation.
   */
  private updateGrenades(dt: number, t: number) {
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i]

      // Physics
      g.velocity.y -= 18 * dt // gravity
      g.position.add(g.velocity.clone().multiplyScalar(dt))

      // Ground bounce
      if (g.position.y < 0.13) {
        g.position.y = 0.13
        g.velocity.y *= -0.4 // bounce damping
        g.velocity.x *= 0.6
        g.velocity.z *= 0.6
      }

      // World bounds
      const halfWorld = 108
      g.position.x = Math.max(-halfWorld, Math.min(halfWorld, g.position.x))
      g.position.z = Math.max(-halfWorld, Math.min(halfWorld, g.position.z))

      // Apply to mesh
      g.mesh.position.copy(g.position)
      g.mesh.rotation.x += g.angularVelocity.x * dt
      g.mesh.rotation.y += g.angularVelocity.y * dt
      g.mesh.rotation.z += g.angularVelocity.z * dt

      // Fuse countdown
      g.fuseTime -= dt
      if (g.fuseTime <= 0 && !g.exploded) {
        g.exploded = true
        this.detonateGrenade(g, t)
        // Remove grenade mesh
        this.scene.remove(g.mesh)
        g.mesh.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.geometry?.dispose()
            const m = child.material
            if (Array.isArray(m)) m.forEach((mm) => mm.dispose())
            else m?.dispose()
          }
        })
        this.grenades.splice(i, 1)
      }
    }
  }

  /**
   * Detonate a grenade: create explosion effect, deal area damage to enemies + player,
   * play explosion sound, and add a screen shake.
   */
  private detonateGrenade(g: GrenadeState, t: number) {
    const pos = g.position.clone()
    const blastRadius = 8
    const damage = 120

    // Create explosion visual effect
    this.createExplosion(pos, t)

    // Play explosion sound
    this.playSound('explosion')

    // Screen shake (add to recoil offset)
    this.playerRecoilOffset += 0.08

    // Damage enemies within blast radius
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue
      const dist = enemy.mesh.position.distanceTo(pos)
      if (dist <= blastRadius) {
        // Falloff: full damage at center, 0 at edge
        const dmg = damage * (1 - dist / blastRadius)
        enemy.health -= dmg
        enemy.hitFlashUntil = t + 0.2
        if (enemy.health <= 0) {
          // Kill credit for grenade
          this.killEnemy(enemy, t, true)
        } else {
          updateEnemyHealthBar(enemy)
          if (enemy.state === 'patrol') enemy.state = 'chase'
        }
      }
    }

    // Damage player if within blast radius
    const playerDist = this.playerPosition.distanceTo(pos)
    if (playerDist <= blastRadius) {
      const dmg = damage * 0.5 * (1 - playerDist / blastRadius)
      const fromDir = pos.clone().sub(this.playerPosition).setY(0).normalize()
      this.damagePlayer(dmg, fromDir)
    }
  }

  /**
   * Create a detailed explosion effect: bright flash light, expanding shockwave ring,
   * fireball sphere, smoke particles, and flying debris.
   */
  private createExplosion(pos: THREE.Vector3, t: number) {
    const group = new THREE.Group()
    group.position.copy(pos)
    this.scene.add(group)

    // 1. Bright point light (flash)
    const light = new THREE.PointLight(0xffaa33, 15, 25, 1.5)
    light.position.set(0, 1, 0)
    light.castShadow = false
    group.add(light)

    // 2. Shockwave ring (flat disc that expands and fades)
    const shockGeo = new THREE.RingGeometry(0.1, 0.3, 32)
    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xffeebb,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      fog: false,
    })
    const shockwave = new THREE.Mesh(shockGeo, shockMat)
    shockwave.rotation.x = -Math.PI / 2
    shockwave.position.y = 0.1
    group.add(shockwave)

    // 3. Fireball (expanding emissive sphere)
    const fireballGeo = new THREE.SphereGeometry(0.5, 16, 12)
    const fireballMat = new THREE.MeshBasicMaterial({
      color: 0xff6622,
      transparent: true,
      opacity: 1,
      fog: false,
    })
    const fireball = new THREE.Mesh(fireballGeo, fireballMat)
    fireball.position.y = 1
    group.add(fireball)

    // 4. Smoke particles (dark, expanding upward)
    const smokeParts: { mesh: THREE.Mesh; vel: THREE.Vector3 }[] = []
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0x333333,
      transparent: true,
      opacity: 0.7,
      fog: false,
    })
    for (let i = 0; i < 14; i++) {
      const size = 0.3 + Math.random() * 0.4
      const sMesh = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), smokeMat.clone())
      const angle = Math.random() * Math.PI * 2
      const speed = 2 + Math.random() * 3
      sMesh.position.set(
        Math.cos(angle) * 0.3,
        0.5 + Math.random() * 0.5,
        Math.sin(angle) * 0.3
      )
      const vel = new THREE.Vector3(
        Math.cos(angle) * speed * 0.3,
        3 + Math.random() * 4,
        Math.sin(angle) * speed * 0.3
      )
      group.add(sMesh)
      smokeParts.push({ mesh: sMesh, vel })
    }

    // 5. Debris (small dark cubes flying outward)
    const debrisParts: { mesh: THREE.Mesh; vel: THREE.Vector3; angVel: THREE.Vector3 }[] = []
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x222222,
      roughness: 0.9,
    })
    for (let i = 0; i < 18; i++) {
      const size = 0.05 + Math.random() * 0.1
      const dMesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), debrisMat)
      const angle = Math.random() * Math.PI * 2
      const upward = 4 + Math.random() * 6
      const speed = 5 + Math.random() * 8
      dMesh.position.set(0, 0.5, 0)
      const vel = new THREE.Vector3(
        Math.cos(angle) * speed,
        upward,
        Math.sin(angle) * speed
      )
      const angVel = new THREE.Vector3(
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20
      )
      dMesh.castShadow = true
      group.add(dMesh)
      debrisParts.push({ mesh: dMesh, vel, angVel })
    }

    this.explosions.push({
      group,
      bornAt: t,
      duration: 1.8,
      light,
      shockwave,
      fireball,
      smokeParts,
      debrisParts,
    })
  }

  /**
   * Update all active explosion effects: animate shockwave, fireball, smoke, debris.
   */
  private updateExplosions(dt: number, t: number) {
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i]
      const age = t - ex.bornAt
      const progress = age / ex.duration

      if (progress >= 1) {
        // Cleanup
        this.scene.remove(ex.group)
        ex.group.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.geometry?.dispose()
            const m = child.material
            if (Array.isArray(m)) m.forEach((mm) => mm.dispose())
            else m?.dispose()
          }
        })
        this.explosions.splice(i, 1)
        continue
      }

      // Light: bright flash that fades quickly
      ex.light.intensity = 15 * Math.max(0, 1 - progress * 3)

      // Shockwave: expands and fades
      const swScale = 1 + progress * 25
      ex.shockwave.scale.set(swScale, swScale, swScale)
      ;(ex.shockwave.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - progress)

      // Fireball: expands and fades (early)
      const fbScale = 1 + progress * 4
      ex.fireball.scale.set(fbScale, fbScale, fbScale)
      ;(ex.fireball.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - progress * 2.5)
      // Color shift: yellow → orange → dark red
      const hue = 0.08 - progress * 0.08 // 0.08 = orange-yellow, 0 = red
      ;(ex.fireball.material as THREE.MeshBasicMaterial).color.setHSL(hue, 1, 0.5)

      // Smoke: rises, expands, fades
      for (const s of ex.smokeParts) {
        s.mesh.position.x += s.vel.x * dt
        s.mesh.position.y += s.vel.y * dt
        s.mesh.position.z += s.vel.z * dt
        s.vel.y -= 1.5 * dt // smoke decelerates upward
        s.vel.multiplyScalar(0.96)
        s.mesh.scale.setScalar(1 + progress * 2)
        const mat = s.mesh.material as THREE.MeshBasicMaterial
        mat.opacity = 0.7 * (1 - progress * 0.8)
      }

      // Debris: ballistic motion, tumbles
      for (const d of ex.debrisParts) {
        d.mesh.position.x += d.vel.x * dt
        d.mesh.position.y += d.vel.y * dt
        d.mesh.position.z += d.vel.z * dt
        d.vel.y -= 18 * dt // gravity
        d.mesh.rotation.x += d.angVel.x * dt
        d.mesh.rotation.y += d.angVel.y * dt
        d.mesh.rotation.z += d.angVel.z * dt
        // Ground bounce
        if (d.mesh.position.y < 0.05) {
          d.mesh.position.y = 0.05
          d.vel.y *= -0.3
          d.vel.x *= 0.5
          d.vel.z *= 0.5
          d.angVel.multiplyScalar(0.5)
        }
      }
    }
  }

  private shoot(t: number) {
    const wid = this.inventory[this.currentWeaponIndex]
    const def = WEAPONS[wid]
    const ws = this.weapons.get(wid)!

    // Muzzle flash
    this.muzzleFlashUntil = t + 0.05
    this.muzzleFlash.position.set(0.2, -0.15, -1.1 - (wid === 'sniper' ? 0.5 : 0))

    // Recoil
    const recoil = def.recoil * (this.input.ads ? 0.4 : 1)
    this.playerRecoilOffset += recoil
    this.targetPitch += recoil * 0.5

    this.playSound('shoot', wid)

    // Tracer origin (camera)
    const origin = new THREE.Vector3()
    this.camera.getWorldPosition(origin)
    const dir = new THREE.Vector3()
    this.camera.getWorldDirection(dir)

    // Apply spread
    // Spread: ADS gives a big accuracy bonus (especially for sniper, which is already 0.002).
    // Moving while not ADS-ing doubles the spread.
    const spread = def.spread * (this.input.ads ? 0.15 : 1) * (this.playerSpeed > 4 ? 2 : 1)
    dir.x += (Math.random() - 0.5) * spread
    dir.y += (Math.random() - 0.5) * spread
    dir.z += (Math.random() - 0.5) * spread
    dir.normalize()

    const pellets = def.pellets ?? 1
    for (let p = 0; p < pellets; p++) {
      const pDir = dir.clone()
      if (pellets > 1) {
        pDir.x += (Math.random() - 0.5) * spread * 2
        pDir.y += (Math.random() - 0.5) * spread * 2
        pDir.z += (Math.random() - 0.5) * spread * 2
        pDir.normalize()
      }
      this.fireRay(origin, pDir, def, t)
    }
  }

  private fireRay(origin: THREE.Vector3, dir: THREE.Vector3, def: typeof WEAPONS[WeaponId], t: number) {
    // Check enemies first
    this.raycaster.set(origin, dir)
    this.raycaster.far = def.range
    // Raycaster.camera is required for sprite raycasting (set in constructor);
    // we still exclude sprites from enemy raycast targets so bullets don't
    // collide with floating health bars / name labels.

    // Collect only Mesh children of each enemy (skip sprites)
    const enemyTargets: THREE.Object3D[] = []
    for (const e of this.enemies) {
      if (!e.alive) continue
      e.mesh.traverse((child) => {
        if (child.isMesh) enemyTargets.push(child)
      })
    }

    const worldHits = this.raycaster.intersectObjects(this.world.group.children, true)
    const enemyHits = this.raycaster.intersectObjects(enemyTargets, false)

    const worldDist = worldHits.length > 0 ? worldHits[0].distance : Infinity
    const enemyHit = enemyHits.length > 0 ? enemyHits[0] : null

    let endPoint: THREE.Vector3

    if (enemyHit && enemyHit.distance < worldDist) {
      endPoint = enemyHit.point.clone()
      // Find which enemy by walking up the parent chain until we match an enemy's mesh group
      let obj: THREE.Object3D | null = enemyHit.object
      while (obj && !this.enemies.some((e) => e.mesh === obj)) {
        obj = obj.parent
      }
      const enemy = obj ? this.enemies.find((e) => e.mesh === obj) : null
      if (enemy && enemy.alive) {
        const isHead = enemyHit.object === enemy.headMesh || enemyHit.object.userData.part === 'head'
        const dmg = isHead ? def.damage * 2.2 : def.damage
        enemy.health -= dmg
        enemy.hitFlashUntil = t + 0.1
        this.callbacks.onHitMarker(isHead)
        this.spawnFloatingDamage(`-${Math.round(dmg)}`, enemyHit.point.clone(), isHead ? '#ff3333' : '#ffaa33')

        if (enemy.health <= 0) {
          this.killEnemy(enemy, t, false, isHead)
        } else {
          // Alert enemy
          if (enemy.state === 'patrol') {
            enemy.state = 'chase'
          }
          updateEnemyHealthBar(enemy)
        }
      }
    } else if (worldHits.length > 0) {
      endPoint = worldHits[0].point.clone()
      // Impact spark
      this.spawnImpact(endPoint, worldHits[0].face?.normal ?? new THREE.Vector3(0, 1, 0))
    } else {
      endPoint = origin.clone().add(dir.clone().multiplyScalar(def.range))
    }

    // Tracer
    this.spawnTracer(origin.clone().add(dir.clone().multiplyScalar(0.5)), endPoint, t)
  }

  private killEnemy(enemy: EnemyStateType, t: number, fromGrenade = false, isHeadshotKill = false) {
    enemy.alive = false
    enemy.state = 'dead'
    enemy.health = 0
    // Fall over animation: rotate body
    enemy.mesh.rotation.x = Math.PI / 2
    enemy.mesh.position.y = 0.5
    // Hide after delay
    setTimeout(() => {
      this.scene.remove(enemy.mesh)
    }, 4000)

    this.playerKills += 1

    // Determine weapon used for kill feed + kill banner
    const weaponId = fromGrenade ? ('knife' as WeaponId) : this.inventory[this.currentWeaponIndex]
    const weaponName = fromGrenade ? 'Frag Grenade' : WEAPONS[weaponId].name

    const entry: KillFeedEntry = {
      id: Date.now() + Math.random(),
      killer: 'You',
      victim: enemy.name,
      weapon: weaponName,
      timestamp: t,
      isPlayer: true,
    }
    this.callbacks.onKillFeed(entry)

    // Trigger Valorant-style kill banner + sound
    this.callbacks.onKill(weaponId, enemy.name, isHeadshotKill)
    this.playSound('kill')

    // Victory check
    const aliveCount = this.enemies.filter((e) => e.alive).length
    if (aliveCount === 0) {
      this.victory = true
      document.exitPointerLock()
      this.callbacks.onVictory({
        kills: this.playerKills,
        damage: 0,
        survivalTime: performance.now() / 1000 - this.startTime,
        rank: 1,
        alive: true,
      })
    }
  }

  // === ENEMIES ===
  private updateEnemies(dt: number, t: number) {
    const playerPos = this.playerPosition
    for (const e of this.enemies) {
      if (!e.alive) continue

      // Hit flash
      if (t < e.hitFlashUntil) {
        ;(e.headMesh.material as THREE.MeshStandardMaterial).emissive.setHex(0xff0000)
        ;(e.headMesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.8
        ;(e.bodyMesh.material as THREE.MeshStandardMaterial).emissive.setHex(0xff0000)
        ;(e.bodyMesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.8
      } else {
        ;(e.headMesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x000000)
        ;(e.bodyMesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x000000)
      }

      // Distance to player
      const dx = playerPos.x - e.mesh.position.x
      const dz = playerPos.z - e.mesh.position.z
      const dy = playerPos.y - e.mesh.position.y - 1.7
      const distToPlayer = Math.sqrt(dx * dx + dz * dz + dy * dy)
      const distXZ = Math.sqrt(dx * dx + dz * dz)

      // State machine
      if (e.state === 'patrol') {
        // Random walk
        if (t - e.lastShot > 4 + Math.random() * 4) {
          e.target.set(
            e.mesh.position.x + (Math.random() - 0.5) * 20,
            0,
            e.mesh.position.z + (Math.random() - 0.5) * 20
          )
          e.lastShot = t
        }
        // Move toward target
        const tx = e.target.x - e.mesh.position.x
        const tz = e.target.z - e.mesh.position.z
        const td = Math.sqrt(tx * tx + tz * tz)
        if (td > 1) {
          e.mesh.position.x += (tx / td) * 1.5 * dt
          e.mesh.position.z += (tz / td) * 1.5 * dt
          e.mesh.rotation.y = Math.atan2(tx, tz)
        }
        // Detect player if close (range scaled by difficulty)
        if (distXZ < this.difficulty.enemyDetectionRange && Math.abs(dy) < 4) {
          // Line of sight check
          if (this.hasLineOfSight(e.mesh.position.clone().setY(1.7), playerPos)) {
            e.state = 'chase'
          }
        }
      } else if (e.state === 'chase') {
        // Move toward player
        if (distXZ > 18) {
          // Approach
          const speed = 3.5
          e.mesh.position.x += (dx / distXZ) * speed * dt
          e.mesh.position.z += (dz / distXZ) * speed * dt
          e.mesh.rotation.y = Math.atan2(dx, dz)
        } else if (distXZ < 10) {
          // Strafe / back off
          const speed = 2.5
          const perpX = -dz / distXZ
          const perpZ = dx / distXZ
          const sign = (e.id % 2 === 0 ? 1 : -1) * (Math.sin(t * 0.5 + e.id) > 0 ? 1 : -1)
          e.mesh.position.x += perpX * sign * speed * dt
          e.mesh.position.z += perpZ * sign * speed * dt
          e.mesh.rotation.y = Math.atan2(dx, dz)
        } else {
          // Hold & face player
          e.mesh.rotation.y = Math.atan2(dx, dz)
        }

        // Shoot if has LOS and within range (fire rate scaled by difficulty)
        if (distXZ < 50 && Math.abs(dy) < 6) {
          if (this.hasLineOfSight(e.mesh.position.clone().setY(1.7), playerPos)) {
            const fireInterval = (0.8 + Math.random() * 0.6) * this.difficulty.enemyFireRate
            if (t - e.lastShot > fireInterval) {
              this.enemyShoot(e, playerPos, t)
              e.lastShot = t
            }
          }
        }

        // Lose interest if too far
        if (distXZ > 80) {
          e.state = 'patrol'
          e.lastShot = t
        }
      }

      // Keep enemy inside zone (they take zone damage too)
      const ex = e.mesh.position.x - this.zoneCenter.x
      const ez = e.mesh.position.z - this.zoneCenter.z
      const distFromCenter = Math.sqrt(ex * ex + ez * ez)
      if (distFromCenter > this.zoneRadius) {
        // Move toward zone center
        const pull = 4
        e.mesh.position.x -= (ex / distFromCenter) * pull * dt
        e.mesh.position.z -= (ez / distFromCenter) * pull * dt
        e.health -= this.zoneDamagePerSecond * dt * 0.5
        if (e.health <= 0) {
          e.alive = false
          e.state = 'dead'
          e.mesh.rotation.x = Math.PI / 2
          e.mesh.position.y = 0.5
          setTimeout(() => {
            this.scene.remove(e.mesh)
          }, 4000)
          // No kill credit
        }
      }

      // Clamp to world
      e.mesh.position.x = Math.max(-108, Math.min(108, e.mesh.position.x))
      e.mesh.position.z = Math.max(-108, Math.min(108, e.mesh.position.z))
    }
  }

  private hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const dir = to.clone().sub(from)
    const dist = dir.length()
    dir.normalize()
    this.raycaster.set(from, dir)
    this.raycaster.far = dist
    const hits = this.raycaster.intersectObjects(this.world.group.children, true)
    return hits.length === 0 || hits[0].distance >= dist - 0.5
  }

  private enemyShoot(enemy: EnemyStateType, playerPos: THREE.Vector3, t: number) {
    this.playSound('enemyShoot')

    // Origin: enemy chest height
    const origin = enemy.mesh.position.clone().setY(1.5)
    const dir = playerPos.clone().sub(origin).normalize()
    // Add some inaccuracy (higher difficulty = tighter shots)
    const inaccuracy = 0.04 / Math.max(0.5, this.difficulty.enemyAccuracy)
    dir.x += (Math.random() - 0.5) * inaccuracy
    dir.y += (Math.random() - 0.5) * inaccuracy * 0.5
    dir.z += (Math.random() - 0.5) * inaccuracy
    dir.normalize()

    // Tracer
    const endPoint = origin.clone().add(dir.multiplyScalar(80))
    this.spawnTracer(origin, endPoint, t)

    // Hit chance based on distance (scaled by difficulty accuracy multiplier)
    const dist = origin.distanceTo(playerPos)
    const baseHitChance = Math.max(0.1, Math.min(0.7, 1 - dist / 80)) * 0.5
    const hitChance = Math.min(0.95, baseHitChance * this.difficulty.enemyAccuracy)
    if (Math.random() < hitChance) {
      // Damage (scaled by difficulty)
      const dmg = (8 + Math.random() * 10) * this.difficulty.enemyDamage
      const fromDir = enemy.mesh.position.clone().sub(playerPos).setY(0).normalize()
      this.damagePlayer(dmg, fromDir)
    }
  }

  // === LOOT ===
  private updateLoot(t: number) {
    for (let i = this.loot.length - 1; i >= 0; i--) {
      const l = this.loot[i]
      updateLootAnimation(l, t)
      // Pickup
      const dx = l.position.x - this.playerPosition.x
      const dz = l.position.z - this.playerPosition.z
      const distSq = dx * dx + dz * dz
      if (distSq < 2.25) {
        this.pickupLoot(l)
        this.scene.remove(l.mesh)
        this.loot.splice(i, 1)
      }
    }
  }

  private pickupLoot(loot: LootItem) {
    const label = getLootLabel(loot)
    this.callbacks.onPickup(label)
    this.playSound('pickup')

    switch (loot.type) {
      case 'weapon': {
        const wId = loot.weaponId!
        if (!this.inventory.includes(wId)) {
          this.inventory.push(wId)
          // Sort inventory by slot
          const order: WeaponId[] = ['knife', 'pistol', 'smg', 'ar', 'shotgun', 'sniper']
          this.inventory.sort((a, b) => order.indexOf(a) - order.indexOf(b))
          this.initWeaponState(wId, WEAPONS[wId].magSize, WEAPONS[wId].magSize * 2)
          // Switch to new weapon
          this.currentWeaponIndex = this.inventory.indexOf(wId)
          this.buildViewmodel()
          this.callbacks.onWeaponSwitch(wId)
        } else {
          // Add ammo
          const ws = this.weapons.get(wId)!
          ws.reserve += WEAPONS[wId].magSize * 2
        }
        break
      }
      case 'ammo': {
        // Add ammo to all weapons
        for (const [id, ws] of this.weapons) {
          ws.reserve += Math.floor(loot.amount / 2)
        }
        break
      }
      case 'medkit': {
        this.playerHealth = Math.min(100, this.playerHealth + 100)
        break
      }
      case 'armor': {
        this.playerArmor = Math.min(100, this.playerArmor + 50)
        break
      }
      case 'bandage': {
        this.playerHealth = Math.min(100, this.playerHealth + 25)
        break
      }
    }
  }

  // === ZONE ===
  private updateZone(dt: number, t: number) {
    if (this.zoneShrinking) {
      this.zoneRadius -= this.zoneShrinkRate * dt
      if (this.zoneRadius <= this.zoneTargetRadius) {
        this.zoneRadius = this.zoneTargetRadius
        this.zoneShrinking = false
        this.zonePhase += 1
        // Schedule next shrink
        this.zoneNextShrinkAt = t + this.getZoneWaitTime()
        // Increase damage per phase
        this.zoneDamagePerSecond = 1 + this.zonePhase * 1.5
      }
    } else {
      if (t >= this.zoneNextShrinkAt && this.zonePhase < 7) {
        // Start shrinking
        this.zoneTargetRadius = Math.max(8, this.zoneRadius * 0.6)
        const shrinkTime = 20
        this.zoneShrinkRate = (this.zoneRadius - this.zoneTargetRadius) / shrinkTime
        this.zoneShrinking = true
        // Move center slightly
        const offset = (this.zoneRadius - this.zoneTargetRadius) * 0.3
        this.zoneCenter.x += (Math.random() - 0.5) * offset
        this.zoneCenter.z += (Math.random() - 0.5) * offset
      }
    }

    // Update zone mesh
    this.zoneMesh.position.set(this.zoneCenter.x, 30, this.zoneCenter.z)
    this.zoneMesh.scale.set(this.zoneRadius, 1, this.zoneRadius)
    ;(this.zoneMesh.material as THREE.MeshBasicMaterial).opacity = this.zoneShrinking ? 0.28 : 0.15

    const nextShrinkIn = this.zoneShrinking ? 0 : Math.max(0, this.zoneNextShrinkAt - t)
    this.callbacks.onZoneUpdate(this.zoneRadius, nextShrinkIn, this.zonePhase)
  }

  private getZoneWaitTime(): number {
    return Math.max(20, 50 - this.zonePhase * 5)
  }

  // === TRACERS ===
  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3, t: number) {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to])
    const mat = new THREE.LineBasicMaterial({
      color: 0xffee88,
      transparent: true,
      opacity: 0.9,
    })
    const line = new THREE.Line(geo, mat)
    this.scene.add(line)
    this.tracers.push({ mesh: line, bornAt: t, life: 0.08 })
  }

  private updateTracers(dt: number, t: number) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i]
      const age = t - tr.bornAt
      if (age > tr.life) {
        this.scene.remove(tr.mesh)
        tr.mesh.geometry.dispose()
        ;(tr.mesh.material as THREE.Material).dispose()
        this.tracers.splice(i, 1)
      } else {
        ;(tr.mesh.material as THREE.LineBasicMaterial).opacity = 0.9 * (1 - age / tr.life)
      }
    }
  }

  // === IMPACTS ===
  private spawnImpact(pos: THREE.Vector3, normal: THREE.Vector3) {
    const geo = new THREE.SphereGeometry(0.08, 6, 6)
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffaa33,
      transparent: true,
      opacity: 1,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.copy(pos).add(normal.clone().multiplyScalar(0.02))
    this.scene.add(mesh)
    const t = performance.now() / 1000
    this.impacts.push({ mesh, bornAt: t, life: 0.3 })
  }

  private updateImpacts(dt: number, t: number) {
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const im = this.impacts[i]
      const age = t - im.bornAt
      if (age > im.life) {
        this.scene.remove(im.mesh)
        im.mesh.geometry.dispose()
        ;(im.mesh.material as THREE.Material).dispose()
        this.impacts.splice(i, 1)
      } else {
        ;(im.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - age / im.life
        im.mesh.scale.setScalar(1 + age * 4)
      }
    }
  }

  // === FLOATING DAMAGE ===
  private spawnFloatingDamage(text: string, pos: THREE.Vector3, color: string) {
    this.floatingDamage.push({
      id: this.floatingDamageId++,
      text,
      pos,
      bornAt: performance.now() / 1000,
      color,
    })
  }

  private updateFloatingDamage(dt: number, t: number) {
    // Render via HTML overlay (handled in HUD); here we just clean up old ones.
    // Actually, we expose them via callback - skip for simplicity, handled via HUD pulse.
    for (let i = this.floatingDamage.length - 1; i >= 0; i--) {
      if (t - this.floatingDamage[i].bornAt > 1) {
        this.floatingDamage.splice(i, 1)
      }
    }
  }

  // === HUD ===
  private updateHud(t: number) {
    const ws = this.weapons.get(this.inventory[this.currentWeaponIndex])!
    const def = WEAPONS[this.inventory[this.currentWeaponIndex]]

    const dx = this.playerPosition.x - this.zoneCenter.x
    const dz = this.playerPosition.z - this.zoneCenter.z
    const inZone = Math.sqrt(dx * dx + dz * dz) <= this.zoneRadius

    const enemiesHud = this.enemies
      .filter((e) => e.alive)
      .map((e) => ({
        x: e.mesh.position.x,
        z: e.mesh.position.z,
        alive: e.alive,
        angle: 0,
      }))

    this.callbacks.onHudUpdate({
      health: Math.round(this.playerHealth),
      armor: Math.round(this.playerArmor),
      kills: this.playerKills,
      alive: this.enemies.filter((e) => e.alive).length + (this.playerAlive ? 1 : 0),
      currentWeapon: this.inventory[this.currentWeaponIndex],
      ammo: ws.ammo,
      reserve: ws.reserve,
      reloading: ws.reloading,
      inZone,
      playerPosition: { x: this.playerPosition.x, z: this.playerPosition.z },
      enemies: enemiesHud,
      zoneCenter: { x: this.zoneCenter.x, z: this.zoneCenter.z },
      zoneRadius: this.zoneRadius,
      inventory: [...this.inventory],
      adsActive: this.input.ads && this.gamePhase === 'ground',
      adsProgress: this.adsProgress,
      isSniperScope:
        this.input.ads &&
        this.gamePhase === 'ground' &&
        this.inventory[this.currentWeaponIndex] === 'sniper' &&
        this.adsProgress > 0.6, // only show scope overlay when fully ADS'd
    })
  }

  // === AUDIO ===
  private noiseBuffer: AudioBuffer | null = null
  private masterGain: GainNode | null = null
  private lastSoundTime: Record<string, number> = {}

  private getAudioCtx(): AudioContext {
    if (!this.audioCtx) {
      this.audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)()
      // Pre-build a shared white-noise buffer (1 second)
      const bufSize = this.audioCtx.sampleRate
      this.noiseBuffer = this.audioCtx.createBuffer(1, bufSize, this.audioCtx.sampleRate)
      const data = this.noiseBuffer.getChannelData(0)
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1
      // Master gain (limiter)
      this.masterGain = this.audioCtx.createGain()
      this.masterGain.gain.value = 0.7
      this.masterGain.connect(this.audioCtx.destination)
    }
    return this.audioCtx
  }

  private playSound(type: string, weaponId?: WeaponId) {
    try {
      // Throttle: don't play same sound type more than once per 30ms
      const now = performance.now() / 1000
      const key = type + (weaponId ?? '')
      if (this.lastSoundTime[key] && now - this.lastSoundTime[key] < 0.03) return
      this.lastSoundTime[key] = now

      const ctx = this.getAudioCtx()
      if (!this.masterGain) return
      const tNow = ctx.currentTime

      if (type === 'shoot') {
        const w = weaponId ? WEAPONS[weaponId] : null
        let freq = 220
        let dur = 0.1
        if (w) {
          if (w.id === 'sniper') { freq = 120; dur = 0.2 }
          else if (w.id === 'shotgun') { freq = 80; dur = 0.18 }
          else if (w.id === 'pistol') { freq = 280; dur = 0.08 }
          else { freq = 180; dur = 0.1 }
        }

        // Single oscillator + noise burst, simpler graph
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(freq * 2, tNow)
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq * 0.5), tNow + dur)
        filter.frequency.setValueAtTime(1800, tNow)
        gain.gain.setValueAtTime(0.18, tNow)
        gain.gain.exponentialRampToValueAtTime(0.001, tNow + dur)
        osc.connect(filter)
        filter.connect(gain)
        gain.connect(this.masterGain)
        osc.start(tNow)
        osc.stop(tNow + dur)

        // Use pre-built noise buffer (offset random for variety)
        if (this.noiseBuffer) {
          const noise = ctx.createBufferSource()
          noise.buffer = this.noiseBuffer
          noise.loop = false
          noise.playbackRate.value = 0.8 + Math.random() * 0.4
          const nGain = ctx.createGain()
          nGain.gain.setValueAtTime(0.1, tNow)
          nGain.gain.exponentialRampToValueAtTime(0.001, tNow + dur)
          const nFilter = ctx.createBiquadFilter()
          nFilter.type = 'bandpass'
          nFilter.frequency.value = 1400
          nFilter.Q.value = 0.7
          noise.connect(nFilter)
          nFilter.connect(nGain)
          nGain.connect(this.masterGain)
          noise.start(tNow, Math.random() * 0.5)
          noise.stop(tNow + dur)
        }
      } else if (type === 'enemyShoot') {
        // Throttle enemy shots more aggressively
        if (this.lastSoundTime['enemyShoot'] && now - this.lastSoundTime['enemyShoot'] < 0.08) return
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(150, tNow)
        osc.frequency.exponentialRampToValueAtTime(60, tNow + 0.08)
        gain.gain.setValueAtTime(0.05, tNow)
        gain.gain.exponentialRampToValueAtTime(0.001, tNow + 0.1)
        osc.connect(gain)
        gain.connect(this.masterGain)
        osc.start(tNow)
        osc.stop(tNow + 0.1)
      } else if (type === 'reload') {
        for (let i = 0; i < 3; i++) {
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.type = 'square'
          osc.frequency.value = 80 + i * 40
          gain.gain.setValueAtTime(0.05, tNow + i * 0.15)
          gain.gain.exponentialRampToValueAtTime(0.001, tNow + i * 0.15 + 0.05)
          osc.connect(gain)
          gain.connect(this.masterGain)
          osc.start(tNow + i * 0.15)
          osc.stop(tNow + i * 0.15 + 0.05)
        }
      } else if (type === 'pickup') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(600, tNow)
        osc.frequency.exponentialRampToValueAtTime(1200, tNow + 0.15)
        gain.gain.setValueAtTime(0.1, tNow)
        gain.gain.exponentialRampToValueAtTime(0.001, tNow + 0.2)
        osc.connect(gain)
        gain.connect(this.masterGain)
        osc.start(tNow)
        osc.stop(tNow + 0.2)
      } else if (type === 'switch') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'square'
        osc.frequency.value = 200
        gain.gain.setValueAtTime(0.04, tNow)
        gain.gain.exponentialRampToValueAtTime(0.001, tNow + 0.05)
        osc.connect(gain)
        gain.connect(this.masterGain)
        osc.start(tNow)
        osc.stop(tNow + 0.05)
      } else if (type === 'empty') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'square'
        osc.frequency.value = 100
        gain.gain.setValueAtTime(0.03, tNow)
        gain.gain.exponentialRampToValueAtTime(0.001, tNow + 0.04)
        osc.connect(gain)
        gain.connect(this.masterGain)
        osc.start(tNow)
        osc.stop(tNow + 0.04)
      } else if (type === 'throw') {
        // Whoosh sound for grenade throw
        if (this.noiseBuffer) {
          const noise = ctx.createBufferSource()
          noise.buffer = this.noiseBuffer
          const nGain = ctx.createGain()
          nGain.gain.setValueAtTime(0.0, tNow)
          nGain.gain.linearRampToValueAtTime(0.15, tNow + 0.05)
          nGain.gain.linearRampToValueAtTime(0, tNow + 0.3)
          const nFilter = ctx.createBiquadFilter()
          nFilter.type = 'bandpass'
          nFilter.frequency.setValueAtTime(2000, tNow)
          nFilter.frequency.exponentialRampToValueAtTime(400, tNow + 0.3)
          nFilter.Q.value = 1.5
          noise.connect(nFilter)
          nFilter.connect(nGain)
          nGain.connect(this.masterGain)
          noise.start(tNow, Math.random() * 0.5)
          noise.stop(tNow + 0.3)
        }
      } else if (type === 'explosion') {
        // Layered boom: low-freq rumble + noise burst + mid crack
        // 1. Low rumble (sine sweep down)
        const rumble = ctx.createOscillator()
        const rumbleGain = ctx.createGain()
        rumble.type = 'sine'
        rumble.frequency.setValueAtTime(120, tNow)
        rumble.frequency.exponentialRampToValueAtTime(30, tNow + 0.6)
        rumbleGain.gain.setValueAtTime(0.5, tNow)
        rumbleGain.gain.exponentialRampToValueAtTime(0.001, tNow + 0.8)
        rumble.connect(rumbleGain)
        rumbleGain.connect(this.masterGain)
        rumble.start(tNow)
        rumble.stop(tNow + 0.8)

        // 2. Noise burst (the crack)
        if (this.noiseBuffer) {
          const noise = ctx.createBufferSource()
          noise.buffer = this.noiseBuffer
          const nGain = ctx.createGain()
          nGain.gain.setValueAtTime(0.4, tNow)
          nGain.gain.exponentialRampToValueAtTime(0.001, tNow + 0.5)
          const nFilter = ctx.createBiquadFilter()
          nFilter.type = 'lowpass'
          nFilter.frequency.setValueAtTime(3000, tNow)
          nFilter.frequency.exponentialRampToValueAtTime(200, tNow + 0.5)
          noise.connect(nFilter)
          nFilter.connect(nGain)
          nGain.connect(this.masterGain)
          noise.start(tNow, Math.random() * 0.3)
          noise.stop(tNow + 0.5)
        }

        // 3. Mid crack (sharp click)
        const crack = ctx.createOscillator()
        const crackGain = ctx.createGain()
        crack.type = 'square'
        crack.frequency.setValueAtTime(400, tNow)
        crack.frequency.exponentialRampToValueAtTime(80, tNow + 0.08)
        crackGain.gain.setValueAtTime(0.15, tNow)
        crackGain.gain.exponentialRampToValueAtTime(0.001, tNow + 0.1)
        crack.connect(crackGain)
        crackGain.connect(this.masterGain)
        crack.start(tNow)
        crack.stop(tNow + 0.1)
      } else if (type === 'kill') {
        // Valorant-style kill confirm: two-tone rising chime
        const notes = [
          { freq: 880, time: 0, dur: 0.08 },    // A5
          { freq: 1320, time: 0.06, dur: 0.18 }, // E6
        ]
        for (const note of notes) {
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.type = 'sine'
          osc.frequency.value = note.freq
          gain.gain.setValueAtTime(0, tNow + note.time)
          gain.gain.linearRampToValueAtTime(0.18, tNow + note.time + 0.01)
          gain.gain.exponentialRampToValueAtTime(0.001, tNow + note.time + note.dur)
          osc.connect(gain)
          gain.connect(this.masterGain)
          osc.start(tNow + note.time)
          osc.stop(tNow + note.time + note.dur)
        }
        // Add a soft high shimmer
        const shimmer = ctx.createOscillator()
        const shimmerGain = ctx.createGain()
        shimmer.type = 'triangle'
        shimmer.frequency.setValueAtTime(2640, tNow + 0.05)
        shimmerGain.gain.setValueAtTime(0, tNow + 0.05)
        shimmerGain.gain.linearRampToValueAtTime(0.06, tNow + 0.08)
        shimmerGain.gain.exponentialRampToValueAtTime(0.001, tNow + 0.25)
        shimmer.connect(shimmerGain)
        shimmerGain.connect(this.masterGain)
        shimmer.start(tNow + 0.05)
        shimmer.stop(tNow + 0.25)
      } else if (type === 'parachute') {
        // Wind whoosh
        if (this.noiseBuffer) {
          const noise = ctx.createBufferSource()
          noise.buffer = this.noiseBuffer
          noise.loop = true
          const nGain = ctx.createGain()
          nGain.gain.setValueAtTime(0.0, tNow)
          nGain.gain.linearRampToValueAtTime(0.15, tNow + 0.5)
          nGain.gain.linearRampToValueAtTime(0.08, tNow + 3)
          nGain.gain.linearRampToValueAtTime(0, tNow + 5)
          const nFilter = ctx.createBiquadFilter()
          nFilter.type = 'lowpass'
          nFilter.frequency.value = 800
          noise.connect(nFilter)
          nFilter.connect(nGain)
          nGain.connect(this.masterGain)
          noise.start(tNow)
          noise.stop(tNow + 5.2)
        }
      } else if (type === 'plane') {
        // Plane engine drone
        const osc = ctx.createOscillator()
        const osc2 = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sawtooth'
        osc.frequency.value = 70
        osc2.type = 'sawtooth'
        osc2.frequency.value = 95
        gain.gain.setValueAtTime(0.0, tNow)
        gain.gain.linearRampToValueAtTime(0.12, tNow + 1)
        gain.gain.linearRampToValueAtTime(0.12, tNow + 3)
        gain.gain.linearRampToValueAtTime(0, tNow + 5)
        osc.connect(gain)
        osc2.connect(gain)
        gain.connect(this.masterGain)
        osc.start(tNow)
        osc.stop(tNow + 5.1)
        osc2.start(tNow)
        osc2.stop(tNow + 5.1)
      }
    } catch (e) {
      // ignore audio errors
    }
  }
}
