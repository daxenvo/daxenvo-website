import {expect, test} from "@playwright/test";
import {NextRequest} from "next/server.js";
import {randomUUID} from "node:crypto";

// Invoke the built route with the real SDK and admission DB. Intercept every
// calendar request in this worker; only the loopback Auth/REST fixture is reachable.
test("429 après création externe : reprise par observation du même rendez-vous", async ({request}) => {
  test.skip(process.env.SUPABASE_URL !== "http://127.0.0.1:3129" ||
    new URL(process.env.DAXENVO_RATE_DATABASE_URL || "http://invalid").hostname !== "127.0.0.1",
    "Requires the disposable loopback admission database and simulated Auth/REST server");
  const origin="http://127.0.0.1:3128", headers={origin};
  const a="20000000-0000-4000-8000-000000000001", b="20000000-0000-4000-8000-000000000002";
  const login=await request.post("/auth/connexion",{headers,form:{email:"alice@example.invalid",password:"test-only"},maxRedirects:0});
  expect(login.status()).toBe(303);
  const prospect=await request.post("/api/prospects",{headers,data:{name:"Visite",sector:"Test",city:"Nantes"}});
  const quote=await request.post("/api/quote-requests",{headers,data:{prospect_id:(await prospect.json()).data.id,title:"Visite",description:"Projet fictif"}});
  expect(quote.status()).toBe(201);
  const target=(await quote.json()).data.id;
  const cookies=(await request.storageState()).cookies.filter(c=>c.name!=="daxenvo-company").map(c=>c.name+"="+c.value);
  const id=randomUUID(), host=randomUUID(), eventType=randomUUID();
  const base="https://api.calendly.com", type=base+"/event_types/"+eventType, meeting=base+"/scheduled_events/one";
  const start="2030-05-15T12:00:00Z", email="visitor@example.invalid";
  const guest={uri:meeting+"/invitees/one",event:meeting,email,status:"active",updated_at:start,
    tracking:{utm_content:id},new_invitee:null,reschedule_url:null};
  const event={uri:meeting,event_type:type,event_memberships:[{user:base+"/users/"+host}],start_time:start,
    end_time:"2030-05-15T12:30:00Z",updated_at:start,status:"active"};
  const row={id,company_id:a,request_id:target,state:"proposed",starts_at:start,duration_minutes:30,zone:"UTC",title:"Visite",
    reference:null as string|null,revision:1,invitee_hash:null as string|null,retry_at:null,last_error:null,cancel_requested:false,rejected:false};
  const input={action:"reserve",id,email,name:"Visitor"};
  const original=globalThis.fetch, config=process.env.BOOKING_CALENDARS_JSON;
  let creations=0, providerReads=0, observations=0;
  try {
    process.env.BOOKING_CALENDARS_JSON=JSON.stringify({[a]:{host,eventType,token:"fixture",writer:"ab".repeat(32)}});
    globalThis.fetch=async (resource,init)=>{
      const url=new URL(resource instanceof Request?resource.url:resource.toString());
      if(url.origin==="http://127.0.0.1:3129") {
        if(url.pathname!=="/rest/v1/rpc/booking_command") return original(resource,init);
        const msg=JSON.parse(JSON.parse(String(init?.body)).message);
        expect([msg.company,msg.request,msg.fields.id]).toEqual([a,target,id]);
        const dispatch=msg.command==="reserve" && row.state==="proposed";
        if(dispatch) Object.assign(row,{state:"pending",revision:2,invitee_hash:msg.fields.invitee_hash});
        if(msg.command==="observe") {
          if(++observations===1) return Response.json({code:"RATE_LIMITED"},{status:429,headers:{"Retry-After":"17"}});
          Object.assign(row,{state:msg.fields.status,reference:msg.fields.reference,revision:3});
        }
        return Response.json({booking:row,dispatch});
      }
      expect(url.origin).toBe(base);
      if(init?.method==="POST") {
        expect(url.pathname).toBe("/invitees"); creations++;
        expect(JSON.parse(String(init.body)).tracking.utm_content).toBe(id);
        return Response.json({resource:guest});
      }
      providerReads++;
      if(url.href===type) return Response.json({resource:{uri:type,active:true,kind:"solo",duration:30,
        profile:{owner:base+"/users/"+host},is_paid:false,custom_questions:[],locations:[]}});
      if(url.href===guest.uri || url.href===meeting) return Response.json({resource:url.href===meeting?event:guest});
      if(url.pathname==="/scheduled_events") return Response.json({collection:[event]});
      expect(url.pathname).toBe("/scheduled_events/one/invitees"); return Response.json({collection:[guest]});
    };
    const compiled="../.next/server/app/api/quote-requests/[id]/bookings/route.js";
    const {routeModule}=(await import(compiled)).default;
    const post=(body:object,company=a)=>routeModule.userland.POST(new NextRequest(origin+"/api/quote-requests/"+target+"/bookings",{
      method:"POST",headers:{origin,host:"127.0.0.1:3128","content-type":"application/json","x-daxenvo-company":company,
        cookie:[...cookies,"daxenvo-company="+company].join("; ")},body:JSON.stringify(body)}),{params:Promise.resolve({id:target})});
    const denied=await post(input);
    expect(denied.status).toBe(429);
    expect(denied.headers.get("Retry-After")).toBe("17");
    expect(denied.headers.get("X-Daxenvo-Booking-Recovery")).toBe("sync");
    expect(row.state).toBe("pending");
    const readsBefore=providerReads;
    expect((await post({action:"sync",id},b)).status).toBe(404);
    expect((await post(input)).status).toBe(202);
    expect(providerReads).toBe(readsBefore);
    for(let i=0;i<2;i++) {
      const synced=await post({action:"sync",id});
      expect(synced.status).toBe(200);
      expect((await synced.json()).data).toMatchObject({id,status:"confirmed",reference:guest.uri});
    }
    expect(creations).toBe(1);
  } finally {
    globalThis.fetch=original;
    if(config===undefined) delete process.env.BOOKING_CALENDARS_JSON;
    else process.env.BOOKING_CALENDARS_JSON=config;
  }
});
