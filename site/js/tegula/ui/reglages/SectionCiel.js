/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/SectionCiel.js, panneau Réglages
 * ============================================================================
 *
 *  Rôle :
 *   Ciel, ensoleillement réel et ciel comme ambiance.
 *
 *  Fonctionnement :
 *   `monter()` câble les commandes de la section sur le gabarit déjà inséré
 *   dans la page (tpl/panel.settings.htm). Le panneau est construit une seule
 *   fois alors que le viewer, lui, est recréé à chaque modèle : les
 *   gestionnaires relisent donc `v.*` au moment du geste, jamais à la
 *   construction.
 *
 *   Chaque sous-ensemble (ciel, soleil réel, liaison de la lumière, ambiance)
 *   est câblé par une fonction de module à but unique. Elles se
 *   partagent un contexte `ctx` : { v, sm, sunLink }.
 *
 *  Dépendances :
 *   - le viewer `ui.v` et le gabarit `racine` ;
 *   - ⚠️ appelée par `PanneauReglages.monter()`, dans l'ordre des sections ;
 *   - ⚠️ l'ORDRE d'appel des fonctions ci-dessous dans `monter()` est celui
 *     des abonnements `v.on(...)` et des écouteurs : ne pas le permuter.
 * ============================================================================
 */

import { azimutCiel, fuseauCivil, positionSolaire } from '../../shared/Soleil.js';
import { pointeurGrossier } from '../../shared/Pointeur.js';
import { t } from '../../shared/Traduction.js';

/** Curseurs du ciel, en LECTURE : [id, propriété de la scène, décimales]. */
const CURSEURS_CIEL_LECTURE = [
    ['skyElevation', 'SKY_ELEVATION', 0], ['skyAzimuth', 'SKY_AZIMUTH', 0],
    ['skyTurbidity', 'SKY_TURBIDITY', 1], ['skyRayleigh', 'SKY_RAYLEIGH', 2],
    ['skyMie', 'SKY_MIE_COEFF', 3], ['skyMieG', 'SKY_MIE_G', 2],
    ['skyClouds', 'SKY_CLOUDS', 0],
];

/**
 * Curseurs du ciel, en ÉCRITURE : [id, clé de setSkyParams, décimales,
 * conversion]. Le 4e élément convertit l'unité AFFICHÉE en unité du modèle :
 * l'azimut du ciel se compte depuis le sud, la couverture s'affiche en pour
 * cent.
 */
const CURSEURS_CIEL_ECRITURE = [
    ['skyElevation', 'elevation', 0], ['skyAzimuth', 'azimuth', 0, azimutCiel],
    ['skyTurbidity', 'turbidity', 1], ['skyRayleigh', 'rayleigh', 2],
    ['skyMie', 'mieCoefficient', 3], ['skyMieG', 'mieDirectionalG', 2],
    ['skyClouds', 'clouds', 0, (x) => x / 100],
];

/** Les huit points cardinaux passent par le dictionnaire (clé `commun.cardinal.*`). */
const CARDINAUX = ['n', 'ne', 'e', 'se', 's', 'so', 'o', 'no'];

/** Minutes par défaut de l'horloge solaire : midi. */
const MINUTES_MIDI = '720';

/** Libellé cardinal d'un azimut géographique (en degrés depuis le nord). */
function cardinal(azimut) {
    return t('commun.cardinal.' + CARDINAUX[Math.round(azimut / 45) % 8]);
}

/** Sort le viewer de la basse consommation après un réglage visible. */
function reveiller(v, cle) {
    v.setLowPowerMode?.(false);
    v._exitSuperLowAndWake?.(cle);
}

/** Affiche ou masque un bloc selon un booléen. */
function afficher(element, visible) {
    if (element) element.style.display = visible ? '' : 'none';
}

/**
 * Réapplique la liaison de la lumière au soleil du ciel, si la case est
 * cochée. `SKY_AZIMUTH` est en convention CIEL (0 = sud) ; la lumière attend
 * le géographique. La conversion est sa propre inverse, voir `azimutCiel`.
 */
