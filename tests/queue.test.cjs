const test=require("node:test");
const assert=require("node:assert/strict");
const {Queue}=require("../queue.js");
const route="/c/example";
const view=(x={})=>({route,ready:true,busy:false,blocked:false,error:false,users:1,assistants:1,replyId:"a1",reply:"Initial answer",lastUser:"Initial question",hasReply:true,...x});
const setup=(mode="auto")=>{
  const q=new Queue({settle:100,ackTimeout:500,replyTimeout:1000});
  q.add("First",route);q.add("Second",route);q.start(route,mode);
  const calls=[];const send=async text=>{calls.push(text);return {clicked:true};};
  return {q,calls,step:(t,x)=>q.tick(view(x),send,t)};
};
const answer={users:2,lastUser:"First",assistants:2,replyId:"a2",reply:"Answer"};
test("FIFO: wait for ack and a stable new reply",async()=>{
  const {q,calls,step}=setup();
  await step(0,{busy:true});await step(1000,{busy:true});assert.deepEqual(calls,[]);
  await step(1100);await step(1200);assert.deepEqual(calls,["First"]);
  await step(1250);assert.equal(q.items.length,2);
  await step(1300,{users:2,lastUser:"First",hasReply:false,busy:true});
  assert.deepEqual(q.items,["Second"]);
  await step(1350,{...answer,busy:true});await step(1400,answer);
  await step(1450,{...answer,reply:"Extended"});await step(1550,{...answer,reply:"Extended"});
  assert.equal(q.phase,"idle");
  await step(1600,{...answer,reply:"Extended"});await step(1700,{...answer,reply:"Extended"});
  assert.deepEqual(calls,["First","Second"]);
});
test("unconfirmed send never retries",async()=>{
  const {q,calls,step}=setup();
  await step(0);await step(100);await step(601);await step(700);
  assert.equal(q.uncertain,true);assert.equal(q.start(route),false);
  assert.deepEqual(calls,["First"]);assert.deepEqual(q.items,["First","Second"]);
  q.remove(0);assert.equal(q.uncertain,false);
});
test("wrong user turn is retained for review",async()=>{
  const {q,calls,step}=setup();await step(0);await step(100);await step(150,{users:2,lastUser:"Different"});
  assert.equal(q.uncertain,true);assert.equal(q.items[0],"First");assert.equal(calls.length,1);
});
test("navigation pauses and binds queue to original chat",async()=>{
  const {q,calls,step}=setup();await step(0);await step(200,{route:"/c/other"});
  assert.equal(q.running,false);assert.equal(q.start("/c/other"),false);assert.equal(q.add("Wrong chat","/c/other"),false);assert.deepEqual(calls,[]);
});
test("pause still monitors already-sent message",async()=>{
  const {q,calls,step}=setup();await step(0);await step(100);q.pause();
  await step(150,{users:2,lastUser:"First"});await step(200,answer);await step(300,answer);await step(500,answer);
  assert.deepEqual(calls,["First"]);assert.equal(q.running,false);assert.deepEqual(q.items,["Second"]);
});
test("draft, modal, busy, missing reply and error block sends",async()=>{
  const {q,calls,step}=setup();await step(0,{ready:false});await step(200,{ready:false});await step(400,{blocked:true});
  await step(600,{hasReply:false});await step(800,{busy:true});await step(1000,{error:true});
  assert.equal(q.running,false);assert.deepEqual(calls,[]);
});
test("unverified reply times out without advancing",async()=>{
  const {q,calls,step}=setup();await step(0);await step(100);await step(150,{users:2,lastUser:"First"});
  await step(300,{users:2,lastUser:"First"});await step(1200,{users:2,lastUser:"First"});
  assert.equal(q.running,false);assert.deepEqual(q.items,["Second"]);assert.deepEqual(calls,["First"]);
});
test("composer failure retains the message",async()=>{
  const {q}=setup();const noSend=async()=>({clicked:false,reason:"Editor changed"});
  await q.tick(view(),noSend,0);await q.tick(view(),noSend,100);
  assert.equal(q.running,false);assert.equal(q.items[0],"First");assert.equal(q.uncertain,false);
});
test("navigation after click marks send uncertain",async()=>{
  const {q,calls,step}=setup();await step(0);await step(100);await step(150,{route:"/c/other"});
  assert.equal(q.uncertain,true);assert.deepEqual(calls,["First"]);
});
test("no overlapping sends or deleting in-flight item",async()=>{
  const {q}=setup();let release,count=0;
  const send=()=>{count++;return new Promise(r=>{release=r;});};
  await q.tick(view(),send,0);const pending=q.tick(view(),send,100);await q.tick(view(),send,101);
  assert.equal(count,1);assert.equal(q.remove(0),false);assert.equal(q.clear(),false);
  release({clicked:true});await pending;assert.equal(q.phase,"ack");
});
test("multiline text retained; empty/new-chat input rejected",()=>{
  const q=new Queue();assert.equal(q.add(" ",route),false);assert.equal(q.add("Hello",null),false);
  assert.equal(q.add("Line one\nLine two",route),true);assert.equal(q.items[0],"Line one\nLine two");q.clear();assert.equal(q.route,null);
});

