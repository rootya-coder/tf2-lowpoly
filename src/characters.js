// Procedural low-poly characters, stock weapons, buildings, flags and pickups.

import * as THREE from 'three';
import { TEAMS, CLASSES, WEAPONS } from './config.js';

const _materials = new Map();
const _geometries = new Map();

export function shade(hex, f) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(f);
  return c.getHex();
}

function stdMat(color, { emissive = 0, opacity = 1, roughness = 0.9, metalness = 0.02, side = THREE.FrontSide } = {}) {
  const key = `${color}|${emissive}|${opacity}|${roughness}|${metalness}|${side}`;
  if (_materials.has(key)) return _materials.get(key);
  const mat = new THREE.MeshStandardMaterial({
    color, emissive, emissiveIntensity: emissive ? 0.9 : 0,
    roughness, metalness, flatShading: true, transparent: opacity < 1, opacity, side,
  });
  _materials.set(key, mat);
  return mat;
}

function basicMat(color, opacity = 1) {
  const key = `basic|${color}|${opacity}`;
  if (_materials.has(key)) return _materials.get(key);
  const mat = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
  _materials.set(key, mat);
  return mat;
}

function geo(key, factory) {
  if (!_geometries.has(key)) _geometries.set(key, factory());
  return _geometries.get(key);
}

function mesh(g, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, cast = true) {
  const m = new THREE.Mesh(g, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = cast;
  m.receiveShadow = cast;
  return m;
}

function boxMesh(w, h, d, material, x, y, z, rx = 0, ry = 0, rz = 0) {
  return mesh(new THREE.BoxGeometry(w, h, d), material, x, y, z, rx, ry, rz);
}

function zCylMesh(rFront, rBack, len, material, x, y, z, seg = 7) {
  // front is at -Z, back at +Z
  const g = new THREE.CylinderGeometry(rBack, rFront, len, seg);
  g.rotateX(Math.PI / 2);
  return mesh(g, material, x, y, z);
}

function yCylMesh(rTop, rBottom, h, material, x, y, z, seg = 7) {
  return mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), material, x, y, z);
}

function addGroup(parent) {
  const g = new THREE.Group();
  parent.add(g);
  return g;
}

function disposeTree(root) {
  root.traverse((o) => {
    if (o.isMesh) {
      // materials are cached and shared; only geometries are local
      o.geometry?.dispose();
    }
  });
}

// ---------------------------------------------------------------------------
// Stock weapons
// ---------------------------------------------------------------------------

const PALETTE = {
  wood: 0x6a4b30,
  woodLight: 0x8a6644,
  woodDark: 0x443120,
  metal: 0x696e6b,
  metalLight: 0x8d928e,
  metalDark: 0x333837,
  black: 0x1f2224,
  rubber: 0x2f3231,
  cream: 0xd8cdb9,
  white: 0xe8e3d8,
  brass: 0xc29a4b,
  glass: 0x6ba7a4,
  glassDark: 0x3e6c70,
  yellow: 0xd9a43b,
  orange: 0xd57733,
  red: 0xb74c3f,
  blue: 0x3c6fa6,
  greenGlow: 0xa5e087,
  blueGlow: 0x7dc4ff,
  redGlow: 0xff9a70,
};

