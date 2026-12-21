/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  libre/demo.js , la page de démonstration du viewer libre
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : le point d'entrée du paquet libre (`npm run build:libre`). La page a
 *  deux zones : à gauche une colonne (modèles, infos, navigation, réglages), à
 *  droite la vue 3D. Un seul `TegulaViewer` sert tous les modèles et garde son
 *  moteur de rendu de l'un à l'autre. Aucun module du produit n'est importé :
 *  c'est ce que la construction du paquet libre prouve (vite.libre.config.js).
 *
 *  Paramètres d'adresse :
 *    - `jeu`      un modèle de la liste (libre/jeuxDeDonnees.js) ;
 *    - `tileset`  l'adresse d'un tileset.json, d'un .glb nu ou d'un .copc.laz ;
 *                 il l'emporte ;
 *    - `georef`   avec `tileset` : `none` (défaut), `local` ou `global` ;
 *    - `type`     avec `tileset` : `mesh`, `pointCloud` ou `bim` (facultatif) ;
 *    - `pbr`      avec `tileset` : `1` ou `0`, le modèle porte-t-il des
 *                 matériaux PBR (facultatif ; absent, le cœur classe lui-même
 *                 un .glb nu) ;
 *    - `renderer` `webgl` pour le moteur classique ; sinon le moteur unifié ;
 *    - `lang`     `fr` ou `en`.
 *  Sans `jeu` ni `tileset`, le premier modèle de la liste s'ouvre.
 *
 *  Le viewer est exposé sur `window.tegulaLibre` pour les bancs
 *  (tests/e2e/e2e_paquet_libre.mjs, e2e_demo_libre.mjs).
 *
 *  Dépendances : js/tegula/TegulaViewer.js, js/tegula/shared/ChoixMoteur.js,
 *  js/tegula/core/RendererWebGPU.js (à la demande), libre/*.js, css/libre.css.
 *
 *  ⚠️ LE CŒUR POSE SON PANNEAU RÉGLAGES DANS LA VUE 3D, par un `fetch` de
 *     gabarit donc à un moment inconnu : un observateur le déplace dans la
 *     colonne dès qu'il paraît (`_accueillirReglages`). Il y est câblé par le
 *     cœur comme à sa place d'origine. Sorti du conteneur, il n'est plus retiré
 *     par le cœur : c'est la page qui vide la colonne avant chaque modèle.
 * ==========================================================================*/

import { TegulaViewer } from '../tegula/TegulaViewer.js';
import { lireMoteurDemande } from '../tegula/shared/ChoixMoteur.js';
import { BarreNavigation } from './BarreNavigation.js';
import { FenetreAdresse } from './FenetreAdresse.js';
import { JEUX } from './jeuxDeDonnees.js';
import { LANGUE, brancherLesTextes, texte } from './textes.js';

/** Les modes de géoréférencement admis par le descripteur. */
const GEOREFS = ['none', 'local', 'global'];

/**
 * Ce que le cœur a le droit de montrer : ses réglages. Son panneau Outils ne
 * porte que des groupes de modules, absents ici, et la fenêtre Lumières
 * appartient à la coque du produit.
 */
const DROITS = ['panel_settings'];

/** Au-delà de ce délai sans modèle à l'écran, la page dit que le serveur tarde (ms). */
const DELAI_LENTEUR = 25000;

/** Sections du panneau Réglages qui ne valent que pour un nuage de points. */
const SECTIONS_NUAGE = ['#point-size-section', '#detail-level-section'];

/** L'élément de cet identifiant. */
const el = (id) => document.getElementById(id);

/** Crée un élément avec sa classe et son texte (jamais du HTML). */
function creer(balise, classe, contenu = '') {
    const e = document.createElement(balise);
    if (classe) e.className = classe;
    e.textContent = contenu;
    return e;
}

/** Crée un lien qui s'ouvre dans un autre onglet. */
function creerLien(url, contenu) {
    const a = creer('a', '', contenu);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    return a;
}

/**
 * Le descripteur du modèle, lu dans l'adresse de la page.
 * @param {URLSearchParams} p
 * @returns {object|null} le descripteur, ou null sans tileset
 */
