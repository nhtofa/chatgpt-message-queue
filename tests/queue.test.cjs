const test=require("node:test");
const assert=require("node:assert/strict");
const {Queue}=require("../queue.js");
const route="/c/example";
const view=(x={})=>({route,ready:true,busy:false,blocked:false,error:false,users:1,assistants:1,replyId:"a1",reply:"Initial answer",lastUser:"Initial question",hasReply:true,...x});
const setup=()=>{
  const q=new Queue({settle:100,ackTimeout:500,replyTimeout:1000});
  q.add("First",route);q.add("Second",route);q.start(route);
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
  const {q, step, calls} = setup();
  await step(0, opaque);
  assert.equal(q.useIndicator("once",route),true);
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
  assert.ok(q.offer);
});
test("automatic mode waits for generation to start, end and stay idle between messages", async () => {
  const {q, step, calls} = setup();
  await step(0,opaque);
  assert.equal(q.useIndicator("auto",route),true);
  await step(10,opaque); await step(120,opaque);
  await step(150,{...opaque,busy:true}); await step(500,{...opaque,busy:true});
  await step(510,opaque); await step(560,{...opaque,busy:true});
  await step(650,opaque); await step(710,opaque);
  assert.deepEqual(calls,["First"]);
  await step(770,opaque); await step(790,opaque);
  assert.deepEqual(calls,["First","Second"]);
  await step(810,{...opaque,busy:true}); await step(860,opaque); await step(980,opaque);
  assert.equal(q.running,false);
  assert.equal(q.indicator,null);
});
test("unconfirmed sends in indicator mode never repeat or advance", async () => {
  const {q, step, calls} = setup();
  await step(0,opaque); q.useIndicator("auto",route);
  await step(10,opaque); await step(120,opaque);
  await step(700,opaque); await step(1500,opaque);
  assert.deepEqual(calls,["First"]);
  assert.equal(q.uncertain,true);
  assert.deepEqual(q.items,["First","Second"]);
  assert.equal(q.useIndicator("auto",route),false);
});
test("a changed editor, route, draft, error or pause invalidates a pending indicator send", async () => {
  for (const change of [{editor:{}},{route:"/c/another"},{ready:false,empty:false},{blocked:true},{error:true},{busy:true},"pause","reorder"]) {
    const {q,step,calls}=setup();
    await step(0,opaque); q.useIndicator("once",route); await step(10,opaque);
    if (change === "pause") {q.pause();q.start(route);}
    else if (change === "reorder") q.moveUp(1);
    else await step(120,{...opaque,...change});
    await step(240,opaque); await step(360,opaque);
    assert.deepEqual(calls,[]);
  }
});

test("Send one never proceeds to the next prompt when the transcript becomes visible again", async () => {
  const {q, step, calls}=setup();
  await step(0,opaque); q.useIndicator("once",route);
  await step(10,opaque); await step(120,opaque); await step(150,{...opaque,busy:true});
  await step(200,opaque); await step(310,opaque);
  await step(320,opaque);
  await step(400); await step(550); await step(700);
  assert.deepEqual(calls,["First"]);
  assert.deepEqual(q.items,["Second"]);
  assert.equal(q.running,false);
});