export function createWeaponModel(id, { forViewModel = false, teamColor = 0xb74c3f } = {}) {
  const root = new THREE.Group();
  root.name = `weapon_${id}`;
  const teamMat = stdMat(teamColor);
  const teamDark = stdMat(shade(teamColor, 0.62));
  const wood = stdMat(PALETTE.wood);
  const woodLight = stdMat(PALETTE.woodLight);
  const woodDark = stdMat(PALETTE.woodDark);
  const metal = stdMat(PALETTE.metal);
  const metalLight = stdMat(PALETTE.metalLight);
  const metalDark = stdMat(PALETTE.metalDark);
  const black = stdMat(PALETTE.black);
  const rubber = stdMat(PALETTE.rubber);
  const cream = stdMat(PALETTE.cream);
  const brass = stdMat(PALETTE.brass);
  const yellow = stdMat(PALETTE.yellow);
  const orange = stdMat(PALETTE.orange);
  const glass = stdMat(PALETTE.glass);
  const glowTeam = basicMat(teamColor);
  const glowWarm = basicMat(0xffb35c);
  const glowGreen = basicMat(PALETTE.greenGlow);

  let muzzleZ = -0.4;
  let muzzleY = 0.08;

  const putMuzzle = (z, y = 0.08, x = 0) => {
    muzzleZ = z; muzzleY = y;
    const m = new THREE.Object3D();
    m.position.set(x, y, z);
    m.name = 'muzzle';
    root.add(m);
    root.userData.muzzle = m;
  };

  switch (id) {
    case 'scattergun': {
      root.add(boxMesh(0.085, 0.1, 0.48, woodDark, 0, 0.01, 0.11));
      root.add(boxMesh(0.1, 0.06, 0.3, wood, 0, 0.04, -0.06));
      root.add(zCylMesh(0.028, 0.034, 0.58, metalDark, 0.036, 0.075, -0.21, 8));
      root.add(zCylMesh(0.028, 0.034, 0.58, metalDark, -0.036, 0.075, -0.21, 8));
      root.add(boxMesh(0.17, 0.075, 0.26, woodLight, 0, -0.015, -0.22));
      root.add(boxMesh(0.11, 0.035, 0.1, metal, 0, 0.115, -0.23));
      root.add(boxMesh(0.035, 0.08, 0.04, metalDark, 0, 0.04, 0.04));
      putMuzzle(-0.52, 0.075);
      break;
    }
    case 'pistol': {
      root.add(boxMesh(0.065, 0.075, 0.29, metal, 0, 0.075, -0.11));
      root.add(boxMesh(0.072, 0.028, 0.3, metalDark, 0, 0.115, -0.11));
      root.add(boxMesh(0.06, 0.16, 0.085, rubber, 0, -0.045, 0.035, 0.18, 0, 0));
      root.add(boxMesh(0.022, 0.07, 0.03, metalDark, 0, 0.045, -0.01));
      root.add(boxMesh(0.02, 0.025, 0.22, metalLight, 0, 0.145, -0.13));
      putMuzzle(-0.275, 0.075);
      break;
    }
    case 'bat': {
      const g = new THREE.CylinderGeometry(0.2, 0.55, 8, 6);
      // handmade bat: a tapered cylinder along Z
      const bat = mesh(new THREE.CylinderGeometry(0.058, 0.022, 0.66, 7), woodLight, 0, 0.06, -0.22, Math.PI / 2);
      root.add(bat);
      root.add(zCylMesh(0.026, 0.023, 0.2, rubber, 0, 0.06, 0.16, 7));
      root.add(boxMesh(0.095, 0.025, 0.045, woodDark, 0, 0.08, -0.02));
      g.dispose();
      putMuzzle(-0.56, 0.06);
      break;
    }
    case 'rocket': {
      root.add(zCylMesh(0.086, 0.095, 0.94, metal, 0, 0.085, -0.14, 8));
      root.add(zCylMesh(0.11, 0.095, 0.16, metalDark, 0, 0.085, -0.65, 8));
      root.add(zCylMesh(0.113, 0.113, 0.035, teamMat, 0, 0.085, -0.52, 8));
      root.add(boxMesh(0.1, 0.16, 0.3, wood, 0, 0.01, 0.25));
      root.add(boxMesh(0.07, 0.12, 0.09, brass, 0, 0.16, 0.11));
      root.add(boxMesh(0.045, 0.16, 0.06, metalDark, 0, -0.05, 0.02, 0.15));
      root.add(boxMesh(0.035, 0.09, 0.05, metalDark, 0.07, 0.13, -0.1));
      root.add(boxMesh(0.03, 0.035, 0.3, metalLight, 0, 0.185, -0.24));
      putMuzzle(-0.75, 0.085);
      break;
    }
    case 'shotgun': {
      root.add(boxMesh(0.075, 0.095, 0.42, wood, 0, 0.01, 0.18));
      root.add(zCylMesh(0.026, 0.028, 0.7, metalDark, 0, 0.08, -0.26, 8));
      root.add(zCylMesh(0.021, 0.022, 0.52, metal, 0, 0.035, -0.32, 8));
      root.add(boxMesh(0.09, 0.05, 0.28, woodLight, 0, 0.035, -0.27));
      root.add(boxMesh(0.085, 0.045, 0.18, woodDark, 0, 0.095, 0.06));
      root.add(boxMesh(0.05, 0.09, 0.07, metal, 0, 0.02, 0.01));
      putMuzzle(-0.63, 0.07);
      break;
    }
    case 'shovel': {
      root.add(zCylMesh(0.025, 0.022, 0.82, woodLight, 0, 0.06, -0.22, 6));
      root.add(boxMesh(0.05, 0.17, 0.055, wood, 0, 0.04, 0.15));
      const blade = boxMesh(0.19, 0.045, 0.35, metal, 0, 0.06, -0.71);
      blade.rotation.x = 0.06;
      root.add(blade);
      const tip = boxMesh(0.16, 0.035, 0.12, metalLight, 0, 0.06, -0.93);
      root.add(tip);
      putMuzzle(-0.97, 0.06);
      break;
    }
    case 'flame': {
      root.add(boxMesh(0.12, 0.16, 0.36, metalDark, 0, 0.06, -0.05));
      root.add(zCylMesh(0.045, 0.06, 0.34, metal, 0, 0.1, -0.37, 8));
      root.add(zCylMesh(0.07, 0.045, 0.1, metalDark, 0, 0.1, -0.58, 8));
      root.add(zCylMesh(0.105, 0.12, 0.3, teamDark, 0, -0.03, 0.17, 8));
      root.add(zCylMesh(0.11, 0.11, 0.04, teamMat, 0, -0.03, 0.1, 8));
      root.add(zCylMesh(0.03, 0.03, 0.15, woodDark, 0, -0.06, -0.22, 6));
      root.add(boxMesh(0.04, 0.13, 0.07, rubber, 0, -0.12, 0.05));
      const pilot = mesh(new THREE.ConeGeometry(0.025, 0.13, 5), glowWarm, 0, 0.17, -0.64, -Math.PI / 2);
      root.add(pilot);
      putMuzzle(-0.7, 0.1);
      break;
    }
    case 'axe': {
      root.add(zCylMesh(0.025, 0.022, 0.78, woodLight, 0, 0.04, -0.22, 6));
      root.add(boxMesh(0.052, 0.17, 0.05, wood, 0, 0.02, 0.14));
      root.add(boxMesh(0.055, 0.07, 0.12, metalDark, 0, 0.06, 0.02));
      const head = boxMesh(0.28, 0.045, 0.25, metal, 0, 0.06, -0.59);
      head.rotation.z = 0.08;
      root.add(head);
      root.add(boxMesh(0.11, 0.07, 0.26, teamMat, 0, 0.06, -0.6));
      putMuzzle(-0.72, 0.06);
      break;
    }
    case 'grenade': {
      root.add(boxMesh(0.095, 0.11, 0.32, wood, 0, 0.015, 0.2));
      root.add(zCylMesh(0.075, 0.08, 0.28, metalDark, 0, 0.075, -0.17, 9));
      root.add(zCylMesh(0.09, 0.075, 0.05, metal, 0, 0.075, -0.32, 9));
      root.add(zCylMesh(0.115, 0.115, 0.13, metal, 0, 0.075, 0.01, 8));
      root.add(boxMesh(0.06, 0.13, 0.07, rubber, 0, -0.06, 0.06, 0.15));
      root.add(boxMesh(0.17, 0.035, 0.1, teamMat, 0, 0.15, -0.04));
      putMuzzle(-0.36, 0.075);
      break;
    }
    case 'sticky': {
      root.add(boxMesh(0.095, 0.13, 0.32, wood, 0, 0.015, 0.19));
      root.add(zCylMesh(0.068, 0.075, 0.36, metal, 0, 0.095, -0.18, 8));
      root.add(zCylMesh(0.09, 0.068, 0.05, metalDark, 0, 0.095, -0.38, 8));
      root.add(zCylMesh(0.12, 0.1, 0.15, teamDark, 0, -0.01, 0.0, 9));
      root.add(zCylMesh(0.125, 0.125, 0.03, teamMat, 0, -0.01, -0.06, 9));
      root.add(boxMesh(0.06, 0.13, 0.075, rubber, 0, -0.055, 0.09, 0.16));
      root.add(boxMesh(0.03, 0.12, 0.12, metalDark, 0, 0.17, -0.2));
      putMuzzle(-0.42, 0.095);
      break;
    }
    case 'bottle': {
      root.add(zCylMesh(0.06, 0.075, 0.25, glass, 0, 0.07, -0.16, 7));
      root.add(zCylMesh(0.027, 0.06, 0.13, glass, 0, 0.07, -0.35, 7));
      root.add(zCylMesh(0.03, 0.031, 0.05, wood, 0, 0.07, -0.43, 7));
      root.add(zCylMesh(0.078, 0.078, 0.12, cream, 0, 0.07, -0.14, 7));
      root.add(boxMesh(0.1, 0.09, 0.035, teamMat, 0, 0.07, -0.12));
      putMuzzle(-0.47, 0.07);
      break;
    }
    case 'minigun': {
      root.add(boxMesh(0.24, 0.22, 0.38, metalDark, 0, 0.03, 0.02));
      root.add(boxMesh(0.2, 0.05, 0.28, teamMat, 0, 0.155, 0.02));
      root.add(boxMesh(0.15, 0.2, 0.25, metal, 0, 0.08, -0.25));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        root.add(zCylMesh(0.022, 0.025, 0.6, metalLight, Math.cos(a) * 0.072, 0.08 + Math.sin(a) * 0.072, -0.54, 6));
      }
      root.add(zCylMesh(0.12, 0.12, 0.06, metalDark, 0, 0.08, -0.32, 8));
      root.add(zCylMesh(0.14, 0.12, 0.08, metal, 0, 0.08, -0.84, 8));
      root.add(zCylMesh(0.04, 0.04, 0.1, brass, 0, 0.08, -0.91, 8));
      root.add(boxMesh(0.18, 0.2, 0.33, metal, 0.26, 0.01, -0.03));
      root.add(boxMesh(0.19, 0.06, 0.34, brass, 0.26, 0.12, -0.03));
      root.add(boxMesh(0.055, 0.18, 0.07, rubber, 0, -0.08, 0.18, 0.15));
      root.add(boxMesh(0.05, 0.17, 0.08, metalDark, 0, 0.22, 0.15));
      putMuzzle(-0.95, 0.08);
      break;
    }
    case 'fists': {
      if (forViewModel) {
        for (const side of [-1, 1]) {
          const hand = addGroup(root);
          hand.add(boxMesh(0.17, 0.2, 0.23, stdMat(0xc9a17c), 0, 0, 0));
          hand.add(boxMesh(0.185, 0.09, 0.13, teamMat, 0, -0.03, -0.14));
          hand.position.set(side * 0.2, -0.25, -0.42);
          hand.rotation.set(0.15, side * 0.2, side * 0.12);
        }
        root.userData.muzzle = new THREE.Object3D();
        root.add(root.userData.muzzle);
      }
      break;
    }
    case 'syringe': {
      root.add(boxMesh(0.085, 0.11, 0.3, metalDark, 0, 0.04, -0.2));
      root.add(boxMesh(0.075, 0.075, 0.2, metal, 0, 0.055, 0.03));
      root.add(boxMesh(0.11, 0.14, 0.08, teamMat, 0, 0.02, -0.02));
      root.add(zCylMesh(0.045, 0.05, 0.32, metalLight, 0, 0.14, -0.22, 7));
      root.add(zCylMesh(0.015, 0.015, 0.3, metalLight, 0, 0.04, -0.51, 6));
      root.add(boxMesh(0.06, 0.13, 0.07, rubber, 0, -0.07, 0.05, 0.15));
      const needle = mesh(new THREE.ConeGeometry(0.009, 0.18, 5), metalLight, 0, 0.04, -0.73, -Math.PI / 2);
      root.add(needle);
      putMuzzle(-0.82, 0.04);
      break;
    }
    case 'medigun': {
      root.add(boxMesh(0.12, 0.15, 0.35, cream, 0, 0.03, -0.04));
      root.add(boxMesh(0.13, 0.06, 0.32, teamMat, 0, 0.12, -0.04));
      root.add(zCylMesh(0.06, 0.075, 0.28, teamDark, 0, -0.01, 0.12, 8));
      root.add(boxMesh(0.15, 0.08, 0.12, teamMat, 0, 0.1, -0.25));
      root.add(zCylMesh(0.045, 0.05, 0.34, metal, 0, 0.035, -0.36, 8));
      root.add(zCylMesh(0.065, 0.045, 0.1, metalLight, 0, 0.035, -0.57, 8));
      const tip = mesh(new THREE.ConeGeometry(0.07, 0.16, 6), basicMat(teamColor), 0, 0.035, -0.7, -Math.PI / 2);
      root.add(tip);
      root.add(boxMesh(0.09, 0.055, 0.16, cream, 0, 0.15, 0.0));
      root.add(boxMesh(0.055, 0.14, 0.075, rubber, 0, -0.09, 0.08, 0.15));
      root.add(boxMesh(0.035, 0.09, 0.018, cream, 0, 0.15, 0.085));
      root.add(boxMesh(0.09, 0.035, 0.018, cream, 0, 0.15, 0.085));
      putMuzzle(-0.75, 0.035);
      break;
    }
    case 'bonesaw': {
      root.add(zCylMesh(0.033, 0.03, 0.28, woodDark, 0, 0.05, -0.04, 6));
      root.add(boxMesh(0.06, 0.09, 0.08, metal, 0, 0.06, -0.22));
      root.add(boxMesh(0.02, 0.18, 0.55, metalLight, 0, 0.055, -0.52));
      for (let i = 0; i < 8; i++) {
        root.add(boxMesh(0.025, 0.065, 0.047, metal, 0, 0.14, -0.29 - i * 0.061, 0, 0, 0.3));
      }
      root.add(boxMesh(0.06, 0.13, 0.055, wood, 0, 0.0, 0.13));
      putMuzzle(-0.8, 0.07);
      break;
    }
    case 'sniper': {
      root.add(boxMesh(0.075, 0.1, 0.45, wood, 0, 0.015, 0.2));
      root.add(boxMesh(0.08, 0.085, 0.32, metalDark, 0, 0.05, -0.1));
      root.add(zCylMesh(0.022, 0.025, 0.86, metal, 0, 0.075, -0.57, 8));
      root.add(zCylMesh(0.035, 0.03, 0.11, metalDark, 0, 0.075, -0.96, 8));
      root.add(zCylMesh(0.052, 0.055, 0.32, metal, 0, 0.2, -0.32, 8));
      root.add(zCylMesh(0.062, 0.052, 0.05, metalDark, 0, 0.2, -0.48, 8));
      root.add(mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.02, 8), basicMat(0x8fcddb), 0, 0.2, -0.155, Math.PI / 2));
      root.add(boxMesh(0.03, 0.09, 0.2, metalDark, 0, 0.14, -0.2));
      root.add(boxMesh(0.035, 0.02, 0.3, wood, 0, 0.05, 0.3));
      root.add(boxMesh(0.06, 0.12, 0.075, rubber, 0, -0.06, 0.1, 0.15));
      putMuzzle(-1.04, 0.075);
      break;
    }
    case 'smg': {
      root.add(boxMesh(0.075, 0.1, 0.32, metalDark, 0, 0.06, -0.1));
      root.add(boxMesh(0.08, 0.035, 0.33, metal, 0, 0.115, -0.1));
      root.add(zCylMesh(0.022, 0.025, 0.28, metal, 0, 0.08, -0.39, 7));
      root.add(boxMesh(0.05, 0.22, 0.09, metalDark, 0, -0.04, -0.02, 0.25));
      root.add(boxMesh(0.055, 0.14, 0.07, rubber, 0, -0.1, 0.07, 0.15));
      root.add(boxMesh(0.055, 0.045, 0.15, metal, 0.015, -0.02, -0.15));
      putMuzzle(-0.55, 0.08);
      break;
    }
    case 'kukri': {
      root.add(zCylMesh(0.033, 0.032, 0.22, woodDark, 0, 0.03, 0.03, 6));
      root.add(boxMesh(0.05, 0.06, 0.14, metalDark, 0, 0.03, -0.13));
      const blade = new THREE.CylinderGeometry(0.13, 0.02, 0.46, 3);
      const bladeMesh = mesh(blade, metal, 0, 0.075, -0.34, Math.PI / 2, 0, 0.06);
      bladeMesh.scale.set(1, 0.22, 1);
      root.add(bladeMesh);
      root.add(boxMesh(0.035, 0.04, 0.23, metalLight, 0, 0.09, -0.45));
      putMuzzle(-0.6, 0.07);
      break;
    }
    case 'revolver': {
      root.add(zCylMesh(0.023, 0.026, 0.4, metalDark, 0, 0.085, -0.28, 8));
      root.add(zCylMesh(0.075, 0.075, 0.14, metal, 0, 0.075, -0.045, 8));
      root.add(boxMesh(0.09, 0.075, 0.18, metal, 0, 0.065, 0.02));
      root.add(boxMesh(0.075, 0.17, 0.09, woodDark, 0, -0.03, 0.1, 0.22));
      root.add(boxMesh(0.05, 0.07, 0.07, metalDark, 0, 0.035, -0.02));
      root.add(boxMesh(0.018, 0.06, 0.055, metalLight, 0, 0.135, 0.0));
      putMuzzle(-0.49, 0.085);
      break;
    }
    case 'sapper': {
      root.add(boxMesh(0.16, 0.14, 0.23, metal, 0, 0.02, 0));
      root.add(boxMesh(0.17, 0.045, 0.24, teamDark, 0, 0.11, 0));
      root.add(boxMesh(0.11, 0.05, 0.12, metalDark, 0, 0.155, 0));
      root.add(zCylMesh(0.012, 0.012, 0.22, metalLight, 0.06, 0.22, 0.02, 5));
      root.add(mesh(new THREE.SphereGeometry(0.035, 6, 4), basicMat(0xff6b66), 0.06, 0.34, 0.02));
      root.add(boxMesh(0.11, 0.06, 0.03, basicMat(teamColor), 0, 0.03, -0.125));
      root.add(boxMesh(0.12, 0.03, 0.09, metalDark, -0.07, -0.055, 0.02));
      root.add(boxMesh(0.03, 0.09, 0.03, metalDark, 0.07, -0.03, 0.0));
      putMuzzle(0, 0.03);
      break;
    }
    case 'knife': {
      root.add(zCylMesh(0.034, 0.032, 0.2, rubber, 0, 0.045, 0.02, 6));
      root.add(boxMesh(0.085, 0.035, 0.05, metalDark, 0, 0.045, -0.095));
      const blade = new THREE.CylinderGeometry(0.045, 0.01, 0.42, 3);
      const bm = mesh(blade, metalLight, 0, 0.05, -0.31, Math.PI / 2);
      bm.scale.set(1, 0.22, 1);
      root.add(bm);
      root.add(boxMesh(0.022, 0.012, 0.22, basicMat(0xffffff), 0, 0.055, -0.3));
      putMuzzle(-0.53, 0.05);
      break;
    }
    case 'wrench': {
      root.add(zCylMesh(0.032, 0.03, 0.62, metal, 0, 0.045, -0.19, 7));
      root.add(zCylMesh(0.04, 0.036, 0.13, woodDark, 0, 0.045, 0.16, 7));
      root.add(boxMesh(0.26, 0.13, 0.08, metalLight, 0, 0.045, -0.57));
      root.add(boxMesh(0.09, 0.18, 0.08, metalLight, -0.11, 0.045, -0.57));
      root.add(boxMesh(0.09, 0.18, 0.08, metalLight, 0.11, 0.045, -0.57));
      root.add(boxMesh(0.11, 0.13, 0.08, metal, 0, 0.045, -0.57));
      putMuzzle(-0.66, 0.045);
      break;
    }
    default: {
      root.add(boxMesh(0.08, 0.08, 0.3, metalDark, 0, 0.06, -0.1));
      putMuzzle(-0.26, 0.06);
      break;
    }
  }

  if (!root.userData.muzzle) {
    const m = new THREE.Object3D();
    m.position.set(0, muzzleY, muzzleZ);
    root.add(m);
    root.userData.muzzle = m;
  }
  return root;
}