function relierEclairage(ctx) {
    if (!ctx.sunLink?.checked) return;
    const { v, sm } = ctx;
    v.lights?.lierAuCiel?.(sm.SKY_ELEVATION, azimutCiel(sm.SKY_AZIMUTH), sm.SKY_CLOUDS);
}

// ─────────────────────────────────────────────────────────────────────────
//  1. Ciel
// ─────────────────────────────────────────────────────────────────────────

/**
 * Cale la case « ciel » sur la scène, puis les curseurs sur les valeurs
 * du ciel actuel.
 *
 * ⚠️ LA CASE SUIT LA SCÈNE À CHAQUE RESTITUTION, pas seulement à la
 *    construction du panneau : sur un modèle enregistré « ciel éteint », le
 *    ciel est créé à l'ouverture puis éteint par la restitution de
 *    `light_settings`. Sans ce recalage, la case restait cochée devant un
 *    ciel absent, et cela se lisait comme « le bouton n'est pas bien
 *    sauvegardé ».
 */
function synchroniserCiel(ctx) {
    const { v, sm } = ctx;
    const panneau = v.settingsPanel;
    const skyToggle = panneau.querySelector('#toggleSky');
    if (skyToggle && sm) {
        skyToggle.checked = sm.isSkyEnabled();
        afficher(panneau.querySelector('#sky-controls'), skyToggle.checked);
    }
    for (const [id, prop, dec] of CURSEURS_CIEL_LECTURE) {
        const sl = panneau.querySelector('#' + id);
        const va = panneau.querySelector('#' + id + 'Value');
        if (!sl || sm?.[prop] == null) continue;
        // Même conversion au retour : `azimutCiel` est sa propre inverse.
        const affiche = prop === 'SKY_AZIMUTH' ? azimutCiel(sm[prop])
                      : prop === 'SKY_CLOUDS'  ? sm[prop] * 100
                      : sm[prop];
        sl.value = affiche;
        if (va) va.textContent = Number(affiche).toFixed(dec);
    }
}

/**
 * État initial du ciel (visibilité), et case « ciel ».
 *
 * La section est masquée pour un modèle « none » : sans géoréférencement, le
 * modèle est un objet isolé posé sur fond uni. C'est la même règle que
 * `SKY_ENABLED` dans SceneManager : on interroge la scène plutôt que de la
 * redire. L'état de la case suit la scène, jamais l'inverse.
 */
function initialiserCiel(ctx) {
    const { v, sm } = ctx;
    const panneau = v.settingsPanel;
    const skyToggle = panneau.querySelector('#toggleSky');
    const skyCtl = panneau.querySelector('#sky-controls');
    const skySection = panneau.querySelector('#sky-section');

    if (skySection) skySection.style.display = sm?.SKY_ENABLED ? '' : 'none';

    // ⚠️ « Couleur des nuages » N'EXISTE PAS SOUS LE MOTEUR UNIFIÉ : `cloudTint`
    // est un uniforme ajouté par greffe de shader à `Sky`, et `SkyMesh` est un
    // `NodeMaterial` où cette greffe n'a pas lieu. On masque la ligne plutôt
    // que d'offrir un sélecteur qui ne peindrait rien. Le curseur « Nuages »
    // RESTE : il répond des deux côtés.
    const ligneTeinte = panneau.querySelector('#skyCloudColor')?.closest('.tg-color-row');
    if (ligneTeinte && sm?._cielTSL) ligneTeinte.style.display = 'none';

    if (skyToggle && sm) {
        skyToggle.checked = sm.isSkyEnabled();
        afficher(skyCtl, skyToggle.checked);
    }

    skyToggle?.addEventListener('change', (e) => {
        if (!sm) return;
        e.target.checked ? sm.enableSky() : sm.disableSky();
        afficher(skyCtl, e.target.checked);
        reveiller(v, 'sky');
    });

    // Les curseurs suivent la SCÈNE, jamais l'inverse : un ciel restitué
    // depuis `light_settings` a ses propres valeurs.
    synchroniserCiel(ctx);
    // ⚠️ LA RESTITUTION DE `light_settings` ARRIVE APRÈS CE PANNEAU (gabarit
    // chargé par fetch, restitution à `tiles-load-end`) : sans ce rappel, les
    // curseurs du ciel restent sur leur gabarit et le premier glissé écrase la
    // valeur enregistrée.
    v.on?.('environnementApplique', () => synchroniserCiel(ctx));
    v.on?.('modelReady', () => synchroniserCiel(ctx));
}

