import {confirmationEligibility} from '@/lib/confirmation-rules';
import {describe,it,expect} from 'vitest';
import {trustScore,roundPrivatePosition,publicPhotoAllowed,visionResultSchema} from '@/lib/report-trust';
import {stripJpegMetadata} from '@/lib/trailcam-image';
import {buildMooseEvents,observationRange} from '@/lib/moose-events';
import type {Sighting} from '@/lib/reports';
const base={aiConfidence:null,moosePresent:null,subject:'moose',positionSource:'device',accuracy:10,confirmations:0,hasImage:false,verificationStatus:'not_required'};
describe('Report trust and privacy',()=>{
 it('gives device positions more trust than manual positions',()=>expect(trustScore(base)).toBeGreaterThan(trustScore({...base,positionSource:'manual'})));
 it('rewards accurate GPS',()=>expect(trustScore(base)).toBeGreaterThan(trustScore({...base,accuracy:250})));
 it('rewards independent confirmation, capped at 0.2',()=>{expect(trustScore({...base,confirmations:1})-trustScore(base)).toBeCloseTo(.08);expect(trustScore({...base,confirmations:10})-trustScore(base)).toBeCloseTo(.2);});
 it('uses AI moose confidence after verification',()=>expect(trustScore({...base,aiConfidence:.95,moosePresent:true,hasImage:true,verificationStatus:'verified'})).toBeGreaterThan(trustScore({...base,aiConfidence:.3,moosePresent:true,hasImage:true,verificationStatus:'verified'})));
 it('keeps pending or failed image reports below the driver threshold',()=>{expect(trustScore({...base,hasImage:true,verificationStatus:'pending'})).toBeLessThan(.2);expect(trustScore({...base,hasImage:true,verificationStatus:'failed'})).toBeLessThan(.2);});
 it('rejects claimed-moose photos with no moose even if independently confirmed',()=>expect(trustScore({...base,aiConfidence:.99,moosePresent:false,hasImage:true,verificationStatus:'verified',confirmations:5})).toBeLessThan(.2));
 it('does not punish a photo explicitly showing the location for no moose',()=>expect(trustScore({...base,subject:'place',aiConfidence:.99,moosePresent:false,hasImage:true,verificationStatus:'verified'})).toBeGreaterThanOrEqual(.2));
 it('filters reports below 0.2 from all event calculations',()=>{const r:Sighting={id:'a',lat:59,lng:18,created_at:new Date().toISOString(),observed_at:new Date().toISOString(),status:'active',source:'quick',subject:'place',moose_count:1,bearing_deg:null,distance_band:null,moose_heading_deg:null,trust_score:.199,image_path:null};expect(buildMooseEvents([r],Date.now())).toHaveLength(0);expect(buildMooseEvents([{...r,trust_score:.2}],Date.now())).toHaveLength(1);expect(observationRange({...r,source:'trailcam',observer_range_m:100})).toEqual([0,500]);});
 it('rounds camera locations to a stable 500-metre grid',()=>{const p=roundPrivatePosition(59.37123,18.03123);expect(p.lat).not.toBe(59.37123);expect(p.lng).not.toBe(18.03123);expect(p.lat*111320/500).toBeCloseTo(Math.round(p.lat*111320/500),8);expect(p.lng*111320*Math.cos(p.lat*Math.PI/180)/500).toBeCloseTo(Math.round(p.lng*111320*Math.cos(p.lat*Math.PI/180)/500),8);expect(roundPrivatePosition(p.lat,p.lng).lat).toBeCloseTo(p.lat,8);expect(roundPrivatePosition(p.lat,p.lng).lng).toBeCloseTo(p.lng,8);});
 it('never exposes unverified images, people, plates or camera photos',()=>{const r={camera_id:null,verification_status:'verified',people_visible:false,plates_visible:false};expect(publicPhotoAllowed(r)).toBe(true);expect(publicPhotoAllowed({...r,people_visible:true})).toBe(false);expect(publicPhotoAllowed({...r,plates_visible:true})).toBe(false);expect(publicPhotoAllowed({...r,verification_status:'pending'})).toBe(false);expect(publicPhotoAllowed({...r,camera_id:'camera'})).toBe(false);});
 it('allows attributed road-camera thumbnails but never ordinary private camera photos',()=>{const r={camera_id:null,road_camera_id:'road-camera',verification_status:'verified',people_visible:true,plates_visible:true};expect(publicPhotoAllowed(r)).toBe(true);expect(publicPhotoAllowed({...r,camera_id:'private-camera'})).toBe(false);});
 it('validates all AI facts and rejects out-of-range confidence',()=>{expect(visionResultSchema.safeParse({moose_present:true,confidence:1.1,moose_count:1,people_visible:false,plates_visible:false}).success).toBe(false);});
 it('strips EXIF and comments from camera JPEGs',()=>{const bytes=new Uint8Array([255,216,255,225,0,8,69,120,105,102,0,0,255,254,0,4,65,66,255,219,0,4,0,0,255,218,0,2,0,255,217]);const stripped=stripJpegMetadata(bytes);expect([...stripped]).toEqual([255,216,255,219,0,4,0,0,255,218,0,2,0,255,217]);expect(()=>stripJpegMetadata(new Uint8Array([1,2,3]))).toThrow();});
});
describe('Camera observation preparation',()=>{
 it('uses configured camera range rather than a default distance band',()=>{const r={source:'trailcam',observer_range_m:100,bearing_deg:90} as Sighting;expect(observationRange(r)).toEqual([0,100]);});
});

describe('Independent confirmation rules',()=>{
 const now=Date.parse('2026-12-12T12:00:00Z'),r={status:'active',trust_score:.5,observed_at:new Date(now).toISOString(),reporter_id:'owner'};
 it('allows an independent reporter within 20 minutes',()=>expect(confirmationEligibility(r,'other',now+1200000)).toBeNull());
 it('rejects self confirmation',()=>expect(confirmationEligibility(r,'owner',now)).toBe('You cannot confirm your own report.'));
 it('rejects stale and below-threshold observations',()=>{expect(confirmationEligibility(r,'other',now+1200001)).not.toBeNull();expect(confirmationEligibility({...r,trust_score:.19},'other',now)).not.toBeNull();});
});
