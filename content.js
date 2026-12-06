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
  const editor=()=>find(document,'#prompt-textarea[contenteditable="true"], textarea#prompt-textarea, [data-testid="prompt-textarea"][contenteditable="true"], textarea[data-testid="prompt-textarea"]')
    || find(document,'[data-testid="composer"] .ProseMirror[contenteditable="true"]');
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
  function snapshot(){
    const el=editor();
    const draft=!!norm(composerText(el));
    const turns=[...(document.querySelector("main")||document).querySelectorAll('[data-message-author-role="user"], [data-message-author-role="assistant"]')].filter(t=>!t.parentElement?.closest("[data-message-author-role]") && visible(t));
    const users=turns.filter(t=>t.dataset.messageAuthorRole==="user");
    const assistants=turns.filter(t=>t.dataset.messageAuthorRole==="assistant");
    const u=users.at(-1),a=assistants.at(-1);
    const article=a?.closest('article, [data-testid^="conversation-turn-"]')||a;
    const last=turns.at(-1);
    const lastTurn=last?.closest('article, [data-testid^="conversation-turn-"]')||last;
    return {route:route(),ready:enabled(el)&&!draft&&!isComposing(),busy:busy(),blocked:blocked(el),
      composerStatus:isComposing()?"Waiting for you to finish typing.":draft?"Send or clear your draft in ChatGPT to continue.":"Waiting for the ChatGPT composer.",
      users:users.length,assistants:assistants.length,lastUser:value(u?.querySelector(".whitespace-pre-wrap")||u),
      reply:value(a),replyId:a?.dataset.messageId||article?.dataset.testid||"",
      hasReply:!!a&&last===a,error:!!lastTurn&&!!find(lastTurn,'[data-testid="retry-button"], [data-testid="error-message"]')};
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
