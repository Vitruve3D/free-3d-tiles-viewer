/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  IncaPopup — Bibliothèque de fenêtres interactives
 *  Tegula — (c) 2025
 * ============================================================================
 *  Module JavaScript autonome (aucune dépendance) pour créer des fenêtres
 *  déplaçables, redimensionnables, ancrables et tabulées dans un visualiseur
 *  web. Compatible souris et touch.
 *
 *  Auteur : Olivier Bigot — Tegula (https://www.vitruve.tech)
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 *
 * ============================================================================
 *  OPTIONS — paramètres du constructeur  new IncaPopup(parent, { ... })
 * ============================================================================
 *
 *  ── Identité ────────────────────────────────────────────────────────────────
 *  id               {string}         Identifiant unique de la popup.
 *                                    Défaut : "incapopup" + timestamp
 *
 *  ── Contenu ─────────────────────────────────────────────────────────────────
 *  title            {string}         Texte du header.                      ""
 *  template         {string}         URL d'un fichier HTML chargé dans
 *                                    la zone de contenu.                   null
 *  tabs             {Array}          Onglets : [{label, content}] où
 *                                    content est une string HTML ou un
 *                                    HTMLElement. Crée une barre d'onglets
 *                                    au-dessus de la zone de contenu.      null
 *  buttons          {Array}          Boutons dans le footer :
 *                                    [{text, className, onClick}].         null
 *
 *  ── Dimensions ──────────────────────────────────────────────────────────────
 *  width            {string|number}  Largeur CSS ("400px", "50%", "auto"). "auto"
 *  height           {string|number}  Hauteur CSS.                          "auto"
 *  minWidth         {number}         Largeur minimale en px (resize).      200
 *  minHeight        {number}         Hauteur minimale en px (resize).      200
 *  maxWidth         {number}         Largeur maximale en px.               null
 *  maxHeight        {number}         Hauteur maximale en px.               null
 *
 *  ── Position ────────────────────────────────────────────────────────────────
 *  left             {string|number}  Position H ("center", px, %).         "center"
 *  top              {string|number}  Position V ("center", px, %).         "center"
 *  right            {string|number}  Ancre droite (annule left).           null
 *  bottom           {string|number}  Ancre basse (annule top).             null
 *  anchorContainer  {Element|IncaPopup}  Parent DOM pour positionnement
 *                                    absolu (la popup est insérée dedans). null
 *  anchorTo         {Element}        Attache la popup à un élément DOM.
 *                                    La position est recalculée au
 *                                    scroll/resize de la fenêtre.          null
 *  anchorPosition   {string}         Direction d'ancrage par rapport à
 *                                    anchorTo : "bottom-left" (défaut),
 *                                    "bottom-right", "top-left",
 *                                    "top-right", "left", "right".         "bottom-left"
 *  anchorOffset     {number}         Espace en px entre anchorTo et
 *                                    la popup.                             4
 *
 *  ── Comportement ────────────────────────────────────────────────────────────
 *  autoOpen         {boolean}        Ouvre la popup à la création.         true
 *  modal            {boolean}        Overlay sombre + focus trap clavier.  false
 *  draggable        {boolean}        Déplacement par le header
 *                                    (souris et touch).                    false
 *  resizable        {boolean}        Redimensionnement par les bords.      false
 *  fullscreen       {boolean}        Démarrer en plein écran.              false
 *  closeButton      {boolean}        Bouton ✕ dans le header.              true
 *  closeOnEscape    {boolean}        Fermer sur touche Escape.             true
 *  closeOnOverlayClick {boolean}     Fermer d'un clic sur le fond sombre
 *                                    d'une fenêtre modale (usage courant pour
 *                                    une fenêtre d'information ou de choix ;
 *                                    à laisser à false pour un formulaire : un
 *                                    clic de travers ferait perdre la saisie).
 *                                    Seule la fenêtre modale du dessus se ferme. false
 *  enlargeable      {boolean}        Bouton plein écran dans le header.    false
 *  reduceable       {boolean}        Bouton réduction (collapse au header). false
 *  dependsOn        {IncaPopup}      Ferme cette popup automatiquement
 *                                    quand la popup parente est fermée.    false
 *  group            {string}         Groupe exclusif : une seule popup
 *                                    du même groupe visible à la fois.     null
 *  animation        {string}         Animation d'ouverture/fermeture :
 *                                    "fade" | "slide-down" | "zoom".       null
 *  isolateEvents    {boolean}        Ne laisse pas remonter vers l'ancêtre les
 *                                    gestes faits sur la fenêtre (pointerdown,
 *                                    mousedown, touchstart, dblclick, wheel,
 *                                    contextmenu). Pour une fenêtre posée DANS
 *                                    une carte ou un canevas qui écoute ces
 *                                    gestes : sans cela, glisser l'en-tête
 *                                    déplace la carte et la molette la zoome. false
 *
 *  ── Affichage ───────────────────────────────────────────────────────────────
 *  displayHeader    {boolean}        Afficher le header.                   true
 *  displayFooter    {boolean}        Afficher le footer.                   false
 *  overflow         {string}         CSS overflow de la popup entière.     "auto"
 *  overflowContent  {string}         CSS overflow de la zone de contenu
 *                                    uniquement (remplace overflow pour
 *                                    le contenu — utile pour les dropdowns
 *                                    dépassants).                          null
 *  border           {string}         CSS border.                           "none"
 *  borderRadius     {string}         CSS border-radius.                    "4px"
 *  boxShadow        {boolean}        Ombre portée.                         true
 *  themeHeaders     {object}         Style header/footer :
 *                                    { background, border }.
 *  themeFontFamily  {string}         Police globale.
 *  themeContentBackground {string}   Fond de la zone de contenu.
 *  themeContentFontColor  {string}   Couleur du texte du contenu.
 *  themeHeadersFontColor  {string}   Couleur du texte header/footer.
 *  handle           {string}         Classe CSS de la poignée SE.          "inca-popup-footer"
 *
 * ============================================================================
 *  CALLBACKS
 * ============================================================================
 *  Tous les callbacks reçoivent `this` = élément DOM de la popup.
 *  Les callbacks de resize/drag reçoivent { width, height, left, top }
 *  en premier argument.
 *
 *  onOpen()                  Après ouverture.
 *  onClose()                 Après fermeture (fin de transition CSS).
 *  onDragStart(dims)         Début de déplacement.
 *  onDragActive(dims)        Pendant le déplacement.
 *  onDragStop(dims)          Fin de déplacement.
 *  onResizeStart(dims)       Début de redimensionnement.
 *  onResizeActive(dims)      Pendant le redimensionnement.
 *  onResizeStop(dims)        Fin de redimensionnement.
 *  onEnlarge()               Passage en plein écran ou ré-expansion.
 *  onReduce()                Réduction au header (collapse) ou sortie plein écran.
 *  beforeContentLoad()       Avant chargement d'un template.
 *  onContentLoad(err?)       Après chargement d'un template (err si erreur).
 *
 * ============================================================================
 *  API INSTANCE
 * ============================================================================
 *  openPopup()               Ouvre / affiche la popup.
 *  closePopup()              Ferme la popup (avec transition CSS).
 *  destroy()                 Supprime du DOM et nettoie tous les listeners.
 *  isOpen()        → bool    La popup est-elle visible ?
 *  setTitle(text)            Modifie le titre du header.
 *  setRightTitle(text)       Modifie la zone droite du header.
 *  setFooter(text)           Modifie la zone gauche du footer.
 *  setRightFooter(text)      Modifie la zone droite du footer.
 *  setContent(html|Element)  Remplace le contenu (string HTML ou Element).
 *  getContent()    → Element Zone de contenu (.inca-popup-content).
 *  addContent(url, pos, cb)  Charge un HTML partiel ("append"|"prepend").
 *  loadTemplate(url)         Charge un template HTML complet.
 *  moveToTop()               Amène la popup au premier plan.
 *  switchTab(index)          Active l'onglet à l'index donné.
 *
 * ============================================================================
 *  API STATIQUE
 * ============================================================================
 *  IncaPopup.getById(id)           → instance ou null
 *  IncaPopup.closeTopmostPopup()   Ferme la popup visible la plus haute
 *                                  (respecte closeOnEscape).
 *  IncaPopup.closeDependents(p)    Ferme les popups dépendantes de p.
 *  IncaPopup.getMaxZIndex()        → z-index disponible (compteur interne).
 *
 * ============================================================================
 */

