/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaUIManager.js – Gestionnaire de l'interface utilisateur d'Tegula3D
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Créer et gérer les éléments UI de l'application : HUD debug, popup de
 *     messages, panneau outils (tpl/panel.tools.htm), panneau info
 *     (tpl/panel.info.htm).
 *   - Gérer l'affichage contextuel des messages d'outils (durée, masquage).
 *
 *  Contenu :
 *  ---------
 *   - class TegulaUIManager
 *       • constructor(viewer)
 *       • initUI()                        — crée le HUD debug et la popup messages
 *       • ensureToolsPanelExists()        — vérifie la présence du panneau outils
 *       • createToolsPanel()              — crée le panneau outils depuis le template HTML
 *       • ensureSettingsPanelExists()      — vérifie la présence du panneau réglages
 *       • createSettingsPanel()           — insère le gabarit réglages, puis délègue le câblage
 *                                           à PanneauReglages (ui/reglages/, une classe par section)
 *       • ensureInfoPanelExists(url, id)  — vérifie la présence du panneau info
 *       • createInfoPanel(url, id)        — crée le panneau info depuis le template HTML
 *       • loadModelInfo(url, id)          — charge et affiche les infos d'un modèle (async)
 *       • updateInfoPanel(html)           — met à jour le contenu du panneau info
 *       • showMessage(html, duration)     — affiche un message temporaire dans la popup
 *       • hideMessage()                   — masque le message en cours
 *
 *  Dépendances :
 *  -------------
 *   - IncaPopup (widgets/inca.window.js)
 *   - PanneauReglages (ui/reglages/PanneauReglages.js) : sections du panneau Réglages
 *   - groupesOutils (ui/GroupesOutils.js) : groupes du panneau Outils
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import { IncaPopup } from '../../widgets/inca.window.js';
import { PanneauReglages } from './reglages/PanneauReglages.js';
import { groupesOutils } from './GroupesOutils.js';

import { t, traduire, formaterNombre, formaterPixels } from '../shared/Traduction.js';
import { pointeurGrossier } from '../shared/Pointeur.js';
import { echapperHTML } from '../../echapper.js';

export class TegulaUIManager {
    /**
     * @param {object} viewer - instance Tegula3D
     */
    constructor(viewer) {
        this.v = viewer;

        // ⚠️⚠️ UN DRAPEAU, ET PAS SEULEMENT UN ABONNEMENT.
        //
        // Les deux panneaux sont bâtis sur un `fetch` de gabarit : ils peuvent
        // donc naître avant comme après l'avis `modelReady`. Un abonnement seul
        // laisserait le second cas verrouillé pour toujours, et un état lu
        // seulement à la construction manquerait le premier. Il faut les deux,
        // et c'est exactement le piège de l'abonnement à un sous-système
        // construit plus tard, déjà documenté pour le pointage du calage.
        this._modelePret = false;
    }

