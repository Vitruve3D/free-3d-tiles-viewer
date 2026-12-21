/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  CompassGizmoJS - Compas 3D interactif pour scène Three.js
 *  Version JS pure, sans React (remplace CompassGizmo.jsx)
 *  Développé pour Tegula3D - © 2025 Tegula, Olivier Bigot
 * ============================================================================
 *  Description :
 *  --------------
 *  CompassGizmoJS est un widget de navigation compact et interactif affichant
 *  l'orientation de la caméra dans une scène Three.js. Il est conçu pour
 *  fonctionner avec les modèles géoréférencés en 3D Tiles.
 *
 *  Fonctionnalités :
 *   - Affichage d'un compas sphérique avec flèches Nord/Sud
 *   - Alignement dynamique avec la caméra (mode 3D ou 2D)
 *   - Click détection via raycasting (pour interactivité)
 *   - Rendu dans une scène orthographique fixe, superposée
 *   - Étiquettes directionnelles (E, W)
 *   - Compatible avec des scènes géoréférencées (ENU)
 *
 *  Utilisation :
 *  --------------
 *  const compass = new CompassGizmoJS(camera, {
 *      group: tilesRenderer.group,
 *      ellipsoid: tilesRenderer.ellipsoid
 *  }, renderer, {
 *      mode: '3d',
 *      margin: 60,
 *      scale: 35,
 *      visible: true
 *  });
 *
 *  // À insérer dans la boucle de rendu après la scène principale :
 *  compass.render();
 *
 *  Dépendances :
 *   - Three.js (https://threejs.org) – Licence MIT
 *
 *  Auteur :
 *   Olivier Bigot, Tegula (https://www.vitruve.tech)
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */


import {
    Scene,
    Vector3,
    Matrix4,
    Ray,
    Group,
    Mesh,
    MeshStandardMaterial,
    SphereGeometry,
    TorusGeometry,
    AmbientLight,
    DirectionalLight,
    OrthographicCamera,
    Shape,
    ExtrudeGeometry,
    Quaternion,
    Raycaster
} from 'three';

import { brandColor } from '../shared/brandColors.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
// Contours des quatre lettres N/E/S/O, dans la police de marque (Jost).
// ⚠️ Import STATIQUE, jamais un `fetch` : Vite l'empaquette, donc aucune requête
// réseau. Le fichier est produit par `outils/polices/generer_typeface_boussole.py`
// et ne contient que ces quatre glyphes.
import jostRegular from './jost_regular.typeface.json';

// Police parsée une seule fois pour toutes les instances de boussole.
const _compassFont = new FontLoader().parse(jostRegular);

// Constantes internes
const _vec = new Vector3();
const _axis = new Vector3();
const _pos = new Vector3();
const _matrix = new Matrix4();
const _invMatrix = new Matrix4();
const _enuMatrix = new Matrix4();
const _ray = new Ray();
const _cart = {};
const _targetQuat = new Quaternion();
const _corrQuat = new Quaternion();
const _zAxis = new Vector3(0, 0, 1);

// Inclinaison maximale autorisée de la rose (angle entre sa normale et l'axe de
// vue). En vue frontale la rose passerait de profil (un trait) ; on triche en la
// plafonnant ici pour qu'elle reste toujours lisible. L'azimut n'est pas touché.
const _MAX_TILT_RAD = 68 * Math.PI / 180;

// Écart entre le bas de la boussole et le bord haut du panneau « Réglages », en
// pixels. Mesuré sur la rose vue à plat (vue zénitale), cas où elle est la plus
// haute à l'écran : l'écart réel ne peut donc qu'être supérieur ailleurs.
const _PANEL_GAP_PX = 5;
// Dégagement de la rose par rapport aux barres d'outils (application seulement).
const _AERATION_X_PX = 14;
const _AERATION_Y_PX = 12;

/* ⚠️ MARGE DU COIN, employee quand AUCUN panneau « Reglages » n'est present ,
   c'est-a-dire dans une fenetre integree. Les marges de l'application (70 a
   droite, 140 en bas) sont calibrees sur SA disposition : elles degagent le
   panneau lateral et la barre du bas. Reprises telles quelles chez un tiers,
   elles posaient la boussole a 90 px du bord droit et 160 px du BAS , donc quasiment en haut d'un cadre de 258 px, flottant au
   milieu du modele.
   ⚠️ ET LE CALAGE SE FAIT SUR LE RAYON VISUEL, jamais sur la demi-taille : les
   etiquettes N/E/S/O portent l'extension a ~1,25 fois l'echelle, et se caler
   sur 0,5 les ferait sortir du canevas. C'est le rayon deja employe par le
   calcul au-dessus du panneau, pour la meme raison. */
const _MARGE_COIN_PX = 8;

/**
 * Sommes-nous dans une fenetre integree ?
 *
 * ⚠️⚠️ « LE PANNEAU REGLAGES EST-IL ABSENT ? » A ETE ESSAYE COMME CRITERE, ET
 * IL EST FAUX. Il paraissait plus elegant , se deduire de ce qui est la plutot
 * que se declarer , et la mesure l'a démenti le jour meme : ce panneau depend
 * de la LICENCE, pas du contexte. Un visiteur anonyme de `cat.html` n'en a pas
 * non plus (la licence « public » ne porte que `panel_info` et `poi_consult`),
 * si bien que la boussole se serait deplacee dans l'application pour tout le
 * monde sauf les abonnes , un comportement qui change avec l'abonnement, ce
 * que personne n'a demande.
 *
 * ⚠️ C'EST LE MEME MARQUEUR QUE CELUI DU STYLE, `.tegula-embed` sur le `<body>`
 * d'embed.html, et pas un second drapeau : deux declarations du meme fait
 * finiraient par diverger.
 */
function _estEmbarque() {
    return !!document.body?.classList?.contains('tegula-embed');
}

export class CompassGizmoJS {
    constructor(camera, tiles, renderer, options = {}) {
        this.camera = camera;
        this.tiles = tiles;
        this.renderer = renderer;

        this.margin = options.margin || 10;
        // Marge basse dédiée : permet de remonter la boussole au-dessus du
        // panneau « Réglages » (ancré bottom:12px) sans décaler l'axe droit.
        this.marginBottom = options.marginBottom ?? this.margin;
        this.scale = options.scale || 35;
        this.visible = options.visible !== false;
        this.mode = options.mode || '3d';

        this.scene = new Scene();
        this.cameraOrtho = new OrthographicCamera();

        this.raycaster = new Raycaster();

        this.group = this.createCompassGraphic();
        this.group.visible = this.visible;
        this.scene.add(this.group);

        this.updateCameraSize();
        // Référence CONSERVÉE : `this.updateCameraSize.bind(this)` crée une nouvelle
        // fonction à chaque appel, donc sans la stocker l'écouteur serait
        // impossible à retirer et chaque modèle chargé en laisserait un de plus,
        // retenant toute la scène du compas. Voir dispose().
        this._onResize = () => this.updateCameraSize();
        window.addEventListener('resize', this._onResize);
    }

    /**
     * Libère l'écouteur de redimensionnement et les ressources GPU de la scène du
     * compas. À appeler depuis Tegula3D.destroy() : un viewer est instancié par
     * modèle ouvert, donc sans cela chaque chargement laisse derrière lui un
     * écouteur et une scène complète (géométries de texte, matériaux, anneau).
     */
    dispose() {
        if (this._onResize) {
            window.removeEventListener('resize', this._onResize);
            this._onResize = null;
        }
        this.scene?.traverse(obj => {
            if (obj.geometry) obj.geometry.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) m?.dispose?.();
        });
        this.scene = null;
        this.group = null;
        this.card = null;
    }

    updateCameraSize() {
        const { x: width, y: height } = this.renderer.getSize(new Vector3());

        this.cameraOrtho.left = -width / 2;
        this.cameraOrtho.right = width / 2;
        this.cameraOrtho.top = height / 2;
        this.cameraOrtho.bottom = -height / 2;
        this.cameraOrtho.near = 0;
        this.cameraOrtho.far = 2000;
        this.cameraOrtho.position.z = 1000;
        this.cameraOrtho.updateProjectionMatrix();

        // Taille constante en pixels pour éviter les déformations
        const desiredPixelSize = this.scale; // taille en pixels (ex : 35)
        this.group.scale.setScalar(desiredPixelSize);

        // Rayon visuel réel de la rose vue À PLAT, c'est-à-dire en vue zénitale,
        // où elle occupe sa plus grande hauteur apparente : les étiquettes sont
        // à R=1.05 et mesurent 0.30, l'extension va donc jusqu'à ~1.20.
        const visualRadius = desiredPixelSize * 1.25;

        let x;
        let y;

        /* ⚠️ LE CRITÈRE EST LE CONTEXTE, PAS L'ABSENCE DE PANNEAU , voir
           `_estEmbarque`. Chez un tiers, la boussole reste dans le coin
           bas-droit. Dans l'application, elle est en HAUT À GAUCHE, juste à
           droite de la barre d'outils : aucun panneau ne s'étend de ce côté,
           donc elle ne bouge plus à l'ouverture des panneaux Outils/Réglages
           (l'ancien calage sur le bord haut de `#settings-panel` la poussait
           vers le haut). */
        if (_estEmbarque()) {
            x = width / 2 - _MARGE_COIN_PX - visualRadius;
            y = -height / 2 + _MARGE_COIN_PX + visualRadius;
        } else {
            // Bord droit de la barre d'outils, MESURÉ ; repli sur sa position
            // par défaut (left 10 px + ~62 px de large) si elle n'existe pas encore.
            let bordGauche = 72;
            let bordHaut = 10;
            const canvas = this.renderer.domElement;
            const barre = document.querySelector('.IncaToolbar');
            if (barre && canvas) {
                const br = barre.getBoundingClientRect();
                const cr = canvas.getBoundingClientRect();
                if (br.width > 0 && cr.width > 0) {
                    bordGauche = br.right - cr.left;
                    bordHaut = br.top - cr.top;
                }
            }
            // Barre horizontale (POI, mesures) à droite de la barre verticale :
            // la rose se range SOUS elle, sinon elle passerait dessous.
            const haute = document.querySelector('.IncaToolbar.horizontal');
            if (haute && canvas && haute.offsetParent !== null) {
                const hr = haute.getBoundingClientRect();
                const cr = canvas.getBoundingClientRect();
                if (hr.width > 0 && cr.width > 0) {
                    bordHaut = Math.max(bordHaut, hr.bottom - cr.top + _PANEL_GAP_PX);
                }
            }
            // Dégagement supplémentaire : la rose ne doit pas paraître collée aux barres.
            x = -width / 2 + bordGauche + _PANEL_GAP_PX + _AERATION_X_PX + visualRadius;
            y = height / 2 - bordHaut - _AERATION_Y_PX - visualRadius;
        }

        this.group.position.set(x, y, 0);
    }



    createTriangularGeometry() {
        const shape = new Shape();
        shape.moveTo(0, 1);
        shape.lineTo(-0.5, -1);
        shape.lineTo(0.5, -1);
        shape.lineTo(0, 1);

        const extrudeSettings = {
            depth: 0.3,
            bevelEnabled: false,
        };

        const geom = new ExtrudeGeometry(shape, extrudeSettings);
        geom.translate(0, 0, -extrudeSettings.depth / 2); // 💡 centrer sur Z = 0

        return geom;
    }



    createCompassGraphic(northColor = brandColor('--comp', 0xdd6e3a), southColor = 0xe8eae4) {
        const group = new Group();

        // ── Éclairage (fixe) — éclaire la rose qui tourne dessous ────────────
        const lightTarget = new Group();
        group.add(lightTarget);

        group.add(new AmbientLight(0xffffff, 1));
        const dirLight1 = new DirectionalLight(0xffffff, 2.5);
        dirLight1.position.set(1, 2, 3);
        dirLight1.target = lightTarget;
        group.add(dirLight1);

        const dirLight2 = new DirectionalLight(0xffffff, 1.5);
        dirLight2.position.set(-1, -2, -2);
        dirLight2.target = lightTarget;
        group.add(dirLight2);

        // ── Rose mobile (le « cadran ») : tourne pour garder le nord et ──────
        //    s'incline avec la vue, comme le cardan d'un compas de bateau.
        const card = new Group();
        group.add(card);
        this.card = card;

        // Anneau équatorial dans le plan Est-Nord (normale = verticale géo).
        // Porte aussi la cible de clic (userData.isCompass) depuis la
        // suppression de la sphère.
        const ring = new Mesh(
            new TorusGeometry(0.80, 0.03, 12, 60),
            new MeshStandardMaterial({ color: 0x8aa4c0, metalness: 0.3, roughness: 0.6 })
        );
        ring.userData.isCompass = true;
        card.add(ring);

        // Aiguille Nord (rouge) / Sud (blanc), à plat sur le cadran. Raccourcie
        // pour dégager les pointes des étiquettes N/S.
        const needleGeom = this.createTriangularGeometry();
        needleGeom.computeBoundingBox();
        const nH = needleGeom.boundingBox.max.y - needleGeom.boundingBox.min.y;
        const needles = new Group();
        needles.scale.setScalar((1.0 / 2) / nH); // longueur totale ~1.0
        needles.position.z = 0.05;
        card.add(needles);

        const north = new Mesh(needleGeom, new MeshStandardMaterial({ color: northColor }));
        north.position.y = nH / 2;
        north.userData.isCompass = true;
        needles.add(north);

        const south = new Mesh(needleGeom, new MeshStandardMaterial({ color: southColor }));
        south.position.y = -nH / 2;
        south.rotation.x = Math.PI;
        south.userData.isCompass = true;
        needles.add(south);

        // Moyeu central.
        const hub = new Mesh(
            new SphereGeometry(0.09, 16, 16),
            new MeshStandardMaterial({ color: brandColor('--accent', 0x3b4e63), metalness: 0.5, roughness: 0.4 })
        );
        hub.position.z = 0.05;
        hub.userData.isCompass = true;
        card.add(hub);

        // Étiquettes N/E/S/O en relief, radiales sur le cadran.
        this._buildCardLabels(card);

        return group;
    }

    /**
     * Construit les quatre points cardinaux N/E/S/O en relief, une seule fois,
     * posés à plat sur la rose (radiaux, sommet vers l'extérieur). Utilise la
     * police déjà parsée en module — aucun chargement réseau, aucune fuite.
     */
    _buildCardLabels(card) {
        const font = _compassFont;
        if (!font) return;

        // Étiquettes légèrement à l'EXTÉRIEUR de l'anneau (bord externe ~0.83),
        // sans le toucher. Nord en cuivre (charte Tegula), les autres en blanc
        // cassé — l'ombre portée dessous assure le contraste sur toute scène 3D.
        const R = 1.05;
        const defs = [
            { ch: 'N', px: 0,   py: R,  rot: 0,             color: brandColor('--comp', 0xdd6e3a) },
            { ch: 'E', px: R,   py: 0,  rot: -Math.PI / 2,  color: 0xf0f2f0 },
            { ch: 'S', px: 0,   py: -R, rot: Math.PI,       color: 0xf0f2f0 },
            { ch: 'O', px: -R,  py: 0,  rot: Math.PI / 2,   color: 0xf0f2f0 },
        ];

        for (const d of defs) {
            const geo = new TextGeometry(d.ch, { font, size: 0.30, depth: 0.05 });
            geo.computeBoundingBox();
            const bb = geo.boundingBox;
            // Centrer la géométrie sur son origine avant de la positionner.
            geo.translate(-(bb.max.x + bb.min.x) / 2, -(bb.max.y + bb.min.y) / 2, 0);

            const g = new Group();

            // Lettre en relief (MeshStandard). L'ombre portée a été retirée à la
            // demande : rendu plus net, sans ombrage sombre sous le cadran.
            const fill = new Mesh(geo, new MeshStandardMaterial({ color: d.color }));
            g.add(fill);

            g.position.set(d.px, d.py, 0.06);
            g.rotation.z = d.rot;
            card.add(g);
        }
    }


    update() {
        if (!this.visible || !this.tiles || !this.card) return;

        const { ellipsoid, group: tilesGroup } = this.tiles;

        _matrix.copy(tilesGroup.matrixWorld).invert();
        getCameraFocusPoint(this.camera, ellipsoid, tilesGroup, _pos).applyMatrix4(_matrix);
        ellipsoid.getPositionToCartographic(_pos, _cart);

        // Voir la note de InteractionManager : `getRotationMatrixFromAzElRoll`
        // est dépréciée, son équivalent prend une hauteur et laisse la translation.
        ellipsoid.getOrientedEastNorthUpFrame(_cart.lat, _cart.lon, 0, 0, 0, 0, _enuMatrix);
        _enuMatrix.setPosition(0, 0, 0);
        _enuMatrix.premultiply(tilesGroup.matrixWorld);

        _enuMatrix.invert();
        _matrix.copy(this.camera.matrixWorld).premultiply(_enuMatrix);

        if (this.mode.toLowerCase() === '3d') {
            _targetQuat.setFromRotationMatrix(_matrix).invert();

            // Triche anti-profil : si la rose s'incline trop (vue frontale), on la
            // redresse jusqu'au seuil autour de l'axe de basculement, sans toucher
            // l'azimut (rotation dans le plan de vue → cap préservé).
            _vec.set(0, 0, 1).applyQuaternion(_targetQuat);   // normale de la rose
            const tilt = Math.acos(Math.min(1, Math.max(-1, _vec.z)));
            if (tilt > _MAX_TILT_RAD) {
                _axis.crossVectors(_vec, _zAxis).normalize();  // axe de redressement
                _corrQuat.setFromAxisAngle(_axis, tilt - _MAX_TILT_RAD);
                _targetQuat.premultiply(_corrQuat);
            }

            // Interpolation douce (SLERP) — seule la rose tourne, le boîtier reste fixe.
            this.card.quaternion.slerp(_targetQuat, 0.1); // 0.1 = interpolation lente mais fluide
        } else {
            _vec.set(0, 1, 0).transformDirection(_matrix).normalize();
            _vec.z = 0;
            _vec.normalize();
            if (_vec.length() === 0) {
                this.card.quaternion.identity();
            } else {
                const angle = _axis.set(0, 1, 0).angleTo(_vec);
                _axis.cross(_vec).normalize();
                this.card.quaternion.setFromAxisAngle(_axis, -angle);
            }
        }
    }

    isCompassClicked(mouse, orthoCamera) {
        this.raycaster.setFromCamera(mouse, orthoCamera);
        const hits = this.raycaster.intersectObject(this.group, true);
        return hits.find(hit => hit.object.userData?.isCompass);
    }



    render() {
        this.update();
        this.renderer.autoClear = false;
        this.renderer.clearDepth();
        this.renderer.render(this.scene, this.cameraOrtho);
        this.renderer.autoClear = true;
    }
}


function closestRayEllipsoidSurfacePointEstimate(ray, ellipsoid, out) {
    // Approximation : considère une sphère si l'ellipsoïde est absent
    const radii = ellipsoid?.radii || { x: 1, y: 1, z: 1 };

    // Normalisation de l'origine et de la direction dans l'espace de l'ellipsoïde
    const origin = ray.origin.clone().divide(radii);
    const direction = ray.direction.clone().normalize();

    // Résolution de l'intersection rayon-ellipsoïde quadratique
    const a = direction.clone().divide(radii).lengthSq();
    const b = 2 * origin.dot(direction.clone().divide(radii));
    const c = origin.lengthSq() - 1;

    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) {
        // pas d'intersection — on retourne un point sur la ligne
        return out.copy(ray.origin);
    }

    const t = (-b - Math.sqrt(discriminant)) / (2 * a);
    return out.copy(ray.origin).addScaledVector(ray.direction, t);
}



function getCameraFocusPoint(camera, ellipsoid, tilesGroup, target) {
    _invMatrix.copy(tilesGroup.matrixWorld).invert();

    _ray.origin.copy(camera.position);
    _ray.direction.set(0, 0, -1).transformDirection(camera.matrixWorld);
    _ray.applyMatrix4(_invMatrix);

    closestRayEllipsoidSurfacePointEstimate(_ray, ellipsoid, _pos);
    _pos.applyMatrix4(tilesGroup.matrixWorld);

    _axis.set(0, 0, -1).transformDirection(camera.matrixWorld);

    const dist = _pos.sub(camera.position).dot(_axis);
    target.copy(camera.position).addScaledVector(_axis, dist);
    return target;
}
