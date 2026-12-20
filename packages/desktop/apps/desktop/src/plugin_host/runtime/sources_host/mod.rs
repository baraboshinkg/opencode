//! Non-generic, object-safe host boundary and process-wide environment hooks for plugin source
//! discovery, per-server GUI package sync/reconciliation, and the one-time plugin trust prompt.

#![forbid(unsafe_code)]

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use opencode_kit::client::Server;
use opencode_kit::servers::ServerKey;
use opencode_plugin_runtime::machines::Trust;
use opencode_plugin_runtime::sources::{Found, Origin, Tier};
use opencode_plugin_spec::Manifest;
use rune::{Tx, Waker};
use rune_psychoscript::LogLevel;
use serde_json::Value;

mod adapter;

pub(crate) use adapter::SIDECAR_GUI_SYNC;

/// Returns the desktop process-wide [`PluginSourcesEnv`] hooks.
#[inline]
pub(in crate::plugin_host::runtime) fn env() -> PluginSourcesEnv {
    adapter::sources_env()
}

/// Per-window reconciliation watermark stored in `opencode_kernel::StateSlots` (zero fields
/// added to `struct App`).
#[derive(Default)]
pub(crate) struct WindowSidecarSync {
    pub(in crate::plugin_host::runtime) applied_server: RefCell<Option<ServerKey>>,
    pub(in crate::plugin_host::runtime) applied_rev: Cell<u64>,
    pub(in crate::plugin_host::runtime) applied_versions: RefCell<BTreeMap<String, u64>>,
    pub(in crate::plugin_host::runtime) window_id: Cell<u64>,
    pub(in crate::plugin_host::runtime) scope_ver: Cell<u64>,
}

impl Drop for WindowSidecarSync {
    fn drop(&mut self) {
        let id = self.window_id.get();
        if id != 0 {
            super::sidecar::unregister_window(id);
        }
    }
}

/// Window-thread completion callback invoked after a durable trust-grant record commit finishes.
pub(in crate::plugin_host::runtime) type TrustSaveCallback =
    Box<dyn FnOnce(&mut dyn PluginSourcesHost, &mut Tx, Result<(), String>) + Send>;

/// Borrowed snapshot of the first plugin awaiting a one-time trust decision in this window.
pub(in crate::plugin_host::runtime) struct TrustPrompt<'a> {
    pub(in crate::plugin_host::runtime) manifest: &'a Manifest,
    pub(in crate::plugin_host::runtime) origin: &'a Origin,
    pub(in crate::plugin_host::runtime) tier: Tier,
    pub(in crate::plugin_host::runtime) provenance: Option<String>,
}

/// Classification of an existing `Tier::Package` entry when deciding whether a coordinator
/// snapshot replacement can skip cross-window teardown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::plugin_host::runtime) enum PackageReplaceState {
    IdleUnapproved,
    RunningTrusted,
}

/// Per-window reconciliation action for an existing `Tier::Package` whose coordinator version
/// moved and whose new snapshot has no read or resolution error.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::plugin_host::runtime) enum PackageUpdateKind {
    IdleOptionsOnly,
    HotReloadSameDigest,
    Swap,
}

/// Resolved server endpoint and metadata for GUI plugin discovery.
pub(in crate::plugin_host::runtime) struct ResolvedServer {
    pub(in crate::plugin_host::runtime) server: Server,
    pub(in crate::plugin_host::runtime) label: String,
    pub(in crate::plugin_host::runtime) is_local_sidecar: bool,
    pub(in crate::plugin_host::runtime) stamp: u64,
}

