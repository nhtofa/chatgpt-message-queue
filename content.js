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
  const composerSelector='[data-testid="composer"], [data-testid="composer-wrapper"]';
  const editableSelector = 'textarea, [contenteditable="true"], [contenteditable="plaintext-only"], [contenteditable=""]';
  function editor() {
    const named = find(document, ':is(#prompt-textarea, [data-testid="prompt-textarea"]):is(' + editableSelector + ')');
    if (named) return named;
    const scoped = find(document, ':is(' + composerSelector + ', #prompt-textarea) :is(' + editableSelector + ')');
    if (scoped) return scoped;
    // A rich editor in another form (for example a title or a note) is not a chat composer.
    const candidates = [...document.querySelectorAll('form .ProseMirror[contenteditable]')].filter(el =>
      el.isContentEditable && visible(el) &&
      el.closest('form').querySelector(sendSelector + ',' + stopSelector + ', #composer-submit-button, [data-testid="voice-mode-button"]'));
    return candidates.length === 1 ? candidates[0] : null;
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
  const scope=el=>el?.closest("form")||el?.closest(composerSelector)||document;
  const sendSelector='button[data-testid="send-button"], button[aria-label="Send prompt"], button[aria-label="Send message"]';
  const stopSelector='button[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="Stop streaming"], button[aria-label="Stop response"]';
  const busy=()=>!!find(document,stopSelector+', [data-is-streaming="true"], [data-streaming="true"]');
  const blocked=el=>!!find(document,'[role="dialog"], [aria-modal="true"]') || !!(el && (el.querySelector('img, [contenteditable="false"]') || find(scope(el),'[data-testid="attachment-preview"], [data-testid="file-preview"], [data-testid="remove-file-button"], button[aria-label^="Remove attachment"], button[aria-label^="Remove file"]')));
  const turnSelector = '[data-message-author-role="user"], [data-message-author-role="assistant"], [data-turn="user"], [data-turn="assistant"]';
  function renderedTurn(node) {
    if (node.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
    if (visible(node)) return true;
    // display:contents removes the wrapper's own box. Its text can still be on screen.
    if (getComputedStyle(node).display !== "contents") return false;
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible";
  }

  function readTurns() {
    const main = document.querySelector("main") || document;
    const turns = [];
    for (const node of main.querySelectorAll(turnSelector)) {
      if (node.parentElement?.closest(turnSelector) || !renderedTurn(node)) continue;
      const role = node.dataset.turn || node.dataset.messageAuthorRole;
      const inner = node.querySelector('[data-message-author-role="' + role + '"]');
      const body = inner || node;
      const wrapper = node.closest('article, [data-testid^="conversation-turn-"]') || node;
      turns.push({ role, body, wrapper });
    }
    return turns;
  }

  function snapshot() {
    const el = editor();
    const turns = readTurns();
    const users = turns.filter(turn => turn.role === "user");
    const assistants = turns.filter(turn => turn.role === "assistant");
    const user = users.at(-1)?.body;
    const assistant = assistants.at(-1);
    const last = turns.at(-1);
    const draft = !!norm(composerText(el));
    let composerStatus = "";
    if (!el) composerStatus = "ChatGPT’s message box was not found. Open the chat and check that the box is visible.";
    else if (!enabled(el)) composerStatus = "Waiting for ChatGPT to enable its message box.";
    else if (isComposing()) composerStatus = "Waiting for you to finish typing.";
    else if (draft) composerStatus = "Send or clear your draft in ChatGPT to continue.";
    return {
      route: route(), ready: !composerStatus, composerStatus, busy: busy(), blocked: blocked(el),
      users: users.length, assistants: assistants.length,
      lastUser: value(user?.querySelector(".whitespace-pre-wrap") || user),
      reply: value(assistant?.body),
      replyId: assistant?.body.dataset.messageId || assistant?.wrapper.dataset.testid || "",
      hasReply: !!assistant && last === assistant,
      error: !!last && !!find(last.wrapper, '[data-testid="retry-button"], [data-testid="error-message"]')
    };
  }
  const draftText=text=>text.replace(/\r\n?/g,"\n").replace(/\u00a0/g," ");
  async function submit(text,allowed,before){
    const el=editor(),s=snapshot();
    const unchanged=x=>x.route===before.route&&x.users===before.users&&x.assistants===before.assistants&&x.replyId===before.replyId&&x.reply===before.reply&&x.lastUser===before.lastUser;
    if(!allowed()||!el||!s.ready||s.busy||s.blocked||s.error||!canSubmit(s)||!unchanged(s))
      return {clicked:false,reason:"Page changed. Review it before restarting."};
    render();
    el.focus({preventScroll:true});
    if(el instanceof HTMLTextAreaElement){
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,text);
      el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:text}));
    }else{
      const selection=getSelection();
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
      const button=find(scope(el),sendSelector);
      if(enabled(button)){
        button.click();
        return {clicked:true};
      }
    }while(performance.now()<deadline);
    return {clicked:false,reason:"Send did not become available. Review and clear any draft before restarting."};
  }
  const {render,isComposing}=globalThis.MessageQueue.createPanel(q,route,editor);
  // A deliberate native action takes priority over the queue.
  document.addEventListener("click",e=>{
    if(!e.isTrusted||!q.running||!(e.target instanceof Element))return;
    const link=e.target.closest("a[href]");
    const switchesChat=link&&link.origin===location.origin&&link.pathname!==location.pathname
      && (link.pathname==="/" || /(?:^|\/)c\/[\w-]+\/?$/.test(link.pathname));
    if(switchesChat||e.target.closest(sendSelector+","+stopSelector)){q.pause();render();}
  },true);
  document.addEventListener("keydown",e=>{
    if(e.isTrusted&&q.running&&e.key==="Enter"&&!e.shiftKey&&e.target instanceof Element&&editor()?.contains(e.target)){q.pause();render();}
  },true);
  let ticking=false;
  setInterval(async()=>{
    if(ticking)return;
    if(!q.running && q.phase==="idle"){render();return;}
    ticking=true;
    try{await q.tick(snapshot(),submit);}
    catch(_){q.halt("Could not read ChatGPT's interface. Review the chat before restarting.",q.phase==="ack");}
    finally{ticking=false;render();}
  },500);
  render();
})();