function descripteurDepuisAdresse(p) {
    const source = p.get('tileset');
    if (!source) return null;

    const georef = GEOREFS.includes(p.get('georef')) ? p.get('georef') : 'none';
    const type = p.get('type');
    const pbr = p.get('pbr');
    return {
        source, georef,
        ...(type ? { type } : {}),
        ...(pbr === '1' || pbr === '0' ? { pbr: pbr === '1' } : {}),
    };
}

/**
 * Le moteur unifié préparé, ou null pour le moteur classique (le gestionnaire
 * de rendu crée alors un `WebGLRenderer`).
 * @returns {Promise<object|null>}
 */
async function preparerLeMoteur() {
    const demande = lireMoteurDemande(location.search);
    if (demande !== 'webgpu' && demande !== 'webgl2') return null;

    // Import dynamique : le moteur unifié reste hors du paquet principal.
    const { creerRendererWebGPU } = await import('../tegula/core/RendererWebGPU.js');
    try {
        return await creerRendererWebGPU(demande);
    } catch (e) {
        console.error('[libre] moteur unifié indisponible, repli sur WebGL :', e);
        return null;
    }
}

class PageDemo {
    /** @param {object|null} renderer  le moteur de rendu préparé, ou null */
    constructor(renderer) {
        this.renderer = renderer;
        this.viewer = new TegulaViewer(el('viewer'));
        window.tegulaLibre = this.viewer;

        // 1. La liste des modèles et la fenêtre d'adresse.
        this._remplirLaListe();
        this.fenetreAdresse = new FenetreAdresse((d) => this.ouvrirAdresse(d));
        el('ouvrir-adresse').addEventListener('click', () => this.fenetreAdresse.montrer());

        // 2. La navigation, qui agit sur le modèle courant.
        this.barre = new BarreNavigation(el('navigation'), el('vue'), () => this.viewer.moteur);

        // 3. Le panneau Réglages du cœur rejoint la colonne.
        new MutationObserver(() => this._accueillirReglages()).observe(el('viewer'), { childList: true });

        this._brancherLaLangue();
    }

    /** Ouvre un modèle de la liste. */
    ouvrirJeu(jeu) {
        this._noterAdresse({ jeu: jeu.id });
        this._montrerInfos({
            titre: jeu.titre[LANGUE], lieu: jeu.lieu[LANGUE], description: jeu.description[LANGUE],
            lignes: [
                ['infos.auteur', jeu.auteur],
                ['infos.licence', creerLien(jeu.licence.url, jeu.licence.nom)],
                ['infos.format', jeu.format],
            ],
            page: jeu.page,
        });
        this._ouvrir(jeu.descripteur, jeu.id);
    }

