import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";

const chromeBinary = process.env.CHROME_BIN;
if (!chromeBinary) throw new Error("Set CHROME_BIN to the Chrome for Testing executable");
const injectScripts = process.env.CHROME_TEST_INJECT === "1";

let scratch, server, chrome, socket, origin, source;
let chromeLog = "";
const exceptions = [];
const pending = new Map();
let nextId = 0;

async function until(check, message, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(75);
  }
  throw new Error(message);
}

function cdp(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function page(expression) {
  const { result, exceptionDetails } = await cdp("Runtime.evaluate", { expression, returnByValue: true });
  if (exceptionDetails) throw new Error(result.description || exceptionDetails.text);
  return result.value;
}

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), "message-queue-test-"));
  const extension = join(scratch, "extension");
  const profile = join(scratch, "profile");
  await mkdir(extension);
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  manifest.content_scripts[0].matches = ["http://127.0.0.1/*"];
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
  await Promise.all(manifest.content_scripts[0].js.map(name =>
    copyFile(new URL("../" + name, import.meta.url), join(extension, name))));

  const fixture = await readFile(new URL("./fixtures/composer.html", import.meta.url));
  server = createServer((request, response) => {
    if (request.url === "/favicon.ico") return response.writeHead(204).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(fixture);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;

  chrome = spawn(chromeBinary, [
    "--headless", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--remote-debugging-port=0", "--user-data-dir=" + profile,
    "--disable-extensions-except=" + extension, "--load-extension=" + extension,
    ...(process.env.CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : []), "about:blank"
  ], { stdio: ["ignore", "ignore", "pipe"] });
  chrome.stderr.on("data", data => { chromeLog += data; });
  chrome.on("error", error => { chromeLog += error.message; });
  const port = await until(async () => {
    if (chrome.exitCode !== null || chrome.signalCode !== null) throw new Error(chromeLog);
    return readFile(join(profile, "DevToolsActivePort"), "utf8").then(text => text.split("\n")[0], () => "");
  }, "Chrome debugger did not start");
  const base = "http://127.0.0.1:" + port;
  const version = await fetch(base + "/json/version").then(res => res.json());
  const targets = await fetch(base + "/json/list").then(res => res.json());
  console.log("Chrome DevTools Protocol connected to " + version.Browser);
  socket = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  await once(socket, "open");
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  await cdp("DOM.enable");
  await cdp("Runtime.enable");
  if (injectScripts) {
    const scripts = await Promise.all(manifest.content_scripts[0].js.map(name =>
      readFile(join(extension, name), "utf8")));
    source = scripts.join("\n");
  }
});

after(async () => {
  socket?.close();
  if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
    const exited = once(chrome, "exit");
    chrome.kill();
    await exited;
  }
  if (server) await new Promise(resolve => server.close(resolve));
  if (scratch) await rm(scratch, { force: true, recursive: true, maxRetries: 3 });
  assert.deepEqual(exceptions, [], "Page or extension threw an exception");
});

async function control(selector) {
  const { root } = await cdp("DOM.getDocument", { depth: -1, pierce: true });
  const html = root.children.find(node => node.nodeName === "HTML");
  const host = html?.children?.find(node => node.attributes?.includes("message-queue-extension"));
  const shadowRoot = host?.shadowRoots?.[0];
  if (!shadowRoot) return 0;
  const frame = shadowRoot.children?.find(node => node.nodeName === "IFRAME");
  const frameHtml = frame?.contentDocument?.children?.find(node => node.nodeName === "HTML");
  const body = frameHtml?.children?.find(node => node.nodeName === "BODY");
  const scope = selector === "#toggle" ? shadowRoot : body?.shadowRoots?.[0];
  if (!scope) return 0;
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: scope.nodeId, selector });
  return nodeId;
}

async function panel(selector, expression) {
  const { object } = await cdp("DOM.resolveNode", { nodeId: await control(selector) });
  const { result } = await cdp("Runtime.callFunctionOn", {
    objectId: object.objectId, functionDeclaration: expression, returnByValue: true
  });
  return result.value;
}

async function click(selector) {
  const { model } = await cdp("DOM.getBoxModel", { nodeId: await control(selector) });
  const [left, top, , , right, bottom] = model.content;
  const point = { x: (left + right) / 2, y: (top + bottom) / 2, button: "left", clickCount: 1 };
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...point });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...point });
}

