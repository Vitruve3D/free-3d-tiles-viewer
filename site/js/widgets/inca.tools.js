/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ==============================================================================
 *  inca.tools.js , barre d'outils et boutons d'outils
 *  Version 2.2.0 , (c) 2025-2026 Tegula
 * ==============================================================================
 *
 *  Bibliothèque autonome, sans aucune dépendance, utilisable dans n'importe
 *  quel projet web. Elle fournit une barre d'outils flottante et des boutons
 *  qui s'excluent mutuellement, avec un état d'« outil courant » observable.
 *
 * ------------------------------------------------------------------------------
 *  1. À QUOI ELLE SERT
 * ------------------------------------------------------------------------------
 *
 *  À exposer un jeu d'outils dont UN SEUL est armé à la fois , mesurer,
 *  pointer, interroger , à côté de boutons d'action ordinaires qui ne
 *  s'arment pas , capturer, recentrer. Le reste de l'application n'a jamais à
 *  regarder le DOM : elle demande « quel outil est armé ? » et s'abonne aux
 *  changements.
 *
 * ------------------------------------------------------------------------------
 *  2. IMPORT
 * ------------------------------------------------------------------------------
 *
 *      import { IncaToolbar, IncaTool, InternalToolManager }
 *          from './widgets/inca.tools.js';
 *
 *  Aucune feuille de style n'est imposée : la bibliothèque pose des classes et
 *  des attributs, c'est à vous de les habiller (voir § 8 et § 9).
 *
 * ------------------------------------------------------------------------------
 *  3. DÉMARRAGE RAPIDE
 * ------------------------------------------------------------------------------
 *
 *      const barre = new IncaToolbar({ container: document.body, layout: 'vertical' });
 *
 *      // un OUTIL : il s'arme, il se désarme, il exclut les autres
 *      new IncaTool({
 *          container: barre.getToolbar(),
 *          type:      'tool',                 // ⚠️ INDISPENSABLE, voir § 5
 *          name:      'distance',
 *          tooltip:   'Mesurer une distance',
 *          svg:       '<svg …></svg>',
 *          action:    (outilCourant) => console.log('outil courant :', outilCourant),
 *      });
 *
 *      // un BOUTON : il agit, il ne s'arme jamais
 *      new IncaTool({
 *          container: barre.getToolbar(),
 *          type:      'button',
 *          name:      'photo',
 *          tooltip:   'Capturer une image',
 *          img:       "url('photo.png') no-repeat",
 *          action:    () => capturer(),
 *      });
 *
 *      // observer, depuis n'importe où
 *      const gest = barre.getToolManager();
 *      const surChangement = (outil) => console.log('changement :', outil);
 *      gest.on('toolChange', surChangement);
 *
 *      // armer par programme , exactement comme un clic
 *      barre.setActiveTool('distance');
 *
 *      // tout éteindre
 *      barre.clearActiveTool();
 *
 *      // se désabonner quand on s'en va
 *      gest.off('toolChange', surChangement);
 *
 * ------------------------------------------------------------------------------
 *  4. IncaToolbar
 * ------------------------------------------------------------------------------
 *
 *  new IncaToolbar(options)
 *
 *  | option        | défaut          | rôle                                        |
 *  |---------------|-----------------|---------------------------------------------|
 *  | `container`   | `document.body` | élément HTML qui reçoit la barre , requis   |
 *  | `layout`      | `'vertical'`    | `'vertical'` ou `'horizontal'`              |
 *  | `top`         | `'10px'`        | position CSS, ou `null` pour ne pas la poser|
 *  | `right`       | `null`          | idem                                        |
 *  | `bottom`      | `null`          | idem                                        |
 *  | `left`        | `'10px'`        | idem                                        |
 *  | `toolManager` | `null`          | gestionnaire à PARTAGER , voir ci-dessous   |
 *
 *  `toolManager` permet à plusieurs barres de partager un même état, ou à
 *  l'application de posséder le gestionnaire et de le passer à la barre. Sans
 *  lui, la barre en fabrique un pour elle seule.
 *
 *  | méthode                     | effet                                                        |
 *  |-----------------------------|--------------------------------------------------------------|
 *  | `getToolbar()`              | l'élément `<div class="IncaToolbar">`                         |
 *  | `getToolManager()`          | le gestionnaire d'état                                        |
 *  | `setActiveTool(nom)`        | arme un outil par son nom, comme un clic sur son bouton       |
 *  | `clearActiveTool()`         | désarme tout , équivaut à `setActiveTool('none')`             |
 *  | `syncToolStates()`          | recalcule l'apparence depuis l'état , idempotente, voir § 7   |
 *  | `refreshGroups()`           | masque les groupes sans bouton visible , idempotente, § 5 bis |
 *  | `enable()`                  | réactive les boutons, SAUF ceux grisés par `setDisabled`      |
 *  | `disable()`                 | grise tous les boutons , ne touche pas à l'outil armé         |
 *  | `setPosition({top,…})`      | repositionne la barre                                         |
 *  | `dispose()`                 | se désabonne et retire la barre du DOM                        |
 *
 * ------------------------------------------------------------------------------
 *  5. IncaTool
 * ------------------------------------------------------------------------------
 *
 *  new IncaTool(options, gestionnaire?)
 *
 *  | option      | défaut     | rôle                                                   |
 *  |-------------|------------|--------------------------------------------------------|
 *  | `container` | ,          | élément qui reçoit le bouton , requis                  |
 *  | `type`      | `'button'` | **`'tool'`** pour un outil qui s'arme, sinon `'button'`|
 *  | `name`      | ,          | nom de l'outil, l'identifiant que verra l'application   |
 *  | `tooltip`   | `''`       | infobulle                                               |
 *  | `svg`       | ,          | balisage SVG injecté dans le bouton                    |
 *  | `img`       | ,          | raccourci CSS `background`, si pas de `svg`            |
 *  | `action`    | ,          | fonction appelée au clic, reçoit l'outil courant        |
 *  | `group`     | ,          | nom de groupe , voir § 5 bis                            |
 *  | `groupLabel`| ,          | `aria-label` du groupe , voir § 5 bis                   |
 *  | `bascule`   | `true`     | `false` : un clic ARME toujours, ne désarme jamais      |
 *
 *  ⚠️⚠️ `type` DÉCIDE DE TOUT. Sans `type: 'tool'`, le bouton n'écrit jamais
 *  dans le gestionnaire : il exécute son action, et rien d'autre. C'est le bon
 *  comportement pour « capturer une image » ; c'en est un mauvais, et
 *  silencieux, si vous vouliez un outil. La version 1 de ce fichier donnait un
 *  exemple SANS `type`, donc un exemple qui ne marchait pas.
 *
 *  `bascule: false` sert l'outil dont le PANNEAU porte le désarmement , une
 *  fenêtre qu'on ferme pour arrêter, comme un outil de mesure. Par défaut,
 *  recliquer un outil armé le désarme, et l'action s'exécute quand même pour
 *  rouvrir son panneau : si ce panneau arme à son tour ce qu'il pilote, le
 *  bouton s'éteint pendant que l'outil reste en service, et l'utilisateur doit
 *  cliquer deux fois. Avec `bascule: false`, le clic arme l'outil s'il ne l'est
 *  pas et le laisse armé sinon ; l'hôte désarme par `deactivate()` ou
 *  `setActiveTool('none')`, typiquement à la fermeture du panneau.
 *
 *  | méthode                        | effet                                                   |
 *  |--------------------------------|---------------------------------------------------------|
 *  | `activate()`                   | arme cet outil , sans effet sur un `type: 'button'`     |
 *  | `deactivate()`                 | le désarme s'il l'était                                 |
 *  | `isActive()`                   | cet outil est-il l'outil courant ?                      |
 *  | `setDisabled(bool, raison?)`   | grise ce bouton seul ; `raison` devient son infobulle   |
 *  | `onToolChange(cb)`             | raccourci vers `gestionnaire.on('toolChange', cb)`      |
 *  | `dispose()`                    | se désabonne et retire le bouton du DOM                 |
 *
 *  Un `IncaTool` créé hors d'une `IncaToolbar` fonctionne : il cherche une
 *  barre parente, et à défaut se fabrique son propre gestionnaire , en le
 *  signalant, car c'est presque toujours une erreur d'assemblage.
 *
 * ------------------------------------------------------------------------------
 *  5 bis. GROUPES (depuis la 2.1.0)
 * ------------------------------------------------------------------------------
 *
 *  Quand la barre porte beaucoup de boutons, `group: 'nom'` les range par
 *  famille. La barre crée alors, à la première apparition du nom, un conteneur
 *  `<div class="inca-tool-group" data-tool-group="nom" role="group">` , c'est
 *  lui que l'habillage entoure d'une bordure , et y range le bouton.
 *
 *      new IncaTool({ container: barre.getToolbar(), type: 'tool', name: 'a',
 *                     group: 'vue', groupLabel: 'Vue', … });
 *      new IncaTool({ container: barre.getToolbar(), type: 'tool', name: 'b',
 *                     group: 'vue', … });          // rejoint le même groupe
 *
 *  - un bouton SANS `group` reste enfant direct de la barre : le DOM d'une
 *    barre qui n'emploie pas la fonction est strictement celui de la 2.0 ;
 *  - les groupes se suivent dans l'ordre de leur PREMIÈRE apparition. Un bouton
 *    qui nomme un groupe déjà ouvert le rejoint, même créé plus tard, au bout
 *    du groupe ;
 *  - `groupLabel` n'est posé qu'en `aria-label` , ni texte visible ni
 *    infobulle , et le premier libellé non vide rencontré l'emporte ;
 *  - ⚠️ UN GROUPE SANS BOUTON VISIBLE DISPARAÎT. C'est DÉDUIT, jamais déclaré :
 *    la barre surveille ses boutons (`style`, `hidden`, ajout, retrait) et
 *    pose `hidden` sur tout groupe dont aucun bouton n'est affiché. Un hôte qui
 *    masque ses boutons selon une licence n'a donc aucune liste de groupes à
 *    tenir à jour. Une règle de feuille de style qui masque un bouton n'est pas
 *    observable : appeler alors `refreshGroups()`.
 *  - hors d'une barre, `group` est ignoré avec un avertissement.
 *
 * ------------------------------------------------------------------------------
 *  6. InternalToolManager , l'état
 * ------------------------------------------------------------------------------
 *
 *  | méthode                  | effet                                              |
 *  |--------------------------|----------------------------------------------------|
 *  | `getActiveTool()`        | le nom de l'outil courant, ou `'none'`             |
 *  | `isTool(nom)`            | test d'égalité                                     |
 *  | `setActiveTool(nom)`     | change l'état et émet `toolChange` , voir § 7      |
 *  | `on(evt, cb)`            | s'abonne                                           |
 *  | `off(evt, cb)`           | se désabonne , **obligatoire**, voir § 10          |
 *  | `emit(evt, donnée)`      | émet , usage interne                               |
 *
 *  Le nom d'un outil n'a pas besoin d'avoir un bouton. Un état purement
 *  logiciel , un mode de calage, une saisie temporaire , se pose et s'observe
 *  comme les autres ; la barre s'éteint alors visuellement, sans erreur.
 *
 * ------------------------------------------------------------------------------
 *  7. ⚠️⚠️ MODÈLE D'ÉTAT , UNE SEULE SOURCE DE VÉRITÉ
 * ------------------------------------------------------------------------------
 *
 *  **Le gestionnaire est la seule vérité. La classe CSS `active` en est la
 *  projection, jamais une mémoire.**
 *
 *  La version 1 décidait la bascule d'un clic sur
 *  `button.classList.contains('active')` pendant que tout le reste lisait
 *  `getActiveTool()`. Deux mémoires pour un même état : dès qu'elles
 *  divergeaient, le clic suivant faisait l'inverse de ce qu'il annonçait, et
 *  poser l'état par programme n'avait aucun effet visible.
 *
 *  ⚠️ `setActiveTool` GARDE SON RETOUR ANTICIPÉ sur valeur inchangée, et
 *  n'émet alors RIEN. C'est voulu , sans quoi ré-armer l'outil déjà armé
 *  rejouerait tous les effets de bord des abonnés. **Mais il en découle que
 *  l'affichage ne peut pas dépendre du seul événement.** D'où
 *  `syncToolStates()`, idempotente et appelable à tout moment : c'est elle qui
 *  fait converger l'apparence après un `enable()`, un remontage, ou tout
 *  changement qui n'a rien émis.
 *
 * ------------------------------------------------------------------------------
 *  8. CLASSES CSS
 * ------------------------------------------------------------------------------
 *
 *  | classe               | posée sur     | quand                                  |
 *  |----------------------|---------------|----------------------------------------|
 *  | `IncaToolbar`        | la barre      | toujours                               |
 *  | `horizontal`         | la barre      | `layout: 'horizontal'`                 |
 *  | `disabled`           | la barre      | entre `disable()` et `enable()`        |
 *  | `inca-tool-group`    | un groupe     | un conteneur créé par `group:` , § 5 bis|
 *  | `inca-tool`          | chaque bouton | toujours                               |
 *  | `active`             | un bouton     | il est l'outil courant , PROJECTION    |
 *  | `disabled`           | un bouton     | grisé, globalement ou individuellement |
 *
 *  ⚠️ Toute lecture groupée doit être portée par `.inca-tool`, jamais par
 *  `.active` nu : cette classe est très employée ailleurs dans une page.
 *
 * ------------------------------------------------------------------------------
 *  9. ATTRIBUTS DE DONNÉES
 * ------------------------------------------------------------------------------
 *
 *  | attribut                 | valeur              | rôle                              |
 *  |--------------------------|---------------------|-----------------------------------|
 *  | `data-tool-name`         | le `name`           | atteindre un bouton depuis l'hôte |
 *  | `data-tool-kind`         | `tool` / `button`   | le DOM déclare, l'état décide     |
 *  | `data-tool-disabled-by`  | `tool`              | grisé par `setDisabled` , `enable()` ne le relève pas |
 *  | `data-tool-group`        | le `group`          | sur le conteneur du groupe        |
 *
 * ------------------------------------------------------------------------------
 *  10. ⚠️ CYCLE DE VIE
 * ------------------------------------------------------------------------------
 *
 *  `on()` sans `off()` fuit. Si l'application reconstruit un sous-système qui
 *  s'abonne , un moteur de rendu recréé, une vue remontée , chaque abonnement
 *  retient, par sa fermeture, tout ce que l'abonné capture. Gardez la référence
 *  de votre rappel et rendez-la à `off()` au démontage.
 *
 *  `IncaToolbar.dispose()` et `IncaTool.dispose()` font ce ménage pour ce que
 *  la bibliothèque a posé elle-même.
 *
 * ------------------------------------------------------------------------------
 *  11. ACCESSIBILITÉ
 * ------------------------------------------------------------------------------
 *
 *  Les boutons sont de vrais `<button type="button">` , donc atteignables au
 *  clavier, actionnables par Entrée et Espace, et ils ne soumettent pas un
 *  formulaire qui les contiendrait. Un `type: 'tool'` porte `aria-pressed`,
 *  tenu à jour par la projection. L'infobulle passe par `title` ; si votre
 *  bouton n'a pas de texte, ajoutez-lui un `aria-label`.
 *
 * ------------------------------------------------------------------------------
 *  12. PIÈGES CONNUS
 * ------------------------------------------------------------------------------
 *
 *   - oublier `type: 'tool'` , le bouton n'arme rien, en silence ;
 *   - poser `active` à la main , ce n'est plus l'état, c'est son reflet ;
 *   - s'abonner sans se désabonner , voir § 10 ;
 *   - croire qu'`enable()` remet tout à disponible , il respecte désormais les
 *     boutons grisés individuellement, et c'est le contraire de la version 1 ;
 *   - supposer qu'un nom d'outil a un bouton , ce n'est pas garanti.
 *
 * ------------------------------------------------------------------------------
 *  13. JOURNAL DES VERSIONS
 * ------------------------------------------------------------------------------
 *
 *  2.1.0 , 2026-10-28
 *    + `group` et `groupLabel` sur `IncaTool` : conteneur `.inca-tool-group`
 *      par famille de boutons, masqué de lui-même quand plus aucun bouton n'y
 *      est visible. `IncaToolbar.refreshGroups()`. Sans `group`, le DOM est
 *      rigoureusement celui de la 2.0 , aucune rupture.
 *
 *  2.0.0 , 2026-08-24
 *    ⚠️ RUPTURE : la bascule d'un clic se décide sur le GESTIONNAIRE et non
 *        plus sur la classe CSS. Un hôte qui posait ou retirait `active` à la
 *        main pour piloter l'état doit passer par `setActiveTool()`.
 *    ⚠️ RUPTURE : `enable()` ne relève plus un bouton grisé par `setDisabled`.
 *    + `InternalToolManager.off()`, et `emit()` qui isole les exceptions d'un
 *      abonné pour ne pas couper les suivants.
 *    + `IncaToolbar` : `setActiveTool`, `syncToolStates`, `setPosition`,
 *      `dispose`, et l'option `toolManager` pour partager un état.
 *    + `IncaTool` : `activate`, `setDisabled`, `dispose`.
 *    + `type="button"` sur l'élément, `aria-pressed` sur les outils,
 *      `data-tool-kind` et `data-tool-disabled-by`.
 *    + mode d'emploi complet, et exemple corrigé , celui de la 1.0 omettait
 *      `type: 'tool'` et ne pouvait pas fonctionner.
 *
 *  1.0.0 , 2025
 *    Version d'origine.
 *
 * ------------------------------------------------------------------------------
 *  Auteur : Olivier Bigot, Tegula , https://www.vitruve.tech
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ==============================================================================
 */