export class IncaPopup {

    static activePopups  = [];
    static _zCounter     = 1000;
    static _registry     = new Map();
    static _stylesReady  = false;

    constructor(parent, params = {}) {

        const defaultParams = {
            id:                     "incapopup" + Date.now(),
            dependsOn:              false,
            title:                  "",
            width:                  "auto",
            height:                 "auto",
            left:                   "center",
            top:                    "center",
            right:                  null,
            bottom:                 null,
            fullscreen:             false,
            modal:                  false,
            autoOpen:               true,
            draggable:              false,
            resizable:              false,
            closeButton:            true,
            closeOnEscape:          true,
            closeOnOverlayClick:    false,
            enlargeable:            false,
            reduceable:             false,
            displayFooter:          false,
            displayHeader:          true,
            overflow:               "auto",
            overflowContent:        null,
            border:                 "none",
            themeHeaders: {
                background: "linear-gradient(to bottom, #c6cddb, #4a88a5)",
                border:     "none"
            },
            themeFontFamily:        "Verdana,Arial,sans-serif",
            themeContentBackground: "rgba(255,255,255,1)",
            themeContentFontColor:  "#000000",
            themeHeadersFontColor:  "#ffffff",
            borderRadius:           "4px",
            boxShadow:              true,
            anchorContainer:        null,
            anchorTo:               null,
            anchorPosition:         "bottom-left",
            anchorOffset:           4,
            group:                  null,
            tabs:                   null,
            animation:              null,
            isolateEvents:          false,
            onDragStart:            null,
            onDragActive:           null,
            onDragStop:             null,
            onResizeStart:          null,
            onResizeActive:         null,
            onResizeStop:           null,
            onOpen:                 null,
            onClose:                null,
            onEnlarge:              null,
            onReduce:               null,
            beforeContentLoad:      null,
            onContentLoad:          null,
            template:               null,
            buttons:                null,
            handle:                 "inca-popup-footer",
            minWidth:               200,
            minHeight:              200,
            maxWidth:               null,
            maxHeight:              null,
            layout:                 null
        };

        this.params    = { ...defaultParams, ...params };
        this.events    = this.params;
        this.dependsOn = this.params.dependsOn;
        this.parent    = parent;
        this._reduced  = false;

        if (this.params.resizable && !this.params.displayFooter) {
            this.params.displayFooter = true;
        }

        // Layout mode : resizable par défaut, footer nécessaire pour les poignées
        if (this.params.layout && this.params.resizable !== false) {
            this.params.resizable     = true;
            this.params.displayFooter = true;
        }

        IncaPopup._initStyles();
        if (IncaPopup._registry.size === 0) document.addEventListener("keydown", IncaPopup._onEscape);
        IncaPopup._registry.set(this.params.id, this);

        this.createPopup();
        if (this.params.isolateEvents) this._isolateEvents();

        if (this.params.draggable)   this.makeDraggable();
        if (this.params.enlargeable) this.enableFullscreen();

        if (this.params.layout) {
            // Enregistrement dans le LayoutManager AVANT openPopup pour éviter
            // tout flash de position incorrecte
            this._layoutMgr = LayoutManager.forContainer(this.parent);
            this._layoutMgr.register(this);
            if (this.params.autoOpen) this.openPopup();
        } else {
            if (this.params.autoOpen) this.openPopup();
        }
    }

    // ─── Styles injectés une seule fois ────────────────────────────────────────
    static _initStyles() {
        if (IncaPopup._stylesReady) return;
        IncaPopup._stylesReady = true;
        const s = document.createElement("style");
        s.id = "inca-popup-injected";
        s.textContent = `
/* ── Animations ─────────────────────────────────────────────────────────── */
.inca-popup.inca-anim-fade{opacity:0;transition:opacity .25s ease}
.inca-popup.inca-anim-fade.visible{opacity:1}
.inca-popup.inca-anim-slide-down{opacity:0;transform:translateY(-16px);transition:opacity .25s ease,transform .25s ease}
.inca-popup.inca-anim-slide-down.visible{opacity:1;transform:translateY(0)}
.inca-popup.inca-anim-zoom{opacity:0;transform:scale(.88);transition:opacity .2s ease,transform .2s ease}
.inca-popup.inca-anim-zoom.visible{opacity:1;transform:scale(1)}
/* ── Barre d'onglets ─────────────────────────────────────────────────────── */
.inca-popup-tabbar{display:flex;background:rgba(0,0,0,.18);border-bottom:1px solid rgba(0,0,0,.2)}
.inca-popup-tab{flex:1;padding:5px 10px;background:transparent;border:none;border-right:1px solid rgba(0,0,0,.15);cursor:pointer;font-family:inherit;font-size:11px;color:inherit;opacity:.65;transition:opacity .15s;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.inca-popup-tab:last-child{border-right:none}
.inca-popup-tab:hover{opacity:1}
.inca-popup-tab.active{opacity:1;box-shadow:inset 0 -2px 0 rgba(255,255,255,.7)}
/* ── Bouton réduction ────────────────────────────────────────────────────── */
.inca-popup-reduce-button{position:absolute;right:26px;top:50%;transform:translateY(-50%);width:20px;height:20px;cursor:pointer;display:flex;align-items:center;justify-content:center;opacity:.75;color:#fff;font-size:16px;font-weight:bold;line-height:1;user-select:none}
.inca-popup-reduce-button:hover{opacity:1}
/* ── Collapse ────────────────────────────────────────────────────────────── */
.inca-popup--reduced .inca-popup-content,
.inca-popup--reduced .inca-popup-footer,
.inca-popup--reduced .inca-popup-tabbar,
.inca-popup--reduced .inca-popup-resize-left,
.inca-popup--reduced .inca-popup-resize-right,
.inca-popup--reduced .inca-popup-resize-top,
.inca-popup--reduced .inca-popup-resize-bottom,
.inca-popup--reduced .inca-popup-resize{display:none!important}
        `;
        document.head.appendChild(s);
    }