async function openChat(path) {
  const navigation = await cdp("Page.navigate", { url: origin + path });
  assert.equal(navigation.errorText, undefined, "Chrome could not load the local fixture");
  if (injectScripts) {
    await until(async () => {
      const { result } = await cdp("Runtime.evaluate", {
        expression: 'location.pathname === ' + JSON.stringify(path) + ' && typeof fixture !== "undefined"',
        returnByValue: true
      });
      return result?.value;
    }, "Local composer fixture did not become ready");
    const { executionContextId } = await cdp("Page.createIsolatedWorld", {
      frameId: navigation.frameId, worldName: "message-queue-test"
    });
    const { exceptionDetails } = await cdp("Runtime.evaluate", { contextId: executionContextId, expression: source });
    assert.equal(exceptionDetails, undefined, "Content scripts did not initialize");
  }
  try {
    await until(() => control("#toggle"), "Chrome did not inject the extension");
  } catch (error) {
    const state = await page('({url:location.href, title:document.title, panel:!!document.getElementById("message-queue-extension")})');
    throw new Error(error.message + ": " + JSON.stringify(state));
  }
  await click("#toggle");
}

async function add(text) {
  await click("#draft");
  await cdp("Input.insertText", { text });
  await click("#add");
}
const sent = () => page("fixture.sent");
const status = () => panel("#status", "function () { return this.textContent; }");
const draft = () => panel("#draft", "function () { return this.value; }");
const draftFocused = () => panel("#draft", "function () { return this.getRootNode().activeElement === this && this.ownerDocument.hasFocus(); }");
async function press(key, modifiers = 0) {
  const text = key === "Enter" ? "\r" : key.length === 1 ? key : "";
  const code = key === "Enter" ? 13 : key === "Escape" ? 27 : key.toUpperCase().charCodeAt(0);
  const event = { key, modifiers, windowsVirtualKeyCode: code };
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", ...event, text });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

test("page shortcuts cannot redirect typing, Enter or Ctrl+Enter from the queue", async () => {
  await openChat("/c/typing");
  await click("#draft");
  await press("a");
  await press("b");
  await press("Enter");
  await press("c");
  assert.deepEqual(await page("fixture.intercepted"), []);
  assert.equal(await draft(), "ab\nc");
  assert.equal(await page("document.querySelector('#prompt-textarea').textContent"), "");
  await press("Enter", 2);
  assert.equal(await draft(), "");
  assert.equal(await panel("#items", "function () { return this.children.length; }"), 1);
  assert.equal(await draftFocused(), true);
  assert.deepEqual(await sent(), []);
});

test("automatic submission preserves an unfinished draft, focus and caret", async () => {
  await openChat("/c/refocus");
  await add("Queued");
  await click("#start");
  assert.equal(await draftFocused(), true, "Starting the queue should leave the editor ready to type");
  await cdp("Input.insertText", { text: "ac" });
  await panel("#draft", "function () { this.setSelectionRange(1, 1); }");
  await waitForCount(1);
  await delay(200);
  assert.equal(await draftFocused(), true);
  await press("b");
  assert.equal(await draft(), "abc");
  assert.deepEqual(await sent(), ["Queued"]);
  assert.equal(await page("document.querySelector('#prompt-textarea').textContent"), "");
});
const waitForCount = async (count, timeout) => {
  try {
    return await until(async () => (await sent()).length === count, "Timed out waiting for a send", timeout);
  } catch (error) {
    const composer = await page('({text:document.querySelector("#prompt-textarea")?.innerText, html:document.querySelector("#prompt-textarea")?.innerHTML})');
    throw new Error(error.message + ". Queue status: " + await status() + ". Composer: " + JSON.stringify(composer));
  }
};

test("native textarea sends only after a user's draft is cleared", async () => {
  await openChat("/c/legacy");
  await page('fixture.draft("Personal draft")');
  await add("Legacy follow-up");
  await click("#start");
  await until(async () => (await status()).includes("draft"), "Queue did not explain the draft blocker", 2500);
  assert.deepEqual(await sent(), []);
  assert.equal(await page("document.querySelector('textarea').value"), "Personal draft");
  await page('fixture.draft("")');
  await waitForCount(1);
  assert.deepEqual(await sent(), ["Legacy follow-up"]);
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish");
});

test("a delayed contenteditable Send button preserves multiline text and FIFO order", async () => {
  await openChat("/c/modern");
  await add("First line\n  Indented line");
  await add("Second prompt\n\nLast line");
  await click("#start");
  await waitForCount(1);
  assert.deepEqual(await sent(), ["First line\n  Indented line"]);
  await page("fixture.showPartialReply()");
  await delay(4700);
  assert.deepEqual(await sent(), ["First line\n  Indented line"]);
  await page("fixture.finish()");
  await waitForCount(2);
  assert.deepEqual(await sent(), ["First line\n  Indented line", "Second prompt\n\nLast line"]);
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish");
});

test("changing the composer while Send is disabled keeps the queued item", async () => {
  await openChat("/c/modern");
  await add("Queued text");
  await click("#start");
  await until(() => page('document.querySelector("#prompt-textarea").textContent === "Queued text"'),
    "Queue did not fill the composer");
  await page('fixture.draft("User edit")');
  await until(async () => (await status()).includes("Composer changed before Send"), "Queue did not pause");
  assert.equal(await panel("#items", "function () { return this.children.length; }"), 1);
  assert.equal(await page('document.querySelector("#prompt-textarea").textContent'), "User edit");
  assert.deepEqual(await sent(), []);
});

test("a new chat keeps the remaining queue after its URL changes", async () => {
  await openChat("/");
  await add("First prompt");
  await add("Follow-up");
  assert.equal(await panel("#start", "function () { return this.disabled; }"), false);
  await click("#start");
  await waitForCount(1);
  assert.equal(await page("location.pathname"), "/c/created");
  await until(async () => (await status()).includes("Waiting for"), "Queue did not acknowledge the first prompt");
  await until(() => page("!!document.querySelector('[data-message-author-role=user]')"), "Fixture did not display the prompt");
  await page("fixture.finish()");
  await waitForCount(2);
  assert.deepEqual(await sent(), ["First prompt", "Follow-up"]);
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish");
});

test("paste stays in the queue and minimizing preserves the draft", async () => {
  await openChat("/c/paste");
  assert.equal(await draftFocused(), true);
  await cdp("Browser.grantPermissions", {
    origin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"]
  });
  const { exceptionDetails } = await cdp("Runtime.evaluate", {
    expression: 'navigator.clipboard.writeText("বাংলা\\nNext line")', awaitPromise: true
  });
  assert.equal(exceptionDetails, undefined);
  await cdp("Input.dispatchKeyEvent", {
    type: "rawKeyDown", modifiers: 2, key: "v", code: "KeyV", windowsVirtualKeyCode: 86, commands: ["Paste"]
  });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "v", code: "KeyV" });
  await until(async () => (await draft()) === "বাংলা\nNext line", "Clipboard text did not reach the queue", 1600);
  await press("Escape");
  assert.equal(await panel("#toggle", "function () { return this.hidden; }"), false);
  await click("#toggle");
  assert.equal(await draft(), "বাংলা\nNext line");
  assert.deepEqual(await page("fixture.intercepted"), []);
  assert.equal(await page("document.querySelector('#prompt-textarea').textContent"), "");
});

