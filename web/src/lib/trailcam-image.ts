// Remove all JPEG application and comment segments, including EXIF, GPS, XMP and camera IDs.
export function stripJpegMetadata(bytes:Uint8Array):Uint8Array {
 if(bytes[0]!==255||bytes[1]!==216)throw new Error('Invalid JPEG');
 const parts:Uint8Array[]=[bytes.subarray(0,2)];let offset=2,sawScan=false;
 while(offset<bytes.length){if(bytes[offset]!==255)throw new Error('Invalid JPEG');const start=offset;while(bytes[offset]===255)offset++;const marker=bytes[offset++];if(marker===undefined)throw new Error('Invalid JPEG');
  if(marker===0xd9){parts.push(bytes.subarray(start,offset));break;}
  if(marker===0xda){if(bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)throw new Error('Invalid JPEG');parts.push(bytes.subarray(start));sawScan=true;break;}
  const size=(bytes[offset]??0)*256+(bytes[offset+1]??0);if(size<2||offset+size>bytes.length)throw new Error('Invalid JPEG');
  if(!((marker>=0xe0&&marker<=0xef)||marker===0xfe))parts.push(bytes.subarray(start,offset+size));offset+=size;
 }
 if(!sawScan)throw new Error('Invalid JPEG');const result=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const part of parts){result.set(part,i);i+=part.length;}return result;
}