    /** Ouvre un modèle désigné par son adresse. */
    ouvrirAdresse(descripteur) {
        this._noterAdresse({ tileset: descripteur.source, georef: descripteur.georef });
        this._montrerInfos({
            titre: descripteur.source.split(/[?#]/)[0].split('/').filter(Boolean).at(-1),
            lieu: texte('infos.modelePersonnel'), description: '',
            lignes: [
                ['infos.adresse', descripteur.source],
                ['infos.licence', texte('infos.licenceInconnue')],
            ],
        });
        this._ouvrir(descripteur, null);
    }

    /** Ouvre un descripteur et suit son chargement. */
    _ouvrir(descripteur, idJeu) {
        // 1. La colonne revient à l'état d'attente.
        this._marquerLaListe(idJeu);
        this._avertir('');
        this.barre.activer(false);
        el('reglages').replaceChildren();
        clearTimeout(this._minuteur);

        // 2. Le modèle.
        const moteur = this.viewer.charger(descripteur, {
            renderer: this.renderer,
            userFeatures: DROITS,
            showCompass: descripteur.georef === 'global',
        });

        // 3. Ce que le moteur annonce. Un modèle remplacé entre-temps se tait.
        const siCourant = (faire) => () => { if (this.viewer.moteur === moteur) faire(); };
        moteur.on('modelReady', siCourant(() => {
            clearTimeout(this._minuteur);
            this._avertir('');
            this.barre.activer(true);
        }));
        moteur.on('modelLoadFailed', siCourant(() => {
            clearTimeout(this._minuteur);
            this._avertir(texte('erreur.modele'), true);
        }));
        this._minuteur = setTimeout(siCourant(() => this._avertir(texte('erreur.lent'))), DELAI_LENTEUR);
    }

    /** Déplace le panneau Réglages du cœur dans la colonne. */
    _accueillirReglages() {
        const panneau = el('viewer').querySelector(':scope > #settings-panel');
        if (!panneau) return;
        el('reglages').replaceChildren(panneau);
        const params = this.viewer.moteur?.params;

        // Les réglages des nuages de points, grisés pour les autres modèles,
        // n'ont pas de place dans une colonne courte.
        for (const s of SECTIONS_NUAGE) {
            panneau.querySelector(s)?.classList.toggle('cachee', params?.modelType !== 'pointCloud');
        }

        // Un objet se juge à son environnement lumineux : son groupe s'ouvre.
        const atmosphere = panneau.querySelector('#grp-atmosphere');
        if (atmosphere) atmosphere.open = params?.georefMode === 'none';
    }

    /** Remplit la liste des modèles. */
    _remplirLaListe() {
        el('liste').append(...JEUX.map((jeu) => {
            const bouton = creer('button', 'jeu');
            bouton.type = 'button';
            bouton.dataset.jeu = jeu.id;
            bouton.append(
                creer('span', 'jeu-titre', jeu.titre[LANGUE]),
                creer('span', 'jeu-lieu', jeu.lieu[LANGUE]),
            );
            bouton.addEventListener('click', () => this.ouvrirJeu(jeu));
            const ligne = creer('li');
            ligne.append(bouton);
            return ligne;
        }));
    }

    /** Désigne le modèle ouvert dans la liste. */
    _marquerLaListe(idJeu) {
        for (const b of el('liste').querySelectorAll('.jeu')) {
            if (b.dataset.jeu === idJeu) b.setAttribute('aria-current', 'true');
            else b.removeAttribute('aria-current');
        }
    }

    /**
     * Remplit le bloc Infos.
     * @param {{titre: string, lieu: string, description: string,
     *          lignes: Array<[string, string|Node]>, page?: string}} fiche
     */
    _montrerInfos({ titre, lieu, description, lignes, page }) {
        const liste = creer('dl', 'infos-lignes');
        for (const [cle, valeur] of lignes) {
            const contenu = creer('dd');
            contenu.append(valeur);
            liste.append(creer('dt', '', texte(cle)), contenu);
        }
        const blocs = [creer('h3', 'infos-titre', titre), creer('p', 'infos-lieu', lieu)];
        if (description) blocs.push(creer('p', 'infos-description', description));
        blocs.push(liste);
        if (page) blocs.push(creerLien(page, texte('infos.page')));
        el('infos').replaceChildren(...blocs);
    }

    /** Affiche un avis sur la vue, ou le retire si le message est vide. */
    _avertir(message, erreur = false) {
        const avis = el('avis');
        avis.textContent = message;
        avis.hidden = !message;
        avis.classList.toggle('est-erreur', erreur);
    }

    /** Écrit le modèle ouvert dans l'adresse, pour que la page se partage. */
    _noterAdresse(modele) {
        const p = new URLSearchParams(location.search);
        for (const nom of ['jeu', 'tileset', 'georef']) p.delete(nom);
        // `type` et `pbr` décrivent le modèle de l'adresse d'ouverture, pas le suivant.
        if (this.viewer.moteur) for (const nom of ['type', 'pbr']) p.delete(nom);
        for (const [nom, valeur] of Object.entries(modele)) p.set(nom, valeur);
        history.replaceState(null, '', `?${p}`);
    }

    /** Le bouton de langue recharge la page : le viewer ne retraduit pas à chaud. */
    _brancherLaLangue() {
        el('langue').addEventListener('click', () => {
            const p = new URLSearchParams(location.search);
            p.set('lang', LANGUE === 'fr' ? 'en' : 'fr');
            location.search = p;
        });
    }
}

async function demarrer() {
    brancherLesTextes();
    const p = new URLSearchParams(location.search);
    const page = new PageDemo(await preparerLeMoteur());

    const descripteur = descripteurDepuisAdresse(p);
    if (descripteur) page.ouvrirAdresse(descripteur);
    else page.ouvrirJeu(JEUX.find((j) => j.id === p.get('jeu')) ?? JEUX[0]);
}

demarrer();