test("composing text stays editable until composition ends", async () => {
  await openChat("/c/input");
  await cdp("Input.imeSetComposition", { text: "বাংলা", selectionStart: 5, selectionEnd: 5 });
  assert.equal(await draft(), "বাংলা");
  assert.equal(await panel("#add", "function () { return this.disabled; }"), true);
  await cdp("Input.insertText", { text: "বাংলা" });
  assert.equal(await draft(), "বাংলা");
  assert.equal(await panel("#add", "function () { return this.disabled; }"), false);
  await click("#add");
  assert.equal(await draftFocused(), true);
  assert.equal(await panel(".prompt", "function () { return this.textContent; }"), "বাংলা");
  assert.deepEqual(await page("fixture.intercepted"), []);
});

test("reorder, remove, cancel clear and confirm clear keep the unsaved draft", async () => {
  await openChat("/c/manage");
  await add("Compare these two ideas");
  await add("Write a short summary");
  await add("List next steps");
  await cdp("Input.insertText", { text: "Keep my draft" });
  const order = () => panel("#items", "function () { return [...this.querySelectorAll('.prompt')].map(el => el.textContent); }");
  await click('[aria-label="Move message 2 up"]');
  await click('[aria-label="Remove message 3"]');
  assert.deepEqual(await order(), ["Write a short summary", "Compare these two ideas"]);
  await click("#clear");
  await click("#clear");
  assert.equal((await order()).length, 2);
  await click("#clear");
  await click("#confirm");
  assert.deepEqual(await order(), []);
  assert.equal(await draft(), "Keep my draft");
});

