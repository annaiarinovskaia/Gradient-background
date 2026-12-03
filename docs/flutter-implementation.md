# Brief: animated screen gradients in the GALVANY Flutter app

This brief is for the developer (or Claude Code session) working on the GALVANY Flutter app. It describes what to build. The design decisions are made; ask the designer (Anna) before changing any of them.

## Goal

Every main screen of the app gets a soft mesh-gradient background. The gradient sits **behind** the screen's content: it shows where the screen background is, while cards, text and buttons stay solid on top. The gradient **drifts** slowly while a screen is open, and when the user switches screens it **blends** from the old screen's gradient to the new one. Error, warning and success states add colour at the screen edges.

## Source of truth (this repository)

| File | What it is |
|---|---|
| `exports/screen_gradients.dart` | Generated data for Flutter: 16 points per screen (x/y 0–1, final colour), each screen's blend type, drift and blend settings, state colours. Copy it into the app; **don't edit it by hand**. |
| `exports/screen-gradients.json` | The same data plus topic, level and the reason for each screen. |
| `README.md` | The gradient logic (topics, levels, rules) and the motion table. |
| `src/mesh/mesh.ts` | The reference renderer (WebGL). The vertex shader shows the exact interpolation. |
| `src/main.ts` (`tick`, `drifted`, `blendMs`, `morphTo`, `crossfadeTo`), `src/states.ts` | Reference behaviour for drift, blends and states. |

The designer changes gradients in the tool (`npm run dev`, then *Save project* into `data/galvany-screens.project.json`) and regenerates the exports with `npm run export`.

Screens in the export: **Home, Heating, Verbrauch, Wallet, Projekt, Documents**. Screens without an entry keep the plain base colour (`#ECE8E3` with the white overlay applied, i.e. the first point colour of any screen).

## How the gradient is built

- 4 × 4 control points, row-major (index = row × 4 + column). Each point has a position (x, y in 0–1 of the screen) and a colour.
- Positions **and** colours are interpolated across the screen as a **bicubic Catmull-Rom patch** (see `VERTEX_SHADER` in `src/mesh/mesh.ts`: `seg()`, `cm()`, `mesh()`). End segments clamp the neighbour index (`max(ix-1,0)`, `min(ix+2,3)`).
- Colours are blended in **linear light** and converted back to sRGB.
- Border points are locked: corners stay at the corners, edge points only slide along their edge. The exported data already respects this.
- Grain (dither noise, 1.5 of 8-bit steps) prevents banding. Nice to have, not required for the first version.

### Rendering in Flutter (recommended approach)

Flutter has no custom vertex shaders, so evaluate the patch on the CPU:

1. Tessellate the screen into a grid (start with 48 × 48 quads; raise it if colour steps are visible).
2. For each grid vertex, evaluate the Catmull-Rom patch for position and colour (colour in linear light, converted to sRGB per vertex). With a fine enough grid the per-triangle sRGB interpolation of `drawVertices` is close to the reference.
3. Draw with `Canvas.drawVertices(Vertices(VertexMode.triangles, positions, colors: colors, indices: indices), <blend mode>, paint)`. Check which `BlendMode` makes the vertex colours show unchanged with no shader on the paint.
4. Wrap the background in a `RepaintBoundary`. It repaints every frame while the drift runs; with reduced motion (or drift off) only during a crossfade.

Compare the result side by side with the tool (same screen, same size) before moving on.

## Where it lives in the app

- One persistent background widget **behind the navigator** (for example in `MaterialApp.builder`, or in the shell route that hosts the tab bar), so it doesn't slide with pushed pages. It blends in place while the pages do their usual transitions on top.
- Screens that use the gradient need a **transparent background** where the gradient should show (today the screens are filled with `#ECE8E3`). Cards, sheets and buttons keep their own fills.
- Each screen tells the background which gradient to show (for example a `ScreenGradientScope.of(context).show(ScreenGradients.wallet)` when the route becomes active, or a mapping from route names in a route observer). Use whatever fits the app's router.

## Motion

The motion comes from the colleague's **Background Blend Prototype** (its config: `loopSeconds 30`, `keyframes 4`, `driftAmplitude 10`, `ambientMinSeconds 6`, `smoothSeconds 3`, `fastSeconds 0.7`). Reference: `tick`, `drifted`, `blendMs` and `morphTo` in `src/main.ts`.

### Drift (the gradient moves on its own)

While a screen is open, every point wanders around its place. Positions only; colours don't drift. With `ScreenGradients.driftEdges` (on), **all 16 points drift, border points and corners included**, so colour travels around the whole screen. The static gradient (no drift) keeps the border points on the screen edge.

