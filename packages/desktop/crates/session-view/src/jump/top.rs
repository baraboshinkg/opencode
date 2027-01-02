//! Top arrow: loads older native cursor pages back to the first message of the displayed session.
//! Uses the approved V1 top-arrow styling (32×28 rounded square, 92% base fill, raised shadow, a
//! 16 pt arrow turned upward) with a native tooltip and button label.
use rune::{Anim, El, Icon, Tx, el, icon, row};

use crate::focus::FocusExt;
use crate::palette::{Elevate as _, Pal};
use crate::style::turn_icon;
use crate::TimelineHost;

static ARROW_UP: Icon = Icon {
    name: "jump-top-arrow", view: 16.0,
    body: r#"<path d="M12.3333 8.66665L8 13L3.66667 8.66665M8 12.6667V2.83332" stroke="currentColor" stroke-linecap="square"/>"#,
};

/// The floating top arrow over the timeline's top edge, under the stationary session header.
pub(super) fn overlay<S: TimelineHost>(s: &S, p: &Pal, id: &str, top: f32) -> Option<El> {
    if !s.top_arrow_shown(id) {
        return None;
    }
    let jumping = s.jumping_to_start(id);
    let label = if jumping {
        opencode_i18n::t!("rune.session.stopJumpToStart")
    } else {
        opencode_i18n::t!("rune.session.jumpToStart")
    };
    let session = id.to_owned();
    let button = el()
        .key("jump-top")
        .role("button")
        .label_static(label)
        .help(label.to_owned())
        .size(32.0, 28.0)
        .radius(8.0)
        .center()
        .fill(if p.forced { p.bg_base } else { p.bg_base.alpha(0.92) })
        .focus_default(p)
        .hover(p.hover)
        .press(p.pressed)
        .hover_motion(Anim::INSTANT, Anim::INSTANT)
        .child(turn_icon(icon(&ARROW_UP, 16.0).color(p.text), std::f32::consts::PI))
        .on_press(move |s: &mut S, tx: &mut Tx| s.toggle_jump_to_start(&session, tx));
    let button = if p.forced {
        button.border(1.0, p.border)
    } else {
        button.elevate(p.raised)
    };
    Some(
        row()
            .key("jump-top-lane")
            .pin(Some(0.0), Some(top.max(0.0) + 12.0), Some(0.0), None)
            .center()
            .child(button),
    )
}
