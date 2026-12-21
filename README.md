# Free 3D Tiles Viewer

**[Try the live demo](https://demo.tegula.io)** · *[Lire ce guide en français](README.fr.md)*

A web viewer for massive 3D models: **3D Tiles** (1.0 and 1.1), **PBR GLB** files
and **COPC** point clouds, on WebGPU with a WebGL fallback. It continuously decides which tiles to
load and draw, according to the view, the machine and the measured frame rate.

It is the open core of [Tegula](https://tegula.io), a hosting service for 3D
surveys.

## Install

You need [Node.js](https://nodejs.org) 20 or later, and a recent browser.

```sh
git clone https://github.com/Vitruve3D/free-3d-tiles-viewer.git
cd free-3d-tiles-viewer
npm install
npm run dev
```

The demonstration page opens in your browser. The left column lists models read
directly from their publishers; the view fills the rest of the page.

## Open your own model

**With the mouse**: choose *Open an address…*, paste the address of a
`tileset.json`, `.glb` or `.copc.laz` file, and say how the model is positioned.

**With a link**, which you can share:

```
libre.html?tileset=<address>&georef=none
```

| parameter | values | meaning |
|---|---|---|
| `tileset` | an address | a `tileset.json`, a `.glb` file on its own or a `.copc.laz` point cloud |
| `georef` | `none`, `local`, `global` | an object; a site in local coordinates; a model placed on the globe |
| `type` | `mesh`, `pointCloud`, `bim` | optional |
| `pbr` | `1`, `0` | optional: the model carries physical materials |
| `renderer` | `webgl` | optional: use WebGL instead of WebGPU |
| `lang` | `en`, `fr` | optional |

**With a file on your computer**: put it in `site/public/models/` and give its
address, for example `tileset=/models/church/tileset.json`. A browser page
cannot read a path such as `C:\models\…`.

### Moving around

| gesture | mouse | touch |
|---|---|---|
| turn | drag | one finger |
| move | right-button drag | two fingers |
| zoom | wheel | pinch |

An object (`georef=none`) turns freely; a site keeps its horizon level.

## Put the viewer in your own page

[`site/minimal.html`](site/minimal.html) is a complete example, about thirty
lines long. With `npm run dev`, open `/minimal.html`. Its core is:

```html
<div id="viewer" style="position: relative; width: 100%; height: 600px"></div>
<style>.tg-info-panel { display: none; }</style>

<script type="module">
  import { TegulaViewer } from './js/tegula/TegulaViewer.js';
  import { creerRendererWebGPU } from './js/tegula/core/RendererWebGPU.js';

  // `null` lets the viewer use WebGL when WebGPU is unavailable.
  const renderer = await creerRendererWebGPU('webgpu').catch(() => null);

  const viewer = new TegulaViewer(document.getElementById('viewer'));
  const engine = viewer.charger(
    { source: 'https://example.org/church/tileset.json', georef: 'local' },
    { renderer, userFeatures: [] },
  );

  engine.on('modelReady', () => console.log('Model on screen'));
  engine.on('modelLoadFailed', () => console.error('The model cannot be opened'));
</script>
```

The code is written in French; these are the names you need:

| name | role |
|---|---|
| `new TegulaViewer(element)` | one viewer for one element, which must have a size |
| `viewer.charger(model, options)` | opens a model and returns the engine; call it again to replace the model |
| `viewer.moteur` | the running engine, or `null` |
| `viewer.dispose()` | closes everything and frees the graphics memory |

### Describing the model

| key | required | content |
|---|---|---|
| `source` | yes | address of the `tileset.json`, `.glb` or `.copc.laz` |
| `georef` | yes | `'none'`, `'local'` or `'global'` |
| `type` | | `'mesh'`, `'pointCloud'` or `'bim'` |
| `pbr` | | `true` or `false`; a `.glb` on its own is recognised automatically |
| `fond` | | background colour, for example `0x1f3640` |
| `camera` | | opening view |
| `eclairage` | | lights and exposure |
| `boussole` | | `true` shows the compass, on a georeferenced model |

`camera` and `eclairage` are illustrated in
[`site/js/libre/jeuxDeDonnees.js`](site/js/libre/jeuxDeDonnees.js).

### Options

| key | content |
|---|---|
| `renderer` | the prepared WebGPU renderer; pass the same one for every model |
| `userFeatures` | `[]` shows no panel; `['panel_settings']` shows the settings panel, which needs the styles of `site/css/libre.css` |

## Reuse the windows and toolbars

The windows and buttons of the demonstration come from two small libraries, which
work without the viewer in any page: **[the guide](WIDGETS.md)** and
**[examples to try](https://demo.tegula.io/widgets.html)**.

## Publish your page

```sh
npm run build
```

`dist/` then contains static files that any web server can deliver: no
database, no server program. Put its content **at the root** of a domain or
subdomain: the decoders and the lighting environments are read at `/libs/` and
`/hdri/`.

The server that delivers the **models** must:

- allow requests from your page's domain (CORS), if it is a different one;
- support partial requests (`Range`): preferably for `.glb` files, necessarily
  for `.copc.laz` files;
- use HTTPS: browsers only enable WebGPU on a secure page (or on `localhost`).

## Prepare a model that displays well

The viewer shows what it is given. For a fast and sharp result:

- 3D Tiles 1.1 with `.glb` contents, compressed with `EXT_meshopt_compression`
  and `KHR_mesh_quantization` (Draco is also read);
- textures in **KTX2** (`KHR_texture_basisu`) rather than JPEG or PNG, which
  take several times more graphics memory;
- a `geometricError` close to **the size of the tile divided by 16**, halved at
  each level. Some exports declare much smaller errors, and the model then only
  sharpens at very close range.

A `.glb` on its own has no levels of detail: it is downloaded and drawn whole.

A **COPC** point cloud (`.copc.laz`) is read directly, piece by piece, from its
publisher: only the points the view needs are downloaded. With `georef=global`
it is placed on the globe from the projection written in the file. It is shown in
its own colours if it has any, otherwise by point class (ground, vegetation,
building, water…). Tiles of the French LiDAR HD survey (IGN) open this way from
their address, one at a time.

## If something goes wrong

| what you see | likely cause |
|---|---|
| "The model cannot be opened" | wrong address, or a server that refuses other origins (CORS): the browser console says which |
| an empty view | the element has no height, or `georef` does not match the model |
| the model stays coarse | its `geometricError` values are too small (see above) |
| a frozen or black view | try `renderer=webgl`, and update the graphics driver |

## Licence and name

The code is distributed under the **Mozilla Public License 2.0** (`LICENSE`): you
may use it in a commercial product; if you distribute that product, you must make
the source of these files available, with your changes. Third-party components are listed in `NOTICE`. The models in the
demonstration belong to their publishers, each under its own terms.

The licence grants no right to the name and logo **Tegula**, a trademark of
Vitruve 3D: a derived project may not present itself under that name. Classes
such as `TegulaViewer` keep it as a sign of where the code comes from.