// ---------------------------------------------------------------------------
// Character
// ---------------------------------------------------------------------------

const SKIN = 0xc9a17c;
const SKIN_DARK = 0xad8563;
const PANTS = 0x3e3a35;
const BOOT = 0x2b2622;

export class CharacterModel {
  constructor(className = 'soldier', teamKey = 'blue') {
    this.root = new THREE.Group();
    this.root.name = 'character';
    this.visual = new THREE.Group();
    this.root.add(this.visual);
    this.phase = 0;
    this.moveBlend = 0;
    this.swing = 0;
    this.recoil = 0;
    this.lastClass = className;
    this.lastTeam = teamKey;
    this.lastWeapon = 'bat';
    this.dead = false;
    this.uber = false;
    this.legL = null;
    this.legR = null;
    this.armL = null;
    this.armR = null;
    this.headGroup = null;
    this.weaponGroup = null;
    this.aura = null;
    this.body = null;
    this.setAppearance(className, teamKey);
    this.setWeapon('bat');
  }

  setAppearance(className, teamKey) {
    const oldWeapon = this.lastWeapon;
    this.lastClass = className;
    this.lastTeam = teamKey;
    // Remove and dispose the previous body (materials stay cached and shared).
    disposeTree(this.visual);
    this.visual.clear();
    this.weaponGroup = null;
    this.legL = null; this.legR = null; this.armL = null; this.armR = null;
    this.headGroup = null; this.torsoGroup = null; this.aura = null;
    const c = CLASSES[className];
    const team = TEAMS[teamKey];
    const teamHex = team.color;
    const root = this.visual;

    const teamMat = stdMat(teamHex);
    const teamDarkMat = stdMat(shade(teamHex, 0.62));
    const teamLightMat = stdMat(shade(teamHex, 1.18));
    const skinMat = stdMat(SKIN);
    const skinDarkMat = stdMat(SKIN_DARK);
    const pantsMat = stdMat(PANTS);
    const bootMat = stdMat(BOOT);
    const darkMat = stdMat(0x242729);
    const metalMat = stdMat(0x5b615f);
    const metalLightMat = stdMat(0x8b908c);
    const metalDarkMat = stdMat(0x303534);
    const woodMat = stdMat(PALETTE.wood);
    const woodDarkMat = stdMat(PALETTE.woodDark);
    const creamMat = stdMat(PALETTE.cream);
    const brassMat = stdMat(PALETTE.brass);
    const yellowMat = stdMat(PALETTE.yellow);
    const orangeMat = stdMat(PALETTE.orange);
    const blackMat = stdMat(PALETTE.black);
    const glowTeamMat = basicMat(teamHex);
    const glowWarmMat = basicMat(0xffb35c);

    const width = className === 'heavy' ? 1.25 : className === 'scout' ? 0.9 : 1.0;
    const height = className === 'heavy' ? 1.06 : className === 'scout' ? 0.96 : 1.0;
    const bodyScale = addGroup(root);
    bodyScale.scale.set(width, height, width);
    this.bodyScale = bodyScale;

    // legs: pivots at the hips for walk animation
    this.legL = addGroup(bodyScale);
    this.legL.position.set(-0.135, 0.86, 0);
    this.legR = addGroup(bodyScale);
    this.legR.position.set(0.135, 0.86, 0);
    for (const [legGroup, mat] of [[this.legL, pantsMat], [this.legR, pantsMat]]) {
      legGroup.add(boxMesh(0.18, 0.46, 0.2, mat, 0, -0.23, 0));
      legGroup.add(boxMesh(0.17, 0.36, 0.18, mat, 0, -0.62, 0.01));
      legGroup.add(boxMesh(0.2, 0.15, 0.3, bootMat, 0, -0.815, -0.045));
      legGroup.add(boxMesh(0.205, 0.06, 0.31, woodDarkMat, 0, -0.75, -0.045));
    }

    // hips
    bodyScale.add(boxMesh(0.44, 0.16, 0.25, pantsMat, 0, 0.9, 0));

    // torso: a four-sided tapered cylinder reads as a chunky, faceted T-shirt
    const torsoGroup = addGroup(bodyScale);
    torsoGroup.position.y = 1.2;
    const torsoGeo = new THREE.CylinderGeometry(0.31, 0.22, 0.6, 4);
    torsoGeo.rotateY(Math.PI / 4);
    const torso = mesh(torsoGeo, teamMat, 0, 0, 0);
    torso.scale.z = 0.55;
    torsoGroup.add(torso);
    // collar and hem
    torsoGroup.add(boxMesh(0.28, 0.05, 0.16, teamDarkMat, 0, 0.29, 0));
    torsoGroup.add(boxMesh(0.39, 0.06, 0.2, teamDarkMat, 0, -0.28, 0));
    this.torsoGroup = torsoGroup;

    // arms: pivots at the shoulders
    const armLen = 0.3;
    this.armL = addGroup(bodyScale);
    this.armL.position.set(-0.36, 1.4, 0);
    this.armR = addGroup(bodyScale);
    this.armR.position.set(0.36, 1.4, 0);
    for (const [armGroup, side] of [[this.armL, -1], [this.armR, 1]]) {
      // short sleeve
      const sleeve = addGroup(armGroup);
      sleeve.add(yCylMesh(0.09, 0.1, 0.24, teamMat, 0, -0.11, 0, 6));
      sleeve.rotation.z = -side * 0.16;
      // exposed forearm
      const forearm = addGroup(armGroup);
      forearm.position.y = -0.25;
      forearm.rotation.z = -side * 0.1;
      forearm.add(yCylMesh(0.07, 0.078, 0.25, skinMat, 0, -0.12, 0, 6));
      forearm.add(boxMesh(0.16, 0.15, 0.18, skinMat, 0, -0.27, -0.03));
      if (className === 'heavy') {
        // thick wrists and a knuckle guard
        forearm.add(boxMesh(0.18, 0.08, 0.19, darkMat, 0, -0.27, -0.05));
      }
      if (className === 'medic' || className === 'engineer' || className === 'pyro') {
        forearm.add(boxMesh(0.165, 0.13, 0.185, className === 'medic' ? creamMat : darkMat, 0, -0.26, -0.035));
      }
    }
    this.armL.rotation.x = 1.0;
    this.armR.rotation.x = 1.15;
    this.armL.rotation.z = 0.2;
    this.armR.rotation.z = -0.2;
    this.armBase = { lx: 1.0, rx: 1.15, lz: 0.2, rz: -0.2 };

    // neck and head
    bodyScale.add(boxMesh(0.16, 0.13, 0.16, skinDarkMat, 0, 1.52, 0));
    this.headGroup = addGroup(bodyScale);
    this.headGroup.position.set(0, 1.68, -0.005);
    const headGeo = new THREE.IcosahedronGeometry(0.2, 1);
    headGeo.scale(0.94, 1.1, 0.96);
    const head = mesh(headGeo, skinMat, 0, 0, 0);
    this.headGroup.add(head);
    // jaw, nose, ears
    this.headGroup.add(boxMesh(0.15, 0.11, 0.14, skinMat, 0, -0.13, -0.018));
    this.headGroup.add(boxMesh(0.04, 0.07, 0.09, skinMat, 0, -0.01, -0.205));
    this.headGroup.add(boxMesh(0.035, 0.08, 0.05, skinDarkMat, -0.2, -0.01, 0));
    this.headGroup.add(boxMesh(0.035, 0.08, 0.05, skinDarkMat, 0.2, -0.01, 0));
    addEyes(this.headGroup, className, blackMat, metalLightMat, glowTeamMat, teamMat, teamDarkMat);

    // team patch on the left sleeve to make team affiliation readable from all angles
    bodyScale.add(boxMesh(0.07, 0.13, 0.03, teamLightMat, -0.44, 1.37, -0.03));

    // class silhouette gear
    addClassGear(this.headGroup, torsoGroup, bodyScale, className, {
      teamMat, teamDarkMat, teamLightMat, skinMat, skinDarkMat, pantsMat, bootMat, darkMat,
      metalMat, metalLightMat, metalDarkMat, woodMat, woodDarkMat, creamMat, brassMat,
      yellowMat, orangeMat, blackMat, glowTeamMat, glowWarmMat,
    });

    // aura for Medics and uber targets
    this.aura = mesh(new THREE.TorusGeometry(0.4, 0.025, 4, 14), basicMat(teamHex, 0.5), 0, 0.12, 0, Math.PI / 2);
    this.aura.visible = false;
    this.aura.castShadow = false;
    root.add(this.aura);

    // reattach weapon
    this.setWeapon(oldWeapon);
  }