    /** Crée le label HUD debug et la popup de messages outils. */
    initUI() {
        const v = this.v;

        // Les panneaux Outils et Réglages ne pilotent rien tant que le modèle
        // n'est pas là. Ils se rendent disponibles au même avis que la barre
        // d'outils, celui-là même qui lève le voile : l'utilisateur voit donc
        // l'interface s'animer quand le modèle apparaît, et pas avant.
        //
        // ⚠️ ABONNÉ ICI, dans le constructeur du viewer. `new Tegula3D` est refait
        // à chaque chargement de modèle : un écouteur posé une fois pour toutes
        // capturerait un viewer DÉTRUIT et cesserait d'agir dès le second.
        v.on('modelReady', () => this.marquerModelePret());

        // Mode démo ?demo=1 — masque tous les panneaux et la toolbar
        if (new URLSearchParams(window.location.search).has('demo')) {
            const s = document.createElement('style');
            s.id = 'tg-demo-mode';
            s.textContent = `.IncaToolbar,#tools-panel,#settings-panel,.tg-info-panel,#bim-panel,#tg-messages,.footer-right-title{display:none!important}`;
            document.head.appendChild(s);
        }

        v._debugLabel = document.createElement("div");
        Object.assign(v._debugLabel.style, {
            position: "absolute",
            top: "10px",
            left: "5%",
            width: "fit-content",
            color: "rgba(194, 238, 194, 1)",
            fontSize: "0.7rem",
            zIndex: "999",
            pointerEvents: "none",
            textShadow: "0 0 2px #2b2929ff",
            padding: "6px 8px",
            borderRadius: "8px",
            background: "rgba(64, 98, 109, 0.4)",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
            boxShadow: "0 4px 8px rgba(0, 0, 0, 0.3)",
            opacity: "1",
            transition: "opacity 0.6s ease",
            display: v.params?.debug ? "" : "none",
        });
        v.container.appendChild(v._debugLabel);

        const anchor = v.container?.incaPopup?.popup;
        v.messagePopup = new IncaPopup(document.body, {
            id: "tg-messages",
            dependsOn: anchor,
            anchorContainer: anchor,
            title: "",
            width: "40%",
            height: "50px",
            top: 5,
            left: "center",
            draggable: false,
            resizable: false,
            autoOpen: false,
            closeButton: true,
            displayFooter: false,
            displayHeader: false,
            boxShadow: false,
            border: "none",
            overflow: "visible",
            themeContentBackground: "var(--comp-soft)",
            themeContentFontColor: "var(--text)",
            themeFontFamily: "var(--font-brand)"
        });
        v.messagePopup.getContent().classList.add("tg-message-popup-content");
    }

    // ──────────────────────────────────────────────────────────
    // Helpers features
    // ──────────────────────────────────────────────────────────

    _hasFeature(name) {
        const features = this.v.params?.userFeatures;
        if (!Array.isArray(features)) return true; // pas de restriction si absent
        return features.includes(name);
    }

    /**
     * Applique au panneau Réglages les restrictions liées aux droits. Appelé
     * par la coque après `modelReady` ; les groupes du panneau Outils suivent
     * les leurs dans `ui/DroitsPanneauOutils.js`.
     */
    applyFeatures(features) {
        if (!Array.isArray(features)) return;
        const has = f => features.includes(f);

        // Panneau Réglages
        if (this.v.settingsPanel) {
            this.v.settingsPanel.style.display = has('panel_settings') ? '' : 'none';
            // Le bouton qui ouvre la fenêtre Lumières suit son palier, comme
            // l'outil de la barre : `lights_control`.
            const ouvrir = this.v.settingsPanel.querySelector('#lumieres-ouvrir-section');
            if (ouvrir) ouvrir.style.display = has('lights_control') ? '' : 'none';
        }
    }

    /**
     * « Contrôle des lumières de la scène », en tête du panneau Réglages : ouvre
     * la fenêtre Lumières. L'outil « lumière » de la barre ne fait plus que
     * piloter la direction (glissé) et l'intensité (molette).
     *
     * ⚠️ PAR UN ÉVÉNEMENT SUR `document`, jamais par un accès direct à la
     * fenêtre : celle-ci appartient à la coque (`Tegula3DWindow`) qui survit aux
     * rechargements de modèle, alors que ce panneau est reconstruit avec le
     * viewer. Même construction que `tegula:poi-count`.
     */
    _setupBoutonLumieres(racine) {
        const section = racine?.querySelector('#lumieres-ouvrir-section');
        const btn = racine?.querySelector('#btn-ouvrir-lumieres');
        if (!section || !btn) return;
        section.style.display = this._hasFeature('lights_control') ? '' : 'none';
        btn.addEventListener('click', () => {
            document.dispatchEvent(new CustomEvent('tegula:ouvrir-lumieres'));
        });
    }

    // ──────────────────────────────────────────────────────────
    // Panneau outils
    // ──────────────────────────────────────────────────────────

    /**
     * Rend la main aux deux panneaux : le modèle est affiché.
     *
     * Idempotent, le viewer pouvant annoncer plusieurs fois sa disponibilité.
     */
    marquerModelePret() {
        this._modelePret = true;
        this.v?.toolsPanel?.classList?.remove('tg-panel--attente');
        this.v?.settingsPanel?.classList?.remove('tg-panel--attente');
        this._ouvrirReglagesPbr();
    }

