/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  JournalWebGPU.js , journal des incidents WebGPU, description du matériel, fond compensé
 * ============================================================================
 *
 * Rôle : consigner et relire les incidents du moteur unifié (stockage de session), décrire l'adaptateur,
 * précompenser le fond de scène pour que les deux moteurs rendent la même couleur.
 *
 * Dépendances : le navigateur (`sessionStorage`).
 * ⚠️ Le fond traverse le rendu tonal sous le moteur unifié et pas sous l'autre : la compensation ne vaut
 * que dans le domaine du décalage de Neutral, hors de lui la couleur est rendue telle quelle.
 *
 * ==========================================================================*/


/* ==========================================================================
 *  Le journal WebGPU , rendre visible ce qui ne lève rien et ne dure pas
 * ==========================================================================
 *
 * ⚠️⚠️ LE FILET WEBGPU ÉTAIT AVEUGLE EN PRODUCTION. `creerRendererWebGPU`
 * écoute `uncapturederror`, compte les rafales, et recharge la page en WebGL au
 * huitième échec en quatre secondes , et il n'en écrivait qu'un `console.error`.
 * Or `vite.config.js` pose `drop: ['console', 'debugger']` au build : ce message
 * N'EXISTE PAS dans le paquet servi. Le filet pouvait donc se déclencher chez un
 * visiteur, recharger sa page, et nous n'avions AUCUN moyen de l'apprendre , ni
 * combien de fois, ni sur quel matériel, ni sur quel message.
 *
 * C'est exactement le défaut consigné pour `compterLesRefus` ,
 * « n'écrivait qu'en console, retirée au build le matin même, donc muet en
 * production, exactement là où il sert » , et il appelle le même remède : un
 * canal qui survit au build.
 *
 * ⚠️⚠️ MAIS AVEC UNE DIFFÉRENCE QUI COMMANDE TOUT LE MÉCANISME : LE REPLI
 * RECHARGE LA PAGE. Un événement émis juste avant `location.replace` n'a aucun
 * consommateur , la page part avec lui. L'information doit donc SURVIVRE au
 * rechargement, d'où le dépôt en `sessionStorage`, relu au démarrage suivant.
 *
 * ⚠️ `sessionStorage` ET NON `localStorage` : ce qu'on veut savoir concerne
 * CETTE session. Un incident d'il y a trois semaines n'apprend rien, et l'avis
 * se répéterait à chaque visite. Même choix que l'astuce d'éclairage et que le
 * marqueur anti-boucle du repli, juste à côté dans `RendererWebGPU.js`.
 *
 * ⚠️⚠️ ET CE MODULE VIT DANS `shared/`, jamais dans `RendererWebGPU.js` :
 * celui-ci n'est rejoint que par `import()` dynamique, donc APRÈS un repli sur
 * `?renderer=webgl` il n'est pas chargé du tout. L'écrivain et le lecteur se
 * trouvent de part et d'autre de cette frontière , mettre le format d'un seul
 * côté rendrait le dépôt illisible précisément quand il porte une conclusion.
 */
export const CLE_JOURNAL_WEBGPU = 'tegula.journalWebGPU';

// ⚠️ BORNÉ, ET LES PLUS RÉCENTES GAGNENT. Une rafale en produit des dizaines
// par seconde ; `sessionStorage` a un quota, et au-delà `setItem` lève , on
// perdrait le journal ENTIER, y compris l'entrée de repli, la seule qui porte
// une conclusion. Sur une rafale, les premières se ressemblent toutes.
const _MAX_JOURNAL_WEBGPU = 20;

/**
 * Consigne un incident du moteur unifié, et l'annonce.
 *
 * @param {string} type    'validation' | 'peripherique-perdu' | 'repli'
 * @param {string} message le message brut du moteur
 * @param {object} extra   contexte (matériel, mode demandé, compte d'erreurs…)
 */
export function consignerWebGPU(type, message, extra = {}) {
    const entree = {
        t:       new Date().toISOString(),
        type,
        message: String(message ?? '').slice(0, 500),
        url:     (() => { try { return location.href.slice(0, 300); } catch { return ''; } })(),
        ...extra,
    };
    try {
        const journal = journalWebGPU();
        journal.push(entree);
        sessionStorage.setItem(CLE_JOURNAL_WEBGPU,
            JSON.stringify(journal.slice(-_MAX_JOURNAL_WEBGPU)));
    } catch { /* mode privé, quota dépassé */ }

    // ⚠️⚠️ L'ÉVÉNEMENT VAUT SURTOUT POUR LES ERREURS QUI NE REPLIENT PAS , moins
    // de huit en quatre secondes. C'est le signal le plus précieux : il dit que
    // le moteur unifié souffre chez ce visiteur BIEN AVANT qu'une rafale ne
    // survienne, donc bien avant que la page ne se recharge. C'est aussi le
    // point d'accroche d'un collecteur d'erreurs, le jour où il y en aura un.
    try {
        document.dispatchEvent(new CustomEvent('tegula:webgpu-erreur', { detail: entree }));
    } catch { /* hors navigateur */ }
    return entree;
}

/** Le journal de la session, du plus ancien au plus récent. */
export function journalWebGPU() {
    try {
        const brut = sessionStorage.getItem(CLE_JOURNAL_WEBGPU);
        const j = brut ? JSON.parse(brut) : [];
        return Array.isArray(j) ? j : [];
    } catch { return []; }
}