    // ─── Création de la popup ──────────────────────────────────────────────────
    createPopup() {
        this.popup = document.createElement("div");
        this.popup.id = this.params.id;
        this.popup.className = "inca-popup";
        this.popup.setAttribute("role", "dialog");
        this.popup.setAttribute("aria-modal", this.params.modal ? "true" : "false");
        if (this.params.boxShadow === false) this.popup.classList.add("no-shadow");
        if (this.params.animation) this.popup.classList.add(`inca-anim-${this.params.animation}`);

        this.popup.style.position   = (this.params.anchorContainer || this.params.layout) ? "absolute" : "fixed";
        this.popup.style.visibility = "hidden";
        this.popup.incaInstance     = this;

        this.popup.style.width      = typeof this.params.width  === "number" ? `${this.params.width}px`  : this.params.width;
        this.popup.style.height     = typeof this.params.height === "number" ? `${this.params.height}px` : this.params.height;
        this.popup.style.zIndex     = IncaPopup.getMaxZIndex();
        this.popup.style.background = "rgba(255,255,255,0)";
        this.popup.style.fontFamily = this.params.themeFontFamily;
        this.popup.style.color      = this.params.themeContentFontColor;
        this.popup.style.boxShadow  = this.params.boxShadow ? "0px 5px 7px rgba(0,0,0,0.7)" : "0px 0px 10px rgba(0,0,0,0.5)";
        this.popup.style.border     = this.params.border;
        this.popup.style.overflow   = this.params.overflow;
        this.popup.style.borderRadius = this.params.borderRadius;

        // Position horizontale
        if (this.params.right != null) {
            this.popup.style.right = typeof this.params.right === "number" ? `${this.params.right}px` : this.params.right;
            this.popup.style.left  = "auto";
        } else if (this.params.left === "center") {
            this.popup.style.left  = "50%";
            this.popup.style.right = "auto";
        } else if (this.params.left != null) {
            this.popup.style.left  = typeof this.params.left === "number" ? `${this.params.left}px` : this.params.left;
            this.popup.style.right = "auto";
        } else {
            this.popup.style.left  = "0px";
            this.popup.style.right = "auto";
        }

        // Position verticale
        if (this.params.bottom != null) {
            this.popup.style.bottom = typeof this.params.bottom === "number" ? `${this.params.bottom}px` : this.params.bottom;
            this.popup.style.top    = "auto";
        } else if (this.params.top === "center" && this.params.bottom == null) {
            this.popup.style.top    = "50%";
            this.popup.style.bottom = "auto";
        } else if (this.params.top != null) {
            this.popup.style.top    = typeof this.params.top === "number" ? `${this.params.top}px` : this.params.top;
            this.popup.style.bottom = "auto";
        } else {
            this.popup.style.top    = "0px";
            this.popup.style.bottom = "auto";
        }

        const needCenterX = (this.params.left === "center" && this.params.right == null);
        const needCenterY = (this.params.top  === "center" && this.params.bottom == null);
        const transforms  = [];
        if (needCenterX) transforms.push("translateX(-50%)");
        if (needCenterY) transforms.push("translateY(-50%)");
        this.popup.style.transform = transforms.length ? transforms.join(" ") : "none";

        // Header
        if (this.params.title && this.params.displayHeader) {
            this.createHeader();
            this.popup.setAttribute("aria-labelledby", this.params.id + "-title");
        }

        // Zone de contenu
        this.content = document.createElement("div");
        this.content.className = "inca-popup-content";
        this.content.style.background  = this.params.themeContentBackground;
        this.content.style.color       = this.params.themeContentFontColor;
        this.content.style.overflow    = this.params.overflowContent ?? this.params.overflow;
        this.content.style.fontFamily  = this.params.themeFontFamily;
        this.popup.appendChild(this.content);
        this.content.incaPopup = this;

        // Onglets
        if (this.params.tabs) this._createTabs(this.params.tabs);

        // Footer
        if (this.params.displayFooter) this.createFooter();

        // Ajout au DOM
        if (this.params.layout) {
            // Mode layout : insérer directement dans le parent, qui devient le référentiel de coordonnées
            const cnt = this.parent instanceof HTMLElement ? this.parent : document.body;
            if (!['relative', 'absolute', 'fixed'].includes(getComputedStyle(cnt).position))
                cnt.style.position = 'relative';
            cnt.appendChild(this.popup);
        } else if (this.params.anchorContainer) {
            let anchor = this.params.anchorContainer;
            if (anchor?.popup) anchor = anchor.popup;
            if (!(anchor instanceof HTMLElement)) {
                console.warn("⚠️ anchorContainer n'est pas un élément DOM valide :", anchor);
                return;
            }
            const container = anchor.classList.contains("inca-popup")
                ? anchor.querySelector(".inca-popup-content")
                : anchor;
            if (!container) {
                console.warn("⚠️ Aucun conteneur valide trouvé pour ancrer la popup.");
                return;
            }
            // Le container doit être un repère de positionnement ; ne pas toucher à un container déjà positionné
            if (getComputedStyle(container).position === "static") container.style.position = "relative";
            container.appendChild(this.popup);
        } else {
            document.body.appendChild(this.popup);
        }

        // Modal overlay
        if (this.params.modal) {
            this.popup.dataset.modal = "true";
            if (!document.getElementById("linca-modal")) {
                const modal = document.createElement("div");
                modal.id = "linca-modal";
                Object.assign(modal.style, {
                    position: "fixed", display: "none",
                    left: "0", top: "0", width: "100vw", height: "100vh",
                    opacity: "0.6", backgroundColor: "black"
                });
                // Clic sur le fond : ferme la fenêtre modale du dessus si elle l'accepte (option closeOnOverlayClick).
                // ⚠️ Le fond est UN seul élément partagé, détruit avec la dernière fenêtre modale : on rebranche l'écouteur à chaque création.
                modal.addEventListener("click", IncaPopup._onOverlayClick);
                document.body.appendChild(modal);
            }
        }

        if (!this.params.layout) this.setSizeAndPosition();
        if (this.params.template) this.loadTemplate(this.params.template);
        if (this.params.buttons)  this.createButtons(this.params.buttons);
    }

    // ─── Header ────────────────────────────────────────────────────────────────
    createHeader() {
        this.header = document.createElement("div");
        this.header.className        = "inca-popup-header";
        this.header.dataset.role     = "popup-title";
        this.header.style.background = this.params.themeHeaders.background;
        this.header.style.border     = this.params.themeHeaders.border;
        this.header.style.cursor     = this.params.draggable ? "move" : "default";
        this.header.style.color      = this.params.themeHeadersFontColor;
        this.header.style.fontFamily = this.params.themeFontFamily;

        const span = document.createElement("span");
        span.className   = "inca-title";
        span.id          = this.params.id + "-title";
        span.style.cssText = "position:absolute;padding-top:0;padding-left:8px";
        span.textContent = this.params.title;
        this.header.appendChild(span);

        const headerRight = document.createElement("span");
        headerRight.className = "header-right-title";
        headerRight.style.cssText = "position:absolute;top:50%;transform:translateY(-50%);right:40px;padding:0 8px";
        this.header.appendChild(headerRight);

        if (this.params.reduceable) {
            const btn = document.createElement("div");
            btn.className   = "inca-popup-reduce-button";
            btn.textContent = "−";
            btn.title       = window.__i18nT?.("popup.reduire") ?? "Réduire";
            btn.addEventListener("click", (e) => { e.stopPropagation(); this._toggleReduce(); });
            this.header.appendChild(btn);
        }

        if (this.params.closeButton) {
            const closeButton = document.createElement("div");
            closeButton.className = "inca-popup-close-button";
            closeButton.addEventListener("click", () => this.closePopup());
            this.header.appendChild(closeButton);
        }

        this.header.addEventListener("mousedown", () => this.moveToTop());
        this.popup.appendChild(this.header);
    }

    // ─── Footer ────────────────────────────────────────────────────────────────
    createFooter() {
        this.footer = document.createElement("div");
        this.footer.className = "inca-popup-footer";
        Object.assign(this.footer.style, this.params.themeHeaders);
        this.footer.style.color = this.params.themeHeadersFontColor;
        if (this.params.borderRadius) {
            this.footer.style.borderBottomLeftRadius  = this.params.borderRadius;
            this.footer.style.borderBottomRightRadius = this.params.borderRadius;
        }
        this.footer.addEventListener("mousedown", () => this.moveToTop());
        this.popup.appendChild(this.footer);

        const footerLeft = document.createElement("span");
        footerLeft.className  = "footer-left-title";
        footerLeft.style.cssText = "position:absolute;left:8px;top:50%;transform:translateY(-50%);padding:0 4px";
        this.footer.appendChild(footerLeft);

        const footerRight = document.createElement("span");
        footerRight.className = "footer-right-title";
        footerRight.style.cssText = "position:absolute;right:50px;top:50%;transform:translateY(-50%);padding:0 4px";
        this.footer.appendChild(footerRight);

        if (this.params.resizable) this.makeResizable();
    }

    // ─── Onglets ───────────────────────────────────────────────────────────────
    _createTabs(tabs) {
        const tabBar = document.createElement("div");
        tabBar.className = "inca-popup-tabbar";
        this.popup.insertBefore(tabBar, this.content);

        this._tabButtons = [];
        this._tabPanels  = tabs.map((tab, i) => {
            const btn = document.createElement("button");
            btn.className   = "inca-popup-tab";
            btn.textContent = tab.label;
            btn.addEventListener("click", () => this.switchTab(i));
            tabBar.appendChild(btn);
            this._tabButtons.push(btn);

            const panel = document.createElement("div");
            panel.className    = "inca-popup-tab-panel";
            panel.style.display = "none";
            if (typeof tab.content === "string")        panel.innerHTML = tab.content;
            else if (tab.content instanceof HTMLElement) panel.appendChild(tab.content);
            this.content.appendChild(panel);
            return panel;
        });

        this._tabBar    = tabBar;
        this._activeTab = 0;
        this.switchTab(0);
    }

    switchTab(index) {
        if (!this._tabPanels) return;
        this._activeTab = index;
        this._tabPanels.forEach((panel, i) => { panel.style.display = i === index ? "block" : "none"; });
        this._tabButtons.forEach((btn, i) => { btn.classList.toggle("active", i === index); });
    }

    // ─── Réduction (collapse au header) ───────────────────────────────────────
    _toggleReduce() {
        this._reduced = !this._reduced;
        this.popup.classList.toggle("inca-popup--reduced", this._reduced);
        const btn = this.header?.querySelector(".inca-popup-reduce-button");
        if (btn) btn.textContent = this._reduced ? "+" : "−";
        if (this._reduced) {
            if (typeof this.events.onReduce  === "function") this.events.onReduce.call(this.popup);
        } else {
            if (typeof this.events.onEnlarge === "function") this.events.onEnlarge.call(this.popup);
        }
    }

