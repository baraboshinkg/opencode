//! Active-server-scoped Psychoscript `./gui-experimental` plugin discovery, adoption, reload,
//! and teardown (`GET /api/plugin` + `GET /api/plugin/gui`) for both native desktop and `wasm32`.
//!
//! Each window loads only the `Tier::Package` plugins of its active server (`servers::runtime::active`),
//! keeping per-server snapshots cached in memory so switching sessions between servers swaps UI
//! without redundant HTTP fetches. Local native sidecars read from disk and attach a
//! `DirResyncWatcher`; remote servers and `wasm32` request `?include=files`, build `Origin::Dir`
//! in memory, scope trust/disable records and server RPCs to the originating `ServerKey`, and
//! refresh on `plugin.updated` SSE or reconnect.

mod fetch;
mod reconcile;

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
#[cfg(not(target_arch = "wasm32"))]
use std::sync::Arc;
use std::sync::OnceLock;
use std::time::Duration;

use opencode_kit::servers::ServerKey;
#[cfg(not(target_arch = "wasm32"))]
use opencode_plugin_runtime::hot::DirResyncWatcher;
use opencode_plugin_runtime::sidecar_gui::{
    PackageReloadRequest, SidecarGuiEffect, SidecarGuiEvent, SidecarGuiMachine, SidecarGuiState,
    UnavailableReason,
};
use rune::Tx;
use rune::time::Instant;

use super::sources_host::{self, PackageReplaceState, PluginSourcesEnv, PluginSourcesHost, ResolvedServer};
use self::fetch::{
    FetchOutcome, FetchRequest, FetchTag, FetchedPackage, PackageSnapshot, ScopeTracker,
    require_home_dir, resolve_packages, retain_failed_scope_packages, retained_reload_ids,
    spawn_fetch, step_stale_or_superseded, take_outcomes,
};
use self::reconcile::reconcile_window_packages;

pub(crate) use super::sources_host::SIDECAR_GUI_SYNC;

struct ActivePackage {
    snapshot: PackageSnapshot,
    version: u64,
}

#[derive(Default)]
struct ServerSlot {
    machine: SidecarGuiMachine,
    snapshot_rev: u64,
    next_pkg_version: u64,
    fetched: BTreeMap<String, FetchedPackage>,
    packages: BTreeMap<String, ActivePackage>,
    scopes: ScopeTracker,
    #[cfg(not(target_arch = "wasm32"))]
    desired_watch_dirs: Vec<PathBuf>,
    #[cfg(not(target_arch = "wasm32"))]
    dir_watcher: Option<DirResyncWatcher>,
}

#[derive(Default)]
struct Coordinator {
    next_window_id: u64,
    servers: BTreeMap<ServerKey, ServerSlot>,
    window_server: BTreeMap<u64, ServerKey>,
}

thread_local! {
    static COORD: RefCell<Coordinator> = RefCell::new(Coordinator::default());
}

fn now_ms() -> u64 {
    static EPOCH: OnceLock<Instant> = OnceLock::new();
    let start = *EPOCH.get_or_init(Instant::now);
    u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX)
}

enum Target {
    Eligible {
        resolved: ResolvedServer,
        home_dir: Option<String>,
        stamp: u64,
    },
    Unavailable {
        stamp: u64,
        reason: UnavailableReason,
    },
}

fn ensure_window_id(host: &dyn PluginSourcesHost, c: &mut Coordinator) -> u64 {
    let Some(slot) = host.try_sidecar_sync_untracked() else { return 0 };
    let wid = slot.window_id.get();
    if wid != 0 { return wid; }
    c.next_window_id = c.next_window_id.wrapping_add(1).max(1);
    slot.window_id.set(c.next_window_id);
    c.next_window_id
}

