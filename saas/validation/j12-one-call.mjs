// The operator verifies both SQL policies immediately before approving the job.
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';
import { ledgerConnection } from '../src/lib/ai/connection.ts';
import { analyze } from '../src/lib/ai/analysis.server.ts';
import { openAIModel } from '../src/lib/ai/openai.server.ts';

const origin = 'http://127.0.0.1:3137';
const project = 'https://mniconjzkvvvwqoxtzwu.supabase.co';
const host = 'aws-1-eu-west-3.pooler.supabase.com';
const company = 'ff15a951-012b-44cf-b45c-10dd42a3aebe';
const target = '6e6b0fed-afe1-43cf-a3f9-24626d8c6dd9';
const actor = 'bff16c7b-1d8a-4e9d-8dd5-f25ae7977f9e';
// Fixed for the entire campaign, including interruptions and later runs.
const operation = 'dc8f18dc-53d3-4407-8545-1184b33aa8b3';
const path = '/api/quote-requests/' + target;
let stage = 'configuration';
function check(condition) { if (!condition) throw Error(); }

async function run() {
  const env = process.env;
  check(env.GITHUB_ACTIONS === 'true' && env.GITHUB_RUN_ATTEMPT === '1' &&
    env.GITHUB_REF === 'refs/heads/feature/j12-ai-integration' && env.RUNNER_DEBUG !== '1');
  check(env.OPENAI_API_KEY && env.J12_A_PASSWORD && env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'));
  const conn = ledgerConnection(env.J12_RUNTIME_DSN, project, host);
  check(conn?.host === host && conn.username === 'daxenvo_ai_runtime_j122.mniconjzkvvvwqoxtzwu');
  stage = 'prétest PostgreSQL';
  const db = postgres({...conn, max:1, prepare:false, connect_timeout:5, onnotice:()=>{}});
  try {
    await db.begin(async tx => {
      await tx.unsafe('set transaction read only');
      const [role] = await tx`select current_user as login, ssl from pg_stat_ssl where pid=pg_backend_pid()`;
      check(role?.login === 'daxenvo_ai_runtime_j122' && role.ssl);
      await tx.unsafe('set local role daxenvo_ai_gateway');
    });
  } finally { await db.end({timeout:2}); }

  stage = 'démarrage';
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3137'], {
    stdio:'ignore', env:{
      PATH:env.PATH, NODE_ENV:'production', NEXT_TELEMETRY_DISABLED:'1',
      NODE_EXTRA_CA_CERTS:env.NODE_EXTRA_CA_CERTS, SUPABASE_URL:project,
      SUPABASE_PUBLISHABLE_KEY:env.SUPABASE_PUBLISHABLE_KEY,
      DAXENVO_AI_SESSION_POOLER_HOST:host, DAXENVO_AI_DATABASE_URL:env.J12_RUNTIME_DSN,
      DAXENVO_AI_MODE:'openai', DAXENVO_OPENAI_ENABLED:'true',
      DAXENVO_OPENAI_MODEL:openAIModel, OPENAI_API_KEY:env.OPENAI_API_KEY,
    },
  });
  const cookies = new Map();
  async function local(url, method='GET', body) {
    const headers = {origin,'x-daxenvo-company':company,
      cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')};
    if (typeof body === 'string') headers['content-type']='application/json';
    const res = await fetch(origin+url,{method,headers,body,redirect:'manual',signal:AbortSignal.timeout(30000)});
    for (const cookie of res.headers.getSetCookie()) {
      const pair = cookie.split(';')[0], i = pair.indexOf('=');
      if(i>0) cookies.set(pair.slice(0,i),pair.slice(i+1));
    }
    return res;
  }
  let signedIn = false;
  try {
    let ready = false;
    for(let i=0;i<60 && !ready;i++){
      check(server.exitCode === null);
      try { ready=(await local('/connexion')).ok; } catch { /* Cold start */ }
      if(!ready) await delay(250);
    }
    check(ready);
    stage='authentification A';
    const login=await local('/auth/connexion','POST',new URLSearchParams({email:'j12-20261127-a@example.com',password:env.J12_A_PASSWORD}));
    signedIn=cookies.size>0;
    check(login.status===303 && login.headers.get('location')==='/espace' && signedIn);
    const active=await local('/auth/entreprise','POST',new URLSearchParams({company_id:company}));
    check(active.status===303 && active.headers.get('location')==='/espace');
    stage='demande et borne avant envoi';
    const source=await local(path);
    check(source.ok);
    const {data}=await source.json();
    check(data.id===target && data.company_id===company);
    const {description,project_type,city,budget,requested_timeline}=data;
    const preview=await analyze({company,actor,request:target,operation},
      {description,project_type,city,budget,requested_timeline},
      {reserve:async(_s,_hash,bound)=>{check(bound===2244);return 'BUDGET_LIMIT';}},
      ()=>{throw Error();},15000,'openai');
    check(preview.error==='BUDGET_LIMIT');
    const history=await local(path+'/ai-analysis');
    check(history.ok);
    const before=await history.json();
    check(before.mode==='openai' && before.data.length===0);
    stage='qualification unique — consulter le registre avant toute décision';
    const result=await local(path+'/ai-analysis','POST',JSON.stringify({operation}));
    check(result.ok);
    const reply=await result.json();
    check(reply.operation===operation && reply.state==='completed' && reply.result?.analysePar==='ia');
    stage='historique';
    const after=await local(path+'/ai-analysis');
    check(after.ok);
    const [row]=(await after.json()).data;
    check(row?.operation===operation && row.model===openAIModel && row.created_by===actor && row.revision===1);
  } finally {
    try {
      if(signedIn){
        const logout=await local('/auth/deconnexion','POST',new URLSearchParams());
        check(logout.status===303 && logout.headers.get('location')==='/connexion');
      }
    } finally { cookies.clear(); server.kill('SIGTERM'); }
  }
}
run().then(()=>console.log('Qualification et historique confirmés. Vérifier le registre et révoquer les accès.'))
  .catch(()=>{console.error('Arrêt à l’étape : '+stage+'. Vérifier registre, sessions et révocations.');process.exitCode=1;});