    // ─── Ancrage à un élément DOM ──────────────────────────────────────────────
    _updateAnchorPosition() {
        const anchor = this.params.anchorTo;
        if (!anchor) return;
        const rect   = anchor.getBoundingClientRect();
        const pw     = this.popup.offsetWidth;
        const ph     = this.popup.offsetHeight;
        const off    = this.params.anchorOffset;
        let left, top;
        switch (this.params.anchorPosition) {
            case "bottom-right": left = rect.right  - pw;       top = rect.bottom + off; break;
            case "top-left":     left = rect.left;               top = rect.top - ph - off; break;
            case "top-right":    left = rect.right  - pw;       top = rect.top - ph - off; break;
            case "left":         left = rect.left   - pw - off; top = rect.top; break;
            case "right":        left = rect.right  + off;      top = rect.top; break;
            default:             left = rect.left;               top = rect.bottom + off; // bottom-left
        }
        left = Math.max(0, Math.min(left, window.innerWidth  - pw));
        top  = Math.max(0, Math.min(top,  window.innerHeight - ph));
        this.popup.style.left      = `${left}px`;
        this.popup.style.top       = `${top}px`;
        this.popup.style.transform = "none";
    }

    // ─── Focus trap (accessibilité modale) ────────────────────────────────────
    _trapFocus() {
        if (!this.params.modal) return;
        const sel      = 'button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])';
        const focusable = Array.from(this.popup.querySelectorAll(sel));
        if (!focusable.length) return;
        const first = focusable[0];
        const last  = focusable[focusable.length - 1];
        this._focusTrapHandler = (e) => {
            if (e.key !== "Tab") return;
            if (e.shiftKey) { if (document.activeElement === first) { e.preventDefault(); last.focus(); } }
            else            { if (document.activeElement === last)  { e.preventDefault(); first.focus(); } }
        };
        this.popup.addEventListener("keydown", this._focusTrapHandler);
        first.focus();
    }

    _cleanupFocusTrap() {
        if (this._focusTrapHandler) {
            this.popup.removeEventListener("keydown", this._focusTrapHandler);
            this._focusTrapHandler = null;
        }
    }

    // ─── Resize ────────────────────────────────────────────────────────────────
    makeResizable() {
        if (!this.footer) return;
        const handleClass = this.params.handle || "inca-popup-footer";
        const handle = this.popup.querySelector("." + handleClass);
        if (!handle) {
            console.warn(`Handle element with class "${handleClass}" not found.`);
            return;
        }

        // Bords verrouillés par une contrainte layout ref — pas de poignée sur ces bords
        const _con = new Set();
        if (this.params.layout) {
            for (const edge of ['left', 'right', 'top', 'bottom']) {
                const v = this.params.layout[edge];
                if (v && typeof v === 'object' && v.ref) _con.add(edge);
            }
        }

        const _addResizeHandle = (className, styles, onStart) => {
            const h = document.createElement("div");
            h.className = className;
            Object.assign(h.style, { position: "absolute", zIndex: IncaPopup.getMaxZIndex(), ...styles });
            this.popup.appendChild(h);
            h.addEventListener("mousedown", (e) => { e.stopPropagation(); e.preventDefault(); onStart(e); });
            return h;
        };

        const _startResize = (e, getDelta) => {
            if (typeof this.events.onResizeStart === "function")
                this.events.onResizeStart.call(this.popup, this._getDims());
            const onMove = (ev) => {
                getDelta(ev);
                this._layoutMgr?.propagateFrom(this.params.id);
                if (typeof this.events.onResizeActive === "function")
                    this.events.onResizeActive.call(this.popup, this._getDims());
            };
            const onUp = () => {
                document.removeEventListener("mousemove", onMove);
                document.removeEventListener("mouseup",  onUp);
                this._layoutMgr?.propagateFrom(this.params.id);
                if (typeof this.events.onResizeStop === "function")
                    this.events.onResizeStop.call(this.popup, this._getDims());
            };
            document.addEventListener("mousemove", onMove);
            document.addEventListener("mouseup",   onUp);
        };

        // Bord gauche
        if (!_con.has('left')) {
            _addResizeHandle("inca-popup-resize-left", { left:"0", top:"0", width:"5px", height:"100%", cursor:"w-resize" }, (e) => {
                const sx = e.clientX, sw = this.popup.offsetWidth, sl = this.popup.offsetLeft;
                _startResize(e, (ev) => {
                    const dX = ev.clientX - sx;
                    let nW   = Math.max(this.params.minWidth, sw - dX);
                    if (this.params.maxWidth) nW = Math.min(nW, this.params.maxWidth);
                    this.popup.style.width = `${nW}px`;
                    this.popup.style.left  = `${sl + (sw - nW)}px`;
                });
            });
        }

        // Bord droit
        if (!_con.has('right')) {
            _addResizeHandle("inca-popup-resize-right", { top:"0", right:"0", width:"5px", height:"100%", cursor:"e-resize" }, (e) => {
                const sx = e.clientX, sw = this.popup.offsetWidth;
                const maxW = this.params.maxWidth || window.innerWidth;
                _startResize(e, (ev) => {
                    this.popup.style.width = `${Math.max(this.params.minWidth, Math.min(sw + (ev.clientX - sx), maxW))}px`;
                });
            });
        }

        // Bord haut
        if (!_con.has('top')) {
            _addResizeHandle("inca-popup-resize-top", { top:"0", left:"0", width:"100%", height:"5px", cursor:"n-resize" }, (e) => {
                const sy = e.clientY, sh = this.popup.offsetHeight, st = this.popup.offsetTop;
                _startResize(e, (ev) => {
                    const dY = ev.clientY - sy;
                    let nH   = Math.max(this.params.minHeight, sh - dY);
                    this.popup.style.height = `${nH}px`;
                    this.popup.style.top    = `${st + (sh - nH)}px`;
                });
            });
        }

        // Bord bas
        if (!_con.has('bottom')) {
            _addResizeHandle("inca-popup-resize-bottom", { bottom:"0", left:"0", width:"100%", height:"5px", cursor:"s-resize" }, (e) => {
                const sy = e.clientY, sh = this.popup.offsetHeight;
                const maxH = this.params.maxHeight || window.innerHeight;
                _startResize(e, (ev) => {
                    this.popup.style.height = `${Math.max(this.params.minHeight, Math.min(sh + (ev.clientY - sy), maxH))}px`;
                });
            });
        }

        // Poignée SE (coin inférieur droit) — seulement si ni right ni bottom ne sont contraints
        if (!_con.has('right') && !_con.has('bottom')) {
            const rhandle = document.createElement("div");
            rhandle.className = "inca-popup-resize";
            Object.assign(rhandle.style, {
                position:   "absolute", right: "5px", bottom: "5px",
                width:      "20px",     height: "25px",
                opacity:    "0.7",      cursor: "se-resize",
                zIndex:     IncaPopup.getMaxZIndex() + 1
            });
            handle.appendChild(rhandle);

            // Viewport intercept (empêche les événements de passer pendant le resize)
            let viewport = document.querySelector(".IncaViewport");
            if (!viewport) {
                viewport = document.createElement("div");
                viewport.className = "IncaViewport";
                Object.assign(viewport.style, {
                    position: "fixed", display: "none", inset: "0",
                    zIndex:   IncaPopup.getMaxZIndex() + 1
                });
                document.body.appendChild(viewport);
            }

            rhandle.addEventListener("mousedown", (e) => {
                e.stopPropagation();
                e.preventDefault();
                const sx = e.clientX, sy = e.clientY;
                const sw = this.popup.offsetWidth, sh = this.popup.offsetHeight;
                const pRect = this.popup.offsetParent && this.popup.offsetParent !== document.body
                    ? this.popup.offsetParent.getBoundingClientRect()
                    : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
                let maxW = this.params.maxWidth  ? Math.min(this.params.maxWidth,  pRect.width  - this.popup.offsetLeft) : pRect.width  - this.popup.offsetLeft;
                let maxH = this.params.maxHeight ? Math.min(this.params.maxHeight, pRect.height - this.popup.offsetTop)  : pRect.height - this.popup.offsetTop;

                viewport.style.display = "block";
                if (typeof this.events.onResizeStart === "function")
                    this.events.onResizeStart.call(this.popup, this._getDims());

                const onMove = (ev) => {
                    this.popup.style.width  = `${Math.max(this.params.minWidth,  Math.min(sw + (ev.clientX - sx), maxW))}px`;
                    this.popup.style.height = `${Math.max(this.params.minHeight, Math.min(sh + (ev.clientY - sy), maxH))}px`;
                    this._layoutMgr?.propagateFrom(this.params.id);
                    if (typeof this.events.onResizeActive === "function")
                        this.events.onResizeActive.call(this.popup, this._getDims());
                };
                const onUp = () => {
                    viewport.style.display = "none";
                    document.removeEventListener("mousemove", onMove);
                    document.removeEventListener("mouseup",   onUp);
                    this._layoutMgr?.propagateFrom(this.params.id);
                    if (typeof this.events.onResizeStop === "function")
                        this.events.onResizeStop.call(this.popup, this._getDims());
                };
                document.addEventListener("mousemove", onMove);
                document.addEventListener("mouseup",   onUp);
            });
        }
    }