export const INCA_TOOLS_VERSION = '2.1.0';


/* ============================================================================
 *  L'ÉTAT
 * ========================================================================= */

export class InternalToolManager {
    constructor() {
        this._activeTool = "none";
        this._listeners = {};
    }

    /**
     * ⚠️ RETOUR ANTICIPÉ CONSERVÉ, ET C'EST DÉLIBÉRÉ : ré-armer l'outil déjà
     * armé ne doit pas rejouer les effets de bord des abonnés. Il en découle
     * que l'affichage ne peut pas dépendre du seul événement , voir
     * `IncaToolbar.syncToolStates`.
     */
    setActiveTool(name) {
        if (this._activeTool === name) return;
        this._activeTool = name;
        this.emit("toolChange", name);
    }

    getActiveTool() {
        return this._activeTool;
    }

    isTool(name) {
        return this._activeTool === name;
    }

    on(event, callback) {
        if (typeof callback !== 'function') return;
        if (!this._listeners[event]) this._listeners[event] = [];
        this._listeners[event].push(callback);
    }

    /**
     * ⚠️ LA MOITIÉ MANQUANTE DE `on()`. Sans elle, tout hôte qui reconstruit un
     * sous-système fuit : chaque abonnement est définitif et retient, par sa
     * fermeture, tout ce que l'abonné capture.
     */
    off(event, callback) {
        const liste = this._listeners[event];
        if (!liste) return;
        const i = liste.indexOf(callback);
        if (i !== -1) liste.splice(i, 1);
    }