test("a new chat sends only from an empty home page and adopts its confirmed conversation", async () => {
  const q = new Queue({ settle: 100 });
  const home = { route: "/", users: 0, assistants: 0, replyId: "", reply: "", lastUser: "", hasReply: false };
  const calls = [];
  const send = async text => { calls.push(text); return { clicked: true }; };

  q.add("First", "/");
  q.add("Second", "/");
  assert.equal(q.start("/"), true);
  await q.tick(view(home), send, 0);
  await q.tick(view(home), send, 100);
  assert.deepEqual(calls, ["First"]);

  await q.tick(view({ ...home, users: 1, lastUser: "First" }), send, 200);
  assert.deepEqual(q.items, ["First", "Second"]);
  await q.tick(view({ ...home, route, users: 1, lastUser: "First", busy: true }), send, 300);
  assert.equal(q.route, route);
  assert.deepEqual(q.items, ["Second"]);
  assert.equal(q.phase, "reply");
});

test("a new chat send pauses if the opened conversation contains an unrelated first message", async () => {
  const q = new Queue({ settle: 0 });
  q.add("First", "/");
  q.add("Second", "/");
  q.start("/");
  await q.tick(view({ route: "/", users: 0, assistants: 0, hasReply: false }), async () => ({ clicked: true }), 0);
  await q.tick(view({ users: 1, lastUser: "Unrelated" }), () => assert.fail("Unexpected send"), 100);
  assert.equal(q.running, false);
  assert.equal(q.uncertain, true);
  assert.deepEqual(q.items, ["First", "Second"]);
});

test("reordering protects a message awaiting confirmation or review", async () => {
  const { q, step } = setup();
  q.add("Third", route);
  assert.equal(q.moveUp(2), true);
  assert.deepEqual(q.items, ["First", "Third", "Second"]);
  await step(0);
  await step(100);
  assert.equal(q.moveUp(1), false);
  assert.equal(q.moveUp(2), true);
  await step(601);
  assert.equal(q.moveUp(1), false);
  assert.deepEqual(q.items, ["First", "Second", "Third"]);
});

test("a finished reply and a draft show what is blocking the next prompt", async () => {
  const { q, step } = setup();
  await step(0);
  await step(100);
  await step(150, answer);
  await step(200, { ...answer, ready: false, composerStatus: "Clear your draft." });
  assert.equal(q.status, "Clear your draft.");
});

test("clearing a draft dismisses the blocker while the conversation settles", async () => {
  const { q, step } = setup();
  await step(0, { ready: false, composerStatus: "Clear your draft." });
  await step(50);
  assert.doesNotMatch(q.status, /draft/i);
});

test("a visible completed reply can start the queue when older prompts are unloaded", async () => {
  const { calls, step } = setup();
  const latestOnly = { users: 0, lastUser: "" };
  await step(0, latestOnly);
  await step(120, latestOnly);
  assert.deepEqual(calls, ["First"]);
});

test("an unrecognized existing chat explains missing history and never sends", async () => {
  const { q, calls, step } = setup();
  const missing = { users: 0, assistants: 0, hasReply: false, reply: "", lastUser: "" };
  await step(0, missing);
  await step(200, missing);
  assert.deepEqual(calls, []);
  assert.match(q.status, /conversation history/i);
});