  setWeapon(id) {
    this.lastWeapon = id;
    if (this.weaponGroup) {
      this.visual.remove(this.weaponGroup);
      disposeTree(this.weaponGroup);
      this.weaponGroup = null;
    }
    const team = TEAMS[this.lastTeam];
    const model = createWeaponModel(id, { forViewModel: false, teamColor: team.color });
    model.scale.setScalar(0.86);
    // Hand-held placement: right hand height, pointing forward.
    let hold = [0.22, 1.06, -0.34];
    let rot = [0.02, 0.0, 0.0];
    if (id === 'sniper') hold = [0.26, 1.0, -0.3];
    if (id === 'rocket' || id === 'minigun' || id === 'flame' || id === 'medigun') hold = [0.26, 1.06, -0.28];
    if (id === 'bat' || id === 'bottle') { hold = [0.3, 1.1, -0.2]; rot = [0.35, 0.1, 0.15]; }
    if (id === 'shovel' || id === 'battleaxe' || id === 'bonesaw' || id === 'knife' || id === 'kukri' || id === 'sapper') { hold = [0.25, 1.0, -0.28]; }
    model.position.set(...hold);
    model.rotation.set(...rot);
    model.userData.basePos = model.position.clone();
    model.userData.baseRot = model.rotation.clone();
    this.visual.add(model);
    this.weaponGroup = model;
  }