    /**
     * ⚠️ UN ABONNÉ QUI LÈVE NE DOIT PAS EMPÊCHER LES SUIVANTS, et la copie du
     * tableau n'est pas décorative : un abonné qui se désabonne pendant
     * l'émission modifierait la liste en cours de parcours.
     */
    emit(event, data) {
        (this._listeners[event] || []).slice().forEach((cb) => {
            try {
                cb(data);
            } catch (e) {
                console.error('[inca.tools] abonné en erreur sur « ' + event + ' » :', e);
            }
        });
    }
}


/* ============================================================================
 *  LA BARRE
 * ========================================================================= */

export class IncaToolbar {
    constructor(params = {}) {
        const defauts = {
            container: document.body,
            layout: 'vertical',
            top: '10px',
            left: '10px',
            right: null,
            bottom: null,
            toolManager: null,
        };

        this.params = { ...defauts, ...params };

        if (!this.params.container || !(this.params.container instanceof HTMLElement)) {
            throw new Error('IncaToolbar : « container » doit être un élément HTML valide.');
        }

        this.toolbar = document.createElement('div');
        this.toolbar.classList.add('IncaToolbar');
        this.toolbar.style.position = 'absolute';
        this._applyPositionStyles();

        if (this.params.layout === 'horizontal') {
            this.toolbar.classList.add('horizontal');
        }

        this.params.container.appendChild(this.toolbar);

        // Un gestionnaire fourni permet de partager un même état entre
        // plusieurs barres, ou de le laisser appartenir à l'application.
        this._gestionnaireExterne = !!this.params.toolManager;
        this.toolManager = this.params.toolManager || new InternalToolManager();

        // ⚠️ L'APPARENCE EST UNE PROJECTION DE L'ÉTAT. On la recalcule à chaque
        // changement, et jamais on ne l'interroge pour décider quoi que ce soit.
        this._onToolChange = () => this.syncToolStates();
        this.toolManager.on('toolChange', this._onToolChange);

        // Permet à un IncaTool de retrouver sa barre parente.
        this.toolbar.incaToolbarInstance = this;

        // ⚠️ UN GROUPE SANS BOUTON VISIBLE DISPARAÎT, ET CELA SE DÉDUIT. Un hôte
        // masque ses boutons par `style.display` selon une licence : on ne lui
        // demande pas de tenir une liste de groupes à rafraîchir, on regarde.
        // L'observateur ne surveille que ce qui change la visibilité , `style`,
        // `hidden`, ajout et retrait , jamais `class`, que `active` fait varier
        // à chaque clic. Ses rappels sont déjà groupés en micro-tâche.
        this._observateurGroupes = null;
        if (typeof MutationObserver === 'function') {
            this._observateurGroupes = new MutationObserver(() => this.refreshGroups());
            this._observateurGroupes.observe(this.toolbar, {
                subtree: true,
                childList: true,
                attributes: true,
                attributeFilter: ['style', 'hidden'],
            });
        }
    }

