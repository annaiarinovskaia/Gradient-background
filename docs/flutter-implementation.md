# Brief: animated screen gradients in the GALVANY Flutter app

This brief is for the developer (or Claude Code session) working on the GALVANY Flutter app. It describes what to build. The design decisions are made; ask the designer (Anna) before changing any of them.

## Goal

Every main screen of the app gets a soft mesh-gradient background. The gradient sits **behind** the screen's content: it shows where the screen background is, while cards, text and buttons stay solid on top. When the user switches screens, the gradient **morphs** from the old screen's gradient to the new one. Error, warning and success states add colour at the screen edges.

## Source of truth (this repository)

| File | What it is |
|---|---|
| `exports/screen_gradients.dart` | Generated data for Flutter: 16 points per screen (x/y 0–1, final colour), transition and state durations, curves and colours. Copy it into the app; **don't edit it by hand**. |
| `exports/screen-gradients.json` | The same data plus topic, level and the reason for each screen. |
| `README.md` | The gradient logic (topics, levels, rules) and the motion table. |
| `src/mesh/mesh.ts` | The reference renderer (WebGL). The vertex shader shows the exact interpolation. |
| `src/main.ts` (`morphTo`, `crossfadeTo`), `src/states.ts` | Reference behaviour for the morph and the states. |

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
4. Wrap the background in a `RepaintBoundary`. Recompute and repaint only while a transition or state change is running; otherwise it's a static picture.

Compare the result side by side with the tool (same screen, same size) before moving on.

## Where it lives in the app

- One persistent background widget **behind the navigator** (for example in `MaterialApp.builder`, or in the shell route that hosts the tab bar), so it doesn't slide with pushed pages. It morphs in place while the pages do their usual transitions on top.
- Screens that use the gradient need a **transparent background** where the gradient should show (today the screens are filled with `#ECE8E3`). Cards, sheets and buttons keep their own fills.
- Each screen tells the background which gradient to show (for example a `ScreenGradientScope.of(context).show(ScreenGradients.wallet)` when the route becomes active, or a mapping from route names in a route observer). Use whatever fits the app's router.

## Screen-to-screen morph

| | Value |
|---|---|
| Duration | `ScreenGradients.transitionDuration` (400 ms) |
| Curve | `ScreenGradients.transitionCurve` (`Cubic(0.77, 0, 0.175, 1)`, a strong ease-in-out) |
| Positions | interpolate linearly |
| Colours | interpolate in **OKLab** (see `src/color.ts`), so mixes don't go grey |

- **Interruptible:** if the user switches again mid-morph, start the new morph from the frame currently on screen (keep the last drawn points as the new start). Never jump or restart from the old screen.
- One `AnimationController` for the background; on a new target, snapshot the current interpolated points as `from`, set `to`, and run from 0.

## States: error, warning, success

A state is a layer on the current screen's gradient. It mixes a colour into the points, weighted by position:

| State | Colour | Strength | Where (weight per point) |
|---|---|---|---|
| Error | `ScreenGradients.errorColor` | 0.60 | corners 1, other edge points 0.8, the 4 middle points 0.1 |
| Warning | `ScreenGradients.warningColor` | 0.48 | same as error |
| Success | `ScreenGradients.successColor` | 0.45 | bottom row 1, the left/right points of the third row 0.6, others 0 |

Mix per point in OKLab: `colour = lerp(colour, stateColour, weight × strength)`. Reference: `applyState` in `src/states.ts`.

| | Duration | Curve |
|---|---|---|
| State appears | `ScreenGradients.stateEnter` (400 ms) | `Cubic(0.23, 1, 0.32, 1)` (strong ease-out) |
| Back to normal | `ScreenGradients.stateExit` (700 ms) | `Cubic(0.77, 0, 0.175, 1)` |

- The state resets to normal when the screen changes.
- **The gradient is never the only signal.** Every error, warning or success must still be shown in the UI (message, icon, text). The gradient only supports it.
- Success stays quiet (no extra motion, no celebration): this is an app about money and contracts.

## Reduced motion

When `MediaQuery.disableAnimationsOf(context)` is true: nothing moves. Screen changes and states **crossfade** to the new gradient in 200 ms (draw the new gradient on a second layer and fade its opacity), then swap.

## Design system

- Follow the app's design system rules. If the app already has motion tokens (durations, curves), compare them with the values above. If they differ, ask the designer which wins; don't silently replace either.
- The gradient colours are computed (palette + white overlay) and are generated data, not design tokens. Keep them in the generated file.

## Done when

- All six screens show their gradient behind their content, matching the tool side by side.
- Switching between screens morphs in 400 ms with the curve above; quick repeated taps never jump.
- Error, warning and success can be triggered from code and look like the tool's states; they reset on screen change.
- Reduced motion crossfades instead of morphing.
- Scrolling and page transitions stay smooth (no repaint of the gradient while it isn't changing).
- No gradient appears behind text, numbers or charts in a way the tool doesn't show.

## Out of scope for now

- The slow "ambient drift" from the colleague's prototype (the gradient moving on its own). Ask the designer before adding it.
- Grain, if it costs noticeable performance.
