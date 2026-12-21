/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * vite.config.js , construction des trois pages de Free 3D Tiles Viewer : la
 * démonstration (libre.html), l'exemple minimal (minimal.html) et les exemples
 * de fenêtres et de barres d'outils (widgets.html).
 *
 * Sortie dans `dist/`. Les décodeurs Draco et Basis (lus à l'adresse /libs/)
 * sont copiés depuis le paquet three ; les environnements lumineux et le
 * fichier de préchauffage des décodeurs viennent de `site/public/`.
 */
import { defineConfig } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ici = path.dirname(fileURLToPath(import.meta.url));
// ⚠️ En barres obliques : sous Windows, la copie statique ne trouve rien avec
//    des barres inverses, sans lever d'erreur.
const nodeModules = path.resolve(ici, 'node_modules').replace(/\\/g, '/');

export default defineConfig({
  root: 'site',
  // `npm run dev` ouvre la démonstration : il n'y a pas d'index.html.
  server: { open: '/libre.html' },
  preview: { open: '/libre.html' },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // Attente de premier niveau dans le code du cœur.
    target: 'es2022',
    rollupOptions: {
      input: {
        libre: path.resolve(ici, 'site/libre.html'),
        minimal: path.resolve(ici, 'site/minimal.html'),
        widgets: path.resolve(ici, 'site/widgets.html'),
      },
    },
  },
  plugins: [
    viteStaticCopy({
      targets: [
        { src: `${nodeModules}/three/examples/jsm/libs/draco`, dest: 'libs' },
        { src: `${nodeModules}/three/examples/jsm/libs/basis`, dest: 'libs' },
      ],
    }),
  ],
});
