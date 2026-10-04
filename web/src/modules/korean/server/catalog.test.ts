import { strict as assert } from "node:assert";
import { test } from "node:test";
import { CATALOG, copula, planActivity } from "./catalog";
import { ProviderError, validateOutput } from "./provider";

test("reviewed Hangul fixtures distinguish final consonants and natural polite forms",()=>{
  assert.equal(copula("물"),"물이에요");assert.equal(copula("차"),"차예요");assert.equal(copula("친구"),"친구예요");assert.equal(copula("꽃"),"꽃이에요");
  assert.equal(CATALOG.find(w=>w.id==="word:person")!.translation,"It is a person.");
  assert.equal(new Set(CATALOG.map(w=>w.hangul)).size,CATALOG.length);
});
test("returning Daily teaches three unseen nouns and explicitly reviews a covered word",()=>{
  const plan=planActivity("daily",CATALOG.slice(3,6).map(w=>w.id),["concept:hangul","concept:copula","concept:topic"],["word:water"]);
  assert.equal(plan.content.words.length,3);assert.equal(plan.content.questions.length,3);
  assert.ok(plan.content.questions[2].materialIds.includes("word:water"));assert.ok(plan.scope.includes("word:water"));
  for(const q of plan.content.questions)assert.ok(q.materialIds.every(id=>plan.scope.includes(id)));
});
test("structured output validation rejects fourth-word teaching and invalid score bounds",()=>{
  const plan=planActivity("daily",CATALOG.slice(0,3).map(w=>w.id),["concept:copula"]);
  const result={words:plan.content.words.map(w=>({id:w.id,example:w.example,explanation:"English usage explanation."})),questions:plan.content.questions.map(q=>({id:q.id,prompt:q.prompt}))};
  result.words[0].explanation="English explanation that adds 사과.";
  const response={id:"fixture",status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(result)}]}]};
  assert.throws(()=>validateOutput(response,{plan,kind:"daily"}),ProviderError);
  const input={questions:plan.content.questions.slice(0,1),guidance:plan.guidance.slice(0,1),answers:{q1:"물"},assisted:{},independent:{},concepts:[]};
  response.output[0].content[0].text=JSON.stringify({feedback:[{questionId:"q1",corrected:"물",explanation:"Valid alternate answer.",suggestion:"Review the vowel.",points:11,flawed:false}],strengths:"Recall",mistakes:"None",reviewPlan:"Practice"});
  assert.throws(()=>validateOutput(response,input),ProviderError);
  response.output[0].content[0].text=JSON.stringify({feedback:[{questionId:"q1",corrected:"물",explanation:"The question was ambiguous.",suggestion:"Review the clear example.",points:0,flawed:true}],strengths:"Recall",mistakes:"None",reviewPlan:"Practice"});
  assert.equal(validateOutput(response,input).feedback![0].points,10);
});