    // ─── Isolation des gestes (option isolateEvents) ───────────────────────────
    /**
     * Empêche les gestes faits sur la fenêtre d'atteindre l'élément qui la contient (typiquement une carte).
     * ⚠️ Le glissé de l'en-tête écoute `mousedown`/`touchstart` sur l'en-tête, donc SOUS la fenêtre : couper la
     * remontée au niveau de la fenêtre ne le gêne pas. Mais un navigateur envoie `pointerdown` AVANT `mousedown` :
     * une carte qui écoute `pointerdown` démarrait son propre glissé avant que la fenêtre ne prenne le sien.
     */
    _isolateEvents() {
        const GESTES = ["pointerdown", "mousedown", "touchstart", "dblclick", "wheel", "contextmenu"];
        for (const geste of GESTES) {
            this.popup.addEventListener(geste, (e) => e.stopPropagation(), { passive: true });
        }
    }

    // ─── Drag (souris + touch) ─────────────────────────────────────────────────
    makeDraggable() {
        if (!this.header) {
            console.warn("L'en-tête n'est pas défini. Drag désactivé.");
            return;
        }

        const _onDragStart = (e) => {
            if (!this.params.draggable) return;
            if (e.target.classList.contains("inca-popup-close-button") || e.target.classList.contains("inca-popup-reduce-button")) return;
            e.preventDefault();
            e.stopPropagation();

            const pt     = e.touches?.[0] ?? e;
            const startX = pt.clientX;
            const startY = pt.clientY;

            // Snapshot visual position via getBoundingClientRect (accounts for translateX(-50%) centering),
            // then lock to absolute px instantly — style.transition="none" prevents the CSS
            // transform transition (inca-anim-zoom) from animating the position change on first drag.
            const rect       = this.popup.getBoundingClientRect();
            const opEl       = this.popup.offsetParent;
            const parentRect = (opEl && opEl !== document.body)
                ? opEl.getBoundingClientRect()
                : { left: 0, top: 0 };
            let initialLeft = rect.left - parentRect.left;
            let initialTop  = rect.top  - parentRect.top;
            this.popup.style.transition = "none";
            this.popup.style.left      = `${initialLeft}px`;
            this.popup.style.top       = `${initialTop}px`;
            this.popup.style.transform = "none";

            let parentContent = this.parent;
            let isNestedPopup = false;
            while (parentContent && parentContent !== document.body) {
                if (this.parent.popup?.closest?.(".inca-popup")) {
                    isNestedPopup = true;
                    parentContent = this.parent.popup.closest(".inca-popup");
                    break;
                }
                parentContent = parentContent.parentElement;
            }
            if (isNestedPopup || this.params.anchorContainer) parentContent = this.popup.parentElement;

            const pStyle = getComputedStyle(parentContent);
            if (!["relative", "absolute", "fixed"].includes(pStyle.position))
                parentContent.style.position = "relative";

            const maxLeft = parentContent === document.body ? window.innerWidth  - this.popup.offsetWidth  : parentContent.clientWidth  - this.popup.offsetWidth;
            const maxTop  = parentContent === document.body ? window.innerHeight - this.popup.offsetHeight : parentContent.clientHeight - this.popup.offsetHeight;

            if (typeof this.events.onDragStart === "function")
                this.events.onDragStart.call(this.popup, this._getDims());

            const onMove = (ev) => {
                const p = ev.touches?.[0] ?? ev;
                this.popup.style.left = `${Math.max(0, Math.min(initialLeft + (p.clientX - startX), maxLeft))}px`;
                this.popup.style.top  = `${Math.max(0, Math.min(initialTop  + (p.clientY - startY), maxTop))}px`;
                if (typeof this.events.onDragActive === "function")
                    this.events.onDragActive.call(this.popup, this._getDims());
            };
            const onEnd = () => {
                this.popup.style.transition = ""; // restore CSS class transitions (close animation)
                document.removeEventListener("mousemove", onMove);
                document.removeEventListener("mouseup",   onEnd);
                document.removeEventListener("touchmove", onMove);
                document.removeEventListener("touchend",  onEnd);
                if (typeof this.events.onDragStop === "function")
                    this.events.onDragStop.call(this.popup, this._getDims());
            };
            document.addEventListener("mousemove", onMove);
            document.addEventListener("mouseup",   onEnd);
            document.addEventListener("touchmove", onMove, { passive: false });
            document.addEventListener("touchend",  onEnd);
        };

        this.header.addEventListener("mousedown", _onDragStart);
        this.header.addEventListener("touchstart", _onDragStart, { passive: false });
    }

    // ─── Taille et position initiales ─────────────────────────────────────────
    setSizeAndPosition() {
        let container;
        let isNested = false;

        if (this.parent.nodeName && this.parent.nodeName.toLowerCase() === "body") {
            container = window;
        } else if (this.parent.popup && this.parent.popup.classList.contains("inca-popup")) {
            isNested  = true;
            container = this.parent.popup.querySelector(".inca-popup-content");
        } else {
            container = this.parent;
        }

        const containerRect = container instanceof Element
            ? container.getBoundingClientRect()
            : { width: container.innerWidth, height: container.innerHeight };

        let computedLeft = 0, computedTop = 0;

        if (this.params.right != null) {
            this.popup.style.left  = "auto";
            this.popup.style.right = typeof this.params.right === "number" ? `${this.params.right}px` : this.params.right;
        } else {
            if      (this.params.left === "center")                              computedLeft = (containerRect.width - this.popup.offsetWidth) / 2;
            else if (typeof this.params.left === "string" && this.params.left.includes("%")) computedLeft = (containerRect.width * parseFloat(this.params.left)) / 100;
            else if (typeof this.params.left === "number")                       computedLeft = this.params.left;
            this.popup.style.left  = `${computedLeft}px`;
            this.popup.style.right = "auto";
        }

        if (this.params.bottom != null) {
            this.popup.style.top    = "auto";
            this.popup.style.bottom = typeof this.params.bottom === "number" ? `${this.params.bottom}px` : this.params.bottom;
        } else {
            if      (this.params.top === "center")                              computedTop = (containerRect.height - this.popup.offsetHeight) / 2;
            else if (typeof this.params.top === "string" && this.params.top.includes("%")) computedTop = (containerRect.height * parseFloat(this.params.top)) / 100;
            else if (typeof this.params.top === "number")                       computedTop = this.params.top;
            this.popup.style.top    = `${computedTop}px`;
            this.popup.style.bottom = "auto";
        }

        const needCenterX = (this.params.left === "center" && this.params.right  == null);
        const needCenterY = (this.params.top  === "center" && this.params.bottom == null);
        const transforms  = [];
        if (needCenterX) transforms.push("translateX(-50%)");
        if (needCenterY) transforms.push("translateY(-50%)");
        this.popup.style.transform = transforms.length ? transforms.join(" ") : "none";

        this.popup.dataset.winposx = this.params.right  !== undefined ? this.params.right  : computedLeft;
        this.popup.dataset.winposy = this.params.bottom !== undefined ? this.params.bottom : computedTop;
    }