fn scope_stamp(host: &dyn PluginSourcesHost, env: PluginSourcesEnv, key: &ServerKey, raw: u64, is_local: bool) -> u64 {
    let update = host.try_sidecar_sync_untracked().and_then(|slot| {
        let ver = host.project_scope_version();
        let wid = slot.window_id.get();
        let prev_same = wid != 0 && COORD.with_borrow(|c| c.window_server.get(&wid) == Some(key));
        (wid == 0 || !prev_same || slot.scope_ver.get() != ver).then(|| {
            let home = if is_local { (env.home_dir)() } else { String::new() };
            (slot, ver, host.server_project_dirs(key, home.trim()))
        })
    });
    if let Some((slot, ver, dirs)) = update {
        return COORD.with_borrow_mut(|c| {
            let wid = ensure_window_id(host, c);
            if let Some(prev) = c.window_server.insert(wid, key.clone()) && prev != *key {
                if let Some(old) = c.servers.get_mut(&prev) { old.scopes.remove_window(wid); }
            }
            let srv = c.servers.entry(key.clone()).or_default();
            srv.scopes.set_window_dirs(wid, dirs);
            slot.scope_ver.set(ver);
            srv.scopes.sync_sidecar_stamp(raw)
        });
    }
    COORD.with_borrow_mut(|c| {
        let srv = c.servers.entry(key.clone()).or_default();
        srv.scopes.stamp_if_unchanged(raw).unwrap_or_else(|| srv.scopes.sync_sidecar_stamp(raw))
    })
}

fn inspect_target(host: &dyn PluginSourcesHost, env: PluginSourcesEnv, key: &ServerKey) -> Target {
    let Some(resolved) = (env.resolve_server)(key) else {
        let stamp = scope_stamp(host, env, key, (env.sidecar_stamp)(), false);
        return Target::Unavailable { stamp, reason: UnavailableReason::NoLocalSidecar };
    };
    let stamp = scope_stamp(host, env, key, resolved.stamp, resolved.is_local_sidecar);
    let home_dir = if resolved.is_local_sidecar {
        let Some(h) = require_home_dir(env) else {
            return Target::Unavailable { stamp, reason: UnavailableReason::NoHomeDir };
        };
        Some(h)
    } else {
        None
    };
    Target::Eligible { resolved, home_dir, stamp }
}

fn prune_unlisted(env: PluginSourcesEnv, active: &ServerKey) {
    let listed = (env.listed_server_keys)();
    COORD.with_borrow_mut(|c| {
        c.servers.retain(|k, _| k == active || k.is_sidecar() || listed.contains(k));
    });
}

fn has_other_window_on(key: &ServerKey, wid: u64) -> bool {
    COORD.with_borrow(|c| c.window_server.iter().any(|(&w, k)| w != wid && k == key))
}

#[cfg(not(target_arch = "wasm32"))]
fn sync_watcher(srv: &mut ServerSlot, waker: Option<rune::Waker>, wake_all: fn()) {
    let mut next: Vec<PathBuf> = srv.fetched.values().filter(|p| p.found.server.is_none()).map(|p| PathBuf::from(&p.entry.directory)).collect();
    next.sort();
    next.dedup();
    if next.is_empty() { srv.desired_watch_dirs.clear(); srv.dir_watcher = None; return; }
    if next == srv.desired_watch_dirs && let Some(w) = &srv.dir_watcher {
        if !w.all_registered() { w.retry_unwatched(); }
        return;
    }
    srv.desired_watch_dirs = next.clone();
    let wake: Option<rune::Waker> = Some(Arc::new(move || { if let Some(w) = &waker { w(); } wake_all(); }));
    srv.dir_watcher = DirResyncWatcher::spawn(next, wake);
}

#[cfg(target_arch = "wasm32")]
fn sync_watcher(_srv: &mut ServerSlot, _waker: Option<rune::Waker>, _wake_all: fn()) {}

