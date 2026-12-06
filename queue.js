/* MIT — Message Queue for ChatGPT */
(function(root){
  "use strict";
  const norm = x => String(x || "").replace(/\s+/g," ").trim();
  const signature = s => JSON.stringify([s.route,s.users,s.assistants,s.replyId,s.reply,s.lastUser]);
  const newChat = s => s.route === "/" && s.users === 0 && s.assistants === 0;
  const canSubmit = s => newChat(s) || (s.assistants > 0 && s.hasReply && !!norm(s.reply));
  function replyBlocker(s) {
    if (canSubmit(s)) return "";
    if (s.users === 0 && s.assistants === 0) return "Conversation history not detected. Scroll to the latest reply.";
    if (!s.hasReply) return "Waiting for a reply to the last message…";
    return "Waiting for the latest reply to show content…";
  }
  function composerBlocker(s) {
    if (s.blocked) return "Close the dialog or remove attachments to continue.";
    if (!s.ready) return s.composerStatus || "Waiting for an empty composer.";
    return "";
  }
  class Queue {
    constructor({settle=4000,ackTimeout=20000,replyTimeout=3600000}={}){
      Object.assign(this,{settle,ackTimeout,replyTimeout,items:[],route:null,running:false,
        phase:"idle",uncertain:false,status:"Add a message, then press Start.",stable:null,flight:null,locked:false});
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
      [this.items[i - 1], this.items[i]] = [this.items[i], this.items[i - 1]];
      this.stable = null;
      return true;
    }
    remove(i){
      if(i<0 || i>=this.items.length || (i===0 && this.phase==="ack")) return false;
      this.items.splice(i,1);
      if(i===0) this.uncertain=false;
      if(!this.items.length && this.phase==="idle"){
        this.running=false;this.route=null;this.status="Queue is empty.";
      }else if(!this.running && !this.uncertain && this.phase==="idle") this.status="Paused. Press Start.";
      return true;
    }
    clear(){
      if(this.phase==="ack") return false;
      this.items=[];this.uncertain=false;this.running=false;this.stable=null;
      if(this.phase==="idle") this.route=null;
      this.status="Pending messages cleared.";return true;
    }
    start(route){
      if(this.uncertain){this.status="Check the first message, then remove it before restarting.";return false;}
      if(!route || route!==this.route){this.status="Return to the original conversation.";return false;}
      if(!this.items.length && this.phase==="idle") return false;
      this.running=true;this.stable=null;this.status="Waiting for a safe moment to send.";return true;
    }
    pause(){this.running=false;this.stable=null;this.status="Paused. An already-sent message may still finish.";}
    halt(status,uncertain=false){
      Object.assign(this,{running:false,phase:"idle",flight:null,stable:null,uncertain,status});
    }
    settled(s,now){
      const key=signature(s);
      if(!this.stable || this.stable.key!==key) this.stable={key,since:now};
      return now-this.stable.since>=this.settle;
    }
    async tick(s,send,now=Date.now()){
      if(this.locked || (!this.running && this.phase==="idle")) return;
      if(this.phase==="ack"){
        const f=this.flight;
        const confirmed=s.users===f.users+1 && norm(s.lastUser)===norm(f.text);
        if(f.fromHome && s.route && s.route!=="/" && !f.destination && (s.users===0 || confirmed)){
          f.destination=s.route;
        }
        if(s.route!==this.route && s.route!==f.destination){
          this.halt("Conversation changed. Verify the first message before removing it.",true);return;
        }
        if(confirmed && (!f.fromHome || s.route===f.destination)){
          this.route=s.route;
          this.items.shift();this.phase="reply";f.accepted=now;f.expected=s.users;this.stable=null;
          this.status="Message sent. Waiting for its reply.";
        }else if((s.users!==f.users && !confirmed) || s.error || now-f.sent>=this.ackTimeout){
          this.halt("Send not confirmed. Check the chat and remove the first item before restarting. No automatic retry.",true);
        }
        return;
      }
      if(s.route!==this.route){
        this.halt("Conversation changed. Queue paused. Return to the original chat.");return;
      }
      if(this.phase==="reply"){
        const f=this.flight;
        if(s.users!==f.expected || s.error || now-f.accepted>=this.replyTimeout){
          this.halt("Reply not verified. Review the conversation before restarting.");return;
        }
        const newReply=s.assistants>f.assistants || (s.replyId && s.replyId!==f.replyId);
        const waiting = !newReply || !s.hasReply || !norm(s.reply) || s.busy
          ? "Waiting for the reply to finish…" : composerBlocker(s);
        if(waiting){
          this.stable=null;this.status=this.running?waiting:"Paused. Monitoring the last reply.";return;
        }
        if(!this.settled(s,now)){
          this.status=this.running?"Checking that the reply has finished…":"Paused. Monitoring the last reply.";
          return;
        }
        this.phase="idle";this.flight=null;
        if(!this.items.length){this.running=false;this.route=null;this.stable=null;this.status="All queued messages sent.";}
        else this.status=this.running?"Reply finished. Preparing the next message.":"Paused. Press Start.";
        return;
      }
      if(!this.running || !this.items.length) return;
      if(s.error){this.halt("ChatGPT shows an error. Resolve it before restarting.");return;}
      const waiting = s.busy ? "Waiting for ChatGPT to finish…"
        : composerBlocker(s) || replyBlocker(s);
      if(waiting){
        this.stable=null;this.status=waiting;return;
      }
      if(!this.settled(s,now)){
        this.status="Preparing the next message…";
        return;
      }
      this.stable=null;
      this.flight={text:this.items[0],users:s.users,assistants:s.assistants,replyId:s.replyId,sent:now,fromHome:newChat(s)};
      this.phase="ack";this.locked=true;this.status="Submitting one message...";
      try{
        const result=await send(this.flight.text,()=>this.running && this.route===s.route,s);
        if(!result || !result.clicked) this.halt(result?.reason || "Send was not attempted. Check the composer.");
        else this.status="Waiting for send confirmation...";
      }catch(_){this.halt("Send outcome uncertain. Verify the first item before removing it.",true);}
      finally{this.locked=false;}
    }
  }
  if(typeof module!=="undefined" && module.exports) module.exports={Queue,norm,canSubmit};
  else root.MessageQueue={Queue,norm,canSubmit};
})(globalThis);
