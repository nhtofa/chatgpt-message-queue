/* MIT — Message Queue for ChatGPT */
(function(root){
  "use strict";
  const norm = x => String(x || "").replace(/\s+/g," ").trim();
  const signature = s => JSON.stringify([s.route,s.users,s.assistants,s.userId,s.replyId,s.reply,s.lastUser]);
  const noHistory = s => s.users === 0 && s.assistants === 0;
  const newChat = s => s.route === "/" && noHistory(s);
  const canSubmit = s => newChat(s) || (s.assistants > 0 && s.hasReply && !!norm(s.reply));
  function replyBlocker(s) {
    if (canSubmit(s)) return "";
    if (noHistory(s)) return "Waiting for a connected message box and conversation history.";
    if (!s.hasReply) return "Waiting for a reply to the last message…";
    return "Waiting for the latest reply to show content…";
  }
  function composerBlocker(s) {
    if (s.blocked) return "Close the dialog or remove attachments to continue.";
    if (!s.ready) return s.composerStatus || "Waiting for an empty composer.";
    return "";
  }
  class Queue {
    constructor({settle=4000,ackTimeout=12000,replyTimeout=3600000}={}){
      Object.assign(this,{settle,ackTimeout,replyTimeout,items:[],route:null,running:false,
        phase:"idle",uncertain:false,review:null,allowDuplicates:false,verified:null,replyHelp:false,single:false,status:"Add a message, then press Start.",stable:null,flight:null,locked:false});
    }
    resetCheck() { this.verified=null; this.stable=null; }
    duplicateBlocked(text) {
      const prompt = String(text ?? "").trim();
      return !this.allowDuplicates && !!prompt && (this.items.includes(prompt) || this.flight?.text === prompt);
    }
    add(text,route){
      if(!norm(text) || this.duplicateBlocked(text)) return false;
      if(!route){this.status="Open a ChatGPT conversation or the home page first.";return false;}
      if(!this.items.length && this.phase==="idle") this.route=route;
      if(this.route!==route){this.status="Return to the original conversation.";return false;}
      this.items.push(String(text).trim());
      if(!this.running && !this.uncertain && this.phase==="idle") this.status="Ready. Press Start.";
      return true;
    }
    moveUp(i) {
      if (!Number.isInteger(i) || i < 1 || i >= this.items.length) return false;
      if (i === 1 && (this.phase === "ack" || this.uncertain)) return false;
      [this.items[i - 1], this.items[i]] = [this.items[i], this.items[i - 1]];
      this.stable = null;
      return true;
    }
    remove(i){
      if(i<0 || i>=this.items.length || (i===0 && this.phase==="ack")) return false;
      if (i === 0) this.stable=null;
      this.items.splice(i,1);
      if(i===0) {this.uncertain=false;this.review=null;}
      if(!this.items.length && this.phase==="idle"){
        this.resetCheck();this.running=false;this.route=null;this.status="Queue is empty.";
      }else if(!this.running && !this.uncertain && this.phase==="idle") this.status="Paused. Press Start.";
      return true;
    }
    clear(){
      if(this.phase==="ack") return false;
      this.resetCheck();
      this.items=[];this.uncertain=false;this.review=null;this.replyHelp=false;this.running=false;this.stable=null;
      if(this.phase==="idle") this.route=null;
      this.status="Pending messages cleared.";return true;
    }
    start(route,mode="auto"){
      if(this.uncertain || this.running || this.phase==="ack" || (mode==="once" && this.phase!=="idle")) return false;
      if(!route || route!==this.route){this.status="Return to the original conversation.";return false;}
      if(!this.items.length && this.phase==="idle") return false;
      this.single=mode==="once";this.running=true;this.stable=null;this.status="Waiting for a safe moment to send.";return true;
    }
    pause(){this.replyHelp=false;this.running=false;this.stable=null;this.status="Paused. An already-sent message may still finish.";}
    halt(status,uncertain=false){
      const f=this.flight;
      this.review=uncertain && f ? {destination:f.fromHome && this.running ? f.destination : null,text:f.text,editor:f.editor,single:f.single,
        resume:this.running && this.route!=="/"} : null;
      this.replyHelp=false;
      this.resetCheck();
      Object.assign(this,{running:false,phase:"idle",flight:null,stable:null,uncertain,status});
    }
    verifyTurn(s,text) {
      // A completion signal applies only to this exact turn and editor.
      if (s.editor && s.empty && !canSubmit(s) && s.users && norm(s.lastUser)===norm(text)) {
        this.verified={editor:s.editor,key:signature(s)};
      }
    }
    // User decisions always apply to the original item in the original conversation.
    reviewSend(sent,s) {
      const r=this.review;
      if(!r || !this.uncertain || !s.route || s.route!==(r.destination || this.route) || this.items[0]!==r.text) return false;
      if(sent && (s.busy || s.blocked || s.error)) {
        this.status="Check the chat and wait until the reply has finished.";return false;
      }
      if(r.destination) this.route=r.destination;
      this.uncertain=false;this.review=null;
      if(!sent) {
        this.status="First message kept. Check the chat before pressing Start to retry.";
        return true;
      }
      this.items.shift();
      if(!this.items.length) {
        this.route=null;this.status="All queued messages sent.";return true;
      }
      if(s.editor===r.editor) this.verifyTurn(s,r.text);
      if(r.resume && !r.single && s.ready && s.empty && s.editor && s.editor===r.editor) {
        this.running=true;
        this.status="Confirmed. Preparing the next message.";
      } else this.status="Confirmed. Press Start when ready.";
      return true;
    }
    finishReply() {
      this.phase="idle";this.flight=null;this.replyHelp=false;
      if(!this.items.length) {
        this.resetCheck();this.running=false;this.route=null;this.stable=null;this.status="All queued messages sent.";
      } else if(this.single && this.running) {
        this.running=false;this.stable=null;this.status="One message sent. Press Start to continue.";
      } else this.status=this.running?"Reply finished. Preparing the next message.":"Paused. Press Start.";
    }
    confirmReply(s) {
      if(!this.replyHelp || this.phase!=="reply" || s.route!==this.route || !this.running ||
         !s.ready || s.busy || s.blocked || s.error || s.users!==this.flight.expected ||
         s.editor!==this.flight.editor || (this.flight.acceptedId && s.userId!==this.flight.acceptedId)) return false;
      this.verifyTurn(s,this.flight.text);
      this.stable=null;
      this.finishReply();
      return true;
    }
    settled(s,now,delay=this.settle){
      const key=signature(s);
      const text=norm(s.observedReply);
      if(!this.stable || this.stable.key!==key || this.stable.editor!==s.editor || this.stable.text!==text)
        this.stable={key,editor:s.editor,text,since:now};
      return now-this.stable.since>=delay;
    }
    async tick(s,send,now=Date.now()){
      if(this.locked || (!this.running && this.phase==="idle")) return;
      this.replyHelp=false;
      if(this.phase==="ack"){
        const f=this.flight;
        const matches=norm(s.lastUser)===norm(f.text);
        // Virtualized chats can recycle a row while keeping the same number of messages.
        const newId=!!s.userId && !!f.userId && s.userId!==f.userId;
        const advanced=s.users===f.users+1 && (!s.userId || !f.userId || newId);
        const confirmed=matches && (advanced || (newId && s.users>0 && s.users<=f.users));
        if(f.fromHome && s.route && s.route!=="/" && !f.destination && (s.users===0 || confirmed)){
          f.destination=s.route;
        }
        if(s.route!==this.route && s.route!==f.destination){
          this.halt("Conversation changed. Check the first prompt in the original chat.",true);return;
        }
        // A cleared field by itself is insufficient. Require a new prompt or live generation.
        const connected = f.editor && f.editor===s.editor && s.empty && !s.error;
        const started = !!(s.busy || s.sawStart);
        const untagged = connected && f.users===0 && s.users===0;
        const bySignal = untagged && started && !f.fromHome;
        const byText = untagged && s.newPrompt && (!f.fromHome || s.route===f.destination);
        if((confirmed && (!f.fromHome || s.route===f.destination)) || bySignal || byText){
          f.bySignal = started;
          f.acceptedId = s.userId;
          this.route=s.route;
          this.items.shift();this.phase="reply";f.accepted=now;f.expected=s.users;this.stable=null;
          this.status="Message sent. Waiting for its reply.";
        }else if((!noHistory(s) && s.users!==f.users && !confirmed) || (newId && !matches) || s.error || now-f.sent>=this.ackTimeout){
          this.halt("Did the first message appear in the chat? Wait for its reply before confirming.",true);
        }
        return;
      }
      if(s.route!==this.route){
        this.halt("Conversation changed. Queue paused. Return to the original chat.");return;
      }
      if(this.phase==="reply"){
        const f=this.flight;
        // Some layouts attach author metadata after displaying the plain prompt.
        if(!f.expected && s.users===1 && norm(s.lastUser)===norm(f.text)) {
          f.expected=1;f.acceptedId=s.userId;
        }
        if(s.users!==f.expected || (s.userId && f.acceptedId && s.userId!==f.acceptedId) || s.error || now-f.accepted>=this.replyTimeout){
          this.halt("Reply not verified. Review the conversation before restarting.");return;
        }
        if (s.busy || s.sawStart) f.bySignal=true;
        if (!f.expected && s.editor && s.editor !== f.editor) {
          this.halt("Message box changed. Review the chat before restarting.");return;
        }
        const newReply = s.assistants>f.assistants || (s.replyId && s.replyId!==f.replyId);
        const markedReply = newReply && s.hasReply && norm(s.reply);
        const plainReply = s.newPrompt && norm(s.observedReply);
        const signal = f.bySignal || (s.newPrompt && s.replyActions);
        const complete = markedReply || signal || plainReply;
        if(!complete && !s.busy && this.running && now-f.accepted>=30000){
          this.stable=null;
          this.replyHelp=!composerBlocker(s);
          this.status=composerBlocker(s) || "Message sent. Confirm only when the reply is complete.";
          return;
        }
        const waiting = !complete || s.busy
          ? "Waiting for the reply to finish…" : composerBlocker(s);
        if(waiting){
          this.stable=null;this.status=this.running?waiting:"Paused. Monitoring the last reply.";return;
        }
        // A plain response has no explicit end marker. Require six quiet seconds.
        const delay = plainReply && !signal && !markedReply ? Math.max(6000,this.settle) : this.settle;
        if(!this.settled(s,now,delay)){
          this.status=this.running?"Checking that the reply has finished…":"Paused. Monitoring the last reply.";
          return;
        }
        this.verifyTurn(s,f.text);
        this.finishReply();
        return;
      }
      if(!this.running || !this.items.length) return;
      if(s.error){this.halt("ChatGPT shows an error. Resolve it before restarting.");return;}
      const gate = s.busy ? "Waiting for ChatGPT to finish…" : composerBlocker(s);
      if (this.verified && (this.verified.editor!==s.editor || this.verified.key!==signature(s))) this.verified=null;
      // Start can be pressed while the previous, manually submitted prompt is streaming.
      if(s.busy && s.empty && s.editor && norm(s.lastUser)) this.verifyTurn(s,s.lastUser);
      const verified=!!this.verified;
      const useSignal = !gate && !newChat(s) && noHistory(s) && !!s.editor && s.empty;
      const waiting = gate || (useSignal || verified ? "" : replyBlocker(s));
      if(waiting){
        this.stable=null;this.status=waiting;return;
      }
      if(!this.settled(s,now)){
        this.status="Preparing the next message…";
        return;
      }
      this.stable=null;
      this.verified=null;
      this.flight={text:this.items[0],editor:s.editor,userId:s.userId,users:s.users,assistants:s.assistants,replyId:s.replyId,sent:now,fromHome:newChat(s)};
      this.flight.single=this.single;
      this.phase="ack";this.locked=true;this.status="Submitting one message...";
      try{
        const result=await send(this.flight.text,()=>this.running && this.route===s.route,s,useSignal,verified);
        if(!result || !result.clicked) this.halt(result?.reason || "Send was not attempted. Check the composer.");
        else this.status="Waiting for send confirmation...";
      }catch(_){this.halt("Send outcome uncertain. Verify the first item before removing it.",true);}
      finally{this.locked=false;}
    }
  }
  if(typeof module!=="undefined" && module.exports) module.exports={Queue,norm,canSubmit};
  else root.MessageQueue={Queue,norm,canSubmit};
})(globalThis);
