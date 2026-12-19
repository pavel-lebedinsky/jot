//! The Dock icon's menu (right-click or long-press the icon), with
//! "New Window".
//!
//! macOS asks the application delegate for this menu through
//! `applicationDockMenu:`. Tauri does not expose that, so we add the method
//! to the delegate's class at startup. This is the only module that uses
//! `unsafe`: each block is a plain AppKit call documented below.
#![allow(unsafe_code)]

use std::{cell::RefCell, ffi::CStr, ptr, sync::OnceLock};

use objc2::{
    MainThreadMarker, MainThreadOnly, define_class, ffi, msg_send,
    rc::Retained,
    runtime::{AnyObject, Imp, NSObject, Sel},
    sel,
};
use objc2_app_kit::{NSApplication, NSMenu, NSMenuItem};
use objc2_foundation::NSString;
use tauri::AppHandle;

use crate::windows;

static APP: OnceLock<AppHandle> = OnceLock::new();

thread_local! {
    /// AppKit holds menu targets weakly, so the menu and its target live here.
    static DOCK_MENU: RefCell<Option<(Retained<NSMenu>, Retained<DockMenuTarget>)>> =
        const { RefCell::new(None) };
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and this class adds
    // no instance variables or Drop logic.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "JotDockMenuTarget"]
    struct DockMenuTarget;

    impl DockMenuTarget {
        // SAFETY: the signature matches an AppKit menu action (`- (void)x:(id)sender`).
        #[unsafe(method(newWindow:))]
        fn new_window(&self, _sender: Option<&AnyObject>) {
            if let Some(app) = APP.get().cloned() {
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = windows::new_window(&app) {
                        log::error!("cannot open a new window from the Dock: {err}");
                    }
                });
            }
        }
    }
);

/// `- (NSMenu *)applicationDockMenu:(NSApplication *)sender`
extern "C-unwind" fn application_dock_menu(
    _this: &AnyObject,
    _cmd: Sel,
    _sender: &AnyObject,
) -> *mut NSMenu {
    DOCK_MENU.with(|menu| {
        menu.borrow().as_ref().map_or(ptr::null_mut(), |(menu, _)| {
            Retained::as_ptr(menu).cast_mut()
        })
    })
}

/// Installs the Dock menu. Must run on the main thread after the app has
/// launched (Tauri's `setup` hook).
pub fn install(app: &AppHandle) {
    let Some(mtm) = MainThreadMarker::new() else {
        log::error!("the Dock menu must be installed on the main thread");
        return;
    };
    let _ = APP.set(app.clone());

    // SAFETY: `init` on a freshly allocated NSObject subclass.
    let target: Retained<DockMenuTarget> = unsafe { msg_send![DockMenuTarget::alloc(mtm), init] };
    let menu = NSMenu::new(mtm);
    // SAFETY: a standard menu item initialiser with a valid selector that
    // `target` implements.
    let item = unsafe {
        NSMenuItem::initWithTitle_action_keyEquivalent(
            NSMenuItem::alloc(mtm),
            &NSString::from_str("New Window"),
            Some(sel!(newWindow:)),
            &NSString::from_str(""),
        )
    };
    // SAFETY: `target` is kept alive in DOCK_MENU for the life of the app.
    unsafe { item.setTarget(Some(&target)) };
    menu.addItem(&item);
    DOCK_MENU.with(|slot| *slot.borrow_mut() = Some((menu, target)));

    let application = NSApplication::sharedApplication(mtm);
    let Some(delegate) = application.delegate() else {
        log::error!("no application delegate; the Dock menu is unavailable");
        return;
    };
    let class = AsRef::<AnyObject>::as_ref(&*delegate).class();
    let types: &CStr = c"@@:@";
    // SAFETY: `application_dock_menu` has exactly the C signature described
    // by `types` (returns an object, takes self, _cmd and one object), and
    // class_addMethod only adds the method if the class lacks it.
    let added = unsafe {
        let imp: Imp = std::mem::transmute::<
            extern "C-unwind" fn(&AnyObject, Sel, &AnyObject) -> *mut NSMenu,
            Imp,
        >(application_dock_menu);
        ffi::class_addMethod(
            ptr::from_ref(class).cast_mut(),
            sel!(applicationDockMenu:),
            imp,
            types.as_ptr(),
        )
    };
    if added.as_bool() {
        log::info!("Dock menu installed");
    } else {
        log::warn!("the app delegate already provides a Dock menu; not replacing it");
    }
}
