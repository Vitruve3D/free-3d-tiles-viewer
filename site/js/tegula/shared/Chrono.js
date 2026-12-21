/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * Chronomètre d'affichage des tuiles , `&chrono=1`.
 *
 * POURQUOI IL EXISTE :, personne ne savait où passe le temps
 * quand un modèle massif s'affiche. Trois grandeurs étaient mesurées , le coût
 * d'une image (`&frametime=1`), le nombre d'appels de dessin, et les octets sur
 * le disque , et rien ne les reliait. Décider ce que la migration WebGPU
 * rapporte sans cette décomposition revient à parier : elle n'agit QUE sur la
 * soumission du rendu et la remontée GPU, deux postes que nous n'avions jamais
 * chiffrés en situation.
 *
 * ⚠️ **LE CHIFFRE QUI DÉCIDE EST « ATTENTE ».** S'il domine, le chargement est
 * borné par le RÉSEAU et aucun moteur de rendu n'y changera rien. Si c'est
 * « hors boucle », le fil principal travaille pour la bibliothèque , décodage,
 * remontée des textures , et c'est là que WebGPU peut mordre. Si c'est
 * « rendu », c'est notre soumission qui coûte.
 *
 * ⚠️⚠️ **NE PAS CONFONDRE « ATTENTE » ET « HORS BOUCLE ».** La première version
 * de ce fichier n'avait qu'une ligne « INOCCUPÉ », qui valait « tout ce qui
 * n'est pas dans notre boucle » , donc l'attente réseau ET le travail de la
 * bibliothèque, mélangés. Elle affichait 97 % et invitait à conclure « borné
 * par le réseau » sans que rien ne l'établisse.
 *
 * ⚠️ **CE N'EST PAS UN PROFILEUR.** Il mesure des durées de bout en bout au
 * millième de seconde près, pas des appels. Le poste « reste » agrège tout ce
 * qui n'est ni parcours ni rendu , analyse du glTF, remontée des textures vers
 * la carte, régulation du SSE, nos propres écouteurs. C'est délibéré : le
 * découper exigerait d'instrumenter la bibliothèque, et le but est de savoir
 * s'il pèse, pas encore pourquoi.
 *
 * ⚠️ **COÛT NUL QUAND LE DRAPEAU EST ABSENT.** Aucun observateur n'est posé,
 * aucun appel n'est enveloppé, et les points de mesure de la boucle se réduisent
 * à un test de nullité par image.
 */

import { lireMaxJobs, enAttente } from './FilesTuiles.js';

const _PREFIXE_TUILES = '/models/';

export function chronoDemande() {
    try {
        return new URLSearchParams(location.search).get('chrono') === '1';
    } catch {
        return false;
    }
}

const _mediane = (t) => (t.length ? t.slice().sort((a, b) => a - b)[Math.floor(t.length / 2)] : 0);
const _centile = (t, p) => (t.length ? t.slice().sort((a, b) => a - b)[Math.floor(t.length * p)] : 0);
const _mo = (o) => (o / 1048576).toFixed(1);

export class Chrono {
    constructor(viewer, etiquette = '') {
        this.v = viewer;
        this.etiquette = etiquette;
        this.t0 = performance.now();
        this.postes = { parcours: 0, rendu: 0, boucle: 0 };
        this.images = { dessinees: 0, evitees: 0 };
        this.reseau = { n: 0, octets: 0, ttfb: [], duree: [], premier: null, dernier: null };
        this.pose = [];              // du dernier octet à la tuile posée dans la scène
        this.longues = { n: 0, ms: 0 };
        this.files = { dl: [], parse: [], node: [] };   // en attente, échantillonné
        this._echantillon = null;
        this._finParUrl = new Map();  // url absolue -> responseEnd
        this._poseParUrl = new Map();      // url absolue -> instant de pose dans la scène
        this._octetsParUrl = new Map();    // url absolue -> octets transférés
        this._profondeurParUrl = new Map();// url absolue -> profondeur de la tuile
        this.jalons = [];             // frise : { nom, ms }
        this.entrees = [];            // { fin, octets, json } , pour dater les octets
        this._premiereTuile = false;
        this._rapports = 0;
        this._observateur = null;
        this._obsLongues = null;
        this._brancherReseau();
        this._brancherTachesLongues();
        console.info(`⏱️ chrono actif${etiquette ? ' , ' + etiquette : ''} , rapport à la révélation puis à la stabilisation`);
    }

