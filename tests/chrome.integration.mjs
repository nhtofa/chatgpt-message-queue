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
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: shadowRoot.nodeId, selector });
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
const waitForCount = async count => {
  try {
    return await until(async () => (await sent()).length === count, "Timed out waiting for a send");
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
