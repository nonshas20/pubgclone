import * as THREE from 'three'

export type WeaponId = 'pistol' | 'smg' | 'ar' | 'sniper' | 'shotgun'

export interface WeaponDef {
  id: WeaponId
  name: string
  damage: number
  fireRate: number // shots per second
  magSize: number
  reloadTime: number // seconds
  range: number
  spread: number // radians
  auto: boolean
  recoil: number
  pellets?: number // for shotgun
  color: number
  fov: number // ADS fov
}

export interface WeaponState {
  id: WeaponId
  ammo: number
  reserve: number
  reloading: boolean
  reloadStart: number
  lastShot: number
}

export interface EnemyState {
  id: number
  mesh: THREE.Group
  health: number
  maxHealth: number
  alive: boolean
  velocity: THREE.Vector3
  state: 'patrol' | 'chase' | 'attack' | 'dead'
  lastShot: number
  target: THREE.Vector3
  hitFlashUntil: number
  headMesh: THREE.Mesh
  bodyMesh: THREE.Mesh
  name: string
}

export interface LootItem {
  id: number
  type: 'weapon' | 'ammo' | 'medkit' | 'armor' | 'bandage'
  weaponId?: WeaponId
  amount: number
  mesh: THREE.Object3D
  position: THREE.Vector3
}

export interface FloatingDamage {
  id: number
  text: string
  position: THREE.Vector3
  bornAt: number
  color: string
}

export interface KillFeedEntry {
  id: number
  killer: string
  victim: string
  weapon: string
  timestamp: number
  isPlayer: boolean
}

export interface GameStats {
  kills: number
  damage: number
  survivalTime: number
  rank: number
  alive: boolean
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pistol: {
    id: 'pistol',
    name: 'P92 Pistol',
    damage: 23,
    fireRate: 5,
    magSize: 15,
    reloadTime: 1.4,
    range: 80,
    spread: 0.012,
    auto: false,
    recoil: 0.006,
    color: 0x888888,
    fov: 70,
  },
  smg: {
    id: 'smg',
    name: 'Micro SMG',
    damage: 18,
    fireRate: 12,
    magSize: 30,
    reloadTime: 1.8,
    range: 70,
    spread: 0.025,
    auto: true,
    recoil: 0.005,
    color: 0x6b6b6b,
    fov: 70,
  },
  ar: {
    id: 'ar',
    name: 'M4 Rifle',
    damage: 32,
    fireRate: 9,
    magSize: 30,
    reloadTime: 2.2,
    range: 150,
    spread: 0.015,
    auto: true,
    recoil: 0.008,
    color: 0x4a4a4a,
    fov: 65,
  },
  sniper: {
    id: 'sniper',
    name: 'AWM Sniper',
    damage: 120,
    fireRate: 1.1,
    magSize: 5,
    reloadTime: 3.2,
    range: 400,
    spread: 0.002,
    auto: false,
    recoil: 0.025,
    color: 0x2a2a2a,
    fov: 35,
  },
  shotgun: {
    id: 'shotgun',
    name: 'S12 Shotgun',
    damage: 14,
    fireRate: 1.5,
    magSize: 8,
    reloadTime: 2.6,
    range: 30,
    spread: 0.08,
    auto: false,
    recoil: 0.018,
    pellets: 8,
    color: 0x553333,
    fov: 70,
  },
}

export const ENEMY_NAMES = [
  'RazorX', 'GhostFox', 'ViperKing', 'ShadowWolf', 'BlazeRunner',
  'NightHawk', 'IronFist', 'FrostByte', 'StormRider', 'DarkPhoenix',
  'ThunderStrike', 'VenomSnake', 'CrimsonAce', 'SilverBullet', 'PhantomZ',
  'Reaper', 'Hunter', 'Outlaw', 'Bandit', 'Maverick',
  'Nomad', 'Wraith', 'Specter', 'Ronin', 'Vanguard',
  'Sentry', 'Echo', 'Talon', 'Cipher', 'Onyx',
]