    /**
     * Rend le conteneur du groupe `nom`, en le créant au bout de la barre à sa
     * première apparition : l'ordre des groupes est celui de leur première
     * occurrence. Usage interne, appelé par `IncaTool`.
     *
     * `libelle` ne devient que l'`aria-label` : le premier non vide l'emporte.
     */
    _conteneurDeGroupe(nom, libelle = '') {
        let groupe = Array.from(this.toolbar.children).find(
            (el) => el.classList.contains('inca-tool-group') && el.dataset.toolGroup === nom
        );
        if (!groupe) {
            groupe = document.createElement('div');
            groupe.classList.add('inca-tool-group');
            groupe.dataset.toolGroup = nom;
            groupe.setAttribute('role', 'group');
            this.toolbar.appendChild(groupe);
        }
        if (libelle && !groupe.hasAttribute('aria-label')) {
            groupe.setAttribute('aria-label', libelle);
        }
        return groupe;
    }

    /**
     * Masque tout groupe dont aucun bouton n'est affiché, et le rend dès qu'un
     * bouton réapparaît. Idempotente, appelable à tout moment.
     *
     * ⚠️ ON LIT LE STYLE CALCULÉ, pas `style.display` : un bouton masqué par une
     * règle de feuille de style compte aussi. Hors du document le style calculé
     * est vide, et le bouton est alors tenu pour visible.
     *
     * ⚠️ ON N'ÉCRIT QUE SI LA VALEUR CHANGE : écrire `hidden` à l'identique
     * produit tout de même un enregistrement de mutation, donc un rappel de
     * l'observateur, donc une boucle.
     */
    refreshGroups() {
        this.toolbar.querySelectorAll(':scope > .inca-tool-group').forEach((groupe) => {
            const boutons = groupe.querySelectorAll('.inca-tool');
            const unVisible = Array.from(boutons).some(
                (b) => !b.hidden && getComputedStyle(b).display !== 'none'
            );
            if (groupe.hidden === unVisible) groupe.hidden = !unVisible;
        });
    }

