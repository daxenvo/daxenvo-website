import 'server-only';
import {createHmac, randomUUID} from 'node:crypto';
import {admit,AdmissionError} from '../../../src/lib/rate/admission';
import {NextResponse} from 'next/server';
import {responseSession} from '../../../src/lib/supabase/response';
import {verifiedUser, memberships, selectCompany, activeCompanyCookie, errorCode} from '../../../src/lib/supabase/session';

export async function GET(request) {
  const session = responseSession(request);
  const reply = (body,status) => session.finish(NextResponse.json(body,{status}));
  try {
    const key = process.env.LOCAL_PROOF_KEY;
    if (!/^[a-f0-9]{64}$/.test(key ?? '') || process.env.SUPABASE_URL !== 'http://127.0.0.1:3219')
      return reply({},503);
    const client = session.client();
    const user = await verifiedUser(client);
    const active = selectCompany(await memberships(client,user.id),request.cookies.get(activeCompanyCookie)?.value);
    const tenant = active.company_id;
    if (request.nextUrl.search) return reply({},400);
    const kid = Number(process.env.LOCAL_PROOF_KID);
    if (!Number.isInteger(kid) || kid<1 || kid>2147483647) return reply({},503);
    await admit('read',user.id,tenant);
    const expires = Math.floor(Date.now()/1000)+15;
    const nonce = randomUUID();
    const mac = createHmac('sha256',Buffer.from(key,'hex'))
      .update(['activity-v2',user.id,tenant,kid,expires,nonce].join('|')).digest('hex');
    const {data,error,status} = await client.rpc('signed_activity',{tenant,kid,expires,nonce,mac});
    if (error) return reply({},status === 403 ? 403 : 503);
    return reply(data,200);
  } catch (e) {
    if (e instanceof AdmissionError) {
      const result = reply({},e.status);
      if (e.retry) result.headers.set('Retry-After',String(e.retry));
      return result;
    }
    const code = errorCode(e);
    return reply({},code === 'UNAUTHENTICATED' ? 401 : code === 'FORBIDDEN' ? 403 : 503);
  }
}
