/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Ombres.js , passe d'ombre portée : coupure, pose et lecture
 * ============================================================================
 *
 * Rôle : couper la passe d'ombre sans détruire sa carte, poser ou lire l'état d'ombre d'une lumière selon
 * le moteur.
 *
 * Dépendances : la lumière et le moteur en arguments.
 * ⚠️ Détruire la carte d'ombre sous le moteur unifié fige l'écran : on pose `intensity`, on ne libère rien.
 *
 * ==========================================================================*/


/**
 * Arrête (ou rétablit) la PASSE d'ombre d'une lumière, moteur unifié.
 *
 * ⚠️⚠️ `shadow.intensity = 0` n'éteint que l'ÉCLAIRAGE par la carte : la carte,
 * elle, est toujours rendue , tout le graphe de scène resoumis avec un matériau
 * de substitution, un objet de rendu de plus par tuile. Mesuré
 * sur Vésone : ~35 % du raffinement, et deux fois plus d'images de plus de
 * 50 ms. « Désactiver les ombrages » doit donc couper la passe.
 *
 * ⚠️ UN ACCESSEUR SUR L'INSTANCE, pas un test à chaque écriture : plus de
 * quinze endroits écrivent `needsUpdate` , `LightDrag`, `LightsManager`,
 * `ModelLoader`, la boucle , et `ombreSuitLesBascules` ou `lightMoved` le
 * relèvent à chaque tuile. Les router un par un serait la liste parallèle que
 * ce dépôt paie régulièrement ; ici une écriture pendant la coupure est
 * simplement ignorée. `ShadowNode.updateBefore` sort alors AVANT `updateShadow`
 * (`shadow.needsUpdate || shadow.autoUpdate`), sans rien détruire : détruire la
 * carte gèlerait l'écran.
 *
 * Au rétablissement, un rendu est demandé, la carte étant périmée.
 */
export function couperPasseOmbre(shadow, coupee) {
    if (!shadow) return;
    if (!shadow.__passeAccesseurs) {
        let nu = shadow.needsUpdate === true, au = shadow.autoUpdate !== false;
        // La carte a-t-elle ete rendue au moins une fois ? `updateRenderTarget`
        // incremente la version de sa texture de profondeur a la realisation de la
        // cible (0 -> 2) : tant qu'elle vaut 0, aucun rendu n'a eu lieu.
        const realisee = () => (shadow.map?.depthTexture?.version ?? 0) > 0;
        // Coupure differee : on la prononce des que la carte est realisee.
        const echeance = () => {
            if (shadow.__coupureEnAttente && realisee()) {
                shadow.__coupureEnAttente = false;
                shadow.__passeCoupee = true;
            }
        };
        Object.defineProperty(shadow, 'needsUpdate', { configurable: true,
            get() { echeance(); return shadow.__coupureEnAttente ? true : (shadow.__passeCoupee ? false : nu); },
            set(v) { if (!shadow.__passeCoupee) nu = v; } });
        Object.defineProperty(shadow, 'autoUpdate', { configurable: true,
            get() { return shadow.__passeCoupee ? false : au; },
            set(v) { au = v; } });
        shadow.__realisee = realisee;
        shadow.__passeAccesseurs = true;
    }
    if (!coupee) shadow.__coupureEnAttente = false;
    if (coupee && !shadow.__passeCoupee && !shadow.__realisee()) {
        // ⚠️⚠️ NE JAMAIS COUPER UNE PASSE QUI N'A PAS ENCORE RENDU UNE FOIS.
        // Les materiaux lient la texture de profondeur des la compilation de
        // leur noeud d'ombre, meme ombres eteintes : elle est donc DEJA
        // initialisee quand la cible est realisee. Si ce premier rendu n'a lieu
        // qu'a l'allumage (« Ombre », « Grille et ombre »), `updateRenderTarget`
        // incremente sa version, `Textures.updateTexture` la detruit et la
        // recree, et les liaisons deja batiees soumettent une texture detruite :
        // l'ecran se fige (Destroyed texture "ShadowDepthTexture", puis repli
        // WebGL). Course, donc intermittente ; mesuree sur « vase » (78) : 4
        // echecs sur 5 sans rendu prealable, 0 sur 5 avec. On laisse donc la
        // passe tourner jusqu'a son premier rendu (quelques images), puis on la
        // coupe.
        shadow.__coupureEnAttente = true;
        return;
    }
    if (shadow.__passeCoupee === coupee) return;
    shadow.__passeCoupee = coupee;
    if (!coupee) shadow.needsUpdate = true;
}