/// Process-wide CLI, directory, logging, browser-engine, and server callbacks used by plugin
/// sources and package discovery.
#[derive(Clone, Copy)]
pub(in crate::plugin_host::runtime) struct PluginSourcesEnv {
    pub(in crate::plugin_host::runtime) console_push: fn(&str, LogLevel, &str),
    pub(in crate::plugin_host::runtime) flag: fn(&str) -> bool,
    #[cfg(not(target_arch = "wasm32"))]
    pub(in crate::plugin_host::runtime) arg: fn(&str) -> Option<String>,
    #[cfg(not(target_arch = "wasm32"))]
    pub(in crate::plugin_host::runtime) config_dir: fn() -> Option<PathBuf>,
    #[cfg(not(target_arch = "wasm32"))]
    pub(in crate::plugin_host::runtime) data_dir: fn() -> Option<PathBuf>,
    pub(in crate::plugin_host::runtime) home_dir: fn() -> String,
    #[cfg(not(target_arch = "wasm32"))]
    pub(in crate::plugin_host::runtime) browser_engine_configured: fn() -> bool,
    pub(in crate::plugin_host::runtime) is_builtin_id: fn(&str) -> bool,
    pub(in crate::plugin_host::runtime) wake_all_windows: fn(),
    pub(in crate::plugin_host::runtime) invalidate_local_options: fn(),
    pub(in crate::plugin_host::runtime) sidecar_stamp: fn() -> u64,
    pub(in crate::plugin_host::runtime) is_local_sidecar: fn(&ServerKey) -> bool,
    pub(in crate::plugin_host::runtime) is_managed_sidecar: fn() -> bool,
    pub(in crate::plugin_host::runtime) resolve_server: fn(&ServerKey) -> Option<ResolvedServer>,
    pub(in crate::plugin_host::runtime) listed_server_keys: fn() -> BTreeSet<ServerKey>,
}

/// Non-generic, object-safe per-window host boundary for plugin source sync and trust prompts.
pub(in crate::plugin_host::runtime) trait PluginSourcesHost {
    fn find_plugin(&self, id: &str) -> Option<usize>;
    fn plugin_id(&self, index: usize) -> &str;
    fn effective_zoom(&self) -> f32;
    fn pending_trust_prompt(&self) -> Option<TrustPrompt<'_>>;
    fn take_trust(&mut self, index: usize) -> Trust;
    fn set_trust(&mut self, index: usize, trust: Trust);
    fn broadcast_trust_deferred(&self, index: usize, id: &str, hash: String);
    fn save_trust_grant(&mut self, id: &str, hash: String, on_saved: TrustSaveCallback);
    fn forget_trust(&mut self, id: &str);
    fn broadcast_trust_granted(&self, index: usize, id: &str) -> bool;
    fn drive_load(&mut self, index: usize);

    fn is_live(&self) -> bool;
    fn window_ready_for_packages(&self) -> bool;
    fn active_server_key(&self) -> ServerKey;
    fn project_scope_version(&self) -> u64;
    fn server_project_dirs(&self, key: &ServerKey, home_dir: &str) -> Vec<String>;
    fn try_sidecar_sync_untracked(&self) -> Option<&WindowSidecarSync>;
    fn sidecar_sync_untracked(&self) -> &WindowSidecarSync;
    fn waker(&self) -> Option<Waker>;
    fn wake_untracked(&self);
    fn mark_poll_dirty(&self);
    fn touch_plugins(&self);
    fn app_half_is_package(&self, id: &str) -> bool;
    fn stop_package_app_half(&self, id: &str);
    fn package_replace_state(&self, id: &str) -> Option<PackageReplaceState>;
    fn remove_package_plugin(&mut self, id: &str) -> bool;
    fn broadcast_package_teardown(
        &self,
        id: &str,
        forget_server_sources: bool,
        had_package_window: bool,
    );
    fn has_pending_package_teardown(&self, id: &str) -> bool;
    fn visit_package_ids(&self, f: &mut dyn FnMut(&str));
    fn find_plugin_tier(&self, id: &str) -> Option<(usize, Tier)>;
    fn classify_package_update(
        &self,
        index: usize,
        origin_dir: Option<&Path>,
        expected_hash: &str,
    ) -> PackageUpdateKind;
    fn update_package_meta(&self, index: usize, provenance: String, options: Arc<Value>);
    fn reload_package_same_digest(&mut self, index: usize, expected_hash: String, target_ver: u64);
    fn adopt_package(&mut self, found: Found);
}

const fn assert_env_traits<T: Copy + Send + Sync + 'static>() {}
const _: () = assert_env_traits::<PluginSourcesEnv>();
const _: Option<&dyn PluginSourcesHost> = None;