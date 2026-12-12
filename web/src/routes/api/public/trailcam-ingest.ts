import { createFileRoute } from '@tanstack/react-router';
export const Route=createFileRoute('/api/public/trailcam-ingest')({server:{handlers:{POST:async({request})=>{
 const length=Number(request.headers.get('content-length')??0);if(length>11*1024*1024)return Response.json({error:'Image too large'},{status:413});
 if(!request.headers.get('content-type')?.includes('multipart/form-data'))return Response.json({error:'Send token and JPEG image as multipart form data'},{status:400});
 const form=await request.formData().catch(()=>null);const token=form?.get('token'),image=form?.get('image');
 if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return Response.json({error:'Unauthorized'},{status:401});
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');const {hashToken,verifyReport}=await import('@/lib/verify-report.server');
 const {data:camera}=await supabaseAdmin.from('cameras').select('id,owner_id,active').eq('ingest_token',await hashToken(token)).eq('active',true).maybeSingle();if(!camera)return Response.json({error:'Unauthorized'},{status:401});
 if(!(image instanceof File)||image.type!=='image/jpeg'||image.size<4||image.size>10*1024*1024)return Response.json({error:'Use a JPEG image smaller than 10 MB'},{status:400});
 const {stripJpegMetadata}=await import('@/lib/trailcam-image');let clean:Uint8Array;try{clean=stripJpegMetadata(new Uint8Array(await image.arrayBuffer()));}catch{return Response.json({error:'Invalid JPEG image'},{status:400});}
 const id=crypto.randomUUID(),path=`${camera.owner_id}/${id}.jpg`;
 const {error:uploadError}=await supabaseAdmin.storage.from('report-images').upload(path,clean,{contentType:'image/jpeg'});if(uploadError)return Response.json({error:'Image could not be stored'},{status:500});
 const {error}=await supabaseAdmin.from('reports').insert({id,camera_id:camera.id,source:'trailcam',subject:'moose',position_source:'camera',lat:0,lng:0,image_path:path,reporter_id:camera.owner_id,status:'active'});
 if(error){await supabaseAdmin.storage.from('report-images').remove([path]);return Response.json({error:'Report could not be saved'},{status:500});}
 const verification=await verifyReport(id);return Response.json({id,verification:verification.status},{status:201});
}}}});
