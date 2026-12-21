/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  shared/ClassementPbr.js , un GLB PBR conserve tel quel : le classement, cote navigateur
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  ⚠️⚠️ LA REGLE EST ECRITE DEUX FOIS, ICI ET DANS `django/uploads/glb_pbr.py`,
 *  et les deux doivent rendre LA MEME CHOSE sur le meme document. Le navigateur
 *  classe AVANT le transfert pour proposer le bon chemin d'import ; le serveur
 *  refait le classement et fait foi. Les fixtures de
 *  `django/uploads/tests/fixtures/glb_pbr/` sont lues par les DEUX bancs
 *  (`tests/coherence/glb_pbr.test.mjs` ici, `test_glb_pbr.py` la-bas) : toute
 *  modification de la regle se fait des deux cotes, puis se rejoue des deux.
 *
 *  Ce module ne lit que le bloc JSON du GLB, deja extrait par `statsGlb`
 *  (`import/analyse/gltf_stats.js`). Il n'a ni DOM ni dependance : il s'importe tel quel dans un
 *  test node.
 *
 *  LA REGLE, par materiau reference par au moins une primitive :
 *    - `pbr`           : une carte d'occlusion, de metal/rugosite ou d'emission,
 *                        ou une extension `KHR_materials_*` de rendu ;
 *    - `normale_seule` : une carte de normales et rien d'autre que la couleur ;
 *    - `couleur`       : au plus une couleur de base.
 *  Classement du document : `pbr` des qu'un materiau l'est ; sinon `incertain`
 *  s'il reste un `normale_seule` ; sinon `couleur_seule`.
 *
 *  ⚠️ LES FACTEURS SCALAIRES NE DECIDENT DE RIEN , voir le module Python.
 *  ⚠️ LES FACES SE COMPTENT RENDUES, instances comprises.
 * ==========================================================================*/

// Plafond du mode « conserve tel quel » , memes valeurs que le serveur, qui
// fait foi. Voir `glb_pbr.py` pour la mesure qui les justifie.
export const PLAFOND_FACES_RENDUES = 3_000_000;
// Les textures sont compressées au versement ; au-delà de ce volume, tuilage.
export const PLAFOND_TEXELS = 400_000_000;

export const EXTENSIONS_CONNUES = new Set([
  'KHR_draco_mesh_compression', 'KHR_texture_basisu', 'KHR_mesh_quantization',
  'KHR_meshopt_compression', 'EXT_meshopt_compression', 'EXT_mesh_gpu_instancing',
  'EXT_texture_webp', 'EXT_texture_avif', 'KHR_texture_transform',
  'KHR_lights_punctual', 'KHR_materials_variants', 'EXT_materials_bump',
  'KHR_binary_glTF',
  'KHR_materials_anisotropy', 'KHR_materials_clearcoat', 'KHR_materials_dispersion',
  'KHR_materials_emissive_strength', 'KHR_materials_ior', 'KHR_materials_iridescence',
  'KHR_materials_sheen', 'KHR_materials_specular', 'KHR_materials_transmission',
  'KHR_materials_unlit', 'KHR_materials_volume',
]);

export const EXTENSIONS_PBR = new Set([
  'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_clearcoat',
  'KHR_materials_sheen', 'KHR_materials_ior', 'KHR_materials_specular',
  'KHR_materials_emissive_strength', 'KHR_materials_iridescence',
  'KHR_materials_anisotropy', 'KHR_materials_dispersion',
]);

function _triangles(prim, accessors) {
  const mode = prim.mode === undefined ? 4 : prim.mode;
  if (mode !== 4 && mode !== 5 && mode !== 6) return 0;
  let idx = prim.indices;
  if (idx === undefined) idx = prim.attributes?.POSITION;
  if (idx === undefined || idx >= accessors.length) return 0;
  const n = Number(accessors[idx]?.count || 0);
  return mode === 4 ? Math.floor(n / 3) : Math.max(0, n - 2);
}

function _niveauMateriau(m) {
  const pbr = m.pbrMetallicRoughness || {};
  const signaux = {
    normale:        'normalTexture' in m,
    occlusion:      'occlusionTexture' in m,
    metal_rugosite: 'metallicRoughnessTexture' in pbr,
    emission:       'emissiveTexture' in m,
  };
  const extensions = Object.keys(m.extensions || {}).filter(k => EXTENSIONS_PBR.has(k)).sort();
  let niveau;
  if (extensions.length || signaux.occlusion || signaux.metal_rugosite || signaux.emission) niveau = 'pbr';
  else if (signaux.normale) niveau = 'normale_seule';
  else niveau = 'couleur';
  return [niveau, { ...signaux, extensions }];
}

