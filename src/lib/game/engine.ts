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
  private inventory: WeaponId[] = ['pistol']
  private currentWeaponIndex = 0
  private weapons: Map<WeaponId, WeaponState> = new Map()
  private viewmodel: THREE.Group
  private viewmodelWeapon: THREE.Mesh | null = null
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
    switchWeapon: -1,
  }

  private pointerLocked = false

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

  constructor(canvas: HTMLCanvasElement, callbacks: GameCallbacks) {
    this.canvas = canvas
    this.callbacks = callbacks

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05

    // Scene
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x9bb8d3)
    this.scene.fog = new THREE.Fog(0x9bb8d3, 60, 220)

    // Camera
    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 500)
    this.camera.position.copy(this.playerPosition)

    // Lighting
    const ambient = new THREE.AmbientLight(0xb0c4de, 0.55)
    this.scene.add(ambient)

    const sun = new THREE.DirectionalLight(0xfff4d4, 1.4)
    sun.position.set(60, 90, 40)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 300
    sun.shadow.camera.left = -100
    sun.shadow.camera.right = 100
    sun.shadow.camera.top = 100
    sun.shadow.camera.bottom = -100
    sun.shadow.bias = -0.0005
    this.scene.add(sun)

    const hemi = new THREE.HemisphereLight(0x9bb8d3, 0x4a5a3a, 0.4)
    this.scene.add(hemi)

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

    // Initial weapon
    this.initWeaponState('pistol', 15, 60)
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

    // Spawn enemies
    this.spawnInitialEnemies()

    // Spawn loot
    this.spawnInitialLoot()

    // Clock
    this.clock = new THREE.Clock()
    this.startTime = performance.now() / 1000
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
    // Clear old weapon mesh
    if (this.viewmodelWeapon) {
      this.viewmodel.remove(this.viewmodelWeapon)
      this.viewmodelWeapon.geometry.dispose()
      ;(this.viewmodelWeapon.material as THREE.Material).dispose()
    }
    const id = this.inventory[this.currentWeaponIndex]
    const def = WEAPONS[id]
    const group = new THREE.Group()

    // Main body
    const bodyGeo = new THREE.BoxGeometry(0.12, 0.16, 0.6)
    const bodyMat = new THREE.MeshStandardMaterial({
      color: def.color,
      roughness: 0.4,
      metalness: 0.7,
    })
    const body = new THREE.Mesh(bodyGeo, bodyMat)
    group.add(body)

    // Barrel
    const barrelLen = id === 'sniper' ? 0.9 : id === 'ar' ? 0.6 : 0.35
    const barrelGeo = new THREE.CylinderGeometry(0.025, 0.025, barrelLen, 8)
    const barrelMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.3, metalness: 0.9 })
    const barrel = new THREE.Mesh(barrelGeo, barrelMat)
    barrel.rotation.x = Math.PI / 2
    barrel.position.set(0, 0.02, -0.3 - barrelLen / 2)
    group.add(barrel)

    // Grip
    const gripGeo = new THREE.BoxGeometry(0.08, 0.18, 0.1)
    const grip = new THREE.Mesh(gripGeo, bodyMat)
    grip.position.set(0, -0.16, 0.1)
    grip.rotation.x = 0.3
    group.add(grip)

    // Magazine
    const magGeo = new THREE.BoxGeometry(0.08, 0.2, 0.12)
    const mag = new THREE.Mesh(magGeo, bodyMat)
    mag.position.set(0, -0.18, -0.05)
    group.add(mag)

    // Scope for sniper
    if (id === 'sniper') {
      const scopeGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.25, 8)
      const scopeMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.2, metalness: 0.9 })
      const scope = new THREE.Mesh(scopeGeo, scopeMat)
      scope.rotation.x = Math.PI / 2
      scope.position.set(0, 0.12, -0.05)
      group.add(scope)
    }

    group.position.set(0.25, -0.22, -0.45)
    group.rotation.y = -0.05
    this.viewmodelWeapon = body // we add the whole group though
    this.viewmodel.add(group)
    this.viewmodelWeapon = group as unknown as THREE.Mesh
  }

  private spawnInitialEnemies() {
    const count = 25
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5
      const dist = 25 + Math.random() * 80
      const x = Math.cos(angle) * dist
      const z = Math.sin(angle) * dist
      // Avoid spawning right on top of player
      if (Math.sqrt(x * x + z * z) < 15) continue
      const enemy = createEnemy(new THREE.Vector3(x, 0, z))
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
    // Schedule first zone shrink 45s after start
    this.zoneNextShrinkAt = this.startTime + 45
    this.loop()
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
    switch (e.code) {
      case 'KeyW': this.input.forward = true; break
      case 'KeyS': this.input.backward = true; break
      case 'KeyA': this.input.left = true; break
      case 'KeyD': this.input.right = true; break
      case 'Space': this.input.jump = true; e.preventDefault(); break
      case 'ShiftLeft': this.input.sprint = true; break
      case 'ControlLeft': this.input.crouch = true; break
      case 'KeyR': this.input.reload = true; break
      case 'Digit1': this.input.switchWeapon = 0; break
      case 'Digit2': this.input.switchWeapon = 1; break
      case 'Digit3': this.input.switchWeapon = 2; break
      case 'Digit4': this.input.switchWeapon = 3; break
      case 'Digit5': this.input.switchWeapon = 4; break
    }
  }

  private onKeyUp = (e: KeyboardEvent) => {
    switch (e.code) {
      case 'KeyW': this.input.forward = false; break
      case 'KeyS': this.input.backward = false; break
      case 'KeyA': this.input.left = false; break
      case 'KeyD': this.input.right = false; break
      case 'Space': this.input.jump = false; break
      case 'ShiftLeft': this.input.sprint = false; break
      case 'ControlLeft': this.input.crouch = false; break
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
    const mult = this.input.ads ? 0.5 : 1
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

  // === MAIN LOOP ===
  private loop = () => {
    if (!this.running) return
    this.animationId = requestAnimationFrame(this.loop)
    const dt = Math.min(this.clock.getDelta(), 0.05)
    const t = performance.now() / 1000

    if (!this.gameOver && !this.victory && this.pointerLocked) {
      this.updatePlayer(dt, t)
      this.updateWeapons(dt, t)
      this.updateEnemies(dt, t)
      this.updateZone(dt, t)
      this.updateLoot(t)
      this.updateFloatingDamage(dt, t)
      this.updateTracers(dt, t)
      this.updateImpacts(dt, t)
      this.updateHud(t)
    }

    this.yaw += (this.targetYaw - this.yaw) * 0.6
    this.pitch += (this.targetPitch - this.pitch) * 0.6
    this.camera.rotation.order = 'YXZ'
    this.camera.rotation.y = this.yaw + this.playerRecoilOffset * 0.3
    this.camera.rotation.x = this.pitch + this.playerRecoilOffset

    // ADS lerp
    const def = WEAPONS[this.inventory[this.currentWeaponIndex]]
    const targetFov = this.input.ads ? def.fov : 75
    const targetAds = this.input.ads ? 1 : 0
    this.adsProgress += (targetAds - this.adsProgress) * Math.min(1, dt * 12)
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 10)
    this.camera.updateProjectionMatrix()

    // Viewmodel position based on ADS
    if (this.viewmodelWeapon) {
      const adsOffset = this.adsProgress
      this.viewmodelWeapon.position.x = 0.25 - adsOffset * 0.25
      this.viewmodelWeapon.position.y = -0.22 + adsOffset * 0.18
      this.viewmodelWeapon.position.z = -0.45 + adsOffset * 0.15
      // Slight bob while moving
      const bobAmount = this.playerOnGround && this.playerSpeed > 1 ? Math.sin(t * 12) * 0.012 * (1 - adsOffset) : 0
      this.viewmodelWeapon.position.y += bobAmount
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
      this.playerRecoilOffset -= dt * 1.5
      if (this.playerRecoilOffset < 0) this.playerRecoilOffset = 0
    }

    // Damage flash effect (red tint via fog)
    if (t < this.damageFlashUntil) {
      // already rendered via HUD overlay; just track time
    }

    this.renderer.render(this.scene, this.camera)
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
      this.damagePlayer(this.zoneDamagePerSecond * dt, new THREE.Vector3(0, 0, 0), true)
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
    // Weapon switch
    if (this.input.switchWeapon >= 0) {
      const idx = this.input.switchWeapon
      if (idx < this.inventory.length && idx !== this.currentWeaponIndex) {
        this.currentWeaponIndex = idx
        this.buildViewmodel()
        this.callbacks.onWeaponSwitch(this.inventory[idx])
        this.playSound('switch')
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
        this.callbacks.onReloadStateChange(false, 0)
      }
    }

    // Shooting
    if (this.input.shoot && !ws.reloading) {
      const interval = 1 / def.fireRate
      if (t - ws.lastShot >= interval) {
        if (ws.ammo > 0) {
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

  private shoot(t: number) {
    const wid = this.inventory[this.currentWeaponIndex]
    const def = WEAPONS[wid]
    const ws = this.weapons.get(wid)!

    // Muzzle flash
    this.muzzleFlashUntil = t + 0.05
    this.muzzleFlash.position.set(0.2, -0.15, -1.1 - (wid === 'sniper' ? 0.5 : 0))

    // Recoil
    const recoil = def.recoil * (this.input.ads ? 0.5 : 1)
    this.playerRecoilOffset += recoil
    this.targetPitch += recoil * 0.7

    this.playSound('shoot', wid)

    // Tracer origin (camera)
    const origin = new THREE.Vector3()
    this.camera.getWorldPosition(origin)
    const dir = new THREE.Vector3()
    this.camera.getWorldDirection(dir)

    // Apply spread
    const spread = def.spread * (this.input.ads ? 0.3 : 1) * (this.playerSpeed > 4 ? 2 : 1)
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

    // Collect enemy parts
    const enemyTargets: THREE.Object3D[] = []
    for (const e of this.enemies) {
      if (!e.alive) continue
      enemyTargets.push(e.mesh)
    }

    const worldHits = this.raycaster.intersectObjects(this.world.group.children, true)
    const enemyHits = this.raycaster.intersectObjects(enemyTargets, true)

    const worldDist = worldHits.length > 0 ? worldHits[0].distance : Infinity
    const enemyHit = enemyHits.length > 0 ? enemyHits[0] : null

    let endPoint: THREE.Vector3

    if (enemyHit && enemyHit.distance < worldDist) {
      endPoint = enemyHit.point.clone()
      // Find which enemy
      let obj: THREE.Object3D | null = enemyHit.object
      while (obj && !this.enemies.includes(obj as unknown as EnemyStateType)) {
        // Look up parent enemy mesh group
        const parent = obj.parent
        if (!parent) break
        obj = parent
      }
      const enemy = this.enemies.find((e) => e.mesh === obj)
      if (enemy && enemy.alive) {
        const isHead = enemyHit.object === enemy.headMesh || enemyHit.object.userData.part === 'head'
        const dmg = isHead ? def.damage * 2.2 : def.damage
        enemy.health -= dmg
        enemy.hitFlashUntil = t + 0.1
        this.callbacks.onHitMarker(isHead)
        this.spawnFloatingDamage(`-${Math.round(dmg)}`, enemyHit.point.clone(), isHead ? '#ff3333' : '#ffaa33')

        if (enemy.health <= 0) {
          this.killEnemy(enemy, t)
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

  private killEnemy(enemy: EnemyStateType, t: number) {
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

    const entry: KillFeedEntry = {
      id: Date.now() + Math.random(),
      killer: 'You',
      victim: enemy.name,
      weapon: WEAPONS[this.inventory[this.currentWeaponIndex]].name,
      timestamp: t,
      isPlayer: true,
    }
    this.callbacks.onKillFeed(entry)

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
        // Detect player if close
        if (distXZ < 30 && Math.abs(dy) < 4) {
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

        // Shoot if has LOS and within range
        if (distXZ < 50 && Math.abs(dy) < 6) {
          if (this.hasLineOfSight(e.mesh.position.clone().setY(1.7), playerPos)) {
            const fireInterval = 0.8 + Math.random() * 0.6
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
    // Add some inaccuracy
    const inaccuracy = 0.04
    dir.x += (Math.random() - 0.5) * inaccuracy
    dir.y += (Math.random() - 0.5) * inaccuracy * 0.5
    dir.z += (Math.random() - 0.5) * inaccuracy
    dir.normalize()

    // Tracer
    const endPoint = origin.clone().add(dir.multiplyScalar(80))
    this.spawnTracer(origin, endPoint, t)

    // Hit chance based on distance
    const dist = origin.distanceTo(playerPos)
    const hitChance = Math.max(0.1, Math.min(0.7, 1 - dist / 80)) * 0.5
    if (Math.random() < hitChance) {
      // Damage
      const dmg = 8 + Math.random() * 10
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
          const order: WeaponId[] = ['pistol', 'smg', 'ar', 'shotgun', 'sniper']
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
    })
  }

  // === AUDIO ===
  private getAudioCtx(): AudioContext {
    if (!this.audioCtx) {
      this.audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)()
    }
    return this.audioCtx
  }

  private playSound(type: string, weaponId?: WeaponId) {
    try {
      const ctx = this.getAudioCtx()
      const now = ctx.currentTime

      if (type === 'shoot') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'

        const w = weaponId ? WEAPONS[weaponId] : null
        let freq = 220
        let dur = 0.12
        if (w) {
          if (w.id === 'sniper') { freq = 120; dur = 0.3 }
          else if (w.id === 'shotgun') { freq = 80; dur = 0.2 }
          else if (w.id === 'pistol') { freq = 280; dur = 0.1 }
          else { freq = 180; dur = 0.13 }
        }

        osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(freq * 2, now)
        osc.frequency.exponentialRampToValueAtTime(freq * 0.5, now + dur)
        filter.frequency.setValueAtTime(2000, now)
        filter.frequency.exponentialRampToValueAtTime(400, now + dur)
        gain.gain.setValueAtTime(0.25, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur)

        osc.connect(filter)
        filter.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + dur)

        // Add noise burst
        const bufferSize = ctx.sampleRate * dur
        const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate)
        const data = noiseBuffer.getChannelData(0)
        for (let i = 0; i < bufferSize; i++) {
          data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize)
        }
        const noise = ctx.createBufferSource()
        noise.buffer = noiseBuffer
        const noiseGain = ctx.createGain()
        noiseGain.gain.setValueAtTime(0.15, now)
        noiseGain.gain.exponentialRampToValueAtTime(0.001, now + dur)
        const noiseFilter = ctx.createBiquadFilter()
        noiseFilter.type = 'bandpass'
        noiseFilter.frequency.value = 1500
        noise.connect(noiseFilter)
        noiseFilter.connect(noiseGain)
        noiseGain.connect(ctx.destination)
        noise.start(now)
        noise.stop(now + dur)
      } else if (type === 'enemyShoot') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(150, now)
        osc.frequency.exponentialRampToValueAtTime(60, now + 0.08)
        gain.gain.setValueAtTime(0.08, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.1)
      } else if (type === 'reload') {
        // Click sound
        for (let i = 0; i < 3; i++) {
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.type = 'square'
          osc.frequency.value = 80 + i * 40
          gain.gain.setValueAtTime(0.06, now + i * 0.15)
          gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.15 + 0.05)
          osc.connect(gain)
          gain.connect(ctx.destination)
          osc.start(now + i * 0.15)
          osc.stop(now + i * 0.15 + 0.05)
        }
      } else if (type === 'pickup') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(600, now)
        osc.frequency.exponentialRampToValueAtTime(1200, now + 0.15)
        gain.gain.setValueAtTime(0.12, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.2)
      } else if (type === 'switch') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'square'
        osc.frequency.value = 200
        gain.gain.setValueAtTime(0.05, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.05)
      } else if (type === 'empty') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'square'
        osc.frequency.value = 100
        gain.gain.setValueAtTime(0.04, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.04)
      }
    } catch (e) {
      // ignore audio errors
    }
  }
}
