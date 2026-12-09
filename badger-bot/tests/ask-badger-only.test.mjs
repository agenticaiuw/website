import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({resolve(specifier,context,next){
 if(specifier==='cloudflare:workers') return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent('export class DurableObject { constructor(ctx,env) { this.ctx=ctx; this.env=env; } }')};
 if(specifier==='@cloudflare/sandbox') return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent('export class Sandbox {} export function getSandbox() { throw new Error("no VM in tests"); }')};
 // The responder's answers are faked: the test decides when each one finishes and whether it replies.
 if(specifier==='./answer.ts'&&context.parentURL?.endsWith('/src/responder.ts')) return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent('export function answerMention(...args) { return globalThis.__answer(...args); }')};
 return next(specifier,context);
}});
const discord=await import('../src/discord.ts');
const { ChannelMemory }=await import('../src/memory.ts');
const { Responder }=await import('../src/responder.ts');
const { runJob }=await import('../src/scheduled-task.ts');
const { postingTools }=await import('../src/posting.ts');
const { addReaction, canPostIn, isNudge, postMessage, postingChannelOf, reply, send, showTyping, snowflakeAt, ReadOnlyChannelError }=discord;

const originalFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=originalFetch;});
const botId='999999999999999999';
const token=`${btoa(botId)}.test.only`;
const g='1496046349894811758';
const ASK='100000000000000001', GENERAL='100000000000000002', THREAD='100000000000000003', DM='100000000000000004', OTHER_THREAD='100000000000000005', BROKEN='100000000000000006';
const channels={
 [ASK]:{id:ASK,type:0,name:'ask-badger',guild_id:g},
 [GENERAL]:{id:GENERAL,type:0,name:'general',guild_id:g},
 [THREAD]:{id:THREAD,type:11,name:'a thread',parent_id:ASK,guild_id:g},
 [DM]:{id:DM,type:1},
 [OTHER_THREAD]:{id:OTHER_THREAD,type:11,name:'ask-badger',parent_id:GENERAL,guild_id:g},
};
function discordFake(){
 const s={writes:[]};
 globalThis.fetch=async(url,opts={})=>{
  const path=new URL(url).pathname.replace('/api/v10',''); const method=opts.method??'GET';
  const channel=/^\/channels\/(\d+)$/.exec(path);
  if(method==='GET'&&channel){ if(channel[1]===BROKEN) return new Response('down',{status:503}); return Response.json(channels[channel[1]]??{},{status:channels[channel[1]]?200:404}); }
  if(method==='GET'&&/\/messages\?after=/.test(url)) return Response.json([]);
  s.writes.push({method,path});
  if(method==='POST'&&path.endsWith('/messages')) return Response.json({id:snowflakeAt(Date.now())});
  return new Response(null,{status:204});
 };
 return s;
}

test('posting requests are recognized; reads, deletes and admin changes are not',()=>{
 for(const [m,p] of [['POST',`/channels/${GENERAL}/messages`],['PUT',`/channels/${GENERAL}/messages/123/reactions/%F0%9F%91%8D/@me`],['POST',`/channels/${GENERAL}/typing`],['POST',`/channels/${GENERAL}/threads`],['POST',`/channels/${GENERAL}/messages/123/threads`],['PATCH',`/channels/${GENERAL}/messages/123`]]) assert.equal(postingChannelOf(m,p),GENERAL,`${m} ${p}`);
 for(const [m,p] of [['GET',`/channels/${GENERAL}/messages?limit=20`],['DELETE',`/channels/${GENERAL}/messages/123`],['POST',`/channels/${GENERAL}/messages/bulk-delete`],['PUT',`/channels/${GENERAL}/permissions/123`],['PATCH',`/guilds/${g}/roles/123`],['POST','/users/@me/channels']]) assert.equal(postingChannelOf(m,p),null,`${m} ${p}`);
});