    /**
     * Le navigateur tient déjà la chronologie de chaque requête : on ne mesure
     * rien nous-mêmes, on la lit. `transferSize` vaut 0 sur une réponse servie
     * par le cache HTTP , c'est justement ce qu'on veut voir.
     */
    _brancherReseau() {
        if (typeof PerformanceObserver === 'undefined') return;
        try {
            this._observateur = new PerformanceObserver((liste) => {
                for (const e of liste.getEntries()) {
                    if (!e.name.includes(_PREFIXE_TUILES)) continue;
                    // ⚠️ `buffered: true` REJOUE TOUT L'HISTORIQUE de la page,
                    // donc les tuiles d'un modèle chargé AVANT ce chrono. Sans
                    // ce filtre, la fenêtre réseau dépassait la durée totale du
                    // chargement (par exemple une fenêtre de 22,67 s pour un
                    // chargement de 19,53 s, ce qui est impossible).
                    if (e.startTime < this.t0 - 50) continue;
                    this.reseau.n++;
                    this.reseau.octets += e.transferSize || e.encodedBodySize || 0;
                    if (e.responseStart > 0) this.reseau.ttfb.push(e.responseStart - e.requestStart);
                    this.reseau.duree.push(e.duration);
                    if (this.reseau.premier === null) this.reseau.premier = e.startTime;
                    this.reseau.dernier = e.responseEnd;
                    const _cle = e.name.split('?')[0];   // `e.name` est déjà absolue
                    this._finParUrl.set(_cle, e.responseEnd);
                    this._octetsParUrl.set(_cle, e.transferSize || e.encodedBodySize || 0);
                    const estJson = e.name.split('?')[0].endsWith('.json');
                    this.entrees.push({ fin: e.responseEnd, octets: e.transferSize || e.encodedBodySize || 0, json: estJson });
                    if (!estJson && !this._premiereTuile) {
                        this._premiereTuile = true;
                        this.jalon('première tuile reçue');
                    }
                }
            });
            this._observateur.observe({ type: 'resource', buffered: true });
        } catch { /* navigateur sans observateur de ressources */ }
    }

    /**
     * ⚠️⚠️ « INOCCUPÉ » NE VEUT PAS DIRE « OISIF », et c'est le piège de ce
     * chronomètre. Tout ce que la BIBLIOTHÈQUE exécute hors de notre boucle ,
     * analyse du glTF dans une promesse, remontée des textures, rappels des
     * décodeurs , est du fil principal que notre mesure ne voit pas et qui
     * tomberait dans « inoccupé ». Conclure « borné par le réseau » sur cette
     * seule ligne serait faux.
     *
     * Les tâches longues du navigateur (> 50 ms) le rattrapent : nos images
     * coûtent de l'ordre de la milliseconde, elles n'y figurent donc jamais, et
     * il n'y a pas de double comptage à craindre. Ce qui reste après elles est
     * de l'attente véritable.
     */
    _brancherTachesLongues() {
        if (typeof PerformanceObserver === 'undefined') return;
        try {
            this._obsLongues = new PerformanceObserver((liste) => {
                for (const e of liste.getEntries()) {
                    if (e.startTime < this.t0 - 50) continue;
                    this.longues.n++;
                    this.longues.ms += e.duration;
                }
            });
            this._obsLongues.observe({ type: 'longtask', buffered: true });
        } catch { /* Safari et Firefox n'exposent pas encore longtask */ }
    }

    /**
     * ⚠️⚠️ À APPELER APRÈS LA CONSTRUCTION DU `TilesRenderer`, jamais avant.
     * Le chrono naît au tout début du chargement pour ne pas tronquer la
     * fenêtre réseau ; le moteur de tuiles, lui, est construit une centaine de
     * lignes plus loin. Posé dans le constructeur, l'enveloppement visait donc
     * l'ANCIEN moteur, ou rien du tout , et le parcours s'affichait à 0,00 s,
     * ce qui se lit comme « gratuit » alors que ce n'est pas mesuré. Constaté
     * sur le premier relevé.
     *
     * ⚠️ LE PARCOURS EST ENVELOPPÉ SUR L'OBJET, pas sur ses cinq appelants.
     * `tilesRenderer.update()` est appelé depuis la boucle, le kick de
     * raffinement, le report par MessageChannel et deux autres endroits : les
     * énumérer, c'est en oublier un au prochain correctif , le défaut de liste
     * parallèle, déjà payé trois fois dans ce projet.
     */
    brancherParcours() {
        const tr = this.v?.tilesRenderer;
        if (!tr || tr.__chronoPose) return;
        const original = tr.update.bind(tr);
        const self = this;
        tr.update = function () {
            const t = performance.now();
            const r = original();
            self.postes.parcours += performance.now() - t;
            return r;
        };
        tr.__chronoPose = true;
        this._echantillonnerFiles(tr);
    }

