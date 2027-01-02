//! Top arrow operation: load the session's native cursor pages (and local cold chunks) back to its
//! first message, scoped to the active window session. Repeat press, session switch, and read
//! failure cancel; a cancelled read is not merged, and a late page never scrolls the active
//! timeline. Explicit state machine: `Idle | Jumping { session } | Halted { session }`.
#![forbid(unsafe_code)]

use std::cell::RefCell;
use std::time::Duration;

use opencode_kernel::Slot;
use rune::{Tracked, Tx};

use super::machines::{History, HistoryEvent};
use crate::{App, Route};

pub(crate) static JUMP_TOP: Slot<JumpTop> = Slot::new();

#[derive(Clone, Debug, Default, PartialEq, Eq)]
enum JumpTopState {
    #[default]
    Idle,
    Jumping { session: String },
    /// A repeat press or read failure stopped the operation while the reader stays at the top.
    /// Automatic near-top loading is suppressed until the next press, a scroll away, or a session
    /// switch so a cancelled operation cannot keep issuing pages.
    Halted { session: String },
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct JumpTopEffects {
    pub(crate) scroll_top: bool,
    pub(crate) wake: bool,
    pub(crate) cancel_read: bool,
}

enum JumpTopEvent<'a> {
    Press { session: &'a str, active: Option<&'a str>, at_start: bool, has_more: bool },
    PageLanded { session: &'a str, active: Option<&'a str>, remaining: bool },
    Complete { session: &'a str, active: Option<&'a str> },
    Failed { session: &'a str },
    Tick { active: Option<&'a str>, at_top: bool },
    Scroll { session: &'a str, at_top: bool },
    Unavailable { session: &'a str },
}

/// One transition function for the operation. Effects are returned for the caller to apply.
fn step(state: &mut JumpTopState, event: JumpTopEvent<'_>) -> JumpTopEffects {
    match event {
        JumpTopEvent::Press { session, active, at_start, has_more } => {
            if active != Some(session) {
                return JumpTopEffects::default();
            }
            if matches!(state, JumpTopState::Jumping { session: current } if current == session) {
                *state = JumpTopState::Halted { session: session.to_owned() };
                return JumpTopEffects { scroll_top: false, wake: true, cancel_read: true };
            }
            if has_more {
                *state = JumpTopState::Jumping { session: session.to_owned() };
                return JumpTopEffects { scroll_top: true, wake: true, cancel_read: false };
            }
            *state = JumpTopState::Idle;
            if at_start {
                JumpTopEffects::default()
            } else {
                JumpTopEffects { scroll_top: true, wake: true, cancel_read: false }
            }
        }
        JumpTopEvent::PageLanded { session, active, remaining } => {
            if !matches!(state, JumpTopState::Jumping { session: current } if current == session) {
                return JumpTopEffects::default();
            }
            if active != Some(session) {
                *state = JumpTopState::Idle;
                return JumpTopEffects { scroll_top: false, wake: true, cancel_read: false };
            }
            if remaining {
                JumpTopEffects { scroll_top: true, wake: true, cancel_read: false }
            } else {
                *state = JumpTopState::Idle;
                JumpTopEffects { scroll_top: true, wake: true, cancel_read: false }
            }
        }
        JumpTopEvent::Complete { session, active } => {
            if !matches!(state, JumpTopState::Jumping { session: current } if current == session) {
                return JumpTopEffects::default();
            }
            if active != Some(session) {
                *state = JumpTopState::Idle;
                return JumpTopEffects { scroll_top: false, wake: true, cancel_read: false };
            }
            *state = JumpTopState::Idle;
            JumpTopEffects { scroll_top: true, wake: true, cancel_read: false }
        }
        JumpTopEvent::Failed { session } => {
            if matches!(state, JumpTopState::Jumping { session: current } if current == session) {
                *state = JumpTopState::Halted { session: session.to_owned() };
                return JumpTopEffects { scroll_top: false, wake: true, cancel_read: false };
            }
            JumpTopEffects::default()
        }
        JumpTopEvent::Tick { active, at_top } => match state {
            JumpTopState::Jumping { session } if active != Some(session.as_str()) => {
                *state = JumpTopState::Idle;
                JumpTopEffects { scroll_top: false, wake: true, cancel_read: true }
            }
            JumpTopState::Halted { session } if active != Some(session.as_str()) || !at_top => {
                *state = JumpTopState::Idle;
                JumpTopEffects { scroll_top: false, wake: true, cancel_read: false }
            }
            _ => JumpTopEffects::default(),
        },
        JumpTopEvent::Scroll { session, at_top } => {
            if !at_top
                && matches!(state, JumpTopState::Halted { session: current } if current == session)
            {
                *state = JumpTopState::Idle;
                return JumpTopEffects { scroll_top: false, wake: true, cancel_read: false };
            }
            JumpTopEffects::default()
        }
        JumpTopEvent::Unavailable { session } => {
            if matches!(state, JumpTopState::Jumping { session: current } if current == session) {
                *state = JumpTopState::Idle;
                return JumpTopEffects { scroll_top: false, wake: true, cancel_read: false };
            }
            JumpTopEffects::default()
        }
    }
}

#[derive(Default)]
pub(crate) struct JumpTop {
    state: RefCell<JumpTopState>,
    /// Last reported top-of-scrollport state for the displayed timeline. A different session reads
    /// as at its top until its first report, so an empty session never shows the top arrow.
    at_top: RefCell<Option<(String, bool)>>,
    track: Tracked<()>,
}

impl JumpTop {
    fn run(&self, event: JumpTopEvent<'_>) -> (bool, JumpTopEffects) {
        let mut state = self.state.borrow_mut();
        let before = state.clone();
        let effects = step(&mut state, event);
        let changed = *state != before;
        drop(state);
        if changed {
            Tracked::touch(&self.track);
        }
        (changed, effects)
    }

    /// Whether `poll_pages` must keep running to drive an active load.
    pub(crate) fn active(&self) -> bool {
        matches!(*self.state.borrow(), JumpTopState::Jumping { .. })
    }

    /// The session whose operation state needs reconciliation, jumping or halted.
    pub(crate) fn tracked_session(&self) -> Option<String> {
        match &*self.state.borrow() {
            JumpTopState::Idle => None,
            JumpTopState::Jumping { session } | JumpTopState::Halted { session } => Some(session.clone()),
        }
    }

    /// Whether the operation still belongs to a session other than the routed `active` one, so
    /// `poll_pages` must run even on an otherwise idle frame to cancel or forget it.
    pub(crate) fn needs_tick(&self, active: Option<&str>) -> bool {
        match &*self.state.borrow() {
            JumpTopState::Idle => false,
            JumpTopState::Jumping { session } | JumpTopState::Halted { session } => active != Some(session.as_str()),
        }
    }

    pub(crate) fn jumping(&self, session: &str) -> bool {
        matches!(&*self.state.borrow(), JumpTopState::Jumping { session: current } if current == session)
    }

    pub(crate) fn jumping_to_start(&self, session: &str) -> bool {
        Tracked::token(&self.track).record();
        self.jumping(session)
    }

    pub(crate) fn halted(&self, session: &str) -> bool {
        matches!(&*self.state.borrow(), JumpTopState::Halted { session: current } if current == session)
    }

    pub(crate) fn at_top(&self, session: &str) -> bool {
        Tracked::token(&self.track).record();
        match &*self.at_top.borrow() {
            Some((id, at)) if id == session => *at,
            _ => true,
        }
    }

    pub(crate) fn set_at_top(&self, session: &str, at_top: bool) -> bool {
        let mut state = self.at_top.borrow_mut();
        let changed = state.as_ref().is_none_or(|(id, at)| id != session || *at != at_top);
        if changed {
            *state = Some((session.to_owned(), at_top));
        }
        drop(state);
        if changed {
            Tracked::touch(&self.track);
        }
        changed
    }
}

fn step_app(app: &App, event: JumpTopEvent<'_>) -> (bool, JumpTopEffects) {
    app.kernel.slots.untracked(&JUMP_TOP).run(event)
}

/// The routed session, not the held transcript shown while a new session opens.
fn active_session(app: &App) -> Option<String> {
    match &*Tracked::untracked(&app.route) {
        Route::Session { id, .. } => Some(id.clone()),
        _ => None,
    }
}

fn jump_top_more(app: &App, session: &str) -> bool {
    let pages = Tracked::untracked(&app.pages);
    pages.more_above(session)
        || Tracked::untracked(&app.transcripts)
            .get(session)
            .is_some_and(opencode_kit::model::Transcript::has_cold)
}

fn cancel_history_read(app: &mut App, session: &str, tx: &mut Tx) {
    let cursor = {
        let pages = Tracked::untracked(&app.pages);
        match pages.histories.get(pages.server(), session) {
            Some(History::Filling { cursor, .. } | History::Loading { cursor, .. }) => Some(cursor.clone()),
            _ => None,
        }
    };
    if let Some(sent) = cursor {
        app.step_history(session, HistoryEvent::Cancelled { sent: &sent }, tx);
    }
}

fn apply_jump_top(app: &mut App, session: Option<&str>, changed: bool, effects: JumpTopEffects, tx: &mut Tx) {
    if effects.cancel_read
        && let Some(session) = session
    {
        cancel_history_read(app, session, tx);
    }
    if effects.scroll_top
        && let Some(session) = session
    {
        tx.scroll_to_y(format!("scroll-{session}"), 0.0);
    }
    if effects.wake || changed {
        tx.wake_after(Duration::ZERO);
    }
}

impl App {
    pub(crate) fn jump_top_active(&self) -> bool {
        self.kernel.slots.untracked(&JUMP_TOP).active()
    }

    pub(crate) fn jump_top_needs_tick(&self, active: Option<&str>) -> bool {
        self.kernel.slots.untracked(&JUMP_TOP).needs_tick(active)
    }

    pub(crate) fn jump_top_jumping(&self, session: &str) -> bool {
        self.kernel.slots.untracked(&JUMP_TOP).jumping_to_start(session)
    }

    pub(crate) fn jump_top_halted(&self, session: &str) -> bool {
        self.kernel.slots.untracked(&JUMP_TOP).halted(session)
    }

    pub(crate) fn jump_top_at_top(&self, session: &str) -> bool {
        self.kernel.slots.untracked(&JUMP_TOP).at_top(session)
    }

    pub(crate) fn jump_top_toggle(&mut self, session: &str, tx: &mut Tx) {
        let active = active_session(self);
        let active_ref = active.as_deref();
        let has_more = jump_top_more(self, session);
        let empty = !has_more
            && Tracked::untracked(&self.transcripts)
                .get(session)
                .is_none_or(|t| t.messages.is_empty() && !t.has_cold());
        if active_ref != Some(session) || empty {
            return;
        }
        let at_start = Tracked::untracked(&self.timeline_fx.ends)
            .recall
            .scroll_offset(session)
            .is_none_or(|y| y <= 0.5);
        let (changed, effects) = step_app(
            self,
            JumpTopEvent::Press { session, active: active_ref, at_start, has_more },
        );
        apply_jump_top(self, Some(session), changed, effects, tx);
    }

    pub(crate) fn jump_top_landed(&mut self, session: &str, tx: &mut Tx) -> bool {
        let active = active_session(self);
        let remaining = jump_top_more(self, session);
        let (changed, effects) = step_app(
            self,
            JumpTopEvent::PageLanded { session, active: active.as_deref(), remaining },
        );
        apply_jump_top(self, Some(session), changed, effects, tx);
        changed
    }

    pub(crate) fn jump_top_failed(&mut self, session: &str, tx: &mut Tx) -> bool {
        let (changed, effects) = step_app(self, JumpTopEvent::Failed { session });
        apply_jump_top(self, None, changed, effects, tx);
        changed
    }

    pub(crate) fn poll_jump_top(&mut self, tx: &mut Tx) -> bool {
        let Some(session) = self.kernel.slots.untracked(&JUMP_TOP).tracked_session() else {
            return false;
        };
        let active = active_session(self);
        let at_top = self.kernel.slots.untracked(&JUMP_TOP).at_top(&session);
        let (changed, effects) = step_app(
            self,
            JumpTopEvent::Tick { active: active.as_deref(), at_top },
        );
        apply_jump_top(self, Some(&session), changed, effects, tx);
        if changed || effects.wake {
            return true;
        }
        if !self.kernel.slots.untracked(&JUMP_TOP).jumping(&session) || active.as_deref() != Some(session.as_str()) {
            return false;
        }
        if !jump_top_more(self, &session) {
            let (changed, effects) = step_app(
                self,
                JumpTopEvent::Complete { session: &session, active: active.as_deref() },
            );
            apply_jump_top(self, Some(&session), changed, effects, tx);
            return changed || effects.wake;
        }
        let has_pool = self.pages.pool.is_some();
        let requested = self.read_older(&session, tx);
        if !requested && !has_pool {
            let (changed, effects) = step_app(self, JumpTopEvent::Unavailable { session: &session });
            apply_jump_top(self, Some(&session), changed, effects, tx);
            return changed || effects.wake;
        }
        false
    }

    pub(crate) fn jump_top_scroll_top(&mut self, session: &str, at_top: bool) -> bool {
        let at_changed = self.kernel.slots.untracked(&JUMP_TOP).set_at_top(session, at_top);
        let (state_changed, effects) = step_app(self, JumpTopEvent::Scroll { session, at_top });
        at_changed || state_changed || effects.wake
    }
}