/** Couleur des nuages : initialisation et écouteur (absent sous le moteur unifié). */
function monterCouleurNuages(ctx) {
    const { v, sm } = ctx;
    const cloudCol = v.settingsPanel.querySelector('#skyCloudColor');
    if (!cloudCol || sm?.SKY_CLOUD_COLOR == null) return;
    cloudCol.value = '#' + sm.SKY_CLOUD_COLOR.toString(16).padStart(6, '0');
    cloudCol.addEventListener('input', () => {
        sm.setSkyParams({ cloudColor: parseInt(cloudCol.value.slice(1), 16) });
        reveiller(v, 'sky-cloud-color');
    });
}

/**
 * Curseurs du ciel (uniforms seulement : aucun shader recompilé, glissé
 * gratuit).
 */
function brancherCurseursCiel(ctx) {
    const { v, sm } = ctx;
    for (const [id, cle, dec, versModele] of CURSEURS_CIEL_ECRITURE) {
        const sl = v.settingsPanel.querySelector('#' + id);
        const val = v.settingsPanel.querySelector('#' + id + 'Value');
        sl?.addEventListener('input', (e) => {
            const x = parseFloat(e.target.value);
            if (val) val.textContent = x.toFixed(dec);
            // ⚠️ LE CURSEUR AFFICHE L'AZIMUT GÉOGRAPHIQUE, 0 au nord. Le ciel
            // compte depuis le SUD : exposer sa convention brute rendait le
            // réglage indevinable.
            sm?.setSkyParams({ [cle]: versModele ? versModele(x) : x });
            // Les deux angles déplacent le soleil ; les nuages coupent le
            // direct et renforcent le diffus : réappliquer la liaison.
            if (cle === 'elevation' || cle === 'azimuth' || cle === 'clouds') relierEclairage(ctx);
            reveiller(v, 'sky-params');
        });
    }
}

// ─────────────────────────────────────────────────────────────────────────
//  2. Ensoleillement réel (modèles GÉORÉFÉRENCÉS seulement)
// ─────────────────────────────────────────────────────────────────────────

/** Récupère les commandes de l'ensoleillement réel. */
function lireControlesSoleil(panneau) {
    return {
        bloc: panneau.querySelector('#soleil-reel'),
        bascule: panneau.querySelector('#toggleSoleilReel'),
        ctl: panneau.querySelector('#soleil-controls'),
        dateI: panneau.querySelector('#soleilDate'),
        heureI: panneau.querySelector('#soleilHeure'),
        heureV: panneau.querySelector('#soleilHeureValue'),
        lecture: panneau.querySelector('#soleilLecture'),
        fuseauNote: panneau.querySelector('#soleilFuseau'),
    };
}

/** Minutes saisies sur le curseur d'heure (midi par défaut). */
function minutesSaisies(c) {
    return parseInt(c.heureI?.value ?? MINUTES_MIDI, 10);
}

/**
 * Visibilité du bloc, et date du jour par défaut.
 *
 * ⚠️ ÉVALUÉ À CHAQUE MODÈLE, PAS UNE FOIS POUR TOUTES : `initUI()` s'exécute
 * à la construction du viewer, bien avant le premier `load-tileset` qui
 * renseigne `_siteLatLon`. Lu ici seulement, il vaudrait toujours `null` et la
 * section resterait masquée même sur un modèle géoréférencé.
 */
function creerMajVisibiliteSoleil(v, c) {
    return () => {
        if (c.bloc) c.bloc.style.display = v._siteLatLon ? '' : 'none';
        if (v._siteLatLon && c.dateI && !c.dateI.value) {
            const j = new Date();
            c.dateI.value = `${j.getFullYear()}-${String(j.getMonth() + 1).padStart(2, '0')}`
                          + `-${String(j.getDate()).padStart(2, '0')}`;
        }
    };
}