    /**
     * ⚠️ ON ÉCHANTILLONNE CE QUI ATTEND, pas ce qui tourne. `currJobs` dit
     * seulement que la file travaille ; `items.length` dit qu'elle est
     * ENGORGÉE, c'est-à-dire que le poste suivant est le goulot. C'est la
     * distinction déjà posée dans `FilesTuiles.js` entre `travauxEnCours` et
     * `resteDuTravail`, et la confondre ici désignerait le mauvais coupable.
     */
    _echantillonnerFiles(tr) {
        if (this._echantillon) return;
        this._echantillon = setInterval(() => {
            if (!tr || this.v?._isDestroyed) return;
            this.files.dl.push(enAttente(tr.downloadQueue));
            this.files.parse.push(enAttente(tr.parseQueue));
            this.files.node.push(enAttente(tr.processNodeQueue));
        }, 250);
    }

    /**
     * Appariement d'une tuile posée avec la fin de son téléchargement.
     *
     * ⚠️⚠️ L'APPARIEMENT SE FAIT SUR L'URL RÉSOLUE, JAMAIS SUR UN SUFFIXE.
     *
     * La première version comparait par `endsWith` sur l'URI relative de la
     * tuile. Or nos tilesets répètent les mêmes noms de fichier dans chaque
     * sous-répertoire , `data/tile_0.glb` existe des dizaines de fois , donc
     * l'appariement tombait sur la PREMIÈRE entrée finissant pareil, souvent
     * bien plus ancienne, et fabriquait un décalage à peu près constant.
     *
     * Le symptôme était parlant, une fois qu'on l'a regardé : sur trois passes
     * en production où la durée de téléchargement par tuile passait de 241 à
     * 69 ms et où toutes les files se vidaient, la « pose » restait figée à
     * 1 417, 1 444 puis 1 433 ms. **Une grandeur qui ne bouge pas quand tout ce
     * qui l'entoure change d'un facteur trois n'est pas une mesure.** Elle
     * avait déjà motivé une hypothèse fausse sur les workers de décodage.
     *
     * ⚠️ En l'absence de correspondance certaine, ON NE COMPTE RIEN. Un
     * appariement approximatif produit un chiffre plausible et faux, ce qui est
     * pire qu'une case vide.
     */
    tuilePosee(uri, urlResolue) {
        // ⚠️ NORMALISATION PAR `new URL(..., location.href)` ESSAYÉE PUIS
        // DÉFAITE : elle a fait tomber l'appariement de 24 à 1.
        // La forme rendue par `TilesRendererBase` s'apparie telle quelle ; la
        // « normaliser » la change. La répartition par niveau reste donc muette
        // , défaut connu, sans conséquence sur le reste du rapport.
        const cible = (urlResolue || uri || '').split('?')[0];
        if (!cible) return;
        // ⚠️⚠️ ON NE CALCULE RIEN ICI , on horodate, et on apparie au rapport.
        //
        // `PerformanceObserver` livre ses entrées PAR LOTS, après coup : au
        // moment où la tuile est posée dans la scène, sa requête n'est
        // généralement pas encore dans la carte. Mesuré : 1 tuile appariée sur
        // 240 en appariant à cet instant.
        //
        // C'est aussi ce qui rendait l'appariement par suffixe si trompeur : ne
        // trouvant pas la bonne entrée, il tombait sur une PLUS ANCIENNE
        // portant le même nom de fichier , nos tilesets répètent
        // `data/tile_0.glb` dans chaque sous-répertoire , et fabriquait un
        // délai d'environ 1,4 s, constant à 2 % près sur trois relevés de
        // production où tout le reste variait d'un facteur trois.
        this._poseParUrl.set(cible, performance.now());
        if (Number.isFinite(this._profondeurCourante)) {
            this._profondeurParUrl.set(cible, this._profondeurCourante);
        }
    }

    /** Profondeur de la tuile qu'on est en train de poser , voir l'appelant. */
    profondeurTuile(d) { this._profondeurCourante = d; }

