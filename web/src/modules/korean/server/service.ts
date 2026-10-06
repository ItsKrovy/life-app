import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { DEFAULT_SETTINGS, MODEL_CHOICES, type Activity, type Dashboard, type Feedback, type Kind, type KoreanResult, type ModelId, type Operation, type Settings } from "../lib/types";
import { addDays, applyPending, civilDate, grade, periods, reminderInstant, validTimezone } from "../lib/periods";
import { CATALOG, CONCEPTS, planActivity, type Content, type Guidance, type Plan } from "./catalog";
import { openrouterProvider, providerFailure, PROVIDER_TIMEOUT_MS, ProviderError, reservationTokens, validateOutput, type GradingInput, type JobInput, type Provider, type ProviderResponse } from "./provider";
import { KOREAN_SCHEMA_SQL } from "./schema-init";

type Tx = postgres.TransactionSql;
type Row = {
  id: string; owner_id: string; generation: number; kind: Kind; period_key: string; timezone: string;
  opens_at: Date; expires_at: Date; status: string; model: ModelId; revision: number;
  content: Partial<Content>; guidance: Guidance[]; scope: string[]; draft: Record<string, string>;
  feedback: Feedback[]; revealed: Record<string, string>; result: Record<string, unknown>;
  opened_at: Date | null; sealed_at: Date | null; completed_at: Date | null;
};
type Profile = { owner_id: string; generation: number; settings: Settings; daily_until: Date | null; weekly_until: Date | null; daily_key: string | null; weekly_key: string | null };
type Job = { id: string; activity_id: string; generation: number; input_revision: number; kind: string; model: ModelId; status: string; attempts: number; input: JobInput; provider_id: string | null; lease_until: Date | null; retry_at: Date | null; error: string | null };
export class LearningError extends Error { constructor(public code: string, message: string, public status = 409) { super(message); } }
const fail = (code: string, message: string, status = 409): never => { throw new LearningError(code, message, status); };
const iso = (date: Date | null) => date?.toISOString() ?? null;
const modelValid = (m: unknown): m is ModelId => MODEL_CHOICES.some(v => v.id === m);
const ACTIONS = new Set(["dashboard","start","activity","draft","answer","hint","reveal","finish","seal","retry","history","settings","export","delete","import","receipt"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validateOperation(value: unknown): Operation {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("invalid_input", "Invalid operation.", 400);
  const v = value as Operation;
  if (!ACTIONS.has(v.action)) fail("invalid_input", "Unknown operation.", 400);
  if (JSON.stringify(v).length > 24000) fail("invalid_input", "Request is too large.", 413);
  if (v.activityId !== undefined && (typeof v.activityId !== "string" || !uuid.test(v.activityId))) fail("invalid_input", "Invalid activity.", 400);
  if (v.kind !== undefined && !["daily","weekly","quiz","review"].includes(v.kind)) fail("invalid_input", "Invalid practice type.", 400);
  if (v.revision !== undefined && (!Number.isSafeInteger(v.revision) || v.revision < 0)) fail("invalid_input", "Invalid revision.", 400);
  if (v.key !== undefined && (typeof v.key !== "string" || !uuid.test(v.key))) fail("invalid_input", "Invalid request key.", 400);
  if (v.questionId !== undefined && (typeof v.questionId !== "string" || !/^q\d{1,2}$/.test(v.questionId))) fail("invalid_input", "Invalid question.", 400);
  if (v.answer !== undefined && (typeof v.answer !== "string" || v.answer.length > 2000)) fail("invalid_input", "Answers must be text under 2,000 characters.", 400);
  if (v.answers !== undefined && (!v.answers || typeof v.answers !== "object" || Array.isArray(v.answers) || Object.entries(v.answers).some(([k,a]) => !/^q\d{1,2}$/.test(k) || typeof a !== "string" || a.length > 2000))) fail("invalid_input", "Invalid answers.", 400);
  if (v.model !== undefined && !modelValid(v.model)) fail("invalid_input", "Choose an allowed model.", 400);
  if (v.settings !== undefined && (!v.settings || typeof v.settings !== "object" || Array.isArray(v.settings))) fail("invalid_input", "Invalid settings.", 400);
  if (v.materialIds !== undefined && (!Array.isArray(v.materialIds) || v.materialIds.length > 100 || v.materialIds.some(x => typeof x !== "string" || !CATALOG.some(w => w.id === x)))) fail("invalid_input", "Select reviewed catalog words.", 400);
  if (v.deviceId !== undefined && (typeof v.deviceId !== "string" || !uuid.test(v.deviceId))) fail("invalid_input", "Invalid device.", 400);
  if (v.reminderKey !== undefined && (typeof v.reminderKey !== "string" || v.reminderKey.length > 150 || !/^(daily|weekly):[0-9TZ:.+-]+(:snooze)?$/.test(v.reminderKey))) fail("invalid_input", "Invalid reminder receipt.", 400);
  return v;
}
export function safeActivity(a: Row, jobs: Job[], now: Date): Activity {
  const content = a.content; const weeklyHidden = a.kind === "weekly" && a.status !== "completed";
  const job = jobs.find(j => !["done","cancelled"].includes(j.status)) ?? null;
  return {
    id: a.id, kind: a.kind, periodKey: a.period_key, timezone: a.timezone, opensAt: a.opens_at.toISOString(), expiresAt: a.expires_at.toISOString(),
    status: a.status === "deleted" ? "locked" : a.status, model: a.model, revision: a.revision,
    words: content.words ?? [], concepts: content.concepts ?? [], questions: (content.questions ?? []).map(q => ({ id: q.id, type: q.type, prompt: q.prompt, materialIds: q.materialIds, maxPoints: q.maxPoints, hint: weeklyHidden ? "" : q.hint })),
    scope: a.scope, note: content.note ?? "", draft: { answers: a.draft, revision: a.revision },
    feedback: weeklyHidden ? [] : a.feedback, revealed: weeklyHidden ? {} : a.revealed,
    completedAt: iso(a.completed_at), sealedAt: iso(a.sealed_at),
    points: weeklyHidden ? null : typeof a.result.points === "number" ? a.result.points : null,
    maximumPoints: weeklyHidden ? null : typeof a.result.maximumPoints === "number" ? a.result.maximumPoints : null,
    percentage: weeklyHidden ? null : typeof a.result.percentage === "number" ? a.result.percentage : null,
    grade: weeklyHidden ? null : typeof a.result.grade === "string" ? a.result.grade : null,
    strengths: weeklyHidden ? "" : String(a.result.strengths ?? ""), mistakes: weeklyHidden ? "" : String(a.result.mistakes ?? ""), reviewPlan: weeklyHidden ? "" : String(a.result.reviewPlan ?? ""),
    readOnly: !!a.sealed_at || !!a.completed_at || now >= a.expires_at || a.status === "deleted",
    job: job ? { id: job.id, status: job.status, error: job.error, retryAt: iso(job.retry_at), model: job.model, attempts: job.attempts } : null,
  };
}
export function createLearningService(sql: postgres.Sql, provider: Provider = openrouterProvider, clock: () => Date = () => new Date()) {
  let ready: Promise<void> | null = null;
  async function initialize() {
    if (!ready) ready = (async () => {
      const tables = ["profiles", "materials", "activities", "introductions", "reservations", "answer_revisions", "attempts", "jobs", "usage", "review", "reminder_receipts", "request_windows", "model_overrides"].map(t => "korean_" + t);
      const [schema] = await sql`SELECT bool_and(to_regclass(name) IS NOT NULL) AS ready FROM unnest(${tables}::text[]) AS name`;
      if (schema.ready) {
        const ids = [...CATALOG, ...CONCEPTS].map(m => m.id);
        const [seed] = await sql`SELECT EXISTS(SELECT 1 FROM korean_profiles WHERE singleton=1) AND
          (SELECT count(*) FROM korean_materials WHERE id=ANY(${ids}::text[]))=${ids.length} AS ready`;
        if (seed.ready) return;
      }
      await sql.begin(async tx => {
        // Cold Vercel instances must not race PostgreSQL catalog creation/seeding.
        await tx`SELECT pg_advisory_xact_lock(72431981)`;
        await tx.unsafe(KOREAN_SCHEMA_SQL);
        const materials = [...CATALOG.map(w => ({id:w.id,canonical:w.hangul,kind:"word",definition:w})), ...CONCEPTS.map(c => ({id:c.id,canonical:c.id,kind:"concept",definition:c}))];
        await tx`INSERT INTO korean_materials(id,canonical,kind,definition)
          SELECT id,canonical,kind,definition FROM jsonb_to_recordset(${tx.json(materials)}) AS m(id text,canonical text,kind text,definition jsonb)
          ON CONFLICT(id) DO NOTHING`;
        await tx`INSERT INTO korean_profiles(singleton,owner_id,settings) VALUES(1,${randomUUID()},${tx.json(DEFAULT_SETTINGS)}) ON CONFLICT(singleton) DO NOTHING`;
      });
    })().catch(e => { ready = null; throw e; });
    await ready;
  }
  async function owner(tx: Tx): Promise<Profile> {
    const [p] = await tx<Profile[]>`SELECT * FROM korean_profiles WHERE singleton=1 FOR UPDATE`;
    const settings = applyPending({ ...p.settings, model: DEFAULT_SETTINGS.model }, clock());
    if (JSON.stringify(settings) !== JSON.stringify(p.settings)) await tx`UPDATE korean_profiles SET settings=${tx.json(settings)} WHERE singleton=1`;
    p.settings = settings;
    return p;
  }
  async function cleanup(tx: Tx) {
    // Deleted data keeps only unexpired locks and today's UTC budget reservation.
    await tx`DELETE FROM korean_usage u USING korean_jobs j WHERE u.job_id=j.id AND j.status='cancelled' AND u.budget_date<${civilDate("UTC",clock())}`;
    await tx`DELETE FROM korean_model_overrides m USING korean_jobs j,korean_activities a WHERE m.job_id=j.id AND j.activity_id=a.id AND a.status='deleted'`;
    await tx`DELETE FROM korean_jobs j USING korean_activities a WHERE j.activity_id=a.id AND a.status='deleted' AND a.expires_at<=${clock()} AND NOT EXISTS(SELECT 1 FROM korean_usage u WHERE u.job_id=j.id)`;
    await tx`DELETE FROM korean_activities a WHERE a.status='deleted' AND a.expires_at<=${clock()} AND NOT EXISTS(SELECT 1 FROM korean_jobs j WHERE j.activity_id=a.id)`;
    await tx`DELETE FROM korean_request_windows WHERE minute_key<${new Date(clock().getTime()-3600000).toISOString().slice(0,16)}`;
  }
  async function activity(tx: Tx, p: Profile, id: string | undefined): Promise<Row> {
    if (!id) fail("invalid_input", "Choose an activity.", 400);
    const [a] = await tx<Row[]>`SELECT * FROM korean_activities WHERE id=${id!} AND owner_id=${p.owner_id}`;
    if (!a) fail("not_found", "Activity not found.", 404);
    if (a.status === "deleted") fail("locked", "Learning data was deleted. This period remains locked until its deadline.");
    return a;
  }
  async function jobs(tx: Tx, id: string): Promise<Job[]> { return tx<Job[]>`SELECT * FROM korean_jobs WHERE activity_id=${id} ORDER BY created_at DESC`; }
  async function dashboard(tx: Tx, p: Profile): Promise<Dashboard> {
    const now = clock(); const period = periods(p.settings, now);
    const rows = await tx<Row[]>`SELECT * FROM korean_activities WHERE owner_id=${p.owner_id} AND ((kind='daily' AND period_key=${period.dateKey}) OR (kind='weekly' AND period_key=${period.weekKey}))`;
    const daily = rows.find(a => a.kind === "daily"); const weekly = rows.find(a => a.kind === "weekly");
    const [counts] = await tx`SELECT
      (SELECT count(*)::int FROM korean_introductions i JOIN korean_materials m ON m.id=i.material_id WHERE owner_id=${p.owner_id} AND m.kind='word') AS introductions,
      (SELECT count(*)::int FROM korean_activities WHERE owner_id=${p.owner_id} AND kind='daily' AND status='completed') AS lessons,
      (SELECT coalesce(sum(actual_tokens),0)::int FROM korean_usage WHERE owner_id=${p.owner_id} AND budget_date=${civilDate("UTC",now)}) AS usage`;
    const activityJobs = rows.length ? await tx<Job[]>`SELECT * FROM korean_jobs WHERE activity_id=ANY(${rows.map(a=>a.id)}::uuid[]) ORDER BY created_at DESC` : [];
    const cap = Math.min(p.settings.dailyTokenBudget, Number(process.env.KOREAN_MAX_DAILY_TOKENS) || 200000);
    return { ownerId: p.owner_id, generation: p.generation, catalog: CATALOG.map(w=>({id:w.id,hangul:w.hangul,meaning:w.meaning})), settings: p.settings, dateKey: period.dateKey, weekKey: period.weekKey,
      daily: daily ? safeActivity(daily,activityJobs.filter(j=>j.activity_id===daily.id),now) : null, weekly: weekly ? safeActivity(weekly,activityJobs.filter(j=>j.activity_id===weekly.id),now) : null,
      weeklyAvailable: now >= period.weeklyOpens, weeklyOpensAt: period.weeklyOpens.toISOString(), introducedCount: counts.introductions, completedLessons: counts.lessons, usage: counts.usage, budget: cap,
      nextDailyReminder: reminderInstant(p.settings,"daily",daily?.completed_at || daily?.status==="deleted" ? period.dailyExpires : now).toISOString(),
      nextWeeklyReminder: reminderInstant(p.settings,"weekly",weekly?.sealed_at || weekly?.status==="deleted" ? period.weeklyExpires : now).toISOString(), serverTime: now.toISOString() };
  }
  function editable(a: Row, revision?: number) {
    if (a.sealed_at || a.completed_at || a.status === "deleted") fail("locked", "This activity is locked. Review it or use Playground.");
    if (clock() >= a.expires_at) fail("expired", "This activity expired. Saved work remains readable; use Playground for more practice.");
    if (!a.content.questions?.length) fail("not_ready", "Content is still generating.");
    if (revision !== a.revision) fail("conflict", "Another client saved changes. Refresh and choose which draft to keep.");
  }
  async function pendingGuard(tx: Tx, a: Row) {
    const list = await jobs(tx,a.id);
    if (list.some(j => j.kind !== "generate" && !["done","cancelled"].includes(j.status))) fail("grading_pending", "An answer is saved and waiting for feedback. Retry or wait before changing this activity.");
  }
  async function queue(tx: Tx, p: Profile, a: Row, kind: string, input: JobInput) {
    await tx`INSERT INTO korean_jobs(id,owner_id,activity_id,generation,input_revision,kind,model,input)
      VALUES(${randomUUID()},${p.owner_id},${a.id},${p.generation},${a.revision},${kind},${a.model},${tx.json(input)}) ON CONFLICT(activity_id,kind,input_revision) DO NOTHING`;
  }
  async function create(tx: Tx, p: Profile, op: Operation): Promise<string> {
    const kind = op.kind ?? "daily"; const now = clock(); const period = periods(p.settings,now);
    const official = kind === "daily" || kind === "weekly";
    if (!official && !op.key) fail("invalid_input", "Practice needs a request key.", 400);
    const key = kind === "daily" ? period.dateKey : kind === "weekly" ? period.weekKey : op.key!;
    const [existing] = await tx<Row[]>`SELECT * FROM korean_activities WHERE owner_id=${p.owner_id} AND kind=${kind} AND period_key=${key}`;
    if (existing) { if (existing.status === "deleted") fail("locked","This period stays locked after deletion."); return existing.id; }
    await cleanup(tx);
    if (kind === "weekly" && now < period.weeklyOpens) fail("unavailable", `This week's exam opens ${period.weeklyOpens.toISOString()} in ${p.settings.timezone}.`);
    const horizon = kind === "daily" ? p.daily_until : p.weekly_until; const priorKey = kind === "daily" ? p.daily_key : p.weekly_key;
    if (official && ((horizon && now < horizon) || (priorKey && key <= priorKey))) fail("locked", "A previous timezone period still holds this attempt. Try after its saved deadline; repeated dates reuse their existing attempt.");
    // Successful unopened teaching reserves its vocabulary until opened, even in history.
    // Expired generation is cancelled before releasing words, fencing late provider results.
    await tx`UPDATE korean_jobs j SET status='cancelled' FROM korean_activities a WHERE j.activity_id=a.id AND a.owner_id=${p.owner_id} AND a.expires_at<=${now} AND j.kind='generate' AND coalesce(jsonb_array_length(a.content->'words'),0)=0`;
    await tx`UPDATE korean_activities SET status='expired' WHERE owner_id=${p.owner_id} AND kind='daily' AND expires_at<=${now} AND coalesce(jsonb_array_length(content->'words'),0)=0 AND status='generating'`;
    await tx`DELETE FROM korean_reservations r USING korean_activities a WHERE r.activity_id=a.id AND r.owner_id=${p.owner_id} AND r.expires_at<=${now} AND coalesce(jsonb_array_length(a.content->'words'),0)=0`;
    const known = (await tx<{ material_id: string }[]>`SELECT material_id FROM korean_introductions WHERE owner_id=${p.owner_id}`).map(r => r.material_id);
    let plan: Plan;
    if (kind === "daily") {
      const reserved = (await tx<{ material_id: string }[]>`SELECT material_id FROM korean_reservations WHERE owner_id=${p.owner_id}`).map(r=>r.material_id);
      const words = CATALOG.filter(w => !known.includes(w.id) && !reserved.includes(w.id)).slice(0,3);
      if (words.length !== 3) fail("content_unavailable", "Fewer than three unseen catalog words remain. Extend the reviewed catalog before starting another lesson.");
      const concepts = ["concept:hangul","concept:copula", ...(known.some(x=>x.startsWith("word:")) ? ["concept:topic"] : [])];
      plan = planActivity(kind,words.map(w=>w.id),concepts,known.filter(x=>x.startsWith("word:")).slice(-1));
    } else if (kind === "weekly") {
      const completed = await tx<Row[]>`SELECT * FROM korean_activities WHERE owner_id=${p.owner_id} AND kind='daily' AND status='completed' AND period_key>=${period.weekKey} AND period_key<${addDays(period.weekKey,7)} AND completed_at<=${now}`;
      const scope = [...new Set(completed.flatMap(a=>a.scope))];
      const words = scope.filter(id=>id.startsWith("word:"));
      if (!words.length) fail("unavailable", "Complete a lesson to unlock this week's exam.");
      plan = planActivity(kind,words,scope.filter(id=>id.startsWith("concept:")));
    } else {
      let words = known.filter(id=>id.startsWith("word:"));
      if (kind === "review") {
        const weak = await tx<{ material_id: string }[]>`SELECT material_id FROM korean_review WHERE owner_id=${p.owner_id} AND errors>0 ORDER BY (errors-successes) DESC,last_reviewed_at ASC`;
        words = weak.map(w=>w.material_id).filter(id=>words.includes(id));
        if (!words.length) fail("unavailable", "No saved errors to review yet. Try a covered-material quiz.");
      }
      if (!words.length) fail("unavailable", "Open a Daily lesson or review catalog imports to unlock practice.");
      plan = planActivity(kind,words.slice(0,3),known.filter(id=>id.startsWith("concept:")));
    }
    const id = randomUUID(); const expires = official ? kind === "daily" ? period.dailyExpires : period.weeklyExpires : new Date(now.getTime()+7*86400000);
    const opens = kind === "weekly" ? period.weeklyOpens : now;
    await tx`INSERT INTO korean_activities(id,owner_id,generation,kind,period_key,timezone,opens_at,expires_at,status,model,guidance,scope)
      VALUES(${id},${p.owner_id},${p.generation},${kind},${key},${p.settings.timezone},${opens},${expires},'generating',${p.settings.model},${tx.json(plan.guidance)},${tx.json(plan.scope)})`;
    if (official) {
      if (kind === "daily") await tx`UPDATE korean_profiles SET daily_until=${expires},daily_key=${key} WHERE singleton=1`;
      else await tx`UPDATE korean_profiles SET weekly_until=${expires},weekly_key=${key} WHERE singleton=1`;
    }
    if (kind === "daily") await tx`INSERT INTO korean_reservations(owner_id,material_id,activity_id,expires_at)
      SELECT ${p.owner_id}::uuid,unnest(${plan.content.words.map(w=>w.id)}::text[]),${id}::uuid,${expires}`;
    const a = await activity(tx,p,id); await queue(tx,p,a,"generate",{ plan,kind });
    return id;
  }
  async function open(tx: Tx, p: Profile, a: Row) {
    if (a.kind !== "daily" || a.opened_at || !a.content.words?.length) return;
    await tx`INSERT INTO korean_introductions(owner_id,material_id,activity_id,source)
      SELECT ${p.owner_id}::uuid,unnest(${a.scope}::text[]),${a.id}::uuid,'daily' ON CONFLICT DO NOTHING`;
    await tx`UPDATE korean_activities SET opened_at=${clock()} WHERE id=${a.id}`;
    await tx`DELETE FROM korean_reservations WHERE activity_id=${a.id}`;
  }
  function grading(a: Row, answers: Record<string,string>, questionId?: string, assisted = false): GradingInput {
    return { questions: (a.content.questions ?? []).filter(q=>!questionId || q.id===questionId), guidance: a.guidance.filter(g=>!questionId || g.questionId===questionId), answers,
      assisted: Object.fromEntries(Object.keys(answers).map(id=>[id,assisted || !!a.revealed[id] || a.feedback.some(f=>f.questionId===id)])),
      independent: Object.fromEntries(a.feedback.map(f=>[f.questionId,f.independentCorrect])), concepts: CONCEPTS.filter(c=>a.scope.includes(c.id)) };
  }
  async function mutate(tx: Tx, p: Profile, op: Operation): Promise<string | undefined> {
    if (op.action === "start") return create(tx,p,op);
    if (op.action === "settings") {
      const changes = op.settings ?? {}; const s = { ...p.settings }; const boundary = periods(s,clock()).weeklyExpires.toISOString();
      if (changes.timezone !== undefined) {
        if (typeof changes.timezone !== "string" || !validTimezone(changes.timezone)) fail("invalid_input","Choose a valid IANA timezone.",400);
        s.pendingTimezone = changes.timezone === s.timezone ? null : changes.timezone; s.timezoneEffectiveAt = s.pendingTimezone ? boundary : null;
      }
      if (changes.openingDay !== undefined) {
        if (!Number.isInteger(changes.openingDay) || changes.openingDay < 1 || changes.openingDay > 7) fail("invalid_input","Opening weekday must be Monday–Sunday.",400);
        s.pendingOpeningDay = changes.openingDay === s.openingDay ? null : changes.openingDay; s.openingEffectiveAt = s.pendingOpeningDay ? boundary : null;
      }
      if (changes.model !== undefined) { if (!modelValid(changes.model)) fail("invalid_input","Choose an allowed model.",400); s.model=changes.model; }
      for (const k of ["dailyTime","weeklyTime","quietStart","quietEnd"] as const) if (changes[k] !== undefined) { if (typeof changes[k] !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(changes[k]!)) fail("invalid_input","Use a 24-hour HH:mm time.",400); s[k]=changes[k]!; }
      for (const k of ["reminders","romanization"] as const) if (changes[k] !== undefined) { if (typeof changes[k] !== "boolean") fail("invalid_input","Invalid preference.",400); s[k]=changes[k]!; }
      if(op.deviceId && s.reminders) s.reminderDeviceId=op.deviceId;
      if (changes.dailyTokenBudget !== undefined) { if (!Number.isSafeInteger(changes.dailyTokenBudget) || changes.dailyTokenBudget < 1000 || changes.dailyTokenBudget > 200000) fail("invalid_input","Token budget must be 1,000–200,000.",400); s.dailyTokenBudget=changes.dailyTokenBudget; }
      await tx`UPDATE korean_profiles SET settings=${tx.json(s)} WHERE singleton=1`; p.settings=s; return;
    }
    if (op.action === "import") {
      if (op.confirm !== true || !op.materialIds?.length) fail("invalid_input","Confirm the reviewed words you already know.",400);
      for (const id of new Set(op.materialIds)) {
        const [reserved] = await tx`SELECT 1 FROM korean_reservations WHERE owner_id=${p.owner_id} AND material_id=${id} AND expires_at>${clock()}`;
        if (reserved) fail("reserved","A current lesson has reserved one of these words. Open or finish that lesson first.");
        await tx`INSERT INTO korean_introductions(owner_id,material_id,source) VALUES(${p.owner_id},${id},'reviewed-import') ON CONFLICT DO NOTHING`;
      }
      return;
    }
    if (op.action === "receipt") {
      if (!op.deviceId || !op.reminderKey) fail("invalid_input","Missing reminder receipt.",400);
      await tx`INSERT INTO korean_reminder_receipts(owner_id,device_id,reminder_key) VALUES(${p.owner_id},${op.deviceId!},${op.reminderKey!}) ON CONFLICT DO NOTHING`; return;
    }
    if (op.action === "delete") {
      if (op.confirm !== true) fail("invalid_input","Confirm learning-data deletion.",400);
      await cleanup(tx);
      await tx`UPDATE korean_profiles SET generation=generation+1 WHERE singleton=1`;
      p.settings={...p.settings,reminders:false,reminderDeviceId:null};
      await tx`UPDATE korean_profiles SET settings=${tx.json(p.settings)} WHERE singleton=1`;
      await tx`UPDATE korean_jobs SET status='cancelled',input='{}',saved_result=NULL,error=NULL WHERE owner_id=${p.owner_id}`;
      for (const table of ["korean_answer_revisions","korean_attempts","korean_reservations","korean_introductions","korean_review","korean_reminder_receipts"]) await tx.unsafe(`DELETE FROM ${table} WHERE owner_id=$1`,[p.owner_id]);
      await tx`UPDATE korean_activities SET status='deleted',content='{}',guidance='[]',scope='[]',draft='{}',feedback='[]',revealed='{}',result='{}',completed_at=NULL,opened_at=NULL,sealed_at=NULL WHERE owner_id=${p.owner_id}`;
      p.generation++; return;
    }
    if (["dashboard","history","export"].includes(op.action)) return;
    const a = await activity(tx,p,op.activityId);
    if (op.action === "activity") { await open(tx,p,a); return a.id; }
    if (op.action === "retry") {
      const list = await jobs(tx,a.id); const j = list.find(j=>!["done","cancelled"].includes(j.status));
      if (!j) return a.id;
      if (j.status === "unknown") fail("unknown_outcome","Provider acceptance is uncertain. Keep this saved activity; an operator must reconcile the request ID before authorizing another provider request.");
      if (j.status === "failed" || j.status === "blocked") {
        if (j.attempts >= 3 && !op.model) fail("retry_limit","Retry limit reached. Choose an explicit model override to recover this saved operation.");
        if (op.model) {
          await tx`INSERT INTO korean_model_overrides(id,owner_id,job_id,previous_model,next_model) VALUES(${randomUUID()},${p.owner_id},${j.id},${j.model},${op.model})`;
          await tx`UPDATE korean_jobs SET model=${op.model},status='queued',provider_id=NULL,lease_until=NULL,retry_at=NULL,error=NULL WHERE id=${j.id}`;
        }
        else await tx`UPDATE korean_jobs SET status='queued',provider_id=NULL,lease_until=NULL,retry_at=NULL,error=NULL WHERE id=${j.id}`;
      }
      return a.id;
    }
    if (op.action === "hint") {
      if (a.kind === "weekly") fail("assessment","Exam instructions are already shown. Solutions and hints are withheld until final submission.");
      return a.id;
    }
    if (op.action === "finish" && a.completed_at) return a.id;
    if (op.action === "seal" && a.sealed_at) return a.id;
    if (op.action === "answer" && op.key) {
      const [seen] = await tx`SELECT question_id,response FROM korean_answer_revisions WHERE activity_id=${a.id} AND request_key=${op.key}`;
      if (seen) {
        if(seen.question_id!==op.questionId || seen.response!==op.answer) fail("idempotency_conflict","This request key was already used for different answers.");
        return a.id;
      }
    }
    editable(a,op.revision); await pendingGuard(tx,a);
    if (op.action === "draft") {
      const answers = op.answers ?? {}; const ids = new Set(a.content.questions!.map(q=>q.id));
      if (Object.keys(answers).some(k=>!ids.has(k))) fail("invalid_input","Unknown question.",400);
      await tx`UPDATE korean_activities SET draft=${tx.json(answers)},revision=revision+1,status='in_progress' WHERE id=${a.id}`; return a.id;
    }
    if (op.action === "reveal") {
      if (a.kind === "weekly") fail("assessment","Exam solutions stay hidden until grading completes.");
      const g = a.guidance.find(g=>g.questionId===op.questionId); if (!g) fail("invalid_input","Choose a question.",400);
      const revealed = { ...a.revealed,[g!.questionId]: g!.accepted.join(" / ") };
      await tx`UPDATE korean_activities SET revealed=${tx.json(revealed)},revision=revision+1 WHERE id=${a.id}`; return a.id;
    }
    if (op.action === "answer") {
      if (a.kind === "weekly") fail("assessment","Submit the exam once using final submission.");
      const q = a.content.questions!.find(q=>q.id===op.questionId); if (!q || !op.answer?.trim() || !op.key) fail("invalid_input","Enter an answer or acknowledge the revealed solution.",400);
      const assisted = !!a.revealed[q!.id] || a.feedback.some(f=>f.questionId===q!.id);
      const revision = a.revision+1; const answers = { ...a.draft,[q!.id]:op.answer! };
      await tx`INSERT INTO korean_answer_revisions(id,owner_id,activity_id,question_id,revision,request_key,response,assisted) VALUES(${randomUUID()},${p.owner_id},${a.id},${q!.id},${revision},${op.key!},${op.answer!},${assisted})`;
      await tx`UPDATE korean_activities SET draft=${tx.json(answers)},revision=${revision},status='grading' WHERE id=${a.id}`;
      a.revision=revision; await queue(tx,p,a,"feedback:"+q!.id,grading(a,{ [q!.id]:op.answer! },q!.id,assisted)); return a.id;
    }
    if (op.action === "seal") {
      if (a.kind !== "weekly" || op.confirm !== true || !op.key) fail("invalid_input","Confirm final exam submission.",400);
      if (a.content.questions!.some(q=>!a.draft[q.id]?.trim())) fail("incomplete","Answer all exam questions before submitting.");
      await tx`INSERT INTO korean_attempts(activity_id,owner_id,answers,revision,request_key,sealed_at) VALUES(${a.id},${p.owner_id},${tx.json(a.draft)},${a.revision},${op.key!},${clock()})`;
      await tx`UPDATE korean_activities SET sealed_at=${clock()},status='grading' WHERE id=${a.id}`;
      await queue(tx,p,a,"grade",grading(a,a.draft)); return a.id;
    }
    if (op.action === "finish") {
      if (a.kind === "weekly") fail("assessment","Use final exam submission.");
      if (a.content.questions!.some(q=>!a.feedback.some(f=>f.questionId===q.id))) fail("incomplete","Submit all exercises or acknowledge revealed solutions, and wait for saved feedback.");
      await tx`UPDATE korean_activities SET status='completed',completed_at=${clock()} WHERE id=${a.id}`; return a.id;
    }
    fail("invalid_input","Unsupported operation.",400);
  }

  async function advance(id: string) {
    const claimed = await sql.begin(async tx => {
      const p = await owner(tx); const a = await activity(tx,p,id);
      const list = await jobs(tx,id); const j = list.find(j=>["queued","dispatching","running"].includes(j.status));
      if (!j || j.generation !== p.generation || a.generation !== p.generation || j.input_revision !== a.revision) return null;
      const now=clock();
      if (j.lease_until && j.lease_until>now || j.retry_at && j.retry_at>now) return null;
      if (j.status === "dispatching" && !j.provider_id) { await tx`UPDATE korean_jobs SET status='unknown',error='Provider acceptance is uncertain. Saved work is preserved; operator reconciliation is required.' WHERE id=${j.id}`; return null; }
      if (j.status === "queued") {
        // Route legacy saved inputs through the free router; preserve their lesson scope.
        if (j.model !== DEFAULT_SETTINGS.model) {
          await tx`INSERT INTO korean_model_overrides(id,owner_id,job_id,previous_model,next_model) VALUES(${randomUUID()},${p.owner_id},${j.id},${j.model},${DEFAULT_SETTINGS.model})`;
          await tx`UPDATE korean_jobs SET model=${DEFAULT_SETTINGS.model} WHERE id=${j.id}`;
          j.model = DEFAULT_SETTINGS.model;
        }
        const estimate=reservationTokens(j.model,j.input); const date=civilDate("UTC",now);
        // Completed/rejected attempts cannot leave an estimated charge behind.
        // Only the current unsettled dispatch reserves capacity; usage is actual.
        const [used]=await tx`SELECT coalesce(sum(coalesce(u.actual_tokens,
          CASE WHEN u.attempt=j.attempts AND (j.status IN ('dispatching','running','unknown') OR j.status='cancelled' AND j.error IS NULL) THEN u.tokens ELSE 0 END)),0)::int AS total,
          coalesce(sum(u.actual_tokens),0)::int AS actual
          FROM korean_usage u JOIN korean_jobs j ON j.id=u.job_id WHERE u.owner_id=${p.owner_id} AND u.budget_date=${date}`;
        const cap=Math.min(p.settings.dailyTokenBudget,Number(process.env.KOREAN_MAX_DAILY_TOKENS)||200000);
        if (used.total+estimate>cap) { await tx`UPDATE korean_jobs SET status='blocked',error=${`This app's daily token allowance cannot fit this request (${used.actual} confirmed tokens used; ${used.total-used.actual} reserved for pending requests; ${estimate} needed; limit ${cap}). OpenRouter free-model rate limits apply separately. Increase the allowance in Korean Settings or retry after UTC midnight.`} WHERE id=${j.id}`; return null; }
        await tx`INSERT INTO korean_usage(id,owner_id,job_id,attempt,budget_date,tokens) VALUES(${randomUUID()},${p.owner_id},${j.id},${j.attempts+1},${date},${estimate})`;
        j.attempts++;
      }
      await tx`UPDATE korean_jobs SET status=${j.provider_id ? "running" : "dispatching"},attempts=${j.attempts},lease_until=${new Date(now.getTime()+PROVIDER_TIMEOUT_MS+30000)} WHERE id=${j.id}`;
      return j;
    });
    if (!claimed) return;
    let response: ProviderResponse|null=null; let requestId: string|null=null;
    try {
      if (claimed.provider_id) response=await provider.retrieve(claimed.provider_id);
      else { const r=await provider.create(claimed.model,claimed.input,claimed.id); response=r.response; requestId=r.requestId; }
      if (!response.id || typeof response.id !== "string") throw new ProviderError("unknown");
      const received=response;
      let discarded=false; let persisted=false;
      await sql.begin(async tx => {
        const p=await owner(tx);
        if(p.generation!==claimed.generation) {discarded=true;return;}
        const a=await activity(tx,p,id);
        const [j]=await tx<Job[]>`SELECT * FROM korean_jobs WHERE id=${claimed.id}`;
        if (a.generation!==p.generation || j.status==="cancelled" || a.revision!==claimed.input_revision) {discarded=true;return;}
        await tx`UPDATE korean_jobs SET provider_id=${received.id},provider_request_id=coalesce(${requestId},provider_request_id),status='running',lease_until=NULL,retry_at=${new Date(clock().getTime()+3000)} WHERE id=${j.id}`;
        if (received.usage) {
          const actual=received.usage.input_tokens+received.usage.output_tokens;
          if (Number.isSafeInteger(actual) && actual>=0) await tx`UPDATE korean_usage SET actual_tokens=${actual},tokens=${actual} WHERE job_id=${j.id} AND attempt=${j.attempts}`;
        }
        if (["queued","in_progress"].includes(received.status)) return;
        if (received.status!=="completed") throw new ProviderError(providerFailure(received.error),30,requestId);
        const output=validateOutput(received,claimed.input);
        if (j.kind==="generate") await tx`UPDATE korean_activities SET content=${tx.json(output.content!)},status='ready' WHERE id=${a.id}`;
        else {
          const feedback=output.feedback!;
          const merged=[...a.feedback.filter(f=>!feedback.some(n=>n.questionId===f.questionId)),...feedback];
          const result = { strengths: output.strengths!, mistakes: output.mistakes!, reviewPlan: output.reviewPlan! } as Record<string,string|number>;
          if (j.kind==="grade") {
            const points=feedback.reduce((s,f)=>s+f.points,0); const maximumPoints=feedback.reduce((s,f)=>s+f.maxPoints,0);
            Object.assign(result,{points,maximumPoints,...grade(points,maximumPoints)});
            await tx`UPDATE korean_activities SET feedback=${tx.json(merged)},result=${tx.json(result)},status='completed',completed_at=${clock()} WHERE id=${a.id}`;
          } else {
            await tx`UPDATE korean_activities SET feedback=${tx.json(merged)},result=${tx.json(result)},status='in_progress' WHERE id=${a.id}`;
            for (const f of feedback) await tx`UPDATE korean_answer_revisions SET feedback=${tx.json(f)} WHERE activity_id=${a.id} AND revision=${j.input_revision} AND question_id=${f.questionId}`;
          }
          for (const f of feedback) for (const materialId of a.content.questions!.find(q=>q.id===f.questionId)!.materialIds) {
            const success=f.points===f.maxPoints && !f.assisted ? 1 : 0; const error=f.points<f.maxPoints ? 1 : 0;
            await tx`INSERT INTO korean_review(owner_id,material_id,successes,errors) VALUES(${p.owner_id},${materialId},${success},${error}) ON CONFLICT(owner_id,material_id) DO UPDATE SET successes=korean_review.successes+${success},errors=korean_review.errors+${error},last_reviewed_at=${clock()}`;
          }
        }
        await tx`UPDATE korean_jobs SET status='done',saved_result=${tx.json(output)},error=NULL,lease_until=NULL,retry_at=NULL WHERE id=${j.id}`;
        persisted=true;
      });
      if(discarded) await provider.cancel(received.id).catch(()=>{});
      if((discarded || persisted) && claimed.provider_id) await provider.remove?.(received.id).catch(()=>{});
    } catch (error) {
      const e=error instanceof ProviderError ? error : new ProviderError("network");
      await sql.begin(async tx => {
        const p=await owner(tx); if (p.generation!==claimed.generation) return;
        const [j]=await tx<Job[]>`SELECT * FROM korean_jobs WHERE id=${claimed.id}`;
        if (!j || ["done","cancelled"].includes(j.status)) return;
        const knownId=response?.id ?? j.provider_id;
        const unknown=e.code==="unknown" && !knownId;
        const transient=["rate_limit","network"].includes(e.code);
        const status=unknown ? "unknown" : knownId && e.code==="network" ? "running" : transient && j.attempts<3 ? (["network","unknown"].includes(e.code) && knownId ? "running" : "queued") : "failed";
        const messages: Record<string,string>={ configuration:"OpenRouter is not configured or access is denied. Set OPENROUTER_API_KEY on the backend. Progress is saved.", quota:"OpenRouter rejected the request because this key's quota is exhausted. Check its free-model request allowance. Progress is saved.", model_unavailable:"This saved model is unavailable. Choose an explicit model override to retry.", rate_limit:"OpenRouter rate limit. Saved work will retry after a short delay.", unknown:"The tutor connection timed out or was interrupted before a response ID arrived. Saved work is preserved; the request ID must be reconciled before another request.", invalid_output:"The tutor returned an invalid lesson or feedback. Retry this saved operation.", network:"Tutor connection interrupted. Saved work is preserved.", provider_failed:"Tutor operation failed. Retry the same saved work.", rejected:"OpenRouter rejected the request." };
        const message = (messages[e.code] ?? "Tutor unavailable. Saved work is preserved.") + (e.detail ? ` ${e.detail}` : "");
        await tx`UPDATE korean_jobs SET status=${status},error=${message},lease_until=NULL,retry_at=${new Date(clock().getTime()+e.retrySeconds*1000)},provider_request_id=coalesce(${e.requestId ?? requestId},provider_request_id),provider_id=${status==="queued" ? null : knownId} WHERE id=${j.id}`;
        if(response?.usage) {
          const actual=response.usage.input_tokens+response.usage.output_tokens;
          if(Number.isSafeInteger(actual)&&actual>=0) await tx`UPDATE korean_usage SET actual_tokens=${actual},tokens=${actual} WHERE job_id=${j.id} AND attempt=${j.attempts}`;
        }
        if (["rate_limit","quota","configuration","model_unavailable","rejected"].includes(e.code) && !claimed.provider_id || e.code==="quota" && response?.status==="failed") await tx`UPDATE korean_usage SET tokens=0,actual_tokens=0 WHERE job_id=${j.id} AND attempt=${j.attempts}`;
      });
    }
  }
  async function result(tx: Tx, p: Profile, op: Operation, id?: string): Promise<KoreanResult> {
    if (id) {
      const a=await activity(tx,p,id);
      if (["start","activity"].includes(op.action)) await open(tx,p,a);
      const activityResult=safeActivity(a,await jobs(tx,id),clock());
      return {ok:true,activity:activityResult,...(["start","answer","seal","retry","finish"].includes(op.action) ? {dashboard:await dashboard(tx,p)} : {})};
    }
    if (op.action==="history" || op.action==="export") {
      const rows=await tx<Row[]>`SELECT * FROM korean_activities WHERE owner_id=${p.owner_id} AND status<>'deleted' ORDER BY created_at DESC`;
      const allJobs=rows.length ? await tx<Job[]>`SELECT * FROM korean_jobs WHERE activity_id=ANY(${rows.map(a=>a.id)}::uuid[]) ORDER BY created_at DESC` : [];
      const history=rows.map(a=>safeActivity(a,allJobs.filter(j=>j.activity_id===a.id),clock()));
      if (op.action==="history") return {ok:true,history};
      const introductions=await tx`SELECT material_id,introduced_at,source FROM korean_introductions WHERE owner_id=${p.owner_id}`;
      const revisions=await tx`SELECT r.activity_id,r.question_id,r.revision,r.response,r.assisted,r.feedback,r.created_at FROM korean_answer_revisions r JOIN korean_activities a ON a.id=r.activity_id WHERE r.owner_id=${p.owner_id} AND a.kind<>'weekly' ORDER BY r.created_at`;
      return {ok:true,export:JSON.stringify({version:1,exportedAt:clock().toISOString(),settings:p.settings,history,introductions,revisions})};
    }
    return {ok:true,dashboard:await dashboard(tx,p)};
  }
  async function execute(value: unknown): Promise<KoreanResult> {
    try {
      const op=validateOperation(value); await initialize();
      const cancelIds=op.action==="delete" ? await sql<{provider_id:string}[]>`SELECT provider_id FROM korean_jobs WHERE provider_id IS NOT NULL AND status<>'done'` : [];
      const operation=await sql.begin(async tx=>{
        const p=await owner(tx); const minute=clock().toISOString().slice(0,16);
        const [rate]=await tx`INSERT INTO korean_request_windows(owner_id,minute_key,requests) VALUES(${p.owner_id},${minute},1) ON CONFLICT(owner_id,minute_key) DO UPDATE SET requests=korean_request_windows.requests+1 RETURNING requests`;
        if(rate.requests>90) fail("rate_limit","Too many learning requests. Wait a minute and retry; saved work is preserved.",429);
        const id=await mutate(tx,p,op);
        const advances=id && ["start","activity","answer","seal","retry"].includes(op.action);
        return {id,result:advances ? null : await result(tx,p,op,id)};
      });
      await Promise.allSettled(cancelIds.map(async job=>{await provider.cancel(job.provider_id).catch(()=>{});await provider.remove?.(job.provider_id).catch(()=>{});}));
      if (operation.result) return operation.result;
      await advance(operation.id!);
      return await sql.begin(async tx=>result(tx,await owner(tx),op,operation.id));
    } catch (e) {
      if (e instanceof LearningError) return {ok:false,error:e.message,code:e.code,status:e.status};
      return {ok:false,error:"Learning storage is unavailable. Saved progress is preserved. Check database configuration and retry.",code:"storage_unavailable",status:503};
    }
  }
  return { execute,initialize };
}