When a border point drifts inside the screen, the area between it and the screen edge must not show a gap: extend the mesh outward with a **skirt** that carries the edge colour. Reference: `VERTEX_SHADER` in `src/mesh/mesh.ts` (the outer 2 rows of the tessellation map to patch coordinates outside 0–1; they take the colour and position of the nearest patch edge, pushed far off screen). In Flutter: add one extra ring of quads around the tessellated grid whose outer vertices sit well outside the screen and copy the colour of the edge vertex they belong to. Without `driftEdges`, border points stay on their edge.

```
u = elapsed seconds / driftLoop seconds              // drift clock, in loops
h(a, b) = fract(sin(a * 127.1 + b * 311.7) * 43758.5453)   // fixed phase per point
dx_i = A * (0.65 * sin(2π (u + h(i,1))) + 0.35 * sin(2π (2u + h(i,2))))
dy_i = A * (0.65 * sin(2π (u + h(i,3))) + 0.35 * sin(2π (3u + h(i,4))))
A = ScreenGradients.driftAmplitude (percent of the screen: 10 → 0.10 in 0–1 units)
```

The drift is added on top of whatever is shown, also during a blend. Use one `Ticker` for drift and blends; stop it when the app is paused or the gradient isn't visible.

### Blends (screen to screen)

Every screen has a blend type: `ScreenGradients.<screen>Blend`.

| Blend | Duration | Curve |
|---|---|---|
| `ambient` | at least `ambientMin` (6 s), then until the next drift beat. With 4 beats per 30 s loop it ends on a multiple of 7.5 s of the drift clock, so it takes 6–13.5 s | smootherstep `t³(t(6t − 15) + 10)` |
| `smooth` | `smoothBlend` (3 s) | smootherstep |
| `fast` | `fastBlend` (0.7 s) | `Curves.easeInOutCubic` |

Ambient end, in drift loops: `end = ceil((u + ambientMin / driftLoop) × driftKeyframes) / driftKeyframes`.

- Positions interpolate linearly; colours interpolate in **OKLab** (see `src/color.ts`), so mixes don't go grey. The prototype blends in linear RGB; OKLab is our one deliberate change.
- **Interruptible:** a new target mid-blend starts from the frame currently on screen. Never jump or restart from the old screen.
- The blend runs in parallel with the page transition on top and never delays it.

## States: error, warning, success

A state is a layer on the current screen's gradient. It mixes a colour into the points, weighted by position:

| State | Colour | Strength | Where (weight per point) |
|---|---|---|---|
| Error | `ScreenGradients.errorColor` | 0.60 | corners 1, other edge points 0.8, the 4 middle points 0.1 |
| Warning | `ScreenGradients.warningColor` | 0.48 | same as error |
| Success | `ScreenGradients.successColor` | 0.45 | bottom row 1, the left/right points of the third row 0.6, others 0 |

Mix per point in OKLab: `colour = lerp(colour, stateColour, weight × strength)`. Reference: `applyState` in `src/states.ts`.

- A state **appears with the fast blend** (0.7 s, like the prototype's Alert screen) and **goes back to normal with the smooth blend** (3 s).
- The state resets to normal when the screen changes.
- **The gradient is never the only signal.** Every error, warning or success must still be shown in the UI (message, icon, text). The gradient only supports it.
- Success stays quiet (no extra motion, no celebration): this is an app about money and contracts.

## Reduced motion

When `MediaQuery.disableAnimationsOf(context)` is true: **no drift**, nothing moves. Screen changes and states **crossfade** to the new gradient in 200 ms (draw the new gradient on a second layer and fade its opacity), then swap.

## Design system

- Follow the app's design system rules. If the app already has motion tokens (durations, curves), compare them with the values above. If they differ, ask the designer which wins; don't silently replace either.
- The gradient colours are computed (palette + white overlay) and are generated data, not design tokens. Keep them in the generated file.

## Done when

- All six screens show their gradient behind their content, matching the tool side by side.
- The gradient drifts like the tool's Preview; switching screens uses each screen's blend type; quick repeated taps never jump.
- Error, warning and success can be triggered from code and look like the tool's states; they reset on screen change.
- Reduced motion: no drift, crossfades instead of blends.
- Scrolling and page transitions stay smooth. The drift repaints every frame, so keep the background in its own `RepaintBoundary`, keep the CPU tessellation cheap, and stop the ticker when the app is paused.
- No gradient appears behind text, numbers or charts in a way the tool doesn't show.

## Out of scope for now

- Grain, if it costs noticeable performance.