  triggerSwing() {
    this.swing = 1;
  }

  triggerRecoil() {
    this.recoil = 1;
  }

  update(dt, anim = {}) {
    const speed = anim.speed ?? 0;
    const moving = anim.moving ?? (speed > 0.25);
    const targetBlend = moving ? 1 : 0;
    this.moveBlend += (targetBlend - this.moveBlend) * Math.min(1, dt * 10);
    this.phase += dt * (moving ? Math.max(3.5, speed * 1.1) : 0.8);
    if (this.legL && this.legR) {
      const amp = 0.62 * this.moveBlend;
      const s = Math.sin(this.phase);
      this.legL.rotation.x = s * amp;
      this.legR.rotation.x = -s * amp;
    }
    const swing = Math.max(0, this.swing);
    if (swing > 0) this.swing = Math.max(0, this.swing - dt * 3.6);
    const swingPhase = Math.sin((1 - this.swing) * Math.PI);
    if (this.armR) {
      const idle = Math.sin(this.phase * 1.0) * 0.03 * this.moveBlend;
      const swingArc = this.swing > 0 ? -Math.sin(this.swing * Math.PI) * 1.25 : 0;
      this.armR.rotation.x = this.armBase.rx + idle + swingArc;
      this.armL.rotation.x = this.armBase.lx - idle * 0.6;
    }
    if (this.weaponGroup) {
      const base = this.weaponGroup.userData.basePos;
      const baseRot = this.weaponGroup.userData.baseRot;
      this.weaponGroup.position.copy(base);
      this.weaponGroup.rotation.copy(baseRot);
      const bob = Math.sin(this.phase) * 0.012 * this.moveBlend;
      this.weaponGroup.position.y += bob;
      this.weaponGroup.position.z += Math.sin(this.phase * 0.5) * 0.01 * this.moveBlend;
      this.weaponGroup.rotation.x += -this.recoil * 0.08 + (this.swing > 0 ? Math.sin(this.swing * Math.PI) * 0.55 : 0);
      this.weaponGroup.position.z += -this.recoil * 0.035;
    }
    if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - dt * 9);
    if (this.headGroup) this.headGroup.rotation.x = (anim.pitch ?? 0) * -0.12;
    if (this.aura) {
      this.aura.visible = !!this.uber;
      if (this.uber) {
        this.aura.rotation.z += dt * 2.2;
        this.aura.position.y = 0.05 + Math.sin(this.phase * 3) * 0.05;
      }
    }
    if (this.visual) this.visual.position.y = Math.abs(Math.sin(this.phase)) * 0.022 * this.moveBlend;
  }

  dispose() {
    disposeTree(this.root);
  }
}

