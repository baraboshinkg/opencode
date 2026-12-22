---
name: browser-cdp-verification
description: Verify a web app in the browser with a raw CDP driver that owns its dev server and headless Chrome — lifecycle, Runtime.evaluate, Fetch, timing and cleanup gotchas
---

# Browser verification

Use this skill only for browser or headless Chrome runtime verification.

## The tool

Use this skill only when the project authorizes the role to run the ordinary
browser check, its dev server and Chrome. The tester uses the actual project
driver command from the task and runs it against the actual candidate.
Place a copy of the test driver in a separate scratch folder under the current task directory. The copied driver creates tmp and evidence beside itself; no workspace tool or assigned environment variables are needed. The driver owns the dev server and
headless Chrome from startup through cleanup. If a necessary command or output
path is unavailable, report the criterion blocked.

When browser startup or a run fails, diagnose the prerequisites in this order:
owned process exists → expected port is listening → HTTP URL responds →
browser reached that URL → readiness predicate is true → rAF cadence is
suitable for timing-sensitive evidence → application-specific behavior. Do not
jump to OS or browser workarounds while an earlier prerequisite is unverified.

## Serving the app

Establish the dev or preview command, port and readiness predicate from the project's documentation or current source. Use `PROJECT.md` when the project provides it. Do not assume a framework or command.

- The app must be served over HTTP by the project's dev server or preview
  command; do not use `file://`.
- A driver-owned temporary server must live in the same long-running node
  driver invocation as the browser verification: spawn server -> wait for HTTP
  readiness -> run browser checks -> terminate browser and server from `finally`.
  Do not start a detached server in one completed tool call and assume it will
  survive that call. Do not use Task Scheduler, services or other OS persistence
  mechanisms to keep a verification server alive.

## CDP constraints

- With `Runtime.evaluate` and `returnByValue: true`, return only primitives or a
  small `JSON.stringify(...)` string. Never return application objects or
  3D-engine scene objects (Babylon.js, three.js, …): circular references and large typed arrays can kill the renderer
  (`Inspector.detached: "Render process gone"`).
- To fail a request use `Fetch.failRequest(requestId, errorReason)`.
  `Fetch.continueRequest` does not apply `errorReason` as a failure.
- Call `Fetch.enable` once with all needed `urlPattern`s. A later `Fetch.enable`
  replaces the previous patterns instead of adding to them.
- Enable `Network`/`Fetch` before `Page.navigate`; page and CDN loading begin
  immediately.
- A page created through the debugging endpoint starts executing immediately.
  Poll the primitive readiness predicate from `PROJECT.md`; do not retrieve
  the object itself.
- Always terminate Chrome that the verification started, preferably from a
  `finally` path. Orphaned Chrome keeps the debugging port and user-data
  directory locked.
- Probe and open the dev server as `http://localhost:<port>/`, not
  `127.0.0.1`: dev servers such as Vite may bind `localhost` to `::1` only, and a `127.0.0.1` probe
  then fails although the server is up. If a probe fails, try `localhost`,
  `127.0.0.1` and `[::1]` before concluding the server is down.
- Do not start the dev server outside the driver for diagnostics. If you must,
  confirm afterwards that its port is free before the next driver run.
