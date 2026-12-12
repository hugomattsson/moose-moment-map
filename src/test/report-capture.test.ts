import { describe, expect, it } from 'vitest';
import { normalizeHeading, resolveCapture } from '@/lib/report-capture';
import { reportSchema } from '@/lib/report-schema';
const now=Date.parse('2026-12-12T12:00:00Z');
describe('Photo capture rules',()=>{
 it('keeps device position and heading when EXIF also exists',()=>{const r=resolveCapture({lat:59,lng:18,accuracy:5},90,{latitude:60,longitude:19,GPSImgDirection:180},now);expect(r.observer?.lat).toBe(59);expect(r.bearing).toBe(90);expect(r.source).toBe('device');});
 it('uses EXIF GPS and direction when device data is missing',()=>{const r=resolveCapture(null,null,{latitude:60,longitude:19,GPSImgDirection:180},now);expect(r.observer).toEqual({lat:60,lng:19,accuracy:null});expect(r.source).toBe('exif');expect(r.bearing).toBe(180);});
 it('preserves north as a valid zero-degree heading',()=>{expect(resolveCapture(null,0,{},now).source).toBe('device');});
 it('does not use an EXIF direction without EXIF GPS',()=>{expect(resolveCapture(null,null,{GPSImgDirection:180},now).bearing).toBeNull();});
 it('warns only when photo is older than two hours',()=>{expect(resolveCapture(null,null,{DateTimeOriginal:new Date(now-7200001)},now).oldPhoto).toBe(true);expect(resolveCapture(null,null,{DateTimeOriginal:new Date(now-7200000)},now).oldPhoto).toBe(false);});
 it('records EXIF observation time rather than upload time',()=>{expect(resolveCapture(null,null,{DateTimeOriginal:new Date(now-10000)},now).observedAt).toBe(new Date(now-10000).toISOString());});
 it('normalizes Android compass alpha to a compass heading',()=>{expect(normalizeHeading(360-90)).toBe(270);expect(normalizeHeading(360)).toBe(0);});
});
const quick={id:'00000000-0000-4000-8000-000000000001',lat:59,lng:18,accuracy_m:5,observed_at:new Date(now).toISOString(),bearing_deg:null,bearing_source:'none',distance_band:null,moose_heading_deg:null,moose_count:1,source:'quick',subject:'place',image_path:null,safe_to_report:true};
describe('Report validation',()=>{
 it('permits a position-only quick report',()=>{expect(reportSchema.safeParse(quick).success).toBe(true);});
 it('rejects reporting without a safe-stop or passenger confirmation',()=>{expect(reportSchema.safeParse({...quick,safe_to_report:false}).success).toBe(false);});
 it('rejects directions and photos in quick reports',()=>{expect(reportSchema.safeParse({...quick,bearing_deg:90,bearing_source:'manual'}).success).toBe(false);expect(reportSchema.safeParse({...quick,image_path:'test.jpg'}).success).toBe(false);});
 it('requires a prepared image for photo reports',()=>{expect(reportSchema.safeParse({...quick,source:'photo'}).success).toBe(false);});
 it('accepts optional details and a manual facing direction',()=>{expect(reportSchema.safeParse({...quick,source:'photo',image_path:'owner/report.jpg',bearing_deg:45,bearing_source:'manual',distance_band:'25_75',moose_heading_deg:270,moose_count:3}).success).toBe(true);});
});

describe('Device compass capture',()=>{
 it('reads iOS compass heading and requests permission on the capture gesture',async()=>{
  const {captureCompass}=await import('@/lib/report-capture');
  const original=window.DeviceOrientationEvent;
  let requested=false;
  Object.defineProperty(window,'DeviceOrientationEvent',{configurable:true,value:{requestPermission:async()=>{requested=true;return 'granted';}}});
  const capture=captureCompass();const event=new Event('deviceorientation');Object.assign(event,{webkitCompassHeading:125,webkitCompassAccuracy:5});window.dispatchEvent(event);
  expect(await capture.result).toBe(125);expect(requested).toBe(true);
  Object.defineProperty(window,'DeviceOrientationEvent',{configurable:true,value:original});
 });
 it('reads Android absolute orientation as 360 minus alpha',async()=>{
  const {captureCompass}=await import('@/lib/report-capture');const capture=captureCompass();const event=new Event('deviceorientationabsolute');Object.assign(event,{alpha:90,absolute:true});window.dispatchEvent(event);expect(await capture.result).toBe(270);
 });
});
