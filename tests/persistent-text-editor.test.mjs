import assert from 'node:assert/strict';
import test from 'node:test';
import { TEXT_FIELDS } from '../packages/contracts/dist/text-generation.js';
import { createTextClient } from '../apps/client/dist/types/app/text-generation/client.js';
import { createTextEditorTarget, textEditorSeed, textEditorState, textEditorCopy } from '../apps/client/dist/types/app/shared-form/persistent-editor-model.js';
const scope={featureId:'mail',organizationId:'garden-a',userId:'user-a'};
const client=createTextClient(scope);
const value={subject:'',body:' 手動の本文\n\n末尾  '};
const document={id:'draft-a',artifact_id:'artifact-a',organization_id:'garden-a',user_id:'user-a',feature_id:'mail',revision:1,text:JSON.stringify(value)};

test('引継ぎは同じactivationだけに適用し、A→B→Aでも旧seedを受理しない',()=>{
  const a=createTextEditorTarget(client,'artifact-a');
  const seed={target:a,value};
  assert.equal(textEditorSeed(a,seed),JSON.stringify(value));
  for(const changed of [createTextEditorTarget(client,'artifact-b'),createTextEditorTarget(client,'artifact-a'),createTextEditorTarget(createTextClient({...scope,userId:'other'}),'artifact-a'),createTextEditorTarget(createTextClient({...scope,organizationId:'other'}),'artifact-a'),createTextEditorTarget(createTextClient({...scope,featureId:'youroku'}),'artifact-a')]) assert.equal(textEditorSeed(changed,seed),undefined);
});
test('2/9/3欄の現在値をロスレスに通知し、dirtyはJSONキー順・整形に依存しない',()=>{
  for(const featureId of ['mail','seisaku','youroku']) {
    const fields=TEXT_FIELDS[featureId];
    const value=Object.fromEntries(fields.map((field,index)=>[field,index===0?'':` 編集 ${field}\n\n末尾  `]));
    const text=JSON.stringify(value);
    const target=createTextEditorTarget(createTextClient({...scope,featureId}),'artifact-a');
    const state=textEditorState(target,{...document,feature_id:featureId,text:JSON.stringify(Object.fromEntries(Object.entries(value).reverse()),null,2)},text);
    assert.equal(state.kind,'ready'); assert.deepEqual(state.value,value); assert.equal(state.dirty,false); assert.equal(Object.isFrozen(state.value),true);
    assert.equal(textEditorState(target,{...document,feature_id:featureId,text},JSON.stringify({...value,[fields[0]]:'変更'})).dirty,true);
  }
});
test('旧園/本人/機能/成果物のdocumentから現在値を通知しない',()=>{
  const target=createTextEditorTarget(client,'artifact-a');
  for(const mismatch of [{organization_id:'other'},{user_id:'other'},{feature_id:'youroku'},{artifact_id:'other'}]) assert.throws(()=>textEditorState(target,{...document,...mismatch},document.text),{code:'invalid'});
});
test('件名/本文の個別コピーは空欄と空白を保持し、全体は画面順にする',()=>{
  const text=JSON.stringify({body:value.body,subject:value.subject});
  assert.equal(textEditorCopy('mail',text,'subject'),'');
  assert.equal(textEditorCopy('mail',text,'body'),value.body);
  assert.equal(textEditorCopy('mail',text),'\n\n'+value.body);
  assert.throws(()=>textEditorCopy('mail',text,'draft'),{code:'invalid'});
});

test('操作中と安定状態を現在値/dirtyと同じsnapshotで区別する',()=>{
  const target=createTextEditorTarget(client,'artifact-a');
  assert.equal(textEditorState(target,document,document.text).operation,null);
  for(const operation of ['autosave','save','restore','share','copy','revoke']) {
    const state=textEditorState(target,document,document.text,operation);
    assert.equal(state.operation,operation);assert.deepEqual(state.value,value);assert.equal(state.dirty,false);
  }
});
