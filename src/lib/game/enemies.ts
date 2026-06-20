import * as THREE from 'three'
import { EnemyState, ENEMY_NAMES } from './types'

let enemyIdCounter = 0

export function createEnemy(position: THREE.Vector3, name?: string): EnemyState {
  const group = new THREE.Group()

  // Body (torso)
  const bodyGeo = new THREE.CapsuleGeometry(0.35, 0.9, 4, 8)
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x4a5a3a, roughness: 0.8 })
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat)
  bodyMesh.position.y = 1.15
  bodyMesh.castShadow = true
  bodyMesh.userData.part = 'body'
  group.add(bodyMesh)

  // Head
  const headGeo = new THREE.SphereGeometry(0.22, 12, 12)
  const headMat = new THREE.MeshStandardMaterial({ color: 0xd4a574, roughness: 0.7 })
  const headMesh = new THREE.Mesh(headGeo, headMat)
  headMesh.position.y = 1.85
  headMesh.castShadow = true
  headMesh.userData.part = 'head'
  group.add(headMesh)

  // Helmet
  const helmetGeo = new THREE.SphereGeometry(0.25, 12, 12, 0, Math.PI * 2, 0, Math.PI / 2)
  const helmetMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.6, metalness: 0.3 })
  const helmet = new THREE.Mesh(helmetGeo, helmetMat)
  helmet.position.y = 1.9
  helmet.castShadow = true
  group.add(helmet)

  // Arms
  const armGeo = new THREE.CapsuleGeometry(0.12, 0.6, 4, 6)
  const armMat = new THREE.MeshStandardMaterial({ color: 0x3a4a2a, roughness: 0.8 })
  const leftArm = new THREE.Mesh(armGeo, armMat)
  leftArm.position.set(-0.45, 1.2, 0)
  leftArm.castShadow = true
  group.add(leftArm)
  const rightArm = new THREE.Mesh(armGeo, armMat)
  rightArm.position.set(0.45, 1.2, 0)
  rightArm.castShadow = true
  group.add(rightArm)

  // Legs
  const legGeo = new THREE.CapsuleGeometry(0.14, 0.7, 4, 6)
  const legMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.9 })
  const leftLeg = new THREE.Mesh(legGeo, legMat)
  leftLeg.position.set(-0.18, 0.45, 0)
  leftLeg.castShadow = true
  group.add(leftLeg)
  const rightLeg = new THREE.Mesh(legGeo, legMat)
  rightLeg.position.set(0.18, 0.45, 0)
  rightLeg.castShadow = true
  group.add(rightLeg)

  // Gun (visual)
  const gunGeo = new THREE.BoxGeometry(0.1, 0.15, 0.7)
  const gunMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5, metalness: 0.5 })
  const gun = new THREE.Mesh(gunGeo, gunMat)
  gun.position.set(0.4, 1.2, -0.4)
  group.add(gun)

  // Health bar sprite
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 16
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'rgba(0,0,0,0.6)'
  ctx.fillRect(0, 0, 128, 16)
  ctx.fillStyle = '#22dd44'
  ctx.fillRect(2, 2, 124, 12)
  const tex = new THREE.CanvasTexture(canvas)
  const spriteMat = new THREE.SpriteMaterial({ map: tex, depthTest: false })
  const sprite = new THREE.Sprite(spriteMat)
  sprite.position.y = 2.3
  sprite.scale.set(1.2, 0.15, 1)
  sprite.userData.healthBar = true
  sprite.userData.canvas = canvas
  sprite.userData.ctx = ctx
  sprite.userData.texture = tex
  group.add(sprite)

  // Name label
  const nameCanvas = document.createElement('canvas')
  nameCanvas.width = 256
  nameCanvas.height = 32
  const nameCtx = nameCanvas.getContext('2d')!
  const enemyName = name ?? ENEMY_NAMES[Math.floor(Math.random() * ENEMY_NAMES.length)]
  nameCtx.fillStyle = 'rgba(0,0,0,0)'
  nameCtx.fillRect(0, 0, 256, 32)
  nameCtx.font = 'bold 18px monospace'
  nameCtx.fillStyle = '#ff5555'
  nameCtx.textAlign = 'center'
  nameCtx.textBaseline = 'middle'
  nameCtx.fillText(enemyName, 128, 16)
  const nameTex = new THREE.CanvasTexture(nameCanvas)
  const nameSpriteMat = new THREE.SpriteMaterial({ map: nameTex, depthTest: false })
  const nameSprite = new THREE.Sprite(nameSpriteMat)
  nameSprite.position.y = 2.6
  nameSprite.scale.set(1.5, 0.2, 1)
  group.add(nameSprite)

  group.position.copy(position)

  return {
    id: enemyIdCounter++,
    mesh: group,
    health: 100,
    maxHealth: 100,
    alive: true,
    velocity: new THREE.Vector3(),
    state: 'patrol',
    lastShot: 0,
    target: position.clone(),
    hitFlashUntil: 0,
    headMesh,
    bodyMesh,
    name: enemyName,
  }
}

export function updateEnemyHealthBar(enemy: EnemyState) {
  const sprite = enemy.mesh.children.find((c) => c.userData.healthBar) as THREE.Sprite | undefined
  if (!sprite) return
  const ctx = sprite.userData.ctx as CanvasRenderingContext2D
  const tex = sprite.userData.texture as THREE.CanvasTexture
  const canvas = sprite.userData.canvas as HTMLCanvasElement
  const ratio = Math.max(0, enemy.health / enemy.maxHealth)
  ctx.fillStyle = 'rgba(0,0,0,0.6)'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const color = ratio > 0.5 ? '#22dd44' : ratio > 0.25 ? '#ffaa22' : '#ff3333'
  ctx.fillStyle = color
  ctx.fillRect(2, 2, (canvas.width - 4) * ratio, 12)
  tex.needsUpdate = true
}
