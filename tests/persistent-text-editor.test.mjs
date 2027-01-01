import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { TEXT_FIELD_FEATURE_IDS, TEXT_FIELDS, TEXT_SINGLE_LINE_INPUT_FIELDS } from '../packages/contracts/dist/text-generation.js';
import { createTextClient } from '../apps/client/dist/types/app/text-generation/client.js';
import { createTextEditorTarget, textEditorSeed, textEditorState, textEditorUnavailable, textEditorLoading, textEditorOperating, textEditorUnsaved, replaceableTextEditor, withEditBeforeReload, textEditorCopy } from '../apps/client/dist/types/app/shared-form/persistent-editor-model.js';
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
test('文字の欄だけの全機能の現在値をロスレスに通知し、未保存の判定はJSONキー順・整形に依存しない',()=>{
  for(const featureId of TEXT_FIELD_FEATURE_IDS) {
    const fields=TEXT_FIELDS[featureId];
    const value=Object.fromEntries(fields.map((field,index)=>[field,index===0?'':` 編集 ${field}\n\n末尾  `]));
    const text=JSON.stringify(value);
    const target=createTextEditorTarget(createTextClient({...scope,featureId}),'artifact-a');
    const state=textEditorState(target,{...document,feature_id:featureId,text:JSON.stringify(Object.fromEntries(Object.entries(value).reverse()),null,2)},text);
    assert.equal(state.kind,'ready'); assert.deepEqual(state.value,value); assert.equal(textEditorUnsaved(state,target),false); assert.equal(Object.isFrozen(state.value),true);
    assert.equal(textEditorUnsaved(textEditorState(target,{...document,feature_id:featureId,text},JSON.stringify({...value,[fields[0]]:'変更'})),target),true);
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

test('離脱時の保存失敗はcatchで印を付け、開くときに一度だけ案内する', async () => {
  const source = await readFile(new URL('../apps/client/app/shared-form/persistent-editor.tsx', import.meta.url), 'utf8');
  const cleanupStart = source.indexOf('signal.addEventListener("abort", () => {');
  const cleanupEnd = source.indexOf('}, { once: true });', cleanupStart);
  assert.equal(cleanupStart > 0 && cleanupEnd > cleanupStart, true);
  const cleanup = source.slice(cleanupStart, cleanupEnd);
  assert.match(cleanup, /\.catch\(\(\) => \{\s*markLeaveSaveFailed\(client\.scope, owner\.target\.artifactId\);\s*\}\)/);
  const effectStart = source.indexOf('useKeyedLayoutSubscription(sessionKey, (signal) => {');
  assert.equal(effectStart > 0, true);
  const loadCall = source.indexOf('void load();', effectStart);
  assert.match(source.slice(effectStart, loadCall), /takeLeaveSaveFailed\(client\.scope, artifactId\)/);
  const notice = '前回、画面を離れる直前の編集を保存できなかった可能性があります。内容を確認してください。';
  const noticeAt = source.indexOf(`role="status">${notice}`);
  assert.equal(noticeAt > 0 && noticeAt < source.indexOf('<TextFieldsBody featureId'), true);
  assert.equal(source.indexOf(notice, noticeAt + notice.length), -1);
});

test('操作中と安定状態を現在値・未保存の判定と同じsnapshotで区別する',()=>{
  const target=createTextEditorTarget(client,'artifact-a');
  assert.equal(textEditorOperating(textEditorState(target,document,document.text),target),false);
  for(const operation of ['autosave','save','restore','share','copy','revoke']) {
    const state=textEditorState(target,document,document.text,operation);
    assert.equal(textEditorOperating(state,target),true);assert.equal(textEditorOperating(state,createTextEditorTarget(client,'artifact-a')),false);assert.deepEqual(state.value,value);assert.equal(textEditorUnsaved(state,target),false);
  }
});
test('次の生成で置き換えてよいのは、対象が同じで、操作中でなく、残した編集もない下書きだけ',()=>{
  const target=createTextEditorTarget(client,'artifact-a');
  const saved=textEditorState(target,document,document.text);
  const edited=textEditorState(target,document,JSON.stringify({...value,subject:'書き足した件名'}));
  assert.equal(replaceableTextEditor(saved,target),saved);
  assert.equal(textEditorUnsaved(edited,target),true);
  assert.equal(replaceableTextEditor(edited,target),edited);
  const held={
    '残した編集':withEditBeforeReload(saved,{target,text:JSON.stringify({...value,subject:'保存できなかった件名'})}),
    '操作中':textEditorState(target,document,document.text,'autosave'),
    '読み込み中':textEditorLoading(target),
    '読み込めない':textEditorUnavailable(saved),
    'まだない':null,
  };
  for(const [name,state] of Object.entries(held)) assert.equal(replaceableTextEditor(state,target),null,name);
  assert.equal(replaceableTextEditor(saved,createTextEditorTarget(client,'artifact-a')),null);
  assert.equal(replaceableTextEditor(saved,null),null);
});

test('1行で入力する欄は件名・タイトル・時間・題名だけで、どれも各機能の欄に含まれる',()=>{
  assert.deepEqual(TEXT_SINGLE_LINE_INPUT_FIELDS,{mail:['subject'],seisaku:['title','duration'],youroku:[],kotoba:[],otayori:['title'],denwa:[],hiyari:[],asobi:[],hattatsu:[]});
  for(const [featureId,fields] of Object.entries(TEXT_SINGLE_LINE_INPUT_FIELDS)) for(const field of fields) assert.equal(TEXT_FIELDS[featureId].includes(field),true);
});

test('未保存の編集は、取得できない状態になっても保ち、開き直すと消え、別の対象には当てない',()=>{
  const target=createTextEditorTarget(client,'artifact-a');
  const saved=textEditorState(target,document,document.text);
  const edited=textEditorState(target,document,JSON.stringify({...value,body:'変更'}));
  const invalid=textEditorState(target,document,document.text,null,true);
  assert.equal(textEditorUnsaved(edited,target),true);
  assert.equal(textEditorUnsaved(invalid,target),true,'保存できない内容の編集も未保存');
  for(const before of [edited,invalid]) {
    const failed=textEditorUnavailable(before);
    assert.equal(failed.kind,'unavailable');
    assert.equal(textEditorUnsaved(failed,target),true);
    assert.equal(textEditorUnsaved(textEditorUnavailable(failed),target),true);
  }
  assert.equal(textEditorUnsaved(textEditorUnavailable(saved),target),false);
  assert.equal(textEditorUnsaved(textEditorLoading(target),target),false);
  assert.equal(textEditorUnsaved(textEditorUnavailable(textEditorLoading(target)),target),false,'開けなかった下書きに未保存の編集はない');
  assert.equal(textEditorUnsaved(edited,createTextEditorTarget(client,'artifact-a')),false);
  assert.equal(textEditorUnsaved(edited,null),false);
  assert.equal(textEditorUnsaved(null,target),false);
});