test('Badger posts, reacts and types only in #ask-badger, its threads and DMs',async()=>{
 const s=discordFake();
 for(const id of [ASK,THREAD,DM]) assert.equal(await canPostIn(token,id),true,id);
 for(const id of [GENERAL,OTHER_THREAD]) assert.equal(await canPostIn(token,id),false,id);
 await send(token,ASK,'hi'); await send(token,THREAD,'hi'); await send(token,DM,'hi');
 assert.equal(s.writes.length,3);
 const msg={id:'123',channel_id:GENERAL,content:'',author:{id:'1',username:'x'}};
 await assert.rejects(reply(token,msg,'hi'),ReadOnlyChannelError);
 await assert.rejects(postMessage(token,GENERAL,'hi',{allowPings:false}),ReadOnlyChannelError);
 await assert.rejects(postMessage(token,GENERAL,'with a file',{allowPings:false,files:[{name:'a.txt',type:'text/plain',data:new Uint8Array([104])}]}),ReadOnlyChannelError);
 await assert.rejects(addReaction(token,GENERAL,'123','👍'),ReadOnlyChannelError);
 await assert.rejects(showTyping(token,GENERAL),ReadOnlyChannelError);
 await assert.rejects(send(token,OTHER_THREAD,'hi'),ReadOnlyChannelError);
 assert.equal(s.writes.length,3,'nothing reached a read-only channel');
});

test('when the channel cannot be checked, nothing is posted',async()=>{
 const s=discordFake();
 await assert.rejects(send(token,BROKEN,'hi'));
 assert.equal(s.writes.length,0);
});

