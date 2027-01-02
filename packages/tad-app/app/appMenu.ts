import * as updater from "./updater";
import * as appWindow from "./appWindow";
import * as quickStart from "./quickStart";
import electron, {
  MenuItem,
  BaseWindow,
  BrowserWindow,
  KeyboardEvent,
  MenuItemConstructorOptions,
} from "electron";

const Menu = electron.Menu;
const isDarwin = process.platform === "darwin";
let appMenu: electron.Menu | null = null;
// Menu click handlers receive a BaseWindow; all of Tad's windows are
// BrowserWindows:
const asBrowserWindow = (
  win: BaseWindow | undefined
): BrowserWindow | undefined =>
  win instanceof BrowserWindow ? win : undefined;

const separatorMenuItem: MenuItemConstructorOptions = {
  type: "separator",
};

const aboutTadMenuItem = () => {
  return {
    label: "About Tad",
    role: "about",
  };
};

const checkForUpdateMenuItem = (): MenuItemConstructorOptions => {
  return {
    label: "Check for Updates…",
    click: updater.checkForUpdates as any,
  };
};

/** Check for Updates at Launch: once a day, quietly (updater.ts). */
const checkAtLaunchMenuItem = (): MenuItemConstructorOptions => ({
  label: "Check for Updates at Launch",
  type: "checkbox",
  checked: updater.readSettings().checkAtLaunch,
  click: (item: MenuItem) => updater.setCheckAtLaunch(item.checked),
});

const ISSUES_URL = "https://github.com/antonycourtney/tad/issues";

