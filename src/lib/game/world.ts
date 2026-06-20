import * as THREE from 'three'

export interface Building {
  mesh: THREE.Mesh
  position: THREE.Vector3
  size: THREE.Vector3
  colliders: THREE.Box3[]
}

export interface WorldData {
  group: THREE.Group
  colliders: THREE.Box3[]
  lootSpawns: THREE.Vector3[]
  coverPositions: THREE.Vector3[]
  bounds: { min: THREE.Vector2; max: THREE.Vector2 }
}

// Seeded random for repeatable layouts
function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function buildWorld(): WorldData {
  const group = new THREE.Group()
  const colliders: THREE.Box3[] = []
  const lootSpawns: THREE.Vector3[] = []
  const coverPositions: THREE.Vector3[] = []
  const rand = mulberry32(1337)

  const WORLD_SIZE = 220
  const bounds = {
    min: new THREE.Vector2(-WORLD_SIZE / 2, -WORLD_SIZE / 2),
    max: new THREE.Vector2(WORLD_SIZE / 2, WORLD_SIZE / 2),
  }

  // === GROUND ===
  const groundGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 64, 64)
  groundGeo.rotateX(-Math.PI / 2)

  // Subtle terrain undulation
  const pos = groundGeo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const y = Math.sin(x * 0.03) * Math.cos(z * 0.04) * 0.6 + Math.sin(x * 0.01 + z * 0.02) * 0.4
    pos.setY(i, y)
  }
  groundGeo.computeVertexNormals()

  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x6b7d4a,
    roughness: 0.95,
    metalness: 0,
  })
  const ground = new THREE.Mesh(groundGeo, groundMat)
  ground.receiveShadow = true
  group.add(ground)

  // === ROADS ===
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 1 })
  const roadH = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_SIZE, 8), roadMat)
  roadH.rotation.x = -Math.PI / 2
  roadH.position.y = 0.05
  roadH.receiveShadow = true
  group.add(roadH)

  const roadV = new THREE.Mesh(new THREE.PlaneGeometry(8, WORLD_SIZE), roadMat)
  roadV.rotation.x = -Math.PI / 2
  roadV.position.y = 0.05
  roadV.receiveShadow = true
  group.add(roadV)

  // === BUILDINGS ===
  const buildingColors = [0x8a7a6a, 0x9a8878, 0x7a6a5a, 0x6a5a4a, 0xb0a090]

  function makeBuilding(x: number, z: number, w: number, h: number, d: number, color: number) {
    const geo = new THREE.BoxGeometry(w, h, d)
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.85 })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(x, h / 2, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    const box = new THREE.Box3().setFromObject(mesh)
    colliders.push(box)
    return mesh
  }

  // Cluster of buildings (town center)
  const townCenters = [
    { x: -55, z: -45 },
    { x: 60, z: 50 },
    { x: -65, z: 60 },
    { x: 70, z: -65 },
  ]

  for (const center of townCenters) {
    const buildingCount = 4 + Math.floor(rand() * 4)
    for (let i = 0; i < buildingCount; i++) {
      const w = 6 + rand() * 8
      const d = 6 + rand() * 8
      const h = 4 + rand() * 12
      const angle = (i / buildingCount) * Math.PI * 2
      const dist = 10 + rand() * 15
      const bx = center.x + Math.cos(angle) * dist
      const bz = center.z + Math.sin(angle) * dist
      if (Math.abs(bx) < 6 && Math.abs(bz) < 6) continue // keep center clear
      makeBuilding(bx, bz, w, h, d, buildingColors[Math.floor(rand() * buildingColors.length)])
      // Add loot spawns near buildings
      lootSpawns.push(new THREE.Vector3(bx + (rand() - 0.5) * 4, 0.5, bz + (rand() - 0.5) * 4))
      lootSpawns.push(new THREE.Vector3(bx + 6, 0.5, bz))
    }
  }

  // Scattered small buildings
  for (let i = 0; i < 14; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 40)
    const z = (rand() - 0.5) * (WORLD_SIZE - 40)
    if (Math.abs(x) < 15 && Math.abs(z) < 15) continue
    const w = 4 + rand() * 4
    const d = 4 + rand() * 4
    const h = 3 + rand() * 5
    makeBuilding(x, z, w, h, d, buildingColors[Math.floor(rand() * buildingColors.length)])
    lootSpawns.push(new THREE.Vector3(x + 3, 0.5, z))
  }

  // === CRATES (cover) ===
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x7a5a30, roughness: 0.9 })
  for (let i = 0; i < 60; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 20)
    const z = (rand() - 0.5) * (WORLD_SIZE - 20)
    if (Math.abs(x) < 8 && Math.abs(z) < 8) continue
    const size = 1 + rand() * 1.5
    const geo = new THREE.BoxGeometry(size, size, size)
    const mesh = new THREE.Mesh(geo, crateMat)
    mesh.position.set(x, size / 2, z)
    mesh.rotation.y = rand() * Math.PI
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    const box = new THREE.Box3().setFromObject(mesh)
    colliders.push(box)
    coverPositions.push(new THREE.Vector3(x, 0, z))
  }

  // === BARRELS ===
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0xaa3322, roughness: 0.6, metalness: 0.4 })
  for (let i = 0; i < 25; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 20)
    const z = (rand() - 0.5) * (WORLD_SIZE - 20)
    if (Math.abs(x) < 8 && Math.abs(z) < 8) continue
    const geo = new THREE.CylinderGeometry(0.6, 0.6, 1.6, 12)
    const mesh = new THREE.Mesh(geo, barrelMat)
    mesh.position.set(x, 0.8, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    const box = new THREE.Box3().setFromObject(mesh)
    colliders.push(box)
  }

  // === ROCKS ===
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6a6a6a, roughness: 1, flatShading: true })
  for (let i = 0; i < 30; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 30)
    const z = (rand() - 0.5) * (WORLD_SIZE - 30)
    if (Math.abs(x) < 12 && Math.abs(z) < 12) continue
    const size = 1.5 + rand() * 2.5
    const geo = new THREE.DodecahedronGeometry(size, 0)
    const mesh = new THREE.Mesh(geo, rockMat)
    mesh.position.set(x, size * 0.4, z)
    mesh.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI)
    mesh.scale.y = 0.7
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    const box = new THREE.Box3().setFromObject(mesh)
    colliders.push(box)
    coverPositions.push(new THREE.Vector3(x, 0, z))
  }

  // === TREES ===
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a20, roughness: 1 })
  const leavesMat = new THREE.MeshStandardMaterial({ color: 0x3a5a2a, roughness: 1, flatShading: true })
  for (let i = 0; i < 50; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 30)
    const z = (rand() - 0.5) * (WORLD_SIZE - 30)
    if (Math.abs(x) < 10 && Math.abs(z) < 10) continue
    const tree = new THREE.Group()
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 4, 6), trunkMat)
    trunk.position.y = 2
    trunk.castShadow = true
    tree.add(trunk)
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(2.2, 0), leavesMat)
    leaves.position.y = 5
    leaves.scale.set(1, 0.8, 1)
    leaves.castShadow = true
    tree.add(leaves)
    tree.position.set(x, 0, z)
    group.add(tree)
    // trunk collider
    const trunkBox = new THREE.Box3(
      new THREE.Vector3(x - 0.4, 0, z - 0.4),
      new THREE.Vector3(x + 0.4, 4, z + 0.4)
    )
    colliders.push(trunkBox)
    coverPositions.push(new THREE.Vector3(x, 0, z))
  }

  // === WALLS / FENCE around perimeter (visual) ===
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0x554433, roughness: 0.9 })
  const fenceHeight = 2
  const fenceGeo = new THREE.BoxGeometry(WORLD_SIZE, fenceHeight, 0.4)
  const fences = [
    { pos: [0, fenceHeight / 2, -WORLD_SIZE / 2], rot: 0 },
    { pos: [0, fenceHeight / 2, WORLD_SIZE / 2], rot: 0 },
    { pos: [-WORLD_SIZE / 2, fenceHeight / 2, 0], rot: Math.PI / 2 },
    { pos: [WORLD_SIZE / 2, fenceHeight / 2, 0], rot: Math.PI / 2 },
  ]
  for (const f of fences) {
    const m = new THREE.Mesh(fenceGeo, fenceMat)
    m.position.set(f.pos[0], f.pos[1], f.pos[2])
    m.rotation.y = f.rot
    m.castShadow = true
    m.receiveShadow = true
    group.add(m)
    const box = new THREE.Box3().setFromObject(m)
    colliders.push(box)
  }

  // === EXTRA LOOT SPAWNS in the open ===
  for (let i = 0; i < 20; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 30)
    const z = (rand() - 0.5) * (WORLD_SIZE - 30)
    if (Math.abs(x) < 10 && Math.abs(z) < 10) continue
    lootSpawns.push(new THREE.Vector3(x, 0.5, z))
  }

  return {
    group,
    colliders,
    lootSpawns,
    coverPositions,
    bounds,
  }
}