fn run_effects(
    host: &mut dyn PluginSourcesHost,
    env: PluginSourcesEnv,
    key: &ServerKey,
    effects: Vec<SidecarGuiEffect>,
    mut fetched: Option<BTreeMap<String, FetchedPackage>>,
    tx: &mut Tx,
) -> bool {
    let mut changed = false;
    for effect in effects {
        match effect {
            SidecarGuiEffect::StartFetch { attempt, sidecar_gen } => match inspect_target(host, env, key) {
                Target::Eligible { resolved, home_dir, .. } => {
                    let (project_dirs, scope_gen) = COORD.with_borrow_mut(|c| c.servers.entry(key.clone()).or_default().scopes.snapshot());
                    let include_files = !resolved.is_local_sidecar || cfg!(target_arch = "wasm32");
                    let managed = resolved.is_local_sidecar && (env.is_managed_sidecar)();
                    let tag = FetchTag { server_key: key.clone(), attempt, sidecar_gen, scope_gen };
                    spawn_fetch(FetchRequest {
                        server: resolved.server,
                        server_key: key.clone(),
                        server_label: resolved.label,
                        is_local: resolved.is_local_sidecar,
                        include_files,
                        home_dir,
                        project_dirs,
                        managed,
                        tag,
                    }, host.waker(), env.wake_all_windows);
                }
                Target::Unavailable { stamp, reason } => {
                    let follow = COORD.with_borrow_mut(|c| c.servers.entry(key.clone()).or_default().machine.step(SidecarGuiEvent::ObservedUnavailable { stamp, reason }));
                    changed |= run_effects(host, env, key, follow, Some(BTreeMap::new()), tx);
                }
            },
            SidecarGuiEffect::ApplyDiff(diff) => {
                if let Some(next_fetched) = fetched.take() {
                    changed |= apply_snapshot(host, env, key, next_fetched, diff.force_reloads);
                }
            }
            SidecarGuiEffect::ScheduleRetry { delay_ms } => tx.wake_after(Duration::from_millis(delay_ms)),
            SidecarGuiEffect::Log(msg) => eprintln!("plugins: {msg}"),
        }
    }
    changed
}

fn apply_snapshot(
    host: &mut dyn PluginSourcesHost,
    env: PluginSourcesEnv,
    key: &ServerKey,
    next_fetched: BTreeMap<String, FetchedPackage>,
    force_reloads: Vec<PackageReloadRequest>,
) -> bool {
    let next_resolved = resolve_packages(&next_fetched, true, env);
    let forced: BTreeMap<String, PackageReloadRequest> = force_reloads.into_iter().map(|r| (r.plugin_id.clone(), r)).collect();
    let mut removed_ids = Vec::new();
    let mut replaced: Vec<(String, bool, bool, bool)> = Vec::new();
    let mut added_any = false;
    let waker = host.waker();
    COORD.with_borrow_mut(|c| {
        let srv = c.servers.entry(key.clone()).or_default();
        let prev = std::mem::take(&mut srv.packages);
        srv.fetched = next_fetched;
        sync_watcher(srv, waker, env.wake_all_windows);
        for id in prev.keys() { if !next_resolved.contains_key(id) { removed_ids.push(id.clone()); } }
        let mut updated = BTreeMap::new();
        for (id, snap) in next_resolved {
            match prev.get(&id) {
                None => {
                    srv.next_pkg_version = srv.next_pkg_version.wrapping_add(1).max(1);
                    added_any = true;
                    updated.insert(id, ActivePackage { snapshot: snap, version: srv.next_pkg_version });
                }
                Some(p) if p.snapshot.same_content(&snap) => {
                    let force = forced.get(&id).is_some_and(|r| r.generation == p.version && r.directory.as_deref() == p.snapshot.origin.dir() && snap.error.is_none());
                    if force {
                        srv.next_pkg_version = srv.next_pkg_version.wrapping_add(1).max(1);
                        replaced.push((id.clone(), false, false, true));
                        updated.insert(id, ActivePackage { snapshot: snap, version: srv.next_pkg_version });
                    } else {
                        updated.insert(id, ActivePackage { snapshot: p.snapshot.clone(), version: p.version });
                    }
                }
                Some(p) => {
                    srv.next_pkg_version = srv.next_pkg_version.wrapping_add(1).max(1);
                    replaced.push((id.clone(), p.snapshot.only_options_changed(&snap), snap.error.is_some(), false));
                    updated.insert(id, ActivePackage { snapshot: snap, version: srv.next_pkg_version });
                }
            }
        }
        srv.packages = updated;
        if !removed_ids.is_empty() || !replaced.is_empty() || added_any {
            srv.snapshot_rev = srv.snapshot_rev.wrapping_add(1).max(1);
        }
    });
    if (env.is_local_sidecar)(key) { (env.invalidate_local_options)(); }
    let mut changed = false;
    let is_active = host.active_server_key() == *key;
    if is_active {
        for id in &removed_ids {
            let had = host.remove_package_plugin(id);
            changed |= had;
            host.broadcast_package_teardown(id, true, had);
        }
        for (id, only_opts, now_refused, forced_reload) in &replaced {
            let skip = *only_opts && !*forced_reload && !host.app_half_is_package(id) && host.package_replace_state(id) == Some(PackageReplaceState::IdleUnapproved);
            let preserve = !*now_refused && (*only_opts || *forced_reload) && !host.app_half_is_package(id) && host.package_replace_state(id) == Some(PackageReplaceState::RunningTrusted) && !cfg!(target_arch = "wasm32");
            if skip || preserve { continue; }
            let had = host.remove_package_plugin(id);
            changed |= had;
            host.broadcast_package_teardown(id, *now_refused || (!*only_opts && !*forced_reload), had);
        }
    }
    if !removed_ids.is_empty() || !replaced.is_empty() || added_any { (env.wake_all_windows)(); }
    changed
}

