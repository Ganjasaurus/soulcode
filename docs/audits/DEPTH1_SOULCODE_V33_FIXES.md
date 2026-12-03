# SoulCode v3.3 audit fixes

Base commit `2d46695`. Source locations refer to the fixed worktree. Regression line numbers refer to `tests/v33-audit.test.mjs`.

| # | Verified behavior | Source | Regression lines |
|---|---|---|---|
| 1 | A full library leaves the RF token available for retry. Freeing one slot inserts one asset. Subsequent deliveries acknowledge that insertion. | `src/ui/import.js:340`, `src/rf-bridge.js:537` | 63, 90 |
| 2 | A speed-20 dash at scale 0.2 sweeps props, terrain and pickups over 50 ms. Pickup checks end at the first obstruction on flat maps and planets. | `src/simulation.js:762`, `src/simulation.js:1930`, `src/terrain.js:418` | 117, 136, 151, 165 |
| 3 | An imported avatar becomes the first visible controller. It owns player input and the play camera after save/load. The previous explorer stays in the scene. | `src/ui/import.js:353`, `src/simulation.js:149`, `src/simulation.js:1542`, `src/runtime.js:1565` | 222 |
| 4 | A GLB containing only a Hips node reports a load error and keeps its visible placeholder. OBJ and glTF use the same drawable-mesh check. | `src/models3d.js:1536`, `src/models3d.js:1590` | 257 |
| 5 | Each flat conveyor instance carries the painted tile rotation. All four arrows match the simulated push direction. | `src/renderer.js:5464` | 274 |
| 6 | Player and AI boosts decay while parked on a platform 3.3 units above a pad. Contact with the pad refreshes the boost to 0.9. | `src/simulation.js:803`, `src/simulation.js:1754`, `src/simulation.js:2416` | 306 (both drivers) |
| 7 | Changing the middle of a same-ID, same-length OBJ refreshes both first-person hands through the full model cache key. | `src/renderer.js:3337`, `src/models3d.js:1497` | 332 |
| 8 | Model and renderer cleanup discover physical material maps, dispose owned textures once and retain cached textures until their owner releases them. | `src/models3d.js:1421`, `src/models3d.js:1432`, `src/renderer.js:4689` | 367, 385 |
| 9 | Canceling a touch drops that button's pending press. Blur clears all pending taps. A normally released quick tap still fires once. | `src/runtime.js:977`, `src/runtime.js:1041`, `src/runtime.js:2145` | 396 |
| 10 | The Tiny Planetfolk explorer's gait follows its 4.8-unit/s tangent velocity. Radial velocity contributes zero stride. | `src/simulation.js:1598`, `src/renderer.js:6364`, `src/renderer.js:6372` | 437 |

## Verification

- GARNET job 37144 ran the focused file against the archived `2d46695` source. Node reported `tests 16`, `pass 0`, `fail 16`, `skipped 0`.
- OBSIDIAN ran only `node --test tests/v33-audit.test.mjs`. Node reported `tests 16`, `pass 16`, `fail 0`, `skipped 0`.
- DIAMOND job 37143 ran `npm run build` followed by `npm test` in the synced worktree. The build produced Web Studio and the worker (1,243,055 bytes), single-thread (1,204,898 bytes) and debug (1,243,253 bytes) RedNote ZIPs. Node reported `tests 328`, `pass 328`, `fail 0`, `cancelled 0`, `skipped 0`. The job exited 0.

The hub omits `dist/` from workspace transfers. The job restored the tracked HTML, CSS, favicon, fonts and license from the base commit before building. It used the original `rednote-kit` from DIAMOND's `C:\Cluster\repos\soulcode` checkout for the worker and single-thread package audits.
