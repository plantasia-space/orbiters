import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import restart from 'vite-plugin-restart'
import { VitePWA } from 'vite-plugin-pwa'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { execSync } from 'child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Resolve the main worktree root via git so .certs resolve from the primary
// checkout at any worktree depth (.certs is gitignored → absent in a worktree).
function mainWorktreeDir() {
  try {
    const raw = execSync('git rev-parse --git-common-dir', { cwd: __dirname, encoding: 'utf8' }).trim()
    const abs = path.isAbsolute(raw) ? raw : path.resolve(__dirname, raw)
    return path.dirname(abs)
  } catch {
    return __dirname
  }
}
// Walk upward until we find a dir containing the sub-path (handles any nesting).
function findAncestor(...parts: string[]): string | null {
  let dir = __dirname
  while (true) {
    const candidate = path.join(dir, ...parts)
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

const certsDir = path.join(mainWorktreeDir(), '.certs')
// A shared `env/` directory in an ancestor folder when the repo sits in a multi-repo checkout; standard
// repo-root env files (.env, .env.development, …) otherwise (public clones).
const ENV_DIR = findAncestor('env', 'orbiters') || __dirname;

// HTTPS at local.plantasia.space is the fully-supported dev origin (WebRTC,
// auth callbacks, and embed flows expect it — see README). Without the local
// certs the server still boots on plain-HTTP localhost so the app is
// explorable out of the box; auth/WebRTC-dependent flows won't work.
const certKey = path.join(certsDir, 'local.plantasia.space-key.pem')
const certPem = path.join(certsDir, 'local.plantasia.space.pem')
const hasCerts = fs.existsSync(certKey) && fs.existsSync(certPem)

// Vite's "open in editor" (`/__open-in-editor`, the modules harness's file buttons): VS Code unless the
// shell names another. Without it, a server started without an EDITOR (pm2) opens a hidden `vi`.
process.env.LAUNCH_EDITOR ??= 'code'

export default defineConfig(({ command, mode }) => {
    const isDev = command === 'serve';
    if (isDev && !hasCerts) {
        console.warn(
            '[orbiters] no local TLS certs found in .certs/ — serving plain HTTP on localhost:5173.\n' +
            '[orbiters] For the full HTTPS dev origin (required for auth/WebRTC), see README "Local HTTPS".'
        );
    }

    // Fail loud on a missing herbarium base. Vite's %VITE_HERBARIUM_BASE% HTML-token
    // substitution fails SILENTLY when the var is undefined, leaking the literal
    // "%VITE_HERBARIUM_BASE%" into icon and audio URLs. Refuse to build or
    // serve without it instead of shipping broken cross-environment URLs.
    const env = loadEnv(mode, ENV_DIR, 'VITE_');
    const herbariumBase = env.VITE_HERBARIUM_BASE || env.VITE_PUBLIC_HERBARIUM_BASE;
    if (!herbariumBase) {
        throw new Error(
            `[orbiters] VITE_HERBARIUM_BASE is not defined for mode "${mode}" in ${ENV_DIR}. ` +
            `Set it (e.g. https://dev-herbarium.plantasia.space for dev, ` +
            `https://herbarium.plantasia.space for prod) so %VITE_HERBARIUM_BASE% substitutes at build time.`,
        );
    }
    if (herbariumBase.includes('%')) {
        throw new Error(
            `[orbiters] VITE_HERBARIUM_BASE contains an unsubstituted token: "${herbariumBase}".`,
        );
    }

    return {
        base: '/',
        root: '.',
        publicDir: 'public',
        envDir: ENV_DIR,
        // When a shared package is live-linked (ps-pkg.sh on) it resolves to its own
        // checkout, which carries its own copies of peer libs in node_modules — two
        // Reacts → "invalid hook call", two Three.js → broken instanceof/rendering.
        // Orchidea's panel imports the design library too: one copy of it, the app's.
        // Dedupe forces a single instance of each. No effect in npm mode (the
        // published copies keep these as peers, never bundled).
        resolve: {
            dedupe: ['react', 'react-dom', 'three', 'three-stdlib', 'plantasia.space-design'],
            // `npm run perf:build -- --profiling`: React's profiling build, so the `?perf=diag`
            // Profiler times commits in a production bundle. Never in an ordinary build.
            alias: process.env.ORBITERS_PERF_PROFILING === '1'
                ? [{ find: /^react-dom\/client$/, replacement: 'react-dom/profiling' }]
                : [],
        },
        // The measurement code (`src/perf/`, `?perf=`) is in the dev server and in a perf build
        // (`ORBITERS_PERF=1`). An ordinary production build drops it: every counter and probe; what
        // stays is `PerfProfiler` as a pass-through around a few UI areas.
        define: {
            __ORBITERS_PERF__: JSON.stringify(isDev || process.env.ORBITERS_PERF === '1'),
        },
        // The design library is a LINKED checkout, not a published dependency: it is rebuilt while
        // this dev server is running. Pre-bundling freezes a copy of its `dist` into
        // `node_modules/.vite/deps`, and the browser then imports that snapshot for the rest of the
        // session — so a rebuilt library silently has no effect and the page looks stale no matter
        // how hard it is reloaded. Excluding it makes Vite serve the real files on every request.
        // Excluding it also stops Vite CRAWLING it, so nothing it depends on gets pre-bundled
        // either — and `recharts` reaches for `lodash/get`, which is CommonJS. Served raw, it has no
        // `default` export to give, and the app dies on load with a SyntaxError from a file nobody
        // here imports. `include` forces just that sub-dependency through the bundler (esbuild
        // resolves the CommonJS interop inside it) while the library itself stays live. The image
        // cropper's `react-easy-crop` is the same case (it imports the CommonJS `normalize-wheel`).
        optimizeDeps: {
            exclude: ['plantasia.space-design'],
            // The Latent Generator's decoder worker: pre-bundled up front, not on its first use (a reload mid-session).
            include: ['plantasia.space-design > recharts', 'plantasia.space-design > react-easy-crop', 'onnxruntime-web/wasm'],
        },
        server: {
            // Worktree slots symlink node_modules to the primary checkout, so
            // raw-asset (?url) imports resolve to real paths OUTSIDE this root
            // and Vite's fs guard denies them (dev server and vitest alike).
            // Allow the shared parent that contains both checkouts.
            fs: { allow: [__dirname, path.resolve(__dirname, '../..'), mainWorktreeDir()] },
            ...(isDev
                ? (hasCerts ? {
                    host: 'local.plantasia.space',
                    port: 5173,
                    https: {
                        key: fs.readFileSync(certKey),
                        cert: fs.readFileSync(certPem),
                    },
                    open: 'http://local.plantasia.space:5173',
                    hmr: {
                      host: 'local.plantasia.space',
                    },
                    allowedHosts: ['local.plantasia.space'],
                } : {
                    port: 5173,
                })
                : {}),
        },
        // (dist/clock rebuilt in the linked worktree — re-run optimizeDeps, 2026-06-27)
        build: {
            outDir: 'dist',
            emptyOutDir: true,
            sourcemap: true,
            target: 'esnext',
            // The design library's name-only preview fonts are each under the 4 kB inline limit, so
            // by default all 20 would ride inside the CSS as base64 and load on every page. As files
            // they load only when a font picker renders its list.
            assetsInlineLimit: (file: string) => (file.includes('/fonts/preview/') ? false : undefined),
            // Split the big stable vendors out of the app chunk. Cuts no bytes, but a
            // src change no longer re-downloads the whole ~580 kB-gzip monolith (three/react
            // stay cached), and the initial fetch parallelizes.
            rollupOptions: {
                // Dev rigs ship as extra pages so they can be exercised on real
                // phones against the deployed dev env — audio and visual budgets
                // are tuned there, not on desktop. They live together under
                // `harnesses/`, not at the repo root.
                input: {
                    main: path.resolve(__dirname, 'index.html'),
                    // The downloaded library, as its own page. A second entry rather than a route
                    // inside the app because its whole point is to open when the app cannot: it
                    // must not pull in Main.ts, the audio engine or the renderer, any one of which
                    // would make "show me what I downloaded" cost the boot it is standing in for.
                    offline: path.resolve(__dirname, 'offline.html'),
                    // Local files, as its own page for the same reason: it is a view over this
                    // machine's own storage, and nothing it shows needs the engine, the renderer
                    // or a network. Root frames it exactly as it frames the offline page.
                    local: path.resolve(__dirname, 'local.html'),
                    // One module for a page that frames it (the docs' "Try it"), as its own page for
                    // the same reason: a reader trying a knob needs the module's unit and panel, not
                    // the renderer, the world or the session Main.ts boots.
                    embed: path.resolve(__dirname, 'embed.html'),
                    faustHarness: path.resolve(__dirname, 'harnesses/faust-harness.html'),
                    timeHarness: path.resolve(__dirname, 'harnesses/time-harness.html'),
                    notesHarness: path.resolve(__dirname, 'harnesses/notes-harness.html'),
                    modulesHarness: path.resolve(__dirname, 'harnesses/modules-harness.html'),
                },
                output: {
                    manualChunks(id: string) {
                        if (!id.includes('node_modules')) return undefined;
                        if (id.includes('/three/') || id.includes('three-stdlib')) return 'vendor-three';
                        if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
                        return undefined;
                    },
                },
            },
        },
        plugins: [
            // React (JSX/TSX) support for the incremental vanilla→React migration.
            // Vanilla DOM and React islands coexist; React only owns the surfaces it has migrated.
            react(),
            // Vite's built-in %VITE_*% index.html replacement does not fire in this
            // project (envDir lives outside the root), so it silently leaves the
            // literal "%VITE_HERBARIUM_BASE%" in icon/audio URLs. Do the
            // substitution explicitly with the already-validated base.
            {
                name: 'orbiters-herbarium-html-env',
                transformIndexHtml(html: string) {
                    return html.split('%VITE_HERBARIUM_BASE%').join(herbariumBase);
                },
            },
            restart({
                restart: ['public/**'],
            }),
            // The service worker: what makes a downloaded collection survive a closed tab, and
            // what answers for the bytes a download pinned.
            //
            // `injectManifest`, so the precache list is still the BUILD MANIFEST (a hand-written one
            // is wrong the first time a chunk is renamed, and wrong silently) while the worker
            // itself is a real source file. It has to be: a download pins world textures, waveforms
            // and covers under logical keys and nothing read them back, so offline a complete
            // collection drew no planet. Answering for the REAL url is a route, and a route with a
            // store lookup in it cannot be generated from config — Workbox serializes a matcher
            // function's source into the worker with no closure, so an imported helper or a
            // build-time constant inside one arrives undefined and throws on every fetch.
            //
            // Everything that used to be `workbox:` config — navigation fallback, the mycelium and
            // icon routes, no `skipWaiting` — now lives in `src/sw.ts`. Read it there.
            VitePWA({
                // No install prompt, no manifest, no icons: this is not an installable app, it is
                // an app that keeps working. `selfDestroying` stays off — the worker is the feature.
                injectRegister: null, // registration is explicit, in `registerOfflineWorker.ts`
                registerType: 'prompt',
                manifest: false,
                strategies: 'injectManifest',
                srcDir: 'src',
                filename: 'sw.ts',
                devOptions: {
                    // Off in dev on purpose. A worker serving a precached build in front of Vite's
                    // dev server is how an edit stops appearing and an hour goes into finding out
                    // why. Verify the worker against a real `vite build` + preview.
                    enabled: false,
                },
                injectManifest: {
                    // IIFE, not ESM. `registerOfflineWorker.ts` registers a CLASSIC worker, and an
                    // ESM bundle registered without `{ type: 'module' }` fails on its first import.
                    rollupFormat: 'iife',
                    // Everything the build emits, minus what only a debugger reads. The measured
                    // shell is ~5.7 MB across ~73 files; sourcemaps would roughly triple that for
                    // bytes no offline boot needs.
                    globPatterns: ['**/*.{js,css,html,wasm,woff,woff2,ttf,otf,mp3,glb,gltf,png,jpg,jpeg,svg,ktx2,json}'],
                    // The browser FAUST compiler (5.4 MB) is fetched only by a note chain, never by
                    // the offline boot: kept out, or every visitor would download it. The module
                    // embed (the docs' "Try it") is only ever opened in a docs frame: its page and
                    // its entry chunk stay out too (what it shares with the app is cached anyway).
                    // The model runtime (ONNX, ~14 MB) is fetched only when a model module plays, and
                    // is past Workbox's ceiling, which fails the build: kept out like the compiler.
                    globIgnores: ['**/*.map', '**/sw.js', '**/workbox-*.js', 'faust/**', 'embed.html', 'assets/embed-*.js', 'assets/embed-*.css', 'assets/ort-wasm-*.wasm'],
                    // The largest chunk is ~1.4 MB and Workbox's default ceiling is 2 MiB — close
                    // enough that a normal week of growth would start dropping the main bundle out
                    // of the precache without failing the build.
                    maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
                },
            }),
        ],
    }
})
