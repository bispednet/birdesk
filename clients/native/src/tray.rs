use crate::client::translate;
#[cfg(windows)]
use crate::ipc::Data;
use base::config::keys;
#[cfg(windows)]
use hbb_common::tokio;
use hbb_common::{allow_err, log};
use std::sync::{Arc, Mutex};
#[cfg(windows)]
use std::time::Duration;

#[cfg(windows)]
mod status;
#[cfg(windows)]
use status::TrayStatus;

#[cfg(windows)]
pub(crate) fn ensure_windows_tray() {
    use crate::platform::windows;
    if windows::is_tray_running_in_session()
        || hbb_common::config::is_outgoing_only()
        || crate::ui_interface::get_builtin_option(keys::OPTION_HIDE_TRAY) == "Y"
    {
        return;
    }
    let startup = windows::birdesk_autostart_state();
    if status::show_for_installation(startup.as_deref().ok(), windows::is_self_service_running()) {
        // Repair can be requested from a portable copy. Always reopen the
        // installed edition, using the existing interactive desktop session.
        let (_, _, _, exe) = windows::get_install_info();
        allow_err!(windows::run_exe_in_cur_session(&exe, vec!["--tray"], false));
    }
}

#[cfg(windows)]
fn confirm_service_removal() -> bool {
    use crate::platform::windows::wide_string;
    use winapi::um::winuser::{MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO};
    let title = wide_string(status::product(crate::birdesk_policy::LITE));
    let text = wide_string(&translate("tray_remove_service_confirm".into()));
    let result = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2,
        )
    };
    result == IDYES
}

pub fn start_tray() {
    if crate::ui_interface::get_builtin_option(keys::OPTION_HIDE_TRAY) == "Y" {
        #[cfg(not(target_os = "macos"))]
        {
            return;
        }
    }

    #[cfg(target_os = "linux")]
    crate::server::check_zombie();

    allow_err!(make_tray());
}