/** Écrit la note de fuseau employé (heure d'été, d'hiver ou solaire moyenne). */
function ecrireNoteFuseau(c, fuseau) {
    if (!c.fuseauNote) return;
    const utc = fuseau.decalage === 0 ? '0'
        : (fuseau.decalage > 0 ? '+' : '−') + Math.abs(fuseau.decalage);
    const cle = !fuseau.legal ? 'reglages.ciel.soleilFuseauSolaire'
        : fuseau.ete ? 'reglages.ciel.soleilFuseauEte' : 'reglages.ciel.soleilFuseauHiver';
    c.fuseauNote.textContent = t(cle, { utc });
}

/** Écrit la lecture « hauteur, direction » sous l'horloge. */
function ecrireLectureSoleil(c, elevation, azimut) {
    if (!c.lecture) return;
    c.lecture.textContent = elevation < 0
        ? t('reglages.ciel.soleilCouche')
        : t('reglages.ciel.soleilLecture', {
            hauteur: Math.round(elevation), direction: cardinal(azimut),
          });
}

/** Fabrique le recalcul du soleil réel à partir de la date et de l'heure saisies. */
function creerMajSoleil(ctx, c) {
    const { v, sm } = ctx;
    return () => {
        const site = v._siteLatLon;   // relu, jamais capturé
        if (!site || !c.bascule?.checked || !c.dateI?.value) return;
        const [an, mo, jo] = c.dateI.value.split('-').map(Number);
        const mn = minutesSaisies(c);
        // HEURE LÉGALE du lieu (heure d'été comprise), pas l'heure solaire
        // moyenne : l'utilisateur lit une horloge. Hors d'Europe, retombée sur
        // la solaire moyenne, annoncée.
        const fuseau = fuseauCivil(site.lat, site.lon, an, mo, jo,
            Math.floor(mn / 60), mn % 60);
        const { elevation, azimut } =
            positionSolaire(an, mo, jo, Math.floor(mn / 60), mn % 60,
                site.lat, site.lon, fuseau.decalage);
        ecrireNoteFuseau(c, fuseau);
        // Le ciel n'a pas la même origine d'azimut que la géographie : voir
        // `azimutCiel`.
        sm?.setSkyParams({ elevation, azimuth: azimutCiel(azimut) });
        relierEclairage(ctx);
        ecrireLectureSoleil(c, elevation, azimut);
        reveiller(v, 'soleil');
    };
}

/** Fabrique l'affichage « HH:MM » du curseur d'heure. */
function creerMajHeure(c) {
    return () => {
        const mn = minutesSaisies(c);
        if (c.heureV) {
            c.heureV.textContent = `${String(Math.floor(mn / 60)).padStart(2, '0')}`
                                 + `:${String(mn % 60).padStart(2, '0')}`;
        }
    };
}

/** Écouteurs de la case, de la date et de l'heure. */
function brancherCommandesSoleil(v, c, majSoleil, majHeure) {
    c.bascule?.addEventListener('change', (e) => {
        afficher(c.ctl, e.target.checked);
        // Les curseurs manuels de hauteur et d'azimut n'ont plus la main tant
        // que l'ensoleillement pilote.
        for (const id of ['skyElevation', 'skyAzimuth']) {
            const sl = v.settingsPanel.querySelector('#' + id);
            if (sl) sl.disabled = e.target.checked;
        }
        majSoleil();
    });
    c.dateI?.addEventListener('input', majSoleil);
    c.heureI?.addEventListener('input', () => { majHeure(); majSoleil(); });
}

/**
 * Pont d'enregistrement `light_settings.environnement.soleil` (voir
 * `ConfigScene.getLightsConfig`). On ne garde que l'INTENTION, date et heure
 * saisies, jamais l'élévation qui en découle : elle est déjà dans `ciel`.
 */
function creerPontSoleilReel(v, c, majVisibilite, majHeure) {
    return {
        lire: () => (c.bascule && c.dateI) ? {
            actif:   !!c.bascule.checked,
            date:    c.bascule.checked ? c.dateI.value : null,
            minutes: c.bascule.checked ? minutesSaisies(c) : null,
        } : null,
        appliquer: (r) => {
            if (!r || !c.bascule) return;
            majVisibilite();
            if (!r.actif || !v._siteLatLon || !r.date) return;
            c.dateI.value = r.date;
            if (c.heureI && r.minutes != null) c.heureI.value = String(r.minutes);
            majHeure();
            c.bascule.checked = true;
            // Le gestionnaire pose l'affichage, grise les curseurs manuels,
            // puis appelle `majSoleil`.
            c.bascule.dispatchEvent(new Event('change'));
        },
    };
}