function addEyes(head, className, blackMat, metalLightMat, glowTeamMat, teamMat, teamDarkMat) {
  if (className === 'pyro') return;
  // small dark eye slots and eyebrows
  head.add(boxMesh(0.035, 0.025, 0.02, blackMat, -0.075, 0.035, -0.195));
  head.add(boxMesh(0.035, 0.025, 0.02, blackMat, 0.075, 0.035, -0.195));
  head.add(boxMesh(0.05, 0.012, 0.015, blackMat, -0.075, 0.07, -0.197));
  head.add(boxMesh(0.05, 0.012, 0.015, blackMat, 0.075, 0.07, -0.197));
}

function addClassGear(head, torso, body, className, m) {
  const {
    teamMat, teamDarkMat, teamLightMat, skinMat, skinDarkMat, pantsMat, bootMat, darkMat,
    metalMat, metalLightMat, metalDarkMat, woodMat, woodDarkMat, creamMat, brassMat,
    yellowMat, orangeMat, blackMat, glowTeamMat, glowWarmMat,
  } = m;

  switch (className) {
    case 'scout': {
      head.add(boxMesh(0.47, 0.13, 0.47, teamDarkMat, 0, 0.2, 0.0));
      head.add(boxMesh(0.4, 0.06, 0.2, teamMat, 0, 0.15, -0.26));
      head.add(boxMesh(0.09, 0.16, 0.12, teamMat, 0, 0.2, -0.24));
      // headset with a small mic boom
      head.add(mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.045, 8), darkMat, -0.22, 0.01, 0, 0, 0, Math.PI / 2));
      head.add(mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.045, 8), darkMat, 0.22, 0.01, 0, 0, 0, Math.PI / 2));
      head.add(boxMesh(0.025, 0.025, 0.24, darkMat, 0.22, -0.1, -0.14));
      // bandage across the cheek
      head.add(boxMesh(0.12, 0.035, 0.02, creamMat, 0.08, -0.11, -0.19));
      break;
    }
    case 'soldier': {
      // steel pot helmet with a shallow brim
      const dome = new THREE.SphereGeometry(0.235, 8, 4, 0, Math.PI * 2, 0, Math.PI * 0.55);
      head.add(mesh(dome, teamDarkMat, 0, 0.12, 0));
      head.add(boxMesh(0.5, 0.055, 0.52, teamMat, 0, 0.12, 0.0));
      head.add(boxMesh(0.19, 0.045, 0.08, teamLightMat, 0, 0.235, -0.02));
      // bandolier
      torso.add(boxMesh(0.55, 0.06, 0.08, woodDarkMat, 0, 0.04, -0.17, 0, 0, 0.58));
      torso.add(boxMesh(0.07, 0.1, 0.1, metalDarkMat, -0.14, -0.15, -0.17));
      torso.add(boxMesh(0.07, 0.1, 0.1, metalDarkMat, 0.07, -0.04, -0.17));
      torso.add(boxMesh(0.07, 0.1, 0.1, metalDarkMat, 0.21, 0.11, -0.17));
      break;
    }
    case 'pyro': {
      // gas mask: black snout, round glowing lenses, twin filters
      head.add(boxMesh(0.37, 0.24, 0.23, darkMat, 0, 0.0, -0.1));
      head.add(mesh(new THREE.CylinderGeometry(0.085, 0.11, 0.15, 6), blackMat, 0, -0.07, -0.3, Math.PI / 2));
      head.add(mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 8), blackMat, 0, -0.07, -0.385, Math.PI / 2));
      for (const side of [-1, 1]) {
        head.add(mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.045, 8), metalDarkMat, side * 0.285, -0.09, -0.12, 0, 0, Math.PI / 2));
        head.add(mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.055, 7), glowWarmMat, side * 0.13, 0.07, -0.223, Math.PI / 2));
        head.add(mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.03, 7), blackMat, side * 0.13, 0.07, -0.239, Math.PI / 2));
      }
      // fuel tanks on the back
      torso.add(yCylMesh(0.09, 0.09, 0.46, teamDarkMat, -0.16, 0.05, 0.26, 6));
      torso.add(yCylMesh(0.09, 0.09, 0.46, teamDarkMat, 0.16, 0.05, 0.26, 6));
      torso.add(yCylMesh(0.07, 0.07, 0.08, teamMat, -0.16, 0.0, 0.26, 6));
      torso.add(yCylMesh(0.07, 0.07, 0.08, teamMat, 0.16, 0.0, 0.26, 6));
      torso.add(boxMesh(0.36, 0.07, 0.08, metalDarkMat, 0, 0.29, 0.24));
      break;
    }
    case 'demoman': {
      // dark tam o' shanter
      head.add(mesh(new THREE.CylinderGeometry(0.29, 0.31, 0.12, 8), darkMat, 0, 0.22, 0.02));
      head.add(mesh(new THREE.SphereGeometry(0.16, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2), darkMat, 0, 0.27, 0.02));
      head.add(boxMesh(0.08, 0.06, 0.08, teamMat, 0, 0.37, 0.02));
      // eyepatch and strap
      head.add(boxMesh(0.1, 0.08, 0.025, blackMat, 0.075, 0.035, -0.203));
      head.add(boxMesh(0.42, 0.025, 0.02, blackMat, 0, 0.06, -0.2));
      // explosive bandolier
      torso.add(boxMesh(0.56, 0.08, 0.09, woodDarkMat, 0, 0.0, -0.17, 0, 0, -0.6));
      for (let i = 0; i < 4; i++) torso.add(boxMesh(0.07, 0.13, 0.09, metalDarkMat, -0.19 + i * 0.125, 0.11 - i * 0.075, -0.17));
      break;
    }
    case 'heavy': {
      // huge shoulders, bare arms, ammo belt, tiny head
      torso.scale.set(1.2, 1.05, 1.05);
      torso.add(boxMesh(0.6, 0.13, 0.13, brassMat, 0, -0.07, -0.19, 0, 0, -0.72));
      for (let i = 0; i < 6; i++) torso.add(boxMesh(0.055, 0.15, 0.14, metalDarkMat, -0.27 + i * 0.11, 0.13 - i * 0.08, -0.2));
      torso.add(boxMesh(0.16, 0.2, 0.06, metalDarkMat, 0, 0.12, 0.19));
      head.scale.set(0.92, 0.92, 0.92);
      head.add(boxMesh(0.38, 0.08, 0.38, teamDarkMat, 0, 0.215, 0.01));
      // stubble and a heavy brow
      head.add(boxMesh(0.18, 0.035, 0.03, darkMat, 0, 0.075, -0.19));
      head.add(boxMesh(0.2, 0.07, 0.05, darkMat, 0, -0.14, -0.16));
      break;
    }
    case 'engineer': {
      // yellow hard hat
      const dome = new THREE.SphereGeometry(0.23, 8, 4, 0, Math.PI * 2, 0, Math.PI * 0.52);
      head.add(mesh(dome, yellowMat, 0, 0.12, 0));
      head.add(boxMesh(0.5, 0.05, 0.5, yellowMat, 0, 0.12, 0));
      head.add(boxMesh(0.085, 0.06, 0.53, yellowMat, 0, 0.13, -0.02));
      // goggles
      for (const side of [-1, 1]) head.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.045, 7), metalDarkMat, side * 0.085, 0.035, -0.2, Math.PI / 2));
      head.add(boxMesh(0.045, 0.05, 0.02, glowWarmMat, -0.085, 0.035, -0.228));
      head.add(boxMesh(0.045, 0.05, 0.02, glowWarmMat, 0.085, 0.035, -0.228));
      // overall straps and tool belt
      torso.add(boxMesh(0.07, 0.55, 0.035, teamDarkMat, -0.18, 0.0, -0.18));
      torso.add(boxMesh(0.07, 0.55, 0.035, teamDarkMat, 0.18, 0.0, -0.18));
      torso.add(boxMesh(0.5, 0.09, 0.28, woodDarkMat, 0, -0.29, 0.0));
      torso.add(boxMesh(0.12, 0.16, 0.11, metalDarkMat, 0.26, -0.34, -0.03));
      torso.add(boxMesh(0.06, 0.06, 0.12, metalMat, -0.24, -0.32, -0.08));
      break;
    }
    case 'medic': {
      // glasses and medic cross
      head.add(boxMesh(0.21, 0.13, 0.03, creamMat, 0, 0.03, -0.185));
      for (const side of [-1, 1]) {
        head.add(boxMesh(0.075, 0.055, 0.025, metalDarkMat, side * 0.06, 0.04, -0.204));
        head.add(boxMesh(0.05, 0.035, 0.02, basicMat(0x94cdd8), side * 0.06, 0.04, -0.218));
      }
      torso.add(boxMesh(0.36, 0.42, 0.04, creamMat, 0, -0.07, -0.185));
      torso.add(boxMesh(0.11, 0.26, 0.035, teamMat, 0, -0.07, -0.212));
      torso.add(boxMesh(0.26, 0.11, 0.035, teamMat, 0, -0.07, -0.212));
      torso.add(boxMesh(0.36, 0.34, 0.16, creamMat, 0, -0.02, 0.22));
      torso.add(boxMesh(0.23, 0.07, 0.03, teamMat, 0, 0.06, 0.31));
      torso.add(boxMesh(0.07, 0.23, 0.03, teamMat, 0, 0.06, 0.31));
      break;
    }
    case 'sniper': {
      // wide-brim slouch hat
      head.add(mesh(new THREE.CylinderGeometry(0.44, 0.46, 0.055, 10), woodDarkMat, 0, 0.22, 0));
      const crown = new THREE.CylinderGeometry(0.19, 0.24, 0.22, 8);
      head.add(mesh(crown, woodMat, 0, 0.31, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.08, 8), woodDarkMat, -0.19, 0.32, 0.06, 0, 0, 0.45));
      // vest and bandolier
      torso.add(boxMesh(0.44, 0.32, 0.02, darkMat, 0, 0.01, -0.18));
      torso.add(boxMesh(0.58, 0.06, 0.07, woodDarkMat, 0, 0.02, -0.19, 0, 0, 0.65));
      torso.add(boxMesh(0.42, 0.24, 0.16, darkMat, 0, 0.0, 0.2));
      head.add(boxMesh(0.05, 0.08, 0.15, skinMat, 0.04, -0.21, -0.2));
      break;
    }
    case 'spy': {
      // balaclava with eye holes
      head.add(mesh(new THREE.IcosahedronGeometry(0.212, 1), darkMat, 0, 0.0, 0));
      head.children[head.children.length - 1].scale.set(0.96, 1.1, 0.96);
      head.add(boxMesh(0.36, 0.1, 0.05, teamDarkMat, 0, 0.06, -0.18));
      head.add(boxMesh(0.115, 0.055, 0.025, skinMat, -0.065, 0.055, -0.218));
      head.add(boxMesh(0.115, 0.055, 0.025, skinMat, 0.065, 0.055, -0.218));
      head.add(boxMesh(0.05, 0.03, 0.02, blackMat, -0.065, 0.055, -0.236));
      head.add(boxMesh(0.05, 0.03, 0.02, blackMat, 0.065, 0.055, -0.236));
      // suit lapels, shirt and tie
      torso.add(boxMesh(0.42, 0.54, 0.02, teamDarkMat, 0, 0.0, 0.0));
      torso.add(boxMesh(0.17, 0.42, 0.035, creamMat, 0, 0.04, -0.175));
      torso.add(boxMesh(0.055, 0.35, 0.04, teamMat, 0, 0.02, -0.2));
      torso.add(boxMesh(0.13, 0.18, 0.035, teamDarkMat, -0.19, 0.1, -0.176, 0, 0, -0.32));
      torso.add(boxMesh(0.13, 0.18, 0.035, teamDarkMat, 0.19, 0.1, -0.176, 0, 0, 0.32));
      // thin gloves
      body.add(boxMesh(0.16, 0.14, 0.15, creamMat, -0.45, 0.92, -0.1));
      break;
    }
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Engineer buildings
// ---------------------------------------------------------------------------