    _applyPositionStyles() {
        const { top, right, bottom, left } = this.params;
        this.toolbar.style.top = '';
        this.toolbar.style.right = '';
        this.toolbar.style.bottom = '';
        this.toolbar.style.left = '';
        if (top != null) this.toolbar.style.top = top;
        if (right != null) this.toolbar.style.right = right;
        if (bottom != null) this.toolbar.style.bottom = bottom;
        if (left != null) this.toolbar.style.left = left;
    }

    /** Repositionne la barre. Les clés absentes sont laissées telles quelles. */
    setPosition({ top, right, bottom, left } = {}) {
        if (top !== undefined) this.params.top = top;
        if (right !== undefined) this.params.right = right;
        if (bottom !== undefined) this.params.bottom = bottom;
        if (left !== undefined) this.params.left = left;
        this._applyPositionStyles();
    }

    getToolbar() {
        return this.toolbar;
    }

    getToolManager() {
        return this.toolManager;
    }

    /**
     * Recalcule l'apparence des boutons depuis l'état du gestionnaire.
     *
     * ⚠️ IDEMPOTENTE, ET APPELABLE À TOUT MOMENT. C'est nécessaire, pas
     * élégant : `setActiveTool` sort tôt quand la valeur ne change pas et
     * n'émet alors rien. Une projection branchée sur le seul événement ne
     * convergerait donc pas après un `enable()` ou un remontage.
     *
     * ⚠️ LE PÉRIMÈTRE EST `.inca-tool` DE CETTE BARRE, jamais `.active` nu :
     * cette classe est très employée ailleurs dans une page, et un balayage
     * trop large éteindrait des onglets, des vignettes ou des menus.
     *
     * ⚠️ Un nom d'outil sans bouton , « none », ou un outil purement logiciel ,
     * éteint simplement toute la barre. Pas d'erreur, pas de recherche d'un
     * bouton inexistant.
     */
    syncToolStates() {
        const actif = this.toolManager.getActiveTool();
        this.toolbar.querySelectorAll('.inca-tool').forEach((btn) => {
            const estOutil = btn.dataset.toolKind === 'tool';
            const arme = estOutil && btn.dataset.toolName === actif;
            btn.classList.toggle('active', arme);
            if (estOutil) btn.setAttribute('aria-pressed', String(arme));
        });
    }