fn make_tray() -> hbb_common::ResultType<()> {
    // https://github.com/tauri-apps/tray-icon/blob/dev/examples/tao.rs
    use hbb_common::anyhow::Context;
    use tao::event_loop::{ControlFlow, EventLoopBuilder};
    use tray_icon::{
        menu::{Menu, MenuEvent, MenuItem},
        TrayIcon, TrayIconBuilder, TrayIconEvent as TrayEvent,
    };

    // Duplicated tray icons kept piling up through the blind spots of
    // `check_process("--tray", ..)`. https://github.com/rustdesk/rustdesk/issues/15689
    #[cfg(windows)]
    if !crate::platform::windows::try_lock_tray_single_instance() {
        log::info!("Another tray process is already running in this session, exit");
        return Ok(());
    }

    let icon;
    #[cfg(target_os = "macos")]
    {
        icon = include_bytes!("../res/mac-tray-dark-x2.png"); // use as template, so color is not important
    }
    #[cfg(not(target_os = "macos"))]
    {
        icon = include_bytes!("../res/tray-icon.ico");
    }

    let (icon_rgba, icon_width, icon_height) = {
        let image = match load_icon_from_asset() {
            Some(image) => image,
            None => image::load_from_memory(icon).context("Failed to open icon path")?,
        }
        .into_rgba8();
        let (width, height) = image.dimensions();
        let rgba = image.into_raw();
        (rgba, width, height)
    };
    let icon = tray_icon::Icon::from_rgba(icon_rgba, icon_width, icon_height)
        .context("Failed to open icon")?;

    let mut event_loop = EventLoopBuilder::new().build();

    let tray_menu = Menu::new();
    let hide_stop_service =
        crate::ui_interface::get_builtin_option(keys::OPTION_HIDE_STOP_SERVICE) == "Y";
    #[cfg(windows)]
    let open = format!("Open {{{}}}", status::product(crate::birdesk_policy::LITE));
    #[cfg(not(windows))]
    let open = "Open".to_owned();
    let quit_i = if !hide_stop_service {
        let action = if cfg!(windows) {
            "Remove Windows service…"
        } else {
            "Stop service"
        };
        Some(MenuItem::new(translate(action.into()), true, None))
    } else {
        None
    };
    let open_i = MenuItem::new(translate(open), true, None);
    if let Some(quit_i) = &quit_i {
        tray_menu.append_items(&[&open_i, quit_i]).ok();
    } else {
        tray_menu.append_items(&[&open_i]).ok();
    }
    #[cfg(windows)]
    let initial_tooltip = TrayStatus {
        running: crate::platform::is_self_service_running(),
        sessions: 0,
    }
    .tooltip(crate::birdesk_policy::LITE, translate);
    #[cfg(not(windows))]
    let initial_tooltip = format!(
        "{} {}",
        crate::get_app_name(),
        translate("Service is running".to_owned()),
    );
    let mut _tray_icon: Arc<Mutex<Option<TrayIcon>>> = Default::default();

    let menu_channel = MenuEvent::receiver();
    let tray_channel = TrayEvent::receiver();
    #[cfg(windows)]
    let (ipc_sender, ipc_receiver) = std::sync::mpsc::channel::<TrayStatus>();

    let open_func = move || {
        if cfg!(not(feature = "flutter")) {
            crate::run_me::<&str>(vec![]).ok();
            return;
        }
        #[cfg(target_os = "macos")]
        crate::platform::macos::handle_application_should_open_untitled_file();
        #[cfg(target_os = "windows")]
        {
            // The Windows runner restores the existing main window for a
            // launch with no arguments, or starts this edition if it closed.
            allow_err!(crate::run_me::<&str>(vec![]));
        }
        #[cfg(target_os = "linux")]
        {
            // Do not use "xdg-open", it won't read the config.
            if crate::dbus::invoke_new_connection(crate::get_uri_prefix()).is_err() {
                if let Ok(task) = crate::run_me::<&str>(vec![]) {
                    crate::server::CHILD_PROCESS.lock().unwrap().push(task);
                }
            }
        }
    };

    #[cfg(windows)]
    std::thread::spawn(move || {
        start_query_session_count(ipc_sender);
    });
    #[cfg(windows)]
    let mut last_click: Option<std::time::Instant> = None;
    #[cfg(target_os = "macos")]
    {
        use tao::platform::macos::EventLoopExtMacOS;
        event_loop.set_activation_policy(tao::platform::macos::ActivationPolicy::Accessory);
    }
    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::WaitUntil(
            std::time::Instant::now() + std::time::Duration::from_millis(100),
        );

        if let tao::event::Event::NewEvents(tao::event::StartCause::Init) = event {
            // for fixing https://github.com/rustdesk/rustdesk/discussions/10210#discussioncomment-14600745
            // so we start tray, but not to show it
            if crate::ui_interface::get_builtin_option(keys::OPTION_HIDE_TRAY) == "Y" {
                return;
            }
            // We create the icon once the event loop is actually running
            // to prevent issues like https://github.com/tauri-apps/tray-icon/issues/90
            let mut builder = TrayIconBuilder::new()
                .with_id(crate::get_app_name().to_lowercase())
                .with_menu(Box::new(tray_menu.clone()))
                .with_tooltip(initial_tooltip.clone())
                .with_icon(icon.clone());
            #[cfg(target_os = "macos")]
            {
                builder = builder.with_icon_as_template(true);
            }
            #[cfg(target_os = "windows")]
            {
                // Required since tray-icon 0.17
                // Fixes #15215, #15222, #15410
                builder = builder.with_menu_on_left_click(false);
            }
            let tray = builder.build();
            match tray {
                Ok(tray) => _tray_icon = Arc::new(Mutex::new(Some(tray))),
                Err(err) => {
                    log::error!("Failed to create tray icon: {}", err);
                    #[cfg(windows)]
                    {
                        // Do not keep the mutex without an icon. Reopening the
                        // app or using Repair can retry the failed registration.
                        *control_flow = ControlFlow::Exit;
                        return;
                    }
                }
            };

            // We have to request a redraw here to have the icon actually show up.
            // Tao only exposes a redraw method on the Window so we use core-foundation directly.
            #[cfg(target_os = "macos")]
            unsafe {
                use core_foundation::runloop::{CFRunLoopGetMain, CFRunLoopWakeUp};

                let rl = CFRunLoopGetMain();
                CFRunLoopWakeUp(rl);
            }
        }

        if let Ok(event) = menu_channel.try_recv() {
            if let Some(quit_i) = &quit_i {
                if event.id == quit_i.id() {
                    #[cfg(windows)]
                    if !confirm_service_removal() {
                        return;
                    }
                    // Remove the icon first: on success `uninstall_service()` ends
                    // this process with `std::process::exit`, which skips the
                    // destructor that would remove it, leaving a ghost icon behind.
                    #[cfg(windows)]
                    let _ = _tray_icon
                        .lock()
                        .unwrap()
                        .as_mut()
                        .map(|t| t.set_visible(false));
                    if !crate::platform::uninstall_service(false, false) {
                        *control_flow = ControlFlow::Exit;
                    }
                    // Still alive, so stopping the service failed or was cancelled
                    // in the UAC prompt. Show the icon again.
                    #[cfg(windows)]
                    let _ = _tray_icon
                        .lock()
                        .unwrap()
                        .as_mut()
                        .map(|t| t.set_visible(true));
                } else if event.id == open_i.id() {
                    open_func();
                }
            } else if event.id == open_i.id() {
                open_func();
            }
        }

        if let Ok(_event) = tray_channel.try_recv() {
            #[cfg(target_os = "windows")]
            match _event {
                TrayEvent::Click {
                    button,
                    button_state,
                    ..
                } => {
                    if button == tray_icon::MouseButton::Left
                        && button_state == tray_icon::MouseButtonState::Up
                    {
                        if last_click.is_some_and(|last| last.elapsed() < Duration::from_secs(1)) {
                            return;
                        }
                        open_func();
                        last_click = Some(std::time::Instant::now());
                    }
                }
                _ => {}
            }
        }

        #[cfg(windows)]
        if let Ok(status) = ipc_receiver.try_recv() {
            if let Some(tray) = _tray_icon.lock().unwrap().as_mut() {
                let tooltip = status.tooltip(crate::birdesk_policy::LITE, translate);
                allow_err!(tray.set_tooltip(Some(tooltip)));
            }
        }
    });
}