    /** Apparie les poses horodatées avec les fins de téléchargement connues. */
    _consoliderPose() {
        this.pose.length = 0;
        this.poseNonAppariees = 0;
        for (const [url, tPose] of this._poseParUrl) {
            const fin = this._finParUrl.get(url);
            if (fin === undefined) { this.poseNonAppariees++; continue; }
            // Une tuile servie par le cache mémoire du moteur peut être posée
            // avant sa requête : on ne compte pas les valeurs négatives.
            if (tPose >= fin) this.pose.push(tPose - fin);
        }
    }

    /**
     * Pose un jalon sur la frise. Les octets ne sont PAS lus ici : ils sont
     * recalculés au rapport à partir des `responseEnd`, sinon le retard de
     * livraison de `PerformanceObserver` , le même qui faussait la pose , les
     * sous-estimerait systématiquement.
     */
    jalon(nom) {
        if (this.jalons.some((j) => j.nom === nom)) return;   // le premier passage fait foi
        this.jalons.push({ nom, ms: performance.now() - this.t0 });
    }

    /** Octets dont le téléchargement était TERMINÉ à cet instant. */
    _octetsA(ms) {
        const limite = this.t0 + ms;
        let o = 0;
        for (const e of this.entrees) if (e.fin <= limite) o += e.octets;
        return o;
    }

    ajouter(poste, ms) { this.postes[poste] = (this.postes[poste] || 0) + ms; }
    imageDessinee() { this.images.dessinees++; }
    imageEvitee() { this.images.evitees++; }