function _instancesGpu(noeud, accessors) {
  const inst = noeud.extensions?.EXT_mesh_gpu_instancing;
  if (!inst) return 1;
  const attrs = inst.attributes || {};
  for (const cle of ['TRANSLATION', 'ROTATION', 'SCALE']) {
    if (cle in attrs && attrs[cle] < accessors.length) {
      return Math.max(1, Number(accessors[attrs[cle]]?.count || 1));
    }
  }
  return 1;
}

// Les noeuds racines RENDUS : ceux de la scene par defaut. Sans aucune scene,
// tout noeud qui n'est l'enfant de personne. Meme regle que `_racines` en Python.
function _racines(doc) {
  const scenes = doc.scenes || [];
  if (scenes.length) {
    let i = doc.scene ?? 0;
    if (!(i >= 0 && i < scenes.length)) i = 0;
    return [...(scenes[i].nodes || [])];
  }
  const noeuds = doc.nodes || [];
  const enfants = new Set();
  for (const n of noeuds) for (const c of (n.children || [])) enfants.add(c);
  return noeuds.map((_, i) => i).filter(i => !enfants.has(i));
}

/**
 * Classement d'un document glTF , memes cles que `glb_pbr.classer` en Python.
 */
export function classerGlb(doc) {
  const accessors = doc.accessors || [];
  const meshes = doc.meshes || [];
  const nodes = doc.nodes || [];
  const materials = doc.materials || [];

  const references = new Set();
  let sansMateriau = false;
  let facesUniques = 0;
  for (const mesh of meshes) {
    for (const prim of (mesh.primitives || [])) {
      facesUniques += _triangles(prim, accessors);
      if (prim.material !== undefined && prim.material < materials.length) references.add(prim.material);
      else sansMateriau = true;
    }
  }

  const compte = { pbr: 0, normale_seule: 0, couleur: sansMateriau ? 1 : 0 };
  const signaux = { normale: 0, occlusion: 0, metal_rugosite: 0, emission: 0, extensions: {} };
  for (const i of [...references].sort((a, b) => a - b)) {
    const [niveau, s] = _niveauMateriau(materials[i]);
    compte[niveau] += 1;
    for (const cle of ['normale', 'occlusion', 'metal_rugosite', 'emission']) if (s[cle]) signaux[cle] += 1;
    for (const ext of s.extensions) signaux.extensions[ext] = (signaux.extensions[ext] || 0) + 1;
  }

  let classement;
  if (compte.pbr) classement = 'pbr';
  else if (compte.normale_seule) classement = 'incertain';
  else classement = 'couleur_seule';

  const facesParMesh = meshes.map(m => (m.primitives || []).reduce((s, p) => s + _triangles(p, accessors), 0));
  let facesRendues = 0;
  let instances = 0;
  const pile = _racines(doc).map(r => [r, 0]);
  let vus = 0;
  while (pile.length && vus < 1_000_000) {
    const [i, prof] = pile.pop();
    vus++;
    if (i >= nodes.length || prof > 64) continue;
    const n = nodes[i];
    if (n.mesh !== undefined && n.mesh < meshes.length) {
      const k = _instancesGpu(n, accessors);
      instances += k;
      facesRendues += facesParMesh[n.mesh] * k;
    }
    for (const c of (n.children || [])) pile.push([c, prof + 1]);
  }

  const requises = doc.extensionsRequired || [];
  const externes = [];
  for (const coll of ['buffers', 'images']) {
    for (const e of (doc[coll] || [])) {
      const uri = String(e.uri || '');
      if (uri && !uri.startsWith('data:')) externes.push(uri);
    }
  }

  const asset = doc.asset || {};
  return {
    classement,
    materiaux: references.size + (sansMateriau ? 1 : 0),
    materiaux_pbr: compte.pbr,
    materiaux_normale_seule: compte.normale_seule,
    materiaux_couleur: compte.couleur,
    signaux,
    faces_uniques: facesUniques,
    faces_rendues: facesRendues,
    instances,
    extensions_requises_inconnues: requises.filter(e => !EXTENSIONS_CONNUES.has(e)).sort(),
    uris_externes: externes,
    animations: (doc.animations || []).length,
    generateur: String(asset.generator || ''),
    copyright: String(asset.copyright || ''),
  };
}

/**
 * Ce qui, dans ce classement, interdit de conserver le GLB tel quel. Les
 * cles sont des booleens , le MESSAGE est au serveur (`motifs_refus`), qui fait
 * foi ; le navigateur n'en fait qu'une proposition traduite.
 */
export function depassePlafond(stats, texels) {
  return {
    extensions: stats.extensions_requises_inconnues.length > 0,
    externes:   stats.uris_externes.length > 0,
    faces:      stats.faces_rendues > PLAFOND_FACES_RENDUES,
    texels:     (texels || 0) > PLAFOND_TEXELS,
  };
}

export function conservable(stats, texels) {
  return !Object.values(depassePlafond(stats, texels)).some(Boolean);
}
