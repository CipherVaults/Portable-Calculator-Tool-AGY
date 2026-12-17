//! Static host contracts. A capability query never executes a host command.
use crate::ApiError;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Host {
    NativeDesktop,
    BrowserPwa,
    SingleFile,
    NativeMobile,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Capability {
    #[serde(
        alias = "open_mini_window",
        alias = "open_new_mini_window",
        alias = "close_mini_window"
    )]
    MiniWindows,
    #[serde(
        alias = "set_always_on_top",
        alias = "window_minimize",
        alias = "window_toggle_maximize",
        alias = "window_is_maximized",
        alias = "window_close",
        alias = "window_start_dragging",
        alias = "window_resize_mini"
    )]
    WindowChrome,
    #[serde(alias = "appkey_set_enabled", alias = "appkey_status")]
    OsCalcKey,
    WorkerCancellation,
    ScientificMath,
    Geometry,
    Graph3d,
    OfflineManual,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Request {
    #[serde(default)]
    host: Option<Host>,
    #[serde(default, alias = "command")]
    capability: Option<Capability>,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    layout_classes: &'static [&'static str],
    mini_windows: &'static str,
    window_chrome: &'static str,
    os_calc_key: &'static str,
    worker_cancellation: &'static str,
    scientific_math: &'static str,
    geometry: &'static str,
    graph3d: &'static str,
    offline_manual: &'static str,
}

impl Host {
    const fn profile(self) -> Profile {
        let desktop = match self {
            Self::NativeDesktop => "available",
            _ => "unavailable",
        };
        let math = match self {
            Self::NativeMobile => "preview",
            _ => "available",
        };
        Profile {
            layout_classes: match self {
                Self::NativeDesktop => &["desktop"],
                Self::NativeMobile => &["tablet", "phone"],
                Self::BrowserPwa | Self::SingleFile => &["desktop", "tablet", "phone"],
            },
            mini_windows: desktop,
            window_chrome: desktop,
            os_calc_key: desktop,
            worker_cancellation: match self {
                Self::BrowserPwa => "available",
                // A file host may fall back to direct WASM if Blob workers are blocked.
                Self::SingleFile => "preview",
                Self::NativeDesktop | Self::NativeMobile => "unavailable",
            },
            scientific_math: math,
            geometry: math,
            graph3d: math,
            offline_manual: math,
        }
    }
}

#[derive(Debug, Default)]
pub(super) struct Profiles;

impl Serialize for Profiles {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut map = serializer.serialize_map(Some(4))?;
        for (key, host) in [
            ("native_desktop", Host::NativeDesktop),
            ("browser_pwa", Host::BrowserPwa),
            ("single_file", Host::SingleFile),
            ("native_mobile", Host::NativeMobile),
        ] {
            map.serialize_entry(key, &host.profile())?;
        }
        map.end()
    }
}

pub(super) fn check(request: Request) -> Result<(), ApiError> {
    let Some(capability) = request.capability else {
        return Ok(());
    };
    let profile = request
        .host
        .ok_or_else(|| {
            ApiError::new(
                "invalid_request",
                Some("host".into()),
                "Supply a host when querying a capability.",
            )
        })?
        .profile();
    let status = match capability {
        Capability::MiniWindows => profile.mini_windows,
        Capability::WindowChrome => profile.window_chrome,
        Capability::OsCalcKey => profile.os_calc_key,
        Capability::WorkerCancellation => profile.worker_cancellation,
        Capability::ScientificMath => profile.scientific_math,
        Capability::Geometry => profile.geometry,
        Capability::Graph3d => profile.graph3d,
        Capability::OfflineManual => profile.offline_manual,
    };
    if status == "unavailable" {
        let e = ApiError::UNSUPPORTED_PLATFORM;
        return Err(ApiError::new(e.code, Some("host".into()), e.message));
    }
    Ok(())
}
