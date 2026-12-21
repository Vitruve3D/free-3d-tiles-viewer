/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  FonduTSL.js , la trame qui mélange deux niveaux de détail
 *  Tegula , (c) 2026
 * ============================================================================
 *
 * Rôle : donner aux matériaux de tuiles un masque de pixels (une trame). Chaque
 * objet porte dans `userData.tegulaFondu` la part de ses pixels à dessiner :
 *  - absent ou 1 : tout est dessiné ;
 *  - de 0 à 1    : la tuile ARRIVE, une part croissante de la trame est dessinée ;
 *  - de 2 à 3    : la tuile PART, la part complémentaire (valeur - 2) est retirée.
 *
 * Dépendances : `three/tsl` , chargé sous le moteur unifié seulement.
 *
 * ⚠️ PAR `opacityNode`, JAMAIS `maskNode` : three.js bâtit pour ce dernier un
 *    nœud d'ombre par matériau, donc un graphe par tuile (mesuré, 1 254 contre
 *    7). L'opacité, elle, n'entre pas dans la passe d'ombre, qui garde ainsi la
 *    tuile entière.
 *
 * ⚠️ UN SEUL NŒUD POUR TOUTES LES TUILES : il est partagé par leurs matériaux et
 *    lit sa valeur sur l'OBJET, sinon chaque tuile ferait compiler un shader.
 *
 * ⚠️ UN MATÉRIAU À NŒUD FAIT RAFRAÎCHIR SA TUILE À CHAQUE IMAGE : three.js ne
 *    peut pas savoir si le nœud a changé. `ObservateurTrame` le lui dit, et une
 *    tuile immobile ne coûte rien de plus qu'avec un matériau ordinaire.
 * ==========================================================================*/

import { Fn, uniform, select, materialOpacity, interleavedGradientNoise, screenCoordinate } from 'three/tsl';
import { NodeMaterialObserver } from 'three/webgpu';
import { DECALAGE_DEPART } from '../core/Fondu.js';

let masque = null;

/** Construit une seule fois le masque partagé. */
function construireLeMasque() {
    const part = uniform(1).onObjectUpdate(({ object }) => object?.userData?.tegulaFondu ?? 1);
    const trame = interleavedGradientNoise(screenCoordinate.xy);
    const arrive = trame.lessThan(part);
    const reste = trame.greaterThanEqual(part.sub(DECALAGE_DEPART));
    masque = Fn(() => {
        select(part.lessThan(DECALAGE_DEPART), arrive, reste).not().discard();
        // L'opacité propre au matériau est rendue telle quelle (vitrages BIM).
        return materialOpacity;
    })();
}

/**
 * Décide si une tuile doit être rafraîchie. Le nœud de la trame ne compte pas :
 * seul un changement de la part de ses pixels à dessiner le demande.
 */
class ObservateurTrame extends NodeMaterialObserver {
    /** Y a-t-il un AUTRE nœud que la trame ? Appelée par le constructeur parent. */
    containsNode(builder) {
        const materiau = builder.material;
        const trame = materiau.opacityNode;
        materiau.opacityNode = null;
        try { return super.containsNode(builder); } finally { materiau.opacityNode = trame; }
    }

    /** La tuile est-elle dans l'état de son dernier dessin ? */
    equals(renderObject, ...reste) {
        // ⚠️ Le parent met sa mémoire à jour en comparant : toujours l'appeler.
        const inchangee = super.equals(renderObject, ...reste);
        const memoire = this.getRenderObjectData(renderObject);
        const part = renderObject.object.userData.tegulaFondu ?? 1;
        if (memoire.partDeTrame === part) return inchangee;
        memoire.partDeTrame = part;
        return false;
    }
}

// Une seule fonction pour toutes les tuiles : elle entre dans la clé de leur shader.
const creerObservateur = (builder) => new ObservateurTrame(builder);

/**
 * Pose la trame sur un matériau de tuile.
 *
 * @param {THREE.Material} materiau  matériau de la tuile, pas encore compilé
 */
export function poserLaTrame(materiau) {
    if (!masque) construireLeMasque();
    materiau.opacityNode = masque;
    // three.js recopie cette propriété sur le matériau à nœuds qu'il fabrique.
    materiau.setupObserver = creerObservateur;
}
