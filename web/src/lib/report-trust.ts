import { z } from 'zod';
export const visionResultSchema=z.object({moose_present:z.boolean(),confidence:z.number().min(0).max(1),moose_count:z.number().int().min(0).max(100),people_visible:z.boolean(),plates_visible:z.boolean()});
export type VisionResult=z.infer<typeof visionResultSchema>;
export function trustScore(input:{aiConfidence:number|null;moosePresent:boolean|null;subject:string;positionSource:string;accuracy:number|null;confirmations:number;hasImage:boolean;verificationStatus:string}) {
 if(input.hasImage&&input.verificationStatus!=='verified')return .1;
 const ai=input.aiConfidence===null?.5:input.moosePresent?input.aiConfidence:1-input.aiConfidence;
 const position=({device:.85,manual:.35,exif:.65,camera:.9} as Record<string,number>)[input.positionSource]??.45;
 const gps=input.accuracy===null?.4:Math.max(0,Math.min(1,1-input.accuracy/250));
 let score=Math.min(1,.5*ai+.3*position+.2*gps+Math.min(.2,.08*input.confirmations));
 if(input.subject==='moose'&&input.moosePresent===false)score=Math.min(.15,score*.2);
 return Math.max(0,score);
}
export function roundPrivatePosition(lat:number,lng:number){const roundedLat=Math.round(lat*111320/500)*500/111320;const scale=111320*Math.max(.05,Math.cos(roundedLat*Math.PI/180));return {lat:roundedLat,lng:Math.round(lng*scale/500)*500/scale};}
export function publicPhotoAllowed(r:{camera_id:string|null;road_camera_id?:string|null;verification_status:string;people_visible:boolean|null;plates_visible:boolean|null}){return r.camera_id===null&&(r.road_camera_id!=null||(r.verification_status==='verified'&&r.people_visible===false&&r.plates_visible===false));}