/** Câble l'ensoleillement réel (visibilité, horloge, pont d'enregistrement). */
function monterSoleilReel(ctx) {
    const { v } = ctx;
    const c = lireControlesSoleil(v.settingsPanel);
    const majVisibilite = creerMajVisibiliteSoleil(v, c);
    majVisibilite();
    v.on?.('modelReady', majVisibilite);

    const majSoleil = creerMajSoleil(ctx, c);
    const majHeure = creerMajHeure(c);
    majHeure();
    brancherCommandesSoleil(v, c, majSoleil, majHeure);
    v._soleilReelUI = creerPontSoleilReel(v, c, majVisibilite, majHeure);
}

// ─────────────────────────────────────────────────────────────────────────
//  3. Liaison de l'éclairage au soleil
// ─────────────────────────────────────────────────────────────────────────

/**
 * Câble la case « lier l'éclairage au soleil ».
 *
 * Opt-in : les `light_settings` du catalogue ont été calés à l'œil modèle par
 * modèle, les écraser d'office serait une perte silencieuse.
 */
function monterLiaisonSoleil(ctx) {
    const { v, sunLink } = ctx;

    // ⚠️ SANS OBJET SUR UN NUAGE DE POINTS : un point n'a pas de normale, donc
    // il ne répond ni à la direction de la lumière ni à son intensité. Cocher
    // ne changeait rien à l'image, ce qui se lit comme une panne.
    const majEtatSunLink = () => {
        const nuage = v.ModelType === 'pointCloud';
        if (!sunLink) return;
        sunLink.disabled = nuage;
        // Une case liée puis grisée resterait liée : on rend l'éclairage
        // avant de la neutraliser.
        if (nuage && sunLink.checked) {
            sunLink.checked = false;
            v.lights?.delierDuCiel?.();
        }
        const ligne = sunLink.closest('label');
        if (ligne) {
            ligne.style.opacity = nuage ? '0.35' : '';
            ligne.style.pointerEvents = nuage ? 'none' : '';
        }
    };
    majEtatSunLink();
    v.on('modelTypeDetected', majEtatSunLink);
    // « Réinit. » de la fenêtre Lumières défait la liaison : la case doit
    // suivre, sans quoi elle resterait cochée sur une lumière libre.
    v.on('lienSoleilDefait', () => { if (sunLink) sunLink.checked = false; });

    sunLink?.addEventListener('change', (e) => {
        // Décocher REND l'éclairage d'avant la liaison. Sans ce décrochage, la
        // lumière restait où le soleil l'avait mise, sans retour possible.
        if (e.target.checked) relierEclairage(ctx);
        else v.lights?.delierDuCiel?.();
        reveiller(v, 'sun-link');
    });
}

// ─────────────────────────────────────────────────────────────────────────
//  4. Ciel comme ambiance
// ─────────────────────────────────────────────────────────────────────────

/** Récupère les commandes du ciel comme ambiance. */
function lireControlesAmbiance(panneau) {
    return {
        bloc: panneau.querySelector('#ciel-ambiance'),
        bascule: panneau.querySelector('#toggleCielAmbiance'),
        ctl: panneau.querySelector('#ciel-ambiance-controls'),
        sPart: panneau.querySelector('#cielAmbiancePart'),
        sPartV: panneau.querySelector('#cielAmbiancePartValue'),
        sBlancs: panneau.querySelector('#cielAmbianceBlancs'),
        sBlancsV: panneau.querySelector('#cielAmbianceBlancsValue'),
    };
}

/**
 * La fonction n'est possible qu'avec un ciel, hors nuage de points, et jamais
 * sur écran tactile (sauf `?ciel_ambiance=1`).
 */
