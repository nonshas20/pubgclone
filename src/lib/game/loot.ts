import * as THREE from 'three'
import { LootItem, WeaponId, WEAPONS } from './types'

let lootIdCounter = 0

const LOOT_COLORS: Record<string, number> = {
  weapon: 0xffcc33,
  ammo: 0xff8833,
  medkit: 0xff3344,
  armor: 0x3388ff,
  bandage: 0xff66aa,
}

export function createLoot(
  type: LootItem['type'],
  position: THREE.Vector3,
  weaponId?: WeaponId,
  amount = 1
): LootItem {
  const group = new THREE.Group()

  // Floating glow box
  const color = LOOT_COLORS[type]
  let mesh: THREE.Object3D

  if (type === 'weapon' && weaponId) {
    const def = WEAPONS[weaponId]
    // Gun-shaped box
    const geo = new THREE.BoxGeometry(0.18, 0.18, 0.8)
    const mat = new THREE.MeshStandardMaterial({
      color: def.color,
      roughness: 0.4,
      metalness: 0.6,
      emissive: def.color,
      emissiveIntensity: 0.3,
    })
    mesh = new THREE.Mesh(geo, mat)
    mesh.castShadow = true
    group.add(mesh)

    // Glow ring
    const ringGeo = new THREE.RingGeometry(0.5, 0.7, 24)
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
    })
    const ring = new THREE.Mesh(ringGeo, ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = -0.4
    group.add(ring)
  } else {
    const size = type === 'medkit' ? 0.5 : type === 'armor' ? 0.5 : 0.3
    const geo = new THREE.BoxGeometry(size, size, size)
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.3,
      metalness: 0.4,
      emissive: color,
      emissiveIntensity: 0.4,
    })
    mesh = new THREE.Mesh(geo, mat)
    mesh.castShadow = true
    group.add(mesh)

    // Glow ring
    const ringGeo = new THREE.RingGeometry(0.5, 0.7, 24)
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
    })
    const ring = new THREE.Mesh(ringGeo, ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = -0.3
    group.add(ring)
  }

  // Beam (vertical light beam)
  const beamGeo = new THREE.CylinderGeometry(0.05, 0.05, 6, 8)
  const beamMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.18,
  })
  const beam = new THREE.Mesh(beamGeo, beamMat)
  beam.position.y = 3
  group.add(beam)

  group.position.copy(position)

  return {
    id: lootIdCounter++,
    type,
    weaponId,
    amount,
    mesh: group,
    position: position.clone(),
  }
}

export function updateLootAnimation(loot: LootItem, time: number) {
  loot.mesh.rotation.y = time * 1.2
  loot.mesh.position.y = loot.position.y + Math.sin(time * 2 + loot.id) * 0.15
}

export function getLootLabel(loot: LootItem): string {
  switch (loot.type) {
    case 'weapon':
      return `${WEAPONS[loot.weaponId!].name}`
    case 'ammo':
      return `+${loot.amount} Ammo`
    case 'medkit':
      return 'Medkit (+100 HP)'
    case 'armor':
      return 'Armor (+50)'
    case 'bandage':
      return 'Bandage (+25 HP)'
  }
}
