import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { test } from "node:test";
import postgres from "postgres";
import EmbeddedPostgres from "embedded-postgres";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { createSessionToken } from "@/lib/auth";
import { getDb, getSql } from "@/lib/db/client";
import { authorizeMobile, authorizeWeb } from "./auth";
import { createLearningService, validateOperation } from "./service";
import { ProviderError, requestBody, reservationTokens, type JobInput, type Provider, type ProviderResponse } from "./provider";
import { handleKorean } from "@/routes/api/korean/operation";
import { CATALOG, planActivity } from "./catalog";
import { KOREAN_SCHEMA_SQL } from "./schema-init";
import { koreanActivities, koreanProfiles } from "./schema";
import type { Activity, KoreanResult, Operation } from "../lib/types";

function output(data:unknown,id=randomUUID()):ProviderResponse {return {id,status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(data)}]}],usage:{input_tokens:300,output_tokens:200}};}
function tutor(input:JobInput):ProviderResponse {
  if("plan" in input)return output({words:input.plan.content.words.map(w=>({id:w.id,example:w.example,explanation:"Use this everyday noun on its own or with the polite ‘is’ ending."})),questions:input.plan.content.questions.map(q=>({id:q.id,prompt:q.prompt}))});
  return output({feedback:input.questions.map(q=>({questionId:q.id,corrected:input.guidance.find(g=>g.questionId===q.id)!.accepted[0],explanation:"Meaning is clear. This response uses the taught form.",suggestion:"Read the word aloud and check the final consonant.",points:input.answers[q.id]==="wrong"?3:10,flawed:input.answers[q.id]==="ambiguous"})),strengths:"You recall the core nouns.",mistakes:"Review spacing and the polite ending.",reviewPlan:"Practice covered nouns and the polite copula next week."});
}
function success(r:KoreanResult) {if(!r.ok)assert.fail(r.error);return r;}
function activity(r:KoreanResult):Activity {const a=success(r).activity;assert.ok(a);return a;}
test("learning authentication fails closed and rejects cookie CSRF / mobile cross-origin",async()=> {
  const oldPassword=process.env.APP_PASSWORD,oldSecret=process.env.MOBILE_SECRET;
  try {
    delete process.env.APP_PASSWORD;delete process.env.MOBILE_SECRET;
    await assert.rejects(authorizeWeb(new Request("https://life.test"),undefined),/APP_PASSWORD/);
    assert.throws(()=>authorizeMobile(new Request("https://life.test")),/MOBILE_SECRET/);
    process.env.APP_PASSWORD="fixture-password";process.env.MOBILE_SECRET="fixture-mobile";
    const token=await createSessionToken("fixture-password");
    await authorizeWeb(new Request("https://life.test",{headers:{origin:"https://life.test"}}),token);
    await assert.rejects(authorizeWeb(new Request("https://life.test",{headers:{origin:"https://foreign.test"}}),token),/Cross-site/);
    assert.throws(()=>authorizeMobile(new Request("https://life.test",{headers:{"x-mobile-secret":"wrong"}})),/Unauthorized/);
    authorizeMobile(new Request("https://life.test",{headers:{"x-mobile-secret":"fixture-mobile"}}));
    assert.throws(()=>authorizeMobile(new Request("https://life.test",{headers:{"x-mobile-secret":"fixture-mobile",origin:"https://life.test"}})),/web interface/);
  }finally{if(oldPassword===undefined)delete process.env.APP_PASSWORD;else process.env.APP_PASSWORD=oldPassword;if(oldSecret===undefined)delete process.env.MOBILE_SECRET;else process.env.MOBILE_SECRET=oldSecret;}
});
test("migration/runtime schema match; generation contracts constrain lexical scope",async()=> {
  assert.equal(await readFile(new URL("../../../../drizzle/0002_korean_learning.sql",import.meta.url),"utf8"),KOREAN_SCHEMA_SQL);
  const plan=planActivity("daily",CATALOG.slice(0,3).map(w=>w.id),["concept:hangul","concept:copula"]);
  assert.equal(plan.content.words.length,3);assert.equal(plan.content.questions.length,3);assert.equal(new Set(plan.content.words.map(w=>w.hangul)).size,3);
  const request=requestBody("openrouter/free",{plan,kind:"daily"});assert.equal(request.model,"openrouter/free");assert.equal(request.response_format.type,"json_schema");assert.equal(request.provider.require_parameters,true);
  assert.throws(()=>validateOperation({action:"answer",activityId:"invalid"}));assert.throws(()=>validateOperation({action:"draft",answers:{q1:{html:"unsafe"}}}));
});
test("isolated PostgreSQL proves cross-client learning transactions and durable jobs",{timeout:120000},async t=> {
  const directory=await mkdtemp(join(tmpdir(),"life-korean-pg-"));
  const server=createServer();await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));const port=(server.address() as {port:number}).port;await new Promise<void>(resolve=>server.close(()=>resolve()));
  const pg=new EmbeddedPostgres({databaseDir:directory,port,user:"life_fixture",password:"isolated-test-only",persistent:false,initdbFlags:["--locale=C","--encoding=UTF8"],postgresFlags:["-c","listen_addresses=127.0.0.1"],onLog:()=>{},onError:()=>{}});
  let sql:postgres.Sql|undefined;let second:postgres.Sql|undefined;
  try {
    await pg.initialise();await pg.start();await pg.createDatabase("learning_fixture");
    const url=`postgres://life_fixture:isolated-test-only@127.0.0.1:${port}/learning_fixture`;
    sql=postgres(url,{max:6,prepare:false,onnotice:()=>{}});second=postgres(url,{max:6,prepare:false,onnotice:()=>{}});
    let now=new Date("2026-10-04T04:00:00Z");let calls=0;let mode="normal";const pending=new Map<string,JobInput>();let completePending=false;let release:(()=>void)|null=null;let cancellations=0;
    const provider:Provider={create:async(_m,input)=>{assert.equal(_m,"openrouter/free");calls++;if(mode==="unavailable")throw new ProviderError("model_unavailable");if(mode==="unknown")throw new ProviderError("unknown");if(mode==="hold")await new Promise<void>(resolve=>{release=resolve;});if(mode==="invalid")return {response:output({words:[],questions:[]}),requestId:"fixture-request"};if(mode==="pending"){const id=randomUUID();pending.set(id,input);return {response:{id,status:"queued"},requestId:"fixture-request"};}return {response:tutor(input),requestId:"fixture-request"};},retrieve:async id=>completePending?tutor(pending.get(id)!):{id,status:"in_progress"},cancel:async()=>{cancellations++;}};
    const reset=async()=>{await sql!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");now=new Date("2026-10-04T04:00Z");calls=0;mode="normal";pending.clear();completePending=false;release=null;cancellations=0;};
    const clients=()=>[createLearningService(sql!,provider,()=>now),createLearningService(second!,provider,()=>now)] as const;
    const finish=async(service:ReturnType<typeof createLearningService>,a:Activity)=>{for(const q of a.questions)a=activity(await service.execute({action:"answer",activityId:a.id,revision:a.revision,questionId:q.id,answer:"valid alternative",key:randomUUID()}));return activity(await service.execute({action:"finish",activityId:a.id,revision:a.revision}));};
    await t.test("app database clients preserve learning JSON and dates alongside Drizzle",async()=> {
      await reset();
      const previous=process.env.DATABASE_URL;
      process.env.DATABASE_URL=url;
      const appDb=getDb();const appRaw=getSql();
      // Exercise the app's codecs on plaintext loopback fixture connections.
      const fixtureClient=(appClient:postgres.Sql)=> {
        const client=postgres(url,{max:1,prepare:false,onnotice:()=>{}});
        Object.assign(client.options.parsers,appClient.options.parsers);
        Object.assign(client.options.serializers,appClient.options.serializers);
        return client;
      };
      const raw=fixtureClient(appRaw);
      const db=drizzle(fixtureClient(appDb.$client));
      try {
        const service=createLearningService(raw,provider,()=>now);
        success(await service.execute({action:"dashboard"}));
        let a=activity(await service.execute({action:"start",kind:"daily"}));
        a=activity(await service.execute({action:"draft",activityId:a.id,revision:a.revision,answers:{q1:"saved answer"}}));
        const [stored]=await db.select().from(koreanActivities).where(eq(koreanActivities.id,a.id));
        assert.deepEqual(stored.draft,{q1:"saved answer"});
        assert.ok(stored.opensAt instanceof Date);assert.equal(stored.opensAt.toISOString(),a.opensAt);
        const [profile]=await db.select().from(koreanProfiles);
        await db.update(koreanProfiles).set({settings:{...profile.settings as object,romanization:false}}).where(eq(koreanProfiles.singleton,1));
        const resumed=createLearningService(raw,provider,()=>now);
        assert.equal(success(await resumed.execute({action:"dashboard"})).dashboard!.settings.romanization,false);
        assert.deepEqual(activity(await resumed.execute({action:"activity",activityId:a.id})).draft.answers,{q1:"saved answer"});
        const [date]=await raw`SELECT ${now}::timestamptz AS instant`;
        assert.ok(date.instant instanceof Date);assert.equal(date.instant.toISOString(),now.toISOString());
      } finally {
        await Promise.all([raw.end(),db.$client.end(),appRaw.end(),appDb.$client.end()]);
        if(previous===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=previous;
      }
    });
    await t.test("concurrent mobile/web starts reuse one activity; drafts resume and reject stale revision",async()=> {
      await reset();const [web,mobile]=clients();await Promise.all([web.initialize(),mobile.initialize()]);
      const results=await Promise.all([web.execute({action:"start",kind:"daily"}),mobile.execute({action:"start",kind:"daily"})]);
      const first=activity(results[0]),other=activity(results[1]);assert.equal(first.id,other.id);assert.equal(calls,1);
      let a=activity(await mobile.execute({action:"activity",activityId:first.id}));assert.equal(a.words.length,3);assert.equal(a.questions.length,3);assert.equal(a.feedback.length,0);assert.deepEqual(a.revealed,{});
      assert.ok(!JSON.stringify(results).includes("accepted"));assert.ok(!JSON.stringify(results).includes("rubric"));
      const drafts=await Promise.all([web.execute({action:"draft",activityId:a.id,revision:a.revision,answers:{q1:"web"}}),mobile.execute({action:"draft",activityId:a.id,revision:a.revision,answers:{q1:"mobile"}})]);
      assert.equal(drafts.filter(r=>r.ok).length,1);assert.equal(drafts.filter(r=>!r.ok&&r.code==="conflict").length,1);
      a=activity(await mobile.execute({action:"activity",activityId:a.id}));assert.equal(a.revision,1);assert.ok(["web","mobile"].includes(a.draft.answers.q1));
      const finished=await finish(web,a);assert.equal(finished.status,"completed");
      assert.equal(activity(await mobile.execute({action:"start",kind:"daily"})).id,a.id);
      const edit=await mobile.execute({action:"draft",activityId:a.id,revision:finished.revision,answers:{q1:"changed"}});assert.ok(!edit.ok&&edit.code==="locked");
      const d=success(await web.execute({action:"dashboard"})).dashboard!;assert.equal(d.introducedCount,3);assert.equal(d.completedLessons,1);
    });
    await t.test("weekly scope is frozen, drafts seal once, hidden guidance never exports",async()=> {
      await reset();const [web,mobile]=clients();let daily=activity(await web.execute({action:"start",kind:"daily"}));daily=await finish(web,daily);
      let exam=activity(await web.execute({action:"start",kind:"weekly"}));assert.ok(exam.questions.length>0);assert.ok(exam.scope.every(id=>daily.scope.includes(id)));assert.ok(exam.questions.every(q=>!q.hint));
      const scope=[...exam.scope];success(await web.execute({action:"import",materialIds:[CATALOG[8].id],confirm:true}));exam=activity(await mobile.execute({action:"activity",activityId:exam.id}));assert.deepEqual(exam.scope,scope);
      const hidden=success(await web.execute({action:"export"})).export!;assert.ok(!hidden.includes("accepted"));assert.ok(!hidden.includes("rubric"));assert.ok(!hidden.includes('"guidance"'));
      const reveal=await web.execute({action:"reveal",activityId:exam.id,revision:exam.revision,questionId:"q1"});assert.ok(!reveal.ok&&reveal.code==="assessment");
      exam=activity(await web.execute({action:"draft",activityId:exam.id,revision:exam.revision,answers:Object.fromEntries(exam.questions.map(q=>[q.id,"valid Korean variant"]))}));
      const seals=await Promise.all([web.execute({action:"seal",activityId:exam.id,revision:exam.revision,key:randomUUID(),confirm:true}),mobile.execute({action:"seal",activityId:exam.id,revision:exam.revision,key:randomUUID(),confirm:true})]);
      assert.ok(seals.every(r=>r.ok));const final=activity(await web.execute({action:"activity",activityId:exam.id}));assert.equal(final.grade,"A+");assert.equal(final.points,final.maximumPoints);
      const [count]=await sql!`SELECT count(*)::int AS n FROM korean_attempts`;assert.equal(count.n,1);
      const edit=await mobile.execute({action:"draft",activityId:exam.id,revision:exam.revision,answers:{q1:"changed"}});assert.ok(!edit.ok&&edit.code==="locked");
    });
    await t.test("assisted revisions retain independently correct original; request retries do not duplicate answers",async()=> {
      await reset();const [web]=clients();let a=activity(await web.execute({action:"start",kind:"daily"}));const key=randomUUID();
      const op:Operation={action:"answer",activityId:a.id,revision:a.revision,questionId:"q1",answer:"valid",key};a=activity(await web.execute(op));assert.equal(a.feedback[0].independentCorrect,true);
      a=activity(await web.execute(op));assert.equal(a.feedback.length,1);
      a=activity(await web.execute({action:"reveal",activityId:a.id,revision:a.revision,questionId:"q1"}));
      a=activity(await web.execute({action:"answer",activityId:a.id,revision:a.revision,questionId:"q1",answer:"wrong",key:randomUUID()}));assert.equal(a.feedback[0].assisted,true);assert.equal(a.feedback[0].independentCorrect,true);
      a=activity(await web.execute({action:"reveal",activityId:a.id,revision:a.revision,questionId:"q2"}));
      a=activity(await web.execute({action:"answer",activityId:a.id,revision:a.revision,questionId:"q2",answer:a.revealed.q2,key:randomUUID()}));assert.equal(a.feedback.find(f=>f.questionId==="q2")!.independentCorrect,false);
      const [n]=await sql!`SELECT count(*)::int AS n FROM korean_answer_revisions`;assert.equal(n.n,3);
    });
    await t.test("sealed exams grade after deadline; expired Daily cannot backdate completion",async()=> {
      await reset();const [web]=clients();let d=activity(await web.execute({action:"start",kind:"daily"}));d=await finish(web,d);
      let a=activity(await web.execute({action:"start",kind:"weekly"}));a=activity(await web.execute({action:"draft",activityId:a.id,revision:a.revision,answers:Object.fromEntries(a.questions.map(q=>[q.id,"valid"]))}));
      mode="pending";a=activity(await web.execute({action:"seal",activityId:a.id,revision:a.revision,key:randomUUID(),confirm:true}));assert.equal(a.status,"grading");assert.ok(a.sealedAt);
      now=new Date(a.expiresAt);now.setUTCSeconds(10);completePending=true;a=activity(await web.execute({action:"activity",activityId:a.id}));assert.equal(a.status,"completed");assert.equal(a.grade,"A+");
      mode="normal";const daily=activity(await web.execute({action:"start",kind:"daily"}));now=new Date(daily.expiresAt);
      const late=await web.execute({action:"finish",activityId:daily.id,revision:daily.revision});assert.ok(!late.ok&&late.code==="expired");
    });
    await t.test("model availability, unknown outcomes, durable IDs and explicit overrides preserve saved activity",async()=> {
      await reset();const [web]=clients();mode="unavailable";let a=activity(await web.execute({action:"start",kind:"daily"}));assert.equal(a.job?.status,"failed");const id=a.id;
      mode="normal";a=activity(await web.execute({action:"retry",activityId:id,model:"openrouter/free"}));assert.equal(a.id,id);assert.equal(a.words.length,3);
      now=new Date("2026-10-05T04:00Z");mode="unknown";a=activity(await web.execute({action:"start",kind:"daily"}));assert.equal(a.job?.status,"unknown");const before=calls;
      const retry=await web.execute({action:"retry",activityId:a.id});assert.ok(!retry.ok&&retry.code==="unknown_outcome");assert.equal(calls,before);
      const [j]=await sql!`SELECT prompt_version,schema_version,input_revision FROM korean_jobs WHERE activity_id=${a.id}`;assert.equal(j.prompt_version,"korean-v1");assert.equal(j.schema_version,"korean-v1");
    });
    await t.test("daily budget reservations serialize simultaneous practice across clients",async()=> {
      await reset();const [web,mobile]=clients();const words=CATALOG.slice(0,3).map(w=>w.id);success(await web.execute({action:"import",materialIds:words,confirm:true}));
      const estimate=reservationTokens("openrouter/free",{plan:planActivity("quiz",words,[]),kind:"quiz"});
      success(await web.execute({action:"settings",settings:{dailyTokenBudget:estimate+1000}}));mode="pending";
      const r=await Promise.all([web.execute({action:"start",kind:"quiz",key:randomUUID()}),mobile.execute({action:"start",kind:"quiz",key:randomUUID()})]);assert.equal(r.filter(x=>activity(x).job?.status==="blocked").length,1);assert.equal(calls,1);
      const dashboard=success(await web.execute({action:"dashboard"})).dashboard!;assert.equal(dashboard.usage,0);assert.ok(dashboard.usage<=dashboard.budget);
      assert.match(activity(r.find(x=>activity(x).job?.status==="blocked")!).job!.error!,/0 confirmed tokens used/);
    });
    await t.test("cold clients load existing learning data without schema writes or per-word seeding",async()=> {
      await reset();const [web]=clients();success(await web.execute({action:"dashboard"}));
      const queries:string[]=[];
      const measured=postgres(url,{max:1,prepare:false,onnotice:()=>{},debug:(_connection,query)=>{queries.push(query);}});
      try {
        const resumed=createLearningService(measured,provider,()=>now);
        const loaded=success(await resumed.execute({action:"dashboard"}));assert.ok(loaded.dashboard);
        assert.ok(queries.length<=9,`Cold dashboard used ${queries.length} SQL round trips (including connection codec setup)`);
        assert.ok(!queries.some(q=>/CREATE|ALTER|INSERT INTO korean_materials|UPDATE korean_profiles|DELETE FROM/i.test(q)),queries.join("\n"));
      } finally {await measured.end();}
    });
    await t.test("stale unconfirmed reservations from terminal failures do not block a saved retry",async()=> {
      await reset();const [web]=clients();mode="unavailable";
      let a=activity(await web.execute({action:"start",kind:"daily"}));assert.equal(a.job?.status,"failed");
      // A previous build could leave a full estimate on a failed attempt without usage.
      await sql!`UPDATE korean_usage SET tokens=200000,actual_tokens=NULL WHERE job_id=${a.job!.id}`;
      assert.equal(success(await web.execute({action:"dashboard"})).dashboard!.usage,0);
      mode="normal";a=activity(await web.execute({action:"retry",activityId:a.id}));
      assert.equal(a.status,"ready");assert.equal(a.job,null);assert.equal(a.words.length,3);
      assert.equal(success(await web.execute({action:"dashboard"})).dashboard!.usage,500);
    });
    await t.test("cancelled failed legacy jobs cannot exhaust the next day's lesson allowance",async()=> {
      await reset();const [web]=clients();mode="unavailable";
      const failed=activity(await web.execute({action:"start",kind:"daily"}));
      await sql!`UPDATE korean_usage SET tokens=60000,actual_tokens=NULL WHERE job_id=${failed.job!.id}`;
      await sql!`UPDATE korean_jobs SET status='cancelled' WHERE id=${failed.job!.id}`;
      // Keep the usage on the current UTC day while the learning day rolls over.
      now=new Date("2026-10-04T16:00Z");mode="normal";
      const next=activity(await web.execute({action:"start",kind:"daily"}));
      assert.equal(next.status,"ready");assert.equal(next.words.length,3);
      assert.equal(success(await web.execute({action:"dashboard"})).dashboard!.usage,500);
    });
    await t.test("legacy background credit failures settle zero usage and stop retrying",async()=> {
      await reset();const [web]=clients();mode="pending";
      const a=activity(await web.execute({action:"start",kind:"daily"}));
      const creditProvider:Provider={...provider,retrieve:async()=>({id:"saved-provider-response",status:"failed",error:{code:"credit_balance_exhausted",message:"You have no credits remaining."}})};
      const resumed=createLearningService(second!,creditProvider,()=>now);
      now=new Date(now.getTime()+5000);
      const failed=activity(await resumed.execute({action:"activity",activityId:a.id}));
      assert.equal(failed.job?.status,"failed");assert.match(failed.job!.error!,/quota is exhausted/);
      const [usage]=await sql!`SELECT tokens,actual_tokens FROM korean_usage WHERE job_id=${a.job!.id}`;
      assert.equal(usage.tokens,0);assert.equal(usage.actual_tokens,0);
      now=new Date(now.getTime()+31000);await resumed.execute({action:"activity",activityId:a.id});assert.equal(calls,1);
    });
    await t.test("deletion fences late jobs and retains period/budget tombstones and stable owner",async()=> {
      await reset();const [web,mobile]=clients();mode="pending";let a=activity(await web.execute({action:"start",kind:"daily"}));const original=success(await web.execute({action:"dashboard"})).dashboard!;
      success(await mobile.execute({action:"delete",confirm:true}));completePending=true;now=new Date("2026-10-04T04:01Z");
      const late=await web.execute({action:"activity",activityId:a.id});assert.ok(!late.ok&&late.code==="locked");
      const fresh=success(await web.execute({action:"dashboard"})).dashboard!;assert.equal(fresh.ownerId,original.ownerId);assert.equal(fresh.generation,original.generation+1);assert.equal(fresh.daily?.status,"locked");assert.equal(fresh.introducedCount,0);assert.equal(fresh.usage,original.usage);
      const again=await web.execute({action:"start",kind:"daily"});assert.ok(!again.ok&&again.code==="locked");
      const [row]=await sql!`SELECT content,guidance FROM korean_activities WHERE id=${a.id}`;assert.deepEqual(row.content,{});assert.deepEqual(row.guidance,[]);
    });
    await t.test("large timezone shifts cannot mint extra attempts or reopen expired periods",async()=> {
      await reset();const [web]=clients();let a=activity(await web.execute({action:"start",kind:"daily"}));a=await finish(web,a);success(await web.execute({action:"settings",settings:{timezone:"Pacific/Honolulu",openingDay:3}}));
      const s=success(await web.execute({action:"dashboard"})).dashboard!.settings;assert.equal(s.timezone,"Asia/Ulaanbaatar");assert.equal(s.timezoneEffectiveAt,"2026-10-04T16:00:00.000Z");
      now=new Date("2026-10-04T16:00Z");const repeat=activity(await web.execute({action:"start",kind:"daily"}));assert.equal(repeat.id,a.id);assert.equal(repeat.readOnly,true);
      const current=success(await web.execute({action:"dashboard"})).dashboard!;assert.equal(current.settings.timezone,"Pacific/Honolulu");assert.equal(current.settings.openingDay,3);
      const changed=await web.execute({action:"draft",activityId:a.id,revision:a.revision,answers:{q1:"changed"}});assert.ok(!changed.ok&&changed.code==="locked");
    });
    await t.test("Android HTTP adapters and web service share progress without exposing keys",async()=> {
      await reset();const [web,mobile]=clients();const previous=process.env.MOBILE_SECRET;process.env.MOBILE_SECRET="fixture-wire-secret";
      try {
        const response=await handleKorean(new Request("https://life.test/api/korean/operation",{method:"POST",headers:{"x-mobile-secret":"fixture-wire-secret","content-type":"application/json"},body:JSON.stringify({action:"start",kind:"daily",learnerId:randomUUID()})}),mobile.execute);
        assert.equal(response.status,200);assert.equal(response.headers.get("cache-control"),"private, no-store");
        const a=activity(await response.json() as KoreanResult);assert.equal(activity(await web.execute({action:"activity",activityId:a.id})).id,a.id);
        const denied=await handleKorean(new Request("https://life.test/api/korean/operation",{method:"POST",headers:{"content-type":"application/json"},body:'{"action":"dashboard"}'}),mobile.execute);assert.equal(denied.status,401);
        const large=await handleKorean(new Request("https://life.test/api/korean/operation",{method:"POST",headers:{"content-type":"application/json","x-mobile-secret":"fixture-wire-secret"},body:" ".repeat(25000)}),mobile.execute);assert.equal(large.status,413);
        const malformed=await handleKorean(new Request("https://life.test/api/korean/operation",{method:"POST",headers:{"content-type":"application/json","x-mobile-secret":"fixture-wire-secret"},body:"invalid"}),mobile.execute);assert.equal(malformed.status,400);
      }finally{if(previous===undefined)delete process.env.MOBILE_SECRET;else process.env.MOBILE_SECRET=previous;}
    });
    await t.test("late provider completion after concurrent deletion cannot resurrect learning content",async()=> {
      await reset();const [web,mobile]=clients();await Promise.all([web.initialize(),mobile.initialize()]);mode="hold";
      const started=web.execute({action:"start",kind:"daily"});
      for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setTimeout(resolve,10));assert.ok(release);
      success(await mobile.execute({action:"delete",confirm:true}));release!();const r=await started;assert.ok(!r.ok&&r.code==="locked");assert.ok(cancellations>0);
      const [a]=await sql!`SELECT status,content FROM korean_activities`;assert.equal(a.status,"deleted");assert.deepEqual(a.content,{});
    });
    await t.test("lease expiry without a persisted provider ID never duplicates acceptance",async()=> {
      await reset();const [web,mobile]=clients();await Promise.all([web.initialize(),mobile.initialize()]);mode="hold";
      const started=web.execute({action:"start",kind:"daily"});for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setTimeout(resolve,10));assert.ok(release);
      const [row]=await sql!`SELECT id FROM korean_activities`;now=new Date("2026-10-04T04:02Z");
      const current=activity(await mobile.execute({action:"activity",activityId:row.id}));assert.equal(current.job?.status,"unknown");assert.equal(calls,1);
      release!();assert.equal(activity(await started).status,"ready");assert.equal(calls,1);
    });
    await t.test("legacy settings and saved job inputs move to the free router",async()=> {
      await reset(); const [web]=clients(); mode="invalid";
      const a=activity(await web.execute({action:"start",kind:"daily"}));
      await sql!`UPDATE korean_profiles SET settings=jsonb_set(settings,'{model}','"gpt-6-luna"'::jsonb)`;
      await sql!`UPDATE korean_jobs SET model='gpt-6-luna' WHERE activity_id=${a.id}`;
      mode="normal";
      const resumed=activity(await web.execute({action:"retry",activityId:a.id}));
      assert.equal(resumed.status,"ready"); assert.deepEqual(resumed.scope,a.scope);
      const dashboard=success(await web.execute({action:"dashboard"})).dashboard!;
      assert.equal(dashboard.settings.model,"openrouter/free");
      const [override]=await sql!`SELECT previous_model,next_model FROM korean_model_overrides`;
      assert.equal(override.previous_model,"gpt-6-luna"); assert.equal(override.next_model,"openrouter/free");
    });
    await t.test("invalid generations stop immediately and explicit retries preserve scope and confirmed usage",async()=> {
      await reset();const [web]=clients();mode="invalid";let a=activity(await web.execute({action:"start",kind:"daily"}));const scope=[...a.scope];
      assert.equal(a.job?.status,"failed");assert.equal(calls,1);
      now=new Date(now.getTime()+31000);a=activity(await web.execute({action:"activity",activityId:a.id}));assert.equal(calls,1);
      for(let i=0;i<2;i++){a=activity(await web.execute({action:"retry",activityId:a.id}));assert.deepEqual(a.scope,scope);}
      assert.equal(calls,3);assert.equal(a.job?.status,"failed");assert.equal(a.words.length,0);
      const failed=success(await web.execute({action:"dashboard"})).dashboard!;
      assert.equal(failed.introducedCount,0);assert.equal(failed.usage,1500);
      const retry=await web.execute({action:"retry",activityId:a.id});assert.ok(!retry.ok&&retry.code==="retry_limit");
      mode="normal";a=activity(await web.execute({action:"retry",activityId:a.id,model:"openrouter/free"}));assert.equal(a.words.length,3);assert.deepEqual(a.scope,scope);
      const [overrides]=await sql!`SELECT previous_model,next_model FROM korean_model_overrides`;assert.equal(overrides.previous_model,"openrouter/free");assert.equal(overrides.next_model,"openrouter/free");
    });
    await t.test("exhausted catalog stays recoverably unavailable; expired generation releases unseen words safely",async()=> {
      await reset();let [web]=clients();success(await web.execute({action:"import",materialIds:CATALOG.slice(0,-2).map(w=>w.id),confirm:true}));const unavailable=await web.execute({action:"start",kind:"daily"});assert.ok(!unavailable.ok&&unavailable.code==="content_unavailable");
      const [count]=await sql!`SELECT count(*)::int AS n FROM korean_activities`;assert.equal(count.n,0);
      await reset();[web]=clients();mode="pending";const old=activity(await web.execute({action:"start",kind:"daily"}));now=new Date("2026-10-05T04:00Z");mode="normal";
      const next=activity(await web.execute({action:"start",kind:"daily"}));assert.equal(next.words.length,3);assert.equal(next.words[0].id,CATALOG[0].id);
      completePending=true;const expired=activity(await web.execute({action:"activity",activityId:old.id}));assert.equal(expired.status,"expired");assert.equal(expired.words.length,0);
    });
    await t.test("RLS exposes no learning tables to unprivileged database roles",async()=> {
      await sql!`CREATE ROLE learning_untrusted`;
      await sql!`GRANT USAGE ON SCHEMA public TO learning_untrusted`;
      const rows=await sql!`SELECT tablename,rowsecurity FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'korean_%'`;
      assert.ok(rows.length>=10);assert.ok(rows.every(r=>r.rowsecurity));
      await assert.rejects(sql!.begin(async tx=>{await tx`SET LOCAL ROLE learning_untrusted`;await tx`SELECT * FROM korean_activities`;}),/permission denied/);
      await sql!`GRANT SELECT ON korean_activities TO learning_untrusted`;
      const hidden=await sql!.begin(async tx=>{await tx`SET LOCAL ROLE learning_untrusted`;return tx`SELECT * FROM korean_activities`;});assert.equal(hidden.length,0);
    });
  }finally{await sql?.end();await second?.end();await pg.stop().catch(()=>{});await rm(directory,{recursive:true,force:true});}
});
