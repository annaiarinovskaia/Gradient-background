# Gradient background

A browser tool for designing the animated mesh-gradient backgrounds of the GALVANY app: one gradient per screen, a slow drift while a screen is open, a blend when the user switches screens, and a reaction to error, warning and success states. Everything runs in the browser (WebGL2); there is no backend.

## Run

```bash
npm install
npm run dev      # http://localhost:5179 (fixed, so saved screens stay visible)
npm run build    # type-check + production build into dist/
```

Needs Node 20+ and a browser with WebGL2.

## Hand-off to the app

- **Brief for the Flutter app:** [docs/flutter-implementation.md](docs/flutter-implementation.md)
- **Generated data:** `exports/screen_gradients.dart` and `exports/screen-gradients.json`
- **To update them:** in the tool, *Save project* over `data/galvany-screens.project.json`, then run `npm run export`.

## Use

- **Screens (left):** export your Figma frames as PNG and drop them on the list. Each file becomes a screen, named after the file. Click the name of the selected screen (or double-click any name) to rename it.
- **Gradient (phone):** 16 control points. Drag a point to move it; click a point to pick its colour. Arrow keys move the selected point (Shift = bigger steps).
- **Palette:** shared by all screens. The label under each colour says what it stands for (Base, Brand red, Energy yellow, Amber, People pink).
- **White overlay:** softens every colour, exactly like a white layer at that opacity in Figma.
- **Screen image:** *Cut out screen background* removes the screen's own background colour (detected automatically), so cards and text stay solid and the gradient shows only behind them.
- **Two modes (P switches):** *Design* sets up colours and how each gradient looks; the gradient holds still. *Motion* plays the drift and the blends: pick each screen's blend, *Replay blend*, tune drift and blend sliders, try the states. *Simulate reduced motion* shows the crossfade used when the system setting is on.
- **States (Motion mode):** Normal, Error, Warning, Success above the phone, on whichever screen is showing.
- **Export:** *Hand-off JSON* and *Flutter (Dart)* contain the final colours, positions, reasons, transition and state settings. *Save project* / *Load project* share a project file. The project also saves itself in the browser (screen images in IndexedDB; they are not part of the project file).

## The gradient logic

**Colour = what the screen is about. Amount of colour = how important the screen is. Position = follows the content.**

| Topic | Colours | Example screens |
|---|---|---|
| Brand / overview | the full mix, red leading | Home |
| Heat | red + amber | Heating |
| Energy & value | yellow + amber | Verbrauch, Wallet |
| People & care | pink, amber only to point at the next step | Projekt, Documents |

| Level | Accent points | Rules |
|---|---|---|
| Strong | up to 5 | red allowed; overview or rare good-news moments |
| Light | up to 3 | topic colours only, no red |
| Calm | up to 2 | edges only, no red; contracts, payments, errors, paperwork |

- Colour goes into empty areas, never behind text, numbers or charts.
- Red is also the colour of buttons, badges and alerts, so it appears in the background only on Strong screens.
- The tool shows the reason for each screen, warns when a screen breaks a rule, and *Suggest from content* builds a layout from the screen image.

## Motion

Taken from the colleague's Background Blend Prototype; every value is a slider in the Motion panel.

| | Value |
|---|---|
| Drift | each point wanders on two sine waves, 10 % of the screen, one loop per 30 s. Border points and corners drift too (*Move the edges too*), so colour travels around the whole screen; the edge colour fills the screen edge, so there are no gaps. Plays in Motion mode; in Design the gradient holds still |
| Blend: ambient | at least 6 s, ends on the next drift beat (4 per loop), so 6–13.5 s; smootherstep |
| Blend: smooth | 3 s, smootherstep |
| Blend: fast | 0.7 s, ease-in-out cubic |
| State appears / back to normal | fast blend / smooth blend |
| Reduced motion | no drift, 200 ms crossfade |

- Each screen picks its blend type; the default is ambient, like the prototype.
- Points move linearly; colours blend in OKLab, so mixes don't go grey.
- A new tap mid-blend continues from the frame on screen instead of restarting.
- States gather colour at the screen edges (error red, warning amber, success yellow from the bottom only) and reset when the screen changes.
- The gradient is never the only signal: the screen must still say what happened.

## Code

- `src/mesh/mesh.ts`: the WebGL mesh renderer from [mesh-gradient-tool](https://github.com/ChristianZschunke/mesh-gradient-tool) by Christian Zschunke, plus a skirt around the mesh so drifting border points leave no gap at the screen edge.
- `src/main.ts`: the app UI, drift, blends and states wiring.
- `src/project.ts`: project data, validation, storage and the JSON/Dart exports.
- `src/rules.ts`: topics, levels, rule checks and the content-aware suggestion.
- `src/states.ts`: error, warning and success states.
- `src/cutout.ts`: background detection and cut-out for screen images.
- `src/color.ts`, `src/easing.ts`: colour maths and curves.