fn poll_host(host: &mut dyn PluginSourcesHost, tx: &mut Tx) -> bool {
    let env = sources_host::env();
    if (env.flag)("--no-plugins") || !host.is_live() || !host.window_ready_for_packages() { return false; }
    let active = host.active_server_key();
    prune_unlisted(env, &active);
    let mut changed = false;
    let ms = now_ms();

    #[cfg(not(target_arch = "wasm32"))]
    COORD.with_borrow_mut(|c| {
        for srv in c.servers.values_mut() {
            if srv.dir_watcher.as_ref().is_some_and(DirResyncWatcher::take_dirty) {
                let _ = srv.machine.step(SidecarGuiEvent::ResyncRequested);
                changed = true;
            }
        }
    });

    match inspect_target(host, env, &active) {
        Target::Eligible { stamp, .. } => {
            let effects = COORD.with_borrow_mut(|c| c.servers.entry(active.clone()).or_default().machine.step(SidecarGuiEvent::ObservedEligible { stamp, now_ms: ms }));
            changed |= run_effects(host, env, &active, effects, None, tx);
        }
        Target::Unavailable { stamp, reason } => {
            let effects = COORD.with_borrow_mut(|c| c.servers.entry(active.clone()).or_default().machine.step(SidecarGuiEvent::ObservedUnavailable { stamp, reason }));
            changed |= run_effects(host, env, &active, effects, Some(BTreeMap::new()), tx);
        }
    }

    for outcome in take_outcomes() {
        let key = outcome.tag().server_key.clone();
        let current_gen = COORD.with_borrow_mut(|c| c.servers.entry(key.clone()).or_default().scopes.snapshot().1);
        let superseded = COORD.with_borrow_mut(|c| step_stale_or_superseded(&mut c.servers.entry(key.clone()).or_default().machine, outcome.tag(), current_gen));
        if let Some(effects) = superseded {
            changed |= run_effects(host, env, &key, effects, None, tx);
            continue;
        }
        match outcome {
            FetchOutcome::Fetched { tag, mut packages, failed_dirs, partial_error } => {
                let (effects, map) = COORD.with_borrow_mut(|c| {
                    let srv = c.servers.entry(key.clone()).or_default();
                    let deferred_reloads = if failed_dirs.is_empty() {
                        BTreeSet::new()
                    } else {
                        let retained = retain_failed_scope_packages(&mut packages, &srv.fetched, &failed_dirs, &srv.scopes);
                        retained_reload_ids(srv.machine.state(), |id, req| {
                            srv.packages.get(id).is_some_and(|p| retained.contains(&p.snapshot.server_id) && p.version == req.generation && p.snapshot.origin.dir() == req.directory.as_deref())
                        })
                    };
                    let mut map = BTreeMap::new();
                    let mut entries = Vec::with_capacity(packages.len());
                    for pkg in packages { entries.push(pkg.entry.clone()); map.insert(pkg.entry.server_id.clone(), pkg); }
                    let ev = SidecarGuiEvent::Fetched { attempt: tag.attempt, sidecar_gen: tag.sidecar_gen, entries, partial_error, deferred_reloads, now_ms: ms };
                    (srv.machine.step(ev), map)
                });
                #[cfg(not(target_arch = "wasm32"))]
                let applied = effects.iter().any(|e| matches!(e, SidecarGuiEffect::ApplyDiff(_)));
                changed |= run_effects(host, env, &key, effects, Some(map), tx);
                #[cfg(not(target_arch = "wasm32"))]
                if !applied {
                    let waker = host.waker();
                    COORD.with_borrow_mut(|c| {
                        let srv = c.servers.entry(key.clone()).or_default();
                        if !srv.desired_watch_dirs.is_empty() && srv.dir_watcher.as_ref().is_none_or(|w| !w.all_registered()) {
                            sync_watcher(srv, waker, env.wake_all_windows);
                        }
                    });
                }
            }
            FetchOutcome::Unsupported { tag } => {
                let effects = COORD.with_borrow_mut(|c| c.servers.entry(key.clone()).or_default().machine.step(SidecarGuiEvent::Unsupported { attempt: tag.attempt, sidecar_gen: tag.sidecar_gen }));
                changed |= run_effects(host, env, &key, effects, Some(BTreeMap::new()), tx);
            }
            FetchOutcome::Failed { tag, error } => {
                let effects = COORD.with_borrow_mut(|c| c.servers.entry(key.clone()).or_default().machine.step(SidecarGuiEvent::FetchFailed { attempt: tag.attempt, sidecar_gen: tag.sidecar_gen, error, now_ms: ms }));
                changed |= run_effects(host, env, &key, effects, None, tx);
            }
        }
    }

    let (target_rev, desired) = COORD.with_borrow(|c| {
        match c.servers.get(&active) {
            Some(srv) => (srv.snapshot_rev, srv.packages.iter().map(|(id, p)| (id.clone(), p.snapshot.clone(), p.version)).collect()),
            None => (0, Vec::new()),
        }
    });
    let (prev_server, applied_rev, wid) = {
        let s = host.sidecar_sync_untracked();
        (s.applied_server.borrow().clone(), s.applied_rev.get(), s.window_id.get())
    };
    let switched = prev_server.as_ref() != Some(&active);
    if switched || applied_rev != target_rev {
        if switched {
            host.sidecar_sync_untracked().applied_versions.borrow_mut().clear();
        }
        let stop_stale = switched && prev_server.as_ref().is_some_and(|prev| !has_other_window_on(prev, wid));
        changed |= reconcile_window_packages(host, desired, stop_stale);
        let s = host.sidecar_sync_untracked();
        *s.applied_server.borrow_mut() = Some(active);
        s.applied_rev.set(target_rev);
    }
    if changed { host.touch_plugins(); tx.instant(); }
    changed
}