function ambiancePossible(ctx) {
    const { v, sm } = ctx;
    return !!sm?.SKY_ENABLED && v.ModelType !== 'pointCloud'
        && v.params?.modelType !== 'pointCloud'
        && !(pointeurGrossier() && !/[?&]ciel_ambiance=1/.test(location.search));
}

/** Fabrique la mise à jour de la case ambiance (visible, grisée, cochée). */
function creerMajAmbiance(ctx, c) {
    const { sm, sunLink } = ctx;
    return () => {
        const ok = ambiancePossible(ctx);
        if (c.bloc) c.bloc.style.display = ok ? '' : 'none';
        if (!ok || !c.bascule) return;
        const lie = !!sunLink?.checked;
        c.bascule.disabled = !lie;
        const ligne = c.bascule.closest('label');
        if (ligne) {
            ligne.style.opacity = lie ? '' : '0.45';
            ligne.title = lie ? '' : t('reglages.ciel.ambianceLien');
        }
        c.bascule.checked = !!(sm.cielEnv?.actif) && lie;
        afficher(c.ctl, c.bascule.checked);
    };
}

/** Écouteurs de la case et des deux curseurs de l'ambiance. */
function brancherCommandesAmbiance(ctx, c, maj) {
    const { v, sm, sunLink } = ctx;
    c.bascule?.addEventListener('change', (e) => {
        const ce = sm?.getCielEnv?.();
        if (!ce) { e.target.checked = false; return; }
        ce.actif = e.target.checked;
        ce.part = (parseFloat(c.sPart?.value) || 70) / 100;
        ce.equilibre = (parseFloat(c.sBlancs?.value) || 80) / 100;
        if (!ce.actif) ce.suspendre();
        afficher(c.ctl, ce.actif);
        relierEclairage(ctx);          // recalcule l'hémisphérique et relance la cuisson
        reveiller(v, 'ciel-ambiance');
    });
    c.sPart?.addEventListener('input', (e) => {
        const x = parseFloat(e.target.value);
        if (c.sPartV) c.sPartV.textContent = String(Math.round(x));
        if (sm?.cielEnv) sm.cielEnv.part = x / 100;
        relierEclairage(ctx);
        v._exitSuperLowAndWake?.('ciel-ambiance-part');
    });
    c.sBlancs?.addEventListener('input', (e) => {
        const x = parseFloat(e.target.value);
        if (c.sBlancsV) c.sBlancsV.textContent = String(Math.round(x));
        if (sm?.cielEnv) { sm.cielEnv.equilibre = x / 100; sm.cielEnv.invalider(); }
        v._exitSuperLowAndWake?.('ciel-ambiance-blancs');
    });
    sunLink?.addEventListener('change', () => {
        // Décrocher le soleil retire l'ambiance (`delierDuCiel`) ; on oublie
        // aussi le choix, pour ne pas la voir revenir au prochain accrochage
        // sans l'avoir redemandée.
        if (!sunLink.checked && sm?.cielEnv) sm.cielEnv.actif = false;
        maj();
    });
}

/**
 * Pont d'enregistrement `environnement.soleil.ambiance`. `lire` rend `null`
 * quand la fonction n'est pas possible ici (tactile, nuage de points, pas de
 * ciel) : l'absence = inchangé.
 */
function creerPontAmbiance(ctx, c, maj) {
    const { sm, sunLink } = ctx;
    return {
        lire: () => {
            if (!c.bascule || !ambiancePossible(ctx)) return null;
            const e = sm?.cielEnv;
            return {
                actif:     !!e?.actif && !!sunLink?.checked,
                part:      e?.part ?? (parseFloat(c.sPart?.value) || 70) / 100,
                equilibre: e?.equilibre ?? (parseFloat(c.sBlancs?.value) || 80) / 100,
            };
        },
        // Prépare le choix AVANT la liaison : `lierAuCiel` appelle
        // `cielEnv.regler`, qui ignore tout tant que `actif` est faux.
        preparer: (a) => {
            if (!a || !c.bascule || !ambiancePossible(ctx)) return false;
            const ce = sm?.getCielEnv?.();
            if (!ce) return false;
            ce.part = a.part ?? ce.part;
            ce.equilibre = a.equilibre ?? ce.equilibre;
            if (c.sPart) c.sPart.value = String(Math.round(ce.part * 100));
            if (c.sPartV) c.sPartV.textContent = String(Math.round(ce.part * 100));
            if (c.sBlancs) c.sBlancs.value = String(Math.round(ce.equilibre * 100));
            if (c.sBlancsV) c.sBlancsV.textContent = String(Math.round(ce.equilibre * 100));
            ce.actif = !!a.actif;
            return true;
        },
        // Après la liaison : la case ne s'allume que si le soleil est lié.
        terminer: (a) => {
            if (!a || !c.bascule) return;
            maj();
            if (c.bascule.checked) c.bascule.dispatchEvent(new Event('change'));
        },
    };
}