test("clicking the native composer releases queue focus", async () => {
  await openChat("/c/legacy");
  await cdp("Input.insertText", { text: "Queue draft" });
  const point = await page('(() => { const r=document.querySelector("textarea").getBoundingClientRect(); return { x:r.x+5, y:r.y+5 }; })()');
  for (const type of ["mousePressed","mouseReleased"]) {
    await cdp("Input.dispatchMouseEvent", { type, ...point, button:"left", clickCount:1 });
  }
  await press("x");
  assert.equal(await page('document.querySelector("textarea").value'), "x");
  assert.equal(await draft(), "Queue draft");
});

for (const layout of ["contents", "compact"]) {
  test("detects a completed reply and composer in the " + layout + " layout", async () => {
    await openChat("/c/" + layout);
    await add("First");
    await add("Second");
    await click("#start");
    await waitForCount(1);
    assert.deepEqual(await sent(), ["First"]);
    await page("fixture.finish()");
    await waitForCount(2);
    assert.deepEqual(await sent(), ["First", "Second"]);
    if (layout === "compact") {
      assert.equal(await page("document.querySelector('.ProseMirror').textContent"), "Unrelated editor");
    }
    await page("fixture.finish()");
    await until(async () => (await status()).includes("All queued messages sent"), "Missing final confirmation");
  });
}

for (const layout of ["voicetoggle", "localized"]) {
  test("finds a formless composer without standard IDs in " + layout, async () => {
    await openChat("/c/" + layout);
    await add("List five countries");
    await click("#start");
    await waitForCount(1);
    assert.deepEqual(await sent(), ["List five countries"]);
    assert.deepEqual(await page("fixture.unintended"), []);
    await page("fixture.finish()");
    await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish");
    assert.deepEqual(await sent(), ["List five countries"]);
  });
}

async function waitForChooser() {
  await until(async () => await control("#choose") &&
    panel("#choose", "function () { return this.getClientRects().length > 0; }"),
    "Expected a visible Choose message box button", 3000);
}

test("does not use a note editor and its generic submit button as a chat", async () => {
  await openChat("/c/notes");
  await add("Private prompt");
  await click("#start");
  await waitForChooser();
  await delay(5000); // Past the normal settling interval, the unrelated editor must still be empty.
  assert.deepEqual(await page("fixture.unintended"), []);
  assert.deepEqual(await sent(), []);
  assert.equal(await panel("#items", "function () { return this.children.length; }"), 1);
});

test("asks before using ambiguous editors and resumes after a trusted choice", async () => {
  await openChat("/c/ambiguous");
  await add("Chosen editor only");
  await click("#start");
  await waitForChooser();
  assert.deepEqual(await sent(), []);
  const choiceLabel = () => panel("#choose", "function () { return this.textContent; }");
  await click("#choose");
  assert.equal(await choiceLabel(), "Cancel selection");
  await click("#choose");
  assert.equal(await choiceLabel(), "Choose message box");
  await click("#choose");
  // A page script must not be able to pick the other editor on the user's behalf.
  await page('document.querySelector("main .ProseMirror").click()');
  assert.equal(await choiceLabel(), "Cancel selection");
  const point = await page(`(() => {
    const rect = document.querySelectorAll("main .ProseMirror")[1].getBoundingClientRect();
    return { x: rect.x + 5, y: rect.y + rect.height / 2 };
  })()`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  }
  await waitForCount(1);
  assert.deepEqual(await sent(), ["Chosen editor only"]);
  assert.deepEqual(await page("fixture.unintended"), []);
  assert.equal(await page("document.querySelector('main .ProseMirror').textContent"), "");
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish after selection");
  assert.deepEqual(await sent(), ["Chosen editor only"]);
});

test("detects an open shadow editor automatically and waits for its draft", async () => {
  await openChat("/c/shadow");
  await page(`(() => {
    const box = document.querySelector('[data-testid="composer"]');
    const slot = document.createElement("div");
    box.before(slot);
    slot.attachShadow({mode:"open"}).append(box);
    window.testEditor = box.firstElementChild;
    fixture.draft("Keep my text");
  })()`);
  await add("Shadow editor");
  await click("#start");
  await until(async () => (await status()).includes("draft"), "Draft in selected editor was missed", 2500);
  assert.equal(await page("testEditor.textContent"), "Keep my text");
  assert.deepEqual(await sent(), []);
  await page('fixture.draft("")');
  await waitForCount(1);
  assert.deepEqual(await sent(), ["Shadow editor"]);
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Missing final confirmation");
});