    /**
     * Arme un outil par son nom, exactement comme un clic sur son bouton.
     *
     * C'était le trou de l'API de la version 1 : `deactivate()` existait, rien
     * pour l'inverse. Un hôte ne pouvait armer un outil qu'en simulant un clic
     * ou en posant la classe à la main , et poser la classe à la main est
     * précisément ce qui faisait diverger les deux états.
     */
    setActiveTool(name) {
        this.toolManager.setActiveTool(name);
        this.syncToolStates();          // couvre le retour anticipé
        (this._liees || []).forEach((b) => b.syncToolStates());
    }

    /** Désarme tout. Idempotente, y compris si rien n'était armé. */
    clearActiveTool() {
        this.setActiveTool('none');
    }

    /**
     * Rattache une barre SATELLITE à celle-ci (même gestionnaire d'outils exigé).
     *
     * ⚠️ `enable()`, `disable()`, `syncToolStates()` et `dispose()` se propagent
     * aux barres liées : un hôte qui répartit ses boutons sur deux barres n'a
     * ainsi qu'une barre à piloter, et n'oublie pas la seconde.
     */
    lier(autre) {
        if (!autre || autre === this) return;
        if (autre.toolManager !== this.toolManager) {
            console.warn('[inca.tools] lier() : les deux barres doivent partager leur gestionnaire.');
        }
        (this._liees ||= []).push(autre);
    }