const opaque = {users:0,assistants:0,hasReply:false,lastUser:"",reply:"",replyId:"",editor:{},empty:true};
test("a single manual send needs both a cleared composer and a generation signal", async () => {
  const {q, step, calls} = setup("once");
  await step(0, opaque);
  await step(10, opaque);
  await step(120, opaque);
  assert.deepEqual(calls,["First"]);
  await step(180, opaque);
  assert.equal(q.phase,"ack");
  await step(220, {...opaque, busy:true, empty:false});
  assert.equal(q.phase,"ack");
  await step(240, {...opaque, busy:true});
  assert.deepEqual(q.items,["Second"]);
  await step(280,opaque); await step(400,opaque); await step(520,opaque); await step(900,opaque);
  assert.deepEqual(calls,["First"]);
  assert.equal(q.running,false);
});
test("automatic mode waits for generation to start, end and stay idle between messages", async () => {
  const {q, step, calls} = setup();
  await step(0,opaque);
  await step(10,opaque); await step(120,opaque);
  await step(150,{...opaque,busy:true}); await step(500,{...opaque,busy:true});
  await step(510,opaque); await step(560,{...opaque,busy:true});
  await step(650,opaque); await step(710,opaque);
  assert.deepEqual(calls,["First"]);
  await step(770,opaque); await step(790,opaque);
  assert.deepEqual(calls,["First","Second"]);
  await step(810,{...opaque,busy:true}); await step(860,opaque); await step(980,opaque);
  assert.equal(q.running,false);
  assert.equal(q.phase,"idle");
});
test("unconfirmed sends in indicator mode never repeat or advance", async () => {
  const {q, step, calls} = setup();
  await step(0,opaque);
  await step(10,opaque); await step(120,opaque);
  await step(700,opaque); await step(1500,opaque);
  assert.deepEqual(calls,["First"]);
  assert.equal(q.uncertain,true);
  assert.deepEqual(q.items,["First","Second"]);
  assert.equal(q.start(route),false);
});
test("a changed editor, route, draft, error, pause or reorder resets the pre-send check", async () => {
  for (const change of [{editor:{}},{route:"/c/another"},{ready:false,empty:false},{blocked:true},{error:true},{busy:true},"pause","reorder"]) {
    const {q,step,calls}=setup();
    await step(0,opaque); await step(10,opaque);
    if (change === "pause") {q.pause();q.start(route);}
    else if (change === "reorder") q.moveUp(1);
    else await step(120,{...opaque,...change});
    await step(240,opaque); await step(310,opaque);
    assert.deepEqual(calls,[]);
  }
});

test("Send one never proceeds to the next prompt when the transcript becomes visible again", async () => {
  const {q, step, calls}=setup("once");
  await step(0,opaque);
  await step(10,opaque); await step(120,opaque); await step(150,{...opaque,busy:true});
  await step(200,opaque); await step(310,opaque);
  await step(320,opaque);
  await step(400); await step(550); await step(700);
  assert.deepEqual(calls,["First"]);
  assert.deepEqual(q.items,["Second"]);
  assert.equal(q.running,false);
});

test("review cannot auto-retry, advance twice, confirm a busy reply or cross chats", async () => {
  const {q,step,calls}=setup();
  await step(0,opaque);
  await step(10,opaque);await step(120,opaque);await step(720,opaque);
  assert.ok(q.uncertain);
  for (const block of [{route:"/c/another"},{busy:true},{error:true},{blocked:true}]) {
    assert.equal(q.reviewSend(true,view({...opaque,...block})),false);
  }
  assert.deepEqual(q.items,["First","Second"]);
  assert.equal(q.reviewSend(true,view(opaque)),true);
  assert.equal(q.reviewSend(true,view(opaque)),false);
  await step(800,opaque);await step(920,opaque);
  assert.deepEqual(calls,["First","Second"]);
});

test("a manual decision on a single send cannot restart the rest of the queue",async()=>{
  const {q,step,calls}=setup("once");
  await step(0,opaque);
  await step(10,opaque);await step(120,opaque);await step(720,opaque);
  assert.equal(q.reviewSend(true,view(opaque)),true);
  await step(800,opaque);await step(920,opaque);
  assert.deepEqual(calls,["First"]);assert.equal(q.running,false);
  assert.deepEqual(q.items,["Second"]);
});