test("recognizes a labeled chat box when another editable field shares its wrapper", async () => {
  await openChat("/c/ambiguous");
  await page(`(() => {
    const [other, editor] = document.querySelectorAll("main .ProseMirror");
    other.id = "prompt-textarea";
    const notes = document.createElement("section");
    editor.parentElement.before(notes);
    notes.append(other);
    editor.setAttribute("aria-label", "Message ChatGPT");
    const copy = editor.cloneNode(true);
    copy.setAttribute("aria-label", "Notes");
    copy.addEventListener("input", () => fixture.unintended.push("notes"));
    editor.before(copy);
  })()`);
  await add("For ChatGPT");
  await click("#start");
  await waitForCount(1);
  assert.deepEqual(await sent(), ["For ChatGPT"]);
  assert.deepEqual(await page("fixture.unintended"), []);
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish");
});

test("a wrapper test ID and nested dictation control do not hide the real Send button", async () => {
  await openChat("/c/wrapper");
  await page(`(() => {
    const editor = document.querySelector("#prompt-textarea");
    editor.removeAttribute("id");
    editor.parentElement.removeAttribute("data-testid");
    const wrapper = document.createElement("div");
    wrapper.dataset.testid = "prompt-textarea";
    editor.before(wrapper);
    wrapper.append(editor);
    const voice = document.createElement("button");
    voice.dataset.testid = "dictation-button";
    voice.textContent = "Dictate";
    voice.onclick = () => fixture.unintended.push("voice");
    wrapper.append(voice);
    const stale = document.createElement("textarea");
    stale.id = "prompt-textarea";
    stale.style.opacity = 0;
    stale.oninput = () => fixture.unintended.push("stale");
    document.body.prepend(stale);
  })()`);
  await add("Visible editor");
  await click("#start");
  await waitForCount(1);
  assert.deepEqual(await sent(), ["Visible editor"]);
  assert.deepEqual(await page("fixture.unintended"), []);
});

test("removing the chosen editor never redirects the queue to the remaining editor", async () => {
  await openChat("/c/ambiguous");
  await add("Must not switch");
  await click("#start");
  await waitForChooser();
  await click("#choose");
  const point = await page(`(() => {
    const rect = document.querySelectorAll("main .ProseMirror")[1].getBoundingClientRect();
    return { x: rect.left + 5, y: rect.top + 5 };
  })()`);
  for (const type of ["mousePressed","mouseReleased"]) {
    await cdp("Input.dispatchMouseEvent", {type, ...point, button:"left", clickCount:1});
  }
  await until(async () => (await status()).includes("Preparing"), "The choice was not recognized", 2500);
  await page('document.querySelectorAll("main .ProseMirror")[1].remove()');
  await waitForChooser();
  await delay(4600);
  assert.deepEqual(await page("fixture.unintended"), []);
  assert.deepEqual(await sent(), []);
});

test("alternate history outside the first main supports automatic follow-ups", async () => {
  await openChat("/c/alternate");
  await add("First prompt");
  await add("Second prompt");
  await click("#start");
  await waitForCount(1);
  await page("fixture.finish()");
  await waitForCount(2);
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish");
  assert.deepEqual(await sent(), ["First prompt", "Second prompt"]);
});

async function chooseUnknownEditor({ single = false, receipt = null } = {}) {
  await openChat("/c/unknown");
  await page("fixture.receipt = " + JSON.stringify(receipt));
  await add("First prompt");
  await add("Second prompt");
  const action = single ? "#sendOnce" : "#start";
  await waitForAction(action);
  await click(action);
  await waitForChooser();
  await click("#choose");
  const point = await page(`(() => {
    const rect = document.querySelectorAll("main .ProseMirror")[1].getBoundingClientRect();
    return {x:rect.left+5, y:rect.top+5};
  })()`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp("Input.dispatchMouseEvent", {type, ...point, button:"left", clickCount:1});
  }
}
const available = async selector => !!(await control(selector)) &&
  panel(selector, "function () { return !this.disabled && this.getClientRects().length > 0; }");
const pendingItems = () => panel("#items", "function () { return Array.from(this.querySelectorAll('.prompt'), e => e.textContent); }");
async function waitForAction(selector, timeout = 8000) {
  try {
    await until(() => available(selector), "Missing " + selector, timeout);
  } catch (error) {
    throw new Error(error.message + ". Queue status: " + await status());
  }
}