    /**
     * Un modèle PBR ouvre le panneau Réglages sur « Atmosphère » (ciel, nuages,
     * HDRI) et replie « Terrain et contexte » : c'est l'environnement qui fait
     * son rendu, le terrain n'a rien à y faire.
     *
     * ⚠️ DRAPEAU + DEUX APPELS : le panneau naît d'un `fetch` de gabarit, tantôt
     *    avant tantôt après l'avis `modelReady`. Un état lu seulement à la
     *    construction manquerait le premier cas, un abonnement seul le second.
     *    Idempotent : ne s'applique qu'une fois par modèle, pour ne pas refermer
     *    un groupe que l'utilisateur vient d'ouvrir à la main.
     */
    _ouvrirReglagesPbr() {
        if (this._groupesPbrFaits || !this._modelePret || !this.v?.params?.pbr) return;
        const panneau = this.v?.settingsPanel;
        const terrain = panneau?.querySelector('#grp-terrain');
        const atmosphere = panneau?.querySelector('#grp-atmosphere');
        if (!terrain || !atmosphere) return;
        terrain.open = false;
        atmosphere.open = true;
        this._groupesPbrFaits = true;
    }

    /**
     * Neutralise un panneau qui vient de naître si le modèle n'est pas encore
     * là. Le pendant de `marquerModelePret`, pour l'ordre inverse.
     */
    _attendreModele(panel) {
        panel?.classList?.toggle('tg-panel--attente', !this._modelePret);
    }

    ensureToolsPanelExists() {
        const show = this._hasFeature('poi_panel') || this._hasFeature('hillshade') || this._hasFeature('microrelief');
        if (!show) return;
        if (!this.v.toolsPanel || !this.v.container.contains(this.v.toolsPanel)) {
            this.createToolsPanel();
        }
    }

    createToolsPanel() {
        const v = this.v;
        const existingPanel = v.container.querySelector('.tg-tools-panel');
        if (existingPanel) existingPanel.remove();

        fetch("tpl/panel.tools.htm", { cache: 'no-store' })
            .then(resp => resp.text())
            .then(html => this._monterPanneauOutils(html))
            .catch(err => console.error("❌ Échec du chargement de panel.tools.htm :", err));
    }

    /**
     * Insère le gabarit du panneau Outils et câble ses groupes, dans l'ordre :
     * bascule, ombrage, rasante, champs scalaires, mode d'affichage et
     * occlusion, licences, grisage selon le type.
     *
     * @param {string} html  Le gabarit `tpl/panel.tools.htm`.
     */
    _monterPanneauOutils(html) {
        const v = this.v;
        const wrapper = document.createElement("div");
        wrapper.innerHTML = html.trim();
        traduire(wrapper);
        v.toolsPanel = wrapper.firstElementChild;
        v.container.appendChild(v.toolsPanel);
        this._attendreModele(v.toolsPanel);

        this._brancherBasculePanneauOutils();
        const content = v.toolsPanel.querySelector('.tools-content');

        // Les groupes du panneau s'inscrivent dans l'emplacement `groupesOutils`
        // (voir le haut de ce fichier), dans l'ordre d'origine.
        groupesOutils.monter(this, content);
    }

