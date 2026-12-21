/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * MATÉRIAU DE LA CARTE DE PROFONDEUR DE L'OCCLUSION.
 *
 * Écrit dans le canal rouge `1 / (1 + z)`, où `z` est la distance le long de
 * l'axe de visée. Ce codage fait de l'EFFACEMENT à zéro un « infiniment loin » :
 * une case de la carte qu'aucune géométrie ne couvre ne cache donc rien, sans
 * valeur sentinelle à inventer.
 *
 * ⚠️ VIT DANS LE FRAGMENT WEBGPU , il tire `three/tsl`. L'importer depuis le
 * tronc commun ferait entrer le système de nœuds dans le paquet de tous les
 * visiteurs (convention `renderer.__tegula*`, voir `RendererWebGPU.js`).
 *
 * ⚠️ `FrontSide`, COMME LA PLUPART DES TUILES : une face vue de dos ne cache
 * rien dans la carte. Pour une tuile en `DoubleSide`, c'est une sous-estimation
 * de l'occlusion, donc une erreur du bon côté : on charge un peu trop, on ne
 * troue jamais.
 */
import { MeshBasicNodeMaterial, NoBlending } from 'three/webgpu';
import { positionView, float, vec4 } from 'three/tsl';

export function creerMateriauProfondeurOcclusion() {
    const m = new MeshBasicNodeMaterial();
    const z = positionView.z.negate().max(0);
    // ⚠️ `outputNode`, ET NON `colorNode` : la valeur doit sortir TELLE QUELLE,
    // sans passer par l'éclairage ni par l'environnement de la scène. Avec
    // `colorNode`, la carte ressortait noire , rouge à zéro, alpha écrit.
    m.outputNode = vec4(float(1).div(z.add(1)), 0, 0, 1);
    // ⚠️ SANS MÉLANGE : la cible n'a qu'un canal, et le mélange ordinaire lit un
    // alpha qui n'y est pas. WebGPU refuse alors le pipeline, et la carte reste
    // vide sans qu'aucune exception ne le dise.
    m.blending = NoBlending;
    m.fog = false;
    m.lights = false;
    m.name = 'tegula-occlusion-profondeur';
    return m;
}