    disable() {
        this.toolbar.querySelectorAll('.inca-tool').forEach((btn) => {
            btn.disabled = true;
            btn.classList.add('disabled');
        });
        this.toolbar.classList.add('disabled');
        (this._liees || []).forEach((b) => b.disable());
    }

    /**
     * ⚠️ NE RELÈVE QUE SA PROPRE MAIN. Un bouton grisé par `IncaTool.setDisabled`
     * porte `data-tool-disabled-by` et n'est PAS réactivé : sans cela, tout
     * grisage conditionnel posé par l'hôte est effacé à chaque `enable()`, et il
     * lui faut le réaffirmer après coup , piège classique, et rupture assumée
     * avec la version 1.
     */
    enable() {
        this.toolbar.querySelectorAll('.inca-tool').forEach((btn) => {
            if (btn.dataset.toolDisabledBy) return;
            btn.disabled = false;
            btn.classList.remove('disabled');
        });
        this.toolbar.classList.remove('disabled');
        (this._liees || []).forEach((b) => b.enable());
    }

    /**
     * Se désabonne et retire la barre du DOM.
     *
     * Le gestionnaire n'est détruit que s'il appartient à la barre : un
     * gestionnaire fourni par l'hôte lui reste.
     */
    dispose({ removeFromDom = true } = {}) {
        (this._liees || []).forEach((b) => b.dispose({ removeFromDom }));
        this._liees = [];
        this.toolManager.off('toolChange', this._onToolChange);
        if (this._observateurGroupes) this._observateurGroupes.disconnect();
        this.toolbar.incaToolbarInstance = null;
        if (removeFromDom) this.toolbar.remove();
    }
}


/* ============================================================================
 *  LE BOUTON
 * ========================================================================= */

export class IncaTool {
    constructor(params, toolManager = null) {
        this.params = params;

        const barre = params.container?.closest?.('.IncaToolbar')?.incaToolbarInstance || null;
        this.toolbarInstance = barre;

        if (toolManager) {
            this.toolManager = toolManager;
            // Un gestionnaire explicite qui n'est pas celui de la barre rendrait
            // la projection de la barre fausse pour ce bouton : il projette
            // alors lui-même.
            if (barre && toolManager !== barre.getToolManager()) {
                console.warn('[inca.tools] « ' + (params.name || '?') + ' » : gestionnaire '
                    + 'explicite différent de celui de sa barre, projection autonome.');
                this.toolbarInstance = null;
            }
        } else if (barre) {
            this.toolManager = barre.getToolManager();
        } else {
            console.warn('[inca.tools] « ' + (params.name || '?') + ' » : aucune barre parente, '
                + 'gestionnaire privé. L\'exclusion mutuelle et getActiveTool() ne '
                + 'porteront que sur ce bouton.');
            this.toolManager = new InternalToolManager();
        }

        this.button = document.createElement('button');
        // ⚠️ Sans `type`, un `<button>` SOUMET le formulaire qui le contient.
        this.button.type = 'button';
        this.button.classList.add('inca-tool');
        this.button.title = params.tooltip || '';
        if (params.name) this.button.dataset.toolName = params.name;

        // ⚠️ LE DOM PORTE LA DÉCLARATION, LE GESTIONNAIRE PORTE L'ÉTAT : la
        // projection est alors une fonction pure des deux, et se passe d'un
        // registre d'instances.
        this._estOutil = params.type === 'tool';
        this.button.dataset.toolKind = this._estOutil ? 'tool' : 'button';
        if (this._estOutil) this.button.setAttribute('aria-pressed', 'false');

        if (params.svg) {
            this.button.innerHTML = params.svg;
        } else if (params.img) {
            this.button.style.background = params.img;
        }

        // ⚠️ LE GROUPE SE DÉCIDE SUR LA BARRE RÉELLEMENT PARENTE, pas sur
        // `toolbarInstance`, remis à null plus haut quand le gestionnaire est
        // explicite : ce cas ne change rien au rangement dans le DOM.
        let hote = params.container;
        if (params.group) {
            if (barre) {
                hote = barre._conteneurDeGroupe(String(params.group), params.groupLabel || '');
            } else {
                console.warn('[inca.tools] « ' + (params.name || '?') + ' » : `group` ignoré, '
                    + 'aucune barre parente.');
            }
        }
        hote.appendChild(this.button);

        this._onClick = (e) => this.handleToolClick(e);
        this.button.addEventListener('click', this._onClick);

        // Dans une barre, c'est elle qui projette pour tout le monde. Hors
        // barre, le bouton suit son gestionnaire lui-même.
        if (!this.toolbarInstance) {
            this._onToolChange = () => this._projeter();
            this.toolManager.on('toolChange', this._onToolChange);
        }
    }