test("old user ID cannot acknowledge identical prompt text and a new ID cannot confirm unrelated text",async()=>{
  for (const changed of [false,true]) {
    const {q,step,calls}=setup();
    const same={userId:"old", lastUser:"First"};
    await step(0,same);await step(110,same);
    await step(200,changed ? {userId:"new",lastUser:"Other message"} : same);
    await step(750,same);
    assert.deepEqual(q.items,["First","Second"]);
    assert.deepEqual(calls,["First"]);assert.equal(q.uncertain,true);
  }
});

test("a manually confirmed reply with only a visible user turn authorizes the next item once",async()=>{
  const {q,step,calls}=setup();
  q.replyTimeout=60000;
  const visibleUser={editor:opaque.editor,empty:true,users:2,lastUser:"First",hasReply:false};
  await step(0,opaque);
  await step(20,opaque);await step(140,opaque);
  const after={...visibleUser,users:1};
  await step(250,after);await step(31000,after);
  assert.equal(q.replyHelp,true);
  assert.equal(q.confirmReply(view({...after,busy:true})),false);
  assert.equal(q.confirmReply(view(after)),true);
  await step(31100,after);await step(31300,after);
  assert.deepEqual(calls,["First","Second"]);
  assert.equal(q.verified,null);
});

test("a new chat with unreadable messages offers review on its new route and stays paused",async()=>{
  const q=new Queue({settle:0,ackTimeout:500});
  q.add("First","/"); q.add("Second","/"); q.start("/");
  const sent=[];
  const send=async text=>{sent.push(text);return {clicked:true};};
  await q.tick(view({...opaque,route:"/"}),send,0);
  await q.tick(view(opaque),send,100);
  await q.tick(view(opaque),send,600);
  assert.equal(q.uncertain,true);
  assert.equal(q.reviewSend(true,view({...opaque,route:"/c/unrelated"})),false);
  assert.equal(q.reviewSend(true,view(opaque)),true);
  assert.equal(q.route,route);assert.equal(q.running,false);
  assert.deepEqual(q.items,["Second"]);assert.deepEqual(sent,["First"]);
});

test("confirming a delayed visible user message lets the next prompt proceed exactly once",async()=>{
  const {q,step,calls}=setup();
  await step(0,opaque);
  await step(10,opaque);await step(120,opaque);await step(720,opaque);
  const late={...opaque,users:1,userId:"new",lastUser:"First"};
  assert.equal(q.reviewSend(true,view(late)),true);
  await step(800,late);await step(920,late);
  assert.deepEqual(calls,["First","Second"]);
});

test("manual confirmation can release a prompt when the new assistant turn has no readable text",async()=>{
  const {q,step,calls}=setup();
  q.replyTimeout=60000;
  const blank={...answer,reply:"",editor:opaque.editor,empty:true};
  await step(0,{editor:opaque.editor});await step(150,{editor:opaque.editor});
  await step(250,blank);await step(31000,blank);
  assert.equal(q.confirmReply(view(blank)),true);
  await step(31200,blank);await step(31400,blank);
  assert.deepEqual(calls,["First","Second"]);
});

test("Start alone waits for actual plain reply text and restarts the quiet period on edits",async()=>{
  const {q,step,calls}=setup();
  q.replyTimeout=60000;
  await step(0,opaque);await step(100,opaque);
  const echo={...opaque,newPrompt:true};
  await step(200,echo);await step(8200,echo);
  assert.deepEqual(calls,["First"]);
  assert.equal(q.replyHelp,false);
  await step(8400,{...echo,observedReply:"Writing"});
  const done={...echo,observedReply:"Writing done"};
  await step(13500,done);await step(19300,done);
  assert.equal(q.phase,"reply");
  await step(19600,done);await step(19700,done);
  assert.deepEqual(calls,["First","Second"]);
});

test("a busy cycle can finish a known user turn with no readable assistant markup", async()=>{
  const {step,calls}=setup();
  const box={editor:opaque.editor,empty:true};
  await step(0,box);await step(100,box);
  const user={...box,users:2,lastUser:"First",hasReply:false};
  await step(200,{...user,busy:true});await step(300,user);await step(410,user);await step(450,user);
  assert.deepEqual(calls,["First","Second"]);
});