    // ─── Template ──────────────────────────────────────────────────────────────
    loadTemplate(templateURL) {
        if (typeof this.events.beforeContentLoad === "function")
            this.events.beforeContentLoad.call(this.content);
        fetch(templateURL)
            .then(r => r.text())
            .then(html => {
                this.content.innerHTML = html;
                /* Traduction AVANT onContentLoad, jamais après : les
                   gestionnaires câblés là lisent parfois un libellé pour
                   décider (état d'un bouton, message affiché), et le feraient
                   sur la version française. Point d'accroche global plutôt
                   qu'un import, pour que ce widget reste sans dépendance —
                   il ignore simplement l'absence de i18n.js. */
                window.__i18nTranslate?.(this.content);
                if (typeof this.events.onContentLoad === "function")
                    this.events.onContentLoad.call(this.content);
            })
            .catch(err => {
                console.error("Erreur lors du chargement du template :", err);
                if (typeof this.events.onContentLoad === "function")
                    this.events.onContentLoad.call(this.content, err);
            });
    }

    // ─── Boutons personnalisés ─────────────────────────────────────────────────
    createButtons(buttons) {
        if (!this.footer || !Array.isArray(buttons)) return;
        buttons.forEach(button => {
            const btn = document.createElement("button");
            btn.textContent = button.text || "Button";
            btn.className   = button.className || "";
            btn.style.margin = "0 5px";
            if (typeof button.onClick === "function")
                btn.addEventListener("click", button.onClick);
            this.footer.appendChild(btn);
        });
    }

    // ─── Plein écran ───────────────────────────────────────────────────────────
    enableFullscreen() {
        if (!this.params.enlargeable || !this.header) return;
        const fullscreenButton = document.createElement("div");
        fullscreenButton.classList.add("fullscreen");
        this.header.appendChild(fullscreenButton);

        fullscreenButton.addEventListener("click", (e) => {
            e.stopPropagation();
            const isFS = this.popup.getAttribute("fullscreen") === "true";
            if (!isFS) {
                this.popup.setAttribute("fullscreen", "true");
                this.popup.dataset.winposx    = this.popup.style.left;
                this.popup.dataset.winposy    = this.popup.style.top;
                this.popup.dataset.width      = this.popup.style.width;
                this.popup.dataset.height     = this.popup.style.height;
                this.popup.dataset.transform  = this.popup.style.transform;
                this.popup.style.transition   = "all 0.2s ease";
                this.popup.style.left = this.popup.style.top = "0";
                this.popup.style.width = this.popup.style.height = "100%";
                this.popup.style.transform = "none";
                this.popup.style.zIndex    = IncaPopup.getMaxZIndex();
                setTimeout(() => {
                    this.popup.style.transition = "none";
                    if (typeof this.events.onEnlarge === "function") this.events.onEnlarge.call(this.popup);
                }, 200);
            } else {
                this.popup.setAttribute("fullscreen", "false");
                this.popup.style.transition  = "all 0.2s ease";
                this.popup.style.left        = this.popup.dataset.winposx;
                this.popup.style.top         = this.popup.dataset.winposy;
                this.popup.style.width       = this.popup.dataset.width;
                this.popup.style.height      = this.popup.dataset.height;
                this.popup.style.transform   = this.popup.dataset.transform || "";
                this.popup.style.zIndex      = IncaPopup.getMaxZIndex();
                setTimeout(() => {
                    this.popup.style.transition = "none";
                    if (typeof this.events.onReduce === "function") this.events.onReduce.call(this.popup);
                }, 200);
            }
        });
    }

    // ─── Ouverture ─────────────────────────────────────────────────────────────
    openPopup() {
        // Groupe exclusif
        if (this.params.group) {
            IncaPopup.activePopups
                .filter(p => p !== this && p.params.group === this.params.group && p.isOpen())
                .forEach(p => p.closePopup());
        }

        if (this.params.modal) {
            const modal = document.getElementById("linca-modal");
            if (modal) { modal.style.display = "block"; modal.style.zIndex = IncaPopup.getMaxZIndex() - 1; }
        }

        // Une fermeture encore en attente de la fin de son fondu ne doit pas cacher la fenêtre que l'on rouvre
        this._annuleFinDeFermeture();

        this.popup.style.zIndex     = IncaPopup.getMaxZIndex();
        this.popup.classList.add("visible");
        this.popup.style.visibility = "visible";

        // Ancrage dynamique
        if (this.params.layout) {
            // Le LayoutManager gère le positionnement — ne pas interférer
        } else if (this.params.anchorTo) {
            this._updateAnchorPosition();
            this._anchorHandler = () => this._updateAnchorPosition();
            window.addEventListener("scroll", this._anchorHandler, true);
            window.addEventListener("resize", this._anchorHandler);
            this._anchorObs = new ResizeObserver(() => this._updateAnchorPosition());
            this._anchorObs.observe(this.popup);
        } else {
            requestAnimationFrame(() => {
                if (this.params.left === "center" && this.params.right == null) {
                    this.popup.style.left      = "50%";
                    const centreY = this.params.top === "center" && this.params.bottom == null;
                    this.popup.style.transform = centreY ? "translate(-50%, -50%)" : "translateX(-50%)";
                    if (centreY) this.popup.style.top = "50%";
                }
            });
        }

        if (!IncaPopup.activePopups.includes(this)) IncaPopup.activePopups.push(this);
        this._trapFocus();
        if (typeof this.events.onOpen === "function") this.events.onOpen.call(this.popup);
    }

    // ─── Fermeture ─────────────────────────────────────────────────────────────
    closePopup() {
        IncaPopup.closeDependents(this);

        const childPopups = this.popup.querySelectorAll(".inca-popup");
        childPopups.forEach(cp => {
            if (cp.incaInstance?.closePopup) cp.incaInstance.closePopup();
            else cp.style.visibility = "hidden";
        });

        if (this.params.modal) {
            const modal = document.getElementById("linca-modal");
            if (modal) {
                modal.classList.remove("visible");
                setTimeout(() => { modal.style.display = "none"; }, 300);
            }
        }

        this.popup.classList.remove("visible");
        this._cleanupFocusTrap();

        // Fin de la fermeture : la fenêtre est cachée, retirée des fenêtres actives, puis `onClose`.
        const _finish = () => {
            this._annuleFinDeFermeture();
            this.popup.style.visibility = "hidden";
            IncaPopup.activePopups = IncaPopup.activePopups.filter(p => p !== this);
            if (typeof this.events.onClose === "function") this.events.onClose.call(this.popup);
        };
        const transMs = parseFloat(getComputedStyle(this.popup).transitionDuration) || 0;
        if (transMs > 0) {
            this._attendFinDeFermeture(_finish);
        } else {
            _finish();
        }
    }

    /**
     * Attend la fin du fondu de fermeture pour appeler `finir` (une seule fois).
     * ⚠️ Pièges évités :
     *    - `transitionend` remonte depuis les éléments de la fenêtre : seul celui de la fenêtre elle-même compte ;
     *    - une transition interrompue (fenêtre ou parent passé en `display: none` pendant le fondu) n'envoie pas
     *      `transitionend` mais `transitioncancel` : la fermeture se termine alors aussi ;
     *    - la fenêtre rouverte avant la fin : `openPopup` annule l'attente (`_annuleFinDeFermeture`). Sans cela, le
     *      `transitionend` du fondu d'OUVERTURE terminait l'ancienne fermeture et cachait aussitôt la fenêtre ouverte
     *      (« elle apparaît et disparaît »).
     */
    _attendFinDeFermeture(finir) {
        this._annuleFinDeFermeture();
        const surFin = (e) => { if (e.target === this.popup) finir(); };
        this.popup.addEventListener("transitionend", surFin);
        this.popup.addEventListener("transitioncancel", surFin);
        this._finDeFermeture = surFin;
    }

    /** Annule une fin de fermeture en attente (fenêtre rouverte, ou fermeture terminée). */
    _annuleFinDeFermeture() {
        if (!this._finDeFermeture) return;
        this.popup.removeEventListener("transitionend", this._finDeFermeture);
        this.popup.removeEventListener("transitioncancel", this._finDeFermeture);
        this._finDeFermeture = null;
    }

    static closeDependents(parentPopup) {
        IncaPopup.activePopups.forEach(p => {
            if (p.dependsOn === parentPopup && p.isOpen()) p.closePopup();
        });
    }

    // ─── Premier plan ──────────────────────────────────────────────────────────
    moveToTop() {
        if (this.params.modal) {
            const modal = document.getElementById("linca-modal");
            if (modal) modal.style.zIndex = IncaPopup.getMaxZIndex();
        }
        this.popup.style.zIndex = IncaPopup.getMaxZIndex();
    }