// ── Desktop & web facade ──

pub(crate) fn note_remote_gui_server(_server: &ServerKey) {}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn on_package_teardown_completed() {
    COORD.with_borrow_mut(|c| {
        for srv in c.servers.values_mut() { srv.snapshot_rev = srv.snapshot_rev.wrapping_add(1).max(1); }
    });
    (sources_host::env().wake_all_windows)();
}

pub(crate) fn has_pending_work(app: &crate::App) -> bool {
    let host: &dyn PluginSourcesHost = app;
    let env = sources_host::env();
    if (env.flag)("--no-plugins") || !host.is_live() || !host.window_ready_for_packages() { return false; }
    if fetch::has_pending_outcomes() { return true; }
    let Some(slot) = host.try_sidecar_sync_untracked() else { return false };
    let active = host.active_server_key();
    if slot.applied_server.borrow().as_ref() != Some(&active) { return true; }
    let raw = (env.resolve_server)(&active).map_or_else(|| (env.sidecar_stamp)(), |r| r.stamp);
    let is_local = (env.is_local_sidecar)(&active) && !cfg!(target_arch = "wasm32");
    let stamp = scope_stamp(host, env, &active, raw, is_local);
    let ms = now_ms();
    COORD.with_borrow(|c| {
        let Some(srv) = c.servers.get(&active) else { return true };
        #[cfg(not(target_arch = "wasm32"))]
        if srv.dir_watcher.as_ref().is_some_and(DirResyncWatcher::has_dirty) { return true; }
        slot.applied_rev.get() != srv.snapshot_rev || srv.machine.needs_poll(stamp, ms)
    })
}