export class BuildingModel {
  constructor(type, teamKey, level = 1) {
    this.type = type;
    this.teamKey = teamKey;
    this.level = level;
    this.root = new THREE.Group();
    this.root.name = `building_${type}`;
    this.turret = null;
    this.barrels = [];
    this.rocketPod = null;
    this.glow = null;
    this.buildLevel(teamKey, level);
  }

  swapAppearance(teamKey, level) {
    this.teamKey = teamKey;
    this.level = level;
    this.root.clear();
    this.buildLevel(teamKey, level);
  }

  setLevel(level) {
    if (level === this.level) return;
    this.swapAppearance(this.teamKey, level);
  }

  buildLevel(teamKey, level) {
    const teamHex = TEAMS[teamKey].color;
    const teamMat = stdMat(teamHex);
    const teamDark = stdMat(shade(teamHex, 0.62));
    const metal = stdMat(PALETTE.metal);
    const metalDark = stdMat(PALETTE.metalDark);
    const metalLight = stdMat(PALETTE.metalLight);
    const wood = stdMat(PALETTE.wood);
    const woodDark = stdMat(PALETTE.woodDark);
    const glow = basicMat(teamHex);
    const warm = basicMat(0xffc56e);
    const root = this.root;
    const s = 1 + (level - 1) * 0.09;
    const body = addGroup(root);
    body.scale.setScalar(s);

    if (this.type === 'sentry') {
      // tripod
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const leg = boxMesh(0.1, 0.05, 0.48, metalDark, Math.cos(a) * 0.17, 0.08, Math.sin(a) * 0.17, 0.48);
        leg.rotation.y = a;
        body.add(leg);
        body.add(boxMesh(0.14, 0.07, 0.1, metal, Math.cos(a) * 0.32, 0.02, Math.sin(a) * 0.32));
      }
      // waist and body
      body.add(yCylMesh(0.14, 0.2, 0.18, metalDark, 0, 0.22, 0, 8));
      this.turret = addGroup(body);
      this.turret.position.y = 0.36;
      this.turret.add(boxMesh(0.42, 0.28, 0.34, metal, 0, 0.14, 0));
      this.turret.add(boxMesh(0.35, 0.09, 0.37, teamMat, 0, 0.28, 0));
      this.turret.add(boxMesh(0.3, 0.16, 0.04, teamDark, 0, 0.14, -0.183));
      this.turret.add(boxMesh(0.09, 0.1, 0.07, glow, 0, 0.27, -0.16));
      // barrel cluster
      const gun = addGroup(this.turret);
      gun.position.set(0, 0.16, -0.14);
      this.barrels = [];
      const nBarrels = level >= 2 ? 4 : 2;
      for (let i = 0; i < nBarrels; i++) {
        const x = (i - (nBarrels - 1) / 2) * 0.1;
        const b = zCylMesh(0.04, 0.05, 0.55, metalDark, x, 0, -0.28, 7);
        gun.add(b);
        this.barrels.push(b);
      }
      gun.add(boxMesh(0.29, 0.17, 0.16, metalLight, 0, 0, 0.0));
      if (level >= 3) {
        this.rocketPod = addGroup(this.turret);
        this.rocketPod.position.set(0.34, 0.18, -0.02);
        const pod = zCylMesh(0.1, 0.1, 0.36, teamDark, 0, 0, -0.14, 8);
        this.rocketPod.add(pod);
        this.rocketPod.add(zCylMesh(0.065, 0.08, 0.06, metalDark, 0, 0, -0.34, 8));
      }
      // antenna
      body.add(yCylMesh(0.012, 0.012, 0.28, metalDark, -0.2, 0.65, 0.05, 5));
      body.add(mesh(new THREE.SphereGeometry(0.035, 6, 4), warm, -0.2, 0.8, 0.05));
    } else if (this.type === 'dispenser') {
      body.add(boxMesh(0.7, 0.34, 0.62, metalDark, 0, 0.17, 0));
      body.add(boxMesh(0.54, 0.62, 0.45, metal, 0, 0.63, 0));
      body.add(boxMesh(0.56, 0.09, 0.47, teamMat, 0, 0.83, 0));
      body.add(boxMesh(0.62, 0.07, 0.54, wood, 0, 0.36, 0));
      body.add(yCylMesh(0.13, 0.13, 0.36, teamDark, -0.16, 0.74, 0.16, 8));
      body.add(yCylMesh(0.13, 0.13, 0.36, teamDark, 0.16, 0.74, 0.16, 8));
      body.add(boxMesh(0.35, 0.18, 0.08, basicMat(0xffc56e), 0, 0.64, -0.26));
      body.add(boxMesh(0.42, 0.06, 0.07, metalLight, 0, 0.56, -0.25));
      // a small plate with a team glow
      body.add(boxMesh(0.22, 0.13, 0.03, glow, -0.22, 0.53, -0.243));
    } else if (this.type === 'tele_entrance' || this.type === 'tele_exit') {
      body.add(yCylMesh(0.56, 0.64, 0.12, metalDark, 0, 0.06, 0, 10));
      const pad = mesh(new THREE.CylinderGeometry(0.48, 0.5, 0.06, 10), teamDark, 0, 0.15, 0);
      body.add(pad);
      body.add(mesh(new THREE.TorusGeometry(0.4, 0.045, 4, 14), glow, 0, 0.19, 0, Math.PI / 2));
      body.add(mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.02, 10), metal, 0, 0.19, 0));
      if (this.type === 'tele_exit') {
        for (const side of [-1, 1]) {
          body.add(boxMesh(0.1, 1.5, 0.1, metal, side * 0.52, 0.82, 0.2));
        }
        body.add(boxMesh(1.15, 0.11, 0.12, teamMat, 0, 1.56, 0.2));
        body.add(boxMesh(0.16, 0.86, 0.04, glow, 0, 0.8, 0.125));
        body.add(mesh(new THREE.TorusGeometry(0.24, 0.035, 4, 10), glow, 0, 0.86, 0.11, 0));
      } else {
        // entrance has a small side console
        body.add(boxMesh(0.22, 0.44, 0.26, metal, 0.66, 0.35, 0.12));
        body.add(boxMesh(0.15, 0.1, 0.24, teamMat, 0.66, 0.54, 0.12));
        body.add(boxMesh(0.06, 0.06, 0.05, glow, 0.66, 0.4, -0.015));
      }
    }
    this.glow = glow;
  }
}

