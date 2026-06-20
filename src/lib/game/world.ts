import * as THREE from 'three'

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
  const groundGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 96, 96)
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

  // Use vertex coloring for biome variation (grass / dirt patches)
  const colors = new Float32Array(pos.count * 3)
  const grassColor = new THREE.Color(0x6b7d4a)
  const grassColor2 = new THREE.Color(0x7a8a55)
  const dirtColor = new THREE.Color(0x8a7a5a)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const noise = Math.sin(x * 0.1) * Math.cos(z * 0.13) + Math.sin(x * 0.05 + z * 0.07) * 0.5
    const c = noise > 0.4 ? dirtColor.clone() : grassColor.clone().lerp(grassColor2, (noise + 1) / 2)
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  groundGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3))

  const groundMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0,
  })
  const ground = new THREE.Mesh(groundGeo, groundMat)
  ground.receiveShadow = true
  group.add(ground)

  // === ROADS (with center line) ===
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x2f2f2f, roughness: 1 })
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf4d03f })

  // Horizontal road
  const roadH = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_SIZE, 10), roadMat)
  roadH.rotation.x = -Math.PI / 2
  roadH.position.y = 0.05
  roadH.receiveShadow = true
  group.add(roadH)
  // Center dashed line
  for (let x = -WORLD_SIZE / 2; x < WORLD_SIZE / 2; x += 8) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.3), lineMat)
    dash.rotation.x = -Math.PI / 2
    dash.position.set(x + 2, 0.07, 0)
    group.add(dash)
  }

  // Vertical road
  const roadV = new THREE.Mesh(new THREE.PlaneGeometry(10, WORLD_SIZE), roadMat)
  roadV.rotation.x = -Math.PI / 2
  roadV.position.y = 0.05
  roadV.receiveShadow = true
  group.add(roadV)
  for (let z = -WORLD_SIZE / 2; z < WORLD_SIZE / 2; z += 8) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 4), lineMat)
    dash.rotation.x = -Math.PI / 2
    dash.position.set(0, 0.07, z + 2)
    group.add(dash)
  }

  // === MOUNTAINS (ring around the map) ===
  buildMountains(group, WORLD_SIZE)

  // === BUILDINGS ===
  const buildingColors = [0x8a7a6a, 0x9a8878, 0x7a6a5a, 0x6a5a4a, 0xb0a090, 0xa09080]

  function makeBuilding(x: number, z: number, w: number, h: number, d: number, color: number) {
    const buildingGroup = new THREE.Group()
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.85 })
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.9 })
    const windowMat = new THREE.MeshStandardMaterial({
      color: 0x113355,
      roughness: 0.2,
      metalness: 0.6,
      emissive: 0x223355,
      emissiveIntensity: 0.25,
    })

    // Main body
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
    body.position.y = h / 2
    body.castShadow = true
    body.receiveShadow = true
    buildingGroup.add(body)

    // Flat roof slab
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.3, d + 0.4), roofMat)
    roof.position.y = h + 0.15
    roof.castShadow = true
    buildingGroup.add(roof)

    // Roof detail (small box / AC unit)
    if (h > 5) {
      const ac = new THREE.Mesh(new THREE.BoxGeometry(w * 0.3, 0.6, d * 0.3), roofMat)
      ac.position.set(w * 0.2, h + 0.6, d * 0.1)
      ac.castShadow = true
      buildingGroup.add(ac)
    }

    // Windows: rows on each side
    const winRows = Math.max(1, Math.floor(h / 2.5))
    const winColsW = Math.max(1, Math.floor(w / 1.5))
    const winColsD = Math.max(1, Math.floor(d / 1.5))
    for (let r = 0; r < winRows; r++) {
      const y = 1.5 + r * 2.5
      // Front & back (Z faces)
      for (let c = 0; c < winColsW; c++) {
        const x = -w / 2 + 0.7 + c * (w - 1.4) / Math.max(1, winColsW - 1)
        const w1 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.9, 0.05), windowMat)
        w1.position.set(x, y, d / 2 + 0.01)
        buildingGroup.add(w1)
        const w2 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.9, 0.05), windowMat)
        w2.position.set(x, y, -d / 2 - 0.01)
        buildingGroup.add(w2)
      }
      // Left & right (X faces)
      for (let c = 0; c < winColsD; c++) {
        const z = -d / 2 + 0.7 + c * (d - 1.4) / Math.max(1, winColsD - 1)
        const w1 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, 0.6), windowMat)
        w1.position.set(w / 2 + 0.01, y, z)
        buildingGroup.add(w1)
        const w2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, 0.6), windowMat)
        w2.position.set(-w / 2 - 0.01, y, z)
        buildingGroup.add(w2)
      }
    }

    // Door
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 0.8 })
    const door = new THREE.Mesh(new THREE.BoxGeometry(1, 1.8, 0.1), doorMat)
    door.position.set(0, 0.9, d / 2 + 0.02)
    buildingGroup.add(door)

    buildingGroup.position.set(x, 0, z)
    group.add(buildingGroup)

    // Collider (just the body box)
    const box = new THREE.Box3(
      new THREE.Vector3(x - w / 2, 0, z - d / 2),
      new THREE.Vector3(x + w / 2, h, z + d / 2)
    )
    colliders.push(box)
  }

  // Cluster of buildings (town center)
  const townCenters = [
    { x: -55, z: -45, name: 'POCHINKI' },
    { x: 60, z: 50, name: 'ROZ HOK' },
    { x: -65, z: 60, name: 'SOSNOVKA' },
    { x: 70, z: -65, name: 'GEORGOPOL' },
  ]

  for (const center of townCenters) {
    const buildingCount = 5 + Math.floor(rand() * 4)
    for (let i = 0; i < buildingCount; i++) {
      const w = 6 + rand() * 8
      const d = 6 + rand() * 8
      const h = 4 + rand() * 12
      const angle = (i / buildingCount) * Math.PI * 2
      const dist = 12 + rand() * 15
      const bx = center.x + Math.cos(angle) * dist
      const bz = center.z + Math.sin(angle) * dist
      if (Math.abs(bx) < 6 && Math.abs(bz) < 6) continue // keep center clear
      makeBuilding(bx, bz, w, h, d, buildingColors[Math.floor(rand() * buildingColors.length)])
      // Add loot spawns near buildings
      lootSpawns.push(new THREE.Vector3(bx + (rand() - 0.5) * 4, 0.5, bz + (rand() - 0.5) * 4))
      lootSpawns.push(new THREE.Vector3(bx + 6, 0.5, bz))
    }

    // Town name sign
    addSign(group, center.x, 0.1, center.z + 8, center.name)
  }

  // Scattered small buildings
  for (let i = 0; i < 16; i++) {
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
  const crateMatRed = new THREE.MeshStandardMaterial({ color: 0x8a3a2a, roughness: 0.9 })
  for (let i = 0; i < 70; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 20)
    const z = (rand() - 0.5) * (WORLD_SIZE - 20)
    if (Math.abs(x) < 8 && Math.abs(z) < 8) continue
    const size = 1 + rand() * 1.5
    const geo = new THREE.BoxGeometry(size, size, size)
    const mesh = new THREE.Mesh(geo, rand() > 0.7 ? crateMatRed : crateMat)
    mesh.position.set(x, size / 2, z)
    mesh.rotation.y = rand() * Math.PI
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    const box = new THREE.Box3().setFromObject(mesh)
    colliders.push(box)
    coverPositions.push(new THREE.Vector3(x, 0, z))

    // Sometimes stack a second crate
    if (rand() > 0.7) {
      const top = new THREE.Mesh(geo, crateMat)
      top.position.set(x, size + size / 2, z)
      top.rotation.y = rand() * Math.PI
      top.castShadow = true
      group.add(top)
    }
  }

  // === BARRELS ===
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0xaa3322, roughness: 0.6, metalness: 0.4 })
  const barrelMatBlue = new THREE.MeshStandardMaterial({ color: 0x3366aa, roughness: 0.6, metalness: 0.4 })
  const barrelMatGreen = new THREE.MeshStandardMaterial({ color: 0x4a6633, roughness: 0.6, metalness: 0.4 })
  for (let i = 0; i < 35; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 20)
    const z = (rand() - 0.5) * (WORLD_SIZE - 20)
    if (Math.abs(x) < 8 && Math.abs(z) < 8) continue
    const geo = new THREE.CylinderGeometry(0.6, 0.6, 1.6, 12)
    const colorChoice = rand()
    const mat = colorChoice > 0.66 ? barrelMat : colorChoice > 0.33 ? barrelMatBlue : barrelMatGreen
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(x, 0.8, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    const box = new THREE.Box3().setFromObject(mesh)
    colliders.push(box)
  }

  // === ROCKS ===
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6a6a6a, roughness: 1, flatShading: true })
  const rockMatDark = new THREE.MeshStandardMaterial({ color: 0x4a4a4a, roughness: 1, flatShading: true })
  for (let i = 0; i < 40; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 30)
    const z = (rand() - 0.5) * (WORLD_SIZE - 30)
    if (Math.abs(x) < 12 && Math.abs(z) < 12) continue
    const size = 1.5 + rand() * 2.5
    const geo = new THREE.DodecahedronGeometry(size, 0)
    const mesh = new THREE.Mesh(geo, rand() > 0.5 ? rockMat : rockMatDark)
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

  // === TREES (more variety: pine + broadleaf) ===
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a20, roughness: 1 })
  const leavesMat = new THREE.MeshStandardMaterial({ color: 0x3a5a2a, roughness: 1, flatShading: true })
  const pineMat = new THREE.MeshStandardMaterial({ color: 0x2a4a2a, roughness: 1, flatShading: true })
  for (let i = 0; i < 70; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 30)
    const z = (rand() - 0.5) * (WORLD_SIZE - 30)
    if (Math.abs(x) < 10 && Math.abs(z) < 10) continue
    const tree = new THREE.Group()
    const isPine = rand() > 0.5

    if (isPine) {
      // Pine: tall trunk + stacked cones
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 5, 6), trunkMat)
      trunk.position.y = 2.5
      trunk.castShadow = true
      tree.add(trunk)
      // Stacked cones (3 layers)
      for (let l = 0; l < 3; l++) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(2.2 - l * 0.5, 2, 8), pineMat)
        cone.position.y = 4 + l * 1.3
        cone.castShadow = true
        tree.add(cone)
      }
    } else {
      // Broadleaf: shorter trunk + spherical canopy
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 4, 6), trunkMat)
      trunk.position.y = 2
      trunk.castShadow = true
      tree.add(trunk)
      // Multi-blob canopy
      for (let b = 0; b < 3; b++) {
        const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(1.8 - b * 0.3, 0), leavesMat)
        blob.position.set((rand() - 0.5) * 1.2, 5 + b * 0.4, (rand() - 0.5) * 1.2)
        blob.castShadow = true
        tree.add(blob)
      }
    }
    tree.position.set(x, 0, z)
    tree.scale.setScalar(0.8 + rand() * 0.5)
    group.add(tree)
    // trunk collider
    const trunkBox = new THREE.Box3(
      new THREE.Vector3(x - 0.4, 0, z - 0.4),
      new THREE.Vector3(x + 0.4, 4, z + 0.4)
    )
    colliders.push(trunkBox)
    coverPositions.push(new THREE.Vector3(x, 0, z))
  }

  // === BUSHES ===
  const bushMat = new THREE.MeshStandardMaterial({ color: 0x3a5a2a, roughness: 1, flatShading: true })
  for (let i = 0; i < 60; i++) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 20)
    const z = (rand() - 0.5) * (WORLD_SIZE - 20)
    if (Math.abs(x) < 6 && Math.abs(z) < 6) continue
    const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.6 + rand() * 0.4, 0), bushMat)
    bush.position.set(x, 0.4, z)
    bush.scale.y = 0.6
    bush.castShadow = true
    group.add(bush)
  }

  // === WALLS / FENCE around perimeter ===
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

  // === POWER LINE TOWERS (industrial detail) ===
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.6, metalness: 0.7 })
  for (let i = -3; i <= 3; i++) {
    if (i === 0) continue
    const x = i * 30
    const z = -90
    const tower = buildPowerTower(towerMat)
    tower.position.set(x, 0, z)
    group.add(tower)
    // Collider for the tower base
    const box = new THREE.Box3(
      new THREE.Vector3(x - 1.5, 0, z - 1.5),
      new THREE.Vector3(x + 1.5, 15, z + 1.5)
    )
    colliders.push(box)
  }

  // === EXTRA LOOT SPAWNS in the open ===
  for (let i = 0; i < 25; i++) {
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

function buildMountains(group: THREE.Group, worldSize: number) {
  const mountainMat = new THREE.MeshStandardMaterial({
    color: 0x5a5a6a,
    roughness: 1,
    flatShading: true,
  })
  const mountainMatSnow = new THREE.MeshStandardMaterial({
    color: 0xe8e8f0,
    roughness: 0.8,
    flatShading: true,
  })
  const mountainMatDark = new THREE.MeshStandardMaterial({
    color: 0x3a3a4a,
    roughness: 1,
    flatShading: true,
  })

  const rand = mulberry32(999)
  const ringRadius = worldSize / 2 + 30
  const count = 18

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + rand() * 0.3
    const dist = ringRadius + rand() * 60
    const x = Math.cos(angle) * dist
    const z = Math.sin(angle) * dist
    const height = 35 + rand() * 50
    const baseRadius = height * (0.9 + rand() * 0.4)

    // Main mountain body — cone with irregular scaling
    const mountainGroup = new THREE.Group()

    // Use multiple stacked cones for layered look
    const layers = 3
    for (let l = 0; l < layers; l++) {
      const layerH = height / layers * (1 + l * 0.1)
      const layerR = baseRadius * (1 - l / layers * 0.7)
      const geo = new THREE.ConeGeometry(layerR, layerH, 8 + Math.floor(rand() * 4))
      const mat = l === layers - 1 && height > 55 ? mountainMatSnow : l === 0 ? mountainMatDark : mountainMat
      const cone = new THREE.Mesh(geo, mat)
      cone.position.y = (height / layers) * l + layerH / 2
      cone.rotation.y = rand() * Math.PI
      cone.scale.x = 0.9 + rand() * 0.3
      cone.scale.z = 0.9 + rand() * 0.3
      cone.castShadow = true
      cone.receiveShadow = true
      mountainGroup.add(cone)
    }

    // Add a few smaller rocks around the base
    for (let r = 0; r < 5; r++) {
      const rAngle = rand() * Math.PI * 2
      const rDist = baseRadius * (0.8 + rand() * 0.6)
      const rSize = 2 + rand() * 4
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(rSize, 0), mountainMatDark)
      rock.position.set(Math.cos(rAngle) * rDist, rSize * 0.3, Math.sin(rAngle) * rDist)
      rock.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI)
      rock.scale.y = 0.6
      rock.castShadow = true
      rock.receiveShadow = true
      mountainGroup.add(rock)
    }

    mountainGroup.position.set(x, 0, z)
    group.add(mountainGroup)
  }

  // Distant rolling hills (back layer)
  const hillMat = new THREE.MeshStandardMaterial({
    color: 0x4a5a4a,
    roughness: 1,
    flatShading: true,
  })
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2
    const dist = worldSize / 2 + 100 + rand() * 40
    const x = Math.cos(angle) * dist
    const z = Math.sin(angle) * dist
    const height = 15 + rand() * 20
    const geo = new THREE.SphereGeometry(height, 8, 6)
    const hill = new THREE.Mesh(geo, hillMat)
    hill.position.set(x, -height * 0.3, z)
    hill.scale.set(1.5, 0.6, 1.5)
    hill.castShadow = false
    hill.receiveShadow = false
    group.add(hill)
  }
}