/**
 * Le matériel, tel que WebGPU le décrit. Sert à savoir OÙ ça casse : le carnet
 * note que la bascule n'a été mesurée que sur « une seule machine et un seul
 * pilote », et c'est précisément ce que ce champ documente.
 *
 * ⚠️⚠️ LE CHEMIN EST `backend.device.adapterInfo`, ET IL A ÉTÉ MESURÉ, PAS
 * DEVINÉ. Le premier jet lisait `backend.adapter.info` , plausible, et
 * entièrement faux : `WebGPUBackend` n'a **pas** de propriété `adapter` en
 * r184, seulement `device` et `parameters`. Le `?.` ne levait donc rien et
 * rendait un matériel réduit au `userAgent`, en silence.
 *
 * C'est le patron du garde mort déjà payé quatre fois dans ce dépôt ,
 * `numActiveJobs`, `matBoost`, la boussole jamais construite, la barre
 * d'échelle. Sondé : `device.adapterInfo` rend
 * `{ vendor: 'nvidia', architecture: 'turing' }`.
 *
 * ⚠️ `device` ET `description` SONT VIDES, et ce n'est pas un défaut : la
 * spécification WebGPU les réserve à un contexte autorisé, par souci de vie
 * privée. On ne dispose donc que du fondeur et de l'architecture , ce qui suffit
 * amplement à répondre « ça casse sur les Intel intégrées » ou « sur Apple M1 ».
 *
 * ⚠️ ET LE `userAgent` N'EST PAS UN REPLI DÉCORATIF : sur un navigateur sans
 * WebGPU, ou quand la préparation a échoué avant `init()`, c'est la seule chose
 * qui reste , et c'est justement le cas qu'on cherche à caractériser.
 */
export function materielWebGPU(renderer) {
    const info = {};
    try {
        const a = renderer?.backend?.device?.adapterInfo;
        if (a) {
            if (a.vendor)       info.vendor       = a.vendor;
            if (a.architecture) info.architecture = a.architecture;
            if (a.device)       info.device       = a.device;
            if (a.description)  info.description  = String(a.description).slice(0, 200);
        }
    } catch { /* adaptateur inaccessible */ }
    try { info.ua = navigator.userAgent.slice(0, 200); } catch { /* hors navigateur */ }
    return info;
}

/**
 * La couleur de fond à poser pour que les DEUX moteurs rendent la même.
 *
 * ⚠️⚠️ SOUS LE MOTEUR UNIFIÉ, LE FOND DE SCÈNE TRAVERSE LE RENDU TONAL ; sous le
 * `WebGLRenderer` classique, non , il n'est qu'une couleur d'effacement. Le fond
 * ressortait donc nettement plus SOMBRE : mesuré sur `0x1f3640`, **(3, 39, 50)**
 * contre **(31, 54, 64)**. Ce n'était pas un défaut mais un changement d'aspect
 * visible sur tous les modèles, et il fallait le trancher avant de faire du
 * moteur unifié le défaut.
 *
 * On pré-compense donc : on cherche la couleur `C'` telle que
 * `Neutral(C' × exposition) = C`, de sorte que l'aspect ne bouge pas d'un octet
 * à la bascule.
 *
 * ⚠️ L'INVERSION EST ANALYTIQUE, PAS NUMÉRIQUE, et il vaut la peine de dire
 * pourquoi. L'opérateur Neutral retranche, sous son seuil, un décalage
 * `offset = x − 6,25 x²` calculé sur le **minimum des trois canaux**. En posant
 * `m` ce minimum APRÈS exposition, la relation `m = min(C) + offset(m)` se
 * simplifie : les deux `m` s'annulent et il reste `m = √(min(C) / 6,25)`.
 *
 * ⚠️ DEUX GARDES, ET SANS EUX LA FORMULE EST FAUSSE : elle ne vaut que si `m`
 * reste sous le seuil de 0,08 , au-delà le décalage est la constante 0,04 , et
 * si la crête reste sous le début de compression. Un fond clair sort de ce
 * domaine : on ne compense alors PAS, ce qui laisse l'écart d'origine plutôt
 * qu'un résultat inventé. Nos fonds sont sombres, le cas ne se présente pas.
 *
 * @param {THREE.Color} couleur   la couleur voulue, en espace de travail
 * @param {object|null} renderer  pour savoir quel moteur tourne
 * @returns {THREE.Color} la même, ou sa pré-compensation
 */
export function compenserFondPourMoteurUnifie(couleur, renderer) {
    if (!couleur || renderer?.isWebGPURenderer !== true) return couleur;
    const e = renderer.toneMappingExposure ?? 1;
    if (!(e > 0)) return couleur;

    const mini = Math.min(couleur.r, couleur.g, couleur.b);
    if (!(mini > 0)) return couleur;

    const m = Math.sqrt(mini / 6.25);
    if (m >= 0.08) return couleur;                 // hors du domaine du décalage
    const decalage = m - 6.25 * m * m;

    const r = (couleur.r + decalage) / e;
    const g = (couleur.g + decalage) / e;
    const b = (couleur.b + decalage) / e;
    // `startCompression` de Neutral vaut 0,8 − 0,04. Au-delà, la courbe comprime
    // et l'inversion ci-dessus ne vaut plus.
    if (Math.max(r * e, g * e, b * e) >= 0.76) return couleur;

    couleur.setRGB(r, g, b);
    return couleur;
}
