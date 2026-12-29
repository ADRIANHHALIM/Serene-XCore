# Cleanup baseline

Source fd038c0a02094c241f733dba7d556ecb79ec9a29 on origin/main. The isolated worktree adds three instruction files before measurement. The separate Copilot change b5ed83c remains unmerged.

| Inventory | Count |
|---|---:|
| Original tracked paths | 433 |
| Frontend src files | 277 |
| Rust files across domain, imaging, report and server | 58 |
| Router .route declarations in server lib.rs | 108 |
| Frontend direct runtime / development packages | 10 / 10 |
| Agent direct runtime packages | 2 |
| Cargo lock package entries including workspace | 413 |

Physical lines excluding trailing whitespace-only lines by extension were 32,033 rs, 56,338 jsx, 22,920 mjs, 7,393 js, 4,950 css, 1,077 sql, 125 html and 26 sh.

A clean frontend install with lifecycle scripts disabled and npm run build produced 20,477,375 bytes under dist in 108.52 seconds during concurrent compilation. Eight admin formatter and agent usage tests passed. Additional suites cover uploads, collaboration, Rust modules and browser monitoring. Browser and service checks are tracked separately in local evidence.

The local SHA-256 manifest covers every tracked path before cleanup. Freeze clinical source, shared components and hooks, dentist and student routes, assets, domain, imaging, reports, server clinical and auth paths, contracts, migrations, dependencies and deployment settings. Review isolated admin paths individually. Keep runtime data outside the worktree.
