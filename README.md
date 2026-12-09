# placeholder_texture

A first-person multiplayer sewer horror game. Fix fuse boxes, evade the creature, and find the exit.

## Run it

With Node.js 22 or later:

```sh
npm ci
npm test
npm run build
```

Open `dist/index.html` in a browser. Rebuild after editing. The output includes the local art, sounds, styles, and downloadable LAN server; Three.js and Firebase still load from their original CDNs. GitHub Pages publishes `dist/`.

## Where to make a change

| If you want to change… | Start here |
| --- | --- |
| A menu label or how it looks | `src/index.html` and `src/styles.css` |
| What a menu button does or how a lobby starts | `src/menu.js` (the browser entry point) |
| How the tunnels, rooms, and vents connect | `src/game/layout.js` |
| How bricks look | `src/game/brick-texture.js` |
| The game loop, player movement, or creature behavior | `src/game/boot.js` |
| Character stats or models | `src/characters/catalog.js`, `cat.js`, and `fly.js` |
| Voice synthesis or sound effects | `src/audio/` and `assets/audio/` |
| LAN communication | `src/network/lan.js` (client) and `server/lan_server.py` (host) |

**An example of a module boundary:** `bootGame()` creates a random-number stream from the lobby seed and passes it to `generateLayout()`. The generator returns the map, spawn, lamps, vents, and rooms as data. It doesn’t need a canvas, Three.js, or a lobby connection. That’s why `test/layout.test.js` can check the same maps players see using Node alone.

`boot.js` still owns the live round and its shared state. To extract another system, start with what it needs as input and what it returns. The brick texture helper is a small example: it accepts appearance settings and returns a Three.js texture, without reaching into the game loop.

**Why keep a single-file build?** The original Python host serves `index.html` on its own. `scripts/build.js` bundles the editable modules and assets back into that format, so players don’t need Node or a copy of the source tree.
