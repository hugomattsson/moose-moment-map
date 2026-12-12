import { useEffect, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useMutation,useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { confirmEvent } from '@/lib/confirmation.functions';
import type { MooseEvent } from '@/lib/moose-events';
import { EmailAccess } from './EmailAccess';
export function ConfirmEvent({event}:{event:MooseEvent}){
 const [open,setOpen]=useState(false),[safe,setSafe]=useState(false),[signedIn,setSignedIn]=useState(false);const fn=useServerFn(confirmEvent);const client=useQueryClient();
 useEffect(()=>{void supabase.auth.getSession().then(({data})=>setSignedIn(!!data.session));const {data}=supabase.auth.onAuthStateChange((_event,session)=>setSignedIn(!!session));return()=>data.subscription.unsubscribe();},[]);
 const mutation=useMutation({mutationFn:fn,onSuccess:()=>void client.invalidateQueries({queryKey:['reports','active']})});
 const newest=[...event.reports].filter(r=>!r.confirms_report_id).sort((a,b)=>Date.parse(b.observed_at)-Date.parse(a.observed_at))[0];
 if(event.demo)return <p className="capture-note">Demo events cannot be confirmed.</p>;
 return <div className="event-confirm"><button className="primary-button" disabled={event.age>20||mutation.isSuccess} onClick={()=>setOpen(true)}>{mutation.isSuccess?'Thanks — confirmation saved':'Confirm – I see it too'}</button>{event.age>20&&<p>Make a new report for this older event.</p>}{open&&!mutation.isSuccess&&<><p>Only confirm if you actually see the moose. Stop safely or ask a passenger first.</p><label className="safe-confirm"><input type="checkbox" checked={safe} onChange={e=>setSafe(e.target.checked)}/>I am safely stopped or a passenger is reporting</label>{safe&&!signedIn&&<EmailAccess onSignedIn={()=>setSignedIn(true)}/>}<button className="secondary-button" disabled={!safe||!signedIn||mutation.isPending||!newest} onClick={()=>{if(newest)mutation.mutate({data:{report_id:newest.id,lat:event.position[1],lng:event.position[0],safe_to_report:true}});}}>{mutation.isPending?'Saving…':'Send confirmation'}</button>{mutation.error&&<p role="alert">{mutation.error instanceof Error?mutation.error.message:'Confirmation failed.'}</p>}</>}</div>;
}