/**
 * Câble le ciel comme ambiance : le ciel visible, cuit en cubemap, remplace
 * une part de la lumière hémisphérique (voir `CielEnvironnement.js`). Il SUIT
 * la liaison au soleil, qui donne le niveau à reproduire.
 */
function monterAmbiance(ctx) {
    const { v } = ctx;
    const c = lireControlesAmbiance(v.settingsPanel);
    const maj = creerMajAmbiance(ctx, c);
    maj();
    v.on?.('modelReady', maj);
    v.on?.('modelTypeDetected', maj);
    v.on?.('lienSoleilDefait', maj);
    brancherCommandesAmbiance(ctx, c, maj);
    v._ambianceUI = creerPontAmbiance(ctx, c, maj);
}

// ─────────────────────────────────────────────────────────────────────────
//  5. Restitution et lecture des trois réglages d'ensoleillement
// ─────────────────────────────────────────────────────────────────────────

/**
 * Ordre imposé : ambiance préparée, puis ensoleillement réel (qui pose le
 * ciel), puis liaison de la lumière, puis ambiance allumée. Chaque étape lit ce
 * que la précédente a posé.
 */
function monterPontSoleilGlobal(ctx) {
    const { v, sunLink } = ctx;
    v._soleilUI = {
        lire: () => {
            const reel = v._soleilReelUI?.lire?.() ?? null;
            const ambiance = v._ambianceUI?.lire?.() ?? null;
            if (!sunLink && !reel && !ambiance) return null;
            return { lie: !!sunLink?.checked, reel, ambiance };
        },
        appliquer: (s) => {
            if (!s) return;
            const nuage = v.ModelType === 'pointCloud' || v.params?.modelType === 'pointCloud';
            const ambOk = v._ambianceUI?.preparer?.(s.ambiance) ?? false;
            if (sunLink && !nuage) sunLink.checked = !!s.lie;
            v._soleilReelUI?.appliquer?.(s.reel);
            if (sunLink && !nuage && s.lie) sunLink.dispatchEvent(new Event('change'));
            if (ambOk) v._ambianceUI.terminer(s.ambiance);
        },
    };
    // La restitution a pu arriver avant ce panneau (gabarit chargé par fetch).
    if (v._soleilEnregistre) v._soleilUI.appliquer(v._soleilEnregistre);
}

// ─────────────────────────────────────────────────────────────────────────
//  La section
// ─────────────────────────────────────────────────────────────────────────

export class SectionCiel {
    /**
     * @param {object} ui      Le TegulaUIManager (porte les états partagés du panneau).
     * @param {HTMLElement} racine Le panneau Réglages, `v.settingsPanel`.
     */
    constructor(ui, racine) {
        this.ui = ui;
        this.v = ui.v;
        this.racine = racine;
    }

    /** Câble la section. Aucune valeur de retour : l'état vit dans le viewer. */
    monter() {
        const v = this.v;
        const ctx = {
            v,
            sm: v.sceneManager,
            // Rechercher la case ici est sans effet de bord : les fonctions
            // ci-dessous la partagent par le contexte.
            sunLink: v.settingsPanel.querySelector('#toggleSunLight'),
        };

        initialiserCiel(ctx);
        monterSoleilReel(ctx);
        monterLiaisonSoleil(ctx);
        monterAmbiance(ctx);
        monterPontSoleilGlobal(ctx);
        monterCouleurNuages(ctx);
        brancherCurseursCiel(ctx);
    }
}