    /** Bouton de dépliage du panneau Outils. */
    _brancherBasculePanneauOutils() {
        const v = this.v;
        const toggleBtn = v.toolsPanel.querySelector('#toggleTools');
        let isManuallyExpanded = false;
        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            isManuallyExpanded = !isManuallyExpanded;
            v.toolsPanel.classList.toggle('expanded', isManuallyExpanded);
            toggleBtn.textContent = isManuallyExpanded ? '⤡' : '⤢';
        });
    }

    /** Exclusion mutuelle ombres / effets : un effet allumé coupe les ombres. */
    _activerEffet(name) {
        const v = this.v;
        v._activeEffects = v._activeEffects || new Set();
        if (v._activeEffects.size === 0 && v.lights?._shadowsEnabled) {
            v._shadowsBeforeEffects = true;
            v.lights.toggleShadows();
        }
        v._activeEffects.add(name);
    }

    /** Retire un effet ; au dernier, les ombres d'avant sont rendues. */
    _desactiverEffet(name) {
        const v = this.v;
        v._activeEffects = v._activeEffects || new Set();
        v._activeEffects.delete(name);
        if (v._activeEffects.size === 0 && v._shadowsBeforeEffects) {
            v._shadowsBeforeEffects = false;
            if (!v.lights?._shadowsEnabled) v.lights.toggleShadows();
        }
    }

    // ──────────────────────────────────────────────────────────
    // Panneau réglages
    // ──────────────────────────────────────────────────────────

    ensureSettingsPanelExists() {
        if (!this._hasFeature('panel_settings')) return;
        if (!this.v.settingsPanel || !this.v.container.contains(this.v.settingsPanel)) {
            this.createSettingsPanel();
        }
    }

    createSettingsPanel() {
        const v = this.v;
        const existing = v.container.querySelector('#settings-panel');
        if (existing) existing.remove();

        fetch("tpl/panel.settings.htm", { cache: 'no-store' })
            .then(resp => resp.text())
            .then(html => {
                const wrapper = document.createElement("div");
                wrapper.innerHTML = html.trim();
                traduire(wrapper);
                v.settingsPanel = wrapper.firstElementChild;
                v.container.appendChild(v.settingsPanel);
                this._attendreModele(v.settingsPanel);

                const toggleBtn = v.settingsPanel.querySelector('#toggleSettings');
                let isManuallyExpanded = false;
                toggleBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    isManuallyExpanded = !isManuallyExpanded;
                    v.settingsPanel.classList.toggle('expanded', isManuallyExpanded);
                    toggleBtn.textContent = isManuallyExpanded ? '⤡' : '⤢';
                });

                new PanneauReglages(this, v.settingsPanel).monter();

                // Isolé dans son propre `try` : le `.catch` du `fetch` ci-dessous
                // rattrape TOUT ce qui précède, y compris une faute de code, et
                // l'annonce comme un « échec de chargement ». Ce qui a
                // déjà masqué un bogue alors que le gabarit était parfaitement
                // chargé et affiché. Une erreur de câblage doit se nommer.
                // Un groupe repliable dont toutes les sections sont masquees (ex. ciel sur
                // un modele non georeference) ne montre pas son titre seul.
                try {
                    const groupes = [...(v.settingsPanel?.querySelectorAll('.reglages-groupe') || [])];
                    const majGroupes = () => groupes.forEach((g) => {
                        const visible = [...g.querySelectorAll(':scope > .tg-section')].some((el) => el.style.display !== 'none');
                        g.style.display = visible ? '' : 'none';
                    });
                    const obs = new MutationObserver(majGroupes);
                    groupes.forEach((g) => g.querySelectorAll(':scope > .tg-section').forEach((el) => obs.observe(el, { attributes: true, attributeFilter: ['style'] })));
                    majGroupes();
                    this._ouvrirReglagesPbr();
                } catch (err) {
                    console.error("❌ Groupes du panneau Réglages :", err);
                }
                try {
                    this._setupBoutonLumieres(v.settingsPanel);
                } catch (err) {
                    console.error("❌ Câblage du bouton Lumières (panneau Réglages) :", err);
                }
            })
            .catch(err => console.error("❌ Échec du chargement de panel.settings.htm :", err));
    }

    /**
     * Retire ce que ce gestionnaire a posé sur `document`.
     *
     * ⚠️ APPELÉ PAR `Tegula3D.destroy()` : ce gestionnaire est reconstruit avec
     *    chaque viewer, un écouteur laissé là s'accumulerait à chaque modèle.
     */
    dispose() {
        if (this._surEnvironnementApplique) {
            document.removeEventListener('environnementApplique', this._surEnvironnementApplique);
            this._surEnvironnementApplique = null;
        }
    }

    // ──────────────────────────────────────────────────────────
    // Panneau info
    // ──────────────────────────────────────────────────────────

    ensureInfoPanelExists(url = null, id = null) {
        if (!this.v.infoPanel || !this.v.container.contains(this.v.infoPanel)) {
            this.createInfoPanel(url, id);
        }
    }

    createInfoPanel(url = null, id = null) {
        const v = this.v;

        // ⚠️⚠️ LE VERROU EST POSÉ AVANT LE `fetch`, ET C'EST TOUT L'ENJEU.
        // `v.infoPanel` n'était renseigné qu'à la RÉSOLUTION de la requête, si
        // bien que la garde de `ensureInfoPanelExists` ne voyait rien pendant
        // toute la durée du chargement du gabarit. Deux appels rapprochés — et
        // la fenêtre intégrée en émet plusieurs — la passaient donc tous les
        // deux, et le DOM se retrouvait avec DEUX panneaux exactement
        // superposés.
        //
        // Ce n'est pas un doublon inerte : deux fonds translucides empilés rendent un panneau
        // plus opaque que voulu, le contenu est chargé deux fois, et surtout
        // `document.querySelector('#toggleInfo')` désigne le bouton du panneau
        // du DESSOUS — celui que le doigt ne peut pas atteindre.
        if (v._infoPanelEnCours) {
            // On ne perd pas la demande pour autant : elle peut viser un autre
            // modèle que celle qui est en vol.
            v._infoPanelEnAttente = { url, id };
            return;
        }
        v._infoPanelEnCours = true;

        // TOUS les panneaux, jamais le premier seulement : s'il en traîne déjà
        // deux, en retirer un n'en laisse pas zéro.
        //
        // ⚠️ ET LE BALAYAGE PORTE SUR LE DOCUMENT, PAS SUR `v.container`. Le
        // panneau porte un `id`, il est donc unique par construction ; et un
        // second viewer, s'il en naissait un, aurait son propre conteneur, où
        // ce balayage ne verrait rien. Ceinture, la cause étant traitée en
        // amont (le double `initScene` de `Tegula3DWindow.js`).
        document.querySelectorAll(".tg-info-panel").forEach(el => el.remove());

        fetch("tpl/panel.info.htm")
            .then(resp => resp.text())
            .then(html => {
                // Le gabarit peut arriver APRÈS la destruction du viewer : on
                // greffait alors un panneau sur un conteneur mort. Même famille
                // que les gardes des écouteurs de tuile.
                if (v._isDestroyed || !v.container) return;
                const wrapper = document.createElement("div");
                wrapper.innerHTML = html.trim();
                traduire(wrapper);
                v.infoPanel = wrapper.firstElementChild;
                v.container.appendChild(v.infoPanel);

                const toggleBtn = v.infoPanel.querySelector("#toggleInfo");
                let isManuallyExpanded = false;
                const updateToggleIcon = () => { toggleBtn.textContent = isManuallyExpanded ? "⤡" : "⤢"; };

                toggleBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    isManuallyExpanded = !isManuallyExpanded;
                    v.infoPanel.classList.toggle("expanded", isManuallyExpanded);
                    updateToggleIcon();
                });

                // ⚠️ LE SURVOL EST RENDU AUX SEULES FENÊTRES NON INTÉGRÉES.
                // Le marqueur est celui du style, `.tegula-embed` sur le body :
                // deux déclarations du même fait finiraient par diverger. Chez
                // un tiers le panneau déplié couvre le modèle — mesuré 103 %
                // d'un cadre de 344 x 258 — et au doigt `:hover` COLLE jusqu'au
                // tap suivant, donc tout tap retombe sur le panneau ouvert.
                //
                // ⚠️ LE PRÉDICAT DE POINTEUR N'EST PAS REDÉFINI ICI : il vit
                // dans `shared/Pointeur.js`, point de vérité unique. Et c'est bien
                // le DISPOSITIF qui décide, jamais la largeur — une requête
                // média de largeur porte sur le viewport de l'iframe, piège
                // déjà payé deux fois sur ce panneau et sur la galerie.
                //
                // ⚠️⚠️ PAR LA CLASSE `expanded`, ET SURTOUT PAS PAR UN `:hover`
                // EN CSS. Une douzaine de règles se lisent déjà sur cet état —
                // affichage du détail, dégradé du bas, marges resserrées,
                // plafond de hauteur, largeur. Les redoubler en `:hover` ferait
                // une liste parallèle de plus, le patron que ce dépôt paie
                // régulièrement. Un seul état, un seul jeu de règles.
                //
                // L'icône ne bouge pas pendant le survol : elle suit le seul
                // épinglage, exactement comme les panneaux Outils et Réglages.
                if (!document.body.classList.contains('tegula-embed') && !pointeurGrossier()) {
                    v.infoPanel.addEventListener('mouseenter', () => {
                        if (!isManuallyExpanded) v.infoPanel.classList.add('expanded');
                    });
                    v.infoPanel.addEventListener('mouseleave', () => {
                        if (!isManuallyExpanded) v.infoPanel.classList.remove('expanded');
                    });
                }

                if (url && id) this.loadModelInfo(url, id);
            })
            .catch(err => console.error("❌ Échec du chargement de panel.info.htm :", err))
            .finally(() => {
                v._infoPanelEnCours = false;
                // Une demande arrivée pendant le vol n'est honorée que si elle
                // vise autre chose : la rejouer à l'identique referait le
                // panneau pour rien, et rouvrirait la course qu'on vient de
                // fermer.
                const attente = v._infoPanelEnAttente;
                v._infoPanelEnAttente = null;
                if (attente && !v._isDestroyed
                    && (attente.url !== url || attente.id !== id)) {
                    this.createInfoPanel(attente.url, attente.id);
                }
            });
    }

    async loadModelInfo(url, id) {
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`Erreur HTTP : ${response.status}`);
            const data = await response.json();

            let title, comment, auteur, annee, meta, elementCount, texturePixels, modelType;

            if (data.model) {
                // Format API Django : GET /api/models/<id>/
                ({ title, comment } = data.model);
                auteur        = data.model.author;
                annee         = data.model.year;
                meta          = data.model.meta;
                elementCount  = data.model.element_count;
                texturePixels = data.model.texture_pixels;
                modelType     = data.model.model_type;
            } else {
                throw new Error("Format de réponse non reconnu.");
            }

            /* ÉCHAPPEMENT NÉCESSAIRE : titre, auteur, description courte et
               mots-clés sont saisis par le PROPRIÉTAIRE du modèle et rendus à
               TOUT VISITEUR d'un modèle public. Aucun n'est assaini côté serveur
               (`Keyword.normaliser()` ne touche qu'à la casse, aux espaces et
               aux accents). Seul `comment` y échappe : c'est du texte enrichi
               voulu, nettoyé par `bleach` à l'écriture (catalog/views.py,
               model_meta). */
            const esc = echapperHTML;
            const acq = esc([auteur, annee].filter(Boolean).join(', ')) || '—';
            const fmtN  = formaterNombre;
            const isPC  = modelType === 'pointCloud';
            const isBIM = modelType === 'bim';
            // Comptage AFFICHÉ POUR TOUS LES TYPES, à partir des champs
            // `element_count` et `texture_pixels`, jamais de `meta_text`, une
            // ligne saisie À LA MAIN : un modèle dont ce texte est vide
            // n'afficherait rien du tout.
            const libelleCompte = isPC ? t('info.nuagePoints')
                                : isBIM ? t('info.maquetteBim')
                                : t('info.maillage');
            const uniteCompte   = isPC ? t('info.pts')
                                : isBIM ? t('info.elementsIfc')
                                : t('info.faces');
            const countLine = (elementCount != null)
                ? `<p><strong>${libelleCompte}</strong> ${fmtN(elementCount)} ${uniteCompte}</p>`
                : '';

            // Texture : jamais renseignée pour un nuage de points, et un zéro
            // signifie « non mesuré » et non « aucune texture » (cf. le comptage
            // des textures GLB). Dans les deux cas on se
            // tait plutôt que d'afficher une valeur fausse.
            const texLine = (!isPC && texturePixels)
                ? `<p><strong>${t('info.textures')}</strong> ${formaterPixels(texturePixels)}</p>`
                : '';
            const metaLine = (!isPC && !isBIM && meta)
                ? `<p class="info-meta"><i>${esc(meta)}</i></p>`
                : '';
            // Badge de type (picto + couleur) et chips de mots-clés : de la couleur
            // pour un panneau moins monochrome (cf. maquette).
            const TYPE_ICO = {
                mesh: '<path d="M4 20 9 6 14 14 20 8 21 20Z" fill="currentColor" opacity=".16"/><path d="M4 20 9 6 14 14 20 8 21 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
                pointCloud: '<g fill="currentColor"><circle cx="6" cy="7" r="1.4"/><circle cx="11" cy="5" r="1.4"/><circle cx="16" cy="8" r="1.4"/><circle cx="19" cy="12" r="1.4"/><circle cx="8" cy="12" r="1.4"/><circle cx="13" cy="11" r="1.4"/><circle cx="7" cy="17" r="1.4"/><circle cx="12" cy="18" r="1.4"/><circle cx="17" cy="16" r="1.4"/></g>',
                bim: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9" stroke="currentColor" stroke-width="1.15" opacity=".65"/>'
            };
            const typeLabelMap = { mesh: t('type.mesh'), pointCloud: t('type.pointCloud'), bim: t('type.bim') };
            const typeBadge = (modelType && TYPE_ICO[modelType])
                ? `<span class="info-badge info-badge-type"><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">${TYPE_ICO[modelType]}</svg>${typeLabelMap[modelType] || ''}</span>`
                : '';
            const kws = (data.model && Array.isArray(data.model.keywords)) ? data.model.keywords : [];
            const kwChips = kws.length
                ? `<div class="info-chips">${kws.map(k => `<span class="info-chip">${esc(typeof k === 'string' ? k : (k.label || k.name || k.mot || ''))}</span>`).join('')}</div>`
                : '';
            // ⚠️ TOUT CE QUI SUIT LE TITRE VIT DANS `.info-detail`, UN SEUL
            // CONTENEUR — c'est lui que le CSS masque quand le panneau est
            // replié. Masquer les enfants un à un obligerait à leur rendre
            // ensuite le bon `display` (`flex` pour les badges et les chips,
            // `block` pour les paragraphes) : une liste parallèle de plus, qui
            // divergerait au premier élément ajouté ici.
            this.updateInfoPanel(`
                <h3 class="info-title">${esc(title) || '—'}</h3>
                <div class="info-detail">
                    <div class="info-badges">${typeBadge}</div>
                    ${kwChips}
                    <p class="info-desc">${comment || '—'}</p>
                    <p class="info-kv"><span class="info-k">${t('info.acquisition')}</span> ${acq}</p>
                    ${countLine}
                    ${texLine}
                    ${metaLine}
                </div>`);
        } catch (e) {
            this.updateInfoPanel(`<p style="color:red;">${t('info.erreur', { msg: e.message })}</p>`);
        }
    }

    updateInfoPanel(contentHtml) {
        const contentDiv = this.v.infoPanel?.querySelector(".info-content");
        if (contentDiv) contentDiv.innerHTML = contentHtml;
    }

    // ──────────────────────────────────────────────────────────
    // Messages UX
    // ──────────────────────────────────────────────────────────

    showMessage(html, duration = 5000) {
        const v = this.v;
        const content = v.messagePopup?.getContent?.();
        if (!content) return;
        content.innerHTML = html;
        v.messagePopup.openPopup();
        if (v._messageTimeout) clearTimeout(v._messageTimeout);
        if (duration > 0) {
            v._messageTimeout = setTimeout(() => this.hideMessage(), duration);
        }
    }

    hideMessage() {
        this.v.messagePopup?.closePopup?.();
    }
}
