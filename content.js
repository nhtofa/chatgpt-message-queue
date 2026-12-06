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
    return {route:route(),ready:enabled(el)&&!draft,busy:busy(),blocked:blocked(el),
      composerStatus:draft?"Send or clear your draft in ChatGPT to continue.":"Waiting for the ChatGPT composer.",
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
    el.focus();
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
  const host=document.createElement("div");
  host.id="message-queue-extension";
  const shadow=host.attachShadow({mode:"closed"});
  shadow.innerHTML='<style>'+
    ':host{all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483000;font:14px/1.45 system-ui,sans-serif;--bg:#fff;--soft:#f3f5f5;--line:#d9dede;--muted:#616b6b;--accent:#0b765b;--ink:#202124;color:var(--ink)}'+
    '@media(prefers-color-scheme:dark){:host{--bg:#202323;--soft:#2d3232;--line:#454b4b;--muted:#b0bbbb;--accent:#117b60;--ink:#f1f5f4}}'+
    '*{box-sizing:border-box}button,textarea{font:inherit}button{cursor:pointer;border:1px solid var(--line);border-radius:9px;padding:7px 10px;background:var(--soft);color:var(--ink)}button:disabled{opacity:.45;cursor:not-allowed}button:focus-visible,textarea:focus-visible{outline:2px solid #2b9a81;outline-offset:2px}'+
    '#toggle{background:var(--accent);color:#fff;border:none;border-radius:24px;padding:11px 17px;box-shadow:0 4px 18px #0003;float:right;font-weight:650}#panel{width:min(344px,calc(100vw - 32px));max-height:calc(100vh - 94px);overflow:auto;margin-bottom:10px;background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:15px;box-shadow:0 8px 32px #0003;color:var(--ink)}[hidden]{display:none!important}'+
    'header{display:flex;justify-content:space-between;align-items:center}h2{font-size:16px;margin:0}p{margin:4px 0 12px;color:var(--muted);font-size:12px}textarea{display:block;width:100%;min-height:76px;resize:vertical;border:1px solid var(--line);border-radius:9px;background:var(--soft);color:var(--ink);padding:10px}#add{width:100%;margin-top:7px;background:var(--accent);color:#fff;border:none;font-weight:600}#status{display:block;padding:10px;background:var(--soft);border-radius:9px;font-size:12px;overflow-wrap:anywhere;margin:12px 0}ol{list-style:none;padding:0;margin:8px 0;max-height:210px;overflow:auto}li{display:flex;align-items:flex-start;gap:8px;padding:8px 0;border-bottom:1px solid var(--line)}li span{flex:1;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}li button{padding:3px 8px}footer{display:flex;gap:6px;flex-wrap:wrap}#start{background:var(--accent);color:#fff;border:none;flex:1}.hint{margin:10px 0 0}'+
    '</style><section id="panel" aria-label="Message queue" hidden><header><h2>Message queue</h2><button id="close">Close</button></header>'+
    '<p>Write now. Send one message at a time.</p><textarea id="draft" aria-label="Message to queue" placeholder="Type your next message..."></textarea><button id="add">+ Add to queue</button>'+
    '<output id="status" role="status" aria-live="polite"></output><ol id="items" aria-label="Pending messages"></ol><footer><button id="start">Start</button><button id="pause">Pause</button><button id="clear">Clear</button></footer><p class="hint">Text only · This tab only · Keep this chat open</p></section>'+
    '<button id="toggle" aria-expanded="false">Queue (0)</button>';
  document.documentElement.append(host);
  const $=id=>shadow.getElementById(id);
  function open(on){$("panel").hidden=!on;$("toggle").setAttribute("aria-expanded",String(on));}
  $("toggle").onclick=()=>open($("panel").hidden);$("close").onclick=()=>open(false);
  let previous="";
  function render(){
    const key=JSON.stringify([q.items,q.running,q.phase,q.uncertain,q.status,route()]);
    if(key===previous)return;previous=key;
    $("toggle").textContent="Queue ("+q.items.length+")"+(q.running?" · Running":"");
    $("status").textContent=!route()&&!q.items.length?"Open a ChatGPT conversation or the home page first.":q.status;
    $("items").replaceChildren();
    q.items.forEach((text,i)=>{
      const li=document.createElement("li"),label=document.createElement("span"),remove=document.createElement("button");
      label.textContent=(i+1)+". "+(i===0&&q.uncertain?"[Check send] ":"")+text;
      remove.textContent="×";remove.setAttribute("aria-label","Remove message "+(i+1));
      remove.disabled=i===0&&q.phase==="ack";remove.onclick=()=>{q.remove(i);render();};
      li.append(label,remove);$("items").append(li);
    });
    $("start").disabled=q.running||q.uncertain||q.phase==="ack"||(!q.items.length&&q.phase==="idle")||route()!==q.route;
    $("pause").disabled=!q.running;$("clear").disabled=!q.items.length||q.phase==="ack";
  }
  function add(){if(q.add($("draft").value,route()))$("draft").value="";render();}
  $("add").onclick=add;
  $("draft").onkeydown=e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();add();}};
  $("start").onclick=()=>{q.start(route());render();};
  $("pause").onclick=()=>{q.pause();render();};
  $("clear").onclick=()=>{q.clear();render();};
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
    if(ticking)return;ticking=true;
    try{await q.tick(snapshot(),submit);}
    catch(_){q.halt("Could not read ChatGPT's interface. Review the chat before restarting.",q.phase==="ack");}
    finally{ticking=false;render();}
  },500);
  render();
})();