pub(crate) fn next_retry_due_clock(app: &crate::App) -> Option<f64> {
    let now_clock = *app.clock;
    if !now_clock.is_finite() { return None; }
    let host: &dyn PluginSourcesHost = app;
    let active = host.active_server_key();
    let rem_ms = COORD.with_borrow(|c| match c.servers.get(&active)?.machine.state() {
        state @ SidecarGuiState::RetryWait { .. } => state.retry_wait_remaining_ms(now_ms()),
        _ => None,
    })?;
    Some(now_clock + Duration::from_millis(rem_ms).as_secs_f64())
}

pub(crate) fn poll_window(app: &mut crate::App, tx: &mut Tx) -> bool { poll_host(app, tx) }

pub(crate) fn request_package_reload(app: &mut crate::App, plugin_id: &str, dir: Option<PathBuf>) {
    let host: &mut dyn PluginSourcesHost = app;
    let env = sources_host::env();
    if (env.flag)("--no-plugins") { return; }
    let active = host.active_server_key();
    let gen_opt = host.try_sidecar_sync_untracked().and_then(|s| s.applied_versions.borrow().get(plugin_id).copied());
    let accepted = COORD.with_borrow_mut(|c| {
        let generation = gen_opt?;
        let srv = c.servers.get_mut(&active)?;
        if !srv.packages.get(plugin_id).is_some_and(|p| p.version == generation && p.snapshot.origin.dir() == dir.as_deref()) { return None; }
        let _ = srv.machine.step(SidecarGuiEvent::ReloadRequested(PackageReloadRequest { plugin_id: plugin_id.to_owned(), directory: dir, generation }));
        Some(())
    }).is_some();
    if accepted { host.mark_poll_dirty(); host.wake_untracked(); (env.wake_all_windows)(); }
}

pub(crate) fn on_plugins_updated(app: &mut crate::App, server: &ServerKey) {
    let host: &mut dyn PluginSourcesHost = app;
    let env = sources_host::env();
    if (env.flag)("--no-plugins") { return; }
    COORD.with_borrow_mut(|c| {
        if let Some(srv) = c.servers.get_mut(server) { let _ = srv.machine.step(SidecarGuiEvent::ResyncRequested); }
    });
    host.mark_poll_dirty();
    host.wake_untracked();
    (env.wake_all_windows)();
}

pub(crate) fn retry_if_failed(app: &mut crate::App, server: &ServerKey) {
    let host: &mut dyn PluginSourcesHost = app;
    let env = sources_host::env();
    if (env.flag)("--no-plugins") { return; }
    COORD.with_borrow_mut(|c| {
        if let Some(srv) = c.servers.get_mut(server) && matches!(srv.machine.state(), SidecarGuiState::Failed { .. }) {
            let _ = srv.machine.step(SidecarGuiEvent::ResyncRequested);
        }
    });
    host.mark_poll_dirty();
    host.wake_untracked();
}

pub(in crate::plugin_host::runtime) fn commit_applied_version(app: &crate::App, id: &str, ver: u64) {
    let host: &dyn PluginSourcesHost = app;
    if let Some(slot) = host.try_sidecar_sync_untracked() {
        let mut applied = slot.applied_versions.borrow_mut();
        if applied.get(id).copied().unwrap_or(0) < ver { applied.insert(id.to_owned(), ver); }
    }
}

pub(in crate::plugin_host::runtime) fn unregister_window(window_id: u64) {
    let _ = COORD.try_with(|cell| {
        if let Ok(mut c) = cell.try_borrow_mut() {
            if let Some(prev) = c.window_server.remove(&window_id) && let Some(srv) = c.servers.get_mut(&prev) {
                srv.scopes.remove_window(window_id);
            }
        }
    });
}