test('a scheduled post for another channel is skipped before anything runs',async()=>{
 const s=discordFake();
 const result=await runJob({DISCORD_BOT_TOKEN:token,CLUB_GUILD_ID:g},{guild_id:g,channel_id:GENERAL,channel_name:'general',kind:'message',content:'hello',allow_pings:0,created_by_id:'1',created_by_name:'Exec'});
 assert.match(result,/skipped: Badge only posts in #ask-badge/);
 assert.equal(s.writes.length,0);
});

test('execs can draft posts for #ask-badger only',async()=>{
 const roles=[{id:g,name:'@everyone',permissions:'3072'},{id:'bot-role',name:'Badger',permissions:'8',managed:true,tags:{bot_id:botId}}];
 globalThis.fetch=async(url)=>{
  const path=new URL(url).pathname.replace('/api/v10','');
  if(path===`/guilds/${g}/channels`) return Response.json([{id:ASK,type:0,name:'ask-badger',permission_overwrites:[]},{id:GENERAL,type:0,name:'general',permission_overwrites:[]}]);
  if(path===`/guilds/${g}/roles`) return Response.json(roles);
  if(path===`/guilds/${g}/members/${botId}`) return Response.json({roles:['bot-role']});
  throw new Error('unexpected '+path);
 };
 const saved=[]; const memory={savePosts:async(...a)=>saved.push(a)};
 const message={id:'5',guild_id:g,channel_id:ASK,content:'post it',author:{id:'1',username:'exec'},member:{roles:[]}};
 const { tools }=postingTools({DISCORD_BOT_TOKEN:token},message,memory,'Evan');
 const propose=tools.find(t=>t.name==='propose_posts');
 assert.match(await propose.run({posts:[{channel_id:GENERAL,message:'Meeting at 6',allow_pings:false}]}),/#general: Badge only posts in #ask-badge/);
 assert.equal(saved.length,0);
 assert.match(await propose.run({posts:[{channel_id:ASK,message:'Meeting at 6',allow_pings:false}]}),/Saved 1 draft/);
});

test('a nudge is just an @ or the name, with nothing new in it',()=>{
 const m=(content,extra={})=>({id:'1',channel_id:ASK,content,author:{id:'1',username:'x'},...extra});
 for(const c of [`<@${botId}>`,`<@!${botId}> ?`,'badger?','Badger Bot','<@&role> !!']) assert.equal(isNudge(m(c),botId,'role'),true,c);
 for(const c of [`<@${botId}> what about this?`,'badger what time is the meeting','hello']) assert.equal(isNudge(m(c),botId,'role'),false,c);
 assert.equal(isNudge(m('',{message_reference:{type:1},message_snapshots:[{message:{content:'x'}}]}),botId),false,'a forward');
 assert.equal(isNudge(m(`<@${botId}>`,{message_reference:{type:0,message_id:'9'}}),botId),false,'a reply pointing at a message');
 assert.equal(isNudge(m(`<@${botId}>`,{attachments:[{id:'a',filename:'x.png',url:'u'}]}),botId),false,'with an image');
});

// --- one answer at a time per person: the screenshot case ---

function storage(){
 const rows=new Map(); let alarm=null;
 return {rows,get alarm(){return alarm;},
  async get(k){return Array.isArray(k)?new Map(k.filter(x=>rows.has(x)).map(x=>[x,rows.get(x)])):rows.get(k);},
  async put(k,v){if(typeof k==='object')for(const [a,b] of Object.entries(k))rows.set(a,structuredClone(b));else rows.set(k,structuredClone(v));},
  async delete(k){for(const x of Array.isArray(k)?k:[k])rows.delete(x);},
  async list({prefix}){return new Map([...rows].filter(([k])=>k.startsWith(prefix)));},
  async deleteAll(){rows.clear();},async getAlarm(){return alarm;},async setAlarm(v){alarm=v;},async deleteAlarm(){alarm=null;}};
}
function world(){
 discordFake();
 const memory=new ChannelMemory({storage:storage()},{});
 const responders=new Map();
 const env={DISCORD_BOT_TOKEN:token,
  CHANNEL_MEMORY:{idFromName:n=>n,get:()=>memory},
  RESPONDER:{idFromName:n=>n,get:id=>{if(!responders.has(id))responders.set(id,new Responder({storage:storage()},env));return responders.get(id);}}};
 const answers=[];
 globalThis.__answer=(message)=>new Promise(resolve=>answers.push({message,resolve}));
 return {env,memory,answers,responder:id=>env.RESPONDER.get(id)};
}
const evan={id:'111111111111111111',username:'evan'};
const at=(ms)=>snowflakeAt(ms);
const flush=()=>new Promise(r=>setTimeout(r,0));

test('forward, then a bare @Badger while it is being answered: one answer, not two',async()=>{
 const w=world(); const t0=Date.now()-60_000;
 const forward={id:at(t0),channel_id:ASK,guild_id:g,content:'',author:evan,message_reference:{type:1,channel_id:GENERAL,message_id:'42'},message_snapshots:[{message:{content:'During compaction why…'}}]};
 await w.responder(forward.id).start(forward,null,false,true,false);
 const answering=w.responder(forward.id).alarm(); await flush(); await flush();
 assert.equal(w.answers.length,1,'the forward is being answered');
 const nudge={id:at(t0+30_000),channel_id:ASK,guild_id:g,content:`<@${botId}>`,author:evan,mentions:[{id:botId}]};
 await w.responder(nudge.id).start(nudge,null);
 await w.responder(nudge.id).alarm();
 assert.equal(w.answers.length,1,'the @ waits instead of answering the same thing again');
 w.answers[0].resolve([at(t0+45_000)]); await answering;
 await w.responder(nudge.id).alarm();
 assert.equal(w.answers.length,1,'the reply that came after the @ answered it');
 assert.equal(await w.memory.answerAhead(evan.id,at(Date.now())),false,'nothing left queued');
});

test('a real follow-up question waits for the first answer, then gets its own',async()=>{
 const w=world(); const t0=Date.now()-60_000;
 const first={id:at(t0),channel_id:ASK,guild_id:g,content:`<@${botId}> what is compaction?`,author:evan};
 await w.responder(first.id).start(first,null);
 const answering=w.responder(first.id).alarm(); await flush(); await flush();
 const second={id:at(t0+10_000),channel_id:ASK,guild_id:g,content:`<@${botId}> and how is it different from summarizing?`,author:evan};
 await w.responder(second.id).start(second,null);
 await w.responder(second.id).alarm();
 assert.equal(w.answers.length,1);
 w.answers[0].resolve([at(t0+20_000)]); await answering;
 const answeringSecond=w.responder(second.id).alarm(); await flush(); await flush();
 assert.equal(w.answers.length,2); assert.equal(w.answers[1].message.id,second.id);
 w.answers[1].resolve([at(t0+30_000)]); await answeringSecond;
});

test('if the first read stayed quiet, a bare @Badger gets the answer',async()=>{
 const w=world(); const t0=Date.now()-60_000;
 const first={id:at(t0),channel_id:ASK,guild_id:g,content:'anyone know when the next meeting is',author:evan};
 await w.responder(first.id).start(first,null,true,false,true);
 const reading=w.responder(first.id).alarm(); await flush(); await flush();
 const nudge={id:at(t0+20_000),channel_id:ASK,guild_id:g,content:'badger?',author:evan};
 await w.responder(nudge.id).start(nudge,null);
 await w.responder(nudge.id).alarm();
 w.answers[0].resolve([]); await reading;
 const answering=w.responder(nudge.id).alarm(); await flush(); await flush();
 assert.equal(w.answers.length,2); assert.equal(w.answers[1].message.id,nudge.id);
 w.answers[1].resolve([at(t0+25_000)]); await answering;
});

test('other people are never held up by someone else\'s answer',async()=>{
 const w=world(); const t0=Date.now()-60_000;
 const mine={id:at(t0),channel_id:ASK,guild_id:g,content:`<@${botId}> one`,author:evan};
 await w.responder(mine.id).start(mine,null);
 const answering=w.responder(mine.id).alarm(); await flush(); await flush();
 const theirs={id:at(t0+5_000),channel_id:ASK,guild_id:g,content:`<@${botId}> two`,author:{id:'222222222222222222',username:'someone'}};
 await w.responder(theirs.id).start(theirs,null);
 const answeringTheirs=w.responder(theirs.id).alarm(); await flush(); await flush();
 assert.equal(w.answers.length,2);
 w.answers[0].resolve([at(t0+10_000)]); w.answers[1].resolve([at(t0+11_000)]); await Promise.all([answering,answeringTheirs]);
});

test('an answer that died long ago does not block the queue',async()=>{
 const w=world();
 await w.memory.queueAnswer(evan.id,at(Date.now()-60_000),Date.now()-14*60_000);
 assert.equal(await w.memory.answerAhead(evan.id,at(Date.now())),false);
});

// --- @Badger in a read-only channel: a ping in #ask-badger instead ---

const worker=(await import('../src/index.ts')).default;
// Workers-only; Node's crypto lacks it.
crypto.subtle.timingSafeEqual??=(a,b)=>{const x=new Uint8Array(a),y=new Uint8Array(b);return x.length===y.length&&x.every((v,i)=>v===y[i]);};
const { sharedSecret }=await import('../src/secrets.ts');
async function deliver(message){
 const env={DISCORD_BOT_TOKEN:token,CLUB_GUILD_ID:g,
  ACTIVITY:{idFromName:n=>n,get:()=>({record:async()=>{}})},
  BRAIN:{idFromName:n=>n,get:()=>({quietChannels:async()=>[]})}};
 const s={posts:[],writes:[]};
 globalThis.fetch=async(url,opts={})=>{
  const path=new URL(url).pathname.replace('/api/v10',''); const method=opts.method??'GET';
  const channel=/^\/channels\/(\d+)$/.exec(path);
  if(method==='GET'&&channel) return Response.json(channels[channel[1]]);
  if(method==='GET'&&path===`/guilds/${g}/channels`) return Response.json(Object.values(channels).filter(c=>c.guild_id===g));
  if(method==='GET'&&path===`/guilds/${g}/roles`) return Response.json([{id:'bot-role',name:'Badger',managed:true,tags:{bot_id:botId}}]);
  s.writes.push({method,path});
  if(method==='POST'&&path.endsWith('/messages')){s.posts.push({path,body:JSON.parse(opts.body)});return Response.json({id:snowflakeAt(Date.now())});}
  return new Response(null,{status:204});
 };
 const waits=[];
 const request=new Request('https://bot.test/webhook',{method:'POST',headers:{'x-discord-gateway-token':await sharedSecret(token,'gateway webhook')},body:JSON.stringify({type:'GATEWAY_MESSAGE_CREATE',timestamp:Date.now(),data:message})});
 const response=await worker.fetch(request,env,{waitUntil:p=>waits.push(p)});
 assert.equal(response.status,200); await Promise.all(waits);
 return s;
}
const someone={id:'222222222222222222',username:'someone'};

test('@Badger in #general: a ping in #ask-badger asking them to message there, nothing in #general',async()=>{
 const s=await deliver({id:at(Date.now()),channel_id:GENERAL,guild_id:g,content:`<@${botId}> when is the next meeting?`,author:someone,mentions:[{id:botId}]});
 assert.equal(s.writes.length,1,'one message, no reaction or typing');
 assert.equal(s.posts[0].path,`/channels/${ASK}/messages`);
 assert.match(s.posts[0].body.content,new RegExp(`^<@${someone.id}> .*<#${GENERAL}>.*message me here`));
 assert.deepEqual(s.posts[0].body.allowed_mentions.users,[someone.id],'the ping reaches them');
});

test('the Badger role counts as tagging it; ordinary #general chat gets nothing',async()=>{
 const byRole=await deliver({id:at(Date.now()),channel_id:GENERAL,guild_id:g,content:'<@&bot-role> help',author:someone,mention_roles:['bot-role']});
 assert.equal(byRole.posts.length,1); assert.equal(byRole.posts[0].path,`/channels/${ASK}/messages`);
 const chat=await deliver({id:at(Date.now()),channel_id:GENERAL,guild_id:g,content:'badger is cool',author:someone});
 assert.equal(chat.writes.length,0);
});