// ---------------------------------------------------------------------------
// Flags and pickups
// ---------------------------------------------------------------------------

export function createFlagModel(teamKey) {
  const root = new THREE.Group();
  const team = TEAMS[teamKey];
  const mat = stdMat(team.color);
  const dark = stdMat(shade(team.color, 0.62));
  const metal = stdMat(PALETTE.metal);
  const light = stdMat(PALETTE.cream);
  const glow = basicMat(team.color, 0.5);
  root.add(boxMesh(0.48, 0.34, 0.16, mat, 0, 0.34, 0));
  root.add(boxMesh(0.52, 0.05, 0.2, dark, 0, 0.53, 0));
  root.add(boxMesh(0.28, 0.05, 0.18, light, 0, 0.3, -0.085));
  root.add(boxMesh(0.1, 0.035, 0.19, light, 0, 0.33, -0.085));
  root.add(mesh(new THREE.TorusGeometry(0.1, 0.026, 4, 8, Math.PI), metal, 0, 0.52, 0));
  const ring = mesh(new THREE.TorusGeometry(0.48, 0.025, 4, 18), glow, 0, 0.06, 0, Math.PI / 2);
  ring.castShadow = false;
  root.add(ring);
  root.userData.ring = ring;
  root.userData.teamKey = teamKey;
  return root;
}

export function createPickupModel(kind, size = 'small') {
  const root = new THREE.Group();
  const scale = size === 'small' ? 0.7 : size === 'medium' ? 0.9 : 1.15;
  if (kind === 'health') {
    const white = stdMat(0xe6dfd2);
    const red = stdMat(0xbf473c);
    root.add(boxMesh(0.42, 0.3, 0.34, white, 0, 0.28, 0));
    root.add(boxMesh(0.44, 0.06, 0.36, stdMat(0xc9bfae), 0, 0.13, 0));
    root.add(boxMesh(0.22, 0.05, 0.355, red, 0, 0.3, -0.001));
    root.add(boxMesh(0.08, 0.2, 0.355, red, 0, 0.3, -0.002));
    const glow = mesh(new THREE.TorusGeometry(0.36, 0.02, 3, 14), basicMat(0xff8670, 0.45), 0, 0.05, 0, Math.PI / 2);
    glow.castShadow = false;
    root.add(glow);
    root.userData.glow = glow;
  } else {
    const olive = stdMat(0x5f6646);
    const dark = stdMat(0x3c4032);
    const brass = stdMat(PALETTE.brass);
    root.add(boxMesh(0.46, 0.28, 0.34, olive, 0, 0.25, 0));
    root.add(boxMesh(0.48, 0.07, 0.36, dark, 0, 0.4, 0));
    root.add(boxMesh(0.48, 0.05, 0.36, dark, 0, 0.11, 0));
    for (let i = 0; i < 3; i++) {
      const b = yCylMesh(0.035, 0.05, 0.19, brass, -0.12 + i * 0.12, 0.42, -0.02, 6);
      b.rotation.x = -0.35;
      root.add(b);
    }
    root.add(boxMesh(0.32, 0.025, 0.05, brass, 0, 0.29, -0.18));
    const glow = mesh(new THREE.TorusGeometry(0.36, 0.02, 3, 14), basicMat(0xd6c36b, 0.4), 0, 0.05, 0, Math.PI / 2);
    glow.castShadow = false;
    root.add(glow);
    root.userData.glow = glow;
  }
  root.scale.setScalar(scale);
  root.userData.kind = kind;
  root.userData.size = size;
  return root;
}

export function createIntelMarkerModel(teamKey) {
  const root = new THREE.Group();
  const ring = mesh(new THREE.TorusGeometry(0.9, 0.035, 4, 24), basicMat(TEAMS[teamKey].color, 0.55), 0, 0.05, 0, Math.PI / 2);
  ring.castShadow = false;
  root.add(ring);
  const beam = mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 5), basicMat(TEAMS[teamKey].color, 0.35), 0, 0.75, 0);
  beam.castShadow = false;
  root.add(beam);
  root.userData.ring = ring;
  return root;
}

export function disposeObject(obj) {
  disposeTree(obj);
}
