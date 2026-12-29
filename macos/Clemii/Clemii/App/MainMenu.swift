import AppKit

/// Shows the clemii windows the menus open. The app delegate answers these through the
/// responder chain.
@MainActor
@objc protocol ClemiiMenuActions {
    func showSettingsFromMenu(_ sender: Any?)
    func showKeyboardShortcutsFromMenu(_ sender: Any?)
}

/// The standard menus macOS shows while a clemii window has the Dock icon. Without them ⌘W, ⌘M,
/// ⌘Q and the Edit shortcuts do nothing in clemii's windows. `DockPresence` installs them only
/// with the Dock icon, so ⌘Q in a panel such as the composer never quits clemii. Every key
/// comes from `ClemiiShortcuts`.
@MainActor
enum MainMenu {
    static func install() {
        NSApp.mainMenu = menu
        NSApp.windowsMenu = windowsMenu
        NSApp.helpMenu = helpMenu
    }

    static func remove() {
        NSApp.mainMenu = nil
    }

    private static let built = build()
    private static var windowsMenu: NSMenu { built.windows }
    private static var helpMenu: NSMenu { built.help }
    static var menu: NSMenu { built.menu }

    /// A fresh set of clemii's menus. `install()` uses one; tests walk a new one that is
    /// never installed, so it holds exactly what clemii builds and none of the items AppKit
    /// adds to the installed Window menu (window tiling: Fill, Center, Return to Previous
    /// Size, on macOS 26).
    static func build() -> (menu: NSMenu, windows: NSMenu, help: NSMenu) {
        let windows = windowMenu()
        let help = makeHelpMenu()
        let menu = NSMenu()
        menu.addItem(submenu(appMenu()))
        menu.addItem(submenu(editMenu()))
        menu.addItem(submenu(windows))
        menu.addItem(submenu(help))
        return (menu, windows, help)
    }

    /// The menu item built for a registered shortcut, if the menus have one.
    static func item(for id: ShortcutID) -> NSMenuItem? {
        func find(in menu: NSMenu) -> NSMenuItem? {
            for item in menu.items {
                if item.identifier == ClemiiShortcuts.menuItemIdentifier(id) { return item }
                if let submenu = item.submenu, let found = find(in: submenu) { return found }
            }
            return nil
        }
        return find(in: menu)
    }

    private static func appMenu() -> NSMenu {
        let menu = NSMenu(title: "clemii")
        menu.addItem(withTitle: "About clemii", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(ClemiiShortcuts.menuItem(.settings, title: "Settings…", action: #selector(ClemiiMenuActions.showSettingsFromMenu(_:))))
        menu.addItem(.separator())
        menu.addItem(ClemiiShortcuts.menuItem(.hide, title: "Hide clemii", action: #selector(NSApplication.hide(_:))))
        menu.addItem(ClemiiShortcuts.menuItem(.hideOthers, title: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:))))
        menu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(ClemiiShortcuts.menuItem(.quit, title: "Quit clemii", action: #selector(NSApplication.terminate(_:))))
        return menu
    }

    private static func editMenu() -> NSMenu {
        let menu = NSMenu(title: "Edit")
        menu.addItem(ClemiiShortcuts.menuItem(.undo, title: "Undo", action: Selector(("undo:"))))
        menu.addItem(ClemiiShortcuts.menuItem(.redo, title: "Redo", action: Selector(("redo:"))))
        menu.addItem(.separator())
        menu.addItem(ClemiiShortcuts.menuItem(.cut, title: "Cut", action: #selector(NSText.cut(_:))))
        menu.addItem(ClemiiShortcuts.menuItem(.copy, title: "Copy", action: #selector(NSText.copy(_:))))
        menu.addItem(ClemiiShortcuts.menuItem(.paste, title: "Paste", action: #selector(NSText.paste(_:))))
        menu.addItem(ClemiiShortcuts.menuItem(.selectAll, title: "Select All", action: #selector(NSText.selectAll(_:))))
        menu.addItem(.separator())
        let find = ClemiiShortcuts.menuItem(.find, title: "Find…", action: #selector(NSResponder.performTextFinderAction(_:)))
        find.tag = NSTextFinder.Action.showFindInterface.rawValue
        menu.addItem(find)
        return menu
    }

    private static func windowMenu() -> NSMenu {
        let menu = NSMenu(title: "Window")
        menu.addItem(ClemiiShortcuts.menuItem(.minimize, title: "Minimize", action: #selector(NSWindow.performMiniaturize(_:))))
        menu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        menu.addItem(ClemiiShortcuts.menuItem(.closeWindow, title: "Close", action: #selector(NSWindow.performClose(_:))))
        menu.addItem(.separator())
        menu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        return menu
    }

    private static func makeHelpMenu() -> NSMenu {
        let menu = NSMenu(title: "Help")
        // ⌘/ on a US layout. AppKit adapts it to the keyboard layout like every menu key
        // (⌘ß on German, where "/" needs Shift), and the shortcut list shows the adapted key.
        menu.addItem(ClemiiShortcuts.menuItem(.keyboardShortcuts, title: "Keyboard Shortcuts",
                                              action: #selector(ClemiiMenuActions.showKeyboardShortcutsFromMenu(_:))))
        return menu
    }

    private static func submenu(_ menu: NSMenu) -> NSMenuItem {
        let item = NSMenuItem(title: menu.title, action: nil, keyEquivalent: "")
        item.submenu = menu
        return item
    }
}