test("a generation already running on Start can unblock a partially readable chat",async()=>{
  const {step,calls}=setup();
  const active={editor:opaque.editor,empty:true,hasReply:false};
  await step(0,{...active,busy:true});await step(105,{...active,busy:true});
  await step(200,active);await step(310,active);
  assert.deepEqual(calls,["First"]);
});

test("Send one on a normal conversation pauses after exactly one completed reply",async()=>{
  const {q,step,calls}=setup("once");
  await step(0);await step(100);await step(200,answer);await step(300,answer);await step(420,answer);await step(600,answer);
  assert.deepEqual(calls,["First"]);assert.equal(q.running,false);
});

test("a completed Stop cycle stays valid through Pause, Send one and temporary blockers",async()=>{
  for(const reason of ["pause","once","dialog","draft"]) {
    const {q,step,calls}=setup(reason==="once"?"once":"auto");
    const box={editor:opaque.editor,empty:true};
    const user={...box,users:2,lastUser:"First",userId:"u2",hasReply:false};
    await step(0,box);await step(100,box);
    await step(200,{...user,busy:true});
    if(reason==="pause") q.pause();
    await step(300,user);await step(420,user);
    if(reason==="dialog") await step(430,{...user,blocked:true});
    if(reason==="draft") await step(430,{...user,ready:false,empty:false});
    if(reason==="pause" || reason==="once") assert.ok(q.start(route));
    await step(500,user);await step(610,user);
    assert.deepEqual(calls,["First","Second"],reason);
  }
});

test("a Stop cycle for an earlier prompt cannot release a different unanswered prompt",async()=>{
  const {step,calls}=setup();
  const user={editor:opaque.editor,empty:true,users:2,lastUser:"First",userId:"u2",hasReply:false};
  await step(0,user);await step(100,{...user,busy:true});
  const other={...user,lastUser:"Different",userId:"u3"};
  await step(220,other);await step(350,other);
  assert.deepEqual(calls,[]);
});

test("a transient empty transcript cannot replace known message IDs with a Stop-only receipt",async()=>{
  const {q,step,calls}=setup();
  const box={editor:opaque.editor,empty:true};
  await step(0,box);await step(100,box);
  await step(160,{...opaque,busy:true});
  assert.equal(q.phase,"ack");
  await step(200,{...box,...answer,busy:true});await step(300,{...box,...answer});
  await step(420,{...box,...answer});await step(500,{...box,...answer});
  assert.deepEqual(calls,["First","Second"]);
});

test("an assistant-only layout can follow a fresh reply when the submitted prompt has no author tag",async()=>{
  const {step,calls,q}=setup();
  const base={...opaque,assistants:1,hasReply:true,replyId:"a1",reply:"Old"};
  await step(0,base);await step(100,base);
  const done={...base,newPrompt:true,replyId:"a2",reply:"New"};
  await step(210,done);await step(300,done);await step(420,done);await step(510,done);
  assert.deepEqual(calls,["First","Second"]);
  assert.equal(q.phase,"ack");
});

test("duplicate detection applies to pending and in-flight prompts and preserves formatting", async () => {
  const {q, step} = setup();
  assert.equal(q.add(" First ", route), false);
  assert.equal(q.add("first", route), true);
  await step(0);
  await step(110);
  await step(150, {...answer, busy: true});
  assert.equal(q.phase, "reply");
  assert.equal(q.add("First", route), false);
  assert.equal(q.add("Line one\n  Line two", route), true);
  assert.equal(q.add("Line one\nLine two", route), true);
  q.allowDuplicates = true;
  assert.equal(q.add("First", route), true);
  assert.deepEqual(q.items, ["Second", "first", "Line one\n  Line two", "Line one\nLine two", "First"]);
});

test("enabling duplicates never retries an uncertain send", async () => {
  const {q, step, calls} = setup();
  q.allowDuplicates = true;
  assert.equal(q.add("First", route), true);
  await step(0);
  await step(100);
  await step(650);
  assert.equal(q.uncertain, true);
  assert.equal(q.start(route), false);
  assert.deepEqual(calls, ["First"]);
  assert.deepEqual(q.items, ["First", "Second", "First"]);
});
