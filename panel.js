/* MIT — Message Queue for ChatGPT */
globalThis.MessageQueue.createPanel = function createPanel(queue, route, editor, picker, snapshot) {
  "use strict";
  const host = document.createElement("div");
  host.id = "message-queue-extension";
  const shell = host.attachShadow({ mode: "closed" });
  shell.innerHTML = `
    <style>
      :host { all:initial; position:fixed; right:16px; bottom:16px; z-index:2147483000 }
      :host(.picking) { top:16px; bottom:auto }
      [hidden] { display:none!important }
      button { display:flex; gap:10px; align-items:center; border:0; padding:10px 12px 10px 17px;
        background:#153a38; color:white; font:600 14px/20px system-ui,sans-serif;
        border-radius:28px; cursor:pointer; box-shadow:0 4px 18px #0b242638 }
      button:hover { background:#20534e }
      button:focus-visible { outline:3px solid #4ba99f; outline-offset:3px }
      span { padding:1px 7px; background:#ffffff24; font-size:12px; border-radius:14px }
      button.running span { background:#a1efcf; color:#133735 }
      iframe { display:block; width:min(364px,calc(100vw - 32px)); max-height:calc(100dvh - 32px);
        border:0; border-radius:19px; box-shadow:0 10px 44px #031b2629,0 2px 8px #041d2521 }
    </style>
    <button id="toggle" aria-expanded="false">Queue <span>0</span></button>
    <iframe title="Message queue" hidden></iframe>`;
  document.documentElement.append(host);

  // A separate document keeps keystrokes and clipboard events out of page capture handlers.
  const frame = shell.querySelector("iframe");
  const toggle = shell.getElementById("toggle");
  const doc = frame.contentDocument;
  doc.body.style.margin = "0";
  const root = doc.body.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      :host { color-scheme:light dark; --paper:#fff; --ink:#172522; --muted:#5b6966; --line:#dde5e2;
        --soft:#f4f7f6; --accent:#08725f; --hover:#075c4e; --tint:#e4f5ec; --danger:#b63636 }
      @media(prefers-color-scheme:dark){
        :host { --paper:#202625; --ink:#f0f6f3; --muted:#aabcb7; --line:#394440; --soft:#29322f;
          --accent:#79dfbd; --hover:#9beacb; --tint:#203f36; --danger:#ffaaa4 }
      }
      * { box-sizing:border-box }
      [hidden] { display:none!important }
      section { display:flex; flex-direction:column; max-height:var(--limit); overflow:auto;
        border:1px solid var(--line); border-radius:19px; padding:16px;
        font:14px/1.45 system-ui,sans-serif; background:var(--paper); color:var(--ink) }
      section > * { flex-shrink:0 }
      #pending { display:flex; flex-direction:column; min-height:84px; flex-shrink:1 }
      header, .actions, .bar, footer, li { display:flex; align-items:center; gap:8px }
      header { margin:0 0 13px }
      h2 { font-size:16px; line-height:24px; margin:0; letter-spacing:-.35px; flex:1 }
      .mark { width:17px; height:12px; border-block:2px solid var(--accent); margin:0 3px }
      .mark::after { content:""; display:block; height:2px; background:var(--accent); width:72%; margin-top:3px }
      button { border:0; padding:7px 11px; border-radius:9px; background:transparent; color:var(--muted);
        font:600 13px/18px system-ui,sans-serif; cursor:pointer; white-space:nowrap }
      button:hover:enabled { background:var(--soft); color:var(--ink) }
      button:disabled { opacity:.46; cursor:default }
      button:focus-visible { outline:2px solid var(--accent); outline-offset:2px }
      .icon { font-size:18px; font-weight:400; padding:5px; width:28px; height:28px }
      .entry { border:1px solid var(--line); border-radius:13px; padding:11px; background:var(--soft) }
      .entry:focus-within { border-color:var(--accent); box-shadow:0 0 0 2px var(--tint) }
      textarea { display:block; width:100%; min-height:76px; max-height:180px; border:0; resize:vertical;
        background:transparent; color:var(--ink); font:14px/1.5 system-ui,sans-serif; padding:0; outline:none }
      textarea::placeholder { color:var(--muted) }
      .actions,.bar { justify-content:space-between }
      .actions { margin-top:8px; font-size:12px; color:var(--muted); white-space:nowrap }
      .option { display:flex; align-items:center; gap:7px; margin-top:8px; width:fit-content;
        min-height:24px; color:var(--ink); font-size:12px; cursor:pointer }
      .option input { margin:0; accent-color:var(--accent); cursor:pointer }
      #duplicateHint:not(:empty) { margin-top:4px; font-size:12px; color:var(--muted) }
      .primary { color:var(--paper); background:var(--accent); padding:8px 14px }
      .primary:hover:enabled { color:var(--paper); background:var(--hover) }
      .bar { margin-top:11px; font-size:12px; font-weight:650; color:var(--muted) }
      .bar button { padding:5px 7px; font-size:12px }
      .danger, .danger:hover:enabled { color:var(--danger) }
      ol { margin:0; padding:0; list-style:none; max-height:176px; overflow:auto; overscroll-behavior:contain }
      li { padding:9px 0; gap:4px; border-top:1px solid var(--line) }
      .number { flex:none; color:var(--muted); font-size:12px; min-width:20px; font-variant-numeric:tabular-nums }
      .prompt { flex:1; min-width:0; font-size:13px; overflow-wrap:anywhere; white-space:pre-wrap;
        max-height:78px; overflow:auto; margin-right:4px }
      footer { border-top:1px solid var(--line); padding-top:13px; margin-top:13px; flex-wrap:wrap }
      output { flex:1; overflow-wrap:anywhere; color:var(--muted); font-size:12px }
      output.running::before { content:""; display:inline-block; width:7px; height:7px; border-radius:50%;
        margin:0 6px 1px 0; background:var(--accent) }
      #choose { margin-top:10px; color:var(--accent); background:var(--tint) }
      #panel.picking header, #panel.picking .entry, #panel.picking #pending { display:none }
      #panel.picking footer { margin:0; border:0; padding:0 }
      footer output { min-width:100px }
      #review { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px }
      #review button { flex:1 }
      #replyDone { margin-top:10px }
      #notSent, #sendOnce { background:var(--soft); color:var(--ink) }
      #pause { background:var(--tint); color:var(--accent) }
      @media(max-width:320px) { .actions span { display:none } .actions { justify-content:flex-end } footer { flex-wrap:wrap } }
    </style>
    <section id="panel" aria-labelledby="heading">
      <header><span class="mark" aria-hidden="true"></span><h2 id="heading">Message queue</h2>
        <button id="close" class="icon" aria-label="Minimize queue" title="Minimize (Esc)">−</button>
      </header>
      <div class="entry">
        <textarea id="draft" rows="3" aria-label="Message to queue" placeholder="Write your next message…"></textarea>
        <div class="actions"><span id="shortcut">Ctrl + Enter to add</span>
          <button id="add" class="primary" aria-keyshortcuts="Control+Enter Meta+Enter">+ Add to queue</button>
        </div>
        <label class="option" for="allowDuplicates">
          <input id="allowDuplicates" type="checkbox"> Allow duplicates
        </label>
        <div id="duplicateHint" role="status"></div>
      </div>
      <div id="pending" hidden>
        <div class="bar"><span id="count"></span><div>
          <button id="clear">Clear</button>
          <button id="confirm" class="danger" hidden>Clear all</button>
        </div></div>
        <ol id="items" aria-label="Pending messages"></ol>
      </div>
      <footer><output id="status" aria-live="polite"></output>
        <button id="sendOnce" title="Send just the first prompt and pause" hidden>Send one</button>
        <button id="start" class="primary" title="Send each prompt automatically after the previous reply finishes">Start queue</button>
        <button id="pause" hidden>Pause</button>
      </footer>
      <div id="review" hidden>
        <button id="notSent" title="Keep the first prompt and pause. Nothing will be sent.">Not sent</button>
        <button id="confirmSent" class="primary">Sent &amp; reply finished</button>
      </div>
      <button id="replyDone" class="primary" hidden>Reply finished</button>
      <button id="choose" hidden>Choose message box</button>
    </section>`;

  const $ = id => root.getElementById(id);
  const draft = $("draft");
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $("shortcut").textContent = "⌘ + Enter to add";

  function sizeToWindow() {
    doc.body.style.setProperty("--limit", Math.max(100, window.innerHeight - 32) + "px");
  }
  window.addEventListener("resize", sizeToWindow);
  sizeToWindow();
  function fit() {
    if (!frame.hidden) frame.style.height = Math.ceil($("panel").getBoundingClientRect().height) + "px";
  }
  new ResizeObserver(fit).observe($("panel"));

  let composing = false;
  let writing = false;
  draft.onfocus = () => { writing = true; };
  draft.addEventListener("compositionstart", () => { composing = true; updateAdd(); });
  draft.addEventListener("compositionend", () => { composing = false; updateAdd(); });
  draft.onblur = () => { composing = false; updateAdd(); };

  function releaseFocus() { writing = false; }
  document.addEventListener("pointerdown", releaseFocus, true);
  doc.addEventListener("pointerdown", () => { writing = false; }, true);
  draft.onpointerdown = () => { writing = true; };
  root.addEventListener("focusin", event => { writing = event.target === draft; });

  // Native insertion and the web app's post-send autofocus can both move the caret.
  // Yield immediately when the user clicks outside or tabs away.
  document.addEventListener("focusin", event => {
    if (!writing || event.target === host) return;
    if (!event.composedPath().includes(editor())) return releaseFocus();
    queueMicrotask(() => {
      if (writing && !frame.hidden && document.activeElement === event.target) {
        draft.focus({ preventScroll: true });
      }
    });
  }, true);

  function confirmClear(on) {
    $("confirm").hidden = !on;
    $("clear").textContent = on ? "Cancel" : "Clear";
    fit();
  }
  function open(on) {
    toggle.hidden = on;
    frame.hidden = !on;
    toggle.setAttribute("aria-expanded", String(on));
    confirmClear(false);
    if (on) draft.focus({ preventScroll: true });
    else {
      releaseFocus();
      toggle.focus({ preventScroll: true });
    }
  }
  toggle.onclick = () => open(true);
  $("close").onclick = () => open(false);

  function action(symbol, label, disabled, callback) {
    const button = doc.createElement("button");
    button.textContent = symbol;
    button.className = "icon";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.disabled = disabled;
    button.onclick = () => { callback(); render(); };
    return button;
  }
  function renderItems() {
    const list = $("items");
    const scrollTop = list.scrollTop;
    list.replaceChildren();
    queue.items.forEach((text, i) => {
      const row = doc.createElement("li");
      const number = doc.createElement("span");
      number.className = "number";
      number.textContent = i + 1;
      const prompt = doc.createElement("span");
      prompt.className = "prompt";
      prompt.textContent = i === 0 && queue.uncertain ? "Check send · " + text : text;
      row.append(number, prompt);
      if (i > 0) {
        const locked = i === 1 && (queue.uncertain || queue.phase === "ack");
        row.append(action("↑", "Move message " + (i + 1) + " up", locked, () => queue.moveUp(i)));
      }
      row.append(action("×", "Remove message " + (i + 1), i === 0 && queue.phase === "ack", () => queue.remove(i)));
      list.append(row);
    });
    list.scrollTop = scrollTop;
  }

  function updateAdd() {
    const duplicateBlocked = queue.duplicateBlocked(draft.value);
    $("add").disabled = !draft.value.trim() || composing || duplicateBlocked;
    const hint = duplicateBlocked ? "This prompt is already queued or in progress." : "";
    if ($("duplicateHint").textContent !== hint) $("duplicateHint").textContent = hint;
  }
  let lastList = "";
  let lastState = "";
  function render() {
    const path = route();
    if (picker.active && (!queue.running || path !== queue.route || queue.status !== picker.missing)) picker.cancel();
    const list = JSON.stringify([queue.items, queue.phase === "ack", queue.uncertain]);
    const state = JSON.stringify([list, path, queue.route, queue.running, queue.status, queue.phase, !!queue.review, queue.replyHelp, picker.active, picker.hint]);
    if (state === lastState) return;
    lastState = state;
    if (list !== lastList) {
      lastList = list;
      confirmClear(false);
      renderItems();
    }
    const count = queue.items.length;
    toggle.querySelector("span").textContent = count;
    toggle.classList.toggle("running", queue.running);
    toggle.title = queue.status;
    $("pending").hidden = !count;
    $("count").textContent = "Up next · " + count;
    host.classList.toggle("picking", picker.active);
    $("panel").classList.toggle("picking", picker.active);
    $("review").hidden = !queue.review || path !== (queue.review.destination || queue.route);
    $("replyDone").hidden = !queue.replyHelp || path !== queue.route || !queue.running;
    $("choose").hidden = !queue.running || queue.status !== picker.missing || path !== queue.route;
    $("choose").textContent = picker.active ? "Cancel selection" : "Choose message box";
    $("status").textContent = queue.review && $("review").hidden ? "Return to the chat where you sent the prompt."
      : picker.active ? picker.hint : !path && !count ? "Open a conversation or the ChatGPT home page."
      : count && path !== queue.route && queue.phase !== "ack" && !queue.uncertain
        ? "Return to the original chat to continue." : queue.status;
    $("status").classList.toggle("running", queue.running);
    $("start").hidden = queue.running || !!queue.review;
    $("start").disabled = queue.uncertain || queue.phase === "ack" || (!count && queue.phase !== "reply") || path !== queue.route;
    $("sendOnce").hidden = $("start").hidden || queue.phase !== "idle" || !count;
    $("sendOnce").disabled = $("start").disabled;
    $("pause").hidden = !queue.running;
    $("clear").disabled = queue.phase === "ack";
    updateAdd();
    fit();
  }
  function add() {
    if ($("add").disabled) return;
    const added = queue.add(draft.value, route());
    if (added) draft.value = "";
    render();
    updateAdd();
    if (added) $("items").scrollTop = $("items").scrollHeight;
    draft.focus({ preventScroll: true });
  }
  draft.oninput = updateAdd;
  $("allowDuplicates").onchange = event => {
    queue.allowDuplicates = event.target.checked;
    updateAdd();
    fit();
  };
  doc.addEventListener("keydown", event => {
    if (event.isComposing || composing || event.keyCode === 229) return;
    if (event.key === "Tab") releaseFocus();
    if (event.key === "Escape") {
      event.preventDefault();
      if (picker.active) { picker.cancel(); render(); }
      else if (!$("confirm").hidden) confirmClear(false);
      else open(false);
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && root.activeElement === draft) {
      event.preventDefault();
      if (!event.repeat) add();
    }
  });
  $("add").onclick = add;
  function start(mode) {
    queue.start(route(), mode);
    render();
    draft.focus({ preventScroll: true });
  }
  $("start").onclick = () => start("auto");
  $("sendOnce").onclick = () => start("once");
  function decide(event, action) {
    if (!event.isTrusted || event.detail>1) return;
    action(snapshot());
    render();
  }
  $("notSent").onclick = event => decide(event, state => queue.reviewSend(false,state));
  $("confirmSent").onclick = event => decide(event, state => queue.reviewSend(true,state));
  $("replyDone").onclick = event => decide(event, state => queue.confirmReply(state));
  $("choose").onclick = () => {
    if (picker.active) picker.cancel();
    else picker.start();
    render();
  };
  $("pause").onclick = () => {
    queue.pause();
    render();
    draft.focus({ preventScroll: true });
  };
  $("clear").onclick = () => confirmClear($("confirm").hidden);
  $("confirm").onclick = () => { queue.clear(); render(); };
  render();
  return { render, isComposing: () => composing };
};