- Measure only on a server your driver started. If the port is busy (the
  user's own dev server, another run), use the alternate-port command from the project or task documentation, or discover the actual supported port option in source. Use the same port in the command and driver options. Never connect to a server you did not start,
  never remove or bypass
  the driver's busy-port check, and never write a «connect-only» driver
  variant — also when the parent tells you a server is already running.
- Put Chrome's `--user-data-dir` under the test scratch directory. Verify the dev server excludes it from watchers. If the chosen path fails, use another authorized project scratch/output directory and record the actual test conditions.
- `Page.captureScreenshot` PNG is suitable for rendered output. Direct
  WebGL-canvas readback can produce black output in headless mode; decode the
  captured PNG when pixel checks are required.
- A crop is a screenshot of the area: `screenshot(file, clip)` with
  `clip {x, y, width, height}` in the page's CSS pixels; Chrome encodes it. Never
  write PNG files with an encoder of your own. Open every crop you cite with the
  read tool before you describe it: a crop the tool omits is broken or too
  large — make it again (`AGENTS.md` → Evidence).
- For timing-, animation- or WebGL-sensitive checks, prefer driver-owned
  `--headless=new` Chrome. Never deliberately minimize the browser used for such
  evidence. Before trusting timing/shake/physics/animation observations, measure
  effective `requestAnimationFrame` cadence for about one second. If it is
  severely throttled, do not interpret those observations; switch to a
  non-throttled browser path first. `document.visibilityState` alone is not proof
  that RAF is running normally.

On Windows, the bundled driver starts the configured dev command through PowerShell 7. Report the exact project command and use the explicit output paths and environment of the assigned workflow.

## Temporary automation

**If `PROJECT.md` names a shared driver module** (for example
`scripts/cdp-driver.mjs`), write `<folder>/verify-<task>.mjs` that imports
`runAndReport` from it and holds only the options (dev command, port,
readiness predicate from `PROJECT.md`) and your `checks(ctx)`. Import the
module by its path from the project root, so the script runs from any folder:
`const { runAndReport } = await import(pathToFileURL(path.resolve('<module path>')).href);`
(`path` from `node:path`, `pathToFileURL` from `node:url`); a kept script that
imports it by a relative path (`../../scripts/…`) gets this line instead.
Use the shared module only if its output and temporary paths stay in the assigned directories. The lifecycle
and the tested helpers (`evalJson`, `meshes`, …) live in that module: never
copy or rewrite them. The module opens the page only after CDP listens, so
boot errors are in `consoleErrors`, and it reports `timingsMs` per stage. A
helper you are missing: write it inside your temporary script and name it in
your report as a candidate for the shared module.

**Otherwise, start every raw CDP driver from the template**
`.opencode/skills/browser-cdp-verification/references/cdp-driver-template.mjs`:
copy it with
`Copy-Item .opencode/skills/browser-cdp-verification/references/cdp-driver-template.mjs <folder>/verify-<task>.mjs`
(do not retype it), edit only `CONFIG` and `checks()`, run
`node <folder>/verify-<task>.mjs` from the project root,
and report its `REPORT` and `CLEANUP` lines and exit status. It exits successfully only if all of its reported conditions passed and cleanup did not report a failure. The template already handles the
dev server (with `localhost`/`127.0.0.1`/`[::1]` probing and a busy-port
check), Chrome with the separate test profile in the driver folder, the CDP client, readiness,
rAF cadence, console errors, a global deadline and cleanup of its own
processes only. Do not rewrite that lifecycle; if you must change it, say what
and why in the report. `ctx` helpers in `checks()`: `evalJs`, `waitFor`,
`sampleRaf`, `screenshot`, `send`, `sleep`, `log`, `baseUrl`. The template's `screenshot` takes a new PNG filename without directories and writes it in the evidence directory beside the driver. Set the dev command, port and readiness predicate from verified project instructions and source before running.

Multi-line or heavily quoted JavaScript inside `node -e "..."` is fragile in any
shell. Keep one primary driver in `<folder>`, patch that driver as the
investigation evolves, and execute the file. A condition's script is named after
the condition and keeps its name from round to round — a rerun patches it in
place; a new file only for a new condition. Do not create a new helper script for
each hypothesis. Normally use only the primary driver; add one cleanup helper only
when cleanup cannot safely live in `finally`. Which files stay after the run is
the task's cleanup authorization. Preserve scripts that computed cited evidence.

## Evidence

Return small primitive measurements, booleans, counters, state strings or compact
JSON. For counters/effects, record baseline -> action -> after and report the
actual delta. If the requested counter does not change, a correlated counter
changing does not satisfy the acceptance condition; source inspection may explain
the failure but must not convert FAIL into PASS.

For transient visual effects use trigger -> immediate screenshot -> timed sampling
-> final state rather than waiting for the whole observation interval before the
screenshot. A screenshot is supporting evidence only when the requested condition
is visual. Describe its content (colors, visible objects) only if you decoded the
PNG and measured it; otherwise report just "screenshot captured, N bytes".
A qualitative look can suggest a defect to measure. Label an unmeasured result as a hypothesis.

Report failed attempts too: if a run crashed and was repeated, say what failed
and what was changed before the successful run.

A summary word («all», «every», «most») must match what the driver actually
computed: state the sample size (e.g. «3 of 3 compared units», not «every unit»
when the metric covered one). Every part of the acceptance condition needs its
own evidence — e.g. «follows the computed route» needs evidence of the route
itself (its source or state), not only a decreasing distance to the goal.

- **Every sub-check the parent listed gets its own observed value** («flag
  must be >= 0», «selected id equals the id of the created object» → report
  both values and the comparison). A PASS with a missing sub-check is not a PASS.
- **A negative condition needs its trigger present.** «X does not happen»
  proves something only while the cause of X exists: report the precondition
  in the same samples (e.g. «the counter stayed at 3 while a valid target was
  inside the trigger range the whole time — distances 4.2–6.0 m, range 9 m»). Without it the result is BLOCKED or
  FAIL, not PASS.
- **Explain every inconsistency between your own numbers** (e.g. 8 units
  consumed but an event counter of 4) — say what each counter measures, or
  report it as an open question. For a delta of any accumulated value, state
  the measured interval and subtract other sources (periodic increments)
  explicitly.
- **Carry the template's `notes` into the report.** If rAF was throttled,
  state the measured rate and why the evidence is still interpretable (e.g.
  the app's own update loop measured at its nominal rate) — or mark
  timing-dependent results as not interpretable.
- **Read after the app has processed the input.** The app applies an input in
  its own update loop (next frame or simulation tick). After an input, wait
  until the app shows it was processed — its frame/tick counter advanced, or
  the state field reflects the order — before reading the effect; an
  immediate read measures the previous state.
- **A window «after X» starts when X holds for every subject**, not for an
  aggregate (centroid, average, the first unit). Record when X became true for
  the last subject, then start the window.
- **Before a FAIL on a threshold or timing condition, rule out your own
  measurement once:** repeat the step with the read after the next update and
  the window started per the rule above; report both runs.
- **A probe that stands for what the user sees is checked on the screen.**
  When a value comes from a probe that stands for something the user sees (a
  gap, an overlap, a visibility), capture a screenshot at the frames of its
  extreme values and measure on the decoded PNG that the models stand where
  the probe puts them; report the paths and the measure under the relevant criterion in your report. If the screen disagrees, the condition
  is BLOCKED with both values. A screenshot shows the moment of its capture,
  not the frame that asked for it: read the probe again just before and just
  after the capture and check the screen against those values. Project the
  point where the probe puts each object to screen pixels, crop around it and
  measure there whether the object's pixels are present; a look at the full
  screenshot is no measure.
- **A projection is checked before it is used.** Compute the screen position
  of a world point in the page with the engine's own projection — `PROJECT.md`
  names the call and its pixel convention —, never with a formula of your own
  or a guessed axis flip. Before a measurement rests on it, check it on one
  object in the same frame: the probe at the projected point names that
  object. Use one convention; never try a second one as a fallback. A miss
  means the projection is wrong until that check passes — not that the object
  is hidden or the probe is broken.
- **FAIL vs BLOCKED.** FAIL means the precondition happened and the expected
  effect did not. If the triggering event never happened (nothing reached the
  trigger, the scenario cannot occur with the current data), report
  `BLOCKED — precondition not observed` with the evidence.
- **Computed values state their inputs** with `file:line` or the probe that
  returned them (e.g. an object's extent from a data file: say whether the
  field is a full size or a half size, and how you know).