test("Send one before choosing an editor leaves the remaining queue paused", async () => {
  await chooseUnknownEditor({ single: true });
  await waitForCount(1);
  await until(async () => (await pendingItems()).length === 1, "Unacknowledged first prompt");
  assert.equal(await available("#sendOnce"), false);
  await page("fixture.finish()");
  await waitForAction("#sendOnce", 10000);
  assert.equal(await available("#start"), true);
  await delay(4800);
  assert.deepEqual(await pendingItems(), ["Second prompt"]);
  assert.deepEqual(await sent(), ["First prompt"]);
  assert.deepEqual(await page("fixture.unintended"), []);
});

test("Start continues automatically after choosing an editor with only a Stop cycle", async () => {
  await chooseUnknownEditor({ receipt: "stop" });
  await waitForCount(1);
  await until(async () => (await pendingItems()).length === 1, "First send was not acknowledged");
  await delay(4700);
  assert.deepEqual(await sent(), ["First prompt"]);
  await page("fixture.finish()");
  await until(async () => (await sent()).length === 2, "Second send never happened", 10000);
  await until(async () => (await pendingItems()).length === 0, "Second send was not acknowledged");
  await delay(1100);
  assert.equal((await status()).includes("All queued messages sent"), false);
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish");
  assert.deepEqual(await sent(), ["First prompt", "Second prompt"]);
  assert.deepEqual(await page("fixture.unintended"), []);
});

test("a fresh user turn and a Stop cycle advance without an assistant turn or reply text", async () => {
  await openChat("/c/modern");
  await page('fixture.receipt = "user-only"');
  await add("First prompt");
  await add("Second prompt");
  await click("#start");
  for (let i = 1; i <= 2; i++) {
    await waitForCount(i, 11000);
    await until(async () => (await pendingItems()).length === 2 - i, "User turn was not acknowledged");
    assert.equal(await page('document.querySelectorAll("[data-turn=user]").length'), i + 1);
    assert.equal(await page(`!!document.querySelector('[aria-label="Stop response"]')`), true);
    await page("fixture.finish()");
    assert.equal(await page('document.querySelectorAll("[data-turn=assistant]").length'), 1,
      "Only the reply that predated the queue should be visible");
  }
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish", 11000);
  assert.deepEqual(await sent(), ["First prompt", "Second prompt"]);
});

test("automatic sending waits through drafts, dialogs and active generation on unreadable history", async () => {
  await chooseUnknownEditor();
  await page('fixture.draft("Keep this text")');
  await until(async () => (await status()).includes("draft"), "Draft blocker missing");
  assert.equal(await available("#sendOnce"), false);
  assert.equal(await page('document.querySelectorAll("main .ProseMirror")[1].textContent'), "Keep this text");
  await page(`fixture.draft(""); document.body.insertAdjacentHTML("beforeend", '<div role="dialog">Review</div>')`);
  await until(async () => (await status()).includes("dialog"), "Dialog blocker missing");
  assert.equal(await available("#sendOnce"), false);
  await page(`document.querySelector('[role="dialog"]').remove(); document.body.insertAdjacentHTML("beforeend", '<button data-testid="stop-button">Stop</button>')`);
  await until(async () => (await status()).includes("finish"), "Generation blocker missing");
  assert.equal(await available("#sendOnce"), false);
  await delay(4800);
  assert.deepEqual(await sent(), []);
  assert.deepEqual(await pendingItems(), ["First prompt", "Second prompt"]);
  await page('document.querySelector("[data-testid=stop-button]").remove()');
  await waitForCount(1);
  assert.deepEqual(await sent(), ["First prompt"]);
});

test("pausing while a reply streams prevents the next automatic send", async () => {
  await chooseUnknownEditor();
  await waitForCount(1);
  await until(async () => (await pendingItems()).length === 1, "First send was not acknowledged");
  await click("#pause");
  await page("fixture.finish()");
  await delay(7000);
  assert.deepEqual(await sent(), ["First prompt"]);
  assert.deepEqual(await pendingItems(), ["Second prompt"]);
  assert.equal(await available("#start"), true);
});

test("unreadable history after a short reply still requires a new request in Send one mode", async () => {
  await chooseUnknownEditor({ single: true });
  await page(`document.querySelector("main button").addEventListener("click", () => {
    const stop = document.querySelector('button[aria-label="Stop response"]');
    stop.hidden = true;
    setTimeout(() => { stop.hidden = false; }, 70);
    setTimeout(() => fixture.finish(), 280);
  }, {once:true})`);
  await waitForCount(1);
  await until(async () => (await pendingItems()).length === 1, "Short generation was missed");
  await waitForAction("#sendOnce");
  assert.deepEqual(await sent(), ["First prompt"]);
  assert.deepEqual(await pendingItems(), ["Second prompt"]);
});