    // ─── État ──────────────────────────────────────────────────────────────────
    isOpen() {
        return this.popup.style.visibility !== "hidden" && this.popup.style.display !== "none";
    }

    // ─── Contenu ───────────────────────────────────────────────────────────────
    setContent(content) {
        const area = this.getContent();
        if (!area) return;
        area.innerHTML = "";
        if (typeof content === "string")         area.innerHTML = content;
        else if (content instanceof HTMLElement)  area.appendChild(content);
    }

    getContent() { return this.popup.querySelector(".inca-popup-content"); }

    addContent(url, position = "append", onLoaded = null) {
        if (!this.content) return;
        fetch(url)
            .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); })
            .then(html => {
                const temp = document.createElement("div");
                temp.innerHTML = html;
                window.__i18nTranslate?.(temp);
                while (temp.firstChild) {
                    if (position === "prepend") this.content.insertBefore(temp.firstChild, this.content.firstChild);
                    else                        this.content.appendChild(temp.firstChild);
                }
                if (typeof onLoaded === "function") {
                    const r = onLoaded(this.content);
                    if (r instanceof Promise) r.catch(console.error);
                }
            })
            .catch(err => console.error(`Erreur lors du chargement de ${url}`, err));
    }

    // ─── Textes dynamiques ─────────────────────────────────────────────────────
    setTitle(text) {
        const el = this.header?.querySelector(".inca-title");
        if (el) el.textContent = text;
    }

    setRightTitle(text) {
        const el = this.header?.querySelector(".header-right-title");
        if (el) el.textContent = text;
    }

    setFooter(text) {
        const el = this.footer?.querySelector(".footer-left-title");
        if (el) el.textContent = text;
    }

    setRightFooter(text) {
        const el = this.footer?.querySelector(".footer-right-title");
        if (el) el.textContent = text;
    }

    // ─── Destruction ───────────────────────────────────────────────────────────
    destroy() {
        if (this._layoutMgr) {
            this._layoutMgr.unregister(this.params.id);
            this._layoutMgr = null;
        }
        if (this._anchorHandler) {
            window.removeEventListener("scroll", this._anchorHandler, true);
            window.removeEventListener("resize", this._anchorHandler);
        }
        if (this._anchorObs) this._anchorObs.disconnect();
        this._cleanupFocusTrap();
        if (this.popup.parentNode) this.popup.parentNode.removeChild(this.popup);
        if (this.params.modal) {
            const modal = document.getElementById("linca-modal");
            if (modal) modal.remove();
        }
        IncaPopup.activePopups = IncaPopup.activePopups.filter(p => p !== this);
        // ⚠️ Seulement si l'entrée est la nôtre : l'identifiant d'une fenêtre
        // créée par modèle (`inca3d-messages`) est le même d'un viewer au
        // suivant, et détruire l'ancienne après la création de la neuve
        // désenregistrerait la neuve.
        if (IncaPopup._registry.get(this.params.id) === this) IncaPopup._registry.delete(this.params.id);
        if (IncaPopup._registry.size === 0) document.removeEventListener("keydown", IncaPopup._onEscape);
    }

    // ─── Utilitaires ───────────────────────────────────────────────────────────
    _getDims() {
        return {
            width:  this.popup.offsetWidth,
            height: this.popup.offsetHeight,
            left:   this.popup.offsetLeft,
            top:    this.popup.offsetTop
        };
    }

    // ─── API statique ──────────────────────────────────────────────────────────
    static getMaxZIndex() {
        return ++IncaPopup._zCounter;
    }

    static getById(id) {
        return IncaPopup._registry.get(id) ?? null;
    }

    static closeTopmostPopup() {
        const open = IncaPopup.activePopups.filter(p => p.isOpen());
        if (!open.length) return;
        // Sommet cherché parmi TOUTES les popups ouvertes (pas seulement celles
        // fermables) : si la popup au premier plan a closeOnEscape:false, Echap
        // ne doit rien fermer du tout, pas atteindre une popup plus bas dans la
        // pile qui, elle, accepterait la fermeture — sinon Echap ferme la
        // mauvaise fenêtre pendant qu'une popup non-fermable (ex. confirmation)
        // reste affichée au-dessus, sans retour visuel sur ce qui vient de se
        // passer.
        const top = open.reduce((a, b) => {
            const zA = parseInt(getComputedStyle(a.popup).zIndex) || 0;
            const zB = parseInt(getComputedStyle(b.popup).zIndex) || 0;
            return zB > zA ? b : a;
        });
        if (top.params.closeOnEscape === false) return;
        top.closePopup();
    }

    /**
     * Clic sur le fond sombre : ferme la fenêtre MODALE du dessus, si elle a closeOnOverlayClick:true.
     * Comme pour Échap, le sommet est cherché parmi toutes les fenêtres modales affichées : si celle du dessus n'accepte pas la fermeture
     * (un formulaire), le clic ne ferme PAS une fenêtre plus basse dans la pile.
     * « Affichée » = classe `visible` (posée à l'ouverture, retirée tout de suite à la fermeture), plus fiable que isOpen() pendant un fondu.
     */
    static closeTopmostModalOnOverlayClick() {
        const modales = IncaPopup.activePopups.filter(p => p.params.modal && p.popup.classList.contains("visible"));
        if (!modales.length) return;

        const top = modales.reduce((a, b) => {
            const zA = parseInt(getComputedStyle(a.popup).zIndex) || 0;
            const zB = parseInt(getComputedStyle(b.popup).zIndex) || 0;
            return zB > zA ? b : a;
        });
        if (top.params.closeOnOverlayClick) top.closePopup();
    }
}

// Écouteur du fond des fenêtres modales : seul un clic sur le fond lui-même compte (pas un clic dans une fenêtre).
IncaPopup._onOverlayClick = (e) => {
    if (e.target === e.currentTarget) IncaPopup.closeTopmostModalOnOverlayClick();
};

// Listener Échap global : posé à la création de la première popup, retiré à la destruction de la dernière
// (une lib embarquée ne doit rien laisser sur document après destroy()).
IncaPopup._onEscape = (e) => {
    if (e.key === "Escape") IncaPopup.closeTopmostPopup();
};

// ============================================================================
//  LayoutManager — gestionnaire de disposition spatiale des fenêtres IncaPopup
// ============================================================================
class LayoutManager {
    // ─── Singleton par container ────────────────────────────────────────────
    static _instances = new Map();

    static forContainer(container) {
        const key = container instanceof HTMLElement ? container : document.body;
        if (!LayoutManager._instances.has(key)) {
            LayoutManager._instances.set(key, new LayoutManager(key));
        }
        return LayoutManager._instances.get(key);
    }

    constructor(container) {
        this._container = container instanceof HTMLElement ? container : document.body;
        this._wins      = new Map(); // id → IncaPopup
    }

    // ─── Enregistrement ─────────────────────────────────────────────────────
    register(popup) {
        const id = popup.params.id;
        if (!id) throw new Error('[LayoutManager] La popup doit avoir un id.');
        this._wins.set(id, popup);
        this._checkCycles();
        this._applyAll();
    }

    unregister(id) {
        this._wins.delete(id);
        if (this._wins.size > 0) this._applyAll();
    }

    // ─── Taille du container ────────────────────────────────────────────────
    _csize() {
        const c = this._container;
        if (c === document.body || c === document.documentElement) {
            return { w: window.innerWidth, h: window.innerHeight };
        }
        return { w: c.clientWidth, h: c.clientHeight };
    }

