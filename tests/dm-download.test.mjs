import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {dmPageModules,downloadDmArticle,waitForDmResearch,pageResearch,checkDmWorkbookDate} from '../src/dm.mjs';
const article={attachments:[{sentimentFileName:'一级市场招标20261113.xlsx',sentimentFileUrl:'https://dmdata-shanghai.oss-cn-shanghai.aliyuncs.com/apple/file/12345678-abcd.xlsx'}]};

test('DM简报和底表按实际年月日校验，日期补零不影响下载',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dm-date-'));
 const annexList=[{...article.attachments[0],sentimentFileName:'一级市场招标20261201.xlsx'}];
 // The live importer serializes this function into the DM page; ensure it is standalone.
 const research=Function(`return (${pageResearch.toString()})`)();
 try{
  const selected=await research('2026-12-01',()=>()=>({query:async()=>({list:[
   {title:'2026年12月11日信用债一级市场认购数据简报'},
   {title:'2025年12月01日信用债一级市场认购数据简报'},
   {title:'2026年12月01信用债一级市场认购数据简报',sentimentId:'match',annexList},
  ]})}));
  assert.equal(selected.id,'match');
  const saved=await downloadDmArticle(selected,'2026-12-01',dir,{fetchImpl:async()=>new Response(new Uint8Array([80,75,3,4]))});
  assert.equal(saved.name,'一级市场招标20261201.xlsx');
  checkDmWorkbookDate('12月1日一级市场招标','2026-12-01');
  checkDmWorkbookDate('12月01日一级市场招标','2026-12-01');
  checkDmWorkbookDate('2026年01月09日一级市场招标','2026-01-09');
  await assert.rejects(downloadDmArticle(selected,'2026-12-11',dir,{fetchImpl:async()=>assert.fail('不下载其他日期的附件')}),/附件缺失/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('DM简报允许两种月日格式，但底表上的错误日期或年份仍报错',async()=>{
 for(const prefix of ['2026年1月9','2026年01月09日']){
  const title=prefix+'信用债一级市场认购数据简报';
  const lookup=()=>()=>({query:async()=>({list:[{title}]})});
  assert.equal((await pageResearch('2026-01-09',lookup)).title,title);
  await assert.rejects(pageResearch('2026-01-19',lookup),/目标日期DM简报未找到/);
 }
 for(const title of ['11月1日一级市场招标','12月11日一级市场招标','2025年12月01日一级市场招标','一级市场招标']){
  assert.throws(()=>checkDmWorkbookDate(title,'2026-12-01'),/DM底表日期不一致/);
 }
});

test('DM模块编号变化后按精确路径识别，不执行其他服务或相似路径',()=>{
 const expected=()=>'/api/search/gathering';
 const modules={
  17:()=>['/onshore-bond-basic','/api/search/gathering'],
  31:()=>['/onshore-search-service','/api/search/gathering/partySearch'],
  142387:()=>['/onshore-search-service','/api/search/gathering']
 };
 const loaded=[];
 const runtime=Object.assign(id=>{loaded.push(id);return {renamed:expected};},{m:modules});
 const page={querySelectorAll:()=>[{contentWindow:{location:{origin:'https://web.innodealing.com',pathname:'/quote-web/'},webpackChunkdmWeb:{push:chunk=>chunk[2](runtime)}}}]};
 const find=()=>dmPageModules(page)('个券搜索','/onshore-search-service','/api/search/gathering',(exports,route)=>Object.values(exports).find(value=>route(String(value))));
 assert.equal(find(),expected);assert.deepEqual(loaded,['142387']);
 modules[99]=modules[142387];
 assert.throws(find,/无法唯一识别个券搜索/);assert.equal(loaded.length,1);
 delete modules[99];delete modules[142387];
 assert.throws(find,/DM模块尚未加载：个券搜索/);assert.equal(loaded.length,1);
});

test('DM页面已打开但研究资讯模块延迟加载时继续等待；匹配歧义立即停止',async()=>{
 let elapsed=0,calls=0;
 const retry=[];
 const options={coldStart:true,now:()=>elapsed,sleep:async delay=>{elapsed+=delay;},onRetry:async message=>retry.push(message)};
 const result=await waitForDmResearch('2026-11-24',{...options,query:async()=>{
  calls++;
  if(elapsed<8000)throw Error('Error: DM模块尚未加载：研究资讯查询');
  return article;
 }});
 assert.equal(result,article);assert.equal(calls,3);
 assert.ok(retry.every(message=>message.includes('DM模块尚未加载：研究资讯查询')));
 await assert.rejects(waitForDmResearch('2026-11-24',{...options,query:async()=>{throw Error('DM模块版本已变化：无法唯一识别研究资讯查询');},sleep:async()=>assert.fail('不能在歧义时继续查询')}),/无法唯一识别/);
});
test('网络短暂断开后重试，成功文件内容不变',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dm-download-'));let calls=0;const logs=[];try{const result=await downloadDmArticle(article,'2026-11-13',dir,{sleep:async()=>{},onRetry:async m=>logs.push(m),fetchImpl:async()=>{if(++calls<3)throw new TypeError('fetch failed',{cause:Object.assign(Error('socket reset'),{code:'ECONNRESET'})});return new Response(new Uint8Array([80,75,3,4]));}});assert.equal(calls,3);assert.equal(logs.length,2);assert.equal(result.bytes,4);assert.deepEqual([...await fs.readFile(result.file)],[80,75,3,4]);}finally{await fs.rm(dir,{recursive:true,force:true});}});
test('下载重试耗尽显示底层原因；权限错误不重复请求',async()=>{let calls=0;await assert.rejects(downloadDmArticle(article,'2026-11-13',os.tmpdir(),{sleep:async()=>{},fetchImpl:async()=>{calls++;throw new TypeError('fetch failed',{cause:Object.assign(Error('connection refused'),{code:'ECONNREFUSED'})});}}),/第3次.*ECONNREFUSED/);assert.equal(calls,3);calls=0;await assert.rejects(downloadDmArticle(article,'2026-11-13',os.tmpdir(),{sleep:async()=>{},fetchImpl:async()=>{calls++;return new Response('',{status:403});}}),/HTTP 403/);assert.equal(calls,1);});
test('无效附件不可落盘，校验失败不重试',async()=>{let calls=0;await assert.rejects(downloadDmArticle(article,'2026-11-13',os.tmpdir(),{fetchImpl:async()=>{calls++;return new Response('error page');}}),/有效XLSX/);assert.equal(calls,1);});

test('DM冷启动超过旧版60秒仍可等到数据页就绪',async()=>{
 let elapsed=0;const logs=[];const date='2026-11-18';
 const result=await waitForDmResearch(date,{coldStart:true,now:()=>elapsed,sleep:async delay=>{elapsed+=delay;},onRetry:async message=>logs.push(message),query:async requested=>{
  assert.equal(requested,date);
  if(elapsed<40000)throw Error('connect ECONNREFUSED 127.0.0.1:18088');
  if(elapsed<48000)throw Error('DM主会话尚未就绪');
  if(elapsed<72000)throw Error('Error: DM数据会话尚未就绪');
  return article;
 }});
 assert.equal(result,article);assert.equal(elapsed,72000);
 for(const state of ['DM本地服务尚未启动','DM主会话尚未就绪','DM数据会话尚未就绪'])assert.ok(logs.some(message=>message.includes(state)));
});

test('已有DM会话仍未就绪时按上限退出，保留最后的失败阶段',async()=>{
 let elapsed=0;
 await assert.rejects(waitForDmResearch('2026-11-18',{now:()=>elapsed,sleep:async delay=>{elapsed+=delay;},query:async(_date,options)=>{
  assert.ok(options.timeout<=90000-elapsed);throw Error('DM数据会话尚未就绪');
 }}),/90秒.*DM数据会话尚未就绪/);
 assert.equal(elapsed,90000);
});

test('已读到资讯但简报缺失，以及停止任务时，不再等待DM',async()=>{
 let calls=0;const stop=Error('用户请求停止'),missing=Error('目标日期DM简报未找到');
 const query=async()=>{calls++;throw missing;};
 await assert.rejects(waitForDmResearch('2026-11-18',{query,beforeAttempt:async()=>{throw stop;}}),error=>error===stop);
 assert.equal(calls,0);
 await assert.rejects(waitForDmResearch('2026-11-18',{query,sleep:async()=>assert.fail('不应继续等待')}),error=>error===missing);
 assert.equal(calls,1);
});