test("Start alone advances a plain transcript only after the reply stops changing", async () => {
  await openChat("/c/unknown");
  await page('document.querySelector("main .ProseMirror").remove(); fixture.receipt = "plain"');
  await add("First prompt");
  await add("Second prompt");
  // A manually submitted prompt may still be receiving a plain reply when Start is clicked.
  await page('fixture.showPartialReply("Still")');
  await click("#start");
  for (const text of ["Still writing", "Still writing the", "Still writing the earlier", "Earlier reply complete"]) {
    await delay(1850);
    assert.deepEqual(await sent(), [], "Start interrupted the prior reply");
    assert.equal(await page('document.querySelector("main .ProseMirror").textContent'), "",
      "The first queued prompt was composed while the earlier reply was changing");
    await page("fixture.showPartialReply(" + JSON.stringify(text) + ")");
  }
  await delay(3400);
  assert.deepEqual(await sent(), [], "The first send did not wait for the earlier reply to settle");
  await waitForCount(1);
  await until(async () => (await pendingItems()).length === 1, "Plain prompt was not acknowledged");
  const assertWaiting = async () => {
    assert.deepEqual(await sent(), ["First prompt"]);
    assert.equal(await page('document.querySelector("main .ProseMirror").textContent'), "",
      "The queue started composing a follow-up before the reply settled");
    assert.deepEqual(await pendingItems(), ["Second prompt"]);
  };
  await page(`document.querySelector("main").insertAdjacentHTML("beforeend",
    '<div role="status">Processing</div><div data-sonner-toast>Saved</div><button>Copy</button>' +
    '<div>Thinking for 10s</div><div>Searching the web…</div>')`);
  await delay(8000);
  await assertWaiting();
  // Stream into the same text node for longer than the full quiet period.
  for (const text of ["Writing", "Writing a", "Writing a reply"]) {
    await page("fixture.showPartialReply(" + JSON.stringify(text) + ")");
    await delay(2500);
    await assertWaiting();
  }
  await page("fixture.finish()");
  await delay(5600);
  await assertWaiting();
  await waitForCount(2, 5500);
  await until(async () => (await pendingItems()).length === 0, "Second prompt was not acknowledged");
  assert.equal((await status()).includes("All queued messages sent"), false);
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish", 11000);
  assert.deepEqual(await sent(), ["First prompt", "Second prompt"]);
  assert.deepEqual(await page("fixture.unintended"), []);
});

test("virtualized history with unchanged counts and repeated text uses fresh message IDs", async () => {
  await openChat("/c/virtualized");
  await add("First prompt");
  await add("Second prompt");
  const userId = () => page('document.querySelector("[data-message-author-role=user]").dataset.messageId');
  let previous = await userId();
  await click("#start");
  for (let i = 1; i <= 2; i++) {
    await waitForCount(i);
    const current = await userId();
    assert.notEqual(current, previous);
    previous = current;
    assert.equal(await page('document.querySelectorAll("[data-message-author-role]").length'), 2);
    await until(async () => (await pendingItems()).length === 2 - i, "The new user ID was not acknowledged");
    await page("fixture.finish()");
  }
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not complete");
  assert.deepEqual(await sent(), ["First prompt", "Second prompt"]);
});

test("Allow duplicates accepts an intentional repeat and waits for the first reply", async () => {
  await openChat("/c/virtualized");
  const text = "First prompt";
  await add(text);
  await cdp("Input.insertText", { text });
  await press("Enter", 2);
  assert.deepEqual(await pendingItems(), [text]);
  assert.equal(await draft(), text);
  assert.equal(await available("#add"), false);
  assert.equal(await panel("#allowDuplicates", "function () { return this.checked; }"), false);

  await click('label[for="allowDuplicates"]');
  assert.equal(await available("#add"), true);
  await click("#add");
  assert.deepEqual(await pendingItems(), [text, text]);
  assert.equal(await draft(), "");
  await click("#allowDuplicates");
  await click("#start");
  await waitForCount(1);
  await until(async () => (await pendingItems()).length === 1, "First copy was not acknowledged");
  await delay(4600);
  assert.deepEqual(await sent(), [text]);
  await page("fixture.finish()");
  await waitForCount(2);
  await until(async () => (await pendingItems()).length === 0, "Second copy was not acknowledged");
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Queue did not finish");
  assert.deepEqual(await sent(), [text, text]);
});