/**
 * Allume ou éteint l'ombre portée d'une lumière, SANS jamais détruire son nœud.
 *
 * ⚠️⚠️ POURQUOI CETTE FONCTION EXISTE. Sous le moteur unifié, poser
 * `light.castShadow = false` DÉTRUIT le nœud d'ombre. `AnalyticLightNode.setup`
 * fait, lignes 45330-45336 de `three.webgpu.js` :
 *
 *     if ( this.light.castShadow ) {
 *         if ( builder.object.receiveShadow ) this.setupShadow( builder );
 *     } else if ( this.shadowNode !== null ) {
 *         this.shadowNode.dispose();     // -> _reset() -> shadowMap = null
 *
 * Or le nœud reste inscrit dans les `updateBeforeNodes` du pipeline DÉJÀ bâti ,
 * `ShadowBaseNode` pose `updateBeforeType = NodeUpdateType.RENDER` dans son
 * constructeur. À l'image suivante, `ShadowNode.updateBefore` appelle
 * `updateShadow`, qui lit `shadowMap.depthTexture` SANS AUCUN GARDE. D'où
 * `Cannot read properties of null (reading 'depthTexture')`, et le gel.
 *
 * Ce défaut n'est corrigé ni en r184 ni sur la branche `dev`, et n'est signalé
 * nulle part dans le suivi d'incidents.
 *
 * ⚠️ C'EST UNE COURSE, et cela explique tout ce qui semblait incohérent :
 * basculer `castShadow` seul ne suffit pas, il faut qu'une RECONSTRUCTION de
 * matériau tombe pendant que la bascule est à faux. Sur un modèle léger elle
 * n'arrive presque jamais ; sur « peugeot », 15 326 tuiles en flux, elle arrive
 * sans cesse. C'est la variable que nos essais n'avaient jamais contrôlée.
 *
 * `shadow.intensity` est la sortie : le moteur unifié le lit comme UNIFORME ,
 * `reference('intensity', 'float', shadow)`, ligne 44385 , donc le changer ne
 * reconstruit rien et ne dispose rien.
 *
 * ⚠️ SOUS WEBGL, ON GARDE `castShadow`. Lui seul fait recompiler les shaders
 * avec `NUM_SHADOW_MAPS = 0`, ce qui supprime tout échantillonnage : c'est plus
 * économique qu'une intensité nulle, qui continue de rendre la carte. Le
 * comportement du chemin historique est donc inchangé, à l'octet près.
 *
 * @param {THREE.Light} light    la lumière concernée
 * @param {boolean}     actif    l'ombre portée doit-elle être visible ?
 * @param {object}      renderer le moteur, pour reconnaître le chemin unifié
 */
export function poserOmbrePortee(light, actif, renderer) {
    if (!light || light.castShadow === undefined) return;

    if (renderer?.isWebGPURenderer === true) {
        // Le nœud doit VIVRE : `castShadow` reste vrai quoi qu'il arrive.
        if (light.castShadow !== true) light.castShadow = true;
        if (light.shadow) {
            // Mémoriser l'intensité choisie, pour la rendre telle quelle.
            if (light.shadow.__intensiteVoulue === undefined) {
                light.shadow.__intensiteVoulue = light.shadow.intensity ?? 1;
            }
            const cible = actif ? light.shadow.__intensiteVoulue : 0;
            if (light.shadow.intensity !== cible) light.shadow.intensity = cible;
            couperPasseOmbre(light.shadow, !actif);
        }
        return;
    }

    if (light.castShadow !== actif) light.castShadow = actif;
}

/**
 * Lit l'INTENTION d'ombre portée, quel que soit le moteur.
 *
 * ⚠️⚠️ SOUS LE MOTEUR UNIFIÉ, `light.castShadow` NE DIT PLUS RIEN : il vaut
 * vrai en permanence, `poserOmbrePortee` le maintenant ainsi pour que le nœud
 * d'ombre survive. L'intention vit dans `shadow.intensity`.
 *
 * ⚠️ ET CE N'EST PAS THÉORIQUE, c'est un défaut de PERSISTANCE constaté :
 * `shadow.intensity` n'est enregistré NULLE PART dans `light_settings`, seul
 * `castShadow` l'est. Sous WebGPU, éteindre les ombres puis « Sauvegarder les
 * lumières » écrivait donc `castShadow: true`, et les ombres revenaient au
 * rechargement. Tout code qui LIT l'état pour l'enregistrer doit passer par
 * ici.
 *
 * Effet de bord précieux : les réglages deviennent PORTABLES entre les deux
 * moteurs. Un modèle calé sous WebGL s'affiche pareil sous WebGPU, et
 * réciproquement , ce qui ne serait pas vrai si chacun enregistrait son propre
 * mécanisme.
 *
 * @param {THREE.Light} light
 * @param {object}      renderer
 * @returns {boolean} l'ombre portée est-elle visible ?
 */
export function lireOmbrePortee(light, renderer) {
    if (!light || light.castShadow === undefined) return false;
    if (renderer?.isWebGPURenderer === true) {
        if (!light.shadow) return false;
        return (light.shadow.intensity ?? 0) > 0;
    }
    return light.castShadow === true;
}
