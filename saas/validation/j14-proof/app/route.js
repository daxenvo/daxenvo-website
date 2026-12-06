import 'server-only';
import {signedActivity} from '../../../src/lib/dashboard/activity';
import {admit,AdmissionError} from '../../../src/lib/rate/admission';
import {NextResponse} from 'next/server';
import {responseSession} from '../../../src/lib/supabase/response';
import {verifiedUser, memberships, selectCompany, activeCompanyCookie, errorCode} from '../../../src/lib/supabase/session';

export async function GET(request) {
  const session = responseSession(request);
  const reply = (body,status) => session.finish(NextResponse.json(body,{status}));
  try {
    const client = session.client();
    const user = await verifiedUser(client);
    const active = selectCompany(await memberships(client,user.id),request.cookies.get(activeCompanyCookie)?.value);
    const tenant = active.company_id;
    if (request.nextUrl.search) return reply({},400);
    await admit('read',user.id,tenant);
    const {data,error,status} = await signedActivity(client,user.id,tenant);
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