#[cfg(windows)]
#[tokio::main(flavor = "current_thread")]
async fn start_query_session_count(sender: std::sync::mpsc::Sender<TrayStatus>) {
    let mut previous = None;
    let mut report = |sessions| {
        let status = TrayStatus {
            running: crate::platform::is_self_service_running(),
            sessions,
        };
        if previous != Some(status) {
            previous = Some(status);
            let _ = sender.send(status);
        }
    };
    loop {
        if let Ok(mut c) = crate::ipc::connect(1000, "").await {
            let mut timer = crate::rustdesk_interval(tokio::time::interval(Duration::from_secs(1)));
            let mut last_count = 0;
            loop {
                tokio::select! {
                    res = c.next() => {
                        match res {
                            Err(err) => {
                                log::error!("ipc connection closed: {}", err);
                                break;
                            }

                            Ok(Some(Data::ControlledSessionCount(count))) => {
                                if count != last_count {
                                    last_count = count;
                                    report(count);
                                }
                            }
                            _ => {}
                        }
                    }

                    _ = timer.tick() => {
                        report(last_count);
                        if c.send(&Data::ControlledSessionCount(0)).await.is_err() {
                            break;
                        }
                    }
                }
            }
        }
        // Drop stale counts on disconnect, including during a service restart.
        report(0);
        hbb_common::sleep(1.).await;
    }
}

fn load_icon_from_asset() -> Option<image::DynamicImage> {
    let Some(path) = std::env::current_exe().map_or(None, |x| x.parent().map(|x| x.to_path_buf()))
    else {
        return None;
    };
    #[cfg(target_os = "macos")]
    let path = path.join("../Frameworks/App.framework/Resources/flutter_assets/assets/icon.png");
    #[cfg(windows)]
    let path = path.join(r"data\flutter_assets\assets\icon.png");
    #[cfg(target_os = "linux")]
    let path = path.join(r"data/flutter_assets/assets/icon.png");
    if path.exists() {
        if let Ok(image) = image::open(path) {
            return Some(image);
        }
    }
    None
}