    rapport(titre) {
        this._consoliderPose();
        const total = performance.now() - this.t0;
        const occupe = this.postes.boucle;
        const reste = Math.max(0, occupe - this.postes.parcours - this.postes.rendu);
        const inoccupe = Math.max(0, total - occupe);
        const pc = (ms) => `${(100 * ms / total).toFixed(1).padStart(5)} %`;
        const sec = (ms) => `${(ms / 1000).toFixed(2).padStart(7)} s`;

        // Débit effectif : octets réellement transférés sur la FENÊTRE de
        // téléchargement, pas sur la durée totale , sinon une pause de
        // réflexion de l'utilisateur ferait chuter un débit qui n'a pas bougé.
        const fenetre = (this.reseau.dernier ?? 0) - (this.reseau.premier ?? 0);
        const mbps = fenetre > 0 ? (this.reseau.octets * 8) / (fenetre / 1000) / 1e6 : 0;

        const lignes = [
            `⏱️ CHRONO , ${titre}${this.etiquette ? ' , ' + this.etiquette : ''} , ${sec(total)} depuis le début du chargement`,
            '',
            `   réseau        ${String(this.reseau.n).padStart(5)} requêtes  ${_mo(this.reseau.octets).padStart(8)} Mo  `
                + `fenêtre ${sec(fenetre)}  débit ${mbps.toFixed(0).padStart(4)} Mbit/s`,
            `                 TTFB médian ${_mediane(this.reseau.ttfb).toFixed(0).padStart(4)} ms  `
                + `durée médiane par tuile ${_mediane(this.reseau.duree).toFixed(0).padStart(4)} ms`,
            `   pose          médiane ${_mediane(this.pose).toFixed(0).padStart(4)} ms  p90 ${_centile(this.pose, 0.9).toFixed(0).padStart(5)} ms`
                + `  (${this.pose.length} appariées, ${this.poseNonAppariees || 0} non appariées)`
                + `   (du dernier octet à la tuile dans la scène : décodage + remontée GPU)`,
            '',
            `   parcours      ${sec(this.postes.parcours)}  ${pc(this.postes.parcours)}`,
            `   rendu         ${sec(this.postes.rendu)}  ${pc(this.postes.rendu)}`,
            `   reste         ${sec(reste)}  ${pc(reste)}   (glTF, textures, SSE, écouteurs)`,
            `   hors boucle   ${sec(this.longues.ms)}  ${pc(this.longues.ms)}   (tâches longues du fil principal : glTF, textures, décodeurs)`,
            `   ATTENTE       ${sec(Math.max(0, inoccupe - this.longues.ms))}  ${pc(Math.max(0, inoccupe - this.longues.ms))}   ⇦ borné par le réseau si ce poste domine`,
            '',
            `   files en attente (médiane / max) : téléchargement `
                + `${_mediane(this.files.dl).toFixed(0)} / ${Math.max(0, ...this.files.dl)}`
                + `  ·  analyse ${_mediane(this.files.parse).toFixed(0)} / ${Math.max(0, ...this.files.parse)}`
                + `  ·  nœuds ${_mediane(this.files.node).toFixed(0)} / ${Math.max(0, ...this.files.node)}`,
            `   plafonds         téléchargement ${lireMaxJobs(this.v?.tilesRenderer?.downloadQueue)}`
                + `  ·  analyse ${lireMaxJobs(this.v?.tilesRenderer?.parseQueue)}`
                + `  ·  nœuds ${lireMaxJobs(this.v?.tilesRenderer?.processNodeQueue)}`,
            '',
            // ⚠️ LE SSE COMPTE EN PIXELS D'ÉCRAN : une fenêtre deux fois plus
            // large en pixels demande environ QUATRE fois plus de tuiles pour
            // la même finesse. C'est l'hypothèse restante pour expliquer les
            // 140 Mo de la production contre 53 en développement , même
            // modèle, même seuil, même code. Sans cette ligne, on compare des
            // relevés qui ne portent pas sur la même surface.
            `   canvas        ${this.v?.renderer?.domElement?.clientWidth ?? '?'}×${this.v?.renderer?.domElement?.clientHeight ?? '?'} css`
                + `  ·  tampon ${this.v?.renderer?.domElement?.width ?? '?'}×${this.v?.renderer?.domElement?.height ?? '?'}`
                + `  ·  dpr ${(typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1)}`
                + `  ·  ${(((this.v?.renderer?.domElement?.width ?? 0) * (this.v?.renderer?.domElement?.height ?? 0)) / 1e6).toFixed(2)} Mpx`,
            `   images        ${this.images.dessinees} dessinées, ${this.images.evitees} évitées`,
            '',
            '   frise du chargement , octets déjà arrivés à chaque jalon :',
            ...this.jalons
                .slice()
                .sort((a, b) => a.ms - b.ms)
                .map((j) => `     ${(j.ms / 1000).toFixed(2).padStart(7)} s  ${_mo(this._octetsA(j.ms)).padStart(8)} Mo  ${j.nom}`),
            `     ${(total / 1000).toFixed(2).padStart(7)} s  ${_mo(this.reseau.octets).padStart(8)} Mo  ${titre}`,
            (() => {
                // ⚠️ LES 997 DOCUMENTS JSON NE SE JUGENT PAS AU NOMBRE MAIS AU
                // POIDS ET À LA DATE. Multipliés par l'authentification par
                // sous-requête, mille allers-retours font peur ; s'ils pèsent
                // 3 % des octets et se terminent avant la première tuile, ils
                // ne coûtent rien et le chantier n'a pas lieu d'être.
                const j = this.entrees.filter((e) => e.json);
                const oJ = j.reduce((s2, e) => s2 + e.octets, 0);
                const dernier = j.length ? Math.max(...j.map((e) => e.fin)) - this.t0 : 0;
                return `   documents JSON  ${String(j.length).padStart(4)}  ${_mo(oJ).padStart(7)} Mo`
                    + `  (${(100 * oJ / Math.max(1, this.reseau.octets)).toFixed(1)} % des octets)`
                    + `  , dernier à ${(dernier / 1000).toFixed(2)} s`;
            })(),
            (() => {
                // Répartition des octets POSÉS par niveau de l'octree : dit si
                // la première image est dominée par un niveau, et lequel.
                const parNiv = new Map();
                for (const [url, d] of this._profondeurParUrl) {
                    const o = this._octetsParUrl.get(url) || 0;
                    parNiv.set(d, (parNiv.get(d) || 0) + o);
                }
                if (!parNiv.size) return '   octets par niveau : (profondeur non transmise)';
                return '   octets par niveau : ' + [...parNiv.keys()].sort((a, b) => a - b)
                    .map((d) => `n${d} ${_mo(parNiv.get(d))} Mo`).join('  ·  ');
            })(),
        ];
        console.log(lignes.join('\n'));
        this._rapports++;
    }

    disposer() {
        if (this._echantillon) { clearInterval(this._echantillon); this._echantillon = null; }
        try { this._obsLongues?.disconnect(); } catch { /* déjà détaché */ }
        try { this._observateur?.disconnect(); } catch { /* déjà détaché */ }
        this._observateur = null;
        this._finParUrl.clear();
        this._poseParUrl.clear();
    }
}