    handleToolClick(event) {
        event.preventDefault();

        if (this._estOutil) {
            // ⚠️ ON INTERROGE LE GESTIONNAIRE, PLUS LE DOM. La version 1 lisait
            // `this.button.classList.contains('active')` alors que tout le reste
            // lisait `getActiveTool()` : deux mémoires pour un même état, et dès
            // qu'elles divergeaient ce clic faisait l'INVERSE de ce qu'il
            // annonçait. `isActive()` interrogeait déjà le gestionnaire et
            // n'était jamais appelée ici.
            //
            // `bascule: false` : un clic arme toujours, jamais l'inverse (voir
            // § 5). `setActiveTool` sort tôt sur valeur inchangée, donc
            // recliquer un outil déjà armé n'émet rien.
            const arme = this.toolManager.isTool(this.params.name);
            const desarmer = arme && this.params.bascule !== false;
            this.toolManager.setActiveTool(desarmer ? 'none' : this.params.name);
            this._projeter();
        }

        // ⚠️ L'ACTION S'EXÉCUTE À CHAQUE CLIC, quel que soit l'effet sur l'état
        // , armement, désarmement, ou rien avec `bascule: false` , et sur un
        // bouton simple aussi : recliquer sur un outil armé doit continuer à
        // rouvrir son panneau.
        if (typeof this.params.action === 'function') {
            this.params.action(this.toolManager.getActiveTool());
        }
    }

    /** Arme cet outil. Le pendant de `deactivate()`, qui manquait. */
    activate() {
        if (!this._estOutil) {
            console.warn('[inca.tools] activate() sur un bouton simple : « '
                + (this.params.name || '?') + ' ».');
            return;
        }
        this.toolManager.setActiveTool(this.params.name);
        this._projeter();
    }

    deactivate() {
        if (this.isActive()) this.toolManager.setActiveTool('none');
        this._projeter();
    }

    isActive() {
        return this._estOutil && this.toolManager.isTool(this.params.name);
    }

    /**
     * Grise ce bouton seul, avec sa raison.
     *
     * ⚠️ `IncaToolbar.enable()` NE LE RELÈVERA PAS : le marqueur
     * `data-tool-disabled-by` dit que ce grisage appartient à l'hôte.
     * ⚠️ Un bouton grisé ne doit jamais rester armé.
     */
    setDisabled(disabled, raison = '') {
        const grise = !!disabled;
        this.button.disabled = grise;
        this.button.classList.toggle('disabled', grise);
        if (grise) {
            this.button.dataset.toolDisabledBy = 'tool';
            this.button.title = raison || this.params.tooltip || '';
            if (this.isActive()) {
                this.toolManager.setActiveTool('none');
                this._projeter();
            }
        } else {
            delete this.button.dataset.toolDisabledBy;
            this.button.title = this.params.tooltip || '';
        }
    }

    onToolChange(callback) {
        this.toolManager.on('toolChange', callback);
    }

    /** Se désabonne et retire le bouton du DOM. */
    dispose({ removeFromDom = true } = {}) {
        this.button.removeEventListener('click', this._onClick);
        if (this._onToolChange) this.toolManager.off('toolChange', this._onToolChange);
        if (removeFromDom) {
            const parent = this.button.parentElement;
            this.button.remove();
            // Un groupe qui n'a plus aucun bouton n'a plus de raison d'exister.
            if (parent && parent.classList.contains('inca-tool-group') && !parent.firstElementChild) {
                parent.remove();
            }
        }
    }

    _projeter() {
        if (this.toolbarInstance) {
            this.toolbarInstance.syncToolStates();
            return;
        }
        const arme = this.isActive();
        this.button.classList.toggle('active', arme);
        if (this._estOutil) this.button.setAttribute('aria-pressed', String(arme));
    }
}