export const createMenu = () => {
  const fileSubmenu: MenuItemConstructorOptions[] = [
    {
      label: "New Tad Window",
      accelerator: "CmdOrCtrl+N",
      click: (item: MenuItem, focusedWindow: BaseWindow | undefined) => {
        appWindow.newWindow(asBrowserWindow(focusedWindow));
      },
    },

    {
      label: "Open File...",
      accelerator: "CmdOrCtrl+O",
      click: (item: MenuItem, focusedWindow: BaseWindow | undefined) => {
        appWindow.openDialog("openFile", asBrowserWindow(focusedWindow));
      },
    },
    {
      label: "Open Directory...",
      accelerator: "CmdOrCtrl+O",
      click: (item: MenuItem, focusedWindow: BaseWindow | undefined) => {
        appWindow.openDialog("openDirectory", asBrowserWindow(focusedWindow));
      },
    },
    {
      label: "Open Location...",
      accelerator: "CmdOrCtrl+L",
      click: (item: MenuItem, focusedWindow: BaseWindow | undefined) => {
        appWindow.openLocationDialog(asBrowserWindow(focusedWindow));
      },
    },

    separatorMenuItem,
    {
      label: "Save As...",
      accelerator: "Shift+CmdOrCtrl+S",
      click: (
        item: MenuItem,
        focusedWindow: BaseWindow | undefined,
        event: KeyboardEvent
      ) => {
        appWindow.saveAsDialog();
      },
    },
    {
      label: "Export...",
      click: (
        item: MenuItem,
        focusedWindow: BaseWindow | undefined,
        event: KeyboardEvent
      ) => {
        const win = asBrowserWindow(focusedWindow);
        if (win) {
          appWindow.beginExport(win);
        }
      },
    },

    /*
    {
      label: "Export Filtered CSV...",
      click: (
        item: MenuItem,
        focusedWindow: BaseWindow | undefined,
        event: KeyboardEvent
      ) => {
        if (focusedWindow) {
          appWindow.exportFiltered(focusedWindow);
        }
      },
    },
*/
  ];

  if (!isDarwin) {
    fileSubmenu.push(separatorMenuItem);
    fileSubmenu.push({
      role: "quit",
    });
  }

  // Undo and Redo go to the window, which undoes a change to the view, or
  // in a text field, the field's last edit:
  const sendToWindow = (channel: string) => (
    item: MenuItem,
    focusedWindow: BaseWindow | undefined
  ) => {
    asBrowserWindow(focusedWindow)?.webContents.send(channel);
  };
  const editSubmenu: MenuItemConstructorOptions[] = [
    { label: "Undo", accelerator: "CmdOrCtrl+Z", click: sendToWindow("edit-undo") },
    { label: "Redo", accelerator: "Shift+CmdOrCtrl+Z", click: sendToWindow("edit-redo") },
    { type: "separator" },
    { label: "Cut", accelerator: "CmdOrCtrl+X", role: "cut" },
    { label: "Copy", accelerator: "CmdOrCtrl+C", role: "copy" },
    // The grid's selection with its columns' titles (#232):
    { label: "Copy with Headers", accelerator: "Shift+CmdOrCtrl+C", click: sendToWindow("edit-copy-with-headers") },
    { label: "Paste", accelerator: "CmdOrCtrl+V", role: "paste" },
  ];
  const viewSubmenu: MenuItemConstructorOptions[] = [
    // Read the file again, keeping the view (#212):
    { label: "Reload", accelerator: "CmdOrCtrl+R", click: sendToWindow("reload-table") },
    { type: "separator" },
    { label: "Zoom Reset", accelerator: "CmdOrCtrl+0", role: "resetZoom" },
    { label: "Zoom In", accelerator: "CmdOrCtrl+Plus", role: "zoomIn" },
    { label: "Zoom Out", accelerator: "CmdOrCtrl+-", role: "zoomOut" },
  ];
  const debugSubmenu: MenuItemConstructorOptions[] = [
    {
      role: "toggleDevTools",
    },
    {
      label: "Show Hidden Columns",
      type: "checkbox",
      click: (
        item: MenuItem,
        focusedWindow: BaseWindow | undefined,
        event: KeyboardEvent
      ) => {
        console.log("show hidden...: ", item);
        asBrowserWindow(focusedWindow)?.webContents.send(
          "set-show-hidden-cols",
          item.checked
        );
      },
    },
  ];
  let helpSubmenu: MenuItemConstructorOptions[] = [
    {
      label: "Quick Start Guide",
      click: (
        item: MenuItem,
        focusedWindow: BaseWindow | undefined,
        event: KeyboardEvent
      ) => {
        quickStart.showQuickStart();
      },
    },
    {
      // An issue on GitHub, not email (#63):
      label: "Report a Problem or Suggest a Feature…",
      click: () => {
        electron.shell.openExternal(ISSUES_URL);
      },
    },
  ];
  if (!isDarwin) {
    // On macOS these are in the Tad menu (#72, #258):
    helpSubmenu.push(
      separatorMenuItem,
      checkForUpdateMenuItem(),
      checkAtLaunchMenuItem(),
      aboutTadMenuItem() as MenuItemConstructorOptions
    );
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: "File",
      submenu: fileSubmenu,
    },
    {
      label: "Edit",
      submenu: editSubmenu,
    },
    {
      label: "View",
      submenu: viewSubmenu,
    },
  ];

  if (process.env.NODE_ENV === "development") {
    template.push({
      label: "Debug",
      submenu: debugSubmenu as any,
    });
  }

  template.push({
    label: "Help",
    submenu: helpSubmenu,
  });

  if (isDarwin) {
    template.unshift({
      label: "Tad",
      // ignored on Mac OS; comes from plist
      submenu: [
        aboutTadMenuItem(),
        checkForUpdateMenuItem(),
        checkAtLaunchMenuItem(),
        separatorMenuItem,
        { role: "services" },
        separatorMenuItem,
        // ⌘H and the rest (#122):
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        separatorMenuItem,
        {
          role: "quit",
        },
      ] as any,
    });
  }

  let oldMenu = appMenu;
  appMenu = Menu.buildFromTemplate(template as any);
  Menu.setApplicationMenu(appMenu);
};