function buildPowerTower(mat: THREE.Material): THREE.Group {
  const tower = new THREE.Group()
  const height = 15

  // 4 legs (angled inward)
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.18, height, 6), mat)
    leg.position.set(sx * 1.2, height / 2, sz * 1.2)
    leg.rotation.z = sx * -0.06
    leg.rotation.x = sz * 0.06
    leg.castShadow = true
    tower.add(leg)
  }

  // Cross-bracing (horizontal + diagonal bars) at 4 levels
  for (let l = 0; l < 4; l++) {
    const y = 2 + l * 3.5
    const w = 1.2 - l * 0.18
    // Square frame using 4 boxes
    const frame1 = new THREE.Mesh(new THREE.BoxGeometry(w * 2, 0.1, 0.1), mat)
    frame1.position.set(0, y, w)
    tower.add(frame1)
    const frame2 = new THREE.Mesh(new THREE.BoxGeometry(w * 2, 0.1, 0.1), mat)
    frame2.position.set(0, y, -w)
    tower.add(frame2)
    const frame3 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, w * 2), mat)
    frame3.position.set(w, y, 0)
    tower.add(frame3)
    const frame4 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, w * 2), mat)
    frame4.position.set(-w, y, 0)
    tower.add(frame4)
  }

  // Top crossbar
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(4, 0.15, 0.15), mat)
  topBar.position.set(0, height - 0.5, 0)
  tower.add(topBar)
  const topBar2 = new THREE.Mesh(new THREE.BoxGeometry(4, 0.15, 0.15), mat)
  topBar2.position.set(0, height - 2, 0)
  tower.add(topBar2)

  return tower
}

function addSign(group: THREE.Group, x: number, y: number, z: number, text: string) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 64
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'rgba(0,0,0,0.7)'
  ctx.fillRect(0, 0, 512, 64)
  ctx.strokeStyle = '#ffcc33'
  ctx.lineWidth = 3
  ctx.strokeRect(4, 4, 504, 56)
  ctx.font = 'bold 36px monospace'
  ctx.fillStyle = '#ffcc33'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 256, 32)
  const tex = new THREE.CanvasTexture(canvas)
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true })
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, 1), mat)
  sign.position.set(x, 0.5, z)
  sign.rotation.x = -Math.PI / 2
  group.add(sign)
}
