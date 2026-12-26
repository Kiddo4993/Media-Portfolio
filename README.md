# dd.filmz

Portfolio for Dylan Duan. Plain HTML, CSS and JavaScript: no build step.

**See it locally:** double-click `index.html`.

**Change words or order:** edit `films.js`.

**Add a film** (needs ffmpeg):

1. `python3 tools/build_media.py my-film ~/Movies/my-film.mp4`
2. Add a `{ id: "my-film", ... }` line to `films.js`. `shots` is a list of six
   moments, in seconds, that become its part of the ring.
3. `node tools/build_shots.mjs my-film`

**Change the categories:** each film has a `kind`, and `see` says what each of its
six shots shows. The names on the "All films" button are at the bottom of `films.js`.

**Change the two colours:** `--paper` and `--ink` at the top of `style.css`, then run
`node tools/build_shots.mjs --stills` to reprint the shots in them. `favicon.svg`, `icons/` and `site.webmanifest` hold the same
two colours by hand.

**Phones first:** `style.css` starts with the upright phone, then adds sideways phones,
then wide screens. The ring, spiral and wall size themselves to the space between the
buttons and the title (`sizeReel` in `script.js`).

**Swap a shot in the ring:** change its time in `shots`, then run step 3.

**Change the big film further down the page:** move `feature: true` in `films.js`.

**Tune the motion:** the `FEEL` block at the top of `script.js`.

Fonts are Gasoek One and Familjen Grotesk, both under the SIL Open Font License (see `fonts/`).
