# Windows and toolbars

**[See the live examples](https://demo.tegula.io/widgets.html)** · *[Lire ce guide en français](WIDGETS.fr.md)*

The viewer's interface rests on two small JavaScript libraries. They work in any
web page: no dependency, no build tool required.

| | what it is for | files |
|---|---|---|
| **Inca window** | windows: a record to move around, a question, tabs, a menu, panels that share the screen | `inca.window.js`, `inca.window.css` |
| **Inca tools** | toolbars placed on a map, a drawing or a 3D view, where only one tool is in use at a time | `inca.tools.js`, `inca.tools.css` |

## Install

Copy the files you need from [`site/js/widgets/`](site/js/widgets) and
[`site/css/`](site/css), then load them:

```html
<link rel="stylesheet" href="inca.window.css">
<link rel="stylesheet" href="inca.tools.css">
<script type="module" src="my-page.js"></script>
```

`inca.window.css` refers to two neighbouring files, `../fonts/jost-*.woff2` (the
font) and `images/resize.png` (the handle): copy them too, or remove those lines.

The page must come from a web server, even a local one (`npx vite`): a browser
does not load JavaScript modules from a file opened by a double click.

## Inca window

```js
import { IncaPopup } from './inca.window.js';

const record = new IncaPopup(document.body, {
    id: 'record',
    title: 'Romanesque chapel',
    width: '360px',
    draggable: true,
    autoOpen: false,
});
record.setContent('<p>Surveyed in 2026.</p>');

document.querySelector('#open').addEventListener('click', () => record.openPopup());
```

| option | effect |
|---|---|
| `id` | identifier, unique in the page |
| `title` | the title; without it, no header |
| `width`, `height` | size, in CSS (`'360px'`, `'50%'`) |
| `left`, `top`, `right`, `bottom` | position; centred by default |
| `autoOpen` | `true` by default: opens as soon as it is created |
| `draggable`, `resizable` | can be moved, can be resized |
| `modal` | darkens the page and keeps the keyboard inside the window |
| `closeOnEscape`, `closeOnOverlayClick` | closes on Escape (yes by default), on a click outside (no by default) |
| `displayFooter`, `buttons` | a footer, and its buttons: `[{ text, onClick }]` |
| `tabs` | tabs: `[{ label, content }]` |
| `template` | the address of an HTML file to load as content |
| `anchorTo`, `anchorPosition` | attaches to an element, like a menu |
| `layout` | takes its place in a layout of panels |
| `animation` | `'fade'`, `'zoom'` or `'slide-down'` |
| `onOpen`, `onClose`, `onContentLoad` | functions called on opening, on closing, when `template` is loaded |

| method | effect |
|---|---|
| `openPopup()`, `closePopup()`, `isOpen()` | open, close, know |
| `setTitle(text)`, `setContent(html or element)`, `getContent()` | title and content |
| `switchTab(number)` | show a tab, counting from 0 |
| `destroy()` | remove the window for good |
| `IncaPopup.getById(id)` | find a window |

**Panels.** With `layout`, each edge is a number of pixels, a percentage, or the
edge of another window: `{ ref: 'list', edge: 'right' }`. When the first one is
resized, the second follows. After the element that holds them changes size, call
`LayoutManager.forContainer(element).relayout()`.

⚠️ Never pass text written by a visitor to `setContent` as HTML: build an element
and write into it with `textContent`.

Full reference (in French): the header of
[`inca.window.js`](site/js/widgets/inca.window.js).

## Inca tools

```js
import { IncaToolbar, IncaTool } from './inca.tools.js';

const bar = new IncaToolbar({ container: document.querySelector('#map') });

// A tool: it comes into use and stops the others.
new IncaTool({
    container: bar.getToolbar(),
    type: 'tool',
    name: 'measure',
    tooltip: 'Measure',
    svg: '<svg viewBox="0 0 24 24">…</svg>',
});

// A button: it acts, without putting anything into use.
new IncaTool({
    container: bar.getToolbar(),
    type: 'button',
    name: 'photo',
    tooltip: 'Take a photo',
    svg: '<svg viewBox="0 0 24 24">…</svg>',
    action: () => takePhoto(),
});

bar.getToolManager().on('toolChange', (name) => console.log('Tool:', name));
```

⚠️ Without `type: 'tool'`, a button never comes into use.

The element that receives the bar must be positioned (`position: relative`).

| button option | effect |
|---|---|
| `type` | `'tool'` or `'button'` |
| `name` | the name your program receives |
| `tooltip`, `svg` | tooltip and icon |
| `action` | function called on every click |
| `group`, `groupLabel` | puts the button in a group |
| `bascule` | `false`: clicking the tool again does not stop it (useful when it has its own window) |

| method | effect |
|---|---|
| `bar.setActiveTool(name)`, `bar.clearActiveTool()` | put a tool into use, stop everything |
| `bar.getToolManager().getActiveTool()` | the tool in use, or `'none'` |
| `bar.disable()`, `bar.enable()` | grey out the bar, bring it back |
| `tool.setDisabled(true, reason)` | grey out a button; the reason becomes its tooltip |
| `bar.dispose()` | remove the bar |

`layout: 'horizontal'` lays the bar flat; `top`, `right`, `bottom` and `left`
place it. Full reference (in French): the header of
[`inca.tools.js`](site/js/widgets/inca.tools.js).

## Colours

Windows take their colours from options: `themeHeaders`,
`themeHeadersFontColor`, `themeContentBackground`, `themeContentFontColor`,
`themeFontFamily`, `borderRadius`. Gather them in one shared object to avoid
repeating them: see [`apparence.js`](site/js/libre/exemples/apparence.js).

Toolbars read variables from the style sheet:

```css
:root {
    --tool-bg: #242a32;
    --tool-border: #353d48;
    --tool-active-bg: rgba(240, 137, 76, .16);
    --tool-active-text: #f0894c;
    --comp-soft: #2e353f;      /* on hover */
    --panel-text: #e9ebe6;     /* icons */
    --panel-border: transparent;
}
```

## The examples

With `npm run dev`, open `/widgets.html`. Each example is a short file in
[`site/js/libre/exemples/`](site/js/libre/exemples), whose code the page shows.

## Licence

Mozilla Public License 2.0, like the rest of the repository.
