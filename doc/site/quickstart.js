/*
 * The Quick Start's script (quickstart.html): in the app, links open in the
 * browser, and the example and the command line setup come from the app. On
 * the website it does nothing. (In a file of its own, for the page's
 * Content-Security-Policy.)
 */
(function () {
  if (typeof require !== "function") {
    return;
  }
  var electron;
  try {
    electron = require("electron");
  } catch (e) {
    return;
  }
  document.body.classList.add("in-app");
  document.addEventListener("click", function (event) {
    var a = event.target.closest && event.target.closest("a[href]");
    if (a && /^(https?|mailto):/.test(a.getAttribute("href"))) {
      event.preventDefault();
      electron.shell.openExternal(a.href);
    }
  });
  document.getElementById("open-example").addEventListener("click", function () {
    electron.ipcRenderer.invoke("openExample");
  });
  electron.ipcRenderer.invoke("getSetupInfo").then(function (info) {
    var elem = document.getElementById("cmd-line-setup");
    var p = function (html) {
      var e = document.createElement("p");
      e.innerHTML = html;
      return e;
    };
    var code = function (text) {
      var c = document.createElement("code");
      c.textContent = text;
      return c.outerHTML;
    };
    var box = document.createElement("div");
    box.className = "setup";
    if (info.platform === "darwin") {
      var cmd = "sudo ln -s '" + info.appScriptPath + "' /usr/local/bin/tad";
      box.appendChild(p("To run " + code("tad") + " from a terminal, link Tad's launcher script into a folder on your " + code("PATH") + ":"));
      var row = document.createElement("div");
      row.className = "cmd";
      var pre = document.createElement("pre");
      pre.textContent = cmd;
      var button = document.createElement("button");
      button.textContent = "Copy";
      button.addEventListener("click", function () {
        navigator.clipboard.writeText(cmd).then(function () {
          button.textContent = "Copied";
        });
      });
      row.appendChild(pre);
      row.appendChild(button);
      box.appendChild(row);
    } else if (info.platform === "win32") {
      box.appendChild(p("To run " + code("tad") + " from a command prompt, add " + code(info.exeDir) + " to your " + code("PATH") + " (in Settings, search for “environment variables”)."));
    } else {
      box.appendChild(p("The Linux packages install the " + code("tad") + " command. Otherwise, run " + code(info.exePath) + "."));
    }
    elem.appendChild(box);
  });
})();