test("missing receipt lets the user confirm an answered prompt and continue without resending it", async () => {
  await chooseUnknownEditor({ receipt: "none" });
  await waitForCount(1);
  await page("fixture.finish()");
  await waitForAction("#confirmSent", 24000);
  assert.equal(await available("#notSent"), true);
  assert.deepEqual(await sent(), ["First prompt"]);
  assert.equal((await pendingItems()).length, 2);
  // The second turn exposes the normal Stop indicator again.
  await page('fixture.receipt = null');
  await click("#confirmSent");
  await waitForCount(2);
  await until(async () => (await pendingItems()).length === 0, "Second send was not confirmed");
  await page("fixture.finish()");
  await until(async () => (await status()).includes("All queued messages sent"), "Missing final confirmation");
  assert.deepEqual(await sent(), ["First prompt", "Second prompt"]);
});

test("late indicator is observed even when the chosen editor is replaced and generation is short", async () => {
  await chooseUnknownEditor({ single: true, receipt: "plain" });
  await page(`document.querySelector("main button").addEventListener("click", () => {
      const old = document.querySelectorAll("main .ProseMirror")[1];
      old.replaceWith(old.cloneNode(true));
      setTimeout(() => {
        const button = document.createElement("button");
        button.setAttribute("aria-label","Stop generating response");
        document.querySelector("main button").after(button);
        setTimeout(() => {button.remove();fixture.finish();},70);
      }, 850);
    }, {once:true})`);
  await waitForCount(1);
  await until(async () => (await pendingItems()).length === 1, "Replacement lost the receipt");
  await waitForAction("#sendOnce", 8500);
  assert.deepEqual(await sent(),["First prompt"]);
  assert.deepEqual(await page("fixture.unintended"),[]);
});

test("old prompt text and a cleared field are insufficient, Not sent keeps both items paused",async()=>{
  await chooseUnknownEditor({ receipt: "none" });
  await page('document.querySelector("main").insertAdjacentHTML("beforeend","<div>First prompt</div>")');
  await waitForCount(1);
  await page("fixture.finish()");
  await waitForAction("#notSent",24000);
  await click("#notSent");
  assert.equal(await available("#start"),true);
  assert.equal(await available("#confirmSent"),false);
  assert.deepEqual(await pendingItems(),["First prompt","Second prompt"]);
  assert.deepEqual(await sent(),["First prompt"]);
});

test("new feedback controls after an exact plain prompt allow automatic queue progress",async()=>{
  await chooseUnknownEditor({ receipt: "plain" });
  for (let i=1;i<=2;i++) {
    await waitForCount(i);
    await until(async () => (await pendingItems()).length === 2-i,"Expected one acknowledged send");
    await page(`fixture.finish();document.querySelector("main").insertAdjacentHTML("beforeend",'<button data-testid="good-response-turn-action-button">Feedback</button>')`);
  }
  await until(async () => (await status()).includes("All queued messages sent"), "Reply was not recognized");
  assert.deepEqual(await sent(),["First prompt","Second prompt"]);
});

test("an unrelated replacement field cannot inherit the chosen message box during a send",async()=>{
  await chooseUnknownEditor();
  await page(`document.querySelector("main button").addEventListener("click", () => {
    const old = document.querySelectorAll("main .ProseMirror")[1];
    const other = old.cloneNode(true);
    other.setAttribute("aria-label","Notes");
    other.addEventListener("input",()=>fixture.unintended.push("notes"));
    old.parentElement.append(other);
    old.remove();
  },{once:true})`);
  await waitForCount(1);
  await page("fixture.finish()");
  await delay(6700);
  assert.deepEqual(await page("fixture.unintended"),[]);
  assert.deepEqual(await sent(),["First prompt"]);
  assert.equal((await pendingItems()).length,2);
});

test("a toast and sidebar repeating the prompt cannot confirm a send",async()=>{
  await chooseUnknownEditor({ receipt: "none" });
  await waitForCount(1);
  await page(`document.body.insertAdjacentHTML("beforeend",'<aside><div>First prompt</div></aside><div role="status">First prompt</div>')`);
  await delay(1600);
  assert.equal((await pendingItems()).length,2);
  assert.deepEqual(await sent(),["First prompt"]);
});
