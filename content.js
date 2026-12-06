/* MIT — Message Queue for ChatGPT */
(()=>{
  "use strict";
  if(!globalThis.MessageQueue || document.getElementById("message-queue-extension")) return;
  const {Queue,norm,canSubmit}=globalThis.MessageQueue;
  const q=new Queue();
  const visible=el=>!!(el && el.getClientRects().length && getComputedStyle(el).visibility==="visible");
  const find=(scope,sel)=>[...scope.querySelectorAll(sel)].find(visible)||null;
  const route=()=>{
    const path=location.pathname.replace(/\/+$/,"");
    if(!path && !location.search) return "/";
    return /(?:^|\/)c\/[\w-]+$/.test(path)?path:null;
  };
  const turnSelector = '[data-message-author-role="user"], [data-message-author-role="assistant"], [data-turn="user"], [data-turn="assistant"], [data-author-role="user"], [data-author-role="assistant"]';
  const promptSelector = '#prompt-textarea, [data-testid="prompt-textarea"], textarea[name="prompt-textarea"]';
  const composerSelector = '[data-testid="composer"], [data-testid="composer-wrapper"], [data-testid="composer-container"], [data-composer-surface], #thread-bottom';
  const editableSelector = 'textarea, [contenteditable]:not([contenteditable="false" i])';
  const excluded = turnSelector + ', [data-testid^="conversation-turn-"], [hidden], [inert], [aria-hidden="true"], [role="dialog"], [aria-modal="true"], [role="search"], [role="searchbox"], nav, [role="navigation"], [aria-label="Search" i], [type="search"]';
  const sendSelector = 'button[data-testid="send-button"], button[data-testid="composer-send-button"], button[aria-label="Send prompt" i], button[aria-label="Send message" i], button[aria-label="Send" i]';
  const stopSelector = 'button[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="Stop streaming"], button[aria-label="Stop response"]';
  const voiceSelector = '[data-testid="voice-mode-button"], [data-testid="voice-button"], [data-testid="dictation-button"]';
  // The same control can switch from Voice to Send to Stop. Its ID only locates the editor.
  const nearbyControl = sendSelector + ', ' + stopSelector + ', ' + voiceSelector + ', button#composer-submit-button';
  const missing = "Which box do you use to message ChatGPT?";
  let chosen = null;
  const picker = {
    missing, active: false, hint: "",
    start() {
      if (!q.running || q.status !== missing || q.route !== route()) return;
      this.active = true;
      this.hint = "Click inside ChatGPT’s usual message box. The queue will resume.";
      q.stable = null;
    },
    cancel() { this.active = false; this.hint = ""; }
  };
  function eligible(el) {
    if (!el?.isConnected || !visible(el) || el.closest(excluded)) return false;
    if (!(el instanceof HTMLTextAreaElement) && (!el.isContentEditable || el.parentElement?.isContentEditable)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && el.checkVisibility({checkOpacity:true});
  }
  function controls(container, selector) {
    return [...container.querySelectorAll(selector)].filter(button => visible(button) && button.checkVisibility({checkOpacity:true}) && !button.closest(excluded));
  }
  // Search locally, never pair a note or sidebar field with a Send button elsewhere on the page.
  function controlRegion(el, selector = nearbyControl) {
    for (let area = el.parentNode; area && area !== document.body; area = area.parentNode || area.host) {
      if (area === document || area === document.documentElement) break;
      if (controls(area, selector).length) return area;
      if (area.matches?.('form, main, [role=main], aside, [role="complementary"]')) break;
    }
    return null;
  }
  const scope = el => el.closest("form") || el.closest(composerSelector) || controlRegion(el) || el.parentNode;
  function editor() {
    if (picker.active) return null;
    if (chosen) {
      // If the selected editor disappears, do not silently switch to the other candidate.
      if (chosen.path === route()) return eligible(chosen.el) ? chosen.el : null;
      chosen = null;
    }
    const hosts = [...document.querySelectorAll(editableSelector)].filter(eligible);
    const named = hosts.filter(el => el.closest(promptSelector));
    if (named.length) return named.length === 1 ? named[0] : null;
    const scoped = hosts.filter(el => el.closest(composerSelector));
    if (scoped.length) return scoped.length === 1 ? scoped[0] : null;
    const paired = hosts.filter(el => {
      if (el.closest('aside, [role="complementary"]')) return false;
      const region = controlRegion(el);
      if (!region) return false;
      // Generic Send buttons can also belong to feedback forms or other tools.
      if (controls(region, '#composer-submit-button, [data-testid="send-button"], [data-testid="composer-send-button"], [data-testid="voice-mode-button"]').length) return true;
      return !region.matches?.("main, [role=main]") && el.matches('.ProseMirror, [data-lexical-editor="true"], [role="textbox"], textarea') &&
        controls(region, nearbyControl).some(button => !button.matches('[aria-label="Send" i]'));
    });
    return paired.length === 1 ? paired[0] : null;
  }
  function sendButton(el) {
    const area = controlRegion(el, sendSelector);
    if (!area) return null;
    const matches = controls(area, sendSelector).filter(button => !button.matches(voiceSelector + ", " + stopSelector));
    return matches.length === 1 ? matches[0] : null;
  }
  const value=el=>!el?"":("value" in el?el.value:el.innerText||el.textContent||"");
  function composerText(el){
    if(!el || el instanceof HTMLTextAreaElement) return value(el);
    const blocks=[...el.childNodes];
    if(!blocks.length || !blocks.every(node=>node instanceof HTMLElement && node.matches("p, div"))) return value(el);
    // Read each editor block as one line. Chrome's innerText adds extra spacing around paragraphs.
    return blocks.map(block=>block.childNodes.length===1 && block.firstChild.nodeName==="BR"?"":block.innerText).join("\n");
  }
  const enabled=el=>!!el && !el.matches(":disabled, [readonly], [aria-disabled=true], [aria-readonly=true]");
  function busy(el) {
    const selector = stopSelector + ', [data-is-streaming="true"], [data-streaming="true"]';
    return !!find(document, selector) || !!(el && el.getRootNode() !== document && find(el.getRootNode(), selector));
  }
  const blocked=el=>!!find(document,'[role="dialog"], [aria-modal="true"]') || !!(el && (el.querySelector('img, [contenteditable="false"]') || find(scope(el),'[data-testid="attachment-preview"], [data-testid="file-preview"], [data-testid="remove-file-button"], button[aria-label^="Remove attachment"], button[aria-label^="Remove file"]')));
  function renderedTurn(node) {
    if (node.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
    if (visible(node)) return true;
    // display:contents removes the wrapper's own box. Its text can still be on screen.
    if (getComputedStyle(node).display !== "contents") return false;
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible";
  }

  function scanTurns(root) {
    const turns = [];
    const groups = '[data-testid^="conversation-turn-"]';
    const selector = turnSelector + ', ' + groups;
    for (const node of root.querySelectorAll(selector)) {
      if (node.parentElement?.closest(selector) || node.closest('nav, [role="navigation"], [role="dialog"], [contenteditable="true"]') || !renderedTurn(node)) continue;
      // Prefer author metadata. Count wrappers and nested message bodies as a single turn.
      const tagged = node.matches(turnSelector) ? node : node.querySelector(turnSelector);
      let role = tagged?.dataset.messageAuthorRole || tagged?.dataset.turn || tagged?.dataset.authorRole;
      let body = tagged?.querySelector('[data-message-author-role="' + role + '"]') || tagged;
      if (!role) {
        // These classes are common elsewhere. Only use them within an actual conversation turn.
        const answer = find(node, '.markdown, [data-testid="assistant-message"]');
        const prompt = find(node, '.user-message-bubble-color, [data-testid="user-message"], .whitespace-pre-wrap');
        if (answer && !prompt?.contains(answer)) { role = "assistant"; body = answer; }
        else if (prompt && !answer) { role = "user"; body = prompt; }
      }
      const wrapper = node.closest(groups + ', article') || node;
      turns.push({role, body, wrapper});
    }
    return turns;
  }

  function readTurns(el) {
    // Workspaces can have several main regions. Start with the selected editor's own region.
    const scopes = new Set([el?.closest('main, [role="main"]'), el?.getRootNode(), document]);
    for (const root of scopes) {
      if (!root) continue;
      const turns = scanTurns(root);
      if (turns.length) return turns;
    }
    return [];
  }

  function snapshot() {
    const el = editor();
    const turns = readTurns(el);
    const users = turns.filter(turn => turn.role === "user");
    const assistants = turns.filter(turn => turn.role === "assistant");
    const user = users.at(-1)?.body;
    const assistant = assistants.at(-1);
    const last = turns.at(-1);
    const draft = !!norm(composerText(el));
    let composerStatus = "";
    if (!el) composerStatus = missing;
    else if (!enabled(el)) composerStatus = "Waiting for ChatGPT to enable its message box.";
    else if (isComposing()) composerStatus = "Waiting for you to finish typing.";
    else if (draft) composerStatus = "Send or clear your draft in ChatGPT to continue.";
    return {
      editor: el, empty: !!el && !draft, route: route(), ready: !composerStatus, composerStatus, busy: busy(el), blocked: blocked(el),
      users: users.length, assistants: assistants.length,
      lastUser: value(user?.querySelector(".whitespace-pre-wrap") || user),
      reply: value(assistant?.body),
      replyId: assistant?.body.dataset.messageId || assistant?.wrapper.dataset.testid || "",
      hasReply: !!assistant && last === assistant,
      error: !!find(last?.wrapper || document, '[data-testid="retry-button"], [data-testid="error-message"]')
    };
  }
  const draftText=text=>text.replace(/\r\n?/g,"\n").replace(/\u00a0/g," ");
  async function submit(text,allowed,before,useSignal){
    const el=editor(),s=snapshot();
    const unchanged=x=>x.route===before.route&&x.users===before.users&&x.assistants===before.assistants&&x.replyId===before.replyId&&x.reply===before.reply&&x.lastUser===before.lastUser;
    const confirmedIdle = useSignal && before.editor === el && s.empty && s.users === 0 && s.assistants === 0;
    if(!allowed()||!el||!s.ready||s.busy||s.blocked||s.error||(!canSubmit(s) && !confirmedIdle)||!unchanged(s))
      return {clicked:false,reason:"Page changed. Review it before restarting."};
    render();
    el.focus({preventScroll:true});
    if(el.getRootNode().activeElement!==el || !eligible(el) || norm(composerText(el)))
      return {clicked:false,reason:"Couldn’t focus the empty message box. Check the chat and try again."};
    if(el instanceof HTMLTextAreaElement){
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,text);
      el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:text}));
    }else{
      const selection=el.getRootNode().getSelection?.() || getSelection();
      if(!selection) return {clicked:false,reason:"Composer unavailable."};
      const range=document.createRange();range.selectNodeContents(el);
      selection.removeAllRanges();selection.addRange(range);
      document.execCommand("insertText",false,text);
    }
    const deadline=performance.now()+4000;
    const expected=draftText(text);
    do{
      await new Promise(resolve=>setTimeout(resolve,75));
      const after=snapshot();
      if(!allowed()||editor()!==el||!unchanged(after)||after.busy||after.blocked||after.error||!enabled(el)||draftText(composerText(el))!==expected)
        return {clicked:false,reason:"Composer changed before Send. Review and clear any draft before restarting."};
      const button=sendButton(el);
      if(enabled(button)){
        button.click();
        // Detect short replies that start and finish between the normal half-second checks.
        if (useSignal) {
          const until = performance.now() + 500;
          do {
            if (busy(el) && !norm(composerText(el))) return {clicked:true, sawStart:true};
            await new Promise(resolve => setTimeout(resolve, 40));
          } while (performance.now() < until && allowed() && el.isConnected);
        }
        return {clicked:true};
      }
    }while(performance.now()<deadline);
    return {clicked:false,reason:"Send did not become available. Review and clear any draft before restarting."};
  }
  const {render,isComposing}=globalThis.MessageQueue.createPanel(q,route,editor,picker);
  document.addEventListener("click", event => {
    if (!picker.active || !event.isTrusted || !q.running || q.route !== route()) return;
    if (event.target === document.getElementById("message-queue-extension")) return;
    const path = event.composedPath();
    const el = path.find(node => node instanceof Element && node.matches(editableSelector) && eligible(node));
    if (!el || path.some(node => node instanceof Element && node.matches(excluded)) ||
        (!controlRegion(el) && !el.closest(promptSelector + ", " + composerSelector) &&
          el.parentElement?.querySelector('button[type="submit"]'))) {
      picker.hint = "That isn’t an editable chat box. Click where you usually type a prompt.";
    } else {
      chosen = {el, path: route()};
      picker.cancel();
      q.stable = null;
      q.status = "Message box connected. Checking the chat…";
    }
    render();
  }, true);
  document.addEventListener("keydown", event => {
    if (picker.active && event.key === "Escape") { picker.cancel(); render(); }
  }, true);
  // A deliberate native action takes priority over the queue.
  document.addEventListener("click",e=>{
    if(!e.isTrusted||!q.running||!(e.target instanceof Element))return;
    const link=e.target.closest("a[href]");
    const switchesChat=link&&link.origin===location.origin&&link.pathname!==location.pathname
      && (link.pathname==="/" || /(?:^|\/)c\/[\w-]+\/?$/.test(link.pathname));
    if(switchesChat||e.composedPath().some(node=>node instanceof Element && node.matches(sendSelector+","+stopSelector))){q.pause();render();}
  },true);
  document.addEventListener("keydown",e=>{
    if(e.isTrusted&&q.running&&e.key==="Enter"&&!e.shiftKey&&e.composedPath().includes(editor())){q.pause();render();}
  },true);
  let ticking=false;
  setInterval(async()=>{
    if(ticking)return;
    if (chosen && (chosen.path !== route() || (!q.items.length && q.phase === "idle"))) chosen = null;
    if (picker.active && (!q.running || q.route !== route())) picker.cancel();
    if(!q.running && q.phase==="idle"){render();return;}
    ticking=true;
    try{await q.tick(snapshot(),submit);}
    catch(_){q.halt("Could not read ChatGPT's interface. Review the chat before restarting.",q.phase==="ack");}
    finally{ticking=false;render();}
  },500);
  render();
})();