    // ─── Résolution d'une valeur de contrainte ──────────────────────────────
    // Retourne une position absolue en pixels depuis le bord near (left/top)
    //   v        : number | string (px / %) | { ref, edge, offset }
    //   dim      : 'w' | 'h'
    //   isNear   : true → left/top, false → right/bottom
    _resolve(v, dim, isNear) {
        const sz = this._csize()[dim];

        if (v === undefined || v === null) return isNear ? 0 : sz;

        // Référence à un autre bord
        if (typeof v === 'object' && v.ref) {
            const refWin = this._wins.get(v.ref);
            if (!refWin) throw new Error(`[LayoutManager] ref introuvable : "${v.ref}"`);
            const el     = refWin.popup;
            const offset = v.offset ?? 0;
            switch (v.edge) {
                case 'left':   return el.offsetLeft + offset;
                case 'right':  return el.offsetLeft + el.offsetWidth  + offset;
                case 'top':    return el.offsetTop  + offset;
                case 'bottom': return el.offsetTop  + el.offsetHeight + offset;
                default: throw new Error(`[LayoutManager] edge inconnu : "${v.edge}"`);
            }
        }

        // Pourcentage
        if (typeof v === 'string' && v.endsWith('%')) {
            const pct = parseFloat(v) / 100;
            const abs = sz * pct;
            return isNear ? abs : abs;
        }

        // Pixels (string "200px" ou number)
        const px = typeof v === 'string' ? parseFloat(v) : v;
        // Si near (left/top) : la valeur EST la position absolue
        // Si far  (right/bottom) : la valeur est un offset depuis le bord far du container
        return isNear ? px : sz - px;
    }

    // ─── Calcul des 6 valeurs d'une fenêtre ─────────────────────────────────
    // Retourne { lPx, rPx, wPx, tPx, bPx, hPx } — tout en px absolus
    _computeWindow(win) {
        const lay = win.params.layout;
        const sz  = this._csize();

        // ── Axe horizontal ──
        const hasL = lay.left  !== undefined && lay.left  !== null;
        const hasR = lay.right !== undefined && lay.right !== null;
        const hasW = lay.width !== undefined && lay.width !== null;

        let lPx, rPx, wPx;
        if (hasL && hasR) {
            lPx = this._resolve(lay.left,  'w', true);
            rPx = this._resolve(lay.right, 'w', false);
            wPx = rPx - lPx;
        } else if (hasL && hasW) {
            lPx = this._resolve(lay.left,  'w', true);
            wPx = this._resolveSize(lay.width, 'w');
            rPx = lPx + wPx;
        } else if (hasR && hasW) {
            rPx = this._resolve(lay.right, 'w', false);
            wPx = this._resolveSize(lay.width, 'w');
            lPx = rPx - wPx;
        } else if (hasL) {
            lPx = this._resolve(lay.left, 'w', true);
            wPx = win.popup.offsetWidth || parseInt(win.params.width) || 300;
            rPx = lPx + wPx;
        } else {
            lPx = 0; wPx = sz.w; rPx = sz.w;
        }

        // ── Axe vertical ──
        const hasT = lay.top    !== undefined && lay.top    !== null;
        const hasB = lay.bottom !== undefined && lay.bottom !== null;
        const hasH = lay.height !== undefined && lay.height !== null;

        let tPx, bPx, hPx;
        if (hasT && hasB) {
            tPx = this._resolve(lay.top,    'h', true);
            bPx = this._resolve(lay.bottom, 'h', false);
            hPx = bPx - tPx;
        } else if (hasT && hasH) {
            tPx = this._resolve(lay.top, 'h', true);
            hPx = this._resolveSize(lay.height, 'h');
            bPx = tPx + hPx;
        } else if (hasB && hasH) {
            bPx = this._resolve(lay.bottom, 'h', false);
            hPx = this._resolveSize(lay.height, 'h');
            tPx = bPx - hPx;
        } else if (hasT) {
            tPx = this._resolve(lay.top, 'h', true);
            hPx = win.popup.offsetHeight || parseInt(win.params.height) || 400;
            bPx = tPx + hPx;
        } else {
            tPx = 0; hPx = sz.h; bPx = sz.h;
        }

        return { lPx, rPx, wPx, tPx, bPx, hPx };
    }

    // Résout une taille (width / height) — toujours positive
    _resolveSize(v, dim) {
        const sz = this._csize()[dim];
        if (typeof v === 'string' && v.endsWith('%')) return sz * parseFloat(v) / 100;
        if (typeof v === 'string' && v.endsWith('px')) return parseFloat(v);
        if (typeof v === 'number') return v;
        return sz;
    }

    // ─── Application au DOM ──────────────────────────────────────────────────
    _applyDOM(win, dims) {
        const { lPx, tPx, wPx, hPx } = dims;
        const el = win.popup;
        el.style.position = 'absolute';
        el.style.left     = `${Math.round(lPx)}px`;
        el.style.top      = `${Math.round(tPx)}px`;
        el.style.width    = `${Math.round(Math.max(wPx, win.params.minWidth  || 100))}px`;
        el.style.height   = `${Math.round(Math.max(hPx, win.params.minHeight || 60))}px`;
    }

    // ─── Tri topologique (Kahn) ──────────────────────────────────────────────
    _topoSort() {
        const inDegree = new Map();
        const adj      = new Map(); // id → Set<id> (dépend de)

        for (const id of this._wins.keys()) {
            inDegree.set(id, 0);
            adj.set(id, new Set());
        }

        for (const [id, win] of this._wins) {
            const lay = win.params.layout || {};
            for (const edge of ['left','right','top','bottom']) {
                const v = lay[edge];
                if (v && typeof v === 'object' && v.ref && this._wins.has(v.ref)) {
                    adj.get(v.ref).add(id);
                    inDegree.set(id, (inDegree.get(id) || 0) + 1);
                }
            }
        }

        const queue  = [...inDegree.entries()].filter(([,d]) => d === 0).map(([id]) => id);
        const sorted = [];
        while (queue.length) {
            const cur = queue.shift();
            sorted.push(cur);
            for (const dep of (adj.get(cur) || [])) {
                const d = inDegree.get(dep) - 1;
                inDegree.set(dep, d);
                if (d === 0) queue.push(dep);
            }
        }
        if (sorted.length !== this._wins.size) throw new Error('[LayoutManager] Cycle détecté dans les contraintes layout.');
        return sorted;
    }

    // ─── Détection de cycles (DFS) ───────────────────────────────────────────
    _checkCycles() {
        const visited = new Set();
        const stack   = new Set();

        const dfs = (id) => {
            if (stack.has(id)) throw new Error(`[LayoutManager] Cycle détecté : la contrainte de "${id}" crée une dépendance circulaire.`);
            if (visited.has(id)) return;
            visited.add(id); stack.add(id);
            const win = this._wins.get(id);
            if (win) {
                const lay = win.params.layout || {};
                for (const edge of ['left','right','top','bottom']) {
                    const v = lay[edge];
                    if (v && typeof v === 'object' && v.ref && this._wins.has(v.ref)) dfs(v.ref);
                }
            }
            stack.delete(id);
        };
        for (const id of this._wins.keys()) dfs(id);
    }

    // ─── Recalcul public ─────────────────────────────────────────────────────
    // À appeler quand les contraintes (`popup.params.layout`) ou la taille du container ont changé :
    // le gestionnaire ne surveille pas le container lui-même.
    relayout() { this._applyAll(); }

    // ─── Application complète ────────────────────────────────────────────────
    _applyAll() {
        const order = this._topoSort();
        for (const id of order) {
            const win = this._wins.get(id);
            if (!win?.popup) continue;
            this._applyDOM(win, this._computeWindow(win));
        }
    }

    // ─── Propagation depuis une fenêtre redimensionnée ───────────────────────
    // Appelé par makeResizable() après chaque mouvement de souris
    propagateFrom(sourceId) {
        // Recalcule toutes les fenêtres qui dépendent (directement ou indirectement) de sourceId
        const order = this._topoSort();
        const idx   = order.indexOf(sourceId);
        if (idx === -1) return;
        // Les fenêtres APRÈS sourceId dans l'ordre topo peuvent en dépendre
        for (let i = idx + 1; i < order.length; i++) {
            const win = this._wins.get(order[i]);
            if (!win?.popup) continue;
            // Vérifie si cette fenêtre dépend de sourceId (directement ou via la chaîne)
            if (this._dependsOn(order[i], sourceId)) {
                this._applyDOM(win, this._computeWindow(win));
            }
        }
    }

    _dependsOn(id, targetId) {
        const visited = new Set();
        const check = (cur) => {
            if (visited.has(cur)) return false;
            visited.add(cur);
            const win = this._wins.get(cur);
            if (!win) return false;
            const lay = win.params.layout || {};
            for (const edge of ['left','right','top','bottom']) {
                const v = lay[edge];
                if (v && typeof v === 'object' && v.ref) {
                    if (v.ref === targetId) return true;
                    if (check(v.ref)) return true;
                }
            }
            return false;
        };
        return check(id);
    }
}

export { LayoutManager };
