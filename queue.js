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
    if (noHistory(s)) return "Conversation history unavailable. Continue only if ChatGPT is idle.";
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
        phase:"idle",uncertain:false,review:null,verified:null,replyHelp:false,offer:null,indicator:null,oneSent:false,status:"Add a message, then press Start.",stable:null,flight:null,locked:false});
    }
    resetIndicator() { this.offer = null; this.indicator = null; this.verified = null; }
    useIndicator(mode,route) {
      const offer = this.offer;
      if (!offer || !this.running || this.phase !== "idle" || this.uncertain ||
          route !== this.route || offer.text !== this.items[0] || !["once","auto"].includes(mode)) return false;
      this.oneSent = false;
      this.indicator = {mode, editor:offer.editor};
      this.offer = null;
      this.stable = null;
      this.status = "Checking the message box before sending…";
      return true;
    }
    add(text,route){
      if(!norm(text)) return false;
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
      if (i === 1) this.resetIndicator();
      [this.items[i - 1], this.items[i]] = [this.items[i], this.items[i - 1]];
      this.stable = null;
      return true;
    }
    remove(i){
      if(i<0 || i>=this.items.length || (i===0 && this.phase==="ack")) return false;
      if (i === 0) this.resetIndicator();
      this.items.splice(i,1);
      if(i===0) {this.uncertain=false;this.review=null;}
      if(!this.items.length && this.phase==="idle"){
        this.running=false;this.route=null;this.status="Queue is empty.";
      }else if(!this.running && !this.uncertain && this.phase==="idle") this.status="Paused. Press Start.";
      return true;
    }
    clear(){
      if(this.phase==="ack") return false;
      this.resetIndicator();
      this.items=[];this.uncertain=false;this.review=null;this.replyHelp=false;this.running=false;this.stable=null;
      if(this.phase==="idle") this.route=null;
      this.status="Pending messages cleared.";return true;
    }
    start(route){
      if(this.uncertain) return false;
      if(!route || route!==this.route){this.status="Return to the original conversation.";return false;}
      if(!this.items.length && this.phase==="idle") return false;
      this.oneSent=false;this.running=true;this.stable=null;this.status="Waiting for a safe moment to send.";return true;
    }
    pause(){this.resetIndicator();this.replyHelp=false;this.running=false;this.stable=null;this.status="Paused. An already-sent message may still finish.";}
    halt(status,uncertain=false){
      const f=this.flight;
      this.review=uncertain && f ? {destination:f.fromHome && this.running ? f.destination : null,text:f.text,editor:f.editor,single:f.single,indicator:f.indicator,
        resume:this.running && this.route!=="/"} : null;
      this.replyHelp=false;
      this.resetIndicator();
      Object.assign(this,{running:false,phase:"idle",flight:null,stable:null,uncertain,status});
    }
    verifyTurn(s,text) {
      // A manual confirmation applies to one exact last prompt, editor and conversation.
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
      if(r.resume && !r.single && s.ready && s.empty && s.editor && s.editor===r.editor) {
        this.running=true;
        this.verifyTurn(s,r.text);
        if(r.indicator && noHistory(s)) this.indicator={mode:"auto",editor:s.editor};
        this.status="Confirmed. Preparing the next message.";
      } else this.status="Confirmed. Press Start when ready.";
      return true;
    }
    finishReply() {
      this.phase="idle";this.flight=null;this.replyHelp=false;
      if(!this.items.length) {
        this.resetIndicator();this.running=false;this.route=null;this.stable=null;this.status="All queued messages sent.";
      } else this.status=this.running?"Reply finished. Preparing the next message.":"Paused. Press Start.";
    }
    confirmReply(s) {
      if(!this.replyHelp || this.phase!=="reply" || s.route!==this.route || !this.running ||
         !s.ready || s.busy || s.blocked || s.error || s.users!==this.flight.expected ||
         s.editor!==this.flight.editor || (this.flight.acceptedId && s.userId!==this.flight.acceptedId)) return false;
      if (!this.flight.single) this.verifyTurn(s,this.flight.text);
      this.stable=null;
      this.finishReply();
      return true;
    }
    settled(s,now){
      const key=signature(s);
      if(!this.stable || this.stable.key!==key) this.stable={key,since:now};
      return now-this.stable.since>=this.settle;
    }
    async tick(s,send,now=Date.now()){
      if(this.locked || (!this.running && this.phase==="idle")) return;
      this.offer=null;this.replyHelp=false;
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
        const bySignal = f.indicator && noHistory(s) && connected && started;
        const byText = f.indicator && noHistory(s) && connected && s.newPrompt;
        if((confirmed && (!f.fromHome || s.route===f.destination)) || bySignal || byText){
          f.bySignal = !!bySignal;
          f.byText = !!byText;
          f.acceptedId = s.userId;
          this.oneSent = !!f.single;
          this.route=s.route;
          this.items.shift();this.phase="reply";f.accepted=now;f.expected=s.users;this.stable=null;
          this.status="Message sent. Waiting for its reply.";
        }else if((s.users!==f.users && !confirmed) || (newId && !matches) || s.error || now-f.sent>=this.ackTimeout){
          this.halt("Did the first message appear in the chat? Wait for its reply before confirming.",true);
        }
        return;
      }
      if(s.route!==this.route){
        this.halt("Conversation changed. Queue paused. Return to the original chat.");return;
      }
      if(this.phase==="reply"){
        const f=this.flight;
        if(s.users!==f.expected || (s.userId && f.acceptedId && s.userId!==f.acceptedId) || s.error || now-f.accepted>=this.replyTimeout){
          this.halt("Reply not verified. Review the conversation before restarting.");return;
        }
        if (f.byText && (s.busy || s.sawStart)) f.bySignal=true;
        if ((f.byText || f.bySignal) && s.editor && s.editor !== f.editor) {
          this.halt("Message box changed. Review the chat before restarting.");return;
        }
        const newReply = s.assistants>f.assistants || (s.replyId && s.replyId!==f.replyId);
        const complete = ((f.bySignal || (f.byText && s.replyActions)) && noHistory(s)) ||
          (newReply && s.hasReply && norm(s.reply));
        if(!complete && !s.busy && this.running && now-f.accepted>=3000){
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
        if(!this.settled(s,now)){
          this.status=this.running?"Checking that the reply has finished…":"Paused. Monitoring the last reply.";
          return;
        }
        this.finishReply();
        return;
      }
      if(!this.running || !this.items.length) return;
      if(s.error){this.halt("ChatGPT shows an error. Resolve it before restarting.");return;}
      if (!noHistory(s) && (this.oneSent || this.indicator?.mode === "once")) {
        this.halt("Conversation history is available again. Press Start to continue.");return;
      }
      const gate = s.busy ? "Waiting for ChatGPT to finish…" : composerBlocker(s);
      const canOffer = !gate && !newChat(s) && noHistory(s) && !!s.editor && s.empty;
      if (!canOffer || this.indicator?.editor !== s.editor) this.indicator = null;
      if (gate || this.verified?.editor!==s.editor || this.verified?.key!==signature(s)) this.verified=null;
      const verified=!!this.verified;
      const useSignal = !!this.indicator;
      if (canOffer && !useSignal) this.offer = {editor:s.editor, text:this.items[0]};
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
      if (useSignal) {
        this.flight.indicator = true;
        this.flight.single = this.indicator.mode === "once";
        if (this.flight.single) this.indicator = null;
      }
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
